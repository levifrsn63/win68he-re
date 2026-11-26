/*
 * Hall-effect sensor scanner.
 *
 * Register values and ordering replicate the stock bootloader exactly (captured with tools/emu.py,
 * documented in docs/NOTES.md "Hardware init recipe"):
 *   - TMR1 at 8 kHz; CH1 compare at mid-period triggers ADC1.
 *   - ADC1 sweeps IN0..IN15; DMA1 channel 1 (DMAMUX request 5) copies the 16 results.
 *   - On DMA transfer-complete: release current row (high), advance phase, re-arm DMA, select next row (low).
 */
#include "board.h"
#include "scan.h"

#define REG(a) (*(volatile uint32_t *)(a))

/* peripherals */
#define TMR1_B      0x40010000u
#define ADC1_B      0x40012000u
#define ADCCOM_B    0x40012300u
#define DMA1_B      0x40026000u
#define DMA1_CH1    (DMA1_B + 0x08u)
#define GPIOA_B     0x40020000u
#define GPIOB_B     0x40020400u
#define GPIOC_B     0x40020800u
#define CRM_B       0x40023800u

/* GPIO register offsets */
#define G_CFGR  0x00u
#define G_OMODE 0x04u
#define G_ODRVR 0x08u
#define G_PULL  0x0Cu
#define G_ODT   0x14u
#define G_SCR   0x18u   /* low half: set */
#define G_CLR   0x28u

static const uint8_t k_sel_pins[SCAN_PHASES] = SCAN_SELECT_PINS;

/* DMA target: one 16-channel sweep per phase. */
static volatile uint16_t s_dma[SCAN_PHASES][SCAN_CHANNELS] __attribute__((aligned(4)));
static volatile uint8_t  s_phase;
static volatile uint32_t s_frames;

static void gpio_setup(void)
{
    /* Analog inputs: PA0..PA7, PC0..PC5, PB0..PB1 */
    REG(GPIOA_B + G_CFGR) |= 0x0000FFFFu;
    REG(GPIOA_B + G_OMODE) &= ~0xFFu;
    REG(GPIOA_B + G_ODRVR) = (REG(GPIOA_B + G_ODRVR) & ~0xFFFFu) | 0x5555u;
    REG(GPIOA_B + G_PULL) &= ~0x0000FFFFu;
    REG(GPIOC_B + G_CFGR) |= 0x00000FFFu;
    REG(GPIOC_B + G_OMODE) &= ~0x3Fu;
    REG(GPIOC_B + G_ODRVR) = (REG(GPIOC_B + G_ODRVR) & ~0xFFFu) | 0x555u;
    REG(GPIOC_B + G_PULL) &= ~0x00000FFFu;

    /* Row selects PB3..PB9 high (off) before switching them to outputs. */
    REG(GPIOB_B + G_SCR)   = 0x3F8u;
    uint32_t cfg = REG(GPIOB_B + G_CFGR);
    cfg &= ~0x000FFFFFu;           /* PB0..PB9 */
    cfg |=  0x0000000Fu;           /* PB0, PB1 analog */
    cfg |=  0x00055540u;           /* PB3..PB9 general-purpose output; PB2 left as input */
    REG(GPIOB_B + G_CFGR)  = cfg;
    REG(GPIOB_B + G_OMODE) &= ~0x3F8u;                 /* push-pull */
    REG(GPIOB_B + G_ODRVR) = (REG(GPIOB_B + G_ODRVR) & ~0x000FFFFFu) | 0x00055545u;
    REG(GPIOB_B + G_PULL)  &= ~0x000FFFFFu;
}

static void tmr1_setup(void)
{
    REG(TMR1_B + 0x2C) = 999;       /* PR   -> 216 MHz / 27 / 1000 = 8 kHz */
    REG(TMR1_B + 0x28) = 26;        /* DIV */
    REG(TMR1_B + 0x14) = 1;         /* SWEVT: OVFSWTR, load PR/DIV */
    REG(TMR1_B + 0x00) = 0;         /* CTRL1 (disabled for now) */
    REG(TMR1_B + 0x04) = 0;         /* CTRL2 */
    REG(TMR1_B + 0x18) = 0x60;      /* CM1: CH1 PWM mode A */
    REG(TMR1_B + 0x20) = 0x3;       /* CCTRL: CH1 enable, polarity */
    REG(TMR1_B + 0x34) = 500;       /* C1DT: ADC trigger at mid-period */
    REG(TMR1_B + 0x44) = 0x8000;    /* BRK: OEN */
}

static void dma_setup(void)
{
    REG(DMA1_CH1 + 0x00) = 0;                       /* CTRL off */
    REG(DMA1_B + 0x04)   = 0xF;                     /* CLR: channel 1 flags */
    REG(DMA1_CH1 + 0x04) = SCAN_CHANNELS;           /* DTCNT */
    REG(DMA1_CH1 + 0x08) = ADC1_B + 0x4C;           /* PADDR: ADC1 ODT */
    REG(DMA1_CH1 + 0x0C) = (uint32_t)&s_dma[0][0];  /* MADDR */
    REG(DMA1_CH1 + 0x00) = 0x25A0;                  /* CHPL high, 16/16-bit, MINC, loop */
    REG(DMA1_B + 0x100)  = 1;                       /* DMAMUX enable */
    REG(DMA1_B + 0x104)  = 5;                       /* channel 1 <- ADC1 request */
    REG(DMA1_CH1 + 0x00) = 0x25A3;                  /* + FDTIEN + CHEN */

    NVIC_SetPriority(DMA1_Channel1_IRQn, 6);
    NVIC_EnableIRQ(DMA1_Channel1_IRQn);
}

static void adc_setup(void)
{
    REG(ADCCOM_B + 0x04) = 0;               /* CCTRL */
    REG(ADC1_B + 0x04)   = 0x100;           /* CTRL1: sequence (scan) mode */
    REG(ADC1_B + 0x08)   = 0x000A0000;      /* CTRL2: ordinary trigger select = TMR1 CH1 event */
    REG(ADC1_B + 0x08)   = 0x001A0000;      /*        + trigger on rising edge */
    REG(ADC1_B + 0x2C)   = 0x00F7B9AC;      /* OSQ1: 16 conversions, IN12..IN15 */
    REG(ADC1_B + 0x30)   = 0x16A4A0E6;      /* OSQ2: IN6..IN11 */
    REG(ADC1_B + 0x34)   = 0x0A418820;      /* OSQ3: IN0..IN5 */
    REG(ADC1_B + 0x10)   = 0x12492492;      /* SPT2: IN0..IN9 sample time code 2 */
    REG(ADC1_B + 0x0C)   = 0x00012492;      /* SPT1: IN10..IN15 sample time code 2 */
    REG(ADC1_B + 0x08)  |= 0x100;           /* OCDMAEN */
    REG(ADC1_B + 0x08)  |= 0x1;             /* ADCEN */
    for (volatile int i = 0; i < 2000; i++) {}
    REG(ADC1_B + 0x08)  |= 0x8;             /* ADCALINIT */
    while (REG(ADC1_B + 0x08) & 0x8) {}
    REG(ADC1_B + 0x08)  |= 0x4;             /* ADCAL */
    while (REG(ADC1_B + 0x08) & 0x4) {}
}

void scan_init(void)
{
    /* Clocks: GPIOA..D + DMA1 (AHB1), TMR1 + ADC1 (APB2) */
    REG(CRM_B + 0x30) |= 0x0040000Fu;
    REG(CRM_B + 0x44) |= 0x00000101u;

    gpio_setup();
    tmr1_setup();
    dma_setup();
    adc_setup();

    s_phase = 0;
    REG(GPIOB_B + G_CLR) = 1u << k_sel_pins[0];     /* select first row */
    REG(TMR1_B + 0x00) = 1;                          /* go */
}

void DMA1_Channel1_IRQHandler(void)
{
    if (!(REG(DMA1_B + 0x00) & 0x2u))                /* FDTF1 */
        return;
    REG(DMA1_B + 0x04) = 0xFu;

    uint8_t p = s_phase;
    REG(GPIOB_B + G_SCR) = 1u << k_sel_pins[p];      /* release current row */
    if (++p >= SCAN_PHASES) {
        p = 0;
        s_frames++;
    }
    s_phase = p;

    REG(DMA1_CH1 + 0x00) &= ~1u;
    REG(DMA1_CH1 + 0x04) = SCAN_CHANNELS;
    REG(DMA1_CH1 + 0x0C) = (uint32_t)&s_dma[p][0];
    REG(DMA1_CH1 + 0x00) |= 1u;

    REG(GPIOB_B + G_CLR) = 1u << k_sel_pins[p];      /* select next row */
}

uint32_t scan_frames(void) { return s_frames; }

void scan_snapshot(uint16_t out[SCAN_PHASES][SCAN_CHANNELS])
{
    /* A torn read only mixes two consecutive samples of the same sensor; harmless. */
    for (int p = 0; p < SCAN_PHASES; p++)
        for (int c = 0; c < SCAN_CHANNELS; c++)
            out[p][c] = s_dma[p][c];
}
