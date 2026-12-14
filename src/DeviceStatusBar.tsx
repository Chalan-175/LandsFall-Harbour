import { useEffect, useRef, useState } from "react";
import { createStatusReader } from "./deviceStatus";
import type { DeviceStatusView } from "./deviceStatus";
import type { StudioRpcCall } from "./studioRpc";

export default function DeviceStatusBar({ callRpc }: { callRpc: StudioRpcCall | null }) {
  const [view, setView] = useState<DeviceStatusView>(null);
  const reader = useRef<ReturnType<typeof createStatusReader> | null>(null);
  useEffect(() => {
    setView(null);
    if (!callRpc) return;
    const session = createStatusReader(callRpc, setView);
    reader.current = session;
    const cancelIfHidden = () => { if (document.hidden) session.cancel(); };
    document.addEventListener("visibilitychange", cancelIfHidden);
    // A StrictMode probe may unmount before the connection is used.
    queueMicrotask(() => {
      if (document.hidden) {
        if (reader.current === session) setView({ state: "cancelled" });
      } else void session.refresh();
    });
    return () => {
      reader.current = null;
      document.removeEventListener("visibilitychange", cancelIfHidden);
      session.close();
    };
  }, [callRpc]);

  if (!callRpc || !view) return null;
  const low = view.state === "ready" && (view.left.low || view.right.low)
    ? view.left.low && view.right.low ? "左右" : view.left.low ? "左" : "右"
    : null;
  return (
    <>
      <div className="device-status">
        <p className="keymap-help" role="status">
          {view.state === "ready" ? <>
            <span>ファームウェア {view.firmware}</span>
            <span>電池 左 {view.left.text}・右 {view.right.text}</span>
          </> : view.state === "measuring" ? "電池残量を測定しています…"
            : view.state === "cancelled" ? "電池残量の測定を中断しました。" : "電池残量を取得できませんでした。"}
        </p>
        <button className="secondary-button" type="button" disabled={view.state === "measuring"}
          onClick={() => void reader.current?.refresh()}>電池を更新</button>
      </div>
      {low && <p className="notice" role="status">
        {low}の電池残量が少なくなっています。CR2032 を 2 個とも交換してください。
      </p>}
    </>
  );
}
