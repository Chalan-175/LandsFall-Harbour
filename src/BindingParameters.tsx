import { holdTap } from "./holdTap.ts";
import { useId } from "react";
import type { GetBehaviorDetailsResponse as Detail } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import { keycodes, modifiers, parameters, parameterLabel } from "./keymapPresentation";

type Choice = { value: number; label: string };
type Props = {
  detail: Detail | undefined;
  binding: { param1: number; param2: number };
  layers: { id: number; name: string }[];
  onChange: (param: "param1" | "param2", value: number) => void;
};
const modifierChoices = modifiers.map((label, index) => ({ label, value: 1 << index }));

function ModifierDisclosure({ choices, value, single = false, onChange }: {
  choices: Choice[]; value: number; single?: boolean; onChange: (value: number) => void;
}) {
  const name = useId();
  const chosen = choices.filter(choice => single ? choice.value === value : !!(choice.value & value));
  const summary = chosen.map(choice => choice.label).join(" + ");
  return <details className="modifier-disclosure" open={value !== 0}>
    <summary>同時に押す修飾キー{summary ? ` · ${summary}` : ""}</summary>
    <fieldset className="modifier-options">
      <legend className="sr-only">修飾キー</legend>
      {choices.map(choice => <label key={choice.value}>
        <input type={single ? "radio" : "checkbox"} name={single ? name : undefined}
          checked={single ? choice.value === value : !!(choice.value & value)}
          onChange={() => onChange(single ? choice.value : value ^ choice.value)} />
        {choice.label}
      </label>)}
    </fieldset>
  </details>;
}

export default function BindingParameters({ detail, binding, layers, onChange }: Props) {
  const tap = holdTap(detail?.displayName ?? "");
  const gestureScroll = /^gesture scroll$/i.test(detail?.displayName ?? "");
  const order = tap || gestureScroll ? ["param2", "param1"] as const : ["param1", "param2"] as const;

  return <>{order.map(param => {
    const options = parameters(detail, param, binding.param1);
    const value = binding[param];
    if (!options.length || options.every(option => option.nil)) return null;

    const constants = options.flatMap(option => option.constant === undefined ? [] :
      [{ value: option.constant, label: option.name || String(option.constant) }]);
    if (gestureScroll && param === "param1" && constants.length === options.length) {
      const choices = constants.map(choice => ({ ...choice, label: choice.value === 0 ? "なし" :
        modifierChoices.find(modifier => modifier.value === choice.value)?.label ?? choice.label }));
      return <div className="parameter-control" key={param}>
        <ModifierDisclosure choices={choices} value={value} single onChange={next => onChange(param, next)} />
      </div>;
    }

    const hid = options.find(option => option.hidUsage)?.hidUsage;
    const layer = options.some(option => option.layerId);
    const range = options.find(option => option.range)?.range;
    const label = /^mouse key press$/i.test(detail?.displayName ?? "") ? "マウスボタン" :
      tap ? param === "param1" ? "▬ 長押し" : "● 単押し" :
      gestureScroll && param === "param2" ? "スクロール方向" :
        [...new Set(options.map(option => option.name).filter(Boolean))].join(" / ") ||
          (param === "param1" ? "キー / 操作" : "値");
    const values = hid ? [...keycodes].filter(([code]) => (code >>> 16) === 7
      ? (code & 65535) <= hid.keyboardMax : (code & 65535) <= hid.consumerMax)
      .map(([code, name]) => ({ value: code, label: name })) :
      layer ? layers.map(item => ({ value: item.id, label: `L${item.id} · ${item.name}` })) : constants;
    const selection = hid ? value & 0xffffff : value;

    return <div className="parameter-control" key={param}>
      <label>{label}
        {hid || layer || constants.length === options.length ?
          <select value={selection} onChange={event => {
            const selected = Number(event.currentTarget.value);
            onChange(param, hid ? ((value & 0xff000000) | selected) >>> 0 : selected);
          }}>
            {!values.some(option => option.value === selection) &&
              <option value={selection}>{parameterLabel(value, options, layers)}（現在値）</option>}
            {values.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select> :
          <input type="number" min={range?.min ?? 0} max={range?.max ?? 4294967295}
            value={Number.isNaN(value) ? "" : value} onChange={event => onChange(param, event.currentTarget.valueAsNumber)} />}
      </label>
      {hid && <ModifierDisclosure choices={modifierChoices} value={value >>> 24}
        onChange={mask => onChange(param, ((value & 0xffffff) | (mask << 24)) >>> 0)} />}
    </div>;
  })}</>;
}
