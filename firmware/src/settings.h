#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "keymap.h"

#define LAYERS          2
#define SOCD_PAIRS      4
#define SETTINGS_ADDR   0x08021000u     /* 2 KB sector directly below the bootloader's protected sector */

/* Key codes (16-bit):
 *   0x0000          none
 *   0x0001          transparent (layer 1 only: use the base layer's code)
 *   0x0004..0x00E7  HID keyboard usage
 *   0x01xx          internal: 0x0100 Fn (momentary layer 1), 0x0110.. lighting actions
 *   0x2xxx          consumer usage (0x2000 | usage), e.g. 0x20E9 volume up
 */
enum {
    KC_NONE = 0x0000,
    KC_TRNS = 0x0001,
    KC_FN = 0x0100,
    KC_LIGHT_NEXT = 0x0110, KC_LIGHT_PREV, KC_BRIGHT_UP, KC_BRIGHT_DOWN, KC_SPEED_UP, KC_SPEED_DOWN, KC_LIGHT_TOGGLE,
    KC_CONSUMER = 0x2000,
};

/* Per-key analog behaviour. Travel is normalised 0..255 between calibrated rest and bottom-out. */
typedef struct {
    uint8_t actuation;     /* travel where the key goes down (normal mode / RT entry point) */
    uint8_t release;       /* travel where it goes up again in normal mode (<= actuation) */
    uint8_t rt_press;      /* rapid trigger: travel downwards needed to re-press, 0 = RT off */
    uint8_t rt_release;    /* rapid trigger: travel upwards needed to release */
    uint8_t dz_top;        /* readings below this are treated as 0 */
    uint8_t dz_bottom;     /* readings above 255-dz_bottom are treated as 255 */
    uint8_t flags;         /* bit0: continuous rapid trigger (stays armed until fully released) */
    uint8_t reserved;
} key_cfg_t;

typedef struct {
    uint8_t a, b;          /* key indices, 0xFF = unused */
    uint8_t mode;          /* 0 off, 1 last input wins (snap tap), 2 neutral (both cancel), 3 first wins */
    uint8_t reserved;
} socd_pair_t;

typedef struct {
    uint8_t mode, brightness, speed, flags;
    uint8_t c1[3];         /* primary colour */
    uint8_t c2[3];         /* secondary colour (reactive flash, ripple) */
    uint8_t sleep_min;     /* 0 = never */
    uint8_t reserved;
} light_cfg_t;

typedef struct {
    uint32_t   magic;
    uint16_t   version;
    uint16_t   size;
    key_cfg_t  key[KEY_COUNT];
    uint16_t   keymap[LAYERS][KEY_COUNT];
    uint16_t   bottom[KEY_COUNT];      /* learned raw value at full press, 0 = unknown */
    uint8_t    color[KEY_COUNT][3];    /* per-key colours for the CUSTOM lighting mode */
    socd_pair_t socd[SOCD_PAIRS];
    light_cfg_t light;
    uint8_t    nkro;
    char       usb_name[31];            /* formerly zero-filled reserved bytes */
    uint32_t   crc;
} settings_t;

extern settings_t g_cfg;

void settings_init(void);           /* load from flash or defaults */
void settings_defaults(void);
bool settings_save(void);
uint32_t settings_crc(const settings_t *s);
