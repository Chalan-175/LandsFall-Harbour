// Touch-assist controls inside the trackpad "操作感" panel. The parent renders
// this only for firmware that reports the touch assists.
import type { NumericRange, TrackpadCapabilities, TrackpadSettings } from "./trackpadSettingsProtocol";
import { CORNER_ACTIONS, defaultTouchAssistSettings } from "./touchAssist";
import type { TouchAssistCapabilities, TouchAssistFlagKey, TouchAssistNumberKey, TouchAssistSettings } from "./touchAssist";

/** Both pads with the outer-edge guard strip and the assigned corners, to scale. */
function PadDiagram({ settings, caps }: { settings: TouchAssistSettings; caps: TouchAssistCapabilities }) {
  const W = 97.5, H = 64, gap = 14;
  const guard = settings.edgeTypingGuardDisabled ? 0
    : (settings.edgeGuardWidthTenthMm || caps.edgeGuardWidthDefault || 80) / 10;
  const corner = (caps.cornerSizeTenthMm || 120) / 10;
  const corners: [TouchAssistNumberKey, boolean, number][] = [
    ["cornerTopOuterAction", true, 0], ["cornerTopInnerAction", false, 0],
    ["cornerBottomOuterAction", true, H - corner], ["cornerBottomInnerAction", false, H - corner],
  ];
  return (
    <figure className="touch-assist-pads">
      <svg viewBox={`-1 -1 ${W * 2 + gap + 2} ${H + 2}`} role="img" aria-label="外側端の帯と角タップの位置">
        {[0, 1].map((pad) => {
          const x0 = pad * (W + gap);
          const cornerX = (outer: boolean) => ((pad === 1) === outer ? x0 + W - corner : x0);
          return (
            <g key={pad}>
              <rect className="touch-assist-pad" x={x0} y={0} width={W} height={H} rx={3} />
              {guard > 0 && <rect className="touch-assist-guard" x={pad ? x0 + W - guard : x0} y={0} width={guard} height={H} />}
              {corners.map(([name, outer, y]) => settings[name]
                ? <rect key={name} className="touch-assist-corner" x={cornerX(outer)} y={y} width={corner} height={corner} /> : null)}
              <text x={x0 + W / 2} y={H / 2} textAnchor="middle">{pad ? "右" : "左"}</text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span><span className="touch-assist-key touch-assist-key-guard" />{guard ? "塗り: 外側端の打鍵中ガード" : "外側端の打鍵中ガード: オフ"}</span>
        <span><span className="touch-assist-key touch-assist-key-corner" />破線の枠: 角タップを割り当てた角</span>
      </figcaption>
    </figure>
  );
}

type Props = {
  draft: TrackpadSettings;
  capabilities: TrackpadCapabilities;
  disabled: boolean;
  /** Replaces the draft's touch-assist values. */
  change: (next: TouchAssistSettings) => void;
};

export default function TouchAssistPanel({ draft, capabilities, disabled, change }: Props) {
  const caps = capabilities.touchAssist;
  if (!caps) return null;
  const settings = draft.touchAssist ?? defaultTouchAssistSettings();
  const set = <K extends keyof TouchAssistSettings>(name: K, value: TouchAssistSettings[K]) =>
    change({ ...settings, [name]: value });
  const check = (name: TouchAssistFlagKey, label: string) => (
    <label className="settings-check"><input type="checkbox" checked={!settings[name]}
      onChange={(event) => set(name, !event.target.checked)} /> {label}</label>
  );
  /** 0 is the firmware default; with offLabel, 0 is "off" instead. */
  const slider = (name: TouchAssistNumberKey, range: NumericRange | null, fallback: number, label: string,
                  unit: string, scale: number, step: number, help: string, offLabel?: string) => {
    if (!range || range.max <= 0) return null;
    const stored = settings[name], shown = stored || fallback;
    const text = stored === 0 && offLabel ? offLabel
      : `${(shown / scale).toFixed(scale > 1 ? 1 : 0)} ${unit}${stored === 0 ? "（既定）" : ""}`;
    return (
      <label className="settings-range-control">
        <span>{label} <strong>{text}</strong></span>
        <input type="range" min={offLabel ? 0 : range.min} max={range.max} step={step} value={offLabel ? stored : shown}
          onChange={(event) => { const v = event.target.valueAsNumber; set(name, offLabel && v < range.min ? 0 : v); }} />
        <small>{help}</small>
      </label>
    );
  };
  const select = (name: TouchAssistNumberKey, label: string) => (
    <label>{label}
      <select value={settings[name]} onChange={(event) => set(name, Number(event.target.value))}>
        {CORNER_ACTIONS.slice(0, caps.cornerActionCount || 1).map((text, id) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
  );
  const tuned = (Object.keys(settings) as (keyof TouchAssistSettings)[])
    .some((name) => name !== "cursorInertiaDisabled" && settings[name] !== defaultTouchAssistSettings()[name]);

  return (
    <fieldset disabled={disabled}>
      <legend>角タップ・打鍵ガード・カーソル補助</legend>
      <PadDiagram settings={settings} caps={caps} />
      <p className="keymap-help">角タップ: 四隅を1本指で短くタップします。外側は左パッドの左・右パッドの右です。割り当てた角ではタップが左クリックになりません。</p>
      <div className="touch-assist-corners">
        {select("cornerTopOuterAction", "上・外側の角")}
        {select("cornerTopInnerAction", "上・内側の角")}
        {select("cornerBottomOuterAction", "下・外側の角")}
        {select("cornerBottomInnerAction", "下・内側の角")}
      </div>
      {slider("typingGuardMs", caps.typingGuardMs, 0, "打鍵ガード", "ms", 1, 50,
        "キーを押してからこの時間内に触れた指を、時間が過ぎるまでホストへ出しません。", "オフ")}
      {(caps.edgeTypingGuardMs?.max ?? 0) > 0 && <>
        {check("edgeTypingGuardDisabled", "打鍵中に外側端へ触れた指を無視する")}
        {!settings.edgeTypingGuardDisabled && <>
          {slider("edgeTypingGuardMs", caps.edgeTypingGuardMs, caps.edgeTypingGuardDefault, "キーを押してから無視する時間", "ms", 1, 50,
            "この時間内に外側端（左パッドの左端・右パッドの右端）に触れた指は、離すまで無視します。")}
          {slider("edgeGuardWidthTenthMm", caps.edgeGuardWidthTenthMm, caps.edgeGuardWidthDefault, "外側端の帯の幅", "mm", 10, 5,
            "図の塗りの範囲です。")}
        </>}
      </>}
      {check("cursorInertiaDisabled", "1本指で動かして離したとき、カーソルを慣性で進める")}
      {!settings.cursorInertiaDisabled && <>
        {slider("cursorInertiaStrengthPercent", caps.cursorInertiaStrengthPercent, caps.cursorInertiaStrengthDefault,
          "慣性で進む距離", "%", 1, 5, "大きいほど遠くまで進みます。")}
        {slider("cursorInertiaDecayPercent", caps.cursorInertiaDecayPercent, caps.cursorInertiaDecayDefault,
          "慣性の伸び", "%", 1, 1, "15 ms ごとに残る速度の割合。大きいほど長く進みます。")}
      </>}
      {slider("precisionSpeedPercent", caps.precisionSpeedPercent, 0, "指を足したときのカーソル速度", "%", 1, 5,
        "1本指でカーソルを動かしている間に別の指を置くと、置いている間だけこの速度になります。反対側のパッドでも働きます。2本を同時に置けば今までどおりスクロールです。", "オフ")}
      <div className="profile-controls">
        <button type="button" className="secondary-button" disabled={!tuned}
          onClick={() => change({ ...defaultTouchAssistSettings(), cursorInertiaDisabled: settings.cursorInertiaDisabled })}>
          この欄を既定に戻す
        </button>
      </div>
    </fieldset>
  );
}
