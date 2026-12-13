import { useId, useRef, useState } from "react";
import type { GetBehaviorDetailsResponse as Detail } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import { keycodes, matchesKeySearch, modifiers, parameters, parameterLabel } from "./keymapPresentation";

type Choice = { value: number; label: string };
type Props = {
  detail: Detail | undefined;
  binding: { param1: number; param2: number };
  layers: { id: number; name: string }[];
  onChange: (param: "param1" | "param2", value: number) => void;
};
const modifierChoices = modifiers.map((label, index) => ({ label, value: 1 << index }));

function KeyChoice({ label, choices, value, currentLabel, onChange }: {
  label: string; choices: Choice[]; value: number; currentLabel: string; onChange: (value: number) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const filtered = query ? choices.filter(option => matchesKeySearch(option.label, query)) : choices;
  return <div className="key-choice">
    <div>
      <label htmlFor={id}>{label}</label>
      <button className="text-button" type="button" ref={toggle} aria-expanded={query !== null}
        onClick={() => setQuery(query === null ? "" : null)}>{query === null ? "絞り込み" : "絞り込みを閉じる"}</button>
    </div>
    {query !== null && <>
      <input type="search" autoFocus aria-label={`${label}の候補を絞り込み`} placeholder="例：Enter、矢印、音量"
        value={query} onChange={event => setQuery(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          setQuery(null);
          toggle.current?.focus();
        }} />
      <span role="status">{filtered.length ? `候補 ${filtered.length} 件。下の一覧から選択` : "該当なし。別の言葉で検索してください。"}</span>
    </>}
    <select id={id} value={value} onChange={event => {
      setQuery(null);
      onChange(Number(event.currentTarget.value));
    }}>
      {!filtered.some(option => option.value === value) &&
        <option value={value}>{currentLabel}（現在値）</option>}
      {filtered.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </div>;
}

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
  const tap = /^(mod|layer)[ -]?tap$/i.test(detail?.displayName ?? "");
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
    const label = tap ? param === "param1" ? "▬ 長押し" : "● 単押し" :
      gestureScroll && param === "param2" ? "スクロール方向" :
        [...new Set(options.map(option => option.name).filter(Boolean))].join(" / ") ||
          (param === "param1" ? "キー / 操作" : "値");
    const values = hid ? [...keycodes].filter(([code]) => (code >>> 16) === 7
      ? (code & 65535) <= hid.keyboardMax : (code & 65535) <= hid.consumerMax)
      .map(([code, name]) => ({ value: code, label: name })) :
      layer ? layers.map(item => ({ value: item.id, label: `L${item.id} · ${item.name}` })) : constants;
    const selection = hid ? value & 0xffffff : value;

    return <div className="parameter-control" key={param}>
      {hid ? <KeyChoice label={label} choices={values} value={selection}
        currentLabel={keycodes.get(selection) ?? parameterLabel(value, options, layers)}
        onChange={selected => onChange(param, ((value & 0xff000000) | selected) >>> 0)} />
        : <label>{label}
        {layer || constants.length === options.length ?
          <select value={selection} onChange={event => onChange(param, Number(event.currentTarget.value))}>
            {!values.some(option => option.value === selection) &&
              <option value={selection}>{parameterLabel(value, options, layers)}（現在値）</option>}
            {values.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select> :
          <input type="number" min={range?.min ?? 0} max={range?.max ?? 4294967295}
            aria-invalid={!Number.isInteger(value) || value < (range?.min ?? 0) || value > (range?.max ?? 4294967295)}
            value={Number.isNaN(value) ? "" : value} onChange={event => onChange(param, event.currentTarget.valueAsNumber)} />}
      </label>}
      {hid && <ModifierDisclosure choices={modifierChoices} value={value >>> 24}
        onChange={mask => onChange(param, ((value & 0xffffff) | (mask << 24)) >>> 0)} />}
    </div>;
  })}</>;
}
