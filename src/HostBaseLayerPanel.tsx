import { useSettingsEdit } from "./settingsEdits";
import { useEffect, useRef, useState } from "react";
import { MetaError, NoResponseError } from "@zmkfirmware/zmk-studio-ts-client";
import { ErrorConditions } from "@zmkfirmware/zmk-studio-ts-client/meta";
import { decodeHostBaseLayerReply, encodeHostBaseLayerRequest, HOST_BASE_LAYER_SUBSYSTEM } from "./hostBaseLayerProtocol";
import type { HostBaseLayerCapabilities, HostBaseLayerOperation, HostBaseLayerSnapshot } from "./hostBaseLayerProtocol";
import { trackpadProfileLabel } from "./trackpadSettingsProtocol";
import type { StudioRpcCall } from "./studioRpc";

type Props = { wirelessProfile?: number; callRpc: StudioRpcCall | null; studioUnlocked: boolean | null; layers: { id: number; name: string }[] | null };
const errors: Record<number, string> = {
  1: "Studioのロックを解除してから保存してください。",
  2: "設定または接続先が更新されました。状態を再読み込みしてください。",
  3: "接続先またはベースレイヤーを選び直してください。",
  6: "保存は完了しましたが、使用中レイヤーの切り替えに失敗しました。状態を再読み込みしてください。",
  8: "キーボードに保存できませんでした。保存値は変更されていません。",
  10: "この接続からは対象スロットを操作できません。USBで接続してください。",
};
export default function HostBaseLayerPanel({ wirelessProfile, callRpc, studioUnlocked, layers }: Props) {
  const [usbSelection, setProfileId] = useState(0), [draft, setDraft] = useState(0);
  const profileId = wirelessProfile ?? usbSelection;
  const [caps, setCaps] = useState<HostBaseLayerCapabilities | null>(null);
  const [state, setState] = useState<HostBaseLayerSnapshot | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false), [stale, setStale] = useState(false);
  const [status, setStatus] = useState("USB接続後に対応状況を確認します。");
  const [retry, setRetry] = useState(0);
  const generation = useRef(0), operation = useRef(false);
  const request = async (rpc: StudioRpcCall, subsystemIndex: number, op: HostBaseLayerOperation, revision?: string) => {
    const response = await rpc({ custom: { call: {
      subsystemIndex, payload: encodeHostBaseLayerRequest(op, profileId, op === "save" ? draft : undefined, revision),
    } } }, 6000, "接続先別ベースレイヤー設定");
    const payload = response.custom?.call?.payload;
    if (!payload) throw new Error("ベースレイヤー設定の応答がありません。");
    const reply = decodeHostBaseLayerReply(payload);
    const snapshot = reply.kind === "snapshot" ? reply.snapshot : reply.kind === "error" ? reply.snapshot : null;
    if (snapshot && (snapshot.profileId !== profileId || (wirelessProfile !== undefined && snapshot.runtimeProfileId !== profileId))) throw new Error("要求と異なる接続先の設定が返りました。");
    return reply;
  };
  useEffect(() => { setProfileId(0); }, [callRpc]);
  useEffect(() => {
    const current = ++generation.current;
    operation.current = false; setBusy(!!callRpc); setState(null); setCaps(null); setIndex(null); setDraft(0); setStale(false);
    if (!callRpc) { setStatus("USB接続後に対応状況を確認します。"); return; }
    setStatus("接続先別ベースレイヤー設定を読み込み中…");
    void (async () => {
      try {
        const listing = await callRpc({ custom: { listCustomSubsystems: {} } }, 6000, "ベースレイヤー対応確認");
        if (current !== generation.current) return;
        const subsystem = listing.custom?.listCustomSubsystems?.subsystems.find(item => item.identifier === HOST_BASE_LAYER_SUBSYSTEM);
        if (!subsystem) { setStatus("接続先別ベースレイヤー設定は未対応です。対応する左側ファームウェアへ更新してください。"); return; }
        const capabilities = await request(callRpc, subsystem.index, "getCapabilities");
        if (current !== generation.current) return;
        if (capabilities.kind !== "capabilities") throw new Error("能力情報を取得できませんでした。");
        if (wirelessProfile && wirelessProfile > capabilities.capabilities.bleProfileCount) throw new Error("利用できない BT スロットです。");
        setCaps(capabilities.capabilities); setIndex(subsystem.index);
        const reply = await request(callRpc, subsystem.index, "getSettings");
        if (current !== generation.current) return;
        if (reply.kind === "capabilities") throw new Error("設定状態ではない応答が返りました。");
        const snapshot = reply.kind === "snapshot" ? reply.snapshot : reply.kind === "error" ? reply.snapshot : null;
        if (snapshot) { setState(snapshot); setDraft(snapshot.savedBaseLayerId); }
        setStatus(reply.kind === "error" ? errors[reply.code] ?? "設定を取得できませんでした。" : `${trackpadProfileLabel(profileId)}の保存値を取得しました。`);
      } catch (cause) {
        if (current !== generation.current) return;
        setStatus(cause instanceof NoResponseError || (cause instanceof MetaError && cause.condition === ErrorConditions.RPC_NOT_FOUND)
          ? "このファームウェアは接続先別ベースレイヤー設定RPCに対応していません。"
          : cause instanceof Error ? cause.message : "設定を取得できませんでした。");
      } finally { if (current === generation.current) setBusy(false); }
    })();
    return () => { generation.current++; };
  }, [callRpc, profileId, retry]);
  const dirty = !!state && draft !== state.savedBaseLayerId;
  const writable = !!callRpc && !!state?.ready && !!caps && studioUnlocked === true && !busy && !stale;
  const save = async () => {
    if (!callRpc || index === null || !state || !writable || operation.current) return false;
    const current = generation.current;
    operation.current = true; setBusy(true);
    try {
      const reply = await request(callRpc, index, "save", state.revision);
      if (current !== generation.current) return false;
      const snapshot = reply.kind === "snapshot" ? reply.snapshot : reply.kind === "error" ? reply.snapshot : null;
      if (snapshot) setState(snapshot);
      if (reply.kind === "error") { setStale(true); setStatus(errors[reply.code] ?? "ベースレイヤーを保存できませんでした。"); return false; }
      if (reply.kind !== "snapshot") throw new Error("設定状態を取得できませんでした。");
      setDraft(reply.snapshot.savedBaseLayerId);
      setStatus(`${trackpadProfileLabel(profileId)}のベースレイヤー${reply.snapshot.savedBaseLayerId}を保存しました。${profileId === reply.snapshot.runtimeProfileId ? "使用中の接続先へ適用しました。" : "その接続先を使用すると自動で適用します。"}`);
      return true;
    } catch (cause) {
      if (current === generation.current) { setStale(true); setStatus(cause instanceof Error ? cause.message : "保存結果を確認できませんでした。状態を再読み込みしてください。"); }
      return false;
    } finally { if (current === generation.current) { operation.current = false; setBusy(false); } }
  };
  const discard = async () => {
    if (!state || busy || operation.current) return false;
    setDraft(state.savedBaseLayerId);
    setStatus("編集中の変更を破棄しました。");
    return true;
  };
  const canSave = writable && dirty && !!caps?.baseLayerIds.includes(draft);
  useSettingsEdit("host-base", {
    label: `接続先ごとのベースレイヤー（${trackpadProfileLabel(profileId)}）`,
    dirty, canSave, canDiscard: dirty && !busy, save, discard,
  });
  const layerLabel = (id: number) => {
    const name = layers?.find(layer => layer.id === id)?.name;
    return `レイヤー${id}${name ? ` · ${name}` : ""}`;
  };
  return <section className="host-base-layer-panel" aria-label="接続先ごとのベースレイヤー">
    <p className="keymap-help">既定はレイヤー0です。キーマップは全接続先で共有し、使用開始時のベースを0・1から指定します。トラックパッドの操作感とは別に保存します。</p>
    <p role="status" className="settings-status">{status}</p>
    {caps && state && <>
      <div className="profile-controls">
        {wirelessProfile ? <span>設定する接続先: {trackpadProfileLabel(profileId)}</span> : <label>設定する接続先<select aria-label="ベースレイヤーの設定先" value={profileId} disabled={busy || dirty}
          onChange={event => setProfileId(Number(event.target.value))}>
          {Array.from({ length: caps.bleProfileCount + 1 }, (_, id) => <option key={id} value={id}>{trackpadProfileLabel(id)}</option>)}
        </select></label>}
        <label>ベースレイヤー<select aria-label="接続先のベースレイヤー" value={draft} disabled={!writable}
          onChange={event => setDraft(Number(event.target.value))}>
          {!caps.baseLayerIds.includes(draft) && <option value={draft}>{layerLabel(draft)}（現在利用不可）</option>}
          {caps.baseLayerIds.map(id => <option key={id} value={id}>{layerLabel(id)}</option>)}
        </select></label>
        <button type="button" className="primary-button" disabled={!canSave} onClick={() => void save()}>保存</button>
        <button type="button" className="secondary-button" disabled={!dirty || busy} onClick={() => void discard()}>破棄</button>
      </div>
      <p className="keymap-help">保存値: {layerLabel(state.savedBaseLayerId)} · 取得時の使用先: {trackpadProfileLabel(state.runtimeProfileId)} · 有効なベース: {layerLabel(state.actualBaseLayerId)}</p>
      {!state.savedLayerAvailable && <p className="notice">保存済みレイヤーを利用できないため、使用時はレイヤー0へ戻します。</p>}
      {!state.ready && <p className="notice">キーボードの設定初期化が完了していません。しばらくしてから再読み込みしてください。</p>}
      {state.applyError !== 0 && <p className="error" role="alert">ベースレイヤーの適用に失敗しています（{state.applyError}）。</p>}
      {dirty && <p className="notice">未保存の変更があります。保存または破棄してから接続先を切り替えてください。ベースレイヤーは保存時に反映します。</p>}
      {studioUnlocked !== true && <p className="keymap-help">保存にはStudioのロック解除が必要です。</p>}
    </>}
    {callRpc && <button type="button" className="secondary-button" disabled={busy || (dirty && !stale)} onClick={() => setRetry(value => value + 1)}>ベースレイヤー設定を再読み込み</button>}
  </section>;
}
