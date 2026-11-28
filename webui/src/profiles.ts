import { KEY_COUNT, LAYERS, SOCD_PAIRS, type DeviceState, type Keyboard } from "./hid";
import { buildBlob } from "./script/compiler";

export const PROFILE_LIMIT = 64 * 1024;
const FORMAT = "mirage68-settings";
type Settings = Omit<DeviceState, "info" | "profile" | "dks">;
export interface Profile {
  format: typeof FORMAT;
  version: 1;
  model: "SI2828HEARGB";
  travelMm: number;
  settings: Settings;
}

export function makeProfile({ keys, keymap, light, colors, socd, nkro, scripts }: DeviceState, travelMm: number): Profile {
  return { format: FORMAT, version: 1, model: "SI2828HEARGB", travelMm,
    settings: { keys, keymap, light, colors, socd, nkro, scripts } };
}

const fail = (field: string): never => { throw new Error("Invalid profile field: " + field); };
const object = (v: unknown, field: string) => v && typeof v === "object" && !Array.isArray(v)
  ? v as Record<string, unknown> : fail(field);
const int = (v: unknown, max: number, field: string, min = 0) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : fail(field);
const bool = (v: unknown, field: string) => typeof v === "boolean" ? v : fail(field);
const list = (v: unknown, length: number, field: string): unknown[] =>
  Array.isArray(v) && v.length === length ? v : fail(field);
const rgb = (v: unknown): [number, number, number] => {
  const [r, g, b] = list(v, 3, "color");
  return [int(r, 255, "red"), int(g, 255, "green"), int(b, 255, "blue")];
};

export function readProfile(text: string): Profile {
  if (new TextEncoder().encode(text).length > PROFILE_LIMIT) throw new Error("Profile exceeds 64 KB.");
  const root = object(JSON.parse(text), "profile");
  if (root.format !== FORMAT || root.version !== 1 || root.model !== "SI2828HEARGB")
    throw new Error("Expected a WIN68 HE settings file (SI2828HEARGB).");
  const travelMm = root.travelMm;
  if (typeof travelMm !== "number" || ![3.4, 3.5, 3.8, 4].includes(travelMm)) fail("switch travel");
  const s = object(root.settings, "settings");
  if (!Array.isArray(s.scripts) || s.scripts.length > 16) throw new Error("Invalid script list.");
  const scripts = s.scripts.map((value) => {
    const script = object(value, "script");
    if (typeof script.name !== "string" || typeof script.src !== "string") throw new Error("Invalid script entry.");
    return { name: script.name, src: script.src };
  });
  const light = object(s.light, "lighting");
  const pin = (v: unknown) => v === 255 ? 255 : int(v, KEY_COUNT - 1, "SOCD key");
  const settings: Settings = {
    keys: list(s.keys, KEY_COUNT, "key settings").map((value) => {
      const k = object(value, "key settings");
      const actuation = int(k.actuation, 255, "actuation");
      return { actuation, release: int(k.release, actuation, "release"),
        rtPress: int(k.rtPress, 255, "rapid press"), rtRelease: int(k.rtRelease, 255, "rapid release"),
        dzTop: int(k.dzTop, 255, "top dead zone"), dzBottom: int(k.dzBottom, 255, "bottom dead zone"),
        continuous: bool(k.continuous, "continuous") };
    }),
    keymap: list(s.keymap, LAYERS, "keymap").map((row) => list(row, KEY_COUNT, "keymap row").map((value) => {
      const code = int(value, 65535, "keycode");
      if ((code & 0xff00) === 0x0300 && (code & 0xff) >= 16)
        throw new Error("A key binding refers to an invalid script slot.");
      return code;
    })),
    light: { mode: int(light.mode, 7, "light mode"), brightness: int(light.brightness, 255, "brightness"),
      speed: int(light.speed, 10, "light speed", 1), overlay: bool(light.overlay, "light overlay"),
      c1: rgb(light.c1), c2: rgb(light.c2), sleepMin: int(light.sleepMin, 255, "sleep timer") },
    colors: list(s.colors, KEY_COUNT, "key colors").map(rgb),
    socd: (Array.isArray(s.socd) && (s.socd.length === 4 || s.socd.length === SOCD_PAIRS) ? s.socd : fail("SOCD pairs")).map((value: unknown) => {
      const pair = object(value, "SOCD pair");
      return { a: pin(pair.a), b: pin(pair.b), mode: int(pair.mode, 3, "SOCD mode") };
    }),
    nkro: bool(s.nkro, "N-key rollover"), scripts,
  };
  buildBlob(scripts, { travelMm: travelMm as number });
  return { format: FORMAT, version: 1, model: "SI2828HEARGB", travelMm: travelMm as number, settings };
}

export async function writeProfile(dev: Keyboard, profile: Profile, proto: number) {
  const { keys, keymap, light, colors, socd, nkro, scripts } = profile.settings;
  const blob = buildBlob(scripts, { travelMm: profile.travelMm });
  if ((scripts.length && proto < 3) || (blob[4] === 2 && proto < 4))
    throw new Error("The connected firmware is too old for this profile’s scripts.");
  if (proto >= 3) await dev.uploadScripts(blob);
  await dev.writeKeys(keys, keys.map((_, i) => i));
  await dev.writeFullKeymap(keymap);
  await dev.writeLight(light);
  await dev.writeAllColors(colors);
  await dev.writeSocd(socd);
  await dev.writeNkro(nkro);
  await dev.save();
}

export function downloadProfile(profile: Profile | string, filename = "mirage68-settings.json") {
  const url = URL.createObjectURL(new Blob([typeof profile === "string" ? profile : JSON.stringify(profile, null, 2)],
    { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
