import { useRef, useState } from "react";
import { create_rpc_connection } from "@zmkfirmware/zmk-studio-ts-client";
import { createStudioRpcCall, StudioRpcTimeoutError } from "./studioRpc";
import { readWirelessPreview } from "./wirelessProfile";
import type { WirelessPreview } from "./wirelessProfile";
import { connectWireless, wirelessAvailable, WIRELESS_NO_REPLY } from "./wirelessTransport";

async function inspect(): Promise<WirelessPreview> {
  const transport = await connectWireless();
  const controller = new AbortController();
  try {
    const rpc = create_rpc_connection(transport, { signal: controller.signal });
    const queue = createStudioRpcCall(rpc, () => controller.abort());
    try {
      return await readWirelessPreview(queue.call);
    } finally {
      queue.close();
    }
  } finally {
    controller.abort();
    await transport.close();
  }
}

export default function WirelessConnect() {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WirelessPreview>();
  const [error, setError] = useState<string>();
  const run = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(await inspect());
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotFoundError") return;
      setError(e instanceof StudioRpcTimeoutError ? WIRELESS_NO_REPLY :
        e instanceof Error ? e.message : "無線での読み取りに失敗しました。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <main className="panel">
      <h1>無線接続の検証（開発用・読み取り専用）</h1>
      <p className="notice" role="note">応答の途中で通信が切れると、USB 接続でもキーボードの再起動が必要になる場合があります。
        テスト機だけで確認し、終了するまでページを閉じないでください。</p>
      <p>事前にペアリングし、キーボードの出力をこの端末の BT スロットに切り替え、Studio のロックを解除してください。
        設定は変更せず、読み取り後に自動で切断します。</p>
      {wirelessAvailable() ? <button className="secondary-button connect-button" type="button" disabled={busy}
        onClick={() => void run()}>{busy ? "読み取り中…" : "無線で接続して確認"}</button> :
        <p role="status">このブラウザでは無線接続を利用できません。</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {result && <p role="status">読み取り完了（切断済み）：BT{result.slot}、保存済みベースレイヤー {result.baseLayer}、
        カーソル感度 {result.cursor}%、スクロール速度 {result.scroll}%</p>}
    </main>
  );
}
