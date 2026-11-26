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
        }
        s_phys[i] = d;
    }
    apply_socd();

    bool fn = fn_held();
    bool changed = false;
    for (int i = 0; i < KEY_COUNT; i++) {
        if (s_down[i] == prev_down[i])
            continue;
        changed = true;
        if (s_down[i]) {
            uint16_t c = g_cfg.keymap[fn ? 1 : 0][i];
            if (fn && c == KC_TRNS) c = g_cfg.keymap[0][i];
            s_code[i] = c;
        }
        keys_on_change(i, s_down[i], s_code[i]);
        if (!s_down[i])
            s_code[i] = KC_NONE;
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
    for (int i = 0; i < KEY_COUNT; i++) {
        uint16_t c = s_code[i];
        if (s_down[i] && c >= 0x0004 && c <= 0x00E7)
            bits[c >> 3] |= (uint8_t)(1u << (c & 7));
    }
}

/* Most recently pressed consumer usage still held, or 0. */
uint16_t keys_consumer(void)
{
    uint16_t u = 0;
    uint32_t best = 0;
    for (int i = 0; i < KEY_COUNT; i++)
        if (s_down[i] && (s_code[i] & 0xF000) == KC_CONSUMER && s_press_seq[i] >= best) {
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
