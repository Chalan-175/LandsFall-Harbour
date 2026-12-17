import EdgeTriggerEditor from "./EdgeTriggerEditor";
import type { EdgeTrigger } from "./gestureSettingsProtocol";
import { useState } from "react";
import type { CSSProperties, PointerEvent } from "react";
import type { PhysicalLayouts } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import {
  gestureRegionDefault, gestureRegionMin, gestureRegionMax, gestureSharedRegionValueCount,
  cornerTravelDefault, cornerTravelMin, cornerTravelMax,
} from "./gestureSettingsProtocol";
import {
  gestureRegionOnPad, gestureRegions, padWidthMm, padHeightMm, regionBounds, regionIndices, resizeRegion,
} from "./gestureRegionGeometry";
import { singleTapPositions, singleTapBindingCount, enabledGesturePads, gestureGroups, gesturePair, gesturePairName, gestureRegionIndex,
  cornerTapForSwipe, directionalTipTapBindingCount, gestureRegionPositions, tipTapPositions } from "./trackpadGestures";

const threeFingerPositions = gestureGroups[0].gestures.map(gesture => gesture.position);
const threeFingerDragName = "3本指ドラッグ";

type Key = PhysicalLayouts["layouts"][number]["keys"][number];
type DiagramProps = {
  cutout?: boolean;
  layouts: PhysicalLayouts | null; sideMask: number | null; values?: number[]; disabled: boolean; showExtended: boolean;
  showRotation: boolean; gestureBindingCount: number; mirrored: boolean; threeFingerDrag: boolean; selected: number | null; onSelect: (position: number) => void;
  onChange: (values: number[]) => void; unsaved: ReadonlySet<number>; selectionDisabled: boolean;
};

function GestureIcon({ position, children, selected, onSelect, disabled, unsaved, mirrored, style, side,
  drag = false }:
  { position: number; children: string; selected: number | null; onSelect: (position: number) => void;
    disabled: boolean; unsaved: ReadonlySet<number>; mirrored: boolean; style?: CSSProperties; side?: string; drag?: boolean }) {
  const pair = drag ? threeFingerPositions : gesturePair(position);
  const label = drag ? threeFingerDragName : gesturePairName(position, mirrored);
  const tap = cornerTapForSwipe(position);
  const changed = pair.some(item => unsaved.has(item)) || (tap !== undefined && unsaved.has(tap));
  return <button type="button" className={`gesture-region-icon${changed ? " unsaved" : ""}`}
    style={style} aria-pressed={selected !== null && pair.includes(selected)} disabled={disabled}
    aria-label={`${side ? `${side}パッド・` : ""}${label}${changed ? "（未保存）" : ""}`}
    title={label} onClick={() => onSelect(position)}><span aria-hidden="true">{children}</span></button>;
}

function PhysicalPad({ cutout, keys, side, values, selected, disabled, onChange, onSelect, showExtended, showRotation,
  mirrored, unsaved, selectionDisabled, threeFingerDrag }: Omit<DiagramProps, "layouts" | "sideMask"> & { keys: Key[]; side: "左" | "右" }) {
  const row = keys.slice(0, 6);
  const padX = Math.min(...row.map(key => key.x)), padY = Math.min(...row.map(key => key.y));
  const padWidth = Math.max(...row.map(key => key.x + key.width)) - padX;
  const padHeight = padWidth * padHeightMm / padWidthMm;
  const left = Math.min(padX, ...keys.map(key => key.x)) - 35;
  const top = Math.min(padY, ...keys.map(key => key.y)) - 35;
  const width = Math.max(padX + padWidth, ...keys.map(key => key.x + key.width)) - left + 35;
  const height = Math.max(padY + padHeight, ...keys.map(key => key.y + key.height)) - top + 35;
  if (!Number.isFinite(padWidth) || padWidth <= 0 || width <= 0 || height <= 0) return null;
  const place = (x: number, y: number, w: number, h: number) => ({
    left: `${(x - left) / width * 100}%`, top: `${(y - top) / height * 100}%`,
    width: `${w / width * 100}%`, height: `${h / height * 100}%`,
  });
  const regions = gestureRegions.map((_, index) => gestureRegionOnPad(index, mirrored, side === "右"));
  if (cutout) regions[7].cutout = true;
  const activeIndex = selected === null ? -1 : gestureRegionIndex(selected);
  const active = regions[activeIndex];
  const bounds = active && values ? regionBounds(active, values) : null;
  const marker = { selected, onSelect, disabled: selectionDisabled, unsaved, mirrored, side };
  function resize(event: PointerEvent<HTMLSpanElement>) {
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!active || !values || !rect?.width || !rect.height) return;
    onChange(resizeRegion(active, values, (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height));
  }
  const anchor = (value: "start" | "center" | "end") => value === "start" ? 8 : value === "end" ? 92 : 50;
  return <figure className="gesture-region-half">
    <figcaption>{side}トラックパッド</figcaption>
    <div className="gesture-region-keymap" style={{aspectRatio: `${width} / ${height}`}}>
      {keys.map((key, i) => <span key={i} aria-hidden="true" className="gesture-region-key"
        style={{...place(key.x, key.y, key.width, key.height), transform: `rotate(${key.r / 100}deg)`,
          transformOrigin: `${(key.rx - key.x) / key.width * 100}% ${(key.ry - key.y) / key.height * 100}%`}} />)}
      <div className="gesture-pad-overlay" style={place(padX, padY, padWidth, padHeight)}>
        {showExtended && values && regions.map((region, index) => {
          const rect = regionBounds(region, values);
          return <span key={region.label} aria-hidden="true"
            className={activeIndex === index || (values.length === gestureSharedRegionValueCount && activeIndex >= 4 && index >= 4)
              ? "gesture-region-fill active" : "gesture-region-fill"}
            style={{left: `${rect.left}%`, top: `${rect.top}%`, width: `${rect.width}%`, height: `${rect.height}%`}} />;
        })}
        {showExtended && regions.map((region, index) => {
          const position = gestureRegionPositions[index][0];
          return <GestureIcon key={position} position={position} {...marker}
            style={{left: `${anchor(region.x)}%`, top: `${region.cutout ? 67 : anchor(region.y)}%`}}>{region.arrow}</GestureIcon>;
        })}
        <div className="gesture-pad-center">
          {gestureGroups.map(group => {
            const drag = group.fingers === 3 && threeFingerDrag;
            return <div className="gesture-pad-group" key={group.fingers}
              aria-label={drag ? threeFingerDragName : `${group.fingers}本指スワイプ`}>
              <span className={`gesture-fingers fingers-${group.fingers}`} aria-hidden="true">
                <b>{group.fingers}</b>{Array.from({length: group.fingers}, (_, i) => <i key={i} />)}
              </span>
              {drag ? <GestureIcon position={group.gestures[0].position} drag {...marker}>✥</GestureIcon> : <>
                <GestureIcon position={group.gestures[0].position} {...marker}>↔</GestureIcon>
                <GestureIcon position={group.gestures[1].position} {...marker}>↕</GestureIcon>
              </>}
            </div>;
          })}
          {showExtended && <div className="gesture-pad-group pinch" aria-label="2本指ジェスチャー">
            <GestureIcon position={70} {...marker}>→←</GestureIcon>
            {showRotation && <GestureIcon position={72} {...marker}>↻</GestureIcon>}
          </div>}
        </div>
        {showExtended && !disabled && active && bounds && <span aria-hidden="true" className="gesture-region-handle"
          style={{
            "--gesture-resize-cursor": active.x === "center" ? "ns-resize" : active.y === "center" ? "ew-resize"
              : active.x === active.y ? "nwse-resize" : "nesw-resize",
            left: `${active.x === "start" ? bounds.left + bounds.width : active.x === "end" ? bounds.left : 64}%`,
            top: `${active.y === "start" ? bounds.height : active.y === "end" ? bounds.top : 64}%`,
          } as CSSProperties}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event);
          }} />}
      </div>
    </div>
  </figure>;
}

export default function GestureRegionEditor({ layouts, sideMask, ...props }: DiagramProps) {
  const [preferredSide, setPreferredSide] = useState<"左" | "右">("左");
  const enabledSides = enabledGesturePads(sideMask);
  const side = enabledSides.includes(preferredSide) ? preferredSide : enabledSides[0];
  const keys = layouts?.layouts[layouts.activeLayoutIndex]?.keys.slice(0, 50) ?? [];
  const hasKeys = keys.length === 50;
  if (!side) {
    return <p role="status">{sideMask === null ? "使用するトラックパッドを確認しています。"
      : "「有効レイヤー」でトラックパッドを有効にしてください。"}</p>;
  }
  const sidePicker = enabledSides.length > 1 && hasKeys && <label className="gesture-pad-picker">表示するパッド
    <select value={side} onChange={event => setPreferredSide(event.currentTarget.value === "左" ? "左" : "右")}>
      {enabledSides.map(item => <option key={item} value={item}>{item}</option>)}
    </select>
  </label>;
  return <section className="gesture-region-editor" aria-label="物理キー配置でジェスチャーを選択">
    {sidePicker}
    {hasKeys ? <div className="gesture-region-diagrams">
      <PhysicalPad key={side} side={side} keys={keys.slice(side === "左" ? 0 : 25, side === "左" ? 25 : 50)}
        {...props} />
    </div> : <>
      <p role="status">物理キー配置を取得できません。一覧からジェスチャーを選択できます。</p>
      <div className="gesture-region-list">
        {Array.from({length: props.showRotation ? 24 : props.showExtended ? 22 : 8}, (_, index) => 50 + index)
          .filter(position => gesturePair(position)[0] === position &&
            (!props.threeFingerDrag || !threeFingerPositions.includes(position) || position === threeFingerPositions[0]))
          .map(position => {
            const tap = cornerTapForSwipe(position);
            const drag = props.threeFingerDrag && position === threeFingerPositions[0];
            const pair = drag ? threeFingerPositions : gesturePair(position);
            return <button key={position}
              className={`gesture-cell${pair.some(item => props.unsaved.has(item)) || (tap !== undefined && props.unsaved.has(tap)) ? " unsaved" : ""}`}
              type="button" aria-pressed={props.selected !== null && pair.includes(props.selected)}
              disabled={props.selectionDisabled} onClick={() => props.onSelect(position)}>
              {drag ? threeFingerDragName : gesturePairName(position, props.mirrored)}
            </button>;
          })}
      </div>
    </>}
    {props.gestureBindingCount === singleTapBindingCount && <div className="gesture-region-list">
      {singleTapPositions.map(position =>
        <button key={position} type="button"
          className={`gesture-cell${props.unsaved.has(position) ? " unsaved" : ""}`}
          aria-pressed={props.selected === position}
          disabled={props.selectionDisabled} onClick={() => props.onSelect(position)}>
          {gesturePairName(position, props.mirrored)}
        </button>)}
    </div>}
    {tipTapPositions.filter(([position]) => position < props.gestureBindingCount).map(pair =>
      <button key={pair[0]} type="button"
        className={`gesture-cell${pair.some(position => props.unsaved.has(position)) ? " unsaved" : ""}`}
        aria-pressed={pair.some(position => position === props.selected)}
        disabled={props.selectionDisabled} onClick={() => props.onSelect(pair[0])}>
        {props.gestureBindingCount >= directionalTipTapBindingCount ? gesturePairName(pair[0], props.mirrored) : "TipTap"}
      </button>)}
  </section>;
}

type ThresholdProps = { selected: number; values: number[]; disabled: boolean; mirrored: boolean;
  onChange: (values: number[]) => void; edgeTriggers?: EdgeTrigger[];
  onEdgeTriggersChange: (triggers: EdgeTrigger[]) => void; cornerTravel?: number;
  onCornerTravelChange: (travel: number) => void };

export function GestureRegionControls({ selected, values, disabled, mirrored, onChange, edgeTriggers,
  onEdgeTriggersChange, cornerTravel, onCornerTravelChange }: ThresholdProps) {
  const index = gestureRegionIndex(selected);
  if (index < 0) return null;
  const region = gestureRegionOnPad(index, mirrored);
  const sharedCorners = values.length === gestureSharedRegionValueCount;
  const sharedEdges = edgeTriggers?.length === 2;
  const triggerIndex = sharedEdges ? Math.floor(index / 2) : index;
  const triggerLabel = sharedEdges ? (index < 2 ? "上辺・下辺" : mirrored ? "内側・外側" : "左辺・右辺") : region.label;
  const [x, y] = regionIndices(region, sharedCorners);
  const controls = [[x, "横幅"], [y, "縦幅"]] as const;
  return <section className="edge-trigger-editor" aria-label="開始判定領域と発動条件">
    <h3>開始判定領域</h3>
    <div className="gesture-region-fields">
      {controls.map(([slot, label]) => slot !== null && <label key={label}>
        {sharedCorners && index >= 4 ? "四隅共通" : region.label}の{label} <output>{values[slot] / 2} mm</output>
        <input type="range" min={gestureRegionMin} max={gestureRegionMax} step={1}
          value={values[slot]} aria-valuetext={`${values[slot] / 2} mm`} disabled={disabled}
          onChange={event => {
            const next = [...values];
            next[slot] = event.currentTarget.valueAsNumber;
            onChange(next);
          }} />
      </label>)}
    </div>
    <button className="secondary-button" type="button"
      disabled={disabled || controls.every(([slot]) => slot === null || values[slot] === gestureRegionDefault)}
      onClick={() => onChange(values.map((value, slot) =>
        slot === x || slot === y ? gestureRegionDefault : value))}>この開始領域を初期値に戻す</button>
    {index < 4 && edgeTriggers && <EdgeTriggerEditor
      label={triggerLabel} vertical={index >= 2} value={edgeTriggers[triggerIndex]} disabled={disabled}
      onChange={value => onEdgeTriggersChange(edgeTriggers.map((trigger, i) => triggerIndex === i ? value : trigger))} />}
    {index >= 4 && <section className="edge-trigger-editor" aria-label="角の発動条件">
      <h3>角の発動条件{sharedCorners ? "（四隅共通）" : ""}</h3>
      <p className="keymap-help">横と縦ともに中心へ向かい、移動の比が1:3〜3:1で発動します。</p>
      {cornerTravel !== undefined ? <div className="gesture-region-fields edge-trigger-fields">
        <label>発動距離（横と縦の合計） <output>{cornerTravel / 2} mm</output>
          <input type="range" min={cornerTravelMin} max={cornerTravelMax} value={cornerTravel}
            aria-valuetext={`${cornerTravel / 2} mm`} disabled={disabled}
            onChange={event => onCornerTravelChange(event.currentTarget.valueAsNumber)} />
        </label>
        <button className="secondary-button" type="button" disabled={disabled || cornerTravel === cornerTravelDefault}
          onClick={() => onCornerTravelChange(cornerTravelDefault)}>角の発動距離を初期値に戻す</button>
      </div> : <p className="keymap-help">発動距離は12 mmです。</p>}
    </section>}
  </section>;
}
