#pragma once

void usb_name_init(void);

enum { ITF_KBD = 0, ITF_VENDOR = 1, ITF_CONSUMER = 2, ITF_NKRO = 3, ITF_MOUSE = 4, ITF_GAMEPAD = 5, ITF_COUNT };

#define VENDOR_REPORT_SIZE 64
#define NKRO_REPORT_SIZE   17   /* modifiers + 128-bit usage bitmap (0x00..0x7F) */
