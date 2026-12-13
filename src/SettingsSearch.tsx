import { useEffect, useRef, useState } from "react";
import HarbourIcon from "./HarbourIcon";
import MaterialIcon from "./MaterialIcon";
import { searchDestinations } from "./navigation";
import type { HarbourRoute } from "./navigation";

type Props = {
  route: HarbourRoute;
  navigate: (next: HarbourRoute) => void;
  busy: boolean;
  trialRunning: boolean;
  dirty: ReadonlySet<HarbourRoute>;
};

export default function SettingsSearch({ route, navigate, busy, trialRunning, dirty }: Props) {
  const disabled = busy || trialRunning;
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = searchDestinations(query);
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";

  function open() {
    if (disabled || document.querySelector("dialog[open]")) return;
    setQuery("");
    setActive(0);
    dialog.current?.showModal();
    input.current?.focus();
    dialog.current?.querySelector('[role="listbox"]')?.scrollTo(0, 0);
  }

  function choose(next: HarbourRoute) {
    if (disabled || !dialog.current?.open) return;
    // Restore focus before the leave guard opens its own dialog.
    dialog.current.close();
    navigate(next);
  }

  useEffect(() => {
    const element = dialog.current;
    if (disabled) { element?.close(); return; }
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey ||
          event.ctrlKey === event.metaKey || event.key.toLowerCase() !== "k") return;
      const target = event.target;
      if (document.querySelector("dialog[open]") || (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest("input, textarea, select, [role=textbox]")))) return;
      event.preventDefault();
      open();
    };
    const close = () => element?.close();
    window.addEventListener("keydown", keydown);
    window.addEventListener("hashchange", close);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("hashchange", close);
      close();
    };
  }, [disabled]);

  useEffect(() => {
    if (dialog.current?.open) {
      document.getElementById("setting-option-" + active)?.scrollIntoView({ block: "nearest" });
    }
  }, [query, active]);

  return <>
    {/* Keep the trigger focusable during the leave confirmation so Escape
        can restore focus to it. A running key trial still disables it outright. */}
    <button className="settings-search-trigger" type="button" disabled={trialRunning} aria-disabled={disabled}
      aria-label="設定を検索" aria-haspopup="dialog" aria-keyshortcuts="Meta+k Control+k"
      title={`設定を検索（${shortcut}）`} onClick={open}>
      <HarbourIcon name="search" /><span>設定を検索</span><kbd>{shortcut}</kbd>
    </button>
    <dialog className="settings-search" aria-label="設定を検索" ref={dialog}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className="settings-search-input">
        <HarbourIcon name="search" />
        <input type="text" placeholder="設定名・キーワード" aria-label="設定を検索" role="combobox"
          aria-autocomplete="list" aria-controls="setting-options" aria-expanded="true" autoComplete="off"
          aria-activedescendant={results[active] && "setting-option-" + active} ref={input} value={query}
          onChange={event => { setQuery(event.currentTarget.value); setActive(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !results.length) return;
            if (event.key === "Enter" && results[active]) {
              event.preventDefault();
              choose(results[active].route);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive(index => (index + step + results.length) % results.length);
            }
          }} />
        <button type="button" className="chrome-button" aria-label="検索を閉じる" onClick={() => dialog.current?.close()}>
          <MaterialIcon name="close" />
        </button>
      </div>
      <ul id="setting-options" role="listbox" aria-label="設定の候補">
        {results.map((item, index) =>
          <li key={item.route} id={"setting-option-" + index} role="option" aria-selected={active === index}
            onMouseMove={() => setActive(index)} onClick={() => choose(item.route)}>
            <HarbourIcon name={item.route} />
            <div>
              <strong>{item.label}</strong><span className="search-group">{item.group}</span>
              {dirty.has(item.route) && <span className="search-pending">未保存</span>}
              <p>{item.description}</p>
            </div>
            {route === item.route && <span className="search-current">表示中</span>}
            {active === index && <HarbourIcon name="enter" />}
          </li>)}
      </ul>
      <div className="search-footer">
        <span role="status">{results.length ? `${results.length} 件` : "該当する設定がありません。別の言葉で検索してください。"}</span>
        {results.length > 0 && <span>↑ ↓ で選択　Enter で開く　Esc で閉じる</span>}
      </div>
    </dialog>
  </>;
}
