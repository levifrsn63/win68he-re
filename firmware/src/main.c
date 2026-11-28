/*
 * open-win68he firmware.
 */
#include <string.h>
#include "tusb.h"
#include "board.h"
#include "system.h"
#include "scan.h"
#include "keys.h"
#include "keymap.h"
#include "control.h"
#include "usb_desc.h"
#include "leds.h"
#include "lighting.h"
#include "settings.h"
#include "script.h"

static void usb_hw_init(void)
{
    /* OTGHS clock + 48 MHz from PLLU (Artery AT-START-F405 reference). */
    crm_periph_clock_enable(CRM_OTGHS_PERIPH_CLOCK, TRUE);
    crm_pllu_output_set(TRUE);
    while (crm_flag_get(CRM_PLLU_STABLE_FLAG) != SET) {}
    crm_usb_clock_source_select(CRM_USB_CLOCK_SOURCE_PLLU);
    NVIC_SetPriority(OTGHS_IRQn, 4);
}

void OTGHS_IRQHandler(void) { tud_int_handler(BOARD_TUD_RHPORT); }

static int s_profile_key = -1;   /* profile requested by a KC_PROFILE key, handled in the main loop */

void keys_on_change(int key, bool down, uint16_t code)
{
    if (down && code >= KC_PROFILE && code < KC_PROFILE + PROFILES)
        s_profile_key = code - KC_PROFILE;
    lighting_key_event(key, down);
    if (down && code >= KC_LIGHT_NEXT && code <= KC_LIGHT_TOGGLE)
        lighting_action(code);
    if ((code & 0xFF00) == KC_SCRIPT)
        script_key(code & 0xFF, key, down);
}

/* ---- HID reports ---- */

static bool use_nkro(void)
{
    return g_cfg.nkro && tud_hid_n_get_protocol(ITF_KBD) == HID_PROTOCOL_REPORT;
}

static void keyboard_task(void)
{
    static uint8_t last_bits[32];
    static bool last_nkro;
    static bool dirty = true;
    static uint16_t last_consumer;

    if (keys_update())
        dirty = true;

    uint8_t bits[32];
    keys_usage_bitmap(bits);
    script_usage_bitmap(bits);
    if (memcmp(bits, last_bits, sizeof bits) != 0)
        dirty = true;

    bool nkro = use_nkro();
    if (nkro != last_nkro)
        dirty = true;

    if (dirty && tud_suspended()) {
        tud_remote_wakeup();
        return;
    }

    if (dirty) {
        uint8_t mods = bits[0xE0 >> 3];
        bool sent;
        if (nkro) {
            if (!tud_hid_n_ready(ITF_NKRO) || !tud_hid_n_ready(ITF_KBD)) return;
            uint8_t rep[NKRO_REPORT_SIZE];
            rep[0] = mods;
            memcpy(&rep[1], bits, 16);              /* usages 0x00..0x7F */
            sent = tud_hid_n_report(ITF_NKRO, 0, rep, sizeof rep);
            if (sent && !last_nkro) {               /* switching over: clear the boot interface */
                uint8_t none[6] = { 0 };
                tud_hid_n_keyboard_report(ITF_KBD, 0, 0, none);
            }
        } else {
            if (!tud_hid_n_ready(ITF_KBD)) return;
            uint8_t codes[6] = { 0 }, n = 0;
            for (int u = 4; u < 0xE0 && n < 6; u++)
                if (bits[u >> 3] & (1u << (u & 7)))
                    codes[n++] = (uint8_t)u;
            sent = tud_hid_n_keyboard_report(ITF_KBD, 0, mods, codes);
            if (sent && last_nkro && tud_hid_n_ready(ITF_NKRO)) {
                uint8_t rep[NKRO_REPORT_SIZE] = { 0 };
                tud_hid_n_report(ITF_NKRO, 0, rep, sizeof rep);
            }
        }
        if (sent) {
            script_report_sent();
            memcpy(last_bits, bits, sizeof bits);
            last_nkro = nkro;
            dirty = false;
        }
    }

    uint16_t cons = keys_consumer();
    if (!cons) cons = script_consumer();
    if (cons != last_consumer && tud_hid_n_ready(ITF_CONSUMER)) {
        if (tud_hid_n_report(ITF_CONSUMER, 0, &cons, 2))
            { last_consumer = cons; script_report_sent(); }
    }
}

/* Mouse (keys + scripts) and gamepad (analog keys) reports. */
static void pointer_task(void)
{
    static uint8_t last_buttons;
    if (tud_hid_n_ready(ITF_MOUSE)) {
        uint8_t sb; int8_t dx, dy, wheel;
        script_mouse(&sb, &dx, &dy, &wheel);
        uint8_t buttons = (uint8_t)(keys_mouse_buttons() | sb);
        if (buttons != last_buttons || dx || dy || wheel) {
            if (tud_hid_n_mouse_report(ITF_MOUSE, 0, buttons, dx, dy, wheel, 0)) last_buttons = buttons;
        }
    }
    static int8_t last_axes[6];
    static uint16_t last_pad_buttons;
    if (tud_hid_n_ready(ITF_GAMEPAD)) {
        int8_t a[6]; uint16_t b;
        keys_gamepad(a, &b);
        script_gamepad(a, &b);
        if (memcmp(a, last_axes, sizeof a) || b != last_pad_buttons) {
            /* x, y = left stick; z, rz = right stick; rx, ry = triggers */
            if (tud_hid_n_gamepad_report(ITF_GAMEPAD, 0, a[0], a[1], a[2], a[3], a[4], a[5], 0, b)) {
                memcpy(last_axes, a, sizeof a);
                last_pad_buttons = b;
            }
        }
    }
}

/* Profile switches and script "save" write flash, so they run here rather than inside key/script code. */
static void profile_task(void)
{
    int n = script_take_profile_request();
    if (s_profile_key >= 0) { n = s_profile_key; s_profile_key = -1; }
    if (n >= 0 && n != g_cfg.profile) {
        if (settings_switch_profile(n)) lighting_profile_flash(n);
    }
    if (script_take_save_request()) settings_save();
}

void tud_hid_set_report_cb(uint8_t itf, uint8_t report_id, hid_report_type_t type,
                           uint8_t const *buf, uint16_t len)
{
    (void)report_id;
    if (itf == ITF_VENDOR && type != HID_REPORT_TYPE_FEATURE) {
        control_on_report(buf, len);
    } else if (itf == ITF_KBD && type == HID_REPORT_TYPE_OUTPUT && len >= 1) {
        lighting_set_caps((buf[len - 1] & KEYBOARD_LED_CAPSLOCK) != 0);
    }
}

uint16_t tud_hid_get_report_cb(uint8_t itf, uint8_t report_id, hid_report_type_t type,
                               uint8_t *buf, uint16_t reqlen)
{
    (void)itf; (void)report_id; (void)type; (void)buf; (void)reqlen;
    return 0;
}

int main(void)
{
    system_init();
    settings_init();
    usb_name_init();
    script_init();
    scan_init();
    leds_init();
    usb_hw_init();

    tusb_rhport_init_t dev_init = { .role = TUSB_ROLE_DEVICE, .speed = TUSB_SPEED_AUTO };
    tusb_init(BOARD_TUD_RHPORT, &dev_init);

    for (;;) {
        tud_task();
        keyboard_task();
        control_task();
        script_task();
        pointer_task();
        profile_task();
        lighting_task();
    }
}
