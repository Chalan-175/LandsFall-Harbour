import { useAutoApply, useSettingsEdit } from "./settingsEdits";
import ScrollRegion from "./ScrollRegion";
import TrackpadPresets from "./TrackpadPresets";
import { hasFeelConflict, reconcileFeelDraft } from "./trackpadRefresh";
import { sideStateLabel } from "./trackpadActivationProtocol";
import { useEffect, useRef, useState } from "react";
import { MetaError, NoResponseError } from "@zmkfirmware/zmk-studio-ts-client";
import { ErrorConditions } from "@zmkfirmware/zmk-studio-ts-client/meta";
import { decodeTrackpadReply, defaultTrackpadSettings, encodeTrackpadRequest,
  DEFAULT_SCROLL_START_TENTHS_MM, equalTrackpadSettings, TRACKPAD_API_VERSION, TRACKPAD_SCHEMA_VERSION, TRACKPAD_SUBSYSTEM,
  validateTrackpadSettings, trackpadProfileLabel } from "./trackpadSettingsProtocol";
import type { TrackpadCapabilities, TrackpadSettings, TrackpadSnapshot } from "./trackpadSettingsProtocol";
import { StudioRpcTimeoutError } from "./studioRpc";
import type { StudioRpcCall } from "./studioRpc";

type Props = { callRpc: StudioRpcCall | null; studioUnlocked: boolean | null; active?: boolean };
type ViewState = "disconnected" | "checking" | "unsupported" | "incompatible" | "ready" | "error";

function codeMessage(code: number, message: string): string {
  const description: Record<number, string> = {
    1: "Studio のロックを解除してから変更してください。",
    2: "設定が別の操作で更新されました。状態を再読み込みしてください。",
    3: "設定値または設定の組み合わせが無効です。値を確認してください。",
    4: "右側のトラックパッドに接続できません。接続と同期を確認してください。",
    5: "右側のドライバが実行中設定 API に対応していません。",
    6: "右側のドライバが設定を適用できませんでした。",
    7: "左右間通信が時間内に応答しませんでした。状態を再読み込みしてください。",
    8: "設定をキーボードに保存できませんでした。適用中の値は再確認してください。",
    9: "旧設定への復旧を確認できませんでした。同期状態を確認してください。",
    10: "この接続からは選択したプロファイルを操作できません。USBで接続してください。",
  };
  return message ? `${description[code] ?? "設定操作に失敗しました。"} (${message})` : description[code] ?? "設定操作に失敗しました。";
}

function rangeLabel(range: { min: number; max: number }): string {
  return `${range.min}〜${range.max}`;
}

export default function TrackpadSettingsPanel({ callRpc, studioUnlocked, active = true }: Props) {
  const [profileId, setProfileId] = useState(0);
  const [viewState, setViewState] = useState<ViewState>("disconnected");
  const [statusMessage, setStatusMessage] = useState("接続後に対応状況を確認します。");
  const [capabilities, setCapabilities] = useState<TrackpadCapabilities | null>(null);
  const [snapshot, setSnapshot] = useState<TrackpadSnapshot | null>(null);
  const [draft, setDraft] = useState<TrackpadSettings>(defaultTrackpadSettings);
  const [busy, setBusy] = useState<string | null>(null);
  const [operationMessage, setOperationMessage] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [reviewDraft, setReviewDraft] = useState(false);
  const [subsystemIndex, setSubsystemIndex] = useState<number | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const generation = useRef(0);
  const operationLock = useRef(false);

  const callTrackpad = async (connection: StudioRpcCall, subsystemIndex: number,
                              operation: "getCapabilities" | "getSettings" | "applyTemporary" | "save" | "restoreSaved" | "stopPreview",
                              settings?: TrackpadSettings, revision?: string) => {
    const response = await connection({ custom: { call: {
      subsystemIndex,
      payload: encodeTrackpadRequest(operation, settings, revision, profileId),
    } } }, 8000, `トラックパッド ${operation}`);
    const payload = response.custom?.call?.payload;
    if (!payload) throw new Error("トラックパッド設定 RPC の応答がありません。");
    const reply = decodeTrackpadReply(payload);
    const state = reply.kind === "snapshot" ? reply.snapshot : reply.kind === "error" ? reply.snapshot : null;
    if (state && state.profileId !== profileId) throw new Error("要求と異なる設定プロファイルが返りました。");
    return reply;
  };

  useEffect(() => { setProfileId(0); }, [callRpc]);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    operationLock.current = false;
    setCapabilities(null);
    setSnapshot(null);
    setSubsystemIndex(null);
    setDraft(defaultTrackpadSettings());
    setBusy(null);
    setOperationMessage(null);
    setNeedsRefresh(false);
    setReviewDraft(false);
    if (!callRpc) {
      setViewState("disconnected");
      setStatusMessage("接続後に対応状況を確認します。");
      return;
    }

    setViewState("checking");
    setStatusMessage("トラックパッド設定の対応状況を確認中…");
    void (async () => {
      try {
        const listing = await callRpc({ custom: { listCustomSubsystems: {} } }, 6000, "トラックパッド対応確認");
        if (generation.current !== currentGeneration) return;
        const subsystem = listing.custom?.listCustomSubsystems?.subsystems
          .find((item) => item.identifier === TRACKPAD_SUBSYSTEM);
        if (!subsystem) {
          setViewState("unsupported");
          setStatusMessage("このファームウェアは通常トラックパッド設定 RPC に対応していません。");
          return;
        }
        setSubsystemIndex(subsystem.index);
        const reply = await callTrackpad(callRpc, subsystem.index, "getCapabilities");
        if (generation.current !== currentGeneration) return;
        if (reply.kind !== "capabilities") throw new Error("能力情報ではない応答が返りました。");
        const caps = reply.capabilities;
        if (caps.apiVersion !== TRACKPAD_API_VERSION || caps.schemaVersion !== TRACKPAD_SCHEMA_VERSION || !caps.supportsSettings) {
          setViewState("incompatible");
          setStatusMessage(`対応版が一致しません (API ${caps.apiVersion} / schema ${caps.schemaVersion})。`);
          return;
        }
        setCapabilities(caps);
        setViewState("ready");
        setStatusMessage("接続先別のトラックパッド設定に対応しています。");
        const initial = await callTrackpad(callRpc, subsystem.index, "getSettings");
        if (generation.current !== currentGeneration) return;
        if (initial.kind === "snapshot") {
          setSnapshot(initial.snapshot);
          setDraft(initial.snapshot.applied);
          setStatusMessage("");
        } else if (initial.kind === "error") {
          if (initial.snapshot) {
            setSnapshot(initial.snapshot);
            setDraft(initial.snapshot.applied);
          } else {
            setViewState("error");
          }
          setStatusMessage(codeMessage(initial.code, initial.message));
        } else {
          throw new Error("設定状態ではない応答が返りました。");
        }
      } catch (cause) {
        if (generation.current !== currentGeneration) return;
        if (cause instanceof MetaError && cause.condition === ErrorConditions.UNLOCK_REQUIRED) {
          setViewState("error");
          setStatusMessage("Studio のロックを解除してからトラックパッド設定を読み込んでください。");
        } else if (cause instanceof NoResponseError) {
          setViewState("unsupported");
          setStatusMessage("このファームウェアはトラックパッド設定 RPC に対応していません。");
        } else if (cause instanceof MetaError && cause.condition === ErrorConditions.RPC_NOT_FOUND) {
          setViewState("unsupported");
          setStatusMessage("このファームウェアは Harbour のトラックパッド設定 RPC に対応していません。");
        } else {
          setViewState("error");
          setStatusMessage(cause instanceof Error ? cause.message : "トラックパッド設定を確認できませんでした。");
        }
      }
    })();
    return () => { generation.current += 1; };
  }, [callRpc, retryCount, profileId]);

  useEffect(() => {
    if (!callRpc || subsystemIndex === null || viewState !== "ready" || !snapshot || needsRefresh) return;
    const current = generation.current;
    const timer = setInterval(() => {
      if (operationLock.current) return;
      operationLock.current = true; setBusy("status");
      void callTrackpad(callRpc, subsystemIndex, "getSettings").then((reply) => {
        if (generation.current !== current) return;
        if (reply.kind !== "snapshot") throw new Error("状態を取得できませんでした。");
        if (hasFeelConflict(snapshot, reply.snapshot)) {
          setNeedsRefresh(true);
          setOperationMessage("キーボードの設定が変わりました。状態を再読み込みしてください。");
          return;
        }
        setSnapshot(reply.snapshot);
      }).catch(() => {
        if (generation.current === current) { setNeedsRefresh(true); setOperationMessage("状態の再確認に失敗しました。再読み込みしてください。"); }
      }).finally(() => {
        if (generation.current === current) { operationLock.current = false; setBusy(null); }
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [callRpc, subsystemIndex, viewState, snapshot?.revision, profileId, needsRefresh]);

  const runOperation = async (operation: "getSettings" | "applyTemporary" | "save" | "restoreSaved" | "stopPreview") => {
    if (!callRpc || subsystemIndex === null || capabilities === null || snapshot === null || operationLock.current) return false;
    const currentGeneration = generation.current;
    operationLock.current = true;
    setBusy(operation);
    setOperationMessage(null);
    try {
      const reply = await callTrackpad(callRpc, subsystemIndex, operation,
        operation === "applyTemporary" ? draft : undefined, snapshot.revision);
      if (generation.current !== currentGeneration) return false;
      if (reply.kind === "error") {
        if (reply.code === 2 || (reply.snapshot && hasFeelConflict(snapshot, reply.snapshot))) {
          setNeedsRefresh(true);
        } else if (reply.snapshot) {
          setSnapshot(reply.snapshot);
        }
        setOperationMessage(codeMessage(reply.code, reply.message));
        return false;
      }
      if (reply.kind !== "snapshot") {
        setOperationMessage("設定状態ではない応答が返りました。");
        return false;
      }
      setSnapshot(reply.snapshot);
      if (operation === "getSettings") {
        const refreshed = reconcileFeelDraft(draft, snapshot.applied, reply.snapshot.applied);
        setDraft(refreshed.draft);
        setReviewDraft(refreshed.review);
        setOperationMessage(refreshed.review ? null : "状態を再読み込みしました。");
      } else {
        setReviewDraft(false);
        setDraft(previous => operation === "applyTemporary" && previous !== draft ? previous : reply.snapshot.applied);
        setOperationMessage(operation === "applyTemporary" ? "USB 接続中に試せます。編集先を変える前に保存または破棄してください。"
          : operation === "save" ? `${trackpadProfileLabel(profileId)}用の設定をキーボードに保存しました。`
            : operation === "restoreSaved" ? "保存済みの設定に戻しました。" : "試用を終了し、USB用の設定に戻しました。");
      }
      setNeedsRefresh(false);
      setStatusMessage("");
      return true;
    } catch (cause) {
      if (generation.current !== currentGeneration) return false;
      if (cause instanceof MetaError && cause.condition === ErrorConditions.UNLOCK_REQUIRED) {
        setOperationMessage("Studio のロックを解除してから変更してください。");
      } else if (cause instanceof StudioRpcTimeoutError || cause instanceof NoResponseError) {
        setNeedsRefresh(true);
        setOperationMessage("応答を確認できませんでした。操作を繰り返す前に状態を再読み込みしてください。");
      } else {
        setOperationMessage(cause instanceof Error ? cause.message : "設定操作に失敗しました。");
      }
      return false;
    } finally {
      if (generation.current === currentGeneration) { operationLock.current = false; setBusy(null); }
    }
  };

  const localDirty = !!snapshot && !equalTrackpadSettings(draft, snapshot.applied);
  const validationMessage = capabilities ? validateTrackpadSettings(draft, capabilities) : null;
  const reviewing = reviewDraft && localDirty;
  useEffect(() => { if (!localDirty) setReviewDraft(false); }, [localDirty]);

  // Polling must not disable a focused native select or input: doing so closes
  // its menu or interrupts editing. RPC actions still wait for the poll to finish.
  const foregroundBusy = busy !== null && busy !== "status";
  const formWritable = !!callRpc && viewState === "ready" && !!capabilities && !!snapshot &&
    snapshot.commonReady && studioUnlocked === true && (!foregroundBusy || busy === "applyTemporary") && !needsRefresh;
  const deviceWritable = formWritable && !busy;
  const canApply = deviceWritable && localDirty && !validationMessage;
  const canSave = deviceWritable && !localDirty && snapshot?.temporary === true;
  const canRestore = !!snapshot && !busy && (snapshot.temporary ? deviceWritable : localDirty && !needsRefresh);
  const discard = async () => {
    if (!snapshot || operationLock.current || !canRestore) return false;
    if (snapshot.temporary) return runOperation("restoreSaved");
    setDraft(snapshot.applied);
    setOperationMessage("編集中の変更を破棄しました。");
    return true;
  };
  useAutoApply(draft, active && canApply && !reviewing, () => runOperation("applyTemporary"));
  useSettingsEdit("trackpad-feel", {
    label: `トラックパッドの操作感（${trackpadProfileLabel(profileId)}）`,
    dirty: localDirty || snapshot?.temporary === true || busy === "applyTemporary",
    canSave, canDiscard: canRestore, save: () => runOperation("save"), discard,
  });
  const controlsDisabled = !formWritable;
  const scrollStartTenthsMm = draft.scrollStartTenthsMm ?? DEFAULT_SCROLL_START_TENTHS_MM;
  const scrollStartLabel = (scrollStartTenthsMm / 10).toFixed(1) + " mm";
  const target = trackpadProfileLabel(profileId);
  const editState = needsRefresh ? "状態を再確認してください"
    : foregroundBusy ? busy === "save" ? "保存中…" : busy === "applyTemporary" ? "一時反映中…" : "更新中…"
    : validationMessage ? "入力内容を確認してください"
    : !snapshot?.commonReady ? "編集できません"
    : reviewing ? "編集内容の確認待ち"
    : localDirty ? "未反映の変更あり"
    : snapshot.temporary ? "一時反映済み・未保存" : "保存値と一致";

  const update = <K extends keyof TrackpadSettings>(key: K, value: TrackpadSettings[K]) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setOperationMessage(null);
  };

  const refreshAction = <button className={needsRefresh ? "secondary-button" : "text-button"} type="button"
    disabled={!callRpc || !!busy} onClick={() => void runOperation("getSettings")}>状態を再読み込み</button>;

  return (
    <section className="panel trackpad-settings-panel" aria-label="操作感">
      <ScrollRegion>
      {statusMessage && <p className={`settings-status ${viewState === "error" || viewState === "unsupported" || viewState === "incompatible" ? "settings-status-error" : ""}`} role="status">
        {statusMessage}
      </p>}
      {studioUnlocked === false && callRpc && <p className="notice" role="status">Studio がロック中のため、変更操作は利用できません。設定の読み出しは可能です。</p>}
      {studioUnlocked === null && callRpc && <p className="keymap-help">Studio のロック状態を確認できるまで変更操作を無効にしています。</p>}
      {snapshot && (
        <>
          <div className="profile-controls">
            <label>編集・保存する接続先
              <select aria-label="編集・保存する接続先" value={profileId}
                disabled={foregroundBusy || localDirty || snapshot.temporary || viewState !== "ready"}
                onChange={(event) => setProfileId(Number(event.target.value))}>
                {Array.from({ length: (capabilities?.bleProfileCount ?? 0) + 1 }, (_, id) =>
                  <option key={id} value={id}>{trackpadProfileLabel(id)}</option>)}
              </select>
            </label>
            <button type="button" className="secondary-button" disabled={!formWritable}
              onClick={() => { setDraft({ ...snapshot.runtimeSettings }); setOperationMessage("実際に適用中の値をフォームにコピーしました。"); }}>
              使用中の値をコピー
            </button>
            {snapshot.runtimeProfileId !== profileId && <button className="secondary-button" type="button"
              disabled={!deviceWritable || localDirty} onClick={() => void runOperation("applyTemporary")}>{target} 用を USB で試す</button>}
          </div>
          <p className="keymap-help">接続先を選ぶだけでは設定は変わりません。編集やコピーで USB 接続中に一時反映されます。</p>
          <div className="settings-device-state" aria-label="デバイス設定状態">
            {needsRefresh ? <span>使用中の設定を確認できません。状態を再読み込みしてください。</span> : <>
              <span><strong>使用中:</strong> {trackpadProfileLabel(snapshot.runtimeProfileId)} 用{snapshot.preview ? "（USB で試用中）" : ""}</span>
              <span><strong>感度:</strong> {snapshot.runtimeSettings.cursorSensitivityPercent}%</span>
              <span><strong>縦スクロール:</strong> {snapshot.runtimeSettings.invertY ? "反転" : "通常"}</span>
            </>}
            <span><strong>左:</strong> {sideStateLabel(needsRefresh ? null : snapshot.left)}</span>
            <span><strong>右:</strong> {sideStateLabel(needsRefresh ? null : snapshot.right)}</span>
            {!needsRefresh && refreshAction}
          </div>
          {!needsRefresh && snapshot.preview && <p className="notice">保存しても試用は続きます。USB 用の設定に戻すには「試用を終了」を押してください。</p>}
        </>
      )}
      <TrackpadPresets target={target} draft={draft}
        caps={snapshot?.profileId === profileId ? capabilities : null}
        pending={reviewing ? "先に編集値とキーボードの値のどちらを使うか選んでください。"
          : localDirty || snapshot?.temporary ? "現在の変更を保存または破棄してから一時反映できます。" : null}
        blocked={needsRefresh ? "状態を再読み込みしてから登録・反映してください。"
          : !active || !formWritable ? "操作感を編集できる状態で登録・反映できます。"
          : foregroundBusy ? "反映を確認しています…" : validationMessage}
        onApply={settings => {
          setDraft({ ...settings });
          setOperationMessage(null);
        }} />
      {snapshot && (
        <>
          <details className="settings-help">
            <summary>BT の番号と設定の使い分け</summary>
            <p>BT1 はキーボードのスロット 0、BT2 はスロット 1 です。未接続のスロットにも保存でき、再ペアリング後も設定を保持します。</p>
            <p>使用する左右と有効レイヤーは全接続先で共通です。操作感は接続先の OS 設定によっても変わります。</p>
          </details>
          {capabilities && <div className="trackpad-settings-grid">
            <fieldset disabled={controlsDisabled}>
              <legend>ポインター</legend>
              <label className="settings-range-control">
                <span>感度 <strong>{draft.cursorSensitivityPercent}%</strong></span>
                <input type="range" min={capabilities.cursorSensitivityPercent.min} max={capabilities.cursorSensitivityPercent.max}
                  aria-label="ポインターの感度" aria-valuetext={`${draft.cursorSensitivityPercent}%`}
                  step="1" value={Number.isNaN(draft.cursorSensitivityPercent) ? "" : draft.cursorSensitivityPercent}
                  onChange={(event) => update("cursorSensitivityPercent", event.target.valueAsNumber)} />
                <small>{rangeLabel(capabilities.cursorSensitivityPercent)}% · 100% がファームウェアの基準</small>
              </label>
              <label className="settings-check"><input type="checkbox" checked={draft.accelerationEnabled}
                onChange={(event) => update("accelerationEnabled", event.target.checked)} /> 加速を使う</label>
              <details className="settings-advanced">
                <summary>加速の詳細設定</summary>
              <label>加速開始の閾値 <span className="settings-value-unit">{rangeLabel(capabilities.accelerationThreshold)} · 10 ms 正規化速度</span>
                <input type="number" min={capabilities.accelerationThreshold.min} max={capabilities.accelerationThreshold.max}
                  value={Number.isNaN(draft.accelerationThreshold) ? "" : draft.accelerationThreshold} onChange={(event) => update("accelerationThreshold", event.target.valueAsNumber)} />
              </label>
              <label>加速の飽和点 <span className="settings-value-unit">{rangeLabel(capabilities.accelerationSaturation)} · 10 ms 正規化速度</span>
                <input type="number" min={capabilities.accelerationSaturation.min} max={capabilities.accelerationSaturation.max}
                  value={Number.isNaN(draft.accelerationSaturation) ? "" : draft.accelerationSaturation} onChange={(event) => update("accelerationSaturation", event.target.valueAsNumber)} />
              </label>
              <label className="settings-range-control">
                <span>加速時の最大倍率 <strong>{draft.accelerationMaxPercent / 100}倍</strong></span>
                <input type="range" min={capabilities.accelerationMaxPercent.min / 100} max={capabilities.accelerationMaxPercent.max / 100}
                  aria-label="加速時の最大倍率" aria-valuetext={`${draft.accelerationMaxPercent / 100}倍`}
                  step="0.5" value={draft.accelerationMaxPercent / 100}
                  onChange={(event) => update("accelerationMaxPercent", Math.round(Number(event.target.value) * 100))} />
                <small>{capabilities.accelerationMaxPercent.min / 100}〜{capabilities.accelerationMaxPercent.max / 100}倍</small>
              </label>
              </details>
            </fieldset>
            <fieldset disabled={controlsDisabled}>
              <legend>スクロール</legend>
              {capabilities.scrollStartTenthsMm && <label className="settings-range-control">
                <span>スクロール開始距離 <strong>{scrollStartLabel}</strong></span>
                <input type="range" min={capabilities.scrollStartTenthsMm.min}
                  max={capabilities.scrollStartTenthsMm.max} step={1}
                  value={scrollStartTenthsMm} aria-label="スクロール開始距離" aria-valuetext={scrollStartLabel}
                  onChange={event => update("scrollStartTenthsMm", event.currentTarget.valueAsNumber)} />
                <small>通常マウスの2本指スクロールで、入力を始めるまでの距離</small>
              </label>}
              <label className="settings-range-control">
                <span>基本速度 <strong>{draft.scrollSpeedPercent}%</strong></span>
                <input type="range" min={capabilities.scrollSpeedPercent.min} max={capabilities.scrollSpeedPercent.max}
                  aria-label="スクロールの基本速度" aria-valuetext={`${draft.scrollSpeedPercent}%`}
                  step="10" value={Number.isNaN(draft.scrollSpeedPercent) ? "" : draft.scrollSpeedPercent}
                  onChange={(event) => update("scrollSpeedPercent", event.target.valueAsNumber)} />
                <small>{rangeLabel(capabilities.scrollSpeedPercent)}% · 100% がファームウェアの基準</small>
              </label>
              <label className="settings-check"><input type="checkbox" checked={draft.invertY}
                onChange={(event) => update("invertY", event.target.checked)} /> 縦スクロールを反転</label>
              <label className="settings-check"><input type="checkbox" checked={draft.invertX}
                onChange={(event) => update("invertX", event.target.checked)} /> 横スクロールを反転</label>
              <label className="settings-check"><input type="checkbox" checked={draft.inertiaEnabled}
                onChange={(event) => update("inertiaEnabled", event.target.checked)} /> 慣性スクロールを使う</label>
              <details className="settings-advanced">
                <summary>慣性の詳細設定</summary>
              <label className="settings-range-control">
                <span>慣性の初速 <strong>{draft.inertiaInitialVelocityPercent / 100}倍</strong></span>
                <input type="range" min={capabilities.inertiaInitialVelocityPercent.min}
                  aria-label="慣性の初速" aria-valuetext={`${draft.inertiaInitialVelocityPercent / 100}倍`}
                  max={capabilities.inertiaInitialVelocityPercent.max} step="10"
                  disabled={capabilities.inertiaInitialVelocityPercent.max === 100}
                  value={Number.isNaN(draft.inertiaInitialVelocityPercent) ? "" : draft.inertiaInitialVelocityPercent}
                  onChange={(event) => update("inertiaInitialVelocityPercent", event.target.valueAsNumber)} />
                <small>{capabilities.inertiaInitialVelocityPercent.max === 100
                  ? "初速の調整には対応ファームウェアが必要です。"
                  : "1倍はフリックの平均速度。倍率を上げると、指を離した後に速く進みます。"}</small>
              </label>
              <label>慣性開始の閾値 <span className="settings-value-unit">{rangeLabel(capabilities.inertiaStartThreshold)} · センサー差分単位</span>
                <input type="number" min={capabilities.inertiaStartThreshold.min} max={capabilities.inertiaStartThreshold.max}
                  value={Number.isNaN(draft.inertiaStartThreshold) ? "" : draft.inertiaStartThreshold} onChange={(event) => update("inertiaStartThreshold", event.target.valueAsNumber)} />
              </label>
              <label className="settings-range-control">
                <span>慣性の減衰率 <strong>{draft.inertiaDecayPercent}%</strong></span>
                <input type="range" min={capabilities.inertiaDecayPercent.min} max={capabilities.inertiaDecayPercent.max}
                  aria-label="慣性の減衰率" aria-valuetext={`${draft.inertiaDecayPercent}%`}
                  step="1" value={Number.isNaN(draft.inertiaDecayPercent) ? "" : draft.inertiaDecayPercent}
                  onChange={(event) => update("inertiaDecayPercent", event.target.valueAsNumber)} />
                <small>{capabilities.driverInertiaTickMs} ms 後に残る速度の割合</small>
              </label>
              <label>慣性の最大持続時間 <span className="settings-value-unit">50〜{capabilities.inertiaMaxDurationMs.max} ms · 0 は上限なし</span>
                <input type="number" min="0" max={capabilities.inertiaMaxDurationMs.max}
                  value={Number.isNaN(draft.inertiaMaxDurationMs) ? "" : draft.inertiaMaxDurationMs} onChange={(event) => update("inertiaMaxDurationMs", event.target.valueAsNumber)} />
              </label>
              </details>
            </fieldset>
          </div>}
          <details className="settings-help">
            <summary>感度・速度・反転の基準</summary>
            <p>加速値と慣性開始閾値はセンサー処理内の単位です。ポインター感度とスクロール速度はファームウェアの基準倍率に追加されます。基準はカーソル 1/6・スクロール 1/2・横反転です。方向のチェックは基準方向に対する追加反転です。</p>
          </details>
        </>
      )}
      {(viewState === "unsupported" || viewState === "incompatible" || viewState === "error") && callRpc &&
        <button className="secondary-button" type="button" onClick={() => {
          setRetryCount((count) => count + 1);
        }}>対応状況を再確認</button>}
      </ScrollRegion>
      {snapshot && (
          <div className="settings-actions panel-actions">
            <span className="action-feedback" role="status">
              <strong className={validationMessage || needsRefresh ? "error-text" : localDirty || snapshot.temporary ? "pending-text" : undefined}>
                {target} 用 · {editState}
              </strong>
              {validationMessage ?? operationMessage ?? (needsRefresh || !snapshot.commonReady
                ? "左右のセンサーの状態を確認し、状態を再読み込みしてください。"
                : reviewing ? "編集中の値を残しました。一時反映するか、キーボードの値を選んでください。"
                : localDirty || snapshot.temporary ? "編集先を変える前に保存または破棄してください。" : null)}
            </span>
            {needsRefresh ? refreshAction : reviewing ? <>
              <button type="button" className="primary-button" disabled={!canApply}
                onClick={() => void runOperation("applyTemporary")}>編集値を一時反映</button>
              <button type="button" className="secondary-button" disabled={!!busy}
                onClick={() => { setDraft(snapshot.applied); setOperationMessage("キーボードの値に戻しました。"); }}>
                キーボードの値を使う
              </button>
            </> : <>
              <button className="primary-button" type="button" disabled={!canSave}
                onClick={() => void runOperation("save")}>{target} 用に保存</button>
              <button className="secondary-button" type="button" disabled={!canRestore}
                onClick={() => void discard()}>破棄</button>
              {snapshot.preview && <button className="secondary-button" type="button" disabled={!deviceWritable || localDirty}
                onClick={() => void runOperation("stopPreview")}>試用を終了</button>}
            </>}
          </div>
      )}
    </section>
  );
}
