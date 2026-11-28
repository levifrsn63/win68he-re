// WebHID client for the open-win68he control interface (see firmware/src/control.c).

export const KEY_COUNT = 68;
export const LAYERS = 2;
export const SOCD_PAIRS = 8;   // firmware 0.8+; older firmware reports 4 in INFO

export const FILTER: HIDDeviceFilter = { vendorId: 0x1209, productId: 0x0001, usagePage: 0xff00, usage: 0x01 };

export interface KeyCfg {
  actuation: number;   // 0..255 travel
  release: number;
  rtPress: number;     // 0 = rapid trigger off
  rtRelease: number;
  dzTop: number;
  dzBottom: number;
  continuous: boolean;
}

export interface LightCfg {
  mode: number;
  brightness: number;
  speed: number;
  overlay: boolean;    // reactive overlay on any mode
  scriptsOff?: boolean; // Fn + Up turns scripts and macros off (omitted by presets, which keep the current value)
  c1: [number, number, number];
  c2: [number, number, number];
  sleepMin: number;
}

export interface SocdPair { a: number; b: number; mode: number }

export interface Info {
  proto: number; frames: number; calibrated: boolean; fw: string; socdPairs: number; lightModes: number;
}

/** Two-stage key: `a` past actuation, `b` past `deep` (mode 0 adds b, 1 swaps a for b). */
export interface DksSlot { a: number; b: number; deep: number; mode: number }
export const DKS_SLOTS = 8;

import { parseBlob, type ScriptSource } from "./script/compiler";
import { hid } from "./transport";

export interface DeviceState {
  info: Info;
  keys: KeyCfg[];
  keymap: number[][];               // [layer][key]
  light: LightCfg;
  colors: [number, number, number][];
  socd: SocdPair[];
  nkro: boolean;
  scripts: ScriptSource[];
  profile: { index: number; count: number } | null;   // null on firmware without profiles
  dks: DksSlot[];
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

export class Keyboard {
  private dev: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private waiting: { cmd: number; resolve: (d: Uint8Array) => void } | null = null;
  onDisconnect: () => void = () => {};

  private constructor(dev: HIDDevice) {
    this.dev = dev;
    dev.addEventListener("inputreport", (e: HIDInputReportEvent) => {
      const d = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
      if (this.waiting && d[0] === this.waiting.cmd) {
        const w = this.waiting;
        this.waiting = null;
        w.resolve(d);
      }
    });
  }

  static async pick(): Promise<Keyboard | null> {
    const [dev] = await hid.requestDevice({ filters: [FILTER] });
    return dev ? Keyboard.open(dev) : null;
  }

  private static pendingReconnect: Promise<Keyboard | null> | null = null;

  /** Re-open a previously authorised keyboard. Safe to call twice (React StrictMode). */
  static reconnect(): Promise<Keyboard | null> {
    Keyboard.pendingReconnect ??= Keyboard.doReconnect().finally(() => { Keyboard.pendingReconnect = null; });
    return Keyboard.pendingReconnect;
  }

  private static async doReconnect(): Promise<Keyboard | null> {
    const devs = await hid.getDevices();
    const dev = devs.find((d) => d.vendorId === FILTER.vendorId && d.productId === FILTER.productId &&
      d.collections.some((c) => c.usagePage === FILTER.usagePage));
    return dev ? Keyboard.open(dev) : null;
  }

  private static async open(dev: HIDDevice) {
    if (!dev.opened) {
      try { await dev.open(); } catch (e) { if (!dev.opened) throw e; }
    }
    const kb = new Keyboard(dev);
    hid.addEventListener("disconnect", (e) => { if (e.device === dev) kb.onDisconnect(); });
    return kb;
  }

  close() { return this.dev.close(); }

  /** Send one request and wait for its reply. Requests are serialised. */
  request(cmd: number, args: number[] = []): Promise<Uint8Array> {
    const run = () => new Promise<Uint8Array>((resolve, reject) => {
      const out = new Uint8Array(64);
      out[0] = cmd;
      out.set(args.slice(0, 63), 1);
      const timer = setTimeout(() => { this.waiting = null; reject(new Error(`timeout 0x${cmd.toString(16)}`)); }, 1000);
      this.waiting = { cmd, resolve: (d) => { clearTimeout(timer); resolve(d); } };
      this.dev.sendReport(0, out).catch((e) => { clearTimeout(timer); this.waiting = null; reject(e); });
    });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  // ---- reads -------------------------------------------------------------

  async info(): Promise<Info> {
    const r = await this.request(0x01);
    return { proto: u16(r, 2), frames: u32(r, 4), calibrated: !!r[8], fw: `${r[13]}.${r[14]}.${r[15]}`,
      socdPairs: r[11] || 4, lightModes: r[12] || 8 };
  }

  async readKeys(): Promise<KeyCfg[]> {
    const out: KeyCfg[] = [];
    for (let first = 0; first < KEY_COUNT; first += 7) {
      const r = await this.request(0x10, [first]);
      for (let k = 0; k < r[3]; k++) out.push(decodeKey(r.subarray(4 + 8 * k, 12 + 8 * k)));
    }
    return out;
  }

  async readKeymap(): Promise<number[][]> {
    const map: number[][] = [];
    for (let layer = 0; layer < LAYERS; layer++) {
      const row: number[] = [];
      for (let first = 0; first < KEY_COUNT; first += 28) {
        const r = await this.request(0x12, [layer, first]);
        for (let k = 0; k < r[4]; k++) row.push(u16(r, 5 + 2 * k));
      }
      map.push(row);
    }
    return map;
  }

  async readLight(): Promise<LightCfg> { return decodeLight((await this.request(0x20)).subarray(2, 14)); }

  async readColors(): Promise<[number, number, number][]> {
    const out: [number, number, number][] = [];
    for (let first = 0; first < KEY_COUNT; first += 20) {
      const r = await this.request(0x22, [first]);
      for (let k = 0; k < r[3]; k++) out.push([r[4 + 3 * k], r[5 + 3 * k], r[6 + 3 * k]]);
    }
    return out;
  }

  async readSocd(count = 4): Promise<SocdPair[]> {
    const r = await this.request(0x14);
    return Array.from({ length: count }, (_, p) => ({ a: r[2 + 4 * p], b: r[3 + 4 * p], mode: r[4 + 4 * p] }));
  }

  async readNkro(): Promise<boolean> { return !!(await this.request(0x16))[2]; }

  async readAll(): Promise<DeviceState> {
    const info = await this.info();
    const v8 = info.proto >= 7;
    return {
      info,
      keys: await this.readKeys(),
      keymap: await this.readKeymap(),
      light: await this.readLight(),
      colors: await this.readColors(),
      socd: await this.readSocd(info.socdPairs),
      nkro: await this.readNkro(),
      scripts: await this.readScripts(),
      profile: v8 ? await this.readProfile() : null,
      dks: v8 ? await this.readDks() : [],
    };
  }

  /** Live travel (0..255) and pressed state for every key. */
  async travel(): Promise<{ travel: number[]; down: boolean[] }> {
    const travel: number[] = [];
    let down: boolean[] = [];
    for (let first = 0; first < KEY_COUNT; first += 51) {
      const r = await this.request(0x04, [first]);
      if (first === 0) down = Array.from({ length: KEY_COUNT }, (_, i) => !!(r[4 + (i >> 3)] & (1 << (i & 7))));
      for (let k = 0; k < r[3]; k++) travel.push(r[13 + k]);
    }
    return { travel, down };
  }

  async sensors(): Promise<{ rest: number; bottom: number; raw: number }[]> {
    const out: { rest: number; bottom: number; raw: number }[] = [];
    for (let first = 0; first < KEY_COUNT; first += 8) {
      const r = await this.request(0x03, [first]);
      for (let k = 0; k < r[3]; k++) {
        const o = 4 + 7 * k;
        out.push({ rest: u16(r, o), bottom: u16(r, o + 2), raw: u16(r, o + 4) });
      }
    }
    return out;
  }

  // ---- writes ------------------------------------------------------------

  async writeKeys(keys: KeyCfg[], indices: number[]) {
    const sorted = [...new Set(indices)].sort((a, b) => a - b);
    let i = 0;
    while (i < sorted.length) {
      let n = 1;
      while (i + n < sorted.length && n < 7 && sorted[i + n] === sorted[i] + n) n++;
      const args = [sorted[i], n];
      for (let k = 0; k < n; k++) args.push(...encodeKey(keys[sorted[i] + k]));
      await this.request(0x11, args);
      i += n;
    }
  }

  async writeKeymap(layer: number, key: number, code: number) {
    await this.request(0x13, [layer, key, 1, code & 0xff, code >> 8]);
  }

  async writeFullKeymap(keymap: number[][]) {
    for (const [layer, row] of keymap.entries()) {
      for (let first = 0; first < row.length; first += 28) {
        const chunk = row.slice(first, first + 28);
        await this.request(0x13, [layer, first, chunk.length, ...chunk.flatMap((code) => [code & 255, code >> 8])]);
      }
    }
  }

  async writeLight(l: LightCfg) { await this.request(0x21, encodeLight(l)); }

  async writeColors(colors: [number, number, number][], indices: number[]) {
    for (const i of [...new Set(indices)]) await this.request(0x23, [i, 1, ...colors[i]]);
  }

  async writeAllColors(colors: [number, number, number][]) {
    for (let first = 0; first < KEY_COUNT; first += 20) {
      const n = Math.min(20, KEY_COUNT - first);
      await this.request(0x23, [first, n, ...colors.slice(first, first + n).flat()]);
    }
  }

  async readProfile() { const r = await this.request(0x50); return { index: r[2], count: r[3] }; }

  /** Stores the current profile on the keyboard and loads profile n. Re-read everything afterwards. */
  async switchProfile(n: number) {
    const r = await this.request(0x51, [n]);
    if (r[1]) throw new Error("The keyboard could not switch profiles.");
  }

  async readDks(): Promise<DksSlot[]> {
    const out: DksSlot[] = [];
    for (let n = 0; n < DKS_SLOTS; n++) {
      const r = await this.request(0x18, [n]);
      out.push({ a: u16(r, 3), b: u16(r, 5), deep: r[7], mode: r[8] });
    }
    return out;
  }

  async writeDks(n: number, d: DksSlot) {
    await this.request(0x19, [n, d.a & 255, d.a >> 8, d.b & 255, d.b >> 8, d.deep, d.mode]);
  }

  /** 16 audio levels 0..255 for the Audio lighting mode (fire-and-forget, ~30 Hz). */
  async sendAudio(bands: number[]) { await this.request(0x26, bands.slice(0, 16)); }

  async writeSocd(pairs: SocdPair[]) {
    await this.request(0x15, pairs.flatMap((p) => [p.a, p.b, p.mode, 0]));
  }

  async readScripts(): Promise<ScriptSource[]> {
    const first = await this.request(0x43, [0, 0]);
    const total = u16(first, 2);
    if (!total) return [];
    const blob = new Uint8Array(total);
    for (let off = 0; off < total;) {
      const r = off === 0 ? first : await this.request(0x43, [off & 255, off >> 8]);
      const n = r[4];
      if (!n) break;
      blob.set(r.subarray(5, 5 + n), off);
      off += n;
    }
    return parseBlob(blob);
  }

  async uploadScripts(blob: Uint8Array, progress?: (f: number) => void) {
    let r = await this.request(0x40, [blob.length & 255, blob.length >> 8]);
    if (r[1]) throw new Error("keyboard refused the script upload");
    for (let off = 0; off < blob.length; off += 56) {
      const chunk = Array.from(blob.subarray(off, off + 56));
      r = await this.request(0x41, [off & 255, off >> 8, chunk.length, ...chunk]);
      if (r[1]) throw new Error("upload failed");
      progress?.(off / blob.length);
    }
    r = await this.request(0x42);
    if (r[2]) throw new Error(`keyboard rejected the scripts (code ${r[2]})`);
    progress?.(1);
  }

  async runScript(n: number) { await this.request(0x44, [n]); }
  async stopScripts() { await this.request(0x45); }

  async writeNkro(on: boolean) { await this.request(0x17, [on ? 1 : 0]); }
  async save() { await this.request(0x30); }
  async defaults() { await this.request(0x31); }
  async recalibrate() { await this.request(0x32); }
  async clearBottom() { await this.request(0x33); }
  async readUsbName() {
    const r = await this.request(0x34);
    if (r[1]) throw new Error("Could not read the saved USB name.");
    return new TextDecoder().decode(r.subarray(2, 32)).replace(/\x00.*$/, "");
  }

  async writeUsbName(name: string) {
    if (name.length > 30 || /[^ -~]/.test(name)) throw new Error("Use up to 30 printable ASCII characters.");
    const data = new TextEncoder().encode(name);
    const r = await this.request(0x35, [data.length, ...data]);
    if (r[1]) throw new Error("The keyboard could not save the USB name.");
  }

  async rebootToBootloader() {
    const r = await this.request(0x7e, [0x42, 0x4f, 0x4f, 0x54]);
    if (r[1]) throw new Error("The keyboard rejected the bootloader request.");
  }
}

function decodeKey(b: Uint8Array): KeyCfg {
  return { actuation: b[0], release: b[1], rtPress: b[2], rtRelease: b[3], dzTop: b[4], dzBottom: b[5], continuous: !!(b[6] & 1) };
}

function encodeKey(k: KeyCfg): number[] {
  return [k.actuation, k.release, k.rtPress, k.rtRelease, k.dzTop, k.dzBottom, k.continuous ? 1 : 0, 0];
}

function decodeLight(b: Uint8Array): LightCfg {
  return {
    mode: b[0], brightness: b[1], speed: b[2], overlay: !!(b[3] & 1),
    c1: [b[4], b[5], b[6]], c2: [b[7], b[8], b[9]], sleepMin: b[10], scriptsOff: !!b[11],
  };
}

function encodeLight(l: LightCfg): number[] {
  return [l.mode, l.brightness, l.speed, l.overlay ? 1 : 0, ...l.c1, ...l.c2, l.sleepMin, l.scriptsOff ? 1 : 0];
}
