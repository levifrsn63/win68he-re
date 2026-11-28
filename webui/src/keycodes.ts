// Key codes understood by the firmware (see firmware/src/settings.h).
//   0x0000 none, 0x0001 transparent, 0x0004..0x00E7 HID keyboard, 0x01xx internal, 0x2xxx consumer.

export interface KeyCode { code: number; label: string; name?: string }
export interface KeyGroup { name: string; codes: KeyCode[] }

const k = (code: number, label: string, name?: string): KeyCode => ({ code, label, name });

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((c, i) => k(0x04 + i, c));
const digits = "1234567890".split("").map((c, i) => k(0x1e + i, c));
const fkeys = Array.from({ length: 12 }, (_, i) => k(0x3a + i, `F${i + 1}`))
  .concat(Array.from({ length: 12 }, (_, i) => k(0x68 + i, `F${i + 13}`)));

export const GROUPS: KeyGroup[] = [
  { name: "Basic", codes: [k(0x0000, "", "None"), k(0x0001, "▽", "Transparent"), k(0x0100, "Fn")] },
  { name: "Letters", codes: letters },
  { name: "Numbers", codes: digits },
  {
    name: "Symbols", codes: [
      k(0x2d, "-"), k(0x2e, "="), k(0x2f, "["), k(0x30, "]"), k(0x31, "\\"), k(0x33, ";"),
      k(0x34, "'"), k(0x35, "`"), k(0x36, ","), k(0x37, "."), k(0x38, "/"),
    ],
  },
  {
    name: "Editing", codes: [
      k(0x28, "Enter"), k(0x29, "Esc"), k(0x2a, "Bksp", "Backspace"), k(0x2b, "Tab"), k(0x2c, "Space"),
      k(0x39, "Caps", "Caps Lock"), k(0x49, "Ins", "Insert"), k(0x4c, "Del", "Delete"),
      k(0x46, "PrtSc", "Print Screen"), k(0x47, "ScrLk", "Scroll Lock"), k(0x48, "Pause"), k(0x65, "Menu"),
    ],
  },
  {
    name: "Navigation", codes: [
      k(0x4a, "Home"), k(0x4d, "End"), k(0x4b, "PgUp", "Page Up"), k(0x4e, "PgDn", "Page Down"),
      k(0x52, "↑", "Up"), k(0x51, "↓", "Down"), k(0x50, "←", "Left"), k(0x4f, "→", "Right"),
    ],
  },
  {
    name: "Modifiers", codes: [
      k(0xe0, "Ctrl", "Left Ctrl"), k(0xe1, "Shift", "Left Shift"), k(0xe2, "Alt", "Left Alt"), k(0xe3, "Win", "Left Win"),
      k(0xe4, "RCtrl", "Right Ctrl"), k(0xe5, "RShift", "Right Shift"), k(0xe6, "RAlt", "Right Alt"), k(0xe7, "RWin", "Right Win"),
    ],
  },
  { name: "Function", codes: fkeys },
  {
    name: "Numpad", codes: [
      k(0x53, "Num", "Num Lock"), k(0x54, "N/"), k(0x55, "N*"), k(0x56, "N-"), k(0x57, "N+"), k(0x58, "NEnt", "Numpad Enter"),
      ...Array.from({ length: 9 }, (_, i) => k(0x59 + i, `N${i + 1}`)), k(0x62, "N0"), k(0x63, "N."),
    ],
  },
  {
    name: "Media", codes: [
      k(0x20e9, "Vol+", "Volume Up"), k(0x20ea, "Vol−", "Volume Down"), k(0x20e2, "Mute"),
      k(0x20cd, "Play", "Play / Pause"), k(0x20b5, "Next"), k(0x20b6, "Prev"), k(0x20b7, "Stop"),
      k(0x206f, "Bri+", "Screen brighter"), k(0x2070, "Bri−", "Screen dimmer"),
      k(0x2192, "Calc", "Calculator"), k(0x2194, "Files", "File browser"), k(0x2223, "Home", "Browser home"),
    ],
  },
  {
    name: "Lighting", codes: [
      k(0x0110, "Mode+", "Next effect"), k(0x0111, "Mode−", "Previous effect"),
      k(0x0112, "Light+", "Brighter"), k(0x0113, "Light−", "Dimmer"),
      k(0x0114, "Spd+", "Faster"), k(0x0115, "Spd−", "Slower"), k(0x0116, "Light", "Lights on/off"),
    ],
  },
];

export const MODS = ["Ctrl", "Shift", "Alt", "Win", "RCtrl", "RShift", "RAlt", "RWin"];
const AXES = ["LX", "LY", "RX", "RY", "LT", "RT"];

/** Firmware 0.8+ only. */
export const GROUPS_V8: KeyGroup[] = [
  { name: "Profiles", codes: [0, 1, 2, 3].map((n) => k(0x0120 + n, `P${n + 1}`, `Profile ${n + 1}`)) },
  { name: "Mouse", codes: ["Left", "Right", "Middle", "Back", "Fwd"].map((b, n) => k(0x0130 + n, `M ${b}`, `Mouse ${b.toLowerCase()}`)) },
  {
    name: "Gamepad", codes: [
      ...AXES.flatMap((a, i) => (i < 4 ? [k(0x6000 | (i << 1) | 1, `${a}−`), k(0x6000 | (i << 1), `${a}+`)] : [k(0x6000 | (i << 1), a, `${a} trigger`)])),
      ...Array.from({ length: 16 }, (_, n) => k(0x6100 | n, `B${n + 1}`, `Button ${n + 1}`)),
    ],
  },
  { name: "Two-stage", codes: Array.from({ length: 8 }, (_, n) => k(0x5000 | n, `2S ${n + 1}`, `Two-stage ${n + 1}`)) },
];

const BY_CODE = new Map<number, KeyCode>();
for (const g of GROUPS_V8) for (const c of g.codes) BY_CODE.set(c.code, c);
for (const g of GROUPS) for (const c of g.codes) if (!BY_CODE.has(c.code)) BY_CODE.set(c.code, c);

export function codeLabel(code: number): string {
  const c = BY_CODE.get(code);
  if (c) return c.label;
  if ((code & 0xf000) === 0x2000) return `C${(code & 0xfff).toString(16)}`;
  if ((code & 0xf800) === 0x4000) return `${codeLabel(code & 0xff)}/${MODS[(code >> 8) & 7]}`;
  return `0x${code.toString(16)}`;
}

export function codeName(code: number): string {
  const c = BY_CODE.get(code);
  if (!c && (code & 0xf800) === 0x4000) return `${codeName(code & 0xff)}, ${MODS[(code >> 8) & 7]} when held`;
  return c ? c.name ?? c.label : codeLabel(code);
}
