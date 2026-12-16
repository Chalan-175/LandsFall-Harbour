import assert from "node:assert/strict";
import { test } from "node:test";
import protobuf from "protobufjs/minimal.js";
import { decodeGestureSettings, encodeCorners, equalGestureSettings, callGestureSettings } from "../src/gestureSettingsProtocol.ts";
import { gestureRegionOnPad, regionBounds, resizeRegion } from "../src/gestureRegionGeometry.ts";

const settings = Uint8Array.of(...Array(13).fill(100), ...Array(6).fill(9), 12, 6, 12, 6, 24, ...Array(18).fill(0));
function snapshot(version, corners) {
  const writer = protobuf.Writer.create().uint32(8).uint32(version).uint32(34).bytes(settings).uint32(42).bytes(settings);
  if (corners) writer.uint32(162).bytes(corners).uint32(170).bytes(new Uint8Array(64));
  return writer.finish();
}

test("layer IDs and corner order survive gesture reads and writes", async () => {
  const packed = new Uint8Array(64);
  packed.set([0x21, 0x43], 62);
  const payload = snapshot(6, packed);
  const { applied, saved } = decodeGestureSettings(payload);
  assert.deepEqual(applied.cornerActions[31], [1, 2, 3, 4]);
  assert.deepEqual(applied.cornerActions[0], [0, 0, 0, 0]);
  assert.equal(equalGestureSettings(applied, saved), false);
  assert.deepEqual(encodeCorners(applied.cornerActions), packed);
  await callGestureSettings(async request => {
    const reader = protobuf.Reader.create(request.custom.call.payload);
    let corners;
    while (reader.pos < reader.len) {
      const tag = reader.uint32();
      if (tag === 90) corners = reader.bytes();
      else reader.skipType(tag & 7);
    }
    assert.deepEqual([...corners], [...packed]);
    return { custom: { call: { payload } } };
  }, 1, 1, 2, applied);
  assert.equal(decodeGestureSettings(snapshot(5)).applied.cornerActions, undefined);
  assert.throws(() => decodeGestureSettings(snapshot(6)));
  assert.throws(() => decodeGestureSettings(snapshot(6, packed.fill(5))));
});

test("both thumb cutouts resize from the mirrored row-three anchor", () => {
  const values = [9, 9, 9, 9, 12, 7];
  for (const right of [true, false]) {
    const region = { ...gestureRegionOnPad(7, true, right), cutout: true };
    const { left, top, width, height } = regionBounds(region, values);
    assert.equal(top + height, 75);
    assert.equal(right ? left : left + width, right ? 0 : 100);
    assert.deepEqual(resizeRegion(region, values, (right ? left + width : left) / 100, top / 100), values);
  }
});

test("full gesture drafts fit the 128-byte Studio request limit, including legacy layer copies", async () => {
  const payload = snapshot(6, new Uint8Array(64));
  const { applied } = decodeGestureSettings(payload);
  const draft = { ...applied, dragReleaseMs: 250, threeFingerAction: "swipe", disabledTaps: 0,
    tipTapHold: 0, swipeTravelMm: 12, rotation: { sensitivity: 100, modes: [0, 0] } };
  const writes = [];
  const call = async request => {
    const bytes = request.custom.call.payload;
    assert.ok(bytes.length <= 128);
    const reader = protobuf.Reader.create(bytes);
    const fields = {};
    while (reader.pos < reader.len) {
      const tag = reader.uint32();
      fields[tag >>> 3] = (tag & 7) === 2 ? reader.bytes() : reader.uint32();
    }
    writes.push(fields);
    return { custom: { call: { payload: Uint8Array.of(...payload, 24, 42) } } };
  };
  await callGestureSettings(call, 1, 1, 41, draft, { ...draft, disabledTaps: 2 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0][6], 1);
  assert.equal(writes[0][11], undefined);
  writes.length = 0;
  draft.cornerActions[4][0] = 3;
  await callGestureSettings(call, 1, 1, 41, draft);
  assert.equal(writes.length, 2);
  assert.equal(writes[0][11][8], 3);
  assert.equal(writes[1][2], 42);
  assert.equal(writes[1][6], 1);
  assert.equal(writes[1][11], undefined);
});
