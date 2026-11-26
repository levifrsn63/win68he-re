/*
 * Persistent settings in the 2 KB flash sector at SETTINGS_ADDR (0x08021000..0x080217FF).
 * Note: the stock bootloader erases the whole app area on every update, so a reflash resets settings.
 */
#include <string.h>
#include "board.h"
#include "settings.h"

#define SETTINGS_MAGIC   0x57363848u   /* "H86W" */
#define SETTINGS_VERSION 1

_Static_assert(sizeof(settings_t) <= FLASH_SECTOR_SIZE, "settings must fit one sector");
_Static_assert(SETTINGS_ADDR + FLASH_SECTOR_SIZE <= PROTECTED_SECTOR, "settings must stay below the protected sector");

settings_t g_cfg;

uint32_t settings_crc(const settings_t *s)
{
    const uint8_t *p = (const uint8_t *)s;
    uint32_t n = offsetof(settings_t, crc), crc = 0xFFFFFFFFu;
    while (n--) {
        crc ^= *p++;
        for (int k = 0; k < 8; k++)
            crc = (crc >> 1) ^ (0xEDB88320u & -(crc & 1));
    }
    return ~crc;
}

static uint16_t fn_default(uint8_t u)
{
    if (u >= 0x1E && u <= 0x27) return 0x3A + (u - 0x1E);      /* 1..0 -> F1..F10 */
    switch (u) {
    case 0x2D: return 0x44;                 /* -   -> F11 */
    case 0x2E: return 0x45;                 /* =   -> F12 */
    case 0x29: return 0x35;                 /* Esc -> `   */
    case 0x4F: return KC_LIGHT_NEXT;        /* Right */
    case 0x50: return KC_LIGHT_PREV;        /* Left  */
    case 0x52: return KC_BRIGHT_UP;         /* Up    */
    case 0x51: return KC_BRIGHT_DOWN;       /* Down  */
    case 0x49: return KC_CONSUMER | 0xE2;   /* Ins  -> mute */
    case 0x4B: return KC_CONSUMER | 0xE9;   /* PgUp -> volume up */
    case 0x4E: return KC_CONSUMER | 0xEA;   /* PgDn -> volume down */
    case 0x4C: return KC_CONSUMER | 0xCD;   /* Del  -> play/pause */
    default:   return KC_TRNS;
    }
}

void settings_defaults(void)
{
    memset(&g_cfg, 0, sizeof g_cfg);
    g_cfg.magic = SETTINGS_MAGIC;
    g_cfg.version = SETTINGS_VERSION;
    g_cfg.size = sizeof(settings_t);
    for (int i = 0; i < KEY_COUNT; i++) {
        g_cfg.key[i] = (key_cfg_t){
            .actuation = 128, .release = 112, .rt_press = 0, .rt_release = 0,
            .dz_top = 10, .dz_bottom = 10, .flags = 0,
        };
        uint8_t u = g_keys[i].usage;
        g_cfg.keymap[0][i] = u ? u : KC_FN;
        g_cfg.keymap[1][i] = u ? fn_default(u) : KC_FN;
        g_cfg.color[i][0] = 255; g_cfg.color[i][1] = 255; g_cfg.color[i][2] = 255;
    }
    for (int p = 0; p < SOCD_PAIRS; p++)
        g_cfg.socd[p] = (socd_pair_t){ .a = 0xFF, .b = 0xFF, .mode = 0 };
    g_cfg.light = (light_cfg_t){
        .mode = 2, .brightness = 96, .speed = 3,
        .c1 = { 255, 80, 0 }, .c2 = { 0, 160, 255 }, .sleep_min = 0,
    };
    g_cfg.nkro = 1;
    g_cfg.crc = settings_crc(&g_cfg);
}

void settings_init(void)
{
    const settings_t *f = (const settings_t *)SETTINGS_ADDR;
    if (f->magic == SETTINGS_MAGIC && f->version == SETTINGS_VERSION && f->size == sizeof(settings_t)
        && f->crc == settings_crc(f)) {
        memcpy(&g_cfg, f, sizeof g_cfg);
    } else {
        settings_defaults();
    }
}

bool settings_save(void)
{
    g_cfg.magic = SETTINGS_MAGIC;
    g_cfg.version = SETTINGS_VERSION;
    g_cfg.size = sizeof(settings_t);
    g_cfg.crc = settings_crc(&g_cfg);

    const uint32_t *src = (const uint32_t *)&g_cfg;
    uint32_t words = (sizeof g_cfg + 3) / 4;
    bool ok = true;

    flash_unlock();
    if (flash_sector_erase(SETTINGS_ADDR) != FLASH_OPERATE_DONE)
        ok = false;
    for (uint32_t i = 0; ok && i < words; i++)
        if (flash_word_program(SETTINGS_ADDR + 4 * i, src[i]) != FLASH_OPERATE_DONE)
            ok = false;
    flash_lock();
    return ok && memcmp((const void *)SETTINGS_ADDR, &g_cfg, sizeof g_cfg) == 0;
}
