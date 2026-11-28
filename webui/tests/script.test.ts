// Script language tests. Run with: npm run test:scripts (from webui/).
// Compiles every example and every ```script block of docs/SCRIPTING.md, runs behaviour checks on the browser VM,
// and checks that broken programs fail with a message.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileAll, ScriptError } from "../src/script/compiler";
import { EXAMPLES } from "../src/script/examples";
import { ScriptSim } from "../src/script/vm";
import { keyIndex } from "../src/script/keynames";
import { CFG_DEFAULTS, cfgFromText, cfgScripts, cfgToText, type CfgSettings } from "../src/cfg";

const OPT = { travelMm: 3.4 };
const A = 0x04;                       // HID usage of "a"
const B = 0x05;
const COMPILE = (src: string) => compileAll([{ name: "t", src }], OPT);

let passed = 0;
const failures: string[] = [];

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`  FAIL ${name}`);
    console.log(`       ${(e as Error).message.split("\n").join("\n       ")}`);
  }
}

/** A simulator for one script, with the trigger on G. */
function sim(src: string) {
  const prog = COMPILE(src);
  const s = new ScriptSim(prog, keyIndex("g") ?? 0, { held: () => false, travel: () => 0, keyDown: () => false });
  return { s, prog };
}

/** Tick until the non-main tasks have finished (bounded: a combo that loops on wait is left running on purpose). */
function settle(s: ScriptSim, ticks = 1) {
  for (let i = 0; i < ticks; i++) s.tick();
  const deadline = performance.now() + 300;
  while (s.tasks.some((t) => !t.main) && performance.now() < deadline) s.tick();
}

const downs = (s: ScriptSim) => s.events.filter((e) => e.down).map((e) => e.code);

function main() {
  console.log("examples");
  for (const ex of EXAMPLES) test(`compiles: ${ex.name}`, () => { COMPILE(ex.src); });

  console.log("docs (every ```script block in docs/SCRIPTING.md)");
  // the file is written with CRLF line endings on Windows; normalise before matching
  const doc = readFileSync("../docs/SCRIPTING.md", "utf8").split("\r\n").join("\n");
  const blocks = [...doc.matchAll(/```script\n([\s\S]*?)```/g)].map((m) => m[1]);
  test(`docs have at least 20 script blocks (found ${blocks.length})`, () => assert.ok(blocks.length >= 20));
  blocks.forEach((src, i) => {
    const first = src.trim().split("\n")[0].slice(0, 48);
    test(`doc block ${i + 1}: ${first}`, () => { COMPILE(src); });
  });

  console.log("behaviour (browser VM)");
  test("functions return values and call each other", () => {
    const { s } = sim(`
function add(a, b) { return a + b }
function fact(n) { if n <= 1 { return 1 } return n * fact(n - 1) }
on press { if add(2, 3) == 5 and fact(5) == 120 { tap a } else { tap b } }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
  });

  test("local variables inside functions do not leak into the caller", () => {
    const { s } = sim(`
function twice(x) { let y = x * 2; return y }
on press { let y = 7; if twice(4) == 8 and y == 7 { tap a } }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
  });

  test("arrays hold values per script", () => {
    const { s } = sim(`
array buf[4]
on press { buf[2] = 7; buf[0] = buf[2] + 1; if buf[0] == 8 and buf[1] == 0 { tap a } }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
  });

  test("const tables, including negative values", () => {
    const { s } = sim(`
const curve = [0, 10, -40, 90]
on press { if curve[2] == -40 and curve[3] == 90 { tap a } }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
  });

  test("bitwise operators", () => {
    const { s } = sim(`
on press { if (6 & 3) == 2 and (6 | 1) == 7 and (5 ^ 1) == 4 and (1 << 4) == 16 and (16 >> 2) == 4 and ~0 == -1 { tap a } }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
  });

  test("math functions", () => {
    const { s } = sim(`
on press { if abs(-4) == 4 and min(3, 9) == 3 and max(3, 9) == 9 and clamp(15, 0, 10) == 10 and sqrt(50) == 7 and pow(2, 5) == 32 and sign(-3) == -1 { tap a } }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
  });

  test("main keeps its outputs held and reports each one once", () => {
    const { s } = sim(`main { press a }`);
    settle(s, 5);
    assert.deepEqual(downs(s), [A]);
    assert.ok(s.held().has(A));
  });

  test("pressed() is true for the tick of the press only", () => {
    const d = keyIndex("d") as number;
    const { s } = sim(`main { if pressed(d) { tap b } }`);
    settle(s);
    assert.deepEqual(downs(s), []);
    s.input(d); settle(s);
    assert.deepEqual(downs(s), [B]);
    s.events.length = 0;
    settle(s);
    assert.deepEqual(downs(s), []);
  });

  test("depth() reads other keys", () => {
    const { s } = sim(`on press { if depth(d) == 0 { tap a } }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
  });

  test("block suppresses the physical key and is set by on boot", () => {
    const { s } = sim(`on boot { block a }`);
    settle(s);
    assert.ok(s.blocked.has(keyIndex("a") as number));
  });

  test("pad sets stick axes from percentages", () => {
    const { s } = sim(`main { pad lx 50 }`);
    settle(s);
    assert.equal(s.padAxis[0], 63);
  });

  test("combo: run starts it, kill stops it, running() tells", () => {
    const { s } = sim(`
combo spin { loop { wait 1s } }
on press { run spin; if running(spin) { tap a } }
on release { kill spin }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), [A]);
    s.start(0, false);
    settle(s);
    assert.equal(s.tasks.filter((t) => !t.main).length, 0);
  });

  test("set profile and other settings produce no preview output", () => {
    const { s } = sim(`on press { profile 2; set lighting wave; save; led self red }`);
    s.start(0, true); settle(s);
    assert.deepEqual(downs(s), []);
    assert.equal(s.leds.size, 1);
  });


  test("Lurch strafing: held movement keys are pressed, then released, in 10 ms / 5 ms cycles", () => {
    const a = keyIndex("a") as number;
    const prog = COMPILE(EXAMPLES.find((e) => e.name === "Lurch strafing")!.src);
    const s = new ScriptSim(prog, keyIndex("c") ?? 0, { held: () => true, travel: () => 0, keyDown: (k) => k === a });
    s.start(0, true);
    settle(s);
    assert.ok(downs(s).includes(A), "A is pressed while held");
    assert.ok(s.events.some((e) => !e.down && e.code === A), "A is released in the 5 ms gap");
  });

  console.log("cfg (StrafeHelper settings)");
  test("cfg defaults produce compiling scripts", () => {
    const all: CfgSettings = { ...CFG_DEFAULTS, turboLoot: { ...CFG_DEFAULTS.turboLoot, enabled: true }, turboJump: { ...CFG_DEFAULTS.turboJump, enabled: true }, superglide: { ...CFG_DEFAULTS.superglide, enabled: true } };
    for (const item of cfgScripts(all)) COMPILE(item.src);
    assert.equal(cfgScripts(all).length, 4);
  });
  test("cfg toggle and jitter variants compile", () => {
    const variants: CfgSettings[] = [
      { ...CFG_DEFAULTS, snapTap: false, lurch: { ...CFG_DEFAULTS.lurch, hold: false } },
      { ...CFG_DEFAULTS, jitter: { enabled: true, ms: 3 } },
      { ...CFG_DEFAULTS, superglide: { enabled: true, bind: "grave", fps: 144 }, turboLoot: { ...CFG_DEFAULTS.turboLoot, enabled: true, hold: false } },
    ];
    for (const v of variants) for (const item of cfgScripts(v)) COMPILE(item.src);
  });
  test("config.cfg round-trips through export and import", () => {
    const text = cfgToText({ ...CFG_DEFAULTS, lurch: { ...CFG_DEFAULTS.lurch, delay: 22 }, jitter: { enabled: true, ms: 7 } });
    const back = cfgFromText(text);
    assert.equal(back.lurch.delay, 22);
    assert.equal(back.jitter.ms, 7);
    assert.equal(back.jitter.enabled, true);
    assert.equal(back.lurch.trigger, "ctrl");
  });

  test("cfg watch mode: Lurch runs while Ctrl is held, Ctrl itself is never bound", () => {
    const cfg = { ...CFG_DEFAULTS, lurch: { ...CFG_DEFAULTS.lurch, watch: true, trigger: "ctrl" } };
    const items = cfgScripts(cfg);
    assert.equal(items[0].bind, null);
    const prog = compileAll(items.map((i) => ({ name: i.name, src: i.src })), OPT);
    const ctrl = keyIndex("ctrl") as number;
    let held = true;
    const w = keyIndex("w") as number;
    const s = new ScriptSim(prog, 0, { held: () => false, travel: () => 0, keyDown: (k) => (held && k === ctrl) || (k === w) });
    for (let i = 0; i < 30; i++) { s.tick(); }
    const before = downs(s).length;
    assert.ok(before > 0, "Lurch presses movement keys while Ctrl is held");
    held = false;
    for (let i = 0; i < 30; i++) { s.tick(); }
    assert.equal(s.tasks.filter((t) => !t.main).length, 0, "Lurch stops when Ctrl is released");
  });

  console.log("errors");
  const expectError = (name: string, src: string, text: RegExp) =>
    test(name, () => {
      try { COMPILE(src); } catch (e) {
        assert.ok(e instanceof ScriptError, `expected a ScriptError, got ${String(e)}`);
        assert.match((e as ScriptError).message, text);
        assert.ok((e as ScriptError).line >= 1);
        return;
      }
      assert.fail("expected a compile error");
    });
  expectError("argument count", `function f(a) { return a }\non press { f(1, 2) }`, /takes 1 argument/);
  expectError("return outside a function", `on press { return 1 }`, /only works inside a function/);
  expectError("unknown combo", `on press { run nope }`, /no combo named "nope"/);
  expectError("array not declared", `on press { buf[0] = 1 }`, /isn't an array/);
  expectError("two main blocks", `main { }\nmain { }`, /already a "main"/);
  expectError("main inside a block", `on press { main { } }`, /top level/);
  expectError("bad pad axis", `on press { pad zz 5 }`, /pad needs an axis/);
  expectError("bad block key", `on press { block nope }`, /unknown key/);
  expectError("table with a decimal", `const t = [1.5]`, /whole numbers/);
  expectError("missing brace", `on press { tap a`, /missing "}"/);
  expectError("too many parameters", `function f(a,b,c,d,e,f2,g,h,i) { return 0 }`, /at most 8 parameters/);

  const total = passed + failures.length;
  console.log(`\n${passed}/${total} passed`);
  if (failures.length) { console.log("failed:\n  " + failures.join("\n  ")); process.exitCode = 1; }
}

main();
