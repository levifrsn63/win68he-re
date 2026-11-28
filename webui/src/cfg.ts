// StrafeHelper settings (its config tab and config.cfg), and the scripts they produce on the keyboard.
// Defaults and ranges are StrafeHelper's own (Config.cpp, GuiManager.cpp).
import { codeName } from "./script/keynames";

export interface CfgSettings {
  lurch: { enabled: boolean; trigger: string; hold: boolean; delay: number; hold_ms: number };
  snapTap: boolean;
  turboLoot: { enabled: boolean; key: string; hold: boolean; delay: number; hold_ms: number };
  turboJump: { enabled: boolean; key: string; hold: boolean; delay: number; hold_ms: number };
  superglide: { enabled: boolean; bind: string; fps: number };
  jitter: { enabled: boolean; ms: number };
}

/** Key names are the ones the scripts use (c, e, space, grave…). */
export const CFG_DEFAULTS: CfgSettings = {
  lurch: { enabled: true, trigger: "c", hold: true, delay: 10, hold_ms: 5 },
  snapTap: true,
  turboLoot: { enabled: false, key: "e", hold: true, delay: 15, hold_ms: 5 },
  turboJump: { enabled: false, key: "space", hold: true, delay: 15, hold_ms: 5 },
  superglide: { enabled: false, bind: "grave", fps: 60 },
  jitter: { enabled: false, ms: 3 },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

/** A wait in milliseconds, with the jitter applied when it is on. */
function wait(ms: number, c: CfgSettings): string {
  if (!c.jitter.enabled || c.jitter.ms <= 0) return `wait ${ms}ms`;
  const j = c.jitter.ms;
  return `wait ${ms} + random(${2 * j + 1}) - ${j}ms`;
}

const LURCH = "CFG · Lurch strafing";
const TURBO_LOOT = "CFG · Turbo loot";
const TURBO_JUMP = "CFG · Turbo jump";
const SUPERGLIDE = "CFG · Superglide";

export interface CfgScript {
  name: string;
  src: string;
  /** the key that starts it (a key name), or null when the feature is off */
  bind: string | null;
}

/**
 * The scripts for the enabled features, built from the settings.
 * Lurch strafing: while held, the movement keys held are pressed for the spam delay, then released for the hold duration.
 * Turbo: press for the hold duration, release for the delay, repeat while held.
 * Superglide: jump, wait one frame (1000 / fps ms), crouch.
 */
export function cfgScripts(c: CfgSettings): CfgScript[] {
  const out: CfgScript[] = [];
  const lurch = c.lurch;
  if (lurch.enabled) {
    const body = c.snapTap
      ? `    if key(a) and (not key(d) or last_x == 1) { press a }
    if key(d) and (not key(a) or last_x == 2) { press d }
    if key(w) and (not key(s) or last_y == 1) { press w }
    if key(s) and (not key(w) or last_y == 2) { press s }`
      : `    if key(a) { press a }
    if key(d) { press d }
    if key(w) { press w }
    if key(s) { press s }`;
    const snapGlobals = c.snapTap ? `global last_x\nglobal last_y\n\nmain {\n  if pressed(a) { last_x = 1 }\n  if pressed(d) { last_x = 2 }\n  if pressed(w) { last_y = 1 }\n  if pressed(s) { last_y = 2 }\n}\n\n` : "";
    const start = lurch.hold ? `on press { run lurch }\non release { kill lurch; release all }`
      : `on press {\n  if running(lurch) { kill lurch; release all } else { run lurch }\n}`;
    out.push({
      name: LURCH, bind: lurch.trigger,
      src: `${snapGlobals}combo lurch {\n  loop {\n${body}\n    ${wait(clamp(lurch.delay, 1, 100), c)}\n    release all\n    ${wait(clamp(lurch.hold_ms, 0, 50), c)}\n  }\n}\n\n${start}\n`,
    });
  }
  for (const [name, t, key] of [[TURBO_LOOT, c.turboLoot, "loot"], [TURBO_JUMP, c.turboJump, "jump"]] as const) {
    if (!t.enabled) continue;
    const start = t.hold ? `on press { run ${key} }\non release { kill ${key}; release all }`
      : `on press {\n  if running(${key}) { kill ${key}; release all } else { run ${key} }\n}`;
    out.push({
      name, bind: t.key,
      src: `combo ${key} {\n  loop {\n    press ${t.key}\n    ${wait(clamp(t.hold_ms, 0, 50), c)}\n    release ${t.key}\n    ${wait(clamp(t.delay, 1, 100), c)}\n  }\n}\n\n${start}\n`,
    });
  }
  if (c.superglide.enabled) {
    const frame = Math.round(1000 / clamp(c.superglide.fps, 30, 300));
    out.push({
      name: SUPERGLIDE, bind: c.superglide.bind,
      src: `// Superglide: jump, wait one frame (${frame} ms at ${c.superglide.fps} FPS), crouch\non press {\n  tap space\n  wait ${frame}ms\n  tap ctrl\n}\n`,
    });
  }
  return out;
}

export const CFG_SCRIPT_NAMES = [LURCH, TURBO_LOOT, TURBO_JUMP, SUPERGLIDE];

// ---------------------------------------------------------------- config.cfg (StrafeHelper's file format)

export function cfgToText(c: CfgSettings): string {
  const lines = [
    "# Configuration file for StrafeHelper (WIN68 HE)",
    "",
    `SPAM_DELAY_MS = ${c.lurch.delay}`,
    `SPAM_KEY_DOWN_DURATION = ${c.lurch.hold_ms}`,
    `enable_spam = ${c.lurch.enabled}`,
    `enable_snaptap = ${c.snapTap}`,
    `KEY_SPAM_TRIGGER = ${c.lurch.trigger}`,
    `key_spam_trigger_mode = ${c.lurch.hold ? 0 : 1}`,
    `enable_turbo_loot = ${c.turboLoot.enabled}`,
    `turbo_loot_key = ${c.turboLoot.key}`,
    `turbo_loot_delay = ${c.turboLoot.delay}`,
    `turbo_loot_duration = ${c.turboLoot.hold_ms}`,
    `turbo_loot_mode = ${c.turboLoot.hold ? 0 : 1}`,
    `enable_turbo_jump = ${c.turboJump.enabled}`,
    `turbo_jump_key = ${c.turboJump.key}`,
    `turbo_jump_delay = ${c.turboJump.delay}`,
    `turbo_jump_duration = ${c.turboJump.hold_ms}`,
    `turbo_jump_mode = ${c.turboJump.hold ? 0 : 1}`,
    `enable_superglide = ${c.superglide.enabled}`,
    `superglide_bind = ${c.superglide.bind}`,
    `target_fps = ${c.superglide.fps}`,
    `enable_jitter = ${c.jitter.enabled}`,
    `jitter_ms = ${c.jitter.ms}`,
    "",
  ];
  return lines.join("\n");
}

export function cfgFromText(text: string, base: CfgSettings = CFG_DEFAULTS): CfgSettings {
  const kv = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z_]+)\s*=\s*(.*)$/.exec(line);
    if (m) kv.set(m[1].toLowerCase(), m[2].trim());
  }
  const bool = (k: string, d: boolean) => (kv.has(k) ? kv.get(k) === "true" || kv.get(k) === "1" : d);
  const num = (k: string, d: number) => (kv.has(k) && !Number.isNaN(Number(kv.get(k))) ? Number(kv.get(k)) : d);
  const str = (k: string, d: string) => (kv.get(k) || d).toLowerCase();
  const b = base;
  return {
    lurch: {
      enabled: bool("enable_spam", b.lurch.enabled),
      trigger: str("key_spam_trigger", b.lurch.trigger),
      hold: num("key_spam_trigger_mode", b.lurch.hold ? 0 : 1) === 0,
      delay: num("spam_delay_ms", b.lurch.delay),
      hold_ms: num("spam_key_down_duration", b.lurch.hold_ms),
    },
    snapTap: bool("enable_snaptap", b.snapTap),
    turboLoot: {
      enabled: bool("enable_turbo_loot", b.turboLoot.enabled),
      key: str("turbo_loot_key", b.turboLoot.key),
      hold: num("turbo_loot_mode", b.turboLoot.hold ? 0 : 1) === 0,
      delay: num("turbo_loot_delay", b.turboLoot.delay),
      hold_ms: num("turbo_loot_duration", b.turboLoot.hold_ms),
    },
    turboJump: {
      enabled: bool("enable_turbo_jump", b.turboJump.enabled),
      key: str("turbo_jump_key", b.turboJump.key),
      hold: num("turbo_jump_mode", b.turboJump.hold ? 0 : 1) === 0,
      delay: num("turbo_jump_delay", b.turboJump.delay),
      hold_ms: num("turbo_jump_duration", b.turboJump.hold_ms),
    },
    superglide: {
      enabled: bool("enable_superglide", b.superglide.enabled),
      bind: str("superglide_bind", b.superglide.bind),
      fps: num("target_fps", b.superglide.fps),
    },
    jitter: {
      enabled: bool("enable_jitter", b.jitter.enabled),
      ms: num("jitter_ms", b.jitter.ms),
    },
  };
}

/** Name of a physical key as the scripts write it. */
export function keyNameOf(index: number, keys: { hid: number }[]): string {
  return codeName(keys[index].hid);
}
