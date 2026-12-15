import type { HarbourSerialTransport } from "./serialTransport";

// Development builds only, even if an environment file accidentally ships.
// Do not enable on Pages until the firmware's BLE -> USB recovery is tested.
export const wirelessEnabled = import.meta.env.DEV && import.meta.env.VITE_EXPERIMENTAL_BLE === "1";
const SERVICE = "00000000-0196-6107-c967-c5cfb1c2482a";
const RPC = "00000001-0196-6107-c967-c5cfb1c2482a";
export const WIRELESS_NO_REPLY =
  "LandsFall が応答しません。キーボードの出力先がこの端末の BT スロットになっているか確認してください。";

type Characteristic = EventTarget & {
  value?: DataView;
  properties: { writeWithoutResponse: boolean };
  stopNotifications(): Promise<unknown>;
  startNotifications(): Promise<unknown>;
  writeValueWithResponse(bytes: Uint8Array): Promise<void>;
  writeValueWithoutResponse(bytes: Uint8Array): Promise<void>;
};
type GattServer = {
  connected: boolean;
  connect(): Promise<unknown>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<Characteristic> }>;
};
type BluetoothApi = {
  requestDevice(options: { filters: { services: string[] }[] }): Promise<EventTarget & { gatt?: GattServer }>;
};
function bluetooth() {
  return (navigator as Navigator & { bluetooth?: BluetoothApi }).bluetooth;
}
export function wirelessAvailable(): boolean {
  return typeof navigator !== "undefined" && !!bluetooth()?.requestDevice;
}

async function bounded<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      cancel = () => reject(new Error("無線接続を終了しました。"));
      timer = setTimeout(() => reject(new Error(WIRELESS_NO_REPLY)), 5000);
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
    })]);
  } finally {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener("abort", cancel);
  }
}

// The vendor helper owns the device until it returns a transport. Acquire it
// here instead, so a service/characteristic/notification error also disconnects.
const pending = new WeakSet<GattServer>();
export async function connectWireless(): Promise<HarbourSerialTransport> {
  const api = bluetooth();
  if (!wirelessEnabled || !api) throw new Error("無線接続は現在利用できません。");
  let leftPage = false;
  const hide = () => { leftPage = true; };
  window.addEventListener("pagehide", hide);
  const device = await api.requestDevice({ filters: [{ services: [SERVICE] }] })
    .finally(() => window.removeEventListener("pagehide", hide));
  if (leftPage) throw new Error("無線の機器選択を中止しました。");
  const server = device.gatt;
  if (!server || server.connected || pending.has(server)) throw new Error("新しい無線接続を開始できません。");
  const abortController = new AbortController();
  const { signal } = abortController;
  let source: ReadableStreamDefaultController<Uint8Array> | undefined;
  let sink: WritableStreamDefaultController | undefined;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    abortController.abort();
    source?.error(signal.reason);
    sink?.error(signal.reason);
    server.disconnect();
  };
  const stop = () => { void close().catch(() => {}); };
  window.addEventListener("pagehide", stop, { signal });
  signal.addEventListener("abort", stop, { once: true });
  device.addEventListener("gattserverdisconnected", stop, { signal });
  try {
    pending.add(server);
    const opening = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return server.connect();
    }).finally(() => {
      pending.delete(server);
      if (closed && server.connected) server.disconnect();
    });
    await bounded(opening, signal);
    signal.throwIfAborted();
    const service = await bounded(server.getPrimaryService(SERVICE), signal);
    signal.throwIfAborted();
    const channel = await bounded(service.getCharacteristic(RPC), signal);
    signal.throwIfAborted();
    await bounded(channel.stopNotifications(), signal);
    signal.throwIfAborted();
    await bounded(channel.startNotifications(), signal);
    signal.throwIfAborted();
    return {
      label: "BLE: LandsFall", abortController, close,
      readable: new ReadableStream<Uint8Array>({
        start(controller) {
          source = controller;
          channel.addEventListener("characteristicvaluechanged", () => {
            const value = channel.value;
            if (value?.byteLength && !closed) {
              controller.enqueue(new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice());
            }
          }, { signal });
        },
        cancel: close,
      }),
      writable: new WritableStream<Uint8Array>({
        start(controller) { sink = controller; },
        async write(chunk) {
          try {
            for (let offset = 0; offset < chunk.length; offset += 20) {
              signal.throwIfAborted();
              const part = chunk.slice(offset, offset + 20);
              await bounded(channel.properties.writeWithoutResponse
                ? channel.writeValueWithoutResponse(part)
                : channel.writeValueWithResponse(part), signal);
            }
          } catch (error) { stop(); throw error; }
        },
        abort: close, close,
      }),
    };
  } catch (error) {
    await close();
    if (error instanceof DOMException && error.name === "NotFoundError") {
      throw new Error("Studio の無線サービスを確認できません。");
    }
    throw error;
  }
}
