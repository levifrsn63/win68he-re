/*
 * USB descriptors: interface 0 = boot keyboard, interface 1 = vendor HID (64-byte in/out, no report ID).
 *
 * VID/PID: 0x1209/0x0001 is the pid.codes *test* PID — fine for development, must be replaced by an
 * allocated pid.codes PID before public release. We deliberately do NOT reuse Aula's 2E3C:C365.
 */
#include <string.h>
#include "tusb.h"
#include "usb_desc.h"
#include "settings.h"

static char s_usb_name[sizeof g_cfg.usb_name];

void usb_name_init(void)
{
    unsigned i = 0;
    while (i + 1 < sizeof s_usb_name && g_cfg.usb_name[i] >= 32 && g_cfg.usb_name[i] <= 126) {
        s_usb_name[i] = g_cfg.usb_name[i];
        i++;
    }
    s_usb_name[i] = 0;
}

#define USB_VID   0x1209
#define USB_PID   0x0001
#define USB_BCD   0x0200

static const tusb_desc_device_t k_device = {
    .bLength            = sizeof(tusb_desc_device_t),
    .bDescriptorType    = TUSB_DESC_DEVICE,
    .bcdUSB             = USB_BCD,
    .bDeviceClass       = 0,
    .bDeviceSubClass    = 0,
    .bDeviceProtocol    = 0,
    .bMaxPacketSize0    = CFG_TUD_ENDPOINT0_SIZE,
    .idVendor           = USB_VID,
    .idProduct          = USB_PID,
    .bcdDevice          = 0x0001,
    .iManufacturer      = 1,
    .iProduct           = 2,
    .iSerialNumber      = 3,
    .bNumConfigurations = 1,
};

uint8_t const *tud_descriptor_device_cb(void) { return (uint8_t const *)&k_device; }

static const uint8_t k_report_kbd[] = { TUD_HID_REPORT_DESC_KEYBOARD() };
static const uint8_t k_report_vendor[] = { TUD_HID_REPORT_DESC_GENERIC_INOUT(VENDOR_REPORT_SIZE) };
static const uint8_t k_report_consumer[] = { TUD_HID_REPORT_DESC_CONSUMER() };
static const uint8_t k_report_mouse[] = { TUD_HID_REPORT_DESC_MOUSE() };
static const uint8_t k_report_gamepad[] = { TUD_HID_REPORT_DESC_GAMEPAD() };
static const uint8_t k_report_nkro[] = {
    0x05, 0x01, 0x09, 0x06, 0xA1, 0x01,             /* Generic Desktop, Keyboard, Application */
    0x05, 0x07, 0x19, 0xE0, 0x29, 0xE7,             /* Key Codes E0..E7 */
    0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x08,
    0x81, 0x02,                                     /* modifiers */
    0x19, 0x00, 0x29, 0x7F, 0x95, 0x80, 0x81, 0x02, /* 128-bit usage bitmap */
    0xC0,
};

uint8_t const *tud_hid_descriptor_report_cb(uint8_t itf)
{
    switch (itf) {
    case ITF_KBD:      return k_report_kbd;
    case ITF_CONSUMER: return k_report_consumer;
    case ITF_NKRO:     return k_report_nkro;
    case ITF_MOUSE:    return k_report_mouse;
    case ITF_GAMEPAD:  return k_report_gamepad;
    default:           return k_report_vendor;
    }
}

enum { EP_KBD_IN = 0x81, EP_VND_OUT = 0x02, EP_VND_IN = 0x82, EP_CONS_IN = 0x83, EP_NKRO_IN = 0x84, EP_MOUSE_IN = 0x85, EP_PAD_IN = 0x86 };

#define CONFIG_TOTAL_LEN (TUD_CONFIG_DESC_LEN + 5 * TUD_HID_DESC_LEN + TUD_HID_INOUT_DESC_LEN)

/* bInterval 1: 125 us at high speed (8 kHz polling), 1 ms at full speed. */
static const uint8_t k_config[] = {
    TUD_CONFIG_DESCRIPTOR(1, ITF_COUNT, 0, CONFIG_TOTAL_LEN, TUSB_DESC_CONFIG_ATT_REMOTE_WAKEUP, 500),
    TUD_HID_DESCRIPTOR(ITF_KBD, 4, HID_ITF_PROTOCOL_KEYBOARD, sizeof(k_report_kbd), EP_KBD_IN, 8, 1),
    TUD_HID_INOUT_DESCRIPTOR(ITF_VENDOR, 5, HID_ITF_PROTOCOL_NONE, sizeof(k_report_vendor),
                             EP_VND_OUT, EP_VND_IN, VENDOR_REPORT_SIZE, 1),
    TUD_HID_DESCRIPTOR(ITF_CONSUMER, 6, HID_ITF_PROTOCOL_NONE, sizeof(k_report_consumer), EP_CONS_IN, 8, 1),
    TUD_HID_DESCRIPTOR(ITF_NKRO, 7, HID_ITF_PROTOCOL_NONE, sizeof(k_report_nkro), EP_NKRO_IN, 32, 1),
    TUD_HID_DESCRIPTOR(ITF_MOUSE, 8, HID_ITF_PROTOCOL_MOUSE, sizeof(k_report_mouse), EP_MOUSE_IN, 8, 1),
    TUD_HID_DESCRIPTOR(ITF_GAMEPAD, 9, HID_ITF_PROTOCOL_NONE, sizeof(k_report_gamepad), EP_PAD_IN, 16, 1),
};

uint8_t const *tud_descriptor_configuration_cb(uint8_t index)
{
    (void)index;
    return k_config;
}

/* High-speed device needs a qualifier and an other-speed configuration. */
static const tusb_desc_device_qualifier_t k_qualifier = {
    .bLength            = sizeof(tusb_desc_device_qualifier_t),
    .bDescriptorType    = TUSB_DESC_DEVICE_QUALIFIER,
    .bcdUSB             = USB_BCD,
    .bDeviceClass       = 0,
    .bDeviceSubClass    = 0,
    .bDeviceProtocol    = 0,
    .bMaxPacketSize0    = CFG_TUD_ENDPOINT0_SIZE,
    .bNumConfigurations = 1,
    .bReserved          = 0,
};

uint8_t const *tud_descriptor_device_qualifier_cb(void) { return (uint8_t const *)&k_qualifier; }

static uint8_t s_other_speed[CONFIG_TOTAL_LEN];

uint8_t const *tud_descriptor_other_speed_configuration_cb(uint8_t index)
{
    (void)index;
    memcpy(s_other_speed, k_config, CONFIG_TOTAL_LEN);
    s_other_speed[1] = TUSB_DESC_OTHER_SPEED_CONFIG;
    return s_other_speed;
}

static const char *const k_strings[] = {
    NULL,                       /* 0: language (handled below) */
    "open-win68he",             /* 1: manufacturer */
    "WIN68 HE (open firmware)", /* 2: product */
    NULL,                       /* 3: serial (from chip UID) */
    "Keyboard",                 /* 4 */
    "Control",                  /* 5 */
    "Media",                    /* 6 */
    "Keyboard NKRO",            /* 7 */
    "Mouse",                    /* 8 */
    "Gamepad",                  /* 9 */
};

static uint16_t s_str[33];

uint16_t const *tud_descriptor_string_cb(uint8_t index, uint16_t langid)
{
    (void)langid;
    uint8_t n;
    if (index == 0) {
        s_str[1] = 0x0409;
        n = 1;
    } else if (index == 3) {
        /* 96-bit unique ID at 0x1FFFF7E8 -> 24 hex chars */
        const uint8_t *uid = (const uint8_t *)0x1FFFF7E8;
        static const char hex[] = "0123456789ABCDEF";
        n = 0;
        for (int i = 0; i < 12; i++) {
            s_str[1 + n++] = hex[uid[i] >> 4];
            s_str[1 + n++] = hex[uid[i] & 0xF];
        }
    } else {
        if (index >= sizeof(k_strings) / sizeof(k_strings[0]) || !k_strings[index])
            return NULL;
        const char *s = index == 2 && s_usb_name[0] ? s_usb_name : k_strings[index];
        n = (uint8_t)strlen(s);
        if (n > 32) n = 32;
        for (uint8_t i = 0; i < n; i++)
            s_str[1 + i] = (uint8_t)s[i];
    }
    s_str[0] = (uint16_t)((TUSB_DESC_STRING << 8) | (2 * n + 2));
    return s_str;
}
