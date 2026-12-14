// Every setting Harbour can read from the keyboard, in one JSON file. Each part
// is read with the same RPC its own panel uses; a part the firmware lacks, or
// refuses over the current link, is listed in `skipped` instead of failing the
// whole export. Saved values are exported, not previews.
import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { StudioRpcCall } from "./studioRpc";
import { callGestureSettings, gestureSettingsSubsystem } from "./gestureSettingsProtocol.ts";
import type { GestureSettings } from "./gestureSettingsProtocol.ts";
import { decodeHostBaseLayerReply, encodeHostBaseLayerRequest, HOST_BASE_LAYER_SUBSYSTEM } from "./hostBaseLayerProtocol.ts";
import { ACTIVATION_SUBSYSTEM, decodeActivationReply, encodeActivationRequest, validateActivationPolicy } from "./trackpadActivationProtocol.ts";
import type { ActivationPolicy } from "./trackpadActivationProtocol.ts";
import { callProcessing, PROCESSING_SUBSYSTEM } from "./trackpadProcessingProtocol.ts";
import type { ProcessingSettings } from "./trackpadProcessingProtocol.ts";
import { DEFAULT_SCROLL_START_TENTHS_MM, TRACKPAD_SCHEMA_VERSION, decodeTrackpadReply,
  encodeTrackpadRequest, TRACKPAD_SUBSYSTEM, trackpadProfileLabel, validateTrackpadSettings } from "./trackpadSettingsProtocol.ts";
import type { TrackpadCapabilities, TrackpadSettings } from "./trackpadSettingsProtocol.ts";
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

// A transport failure or a new connection invalidates the entire export.
// Missing individual subsystems or failed snapshots are reported in skipped.
class BackupStopped extends Error {}

export async function collectSettingsBackup(rpc: StudioRpcCall, options: {
  device: string | null;
  isCurrent: () => boolean;
  buildKeymap: (data: Keymap) => KeymapFile;
}): Promise<SettingsBackup> {
  const requireCurrent = () => {
    if (!options.isCurrent()) throw new BackupStopped("接続または編集状態が変わったため、書き出しを中止しました。");
  };
  const call: StudioRpcCall = async (...args) => {
    requireCurrent();
    const response = await rpc(...args).catch(() => {
      throw new BackupStopped("通信を確認できなかったため、書き出しを中止しました。再接続してください。");
    });
    requireCurrent();
    return response;
  };
  const requireClean = async () => {
    const result = await call({ keymap: { checkUnsavedChanges: true } }, 8000, "未保存状態の確認");
    if (result.keymap?.checkUnsavedChanges !== false) {
      throw new BackupStopped("キーマップの保存を確認できません。未保存の変更を保存または破棄してからお試しください。");
    }
  };
  // Studio exposes only the live keymap. Never use a cached edit, or read
  // during a temporary remap. A missing dirty flag is not a clean bill of health.
  await requireClean();
  const live = (await call({ keymap: { getKeymap: true } }, 8000, "キーマップ取得")).keymap?.getKeymap;
  if (!live?.layers.length) throw new BackupStopped("キーマップを取得できないため、書き出しを中止しました。");
  await requireClean();
  const backup: SettingsBackup = {
    format: SETTINGS_BACKUP_FORMAT, version: SETTINGS_BACKUP_VERSION, exportedAt: new Date().toISOString(),
    device: options.device, keymap: options.buildKeymap(live),
    trackpad: [], hostBaseLayers: [], gestures: null, activation: null, processing: [], skipped: [],
  };
  const skip = (label: string, cause: unknown) => {
    if (cause instanceof BackupStopped) throw cause;
    backup.skipped.push(`${label}: ${message(cause)}`);
  };
  const list = await call({ custom: { listCustomSubsystems: {} } }, 6000, "設定の対応確認");
  const subsystems = list.custom?.listCustomSubsystems?.subsystems;
  if (!subsystems) throw new BackupStopped("設定の対応情報を取得できなかったため、書き出しを中止しました。");
  const indexOf = (identifier: string) => subsystems.find((item) => item.identifier === identifier)?.index;
  const part = async (label: string, identifier: string, read: (index: number) => Promise<void>) => {
    const index = indexOf(identifier);
    if (index === undefined) { backup.skipped.push(`${label}: このファームウェアにはありません。`); return; }
    try { await read(index); } catch (cause) { skip(label, cause); }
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
        if (reply.snapshot.profileId !== id) throw new Error("要求と異なる接続先の応答です。");
        const settings = savedTrackpadSettings(reply.snapshot.saved, caps.capabilities);
        backup.trackpad.push({ profile: label, profileId: id, settings });
      } catch (cause) {
        skip(`トラックパッド ${label}`, cause);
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
        if (reply.snapshot.profileId !== id) throw new Error("要求と異なる接続先の応答です。");
        backup.hostBaseLayers.push({ profile: label, profileId: id, baseLayerId: reply.snapshot.savedBaseLayerId });
      } catch (cause) {
        skip(`ベースレイヤー ${label}`, cause);
      }
    }
  });

  await part("ジェスチャー", gestureSettingsSubsystem, async (index) => {
    const snapshot = await callGestureSettings(call, index, 0);
    if (snapshot.status) throw new Error(`エラー ${snapshot.status}`);
    backup.gestures = snapshot.saved;
  });

  await part("トラックパッドの有効レイヤー", ACTIVATION_SUBSYSTEM, async (index) => {
    const caps = decodeActivationReply(await payloadOf(call, index, encodeActivationRequest("getCapabilities"), "有効レイヤー対応確認"));
    if (caps.kind !== "capabilities") throw new Error("対応情報を取得できませんでした。");
    const reply = decodeActivationReply(await payloadOf(call, index, encodeActivationRequest("getSettings"), "有効レイヤー設定"));
    if (reply.kind !== "snapshot") throw new Error(`エラー ${reply.kind === "error" ? reply.code : ""}`);
    const issue = validateActivationPolicy(reply.snapshot.saved, caps.capabilities);
    if (issue) throw new Error(issue);
    backup.activation = reply.snapshot.saved;
  });

  await part("座標補正・IIR", PROCESSING_SUBSYSTEM, async (index) => {
    for (const [side, name] of [[0, "left"], [1, "right"]] as const) {
      try {
        const snapshot = await callProcessing(call, index, side, 0);
        if (snapshot.status) throw new Error(`エラー ${snapshot.status}`);
        if (snapshot.hasSaved) backup.processing.push({ side: name, settings: snapshot.saved });
        else backup.skipped.push(`座標補正・IIR ${name === "left" ? "左" : "右"}: 保存された値がありません（既定値で動作中）。`);
      } catch (cause) {
        skip(`座標補正・IIR ${name === "left" ? "左" : "右"}`, cause);
      }
    }
  });
  await requireClean();
  requireCurrent();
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
  verifyVersion(data.version);
  if (!data.keymap) throw new Error("この設定ファイルにはキーマップが含まれていません。");
  return data.keymap;
}

const TRACKPAD_FILE_FORMAT = "landsfall-harbour-trackpad";

function verifyVersion(version: unknown) {
  if (version !== SETTINGS_BACKUP_VERSION) throw new Error("対応していない設定ファイルのバージョンです。");
}

export function savedTrackpadSettings(saved: TrackpadSettings, caps: TrackpadCapabilities): TrackpadSettings {
  if (!caps.supportsSettings || caps.schemaVersion !== TRACKPAD_SCHEMA_VERSION || saved.schemaVersion !== caps.schemaVersion) {
    throw new Error("トラックパッド設定のバージョンが一致しません。");
  }
  // A zero travel threshold may be omitted by proto3. Do not invent a
  // threshold for devices that do not expose this control.
  const settings = { ...saved };
  if (caps.scrollStartTenthsMm) settings.scrollStartTenthsMm ??= DEFAULT_SCROLL_START_TENTHS_MM;
  else delete settings.scrollStartTenthsMm;
  const issue = validateTrackpadSettings(settings, caps);
  if (issue) throw new Error(issue);
  return settings;
}

export function downloadTrackpadFile(settings: TrackpadSettings, profileId: number): void {
  const profile = trackpadProfileLabel(profileId);
  download({ format: TRACKPAD_FILE_FORMAT, version: 1, profile, profileId, settings }, `landsfall-trackpad-${profile}.json`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Only overlay supported settings present in the file. In particular, an older
// file cannot reset newer device settings by inserting factory defaults.
function mergeTyped<T extends object>(current: T, source: Record<string, unknown>, nested = true): T {
  const result = { ...current } as Record<string, unknown>;
  for (const [key, value] of Object.entries(source)) {
    if (!Object.hasOwn(result, key) || result[key] === undefined) {
      throw new Error(`この接続先では未対応の項目があります（${key.slice(0, 40)}）。`);
    }
    const original = result[key];
    if (nested && isRecord(original) && isRecord(value) && Object.keys(value).length > 0) {
      result[key] = mergeTyped(original, value, false);
    } else if ((typeof original === "boolean" && typeof value === "boolean") ||
        (typeof original === "number" && typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff)) {
      result[key] = value;
    } else {
      throw new Error(`設定ファイルの ${key} の値が不正です。`);
    }
  }
  return result as T;
}

export function parseTrackpadFile(data: unknown, current: TrackpadSettings, profileId: number,
                                  caps: TrackpadCapabilities): TrackpadSettings {
  if (!isRecord(data) || (data.format !== SETTINGS_BACKUP_FORMAT && data.format !== TRACKPAD_FILE_FORMAT)) {
    throw new Error("LandsFall Harbour の設定ファイルではありません。");
  }
  verifyVersion(data.version);
  const label = trackpadProfileLabel(profileId);
  if (!Number.isInteger(profileId) || profileId < 0 || profileId > caps.bleProfileCount) {
    throw new Error("この接続先は選択できません。");
  }
  let source: unknown;
  if (data.format === SETTINGS_BACKUP_FORMAT) {
    if (!Array.isArray(data.trackpad)) throw new Error("接続先の一覧がありません。");
    const seen = new Set<number>();
    for (const item of data.trackpad) {
      const id = item?.profileId;
      if (!Number.isInteger(id) || id < 0 || id > 255 || seen.has(id) || item.profile !== trackpadProfileLabel(id)) {
        throw new Error("接続先の番号と名前が一致しないか、重複しています。");
      }
      seen.add(id);
      if (id === profileId) source = item.settings;
    }
  } else {
    // The initial single-profile format carries only the canonical label.
    if (data.profile !== label || (data.profileId !== undefined && data.profileId !== profileId)) {
      throw new Error(`${label} 用の設定ファイルを選択してください。`);
    }
    source = data.settings;
  }
  if (!isRecord(source) || !Object.keys(source).some(key => key !== "schemaVersion")) {
    throw new Error(`この設定ファイルには ${label} のトラックパッド設定がありません。`);
  }
  if (source.schemaVersion !== TRACKPAD_SCHEMA_VERSION) throw new Error("未対応の設定スキーマです。");
  const settings = mergeTyped(savedTrackpadSettings(current, caps), source);
  const issue = validateTrackpadSettings(settings, caps);
  if (issue) throw new Error(issue);
  return settings;
}
