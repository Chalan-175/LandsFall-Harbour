import assert from "node:assert/strict";
import { test } from "node:test";
import protobuf from "protobufjs/minimal.js";
import { decodeActivationReply, encodeActivationRequest, equalActivationPolicies,
  layerGuarded, setActivationLayer, setLayerGuard, validateActivationPolicy } from "../src/trackpadActivationProtocol.ts";

const { Writer, Reader } = protobuf;
const nested = (w, field, body) => w.uint32(field * 8 + 2).bytes(body.finish());
const caps = (guard = true) => {
  const message = Writer.create().uint32(8).uint32(3).uint32(16).uint32(2)
    .uint32(26).bytes(guard ? [6, 0, 31, 1] : [6, 31]).uint32(40).uint32(1).uint32(48).uint32(1);
  if (guard) message.uint32(56).uint32(1);
  else message.uint32(34).bytes([0, 1]);
  return decodeActivationReply(nested(Writer.create(), 1, message).finish()).capabilities;
};
function snapshot(mask, appliedMask = mask, phase = 0, shared = false) {
  const policy = m => {
    const p = Writer.create().uint32(8).uint32(2).uint32(18).bytes([6, 0, 31, 1]).uint32(24).uint32(1);
    if (m !== undefined) p.uint32(32).uint32(m);
    if (shared) p.uint32(40).uint32(650).uint32(48).bool(false);
    return p;
  };
  const message = nested(nested(Writer.create(), 1, policy(mask)), 2, policy(appliedMask))
    .uint32(25).fixed64("9007199254740993");
  nested(nested(message, 10, Writer.create()), 11, Writer.create());
  if (phase) message.uint32(96).uint32(phase);
  return decodeActivationReply(nested(Writer.create(), 2, message).finish()).snapshot;
}

function apply(policy) {
  const request = Reader.create(encodeActivationRequest("applyTemporary", policy, "9007199254740993"));
  assert.equal(request.uint32(), 26);
  const body = Reader.create(request.bytes());
  assert.equal(body.uint32(), 10);
  const values = Reader.create(body.bytes());
  const result = { layerIds: [] };
  while (values.pos < values.len) {
    const tag = values.uint32(), value = values.uint32();
    if (tag === 16) result.layerIds.push(value);
    else if (tag === 32) result.mask = value;
    else if (tag === 40) result.delay = value;
    else if (tag === 48) result.thumbs = value;
  }
  assert.equal(body.uint32(), 17);
  assert.equal(body.fixed64().toString(), "9007199254740993");
  return result;
}
const old = { schemaVersion: 2, layerIds: [6], sideMask: 1 };
const current = { ...old, typingGuardLayerMask: 0 };

test("legacy firmware protects 0/1, omits the mask, and cannot turn it on", () => {
  const legacy = caps(false);
  assert.equal(legacy.supportsTypingGuard, false);
  assert.equal(validateActivationPolicy(old, legacy), null);
  assert.ok(validateActivationPolicy(current, legacy));
  for (const id of [0, 1]) assert.ok(validateActivationPolicy(setActivationLayer(old, id, true), legacy));
  assert.equal(setLayerGuard(old, 6, true), old);
  assert.deepEqual(apply(old), { layerIds: [6] });
  assert.equal(equalActivationPolicies(old, current), false);
});

test("stable ID 0 and 1 activate independently; unchecking a layer clears just its own bit", () => {
  const support = caps();
  assert.equal(support.supportsTypingGuard, true);
  assert.equal(setLayerGuard(current, 0, true), current);
  const enabled = setActivationLayer(setActivationLayer(current, 1, true), 0, true);
  assert.equal(validateActivationPolicy(enabled, support), null);
  const guarded = setLayerGuard(setLayerGuard(enabled, 0, true), 1, true);
  assert.deepEqual(apply(guarded), { layerIds: [0, 1, 6], mask: 3 });
  assert.equal(layerGuarded(guarded, 0), true);
  assert.equal(layerGuarded(guarded, 6), false);
  assert.equal(equalActivationPolicies(guarded, enabled), false);
  const removed = setActivationLayer(guarded, 0, false);
  assert.deepEqual(apply(removed), { layerIds: [1, 6], mask: 2 });
  assert.deepEqual(apply(setLayerGuard(removed, 1, false)), { layerIds: [1, 6], mask: 0 });
  assert.deepEqual(apply(current), { layerIds: [6], mask: 0 });
});

test("packed snapshots and unpacked requests preserve explicit zero, bit 31 and revisions above 2^53", () => {
  const { saved, applied, revision } = snapshot(0, 0x80000001);
  assert.equal(revision, "9007199254740993");
  assert.equal(validateActivationPolicy(applied, caps()), null);
  assert.equal(saved.typingGuardLayerMask, 0);
  assert.equal(layerGuarded(applied, 31), true);
  assert.equal(equalActivationPolicies(applied, setLayerGuard(setLayerGuard(saved, 0, true), 31, true)), true);
  assert.equal(equalActivationPolicies(saved, applied), false);
  assert.deepEqual(apply(applied), { layerIds: [6, 0, 31, 1], mask: 0x80000001 });
});

test("missing, orphaned, malformed, out-of-range and duplicate state cannot silently clear a guard", () => {
  assert.ok(validateActivationPolicy(snapshot(undefined).saved, caps()));
  assert.throws(() => snapshot(1 << 4));
  for (const typingGuardLayerMask of [-1, 0x100000000, 1, 1.4, "0", null]) {
    const invalid = { ...old, typingGuardLayerMask };
    assert.ok(validateActivationPolicy(invalid, caps()));
    assert.throws(() => apply(invalid));
  }
  for (const layerIds of [[6, 6], [32], [-1], [0.4]]) {
    assert.ok(validateActivationPolicy({ ...current, layerIds }, caps()));
    assert.throws(() => apply({ ...current, layerIds }));
  }
  assert.ok(validateActivationPolicy({ ...current, sideMask: 2 }, caps()));
  assert.deepEqual(apply(setActivationLayer(setLayerGuard(current, 6, true), 6, false)), { layerIds: [], mask: 0 });
});

test("LP2 and all-up stages are diagnostic snapshots, not changes to the activation target", () => {
  const expected = snapshot(1);
  assert.equal(expected.typingGuardPhase, 0);
  for (const phase of [1, 2]) {
    const next = snapshot(1, 1, phase);
    assert.equal(next.typingGuardPhase, phase);
    assert.equal(equalActivationPolicies(next.applied, expected.applied), true);
  }
});

test("shared delay and explicit false survive layer edits and wire encoding", () => {
  const policy = snapshot(1, 1, 0, true).applied;
  assert.equal(policy.guardDelayMs, 650);
  assert.equal(policy.excludeThumbs, false);
  assert.equal(apply(setActivationLayer(policy, 31, false)).delay, 650);
  assert.equal(apply(policy).thumbs, 0);
  const changed = { ...policy, excludeThumbs: true };
  assert.equal(apply(changed).thumbs, 1);
  assert.ok(!equalActivationPolicies(policy, changed));
  for (const guardDelayMs of [49, 1001]) assert.throws(() => apply({ ...policy, guardDelayMs }));
});
