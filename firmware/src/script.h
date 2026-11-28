#pragma once
#include <stdbool.h>
#include <stdint.h>

/*
 * On-device scripting: a small stack VM running bytecode compiled by the web configurator
 * (webui/src/script/compiler.ts). The browser preview runs the same bytecode (webui/src/script/vm.ts).
 *
 * Flash blob at SCRIPT_ADDR (2 sectors, 4 KB):
 *   script_hdr_t | bytecode (code_len) | source text (src_len, UTF-8, so the editor can load it back)
 * Keymap code 0x03nn runs script nn.
 */
#define SCRIPT_ADDR       0x08020000u
#define SCRIPT_REGION     4096u
#define SCRIPT_MAX        16
#define SCRIPT_VARS       32   /* per script (v4; v1-3 blobs use 16), the next 16 slots address the shared globals */
#define SCRIPT_VARS_V3    16
#define SCRIPT_GLOBALS    16
#define SCRIPT_TASKS      8
#define SCRIPT_MAGIC      0x53383657u   /* "W68S" */
#define SCRIPT_VERSION    4   /* 1 basic, 2 + sequence table, 3 + boot table and globals, 4 + main table, functions, combos */
#define SEQUENCE_MAX      8
#define KC_SCRIPT         0x0300

typedef struct {
    uint16_t press;      /* entry offset into code, 0xFFFF = none */
    uint16_t release;
} script_entry_t;

typedef struct {
    uint32_t magic;
    uint16_t version;
    uint16_t count;
    uint16_t code_len;
    uint16_t src_len;
    uint32_t crc;        /* CRC-32 of the whole blob with this field zeroed */
    script_entry_t entry[SCRIPT_MAX];
} script_hdr_t;          /* 80 bytes */

/* opcodes (keep in sync with webui/src/script/opcodes.ts) */
enum {
    OP_END = 0, OP_PUSH = 1, OP_LOAD = 2, OP_STORE = 3,
    OP_ADD = 4, OP_SUB, OP_MUL, OP_DIV, OP_MOD, OP_NEG,
    OP_EQ = 10, OP_NE, OP_LT, OP_LE, OP_GT, OP_GE, OP_NOT, OP_AND, OP_OR,
    OP_JMP = 20, OP_JZ = 21,
    OP_KDOWN = 30, OP_KUP = 31, OP_SYNC = 32, OP_WAIT = 33, OP_RELALL = 34,
    OP_HELD = 40, OP_TRAVEL = 41, OP_KEYQ = 42, OP_TIME = 43, OP_RAND = 44,
    OP_LED = 50, OP_LEDOFF = 51,
    OP_POP = 60, OP_AWAIT = 61,
    OP_SET = 70, OP_SAVE = 71, OP_MOUSE = 72,
    /* v4 */
    OP_LOADL = 80, OP_STOREL, OP_CALL, OP_RET, OP_ENTER, OP_LOADX, OP_STOREX, OP_TABLE,
    OP_BAND = 90, OP_BOR, OP_BXOR, OP_SHL, OP_SHR, OP_BNOT, OP_MATH,
    OP_DEPTH = 101, OP_PRESSED, OP_RELEASED, OP_PTIME, OP_BLOCK, OP_PAD, OP_RUN, OP_KILL, OP_RUNNING,
};
/* OP_MATH kinds */
enum { MATH_ABS = 0, MATH_MIN, MATH_MAX, MATH_CLAMP, MATH_ISQRT, MATH_POW, MATH_SIGN };
/* OP_PAD kinds */
enum { PAD_AXIS = 0, PAD_AXIS_OFF, PAD_PRESS, PAD_RELEASE };
#define SCRIPT_KEY_SELF 0xFE
#define SCRIPT_KEY_ALL  0xFF

/* OP_SET targets */
enum { SET_PROFILE = 0, SET_ACTUATION = 1, SET_RAPID = 2, SET_LIGHT_MODE = 3, SET_BRIGHTNESS = 4, SET_SPEED = 5 };

void script_init(void);
void script_boot(void);              /* runs every "on boot" handler (power-up and after upload) */
void script_task(void);
void script_input(int key);          /* physical press edge */
void script_release(int key);        /* physical release edge */
bool script_blocked(int key);        /* a script suppressed this key's normal output */
void script_gamepad(int8_t axes[6], uint16_t *buttons);   /* apply script stick/button overrides */
void script_key(int script, int key, bool down);
void script_run(int script);          /* run press entry without a trigger key (from the configurator) */
void script_stop_all(void);
void script_set_enabled(bool on);     /* Fn + Up: turns every script on or off (saved with "save" semantics) */
bool script_enabled(void);
void script_report_sent(void);        /* call after each keyboard report goes out */

void script_usage_bitmap(uint8_t bits[32]);   /* ORs script-held usages into bits */
uint16_t script_consumer(void);
int  script_take_profile_request(void);      /* -1 or the profile a script asked for */
bool script_take_save_request(void);        /* a script ran "save" */
void script_mouse(uint8_t *buttons, int8_t *dx, int8_t *dy, int8_t *wheel);
bool script_led(int key, uint8_t rgb[3]);     /* true if a script overrides this key's LED */

bool script_upload_begin(uint16_t len);
bool script_upload_data(uint16_t off, const uint8_t *p, uint8_t n);
int  script_upload_commit(void);              /* 0 ok, else error code */
uint16_t script_blob_len(void);
const uint8_t *script_blob(void);
uint8_t script_running(void);                 /* number of running tasks */
