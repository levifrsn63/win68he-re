// Script language -> bytecode for the keyboard's VM (firmware/src/script.c, blob format 4).
// The full reference is docs/SCRIPTING.md; every snippet there is compiled by webui/tests.
import {
  OP, SET, LIGHT_MODES, MOUSE_BUTTONS, MATH_FN, PAD, PAD_AXES, KEY_ALL, KEY_SELF,
  SCRIPT_VARS, SCRIPT_GLOBALS, SCRIPT_MAX, SCRIPT_FORMAT, SCRIPT_PROTO_V4, HDR_SIZE, SCRIPT_REGION, SEQUENCE_MAX, TABLES,
} from "./opcodes";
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

// longest first: "<<" must come before "<", "/=" after the "//" comment check
const OPS = ["<<", ">>", "==", "!=", "<=", ">=", "&&", "||", "+=", "-=", "*=", "/=", "%=",
  "{", "}", "(", ")", "[", "]", ",", "+", "-", "*", "/", "%", "<", ">", "=", "!", "&", "|", "^", "~"];

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1, col = 1;
  const adv = (n = 1) => { for (let k = 0; k < n; k++) { if (src[i] === "\n") { line++; col = 1; } else col++; i++; } };
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c) || c === ";") { adv(); continue; }   // ";" optionally separates statements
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

const RESERVED = new Set([
  // top level
  "on", "boot", "global", "main", "combo", "function", "array", "const", "return", "run", "kill", "running",
  // commands
  "profile", "set", "save", "click", "mouse", "move", "scroll", "press", "release", "tap", "type", "wait", "repeat", "while", "loop", "if", "else",
  "led", "self", "all", "off", "stop", "break", "continue", "block", "unblock", "pad", "let", "await", "sequence", "within",
  // values
  "held", "travel", "time", "random", "key", "depth", "pressed", "released", "ptime", "abs", "min", "max", "clamp", "sqrt", "pow", "sign",
  "and", "or", "not", "true", "false",
]);
const TOP_LEVEL = new Set(["on", "main", "combo", "function", "array", "const"]);
const COMPOUND: Record<string, number> = { "+=": OP.ADD, "-=": OP.SUB, "*=": OP.MUL, "/=": OP.DIV, "%=": OP.MOD };

export interface CompileOptions { travelMm: number; globals?: Map<string, number> }

interface Loop { breaks: number[]; continueTo: number }
interface Ref { at: number; kind: "combo" | "func" | "table"; name: string; nargs: number; tok: Tok }
interface FnCtx { params: Map<string, number>; locals: Map<string, number>; nparams: number }

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

class Gen {
  code: number[] = [];
  vars = new Map<string, number>();                                  // scalar variables -> local slot
  arrays = new Map<string, { base: number; size: number }>();
  tables = new Map<string, { values: number[]; at: number }>();
  comboAt = new Map<string, number>();                                // local code offsets
  funcs = new Map<string, { nargs: number; start: number }>();
  refs: Ref[] = [];
  loops: Loop[] = [];
  private nextSlot = 0;
  private jumps: number[] = [];
  private fn: FnCtx | null = null;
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
  private atTop() { const t = this.peek(); return t.t === "id" && TOP_LEVEL.has(t.v.toLowerCase()); }

  // ---- emit ----
  op(o: number) { this.code.push(o); }
  u8(v: number) { this.code.push(v & 255); }
  u16(v: number) { this.code.push(v & 255, (v >> 8) & 255); }
  i32(v: number) { this.code.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255); }
  push(v: number) { this.op(OP.PUSH); this.i32(v | 0); }
  jump(o: number): number { this.op(o); this.u16(0); const at = this.here - 2; this.jumps.push(at); return at; }
  patch(at: number, to: number) { this.code[at] = to & 255; this.code[at + 1] = (to >> 8) & 255; }
  get here() { return this.code.length; }
  /** a u16 operand whose value (a combo, function or table offset) is only known once the whole script is read */
  refAt(kind: Ref["kind"], name: string, tok: Tok, nargs = 0) {
    this.refs.push({ at: this.here, kind, name, nargs, tok });
    this.u16(0);
  }

  // ---- variables ----
  varSlot(name: string, t: Tok) {
    const g = this.opt.globals?.get(name.toLowerCase());
    if (g !== undefined) return SCRIPT_VARS + g;
    let s = this.vars.get(name);
    if (s === undefined) {
      if (this.nextSlot >= SCRIPT_VARS) this.fail(`too many variables (max ${SCRIPT_VARS} per script, arrays included)`, t);
      s = this.nextSlot++;
      this.vars.set(name, s);
    }
    return s;
  }
  private loadVar(t: Tok) {
    const f = this.fn;
    const off = f ? (f.params.get(t.text) ?? f.locals.get(t.text)) : undefined;
    if (off !== undefined) { this.op(OP.LOADL); this.u8(off); return; }
    this.op(OP.LOAD); this.u8(this.varSlot(t.text, t));
  }
  private storeVar(t: Tok, declare: boolean) {
    const f = this.fn;
    if (f) {
      if (declare && !f.params.has(t.text) && !f.locals.has(t.text)) f.locals.set(t.text, f.locals.size);
      const off = f.params.get(t.text) ?? f.locals.get(t.text);
      if (off !== undefined) { this.op(OP.STOREL); this.u8(off); return; }
    }
    this.op(OP.STORE); this.u8(this.varSlot(t.text, t));
  }

  // ---- program ----
  physicalKey() {
    const t = this.next();
    const idx = keyIndex(t.t === "num" ? t.text : t.t === "id" ? t.v : "");
    if (idx === undefined) this.fail(`unknown physical key "${t.text}"`, t);
    return idx;
  }

  program(base: number): Entry {
    let press = -1, release = -1, sequence = -1, boot = -1, main = -1, looseEntry = -1, looseEnd = -1;
    const loose = () => {
      const start = this.here;
      while (!this.atTop() && this.peek().t !== "eof") this.stmt();
      return start === this.here ? -1 : start;
    };
    while (this.peek().t !== "eof") {
      if (this.isId("on")) {
        this.next();
        const which = this.next();
        if (which.t !== "id") this.fail("expected press, release, boot or sequence", which);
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
          this.u8(keys.length);
          this.u16(duration);
          for (const key of keys) this.u8(key);
        } else if (event !== "press" && event !== "release" && event !== "boot") {
          this.fail("expected press, release, boot or sequence", which);
        }
        const start = this.here;
        this.block();
        this.op(OP.RELALL);
        this.op(OP.END);
        if (event === "press") { if (press >= 0) this.fail("there is already an \"on press\"", which); press = start; }
        else if (event === "release") { if (release >= 0) this.fail("there is already an \"on release\"", which); release = start; }
        else if (event === "boot") { if (boot >= 0) this.fail("there is already an \"on boot\"", which); boot = start; }
      } else if (this.isId("main")) {
        const kw = this.next();
        if (main >= 0) this.fail('there is already a "main" block', kw);
        main = this.here;
        this.block();
        this.op(OP.END);   // no RELALL: main's outputs last until released (or the script stops)
      } else if (this.isId("combo")) {
        this.next();
        const n = this.next();
        if (n.t !== "id") this.fail("expected a name after combo", n);
        if (this.comboAt.has(n.v)) this.fail(`there is already a combo named "${n.v}"`, n);
        this.comboAt.set(n.v, this.here);
        this.block();
        this.op(OP.RELALL);
        this.op(OP.END);
      } else if (this.isId("function")) this.functionDef();
      else if (this.isId("array")) this.arrayDef();
      else if (this.isId("const")) this.constDef();
      else {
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
    this.finish();
    for (const at of this.jumps) this.patch(at, base + (this.code[at] | (this.code[at + 1] << 8)));
    const offset = (pc: number) => pc < 0 ? 0xffff : pc + base;
    return { press: offset(press), release: offset(release), sequence: offset(sequence), boot: offset(boot), main: offset(main) };
  }

  /** Constant tables go after the code, then every named reference gets its final offset. */
  private finish() {
    for (const tb of this.tables.values()) {
      tb.at = this.here;
      this.u16(tb.values.length);
      for (const v of tb.values) this.i32(v);
    }
    for (const r of this.refs) {
      let local: number;
      if (r.kind === "combo") {
        const v = this.comboAt.get(r.name);
        if (v === undefined) this.fail(`there is no combo named "${r.name}"`, r.tok);
        local = v;
      } else if (r.kind === "func") {
        const f = this.funcs.get(r.name);
        if (!f) this.fail(`there is no function named "${r.name}"`, r.tok);
        if (f.nargs !== r.nargs) this.fail(`${r.name} takes ${f.nargs} argument${f.nargs === 1 ? "" : "s"}, but ${r.nargs} given`, r.tok);
        local = f.start;
      } else {
        const tb = this.tables.get(r.name);
        if (!tb) this.fail(`there is no table named "${r.name}"`, r.tok);
        local = tb.at;
      }
      this.patch(r.at, local);
      this.jumps.push(r.at);
    }
  }

  block() {
    this.expectOp("{");
    while (!this.isOp("}")) {
      if (this.peek().t === "eof") this.fail("missing \"}\"");
      this.stmt();
    }
    this.next();
  }

  private functionDef() {
    this.next();
    const n = this.next();
    if (n.t !== "id") this.fail("expected a name after function", n);
    if (this.funcs.has(n.v)) this.fail(`there is already a function named "${n.v}"`, n);
    this.expectOp("(");
    const names: string[] = [];
    while (!this.isOp(")")) {
      const p = this.next();
      if (p.t !== "id") this.fail("expected a parameter name", p);
      if (names.includes(p.v)) this.fail(`"${p.v}" is listed twice`, p);
      names.push(p.v);
      if (this.isOp(",")) this.next();
      else if (!this.isOp(")")) this.fail('expected "," or ")"');
    }
    this.next();
    if (names.length > 8) this.fail("a function takes at most 8 parameters", n);
    const skip = this.jump(OP.JMP);             // the body is inline; never run it by falling through
    const start = this.here;
    this.funcs.set(n.v, { nargs: names.length, start });
    const params = new Map<string, number>();
    names.forEach((p, i) => params.set(p, i - names.length - 2));
    this.fn = { params, locals: new Map(), nparams: names.length };
    this.op(OP.ENTER); this.u8(0);
    const enterAt = this.here - 1;
    this.block();
    this.push(0); this.op(OP.RET); this.u8(names.length);
    this.code[enterAt] = this.fn.locals.size;
    this.fn = null;
    this.patch(skip, this.here);
  }

  private arrayDef() {
    this.next();
    const n = this.next();
    if (n.t !== "id") this.fail("expected an array name, like array buf[8]", n);
    if (this.arrays.has(n.v) || this.vars.has(n.v)) this.fail(`"${n.v}" is already a variable or array`, n);
    this.expectOp("[");
    const s = this.next();
    if (s.t !== "num" || !Number.isInteger(s.v) || s.v < 1) this.fail("array size must be a whole number, like array buf[8]", s);
    this.expectOp("]");
    if (this.nextSlot + s.v > SCRIPT_VARS) this.fail(`not enough variable slots (max ${SCRIPT_VARS} per script)`, n);
    this.arrays.set(n.v, { base: this.nextSlot, size: s.v });
    this.nextSlot += s.v;
  }

  private constDef() {
    this.next();
    const n = this.next();
    if (n.t !== "id") this.fail("expected a table name, like const curve = [0, 3, 9]", n);
    if (this.tables.has(n.v)) this.fail(`there is already a table named "${n.v}"`, n);
    this.expectOp("=");
    this.expectOp("[");
    const values: number[] = [];
    while (!this.isOp("]")) {
      let sign = 1;
      if (this.isOp("-")) { this.next(); sign = -1; }
      const v = this.next();
      if (v.t !== "num" || v.unit !== "" || !Number.isInteger(v.v)) this.fail("tables hold whole numbers, like [3, 1, -4]", v);
      values.push(sign * v.v);
      if (this.isOp(",")) this.next();
      else if (!this.isOp("]")) this.fail('expected "," or "]"');
    }
    this.next();
    this.tables.set(n.v, { values, at: -1 });
  }

  stmt() {
    const t = this.peek();
    if (t.t !== "id") this.fail(`expected a command, found ${t.text}`);
    const w = t.v.toLowerCase();
    if (TOP_LEVEL.has(w)) this.fail(`"${t.v}" must be at the top level, outside any block`);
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
      case "let": this.next(); this.assign(true); return;
      case "return": {
        this.next();
        if (!this.fn) this.fail('"return" only works inside a function', t);
        if (this.isOp("}")) this.push(0); else this.expr();
        this.op(OP.RET); this.u8(this.fn.nparams);
        return;
      }
      case "run": case "kill": {
        this.next();
        const n = this.next();
        if (n.t !== "id") this.fail(`expected a combo name after ${w}`, n);
        this.op(w === "run" ? OP.RUN : OP.KILL);
        this.refAt("combo", n.v, n);
        return;
      }
      case "block": case "unblock": {
        this.next();
        const k = this.next();
        const name = k.t === "id" ? k.v.toLowerCase() : k.t === "num" ? k.text : "";
        const key = name === "self" ? KEY_SELF : name === "all" ? KEY_ALL : keyIndex(name);
        if (key === undefined) this.fail(`unknown key "${k.text}" (use self, all or a key name)`, k);
        this.op(OP.BLOCK); this.u8(key); this.u8(w === "block" ? 1 : 0);
        return;
      }
      case "pad": this.next(); this.pad(); return;
      case "profile": {
        this.next();
        const n = this.next();
        if (n.t !== "num" || n.v < 1 || n.v > 4) this.fail("profile needs a number from 1 to 4", n);
        this.push(n.v - 1); this.op(OP.SET); this.u8(SET.profile); this.u8(0xff);
        return;
      }
      case "save": this.next(); this.op(OP.SAVE); return;
      case "set": this.next(); this.setStmt(); return;
      case "click": {
        this.next();
        const m = this.mouseButton();
        this.push(m); this.op(OP.MOUSE); this.u8(0); this.op(OP.SYNC);
        this.push(m); this.op(OP.MOUSE); this.u8(1); this.op(OP.SYNC);
        return;
      }
      case "mouse": {
        this.next();
        const how = this.next();
        if (how.t !== "id" || !["press", "release"].includes(how.v.toLowerCase())) this.fail("use mouse press <button> or mouse release <button>", how);
        this.push(this.mouseButton()); this.op(OP.MOUSE); this.u8(how.v.toLowerCase() === "press" ? 0 : 1); this.op(OP.SYNC);
        return;
      }
      case "move": this.next(); this.expr(); this.expectOp(","); this.expr(); this.op(OP.MOUSE); this.u8(2); this.op(OP.SYNC); return;
      case "scroll": this.next(); this.expr(); this.op(OP.MOUSE); this.u8(3); this.op(OP.SYNC); return;
      case "global": {   // declaration only; slots were assigned across all scripts in pass 1
        this.next();
        do { if (this.isOp(",")) this.next(); const n = this.next(); if (n.t !== "id") this.fail("expected a name after global", n); }
        while (this.isOp(","));
        return;
      }
    }
    if (RESERVED.has(w)) this.fail(`"${t.v}" can't start a line here`);
    if (this.peek(1).t === "op" && this.peek(1).v === "(") {   // a function called for its effect
      this.next();
      this.callRest(t);
      this.op(OP.POP);
      return;
    }
    this.assign(false);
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

  /** name = expr, name += expr, name[i] = expr, let name = expr */
  assign(declare: boolean) {
    const t = this.next();
    if (t.t !== "id") this.fail("expected a variable name", t);
    if (RESERVED.has(t.v.toLowerCase())) this.fail(`"${t.v}" is a reserved word`, t);
    if (this.isOp("[")) {
      const arr = this.arrays.get(t.v);
      if (!arr) this.fail(`"${t.v}" isn't an array; declare it with: array ${t.v}[8]`, t);
      this.next(); this.expr(); this.expectOp("]");
      if (!this.isOp("=")) this.fail("array elements are set with = (buf[i] = 5)", this.peek());
      this.next(); this.expr();
      this.op(OP.STOREX); this.u8(arr.base); this.u8(arr.size);
      return;
    }
    const pk = this.peek();
    if (pk.t === "op" && COMPOUND[pk.v] !== undefined) {
      this.next();
      this.loadVar(t); this.expr(); this.op(COMPOUND[pk.v]);
    } else {
      if (!this.isOp("=")) this.fail(`unknown command "${t.v}"`, t);
      this.next();
      this.expr();
    }
    this.storeVar(t, declare);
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
    const rgb = c.t === "color" ? c.v : c.t === "id" && hasOwn(NAMED_COLORS, c.v.toLowerCase()) ? NAMED_COLORS[c.v.toLowerCase()] : undefined;
    if (!rgb) this.fail(`led needs a colour: a name like red or a hex value like #ff3b30, or off`, c);
    this.op(OP.LED); this.u8(target); this.u8(rgb[0]); this.u8(rgb[1]); this.u8(rgb[2]);
  }

  /** pad lx 50 | pad lx off | pad press b3 | pad release b3 */
  private pad() {
    const w = this.next();
    const word = w.t === "id" ? w.v.toLowerCase() : "";
    if (word === "press" || word === "release") {
      const b = this.next();
      const m = b.t === "id" ? /^b(\d{1,2})$/.exec(b.v.toLowerCase()) : null;
      const n = m ? Number(m[1]) - 1 : -1;
      if (n < 0 || n > 15) this.fail("pad button must be b1 to b16", b);
      this.op(OP.PAD); this.u8(word === "press" ? PAD.press : PAD.release); this.u8(n);
      return;
    }
    if (!hasOwn(PAD_AXES, word)) this.fail("pad needs an axis (lx, ly, rx, ry, lt, rt) or press / release b1–b16", w);
    const axis = PAD_AXES[word];
    if (this.isId("off")) { this.next(); this.op(OP.PAD); this.u8(PAD.axisOff); this.u8(axis); return; }
    this.expr();
    this.op(OP.PAD); this.u8(PAD.axis); this.u8(axis);
  }

  mouseButton(): number {
    const b = this.next();
    const m = b.t === "id" && hasOwn(MOUSE_BUTTONS, b.v.toLowerCase()) ? MOUSE_BUTTONS[b.v.toLowerCase()] : undefined;
    if (!m) this.fail("mouse button must be left, right, middle, back or forward", b);
    return m;
  }

  /** set actuation|rapid <key|self|all> <depth|off>, set lighting <mode>, set brightness <n%>, set speed <1-10> */
  setStmt() {
    const w = this.next();
    const what = w.t === "id" ? w.v.toLowerCase() : "";
    if (what === "actuation" || what === "rapid") {
      const k = this.next();
      const name = k.t === "id" ? k.v.toLowerCase() : k.t === "num" ? k.text : "";
      const key = name === "self" ? KEY_SELF : name === "all" ? KEY_ALL : keyIndex(name);
      if (key === undefined) this.fail(`unknown key "${k.text}" (use self, all or a key name)`, k);
      if (what === "rapid" && this.isId("off")) { this.next(); this.push(0); }
      else {
        const d = this.next();
        if (d.t !== "num" || d.unit !== "mm") this.fail("give a depth in mm, like 1.2mm", d);
        this.push(Math.max(1, Math.min(255, Math.round((d.v / this.opt.travelMm) * 255))));
      }
      this.op(OP.SET); this.u8(what === "actuation" ? SET.actuation : SET.rapid); this.u8(key);
      return;
    }
    if (what === "lighting") {
      const m = this.next();
      const idx = m.t === "id" ? LIGHT_MODES.indexOf(m.v.toLowerCase()) : -1;
      if (idx < 0) this.fail(`lighting mode must be one of: ${LIGHT_MODES.join(", ")}`, m);
      this.push(idx); this.op(OP.SET); this.u8(SET.lighting); this.u8(0xff);
      return;
    }
    if (what === "brightness") {
      const v = this.next();
      if (v.t !== "num" || v.unit !== "%") this.fail("brightness takes a percentage, like 60%", v);
      this.push(Math.round((Math.min(100, v.v) / 100) * 255)); this.op(OP.SET); this.u8(SET.brightness); this.u8(0xff);
      return;
    }
    if (what === "speed") { this.expr(); this.op(OP.SET); this.u8(SET.speed); this.u8(0xff); return; }
    this.fail("set can change: actuation, rapid, lighting, brightness, speed", w);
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

  /** name(args) — arguments are pushed left to right, then CALL; the callee's RET leaves one value */
  private callRest(t: Tok) {
    this.expectOp("(");
    let n = 0;
    while (!this.isOp(")")) {
      if (n) this.expectOp(",");
      this.expr();
      n++;
      if (n > 8) this.fail("a function takes at most 8 arguments", t);
    }
    this.next();
    this.op(OP.CALL);
    this.refAt("func", t.text, t, n);
    this.u8(n);
  }

  // ---- expressions (precedence climbing) ----
  expr() { this.or(); }
  or() { this.and(); while (this.isId("or") || this.isOp("||")) { this.next(); this.and(); this.op(OP.OR); } }
  and() { this.not(); while (this.isId("and") || this.isOp("&&")) { this.next(); this.not(); this.op(OP.AND); } }
  not() { if (this.isId("not") || this.isOp("!")) { this.next(); this.not(); this.op(OP.NOT); } else this.cmp(); }
  cmp() {
    this.bor();
    const map: Record<string, number> = { "==": OP.EQ, "!=": OP.NE, "<": OP.LT, "<=": OP.LE, ">": OP.GT, ">=": OP.GE };
    const t = this.peek();
    if (t.t === "op" && map[t.v] !== undefined) { this.next(); this.bor(); this.op(map[t.v]); }
  }
  bor() { this.bxor(); while (this.isOp("|")) { this.next(); this.bxor(); this.op(OP.BOR); } }
  bxor() { this.band(); while (this.isOp("^")) { this.next(); this.band(); this.op(OP.BXOR); } }
  band() { this.shift(); while (this.isOp("&")) { this.next(); this.shift(); this.op(OP.BAND); } }
  shift() {
    this.add();
    for (;;) {
      if (this.isOp("<<")) { this.next(); this.add(); this.op(OP.SHL); }
      else if (this.isOp(">>")) { this.next(); this.add(); this.op(OP.SHR); }
      else return;
    }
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
  unary() {
    if (this.isOp("-")) { this.next(); this.unary(); this.op(OP.NEG); }
    else if (this.isOp("~")) { this.next(); this.unary(); this.op(OP.BNOT); }
    else this.primary();
  }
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
        return;
      }
      case "key": {
        this.expectOp("(");
        const idx = this.physicalKey();
        this.expectOp(")");
        this.op(OP.KEYQ); this.u8(idx);
        return;
      }
      case "depth": case "pressed": case "released": case "ptime": {
        this.expectOp("(");
        const k = this.physicalKey();
        this.expectOp(")");
        this.op(w === "depth" ? OP.DEPTH : w === "pressed" ? OP.PRESSED : w === "released" ? OP.RELEASED : OP.PTIME);
        this.u8(k);
        return;
      }
      case "running": {
        this.expectOp("(");
        const n = this.next();
        if (n.t !== "id") this.fail("expected a combo name", n);
        this.expectOp(")");
        this.op(OP.RUNNING);
        this.refAt("combo", n.v, n);
        return;
      }
      case "abs": case "min": case "max": case "clamp": case "sqrt": case "pow": case "sign": {
        const info = MATH_FN[w];
        this.expectOp("(");
        for (let i = 0; i < info.args; i++) { if (i) this.expectOp(","); this.expr(); }
        this.expectOp(")");
        this.op(OP.MATH); this.u8(info.kind);
        return;
      }
    }
    if (RESERVED.has(w)) this.fail(`"${t.v}" isn't a value`, t);
    if (this.isOp("(")) { this.callRest(t); return; }
    if (this.isOp("[")) {
      this.next(); this.expr(); this.expectOp("]");
      const arr = this.arrays.get(t.v);
      if (arr) { this.op(OP.LOADX); this.u8(arr.base); this.u8(arr.size); return; }
      if (this.tables.has(t.v) || this.isTableName(t.v)) { this.op(OP.TABLE); this.refAt("table", t.v, t); return; }
      this.fail(`"${t.v}" isn't an array or a table`, t);
    }
    this.loadVar(t);
  }
  /** a table can be used before its const line is read, so look ahead for it */
  private isTableName(name: string) {
    return this.toks.some((x, i) => i > 0 && x.t === "id" && x.text === name && this.toks[i - 1].t === "id" && this.toks[i - 1].text.toLowerCase() === "const");
  }
}

export interface ScriptSource { name: string; src: string }
interface Entry { press: number; release: number; sequence: number; boot: number; main: number }
export interface Compiled { code: Uint8Array; entries: Entry[]; version: typeof SCRIPT_FORMAT; needsProto: number }

/** Compile all scripts into one code buffer. Throws ScriptError with .script set. */
export function compileAll(scripts: ScriptSource[], opt: CompileOptions): Compiled {
  if (scripts.length > SCRIPT_MAX) throw new Error(`at most ${SCRIPT_MAX} scripts`);
  // pass 1: collect "global" declarations from every script so all scripts share the same slots
  const globals = new Map<string, number>();
  scripts.forEach((s, n) => {
    for (const m of desugar(s.src).matchAll(/^\s*global\s+([A-Za-z_][\w]*(?:\s*,\s*[A-Za-z_][\w]*)*)/gim))
      for (const name of m[1].split(",").map((x) => x.trim().toLowerCase())) {
        if (!globals.has(name)) {
          if (globals.size >= SCRIPT_GLOBALS) { const e = new ScriptError(`too many globals (max ${SCRIPT_GLOBALS})`, 1, 1) as ScriptError & { script?: number }; e.script = n; throw e; }
          globals.set(name, globals.size);
        }
      }
  });
  const o = { ...opt, globals };
  const code: number[] = new Array(SCRIPT_MAX * 2 * TABLES).fill(255);   // sequence, boot, main tables
  const entries: Entry[] = [];
  scripts.forEach((s, n) => {
    try {
      const g = new Gen(tokenize(desugar(s.src)), o);
      const e = g.program(code.length);
      if (code.length + g.code.length > SCRIPT_REGION - HDR_SIZE) g.fail("compiled scripts exceed keyboard storage");
      code.push(...g.code);
      code[n * 2] = e.sequence & 255; code[n * 2 + 1] = e.sequence >> 8;
      code[SCRIPT_MAX * 2 + n * 2] = e.boot & 255; code[SCRIPT_MAX * 2 + n * 2 + 1] = e.boot >> 8;
      code[SCRIPT_MAX * 4 + n * 2] = e.main & 255; code[SCRIPT_MAX * 4 + n * 2 + 1] = e.main >> 8;
      entries.push(e);
    } catch (err) {
      (err as ScriptError & { script?: number }).script = n;
      throw err;
    }
  });
  return { code: new Uint8Array(code), entries, version: SCRIPT_FORMAT, needsProto: SCRIPT_PROTO_V4 };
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
  const { code, entries, version } = compileAll(scripts, opt);
  const src = new TextEncoder().encode(JSON.stringify(scripts.map((s) => ({ name: s.name, src: s.src }))));
  const total = HDR_SIZE + code.length + src.length;
  if (total > SCRIPT_REGION) throw new Error(`scripts are ${total} bytes; the keyboard holds ${SCRIPT_REGION}`);
  const b = new Uint8Array(total);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x53383657, true);
  v.setUint16(4, version, true);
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

export const NAMED_COLORS: Record<string, [number, number, number]> = {
  red: [255, 40, 30], orange: [255, 120, 0], amber: [255, 170, 0], yellow: [255, 220, 0],
  lime: [140, 255, 0], green: [0, 220, 60], teal: [0, 200, 160], cyan: [0, 200, 255],
  blue: [30, 80, 255], indigo: [80, 50, 255], purple: [160, 50, 255], pink: [255, 60, 160],
  magenta: [255, 0, 200], white: [255, 255, 255], warm: [255, 190, 120], dim: [40, 40, 40],
};

const DUCKY_KEYS: Record<string, string> = {
  GUI: "win", WINDOWS: "win", COMMAND: "win", CTRL: "ctrl", CONTROL: "ctrl", ALT: "alt", OPTION: "alt",
  SHIFT: "shift", ENTER: "enter", RETURN: "enter", ESC: "esc", ESCAPE: "esc", TAB: "tab", SPACE: "space",
  BACKSPACE: "backspace", DELETE: "delete", DEL: "delete", INSERT: "insert", HOME: "home", END: "end",
  PAGEUP: "pgup", PAGEDOWN: "pgdn", UP: "up", UPARROW: "up", DOWN: "down", DOWNARROW: "down",
  LEFT: "left", LEFTARROW: "left", RIGHT: "right", RIGHTARROW: "right", CAPSLOCK: "caps", MENU: "menu",
  APP: "menu", PRINTSCREEN: "printscreen", PAUSE: "pause", BREAK: "pause", SCROLLLOCK: "scrolllock",
};
const DUCKY_CMD = /^(REM|STRING|STRINGLN|DELAY|DEFAULT_DELAY|DEFAULTDELAY|REPEAT)\b/;

/**
 * DuckyScript compatibility: a line that starts with an upper-case Ducky command or key name is
 * translated to the native language, so existing payloads paste in unchanged.
 *   STRING hi -> type "hi"   STRINGLN hi -> type "hi\n"   DELAY 500 -> wait 500ms   REM x -> // x
 *   GUI r -> tap win+r       CTRL ALT DELETE -> tap ctrl+alt+delete   REPEAT 3 -> repeats the previous line
 *   DEFAULT_DELAY 100 -> waits 100 ms after every following Ducky line
 */
export function desugar(src: string): string {
  const out: string[] = [];
  let defaultDelay = 0;
  let last = "";
  for (const raw of src.split("\n")) {
    const indent = raw.match(/^\s*/)![0];
    const line = raw.trim();
    const word = line.split(/\s+/)[0] ?? "";
    const isKey = word.length > 1 && word === word.toUpperCase() && (DUCKY_KEYS[word] || /^F\d{1,2}$/.test(word));
    if (!DUCKY_CMD.test(line) && !isKey) { out.push(raw); continue; }
    const rest = line.slice(word.length).replace(/^ /, "");
    const quote = (t: string) => JSON.stringify(t);
    let js = "";
    switch (word) {
      case "REM": js = "// " + rest; break;
      case "STRING": js = "type " + quote(rest); break;
      case "STRINGLN": js = "type " + quote(rest + "\n"); break;
      case "DELAY": js = "wait " + (parseInt(rest, 10) || 0) + "ms"; break;
      case "DEFAULT_DELAY": case "DEFAULTDELAY": defaultDelay = parseInt(rest, 10) || 0; out.push(indent + "// default delay " + defaultDelay + "ms"); continue;
      case "REPEAT": js = last ? `repeat ${parseInt(rest, 10) || 1} { ${last} }` : "// REPEAT with nothing before it"; break;
      default: {
        const keys = line.split(/\s+/).map((k) => DUCKY_KEYS[k] ?? k.toLowerCase());
        js = "tap " + keys.join("+");
      }
    }
    if (word !== "REM" && word !== "REPEAT") last = js;
    out.push(indent + js + (defaultDelay && word !== "REM" ? `; wait ${defaultDelay}ms` : ""));
  }
  return out.join("\n");
}
