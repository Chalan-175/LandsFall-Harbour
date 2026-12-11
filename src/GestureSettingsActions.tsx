import { useContext, useRef, useState, useSyncExternalStore } from "react";
import { SettingsEditsContext } from "./settingsEdits";
import { canEditSettings, gestureEditIds, runSettingsEdits } from "./settingsEditOperations";
import type { SettingsEditChoice } from "./settingsEditOperations";

type Props = { visible: boolean; pendingKeymap: number; invalidKeymap: number; keymapMessage: string | null };
const noSubscription = () => () => {};
const emptySnapshot = () => 0;

export default function GestureSettingsActions({ visible, pendingKeymap, invalidKeymap, keymapMessage }: Props) {
  const registry = useContext(SettingsEditsContext);
  useSyncExternalStore(registry?.subscribe ?? noSubscription, registry?.snapshot ?? emptySnapshot);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; failed: boolean } | null>(null);
  const running = useRef(false);
  const pending = gestureEditIds.flatMap(id => {
    const edit = registry?.edits.get(id);
    return edit?.dirty ? [edit] : [];
  });
  const ready = (choice: SettingsEditChoice) =>
    pending.length > 0 && pending.every(edit => canEditSettings(edit, choice));

  async function run(choice: SettingsEditChoice) {
    if (!registry || running.current || !ready(choice)) return;
    running.current = true;
    setBusy(true);
    setResult(null);
    try {
      const outcome = await runSettingsEdits(registry.edits, gestureEditIds, choice);
      const verb = choice === "save" ? "保存" : "破棄";
      const completed = outcome.completed.length ? `${outcome.completed.join("と")}を${verb}しました。` : "";
      setResult({ text: outcome.failed
        ? `${completed}${outcome.failed}の${verb}に失敗しました。`
        : completed, failed: !!outcome.failed });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (!visible && !pending.length && !busy) return null;
  return <div className="panel-actions" aria-label="ジェスチャーの変更">
    <span role="status">{busy ? "処理中…" : pendingKeymap ? `キーマップの未反映 ${pendingKeymap} 件` :
      pending.length ? "未保存の変更あり" : "保存済み"}</span>
    <button type="button" className="primary-button" disabled={busy || !ready("save")} onClick={() => void run("save")}>保存</button>
    <button type="button" className="secondary-button" disabled={busy || !ready("discard")} onClick={() => void run("discard")}>破棄</button>
    {invalidKeymap > 0 && <p role="status" className="keymap-help">未反映のうち {invalidKeymap} 件に有効な値を入力してください。</p>}
    {result?.text && (result.failed || !pending.length) && <p role={result.failed ? "alert" : "status"} className="keymap-help">{result.text}</p>}
    {keymapMessage && (!result || result.failed) && <p role="status" className="keymap-help">{keymapMessage}</p>}
  </div>;
}
