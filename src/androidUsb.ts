// An explicit Studio-only transport. Never replace navigator.serial: in
// particular this adapter must not be used as a bootloader/1200-baud port.
import { Request, Response } from "@zmkfirmware/zmk-studio-ts-client";
import type { HarbourSerialTransport } from "./serialTransport";

const ZMK = { vendorId: 0x1d50, productId: 0x615e };
const IO_MS = 1800;
const TIMEOUT = "WebUSB の応答がありません。ケーブルと接続先を確認してください。";
const NO_STUDIO = "LandsFall の Studio ポートを特定できません。セントラル側を接続してください。";
type Cdc = { comm: number; data: number; input: USBEndpoint; output: USBEndpoint };

export function androidUsbAvailable(): boolean {
  if (typeof navigator === "undefined" || !navigator.usb?.requestDevice) return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform;
  return /Android/i.test(platform || navigator.userAgent);
}

// A LandsFall central can also expose a logging UART. Only consider complete,
// adjacent ACM control + data pairs, never a bare data or HID interface.
function candidates(config: USBConfiguration): Cdc[] {
  const result: Cdc[] = [];
  for (const { interfaceNumber: comm, alternate } of config.interfaces) {
    if (alternate.interfaceClass !== 2 || alternate.interfaceSubclass !== 2) continue;
    const data = config.interfaces.find((item) => item.interfaceNumber === comm + 1);
    if (data?.alternate.interfaceClass !== 10) throw new Error(NO_STUDIO);
    const bulk = data.alternate.endpoints.filter((e) => e.type === "bulk" && e.packetSize > 0);
    const input = bulk.find((e) => e.direction === "in");
    const output = bulk.find((e) => e.direction === "out");
    if (!input || !output || bulk.length !== 2) throw new Error(NO_STUDIO);
    result.push({ comm, data: data.interfaceNumber, input, output });
  }
  if (result.length < 1 || result.length > 2) throw new Error(NO_STUDIO);
  return result;
}

class UsbTimeout extends Error {}

async function bounded<T>(operation: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      cancel = () => reject(new Error("WebUSB の接続を終了しました。"));
      timer = setTimeout(() => reject(new UsbTimeout(TIMEOUT)), ms);
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
    })]);
  } finally {
    clearTimeout(timer);
    if (cancel) signal?.removeEventListener("abort", cancel);
  }
}

function checkWrite(result: USBOutTransferResult, expected: number) {
  // A short transfer may already have reached the keyboard. Never retry it.
  if (result.status !== "ok" || result.bytesWritten !== expected) {
    throw new Error("WebUSB の送信が完了しませんでした。再接続して設定を確認してください。");
  }
}

function bytes(result: USBInTransferResult): Uint8Array {
  if (result.status !== "ok" || !result.data) throw new Error("WebUSB の受信に失敗しました。");
  return new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
}

// Nonzero, per-attempt IDs keep stale probes distinct from the client's first
// request (ID 0). Reject partial frames, log text and unrelated replies.
function probeFrame(requestId: number) {
  const frame = [0xab];
  for (const byte of Request.encode({ requestId, core: { getDeviceInfo: true } }).finish()) {
    if (byte >= 0xab && byte <= 0xad) frame.push(0xac);
    frame.push(byte);
  }
  return new Uint8Array([...frame, 0xad]);
}

async function probe(device: USBDevice, cdc: Cdc, signal: AbortSignal): Promise<boolean> {
  const id = 0x10000 + crypto.getRandomValues(new Uint16Array(1))[0];
  const frame = probeFrame(id);
  checkWrite(await bounded(device.transferOut(cdc.output.endpointNumber, frame), IO_MS, signal), frame.length);
  let payload: number[] | undefined;
  let escaped = false;
  const deadline = performance.now() + 850;
  while (performance.now() < deadline) {
    signal.throwIfAborted();
    const transfer = device.transferIn(cdc.input.endpointNumber, cdc.input.packetSize);
    let packet;
    try {
      packet = bytes(await bounded(transfer, deadline - performance.now(), signal));
    } catch (error) {
      // A silent log port is normal. Releasing its interface cancels the
      // pending transfer; never recycle that read into the Studio stream.
      if (error instanceof UsbTimeout) return false;
      throw error;
    }
    if (!packet.length) throw new Error(NO_STUDIO);
    for (const byte of packet) {
      if (!escaped && byte === 0xab) { payload = []; continue; }
      if (!payload) continue;
      if (!escaped && byte === 0xac) { escaped = true; continue; }
      if (!escaped && byte === 0xad) {
        const { requestResponse: reply } = Response.decode(new Uint8Array(payload));
        if (reply?.requestId === id && reply.core?.getDeviceInfo?.name === "LandsFall") return true;
        payload = undefined;
        continue;
      }
      escaped = false;
      if (payload.length >= 512) throw new Error(NO_STUDIO);
      payload.push(byte);
    }
  }
  return false;
}

async function selectStudio(device: USBDevice, signal: AbortSignal): Promise<Cdc> {
  if (!device.configuration) {
    if (device.configurations.length !== 1) throw new Error(NO_STUDIO);
    await device.selectConfiguration(device.configurations[0].configurationValue);
  }
  signal.throwIfAborted();
  if (!device.configuration) throw new Error(NO_STUDIO);
  const pairs = candidates(device.configuration);
  for (const { comm, data } of pairs) {
    for (const index of [comm, data]) {
      signal.throwIfAborted();
      await device.claimInterface(index);
    }
    // Web Serial uses 12500 baud, 8-N-1, DTR and RTS.
    const setup = { requestType: "class", recipient: "interface", index: comm } as const;
    const coding = new Uint8Array([0xd4, 0x30, 0, 0, 0, 0, 8]);
    signal.throwIfAborted();
    checkWrite(await device.controlTransferOut({ ...setup, request: 0x20, value: 0 }, coding), coding.length);
    signal.throwIfAborted();
    checkWrite(await device.controlTransferOut({ ...setup, request: 0x22, value: 3 }), 0);
  }
  signal.throwIfAborted();
  const matches = await Promise.all(pairs.map((pair) => probe(device, pair, signal)));
  if (matches.filter(Boolean).length !== 1) throw new Error(NO_STUDIO);
  for (const [index, pair] of pairs.entries()) {
    if (matches[index]) continue;
    for (const number of [pair.data, pair.comm]) {
      signal.throwIfAborted();
      await device.releaseInterface(number);
    }
  }
  return pairs[matches.indexOf(true)];
}

// Do not reopen a device whose previous open or close hasn't settled.
const active = new WeakSet<USBDevice>();

export async function connectAndroidUsb(): Promise<HarbourSerialTransport> {
  const usb = navigator.usb;
  let leftPage = false;
  const hide = () => { leftPage = true; };
  window.addEventListener("pagehide", hide);
  let device: USBDevice;
  try {
    device = await usb.requestDevice({ filters: [ZMK] });
  } finally {
    window.removeEventListener("pagehide", hide);
  }
  if (leftPage) throw new Error("WebUSB の機器選択を中止しました。");
  if (device.vendorId !== ZMK.vendorId || device.productId !== ZMK.productId) throw new Error(NO_STUDIO);
  if (device.opened || active.has(device)) throw new Error("この USB 機器は使用中です。");
  active.add(device);
  const abortController = new AbortController();
  const { signal } = abortController;
  let emptyPackets = 0;
  let source: ReadableStreamDefaultController<Uint8Array> | undefined;
  let sink: WritableStreamDefaultController | undefined;
  let closing: Promise<void> | undefined;
  let lost = false;
  const opening = Promise.resolve().then(() => device.open());
  const close = (): Promise<void> => {
    if (closing) return closing;
    // close() aborts pending WebUSB transfers and releases every claimed
    // interface, including a control-only claim if data setup failed.
    const released = opening.catch(() => {}).then(async () => {
      if (device.opened) {
        try { await device.close(); } catch (error) { if (!lost) throw error; }
      }
      active.delete(device);
    });
    closing = bounded(released, IO_MS);
    abortController.abort();
    source?.error(signal.reason);
    sink?.error(signal.reason);
    return closing;
  };
  const stop = () => { void close().catch(() => { /* App awaits the same close promise. */ }); };
  const onLost = (event: USBConnectionEvent) => {
    if (event.device === device) { lost = true; stop(); }
  };
  usb.addEventListener("disconnect", onLost, { signal });
  window.addEventListener("pagehide", stop, { signal });
  signal.addEventListener("abort", stop, { once: true });
  try {
    await bounded(opening, IO_MS, signal);
    signal.throwIfAborted();
    const port = await bounded(selectStudio(device, signal), 4500, signal);
    signal.throwIfAborted();
    return {
      label: "WebUSB: LandsFall",
      abortController,
      close,
      readable: new ReadableStream<Uint8Array>({
        start(controller) { source = controller; },
        // Silence is legitimate on an idle keyboard. Studio RPC separately
        // bounds each request and closes the transport on a missing reply.
        async pull(controller) {
          try {
            signal.throwIfAborted();
            const chunk = bytes(await device.transferIn(port.input.endpointNumber, port.input.packetSize));
            // A single zero-length packet may terminate a full-size USB transfer.
            if (!chunk.length) {
              if (++emptyPackets > 1) throw new Error("WebUSB の受信が停止しました。");
              return;
            }
            emptyPackets = 0;
            if (!signal.aborted) controller.enqueue(chunk);
          } catch (error) { stop(); throw error; }
        },
        cancel: close,
      }),
      writable: new WritableStream<Uint8Array>({
        start(controller) { sink = controller; },
        async write(chunk) {
          if (!chunk.length) return; // Empty fragment from Studio's framing encoder.
          try {
            signal.throwIfAborted();
            checkWrite(await bounded(device.transferOut(port.output.endpointNumber, new Uint8Array(chunk)), IO_MS, signal), chunk.length);
          } catch (error) { stop(); throw error; }
        },
        close,
        abort: close,
      }),
    };
  } catch (error) {
    await close();
    if (error instanceof DOMException && error.name === "NotFoundError") throw new Error(NO_STUDIO);
    throw error;
  }
}
