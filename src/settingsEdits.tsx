import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { runSettingsEdits } from "./settingsEditOperations";
import type { SettingsEdit, SettingsEditChoice } from "./settingsEditOperations";

export function createSettingsRegistry() {
  const edits = new Map<string, SettingsEdit>();
  const listeners = new Set<() => void>();
  let version = 0;
  function notify() {
    version++;
    listeners.forEach(listener => listener());
  }
  return {
    edits,
    update(id: string, edit: SettingsEdit) {
      const previous = edits.get(id);
      edits.set(id, edit);
      if (!previous || previous.dirty !== edit.dirty || previous.canSave !== edit.canSave ||
          previous.canDiscard !== edit.canDiscard || previous.label !== edit.label) notify();
    },
    remove(id: string) {
      if (edits.delete(id)) notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => version,
  };
}

export const SettingsEditsContext = createContext<ReturnType<typeof createSettingsRegistry> | null>(null);
export const SettingsTransitionContext = createContext<(() => Promise<boolean>) | null>(null);

export function useSettingsEdit(id: string, edit: SettingsEdit) {
  const registry = useContext(SettingsEditsContext);
  useLayoutEffect(() => {
    registry?.update(id, edit);
  });
  useLayoutEffect(() => () => { registry?.remove(id); }, [registry, id]);
}

// A rejected draft is kept in the form. Changing it permits a new attempt.
export function useAutoApply<T>(draft: T, ready: boolean, apply: () => Promise<boolean>) {
  const latest = useRef(apply);
  const attempted = useRef<{ draft: T } | null>(null);
  useLayoutEffect(() => { latest.current = apply; });
  useEffect(() => {
    if (!ready || (attempted.current && Object.is(attempted.current.draft, draft))) return;
    const timer = window.setTimeout(() => {
      attempted.current = { draft };
      void latest.current().then(success => {
        if (success && Object.is(attempted.current?.draft, draft)) attempted.current = null;
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draft, ready]);
}

export function useSettingsLeave(registry: ReturnType<typeof createSettingsRegistry>) {
  const { edits } = registry;
  const [prompt, setPrompt] = useState<{ ids: string[]; destination: "画面" | "接続" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  useSyncExternalStore(registry.subscribe, () => prompt ? registry.snapshot() : 0);
  const resolve = useRef<((result: boolean) => void) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!prompt) {
      dialog.current?.close();
      return;
    }
    dialog.current?.showModal();
    // React's autoFocus runs while the dialog is still hidden.
    dialog.current?.querySelector<HTMLButtonElement>(".dialog-cancel")?.focus();
  }, [prompt]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (![...edits.values()].some(edit => edit.dirty)) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edits]);

  function finish(result: boolean) {
    resolve.current?.(result);
    resolve.current = null;
    setPrompt(null);
    setBusy(false);
    setFailure("");
  }

  function confirmLeave(destination: "画面" | "接続" = "画面", selected?: readonly string[]) {
    if (resolve.current) return Promise.resolve(false);
    const ids = (selected ?? [...edits.keys()]).filter(id => edits.get(id)?.dirty);
    if (!ids.length) return Promise.resolve(true);
    setPrompt({ ids, destination });
    return new Promise<boolean>(done => { resolve.current = done; });
  }

  const pending = prompt?.ids.map(id => edits.get(id)).filter(edit => edit?.dirty) ?? [];
  async function proceed(choice: SettingsEditChoice) {
    const request = resolve.current;
    if (busy || !prompt || !request) return;
    // A lock notification or USB disconnect invalidates the whole request,
    // including any remaining writes and callbacks from the previous session.
    const current = () => resolve.current === request;
    setBusy(true);
    setFailure("");
    try {
      const result = await runSettingsEdits(edits, prompt.ids, choice, current);
      if (!current()) return;
      if (result.failed) {
        const verb = choice === "save" ? "保存" : "破棄";
        const completed = result.completed.length ? `${result.completed.join("、")}を${verb}しました。` : "";
        setFailure(`${completed}${result.failed}を${verb}できませんでした。`);
        return;
      }
      finish(true);
    } catch {
      if (current()) setFailure("変更を処理できませんでした。");
    } finally {
      if (current()) setBusy(false);
    }
  }

  // Read the current entries on click as an in-flight write can settle while
  // the modal is open. Failure keeps the destination pending until canceled.
  const modal = <dialog ref={dialog} className="settings-leave-dialog" aria-labelledby="settings-leave-title"
    onCancel={event => { event.preventDefault(); if (!busy) finish(false); }}>
    {prompt && <>
      <h2 id="settings-leave-title">未保存の変更があります</h2>
      <p>{pending.map(edit => edit?.label).join("、")}</p>
      <p>{prompt.destination === "接続" ? "切断する前に変更をどうしますか？" : "画面を離れる前に変更をどうしますか？"}</p>
      {!failure && pending.some(edit => !edit?.canSave) && <p role="status">反映待ち、または保存できない設定があります。</p>}
      {failure && <p role="alert" className="error">{failure}キャンセルして設定の状態を確認してください。</p>}
      <div className="panel-actions">
        <button type="button" className="primary-button" disabled={busy || (!!failure && !pending.length) || pending.some(edit => !edit?.canSave)} onClick={() => void proceed("save")}>保存して{prompt.destination === "接続" ? "切断" : "離れる"}</button>
        <button type="button" className="secondary-button" disabled={busy || (!!failure && !pending.length) || pending.some(edit => !edit?.canDiscard)} onClick={() => void proceed("discard")}>破棄して{prompt.destination === "接続" ? "切断" : "離れる"}</button>
        <button type="button" className="secondary-button dialog-cancel" disabled={busy} onClick={() => finish(false)}>キャンセル</button>
      </div>
    </>}
  </dialog>;

  return { modal, confirmLeave, cancelLeave: () => finish(false), dialogOpen: !!prompt };
}
