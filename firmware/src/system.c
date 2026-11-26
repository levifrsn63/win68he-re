/*
 * System init and clocks. Mirrors the sequence the stock bootloader/app use
 * (identical to Artery's AT-START-F405 reference: 12 MHz HEXT -> PLL x72 /1 /4 = 216 MHz).
 */
#include "board.h"
#include "system.h"

unsigned int system_core_clock = SYSCLK_HZ;   /* used by TinyUSB's AT32 port */
static volatile uint32_t s_ms;

void SystemInit(void)
{
    /* FPU full access */
    SCB->CPACR |= (3UL << 20) | (3UL << 22);
    /* Vector table lives after the 16 KB bootloader. */
    SCB->VTOR = APP_BASE;
}

static void clock_216mhz(void)
{
    crm_reset();
    flash_psr_set(FLASH_WAIT_CYCLE_6);

    crm_periph_clock_enable(CRM_PWC_PERIPH_CLOCK, TRUE);
    pwc_ldo_output_voltage_set(PWC_LDO_OUTPUT_1V3);

    crm_clock_source_enable(CRM_CLOCK_SOURCE_HEXT, TRUE);
    while (crm_hext_stable_wait() == ERROR) {}

    crm_pll_config(CRM_PLL_SOURCE_HEXT, 72, 1, CRM_PLL_FP_4);
    crm_pllu_div_set(CRM_PLL_FU_18);                     /* 864 MHz / 18 = 48 MHz for USB */
    crm_clock_source_enable(CRM_CLOCK_SOURCE_PLL, TRUE);
    while (crm_flag_get(CRM_PLL_STABLE_FLAG) != SET) {}

    crm_ahb_div_set(CRM_AHB_DIV_1);
    crm_apb2_div_set(CRM_APB2_DIV_1);                    /* TMR1/ADC on APB2 = 216 MHz */
    crm_apb1_div_set(CRM_APB1_DIV_2);

    crm_auto_step_mode_enable(TRUE);
    crm_sysclk_switch(CRM_SCLK_PLL);
    while (crm_sysclk_switch_status_get() != CRM_SCLK_PLL) {}
    crm_auto_step_mode_enable(FALSE);
}

void system_init(void)
{
    clock_216mhz();
    nvic_priority_group_config(NVIC_PRIORITY_GROUP_4);
    SysTick_Config(SYSCLK_HZ / 1000);
}

void SysTick_Handler(void) { s_ms++; }

uint32_t millis(void) { return s_ms; }

/* TinyUSB time hook (OS_NONE) */
uint32_t tusb_time_millis_api(void) { return s_ms; }

void delay_ms(uint32_t ms)
{
    uint32_t start = s_ms;
    while ((s_ms - start) < ms) {}
}
