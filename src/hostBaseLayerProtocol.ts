import protobuf from "protobufjs/minimal.js";
const { Reader, Writer } = protobuf;
export const HOST_BASE_LAYER_SUBSYSTEM = "landsfall__host_profiles";
export type HostBaseLayerCapabilities = { bleProfileCount: number; baseLayerIds: number[] };
export type HostBaseLayerSnapshot = {
  profileId: number; savedBaseLayerId: number; revision: string;
  runtimeProfileId: number; actualBaseLayerId: number;
  savedLayerAvailable: boolean; ready: boolean; applyError: number;
};
export type HostBaseLayerReply =
  | { kind: "capabilities"; capabilities: HostBaseLayerCapabilities }
  | { kind: "snapshot"; snapshot: HostBaseLayerSnapshot }
  | { kind: "error"; code: number; snapshot: HostBaseLayerSnapshot | null };
export type HostBaseLayerOperation = "getCapabilities" | "getSettings" | "save";
type RecordValue = number | string | Uint8Array;
function fields(bytes: Uint8Array): Map<number, RecordValue> {
  const reader = Reader.create(bytes), result = new Map<number, RecordValue>();
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if ((tag & 7) === 0) result.set(tag >>> 3, reader.uint32());
    else if ((tag & 7) === 1) {
      const low = BigInt(reader.fixed32()), high = BigInt(reader.fixed32());
      result.set(tag >>> 3, ((high << 32n) | low).toString());
    } else if ((tag & 7) === 2) result.set(tag >>> 3, reader.bytes());
    else reader.skipType(tag & 7);
  }
  return result;
}
function bytesAt(record: Map<number, RecordValue>, field: number): Uint8Array | null {
  const value = record.get(field);
  return value instanceof Uint8Array ? value : null;
}
function numberAt(record: Map<number, RecordValue>, field: number): number {
  const value = record.get(field);
  return typeof value === "number" ? value : 0;
}
export function encodeHostBaseLayerRequest(
  operation: HostBaseLayerOperation, profileId = 0, baseLayerId?: number, revision?: string,
): Uint8Array {
  if (!Number.isInteger(profileId) || profileId < 0 || profileId > 255) throw new Error("接続先の指定が不正です。");
  const request = Writer.create();
  if (operation === "getCapabilities") return request.uint32(10).uint32(0).finish();
  if (operation === "getSettings") request.uint32(18).uint32(0);
  else {
    if (baseLayerId !== 0 && baseLayerId !== 1) throw new Error("ベースレイヤーは0または1を指定してください。");
    if (!revision || !/^[1-9]\d*$/.test(revision) || BigInt(revision) > 0xffff_ffff_ffff_ffffn) throw new Error("revision の形式が正しくありません。");
    const integer = BigInt(revision);
    const body = Writer.create().uint32(8).uint32(baseLayerId).uint32(17)
      .fixed32(Number(integer & 0xffff_ffffn)).fixed32(Number(integer >> 32n));
    request.uint32(26).bytes(body.finish());
  }
  return request.uint32(56).uint32(profileId).finish();
}
function capabilities(bytes: Uint8Array): HostBaseLayerCapabilities {
  const record = fields(bytes);
  if (numberAt(record, 1) !== 1) throw new Error("接続先別ベースレイヤーRPC API v1が必要です。");
  const bleProfileCount = numberAt(record, 2), baseLayerIds: number[] = [];
  if (bleProfileCount < 1 || bleProfileCount > 255) throw new Error("BTスロット数が不正です。");
  const reader = Reader.create(bytes);
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if ((tag >>> 3) !== 3) { reader.skipType(tag & 7); continue; }
    if ((tag & 7) === 2) {
      const packed = Reader.create(reader.bytes());
      while (packed.pos < packed.len) baseLayerIds.push(packed.uint32());
    } else if ((tag & 7) === 0) baseLayerIds.push(reader.uint32());
    else throw new Error("ベースレイヤー一覧の形式が不正です。");
  }
  if (!baseLayerIds.includes(0) || baseLayerIds.some(id => id > 1) || new Set(baseLayerIds).size !== baseLayerIds.length) throw new Error("ベースレイヤー一覧が不正です。");
  return { bleProfileCount, baseLayerIds };
}
function snapshot(bytes: Uint8Array): HostBaseLayerSnapshot {
  const record = fields(bytes), revision = record.get(3);
  if (typeof revision !== "string" || revision === "0") throw new Error("ベースレイヤー設定のrevisionがありません。");
  const savedBaseLayerId = numberAt(record, 2), actualBaseLayerId = numberAt(record, 5);
  if (savedBaseLayerId > 1 || actualBaseLayerId > 1) throw new Error("ベースレイヤーの応答が不正です。");
  return {
    profileId: numberAt(record, 1), savedBaseLayerId, revision,
    runtimeProfileId: numberAt(record, 4), actualBaseLayerId,
    savedLayerAvailable: numberAt(record, 6) !== 0, ready: numberAt(record, 7) !== 0,
    applyError: numberAt(record, 8) | 0,
  };
}
export function decodeHostBaseLayerReply(bytes: Uint8Array): HostBaseLayerReply {
  const record = fields(bytes), caps = bytesAt(record, 1), state = bytesAt(record, 2), error = bytesAt(record, 3);
  if (error) {
    const detail = fields(error), state = bytesAt(detail, 2);
    return { kind: "error", code: numberAt(detail, 1), snapshot: state ? snapshot(state) : null };
  }
  if (caps) return { kind: "capabilities", capabilities: capabilities(caps) };
  if (state) return { kind: "snapshot", snapshot: snapshot(state) };
  throw new Error("接続先別ベースレイヤーRPCの応答がありません。");
}
