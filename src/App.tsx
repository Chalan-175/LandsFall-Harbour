import type { ActivationPolicy, PeripheralConnection } from "./trackpadActivationProtocol";
import GestureSettingsPanel from "./GestureSettingsPanel";
import type { PadView } from "./GestureRegionEditor";
import GestureSettingsActions from "./GestureSettingsActions";
import { hasExtendedGestureBindings, hasGestureBindings, landsfallPhysicalKeyCount, rotationGestureBindingCount, legacyTipTapBindingCount } from "./trackpadGestures";
import { createSettingsRegistry, SettingsEditsContext, SettingsTransitionContext, useAutoApply, useSettingsEdit, useSettingsLeave } from "./settingsEdits";
import MaterialIcon from "./MaterialIcon";
import HarbourNavigation from "./HarbourNavigation";
import ConnectionGate from "./ConnectionGate";
import StudioUnlockGuide from "./StudioUnlockGuide";
import WarningMessage from "./WarningMessage";
import { SetupTrackpad } from "./ChannelDiagnosticsPanel";
import { enabledSideHasAtiError } from "./atiPolicy";
import { useAtiDiagnostics } from "./useAtiDiagnostics";
import KeymapExplorer from "./KeymapExplorer";
import { physicalKeyCount } from "./assignmentSearch";
import type { BindingDraft } from "./assignmentSearch";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { sameBinding as equalBinding, validBinding } from "./playgroundBindings";
import { inactiveTrial, TemporaryPlayground } from "./playgroundTemporary";
import type { PlaygroundTemporary } from "./playgroundTemporary";
import { create_rpc_connection, MetaError, NoResponseError } from "@zmkfirmware/zmk-studio-ts-client";
import type { Notification, RpcConnection } from "@zmkfirmware/zmk-studio-ts-client";
import type { Keymap, PhysicalLayouts } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import { SetLayerBindingResponse, SetLayerPropsResponse } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import { ErrorConditions } from "@zmkfirmware/zmk-studio-ts-client/meta";
import { LockState } from "@zmkfirmware/zmk-studio-ts-client/core";
import { connectSerial } from "./serialTransport";
import BindingParameters from "./BindingParameters";
import { bindingLabel, describeBinding, parameters, accepts, defaultParameter } from "./keymapPresentation";
import ScrollRegion from "./ScrollRegion";
import type { GestureSnapshot } from "./gestureSettingsProtocol";
import { tipTapCanHold } from "./tipTapBindings";
import TrackpadSettingsPanel from "./TrackpadSettingsPanel";
import HostBaseLayerPanel from "./HostBaseLayerPanel";
import DeveloperPanel from "./DeveloperPanel";
import TrackpadActivationPanel from "./TrackpadActivationPanel";
import { useHarbourNavigation } from "./useHarbourNavigation";
import { destinationFor, finishTrialBeforeNavigation } from "./navigation";
import { decodeKeyTrialEvent, decodeKeyTrialReply, encodeHidSuppressionRequest, encodeKeyTrialRequest, HARBOUR_SUBSYSTEM,
  KEY_TRIAL_PROTOCOL_VERSION } from "./keyTrialProtocol";
import { createStudioRpcCall, StudioRpcTimeoutError } from "./studioRpc";
import type { StudioRpcCall } from "./studioRpc";

type Session = {
  playground?: TemporaryPlayground;
  close: () => Promise<void>;
  rpc: RpcConnection;
  call: StudioRpcCall;
  trialIndex: number | null;
  trialActive: boolean;
  trialSuppressed: boolean;
  trialOperation: boolean;
  suppressionRenewing: boolean;
  suppressionTimer: ReturnType<typeof setInterval> | null;
  suppressionLastAck: number;
  lastTrialSequence: number | null;
};

function PeripheralConnectionStatus({ connection, showDisconnected = true }: {
  connection: PeripheralConnection; showDisconnected?: boolean;
}) {
  const messages = {
    checking: "ペリフェラルの接続を確認しています。",
    connected: "ペリフェラルは接続されています。",
    unsupported: "このファームウェアはペリフェラルの接続状態の表示に対応していません。",
    unavailable: "ペリフェラルの接続状態を取得できませんでした。",
  };
  return <div role="status" aria-atomic="true">
    {connection.status === "disconnected" ? (showDisconnected && <WarningMessage>
      <strong>{connection.sideMask === 1 ? "左" : "右"}側（ペリフェラル）が未接続です。</strong>
      未接続側の電源と左右の接続を確認してください。接続中の側はそのまま確認できます。
    </WarningMessage>) : <p className="settings-status">{messages[connection.status]}</p>}
  </div>;
}
type KeymapState =
  | { status: "idle" | "loading" }
  | { status: "ready"; data: Keymap; physicalLayouts: PhysicalLayouts | null }
  | { status: "unavailable" | "error"; message: string };

type Binding = Keymap["layers"][number]["bindings"][number];

const PointerPlayground = lazy(() => import("./PointerPlayground"));
const RpcTimeoutError = StudioRpcTimeoutError;

const SUPPRESSION_RENEWAL_MS = 1000;
const SUPPRESSION_ACK_DEADLINE_MS = 2500;

function rpcUnavailable(cause: unknown): boolean {
  return cause instanceof NoResponseError ||
    (cause instanceof MetaError && cause.condition === ErrorConditions.RPC_NOT_FOUND);
}

function App() {
  const [settingsRegistry] = useState(createSettingsRegistry);
  return <SettingsEditsContext.Provider value={settingsRegistry}>
    <Harbour settingsRegistry={settingsRegistry} />
  </SettingsEditsContext.Provider>;
}

function Harbour({ settingsRegistry }: { settingsRegistry: ReturnType<typeof createSettingsRegistry> }) {
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);
  const [studioUnlocked, setStudioUnlocked] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keymap, setKeymap] = useState<KeymapState>({ status: "idle" });
  const [selectedLayer, setSelectedLayer] = useState(0);
  const [gestureLayerId, setGestureLayerId] = useState<number | null>(null);
  const [gestureSnapshot, setGestureSnapshot] = useState<GestureSnapshot | null>(null);
  const gestureSettingsSupported = gestureSnapshot !== null;
  const [gestureSide, setGestureSide] = useState<PadView["side"]>();
  const [gestureSettingsDirty, setGestureSettingsDirty] = useState(false);
  const [gesturePosition, setGesturePosition] = useState<number | null>(null);
  const [behaviorNames, setBehaviorNames] = useState<Record<number, string>>({});
  const [behaviorDetails, setBehaviorDetails] = useState<Record<number, GetBehaviorDetailsResponse>>({});
  const [behaviorIds, setBehaviorIds] = useState<number[]>([]);
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<BindingDraft[]>([]);
  const [nameDrafts, setNameDrafts] = useState<Record<number, string>>({});
  const [layerRename, setLayerRename] = useState<{ layerId: number; initialDraft?: string } | null>(null);
  const [applyFailed, setApplyFailed] = useState(false);
  const keymapOperation = useRef(false);
  const [unsaved, setUnsaved] = useState(false);
  const [unsavedKnown, setUnsavedKnown] = useState(false);
  const [previousLayerNames, setPreviousLayerNames] = useState<Record<number, string>>({});
  const [previousBindings, setPreviousBindings] = useState<Record<string, Binding>>({});
  const [keymapBusy, setKeymapBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editorMessage, setEditorMessage] = useState<string | null>(null);
  const [playgroundStatus, setPlaygroundStatus] = useState(inactiveTrial);
  const [trialStatus, setTrialStatus] = useState("接続後に対応状況を確認します。");
  const [trialReady, setTrialReady] = useState(false);
  const [trialSupportsSuppression, setTrialSupportsSuppression] = useState(false);
  const [trialSuppressesBehaviors, setTrialSuppressesBehaviors] = useState(false);
  const [trialSuppressed, setTrialSuppressed] = useState(false);
  const [trialBusy, setTrialBusy] = useState(false);
  const [trialPressed, setTrialPressed] = useState<number[]>([]);
  const [activationPolicy, setActivationPolicy] = useState<ActivationPolicy | null>(null);
  const [peripheralConnection, setPeripheralConnection] = useState<PeripheralConnection>({ status: "checking" });
  const padView: PadView = {
    side: gestureSide ?? (peripheralConnection.status === "disconnected" && peripheralConnection.sideMask === 1 ? "右" : "左"),
    select: setGestureSide,
  };
  const activationMask = activationPolicy?.sideMask ?? null;
  const peripheralTrackpadSelected = peripheralConnection.status === "disconnected" &&
    ((activationMask ?? 0) & peripheralConnection.sideMask) !== 0;
  const connection = useRef<Session | null>(null);
  const keymapLoading = useRef<Session | null>(null);
  const closingPromise = useRef<Promise<void> | null>(null);
  const idleWaiters = useRef<Array<() => void>>([]);
  const { modal, confirmLeave, cancelLeave, dialogOpen } = useSettingsLeave(settingsRegistry);
  const { route, narrow, menuOpen, setMenuOpen, navigating, navigate } = useHarbourNavigation(async () => {
    const trial = connection.current?.playground;
    if (trial?.active && !await trial.restore()) return false;
    if (!await confirmLeave("画面", destinationFor(route).edits)) return false;
    await finishTrialBeforeNavigation({
      isOperating: () => !!connection.current?.trialOperation,
      waitForIdle: () => new Promise<void>((resolve) => idleWaiters.current.push(resolve)),
      isActive: () => !!connection.current?.trialActive,
      stop: () => stopTrial(),
      waitForClose: async () => { if (closingPromise.current) await closingPromise.current; },
    });
  }, studioUnlocked === true);

  const disconnect = () => {
    cancelLeave();
    const session = connection.current;
    session?.playground?.close();
    if (session?.suppressionTimer) clearInterval(session.suppressionTimer);
    connection.current = null;
    idleWaiters.current.splice(0).forEach((resolve) => resolve());
    if (session) {
      setIsClosing(true);
      const pending = session.close().catch((cause: unknown) => {
        setCloseFailed(true);
        setError((previous) => `${previous ? `${previous} ` : ""}接続を終了できませんでした。${cause instanceof Error ? cause.message : "Chrome の Harbour タブを再読み込みしてください。"}`);
      }).finally(() => {
        setIsClosing(false);
        if (closingPromise.current === pending) closingPromise.current = null;
      });
      closingPromise.current = pending;
    }
    setStudioUnlocked(null);
    setMenuOpen(false);
    setKeymapBusy(false);
    setEditing(false);
    setDeviceName(null);
    setPeripheralConnection({ status: "checking" });
    setKeymap({ status: "idle" });
    setBehaviorNames({});
    setBehaviorDetails({});
    setBehaviorIds([]);
    setSelectedLayer(0);
    setGestureLayerId(null);
    setGesturePosition(null);
    setGestureSide(undefined);
    setSelectedPosition(null);
    setUnsaved(false);
    setUnsavedKnown(false);
    setPreviousBindings({});
    setPreviousLayerNames({});
    setDrafts([]);
    setNameDrafts({});
    setLayerRename(null);
    setApplyFailed(false);
    keymapOperation.current = false;
    setEditorMessage(null);
    setTrialReady(false);
    setTrialSupportsSuppression(false);
    setTrialSuppressesBehaviors(false);
    setTrialSuppressed(false);
    setTrialBusy(false);
    setTrialPressed([]);
    setTrialStatus("接続後に対応状況を確認します。");
  };

  const disconnectManually = async () => {
    const session = connection.current;
    if (session?.playground?.active && !await session.playground.restore()) return;
    if (!session || session.trialOperation || !await confirmLeave("接続") || connection.current !== session || session.trialOperation) return;
    let suppressionUnconfirmed = false;
    if (session) {
      session.trialOperation = true;
      setTrialBusy(true);
      clearSuppressionTimer(session);
      if (session.trialSuppressed) {
        try {
          const reply = await suppressionCall(session, false);
          suppressionUnconfirmed = reply.kind !== "state" || reply.hidSuppressed;
        } catch { suppressionUnconfirmed = true; }
      }
      if (session.trialActive) {
        try { await trialCall(session, false); } catch { /* Closing the port ends this session. */ }
      }
    }
    if (connection.current === session) {
      disconnect();
      if (suppressionUnconfirmed) setError("キー出力抑止の解除応答を確認できませんでした。ファームウェアのリース期限で自動復帰します。");
    }
    if (session) session.trialOperation = false;
    idleWaiters.current.splice(0).forEach((resolve) => resolve());
  };

  const clearSuppressionTimer = (session: Session) => {
    if (session.suppressionTimer) clearInterval(session.suppressionTimer);
    session.suppressionTimer = null;
  };

  const trialPayloadCall = async (session: Session, payload: Uint8Array) => {
    if (session.trialIndex === null) throw new Error("キー試験 RPC は利用できません。");
    const response = await session.call({ custom: { call: {
      subsystemIndex: session.trialIndex, payload,
    } } }, 5000, "キー試験 RPC");
    const replyPayload = response.custom?.call?.payload;
    if (!replyPayload) throw new Error("キー試験 RPC の応答がありません。");
    const reply = decodeKeyTrialReply(replyPayload);
    if (reply.kind === "error") throw new Error(reply.message);
    return reply;
  };

  const trialCall = (session: Session, enabled?: boolean) =>
    trialPayloadCall(session, encodeKeyTrialRequest(enabled));

  const suppressionCall = (session: Session, enabled: boolean) =>
    trialPayloadCall(session, encodeHidSuppressionRequest(enabled));

  const failTrialSession = (session: Session, message: string, suppressionMayBeActive: boolean) => {
    if (connection.current !== session) return;
    disconnect();
    setError(suppressionMayBeActive
      ? `${message} ファームウェアはリース期限でキー出力を自動復帰します。`
      : message);
  };

  const renewSuppression = async (session: Session) => {
    if (connection.current !== session || !session.trialSuppressed || session.trialOperation) return;
    if (Date.now() - session.suppressionLastAck >= SUPPRESSION_ACK_DEADLINE_MS) {
      failTrialSession(session, "キー出力抑止の更新確認が途切れたため、接続を解除しました。", true);
      return;
    }
    if (session.suppressionRenewing) return;
    session.suppressionRenewing = true;
    try {
      const reply = await suppressionCall(session, true);
      if (connection.current !== session || !session.trialSuppressed || session.trialOperation) return;
      if (reply.kind !== "state" || !reply.enabled || !reply.hidSuppressed || reply.leaseRemainingMs <= 0) {
        throw new Error("ファームウェアがキー出力抑止を確認できませんでした。");
      }
      if (Date.now() - session.suppressionLastAck >= SUPPRESSION_ACK_DEADLINE_MS) {
        throw new Error("リース更新の応答が安全な時間内に戻りませんでした。");
      }
      session.suppressionLastAck = Date.now();
    } catch {
      if (!session.trialOperation) failTrialSession(session, "キー出力抑止の更新に失敗したため、接続を解除しました。", true);
    } finally {
      session.suppressionRenewing = false;
    }
  };

  const startSuppressionTimer = (session: Session) => {
    clearSuppressionTimer(session);
    session.suppressionLastAck = Date.now();
    session.suppressionTimer = setInterval(() => void renewSuppression(session), SUPPRESSION_RENEWAL_MS);
  };

  const discoverTrial = async (session: Session) => {
    setTrialStatus("キー試験の対応状況を確認中…");
    try {
      const list = await session.call({ custom: { listCustomSubsystems: {} } }, 5000, "キー試験の対応確認");
      if (connection.current !== session) return;
      const subsystem = list.custom?.listCustomSubsystems?.subsystems.find((item) => item.identifier === HARBOUR_SUBSYSTEM);
      if (!subsystem) {
        setTrialStatus("このファームウェアは Harbour のキー試験通知に対応していません。");
        return;
      }
      session.trialIndex = subsystem.index;
      const reply = await trialCall(session);
      if (connection.current !== session) return;
      if (reply.kind !== "capabilities" || reply.version !== KEY_TRIAL_PROTOCOL_VERSION || reply.physicalPositions !== 50) {
        session.trialIndex = null;
        setTrialStatus("キー試験 RPC のバージョンまたは物理キー数が対応していません。");
        return;
      }
      setTrialReady(true);
      setTrialSupportsSuppression(reply.supportsHidSuppression);
      setTrialSuppressesBehaviors(reply.suppressesPhysicalKeyBehaviors);
      setTrialStatus(reply.supportsHidSuppression
        ? "確認を始めたら、左右のキーを1つずつ押してください。反応したキーにチェックが付きます。"
        : "このファームウェアはキー出力の抑止に対応していないため、確認を開始できません。");
    } catch (cause) {
      if (connection.current !== session) return;
      if (cause instanceof RpcTimeoutError) {
        disconnect();
        setError("キー試験 RPC の応答が途切れたため、接続を解除しました。");
        return;
      }
      session.trialIndex = null;
      setTrialStatus(cause instanceof MetaError && cause.condition === ErrorConditions.UNLOCK_REQUIRED
        ? "Studio のロックを解除すると対応状況を再確認します。"
        : rpcUnavailable(cause) ? "このファームウェアは Harbour のキー試験 RPC に対応していません。"
          : cause instanceof Error ? cause.message : "キー試験 RPC を確認できませんでした。");
    }
  };

  const startTrial = async () => {
    const session = connection.current;
    if (!session || route !== "#/setup/keys" || navigating || studioUnlocked !== true ||
        session.trialOperation || session.trialActive || !trialReady || !trialSupportsSuppression) return;
    session.trialOperation = true;
    setTrialBusy(true);
    setTrialStatus("キー出力を抑止する試験を開始中…");
    const suppressionMayBeActive = true;
    try {
      const reply = await trialCall(session, true);
      if (connection.current !== session) return;
      if (reply.kind !== "state" || !reply.enabled) throw new Error("キー試験の開始を確認できませんでした。");
      session.trialActive = true;
      session.lastTrialSequence = reply.sequence;
      setTrialPressed([]);
      {
        const suppression = await suppressionCall(session, true);
        if (connection.current !== session) return;
        if (suppression.kind !== "state" || !suppression.enabled || !suppression.hidSuppressed ||
          suppression.leaseRemainingMs <= 0) throw new Error("キー出力抑止の開始を確認できませんでした。");
        session.trialSuppressed = true;
        setTrialSuppressed(true);
        startSuppressionTimer(session);
      }
      setTrialStatus("確認中はパソコンにキーが入力されません。終了すると通常の入力に戻ります。");
    } catch (cause) {
      if (connection.current !== session) return;
      if (suppressionMayBeActive || cause instanceof RpcTimeoutError) {
        failTrialSession(session, cause instanceof Error ? `キー試験を開始できませんでした: ${cause.message}` : "キー試験を開始できませんでした。", suppressionMayBeActive);
      } else {
        session.trialActive = false;
        setTrialPressed([]);
        setTrialStatus(cause instanceof MetaError && cause.condition === ErrorConditions.UNLOCK_REQUIRED
          ? "Studio のロックを解除してください。"
          : cause instanceof Error ? cause.message : "キー試験を開始できませんでした。");
      }
    } finally {
      session.trialOperation = false;
      idleWaiters.current.splice(0).forEach((resolve) => resolve());
      if (connection.current === session) setTrialBusy(false);
    }
  };

  const stopTrial = async () => {
    const session = connection.current;
    if (!session || !session.trialActive || session.trialOperation) return;
    session.trialOperation = true;
    setTrialBusy(true);
    setTrialStatus("キー試験を終了中…");
    clearSuppressionTimer(session);
    try {
      if (session.trialSuppressed) {
        const suppression = await suppressionCall(session, false);
        if (connection.current !== session) return;
        if (suppression.kind !== "state" || suppression.hidSuppressed) throw new Error("キー出力抑止の解除を確認できませんでした。");
        session.trialSuppressed = false;
        setTrialSuppressed(false);
      }
      const reply = await trialCall(session, false);
      if (connection.current !== session) return;
      if (reply.kind !== "state" || reply.enabled || reply.hidSuppressed) throw new Error("キー試験の終了を確認できませんでした。");
      session.trialActive = false;
      session.lastTrialSequence = null;
      setTrialPressed([]);
      setTrialStatus("確認を終了しました。通常のキー入力に戻りました。");
    } catch (cause) {
      failTrialSession(session, cause instanceof Error ? `キー試験の終了を確認できませんでした: ${cause.message}` : "キー試験の終了を確認できませんでした。", session.trialSuppressed);
    } finally {
      session.trialOperation = false;
      idleWaiters.current.splice(0).forEach((resolve) => resolve());
      if (connection.current === session) setTrialBusy(false);
    }
  };

  const recoverFromTrialNotificationError = (session: Session, message: string) => {
    const suppressed = session.trialSuppressed;
    clearSuppressionTimer(session);
    session.trialActive = false;
    session.trialSuppressed = false;
    session.trialOperation = true;
    setTrialSuppressed(false);
    setTrialBusy(true);
    setTrialPressed([]);
    setTrialStatus(`${message} 試験の終了を確認中…`);
    void (async () => {
      if (suppressed) {
        const suppression = await suppressionCall(session, false);
        if (suppression.kind !== "state" || suppression.hidSuppressed) {
          throw new Error("キー出力抑止の解除応答が不正です。");
        }
      }
      const stopped = await trialCall(session, false);
      if (stopped.kind !== "state" || stopped.enabled || stopped.hidSuppressed) {
        throw new Error("キー試験の終了応答が不正です。");
      }
      if (connection.current === session) setTrialStatus(`${message} 試験を終了しました。`);
    })().catch(() => failTrialSession(session, `${message} 試験終了の確認に失敗しました。`, suppressed)).finally(() => {
      session.trialOperation = false;
      idleWaiters.current.splice(0).forEach((resolve) => resolve());
      if (connection.current === session) setTrialBusy(false);
    });
  };

  const receiveTrial = (session: Session, notification: Notification) => {
    if (connection.current !== session) return;
    if (notification.core?.lockStateChanged === LockState.ZMK_STUDIO_CORE_LOCK_STATE_LOCKED) {
      session.playground?.interrupt();
      cancelLeave();
      setError(null);
      setStudioUnlocked(false);
      setMenuOpen(false);
    } else if (notification.core?.lockStateChanged === LockState.ZMK_STUDIO_CORE_LOCK_STATE_UNLOCKED) {
      setError(null);
      setStudioUnlocked(true);
      if (session.trialIndex === null) void discoverTrial(session);
    }
    if (notification.core?.lockStateChanged === LockState.ZMK_STUDIO_CORE_LOCK_STATE_LOCKED && session.trialActive) {
      clearSuppressionTimer(session);
      session.trialActive = false;
      session.trialSuppressed = false;
      session.lastTrialSequence = null;
      setTrialSuppressed(false);
      setTrialPressed([]);
      setTrialStatus("Studio がロックされたためキー試験を終了しました。再開するにはロックを解除してください。");
      return;
    }
    const custom = notification.custom?.customNotification;
    if (!custom || session.trialIndex !== custom.subsystemIndex || !session.trialActive || connection.current !== session) return;
    try {
      const event = decodeKeyTrialEvent(custom.payload);
      if (session.lastTrialSequence !== null && event.sequence !== (session.lastTrialSequence + 1) >>> 0) {
        recoverFromTrialNotificationError(session, "通知が欠落したため押下表示を解除しました。");
        return;
      }
      session.lastTrialSequence = event.sequence;
      if (event.kind === "position" && event.position < 50 && event.pressed && session.trialSuppressed) {
        setTrialPressed((previous) => [...new Set([...previous, event.position])]);
      }
    } catch {
      recoverFromTrialNotificationError(session, "キー試験通知を読み取れず、押下表示を解除しました。");
    }
  };

  useEffect(() => {
    // Outside this window letter releases are no longer observable. Never
    // restore a gesture slot that might still be held on the keyboard.
    const interrupt = () => { connection.current?.playground?.interrupt(); };
    const protect = (event: BeforeUnloadEvent) => {
      if (!connection.current?.playground?.active) return;
      interrupt();
      event.preventDefault();
      event.returnValue = "";
    };
    const onPageHide = () => {
      const session = connection.current;
      if (!session) return;
      interrupt();
      clearSuppressionTimer(session);
      void Promise.resolve(session.playground?.restore()).finally(() => session.close()).catch(() => {
        // The page is unloading; the firmware lease covers suppressed keys.
      });
    };
    const onVisibilityChange = () => {
      if (document.hidden) interrupt();
      const session = connection.current;
      if (!document.hidden && session?.trialSuppressed &&
        Date.now() - session.suppressionLastAck >= SUPPRESSION_ACK_DEADLINE_MS) {
        failTrialSession(session, "画面が非表示の間にキー出力抑止の確認が途切れました。", true);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", interrupt);
    window.addEventListener("beforeunload", protect);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", interrupt);
      window.removeEventListener("beforeunload", protect);
      window.removeEventListener("pagehide", onPageHide);
    };
  });

  const loadKeymap = async (session: Session, preserveSelection = false) => {
    if (keymapLoading.current === session) return;
    keymapLoading.current = session;
    setUnsavedKnown(false);
    setKeymapBusy(true);
    setKeymap({ status: "loading" });
    try {
      const response = await session.call({ keymap: { getKeymap: true } }, 8000, "キーマップ取得");
      if (connection.current !== session) return;
      const data = response.keymap?.getKeymap;
      if (!data) {
        setKeymap({ status: "unavailable", message: "このファームウェアからキーマップを取得できません。" });
        return;
      }
      let physicalLayouts: PhysicalLayouts | null = null;
      try {
        const layoutResponse = await session.call({ keymap: { getPhysicalLayouts: true } }, 8000, "物理キー配置取得");
        physicalLayouts = layoutResponse.keymap?.getPhysicalLayouts ?? null;
      } catch (cause) {
        if (cause instanceof RpcTimeoutError && connection.current === session) {
          disconnect();
          setError("物理キー配置の取得中に応答が途切れたため、接続を解除しました。");
          return;
        }
        if (connection.current !== session) return;
        if (!rpcUnavailable(cause)) {
          setKeymap({ status: "error", message: cause instanceof Error ? cause.message : "物理配置を読み込めませんでした。" });
          return;
        }
      }
      if (connection.current !== session) return;
      setKeymap({ status: "ready", data, physicalLayouts });
      const targetLayer = preserveSelection ? Math.min(selectedLayer, data.layers.length - 1) : 0;
      setSelectedLayer(Math.max(0, targetLayer));
      const retainedBinding = preserveSelection && selectedPosition !== null
        ? data.layers[Math.max(0, targetLayer)]?.bindings[selectedPosition] : undefined;
      setSelectedPosition(retainedBinding ? selectedPosition : null);

      try {
        const changes = await session.call({ keymap: { checkUnsavedChanges: true } }, 8000, "未保存状態の確認");
        if (connection.current !== session) return;
        const deviceUnsaved = changes.keymap?.checkUnsavedChanges;
        await session.playground?.onLoad(data, deviceUnsaved);
        if (connection.current !== session) return;
        setUnsavedKnown(deviceUnsaved !== undefined);
        setUnsaved(deviceUnsaved ?? false);
        if (deviceUnsaved === false) {
          setPreviousBindings({});
          setPreviousLayerNames({});
        }
      } catch (cause) {
        if (cause instanceof RpcTimeoutError) throw cause;
        if (connection.current === session) await session.playground?.onLoad(data, undefined);
      }

      const ids = [...new Set(data.layers.flatMap((layer) => layer.bindings.map((binding) => binding.behaviorId)))];
      try {
        const list = await session.call({ behaviors: { listAllBehaviors: true } }, 8000, "動作一覧取得");
        if (connection.current !== session) return;
        const all = list.behaviors?.listAllBehaviors?.behaviors ?? [];
        setBehaviorIds([...new Set([...ids, ...all])]);
        ids.push(...all.filter(id => !ids.includes(id)));
      } catch (cause) {
        if (cause instanceof RpcTimeoutError) throw cause;
        setBehaviorIds(ids);
      }
      for (const behaviorId of ids) {
        if (behaviorDetails[behaviorId]) continue;
        try {
          const detail = await session.call({ behaviors: { getBehaviorDetails: { behaviorId } } }, 8000, "動作名取得");
          if (connection.current !== session) return;
          const name = detail.behaviors?.getBehaviorDetails?.displayName;
          if (name) {
            setBehaviorNames((previous) => ({ ...previous, [behaviorId]: name }));
            if (detail.behaviors?.getBehaviorDetails) {
              setBehaviorDetails((previous) => ({ ...previous, [behaviorId]: detail.behaviors!.getBehaviorDetails! }));
            }
          }
        } catch (cause) {
          if (cause instanceof RpcTimeoutError && connection.current === session) {
            disconnect();
            setError("動作名の取得中に応答が途切れたため、接続を解除しました。");
          }
          if (cause instanceof RpcTimeoutError) return;
        }
      }

    } catch (cause) {
      if (connection.current !== session) return;
      if (cause instanceof RpcTimeoutError) {
        disconnect();
        setError("キーマップの取得中に応答が途切れたため、接続を解除しました。");
      } else if (rpcUnavailable(cause)) {
        setKeymap({ status: "unavailable", message: "このファームウェアはキーマップ取得 RPC に対応していません。" });
      } else if (cause instanceof MetaError && cause.condition === ErrorConditions.UNLOCK_REQUIRED) {
        setKeymap({ status: "error", message: "キーマップを読むには Studio のロック解除が必要です。解除すると自動で読み込みます。" });
      } else {
        setKeymap({ status: "error", message: cause instanceof Error ? cause.message : "キーマップを取得できませんでした。" });
      }
    } finally {
      if (keymapLoading.current === session) keymapLoading.current = null;
      if (connection.current === session) setKeymapBusy(false);
    }
  };

  useEffect(() => {
    const session = connection.current;
    if (studioUnlocked && session && keymap.status !== "ready") void loadKeymap(session, true);
  }, [studioUnlocked]);

  const connect = async () => {
    if (isLoading || isClosing || closeFailed || connection.current) return;
    setError(null);
    setIsLoading(true);
    try {
      if (closingPromise.current) await closingPromise.current;
      const transport = await connectSerial();
      const controller = new AbortController();
      const rpc = create_rpc_connection(transport, { signal: controller.signal });
      const queued = createStudioRpcCall(rpc, (description) => {
        if (connection.current === session) {
          disconnect();
          setError(`${description}の応答が途切れたため、接続を解除しました。`);
        }
      });
      const session: Session = {
        close: async () => { queued.close(); controller.abort(); await transport.close(); },
        rpc,
        call: (request, timeout, description) => queued.call(request, timeout, description, () => {
          const keymap = request.keymap;
          if (keymap && !keymap.getKeymap && !keymap.getPhysicalLayouts && !keymap.checkUnsavedChanges &&
              !session.playground?.writable) throw new Error("試遊用の割り当てを保護しています。");
        }),
        trialIndex: null,
        trialActive: false,
        trialSuppressed: false,
        trialOperation: false,
        suppressionRenewing: false,
        suppressionTimer: null,
        suppressionLastAck: 0,
        lastTrialSequence: null,
      };
      connection.current = session;
      setStudioUnlocked(null);
      const response = await session.call({ core: { getDeviceInfo: true } }, 5000, "デバイス情報取得");
      if (connection.current !== session) return;
      const name = response.core?.getDeviceInfo?.name;
      if (!name) throw new Error("ZMK Studio のデバイス情報を取得できませんでした。");
      const serial = response.core!.getDeviceInfo!.serialNumber;
      session.playground = new TemporaryPlayground(queued.call, serial, status => {
        if (connection.current === session) setPlaygroundStatus(status);
      }, (data, dirty) => {
        if (connection.current !== session) return;
        setKeymap(previous => previous.status === "ready" ? { ...previous, data } : previous);
        setUnsavedKnown(true);
        setUnsaved(dirty);
        setPreviousBindings({});
        setPreviousLayerNames({});
        setEditorMessage(null);
      });
      await session.playground.recovery.open(serial);
      if (connection.current !== session) return;
      setPlaygroundStatus(session.playground.recovery.blocked
        ? { phase: "blocked", message: session.playground.recovery.reason ?? "復旧情報を確認してください。" } : inactiveTrial);
      setDeviceName(name);
      void session.call({ core: { getLockState: true } }, 5000, "Studio ロック状態取得")
        .then((lock) => {
          if (connection.current === session) {
            const state = lock.core?.getLockState;
            if (state !== LockState.ZMK_STUDIO_CORE_LOCK_STATE_UNLOCKED && state !== LockState.ZMK_STUDIO_CORE_LOCK_STATE_LOCKED) {
              setError("Studio のロック状態を読み取れません。キーボードでロックを解除するか、接続し直してください。");
            }
            setStudioUnlocked(state === LockState.ZMK_STUDIO_CORE_LOCK_STATE_UNLOCKED
              ? true : state === LockState.ZMK_STUDIO_CORE_LOCK_STATE_LOCKED ? false : null);
          }
        })
        .catch(() => {
          if (connection.current === session) {
            setStudioUnlocked(null);
            setError("Studio のロック状態を確認できませんでした。キーボードでロックを解除するか、接続し直してください。");
          }
        });
      const reader = rpc.notification_readable.getReader();
      void (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) receiveTrial(session, value);
          }
        } catch {
          // Closing the port also ends this stream.
        } finally {
          reader.releaseLock();
          if (connection.current === session) {
            const suppressionWasActive = session.trialSuppressed;
            disconnect();
            setError(suppressionWasActive
              ? "デバイスとの接続が切れました。キー出力抑止はファームウェアのリース期限で自動復帰します。"
              : "デバイスとの接続が切れました。");
          }
        }
      })();
      void discoverTrial(session);
    } catch (cause) {
      disconnect();
      if (cause instanceof DOMException && cause.name === "NotFoundError") return;
      if (cause instanceof DOMException && cause.name === "NetworkError") {
        setError("USB ポートを開けませんでした。ほかのタブやアプリでの接続を終了してから、もう一度接続してください。");
      } else if (cause instanceof DOMException && cause.name === "SecurityError") {
        setError("USB ポートへのアクセスが許可されていません。ブラウザのサイト設定でシリアルポートの権限を確認してください。");
      } else {
        setError(cause instanceof Error ? cause.message : "接続できませんでした。USB ケーブルと接続先を確認してください。");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const addKeymapLayer = async () => {
    const session = connection.current;
    if (!session?.playground?.writable || keymapOperation.current) return;
    keymapOperation.current = true;
    setEditing(true);
    setEditorMessage(null);
    try {
      const response = await session.call({ keymap: { addLayer: {} } }, 8000, "レイヤー追加");
      if (connection.current !== session) return;
      if (!response.keymap?.addLayer?.ok) {
        throw new Error(`レイヤーを追加できませんでした (${response.keymap?.addLayer?.err ?? "応答なし"})。`);
      }
      setUnsaved(true);
      setEditorMessage("レイヤーを追加しました。");
      await loadKeymap(session, true);
    } catch (cause) {
      if (connection.current !== session) return;
      if (cause instanceof RpcTimeoutError) {
        disconnect();
        setError("書き込みRPCの応答が途切れたため、接続を解除しました。");
      } else {
        setEditorMessage(cause instanceof MetaError && cause.condition === ErrorConditions.UNLOCK_REQUIRED
          ? "Studio のロックを解除してから変更してください。"
          : cause instanceof Error ? cause.message : "変更できませんでした。");
      }
    } finally {
      if (connection.current === session) { keymapOperation.current = false; setEditing(false); }
    }
  };

  const stageBinding = (layerId: number, keyPosition: number, original: Binding, binding: Binding) => {
    if (!connection.current?.playground?.writable) return;
    setEditorMessage(null);
    setApplyFailed(false);
    setDrafts(previous => {
      const others = previous.filter(draft => draft.layerId !== layerId || draft.keyPosition !== keyPosition);
      if (equalBinding(binding, original)) return others;
      return [...others, { layerId, keyPosition, binding }];
    });
  };

  const chooseBehavior = async (behaviorId: number, stage: (binding: Binding) => void) => {
    const session = connection.current;
    if (!session || keymap.status !== "ready") return;
    const layers = keymap.data.layers;
    let detail = behaviorDetails[behaviorId];
    if (!detail) {
      setEditing(true);
      try {
        const response = await session.call({ behaviors: { getBehaviorDetails: { behaviorId } } }, 8000, "動作詳細取得");
        if (connection.current !== session) return;
        const fetched = response.behaviors?.getBehaviorDetails;
        if (!fetched) throw new Error("動作の詳細を取得できません。");
        detail = fetched;
        setBehaviorDetails(previous => ({ ...previous, [behaviorId]: fetched }));
        setBehaviorNames(previous => ({ ...previous, [behaviorId]: fetched.displayName }));
      } catch (cause) {
        if (connection.current !== session) return;
        if (cause instanceof RpcTimeoutError) {
          disconnect();
          setError("動作の詳細取得中に応答が途切れたため、接続を解除しました。");
        } else {
          setEditorMessage("この動作の詳細を取得できません。選択をやり直してください。");
        }
        return;
      } finally {
        if (connection.current === session) setEditing(false);
      }
    }
    const param1 = defaultParameter(parameters(detail, "param1", 0), layers);
    const param2 = defaultParameter(parameters(detail, "param2", param1), layers);
    stage({ behaviorId, param1, param2 });
  };

  const applyKeymapEdits = async () => {
    const session = connection.current;
    if (!session?.playground?.writable || keymap.status !== "ready" || !canAutoApply || keymapOperation.current) return false;
    // Disabling the fieldset drops native focus during the automatic write.
    // Restore it only if the user hasn't moved to another control in the meantime.
    const focused = document.activeElement;
    keymapOperation.current = true;
    setEditing(true);
    setEditorMessage(null);
    let applied = 0;
    try {
      for (const draft of drafts) {
        if (!validBinding(draft.binding, behaviorDetails[draft.binding.behaviorId])) continue;
        const response = await session.call({ keymap: { setLayerBinding: draft } }, 8000, "キー割り当ての適用");
        if (connection.current !== session) return false;
        const result = response.keymap?.setLayerBinding;
        if (result !== SetLayerBindingResponse.SET_LAYER_BINDING_RESP_OK) {
          throw new Error(`割り当てを変更できませんでした (${result ?? "応答なし"})。`);
        }
        applied++;
        setUnsaved(true);
        setDrafts(previous => previous.filter(entry => entry !== draft));
        const original = keymap.data.layers.find(layer => layer.id === draft.layerId)?.bindings[draft.keyPosition];
        if (original) {
          const position = `${draft.layerId}:${draft.keyPosition}`;
          setPreviousBindings(previous => {
            const baseline = previous[position] ?? original;
            if (!equalBinding(baseline, draft.binding)) return { ...previous, [position]: baseline };
            const next = { ...previous };
            delete next[position];
            return next;
          });
        }
        setKeymap(previous => previous.status !== "ready" ? previous : {
          ...previous,
          data: { ...previous.data, layers: previous.data.layers.map(layer => layer.id !== draft.layerId ? layer : {
            ...layer,
            bindings: layer.bindings.map((binding, index) => index === draft.keyPosition ? draft.binding : binding),
          }) },
        });
      }
      for (const [id, draftName] of Object.entries(nameDrafts)) {
        const name = draftName.trim();
        if (!name) continue;
        const layerId = Number(id);
        const original = keymap.data.layers.find(layer => layer.id === layerId);
        const response = await session.call({ keymap: { setLayerProps: { layerId, name } } }, 8000, "レイヤー名の反映");
        if (connection.current !== session) return false;
        if (response.keymap?.setLayerProps !== SetLayerPropsResponse.SET_LAYER_PROPS_RESP_OK) {
          throw new Error("レイヤー名を変更できませんでした。");
        }
        applied++;
        setUnsaved(true);
        if (original) {
          setPreviousLayerNames(previous => {
            const baseline = previous[layerId] ?? original.name;
            if (name !== baseline) return { ...previous, [layerId]: baseline };
            const next = { ...previous };
            delete next[layerId];
            return next;
          });
        }
        setNameDrafts(previous => {
          const next = { ...previous };
          delete next[layerId];
          return next;
        });
        setKeymap(previous => previous.status !== "ready" ? previous : {
          ...previous,
          data: { ...previous.data, layers: previous.data.layers.map(layer => layer.id === layerId ? { ...layer, name } : layer) },
        });
      }
      setEditorMessage(null);
      return true;
    } catch (cause) {
      if (connection.current !== session) return false;
      const progress = `${pendingCount} 件中 ${applied} 件の適用を確認しました。`;
      if (cause instanceof RpcTimeoutError) {
        disconnect();
        setError(`${progress}応答が途切れたため接続を解除しました。再接続してキーマップを確認してください。`);
      } else {
        const message = cause instanceof MetaError && cause.condition === ErrorConditions.UNLOCK_REQUIRED
          ? "Studio のロックを解除して再度適用してください。"
          : cause instanceof Error ? cause.message : "変更できませんでした。";
        setApplyFailed(true);
        setEditorMessage(progress + message + " 編集内容を保持しました。値を見直してください。");
      }
      return false;
    } finally {
      if (connection.current === session) {
        keymapOperation.current = false;
        setEditing(false);
        if (focused instanceof HTMLElement && focused.closest(".binding-editor, .layer-tabs")) {
          requestAnimationFrame(() => {
            if (focused.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true });
          });
        }
      }
    }
  };

  const saveOrDiscard = async (save: boolean) => {
    const session = connection.current;
    if (!session?.playground?.writable || keymapOperation.current || editing || keymapBusy || studioUnlocked !== true) return false;
    if (!save && !unsaved) {
      setDrafts([]);
      setNameDrafts({});
      setApplyFailed(false);
      setEditorMessage("編集中の変更を破棄しました。");
      return true;
    }
    if (!unsaved || (save && pendingCount > 0)) return false;
    keymapOperation.current = true;
    setEditing(true);
    setEditorMessage(null);
    try {
      const response = await session.call({
        keymap: save ? { saveChanges: true } : { discardChanges: true },
      }, 8000, "キーマップ保存操作");
      if (connection.current !== session) return false;
      if (save && !response.keymap?.saveChanges?.ok) {
        throw new Error(`保存できませんでした (${response.keymap?.saveChanges?.err ?? "応答なし"})。`);
      }
      if (!save && response.keymap?.discardChanges !== true) {
        throw new Error("変更を破棄できませんでした。");
      }
      setUnsaved(false);
      setUnsavedKnown(true);
      setPreviousBindings({});
      setPreviousLayerNames({});
      if (!save) {
        setDrafts([]);
        setNameDrafts({});
        setApplyFailed(false);
      }
      setEditorMessage(save ? "デバイスに保存しました。" : "未保存の変更を破棄しました。");
      if (!save) await loadKeymap(session, true);
      return connection.current === session;
    } catch (cause) {
      if (connection.current !== session) return false;
      if (cause instanceof RpcTimeoutError) {
        disconnect();
        setError("保存操作の応答が途切れたため、接続を解除しました。");
      } else {
        setEditorMessage(cause instanceof Error ? cause.message : "保存操作に失敗しました。");
      }
      return false;
    } finally {
      if (connection.current === session) { keymapOperation.current = false; setEditing(false); }
    }
  };

  const layersWithUnsavedKeys = new Set<number>();
  const layersWithUnsavedGestures = new Set<number>();
  const layersWithGestureBindings = keymap.status === "ready"
    ? keymap.data.layers.filter(layer => hasGestureBindings(layer.bindings.length)) : [];
  const gestureLayerIds = new Set(layersWithGestureBindings.map(layer => layer.id));
  function markUnsaved(layerId: number, position: number) {
    const target = gestureLayerIds.has(layerId) && position >= landsfallPhysicalKeyCount
      ? layersWithUnsavedGestures : layersWithUnsavedKeys;
    target.add(layerId);
  }
  drafts.forEach(draft => markUnsaved(draft.layerId, draft.keyPosition));
  for (const position of Object.keys(previousBindings)) {
    const [layerId, index] = position.split(":").map(Number);
    markUnsaved(layerId, index);
  }
  const pendingCount = drafts.length + Object.keys(nameDrafts).length;
  const invalidDrafts = drafts.filter(({ binding }) => !validBinding(binding, behaviorDetails[binding.behaviorId])).length +
    Object.values(nameDrafts).filter(name => !name.trim()).length;
  const playground = connection.current?.playground;
  const canWriteKeymap = !!playground?.writable && keymap.status === "ready" && !editing && !keymapBusy && studioUnlocked === true;
  const canAutoApply = canWriteKeymap && pendingCount > invalidDrafts && (!layerRename || dialogOpen) && !applyFailed;
  const canSaveKeymap = canWriteKeymap && unsaved && !pendingCount;
  const canDiscardKeymap = canWriteKeymap && (unsaved || pendingCount > 0);
  const keymapDraft = useMemo(() => ({ drafts, nameDrafts }), [drafts, nameDrafts]);
  useAutoApply(keymapDraft, canAutoApply, applyKeymapEdits);
  useSettingsEdit("keymap", {
    label: "キーマップ", dirty: !!playground?.writable && (unsaved || pendingCount > 0 || keymapOperation.current),
    canSave: canSaveKeymap, canDiscard: canDiscardKeymap,
    save: () => saveOrDiscard(true), discard: () => saveOrDiscard(false),
  });
  const ati = useAtiDiagnostics(deviceName ? connection.current?.call ?? null : null, route === "#/setup/trackpad");
  const atiError = ati.sides.some(side => side.error);
  const trackpadBlocked = enabledSideHasAtiError(activationMask, ati.sides.map(side => side.error));
  useEffect(() => {
    if (trackpadBlocked || menuOpen || route !== "#/trackpad/playground") void playground?.restore();
  }, [trackpadBlocked, menuOpen, route, playground]);
  const otherEdit = useSyncExternalStore(settingsRegistry.subscribe, () =>
    [...settingsRegistry.edits].find(([id, edit]) => id !== "keymap" && edit.dirty)?.[1].label);
  const layouts = keymap.status === "ready" ? keymap.physicalLayouts : null;
  const preparationReason = playgroundStatus.phase !== "idle" ? null
    : playground?.recovery.reason ?? (!canWriteKeymap || !unsavedKnown ? "キーマップと保存状態を確認できません。"
    : !layouts?.layouts[layouts.activeLayoutIndex]?.keys.length ? "物理キー配置を確認できません。"
    : pendingCount || layerRename || applyFailed ? "キーマップの編集を完了してください。"
    : otherEdit ? `「${otherEdit}」の変更を先に保存してください。`
    : !gestureSnapshot || gestureSnapshot.status ? "ジェスチャーの発動設定を取得できません。"
    : null);
  const canPrepare = () => !preparationReason && !!playground?.writable && connection.current?.playground === playground &&
    !keymapOperation.current && !navigating && !menuOpen && !dialogOpen && !trackpadBlocked && route === "#/trackpad/playground";
  const temporary: PlaygroundTemporary = {
    ...playgroundStatus, reason: preparationReason, needsSave: unsaved && (playgroundStatus.phase === "idle" || playgroundStatus.phase === "saving"),
    save: async () => canPrepare() && !!playground && unsaved && keymap.status === "ready" && playground.save(keymap.data),
    prepare: async (layerId, side, captured) => {
      if (!canPrepare() || !playground || unsaved || keymap.status !== "ready" || !activationPolicy || !gestureSnapshot || !layouts ||
          !(activationPolicy.sideMask & side) || (peripheralConnection.status === "disconnected" && peripheralConnection.sideMask === side)) return null;
      return playground.prepare(keymap.data, behaviorDetails, layerId, { layouts, policy: activationPolicy, gestures: gestureSnapshot, side }, captured);
    },
    restore: () => playground?.restore() ?? Promise.resolve(false),
  };

  function stageLayerName(layer: Keymap["layers"][number], value: string) {
    setNameDrafts(previous => {
      const next = { ...previous };
      if (value === layer.name) delete next[layer.id];
      else next[layer.id] = value;
      return next;
    });
    setApplyFailed(false);
    setEditorMessage(null);
  }

  function finishLayerRename(layer: Keymap["layers"][number], cancel: boolean, restoreFocus: boolean) {
    if (layerRename?.layerId !== layer.id) return;
    const value = nameDrafts[layer.id] ?? layer.name;
    stageLayerName(layer, cancel || !value.trim() ? layerRename.initialDraft ?? layer.name : value.trim());
    setLayerRename(null);
    if (restoreFocus) requestAnimationFrame(() => document.getElementById(`rename-layer-${layer.id}`)?.focus());
  }

  function draftForEditor(layer: Keymap["layers"][number], position: number) {
    return drafts.find(entry => entry.layerId === layer.id && entry.keyPosition === position);
  }

  function renderBindingEditor(layer: Keymap["layers"][number], position: number | null, title = "キー割り当て") {
    if (keymap.status !== "ready" || position === null) return null;
    const original = layer.bindings[position];
    if (!original) return null;
    const draft = draftForEditor(layer, position);
    const editorBinding = draft?.binding ?? original;
    const layers = keymap.data.layers;
    const baseline = previousBindings[`${layer.id}:${position}`] ?? original;
    const changed = !equalBinding(editorBinding, baseline);
    const isGesture = position >= landsfallPhysicalKeyCount;
    const describe = (binding: Binding) => {
      const label = bindingLabel(binding, behaviorDetails[binding.behaviorId], layers);
      return isGesture && label === "▽" ? "Transparent（通常マウスのみ）" : describeBinding(label);
    };
    const choices = behaviorIds.filter(id => behaviorNames[id] !== "Gesture Scroll" ||
      isGesture || id === editorBinding.behaviorId);
    return (
      <fieldset key={`${layer.id}:${position}`} className="binding-editor" disabled={!canWriteKeymap}>
        <legend>{title}</legend>
        <div className="binding-preview">
          {changed && <span>変更前：{describe(baseline)}</span>}
          <strong>{draft && !validBinding(editorBinding, behaviorDetails[editorBinding.behaviorId])
            ? "入力内容を確認してください" : describe(editorBinding)}</strong>
          {changed && validBinding(baseline, behaviorDetails[baseline.behaviorId]) &&
            <button className="text-button" type="button"
              onClick={() => stageBinding(layer.id, position, original, baseline)}>この割り当てを元に戻す</button>}
        </div>
        <label>動作
          <select value={editorBinding.behaviorId} onChange={(event) => void chooseBehavior(Number(event.target.value),
            binding => stageBinding(layer.id, position, original, binding))}>
            {!behaviorIds.includes(editorBinding.behaviorId) &&
              <option value={editorBinding.behaviorId}>動作 ID {editorBinding.behaviorId}（詳細不明）</option>}
            {choices.map((id) => <option value={id} key={id}>
              {isGesture && behaviorNames[id] === "Transparent"
                ? "Transparent（通常マウスのみ）" : behaviorNames[id] || `動作 ID ${id}`}
            </option>)}
          </select>
        </label>
        <div className="keymap-editor-row">
          <BindingParameters key={editorBinding.behaviorId} detail={behaviorDetails[editorBinding.behaviorId]} binding={editorBinding}
            layers={layers} onChange={(param, value) => {
              const next = { ...editorBinding, [param]: value };
              if (param === "param1") {
                const options = parameters(behaviorDetails[editorBinding.behaviorId], "param2", value);
                if (!options.some(p => accepts(p, next.param2))) next.param2 = defaultParameter(options, layers);
              }
              stageBinding(layer.id, position, original, next);
            }} />
        </div>
        {!!draft && !validBinding(editorBinding, behaviorDetails[editorBinding.behaviorId]) &&
          <p className="keymap-help" role="status">適用するには有効な値を入力してください。</p>}
      </fieldset>
    );
  }

  function renderKeymapActions() {
    if (keymap.status !== "ready") return null;
    const state = keymapBusy ? "キーマップを読み込み中…" : editing ? "キーボードに反映中…"
      : pendingCount > 0 ? `未反映 ${pendingCount} 件`
      : unsaved ? "一時反映済み・未保存" : unsavedKnown ? "未保存の変更なし" : "保存状態を確認できません";
    return (
      <div className="panel-actions">
        <span className="action-feedback" role="status">
          <strong className={pendingCount || unsaved ? "pending-text" : undefined}>{state}</strong>
          {invalidDrafts > 0 ? `${invalidDrafts} 件の入力を確認してください。`
            : editorMessage ?? "保存・破棄は全レイヤーが対象です。"}
        </span>
        <button className="primary-button" type="button" disabled={!canSaveKeymap}
          onClick={() => void saveOrDiscard(true)}>保存</button>
        <button className="secondary-button" type="button" disabled={!canDiscardKeymap}
          onClick={() => void saveOrDiscard(false)}>破棄</button>
      </div>
    );
  }

  const gestureLayers = layersWithGestureBindings.filter(layer => activationPolicy?.layerIds.includes(layer.id));
  const gestureLayer = gestureLayers.find(layer => layer.id === gestureLayerId) ?? gestureLayers[0];
  const gestureSettingsAvailable = layersWithGestureBindings.some(layer =>
    hasExtendedGestureBindings(layer.bindings.length));
  const showExtendedGestures = gestureSettingsSupported &&
    hasExtendedGestureBindings(gestureLayer?.bindings.length ?? 0);
  const gestureBindingCount = gestureLayer?.bindings.length ?? 0;
  const showTipTap = hasExtendedGestureBindings(gestureBindingCount) && gestureBindingCount >= legacyTipTapBindingCount;
  const showRotationGesture = showExtendedGestures &&
    (gestureLayer?.bindings.length === rotationGestureBindingCount || showTipTap);
  const selectedGesture = gestureLayer?.id === gestureLayerId && gesturePosition !== null &&
    gesturePosition >= 50 && gesturePosition < (showExtendedGestures || showTipTap ? gestureLayer.bindings.length : 58) ? gesturePosition : null;
  const unsavedGestureBindings = new Set<number>();
  if (gestureLayer) {
    for (const draft of drafts) {
      if (draft.layerId === gestureLayer.id && draft.keyPosition >= landsfallPhysicalKeyCount) {
        unsavedGestureBindings.add(draft.keyPosition);
      }
    }
    for (let position = landsfallPhysicalKeyCount; position < gestureLayer.bindings.length; position++) {
      if (previousBindings[`${gestureLayer.id}:${position}`]) unsavedGestureBindings.add(position);
    }
  }

  return (
    <SettingsTransitionContext.Provider value={() => confirmLeave("画面", ["processing"])}>
    <div className="app-shell">
      {modal}
      <div className="app-messages">
        {playgroundStatus.phase === "blocked" && (!deviceName || studioUnlocked !== true || route !== "#/trackpad/playground" || trackpadBlocked) &&
          <p className="error" role="alert">{playgroundStatus.message}</p>}
        {navigating && !dialogOpen && <p role="status">画面を切り替えています。キー試験の動作中は終了を確認します…</p>}
      </div>
      {!deviceName && <ConnectionGate isLoading={isLoading} isClosing={isClosing} closeFailed={closeFailed}
        error={error} connect={connect} />}
      {deviceName && studioUnlocked !== true && <main className="unlock-gate" aria-labelledby="unlock-title">
        <div className="unlock-gate-content">
          <div className="unlock-connection">
            <span role="status">{deviceName} · USB 接続中</span>
            <button className="secondary-button" type="button" disabled={trialBusy || navigating}
              onClick={() => void disconnectManually()}>接続を解除</button>
          </div>
          {studioUnlocked === false ? <StudioUnlockGuide /> : <>
            <h1 id="unlock-title" aria-live="polite">{error ? "ロック状態が不明です" : "Studio のロック状態を確認中…"}</h1>
            {error && <p className="error" role="alert">{error}</p>}
          </>}
        </div>
      </main>}
      <div className="app-body" hidden={!deviceName || studioUnlocked !== true} inert={!deviceName || studioUnlocked !== true}>
        {deviceName && studioUnlocked === true && <HarbourNavigation
          route={route} navigate={navigate} narrow={narrow} menuOpen={menuOpen} setMenuOpen={setMenuOpen}
          deviceName={deviceName} peripheral={peripheralConnection} busy={trialBusy || navigating || dialogOpen}
          trialRunning={trialBusy || trialSuppressed || !!playground?.active} disconnect={() => void disconnectManually()} registry={settingsRegistry}
          gestureDirty={gestureSettingsDirty || layersWithUnsavedGestures.size > 0} atiError={atiError} />}
        <main className="workspace" aria-busy={navigating} inert={menuOpen}>
        <div className="screen tabbed-workspace" hidden={route !== "#/keymap" && route !== "#/keyboard/default-layer"}>
        <div className="tab-content" hidden={route !== "#/keymap"}>
        <section className="panel keymap-panel" aria-label="キーマップ">
          {keymap.status === "ready" && (
                <div className="layer-tabs" role="group" aria-label="表示するレイヤー">
                  {keymap.data.layers.map((layer, index) => {
                    const label = nameDrafts[layer.id]?.trim() || layer.name || `レイヤー ${layer.id}`;
                    const hasUnsavedName = Object.hasOwn(nameDrafts, layer.id) || Object.hasOwn(previousLayerNames, layer.id);
                    const hasUnsavedChanges = hasUnsavedName || layersWithUnsavedKeys.has(layer.id);
                    const unsavedLabel = `L${layer.id} · ${label}（未保存の変更あり）`;
                    const renaming = layerRename?.layerId === layer.id;
                    const selectLayer = () => {
                      if (selectedLayer !== index) setSelectedPosition(null);
                      setSelectedLayer(index);
                    };
                    return (
                      <div key={layer.id} className={selectedLayer === index ? "layer-tab selected" : "layer-tab"}>
                        {renaming
                          ? <input className="layer-tab-input" aria-label="レイヤー名" autoFocus
                              value={nameDrafts[layer.id] ?? layer.name} maxLength={keymap.data.maxLayerNameLength || 20}
                              onFocus={event => event.currentTarget.select()}
                              onChange={event => stageLayerName(layer, event.target.value)}
                              onBlur={() => finishLayerRename(layer, false, false)}
                              onKeyDown={event => {
                                if (event.nativeEvent.isComposing || !["Enter", "Escape"].includes(event.key)) return;
                                event.preventDefault();
                                finishLayerRename(layer, event.key === "Escape", true);
                              }} />
                          : <button className="layer-tab-select" type="button" aria-pressed={selectedLayer === index}
                              aria-label={hasUnsavedChanges ? unsavedLabel : undefined}
                              title={hasUnsavedChanges ? unsavedLabel : undefined}
                              disabled={editing} onClick={selectLayer}>
                              <span className="layer-id">L{layer.id}</span>{label}
                              {hasUnsavedChanges && <MaterialIcon name="circle" className="layer-tab-unsaved" />}
                            </button>}
                        {renaming && hasUnsavedChanges && <MaterialIcon name="circle" className="layer-tab-unsaved" />}
                        {!renaming && <button type="button" className="layer-tab-rename" id={`rename-layer-${layer.id}`}
                          aria-label={`${label}の名前を編集`} title="レイヤー名を編集" disabled={!canWriteKeymap}
                          onClick={() => {
                            selectLayer();
                            setLayerRename({ layerId: layer.id, initialDraft: nameDrafts[layer.id] });
                          }}>
                          <MaterialIcon name="drive_file_rename_outline" />
                        </button>}
                      </div>
                    );
                  })}
                  {keymap.data.availableLayers > 0 && <button className="secondary-button layer-add-button" type="button"
                    disabled={!canWriteKeymap || pendingCount > 0} onClick={() => void addKeymapLayer()}>レイヤーを追加</button>}
                </div>
          )}
          <ScrollRegion>
          {deviceName && studioUnlocked === false && <p className="keymap-message" role="status">キーボードで Studio のロックを解除してください。解除後にキーマップを自動で読み込みます。</p>}
          {!deviceName && <p className="keymap-message">上部の「USB で接続」から接続すると、レイヤーとキー割り当てを読み込みます。必要に応じてキーボードの Studio ロックを解除してください。</p>}
          {keymap.status === "ready" && keymapBusy && <p role="status" className="keymap-help">動作の名前と選択肢を読み込み中… {Object.keys(behaviorDetails).length} / {behaviorIds.length || "…"}</p>}
          {deviceName && keymap.status === "loading" && <p className="keymap-message" role="status">キーマップを読み込み中…</p>}
          {(keymap.status === "unavailable" || keymap.status === "error") && (
            <div className="keymap-message" role="status">
              <p>{keymap.message}</p>
              {keymap.status === "error" && connection.current && (
                <button className="secondary-button" type="button" onClick={() => void loadKeymap(connection.current!)}>再読み込み</button>
              )}
            </div>
          )}
          {keymap.status === "ready" && (
            keymap.data.layers.length === 0 ? (
              <p className="keymap-message">デバイスからレイヤーが返されませんでした。</p>
            ) : (
              <div className="keymap-body">
                {(() => {
                  const layer = keymap.data.layers[selectedLayer] ?? keymap.data.layers[0];
                  const layoutIndex = keymap.physicalLayouts?.activeLayoutIndex ?? -1;
                  const layout = keymap.physicalLayouts?.layouts[layoutIndex];
                  const physicalCount = physicalKeyCount(layer.bindings.length, layout?.keys.length ?? 0);
                  const layerLabel = nameDrafts[layer.id]?.trim() || layer.name || `レイヤー ${layer.id}`;
                  return (
                    <div className="keymap-layout">
                      {layout && physicalCount > 0 ? <>
                        <KeymapExplorer layers={keymap.data.layers} layer={layer} label={layerLabel} layout={layout}
                          details={behaviorDetails} drafts={drafts} previous={previousBindings} selected={selectedPosition}
                          disabled={editing} busy={keymapBusy || navigating || dialogOpen || !!layerRename}
                          onSelect={setSelectedPosition} onJump={(index, position) => {
                            setSelectedLayer(index);
                            setSelectedPosition(position);
                          }} />
                        <p className="key-legend">● 単押し　 ▬ 長押し　 ▽ 下のレイヤーを使用　 — 動作なし
                          {layersWithUnsavedKeys.size > 0 &&
                            <span className="key-unsaved-legend">破線枠は未保存のキー</span>}
                        </p>
                        <p className="keymap-help" id="keymap-navigation">
                          キーをクリックするか、矢印キーで移動して Enter で編集します。
                        </p>
                      </> : (
                        <p className="keymap-help">物理キー配置を取得できません。画面上でキーを編集するには、配置情報に対応したファームウェアが必要です。</p>
                      )}
                      {layer.bindings.length === 0 && <p className="keymap-message">このレイヤーにはキー割り当てがありません。</p>}
                      {selectedPosition !== null ? <div className="keymap-editor">
                        {renderBindingEditor(layer, selectedPosition, `L${layer.id} · ${layerLabel} のキー割り当て`)}
                        <button type="button" className="text-button return-to-keys" onClick={() => {
                          document.querySelector<HTMLButtonElement>(".keymap-layout-scroll [aria-pressed=true]")?.focus();
                        }}>キー配置に戻る</button>
                      </div> : physicalCount > 0 && <div className="keymap-editor empty-editor">
                        <MaterialIcon name="keyboard" />
                        <h3>変更するキーを選択</h3>
                        <p>キーを選ぶと、ここで動作や修飾キーを変更できます。</p>
                        <p>変更は自動で一時反映されます。キーボードに残すには「保存」を押してください。</p>
                      </div>}
                    </div>
                  );
                })()}
              </div>
            )
          )}
          </ScrollRegion>
          {renderKeymapActions()}
        </section>
        </div>
        <div className="tab-content" hidden={route !== "#/keyboard/default-layer"}>
          <div className="panel default-layer-panel">
            <ScrollRegion>
              <HostBaseLayerPanel callRpc={deviceName ? connection.current?.call ?? null : null}
                studioUnlocked={studioUnlocked} layers={keymap.status === "ready" ? keymap.data.layers : null} />
            </ScrollRegion>
          </div>
        </div>
        </div>
        <div className="screen tabbed-workspace" hidden={!route.startsWith("#/setup/")}>
        <div className="tab-content" hidden={route !== "#/setup/keys"}>
        <section className="panel key-trial-panel" aria-label="キーの反応確認">
          <ScrollRegion>
          <PeripheralConnectionStatus connection={peripheralConnection} />
          <p role="status" className="keymap-help">{trialStatus}</p>
          {!trialReady && !trialBusy && <button type="button" className="secondary-button" onClick={() => { if (connection.current) void discoverTrial(connection.current); }}>再試行</button>}
          {trialSuppressed && <p className="notice">各キーを押してください。反応したキーにチェックが付きます。通信が途絶えると、一定時間後にキー入力が復帰します。</p>}
          {trialReady && trialSupportsSuppression && !trialSuppressesBehaviors &&
            <p className="keymap-help">このファームウェアでは、レイヤー切り替えや電源オフなどのキー割り当ては確認中も実行されます。</p>}
          {(() => {
            const layouts = keymap.status === "ready" ? keymap.physicalLayouts : null;
            const index = layouts?.activeLayoutIndex ?? -1;
            const layout = layouts?.layouts[index];
            const keys = layout?.keys.slice(0, 50) ?? [];
            const graphic = keys.length === 50;
            const maxX = graphic ? Math.max(...keys.map((key) => key.x + key.width)) : 0;
            const maxY = graphic ? Math.max(...keys.map((key) => key.y + key.height)) : 0;
            return graphic ? <div className="physical-layout trial-layout" style={{ aspectRatio: `${maxX} / ${maxY}` }}>
              <div className={trialSuppressed ? undefined : "trial-keys-dimmed"}
                role="group" aria-label="キーの確認状態" aria-hidden={!trialSuppressed}>
                {keys.map((key, position) => <div key={position}
                  className={`physical-key trial-key ${trialPressed.includes(position) ? "trial-key-pressed" : ""}`}
                  aria-label={`位置 ${position}: ${trialPressed.includes(position) ? "確認済み" : "未確認"}`}
                  style={{ left: `${key.x / maxX * 100}%`, top: `${key.y / maxY * 100}%`,
                    width: `${key.width / maxX * 100}%`, height: `${key.height / maxY * 100}%`,
                    transform: `rotate(${key.r / 100}deg)`,
                    transformOrigin: `${(key.rx - key.x) / key.width * 100}% ${(key.ry - key.y) / key.height * 100}%` }}>
                  {trialPressed.includes(position) ? <MaterialIcon name="check" className="trial-check" /> : position}</div>)}
              </div>
              {!trialSuppressed && <div className="trial-start-controls">
                <button type="button" className="primary-button" aria-describedby="trial-start-warning"
                  disabled={!trialReady || !trialSupportsSuppression || trialBusy || navigating}
                  onClick={() => void startTrial()}>
                  キーの反応を確認する
                </button>
                <p id="trial-start-warning">確認中は、接続先デバイスへのキー入力が無効化されます</p>
              </div>}
            </div> : <p className="keymap-help">物理キー配置を取得できない場合は、キーの反応を確認できません。</p>;
          })()}
          <p className="keymap-help">反応しないキーがある場合は、サポートまでお問い合わせください。</p>
          </ScrollRegion>
          {trialSuppressed && <div className="panel-actions trial-actions">
            <span role="status" aria-atomic="true">確認済み <strong>{trialPressed.length} / {landsfallPhysicalKeyCount}</strong> キー</span>
            <button type="button" className="primary-button" disabled={trialBusy || navigating}
              onClick={() => void stopTrial()}>確認を終了して入力に戻る</button>
          </div>}
        </section>
        </div>
        <div className="tab-content" hidden={route !== "#/setup/trackpad"}>
          <section className="panel" aria-label="トラックパッドの確認">
            <ScrollRegion>
              <PeripheralConnectionStatus connection={peripheralConnection} showDisconnected={peripheralTrackpadSelected} />
              <SetupTrackpad sides={ati.sides} mask={activationMask} refresh={ati.refresh} layouts={keymap.status === "ready" ? keymap.physicalLayouts : null} />
            </ScrollRegion>
          </section>
        </div>
        </div>
        <div className="screen tabbed-workspace" hidden={!route.startsWith("#/trackpad/")}>
          {trackpadBlocked && route !== "#/trackpad/gestures" && <section className="panel trackpad-error-gate" aria-labelledby="trackpad-error-title">
            <h2 id="trackpad-error-title">トラックパッドセンサーにエラーがあります</h2>
            <p>初期設定でセンサーの状態を確認してください。</p>
            <button type="button" className="primary-button" onClick={() => navigate("#/setup/trackpad")}>確認する</button>
            <button type="button" className="secondary-button" onClick={() => navigate("#/trackpad/gestures")}>ジェスチャー設定</button>
          </section>}
          <div className="tab-content" hidden={trackpadBlocked || route !== "#/trackpad/feel"}>
            <TrackpadSettingsPanel callRpc={deviceName ? connection.current?.call ?? null : null}
              studioUnlocked={studioUnlocked} active={!trackpadBlocked && route === "#/trackpad/feel"} />
          </div>
          <div className="tab-content" hidden={trackpadBlocked || route !== "#/trackpad/activation"}>
            <TrackpadActivationPanel callRpc={deviceName ? connection.current?.call ?? null : null}
              studioUnlocked={studioUnlocked} active={!trackpadBlocked && route === "#/trackpad/activation"}
              layers={keymap.status === "ready" ? keymap.data.layers : null} onAppliedPolicyChange={setActivationPolicy}
              onPeripheralConnectionChange={setPeripheralConnection} />
          </div>
          <div className="tab-content" hidden={route !== "#/trackpad/gestures"}>
            <section className="panel trackpad-gesture-panel" aria-label="ジェスチャー">
              <ScrollRegion>
                {gestureLayer && keymap.status === "ready" ?
                  <label className="gesture-layer-picker">キー割り当てを編集するレイヤー
                    <select value={gestureLayer.id} disabled={editing} onChange={event => {
                      setGestureLayerId(Number(event.target.value)); setGesturePosition(null);
                    }}>
                      {gestureLayers.map(layer => <option key={layer.id} value={layer.id}>
                        L{layer.id} · {layer.name || `レイヤー ${keymap.data.layers.indexOf(layer)}`}
                        {layersWithUnsavedGestures.has(layer.id) && "（未保存の割り当てあり）"}
                      </option>)}
                    </select>
                  </label>
                  : <p role="status">
                    {keymap.status === "idle" || keymap.status === "loading"
                      ? "ジェスチャーの割り当てを読み込んでいます。"
                      : !layersWithGestureBindings.length ? "このキーマップからジェスチャーの割り当てを取得できませんでした。"
                      : !activationPolicy ? "トラックパッドの有効レイヤーを確認できません。"
                      : !activationPolicy.layerIds.length ? "「有効レイヤー」で、トラックパッドを有効にするレイヤーを設定してください。"
                      : "有効レイヤーにジェスチャーの割り当てがありません。"}
                    {keymap.status === "error" && <button className="secondary-button" type="button" onClick={() => {
                      const session = connection.current;
                      if (session) void loadKeymap(session);
                    }}>再読み込み</button>}
                  </p>}
                <GestureSettingsPanel callRpc={deviceName && (gestureSettingsAvailable || gestureSettingsSupported) ? connection.current?.call ?? null : null}
                  unlocked={studioUnlocked === true} onSnapshot={setGestureSnapshot} view={padView} onDirty={setGestureSettingsDirty}
                  layouts={keymap.status === "ready" ? keymap.physicalLayouts : null} sideMask={activationMask}
                  showDiagram={!!gestureLayer} showExtended={showExtendedGestures} showRotation={showRotationGesture} tipTapBindingCount={showTipTap ? gestureBindingCount : 0} selected={selectedGesture}
                  onSelect={position => {
                    if (!gestureLayer) return;
                    setGestureLayerId(gestureLayer.id);
                    setGesturePosition(position);
                    requestAnimationFrame(() => {
                      const editor = document.querySelector(".gesture-selected-settings");
                      const diagram = document.querySelector(".gesture-region-editor");
                      if (editor && diagram && editor.getBoundingClientRect().left < diagram.getBoundingClientRect().right) {
                        editor.scrollIntoView({ block: "start" });
                      }
                    });
                  }}
                  selectionDisabled={editing} unsavedBindings={unsavedGestureBindings}
                  canHoldTipTap={position => {
                    const binding = gestureLayer &&
                      (draftForEditor(gestureLayer, position)?.binding ?? gestureLayer.bindings[position]);
                    return !!binding && tipTapCanHold(binding, behaviorNames[binding.behaviorId]);
                  }}
                  renderBindingEditor={(position, heading) => gestureLayer
                    ? renderBindingEditor(gestureLayer, position, heading) : null} />
              </ScrollRegion>
              <GestureSettingsActions visible={!!gestureLayer || gestureSettingsSupported} pendingKeymap={pendingCount}
                invalidKeymap={invalidDrafts} keymapMessage={editorMessage} />
            </section>
          </div>
          <div className="tab-content" hidden={trackpadBlocked || route !== "#/trackpad/playground"}>
            {!trackpadBlocked && route === "#/trackpad/playground" && deviceName && studioUnlocked === true &&
              <Suspense fallback={<p role="status">深海観測室を読み込んでいます…</p>}><PointerPlayground
              active={!navigating && !menuOpen && !dialogOpen && !isClosing}
              temporary={temporary}
              status={keymap.status} layers={keymap.status === "ready" ? keymap.data.layers : []}
              details={behaviorDetails} policy={activationPolicy} view={padView} peripheral={peripheralConnection}
              snapshot={gestureSnapshot?.status === 0 ? gestureSnapshot : null}
              openSettings={() => navigate("#/trackpad/gestures")}
              openActivation={() => navigate("#/trackpad/activation")} /></Suspense>}
          </div>
        </div>
        <div className="screen" hidden={route !== "#/diagnostics"}>
          <DeveloperPanel callRpc={deviceName ? connection.current?.call ?? null : null} studioUnlocked={studioUnlocked} active={route === "#/diagnostics"} />
        </div>
        </main>
      </div>
    </div>
    </SettingsTransitionContext.Provider>
  );
}

export default App;
