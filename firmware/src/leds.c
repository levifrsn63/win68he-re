/*
 * Per-key RGB LEDs: 68 x WS2812-type, chained in logical key order (row-major 6x22, same as g_keys).
 * Driven like the stock firmware (decoded from led_driver_Task @0x080154B0):
 *   SPI2 MOSI on PA10 (AF5), master, MSB first, 8-bit, APB1 108 MHz / 16 = 6.75 MHz,
 *   one SPI byte per LED bit: 1 = 0xF8, 0 = 0xC0, colour order G R B,
 *   DMA1 channel 2 memory -> SPI2 DT, DMAMUX request 0x0D.
 */
#include <string.h>
#include "board.h"
#include "leds.h"

#define REG(a) (*(volatile uint32_t *)(a))

#define CRM_B       0x40023800u
#define GPIOA_B     0x40020000u
#define SPI2_B      0x40003800u
#define DMA1_B      0x40026000u
#define DMA1_CH2    (DMA1_B + 0x1Cu)

#define BYTES_PER_LED   24
#define RESET_BYTES     64          /* >= 50 us of low after the frame (latch) */
#define BUF_LEN         (LED_COUNT * BYTES_PER_LED + RESET_BYTES)

static uint8_t s_buf[BUF_LEN] __attribute__((aligned(4)));
static uint8_t s_rgb[LED_COUNT][3];

static void gpio_pa10_spi2_mosi(void)
{
    uint32_t v;
    v = REG(GPIOA_B + 0x00); v &= ~(3u << 20); v |= 2u << 20; REG(GPIOA_B + 0x00) = v;  /* mux mode */
    REG(GPIOA_B + 0x04) &= ~(1u << 10);                                                   /* push-pull */
    v = REG(GPIOA_B + 0x08); v &= ~(3u << 20); v |= 1u << 20; REG(GPIOA_B + 0x08) = v;  /* strong drive */
    v = REG(GPIOA_B + 0x0C); v &= ~(3u << 20); v |= 1u << 20; REG(GPIOA_B + 0x0C) = v;  /* pull-up */
    v = REG(GPIOA_B + 0x24); v &= ~(0xFu << 8); v |= 5u << 8;  REG(GPIOA_B + 0x24) = v; /* MUXH: PA10 -> AF5 */
}

void leds_init(void)
{
    REG(CRM_B + 0x30) |= (1u << 0) | (1u << 22);   /* GPIOA, DMA1 */
    REG(CRM_B + 0x40) |= (1u << 14);               /* SPI2 */

    gpio_pa10_spi2_mosi();

    /* SPI2: master, software CS (SWCSEN|SWCSIL), MSB first, 8-bit, div 16 (MDIV=3), CPOL=0, CPHA=0 */
    REG(SPI2_B + 0x00) = (1u << 9) | (1u << 8) | (3u << 3) | (1u << 2);
    REG(SPI2_B + 0x04) = (1u << 1);                /* CTRL2: DMATEN */
    REG(SPI2_B + 0x00) |= (1u << 6);               /* SPIEN */

    /* DMA1 CH2: mem -> periph, byte/byte, memory increment, no loop */
    REG(DMA1_CH2 + 0x00) = 0;
    REG(DMA1_B + 0x04)   = 0xFu << 4;              /* clear channel 2 flags */
    REG(DMA1_CH2 + 0x08) = SPI2_B + 0x0C;          /* PADDR: SPI2 DT */
    REG(DMA1_CH2 + 0x0C) = (uint32_t)s_buf;
    REG(DMA1_CH2 + 0x00) = (1u << 7) | (1u << 4);  /* MINCM | DTD (mem->periph), CHPL low */
    REG(DMA1_B + 0x100)  = 1;                      /* DMAMUX enable (also set by scan) */
    REG(DMA1_B + 0x108)  = 0x0D;                   /* channel 2 <- SPI2_TX */

    memset(s_buf, 0, sizeof s_buf);
    memset(s_rgb, 0, sizeof s_rgb);
    leds_show();
}

void leds_set(int i, uint8_t r, uint8_t g, uint8_t b)
{
    if ((unsigned)i >= LED_COUNT) return;
    s_rgb[i][0] = r; s_rgb[i][1] = g; s_rgb[i][2] = b;
}

void leds_fill(uint8_t r, uint8_t g, uint8_t b)
{
    for (int i = 0; i < LED_COUNT; i++) leds_set(i, r, g, b);
}

static inline uint8_t *enc(uint8_t *p, uint8_t v)
{
    for (int bit = 7; bit >= 0; bit--)
        *p++ = (v >> bit) & 1 ? 0xF8 : 0xC0;
    return p;
}

bool leds_busy(void)
{
    /* channel enabled and transfer not yet complete */
    return (REG(DMA1_CH2 + 0x00) & 1u) && !(REG(DMA1_B + 0x00) & (1u << 5));
}

bool leds_show(void)
{
    if (leds_busy()) return false;
    uint8_t *p = s_buf;
    for (int i = 0; i < LED_COUNT; i++) {
        p = enc(p, s_rgb[i][1]);   /* G */
        p = enc(p, s_rgb[i][0]);   /* R */
        p = enc(p, s_rgb[i][2]);   /* B */
    }
    /* trailing zeros already in place (reset/latch) */
    REG(DMA1_CH2 + 0x00) &= ~1u;
    REG(DMA1_B + 0x04)    = 0xFu << 4;
    REG(DMA1_CH2 + 0x04)  = BUF_LEN;
    REG(DMA1_CH2 + 0x00) |= 1u;
    return true;
}
