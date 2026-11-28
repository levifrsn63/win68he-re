/*
 * Lighting effects, configured by g_cfg.light.
 *   modes: OFF SOLID WAVE CYCLE BREATHE REACTIVE RIPPLE CUSTOM
 *   flags bit0: reactive overlay (key flash in colour 2 on top of any mode)
 * Current limit: WS2812 ~20 mA per channel at 255; frames are scaled to stay under LED_BUDGET_MA.
 */
#include <string.h>
#include "lighting.h"
#include "leds.h"
#include "keymap.h"
#include "settings.h"
#include "system.h"
#include "script.h"

#define LED_BUDGET_MA   350u
#define MA_PER_CH_FULL  20u
#define FRAME_MS        10u
#define RIPPLES         8

static uint8_t  s_heat[KEY_COUNT];
static uint16_t s_count[KEY_COUNT];            /* heatmap: recent presses per key */
static uint8_t  s_audio[16];                   /* audio bands from the host, 0..255 */
static uint32_t s_audio_at;
static uint32_t s_flash_until;                 /* profile switch indicator */
static uint8_t  s_flash_profile;

void lighting_set_audio(const uint8_t bands[16]) { memcpy(s_audio, bands, 16); s_audio_at = millis(); }
void lighting_profile_flash(int n) { s_flash_profile = (uint8_t)n; s_flash_until = millis() + 700; }
static uint32_t s_last, s_last_input;
static uint32_t s_phase;
static struct { uint8_t x4, y; uint32_t t0; } s_rip[RIPPLES];
static uint8_t  s_rip_next;
static bool     s_enabled = true;
static bool     s_caps;

void lighting_set_caps(bool on) { s_caps = on; }

static void hsv(uint16_t h, uint8_t v, uint8_t *r, uint8_t *g, uint8_t *b)
{
    uint8_t seg = (h >> 8) % 6, f = h & 0xFF;
    uint8_t up = (uint16_t)v * f >> 8, dn = (uint16_t)v * (255 - f) >> 8;
    switch (seg) {
    case 0: *r = v;  *g = up; *b = 0;  break;
    case 1: *r = dn; *g = v;  *b = 0;  break;
    case 2: *r = 0;  *g = v;  *b = up; break;
    case 3: *r = 0;  *g = dn; *b = v;  break;
    case 4: *r = up; *g = 0;  *b = v;  break;
    default:*r = v;  *g = 0;  *b = dn; break;
    }
}

static inline uint8_t sc(uint8_t a, uint8_t b) { return (uint16_t)a * b / 255; }
static inline uint8_t qadd(uint8_t a, uint8_t b) { uint16_t s = a + b; return s > 255 ? 255 : s; }

void lighting_key_event(int key, bool down)
{
    s_last_input = millis();
    if (!down || (unsigned)key >= KEY_COUNT)
        return;
    s_heat[key] = 255;
    s_count[key] = s_count[key] > 960 ? 1000 : s_count[key] + 40;
    s_rip[s_rip_next].x4 = g_keys[key].x4;
    s_rip[s_rip_next].y = g_keys[key].y;
    s_rip[s_rip_next].t0 = millis() | 1;
    s_rip_next = (s_rip_next + 1) % RIPPLES;
}

void lighting_action(uint16_t code)
{
    light_cfg_t *l = &g_cfg.light;
    switch (code) {
    case KC_LIGHT_NEXT:   l->mode = (l->mode + 1) % LIGHT_MODE_COUNT; break;
    case KC_LIGHT_PREV:   l->mode = (l->mode + LIGHT_MODE_COUNT - 1) % LIGHT_MODE_COUNT; break;
    case KC_BRIGHT_UP:    l->brightness = l->brightness > 223 ? 255 : l->brightness + 32; break;
    case KC_BRIGHT_DOWN:  l->brightness = l->brightness < 32 ? 0 : l->brightness - 32; break;
    case KC_SPEED_UP:     if (l->speed < 10) l->speed++; break;
    case KC_SPEED_DOWN:   if (l->speed > 1) l->speed--; break;
    case KC_LIGHT_TOGGLE: s_enabled = !s_enabled; break;
    default: break;
    }
}

static uint8_t isqrt16(uint32_t v)
{
    uint32_t r = 0, b = 1u << 14;
    while (b > v) b >>= 2;
    while (b) {
        if (v >= r + b) { v -= r + b; r = (r >> 1) + b; } else r >>= 1;
        b >>= 2;
    }
    return r > 255 ? 255 : (uint8_t)r;
}

/* ripple intensity at a key: ring radius grows with time, fades over ~1 s */
static uint8_t ripple_at(int i, uint32_t now, uint8_t speed)
{
    uint8_t best = 0;
    for (int k = 0; k < RIPPLES; k++) {
        if (!s_rip[k].t0) continue;
        uint32_t age = now - s_rip[k].t0;
        if (age > 1200) { s_rip[k].t0 = 0; continue; }
        int dx = (int)g_keys[i].x4 - s_rip[k].x4;          /* quarter units */
        int dy = ((int)g_keys[i].y - s_rip[k].y) * 4;
        uint8_t d = isqrt16((uint32_t)(dx * dx + dy * dy)); /* quarter units */
        uint32_t radius = age * (2 + speed) / 25;            /* quarter units */
        int diff = (int)d - (int)radius; if (diff < 0) diff = -diff;
        if (diff < 6) {
            uint8_t v = (uint8_t)((6 - diff) * 255 / 6);
            v = sc(v, (uint8_t)(255 - age * 255 / 1200));
            if (v > best) best = v;
        }
    }
    return best;
}

void lighting_task(void)
{
    uint32_t now = millis();
    if (now - s_last < FRAME_MS || leds_busy())
        return;
    s_last = now;

    const light_cfg_t *l = &g_cfg.light;
    s_phase += l->speed * 3u;
    bool asleep = l->sleep_min && (now - s_last_input) > (uint32_t)l->sleep_min * 60000u;
    bool on = s_enabled && !asleep;

    static uint8_t rgb[KEY_COUNT][3];
    uint32_t sum = 0;

    for (int i = 0; i < KEY_COUNT; i++) {
        uint8_t r = 0, g = 0, b = 0;
        uint8_t x4 = g_keys[i].x4, y = g_keys[i].y;
        switch (on ? l->mode : LIGHT_OFF) {
        case LIGHT_SOLID:
            r = l->c1[0]; g = l->c1[1]; b = l->c1[2];
            break;
        case LIGHT_WAVE:
            hsv((uint16_t)((x4 * 24 + y * 32 + s_phase) % 1536), 255, &r, &g, &b);
            break;
        case LIGHT_CYCLE:
            hsv((uint16_t)(s_phase % 1536), 255, &r, &g, &b);
            break;
        case LIGHT_BREATHE: {
            uint16_t t = s_phase % 512;
            uint8_t lvl = t < 256 ? t : 511 - t;
            lvl = sc(lvl, lvl);                          /* gamma-ish */
            r = sc(l->c1[0], lvl); g = sc(l->c1[1], lvl); b = sc(l->c1[2], lvl);
            break;
        }
        case LIGHT_REACTIVE:
            r = sc(l->c1[0], 24); g = sc(l->c1[1], 24); b = sc(l->c1[2], 24);
            r = qadd(r, sc(l->c2[0], s_heat[i]));
            g = qadd(g, sc(l->c2[1], s_heat[i]));
            b = qadd(b, sc(l->c2[2], s_heat[i]));
            break;
        case LIGHT_RIPPLE: {
            uint8_t v = ripple_at(i, now, l->speed);
            r = qadd(sc(l->c1[0], 16), sc(l->c2[0], v));
            g = qadd(sc(l->c1[1], 16), sc(l->c2[1], v));
            b = qadd(sc(l->c1[2], 16), sc(l->c2[2], v));
            break;
        }
        case LIGHT_CUSTOM:
            r = g_cfg.color[i][0]; g = g_cfg.color[i][1]; b = g_cfg.color[i][2];
            break;
        case LIGHT_HEATMAP: {                     /* cold blue -> hot red with use */
            uint16_t c = s_count[i];
            if (c) hsv((uint16_t)(1024 - (uint32_t)c * 1024 / 1000), 255, &r, &g, &b);
            else { r = 0; g = 0; b = 24; }
            break;
        }
        case LIGHT_AUDIO: {                       /* spectrum bars, bottom row = loudest */
            bool live = now - s_audio_at < 2000;
            uint8_t level = live ? s_audio[(g_keys[i].x4 * 16 / 65) & 15] : 0;
            uint8_t need = (uint8_t)((4 - y) * 51);
            if (live && level > need) {
                uint8_t t = (uint8_t)(y * 63);
                r = (uint8_t)((l->c2[0] * (255 - t) + l->c1[0] * t) / 255);
                g = (uint8_t)((l->c2[1] * (255 - t) + l->c1[1] * t) / 255);
                b = (uint8_t)((l->c2[2] * (255 - t) + l->c1[2] * t) / 255);
            } else { r = sc(l->c1[0], 18); g = sc(l->c1[1], 18); b = sc(l->c1[2], 18); }
            break;
        }
        default:
            break;
        }
        if (on && (l->flags & 1) && l->mode != LIGHT_REACTIVE) {
            r = qadd(r, sc(l->c2[0], s_heat[i]));
            g = qadd(g, sc(l->c2[1], s_heat[i]));
            b = qadd(b, sc(l->c2[2], s_heat[i]));
        }
        uint8_t srgb[3];
        if (script_led(i, srgb)) { r = srgb[0]; g = srgb[1]; b = srgb[2]; }   /* scripts win */
        if ((int32_t)(s_flash_until - now) > 0 && g_keys[i].usage >= 0x1E && g_keys[i].usage <= 0x21) {
            uint8_t v = g_keys[i].usage - 0x1E == s_flash_profile ? 255 : 30;   /* 1..4 show the profile */
            r = g = b = v;
        }
        if (s_count[i] && (now & 3) == 0) s_count[i]--;        /* heatmap cools over ~40 s */
        if (s_heat[i]) {
            uint8_t d = 4 + l->speed * 2;
            s_heat[i] = s_heat[i] > d ? s_heat[i] - d : 0;
        }
        r = sc(r, l->brightness); g = sc(g, l->brightness); b = sc(b, l->brightness);
        if (s_caps && g_keys[i].usage == 0x39) {           /* Caps Lock indicator */
            uint8_t v = l->brightness > 96 ? l->brightness : 96;
            r = g = b = v;
        }
        rgb[i][0] = r; rgb[i][1] = g; rgb[i][2] = b;
        sum += r + g + b;
    }

    uint32_t ma = sum * MA_PER_CH_FULL / 255;
    uint32_t k = ma > LED_BUDGET_MA ? (LED_BUDGET_MA * 256u) / ma : 256u;
    for (int i = 0; i < KEY_COUNT; i++)
        leds_set(i, rgb[i][0] * k >> 8, rgb[i][1] * k >> 8, rgb[i][2] * k >> 8);
    leds_show();
}
