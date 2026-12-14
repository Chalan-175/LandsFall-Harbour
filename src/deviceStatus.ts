import type { StudioRpcCall } from "./studioRpc";
import { decodeTrackpadReply, encodeTrackpadRequest, TRACKPAD_SUBSYSTEM } from "./trackpadSettingsProtocol.ts";
import type { BatteryState, DeviceStatus } from "./trackpadSettingsProtocol.ts";

const READ_DELAY_MS = 1200;
const MIN_MEASUREMENT_INTERVAL_MS = 2000;
const MAX_MEASUREMENT_WINDOW_MS = 5000;
const STALE_MS = 180000;
const EBUSY = -16;

function battery(value: BatteryState | null, elapsed: number, measurementWindow: number) {
  const unavailable = (text: string) => ({ text, low: false, expiresIn: Infinity });
  if (!value?.known) return unavailable("未取得");
  const expiresIn = STALE_MS - value.ageMs - elapsed;
  if (expiresIn <= 0) return unavailable("期限切れ");
  // A disconnected half can keep reporting its previous reading indefinitely.
  if (value.ageMs > measurementWindow) return unavailable("応答なし");
  if (!value.valid || value.result !== 0 || value.percent > 100) {
    return unavailable(value.result === EBUSY ? "指を離して再試行" : "測定不可");
  }
  return {
    text: `${value.percent}%${value.usbPowered ? "（USB給電中・推定）" : ""}`,
    low: !value.usbPowered && value.percent <= 20,
    expiresIn,
  };
}

type Battery = ReturnType<typeof battery>;
export type DeviceStatusView =
  | { state: "measuring" | "cancelled" | "failed" }
  | { state: "ready"; firmware: string; left: Battery; right: Battery }
  | null;

/** One reader per connection. Only refresh() sends RPCs; expiration is local. */
export function createStatusReader(callRpc: StudioRpcCall, publish: (view: DeviceStatusView) => void) {
  let index: number | undefined;
  let pending: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextMeasurement = 0;
  let closed = false;

  function show(status: DeviceStatus, receivedAt: number, measurementWindow: number) {
    const elapsed = Date.now() - receivedAt;
    const central = battery(status.centralBattery, elapsed, measurementWindow);
    const peripheral = battery(status.peripheralBattery, elapsed, measurementWindow);
    const [left, right] = status.centralSide === "left" ? [central, peripheral] : [peripheral, central];
    const commit = /^[0-9a-f]{7,}$/.test(status.firmwareCommit) ? status.firmwareCommit.slice(0, 7) : "版不明";
    publish({ state: "ready", firmware: commit + (status.firmwareModified ? "（開発ビルド）" : ""), left, right });
    const delay = Math.min(left.expiresIn, right.expiresIn);
    if (Number.isFinite(delay)) timer = setTimeout(() => show(status, receivedAt, measurementWindow), delay);
  }

  async function call(operation: "getCapabilities" | "getStatus", subsystemIndex: number) {
    const response = await callRpc({ custom: { call: { subsystemIndex, payload: encodeTrackpadRequest(operation) } } },
      6000, operation === "getStatus" ? "状態の取得" : "状態の対応確認");
    const payload = response.custom?.call?.payload;
    if (!payload) throw new Error("トラックパッド RPC の応答がありません。");
    return decodeTrackpadReply(payload);
  }

  function wait(ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }

  async function refresh() {
    if (closed || pending) return;
    clearTimeout(timer);
    pending = new AbortController();
    const { signal } = pending;
    try {
      if (index === undefined) {
        const list = await callRpc({ custom: { listCustomSubsystems: {} } }, 6000, "状態の対応確認");
        if (signal.aborted) return;
        const found = list.custom?.listCustomSubsystems?.subsystems.find((s) => s.identifier === TRACKPAD_SUBSYSTEM);
        if (!found) { publish(null); return; }
        // Older APIs may fail to decode; they have no battery display.
        const caps = await call("getCapabilities", found.index).catch(() => null);
        if (signal.aborted) return;
        if (caps?.kind !== "capabilities" || !caps.capabilities.supportsStatus) { publish(null); return; }
        index = found.index;
      }
      publish({ state: "measuring" });
      const requested = Date.now();
      const cooldown = Math.min(nextMeasurement - requested, MIN_MEASUREMENT_INTERVAL_MS);
      if (cooldown > 0) await wait(cooldown, signal);
      if (signal.aborted) return;
      // The first response contains cached data. Read once more after the ADC
      // and split link have had time to report, before the 2 s rate limit.
      const started = Date.now();
      if (started - requested > MAX_MEASUREMENT_WINDOW_MS) { cancel(); return; }
      nextMeasurement = started + MIN_MEASUREMENT_INTERVAL_MS;
      const first = await call("getStatus", index);
      if (signal.aborted) return;
      if (first.kind !== "status") throw new Error("状態を取得できませんでした。");
      nextMeasurement = Date.now() + MIN_MEASUREMENT_INTERVAL_MS;
      if (first.status.centralBattery === null && first.status.peripheralBattery === null) {
        show(first.status, Date.now(), 0);
        return;
      }
      await wait(READ_DELAY_MS, signal);
      if (signal.aborted) return;
      // A suspended tab or sleeping computer must not resume a stale RPC burst.
      if (Date.now() - started > MAX_MEASUREMENT_WINDOW_MS) { cancel(); return; }
      const reply = await call("getStatus", index);
      if (signal.aborted) return;
      if (reply.kind !== "status") throw new Error("状態を取得できませんでした。");
      const receivedAt = Date.now();
      show(reply.status, receivedAt, receivedAt - started);
    } catch {
      if (!signal.aborted) publish({ state: "failed" });
    } finally {
      if (!signal.aborted) pending = null;
    }
  }

  function cancel() {
    if (!pending) return;
    clearTimeout(timer);
    pending.abort();
    pending = null;
    if (!closed) publish({ state: "cancelled" });
  }

  return {
    refresh,
    cancel,
    close() {
      closed = true;
      clearTimeout(timer);
      cancel();
    },
  };
}
