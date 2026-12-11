import { Reader, Writer } from "protobufjs/minimal";

export const HARBOUR_SUBSYSTEM = "landsfall__harbour";
export const KEY_TRIAL_PROTOCOL_VERSION = 1;

export type KeyTrialEvent =
  | { kind: "position"; sequence: number; uptimeMs: number; position: number; pressed: boolean }
  | { kind: "keycode"; sequence: number; uptimeMs: number; usagePage: number; usageId: number;
      implicitModifiers: number; explicitModifiers: number; pressed: boolean };

type Reply =
  | { kind: "capabilities"; version: number; physicalPositions: number; supportsHidSuppression: boolean; suppressesPhysicalKeyBehaviors: boolean }
  | { kind: "state"; enabled: boolean; pressedLow: number; pressedHigh: number; sequence: number;
      hidSuppressed: boolean; leaseRemainingMs: number }
  | { kind: "error"; message: string };

function fields(bytes: Uint8Array, visit: (field: number, wire: number, reader: Reader) => void): void {
  const reader = Reader.create(bytes);
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    const previous = reader.pos;
    visit(tag >>> 3, tag & 7, reader);
    if (reader.pos === previous) reader.skipType(tag & 7);
  }
}

function record(bytes: Uint8Array): Map<number, number | string | Uint8Array> {
  const result = new Map<number, number | string | Uint8Array>();
  fields(bytes, (field, wire, reader) => {
    if (wire === 0) result.set(field, reader.uint32());
    else if (wire === 2) result.set(field, reader.bytes());
  });
  return result;
}

function num(recorded: Map<number, number | string | Uint8Array>, field: number): number {
  const value = recorded.get(field);
  return typeof value === "number" ? value : 0;
}

function data(recorded: Map<number, number | string | Uint8Array>, field: number): Uint8Array | null {
  const value = recorded.get(field);
  return value instanceof Uint8Array ? value : null;
}

export function encodeKeyTrialRequest(enabled?: boolean): Uint8Array {
  const writer = Writer.create();
  if (enabled === undefined) writer.uint32(10).uint32(0);
  else writer.uint32(18).fork().uint32(8).bool(enabled).ldelim();
  return writer.finish();
}

// Request.set_hid_suppression = field 3; SetHidSuppressionRequest.enabled = field 1.
export function encodeHidSuppressionRequest(enabled: boolean): Uint8Array {
  return Writer.create().uint32(26).fork().uint32(8).bool(enabled).ldelim().finish();
}

export function decodeKeyTrialReply(bytes: Uint8Array): Reply {
  const outer = record(bytes);
  const error = data(outer, 1);
  if (error) {
    const message = data(record(error), 1);
    return { kind: "error", message: message ? new TextDecoder().decode(message) : "不明なエラー" };
  }
  const capabilities = data(outer, 2);
  if (capabilities) {
    const item = record(capabilities);
    return { kind: "capabilities", version: num(item, 1), physicalPositions: num(item, 2),
      supportsHidSuppression: num(item, 3) !== 0, suppressesPhysicalKeyBehaviors: num(item, 4) !== 0 };
  }
  const state = data(outer, 3);
  if (state) {
    const item = record(state);
    return { kind: "state", enabled: num(item, 1) !== 0, pressedLow: num(item, 2),
      pressedHigh: num(item, 3), sequence: num(item, 4), hidSuppressed: num(item, 5) !== 0,
      leaseRemainingMs: num(item, 6) };
  }
  throw new Error("キー試験 RPC の応答を読み取れませんでした。");
}

export function decodeKeyTrialEvent(bytes: Uint8Array): KeyTrialEvent {
  const outer = record(bytes);
  const sequence = num(outer, 1);
  const uptimeMs = num(outer, 2);
  const position = data(outer, 3);
  if (position) {
    const item = record(position);
    return { kind: "position", sequence, uptimeMs, position: num(item, 1), pressed: num(item, 2) !== 0 };
  }
  const keycode = data(outer, 4);
  if (keycode) {
    const item = record(keycode);
    return { kind: "keycode", sequence, uptimeMs, usagePage: num(item, 1), usageId: num(item, 2),
      implicitModifiers: num(item, 3), explicitModifiers: num(item, 4), pressed: num(item, 5) !== 0 };
  }
  throw new Error("キー試験イベントを読み取れませんでした。");
}
