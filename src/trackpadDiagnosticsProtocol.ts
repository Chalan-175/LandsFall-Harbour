import protobuf from "protobufjs/minimal.js";
import type { Writer as ProtoWriter } from "protobufjs/minimal.js";

const { Reader, Writer } = protobuf;

export const TRACKPAD_DIAGNOSTICS_SUBSYSTEM = "landsfall__trackpad_diagnostics";
export const TRACKPAD_DIAGNOSTICS_API_VERSION = 1;

export type DiagnosticSide = "left" | "right";
export type DiagnosticSideInfo = {
  side: DiagnosticSide;
  available: boolean;
  sessionId: string | null;
  firstSequence: number;
  lastSequence: number;
  droppedCount: number;
  status: number;
};
export type DiagnosticInfo = {
  apiVersion: number;
  left: DiagnosticSideInfo;
  right: DiagnosticSideInfo;
};
export type DiagnosticRecord = {
  sequence: number;
  uptimeMs: number;
  event: number;
  studioRequestId: number;
  relayRequestId: number;
  revision: string;
  result: number;
};
export type DiagnosticPage = {
  side: DiagnosticSide;
  sessionId: string;
  firstSequence: number;
  lastSequence: number;
  droppedCount: number;
  overwritten: boolean;
  records: DiagnosticRecord[];
};
export type DiagnosticReply =
  | { kind: "info"; info: DiagnosticInfo }
  | { kind: "page"; page: DiagnosticPage }
  | { kind: "error"; status: number; message: string };

const EVENT_NAMES = [
  "apply_request_enter",
  "state_mutex_acquired",
  "left_settings_get_begin",
  "left_settings_get_end",
  "left_get_begin",
  "left_get_end",
  "left_settings_apply_begin",
  "left_settings_apply_end",
  "left_apply_begin",
  "left_apply_end",
  "left_rollback_apply_failure_begin",
  "left_rollback_apply_failure_end",
  "left_rollback_mismatch_begin",
  "left_rollback_mismatch_end",
  "left_relay_request_send",
  "left_relay_reply_timeout",
  "left_relay_reply_received",
  "left_relay_reply_unmatched",
  "left_legacy_peer_detected",
  "left_exchange_rejected",
  "right_get_request_received",
  "right_apply_request_received",
  "right_duplicate_request",
  "right_get_driver_begin",
  "right_get_driver_end",
  "right_apply_read_current_begin",
  "right_apply_read_current_end",
  "right_iqs_apply_skipped",
  "right_iqs_apply_begin",
  "right_iqs_apply_end",
  "right_request_complete",
  "right_reply_send_begin",
  "right_reply_send_end",
  "studio_request_received",
  "studio_request_decode_failed",
  "studio_get_capabilities",
  "studio_get_settings",
  "studio_response_ready",
  "studio_payload_encode_begin",
  "studio_payload_encode_done",
  "apply_request_end",
] as const;

export function diagnosticEventName(event: number): string {
  return EVENT_NAMES[event - 1] ?? ("unknown_event_" + event);
}

type ProtoValue = number | string | Uint8Array;
type ProtoRecord = Map<number, ProtoValue>;

function parseRecord(bytes: Uint8Array): ProtoRecord {
  const reader = Reader.create(bytes);
  const result: ProtoRecord = new Map();
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    const field = tag >>> 3;
    const wire = tag & 7;
    switch (wire) {
      case 0:
        result.set(field, reader.uint32());
        break;
      case 1: {
        const low = BigInt(reader.fixed32());
        const high = BigInt(reader.fixed32());
        result.set(field, ((high << 32n) | low).toString());
        break;
      }
      case 2:
        result.set(field, reader.bytes());
        break;
      case 5:
        result.set(field, reader.fixed32());
        break;
      default:
        reader.skipType(wire);
    }
  }
  return result;
}

function valueAt(record: ProtoRecord, field: number): ProtoValue | undefined {
  return record.get(field);
}

function numberAt(record: ProtoRecord, field: number): number {
  const value = record.get(field);
  return typeof value === "number" ? value : 0;
}

function bytesAt(record: ProtoRecord, field: number): Uint8Array | null {
  const value = record.get(field);
  return value instanceof Uint8Array ? value : null;
}

function textAt(record: ProtoRecord, field: number): string {
  const value = bytesAt(record, field);
  return value ? new TextDecoder().decode(value) : "";
}

function requiredBytes(record: ProtoRecord, field: number, label: string): Uint8Array {
  const value = bytesAt(record, field);
  if (!value) throw new Error("診断 RPC 応答に " + label + " がありません。");
  return value;
}

function fixed64Field(writer: ProtoWriter, field: number, value: string): void {
  if (!/^(0|[1-9]\d*)$/.test(value)) throw new Error("診断セッション ID の形式が正しくありません。");
  const integer = BigInt(value);
  if (integer <= 0n || integer > 0xffff_ffff_ffff_ffffn) {
    throw new Error("診断セッション ID が範囲外です。");
  }
  writer.uint32((field << 3) | 1)
    .fixed32(Number(integer & 0xffff_ffffn))
    .fixed32(Number((integer >> 32n) & 0xffff_ffffn));
}

function encodeReadPage(side: DiagnosticSide, sessionId: string, after: number, through: number): Uint8Array {
  const body = Writer.create();
  body.uint32(8).uint32(side === "left" ? 1 : 2);
  fixed64Field(body, 2, sessionId);
  body.uint32(24).uint32(after);
  body.uint32(32).uint32(through);
  return Writer.create().uint32(18).bytes(body.finish()).finish();
}

export function encodeDiagnosticsRequest(operation: "getInfo" | "readPage",
                                         side?: DiagnosticSide, sessionId?: string,
                                         after?: number, through?: number): Uint8Array {
  if (operation === "getInfo") return Writer.create().uint32(10).uint32(0).finish();
  if (!side || sessionId === undefined || after === undefined || through === undefined) {
    throw new Error("診断ページの読み出し条件が不足しています。");
  }
  if (!Number.isSafeInteger(after) || !Number.isSafeInteger(through) ||
      after < 0 || through < after || through >= 0xffff_ffff) {
    throw new Error("診断ページの連番範囲が正しくありません。");
  }
  return encodeReadPage(side, sessionId, after, through);
}

function decodeSideInfo(bytes: Uint8Array, expected: DiagnosticSide): DiagnosticSideInfo {
  const record = parseRecord(bytes);
  const side = numberAt(record, 1);
  const available = numberAt(record, 2) !== 0;
  const sessionId = valueAt(record, 3);
  const firstSequence = numberAt(record, 4);
  const lastSequence = numberAt(record, 5);
  if (side !== (expected === "left" ? 1 : 2) ||
      (available && (typeof sessionId !== "string" || sessionId === "0")) ||
      (available && ((firstSequence === 0) !== (lastSequence === 0) || firstSequence > lastSequence))) {
    throw new Error("診断側情報の side、セッションまたは連番が正しくありません。");
  }
  return {
    side: expected,
    available,
    sessionId: available ? sessionId as string : null,
    firstSequence,
    lastSequence,
    droppedCount: numberAt(record, 6),
    status: zigzag(numberAt(record, 7)),
  };
}

function zigzag(value: number): number {
  return (value >>> 1) ^ -(value & 1);
}

function decodeRecord(bytes: Uint8Array): DiagnosticRecord {
  const record = parseRecord(bytes);
  const revision = valueAt(record, 6);
  if (revision !== undefined && typeof revision !== "string") {
    throw new Error("診断レコードの revision が正しくありません。");
  }
  return {
    sequence: numberAt(record, 1),
    uptimeMs: numberAt(record, 2),
    event: numberAt(record, 3),
    studioRequestId: numberAt(record, 4),
    relayRequestId: numberAt(record, 5),
    revision: revision ?? "0",
    result: zigzag(numberAt(record, 7)),
  };
}

function decodeInfo(bytes: Uint8Array): DiagnosticInfo {
  const record = parseRecord(bytes);
  return {
    apiVersion: numberAt(record, 1),
    left: decodeSideInfo(requiredBytes(record, 2, "左側情報"), "left"),
    right: decodeSideInfo(requiredBytes(record, 3, "右側情報"), "right"),
  };
}

function repeatedBytes(bytes: Uint8Array, targetField: number): Uint8Array[] {
  const reader = Reader.create(bytes);
  const values: Uint8Array[] = [];
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 2) {
      const value = reader.bytes();
      if (field === targetField) values.push(value);
    } else {
      reader.skipType(wire);
    }
  }
  return values;
}

function decodePage(bytes: Uint8Array): DiagnosticPage {
  const record = parseRecord(bytes);
  const sideValue = numberAt(record, 1);
  const sessionId = valueAt(record, 2);
  if ((sideValue !== 1 && sideValue !== 2) || typeof sessionId !== "string") {
    throw new Error("診断ページの side または session ID が正しくありません。");
  }
  const records = repeatedBytes(bytes, 7).map(decodeRecord);
  const page: DiagnosticPage = {
    side: sideValue === 1 ? "left" : "right",
    sessionId,
    firstSequence: numberAt(record, 3),
    lastSequence: numberAt(record, 4),
    droppedCount: numberAt(record, 5),
    overwritten: numberAt(record, 6) !== 0,
    records,
  };
  if (records.length > 3 ||
      (records.length > 0 &&
       (page.firstSequence !== records[0].sequence ||
        page.lastSequence !== records[records.length - 1].sequence))) {
    throw new Error("診断ページの連番または件数が正しくありません。");
  }
  return page;
}

export function decodeDiagnosticsReply(bytes: Uint8Array): DiagnosticReply {
  const response = parseRecord(bytes);
  if (response.has(1)) return { kind: "info", info: decodeInfo(requiredBytes(response, 1, "左右情報")) };
  if (response.has(2)) return { kind: "page", page: decodePage(requiredBytes(response, 2, "ログページ")) };
  if (response.has(3)) {
    const error = parseRecord(requiredBytes(response, 3, "エラー"));
    return { kind: "error", status: zigzag(numberAt(error, 1)), message: textAt(error, 2) };
  }
  throw new Error("診断 RPC 応答の種類を判別できません。");
}
