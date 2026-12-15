import { useAutoApply, useSettingsEdit } from "./settingsEdits";
import ScrollRegion from "./ScrollRegion";
import { useEffect, useRef, useState } from "react";
import { MetaError } from "@zmkfirmware/zmk-studio-ts-client";
import { ErrorConditions } from "@zmkfirmware/zmk-studio-ts-client/meta";
import type { StudioRpcCall } from "./studioRpc";
import { ACTIVATION_SUBSYSTEM, decodeActivationReply, encodeActivationRequest,
  equalActivationPolicies, layerGuarded, readPeripheralConnection, setActivationLayer, setLayerGuard,
  validateActivationPolicy, sideStateLabel } from "./trackpadActivationProtocol";
import type { ActivationCapabilities, ActivationOperation, ActivationPolicy, ActivationSnapshot, PeripheralConnection } from "./trackpadActivationProtocol";

type Props = { callRpc: StudioRpcCall | null; studioUnlocked: boolean | null; active?: boolean;
  layers: { id: number; name: string }[] | null; onAppliedPolicyChange?: (policy: ActivationPolicy | null) => void;
  onPeripheralConnectionChange?: (status: PeripheralConnection) => void };
const errors: Record<number, string> = {
  1: "Studioのロックを解除してください。", 2: "設定が更新されました。状態を再読み込みしてください。",
  3: "指定したレイヤーまたは使用側が無効です。設定を再確認してください。",
  4: "選択した側のICを使用できません。状態を確認してください。", 8: "保存に失敗しました。保存済み設定は変更されていません。",
};

function checkSnapshot(snapshot: ActivationSnapshot, caps: ActivationCapabilities) {
  for (const policy of [snapshot.saved, snapshot.applied]) {
    const issue = validateActivationPolicy(policy, caps);
    if (issue) throw new Error(issue);
  }
}

export default function TrackpadActivationPanel({ callRpc, studioUnlocked, active = true, layers, onAppliedPolicyChange, onPeripheralConnectionChange }: Props) {
  const [caps, setCaps] = useState<ActivationCapabilities | null>(null);
  const [snapshot, setSnapshot] = useState<ActivationSnapshot | null>(null);
  const [draft, setDraft] = useState<ActivationPolicy | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [status, setStatus] = useState("接続後に使用設定を確認します。");
  const [busy, setBusy] = useState<ActivationOperation | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0), operationLock = useRef(false);

  useEffect(() => { onAppliedPolicyChange?.(snapshot?.applied ?? null); }, [snapshot, onAppliedPolicyChange]);

  async function request(connection: StudioRpcCall, subsystemIndex: number, operation: ActivationOperation,
    policy?: ActivationPolicy, revision?: string) {
    const response = await connection({ custom: { call: { subsystemIndex,
      payload: encodeActivationRequest(operation, policy, revision) } } }, 6000, `有効レイヤー ${operation}`);
    const payload = response.custom?.call?.payload;
    if (!payload) throw new Error("有効レイヤーRPCの応答がありません。");
    return decodeActivationReply(payload);
  }

  useEffect(() => {
    const current = ++generation.current;
    setCaps(null); setSnapshot(null); setDraft(null); setIndex(null); setNeedsRefresh(false);
    operationLock.current = false; setBusy(null);
    if (!callRpc) { setStatus("接続後に使用設定を確認します。"); return; }
    onPeripheralConnectionChange?.({ status: "checking" });
    setStatus("使用設定の対応状況を確認中…");
    void (async () => {
      try {
        const listing = await callRpc({ custom: { listCustomSubsystems: {} } }, 6000, "有効レイヤー対応確認");
        if (generation.current !== current) return;
        const subsystems = listing.custom?.listCustomSubsystems?.subsystems;
        if (!subsystems) throw new Error("有効レイヤーRPCの対応状況を取得できませんでした。");
        const subsystem = subsystems.find((item) => item.identifier === ACTIVATION_SUBSYSTEM);
        if (!subsystem) {
          onPeripheralConnectionChange?.({ status: "unsupported" });
          setStatus("このファームウェアは有効レイヤーの編集に未対応です。操作感の設定は別途利用できます。");
          return;
        }
        const reply = await request(callRpc, subsystem.index, "getCapabilities");
        if (generation.current !== current) return;
        if (reply.kind !== "capabilities" || ![2, 3].includes(reply.capabilities.apiVersion) || reply.capabilities.schemaVersion !== 2) {
          throw new Error("有効レイヤーRPCの対応版が一致しません。");
        }
        const initial = await request(callRpc, subsystem.index, "getSettings");
        if (generation.current !== current) return;
        if (initial.kind !== "snapshot") throw new Error("使用設定を取得できませんでした。");
        checkSnapshot(initial.snapshot, reply.capabilities);
        setCaps(reply.capabilities); setIndex(subsystem.index); setSnapshot(initial.snapshot); setDraft(initial.snapshot.applied);
        onPeripheralConnectionChange?.(readPeripheralConnection(reply.capabilities, initial.snapshot));
        setStatus("使用設定を読み込みました。");
      } catch (cause) {
        if (generation.current !== current) return;
        const unsupported = cause instanceof MetaError && cause.condition === ErrorConditions.RPC_NOT_FOUND;
        onPeripheralConnectionChange?.({ status: unsupported ? "unsupported" : "unavailable" });
        setStatus(unsupported ? "このファームウェアは有効レイヤーの編集に未対応です。" : cause instanceof Error ? cause.message : "設定を取得できませんでした。");
      }
    })();
    return () => { generation.current++; };
  }, [callRpc, retry, onPeripheralConnectionChange]);

  // Read back asynchronous command acceptance without replacing the local draft.
  useEffect(() => {
    if (!callRpc || index === null || !caps) return;
    const current = generation.current;
    const timer = setInterval(() => {
      if (operationLock.current) return;
      operationLock.current = true; setBusy("getSettings");
      void request(callRpc, index, "getSettings").then((reply) => {
        if (generation.current !== current) return;
        if (reply.kind === "snapshot") {
          checkSnapshot(reply.snapshot, caps);
          if (snapshot && snapshot.revision !== reply.snapshot.revision) setNeedsRefresh(true);
          setSnapshot(reply.snapshot);
          onPeripheralConnectionChange?.(readPeripheralConnection(caps, reply.snapshot));
        } else throw new Error("使用設定を再確認できませんでした。");
      }).catch(() => {
        if (generation.current === current) {
          if (caps.apiVersion === 3) onPeripheralConnectionChange?.({ status: "unavailable" });
          setNeedsRefresh(true); setStatus("状態の再確認に失敗しました。左右の反映状態は未確認です。");
        }
      }).finally(() => { if (generation.current === current) { operationLock.current = false; setBusy(null); } });
    }, 2000);
    return () => clearInterval(timer);
  }, [callRpc, index, caps, snapshot?.revision, onPeripheralConnectionChange]);

  async function run(operation: Exclude<ActivationOperation, "getCapabilities">) {
    if (!callRpc || index === null || !caps || !snapshot || !draft || operationLock.current) return false;
    const current = generation.current;
    operationLock.current = true; setBusy(operation);
    try {
      let currentCaps = caps;
      // Reload capabilities too, so changed layer availability cannot stay stale.
      if (operation === "getSettings") {
        const reply = await request(callRpc, index, "getCapabilities");
        if (generation.current !== current) return false;
        if (reply.kind !== "capabilities" || ![2, 3].includes(reply.capabilities.apiVersion) || reply.capabilities.schemaVersion !== 2) throw new Error("対応版を確認できませんでした。");
        currentCaps = reply.capabilities;
      }
      const reply = await request(callRpc, index, operation, operation === "applyTemporary" ? draft : undefined, snapshot.revision);
      if (generation.current !== current) return false;
      if (reply.kind === "error") {
        if (reply.snapshot) { checkSnapshot(reply.snapshot, currentCaps); setSnapshot(reply.snapshot); }
        if (reply.code === 2) setNeedsRefresh(true);
        setStatus(errors[reply.code] ?? "使用設定の操作に失敗しました。"); return false;
      }
      if (reply.kind !== "snapshot") throw new Error("設定状態ではない応答が返りました。");
      checkSnapshot(reply.snapshot, currentCaps);
      if ((operation === "applyTemporary" && !equalActivationPolicies(reply.snapshot.applied, draft)) ||
          (operation === "save" && (reply.snapshot.temporary || !equalActivationPolicies(reply.snapshot.saved, draft) ||
            !equalActivationPolicies(reply.snapshot.applied, draft))) ||
          (operation === "restoreSaved" && (reply.snapshot.temporary || !equalActivationPolicies(reply.snapshot.saved, reply.snapshot.applied)))) {
        throw new Error("指定した使用設定の反映を確認できませんでした。");
      }
      setCaps(currentCaps);
      setSnapshot(reply.snapshot);
      setDraft(previous => {
        if (operation === "applyTemporary" && previous !== draft) return previous;
        if (operation === "getSettings" && previous && !equalActivationPolicies(previous, snapshot.applied)) return { ...previous };
        return reply.snapshot.applied;
      });
      setNeedsRefresh(false);
      setStatus(operation === "save" ? "使用設定をキーボードに保存しました。左右の反映状態は別に確認できます。"
        : operation === "applyTemporary" ? "使用設定を一時適用しました。再起動すると保存値に戻ります。"
          : operation === "restoreSaved" ? "保存済みの有効レイヤーに戻しました。" : "状態を再読み込みしました。");
      return true;
    } catch (cause) {
      if (generation.current === current) {
        setNeedsRefresh(true); setStatus(`${cause instanceof Error ? cause.message : "応答を確認できませんでした。"} 状態を再読み込みしてください。`);
      }
      return false;
    } finally {
      if (generation.current === current) { operationLock.current = false; setBusy(null); }
    }
  }

  const dirty = !!snapshot && !!draft && !equalActivationPolicies(draft, snapshot.applied);
  const validation = caps && draft ? validateActivationPolicy(draft, caps) : null;
  const namedIds = new Set(layers?.map((layer) => layer.id) ?? []);
  const missingLayers = caps?.selectableLayerIds.some((id) => !namedIds.has(id)) ?? false;
  const writable = !!caps && !!snapshot && !!draft && layers !== null && !missingLayers && studioUnlocked === true && !busy && !needsRefresh;
  const canSave = writable && !validation && !dirty && snapshot?.temporary === true;
  const canDiscard = !!snapshot && !busy && (snapshot.temporary ? writable : dirty && !needsRefresh);
  const discard = async () => {
    if (!snapshot || operationLock.current || !canDiscard) return false;
    if (snapshot.temporary) return run("restoreSaved");
    setDraft(snapshot.applied);
    setStatus("編集中の変更を破棄しました。");
    return true;
  };
  const formWritable = writable || ((busy === "applyTemporary" || busy === "getSettings") && studioUnlocked === true && !needsRefresh && !missingLayers);
  useAutoApply(draft, active && writable && dirty && !validation, () => run("applyTemporary"));
  useSettingsEdit("trackpad-activation", {
    label: "トラックパッドの有効レイヤー", dirty: dirty || snapshot?.temporary === true,
    canSave, canDiscard, save: () => run("save"), discard,
  });
  const display = (policy: ActivationPolicy) => {
    const names = policy.layerIds.map(id => {
      const name = layers?.find(layer => layer.id === id)?.name || "名称未取得";
      return `${id} (${name})${layerGuarded(policy, id) ? "・打鍵ガードあり" : ""}`;
    });
    return `${["無効", "左", "右", "両方"][policy.sideMask]} / ${names.join("、") || "対象なし（常時無効）"}`;
  };

  return <section className="panel trackpad-activation-panel" aria-label="使用側・有効レイヤー">
    <ScrollRegion>
    <p className="keymap-help">トラックパッドを使う側とレイヤーは、すべての接続先で共通です。選んだレイヤーが1つでも有効なら使用できます。</p>
    <p className="settings-status" role="status">{status}</p>
    {snapshot && draft && caps && <>
      <div className="settings-device-state">
        <span><strong>保存済み:</strong> {display(snapshot.saved)}</span>
        <span><strong>適用中:</strong> {display(snapshot.applied)}</span>
        <span><strong>編集状態:</strong> {dirty ? "未適用の編集あり" : snapshot.temporary ? "一時適用中（未保存）" : "保存値を適用中"}</span>
        <span><strong>対象レイヤー:</strong> {snapshot.requestedEnabled ? "有効" : "無効"}</span>
        {caps.supportsTypingGuard && !needsRefresh && !!snapshot.typingGuardPhase &&
          <span className="activation-phase"><strong>打鍵ガード（取得時）:</strong> {snapshot.typingGuardPhase === 1
            ? "省電力モード（LP2）を要求中"
            : snapshot.typingGuardPhase === 2 ? "すべての指が離れたことを確認中" : "状態未確認"}</span>}
      </div>
      <fieldset className="settings-side-selector" disabled={!formWritable}>
        <legend>トラックパッドを使用する側</legend>
        {([0, 1] as const).map((side) => {
          const sensor = side === 0 ? snapshot.left : snapshot.right;
          const checked = !!(draft.sideMask & (1 << side));
          const required = !!((caps?.requiredSideMask ?? 0) & (1 << side));
          const available = sensor?.connected && sensor.lifecycle === 2;
          return <label className="settings-check" key={side}>
            <input type="checkbox" checked={checked} disabled={required || (!checked && !available)}
              onChange={(event) => setDraft({ ...draft, sideMask: event.target.checked
                ? draft.sideMask | (1 << side) : draft.sideMask & ~(1 << side) })} />
            {side === 0 ? "左" : "右"}{required ? "（セントラル・使用対象に固定）" : ""}：{sideStateLabel(needsRefresh ? null : sensor)}
          </label>;
        })}
        <p className="keymap-help">{caps?.apiVersion === 3 ? "セントラル側は使用対象に固定されています。反対側を選ぶと両側を使用できます。有効レイヤー外では入力を停止します。" : "両方を選ぶと両側を使用できます。両方解除すると常時Suspendです。"} 操作感は左右共通です。</p>
      </fieldset>
      <fieldset className="activation-layers" disabled={!formWritable}>
        <legend>有効レイヤー{caps.supportsTypingGuard && "と打鍵ガード"}</legend>
        {caps.supportsTypingGuard && <div className="activation-help">
          <p>文字入力と併用するレイヤーでは「打鍵ガード」をオンにできます。対象キーを押すとトラックパッドは省電力状態になり、操作を停止します。待ち時間が過ぎ、すべての指が離れると操作を再開できます。</p>
          <p>レイヤー0はベースが1でも有効です。複数の対象レイヤーが有効なときは、最上位の設定が優先されます。{draft.guardDelayMs === undefined && "ガード時間は「操作感」で接続先ごとに変更できます。"}</p>
        </div>}
        {layers?.map((layer) => {
          const protectedLayer = caps.protectedLayerIds.includes(layer.id);
          const selectable = caps.selectableLayerIds.includes(layer.id) && !protectedLayer;
          const enabled = draft.layerIds.includes(layer.id);
          const name = `${layer.id}: ${layer.name || `レイヤー ${layer.id}`}`;
          return <div key={layer.id} className="activation-row">
            <label className="settings-check">
              <input type="checkbox" disabled={!selectable} checked={enabled}
                onChange={event => setDraft(setActivationLayer(draft, layer.id, event.target.checked))} />
              {name}{protectedLayer ? "（このファームウェアでは選択不可）" : !selectable ? "（選択不可）" : ""}
            </label>
            {caps.supportsTypingGuard && selectable &&
              <label className="settings-check activation-guard">
                <input type="checkbox" disabled={!enabled} aria-label={`${name} の打鍵ガード`}
                  checked={layerGuarded(draft, layer.id)}
                  onChange={event => setDraft(setLayerGuard(draft, layer.id, event.target.checked))} />
                打鍵ガード
              </label>}
          </div>;
        })}
      </fieldset>
      {draft.guardDelayMs !== undefined && <fieldset disabled={!formWritable}>
        <legend>打鍵ガードの共通設定</legend>
        <p className="keymap-help">左右・全接続先・ガードが有効な全レイヤーに適用します。片側で最後の対象キーを離すと、その側の待ち時間が始まります。</p>
        <label>解除までの待ち時間　{(draft.guardDelayMs / 1000).toFixed(2)} 秒
          <input type="range" min={50} max={1000} step={50} value={draft.guardDelayMs}
            aria-label="解除までの待ち時間" aria-valuetext={draft.guardDelayMs / 1000 + "秒"}
            onChange={event => setDraft({ ...draft, guardDelayMs: event.target.valueAsNumber })} />
        </label>
        <label className="settings-check">
          <input type="checkbox" checked={draft.excludeThumbs}
            onChange={event => setDraft({ ...draft, excludeThumbs: event.target.checked })} />
          左右の親指キー（最下段の内側3キーずつ）を打鍵ガードから除外する
        </label>
      </fieldset>}
      {layers === null && <p className="notice">キーマップのレイヤー一覧を取得すると編集できます。</p>}
      {missingLayers && <p className="notice">レイヤー一覧と能力情報が一致しません。キーマップと使用設定を再読み込みしてください。</p>}
      {draft.layerIds.length === 0 && <p className="notice">全解除するとトラックパッドを常時無効にします。</p>}
      {validation && <p className="error" role="alert">{validation}</p>}

      <p className="keymap-help">選択した側は有効レイヤー外でLP2、未選択の側はSuspendになります。使用できない側の保存値も保持します。ブラウザを閉じても一時適用は維持されます。</p>
    </>}
    {callRpc && !snapshot && <button type="button" className="secondary-button" onClick={() => setRetry((value) => value + 1)}>有効レイヤーの対応を再確認</button>}
    <p className="keymap-help">初期設定は{caps?.apiVersion === 3 ? "セントラル側のみ" : "右側"}・レイヤー6です。保存済みのMac用キーマップでトラックパッドキーがレイヤー7を有効にする場合は、対象に7を追加するかキー割当を6へ変更してください。</p>
    </ScrollRegion>
    {snapshot && draft && caps && (
      <div className="settings-actions panel-actions">
        <button type="button" className="primary-button" disabled={!canSave} onClick={() => void run("save")}>保存</button>
        <button type="button" className="secondary-button" disabled={!canDiscard} onClick={() => void discard()}>破棄</button>
        <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void run("getSettings")}>使用設定の状態を再読み込み</button>
      </div>
    )}
  </section>;
}
