// Script language -> bytecode for the keyboard's VM (firmware/src/script.c).
//
//   on press { ... }  on release { ... }      (top-level statements = on press)
//   tap ctrl+c, v          press shift        release shift        release all
//   type "hello\n"         wait 30ms          led self #ff3b30     led all off
//   repeat 3 { }  while held { }  loop { }  if a > 2 { } else { }  break  continue  stop
//   x = x + 1     toggled = not toggled     (variables keep their value between presses)
//   expressions: held  travel  time  random(n)  key(shift)  1.5mm  200ms  2s  and or not == != < <= > >=
import { OP, KEY_ALL, KEY_SELF, SCRIPT_VARS, SCRIPT_MAX, HDR_SIZE, SCRIPT_REGION, SEQUENCE_MAX } from "./opcodes";
import { KEYCODES, keyIndex, US_LAYOUT } from "./keynames";

export class ScriptError extends Error {
  constructor(msg: string, public line: number, public col: number) { super(msg); }
}

type Tok =
  | { t: "num"; v: number; unit: string; line: number; col: number; text: string }
  | { t: "id"; v: string; line: number; col: number; text: string }
  | { t: "str"; v: string; line: number; col: number; text: string }
  | { t: "color"; v: [number, number, number]; line: number; col: number; text: string }
  | { t: "op"; v: string; line: number; col: number; text: string }
  | { t: "eof"; v: ""; line: number; col: number; text: string };

const OPS = ["==", "!=", "<=", ">=", "&&", "||", "+=", "-=", "{", "}", "(", ")", ",", "+", "-", "*", "/", "%", "<", ">", "=", "!"];

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1, col = 1;
  const adv = (n = 1) => { for (let k = 0; k < n; k++) { if (src[i] === "\n") { line++; col = 1; } else col++; i++; } };
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { adv(); continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") adv(); continue; }
    const L = line, C = col;
    if (c === "#") {
      const m = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/.exec(src.slice(i));
      if (m) {
        let h = m[1];
        if (h.length === 3) h = h.split("").map((x) => x + x).join("");
        out.push({ t: "color", v: [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)], line: L, col: C, text: m[0] });
        adv(m[0].length);
      } else { while (i < src.length && src[i] !== "\n") adv(); }   // # comment
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(\d+(?:\.\d+)?|\.\d+)(ms|mm|s|%)?/.exec(src.slice(i))!;
      out.push({ t: "num", v: parseFloat(m[1]), unit: m[2] ?? "", line: L, col: C, text: m[0] });
      adv(m[0].length);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: "id", v: m[0], line: L, col: C, text: m[0] });
      adv(m[0].length);
      continue;
    }
    if (c === '"') {
      let s = "";
      adv();
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\") {
          adv();
          const e = src[i];
          s += e === "n" ? "\n" : e === "t" ? "\t" : e;
        } else s += src[i];
        adv();
      }
      if (src[i] !== '"') throw new ScriptError("text is missing its closing \"", L, C);
      adv();
      out.push({ t: "str", v: s, line: L, col: C, text: s });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ScriptError(`unexpected "${c}"`, L, C);
    out.push({ t: "op", v: op, line: L, col: C, text: op });
    adv(op.length);
  }
  out.push({ t: "eof", v: "", line, col, text: "end of script" });
  return out;
}

const RESERVED = new Set(["on", "press", "release", "tap", "type", "wait", "repeat", "while", "loop", "if", "else",
  "led", "self", "all", "off", "stop", "break", "continue", "held", "travel", "time", "random", "key", "and", "or",
  "not", "true", "false", "let", "await", "sequence", "within"]);

export interface CompileOptions { travelMm: number }

interface Loop { breaks: number[]; continueTo: number }

class Gen {
  code: number[] = [];
  vars = new Map<string, number>();
  loops: Loop[] = [];
  private jumps: number[] = [];
  advanced = false;
  private toks: Tok[];
  private p = 0;
  constructor(toks: Tok[], private opt: CompileOptions) { this.toks = toks; }

  // ---- token helpers ----
  peek(o = 0) { return this.toks[Math.min(this.p + o, this.toks.length - 1)]; }
  next() { return this.toks[this.p++]; }
  isOp(v: string) { const t = this.peek(); return t.t === "op" && t.v === v; }
  isId(v: string) { const t = this.peek(); return t.t === "id" && t.v.toLowerCase() === v; }
  fail(msg: string, t = this.peek()): never { throw new ScriptError(msg, t.line, t.col); }
  expectOp(v: string) { if (!this.isOp(v)) this.fail(`expected "${v}" but found ${this.peek().text}`); this.next(); }
  expectId(v: string) { if (!this.isId(v)) this.fail(`expected "${v}"`); this.next(); }

  // ---- emit ----
  op(o: number) { this.code.push(o); }
  u8(v: number) { this.code.push(v & 255); }
  u16(v: number) { this.code.push(v & 255, (v >> 8) & 255); }
  i32(v: number) { this.code.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255); }
  push(v: number) { this.op(OP.PUSH); this.i32(v | 0); }
  jump(o: number): number { this.op(o); this.u16(0); const at = this.here - 2; this.jumps.push(at); return at; }
  patch(at: number, to: number) { this.code[at] = to & 255; this.code[at + 1] = (to >> 8) & 255; }
  get here() { return this.code.length; }

  varSlot(name: string, t: Tok) {
    let s = this.vars.get(name);
    if (s === undefined) {
      if (this.vars.size >= SCRIPT_VARS) this.fail(`too many variables (max ${SCRIPT_VARS})`, t);
      s = this.vars.size;
      this.vars.set(name, s);
    }
    return s;
  }

  // ---- program ----
  physicalKey() {
    const t = this.next();
    const idx = keyIndex(t.t === "num" ? t.text : t.t === "id" ? t.v : "");
    if (idx === undefined) this.fail(`unknown physical key "${t.text}"`, t);
    return idx;
  }

  program(base: number): Entry {
    let press = -1, release = -1;
    let sequence = -1, looseEntry = -1, looseEnd = -1;
    const loose = () => {
      const start = this.here;
      while (!this.isId("on") && this.peek().t !== "eof") this.stmt();
      return start === this.here ? -1 : start;
    };
    while (this.peek().t !== "eof") {
      if (this.isId("on")) {
        this.next();
        const which = this.next();
        if (which.t !== "id") this.fail('expected press, release or sequence', which);
        const event = which.v.toLowerCase();
        if (event === "sequence") {
          if (sequence >= 0) this.fail("only one sequence handler per script", which);
          const keys = [this.physicalKey()];
          while (this.isOp(",")) { this.next(); keys.push(this.physicalKey()); }
          if (keys.length < 2 || keys.length > SEQUENCE_MAX)
            this.fail(`a sequence needs 2–${SEQUENCE_MAX} keys`, which);
          this.expectId("within");
          const time = this.next();
          if (time.t !== "num" || !["", "ms", "s"].includes(time.unit))
            this.fail("expected a time such as 500ms or 2s", time);
          const duration = Math.round(time.v * (time.unit === "s" ? 1000 : 1));
          if (duration < 1 || duration > 65535) this.fail("sequence window must be 1–65535 ms", time);
          sequence = this.here;
          this.advanced = true;
          this.u8(keys.length);
          this.u16(duration);
          for (const key of keys) this.u8(key);
        } else if (event !== "press" && event !== "release") {
          this.fail("expected press, release or sequence", which);
        }
        const start = this.here;
        this.block();
        this.op(OP.RELALL);
        this.op(OP.END);
        if (event === "press") { if (press >= 0) this.fail("there is already an \"on press\"", which); press = start; }
        else if (event === "release") { if (release >= 0) this.fail("there is already an \"on release\"", which); release = start; }
      } else {
        const s = loose();
        if (s >= 0) {
          if (looseEnd >= 0) this.patch(looseEnd, s);
          else looseEntry = s;
          looseEnd = this.jump(OP.JMP);
        }
      }
    }
    if (looseEntry >= 0) {
      if (press >= 0) this.fail('put loose statements inside "on press { }" when you also have one');
      press = looseEntry;
      this.patch(looseEnd, this.here);
      this.op(OP.END);
    }
    for (const at of this.jumps) this.patch(at, base + (this.code[at] | (this.code[at + 1] << 8)));
    const offset = (pc: number) => pc < 0 ? 0xffff : pc + base;
    return { press: offset(press), release: offset(release), sequence: offset(sequence) };
  }

  block() {
    this.expectOp("{");
    while (!this.isOp("}")) {
      if (this.peek().t === "eof") this.fail("missing \"}\"");
      this.stmt();
    }
    this.next();
  }

  stmt() {
    const t = this.peek();
    if (t.t !== "id") this.fail(`expected a command, found ${t.text}`);
    const w = t.v.toLowerCase();
    switch (w) {
      case "tap": this.next(); this.combos("tap"); return;
      case "press": this.next(); this.combos("press"); return;
      case "release":
        this.next();
        if (this.isId("all")) { this.next(); this.op(OP.RELALL); this.op(OP.SYNC); return; }
        this.combos("release"); return;
      case "type": {
        this.next();
        const s = this.next();
        if (s.t !== "str") this.fail('type needs text in quotes, like type "hello"', s);
        for (const ch of s.v) {
          const m = US_LAYOUT[ch];
          if (!m) this.fail(`can't type "${ch}"`, s);
          if (m[1]) { this.op(OP.KDOWN); this.u16(0xe1); }
          this.op(OP.KDOWN); this.u16(m[0]); this.op(OP.SYNC);
          this.op(OP.KUP); this.u16(m[0]);
          if (m[1]) { this.op(OP.KUP); this.u16(0xe1); }
          this.op(OP.SYNC);
        }
        return;
      }
      case "wait": this.next(); this.expr(); this.op(OP.WAIT); return;
      case "repeat": {
        this.next();
        const slot = this.varSlot(`__rep${this.here}`, t);
        this.expr(); this.op(OP.STORE); this.u8(slot);
        const top = this.here;
        this.op(OP.LOAD); this.u8(slot); this.push(0); this.op(OP.GT);
        const exit = this.jump(OP.JZ);
        this.op(OP.LOAD); this.u8(slot); this.push(1); this.op(OP.SUB); this.op(OP.STORE); this.u8(slot);
        this.loopBody(top);
        const j = this.jump(OP.JMP); this.patch(j, top);
        this.endLoop(exit);
        return;
      }
      case "while": {
        this.next();
        const top = this.here;
        this.expr();
        const exit = this.jump(OP.JZ);
        this.loopBody(top);
        const j = this.jump(OP.JMP); this.patch(j, top);
        this.endLoop(exit);
        return;
      }
      case "loop": {
        this.next();
        const top = this.here;
        this.loopBody(top);
        const j = this.jump(OP.JMP); this.patch(j, top);
        this.endLoop(-1);
        return;
      }
      case "break": case "continue": {
        this.next();
        const l = this.loops[this.loops.length - 1];
        if (!l) this.fail(`"${w}" only works inside a loop`, t);
        if (w === "break") l.breaks.push(this.jump(OP.JMP));
        else this.patch(this.jump(OP.JMP), l.continueTo);
        return;
      }
      case "if": this.next(); this.ifStmt(); return;
      case "led": this.next(); this.led(); return;
      case "stop": this.next(); this.op(OP.RELALL); this.op(OP.END); return;
      case "let": this.next(); this.assign(); return;
    }
    if (RESERVED.has(w)) this.fail(`"${t.v}" can't start a line here`);
    this.assign();
  }

  loopBody(top: number) {
    this.loops.push({ breaks: [], continueTo: top });
    this.block();
  }

  endLoop(exit: number) {
    const l = this.loops.pop()!;
    if (exit >= 0) this.patch(exit, this.here);
    for (const b of l.breaks) this.patch(b, this.here);
  }

  ifStmt() {
    this.expr();
    const els = this.jump(OP.JZ);
    this.block();
    if (this.isId("else")) {
      this.next();
      const end = this.jump(OP.JMP);
      this.patch(els, this.here);
      if (this.isId("if")) { this.next(); this.ifStmt(); } else this.block();
      this.patch(end, this.here);
    } else this.patch(els, this.here);
  }

  assign() {
    const t = this.next();
    if (t.t !== "id") this.fail("expected a variable name", t);
    if (RESERVED.has(t.v.toLowerCase())) this.fail(`"${t.v}" is a reserved word`, t);
    const slot = this.varSlot(t.v, t);
    if (this.isOp("+=") || this.isOp("-=")) {
      const o = this.next().v;
      this.op(OP.LOAD); this.u8(slot); this.expr(); this.op(o === "+=" ? OP.ADD : OP.SUB);
    } else {
      if (!this.isOp("=")) this.fail(`unknown command "${t.v}"`, t);
      this.next();
      this.expr();
    }
    this.op(OP.STORE); this.u8(slot);
  }

  led() {
    const t = this.next();
    let target: number;
    if (t.t === "id" && t.v.toLowerCase() === "self") target = KEY_SELF;
    else if (t.t === "id" && t.v.toLowerCase() === "all") target = KEY_ALL;
    else {
      const name = t.t === "num" ? String(t.v) : t.t === "id" ? t.v : "";
      const k = keyIndex(name);
      if (k === undefined) this.fail(`unknown key "${t.text}" (use self, all or a key name)`, t);
      target = k;
    }
    const c = this.next();
    if (c.t === "id" && c.v.toLowerCase() === "off") { this.op(OP.LEDOFF); this.u8(target); return; }
    if (c.t !== "color") this.fail("led needs a colour like #ff3b30 or off", c);
    this.op(OP.LED); this.u8(target); this.u8(c.v[0]); this.u8(c.v[1]); this.u8(c.v[2]);
  }

  combo(): number[] {
    const parts: number[] = [];
    do {
      if (parts.length) this.next();   // '+'
      const t = this.next();
      const name = t.t === "num" ? t.text : t.t === "id" ? t.v.toLowerCase() : "";
      const code = KEYCODES.get(name);
      if (code === undefined || code === 0x100) this.fail(`unknown key "${t.text}"`, t);
      parts.push(code);
    } while (this.isOp("+"));
    return parts;
  }

  combos(kind: "tap" | "press" | "release") {
    do {
      if (this.isOp(",")) this.next();
      const parts = this.combo();
      if (kind !== "release") for (const c of parts) { this.op(OP.KDOWN); this.u16(c); }
      if (kind === "tap") this.op(OP.SYNC);
      if (kind !== "press") for (const c of [...parts].reverse()) { this.op(OP.KUP); this.u16(c); }
      this.op(OP.SYNC);
    } while (this.isOp(","));
  }

  // ---- expressions (precedence climbing) ----
  expr() { this.or(); }
  or() { this.and(); while (this.isId("or") || this.isOp("||")) { this.next(); this.and(); this.op(OP.OR); } }
  and() { this.not(); while (this.isId("and") || this.isOp("&&")) { this.next(); this.not(); this.op(OP.AND); } }
  not() { if (this.isId("not") || this.isOp("!")) { this.next(); this.not(); this.op(OP.NOT); } else this.cmp(); }
  cmp() {
    this.add();
    const map: Record<string, number> = { "==": OP.EQ, "!=": OP.NE, "<": OP.LT, "<=": OP.LE, ">": OP.GT, ">=": OP.GE };
    const t = this.peek();
    if (t.t === "op" && map[t.v] !== undefined) { this.next(); this.add(); this.op(map[t.v]); }
  }
  add() {
    this.mul();
    for (;;) {
      if (this.isOp("+")) { this.next(); this.mul(); this.op(OP.ADD); }
      else if (this.isOp("-")) { this.next(); this.mul(); this.op(OP.SUB); }
      else return;
    }
  }
  mul() {
    this.unary();
    for (;;) {
      if (this.isOp("*")) { this.next(); this.unary(); this.op(OP.MUL); }
      else if (this.isOp("/")) { this.next(); this.unary(); this.op(OP.DIV); }
      else if (this.isOp("%")) { this.next(); this.unary(); this.op(OP.MOD); }
      else return;
    }
  }
  unary() { if (this.isOp("-")) { this.next(); this.unary(); this.op(OP.NEG); } else this.primary(); }
  primary() {
    const t = this.next();
    if (t.t === "num") {
      let v = t.v;
      if (t.unit === "s") v *= 1000;
      else if (t.unit === "mm") v = (v / this.opt.travelMm) * 100;       // travel is 0..100
      this.push(Math.round(v));
      return;
    }
    if (t.t === "op" && t.v === "(") { this.expr(); this.expectOp(")"); return; }
    if (t.t !== "id") this.fail(`expected a value, found ${t.text}`, t);
    const w = t.v.toLowerCase();
    switch (w) {
      case "true": this.push(1); return;
      case "false": this.push(0); return;
      case "held": this.op(OP.HELD); return;
      case "travel": this.op(OP.TRAVEL); return;
      case "time": this.op(OP.TIME); return;
      case "random": this.expectOp("("); this.expr(); this.expectOp(")"); this.op(OP.RAND); return;
      case "await": {
        this.expectOp("(");
        const key = this.physicalKey();
        this.expectOp(",");
        this.expr();
        this.expectOp(")");
        this.op(OP.AWAIT);
        this.u8(key);
        this.advanced = true;
        return;
      }
      case "key": {
        this.expectOp("(");
        const idx = this.physicalKey();
        this.expectOp(")");
        this.op(OP.KEYQ); this.u8(idx);
        return;
      }
    }
    if (RESERVED.has(w)) this.fail(`"${t.v}" isn't a value`, t);
    this.op(OP.LOAD); this.u8(this.varSlot(t.v, t));
  }
}

export interface ScriptSource { name: string; src: string }
interface Entry { press: number; release: number; sequence: number }
export interface Compiled { code: Uint8Array; entries: Entry[]; advanced: boolean }

/** Compile all scripts into one code buffer. Throws ScriptError with .script set. */
export function compileAll(scripts: ScriptSource[], opt: CompileOptions): Compiled {
  if (scripts.length > SCRIPT_MAX) throw new Error(`at most ${SCRIPT_MAX} scripts`);
  const code: number[] = new Array(SCRIPT_MAX * 2).fill(255);
  const entries: Entry[] = [];
  let advanced = false;
  scripts.forEach((s, n) => {
    try {
      const g = new Gen(tokenize(s.src), opt);
      const e = g.program(code.length);
      if (code.length + g.code.length > SCRIPT_REGION - HDR_SIZE) g.fail("compiled scripts exceed keyboard storage");
      code.push(...g.code);
      code[n * 2] = e.sequence & 255;
      code[n * 2 + 1] = e.sequence >> 8;
      advanced ||= g.advanced;
      entries.push(e);
    } catch (err) {
      (err as ScriptError & { script?: number }).script = n;
      throw err;
    }
  });
  return { code: new Uint8Array(code), entries, advanced };
}

/** Errors for one script, for live feedback while typing. */
export function check(src: string, opt: CompileOptions): ScriptError | null {
  try { compileAll([{ name: "", src }], opt); return null; } catch (e) { return e instanceof ScriptError ? e : new ScriptError(String(e), 1, 1); }
}

// ---- flash blob ----

function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildBlob(scripts: ScriptSource[], opt: CompileOptions): Uint8Array {
  if (scripts.length > SCRIPT_MAX) throw new Error(`at most ${SCRIPT_MAX} scripts`);
  const { code, entries, advanced } = compileAll(scripts, opt);
  const src = new TextEncoder().encode(JSON.stringify(scripts.map((s) => ({ name: s.name, src: s.src }))));
  const total = HDR_SIZE + code.length + src.length;
  if (total > SCRIPT_REGION) throw new Error(`scripts are ${total} bytes; the keyboard holds ${SCRIPT_REGION}`);
  const b = new Uint8Array(total);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x53383657, true);
  v.setUint16(4, advanced ? 2 : 1, true);
  v.setUint16(6, scripts.length, true);
  v.setUint16(8, code.length, true);
  v.setUint16(10, src.length, true);
  for (let i = 0; i < SCRIPT_MAX; i++) {
    const e = entries[i] ?? { press: 0xffff, release: 0xffff };
    v.setUint16(16 + 4 * i, e.press, true);
    v.setUint16(18 + 4 * i, e.release, true);
  }
  b.set(code, HDR_SIZE);
  b.set(src, HDR_SIZE + code.length);
  v.setUint32(12, crc32(b), true);
  return b;
}

export function parseBlob(b: Uint8Array): ScriptSource[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < HDR_SIZE || v.getUint32(0, true) !== 0x53383657) return [];
  const codeLen = v.getUint16(8, true), srcLen = v.getUint16(10, true);
  try {
    return JSON.parse(new TextDecoder().decode(b.subarray(HDR_SIZE + codeLen, HDR_SIZE + codeLen + srcLen)));
  } catch { return []; }
}
