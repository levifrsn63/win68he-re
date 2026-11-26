// Keep in sync with firmware/src/script.h
export const OP = {
  END: 0, PUSH: 1, LOAD: 2, STORE: 3,
  ADD: 4, SUB: 5, MUL: 6, DIV: 7, MOD: 8, NEG: 9,
  EQ: 10, NE: 11, LT: 12, LE: 13, GT: 14, GE: 15, NOT: 16, AND: 17, OR: 18,
  JMP: 20, JZ: 21,
  KDOWN: 30, KUP: 31, SYNC: 32, WAIT: 33, RELALL: 34,
  HELD: 40, TRAVEL: 41, KEYQ: 42, TIME: 43, RAND: 44,
  LED: 50, LEDOFF: 51,
  POP: 60, AWAIT: 61,
} as const;

export const KEY_SELF = 0xfe;
export const KEY_ALL = 0xff;
export const SCRIPT_MAX = 16;
export const SCRIPT_PROTOCOL = 4;
export const SEQUENCE_MAX = 8;
export const SCRIPT_VARS = 16;
export const SCRIPT_REGION = 4096;
export const HDR_SIZE = 16 + SCRIPT_MAX * 4;
export const KC_SCRIPT = 0x0300;
