#pragma once
#include <stdint.h>

#define KEY_COUNT 68

typedef struct {
    uint8_t phase;     /* row-select phase (0..6) */
    uint8_t channel;   /* ADC channel (0..15)     */
    uint8_t index;     /* logical 6x22 index used by the stock protocol (row = idx/22, col = idx%22) */
    uint8_t usage;     /* HID usage (0xE0..0xE7 = modifiers, 0 = Fn) */
    uint8_t x4;        /* key centre, quarter key-units from the left (0..64) */
    uint8_t y;         /* row 0..4 */
} key_def_t;

extern const key_def_t g_keys[KEY_COUNT];
