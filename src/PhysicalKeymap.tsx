import { useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import type { Keymap, PhysicalLayouts } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import KeyBindingLegend from "./KeyBindingLegend";
import { bindingLabel, describeBinding } from "./keymapPresentation";
import { adjacentKey } from "./keymapFocus";

type Binding = Keymap["layers"][number]["bindings"][number];

type Props = {
  keys: PhysicalLayouts["layouts"][number]["keys"];
  layer: Keymap["layers"][number];
  layers: Keymap["layers"];
  details: Record<number, GetBehaviorDetailsResponse>;
  drafts: Map<number, Binding>;
  previous: Record<string, Binding>;
  selected: number | null;
  highlights: ReadonlySet<number>;
  disabled: boolean;
  onSelect: (index: number) => void;
};

export default function PhysicalKeymap({ keys, layer, layers, details, drafts, previous, selected, highlights, disabled, onSelect }: Props) {
  const [cursor, setCursor] = useState(selected ?? 0);
  useEffect(() => { if (selected !== null) setCursor(selected); }, [selected]);
  const maxX = Math.max(...keys.map(key => key.x + key.width));
  const maxY = Math.max(...keys.map(key => key.y + key.height));

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const { key, currentTarget, altKey, metaKey, ctrlKey, shiftKey } = event;
    if (altKey || metaKey || ctrlKey || shiftKey ||
        (key !== "ArrowUp" && key !== "ArrowDown" && key !== "ArrowLeft" && key !== "ArrowRight")) return;
    event.preventDefault();
    const buttons = Array.from(currentTarget.parentElement!.querySelectorAll("button"));
    const points = buttons.map(button => {
      const rect = button.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    buttons[adjacentKey(points, index, key)]?.focus();
  }

  return <div className="keymap-layout-scroll" role="group" aria-label="物理キー配置" aria-describedby="keymap-navigation">
    <div className="physical-layout" style={{ aspectRatio: `${maxX} / ${maxY}` }}>
      {keys.map((key, index) => {
        const draft = drafts.get(index);
        const binding = draft ?? layer.bindings[index];
        const detail = details[binding.behaviorId];
        const changed = !!previous[`${layer.id}:${index}`];
        const editStatus = draft ? "（未反映・未保存）" : changed ? "（未保存）" : "";
        const label = describeBinding(bindingLabel(binding, detail, layers)) + editStatus + (highlights.has(index) ? "（検索に一致）" : "");
        return <button key={index} type="button" className={draft || changed ? "physical-key unsaved" : "physical-key"}
          data-match={highlights.has(index) || undefined} aria-label={label} title={label} aria-pressed={selected === index} disabled={disabled}
          tabIndex={index === Math.min(cursor, keys.length - 1) ? 0 : -1}
          onFocus={() => setCursor(index)} onKeyDown={event => moveFocus(event, index)}
          onClick={event => {
            const keyboard = event.detail === 0;
            onSelect(index);
            requestAnimationFrame(() => {
              const editor = document.querySelector(".keymap-panel .binding-editor");
              if (keyboard) editor?.querySelector("select")?.focus({ preventScroll: true });
              const layout = document.querySelector(".keymap-layout-scroll");
              if (editor && layout) editor.scrollIntoView({
                block: editor.getBoundingClientRect().left < layout.getBoundingClientRect().right ? "start" : "nearest", inline: "nearest",
              });
            });
          }}
          style={{
            left: `${key.x / maxX * 100}%`, top: `${key.y / maxY * 100}%`,
            width: `${key.width / maxX * 100}%`, height: `${key.height / maxY * 100}%`,
            transform: `rotate(${key.r / 100}deg)`,
            transformOrigin: `${(key.rx - key.x) / key.width * 100}% ${(key.ry - key.y) / key.height * 100}%`,
          }}>
          <strong aria-hidden="true"><KeyBindingLegend label={bindingLabel(binding, detail, layers, true)} /></strong>
        </button>;
      })}
    </div>
  </div>;
}
