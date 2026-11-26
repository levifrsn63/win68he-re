// Key names used in scripts: `tap ctrl+c`, `key(shift)`, `led w #f00`.
import { KEYS } from "../components/Keyboard";

const kb = (names: string, code: number): [string, number][] => names.split(" ").map((n) => [n, code]);

const NAMED: [string, number][] = [
  ...kb("enter return", 0x28), ...kb("esc escape", 0x29), ...kb("backspace bksp", 0x2a), ...kb("tab", 0x2b),
  ...kb("space", 0x2c), ...kb("minus", 0x2d), ...kb("equal equals", 0x2e), ...kb("lbracket", 0x2f),
  ...kb("rbracket", 0x30), ...kb("backslash", 0x31), ...kb("semicolon", 0x33), ...kb("quote", 0x34),
  ...kb("grave backtick", 0x35), ...kb("comma", 0x36), ...kb("period dot", 0x37), ...kb("slash", 0x38),
  ...kb("caps capslock", 0x39), ...kb("printscreen prtsc", 0x46), ...kb("scrolllock", 0x47), ...kb("pause", 0x48),
  ...kb("insert ins", 0x49), ...kb("home", 0x4a), ...kb("pgup pageup", 0x4b), ...kb("delete del", 0x4c),
  ...kb("end", 0x4d), ...kb("pgdn pagedown", 0x4e), ...kb("right", 0x4f), ...kb("left", 0x50),
  ...kb("down", 0x51), ...kb("up", 0x52), ...kb("menu", 0x65),
  ...kb("ctrl lctrl control", 0xe0), ...kb("shift lshift", 0xe1), ...kb("alt lalt option", 0xe2),
  ...kb("win lwin gui cmd super", 0xe3), ...kb("rctrl", 0xe4), ...kb("rshift", 0xe5), ...kb("ralt altgr", 0xe6),
  ...kb("rwin", 0xe7), ...kb("fn", 0x100),
  ...kb("volup volumeup", 0x20e9), ...kb("voldown volumedown", 0x20ea), ...kb("mute", 0x20e2),
  ...kb("play playpause", 0x20cd), ...kb("next", 0x20b5), ...kb("prev previous", 0x20b6), ...kb("stop", 0x20b7),
  ...kb("calc calculator", 0x2192), ...kb("browser", 0x2223), ...kb("files", 0x2194),
];

export const KEYCODES = new Map<string, number>(NAMED);
for (let i = 0; i < 26; i++) KEYCODES.set(String.fromCharCode(97 + i), 0x04 + i);
for (let i = 1; i <= 9; i++) KEYCODES.set(String(i), 0x1e + i - 1);
KEYCODES.set("0", 0x27);
for (let i = 1; i <= 12; i++) KEYCODES.set(`f${i}`, 0x3a + i - 1);
for (let i = 13; i <= 24; i++) KEYCODES.set(`f${i}`, 0x68 + i - 13);

/** Physical key index on the board for a key name (by its factory code). */
export function keyIndex(name: string): number | undefined {
  const code = KEYCODES.get(name.toLowerCase());
  if (code === undefined) return undefined;
  const k = KEYS.find((x) => x.hid === code);
  return k?.i;
}

// US layout for `type "..."`
const US: Record<string, [number, boolean]> = {};
for (let i = 0; i < 26; i++) {
  US[String.fromCharCode(97 + i)] = [0x04 + i, false];
  US[String.fromCharCode(65 + i)] = [0x04 + i, true];
}
"1234567890".split("").forEach((c, i) => (US[c] = [0x1e + i, false]));
"!@#$%^&*()".split("").forEach((c, i) => (US[c] = [0x1e + i, true]));
const pairs: [string, string, number][] = [
  ["-", "_", 0x2d], ["=", "+", 0x2e], ["[", "{", 0x2f], ["]", "}", 0x30], ["\\", "|", 0x31],
  [";", ":", 0x33], ["'", '"', 0x34], ["`", "~", 0x35], [",", "<", 0x36], [".", ">", 0x37], ["/", "?", 0x38],
];
for (const [a, b, code] of pairs) { US[a] = [code, false]; US[b] = [code, true]; }
US[" "] = [0x2c, false];
US["\n"] = [0x28, false];
US["\t"] = [0x2b, false];
export const US_LAYOUT = US;

export function codeName(code: number): string {
  for (const [n, c] of KEYCODES) if (c === code) return n;
  return `0x${code.toString(16)}`;
}
