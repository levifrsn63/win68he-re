/*
 * AULA WIN68 HE — board definitions (AT32F405RCT7, 12 MHz HEXT, 216 MHz SYSCLK).
 * All values come from reverse-engineering the stock bootloader/app; see docs/NOTES.md.
 */
#pragma once
#include "at32f402_405.h"

#define SYSCLK_HZ           216000000u

/* Flash layout imposed by the stock bootloader (never write below APP_BASE). */
#define BOOTLOADER_BASE     0x08000000u
#define APP_BASE            0x08004000u
#define APP_HEADER_ADDR     0x08010000u   /* bootloader checks magic here before jumping */
#define APP_HEADER_MAGIC    0x5AA57733u
#define INFO_MAGIC          0x5AA5FFFFu
#define PROTECTED_SECTOR    0x08021800u   /* never erased by the bootloader (WIT-INF identity) */
#define FLASH_SECTOR_SIZE   2048u

/* Hall sensor scan: 7 active-low row-select lines, 16 ADC channels. */
#define SCAN_PHASES         7
#define SCAN_CHANNELS       16
/* GPIOB pin per phase (bootloader table @0x08003726): PB9..PB3. Keys live on phases 1..5. */
#define SCAN_SELECT_PINS    { 9, 8, 7, 6, 5, 4, 3 }

/* Stock bootloader press detection: raw < 1800 pressed, raw > 3200 invalid. */
#define RAW_PRESS_DEFAULT   1800u
#define RAW_INVALID_ABOVE   3200u
