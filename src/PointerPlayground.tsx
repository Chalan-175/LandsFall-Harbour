import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { PadView } from "./GestureRegionEditor";
import type { GestureSnapshot } from "./gestureSettingsProtocol";
import type { ActivationPolicy, PeripheralConnection } from "./trackpadActivationProtocol";
import PlanetScene from "./PlanetScene";
import type { PlanetSceneHandle } from "./PlanetScene";
import { enabledGesturePads, hasExtendedGestureBindings, hasGestureBindings, rotationGestureBindingCount } from "./trackpadGestures";
import { planetBindings } from "./planetInput";
import type { PlanetAction } from "./planetInput";
import type { PlaygroundTemporary } from "./playgroundTemporary";
import { usePlanetInput } from "./usePlanetInput";
import ScrollRegion from "./ScrollRegion";
import "./planetPlayground.css";

type Props = {
  active: boolean;
  status: "idle" | "loading" | "ready" | "unavailable" | "error";
  layers: Keymap["layers"];
  details: Record<number, GetBehaviorDetailsResponse>;
  view: PadView;
  policy: ActivationPolicy | null;
  peripheral: PeripheralConnection;
  snapshot: GestureSnapshot | null;
  openSettings: () => void;
  openActivation: () => void;
  temporary: PlaygroundTemporary;
};

export default function PointerPlayground({
  active, status, layers, details, view, policy, peripheral, snapshot, openSettings, openActivation, temporary,
}: Props) {
  const [selectedLayer, setSelectedLayer] = useState<number>();
  const [selectedSide, setSelectedSide] = useState<PadView["side"]>();
  const [preparationError, setPreparationError] = useState("");
  const scene = useRef<PlanetSceneHandle>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const preparationDialog = useRef<HTMLDialogElement>(null);
  const preparationTitle = useRef<HTMLHeadingElement>(null);
  const temporaryRef = useRef(temporary);
  useLayoutEffect(() => { temporaryRef.current = temporary; }, [temporary]);

  const { phase } = temporary;
  const candidates = layers.filter(layer => policy?.layerIds.includes(layer.id) && hasGestureBindings(layer.bindings.length));
  const layer = candidates.find(item => item.id === selectedLayer) ?? candidates[0];
  const threeFingerDrag = snapshot?.applied.threeFingerAction === "drag";
  const extended = hasExtendedGestureBindings(layer?.bindings.length ?? 0);
  const rotation = (layer?.bindings.length ?? 0) >= rotationGestureBindingCount && !!snapshot?.applied.rotation;
  const pads = enabledGesturePads(policy?.sideMask ?? null);
  const offline = peripheral.status === "disconnected" ? peripheral.sideMask === 1 ? "左" : "右" : undefined;
  const preferred = selectedSide ?? view.side;
  const side = pads.includes(preferred) && preferred !== offline ? preferred : pads.find(item => item !== offline);
  const sideReady = !!side && side !== offline;
  const configNote = status === "idle" || status === "loading" ? "本体から割り当てを読み込んでいます。"
    : status !== "ready" ? "本体の割り当てを取得できません。"
    : !policy ? "本体の有効レイヤーと使用側を確認できません。"
    : !pads.length ? "有効なパッドがありません。"
    : !sideReady ? "選択可能なパッドが未接続です。左右の接続を確認してください。"
    : !layer ? "有効なレイヤーにジェスチャーの割り当てがありません。"
    : !snapshot ? "発動設定を取得できません。"
    : temporary.reason;

  const onAction = useCallback((action: PlanetAction) => {
    scene.current?.dispatch(action);
    if (action.type === "release") void temporaryRef.current.restore();
  }, []);
  const { start, stop, running, pending, applying, error } = usePlanetInput({
    active: active && !!layer && sideReady && phase !== "restoring" && phase !== "blocked",
    target: `${layer?.id}:${side}:${snapshot?.revision}`,
    fieldRef, onAction,
  });
  const engaged = running || pending;
  const configurationLocked = engaged || phase !== "idle";
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    if (!engaged) {
      if (active && phase === "idle" && document.activeElement === field) startRef.current?.focus({ preventScroll: true });
      return;
    }
    // While captured, the wheel controls the scene rather than the panel.
    const observer = new ResizeObserver(() => {
      if (document.pointerLockElement === field) field.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(field);
    const panel = field.closest(".panel-scroll");
    if (panel) observer.observe(panel);
    return () => observer.disconnect();
  }, [active, engaged, phase]);

  const openPreparation = () => {
    if (typeof fieldRef.current?.requestPointerLock !== "function" || document.pointerLockElement) {
      setPreparationError("ポインターを固定できません。デスクトップ版 Chrome または Edge を使い、すでに固定している場合は Esc で解除してください。");
      return;
    }
    setPreparationError("");
    const dialog = preparationDialog.current;
    if (!dialog) return;
    dialog.showModal();
    preparationTitle.current?.focus({ preventScroll: true });
    dialog.scrollTop = 0;
  };
  const closePreparation = () => {
    if (phase !== "saving") preparationDialog.current?.close();
  };
  const beginPlay = () => {
    if (!active || !layer || !side || !snapshot || configNote || configurationLocked || temporary.needsSave ||
        !preparationDialog.current?.open) return;
    // A modal makes the field inert. Release it synchronously, then request
    // pointer lock in this same click, before any asynchronous device work.
    closePreparation();
    start(async captured => {
      const current = temporaryRef.current;
      if (current.phase !== "idle" || current.needsSave || current.reason || !captured()) return null;
      const verified = await current.prepare(layer.id, side === "左" ? 1 : 2, captured);
      if (!verified || !captured()) return null;
      const bindings = planetBindings(verified, details, snapshot, side === "右");
      const assigned = bindings.entries.filter(entry => entry.position < 72 || snapshot.applied.rotation);
      if (!assigned.length || !assigned.every(entry => entry.status === "ready" && entry.output?.kind === "key" &&
          !entry.output.mods && /^Key[A-Z]$/.test(entry.output.code))) {
        setPreparationError("試遊用の英字を確認できません。割り当てを元に戻します。");
        return null;
      }
      return bindings;
    });
  };

  return <section id="pointer-playground" className="panel planet-playground" aria-labelledby="planet-title">
    <dialog ref={preparationDialog} className="settings-leave-dialog planet-prepare-dialog"
      aria-labelledby="planet-prepare-title" aria-describedby="planet-prepare-warning"
      onCancel={event => { event.preventDefault(); closePreparation(); }}>
      <h2 id="planet-prepare-title" ref={preparationTitle} tabIndex={-1}>試遊の設定</h2>
      <p id="planet-prepare-warning">本体でも同じレイヤーを有効にしてください。選んだレイヤーのジェスチャーだけを別々の英字に一時変更します。</p>
      <div className="planet-selectors">
        <label>TPレイヤー
          <select value={layer?.id ?? ""} disabled={configurationLocked}
            onChange={event => setSelectedLayer(Number(event.target.value))}>
            {candidates.map(item => <option key={item.id} value={item.id}>L{item.id}{item.name && " · " + item.name}</option>)}
          </select>
        </label>
        <label>パッド
          <select value={side ?? ""} disabled={configurationLocked || pads.length === 1}
            onChange={event => setSelectedSide(event.target.value === "右" ? "右" : "左")}>
            {pads.map(item => <option key={item} value={item} disabled={offline === item}>{item}{offline === item ? "（未接続）" : ""}</option>)}
          </select>
        </label>
      </div>
      <ul>
        <li>パッドから指を離して開始してください。ポインターを固定し、割り当てを確認すると試遊が始まります。終了時も指を離してから Esc を押してください。</li>
        <li>修飾キーを押さず、他の画面に移動したり別のアプリで保存したりしないでください。英字は別の画面にも入力され、Windows の PTP など OS 側の操作は止められない場合があります。</li>
        <li>終了時に元の割り当てへ戻します。戻せない場合は保存せず、LandsFall のセントラル側を再起動してください。電池で稼働中は USB を抜くだけでは戻りません。</li>
      </ul>
      {configNote && <p className="planet-prepare-feedback" role="status">{configNote}</p>}
      {temporary.needsSave && <p className="planet-prepare-feedback">キーマップに未保存の変更があります。先に現在の変更を保存してください。試遊用の英字は保存しません。</p>}
      {temporary.message && <p className="planet-prepare-feedback" role="status">{temporary.message}</p>}
      <div className="panel-actions">
        <button className="primary-button" type="button" disabled={!active || configurationLocked || !!configNote}
          onKeyDown={event => {
            // Saving can finish while Enter is still held. Require a fresh
            // activation before the same button can start the trial.
            if (event.key === "Enter" && event.repeat) event.preventDefault();
          }}
          onClick={event => {
            if (!event.isTrusted || event.detail > 1) return;
            if (temporary.needsSave) void temporary.save();
            else beginPlay();
          }}>
          {temporary.needsSave ? "変更を保存" : "一時適用して試遊"}
        </button>
        <button className="secondary-button dialog-cancel" type="button" disabled={phase === "saving"}
          onClick={closePreparation}>キャンセル</button>
      </div>
    </dialog>
    <ScrollRegion>
      <div className="planet-layout">
        <header className="planet-intro">
          <div>
            <p className="planet-kicker" lang="en">LANDSFALL / DEEP SEA LAB</p>
            <h2 id="planet-title">深海観測室</h2>
            <p id="planet-capture-note" className="planet-capture-note">
              試遊中はポインターを固定します。パッドから指を離して <kbd>Esc</kbd> で終了します。
            </p>
            {phase === "blocked" && <p className="planet-recovery-alert" role="alert">{temporary.message}</p>}
          </div>
          <div className="planet-session">
            <span className="planet-session-state" data-running={running} role="status">
              {running ? "試遊中" : applying ? "一時適用中…" : pending ? "ポインターを固定しています…"
                : phase === "restoring" ? "復元中…" : phase === "blocked" ? "復旧が必要" : "待機中"}
            </span>
            <button ref={startRef} type="button" className={engaged ? "secondary-button" : "primary-button"}
              disabled={!active || (!engaged && (configurationLocked || !!configNote))}
              onClick={engaged ? stop : openPreparation} aria-haspopup={!engaged ? "dialog" : undefined}
              aria-describedby="planet-capture-note">
              {engaged ? <>{running ? "試遊を終了" : "中止"} <kbd>Esc</kbd></> : "試遊する"}
            </button>
          </div>
        </header>
        <div className="planet-field-column">
          <div className="planet-field" ref={fieldRef} tabIndex={-1} role="region"
            aria-label="深海を漂うクリオネの試遊枠" aria-describedby="planet-capture-note" data-running={running}>
            <PlanetScene ref={scene} active={active} />
            <span className="planet-field-id" aria-hidden="true">CLIONE</span>
            <span className="planet-field-exit" aria-hidden="true">{running ? "ESC TO EXIT" : "DEEP SEA CAM"}</span>
            {pending && <div className="planet-preparing">
              <span>{applying ? temporary.message || "割り当てを確認しています…" : "ポインターの固定を待っています…"}</span>
              <span>指を離したままお待ちください。<kbd>Esc</kbd> で中止</span>
            </div>}
          </div>
          {(preparationError || error) && <p className="planet-capture-error" role="alert">{preparationError || error}</p>}
          {!engaged && phase !== "blocked" && temporary.message &&
            <p className="planet-temp-status" role="status">{temporary.message}</p>}
          <section className="planet-config" aria-label="試遊の入力設定">
            <div className="planet-config-note">
              {configNote ? <p role="status">{configNote}</p>
                : engaged && layer ? <p>L{layer.id} {layer.name} · {side}パッド</p>
                : <p>「試遊する」で TPレイヤーとパッドを選べます。{extended && "辺と角は選んだ側の向きで表示します。"}</p>}
              {threeFingerDrag && !engaged && !configNote &&
                <p>「3本指の動作」を「上下左右スワイプ」にすると水滴を飛ばせます。</p>}
            </div>
            <div className="planet-config-links">
              <button type="button" className="text-button" disabled={configurationLocked} onClick={openSettings}>ジェスチャー設定</button>
              {(!layer || !sideReady) && <button type="button" className="text-button" disabled={configurationLocked} onClick={openActivation}>有効レイヤー</button>}
            </div>
          </section>
        </div>
        <aside className="planet-guide" aria-labelledby="planet-guide-title">
          <h3 id="planet-guide-title">クリオネと遊ぶ</h3>
          <dl>
            {extended && <div><dt>2本指ピンチ</dt>
              <dd>指を広げるとカメラが少しずつ寄り、閉じると引く。離すとその距離を保つ</dd></div>}
            {threeFingerDrag
              ? <div><dt>3本指ドラッグ</dt><dd>カメラを動かす。離すと中心に戻る。左ドラッグでも操作できる</dd></div>
              : <div><dt>3本指スワイプ</dt><dd>上下左右に<span className="planet-drop">水滴</span>を飛ばす</dd></div>}
            <div><dt>4本指スワイプ</dt><dd>上下左右に<span className="planet-orb">発光弾</span>を放つ</dd></div>
            <div><dt>スクロール{rotation && "・2本指回転"}</dt>
              <dd>クリオネが上下左右を向く{rotation && "。2本指でひねると、くるりと回る"}</dd></div>
            <div><dt>移動・クリック</dt>
              <dd>動かす間だけ観測灯がつく。左クリックで<span className="planet-blue">青</span>、右クリックで<span className="planet-amber">琥珀色</span>に光る</dd></div>
            {extended && <div><dt>辺をなぞる・角から中心へ</dt><dd>枠から照らす。繰り返すと光が強まる</dd></div>}
          </dl>
        </aside>
      </div>
    </ScrollRegion>
  </section>;
}
