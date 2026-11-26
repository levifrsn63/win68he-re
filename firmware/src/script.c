/*
 * Script VM. Cooperative: every main-loop pass gives each task up to SLICE instructions, and
 * WAIT/SYNC yield, so a script with an endless loop can never freeze the keyboard.
 */
#include <string.h>
#include "board.h"
#include "script.h"
#include "keymap.h"
#include "keys.h"
#include "settings.h"
#include "system.h"

#define SLICE   256
#define STACK   16

typedef struct {
    bool     active;
    uint8_t  script;
    uint8_t  key;          /* trigger key, 0xFF = none */
    uint16_t pc;
    uint8_t  sp;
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
} task_t;

static task_t   s_task[SCRIPT_TASKS];
static int32_t  s_vars[SCRIPT_MAX][SCRIPT_VARS];
static uint32_t s_report_seq;
static uint32_t s_press_generation[KEY_COUNT];
static uint32_t s_press_time[KEY_COUNT];
static struct { uint8_t key; uint32_t time; } s_history[SEQUENCE_MAX];
static unsigned s_history_next, s_history_count;
static uint8_t  s_led[KEY_COUNT][3];
static uint8_t  s_led_on[KEY_COUNT];
static uint32_t s_rng = 0x12345678u;

_Alignas(script_hdr_t) static uint8_t s_stage[SCRIPT_REGION];
static uint16_t s_stage_len;

static const script_hdr_t *hdr(void) { return (const script_hdr_t *)SCRIPT_ADDR; }
static const uint8_t *code(void) { return (const uint8_t *)SCRIPT_ADDR + sizeof(script_hdr_t); }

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

static bool blob_valid(const uint8_t *b, uint32_t avail)
{
    if (avail < sizeof(script_hdr_t)) return false;
    const script_hdr_t *h = (const script_hdr_t *)b;
    if (h->magic != SCRIPT_MAGIC || (h->version != 1 && h->version != SCRIPT_VERSION) || h->count > SCRIPT_MAX) return false;
    uint32_t len = sizeof(script_hdr_t) + h->code_len + h->src_len;
    if (len > avail || (h->version == 2 && h->code_len < SCRIPT_MAX * 2)) return false;
    return crc32(b, len, offsetof(script_hdr_t, crc)) == h->crc;
}

static bool s_valid;

void script_init(void)
{
    s_valid = blob_valid((const uint8_t *)SCRIPT_ADDR, SCRIPT_REGION);
    memset(s_task, 0, sizeof s_task);
    memset(s_vars, 0, sizeof s_vars);
    memset(s_led_on, 0, sizeof s_led_on);
    s_history_count = s_history_next = 0;
}

uint16_t script_blob_len(void)
{
    return s_valid ? (uint16_t)(sizeof(script_hdr_t) + hdr()->code_len + hdr()->src_len) : 0;
}
const uint8_t *script_blob(void) { return (const uint8_t *)SCRIPT_ADDR; }

uint8_t script_running(void)
{
    uint8_t n = 0;
    for (int t = 0; t < SCRIPT_TASKS; t++) n += s_task[t].active;
    return n;
}

static void task_end(task_t *t)
{
    t->active = false;
    memset(t->held, 0, sizeof t->held);
    t->consumer = 0;
}

void script_stop_all(void)
{
    s_history_count = s_history_next = 0;
    for (int t = 0; t < SCRIPT_TASKS; t++) task_end(&s_task[t]);
    memset(s_led_on, 0, sizeof s_led_on);
}

static void spawn_entry(int script, int key, bool press, uint16_t entry)
{
    if (entry >= hdr()->code_len) return;
    /* don't stack a second press-run of the same script on the same key */
    if (press)
        for (int t = 0; t < SCRIPT_TASKS; t++)
            if (s_task[t].active && s_task[t].script == script && s_task[t].key == key) return;
    for (int t = 0; t < SCRIPT_TASKS; t++) {
        task_t *k = &s_task[t];
        if (k->active) continue;
        memset(k, 0, sizeof *k);
        k->wake = millis();
        k->active = true; k->script = (uint8_t)script; k->key = (uint8_t)key; k->pc = entry;
        return;
    }
}

void script_key(int script, int key, bool down)
{
    if (!s_valid || (unsigned)script >= hdr()->count) return;
    spawn_entry(script, key, down, down ? hdr()->entry[script].press : hdr()->entry[script].release);
}

void script_run(int script) { script_key(script, 0xFF, true); }
void script_report_sent(void) { s_report_seq++; }

static inline uint16_t rd16(const uint8_t *c, uint16_t pc) { return (uint16_t)(c[pc] | (c[pc + 1] << 8)); }
static inline int32_t  rd32(const uint8_t *c, uint16_t pc) { return (int32_t)(c[pc] | (c[pc + 1] << 8) | (c[pc + 2] << 16) | ((uint32_t)c[pc + 3] << 24)); }

void script_input(int key)
{
    if (!s_valid || hdr()->version < 2 || (unsigned)key >= KEY_COUNT) return;
    const uint32_t now = millis();
    s_press_generation[key]++;
    s_press_time[key] = now;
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
        if (i == count) spawn_entry(script, 0xFF, true, entry);
    }
}

static void hold(task_t *t, uint16_t kc, bool down)
{
    if ((kc & 0xF000) == KC_CONSUMER) {
        if (down) t->consumer = kc & 0x0FFF; else if (t->consumer == (kc & 0x0FFF)) t->consumer = 0;
    } else if (kc >= 4 && kc <= 0xE7) {
        if (down) t->held[kc >> 3] |= (uint8_t)(1u << (kc & 7));
        else      t->held[kc >> 3] &= (uint8_t)~(1u << (kc & 7));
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
            [OP_AWAIT] = 1,
        };
        if (op >= sizeof operands || t->pc + operands[op] > len) { task_end(t); return; }
        int32_t a, b;
#define POP()   (t->sp ? t->stack[--t->sp] : 0)
#define PUSH(x) do { if (t->sp < STACK) t->stack[t->sp++] = (x); } while (0)
        switch (op) {
        case OP_END: task_end(t); return;
        case OP_PUSH: PUSH(rd32(c, t->pc)); t->pc += 4; break;
        case OP_LOAD: PUSH(v[c[t->pc++] % SCRIPT_VARS]); break;
        case OP_STORE: v[c[t->pc++] % SCRIPT_VARS] = POP(); break;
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
        case OP_RELALL: memset(t->held, 0, sizeof t->held); t->consumer = 0; break;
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
        default: task_end(t); return;   /* corrupt code */
        }
#undef POP
#undef PUSH
    }
}

void script_task(void)
{
    if (!s_valid) return;
    for (int t = 0; t < SCRIPT_TASKS; t++)
        if (s_task[t].active) step(&s_task[t]);
}

void script_usage_bitmap(uint8_t bits[32])
{
    for (int t = 0; t < SCRIPT_TASKS; t++)
        if (s_task[t].active)
            for (int i = 0; i < 32; i++) bits[i] |= s_task[t].held[i];
}

uint16_t script_consumer(void)
{
    for (int t = 0; t < SCRIPT_TASKS; t++)
        if (s_task[t].active && s_task[t].consumer) return s_task[t].consumer;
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
