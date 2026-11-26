#pragma once
#include <stdint.h>
#include "board.h"

void     scan_init(void);
uint32_t scan_frames(void);   /* increments once per full sweep of all phases */
void     scan_snapshot(uint16_t out[SCAN_PHASES][SCAN_CHANNELS]);
