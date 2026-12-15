import protobuf from "protobufjs/minimal.js";
import type { Writer as ProtoWriter } from "protobufjs/minimal.js";
const { Reader, Writer } = protobuf;

export const ACTIVATION_SUBSYSTEM = "landsfall__trackpad_activation";
// API 3/schema 2 extension: capability 7 promises an explicit uint32 in
// Policy field 4, including zero. Bits use stable ZMK layer IDs, not row indices.
// Older firmware omits both; never synthesize a mask for its requests.
export type ActivationPolicy = {
  schemaVersion: number; layerIds: number[]; sideMask: number;
  typingGuardLayerMask?: number;
  guardDelayMs?: number;
  excludeThumbs?: boolean;
};
export type ActivationCapabilities = {
  apiVersion: number; schemaVersion: number; selectableLayerIds: number[]; protectedLayerIds: number[]; centralSideMask?: number; requiredSideMask?: number;
  supportsTypingGuard?: boolean;
};
export type SideState = { lifecycle: number; connected: boolean; synchronized: boolean;
  requestedMode: number; actualMode: number; transitioning: boolean; outputEnabled: boolean; error: number };
export function decodeSideState(bytes: Uint8Array): SideState {
  const r = fields(bytes);
  const state = { lifecycle: num(r, 1), connected: num(r, 2) !== 0, synchronized: num(r, 3) !== 0,
    requestedMode: num(r, 4), actualMode: num(r, 5), transitioning: num(r, 6) !== 0,
    outputEnabled: num(r, 7) !== 0, error: num(r, 8) | 0 };
  if (state.lifecycle > 5 || state.requestedMode > 2 || state.actualMode > 2) throw new Error("センサー状態が不正です。");
  return state;
}
export function sideStateLabel(state: SideState | null | undefined): string {
  if (!state) return "状態未確認";
  if (!state.connected) return "未接続";
  if (state.lifecycle === 4) return "ICが見つかりません（この側のMCUを再起動して再検出）";
  if (state.lifecycle === 5) return "ICの初期化・復旧に失敗しました（MCU再起動が必要）";
  if (state.error) return `状態確認・設定適用に失敗しました (code ${state.error})`;
  if (state.lifecycle !== 2) return ["ICを確認中", "ICを初期化中", "", "ICを復旧中"][state.lifecycle];
  if (state.transitioning) return "動作モードを切り替え中";
  return ["Active", "LP2", "Suspend"][state.actualMode] +
    (state.outputEnabled ? "・入力有効" : state.synchronized ? "・入力停止" : "・設定同期待ち");
}
export type ActivationSnapshot = {
  saved: ActivationPolicy; applied: ActivationPolicy; revision: string; savedRevision: string;
  temporary: boolean; requestedEnabled: boolean; typingGuardPhase?: number;
  outputEnabled: boolean; left: SideState; right: SideState;
};
export type PeripheralConnection =
  | { status: "checking" | "connected" | "unsupported" | "unavailable" }
  | { status: "disconnected"; sideMask: 1 | 2 };

export function readPeripheralConnection(caps: ActivationCapabilities, snapshot: ActivationSnapshot): PeripheralConnection {
  if (caps.apiVersion !== 3) return { status: "unsupported" };
  const sideMask = caps.centralSideMask === 1 ? 2 : caps.centralSideMask === 2 ? 1 : null;
  if (sideMask === null) return { status: "unavailable" };
  const peripheral = sideMask === 1 ? snapshot.left : snapshot.right;
  return peripheral.connected ? { status: "connected" } : { status: "disconnected", sideMask };
}

export type ActivationOperation = "getCapabilities" | "getSettings" | "applyTemporary" | "save" | "restoreSaved";
export type ActivationReply =
  | { kind: "capabilities"; capabilities: ActivationCapabilities }
  | { kind: "snapshot"; snapshot: ActivationSnapshot }
  | { kind: "error"; code: number; snapshot: ActivationSnapshot | null };

type Value = number | string | Uint8Array;
function fields(bytes: Uint8Array): Map<number, Value[]> {
  const reader = Reader.create(bytes), result = new Map<number, Value[]>();
  while (reader.pos < reader.len) {
    const tag = reader.uint32(), field = tag >>> 3, wire = tag & 7;
    let value: Value;
    if (wire === 0) value = reader.uint32();
    else if (wire === 1) {
      const low = BigInt(reader.fixed32()), high = BigInt(reader.fixed32());
      value = ((high << 32n) | low).toString();
    } else if (wire === 2) value = reader.bytes();
    else { reader.skipType(wire); continue; }
    result.set(field, [...(result.get(field) ?? []), value]);
  }
  return result;
}
type Fields = ReturnType<typeof fields>;
const value = (record: Fields, field: number) => record.get(field)?.at(-1);
function num(record: Fields, field: number): number {
  const item = value(record, field);
  return typeof item === "number" ? item : 0;
}
function message(record: Fields, field: number): Uint8Array | null {
  const item = value(record, field);
  return item instanceof Uint8Array ? item : null;
}
function required(record: Fields, field: number): Uint8Array {
  const bytes = message(record, field);
  if (!bytes) throw new Error("有効レイヤー RPC の必須項目がありません。");
  return bytes;
}
function ids(record: Fields, field: number): number[] {
  return (record.get(field) ?? []).flatMap((item) => {
    if (typeof item === "number") return [item];
    if (!(item instanceof Uint8Array)) throw new Error("レイヤーIDの形式が不正です。");
    const reader = Reader.create(item), result: number[] = [];
    while (reader.pos < reader.len) result.push(reader.uint32());
    return result;
  });
}
const validId = (id: number) => Number.isInteger(id) && id >= 0 && id < 32;
function validLayerIds(layerIds: number[]): boolean {
  return layerIds.every(validId) && new Set(layerIds).size === layerIds.length;
}

function validGuardMask({ layerIds, typingGuardLayerMask: mask, guardDelayMs, excludeThumbs }: ActivationPolicy): boolean {
  if (guardDelayMs !== undefined || excludeThumbs !== undefined) {
    if (mask === undefined || typeof excludeThumbs !== "boolean" || guardDelayMs === undefined ||
        !Number.isInteger(guardDelayMs) || guardDelayMs < 50 || guardDelayMs > 1000) return false;
  }
  if (mask === undefined) return true;
  const enabled = layerIds.reduce((bits, id) => bits | (1 << id), 0);
  return Number.isInteger(mask) && mask >= 0 && mask <= 0xffffffff && (mask & ~enabled) === 0;
}

export function layerGuarded(policy: ActivationPolicy, id: number): boolean {
  return validId(id) && !!((policy.typingGuardLayerMask ?? 0) & (1 << id));
}

export function setLayerGuard(policy: ActivationPolicy, id: number, checked: boolean): ActivationPolicy {
  const mask = policy.typingGuardLayerMask;
  if (mask === undefined || !validId(id) || !policy.layerIds.includes(id)) return policy;
  return { ...policy, typingGuardLayerMask: (checked ? mask | (1 << id) : mask & ~(1 << id)) >>> 0 };
}

export function setActivationLayer(policy: ActivationPolicy, id: number, checked: boolean): ActivationPolicy {
  if (!validId(id) || checked === policy.layerIds.includes(id)) return policy;
  // Removing an enabled layer must clear its guard in the same revision.
  if (!checked) return { ...setLayerGuard(policy, id, false), layerIds: policy.layerIds.filter(item => item !== id) };
  return { ...policy, layerIds: [...policy.layerIds, id].sort((a, b) => a - b) };
}

function policy(bytes: Uint8Array): ActivationPolicy {
  const record = fields(bytes);
  const mask = value(record, 4);
  if (mask !== undefined && (typeof mask !== "number" || record.get(4)?.length !== 1)) {
    throw new Error("打鍵ガードの設定が不正です。");
  }
  const shared = record.has(5) || record.has(6);
  const thumbs = value(record, 6);
  if (shared && (record.get(5)?.length !== 1 || record.get(6)?.length !== 1 ||
      (thumbs !== 0 && thumbs !== 1))) throw new Error("打鍵ガードの共通設定が不正です。");
  const result = { ...(shared ? { guardDelayMs: num(record, 5), excludeThumbs: thumbs === 1 } : {}),
    schemaVersion: num(record, 1), layerIds: ids(record, 2), sideMask: num(record, 3),
    ...(mask === undefined ? {} : { typingGuardLayerMask: mask }) };
  if (result.schemaVersion !== 2 || result.sideMask > 3 || !validLayerIds(result.layerIds) || !validGuardMask(result)) {
    throw new Error("有効レイヤー設定の形式または版が不正です。");
  }
  return result;
}
function snapshot(bytes: Uint8Array): ActivationSnapshot {
  const record = fields(bytes), revision = value(record, 3), savedRevision = value(record, 4) ?? "0";
  if (typeof revision !== "string" || typeof savedRevision !== "string") {
    throw new Error("有効レイヤー設定の revision を読み取れません。");
  }
  return { saved: policy(required(record, 1)), applied: policy(required(record, 2)), revision, savedRevision,
    temporary: num(record, 5) !== 0, requestedEnabled: num(record, 6) !== 0,
    typingGuardPhase: num(record, 12), // 1 = LP2 requested; 2 = confirming all contacts are up.
    outputEnabled: num(record, 8) !== 0,
    left: decodeSideState(required(record, 10)),
    right: decodeSideState(required(record, 11)) };
}
function revisionField(writer: ProtoWriter, field: number, revision: string) {
  if (!/^[1-9]\d*$/.test(revision) || BigInt(revision) > 0xffff_ffff_ffff_ffffn) {
    throw new Error("revision の形式が不正です。");
  }
  const integer = BigInt(revision);
  writer.uint32(field * 8 + 1).fixed32(Number(integer & 0xffff_ffffn)).fixed32(Number(integer >> 32n));
}
export function validateActivationPolicy(policy: ActivationPolicy, caps: ActivationCapabilities): string | null {
  if (caps.apiVersion === 3 && (policy.sideMask & (caps.requiredSideMask ?? 0)) !== caps.requiredSideMask) return "セントラル側のTPは使用対象から外せません。";
  if (!!caps.supportsTypingGuard !== (policy.typingGuardLayerMask !== undefined) || !validGuardMask(policy)) {
    return "打鍵ガードと有効レイヤーの設定が一致しません。使用設定を再読み込みしてください。";
  }
  if (![2, 3].includes(caps.apiVersion) || policy.schemaVersion !== 2 || policy.schemaVersion !== caps.schemaVersion ||
      !Number.isInteger(policy.sideMask) || policy.sideMask < 0 || policy.sideMask > 3 || !validLayerIds(policy.layerIds) ||
      policy.layerIds.some((id) => !caps.selectableLayerIds.includes(id) || caps.protectedLayerIds.includes(id))) {
    return "選択できないレイヤーが含まれています。レイヤー一覧を再読み込みしてください。";
  }
  return null;
}
export function equalActivationPolicies(a: ActivationPolicy, b: ActivationPolicy): boolean {
  return a.schemaVersion === b.schemaVersion && a.sideMask === b.sideMask &&
    a.guardDelayMs === b.guardDelayMs && a.excludeThumbs === b.excludeThumbs &&
    a.typingGuardLayerMask === b.typingGuardLayerMask && a.layerIds.length === b.layerIds.length &&
    a.layerIds.every((id) => b.layerIds.includes(id));
}
export function encodeActivationRequest(operation: ActivationOperation, selected?: ActivationPolicy, revision?: string): Uint8Array {
  const operations = { getCapabilities: 1, getSettings: 2, applyTemporary: 3, save: 4, restoreSaved: 5 };
  const body = Writer.create();
  if (operation === "applyTemporary") {
    if (!selected || selected.schemaVersion !== 2) throw new Error("有効レイヤー設定が必要です。");
    const inner = Writer.create().uint32(8).uint32(selected.schemaVersion);
    if (!validLayerIds(selected.layerIds) || !validGuardMask(selected)) throw new Error("レイヤーIDまたは打鍵ガードが不正です。");
    for (const id of selected.layerIds) inner.uint32(16).uint32(id);
    if (!Number.isInteger(selected.sideMask) || selected.sideMask < 0 || selected.sideMask > 3) throw new Error("使用側の指定が不正です。");
    inner.uint32(24).uint32(selected.sideMask);
    if (selected.typingGuardLayerMask !== undefined) inner.uint32(32).uint32(selected.typingGuardLayerMask);
    if (selected.guardDelayMs !== undefined) {
      inner.uint32(40).uint32(selected.guardDelayMs).uint32(48).bool(!!selected.excludeThumbs);
    }
    body.uint32(10).bytes(inner.finish());
    if (revision === undefined) throw new Error("revision が必要です。");
    revisionField(body, 2, revision);
  } else if (operation === "save" || operation === "restoreSaved") {
    if (revision === undefined) throw new Error("revision が必要です。");
    revisionField(body, 1, revision);
  }
  return Writer.create().uint32(operations[operation] * 8 + 2).bytes(body.finish()).finish();
}
export function decodeActivationReply(bytes: Uint8Array): ActivationReply {
  const record = fields(bytes);
  if (message(record, 1)) {
    const caps = fields(required(record, 1));
    if (![2, 3].includes(num(caps, 1)) || num(caps, 2) !== 2) throw new Error("トラックパッド有効化RPC API v2/v3・schema v2が必要です。");
    const api = num(caps, 1), central = num(caps, 5), requiredMask = num(caps, 6);
    if (api === 3 && (![1, 2].includes(central) || requiredMask !== central)) {
      throw new Error("セントラル側の情報が不正です。");
    }
    const selectableLayerIds = ids(caps, 3), protectedLayerIds = ids(caps, 4);
    const guard = value(caps, 7) ?? 0;
    if (!validLayerIds(selectableLayerIds) || !validLayerIds(protectedLayerIds) ||
        (guard !== 0 && (guard !== 1 || api !== 3)) || (caps.get(7)?.length ?? 0) > 1) {
      throw new Error("有効レイヤーの対応情報が不正です。");
    }
    return { kind: "capabilities", capabilities: { apiVersion: api, schemaVersion: num(caps, 2),
      selectableLayerIds, protectedLayerIds, centralSideMask: central, requiredSideMask: requiredMask,
      supportsTypingGuard: guard === 1 } };
  }
  if (message(record, 2)) return { kind: "snapshot", snapshot: snapshot(required(record, 2)) };
  if (message(record, 3)) {
    const error = fields(required(record, 3)), state = message(error, 2);
    return { kind: "error", code: num(error, 1), snapshot: state ? snapshot(state) : null };
  }
  throw new Error("有効レイヤー RPC の応答を読み取れません。");
}
