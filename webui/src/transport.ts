// One HID API for both the browser (WebHID) and the desktop app (native HID through the WebView2 bridge).
// The desktop host is detected by window.chrome.webview. It answers the same calls WebHID does, minus the chooser:
// requestDevice() returns the first connected keyboard that matches, because the app already knows which one it wants.

type Listener = (event: never) => void;

interface NativeCollection { usagePage: number; usage: number }

/** Shape of the devices the host reports. */
interface NativeInfo {
  path: string;
  vendorId: number;
  productId: number;
  product: string;
  collections: [number, number][];
  opened: boolean;
}

interface WebView {
  postMessage(message: string): void;
  addEventListener(type: "message", fn: (e: { data: unknown }) => void): void;
}

const webview = (globalThis as unknown as { chrome?: { webview?: WebView } }).chrome?.webview;

/** True inside the desktop app (or any host that provides the native bridge). */
export const isDesktop = !!webview;

/** Whether the page can reach a keyboard at all. */
export function hidAvailable(): boolean {
  return isDesktop || "hid" in navigator;
}

// ------------------------------------------------------------------ native bridge

class NativeDevice {
  readonly vendorId: number;
  readonly productId: number;
  readonly productName: string;
  readonly collections: NativeCollection[];
  opened = false;
  private listeners = new Set<(e: { reportId: number; data: DataView }) => void>();

  constructor(private readonly info: NativeInfo) {
    this.vendorId = info.vendorId;
    this.productId = info.productId;
    this.productName = info.product;
    this.collections = info.collections.map(([usagePage, usage]) => ({ usagePage, usage }));
    this.opened = info.opened;
  }

  get path() { return this.info.path; }

  async open(): Promise<void> {
    await bridge.call({ cmd: "open", path: this.info.path });
    this.opened = true;
  }

  async close(): Promise<void> {
    bridge.post({ cmd: "close", path: this.info.path });
    this.opened = false;
  }

  async sendReport(reportId: number, data: BufferSource): Promise<void> {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    await bridge.call({ cmd: "write", path: this.info.path, rid: reportId, data: base64(bytes) });
  }

  addEventListener(type: string, fn: Listener) {
    if (type === "inputreport") this.listeners.add(fn as never);
  }

  removeEventListener(type: string, fn: Listener) {
    if (type === "inputreport") this.listeners.delete(fn as never);
  }

  /** @internal */
  emitInput(reportId: number, bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const fn of this.listeners) fn({ reportId, data: view } as never);
  }
}

const hidListeners = new Map<string, Set<(e: unknown) => void>>();
const devices = new Map<string, NativeDevice>();
const ready: Array<() => void> = [];

const bridge = {
  seq: 0,
  waiting: new Map<number, { resolve: () => void; reject: (e: Error) => void }>(),

  post(message: object) { webview?.postMessage(JSON.stringify(message)); },

  call(message: Record<string, unknown>): Promise<void> {
    const req = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(req, { resolve, reject });
      this.post({ ...message, req });
    });
  },

  dispatch(data: unknown) {
    const msg = data as Record<string, unknown>;
    if (msg.event === "devices") return this.devices(msg.devices as NativeInfo[]);
    if (msg.event === "input") {
      const dev = devices.get(String(msg.path));
      if (dev) dev.emitInput(Number(msg.rid), base64decode(String(msg.data)));
      return;
    }
    if (typeof msg.req === "number") {
      const w = this.waiting.get(msg.req);
      this.waiting.delete(msg.req);
      if (!w) return;
      if (msg.ok) w.resolve();
      else w.reject(new Error(String(msg.error ?? "The keyboard did not answer.")));
    }
  },

  devices(list: NativeInfo[]) {
    const seen = new Set<string>();
    for (const info of list) {
      seen.add(info.path);
      const existing = devices.get(info.path);
      if (existing) existing.opened = info.opened;
      else devices.set(info.path, new NativeDevice(info));
    }
    for (const [path, dev] of [...devices]) {
      if (seen.has(path)) continue;
      devices.delete(path);
      if (dev.opened) dev.opened = false;
      emitHid("disconnect", { device: dev });
    }
    while (ready.length) ready.shift()!();
    emitHid("devicesupdated", {});
  },
};

function emitHid(type: string, event: unknown) {
  for (const fn of hidListeners.get(type) ?? []) fn(event);
}

if (webview) {
  webview.addEventListener("message", (e) => bridge.dispatch(e.data));
  bridge.post({ cmd: "devices" });
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function base64decode(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ------------------------------------------------------------------ public API (matches the WebHID subset the app uses)

export interface DeviceFilter { vendorId?: number; productId?: number; usagePage?: number; usage?: number }

/** HID devices. In the browser this is navigator.hid; in the desktop app it is the native bridge. */
export const hid = {
  /** Asks for a device. The browser shows its chooser; the desktop app picks the first match. */
  async requestDevice(options: { filters: DeviceFilter[] }): Promise<HIDDevice[]> {
    if (!isDesktop) return navigator.hid.requestDevice(options);
    await settled();
    return [...devices.values()].filter((d) => options.filters.some((f) => matches(d, f))) as unknown as HIDDevice[];
  },

  async getDevices(): Promise<HIDDevice[]> {
    if (!isDesktop) return navigator.hid.getDevices();
    await settled();
    return [...devices.values()] as unknown as HIDDevice[];
  },

  addEventListener(type: "disconnect", fn: (e: HIDConnectionEvent) => void) {
    if (!isDesktop) return navigator.hid.addEventListener(type, fn);
    if (!hidListeners.has(type)) hidListeners.set(type, new Set());
    hidListeners.get(type)!.add(fn as (e: unknown) => void);
  },

  removeEventListener(type: "disconnect", fn: (e: HIDConnectionEvent) => void) {
    if (!isDesktop) return navigator.hid.removeEventListener(type, fn);
    hidListeners.get(type)?.delete(fn as (e: unknown) => void);
  },
};

function matches(d: NativeDevice, f: DeviceFilter): boolean {
  if (f.vendorId !== undefined && d.vendorId !== f.vendorId) return false;
  if (f.productId !== undefined && d.productId !== f.productId) return false;
  if (f.usagePage !== undefined && !d.collections.some((c) => c.usagePage === f.usagePage && (f.usage === undefined || c.usage === f.usage))) return false;
  return true;
}

/** Resolves once the host has reported its device list (immediately in the browser). */
function settled(): Promise<void> {
  return new Promise((resolve) => {
    if (devices.size) return resolve();
    const timer = setTimeout(resolve, 800);
    ready.push(() => { clearTimeout(timer); resolve(); });
  });
}
