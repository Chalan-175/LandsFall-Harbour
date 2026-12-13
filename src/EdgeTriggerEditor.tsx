import type { PointerEvent } from "react";
import { edgeCrossMin, edgeTravelMax, edgeTravelMin, edgeTriggerDefault } from "./gestureSettingsProtocol";
import type { EdgeTrigger } from "./gestureSettingsProtocol";
import { edgePlotPoint, edgeTriggerAtPoint, edgeTriggerZones } from "./edgeTriggerGeometry";

type Props = { label: string; vertical: boolean; value: EdgeTrigger; disabled: boolean;
  onChange: (value: EdgeTrigger) => void };

export default function EdgeTriggerEditor({ label, vertical, value, disabled, onChange }: Props) {
  const [left, top] = edgePlotPoint(-value.travel, -value.cross, vertical);
  const [right, bottom] = edgePlotPoint(value.travel, value.cross, vertical);
  const defaulted = value.travel === edgeTriggerDefault.travel && value.cross === edgeTriggerDefault.cross;

  function resize(event: PointerEvent<HTMLSpanElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (rect?.width && rect.height) {
      const next = edgeTriggerAtPoint((event.clientX - rect.left) / rect.width,
        (event.clientY - rect.top) / rect.height, vertical);
      if (next.travel !== value.travel || next.cross !== value.cross) onChange(next);
    }
  }

  return <section className="edge-trigger-editor" aria-label={`${label}の発動条件`}>
    <h3>{label}の発動条件</h3>
    <p className="keymap-help">接触開始点を中心に、太線の方向に進んで青い領域に入ると発動します。白いハンドルで距離と直交方向の許容ずれを調整できます。</p>
    <div className="edge-trigger-layout">
      <div className="edge-trigger-plot" role="img" aria-label={`発動距離 ${value.travel / 2} mm、発動距離での直交方向の許容ずれ ${value.cross / 2} mm`}>
        {edgeTriggerZones(value, vertical).map(clipPath =>
          <span key={clipPath} className="edge-trigger-zone" style={{ clipPath }} aria-hidden="true" />)}
        <span className="edge-trigger-axis x" /><span className="edge-trigger-axis y" />
        <span className={`edge-trigger-frame ${vertical ? "vertical" : "horizontal"}`}
          style={{ left: `${left}%`, top: `${top}%`, width: `${right - left}%`, height: `${bottom - top}%` }} />
        <span className="edge-trigger-origin" title="接触開始点" />
        <span className={`edge-trigger-arrow ${vertical ? "up" : "left"}`} aria-hidden="true">{vertical ? "↑" : "←"}</span>
        <span className={`edge-trigger-arrow ${vertical ? "down" : "right"}`} aria-hidden="true">{vertical ? "↓" : "→"}</span>
        {!disabled && <span className="gesture-region-handle edge-trigger-handle" aria-hidden="true"
          style={{ left: `${right}%`, top: `${bottom}%` }}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
          }} onPointerMove={resize} />}
      </div>
      <div className="gesture-region-fields edge-trigger-fields">
        <label>発動距離 <span aria-hidden="true">{value.travel / 2} mm</span>
          <input type="range" min={edgeTravelMin} max={edgeTravelMax} value={value.travel} disabled={disabled}
            aria-valuetext={`${value.travel / 2} mm`} onChange={event => {
              const travel = event.currentTarget.valueAsNumber;
              onChange({ travel, cross: Math.min(value.cross, travel) });
            }} />
        </label>
        <label>発動距離での許容ずれ <span aria-hidden="true">{value.cross / 2} mm</span>
          <input type="range" min={edgeCrossMin} max={value.travel} value={value.cross} disabled={disabled}
            aria-valuetext={`${value.cross / 2} mm`} onChange={event => onChange({ ...value,
              cross: event.currentTarget.valueAsNumber })} />
        </label>
        <button className="secondary-button" type="button" disabled={disabled || defaulted}
          onClick={() => onChange(edgeTriggerDefault)}>発動条件を初期値に戻す</button>
      </div>
    </div>
  </section>;
}
