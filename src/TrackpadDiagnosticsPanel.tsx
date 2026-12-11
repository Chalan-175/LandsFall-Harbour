import ScrollRegion from "./ScrollRegion";
import { useEffect, useRef, useState } from "react";
import { MetaError, NoResponseError } from "@zmkfirmware/zmk-studio-ts-client";
import { ErrorConditions } from "@zmkfirmware/zmk-studio-ts-client/meta";
import { captureDiagnostics, formatDiagnosticCapture } from "./trackpadDiagnosticsCapture";
import type { DiagnosticCapture } from "./trackpadDiagnosticsCapture";
import {
  decodeDiagnosticsReply, encodeDiagnosticsRequest, TRACKPAD_DIAGNOSTICS_SUBSYSTEM,
} from "./trackpadDiagnosticsProtocol";
import type { DiagnosticSide } from "./trackpadDiagnosticsProtocol";
import { StudioRpcTimeoutError } from "./studioRpc";
import type { StudioRpcCall } from "./studioRpc";

type Props = { callRpc: StudioRpcCall | null };

async function callDiagnostics(
  callRpc: StudioRpcCall,
  subsystemIndex: number,
  operation: "getInfo" | "readPage",
  side?: DiagnosticSide,
  sessionId?: string,
  after?: number,
  through?: number,
) {
  const response = await callRpc({ custom: { call: {
    subsystemIndex,
    payload: encodeDiagnosticsRequest(operation, side, sessionId, after, through),
  } } }, 8000, `トラックパッド診断 ${operation}`);
  const payload = response.custom?.call?.payload;
  if (!payload) throw new Error("診断 RPC の応答がありません。");
  return decodeDiagnosticsReply(payload);
}

function saveCapture(capture: DiagnosticCapture): void {
  const blob = new Blob([formatDiagnosticCapture(capture)], { type: "application/x-ndjson;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `trackpad-diagnostics-${capture.capturedAt.replace(/[:.]/g, "-")}.jsonl`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function TrackpadDiagnosticsPanel({ callRpc }: Props) {
  const [subsystemIndex, setSubsystemIndex] = useState<number | null>(null);
  const [status, setStatus] = useState("接続後に診断 RPC の対応状況を確認します。");
  const [busy, setBusy] = useState(false);
  const [captureSummary, setCaptureSummary] = useState<string | null>(null);
  const generation = useRef(0);
  const currentCall = useRef(callRpc);
  currentCall.current = callRpc;

  useEffect(() => {
    const current = ++generation.current;
    setSubsystemIndex(null);
    if (!callRpc) {
      setStatus("接続後に診断 RPC の対応状況を確認します。");
      return () => { generation.current += 1; };
    }
    setCaptureSummary(null);
    setStatus("診断ログ RPC を確認中…");
    void (async () => {
      try {
        const listing = await callRpc({ custom: { listCustomSubsystems: {} } }, 6000, "診断機能の確認");
        if (generation.current !== current) return;
        const subsystem = listing.custom?.listCustomSubsystems?.subsystems
          .find((item) => item.identifier === TRACKPAD_DIAGNOSTICS_SUBSYSTEM);
        if (!subsystem) {
          setStatus("このファームウェアはRAM診断ログ RPC に対応していません。");
          return;
        }
        setSubsystemIndex(subsystem.index);
        setStatus("RAM診断ログを左右のMCUから取得できます。");
      } catch (cause) {
        if (generation.current !== current) return;
        setStatus(cause instanceof MetaError && cause.condition === ErrorConditions.RPC_NOT_FOUND
          ? "診断 RPC が見つかりません。ファームウェアの対応状況を確認してください。"
          : cause instanceof StudioRpcTimeoutError || cause instanceof NoResponseError
            ? "診断 RPC の応答がありません。接続を確認してください。"
            : cause instanceof Error ? cause.message : "診断機能を確認できませんでした。");
      }
    })();
    return () => { generation.current += 1; };
  }, [callRpc]);

  const download = async () => {
    if (!callRpc || subsystemIndex === null || busy) return;
    const current = generation.current;
    setBusy(true);
    setStatus("左右の起動セッション情報を読み込み中…");
    setCaptureSummary(null);
    try {
      const capture = await captureDiagnostics(
        (operation, side, sessionId, after, through) =>
          callDiagnostics(callRpc, subsystemIndex, operation, side, sessionId, after, through),
        () => generation.current === current,
        (side) => {
          if (generation.current === current) {
            setStatus(`${side === "left" ? "左側" : "右側"}のログを読み込み中…`);
          }
        },
      );
      // A timeout closes the Studio session, but the pages already received are
      // still useful. Download them even after the connection prop is cleared.
      saveCapture(capture);
      if (currentCall.current === callRpc || currentCall.current === null) {
        const sides = capture.sides.map((side) =>
          `${side.side === "left" ? "左側" : "右側"} ${side.records.length}件${side.truncated ? "（部分取得）" : ""}`);
        setCaptureSummary(`${sides.join("・")}を保存しました。`);
        setStatus("取得結果を保存しました。左右の時刻は独立しているため、ファイル内は側ごとの連番順です。");
      }
    } catch (cause) {
      // getInfo failed, so no side metadata exists from which to make a file.
      if (currentCall.current === callRpc || currentCall.current === null) {
        setStatus(cause instanceof StudioRpcTimeoutError || cause instanceof NoResponseError
          ? "起動セッション情報を取得できず、ファイルを作成できませんでした。"
          : cause instanceof Error ? cause.message : "診断ログを取得できませんでした。");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel trackpad-diagnostics-panel" aria-label="トラックパッド診断ログ">
      <ScrollRegion>
      <p>左右のMCUに保持された直近64件のRAM記録を読み出し、JSON Linesファイルとして保存します。ログは読み出しで消去されません。各側の再起動でその側のログは失われます。</p>
      <p className="diagnostics-status" role="status">{status}</p>
      <button className="primary-button" type="button" onClick={() => void download()}
        disabled={subsystemIndex === null || busy || !callRpc}>
        {busy ? "診断ログを取得中…" : "診断ログを取得して保存"}
      </button>
      {captureSummary && <p className="diagnostics-summary" role="status">{captureSummary}</p>}
      </ScrollRegion>
    </section>
  );
}
