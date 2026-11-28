/*
 * Analog key engine.
 *
 *   raw (12-bit, falls when pressed) -> travel 0..255 using rest (sampled at boot) and bottom (learned)
 *   -> dead zones -> normal or rapid-trigger state machine -> SOCD -> layer resolution -> output state
 */
#include <string.h>
#include "keys.h"
#include "keymap.h"
#include "scan.h"
#include "settings.h"
#include "script.h"
#include "system.h"

#define CAL_FRAMES        64
#define DEFAULT_SWING     900u     /* measured: ~840..1010 counts rest -> bottom */
#define MIN_SWING         300u
#define BOTTOM_LEARN_GAP  6u

static uint16_t s_raw[SCAN_PHASES][SCAN_CHANNELS];
static uint32_t s_rest_acc[KEY_COUNT];
static uint16_t s_rest[KEY_COUNT];
static uint8_t  s_travel[KEY_COUNT];
static uint8_t  s_phys[KEY_COUNT];      /* after analog logic, before SOCD */
static uint8_t  s_down[KEY_COUNT];      /* after SOCD */
static uint8_t  s_armed[KEY_COUNT], s_ext[KEY_COUNT];
static uint16_t s_code[KEY_COUNT];      /* code latched at press time */
static uint32_t s_press_seq[KEY_COUNT], s_seq;
static uint32_t s_cal_frames, s_last_frame;
static bool     s_bottom_dirty;
/* mod-tap: 0 idle, 1 undecided, 2 holding the modifier, 3 sending the tap */
static uint8_t  s_mt[KEY_COUNT];
static uint16_t s_mt_code[KEY_COUNT];
static uint32_t s_mt_t[KEY_COUNT];
#define MT_TAP_MS 15

static uint16_t bottom_of(int i)
{
    uint16_t b = g_cfg.bottom[i];
    if (b == 0 || b + MIN_SWING > s_rest[i])
        b = s_rest[i] > DEFAULT_SWING ? s_rest[i] - DEFAULT_SWING : 0;
    return b;
}

static uint8_t travel_of(int i, uint16_t raw)
{
    uint16_t rest = s_rest[i], bot = bottom_of(i);
    if (raw >= rest) return 0;
    if (raw <= bot) return 255;
    uint32_t t = (uint32_t)(rest - raw) * 255u / (rest - bot);
    return t > 255 ? 255 : (uint8_t)t;
}

static uint8_t analog_step(int i, uint8_t t)
{
    const key_cfg_t *c = &g_cfg.key[i];
    if (t <= c->dz_top) t = 0;
    if (t >= 255 - c->dz_bottom) t = 255;
    s_travel[i] = t;

    uint8_t act = c->actuation ? c->actuation : 1;
    uint8_t rel = c->release < act ? c->release : (act > 4 ? act - 4 : 0);
    uint8_t down = s_phys[i];

    if (c->rt_press == 0) {                       /* normal */
        if (!down && t >= act) down = 1;
        else if (down && t < rel) down = 0;
        return down;
    }

    /* rapid trigger */
    bool continuous = c->flags & 1;
    if (!s_armed[i]) {
        if (t >= act) { s_armed[i] = 1; down = 1; s_ext[i] = t; }
        return down;
    }
    if ((continuous && t == 0) || (!continuous && t < rel)) {
        s_armed[i] = 0;
        return 0;
    }
    uint8_t rt_rel = c->rt_release ? c->rt_release : c->rt_press;
    if (down) {
        if (t > s_ext[i]) s_ext[i] = t;
        else if (s_ext[i] - t >= rt_rel) { down = 0; s_ext[i] = t; }
    } else {
        if (t < s_ext[i]) s_ext[i] = t;
        else if (t - s_ext[i] >= c->rt_press) { down = 1; s_ext[i] = t; }
    }
    return down;
}

static void apply_socd(void)
{
    memcpy(s_down, s_phys, sizeof s_down);
    for (int p = 0; p < SOCD_PAIRS; p++) {
        const socd_pair_t *q = &g_cfg.socd[p];
        if (!q->mode || q->a >= KEY_COUNT || q->b >= KEY_COUNT || !s_phys[q->a] || !s_phys[q->b])
            continue;
        bool a_newer = s_press_seq[q->a] > s_press_seq[q->b];
        switch (q->mode) {
        case 1: s_down[a_newer ? q->b : q->a] = 0; break;           /* last input wins */
        case 2: s_down[q->a] = s_down[q->b] = 0; break;              /* neutral */
        case 3: s_down[a_newer ? q->a : q->b] = 0; break;           /* first input wins */
        case 4:                                                      /* deeper press wins */
            if (s_travel[q->a] != s_travel[q->b]) s_down[s_travel[q->a] < s_travel[q->b] ? q->a : q->b] = 0;
            break;
        }
    }
}

static bool fn_held(void)
{
    for (int i = 0; i < KEY_COUNT; i++)
        if (s_down[i] && s_code[i] == KC_FN)
            return true;
    return false;
}

bool keys_update(void)
{
    uint32_t f = scan_frames();
    if (f == s_last_frame)
        return false;
    s_last_frame = f;
    scan_snapshot(s_raw);

    if (s_cal_frames < CAL_FRAMES) {
        for (int i = 0; i < KEY_COUNT; i++)
            s_rest_acc[i] += s_raw[g_keys[i].phase][g_keys[i].channel];
        if (++s_cal_frames == CAL_FRAMES)
            for (int i = 0; i < KEY_COUNT; i++)
                s_rest[i] = (uint16_t)(s_rest_acc[i] / CAL_FRAMES);
        return false;
    }

    uint8_t prev_down[KEY_COUNT];
    memcpy(prev_down, s_down, sizeof prev_down);

    for (int i = 0; i < KEY_COUNT; i++) {
        uint16_t raw = s_raw[g_keys[i].phase][g_keys[i].channel];
        if (raw > RAW_INVALID_ABOVE) raw = s_rest[i];
        /* learn bottom-out: only deeper than the current estimate and plausibly a real press */
        uint16_t bot = bottom_of(i);
        if (raw + BOTTOM_LEARN_GAP < bot && raw + MIN_SWING < s_rest[i]) {
            g_cfg.bottom[i] = raw + BOTTOM_LEARN_GAP / 2;
            s_bottom_dirty = true;
        }
        uint8_t d = analog_step(i, travel_of(i, raw));
        if (d && !s_phys[i]) {
            s_press_seq[i] = ++s_seq;
            script_input(i);
        } else if (!d && s_phys[i]) {
            script_release(i);
        }
        s_phys[i] = d;
    }
    apply_socd();

    bool fn = fn_held();
    bool changed = false;
    uint32_t now = millis();
    for (int i = 0; i < KEY_COUNT; i++) {
        if (s_down[i] == prev_down[i])
            continue;
        changed = true;
        if (s_down[i]) {
            uint16_t c = g_cfg.keymap[fn ? 1 : 0][i];
            if (fn && c == KC_TRNS) c = g_cfg.keymap[0][i];
            s_code[i] = c;
            /* another key going down settles every undecided mod-tap as "hold" */
            for (int k = 0; k < KEY_COUNT; k++)
                if (s_mt[k] == 1) s_mt[k] = 2;
            if ((c & 0xF000) == KC_MODTAP) { s_mt[i] = 1; s_mt_code[i] = c; s_mt_t[i] = now; }
        } else if ((s_code[i] & 0xF000) == KC_MODTAP) {
            if (s_mt[i] == 1) { s_mt[i] = 3; s_mt_t[i] = now; }   /* released in time: tap */
            else s_mt[i] = 0;
        }
        /* Fn + Up (held together) toggles scripts and macros */
        if (s_down[i] && fn && g_keys[i].usage == 0x52)
            script_set_enabled(!script_enabled());
        keys_on_change(i, s_down[i], s_code[i]);
        if (!s_down[i])
            s_code[i] = KC_NONE;
    }
    for (int i = 0; i < KEY_COUNT; i++) {
        if (s_mt[i] == 1 && now - s_mt_t[i] >= TAPPING_TERM_MS) { s_mt[i] = 2; changed = true; }
        else if (s_mt[i] == 3 && now - s_mt_t[i] >= MT_TAP_MS) { s_mt[i] = 0; changed = true; }
    }
    return changed;
}

bool keys_calibrated(void) { return s_cal_frames >= CAL_FRAMES; }
bool keys_bottom_dirty(void) { bool d = s_bottom_dirty; s_bottom_dirty = false; return d; }

void keys_recalibrate(void)
{
    memset(s_rest_acc, 0, sizeof s_rest_acc);
    s_cal_frames = 0;
}

void keys_clear_bottom(void)
{
    memset(g_cfg.bottom, 0, sizeof g_cfg.bottom);
}

/* Keyboard usages currently held: bitmap of 256 usages (modifiers 0xE0..0xE7 included). */
void keys_usage_bitmap(uint8_t bits[32])
{
    memset(bits, 0, 32);
#define SET(u) do { uint16_t u_ = (u); if (u_ >= 0x0004 && u_ <= 0x00E7) bits[u_ >> 3] |= (uint8_t)(1u << (u_ & 7)); } while (0)
    for (int i = 0; i < KEY_COUNT; i++) {
        uint16_t c = s_code[i];
        if (s_mt[i] == 2) SET(0xE0 + ((s_mt_code[i] >> 8) & 7));
        else if (s_mt[i] == 3) SET(s_mt_code[i] & 0xFF);
        if (!s_down[i] || script_blocked(i)) continue;
        if ((c & 0xF000) == KC_DKS) {
            const dks_slot_t *d = &g_cfg.dks[(c & 0xFF) % DKS_SLOTS];
            bool deep = d->deep && s_travel[i] >= d->deep;
            if (!(deep && d->mode == 1)) SET(d->a);
            if (deep) SET(d->b);
        } else {
            SET(c);
        }
    }
#undef SET
}

/* Gamepad: axes -127..127 (triggers 0..127) from press depth, buttons from held keys (base layer). */
void keys_gamepad(int8_t axes[6], uint16_t *buttons)
{
    int32_t a[6] = { 0 };
    uint16_t b = 0;
    for (int i = 0; i < KEY_COUNT; i++) {
        uint16_t c = g_cfg.keymap[0][i];
        if (script_blocked(i)) continue;
        if ((c & 0xFF00) == KC_PAD_AXIS) {
            int axis = (c >> 1) & 7;
            if (axis < 6) a[axis] += (c & 1 ? -1 : 1) * (int32_t)s_travel[i] * 127 / 255;
        } else if ((c & 0xFF00) == KC_PAD_BUTTON && s_down[i]) {
            b |= (uint16_t)(1u << (c & 15));
        }
    }
    for (int k = 0; k < 6; k++) {
        int32_t lo = k >= 4 ? 0 : -127;
        axes[k] = (int8_t)(a[k] < lo ? lo : a[k] > 127 ? 127 : a[k]);
    }
    *buttons = b;
}

/* Mouse buttons held by keys mapped to KC_MOUSE..KC_MOUSE+4. */
uint8_t keys_mouse_buttons(void)
{
    uint8_t m = 0;
    for (int i = 0; i < KEY_COUNT; i++)
        if (s_down[i] && !script_blocked(i) && s_code[i] >= KC_MOUSE && s_code[i] <= KC_MOUSE + 4)
            m |= (uint8_t)(1u << (s_code[i] - KC_MOUSE));
    return m;
}

/* Most recently pressed consumer usage still held, or 0. */
uint16_t keys_consumer(void)
{
    uint16_t u = 0;
    uint32_t best = 0;
    for (int i = 0; i < KEY_COUNT; i++)
        if (s_down[i] && !script_blocked(i) && (s_code[i] & 0xF000) == KC_CONSUMER && s_press_seq[i] >= best) {
            best = s_press_seq[i];
            u = s_code[i] & 0x0FFF;
        }
    return u;
}

const uint16_t *keys_rest(void) { return s_rest; }
uint16_t keys_bottom(int i) { return bottom_of(i); }
uint8_t keys_travel(int i) { return s_travel[i]; }
uint16_t keys_raw(int phase, int channel) { return s_raw[phase][channel]; }
bool keys_is_down(int i) { return s_down[i] != 0; }
