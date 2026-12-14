// Keymap export/import as a JSON file. Imported bindings become unsaved
// drafts; behaviors are matched by display name so files survive firmware
// builds that renumber behavior ids.
import { landsfallPhysicalKeyCount } from "./trackpadGestures.ts";
import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { BehaviorParameterValueDescription, GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";

type Binding = Keymap["layers"][number]["bindings"][number];
type Details = Record<number, GetBehaviorDetailsResponse>;
type Names = Record<number, string>;

/** The app's own binding helpers, so imports follow the editor's rules. */
export type KeymapFileDeps = {
  parameters: (detail: GetBehaviorDetailsResponse | undefined, param: "param1" | "param2", first: number) => BehaviorParameterValueDescription[];
  validBinding: (binding: Binding, detail: GetBehaviorDetailsResponse | undefined) => boolean;
  equalBinding: (a: Binding, b: Binding) => boolean;
};

export type KeymapFile = {
  format: string;
  version: number;
  exportedAt: string;
  device: string | null;
  layers: { index: number; id: number; name: string;
    bindings: { behavior: string | null; behaviorId: number; param1: number; param2: number }[] }[];
};

export type KeymapImportPlan = {
  drafts: { layerId: number; keyPosition: number; binding: Binding }[];
  nameDrafts: Record<number, string>;
  unknown: Set<string>;
  invalid: number;
  extraLayers: number;
  keyMismatch: number;
};

const FORMAT = "landsfall-harbour-keymap";
const VERSION = 1;
const MAX_FILE_BYTES = 1024 * 1024;
const isParam = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 4294967295;

export function buildKeymapFile(data: Keymap, details: Details, names: Names, device: string | null): KeymapFile {
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    device,
    layers: data.layers.map((layer, index) => ({
      index,
      id: layer.id,
      name: layer.name ?? "",
      bindings: layer.bindings.map((b) => ({
        behavior: details[b.behaviorId]?.displayName ?? names[b.behaviorId] ?? null,
        behaviorId: b.behaviorId,
        param1: b.param1,
        param2: b.param2,
      })),
    })),
  };
}

export function downloadKeymapFile(file: KeymapFile): void {
  const device = String(file.device ?? "keyboard").replace(/[^\w.-]+/g, "_").slice(0, 40);
  const stamp = file.exportedAt.slice(0, 19).replace(/[:T]/g, "-");
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2) + "\n"], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `keymap-${device}-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The parsed file, or null when the picker was dismissed. */
export function pickKeymapFile(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      if (f.size > MAX_FILE_BYTES) return reject(new Error("ファイルが大きすぎます。"));
      f.text()
        .then((text) => {
          try { resolve(JSON.parse(text)); } catch { reject(new Error("JSON として読み取れないファイルです。")); }
        })
        .catch(() => reject(new Error("ファイルを読み込めませんでした。")));
    });
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

export function planKeymapImport(input: unknown, data: Keymap, details: Details, names: Names,
                                 deps: KeymapFileDeps): KeymapImportPlan {
  const file = input as Partial<KeymapFile> | null;
  if (!file || file.format !== FORMAT || !Array.isArray(file.layers)) {
    throw new Error("LandsFall Harbour のキーマップファイルではありません。");
  }
  if (file.version !== VERSION) throw new Error(`対応していないファイル形式です (version ${file.version})。`);
  const fileLayers = file.layers;

  // Behavior IDs are not stable across builds. Do not guess when a display
  // name is missing, or when the target lists the same name for two actions.
  const byName = new Map<string, number | null>();
  for (const [id, d] of Object.entries(details)) {
    const name = d?.displayName || names[Number(id)];
    if (name) byName.set(name, byName.has(name) ? null : Number(id));
  }

  // Layer-id parameters (&mo, &lt, &to ...) follow layer order, not raw ids.
  const layerIdMap = new Map<number, number>();
  const seen = new Set<number>();
  fileLayers.forEach((l, i) => {
    if (!l || !isParam(l.id) || seen.has(l.id) || l.index !== i || !Array.isArray(l.bindings)) {
      throw new Error(`レイヤー ${i} の番号またはキー割り当てが不正です。`);
    }
    seen.add(l.id);
    const cur = data.layers[i];
    if (cur) layerIdMap.set(l.id, cur.id);
  });
  const isLayerParam = (detail: GetBehaviorDetailsResponse, key: "param1" | "param2", param1: number) =>
    deps.parameters(detail, key, param1).some((d) => d.layerId !== undefined);

  const result: KeymapImportPlan = {
    drafts: [], nameDrafts: {}, unknown: new Set(), invalid: 0,
    extraLayers: Math.max(0, fileLayers.length - data.layers.length), keyMismatch: 0,
  };
  const maxName = data.maxLayerNameLength || 20;

  data.layers.forEach((cur, i) => {
    const src = fileLayers[i];
    if (!src) return;
    if (src.bindings.length !== cur.bindings.length) result.keyMismatch++;
    const name = typeof src.name === "string" ? src.name.trim().slice(0, maxName) : "";
    if (name && name !== cur.name) result.nameDrafts[cur.id] = name;

    cur.bindings.forEach((old, pos) => {
      const b = src.bindings[pos];
      if (pos >= src.bindings.length) return;
      if (typeof b?.behavior !== "string" || !b.behavior) { result.invalid++; return; }
      const id = byName.get(b.behavior);
      if (id == null) { result.unknown.add(b.behavior); return; }
      if (b.behavior === "Gesture Scroll" && pos < landsfallPhysicalKeyCount) { result.invalid++; return; }
      const detail = details[id];
      let { param1, param2 } = b;
      if (!detail || !isParam(param1) || !isParam(param2)) { result.invalid++; return; }
      if (isLayerParam(detail, "param1", param1)) {
        const mapped = layerIdMap.get(param1);
        if (mapped === undefined) { result.invalid++; return; }
        param1 = mapped;
      }
      if (isLayerParam(detail, "param2", param1)) {
        const mapped = layerIdMap.get(param2);
        if (mapped === undefined) { result.invalid++; return; }
        param2 = mapped;
      }
      const binding: Binding = { behaviorId: id, param1, param2 };
      if (!deps.validBinding(binding, detail)) { result.invalid++; return; }
      if (!deps.equalBinding(old, binding)) result.drafts.push({ layerId: cur.id, keyPosition: pos, binding });
    });
  });
  return result;
}

export function keymapImportChanges(r: KeymapImportPlan): string {
  const names = Object.keys(r.nameDrafts).length;
  const parts = [];
  if (r.drafts.length) parts.push(`割り当て ${r.drafts.length} 件`);
  if (names) parts.push(`レイヤー名 ${names} 件`);
  return parts.join("と");
}

export function keymapImportNotes(r: KeymapImportPlan): string {
  const parts = [];
  if (r.extraLayers) parts.push(`接続先にない ${r.extraLayers} レイヤーは対象外です。`);
  if (r.keyMismatch) parts.push(`${r.keyMismatch} レイヤーでキー数が異なります。`);
  if (r.unknown.size) parts.push(`未対応または特定できない動作 ${r.unknown.size} 種類は対象外です。`);
  if (r.invalid) parts.push(`無効な割り当て ${r.invalid} 件は対象外です。`);
  return parts.join(" ");
}

export function keymapImportSummary(r: KeymapImportPlan): string {
  const changes = keymapImportChanges(r);
  const summary = changes
    ? `${changes}を読み込みました。反映後に内容を確認し、「保存」または「破棄」を選んでください。`
    : "読み込める範囲に変更はありません。";
  const unknown = r.unknown.size ? `未対応または特定できない動作: ${[...r.unknown].slice(0, 5).map(name => name.slice(0, 40)).join(", ")}。` : "";
  return [summary, keymapImportNotes(r), unknown].filter(Boolean).join(" ");
}
