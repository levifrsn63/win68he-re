// Browser twin of the firmware VM (firmware/src/script.c) — runs the same bytecode for the live preview.
import { OP, KEY_ALL, KEY_SELF, SCRIPT_VARS, SEQUENCE_MAX } from "./opcodes";
import type { Compiled } from "./compiler";

export interface OutEvent { t: number; code: number; down: boolean }

interface Task {
  pc: number;
  stack: number[];
  wake: number;
  syncing: boolean;
  held: Set<number>;
  script: number;
  key: number;
  awaiting?: { key: number; start: number; timeout: number; generation: number };
}

export interface SimInputs {
  held: () => boolean;            // trigger key physically down
  travel: () => number;           // 0..100
  keyDown: (k: number) => boolean;
}

export class ScriptSim {
  tasks: Task[] = [];
  vars: number[][] = [];
  leds = new Map<number, [number, number, number]>();
  events: OutEvent[] = [];
  private t0 = performance.now();
  private history: { key: number; time: number }[] = [];
  private presses = new Map<number, { time: number; generation: number }>();

  constructor(private prog: Compiled, private triggerKey: number, private io: SimInputs) {
    this.vars = prog.entries.map(() => new Array(SCRIPT_VARS).fill(0));
  }

  now() { return Math.round(performance.now() - this.t0); }
  get running() { return this.tasks.length > 0; }

  start(script: number, press: boolean) {
    const e = this.prog.entries[script];
    if (!e) return;
    this.spawn(script, press ? e.press : e.release, press, this.triggerKey);
  }

  input(key: number) {
    const time = this.now();
    const generation = (this.presses.get(key)?.generation ?? 0) + 1;
    this.presses.set(key, { time, generation });
    this.history.push({ key, time });
    if (this.history.length > SEQUENCE_MAX) this.history.shift();
    const c = this.prog.code;
    for (const [script, { sequence }] of this.prog.entries.entries()) {
      if (sequence === 0xffff) continue;
      const count = c[sequence], window = c[sequence + 1] | (c[sequence + 2] << 8);
      const start = this.history.length - count;
      if (start < 0 || time - this.history[start].time > window) continue;
      if (this.history.slice(start).every((edge, i) => edge.key === c[sequence + 3 + i]))
        this.spawn(script, sequence + 3 + count, true, -1);
    }
  }

  private spawn(script: number, pc: number, press: boolean, key: number) {
    if (pc === 0xffff) return;
    if (press && this.tasks.some((t) => t.script === script && t.key === key)) return;
    if (this.tasks.length >= 4) return;
    this.tasks.push({ pc, stack: [], wake: 0, syncing: false, held: new Set(), script, key });
  }

  stopAll() {
    for (const t of this.tasks) this.endTask(t);
    this.tasks = [];
    this.leds.clear();
    this.history = [];
  }

  /** Union of held key codes across tasks. */
  held(): Set<number> {
    const s = new Set<number>();
    for (const t of this.tasks) for (const c of t.held) s.add(c);
    return s;
  }

  private endTask(t: Task) {
    for (const c of t.held) this.events.push({ t: this.now(), code: c, down: false });
    t.held.clear();
  }

  tick() {
    const c = this.prog.code, now = this.now();
    for (const t of [...this.tasks]) {
      if (t.awaiting) {
        const wait = t.awaiting, edge = this.presses.get(wait.key);
        const matched = !!edge && edge.generation !== wait.generation && edge.time - wait.start <= wait.timeout;
        if (!matched && now - wait.start < wait.timeout) continue;
        if (t.stack.length < 16) t.stack.push(+matched);
        t.awaiting = undefined;
      }
      if (t.syncing) { if (now - t.wake < 2) continue; t.syncing = false; }
      else if (now < t.wake) continue;
      const v = this.vars[t.script];
      const pop = () => t.stack.pop() ?? 0;
      const push = (value: number) => { if (t.stack.length < 16) t.stack.push(value | 0); };
      const rd16 = () => { const x = c[t.pc] | (c[t.pc + 1] << 8); t.pc += 2; return x; };
      let done = false;
      for (let n = 0; n < 256 && !done; n++) {
        if (t.pc >= c.length) { done = true; break; }
        const op = c[t.pc++];
        let a: number, b: number;
        switch (op) {
          case OP.END: done = true; break;
          case OP.PUSH: push(c[t.pc] | (c[t.pc + 1] << 8) | (c[t.pc + 2] << 16) | (c[t.pc + 3] << 24)); t.pc += 4; break;
          case OP.LOAD: push(v[c[t.pc++] % SCRIPT_VARS]); break;
          case OP.STORE: v[c[t.pc++] % SCRIPT_VARS] = pop(); break;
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
          case OP.KDOWN: { const k = rd16(); if (!t.held.has(k)) { t.held.add(k); this.events.push({ t: now, code: k, down: true }); } break; }
          case OP.KUP: { const k = rd16(); if (t.held.delete(k)) this.events.push({ t: now, code: k, down: false }); break; }
          case OP.SYNC: t.syncing = true; t.wake = now; n = 999; break;
          case OP.WAIT: t.wake = now + Math.max(0, pop()); n = 999; break;
          case OP.RELALL: for (const k of t.held) this.events.push({ t: now, code: k, down: false }); t.held.clear(); break;
          case OP.AWAIT: {
            const key = c[t.pc++], timeout = pop();
            if (timeout <= 0) { push(0); break; }
            t.awaiting = { key, timeout, start: now, generation: this.presses.get(key)?.generation ?? 0 };
            n = 999;
            break;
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
          case OP.POP: pop(); break;
          default: done = true;
        }
      }
      if (done) { this.endTask(t); this.tasks = this.tasks.filter((x) => x !== t); }
    }
  }

  private setLed(trigger: number, target: number, rgb: [number, number, number] | null) {
    const keys = target === KEY_ALL ? Array.from({ length: 68 }, (_, i) => i) : [target === KEY_SELF ? trigger : target];
    for (const k of keys) {
      if (k < 0 || k >= 68) continue;
      if (rgb) this.leds.set(k, rgb); else this.leds.delete(k);
    }
  }
}
