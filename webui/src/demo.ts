// Simulated keyboard for ?demo — lets the UI be explored without hardware.
import { parseBlob } from "./script/compiler";
import { KEY_COUNT, type DeviceState, type Keyboard } from "./hid";

export function demoKeyboard(): Keyboard {
  const base = [0x29, ...Array.from({ length: 10 }, (_, i) => 0x1e + i), 0x2d, 0x2e, 0x2a, 0x49,
    0x2b, 0x14, 0x1a, 0x08, 0x15, 0x17, 0x1c, 0x18, 0x0c, 0x12, 0x13, 0x2f, 0x30, 0x31, 0x4c,
    0x39, 0x04, 0x16, 0x07, 0x09, 0x0a, 0x0b, 0x0d, 0x0e, 0x0f, 0x33, 0x34, 0x28, 0x4b,
    0xe1, 0x1d, 0x1b, 0x06, 0x19, 0x05, 0x11, 0x10, 0x36, 0x37, 0x38, 0xe5, 0x52, 0x4e,
    0xe0, 0xe3, 0xe2, 0x2c, 0xe6, 0x0100, 0xe4, 0x50, 0x51, 0x4f];
  const st: DeviceState = {
    info: { proto: 8, frames: 0, calibrated: true, fw: "0.9.0 (demo)", socdPairs: 8, lightModes: 10 },
    keys: Array.from({ length: KEY_COUNT }, () => ({ actuation: 128, release: 121, rtPress: 0, rtRelease: 0, dzTop: 10, dzBottom: 10, continuous: false })),
    keymap: [base, base.map((c) => (c >= 0x1e && c <= 0x27 ? 0x3a + c - 0x1e : c === 0x0100 ? 0x0100 : 0x0001))],
    light: { mode: 2, brightness: 96, speed: 3, overlay: false, c1: [255, 80, 0], c2: [0, 160, 255], sleepMin: 0, scriptsOff: false },
    colors: Array.from({ length: KEY_COUNT }, () => [255, 255, 255] as [number, number, number]),
    socd: Array.from({ length: 8 }, () => ({ a: 255, b: 255, mode: 0 })),
    profile: { index: 0, count: 4 },
    dks: Array.from({ length: 8 }, () => ({ a: 0, b: 0, deep: 230, mode: 0 })),
    nkro: true,
    scripts: [],
  };
  const t0 = performance.now();
  const noop = async () => {};
  let usbName = '';
  return {
    onDisconnect: () => {},
    readAll: async () => structuredClone(st),
    travel: async () => {
      const t = (performance.now() - t0) / 1000;
      const travel = Array.from({ length: KEY_COUNT }, (_, i) => {
        const v = Math.sin(t * 2 - i * 0.35);
        return v > 0.6 ? Math.round(((v - 0.6) / 0.4) * 255) : 0;
      });
      return { travel, down: travel.map((v) => v >= 128) };
    },
    writeKeys: async (keys: DeviceState["keys"], indices: number[]) => {
      for (const index of indices) st.keys[index] = { ...keys[index] };
    },
    writeKeymap: async (layer: number, key: number, code: number) => { st.keymap[layer][key] = code; },
    writeFullKeymap: async (keymap: number[][]) => { st.keymap = structuredClone(keymap); },
    writeLight: async (light: DeviceState["light"]) => { st.light = structuredClone(light); },
    writeColors: async (colors: DeviceState["colors"], indices: number[]) => {
      for (const index of indices) st.colors[index] = [...colors[index]];
    },
    writeAllColors: async (colors: DeviceState["colors"]) => { st.colors = structuredClone(colors); },
    switchProfile: async (n: number) => { st.profile = { index: n, count: 4 }; },
    writeDks: async (n: number, d: DeviceState["dks"][number]) => { st.dks[n] = d; },
    sendAudio: async () => {},
    writeSocd: async (pairs: DeviceState["socd"]) => { st.socd = structuredClone(pairs); },
    writeNkro: async (nkro: boolean) => { st.nkro = nkro; }, save: noop, defaults: noop, recalibrate: noop, clearBottom: noop,
    readUsbName: async () => usbName, writeUsbName: async (name: string) => { usbName = name; },
    rebootToBootloader: noop, sensors: async () => [],
    uploadScripts: async (blob: Uint8Array, p?: (f: number) => void) => { st.scripts = parseBlob(blob); p?.(1); }, runScript: noop, stopScripts: noop,
    readScripts: async () => structuredClone(st.scripts),
    readKeymap: async () => structuredClone(st.keymap),
  } as unknown as Keyboard;
}
