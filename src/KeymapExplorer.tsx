import { useMemo, useRef, useState } from "react";
import type { Keymap, PhysicalLayouts } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import HarbourIcon from "./HarbourIcon";
import MaterialIcon from "./MaterialIcon";
import PhysicalKeymap from "./PhysicalKeymap";
import { findAssignments, physicalKeyCount } from "./assignmentSearch";
import type { BindingDraft } from "./assignmentSearch";

type Props = {
  layers: Keymap["layers"];
  layer: Keymap["layers"][number];
  label: string;
  layout: PhysicalLayouts["layouts"][number];
  details: Record<number, GetBehaviorDetailsResponse>;
  drafts: BindingDraft[];
  previous: Record<string, BindingDraft["binding"]>;
  selected: number | null;
  disabled: boolean;
  busy: boolean;
  onSelect: (position: number) => void;
  onJump: (layerIndex: number, position: number) => void;
};

export default function KeymapExplorer({ layers, layer, label, layout, details, drafts, previous, selected,
  disabled, busy, onSelect, onJump }: Props) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { matches, skipped } = useMemo(() => findAssignments(query, layers, layout.keys.length, details, drafts),
    [query, layers, layout.keys.length, details, drafts]);
  const current = matches.findIndex(hit => hit.layerId === layer.id && hit.position === selected);
  const highlights = new Set(matches.filter(hit => hit.layerId === layer.id).map(hit => hit.position));
  const layerDrafts = new Map(drafts.filter(draft => draft.layerId === layer.id)
    .map(draft => [draft.keyPosition, draft.binding]));
  const searching = !!query.trim();
  const canJump = matches.length > 0 && !disabled && !busy;

  function jump(step: 1 | -1) {
    if (!canJump) return;
    const index = current === -1 ? step === 1 ? 0 : matches.length - 1 : (current + step + matches.length) % matches.length;
    const hit = matches[index];
    const layerIndex = layers.findIndex(item => item.id === hit.layerId);
    if (layerIndex < 0) return;
    onJump(layerIndex, hit.position);
    requestAnimationFrame(() => {
      document.querySelector('.layer-tab-select[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
      document.querySelector('.keymap-layout-scroll [aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  return <>
    <div className="keymap-context">
      <div className="layer-context">
        <strong>L{layer.id} · {label}</strong>
        <span>物理配置：{layout.name}</span>
        <span className="keymap-overflow-hint">左右にスクロールできます</span>
      </div>
      <div className="assignment-search" role="search" aria-label="キーの割り当て">
        <div className="assignment-input">
          <HarbourIcon name="search" />
          <input ref={input} type="text" placeholder="全レイヤーの割り当てを検索" aria-label="全レイヤーの割り当てを検索"
            autoComplete="off" spellCheck={false} value={query} onChange={event => setQuery(event.target.value)}
            aria-describedby="assignment-help" onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") { event.preventDefault(); setQuery(""); }
              if (event.key === "Enter") { event.preventDefault(); jump(event.shiftKey ? -1 : 1); }
            }} />
          {query && <button className="chrome-button" aria-label="割り当ての検索をクリア" type="button"
            onClick={() => { setQuery(""); input.current?.focus(); }}><MaterialIcon name="close" /></button>}
        </div>
        {searching && <div className="assignment-step">
          <span role="status" aria-atomic="true">
            {matches.length ? current === -1 ? matches.length + " 件" : (current + 1) + " / " + matches.length : "該当なし"}
            {current >= 0 && <span className="sr-only"> L{layer.id} · {label}、{matches[current].label}</span>}
          </span>
          <button className="chrome-button" type="button" aria-label="前の割り当て" title="前の割り当て（Shift + Enter）"
            disabled={!canJump} onClick={() => jump(-1)}><MaterialIcon name="arrow_upward" /></button>
          <button className="chrome-button" type="button" aria-label="次の割り当て" title="次の割り当て（Enter）"
            disabled={!canJump} onClick={() => jump(1)}><MaterialIcon name="arrow_downward" /></button>
        </div>}
        <span className="sr-only" id="assignment-help">Enter で次へ、Shift と Enter で前へ移動します。Esc で検索を解除します。</span>
      </div>
      {skipped > 0 && <span className="assignment-skipped">物理配置と一致しない {skipped} レイヤーは検索対象外です。</span>}
    </div>
    <PhysicalKeymap key={layer.id} keys={layout.keys.slice(0, physicalKeyCount(layer.bindings.length, layout.keys.length))}
      layer={layer} layers={layers} details={details} drafts={layerDrafts} previous={previous} selected={selected}
      highlights={highlights} disabled={disabled} onSelect={onSelect} />
  </>;
}
