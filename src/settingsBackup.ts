// Every setting Harbour can read from the keyboard, in one JSON file. Each part
// is read with the same RPC its own panel uses; a part the firmware lacks, or
// refuses over the current link, is listed in `skipped` instead of failing the
// whole export. Saved values are exported, not previews.
import type { StudioRpcCall } from "./studioRpc";
import { callGestureSettings, gestureSettingsSubsystem } from "./gestureSettingsProtocol";
import type { GestureSettings } from "./gestureSettingsProtocol";
import { decodeHostBaseLayerReply, encodeHostBaseLayerRequest, HOST_BASE_LAYER_SUBSYSTEM } from "./hostBaseLayerProtocol";
import { ACTIVATION_SUBSYSTEM, decodeActivationReply, encodeActivationRequest } from "./trackpadActivationProtocol";
import type { ActivationPolicy } from "./trackpadActivationProtocol";
import { callProcessing, PROCESSING_SUBSYSTEM } from "./trackpadProcessingProtocol";
import type { ProcessingSettings } from "./trackpadProcessingProtocol";
import { decodeTrackpadReply, encodeTrackpadRequest, TRACKPAD_SUBSYSTEM, trackpadProfileLabel } from "./trackpadSettingsProtocol";
import type { TrackpadSettings } from "./trackpadSettingsProtocol";
import type { KeymapFile } from "./keymapFile";

export const SETTINGS_BACKUP_FORMAT = "landsfall-harbour-settings";
export const SETTINGS_BACKUP_VERSION = 1;

export type SettingsBackup = {
  format: typeof SETTINGS_BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  device: string | null;
  keymap: KeymapFile | null;
  /** Saved trackpad profile of each connection: USB, BT1..BTn. */
  trackpad: { profile: string; profileId: number; settings: TrackpadSettings }[];
  hostBaseLayers: { profile: string; profileId: number; baseLayerId: number }[];
  gestures: GestureSettings | null;
  activation: ActivationPolicy | null;
  processing: { side: "left" | "right"; settings: ProcessingSettings }[];
  skipped: string[];
};

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

async function payloadOf(call: StudioRpcCall, index: number, payload: Uint8Array, label: string): Promise<Uint8Array> {
  const response = await call({ custom: { call: { subsystemIndex: index, payload } } }, 6000, label);
  const reply = response.custom?.call?.payload;
  if (!reply) throw new Error(`${label}の応答がありません。`);
  return reply;
}

export async function collectSettingsBackup(call: StudioRpcCall, options: {
  device: string | null; keymap: KeymapFile | null; keymapNote: string | null;
}): Promise<SettingsBackup> {
  const backup: SettingsBackup = {
    format: SETTINGS_BACKUP_FORMAT, version: SETTINGS_BACKUP_VERSION, exportedAt: new Date().toISOString(),
    device: options.device, keymap: options.keymap,
    trackpad: [], hostBaseLayers: [], gestures: null, activation: null, processing: [], skipped: [],
  };
  if (!options.keymap) backup.skipped.push(`キーマップ: ${options.keymapNote ?? "読み込まれていません。"}`);
  const list = await call({ custom: { listCustomSubsystems: {} } }, 6000, "設定の対応確認");
  const subsystems = list.custom?.listCustomSubsystems?.subsystems ?? [];
  const indexOf = (identifier: string) => subsystems.find((item) => item.identifier === identifier)?.index;
  const part = async (label: string, identifier: string, read: (index: number) => Promise<void>) => {
    const index = indexOf(identifier);
    if (index === undefined) { backup.skipped.push(`${label}: このファームウェアにはありません。`); return; }
    try { await read(index); } catch (cause) { backup.skipped.push(`${label}: ${message(cause)}`); }
  };

  await part("トラックパッド", TRACKPAD_SUBSYSTEM, async (index) => {
    const caps = decodeTrackpadReply(await payloadOf(call, index, encodeTrackpadRequest("getCapabilities"), "トラックパッド設定"));
    if (caps.kind !== "capabilities") throw new Error("対応情報を取得できませんでした。");
    for (let id = 0; id <= caps.capabilities.bleProfileCount; id++) {
      const label = trackpadProfileLabel(id);
      try {
        const reply = decodeTrackpadReply(await payloadOf(call, index,
          encodeTrackpadRequest("getSettings", undefined, undefined, id), "トラックパッド設定"));
        if (reply.kind !== "snapshot") throw new Error(reply.kind === "error" && reply.message ? reply.message : `エラー ${reply.kind === "error" ? reply.code : ""}`);
        backup.trackpad.push({ profile: label, profileId: id, settings: reply.snapshot.saved });
      } catch (cause) {
        backup.skipped.push(`トラックパッド ${label}: ${message(cause)}`);
      }
    }
  });

  await part("接続先ごとのベースレイヤー", HOST_BASE_LAYER_SUBSYSTEM, async (index) => {
    const caps = decodeHostBaseLayerReply(await payloadOf(call, index, encodeHostBaseLayerRequest("getCapabilities"), "ベースレイヤー設定"));
    if (caps.kind !== "capabilities") throw new Error("対応情報を取得できませんでした。");
    for (let id = 0; id <= caps.capabilities.bleProfileCount; id++) {
      const label = trackpadProfileLabel(id);
      try {
        const reply = decodeHostBaseLayerReply(await payloadOf(call, index,
          encodeHostBaseLayerRequest("getSettings", id), "ベースレイヤー設定"));
        if (reply.kind !== "snapshot") throw new Error(`エラー ${reply.kind === "error" ? reply.code : ""}`);
        backup.hostBaseLayers.push({ profile: label, profileId: id, baseLayerId: reply.snapshot.savedBaseLayerId });
      } catch (cause) {
        backup.skipped.push(`ベースレイヤー ${label}: ${message(cause)}`);
      }
    }
  });

  await part("ジェスチャー", gestureSettingsSubsystem, async (index) => {
    backup.gestures = (await callGestureSettings(call, index, 0)).saved;
  });

  await part("トラックパッドの有効レイヤー", ACTIVATION_SUBSYSTEM, async (index) => {
    const reply = decodeActivationReply(await payloadOf(call, index, encodeActivationRequest("getSettings"), "有効レイヤー設定"));
    if (reply.kind !== "snapshot") throw new Error(`エラー ${reply.kind === "error" ? reply.code : ""}`);
    backup.activation = reply.snapshot.saved;
  });

  await part("座標補正・IIR", PROCESSING_SUBSYSTEM, async (index) => {
    for (const [side, name] of [[0, "left"], [1, "right"]] as const) {
      try {
        const snapshot = await callProcessing(call, index, side, 0);
        if (snapshot.hasSaved) backup.processing.push({ side: name, settings: snapshot.saved });
        else backup.skipped.push(`座標補正・IIR ${name === "left" ? "左" : "右"}: 保存された値がありません（既定値で動作中）。`);
      } catch (cause) {
        backup.skipped.push(`座標補正・IIR ${name === "left" ? "左" : "右"}: ${message(cause)}`);
      }
    }
  });
  return backup;
}

function download(body: unknown, name: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2) + "\n"], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSettingsBackup(backup: SettingsBackup): void {
  const device = String(backup.device ?? "keyboard").replace(/[^\w.-]+/g, "_").slice(0, 40);
  const stamp = backup.exportedAt.slice(0, 19).replace(/[:T]/g, "-");
  download(backup, `landsfall-settings-${device}-${stamp}.json`);
}

/** The keymap part of a full backup, so the keymap importer reads either file. */
export function keymapFromBackup(input: unknown): unknown {
  const data = input as Partial<SettingsBackup> | null;
  if (data?.format !== SETTINGS_BACKUP_FORMAT) return input;
  if (!data.keymap) throw new Error("この設定ファイルにはキーマップが含まれていません。");
  return data.keymap;
}

const TRACKPAD_FILE_FORMAT = "landsfall-harbour-trackpad";

export function downloadTrackpadFile(settings: TrackpadSettings, profileLabel: string): void {
  download({ format: TRACKPAD_FILE_FORMAT, version: 1, profile: profileLabel, settings }, `landsfall-trackpad-${profileLabel}.json`);
}

/** Copies the values of `source` whose type matches `template`, one level of nested objects deep. */
function mergeTyped<T extends object>(template: T, source: Record<string, unknown>, nested: boolean): T {
  const result = { ...template } as Record<string, unknown>;
  for (const [key, current] of Object.entries(template)) {
    if (key === "schemaVersion" || !(key in source)) continue;
    const value = source[key];
    if (nested && typeof current === "object" && current !== null) {
      if (typeof value !== "object" || value === null) throw new Error(`設定ファイルの ${key} の値が不正です。`);
      result[key] = mergeTyped(current, value as Record<string, unknown>, false);
      continue;
    }
    if (typeof value !== typeof current || (typeof value === "number" && (!Number.isInteger(value) || value < 0))) {
      throw new Error(`設定ファイルの ${key} の値が不正です。`);
    }
    result[key] = value;
  }
  return result as T;
}

/** Reads a trackpad file, or the profile `profileLabel` of a full backup, into the
 * shape of `template`; values the file lacks keep the template's. */
export function parseTrackpadFile(text: string, template: TrackpadSettings, profileLabel: string): TrackpadSettings {
  let data: { format?: unknown; version?: unknown; settings?: unknown; trackpad?: unknown };
  try { data = JSON.parse(text); } catch { throw new Error("JSON として読み取れませんでした。"); }
  let source: unknown = data?.settings;
  if (data?.format === SETTINGS_BACKUP_FORMAT) {
    const entry = (data as Partial<SettingsBackup>).trackpad?.find((item) => item.profile === profileLabel);
    if (!entry) throw new Error(`この設定ファイルには ${profileLabel} のトラックパッド設定が含まれていません。`);
    source = entry.settings;
  } else if (data?.format !== TRACKPAD_FILE_FORMAT || data.version !== 1) {
    throw new Error("LandsFall Harbour の設定ファイルではありません。");
  }
  if (typeof source !== "object" || !source) throw new Error("設定ファイルにトラックパッド設定がありません。");
  return mergeTyped(template, source as Record<string, unknown>, true);
}

export function pickJsonText(): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      file.text().then((text) => resolve({ name: file.name, text }), reject);
    };
    input.click();
  });
}
