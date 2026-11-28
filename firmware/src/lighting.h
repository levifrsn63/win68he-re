#pragma once
#include <stdbool.h>
#include <stdint.h>

typedef enum {
    LIGHT_OFF, LIGHT_SOLID, LIGHT_WAVE, LIGHT_CYCLE, LIGHT_BREATHE,
    LIGHT_REACTIVE, LIGHT_RIPPLE, LIGHT_CUSTOM, LIGHT_HEATMAP, LIGHT_AUDIO, LIGHT_MODE_COUNT
} light_mode_t;

void lighting_task(void);
void lighting_key_event(int key, bool down);
void lighting_action(uint16_t code);   /* KC_LIGHT_* key codes */
void lighting_set_caps(bool on);
void lighting_set_audio(const uint8_t bands[16]);
void lighting_profile_flash(int n);
