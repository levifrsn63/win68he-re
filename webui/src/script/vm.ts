// Browser twin of the firmware VM (firmware/src/script.c, format 4). Runs the same bytecode for the live preview.
// Keep the behaviour identical: the preview is only useful if it matches the keyboard.
import { OP, KEY_ALL, KEY_SELF, SCRIPT_VARS, SCRIPT_TASKS, SCRIPT_STACK, SEQUENCE_MAX, SCRIPT_GLOBALS, PAD } from "./opcodes";
import type { Compiled } from "./compiler";

export interface OutEvent { t: number; code: number; down: boolean }

interface Task {
  main: boolean;                 // the script's "main" block: its outputs persist after it ends
  script: number;
  key: number;                   // trigger key, -1 = none
  entry: number;
  pc: number;
  stack: number[];
  fp: number;
  wake: number;
  syncing: boolean;
  held: Set<number>;             // outputs of a handler/combo task (released when it ends)
  awaiting?: { key: number; start: number; timeout: number; generation: number };
  dead?: boolean;                // killed by another task
}

export interface SimInputs {
  held: () => boolean;            // trigger key physically down
  travel: () => number;           // 0..100 for the trigger key
  keyDown: (k: number) => boolean;
  depth?: (k: number) => number;  // 0..100 for any other key (defaults to 100 while it is down in the preview)
}

const KEY_COUNT = 68;
const SLICE = 256;
const i8 = (x: number) => (x << 24) >> 24;
const i32 = (c: Uint8Array, p: number) => c[p] | (c[p + 1] << 8) | (c[p + 2] << 16) | (c[p + 3] << 24);

export class ScriptSim {
  tasks: Task[] = [];
  vars: number[][] = [];
  globals = new Array(SCRIPT_GLOBALS).fill(0);
  leds = new Map<number, [number, number, number]>();
  events: OutEvent[] = [];
  blocked = new Set<number>();                       // physical keys whose normal output a script suppressed
  padAxis: (number | null)[] = [null, null, null, null, null, null];   // null = not overridden
  padButtons = new Set<number>();
  private mainHeld: Set<number>[] = [];              // outputs of each script's "main" block
  private t0 = performance.now();
  private history: { key: number; time: number }[] = [];
  private presses = new Map<number, { time: number; generation: number }>();
  private changed = new Map<number, number>();       // key -> time of its last press or release
  private down = new Set<number>();                  // keys held in the preview
  private pendPress = new Set<number>(); private pendRel = new Set<number>();
  private curPress = new Set<number>(); private curRel = new Set<number>();

  constructor(private prog: Compiled, private triggerKey: number, private io: SimInputs) {
    this.vars = prog.entries.map(() => new Array(SCRIPT_VARS).fill(0));
    this.mainHeld = prog.entries.map(() => new Set<number>());
    // "on boot" handlers start immediately, like after power-up
    prog.entries.forEach((e, n) => this.spawn(n, e.boot, -1, false, true));
  }

  now() { return Math.round(performance.now() - this.t0); }
  get running() { return this.tasks.some((t) => !t.main); }

  start(script: number, press: boolean) {
    const e = this.prog.entries[script];
    if (!e) return;
    this.spawn(script, press ? e.press : e.release, this.triggerKey, false, press);
  }

  /** a physical key went down */
  input(key: number) {
    const time = this.now();
    const generation = (this.presses.get(key)?.generation ?? 0) + 1;
    this.presses.set(key, { time, generation });
    this.down.add(key); this.changed.set(key, time); this.pendPress.add(key);
    this.history.push({ key, time });
    if (this.history.length > SEQUENCE_MAX) this.history.shift();
    const c = this.prog.code;
    for (const [script, { sequence }] of this.prog.entries.entries()) {
      if (sequence === 0xffff) continue;
      const count = c[sequence], window = c[sequence + 1] | (c[sequence + 2] << 8);
      const start = this.history.length - count;
      if (start < 0 || time - this.history[start].time > window) continue;
      if (this.history.slice(start).every((edge, i) => edge.key === c[sequence + 3 + i]))
        this.spawn(script, sequence + 3 + count, -1, false, true);
    }
  }

  /** a physical key went up */
  release(key: number) {
    this.down.delete(key);
    this.changed.set(key, this.now());
    this.pendRel.add(key);
  }

  private spawn(script: number, entry: number, key: number, main: boolean, dedupe: boolean) {
    if (entry === 0xffff) return;
    if (dedupe && this.tasks.some((t) => t.script === script && t.key === key && t.entry === entry)) return;
    if (this.tasks.length >= SCRIPT_TASKS) return;
    this.tasks.push({ main, script, key, entry, pc: entry, stack: [], fp: 0, wake: 0, syncing: false, held: new Set() });
  }

  stopAll() {
    for (const t of this.tasks) this.endTask(t);
    this.mainHeld.forEach((set, script) => { for (const c of [...set]) this.out(script, set, c, false); });
    this.tasks = [];
    this.leds.clear();
    this.blocked.clear();
    this.padAxis = [null, null, null, null, null, null];
    this.padButtons.clear();
    this.history = [];
  }

  /** Union of held key codes across tasks and "main" blocks. */
  held(): Set<number> {
    const s = new Set<number>();
    for (const t of this.tasks) for (const c of t.held) s.add(c);
    for (const m of this.mainHeld) for (const c of m) s.add(c);
    return s;
  }

  private out(_script: number, set: Set<number>, code: number, down: boolean) {
    if (down) { if (set.has(code)) return; set.add(code); } else { if (!set.has(code)) return; set.delete(code); }
    this.events.push({ t: this.now(), code, down });
  }

  private endTask(t: Task) {
    if (t.main) return;
    for (const c of [...t.held]) this.out(t.script, t.held, c, false);
  }

  private depthOf(k: number): number {
    if (k === this.triggerKey) return Math.floor(this.io.travel());
    return Math.floor(this.io.depth?.(k) ?? (this.down.has(k) ? 100 : 0));
  }

  /** one millisecond of the firmware: publish last frame's edges, start every "main" block, then run the tasks */
  tick() {
    const now = this.now();
    this.curPress = this.pendPress; this.curRel = this.pendRel;
    this.pendPress = new Set(); this.pendRel = new Set();
    this.prog.entries.forEach((e, n) => this.spawn(n, e.main, -1, true, true));
    const finished: Task[] = [];
    for (const t of [...this.tasks]) if (t.dead || this.step(t, now)) finished.push(t);
    for (const t of finished) this.endTask(t);
    this.tasks = this.tasks.filter((t) => !finished.includes(t));
  }

  /** returns true when the task has ended */
  private step(t: Task, now: number): boolean {
    const c = this.prog.code;
    if (t.awaiting) {
      const wait = t.awaiting, edge = this.presses.get(wait.key);
      const matched = !!edge && edge.generation !== wait.generation && edge.time - wait.start <= wait.timeout;
      if (!matched && now - wait.start < wait.timeout) return false;
      if (t.stack.length < SCRIPT_STACK) t.stack.push(+matched);
      t.awaiting = undefined;
    }
    if (t.syncing) { if (now - t.wake < 2) return false; t.syncing = false; }
    else if (now < t.wake) return false;

    const v = this.vars[t.script];
    let overflow = false;   // like the firmware: a task that overflows its stack ends
    const pop = () => t.stack.pop() ?? 0;
    const push = (value: number) => { if (t.stack.length < SCRIPT_STACK) t.stack.push(value | 0); else overflow = true; };
    const rd16 = () => { const x = c[t.pc] | (c[t.pc + 1] << 8); t.pc += 2; return x; };
    const outSet = t.main ? this.mainHeld[t.script] : t.held;
    for (let n = 0; n < SLICE; n++) {
      if (t.pc >= c.length) return true;
      if (overflow) return true;
      const op = c[t.pc++];
      let a: number, b: number;
      switch (op) {
        case OP.END: return true;
        case OP.PUSH: push(i32(c, t.pc)); t.pc += 4; break;
        case OP.LOAD: { const s = c[t.pc++]; push(s < SCRIPT_VARS ? v[s] : this.globals[(s - SCRIPT_VARS) % SCRIPT_GLOBALS]); break; }
        case OP.STORE: { const s = c[t.pc++], x = pop(); if (s < SCRIPT_VARS) v[s] = x; else this.globals[(s - SCRIPT_VARS) % SCRIPT_GLOBALS] = x; break; }
        case OP.ADD: b = pop(); a = pop(); push((a + b) | 0); break;
        case OP.SUB: b = pop(); a = pop(); push((a - b) | 0); break;
        case OP.MUL: b = pop(); a = pop(); push(Math.imul(a, b)); break;
        case OP.DIV: b = pop(); a = pop(); push(b ? Math.trunc(a / b) : 0); break;
        case OP.MOD: b = pop(); a = pop(); push(b ? a % b : 0); break;
        case OP.NEG: push(-pop()); break;
        case OP.EQ: b = pop(); a = pop(); push(+(a === b)); break;
        case OP.NE: b = pop(); a = pop(); push(+(a !== b)); break;
        case OP.LT: b = pop(); a = pop(); push(+(a < b)); break;
        case OP.LE: b = pop(); a = pop(); push(+(a <= b)); break;
        case OP.GT: b = pop(); a = pop(); push(+(a > b)); break;
        case OP.GE: b = pop(); a = pop(); push(+(a >= b)); break;
        case OP.NOT: push(+!pop()); break;
        case OP.AND: b = pop(); a = pop(); push(+(!!a && !!b)); break;
        case OP.OR: b = pop(); a = pop(); push(+(!!a || !!b)); break;
        case OP.JMP: t.pc = rd16(); break;
        case OP.JZ: { const to = rd16(); if (!pop()) t.pc = to; break; }
        case OP.KDOWN: this.out(t.script, outSet, rd16(), true); break;
        case OP.KUP: this.out(t.script, outSet, rd16(), false); break;
        case OP.SYNC: t.syncing = true; t.wake = now; return false;
        case OP.WAIT: t.wake = now + Math.max(0, pop()); return false;
        case OP.RELALL: for (const k of [...outSet]) this.out(t.script, outSet, k, false); break;
        case OP.AWAIT: {
          const key = c[t.pc++], timeout = pop();
          if (timeout <= 0) { push(0); break; }
          t.awaiting = { key, timeout, start: now, generation: this.presses.get(key)?.generation ?? 0 };
          return false;
        }
        case OP.HELD: push(+(t.key >= 0 && this.io.held())); break;
        case OP.TRAVEL: push(t.key >= 0 ? Math.floor(this.io.travel()) : 0); break;
        case OP.KEYQ: push(+this.io.keyDown(c[t.pc++])); break;
        case OP.TIME: push(now); break;
        case OP.RAND: a = pop(); push(a > 0 ? Math.floor(Math.random() * a) : 0); break;
        case OP.LED: {
          const tgt = c[t.pc], rgb: [number, number, number] = [c[t.pc + 1], c[t.pc + 2], c[t.pc + 3]];
          t.pc += 4;
          this.setLed(t.key, tgt, rgb);
          break;
        }
        case OP.LEDOFF: this.setLed(t.key, c[t.pc++], null); break;
        case OP.SET: { t.pc += 2; pop(); break; }           // settings change: no preview effect
        case OP.SAVE: break;
        case OP.MOUSE: {
          const kind = c[t.pc++];
          if (kind === 0 || kind === 1) {
            const mask = pop();
            for (let bit = 0; bit < 5; bit++) if (mask & (1 << bit)) this.out(t.script, outSet, 0x0130 + bit, kind === 0);
          } else if (kind === 2) { pop(); pop(); }
          else pop();
          break;
        }
        case OP.POP: pop(); break;

        // ---- v4: functions, arrays, tables ----
        case OP.LOADL: { const idx = t.fp + i8(c[t.pc++]); push(idx >= 0 && idx < t.stack.length ? t.stack[idx] : 0); break; }
        case OP.STOREL: { const idx = t.fp + i8(c[t.pc++]); a = pop(); if (idx >= 0 && idx < t.stack.length) t.stack[idx] = a; break; }
        case OP.CALL: {
          const to = rd16();
          const nargs = c[t.pc++];
          if (nargs > t.stack.length || to >= c.length || t.stack.length + 2 > SCRIPT_STACK) return true;
          t.stack.push(t.pc, t.fp);
          t.fp = t.stack.length;
          t.pc = to;
          break;
        }
        case OP.ENTER: { const n2 = c[t.pc++]; for (let i = 0; i < n2; i++) push(0); break; }
        case OP.RET: {
          const nargs = c[t.pc++];
          a = pop();
          if (t.fp < nargs + 2) return true;
          const ret = t.stack[t.fp - 2], caller = t.stack[t.fp - 1];
          t.stack.length = t.fp - 2 - nargs;
          t.fp = caller;
          t.pc = ret;
          push(a);
          break;
        }
        case OP.LOADX: {
          const base = c[t.pc], size = c[t.pc + 1]; t.pc += 2;
          a = pop();
          push(a >= 0 && a < size && base + a < SCRIPT_VARS ? v[base + a] : 0);
          break;
        }
        case OP.STOREX: {
          const base = c[t.pc], size = c[t.pc + 1]; t.pc += 2;
          b = pop(); a = pop();
          if (a >= 0 && a < size && base + a < SCRIPT_VARS) v[base + a] = b;
          break;
        }
        case OP.TABLE: {
          const at = rd16();
          a = pop();
          const count = c[at] | (c[at + 1] << 8);
          push(a >= 0 && a < count ? i32(c, at + 2 + 4 * a) : 0);
          break;
        }

        // ---- v4: bitwise and math ----
        case OP.BAND: b = pop(); a = pop(); push(a & b); break;
        case OP.BOR: b = pop(); a = pop(); push(a | b); break;
        case OP.BXOR: b = pop(); a = pop(); push(a ^ b); break;
        case OP.SHL: b = pop(); a = pop(); push(b < 0 || b > 31 ? 0 : a << b); break;
        case OP.SHR: b = pop(); a = pop(); push(b < 0 ? 0 : b > 31 ? (a < 0 ? -1 : 0) : a >> b); break;
        case OP.BNOT: push(~pop()); break;
        case OP.MATH: {
          const kind = c[t.pc++];
          if (kind === 0) { a = pop(); push(Math.abs(a)); }
          else if (kind === 1) { b = pop(); a = pop(); push(Math.min(a, b)); }
          else if (kind === 2) { b = pop(); a = pop(); push(Math.max(a, b)); }
          else if (kind === 3) { const hi = pop(); b = pop(); a = pop(); push(Math.min(hi, Math.max(b, a))); }
          else if (kind === 4) { a = pop(); push(a > 0 ? Math.floor(Math.sqrt(a)) : 0); }
          else if (kind === 5) { b = pop(); a = pop(); push(ipow(a, b)); }
          else if (kind === 6) { a = pop(); push(Math.sign(a)); }
          else return true;
          break;
        }

        // ---- v4: input, output and tasks ----
        case OP.DEPTH: push(this.depthOf(c[t.pc++])); break;
        case OP.PRESSED: push(+this.curPress.has(c[t.pc++])); break;
        case OP.RELEASED: push(+this.curRel.has(c[t.pc++])); break;
        case OP.PTIME: { const k = c[t.pc++]; push(now - (this.changed.get(k) ?? 0)); break; }
        case OP.BLOCK: {
          const k = c[t.pc], on = c[t.pc + 1]; t.pc += 2;
          const keys = k === KEY_ALL ? Array.from({ length: KEY_COUNT }, (_, i) => i) : [k === KEY_SELF ? t.key : k];
          for (const key of keys) if (key >= 0 && key < KEY_COUNT) { if (on) this.blocked.add(key); else this.blocked.delete(key); }
          break;
        }
        case OP.PAD: {
          const kind = c[t.pc], arg = c[t.pc + 1]; t.pc += 2;
          if (kind === PAD.axis && arg < 6) {
            a = pop();
            const lo = arg >= 4 ? 0 : -100;
            a = Math.min(100, Math.max(lo, a));
            this.padAxis[arg] = Math.trunc((a * 127) / 100);
          } else if (kind === PAD.axisOff && arg < 6) this.padAxis[arg] = null;
          else if (kind === PAD.press && arg < 16) this.padButtons.add(arg);
          else if (kind === PAD.release && arg < 16) this.padButtons.delete(arg);
          break;
        }
        case OP.RUN: {
          const e = rd16();
          if (!this.tasks.some((x) => x.script === t.script && x.entry === e)) this.spawnFrom(t, e);
          break;
        }
        case OP.KILL: {
          const e = rd16();
          for (const x of this.tasks) if (x !== t && x.script === t.script && x.entry === e) x.dead = true;
          break;
        }
        case OP.RUNNING: { const e = rd16(); push(+this.tasks.some((x) => x.script === t.script && x.entry === e)); break; }
        default: return true;   // corrupt code
      }
    }
    return false;
  }

  private spawnFrom(t: Task, entry: number) { this.spawn(t.script, entry, t.key, false, false); }

  private setLed(trigger: number, target: number, rgb: [number, number, number] | null) {
    const keys = target === KEY_ALL ? Array.from({ length: KEY_COUNT }, (_, i) => i) : [target === KEY_SELF ? trigger : target];
    for (const k of keys) {
      if (k < 0 || k >= KEY_COUNT) continue;
      if (rgb) this.leds.set(k, rgb); else this.leds.delete(k);
    }
  }
}

function ipow(a: number, e: number): number {
  if (e < 0) return a === 1 ? 1 : a === -1 ? (e % 2 ? -1 : 1) : 0;
  let r = 1, base = a | 0, n = e;
  while (n) { if (n & 1) r = Math.imul(r, base); base = Math.imul(base, base); n >>= 1; }
  return r | 0;
}
