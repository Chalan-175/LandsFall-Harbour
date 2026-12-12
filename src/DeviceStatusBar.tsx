import { useEffect, useState } from "react";
import type { StudioRpcCall } from "./studioRpc";
import { decodeTrackpadReply, encodeTrackpadRequest, TRACKPAD_SUBSYSTEM } from "./trackpadSettingsProtocol";
import type { BatteryState, DeviceStatus } from "./trackpadSettingsProtocol";

const STALE_MS = 180000;
const EBUSY = -16;

function batteryText(value: BatteryState | null): string {
  if (!value || !value.known || value.ageMs > STALE_MS) return "—";
  if (!value.valid) return value.result === EBUSY ? "測定待ち" : "測定不可";
  return `${value.percent}%${value.usbPowered ? "（USB給電中）" : ""}`;
}

function low(value: BatteryState | null): boolean {
  return !!value && value.known && value.valid && !value.usbPowered && value.ageMs <= STALE_MS && value.percent <= 20;
}

/** Firmware build and battery levels, for firmware that reports its status. */
export default function DeviceStatusBar({ callRpc }: { callRpc: StudioRpcCall | null }) {
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  useEffect(() => {
    setStatus(null);
    if (!callRpc) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let index: number | null = null;
    let busy = false;
    const call = async (operation: "getCapabilities" | "getStatus", subsystemIndex: number) => {
      const response = await callRpc({ custom: { call: { subsystemIndex, payload: encodeTrackpadRequest(operation) } } },
        6000, operation === "getStatus" ? "状態の取得" : "状態の対応確認");
      const payload = response.custom?.call?.payload;
      if (!payload) throw new Error("トラックパッド RPC の応答がありません。");
      return decodeTrackpadReply(payload);
    };
    const ask = async () => {
      if (!live || busy) return;
      busy = true;
      try {
        if (index === null) {
          const list = await callRpc({ custom: { listCustomSubsystems: {} } }, 6000, "状態の対応確認");
          const found = list.custom?.listCustomSubsystems?.subsystems.find((s) => s.identifier === TRACKPAD_SUBSYSTEM);
          if (!found) { live = false; return; }
          let supported = false;
          try {
            const reply = await call("getCapabilities", found.index);
            supported = reply.kind === "capabilities" && reply.capabilities.supportsStatus;
          } catch {
            // An incompatible protocol version: no status either.
          }
          if (!supported) { live = false; return; }
          index = found.index;
        }
        const reply = await call("getStatus", index);
        if (!live) return;
        if (reply.kind !== "status") { live = false; return; }
        setStatus(reply.status);
      } catch {
        // Busy or disconnected: keep the last status and try again later.
      } finally {
        busy = false;
      }
    };
    // Each request starts a measurement and returns the previous one, so the
    // first answers come in quick succession; afterwards once a minute.
    let count = 0;
    const loop = () => {
      if (!live) return;
      void ask().finally(() => { if (live) timer = setTimeout(loop, ++count < 3 ? 1500 : 60000); });
    };
    loop();
    return () => { live = false; clearTimeout(timer); };
  }, [callRpc]);
  if (!status) return null;
  const sides = status.centralSide === "left"
    ? [status.centralBattery, status.peripheralBattery]
    : [status.peripheralBattery, status.centralBattery];
  const known = /^[0-9a-f]{7,}$/.test(status.firmwareCommit);
  const lowSides = sides.map(low);
  return (
    <>
      <p className="keymap-help device-status" role="status">
        ファームウェア {known ? status.firmwareCommit.slice(0, 7) : "版不明"}{status.firmwareModified ? "（開発ビルド）" : ""}
        {" ／ "}電池 左 {batteryText(sides[0])}・右 {batteryText(sides[1])}
      </p>
      {(lowSides[0] || lowSides[1]) && <p className="notice" role="status">
        {lowSides[0] && lowSides[1] ? "左右" : lowSides[0] ? "左" : "右"}の電池残量が少なくなっています。CR2032 を 2 個とも交換してください。
      </p>}
    </>
  );
}
