/*
 * Vendor HID control protocol — interface 1, 64-byte reports, no report ID.
 * Request [0]=cmd, reply [0]=cmd [1]=status (0 ok, 1 bad args, 0xFF unknown). Multi-byte values little-endian.
 *
 *   01 INFO                      [2..3] proto, [4..7] frames, [8] calibrated, [9] keys, [10] layers,
 *                                [11] socd pairs, [12] light modes, [13..15] fw major.minor.patch
 *   02 RAW      ph               [2] ph, [4..35] 16 x u16
 *   03 KEYS     first            [2] first [3] n, per key: u16 rest, u16 bottom, u16 raw, u8 down (n <= 8)
 *   04 TRAVEL   first            [2] first [3] n, [4..12] down bitmap (all keys), [13..] travel (n <= 51)
 *   10 KEYCFG_GET first          [2] first [3] n, n x 8 B key_cfg_t (n <= 7)
 *   11 KEYCFG_SET first n data   (n <= 7), reply as GET
 *   12 KEYMAP_GET layer first    [2] layer [3] first [4] n, n x u16 (n <= 28)
 *   13 KEYMAP_SET layer first n data
 *   14 SOCD_GET                  [2..17] 4 x {a, b, mode, 0}
 *   15 SOCD_SET  16 B
 *   16 MISC_GET                  [2] nkro
 *   17 MISC_SET  nkro
 *   20 LIGHT_GET                 [2..13] light_cfg_t (12 B)
 *   21 LIGHT_SET 12 B
 *   22 COLORS_GET first          [2] first [3] n, n x rgb (n <= 20)
 *   23 COLORS_SET first n rgb..
 *   30 SAVE                      [2] 1 if written
 *   31 DEFAULTS                  (RAM only — follow with SAVE)
 *   32 RECALIBRATE               re-sample rest values (keys released)
 *   33 CLEAR_BOTTOM              forget learned bottom-out values
 *   40 SCRIPT_BEGIN len16            stage an upload (stops running scripts)
 *   41 SCRIPT_DATA off16 n data       n <= 56
 *   42 SCRIPT_COMMIT                  [2] 0 ok / error code; validates CRC, writes flash
 *   43 SCRIPT_READ off16              [2..3] blob length, [4] n, [5..] data (n <= 56)
 *   44 SCRIPT_RUN  n                  run script n's press handler
 *   45 SCRIPT_STOP                    stop all scripts, clear script LEDs
 *   7E BOOT "BOOT"               reboot into the stock bootloader (invalidates app header)
 */
#include <string.h>
#include "tusb.h"
#include "board.h"
#include "control.h"
#include "keys.h"
#include "keymap.h"
#include "lighting.h"
#include "scan.h"
#include "settings.h"
#include "system.h"
#include "usb_desc.h"
#include "script.h"

#define PROTO_VERSION 8
#define FW_MAJOR 0
#define FW_MINOR 9
#define FW_PATCH 0

static uint8_t s_resp[VENDOR_REPORT_SIZE];
static volatile bool s_reboot_to_bl;
static bool s_save_pending;

static void put16(uint8_t *p, uint16_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); }
static void put32(uint8_t *p, uint32_t v) { put16(p, (uint16_t)v); put16(p + 2, (uint16_t)(v >> 16)); }
static uint16_t get16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }

static int clamp_n(int first, int n, int max_n, int total)
{
    if (first >= total) return 0;
    if (n > max_n) n = max_n;
    if (first + n > total) n = total - first;
    return n;
}

static void handle(const uint8_t *q, uint16_t len)
{
    uint8_t *r = s_resp;
    memset(r, 0, VENDOR_REPORT_SIZE);
    r[0] = len ? q[0] : 0;

    switch (r[0]) {
    case 0x01:
        put16(&r[2], PROTO_VERSION);
        put32(&r[4], scan_frames());
        r[8] = keys_calibrated(); r[9] = KEY_COUNT; r[10] = LAYERS; r[11] = SOCD_PAIRS;
        r[12] = LIGHT_MODE_COUNT; r[13] = FW_MAJOR; r[14] = FW_MINOR; r[15] = FW_PATCH;
        r[16] = script_running(); put16(&r[17], script_blob_len());
        break;

    case 0x02: {
        uint8_t ph = q[1];
        if (ph >= SCAN_PHASES) { r[1] = 1; break; }
        r[2] = ph;
        for (int c = 0; c < SCAN_CHANNELS; c++)
            put16(&r[4 + 2 * c], keys_raw(ph, c));
        break;
    }
    case 0x03: {
        int first = q[1], n = clamp_n(first, 8, 8, KEY_COUNT);
        r[2] = first; r[3] = n;
        for (int k = 0; k < n; k++) {
            int i = first + k;
            uint8_t *p = &r[4 + 7 * k];
            put16(p, keys_rest()[i]); put16(p + 2, keys_bottom(i));
            put16(p + 4, keys_raw(g_keys[i].phase, g_keys[i].channel));
            p[6] = keys_is_down(i);
        }
        break;
    }
    case 0x04: {
        int first = q[1], n = clamp_n(first, 51, 51, KEY_COUNT);
        r[2] = first; r[3] = n;
        for (int i = 0; i < KEY_COUNT; i++)
            if (keys_is_down(i)) r[4 + (i >> 3)] |= (uint8_t)(1u << (i & 7));
        for (int k = 0; k < n; k++)
            r[13 + k] = keys_travel(first + k);
        break;
    }
    case 0x11: {
        int first = q[1], n = clamp_n(first, q[2], 7, KEY_COUNT);
        for (int k = 0; k < n; k++)
            memcpy(&g_cfg.key[first + k], &q[3 + 8 * k], sizeof(key_cfg_t));
    }   /* fallthrough */
    case 0x10: {
        int first = q[1], n = clamp_n(first, 7, 7, KEY_COUNT);
        r[2] = first; r[3] = n;
        memcpy(&r[4], &g_cfg.key[first], n * sizeof(key_cfg_t));
        break;
    }
    case 0x13: {
        int layer = q[1], first = q[2];
        if (layer >= LAYERS) { r[1] = 1; break; }
        int n = clamp_n(first, q[3], 28, KEY_COUNT);
        for (int k = 0; k < n; k++)
            g_cfg.keymap[layer][first + k] = get16(&q[4 + 2 * k]);
    }   /* fallthrough */
    case 0x12: {
        int layer = q[1], first = q[2];
        if (layer >= LAYERS) { r[1] = 1; break; }
        int n = clamp_n(first, 28, 28, KEY_COUNT);
        r[2] = layer; r[3] = first; r[4] = n;
        for (int k = 0; k < n; k++)
            put16(&r[5 + 2 * k], g_cfg.keymap[layer][first + k]);
        break;
    }
    case 0x15:
        for (int p = 0; p < SOCD_PAIRS; p++) {
            g_cfg.socd[p].a = q[1 + 4 * p];
            g_cfg.socd[p].b = q[2 + 4 * p];
            g_cfg.socd[p].mode = q[3 + 4 * p] <= 4 ? q[3 + 4 * p] : 0;
        }
        /* fallthrough */
    case 0x14:
        for (int p = 0; p < SOCD_PAIRS; p++) {
            r[2 + 4 * p] = g_cfg.socd[p].a; r[3 + 4 * p] = g_cfg.socd[p].b; r[4 + 4 * p] = g_cfg.socd[p].mode;
        }
        break;
    case 0x17:
        g_cfg.nkro = q[1] ? 1 : 0;
        /* fallthrough */
    case 0x16:
        r[2] = g_cfg.nkro;
        break;
    case 0x21:
        if (q[1] < LIGHT_MODE_COUNT) {
            memcpy(&g_cfg.light, &q[1], sizeof(light_cfg_t));
            if (g_cfg.light.speed < 1) g_cfg.light.speed = 1;
            if (g_cfg.light.speed > 10) g_cfg.light.speed = 10;
        } else {
            r[1] = 1;
        }
        /* fallthrough */
    case 0x20:
        memcpy(&r[2], &g_cfg.light, sizeof(light_cfg_t));
        break;
    case 0x23: {
        int first = q[1], n = clamp_n(first, q[2], 20, KEY_COUNT);
        memcpy(&g_cfg.color[first], &q[3], 3 * n);
    }   /* fallthrough */
    case 0x22: {
        int first = q[1], n = clamp_n(first, 20, 20, KEY_COUNT);
        r[2] = first; r[3] = n;
        memcpy(&r[4], &g_cfg.color[first], 3 * n);
        break;
    }
    case 0x30:
        s_save_pending = true;        /* done from the main loop, after the reply went out */
        r[2] = 1;
        break;
    case 0x31: settings_defaults(); break;
    case 0x32: keys_recalibrate(); break;
    case 0x33: keys_clear_bottom(); break;
    case 0x35: {
        const unsigned n = len >= 2 ? q[1] : 255;
        if (n >= sizeof g_cfg.usb_name || len < 2 + n) { r[1] = 1; break; }
        for (unsigned i = 0; i < n; i++)
            if (q[2 + i] < 32 || q[2 + i] > 126) r[1] = 1;
        if (r[1]) break;
        char previous[sizeof g_cfg.usb_name];
        memcpy(previous, g_cfg.usb_name, sizeof previous);
        memset(g_cfg.usb_name, 0, sizeof g_cfg.usb_name);
        memcpy(g_cfg.usb_name, &q[2], n);
        if (memcmp(previous, g_cfg.usb_name, sizeof previous) && !settings_save()) {
            memcpy(g_cfg.usb_name, previous, sizeof previous);
            r[1] = 2;
        }
        break;
    }
    case 0x34:
        memcpy(&r[2], g_cfg.usb_name, sizeof g_cfg.usb_name);
        break;
    case 0x40: r[2] = script_upload_begin(get16(&q[1])) ? 0 : 1; r[1] = r[2]; break;
    case 0x41: {
        uint8_t n = q[3] > 56 ? 56 : q[3];
        r[1] = script_upload_data(get16(&q[1]), &q[4], n) ? 0 : 1;
        break;
    }
    case 0x42: r[2] = (uint8_t)script_upload_commit(); r[1] = r[2] ? 1 : 0; break;
    case 0x43: {
        uint16_t off = get16(&q[1]), total = script_blob_len();
        uint8_t n = off < total ? (total - off > 56 ? 56 : (uint8_t)(total - off)) : 0;
        put16(&r[2], total); r[4] = n;
        memcpy(&r[5], script_blob() + off, n);
        break;
    }
    case 0x44: script_run(q[1]); break;
    case 0x45: script_stop_all(); break;
    case 0x19: {                                   /* DKS_SET slot a16 b16 deep mode */
        uint8_t n = q[1];
        if (n >= DKS_SLOTS) { r[1] = 1; break; }
        g_cfg.dks[n] = (dks_slot_t){ .a = get16(&q[2]), .b = get16(&q[4]), .deep = q[6], .mode = q[7] ? 1 : 0 };
    }   /* fallthrough */
    case 0x18: {                                   /* DKS_GET slot */
        uint8_t n = q[1];
        if (n >= DKS_SLOTS) { r[1] = 1; break; }
        r[2] = n; put16(&r[3], g_cfg.dks[n].a); put16(&r[5], g_cfg.dks[n].b); r[7] = g_cfg.dks[n].deep; r[8] = g_cfg.dks[n].mode;
        break;
    }
    case 0x26: lighting_set_audio(&q[1]); break;   /* AUDIO 16 bands */
    case 0x51:                                     /* PROFILE_SWITCH n */
        if (q[1] >= PROFILES) { r[1] = 1; break; }
        if (q[1] != g_cfg.profile) {
            if (settings_switch_profile(q[1])) lighting_profile_flash(q[1]); else r[1] = 2;
        }
        /* fallthrough */
    case 0x50: r[2] = g_cfg.profile; r[3] = PROFILES; break;   /* PROFILE_GET */
    case 0x7E:
        if (len >= 5 && memcmp(&q[1], "BOOT", 4) == 0) s_reboot_to_bl = true;
        else r[1] = 1;
        break;
    default:
        r[1] = 0xFF;
        break;
    }
    tud_hid_n_report(ITF_VENDOR, 0, r, VENDOR_REPORT_SIZE);
}

void control_on_report(const uint8_t *buf, uint16_t len) { handle(buf, len); }

static void reboot_to_bootloader(void)
{
    __disable_irq();
    flash_unlock();
    flash_sector_erase(APP_HEADER_ADDR);   /* invalidates magic -> bootloader stays in IAP mode */
    flash_lock();
    NVIC_SystemReset();
}

void control_task(void)
{
    static uint32_t reboot_at, bottom_save_at;
    uint32_t now = millis();

    if (s_save_pending && tud_hid_n_ready(ITF_VENDOR)) {
        s_save_pending = false;
        settings_save();
    }
    /* persist newly learned bottom-out values, at most once a minute */
    if (keys_bottom_dirty() && !bottom_save_at)
        bottom_save_at = now + 60000u;
    if (bottom_save_at && (int32_t)(now - bottom_save_at) >= 0) {
        bottom_save_at = 0;
        settings_save();
    }
    if (s_reboot_to_bl) {
        if (!reboot_at) reboot_at = now + 50;
        if ((int32_t)(now - reboot_at) >= 0)
            reboot_to_bootloader();
    }
}
