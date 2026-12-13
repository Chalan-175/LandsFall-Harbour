import { useEffect, useId, useRef, useState } from "react";
import { compareFeel, duplicatePreset, PRESET_KEY, PRESET_NAME_LIMIT, preparePreset, readShelf, writeShelf } from "./feelPresetLibrary";
import type { FeelPreset } from "./feelPresetLibrary";
import type { TrackpadCapabilities, TrackpadSettings } from "./trackpadSettingsProtocol";
import "./trackpadPresets.css";

type Props = {
  target: string;
  draft: TrackpadSettings;
  caps: TrackpadCapabilities | null;
  pending: string | null;
  blocked: string | null;
  onApply: (settings: TrackpadSettings) => void;
};

export default function TrackpadPresets({ target, draft, caps, pending, blocked, onApply }: Props) {
  const [shelf, setShelf] = useState(() => readShelf());
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const select = useRef<HTMLSelectElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const infoId = useId();
  const preset = shelf.items.find(item => item.name === selected);
  const choice = preset && caps ? preparePreset(preset.settings, draft, caps) : null;
  const changes = choice ? compareFeel(draft, choice.settings) : [];
  const duplicate = duplicatePreset(shelf.items, name);
  const canAdd = !!caps && !!name.trim() && name.length <= PRESET_NAME_LIMIT && !duplicate && !blocked;
  const canApply = !blocked && !pending && !!choice && !choice.error && changes.length > 0;

  function reload() {
    setShelf(readShelf());
    setSelected("");
    setDeleting(false);
    setError("");
    setNotice("");
  }

  useEffect(() => {
    setNotice("");
    setError("");
    setDeleting(false);
  }, [target]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === PRESET_KEY || event.key === null) reload();
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function persist(items: FeelPreset[]) {
    try {
      setShelf(writeShelf(shelf, items));
      setError("");
      return true;
    } catch (cause) {
      if (cause instanceof Error && cause.message === "stale") {
        reload();
        setError("プリセットが別のタブで更新されました。内容を確認してもう一度操作してください。");
      } else if (cause instanceof Error && cause.message === "invalid") {
        setError("この設定形式では登録できません。状態を再読み込みしてください。");
      } else {
        setError("このブラウザに変更を記録できません。空き容量とサイトのデータ保存設定を確認してください。");
      }
      return false;
    }
  }

  function remove() {
    if (!preset || !persist(shelf.items.filter(item => item !== preset))) return;
    setNotice(`「${preset.name}」をこのブラウザから削除しました。`);
    setSelected("");
    setDeleting(false);
    requestAnimationFrame(() => (select.current ?? nameInput.current)?.focus());
  }

  function add() {
    if (!canAdd) return;
    const entry = { name: name.trim(), settings: { ...draft } };
    if (!persist([...shelf.items, entry])) return;
    setNotice(`「${entry.name}」をこのブラウザに登録しました。`);
    setSelected(entry.name);
    setDeleting(false);
    setName("");
  }

  return <details className="feel-presets" hidden={!caps}
    onToggle={event => { if (!event.currentTarget.open) setDeleting(false); }}>
    <summary>操作感プリセット<span>このブラウザ{!shelf.error && ` · ${shelf.items.length} 件`}</span></summary>
    {shelf.error ? <div className="feel-presets-row">
      <p className="error" role="alert">{shelf.error}</p>
      <button type="button" className="text-button" onClick={reload}>読み込み直す</button>
    </div> : <>
      <p>{target} 用の編集値を登録します。登録や比較だけではキーボードの設定は変わりません。</p>
      <form className="feel-presets-row" onSubmit={event => { event.preventDefault(); add(); }}>
        <label>プリセット名
          <input ref={nameInput} aria-label="プリセット名" value={name} type="text" autoComplete="off" maxLength={PRESET_NAME_LIMIT}
            placeholder="例：作業用・ゆっくり" aria-invalid={duplicate}
            onChange={event => { setName(event.currentTarget.value); setNotice(""); setError(""); }} />
        </label>
        <button type="submit" className="secondary-button" disabled={!canAdd}>このブラウザに登録</button>
      </form>
      {duplicate && <p className="notice" role="status">同じ名前があります。別の名前で登録してください。</p>}
      {blocked && <p className="notice">{blocked}</p>}
      {shelf.items.length > 0 && <>
        <div className="feel-presets-row">
          <label>比較するプリセット
            <select aria-label="比較するプリセット" value={selected} ref={select} onChange={event => {
              setSelected(event.currentTarget.value); setDeleting(false); setError(""); setNotice("");
            }}>
              <option value="">登録した操作感を選択</option>
              {shelf.items.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
            </select>
          </label>
          {preset && !deleting && <button type="button" className="text-button" onClick={() => {
            setDeleting(true); setNotice(""); setError("");
          }}>削除…</button>}
        </div>
        {deleting && preset ? <div className="feel-presets-delete" onKeyDown={event => {
          if (event.key === "Escape") { setDeleting(false); select.current?.focus(); }
        }}>
          <p>「{preset.name}」をこのブラウザから削除しますか？</p>
          <div className="feel-presets-row">
            <button type="button" className="secondary-button" autoFocus
              onClick={() => { setDeleting(false); select.current?.focus(); }}>キャンセル</button>
            <button type="button" className="text-button" onClick={remove}>削除する</button>
          </div>
        </div> : choice && preset && <>
          {choice.error && <p className="error" role="alert">このプリセットは反映できません。{choice.error}</p>}
          {caps?.scrollStartTenthsMm && preset.settings.scrollStartTenthsMm === undefined &&
            <p>スクロール開始距離は登録時に含まれていないため、現在の値を維持します。</p>}
          <p role="status">{changes.length
            ? `「${preset.name}」と ${target} 用の編集値の違い：${changes.length} 件`
            : `「${preset.name}」と ${target} 用の編集値は同じです。`}</p>
          {changes.length > 0 && <>
            <table aria-label="操作感の違い">
              <thead><tr><th scope="col">設定項目</th><th scope="col">{target} <span>編集値</span></th><th scope="col">登録値</th></tr></thead>
              <tbody>{changes.map(change => <tr key={change.label}>
                <th scope="row">{change.label}</th><td>{change.from}</td><td>{change.to}</td>
              </tr>)}</tbody>
            </table>
            <div className="feel-presets-row">
              <p id={infoId}>{pending ?? "一時反映すると USB 接続のまま試せます。キーボードに残すには下の「保存」を押してください。"}</p>
              <button type="button" className="secondary-button" disabled={!canApply} aria-describedby={infoId}
                onClick={() => {
                  if (!canApply) return;
                  setNotice(""); setError("");
                  select.current?.focus();
                  onApply(choice.settings);
                }}>
                {target} 用に一時反映
              </button>
            </div>
          </>}
        </>}
      </>}
      {notice && <p role="status" className="settings-status">{notice}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </>}
  </details>;
}
