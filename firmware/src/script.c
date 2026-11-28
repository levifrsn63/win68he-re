/*
 * Script VM. Cooperative: every main-loop pass gives each task up to SLICE instructions, and
 * WAIT/SYNC yield, so a script with an endless loop can never freeze the keyboard.
 *
 * Tasks run handlers (on press/release/boot/sequence), combos and the per-millisecond "main" block.
 * Keys, mouse buttons held by a main task belong to its script and persist between ticks; keys held by
 * any other task are released when that task ends.
 */
#include <string.h>
#include "board.h"
#include "script.h"
#include "keymap.h"
#include "keys.h"
#include "settings.h"
#include "system.h"

#define SLICE   256
#define STACK   48
#define KEY_BYTES ((KEY_COUNT + 7) / 8)

typedef struct {
    bool     active;
    bool     main;         /* the script's "main" block: outputs persist after it ends */
    uint8_t  script;
    uint8_t  key;          /* trigger key, 0xFF = none */
    uint16_t entry;        /* code offset it started at (identifies combos) */
    uint16_t pc;
    uint8_t  sp;
    uint8_t  fp;           /* frame pointer for function calls */
    int32_t  stack[STACK];
    uint32_t wake;         /* millis() to resume at */
    uint32_t sync_seq;     /* resume once this many reports went out */
    bool     syncing;
    bool     awaiting;
    uint8_t  wait_key;
    uint32_t wait_generation;
    uint32_t wait_start;
    uint32_t wait_duration;
    uint8_t  held[32];     /* usages this task holds */
    uint16_t consumer;
    uint8_t  mouse;        /* mouse buttons this task holds */
} task_t;

static task_t   s_task[SCRIPT_TASKS];
static int32_t  s_vars[SCRIPT_MAX][SCRIPT_VARS];
static int32_t  s_globals[SCRIPT_GLOBALS];
static uint8_t  s_nlocal = SCRIPT_VARS_V3;            /* local slots in the loaded blob's encoding */
static uint8_t  s_main_held[SCRIPT_MAX][32];           /* outputs of "main", persistent per script */
static uint16_t s_main_consumer[SCRIPT_MAX];
static uint8_t  s_main_mouse[SCRIPT_MAX];
static int      s_profile_req = -1;
static bool     s_save_req;
static int32_t  s_mdx, s_mdy, s_mwheel;
static uint32_t s_report_seq;
static uint32_t s_press_generation[KEY_COUNT];
static uint32_t s_press_time[KEY_COUNT];
static uint32_t s_change_time[KEY_COUNT];
static uint8_t  s_pend_press[KEY_BYTES], s_pend_rel[KEY_BYTES];   /* edges since the last frame */
static uint8_t  s_cur_press[KEY_BYTES], s_cur_rel[KEY_BYTES];     /* edges visible this frame */
static uint8_t  s_block[KEY_BYTES];
static int8_t   s_pad_axis[6];
static uint8_t  s_pad_axis_on;
static uint16_t s_pad_buttons;
static uint32_t s_frame;
static struct { uint8_t key; uint32_t time; } s_history[SEQUENCE_MAX];
static unsigned s_history_next, s_history_count;
static uint8_t  s_led[KEY_COUNT][3];
static uint8_t  s_led_on[KEY_COUNT];
static uint32_t s_rng = 0x12345678u;

_Alignas(script_hdr_t) static uint8_t s_stage[SCRIPT_REGION];
static uint16_t s_stage_len;

static const script_hdr_t *hdr(void) { return (const script_hdr_t *)SCRIPT_ADDR; }
static const uint8_t *code(void) { return (const uint8_t *)SCRIPT_ADDR + sizeof(script_hdr_t); }
static inline bool bit(const uint8_t *m, int k) { return (m[k >> 3] >> (k & 7)) & 1; }
static inline void bit_set(uint8_t *m, int k, bool on)
{
    if (on) m[k >> 3] |= (uint8_t)(1u << (k & 7)); else m[k >> 3] &= (uint8_t)~(1u << (k & 7));
}

static uint32_t crc32(const uint8_t *p, uint32_t n, uint32_t skip_at)
{
    uint32_t crc = 0xFFFFFFFFu;
    for (uint32_t i = 0; i < n; i++) {
        uint8_t b = (i >= skip_at && i < skip_at + 4) ? 0 : p[i];
        crc ^= b;
        for (int k = 0; k < 8; k++) crc = (crc >> 1) ^ (0xEDB88320u & -(crc & 1));
    }
    return ~crc;
}

static unsigned table_words(uint16_t version) { return version >= 4 ? 3 : version == 3 ? 2 : version == 2 ? 1 : 0; }

static bool blob_valid(const uint8_t *b, uint32_t avail)
{
    if (avail < sizeof(script_hdr_t)) return false;
    const script_hdr_t *h = (const script_hdr_t *)b;
    if (h->magic != SCRIPT_MAGIC || (h->version < 1 || h->version > SCRIPT_VERSION) || h->count > SCRIPT_MAX) return false;
    uint32_t len = sizeof(script_hdr_t) + h->code_len + h->src_len;
    if (len > avail || h->code_len < table_words(h->version) * SCRIPT_MAX * 2) return false;
    return crc32(b, len, offsetof(script_hdr_t, crc)) == h->crc;
}

static bool s_valid;
static inline uint16_t rd16(const uint8_t *c, uint16_t pc) { return (uint16_t)(c[pc] | (c[pc + 1] << 8)); }
static inline int32_t  rd32(const uint8_t *c, uint16_t pc) { return (int32_t)(c[pc] | (c[pc + 1] << 8) | (c[pc + 2] << 16) | ((uint32_t)c[pc + 3] << 24)); }

static void clear_outputs(void)
{
    memset(s_main_held, 0, sizeof s_main_held);
    memset(s_main_consumer, 0, sizeof s_main_consumer);
    memset(s_main_mouse, 0, sizeof s_main_mouse);
    memset(s_block, 0, sizeof s_block);
    s_pad_axis_on = 0; s_pad_buttons = 0;
    memset(s_led_on, 0, sizeof s_led_on);
}

void script_init(void)
{
    s_valid = blob_valid((const uint8_t *)SCRIPT_ADDR, SCRIPT_REGION);
    s_nlocal = s_valid && hdr()->version >= 4 ? SCRIPT_VARS : SCRIPT_VARS_V3;
    memset(s_task, 0, sizeof s_task);
    memset(s_vars, 0, sizeof s_vars);
    memcpy(s_globals, g_cfg.globals, sizeof s_globals);   /* globals kept by "save" */
    clear_outputs();
    s_history_count = s_history_next = 0;
    script_boot();
}

uint16_t script_blob_len(void)
{
    return s_valid ? (uint16_t)(sizeof(script_hdr_t) + hdr()->code_len + hdr()->src_len) : 0;
}
const uint8_t *script_blob(void) { return (const uint8_t *)SCRIPT_ADDR; }

uint8_t script_running(void)
{
    uint8_t n = 0;
    for (int t = 0; t < SCRIPT_TASKS; t++) n += s_task[t].active && !s_task[t].main;
    return n;
}

static void task_end(task_t *t)
{
    t->active = false;
    memset(t->held, 0, sizeof t->held);
    t->consumer = 0;
    t->mouse = 0;
}

void script_stop_all(void)
{
    s_history_count = s_history_next = 0;
    for (int t = 0; t < SCRIPT_TASKS; t++) task_end(&s_task[t]);
    clear_outputs();
}

static void spawn_entry(int script, int key, bool dedupe, uint16_t entry, bool is_main)
{
    if (entry >= hdr()->code_len || g_cfg.light.scripts_off) return;
    /* never run the same entry twice at once for the same trigger (re-press, combo already running, ...) */
    if (dedupe)
        for (int t = 0; t < SCRIPT_TASKS; t++)
            if (s_task[t].active && s_task[t].script == script && s_task[t].key == key && s_task[t].entry == entry) return;
    for (int t = 0; t < SCRIPT_TASKS; t++) {
        task_t *k = &s_task[t];
        if (k->active) continue;
        memset(k, 0, sizeof *k);
        k->wake = millis();
        k->active = true; k->main = is_main; k->script = (uint8_t)script; k->key = (uint8_t)key;
        k->pc = k->entry = entry;
        return;
    }
}

static uint16_t table_entry(unsigned table, unsigned script)
{
    if (!s_valid || table_words(hdr()->version) <= table) return 0xFFFF;
    return rd16(code(), (uint16_t)(table * SCRIPT_MAX * 2 + script * 2));
}

/* v3+: code starts with the sequence table (16 x u16), the boot table (16 x u16) and, from v4, the main table. */
void script_boot(void)
{
    if (!s_valid) return;
    for (unsigned script = 0; script < hdr()->count; script++) {
        uint16_t entry = table_entry(1, script);
        if (entry != 0xFFFF) spawn_entry(script, 0xFF, true, entry, false);
    }
}

void script_key(int script, int key, bool down)
{
    if (!s_valid || (unsigned)script >= hdr()->count) return;
    spawn_entry(script, key, down, down ? hdr()->entry[script].press : hdr()->entry[script].release, false);
}

void script_run(int script) { script_key(script, 0xFF, true); }
void script_report_sent(void) { s_report_seq++; }

void script_input(int key)
{
    if ((unsigned)key >= KEY_COUNT) return;
    const uint32_t now = millis();
    s_press_generation[key]++;
    s_press_time[key] = s_change_time[key] = now;
    bit_set(s_pend_press, key, true);
    if (!s_valid || hdr()->version < 2) return;
    s_history[s_history_next].key = (uint8_t)key;
    s_history[s_history_next].time = now;
    s_history_next = (s_history_next + 1) % SEQUENCE_MAX;
    if (s_history_count < SEQUENCE_MAX) s_history_count++;

    const uint8_t *c = code();
    const unsigned len = hdr()->code_len;
    for (unsigned script = 0; script < hdr()->count; script++) {
        const unsigned offset = rd16(c, script * 2);
        if (offset < SCRIPT_MAX * 2 || offset + 3 >= len) continue;
        const unsigned count = c[offset];
        const unsigned entry = offset + 3 + count;
        if (count < 2 || count > s_history_count || entry >= len) continue;
        const unsigned first = (s_history_next + SEQUENCE_MAX - count) % SEQUENCE_MAX;
        if (now - s_history[first].time > rd16(c, offset + 1)) continue;
        unsigned i = 0;
        while (i < count && s_history[(first + i) % SEQUENCE_MAX].key == c[offset + 3 + i]) i++;
        if (i == count) spawn_entry(script, 0xFF, true, entry, false);
    }
}

void script_release(int key)
{
    if ((unsigned)key >= KEY_COUNT) return;
    s_change_time[key] = millis();
    bit_set(s_pend_rel, key, true);
}

bool script_blocked(int key) { return (unsigned)key < KEY_COUNT && bit(s_block, key); }

static void hold(task_t *t, uint16_t kc, bool down)
{
    uint8_t *held = t->main ? s_main_held[t->script] : t->held;
    uint16_t *cons = t->main ? &s_main_consumer[t->script] : &t->consumer;
    if ((kc & 0xF000) == KC_CONSUMER) {
        if (down) *cons = kc & 0x0FFF; else if (*cons == (kc & 0x0FFF)) *cons = 0;
    } else if (kc >= 4 && kc <= 0xE7) {
        bit_set(held, kc, down);
    }
}

static void release_all(task_t *t)
{
    if (t->main) {
        memset(s_main_held[t->script], 0, 32);
        s_main_consumer[t->script] = 0;
        s_main_mouse[t->script] = 0;
    } else {
        memset(t->held, 0, sizeof t->held);
        t->consumer = 0;
        t->mouse = 0;
    }
}

static void led_set(task_t *t, uint8_t target, const uint8_t rgb[3], bool on)
{
    int from = 0, to = KEY_COUNT;
    if (target == SCRIPT_KEY_SELF) { if (t->key >= KEY_COUNT) return; from = t->key; to = from + 1; }
    else if (target != SCRIPT_KEY_ALL) { if (target >= KEY_COUNT) return; from = target; to = from + 1; }
    for (int i = from; i < to; i++) {
        s_led_on[i] = on;
        if (on) memcpy(s_led[i], rgb, 3);
    }
}

static void key_range(task_t *t, uint8_t key, int *from, int *to)
{
    *from = 0; *to = KEY_COUNT;
    if (key == SCRIPT_KEY_SELF) { *from = t->key < KEY_COUNT ? t->key : KEY_COUNT; *to = *from + (t->key < KEY_COUNT); }
    else if (key != SCRIPT_KEY_ALL) { *from = key < KEY_COUNT ? key : KEY_COUNT; *to = *from + (key < KEY_COUNT); }
}

/* "set" from scripts: changes live settings; "save" makes them (and globals) permanent. */
static void set_value(task_t *t, uint8_t what, uint8_t key, int32_t v)
{
    int from, to;
    uint8_t u8 = (uint8_t)(v < 0 ? 0 : v > 255 ? 255 : v);
    switch (what) {
    case SET_PROFILE: if (v >= 0 && v < PROFILES) s_profile_req = v; break;
    case SET_ACTUATION:
        key_range(t, key, &from, &to);
        for (int i = from; i < to; i++) {
            g_cfg.key[i].actuation = u8 ? u8 : 1;
            g_cfg.key[i].release = g_cfg.key[i].actuation > 7 ? g_cfg.key[i].actuation - 7 : 0;
        }
        break;
    case SET_RAPID:
        key_range(t, key, &from, &to);
        for (int i = from; i < to; i++) g_cfg.key[i].rt_press = g_cfg.key[i].rt_release = u8;
        break;
    case SET_LIGHT_MODE: g_cfg.light.mode = u8; break;
    case SET_BRIGHTNESS: g_cfg.light.brightness = u8; break;
    case SET_SPEED: g_cfg.light.speed = u8 < 1 ? 1 : u8 > 10 ? 10 : u8; break;
    default: break;
    }
}

static int32_t isqrt32(int32_t v)
{
    if (v <= 0) return 0;
    uint32_t x = (uint32_t)v, r = 0, b = 1u << 30;
    while (b > x) b >>= 2;
    while (b) { if (x >= r + b) { x -= r + b; r = (r >> 1) + b; } else r >>= 1; b >>= 2; }
    return (int32_t)r;
}

static int32_t ipow(int32_t a, int32_t e)
{
    if (e < 0) return a == 1 ? 1 : a == -1 ? (e & 1 ? -1 : 1) : 0;
    uint32_t r = 1, base = (uint32_t)a;
    while (e) { if (e & 1) r *= base; base *= base; e >>= 1; }
    return (int32_t)r;
}

static bool task_running_entry(uint8_t script, uint16_t entry)
{
    for (int k = 0; k < SCRIPT_TASKS; k++)
        if (s_task[k].active && s_task[k].script == script && s_task[k].entry == entry) return true;
    return false;
}

static void step(task_t *t)
{
    const uint8_t *c = code();
    const uint16_t len = hdr()->code_len;
    int32_t *v = s_vars[t->script];
    uint32_t now = millis();

    if (t->awaiting) {
        const unsigned key = t->wait_key;
        const bool matched = s_press_generation[key] != t->wait_generation &&
                             s_press_time[key] - t->wait_start <= t->wait_duration;
        if (!matched && now - t->wait_start < t->wait_duration) return;
        if (t->sp < STACK) t->stack[t->sp++] = matched;
        t->awaiting = false;
        t->wake = now;
    }

    if (t->syncing) {   /* wait for a report to go out (>= 1 ms), but never more than 20 ms */
        uint32_t waited = now - t->wake;
        if (waited < 1 || ((int32_t)(s_report_seq - t->sync_seq) < 0 && waited < 20)) return;
        t->syncing = false;
    }
    else if ((int32_t)(now - t->wake) < 0) return;

    for (int n = 0; n < SLICE; n++) {
        if (t->pc >= len) { task_end(t); return; }
        uint8_t op = c[t->pc++];
        static const uint8_t operands[] = {
            [OP_PUSH] = 4, [OP_LOAD] = 1, [OP_STORE] = 1, [OP_JMP] = 2, [OP_JZ] = 2,
            [OP_KDOWN] = 2, [OP_KUP] = 2, [OP_KEYQ] = 1, [OP_LED] = 4, [OP_LEDOFF] = 1,
            [OP_AWAIT] = 1, [OP_SET] = 2, [OP_MOUSE] = 1,
            [OP_LOADL] = 1, [OP_STOREL] = 1, [OP_CALL] = 3, [OP_RET] = 1, [OP_ENTER] = 1,
            [OP_LOADX] = 2, [OP_STOREX] = 2, [OP_TABLE] = 2, [OP_MATH] = 1,
            [OP_DEPTH] = 1, [OP_PRESSED] = 1, [OP_RELEASED] = 1, [OP_PTIME] = 1, [OP_BLOCK] = 2,
            [OP_PAD] = 2, [OP_RUN] = 2, [OP_KILL] = 2, [OP_RUNNING] = 2,
        };
        if (op >= sizeof operands || t->pc + operands[op] > len) { task_end(t); return; }
        int32_t a, b;
#define POP()   (t->sp ? t->stack[--t->sp] : 0)
#define PUSH(x) do { int32_t x_ = (int32_t)(x); if (t->sp >= STACK) { task_end(t); return; } t->stack[t->sp++] = x_; } while (0)
        switch (op) {
        case OP_END: task_end(t); return;
        case OP_PUSH: PUSH(rd32(c, t->pc)); t->pc += 4; break;
        case OP_LOAD: { uint8_t s = c[t->pc++]; PUSH(s < s_nlocal ? v[s] : s_globals[(s - s_nlocal) % SCRIPT_GLOBALS]); break; }
        case OP_STORE: { uint8_t s = c[t->pc++]; int32_t x = POP(); if (s < s_nlocal) v[s] = x; else s_globals[(s - s_nlocal) % SCRIPT_GLOBALS] = x; break; }
        case OP_ADD: b = POP(); a = POP(); PUSH((int32_t)((uint32_t)a + (uint32_t)b)); break;
        case OP_SUB: b = POP(); a = POP(); PUSH((int32_t)((uint32_t)a - (uint32_t)b)); break;
        case OP_MUL: b = POP(); a = POP(); PUSH((int32_t)((uint32_t)a * (uint32_t)b)); break;
        case OP_DIV: b = POP(); a = POP(); PUSH(b ? ((a == INT32_MIN && b == -1) ? INT32_MIN : a / b) : 0); break;
        case OP_MOD: b = POP(); a = POP(); PUSH(b && !(a == INT32_MIN && b == -1) ? a % b : 0); break;
        case OP_NEG: a = POP(); PUSH((int32_t)(0u - (uint32_t)a)); break;
        case OP_EQ: b = POP(); a = POP(); PUSH(a == b); break;
        case OP_NE: b = POP(); a = POP(); PUSH(a != b); break;
        case OP_LT: b = POP(); a = POP(); PUSH(a < b); break;
        case OP_LE: b = POP(); a = POP(); PUSH(a <= b); break;
        case OP_GT: b = POP(); a = POP(); PUSH(a > b); break;
        case OP_GE: b = POP(); a = POP(); PUSH(a >= b); break;
        case OP_NOT: a = POP(); PUSH(!a); break;
        case OP_AND: b = POP(); a = POP(); PUSH(a && b); break;
        case OP_OR: b = POP(); a = POP(); PUSH(a || b); break;
        case OP_JMP: t->pc = rd16(c, t->pc); break;
        case OP_JZ: { uint16_t to = rd16(c, t->pc); t->pc += 2; if (!POP()) t->pc = to; break; }
        case OP_KDOWN: hold(t, rd16(c, t->pc), true); t->pc += 2; break;
        case OP_KUP: hold(t, rd16(c, t->pc), false); t->pc += 2; break;
        case OP_SYNC:   /* let at least one report (and 1 ms) go out before continuing */
            t->syncing = true; t->sync_seq = s_report_seq + 1; t->wake = now; return;
        case OP_WAIT: a = POP(); t->wake = now + (uint32_t)(a > 0 ? a : 0); return;
        case OP_AWAIT: {
            uint8_t key = c[t->pc++];
            a = POP();
            if (hdr()->version < 2 || key >= KEY_COUNT) { task_end(t); return; }
            if (a <= 0) { PUSH(0); break; }
            t->wait_key = key;
            t->wait_generation = s_press_generation[key];
            t->wait_start = now;
            t->wait_duration = (uint32_t)a;
            t->awaiting = true;
            return;
        }
        case OP_RELALL: release_all(t); break;
        case OP_HELD: PUSH(t->key < KEY_COUNT && keys_is_down(t->key)); break;
        case OP_TRAVEL: PUSH(t->key < KEY_COUNT ? keys_travel(t->key) * 100 / 255 : 0); break;
        case OP_KEYQ: { uint8_t k = c[t->pc++]; PUSH(k < KEY_COUNT && keys_is_down(k)); break; }
        case OP_TIME: PUSH((int32_t)now); break;
        case OP_RAND:
            a = POP();
            s_rng ^= s_rng << 13; s_rng ^= s_rng >> 17; s_rng ^= s_rng << 5;
            PUSH(a > 0 ? (int32_t)(s_rng % (uint32_t)a) : 0);
            break;
        case OP_LED: led_set(t, c[t->pc], &c[t->pc + 1], true); t->pc += 4; break;
        case OP_LEDOFF: led_set(t, c[t->pc++], NULL, false); break;
        case OP_POP: (void)POP(); break;
        case OP_SET: {
            uint8_t what = c[t->pc], key = c[t->pc + 1];
            t->pc += 2;
            a = POP();
            set_value(t, what, key, a);
            break;
        }
        case OP_SAVE:
            memcpy(g_cfg.globals, s_globals, sizeof s_globals);
            s_save_req = true;
            break;
        case OP_MOUSE: {
            uint8_t kind = c[t->pc++];
            uint8_t *m = t->main ? &s_main_mouse[t->script] : &t->mouse;
            if (kind == 0) *m |= (uint8_t)POP();
            else if (kind == 1) *m &= (uint8_t)~POP();
            else if (kind == 2) { b = POP(); a = POP(); s_mdx += a; s_mdy += b; }
            else s_mwheel += POP();
            break;
        }

        /* ---- v4: functions, arrays, tables ---- */
        /* Frame layout: args (arg i at fp-2-nargs+i) | return pc (fp-2) | caller fp (fp-1) | locals (fp+j).
         * Locals are addressed with a signed offset from fp, so the compiler can reach arguments below fp. */
        case OP_LOADL: {
            int idx = (int)t->fp + (int8_t)c[t->pc++];
            PUSH(idx >= 0 && idx < t->sp ? t->stack[idx] : 0);
            break;
        }
        case OP_STOREL: {
            int idx = (int)t->fp + (int8_t)c[t->pc++];
            a = POP();
            if (idx >= 0 && idx < t->sp) t->stack[idx] = a;
            break;
        }
        case OP_CALL: {
            uint16_t to = rd16(c, t->pc);
            uint8_t nargs = c[t->pc + 2];
            t->pc += 3;
            if (nargs > t->sp || to >= len || t->sp + 2 > STACK) { task_end(t); return; }
            PUSH(t->pc);
            PUSH(t->fp);
            t->fp = t->sp;
            t->pc = to;
            break;
        }
        case OP_ENTER: { uint8_t n_ = c[t->pc++]; for (uint8_t i = 0; i < n_; i++) PUSH(0); break; }
        case OP_RET: {
            uint8_t nargs = c[t->pc++];
            a = POP();
            if (t->fp < (unsigned)nargs + 2) { task_end(t); return; }
            uint16_t ret = (uint16_t)t->stack[t->fp - 2];
            uint8_t caller = (uint8_t)t->stack[t->fp - 1];
            t->sp = (uint8_t)(t->fp - 2 - nargs);
            t->fp = caller;
            t->pc = ret;
            PUSH(a);
            break;
        }
        case OP_LOADX: { uint8_t base = c[t->pc], size = c[t->pc + 1]; t->pc += 2; a = POP();
            PUSH(a >= 0 && a < size && base + a < s_nlocal ? v[base + a] : 0); break; }
        case OP_STOREX: {
            uint8_t base = c[t->pc], size = c[t->pc + 1];
            t->pc += 2;
            b = POP(); a = POP();
            if (a >= 0 && a < size && base + a < s_nlocal) v[base + a] = b;
            break;
        }
        case OP_TABLE: {   /* table: u16 count, count x i32 */
            uint16_t at = rd16(c, t->pc); t->pc += 2;
            a = POP();
            if (at + 2u > len) { PUSH(0); break; }
            uint16_t count = rd16(c, at);
            PUSH(a >= 0 && a < count && at + 2u + 4u * (unsigned)a + 4u <= len ? rd32(c, (uint16_t)(at + 2 + 4 * a)) : 0);
            break;
        }

        /* ---- v4: bitwise and math ---- */
        case OP_BAND: b = POP(); a = POP(); PUSH(a & b); break;
        case OP_BOR: b = POP(); a = POP(); PUSH(a | b); break;
        case OP_BXOR: b = POP(); a = POP(); PUSH(a ^ b); break;
        case OP_SHL: b = POP(); a = POP(); PUSH(b < 0 || b > 31 ? 0 : (int32_t)((uint32_t)a << b)); break;
        case OP_SHR: b = POP(); a = POP(); PUSH(b < 0 ? 0 : b > 31 ? (a < 0 ? -1 : 0) : a >> b); break;
        case OP_BNOT: a = POP(); PUSH(~a); break;
        case OP_MATH: {
            uint8_t kind = c[t->pc++];
            switch (kind) {
            case MATH_ABS: a = POP(); PUSH(a < 0 ? (int32_t)(0u - (uint32_t)a) : a); break;
            case MATH_MIN: b = POP(); a = POP(); PUSH(a < b ? a : b); break;
            case MATH_MAX: b = POP(); a = POP(); PUSH(a > b ? a : b); break;
            case MATH_CLAMP: { int32_t hi = POP(); b = POP(); a = POP(); PUSH(a < b ? b : a > hi ? hi : a); break; }
            case MATH_ISQRT: a = POP(); PUSH(isqrt32(a)); break;
            case MATH_POW: b = POP(); a = POP(); PUSH(ipow(a, b)); break;
            case MATH_SIGN: a = POP(); PUSH(a > 0 ? 1 : a < 0 ? -1 : 0); break;
            default: task_end(t); return;
            }
            break;
        }

        /* ---- v4: input and output ---- */
        case OP_DEPTH: { uint8_t k = c[t->pc++]; PUSH(k < KEY_COUNT ? keys_travel(k) * 100 / 255 : 0); break; }
        case OP_PRESSED: { uint8_t k = c[t->pc++]; PUSH(k < KEY_COUNT && bit(s_cur_press, k)); break; }
        case OP_RELEASED: { uint8_t k = c[t->pc++]; PUSH(k < KEY_COUNT && bit(s_cur_rel, k)); break; }
        case OP_PTIME: { uint8_t k = c[t->pc++]; PUSH(k < KEY_COUNT ? (int32_t)(now - s_change_time[k]) : 0); break; }
        case OP_BLOCK: {
            uint8_t k = c[t->pc], on = c[t->pc + 1]; t->pc += 2;
            if (k == SCRIPT_KEY_ALL) memset(s_block, on ? 0xFF : 0, sizeof s_block);
            else if (k == SCRIPT_KEY_SELF) { if (t->key < KEY_COUNT) bit_set(s_block, t->key, on); }
            else if (k < KEY_COUNT) bit_set(s_block, k, on);
            break;
        }
        case OP_PAD: {
            uint8_t kind = c[t->pc], arg = c[t->pc + 1]; t->pc += 2;
            if (kind == PAD_AXIS && arg < 6) {
                a = POP();
                int32_t lo = arg >= 4 ? 0 : -100;
                a = a < lo ? lo : a > 100 ? 100 : a;
                s_pad_axis[arg] = (int8_t)(a * 127 / 100);
                s_pad_axis_on |= (uint8_t)(1u << arg);
            } else if (kind == PAD_AXIS_OFF && arg < 6) s_pad_axis_on &= (uint8_t)~(1u << arg);
            else if (kind == PAD_PRESS && arg < 16) s_pad_buttons |= (uint16_t)(1u << arg);
            else if (kind == PAD_RELEASE && arg < 16) s_pad_buttons &= (uint16_t)~(1u << arg);
            break;
        }
        case OP_RUN: { uint16_t e = rd16(c, t->pc); t->pc += 2; if (!task_running_entry(t->script, e)) spawn_entry(t->script, t->key, false, e, false); break; }
        case OP_KILL: {
            uint16_t e = rd16(c, t->pc); t->pc += 2;
            for (int k = 0; k < SCRIPT_TASKS; k++)
                if (&s_task[k] != t && s_task[k].active && s_task[k].script == t->script && s_task[k].entry == e) task_end(&s_task[k]);
            break;
        }
        case OP_RUNNING: { uint16_t e = rd16(c, t->pc); t->pc += 2; PUSH(task_running_entry(t->script, e)); break; }
        default: task_end(t); return;   /* corrupt code */
        }
#undef POP
#undef PUSH
    }
}

/* Once per millisecond: publish the input edges of the last frame and start every "main" block that isn't still running. */
static void frame(uint32_t now)
{
    s_frame = now;
    memcpy(s_cur_press, s_pend_press, sizeof s_cur_press);
    memcpy(s_cur_rel, s_pend_rel, sizeof s_cur_rel);
    memset(s_pend_press, 0, sizeof s_pend_press);
    memset(s_pend_rel, 0, sizeof s_pend_rel);
    for (unsigned script = 0; script < hdr()->count; script++) {
        uint16_t entry = table_entry(2, script);
        if (entry != 0xFFFF) spawn_entry(script, 0xFF, true, entry, true);
    }
}

void script_task(void)
{
    if (!s_valid) return;
    uint32_t now = millis();
    if (now != s_frame) frame(now);
    for (int t = 0; t < SCRIPT_TASKS; t++)
        if (s_task[t].active) step(&s_task[t]);
}

void script_usage_bitmap(uint8_t bits[32])
{
    for (int t = 0; t < SCRIPT_TASKS; t++)
        if (s_task[t].active)
            for (int i = 0; i < 32; i++) bits[i] |= s_task[t].held[i];
    if (!s_valid) return;
    for (unsigned s = 0; s < hdr()->count; s++)
        for (int i = 0; i < 32; i++) bits[i] |= s_main_held[s][i];
}

int script_take_profile_request(void) { int n = s_profile_req; s_profile_req = -1; return n; }
bool script_take_save_request(void) { bool b = s_save_req; s_save_req = false; return b; }

bool script_enabled(void) { return !g_cfg.light.scripts_off; }

void script_set_enabled(bool on)
{
    g_cfg.light.scripts_off = on ? 0 : 1;
    if (!on) script_stop_all();
    s_save_req = true;   /* stored with the next profile_task pass, outside the key scan */
}

void script_mouse(uint8_t *buttons, int8_t *dx, int8_t *dy, int8_t *wheel)
{
    uint8_t m = 0;
    for (int k = 0; k < SCRIPT_TASKS; k++) if (s_task[k].active) m |= s_task[k].mouse;
    for (int s = 0; s < SCRIPT_MAX; s++) m |= s_main_mouse[s];
    *buttons = m;
#define TAKE(acc, out) do { int32_t x_ = acc < -127 ? -127 : acc > 127 ? 127 : acc; acc -= x_; *out = (int8_t)x_; } while (0)
    TAKE(s_mdx, dx); TAKE(s_mdy, dy); TAKE(s_mwheel, wheel);
#undef TAKE
}

void script_gamepad(int8_t axes[6], uint16_t *buttons)
{
    for (int k = 0; k < 6; k++) if (s_pad_axis_on & (1u << k)) axes[k] = s_pad_axis[k];
    *buttons |= s_pad_buttons;
}

uint16_t script_consumer(void)
{
    for (int t = 0; t < SCRIPT_TASKS; t++)
        if (s_task[t].active && s_task[t].consumer) return s_task[t].consumer;
    for (int s = 0; s < SCRIPT_MAX; s++) if (s_main_consumer[s]) return s_main_consumer[s];
    return 0;
}

bool script_led(int key, uint8_t rgb[3])
{
    if ((unsigned)key >= KEY_COUNT || !s_led_on[key]) return false;
    memcpy(rgb, s_led[key], 3);
    return true;
}

/* ---- upload ---- */

bool script_upload_begin(uint16_t len)
{
    if (len < sizeof(script_hdr_t) || len > SCRIPT_REGION) return false;
    script_stop_all();
    memset(s_stage, 0xFF, sizeof s_stage);
    s_stage_len = len;
    return true;
}

bool script_upload_data(uint16_t off, const uint8_t *p, uint8_t n)
{
    if ((uint32_t)off + n > s_stage_len) return false;
    memcpy(&s_stage[off], p, n);
    return true;
}

int script_upload_commit(void)
{
    if (!s_stage_len) return 1;
    if (!blob_valid(s_stage, s_stage_len)) return 2;
    const script_hdr_t *staged = (const script_hdr_t *)s_stage;
    if (sizeof(*staged) + staged->code_len + staged->src_len != s_stage_len) return 2;
    script_stop_all();
    uint32_t words = (s_stage_len + 3) / 4;
    int err = 0;
    flash_unlock();
    for (uint32_t a = SCRIPT_ADDR; a < SCRIPT_ADDR + SCRIPT_REGION; a += FLASH_SECTOR_SIZE)
        if (flash_sector_erase(a) != FLASH_OPERATE_DONE) err = 3;
    for (uint32_t i = 0; !err && i < words; i++) {
        uint32_t w;
        memcpy(&w, &s_stage[4 * i], 4);
        if (flash_word_program(SCRIPT_ADDR + 4 * i, w) != FLASH_OPERATE_DONE) err = 4;
    }
    flash_lock();
    s_stage_len = 0;
    script_init();
    return err ? err : (s_valid ? 0 : 5);
}
