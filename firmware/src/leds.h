#pragma once
#include <stdbool.h>
#include <stdint.h>

#define LED_COUNT 68   /* one per key, chain index == g_keys index */

void leds_init(void);
void leds_set(int i, uint8_t r, uint8_t g, uint8_t b);
void leds_fill(uint8_t r, uint8_t g, uint8_t b);
bool leds_busy(void);
bool leds_show(void);   /* starts DMA; false if the previous frame is still going out */
