const APP_BASE = 0x08004000;
const FLASH_BASE = 0x08000000;
const HEADER = 0x08010000 - APP_BASE;
const STOCK_LENGTH = 0x08026ed4 - APP_BASE;
const STOCK_EXE_OFFSET = 0x2d3e08;
const STOCK_SHA = "bd8b3ee099fb3c2b1601b4f6f93792a029998e3e7c942a9c09dd3b0321bf1d5a";
const CUSTOM_SHA = "4e5b221c3b11dd2aac877890f81c937cfc6c12ec764f0295fc1b2a7e07e1132b";
const CHUNK = 56;
const BOOT = { vendorId: 0x2e3c, productId: 0x2f00 };
const REPORT = 1;
export const CUSTOM_URL = new URL("win68he-0.6.0.bin", document.baseURI).href;
export const STOCK_URL = "https://hed.aulacn.com/config/firmware/GD278CKB_W669KBSI_SI2828HEARGB_V31430.zip";

export interface FirmwareImage {
  bytes: Uint8Array<ArrayBuffer>;
  label: string;
  stock: boolean;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function validateImage(bytes: Uint8Array<ArrayBuffer>, builtIn = false): Promise<FirmwareImage> {
  let image = bytes;
  const exe = image[0] === 0x4d && image[1] === 0x5a;
  if (exe) image = image.slice(STOCK_EXE_OFFSET, STOCK_EXE_OFFSET + STOCK_LENGTH);
  if (image.length < HEADER + 8 || image.length > 0x08040000 - APP_BASE)
    throw new Error("Expected a WIN68 HE application .bin or the official AULA 3.14.30 updater .exe.");
  const data = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const sp = data.getUint32(0, true), reset = data.getUint32(4, true);
  const entry = reset - 1;
  const info = data.getUint32(HEADER + 4, true) - APP_BASE;
  if (sp <= 0x20000000 || sp > 0x20019800 || !(reset & 1) || entry < APP_BASE || entry >= APP_BASE + image.length ||
      data.getUint32(HEADER, true) !== 0x5aa57733 || info < 0 || info + 0x80 > image.length ||
      data.getUint32(info + 0x50, true) !== 0x5aa5ffff)
    throw new Error("Firmware vectors or bootloader metadata are invalid.");
  const id = new TextDecoder().decode(image.subarray(info, info + 0x50));
  if (!id.includes(",SI2828HEARGB,")) throw new Error("This image targets a different keyboard model.");
  if (builtIn && await sha256(image) !== CUSTOM_SHA) throw new Error("Hosted firmware checksum did not match.");
  if (!exe && id.startsWith("open-win68he,SI2828HEARGB,")) {
    if (image.length > 0x08020000 - APP_BASE) throw new Error("Custom firmware overlaps the settings or script area.");
    return { bytes: image, label: id.split("\x00")[0], stock: false };
  }
  if (image.length >= STOCK_LENGTH) image = image.slice(0, STOCK_LENGTH);
  if (image.length !== STOCK_LENGTH || await sha256(image) !== STOCK_SHA)
    throw new Error("Stock restore requires the official AULA SI2828HEARGB 3.14.30 image.");
  return { bytes: image, label: "AULA stock firmware 3.14.30", stock: true };
}

export async function selectBootloader(): Promise<HIDDevice | null> {
  const [device] = await navigator.hid.requestDevice({ filters: [BOOT] });
  if (!device) return null;
  const iap = device.collections.some((c) => c.usagePage === 1 && c.usage === 0 &&
    c.inputReports?.some((r) => r.reportId === REPORT) && c.outputReports?.some((r) => r.reportId === REPORT));
  if (!iap) throw new Error("The browser could not access the stock bootloader's input and output reports.");
  if (!device.opened) await device.open();
  return device;
}

// WebHID sends the report ID separately. The 63-byte payload starts at the command byte.
export function dataPacket(bytes: Uint8Array, seq: number) {
  const start = seq * CHUNK;
  const streamEnd = APP_BASE - FLASH_BASE + Math.ceil(bytes.length / 4) * 4;
  const n = Math.min(CHUNK, streamEnd - start);
  const report = new Uint8Array(63);
  report.set([0x0c, 0, seq >> 8, seq & 255, n + 2]);
  for (let i = 0; i < n; i++) {
    const off = start + i - (APP_BASE - FLASH_BASE);
    report[5 + i] = (bytes[off] ?? 0xff) ^ 0xff;
  }
  return report;
}

function writePacket(device: HIDDevice, report: Uint8Array<ArrayBuffer>, timeout: number) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      device.removeEventListener("inputreport", reply);
      if (error) reject(error); else resolve();
    };
    const reply = (event: HIDInputReportEvent) => {
      if (event.reportId !== REPORT || event.data.byteLength < 2 || event.data.getUint8(0) !== 0x0c) return;
      const status = event.data.getUint8(1);
      finish(status ? new Error("Bootloader rejected the packet (status " + status + ").") : undefined);
    };
    const timer = setTimeout(() => finish(new Error("The bootloader did not acknowledge a packet.")), timeout);
    device.addEventListener("inputreport", reply);
    device.sendReport(REPORT, report).catch((error) => finish(error));
  });
}

export async function flashImage(device: HIDDevice, image: FirmwareImage, progress: (n: number, count: number) => void) {
  const count = Math.ceil((APP_BASE - FLASH_BASE + Math.ceil(image.bytes.length / 4) * 4) / CHUNK);
  progress(0, count);
  for (let i = 0; i < count; i++) {
    await writePacket(device, dataPacket(image.bytes, i), i === 0 ? 30_000 : 2_000);
    progress(i + 1, count);
  }
  const finish = new Uint8Array(63);
  finish.set([0x0c, 0, 0xff, 0xff, 2]);
  await device.sendReport(REPORT, finish);
}
