/*
 * Structures the stock bootloader inspects before jumping to us (see docs/NOTES.md "Bootloader entry logic").
 *
 *   0x08010000: u32 magic 0x5AA57733, u32 pointer to info block
 *   info+0x50:  u32 0x5AA5FFFF
 *   info+0x54:  u32 flags   (bit 19: honour PB8 strap; bit 0: 0 = direct PB row select)
 *   info+0x58:  u32 press threshold for the bootloader's own scan (raw>>3 below this = pressed)
 *   info+0x60:  16 B mask of unpopulated sensors   [channel] bit = phase
 *   info+0x70:  16 B boot-key combo                [channel] bit = phase  -> S + G + C
 *
 * Values are identical to stock V3.14.30 so recovery (hold S+G+C while plugging in) keeps working.
 * Both structures sit alone in the 2 KB sector at 0x08010000 (see linker script), so the
 * "enter bootloader" command can erase exactly this sector to invalidate the app.
 */
#include <stdint.h>
#include "board.h"

typedef struct {
    char     id[0x50];
    uint32_t magic;
    uint32_t flags;
    uint32_t bl_threshold;
    uint32_t reserved;
    uint8_t  unpopulated[16];
    uint8_t  boot_combo[16];
} info_block_t;

__attribute__((section(".bl_info"), used))
const info_block_t g_info_block = {
    .id           = "open-win68he,SI2828HEARGB,v0.6",
    .magic        = INFO_MAGIC,
    .flags        = 0x4A080006u,
    .bl_threshold = 225u,
    .reserved     = 0,
    .unpopulated  = { 0xC1, 0xD1, 0xC1, 0xE1, 0xE1, 0xC1, 0xE1, 0xE1,
                      0xC1, 0xC1, 0xC1, 0xC1, 0xD9, 0xC1, 0xC1, 0xFF },
    .boot_combo   = { 0x00, 0x00, 0x08, 0x00, 0x10, 0x08, 0x00, 0x00,
                      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00 },
};

typedef struct {
    uint32_t magic;
    const info_block_t *info;
} app_header_t;

__attribute__((section(".bl_header"), used))
const app_header_t g_app_header = {
    .magic = APP_HEADER_MAGIC,
    .info  = &g_info_block,
};
