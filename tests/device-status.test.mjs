import assert from "node:assert/strict";
import test from "node:test";
import protobuf from "protobufjs/minimal.js";
import { createStatusReader } from "../src/deviceStatus.ts";

const { Writer } = protobuf;
const flush = () => new Promise((resolve) => setImmediate(resolve));
function capabilities(supported) {
  const w = Writer.create().uint32(8).uint32(4).uint32(168).uint32(5).uint32(184).bool(supported);
  for (const field of [5, 6, 7, 8, 9, 10, 11, 12, 20]) w.uint32(field * 8 + 2).bytes([]);
  return Writer.create().uint32(18).bytes(w.finish()).finish();
}

function status(central, peripheral, right = false) {
  const w = Writer.create().uint32(10).string("aabbccdd1234").uint32(24).bool(right);
  for (const [tag, side] of [[34, central], [42, peripheral]]) {
    if (!side) continue;
    const { percent = 10, age = 0, usb = false, result = 0, known = true } = side;
    w.uint32(tag).bytes(Writer.create().uint32(8).bool(!result).uint32(16).uint32(percent).uint32(32).bool(usb)
      .uint32(40).uint32(age).uint32(48).sint32(result).uint32(56).bool(known).finish());
  }
  return Writer.create().uint32(34).bytes(w.finish()).finish();
}

function setup(t, replies, supported = true) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const calls = [];
  let view;
  const reader = createStatusReader(async ({ custom }) => {
    if (custom.listCustomSubsystems) {
      calls.push("list");
      return { custom: { listCustomSubsystems: { subsystems: [{ identifier: "landsfall__trackpad", index: 3 }] } } };
    }
    const op = custom.call.payload[0];
    calls.push(op);
    return { custom: { call: { payload: op === 10 ? capabilities(supported) : await replies.shift() } } };
  }, (value) => { view = value; });
  t.after(reader.close);
  return { ...reader, calls, get view() { return view; }, async tick(ms) { await flush(); t.mock.timers.tick(ms); await flush(); } };
}

test("one bounded read per action; discard the initial cache and age each side locally", async (t) => {
  const r = setup(t, [status({}), status({ age: 700 }, { age: 50 }, true), status({}), status({ usb: true }, { percent: 21 })]);
  void r.refresh();
  void r.refresh();
  await r.tick(1199);
  assert.equal(r.view.state, "measuring");
  assert.deepEqual(r.calls, ["list", 10, 66]);
  await r.tick(1);
  assert.equal(r.view.firmware, "aabbccd");
  assert.equal(r.view.right.low, true);
  await r.tick(179300);
  assert.equal(r.view.right.text, "期限切れ");
  assert.equal(r.view.left.low, true);
  await r.tick(660000);
  assert.equal(r.view.left.low, false);
  assert.deepEqual(r.calls, ["list", 10, 66, 66]);
  void r.refresh();
  await r.tick(1200);
  assert.match(r.view.left.text, /USB給電中・推定/);
  assert.equal(r.view.left.low || r.view.right.low, false);
  assert.deepEqual(r.calls, ["list", 10, 66, 66, 66, 66]);
});

test("manual retry respects the firmware cooldown and clears previous warnings on failure", async (t) => {
  const r = setup(t, [status({}), status({}), status({}), Uint8Array.of(10, 2, 8, 3)]);
  void r.refresh();
  await r.tick(1200);
  assert.equal(r.view.left.low, true);
  void r.refresh();
  await r.tick(799);
  assert.equal(r.view.state, "measuring");
  assert.equal(r.calls.length, 4);
  await r.tick(1);
  await r.tick(1200);
  assert.deepEqual(r.view, { state: "failed" });
  await r.tick(660000);
  assert.equal(r.calls.length, 6);
});

test("no stale low warning for an absent half or a busy sensor", async (t) => {
  const r = setup(t, [status({}), status({ result: -16 }, { age: 28000 })]);
  void r.refresh();
  await r.tick(1200);
  assert.match(r.view.left.text, /再試行/);
  assert.equal(r.view.right.text, "応答なし");
  assert.equal(r.view.left.low || r.view.right.low, false);
});

test("legacy firmware never gets a status request", async (t) => {
  const r = setup(t, [], false);
  await r.refresh();
  await r.tick(660000);
  assert.equal(r.view, null);
  assert.deepEqual(r.calls, ["list", 10]);
});

test("closing during discovery prevents further commands", async (t) => {
  const r = setup(t, []);
  void r.refresh();
  r.close();
  await r.tick(660000);
  assert.equal(r.view, undefined);
  assert.deepEqual(r.calls, ["list"]);
});

test("cancel stops the pending read without restarting on idle", async (t) => {
  const r = setup(t, [status({})]);
  void r.refresh();
  await r.tick(300);
  r.cancel();
  await r.tick(660000);
  assert.equal(r.view.state, "cancelled");
  assert.deepEqual(r.calls, ["list", 10, 66]);
});

test("a delayed reply cannot restore a disconnected device's warning", async (t) => {
  const reply = Promise.withResolvers();
  const r = setup(t, [status({}), reply.promise]);
  void r.refresh();
  await r.tick(1200);
  r.close();
  reply.resolve(status({}));
  await r.tick(660000);
  assert.equal(r.view.state, "measuring");
  assert.equal(r.calls.length, 4);
});

test("a late timer after computer sleep cannot extend the auto-lock", async (t) => {
  const r = setup(t, [status({})]);
  void r.refresh();
  await r.tick(660000);
  assert.equal(r.view.state, "cancelled");
  assert.deepEqual(r.calls, ["list", 10, 66]);
});
