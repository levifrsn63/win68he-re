#pragma once
#include <stdint.h>
void control_task(void);
void control_on_report(const uint8_t *buf, uint16_t len);
