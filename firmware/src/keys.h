#pragma once
#include <stdbool.h>
#include <stdint.h>

bool keys_update(void);                 /* true when any key changed state */
bool keys_calibrated(void);
bool keys_bottom_dirty(void);           /* true once after new bottom-out values were learned */
void keys_recalibrate(void);            /* re-sample rest values (keys must be released) */
void keys_clear_bottom(void);
void keys_usage_bitmap(uint8_t bits[32]);
uint16_t keys_consumer(void);
const uint16_t *keys_rest(void);
uint16_t keys_bottom(int i);
uint8_t keys_travel(int i);
uint16_t keys_raw(int phase, int channel);
bool keys_is_down(int i);
void keys_gamepad(int8_t axes[6], uint16_t *buttons);
uint8_t keys_mouse_buttons(void);

/* called on every press/release with the code latched at press time (implemented by the application) */
void keys_on_change(int key, bool down, uint16_t code);
