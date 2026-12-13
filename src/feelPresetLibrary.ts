import { defaultTrackpadSettings, TRACKPAD_SCHEMA_VERSION, validateTrackpadSettings } from "./trackpadSettingsProtocol.ts";
import type { TrackpadCapabilities, TrackpadSettings } from "./trackpadSettingsProtocol.ts";

export const PRESET_KEY = "landsfall.harbour.feel-presets.v1";
export const PRESET_NAME_LIMIT = 40;
export type FeelPreset = { name: string; settings: TrackpadSettings };
type Shelf = { items: FeelPreset[]; source: string | null; error?: string };
type Store = Pick<Storage, "getItem" | "setItem">;
const defaults = defaultTrackpadSettings();
const nameKey = (name: string) => name.trim().normalize("NFKC").toLowerCase();

export function duplicatePreset(items: FeelPreset[], name: string) {
  return items.some(item => nameKey(item.name) === nameKey(name));
}

// Browser data may outlive a firmware upgrade. Check the structure on read,
// then check each value against the connected keyboard before offering it.
function isSettings(value: unknown): value is TrackpadSettings {
  if (!value || typeof value !== "object") return false;
  const fields = value as Record<string, unknown>;
  const uint = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
  return fields.schemaVersion === TRACKPAD_SCHEMA_VERSION &&
    Object.entries(defaults).every(([key, sample]) =>
      typeof sample === "boolean" ? typeof fields[key] === "boolean" : uint(fields[key])) &&
    Object.keys(fields).every(key => Object.hasOwn(defaults, key) || (key === "scrollStartTenthsMm" && uint(fields[key])));
}

function validPresets(items: unknown): items is FeelPreset[] {
  const keys = new Set<string>();
  return Array.isArray(items) && items.every(item => {
    if (!item || typeof item.name !== "string" || !item.name.trim() || item.name.trim() !== item.name ||
        item.name.length > PRESET_NAME_LIMIT || Object.keys(item).length !== 2 || !isSettings(item.settings)) return false;
    const key = nameKey(item.name);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

export function readShelf(storage?: Store): Shelf {
  let source: string | null;
  try {
    source = (storage ?? window.localStorage).getItem(PRESET_KEY);
  } catch {
    return { items: [], source: null, error: "このブラウザの保存領域を使用できません。サイトのデータ保存設定を確認してください。" };
  }
  try {
    if (source === null) return { items: [], source };
    const items: unknown = JSON.parse(source);
    if (!validPresets(items)) throw new Error();
    return { items, source };
  } catch {
    return { items: [], source, error: "保存済みのプリセットを読み取れません。元のデータを保護するため、上書きしていません。" };
  }
}

export function writeShelf(shelf: Shelf, items: FeelPreset[], storage?: Store): Shelf {
  if (shelf.error) throw new Error(shelf.error);
  if (!validPresets(items)) throw new Error("invalid");
  const store = storage ?? window.localStorage;
  if (store.getItem(PRESET_KEY) !== shelf.source) throw new Error("stale");
  const source = JSON.stringify(items);
  store.setItem(PRESET_KEY, source);
  return { items, source };
}

// An older keyboard may have no scroll-start field. In that case a stored
// preset must not reset that setting on newer hardware, nor silently truncate
// a newer preset on an older keyboard.
export function preparePreset(preset: TrackpadSettings, current: TrackpadSettings, caps: TrackpadCapabilities) {
  const settings = { ...preset };
  if (caps.scrollStartTenthsMm && settings.scrollStartTenthsMm === undefined && current.scrollStartTenthsMm !== undefined) {
    settings.scrollStartTenthsMm = current.scrollStartTenthsMm;
  }
  const error = !isSettings(settings) || settings.schemaVersion !== caps.schemaVersion
    ? "設定形式が一致しません。"
    : settings.scrollStartTenthsMm !== undefined && !caps.scrollStartTenthsMm
      ? "このキーボードはスクロール開始距離の設定に対応していません。"
      : settings.accelerationMaxPercent < caps.accelerationMaxPercent.min &&
        settings.accelerationMaxPercent !== current.accelerationMaxPercent
        ? "加速時の最大倍率が、このキーボードの設定範囲を下回っています。"
        : validateTrackpadSettings(settings, caps);
  return { settings, error };
}

type Field = Exclude<keyof TrackpadSettings, "schemaVersion">;
const labels: Record<Field, string> = {
  cursorSensitivityPercent: "ポインター感度",
  accelerationEnabled: "加速",
  accelerationThreshold: "加速開始の閾値",
  accelerationSaturation: "加速の飽和点",
  accelerationMaxPercent: "加速時の最大倍率",
  scrollStartTenthsMm: "スクロール開始距離",
  scrollSpeedPercent: "スクロール速度",
  invertY: "縦スクロールの反転",
  invertX: "横スクロールの反転",
  inertiaEnabled: "慣性スクロール",
  inertiaInitialVelocityPercent: "慣性の初速",
  inertiaStartThreshold: "慣性開始の閾値",
  inertiaDecayPercent: "慣性の減衰率",
  inertiaMaxDurationMs: "慣性の最大持続時間",
};

function valueText(key: Field, value: TrackpadSettings[Field]) {
  if (typeof value === "boolean") return value ? "オン" : "オフ";
  if (value === undefined) return "未設定";
  if (!Number.isFinite(value)) return "未入力";
  if (key === "scrollStartTenthsMm") return (value / 10).toFixed(1) + " mm";
  if (key === "inertiaMaxDurationMs") return value === 0 ? "上限なし" : value + " ms";
  if (key === "accelerationMaxPercent" || key === "inertiaInitialVelocityPercent") return value / 100 + " 倍";
  return key.endsWith("Percent") ? value + "%" : String(value);
}

export function compareFeel(current: TrackpadSettings, preset: TrackpadSettings) {
  return (Object.keys(labels) as Field[]).filter(key => current[key] !== preset[key])
    .map(key => ({ label: labels[key], from: valueText(key, current[key]), to: valueText(key, preset[key]) }));
}
