// Firmware images listed in public/firmware/manifest.json (written by
// scripts/update-firmware.mjs), and the two ways to write them: to the UF2
// bootloader drive, or over the bootloader's USB serial port after a 1200 bps
// touch.

export type FirmwareFile = { name: string; size: number; sha256: string };
export type FirmwareImage = FirmwareFile & {
  central: "left" | "right";
  side: "left" | "right";
  role: "central" | "peripheral";
};
export type FirmwareManifest = {
  format: "landsfall-harbour-firmware";
  version: 1;
  source?: { branch?: string; commit?: string };
  builtAt?: string;
  files: FirmwareImage[];
  reset?: FirmwareFile;
};

const UF2_FAMILY_NRF52840 = 0xada52840;
const APP_START = 0x27000; // XIAO nRF52840 with SoftDevice S140 v7.

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function firmwareUrl(name: string): string {
  return new URL(`firmware/${name}`, document.baseURI).href;
}

/** null when this Harbour has no firmware images. */
export async function loadFirmwareManifest(): Promise<FirmwareManifest | null> {
  let text: string;
  try {
    const response = await fetch(firmwareUrl("manifest.json"), { cache: "no-store" });
    if (!response.ok) return null;
    text = await response.text();
  } catch {
    throw new Error("ファームウェアの一覧を取得できませんでした。");
  }
  let data: Partial<FirmwareManifest> | null;
  try {
    data = JSON.parse(text);
  } catch {
    // A server that answers unknown paths with the app page.
    return null;
  }
  if (data?.format !== "landsfall-harbour-firmware" || data.version !== 1 || !Array.isArray(data.files)) {
    throw new Error("ファームウェアの一覧の形式が正しくありません。");
  }
  if (!data.files.length && !data.reset) return null;
  return data as FirmwareManifest;
}

/** Structure, target family and start address of a UF2 image; null when it fits. */
export function checkUf2(bytes: Uint8Array): string | null {
  if (!bytes.length || bytes.length % 512) return "UF2 のサイズが正しくありません。";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const total = bytes.length / 512;
  let lowest = Infinity;
  for (let i = 0; i < total; i++) {
    const at = i * 512;
    if (view.getUint32(at, true) !== 0x0a324655 || view.getUint32(at + 4, true) !== 0x9e5d5157 ||
        view.getUint32(at + 508, true) !== 0x0ab16f30 || view.getUint32(at + 20, true) !== i ||
        view.getUint32(at + 24, true) !== total) {
      return "UF2 の構造が正しくありません。";
    }
    if (!(view.getUint32(at + 8, true) & 0x2000) || view.getUint32(at + 28, true) !== UF2_FAMILY_NRF52840) {
      return "nRF52840 用の UF2 ではありません。";
    }
    lowest = Math.min(lowest, view.getUint32(at + 12, true));
  }
  return lowest === APP_START ? null : "XIAO（S140 v7）用の UF2 ではありません。";
}

export async function downloadFirmware(file: FirmwareFile): Promise<Uint8Array> {
  const response = await fetch(firmwareUrl(file.name), { cache: "no-store" });
  if (!response.ok) throw new Error("ファームウェアをダウンロードできませんでした。");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  if (bytes.length !== file.size || hex !== file.sha256) {
    throw new Error("ダウンロードしたファームウェアが一覧と一致しません。再読み込みしてからやり直してください。");
  }
  const problem = checkUf2(bytes);
  if (problem) throw new Error(problem);
  return bytes;
}

type DirectoryPicker = (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;

function directoryPicker(): DirectoryPicker | null {
  if (typeof window === "undefined") return null;
  const picker = (window as Window & { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
  return typeof picker === "function" ? picker.bind(window) : null;
}

export function driveWriteSupported(): boolean {
  return directoryPicker() !== null;
}

export async function pickBootloaderDrive(): Promise<FileSystemDirectoryHandle> {
  const picker = directoryPicker();
  if (!picker) throw new Error("このブラウザではドライブへ書き込めません。");
  return picker({ id: "landsfall-uf2", mode: "readwrite" });
}

/** The bootloader drive carries INFO_UF2.TXT. Returns its model line. */
export async function inspectBootloaderDrive(drive: FileSystemDirectoryHandle): Promise<string> {
  let text: string;
  try {
    text = await (await (await drive.getFileHandle("INFO_UF2.TXT")).getFile()).text();
  } catch {
    throw new Error("選んだフォルダーは UF2 ブートローダーのドライブではありません（INFO_UF2.TXT がありません）。");
  }
  const line = (key: string) => text.split(/\r?\n/).find((l) => l.startsWith(key))?.slice(key.length).trim() ?? "";
  const model = line("Model:");
  const board = line("Board-ID:");
  const softdevice = line("SoftDevice:");
  if (!/nRF52840/i.test(`${model} ${board}`)) {
    throw new Error(`nRF52840 のブートローダーではありません（${model || board || "機種不明"}）。`);
  }
  if (softdevice && !/S140\D+7\./.test(softdevice)) {
    throw new Error(`SoftDevice が S140 v7 ではありません（${softdevice}）。このファームウェアは書き込めません。`);
  }
  return model || board;
}

/** True when the write was confirmed, false when the drive went away at the
 * end, which is what a bootloader does once the last block arrives. */
export async function writeToDrive(drive: FileSystemDirectoryHandle, bytes: Uint8Array): Promise<boolean> {
  const handle = await drive.getFileHandle("firmware.uf2", { create: true });
  const writable = await handle.createWritable();
  let written = false;
  try {
    await writable.write(bytes as Uint8Array<ArrayBuffer>);
    written = true;
    await writable.close();
    return true;
  } catch (error) {
    if (written) return false;
    throw error;
  }
}

// Serial update without the reset button or a drive picker: a 1200 bps touch
// restarts the keyboard into its bootloader, whose USB serial port takes the
// image with the Nordic HCI/SLIP DFU protocol (as adafruit-nrfutil does).
export const APP_PORT_FILTER: SerialPortFilter = { usbVendorId: 0x1d50, usbProductId: 0x615e }; // LandsFall application.
const BOOT_VENDORS = [0x2886, 0x239a]; // Seeed and Adafruit bootloaders.
export const BOOT_PORT_FILTERS: SerialPortFilter[] = BOOT_VENDORS.map((usbVendorId) => ({ usbVendorId }));
const PACKET = 512;
const PAGE = 4096;
const PAGE_ERASE_MS = 89.7;
const PAGE_WRITE_MS = 102.4;
const ACK_MS = 1000;

export function serialFlashSupported(): boolean {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

export function isBootloaderPort(port: SerialPort): boolean {
  const vendor = port.getInfo().usbVendorId;
  return vendor !== undefined && BOOT_VENDORS.includes(vendor);
}

function isAppPort(port: SerialPort): boolean {
  const info = port.getInfo();
  return info.usbVendorId === APP_PORT_FILTER.usbVendorId && info.usbProductId === APP_PORT_FILTER.usbProductId;
}

function crc16(bytes: Iterable<number>, initial = 0xffff): number {
  let crc = initial;
  for (const b of bytes) {
    crc = ((crc >> 8) & 0xff) | ((crc << 8) & 0xff00);
    crc ^= b;
    crc ^= (crc & 0xff) >> 4;
    crc ^= (crc << 12) & 0xffff;
    crc ^= ((crc & 0xff) << 5) & 0xffff;
  }
  return crc & 0xffff;
}

/** The application image of a checked UF2, from its start address. */
export function uf2ToBin(uf2: Uint8Array): Uint8Array {
  const view = new DataView(uf2.buffer, uf2.byteOffset, uf2.byteLength);
  let end = 0;
  for (let at = 0; at < uf2.length; at += 512) end = Math.max(end, view.getUint32(at + 12, true) + view.getUint32(at + 16, true));
  const bin = new Uint8Array(end - APP_START).fill(0xff);
  for (let at = 0; at < uf2.length; at += 512) {
    bin.set(uf2.subarray(at + 32, at + 32 + view.getUint32(at + 16, true)), view.getUint32(at + 12, true) - APP_START);
  }
  return bin;
}

const int32 = (...values: number[]) => values.flatMap((v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff]);

// Init packet of DFU 0.5: device type and revision, application version,
// any SoftDevice, CRC16 of the image.
function initPacket(bin: Uint8Array): number[] {
  const crc = crc16(bin);
  return [0x52, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01, 0x00, 0xfe, 0xff, crc & 0xff, crc >> 8];
}

// One reliable HCI packet (type 14) with header checksum and CRC16, SLIP framed.
function frame(seq: number, payload: number[]): Uint8Array {
  const length = payload.length;
  const header = [seq | (((seq + 1) % 8) << 3) | 0x40 | 0x80, 14 | ((length & 0x0f) << 4), (length & 0xff0) >> 4];
  header.push((~(header[0] + header[1] + header[2]) + 1) & 0xff);
  const body = [...header, ...payload];
  const crc = crc16(body);
  body.push(crc & 0xff, crc >> 8);
  const out = [0xc0];
  for (const b of body) {
    if (b === 0xc0) out.push(0xdb, 0xdc);
    else if (b === 0xdb) out.push(0xdb, 0xdd);
    else out.push(b);
  }
  out.push(0xc0);
  return Uint8Array.from(out);
}

/** Opening the application port at 1200 bps restarts the keyboard into its bootloader. */
export async function touchForBootloader(port: SerialPort): Promise<void> {
  await port.open({ baudRate: 1200 });
  await sleep(100);
  try { await port.close(); } catch { /* The keyboard may already be restarting. */ }
}

/** A bootloader port this page may already use, once it has enumerated. */
export async function findBootloaderPort(waitMs: number): Promise<SerialPort | null> {
  for (const until = Date.now() + waitMs; ; ) {
    const port = (await navigator.serial.getPorts()).find(isBootloaderPort);
    if (port || Date.now() >= until) return port ?? null;
    await sleep(250);
  }
}

export async function applicationReturned(waitMs: number): Promise<boolean> {
  for (const until = Date.now() + waitMs; Date.now() < until; await sleep(500)) {
    if ((await navigator.serial.getPorts()).some(isAppPort)) return true;
  }
  return false;
}

export async function sendOverSerial(port: SerialPort, bin: Uint8Array, progress: (text: string) => void): Promise<void> {
  await port.open({ baudRate: 115200 });
  const received: number[] = [];
  let wake = () => {};
  let reading = true;
  const reader = port.readable!.getReader();
  const writer = port.writable!.getWriter();
  const pump = (async () => {
    try {
      while (reading) {
        const { value, done } = await reader.read();
        if (done) break;
        received.push(...value);
        wake();
      }
    } catch { /* Closed or unplugged; the next acknowledgement times out. */ }
  })();
  // Removes one SLIP frame from the input; false when none arrived in time.
  const acknowledged = async () => {
    const until = Date.now() + ACK_MS;
    for (;;) {
      const first = received.indexOf(0xc0);
      const second = first < 0 ? -1 : received.indexOf(0xc0, first + 1);
      if (second >= 0) { received.splice(0, second + 1); return true; }
      const left = until - Date.now();
      if (left <= 0) return false;
      await Promise.race([new Promise<void>((resolve) => { wake = resolve; }), sleep(left)]);
    }
  };
  let seq = 0;
  let silent = 0;
  const packet = async (payload: number[], what: string) => {
    seq = (seq + 1) % 8;
    await writer.write(frame(seq, payload));
    if (await acknowledged()) { silent = 0; return; }
    // The reference tool carries on after a missed acknowledgement; a run of
    // them means nothing is listening.
    if (what !== "data" || ++silent >= 3) throw new Error(`ブートローダーが応答しません（${what}）。書き込みを中止しました。`);
  };
  try {
    try { await port.setSignals({ dataTerminalReady: true }); } catch { /* Not every platform has it. */ }
    await sleep(100);
    const pages = Math.floor(bin.length / PAGE) + 1;
    progress("消去中…");
    await packet(int32(3, 4, 0, 0, bin.length), "start");
    await sleep(Math.max(500, pages * PAGE_ERASE_MS));
    await packet([...int32(1), ...initPacket(bin), 0, 0], "init");
    for (let at = 0, count = 0; at < bin.length; at += PACKET, count++) {
      await packet([...int32(4), ...bin.subarray(at, at + PACKET)], "data");
      if (count % 8 === 0) {
        progress(`書き込み中 ${Math.floor((at * 100) / bin.length)}%`);
        await sleep(PAGE_WRITE_MS);
      }
    }
    await sleep(PAGE_WRITE_MS);
    await packet(int32(5), "stop");
    progress("書き込み中 100%");
  } finally {
    reading = false;
    try { await reader.cancel(); } catch { /* Already gone. */ }
    await pump;
    try { reader.releaseLock(); writer.releaseLock(); await port.close(); } catch { /* The bootloader restarts on its own. */ }
  }
}
