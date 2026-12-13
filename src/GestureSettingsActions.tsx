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
  const canSave = ready("save");
  const acknowledgedKeymap = canSave && !registry?.edits.get("gesture-settings")?.dirty;
  const feedback = invalidKeymap > 0 ? `${invalidKeymap} 件の入力を確認してください。`
    : result?.text && (result.failed || !pending.length) ? result.text
    : keymapMessage && pendingKeymap ? keymapMessage
    : pending.length ? `対象：${pending.map(edit => edit.label).join("、")}${canSave ? "。保存すると再起動後も残ります。" : ""}`
    : "発動設定と全レイヤーのキー割り当てが対象です。";
  return <div className="panel-actions" aria-label="ジェスチャーの変更">
    <span className="action-feedback" role="status">
      <strong className={pending.length ? "pending-text" : undefined}>
        {busy ? "処理中…" : pendingKeymap ? `キーマップの未反映 ${pendingKeymap} 件` :
          acknowledgedKeymap ? "本体に反映済み・未保存" : pending.length ? "未保存の変更あり" : "未保存の変更なし"}
      </strong>
      <span className={invalidKeymap || result?.failed ? "error-text" : undefined}>{feedback}</span>
    </span>
    <button type="button" className="primary-button" disabled={busy || !canSave} onClick={() => void run("save")}>保存</button>
    <button type="button" className="secondary-button" disabled={busy || !ready("discard")} onClick={() => void run("discard")}>破棄</button>
    {pending.length > 0 && keymapMessage && keymapMessage !== feedback && (!result || result.failed) &&
      <p role="status" className="keymap-help">{keymapMessage}</p>}
  </div>;
}
