export type SettingsEdit = {
  label: string;
  dirty: boolean;
  canSave: boolean;
  canDiscard: boolean;
  save: () => Promise<boolean>;
  discard: () => Promise<boolean>;
};

export type SettingsEditChoice = "save" | "discard";
export const gestureEditIds = ["gesture-settings", "keymap"] as const;

export function canEditSettings(edit: SettingsEdit, choice: SettingsEditChoice) {
  return choice === "save" ? edit.canSave : edit.canDiscard;
}

export async function runSettingsEdits(
  edits: ReadonlyMap<string, SettingsEdit>, ids: readonly string[], choice: SettingsEditChoice,
  current: () => boolean = () => true,
) {
  const pending = ids.flatMap(id => {
    const edit = edits.get(id);
    return edit?.dirty ? [{ id, label: edit.label, ready: canEditSettings(edit, choice) }] : [];
  });
  const completed: string[] = [];
  const blocked = pending.find(edit => !edit.ready);
  if (blocked) return { completed, failed: blocked.label };
  for (const { id, label } of pending) {
    if (!current()) return { completed, failed: label };
    const edit = edits.get(id);
    if (edit && !edit.dirty) continue;
    try {
      if (!edit || !canEditSettings(edit, choice) || !await edit[choice]()) {
        return { completed, failed: label };
      }
    } catch {
      return { completed, failed: label };
    }
    completed.push(label);
  }
  return { completed, failed: null };
}
