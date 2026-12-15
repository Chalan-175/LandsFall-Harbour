// Touch-assist controls inside the trackpad "操作感" panel. The parent renders
// this only for firmware that reports the touch assists.
import type { NumericRange, TrackpadCapabilities, TrackpadSettings } from "./trackpadSettingsProtocol";
import { defaultTouchAssistSettings, equalTouchAssistSettings } from "./touchAssist";
import type { TouchAssistFlagKey, TouchAssistNumberKey, TouchAssistSettings } from "./touchAssist";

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
  const defaults = defaultTouchAssistSettings(caps);
  const settings = { ...defaults, ...draft.touchAssist };
  const set = <K extends keyof TouchAssistSettings>(name: K, value: TouchAssistSettings[K]) =>
    change({ ...draft.touchAssist, [name]: value });
  const check = (name: TouchAssistFlagKey, label: string) => (
    <label className="settings-check"><input type="checkbox" checked={!settings[name]}
      onChange={(event) => set(name, !event.target.checked)} /> {label}</label>
  );
  /** 0 is the firmware default; with offLabel, 0 is "off" instead. */
  const slider = (name: TouchAssistNumberKey, range: NumericRange | null, fallback: number, label: string,
                  unit: string, scale: number, step: number, help: string, offLabel?: string) => {
    if (!range || range.max <= 0) return null;
    const stored = settings[name] ?? 0, shown = stored || fallback;
    // Off sits one keyboard step below the minimum, even for a 10–90% range with step 5.
    const min = offLabel ? Math.max(0, range.min - step) : range.min;
    const text = stored === 0 && offLabel ? offLabel
      : `${(shown / scale).toFixed(scale > 1 ? 1 : 0)} ${unit}${stored === 0 ? "（既定）" : ""}`;
    return (
      <label className="settings-range-control">
        <span>{label} <strong>{text}</strong></span>
        <input type="range" aria-valuetext={text} min={min} max={range.max} step={step}
          value={offLabel && !stored ? min : shown}
          onChange={(event) => { const v = event.target.valueAsNumber; set(name, offLabel && v < range.min ? 0 : v); }} />
        <small>{help}</small>
      </label>
    );
  };
  const tuned = !equalTouchAssistSettings(settings, defaults);

  return (
    <fieldset disabled={disabled}>
      <legend>カーソル補助</legend>
      {caps.supportsCursorInertia && check("cursorInertiaDisabled", "1本指で動かして離したとき、カーソルを慣性で進める")}
      {caps.supportsCursorInertia && !settings.cursorInertiaDisabled && <>
        {slider("cursorInertiaStrengthPercent", caps.cursorInertiaStrengthPercent, caps.cursorInertiaStrengthDefault,
          "慣性で進む距離", "%", 1, 5, "大きいほど遠くまで進みます。")}
        {slider("cursorInertiaDecayPercent", caps.cursorInertiaDecayPercent, caps.cursorInertiaDecayDefault,
          "慣性の伸び", "%", 1, 1, "15 ms ごとに残る速度の割合。大きいほど長く進みます。")}
      </>}
      {slider("precisionSpeedPercent", caps.precisionSpeedPercent, 0, "指を足したときのカーソル速度", "%", 1, 5,
        "1本指でカーソルを動かしている間に別の指を置くと、置いている間だけこの速度になります。反対側のパッドでも働きます。2本を同時に置けば今までどおりスクロールです。", "オフ")}
      <div className="profile-controls">
        <button type="button" className="secondary-button" disabled={!tuned}
          onClick={() => change(defaults)}>
          この欄を既定に戻す
        </button>
      </div>
    </fieldset>
  );
}
