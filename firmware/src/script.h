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
#define SCRIPT_VARS       16
#define SCRIPT_TASKS      4
#define SCRIPT_MAGIC      0x53383657u   /* "W68S" */
#define SCRIPT_VERSION    2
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
};
#define SCRIPT_KEY_SELF 0xFE
#define SCRIPT_KEY_ALL  0xFF

void script_init(void);
void script_task(void);
void script_input(int key);          /* physical press edge */
void script_key(int script, int key, bool down);
void script_run(int script);          /* run press entry without a trigger key (from the configurator) */
void script_stop_all(void);
void script_report_sent(void);        /* call after each keyboard report goes out */

void script_usage_bitmap(uint8_t bits[32]);   /* ORs script-held usages into bits */
uint16_t script_consumer(void);
bool script_led(int key, uint8_t rgb[3]);     /* true if a script overrides this key's LED */

bool script_upload_begin(uint16_t len);
bool script_upload_data(uint16_t off, const uint8_t *p, uint8_t n);
int  script_upload_commit(void);              /* 0 ok, else error code */
uint16_t script_blob_len(void);
const uint8_t *script_blob(void);
uint8_t script_running(void);                 /* number of running tasks */
