#pragma once

#define CFG_TUSB_MCU              OPT_MCU_AT32F402_405
#define CFG_TUSB_OS               OPT_OS_NONE
#define CFG_TUSB_DEBUG            0

/* OTGHS (0x40040000, on-chip HS PHY) is TinyUSB root-hub port 1 on AT32F402/405. */
#define BOARD_TUD_RHPORT          1
#define CFG_TUD_ENABLED           1
#define CFG_TUD_MAX_SPEED         OPT_MODE_HIGH_SPEED
#define CFG_TUSB_RHPORT1_MODE     (OPT_MODE_DEVICE | OPT_MODE_HIGH_SPEED)

#define CFG_TUD_ENDPOINT0_SIZE    64

#define CFG_TUD_HID               6   /* 0 boot keyboard, 1 vendor control, 2 consumer, 3 NKRO, 4 mouse, 5 gamepad */
#define CFG_TUD_HID_EP_BUFSIZE    64
#define CFG_TUD_CDC               0
#define CFG_TUD_MSC               0
#define CFG_TUD_MIDI              0
#define CFG_TUD_VENDOR            0

#define CFG_TUSB_MEM_SECTION
#define CFG_TUSB_MEM_ALIGN        __attribute__((aligned(4)))
