import { KEYS, type LayoutKey } from "./components/Keyboard";
import type { DeviceState, LightCfg } from "./hid";

type RGB = DeviceState["colors"][number];
export type PresetLight = Omit<LightCfg, "sleepMin">;
interface LightingPreset {
  name: string;
  effect: string;
  swatches: RGB[];
  light: PresetLight;
  colors?: RGB[];
}

const black: RGB = [0, 0, 0];
const white: RGB = [255, 255, 255];
const rgb = (hex: number): RGB => [hex >>> 16, (hex >>> 8) & 255, hex & 255];
const mix = (a: RGB, b: RGB, amount: number): RGB =>
  [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * amount)) as RGB;

function effect(name: string, label: string, mode: number, c1: RGB, c2: RGB,
  brightness: number, speed: number, swatches = [c1, c2]): LightingPreset {
  return { name, effect: label, swatches, light: { mode, c1, c2, brightness, speed, overlay: false } };
}

function layout(name: string, palette: number[], paint: (key: LayoutKey, colors: RGB[]) => RGB,
  brightness = 140): LightingPreset {
  const swatches = palette.map(rgb);
  return { name, effect: "Per-key layout", swatches, colors: KEYS.map(key => paint(key, swatches)),
    light: { mode: 7, c1: swatches[0], c2: white, brightness, speed: 4, overlay: false } };
}

const horizontal = (key: LayoutKey, palette: RGB[]) => {
  const position = (key.x + key.w / 2) / 16 * (palette.length - 1);
  const from = Math.floor(position);
  return mix(palette[from], palette[Math.min(from + 1, palette.length - 1)], position - from);
};

export const LIGHTING_PRESETS: LightingPreset[] = [
  layout("Indigo", [0x4438db, 0x9f66ff, 0x53a4ff], horizontal, 145),
  layout("Afterglow", [0xff5e36, 0xffae41, 0x9947ee], horizontal),
  layout("Glacier", [0x224da9, 0x318eef, 0xadf1ff], horizontal),
  layout("Cherry Blossom", [0xffbdce, 0xef6390, 0x9949a3], (key, p) => p[Math.min(2, Math.floor(key.y / 2))]),
  layout("Mono & Gold", [0xe4eaff, 0xffa728, 0x252429], (key, p) => key.hid === 0x29 || key.hid === 0x28
    ? p[1] : key.hid >= 0xe0 || key.hid === 0x0100 ? p[2] : p[0], 125),
  layout("Movement Keys", [0x0b1738, 0x45c8ff, 0xffa058], (key, p) => [0x1a, 0x04, 0x16, 0x07].includes(key.hid)
    ? p[1] : [0x4f, 0x50, 0x51, 0x52].includes(key.hid) ? p[2] : p[0], 165),
  effect("Spectrum Sweep", "Rainbow wave", 2, white, white, 140, 4, [0xff476f, 0x57e6af, 0x546cff].map(rgb)),
  effect("Prism", "Board-wide color cycle", 3, white, white, 112, 2, [0xef6cff, 0x68abff, 0x7fffc3].map(rgb)),
  effect("Deep Sea", "Blue breathing", 4, rgb(0x3285ff), black, 180, 2, [rgb(0x122855), rgb(0x3285ff)]),
  effect("Ember", "Amber breathing", 4, rgb(0xff6122), black, 174, 3, [rgb(0x652511), rgb(0xff6122)]),
  effect("Keystroke", "Cyan keypress flash", 5, rgb(0x221952), rgb(0x60efff), 190, 5),
  effect("Shockwave", "Violet keypress ripple", 6, rgb(0x1f1660), rgb(0xba68ff), 177, 5),
];

export function matchesPreset(preset: LightingPreset, { light, colors }: DeviceState) {
  const p = preset.light;
  const equal = (a: RGB, b: RGB) => a.every((n, i) => n === b[i]);
  return light.mode === p.mode && light.brightness === p.brightness && light.speed === p.speed &&
    light.overlay === p.overlay && equal(light.c1, p.c1) && equal(light.c2, p.c2) &&
    (!preset.colors || preset.colors.every((color, i) => colors[i] && equal(color, colors[i])));
}
