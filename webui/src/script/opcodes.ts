// Keep in sync with firmware/src/script.h (format version 4).
export const OP = {
  END: 0, PUSH: 1, LOAD: 2, STORE: 3,
  ADD: 4, SUB: 5, MUL: 6, DIV: 7, MOD: 8, NEG: 9,
  EQ: 10, NE: 11, LT: 12, LE: 13, GT: 14, GE: 15, NOT: 16, AND: 17, OR: 18,
  JMP: 20, JZ: 21,
  KDOWN: 30, KUP: 31, SYNC: 32, WAIT: 33, RELALL: 34,
  HELD: 40, TRAVEL: 41, KEYQ: 42, TIME: 43, RAND: 44,
  LED: 50, LEDOFF: 51,
  POP: 60, AWAIT: 61,
  SET: 70, SAVE: 71, MOUSE: 72,
  // v4: functions, arrays, constant tables
  LOADL: 80, STOREL: 81, CALL: 82, RET: 83, ENTER: 84, LOADX: 85, STOREX: 86, TABLE: 87,
  // v4: bitwise and math
  BAND: 90, BOR: 91, BXOR: 92, SHL: 93, SHR: 94, BNOT: 95, MATH: 96,
  // v4: input, output and tasks
  DEPTH: 101, PRESSED: 102, RELEASED: 103, PTIME: 104, BLOCK: 105, PAD: 106, RUN: 107, KILL: 108, RUNNING: 109,
} as const;

export const KEY_SELF = 0xfe;
export const KEY_ALL = 0xff;
export const SCRIPT_MAX = 16;
export const SCRIPT_PROTOCOL = 4;          // oldest firmware protocol that runs any script
export const SCRIPT_FORMAT = 4;            // blob version this compiler writes
export const SCRIPT_PROTO_V4 = 8;          // firmware protocol that runs format 4
export const SEQUENCE_MAX = 8;
export const SCRIPT_VARS = 32;             // local slots per script (arrays take some), then the globals
export const SCRIPT_VARS_V3 = 16;
export const SCRIPT_GLOBALS = 16;
export const SCRIPT_TASKS = 8;
export const SCRIPT_STACK = 48;
export const SCRIPT_REGION = 4096;
export const TABLES = 3;                   // sequence, boot, main
export const HDR_SIZE = 16 + SCRIPT_MAX * 4;
export const KC_SCRIPT = 0x0300;

export const SET = { profile: 0, actuation: 1, rapid: 2, lighting: 3, brightness: 4, speed: 5 } as const;
export const LIGHT_MODES = ["off", "solid", "wave", "cycle", "breathe", "reactive", "ripple", "custom", "heatmap", "audio"];
export const MOUSE_BUTTONS: Record<string, number> = { left: 1, right: 2, middle: 4, back: 8, forward: 16 };

/** OP.MATH kinds */
export const MATH_FN: Record<string, { kind: number; args: number }> = {
  abs: { kind: 0, args: 1 }, min: { kind: 1, args: 2 }, max: { kind: 2, args: 2 }, clamp: { kind: 3, args: 3 },
  sqrt: { kind: 4, args: 1 }, pow: { kind: 5, args: 2 }, sign: { kind: 6, args: 1 },
};

/** OP.PAD kinds and axis numbers (lx ly rx ry lt rt) */
export const PAD = { axis: 0, axisOff: 1, press: 2, release: 3 } as const;
export const PAD_AXES: Record<string, number> = { lx: 0, ly: 1, rx: 2, ry: 3, lt: 4, rt: 5 };
