import assert from "node:assert/strict";
import { test } from "node:test";
import protobuf from "protobufjs/minimal.js";
import { collectSettingsBackup, keymapFromBackup, parseTrackpadFile, savedTrackpadSettings,
  SETTINGS_BACKUP_FORMAT } from "../src/settingsBackup.ts";
import { TRACKPAD_SUBSYSTEM, defaultTrackpadSettings } from "../src/trackpadSettingsProtocol.ts";
import { HOST_BASE_LAYER_SUBSYSTEM } from "../src/hostBaseLayerProtocol.ts";

const range = (min, max) => ({ min, max });
const caps = {
  apiVersion: 4, schemaVersion: 2, supportsSettings: true, bleProfileCount: 1,
  cursorSensitivityPercent: range(10, 350), scrollSpeedPercent: range(10, 300), scrollStartTenthsMm: range(0, 100),
  accelerationThreshold: range(1, 400), accelerationSaturation: range(2, 800), accelerationMaxPercent: range(100, 1200),
  inertiaStartThreshold: range(1, 100), inertiaDecayPercent: range(1, 99), inertiaMaxDurationMs: range(50, 10000),
  inertiaInitialVelocityPercent: range(100, 1000), inertiaUnlimitedDurationMs: 0,
};
const current = { ...defaultTrackpadSettings(), invertX: true, scrollStartTenthsMm: 37 };
const single = (settings = { scrollSpeedPercent: 140 }) => ({
  format: "landsfall-harbour-trackpad", version: 1, profile: "USB", settings: { schemaVersion: 2, ...settings },
});
const backup = { format: SETTINGS_BACKUP_FORMAT, version: 1, keymap: { layers: [] },
  trackpad: [{ profileId: 0, profile: "USB", settings: single().settings },
    { profileId: 1, profile: "BT1", settings: single({ scrollSpeedPercent: 120 }).settings }] };
const parse = (file, id = 0) => parseTrackpadFile(file, current, id, caps);

test("full and single profiles preserve absent values and do not mutate the current profile", () => {
  assert.deepEqual(parse(backup), { ...current, scrollSpeedPercent: 140 });
  assert.deepEqual(parse(backup, 1), { ...current, scrollSpeedPercent: 120 });
  assert.deepEqual(parse(single()), parse(backup));
  assert.equal(current.scrollSpeedPercent, 100);
  assert.deepEqual(keymapFromBackup(backup), backup.keymap);
});

test("reject mismatched, missing, malformed and duplicate profile identities", () => {
  for (const profile of ["BT1", null, undefined, "usb"]) assert.throws(() => parse({ ...single(), profile }));
  assert.throws(() => parse({ ...single(), profileId: 1 }));
  for (const trackpad of [null, {}, [], [null], [backup.trackpad[1]], [...backup.trackpad, backup.trackpad[0]],
    [{ ...backup.trackpad[0], profileId: 1 }], [{ ...backup.trackpad[0], profileId: "0" }]]) {
    assert.throws(() => parse({ ...backup, trackpad }));
  }
  assert.throws(() => parse(backup, 2));
});

test("both import paths reject unknown wrapper versions and missing or invalid schemas", () => {
  for (const version of [0, 2, "1", undefined]) {
    assert.throws(() => parse({ ...single(), version }));
    assert.throws(() => parse({ ...backup, version }));
    assert.throws(() => keymapFromBackup({ ...backup, version }));
  }
  assert.throws(() => keymapFromBackup({ ...backup, keymap: null }));
  for (const schemaVersion of [undefined, 1, "2", 3]) assert.throws(() => parse(single({ schemaVersion, invertX: false })));
});

test("type, unknown fields, range, step and interdependent values fail before applying", () => {
  for (const value of ["140", false, -10, 10.5, 119, 310, null, [], {}, Infinity]) {
    assert.throws(() => parse(single({ scrollSpeedPercent: value })));
  }
  for (const invalid of [{}, { invertY: 1 }, { unknown: false }, { accelerationThreshold: 361 },
    { scrollStartTenthsMm: 101 }, { inertiaMaxDurationMs: 10 }, { touchAssist: { typingGuardMs: 0 } }]) {
    assert.throws(() => parse(single(invalid)));
  }
});

test("only supported travel thresholds can be restored, including zero omitted on the wire", () => {
  const noTravel = { ...caps, scrollStartTenthsMm: undefined };
  assert.equal(savedTrackpadSettings(defaultTrackpadSettings(), caps).scrollStartTenthsMm, 0);
  assert.equal(Object.hasOwn(savedTrackpadSettings(current, noTravel), "scrollStartTenthsMm"), false);
  assert.throws(() => parseTrackpadFile(single({ scrollStartTenthsMm: 0 }), current, 0, noTravel));
  assert.throws(() => savedTrackpadSettings(current, { ...caps, supportsSettings: false }));
});

test("nested values omitted by an earlier file are retained; explicit zero and false are not omissions", () => {
  const extended = { ...current, touchAssist: { cursorInertiaStrengthPercent: 180, cursorInertiaDisabled: true } };
  const supported = { ...caps, touchAssist: { cursorInertiaStrengthPercent: range(10, 500), supportsCursorInertia: true } };
  const apply = fields => parseTrackpadFile(single(fields), extended, 0, supported);
  assert.deepEqual(apply({ invertY: true }).touchAssist, extended.touchAssist);
  assert.deepEqual(apply({ touchAssist: { cursorInertiaStrengthPercent: 0 } }).touchAssist, { cursorInertiaStrengthPercent: 0, cursorInertiaDisabled: true });
  assert.deepEqual(apply({ touchAssist: { cursorInertiaDisabled: false } }).touchAssist,
    { cursorInertiaStrengthPercent: 180, cursorInertiaDisabled: false });
  for (const touchAssist of [null, {}, [], { cursorInertiaDisabled: 1 }, { cursorInertiaStrengthPercent: -1 }, { other: false }]) {
    assert.throws(() => apply({ touchAssist }));
  }
});

const live = { layers: [{ id: 7, bindings: [] }] };
const options = { device: "LandsFall", isCurrent: () => true, buildKeymap: keymap => keymap };
function mock({ dirty = [], subsystems = [], reply } = {}) {
  let checks = 0;
  return async request => {
    if (request.keymap?.checkUnsavedChanges) {
      const index = checks++;
      return { keymap: { checkUnsavedChanges: index in dirty ? dirty[index] : false } };
    }
    if (request.keymap?.getKeymap) return { keymap: { getKeymap: live } };
    if (request.custom?.listCustomSubsystems) return { custom: { listCustomSubsystems: { subsystems } } };
    if (request.custom?.call && reply) return { custom: { call: { payload: reply(request.custom.call) } } };
    throw new Error("Unexpected RPC");
  };
}

test("clean keymap is re-read, unsupported sections are explicitly listed", async () => {
  const result = await collectSettingsBackup(mock(), options);
  assert.deepEqual(result.keymap, live);
  assert.equal(result.skipped.length, 5);
  assert.deepEqual(result.trackpad, []);
});

test("dirty or unverified keymap before, during, or after read blocks the download", async () => {
  for (const dirty of [[true], [undefined], [false, true], [false, undefined], [false, false, true]]) {
    await assert.rejects(collectSettingsBackup(mock({ dirty }), options), /保存/);
  }
});

test("lock or disconnect during RPC aborts the entire backup, including errors inside optional sections", async () => {
  let sameSession = true;
  const rpc = mock();
  await assert.rejects(collectSettingsBackup(async req => {
    if (req.keymap?.getKeymap) sameSession = false;
    return rpc(req);
  }, { ...options, isCurrent: () => sameSession }), /中止/);
  await assert.rejects(collectSettingsBackup(mock({ subsystems: [{ index: 1, identifier: TRACKPAD_SUBSYSTEM }],
    reply: () => { throw new Error("disconnected"); } }), options), /中止/);
});

// Simple protobuf fixtures use the public wire format, not hardware data.
function encode(fields) {
  const writer = protobuf.Writer.create();
  for (const [key, value] of Object.entries(fields)) {
    const tag = Number(key) << 3;
    if (typeof value === "bigint") writer.uint32(tag | 1).fixed64(String(value));
    else if (typeof value === "number") writer.uint32(tag).uint32(value);
    else writer.uint32(tag | 2).bytes(Array.isArray(value) ? value : encode(value));
  }
  return writer.finish();
}

test("saved values only; mismatched host IDs are excluded for both profiles and base layers", async () => {
  const subsystems = [{ index: 2, identifier: TRACKPAD_SUBSYSTEM }, { index: 3, identifier: HOST_BASE_LAYER_SUBSYSTEM }];
  const profileCaps = { 1: 4, 2: 1, 4: 2, 21: 1 };
  const ranges = [caps.cursorSensitivityPercent, caps.scrollSpeedPercent, caps.accelerationThreshold,
    caps.accelerationSaturation, caps.accelerationMaxPercent, caps.inertiaStartThreshold, caps.inertiaDecayPercent,
    caps.inertiaMaxDurationMs, caps.inertiaInitialVelocityPercent];
  ranges.forEach(({ min, max }, i) => { profileCaps[i === 8 ? 20 : i + 5] = { 1: min, 2: max }; });
  const saved = { 1: 2, 2: 100, 3: 100, 7: 10, 8: 360, 9: 1000, 11: 1, 12: 90, 14: 100 };
  const preview = { ...saved, 3: 220 };
  const reply = ({ subsystemIndex, payload }) => {
    const capabilities = payload[0] === 10;
    // Always reply for USB, even when BT1 was requested.
    if (subsystemIndex === 2) return encode(capabilities ? { 2: profileCaps } :
      { 3: { 1: saved, 2: preview, 4: 4n, 5: 2n, 6: 1, 12: {}, 13: {}, 17: preview } });
    return encode(capabilities ? { 1: { 1: 1, 2: 1, 3: [0, 1] } } : { 2: { 2: 1, 3: 4n, 5: 0, 6: 1, 7: 1 } });
  };
  const out = await collectSettingsBackup(mock({ subsystems, reply }), options);
  assert.deepEqual(out.trackpad.map(p => [p.profile, p.settings.scrollSpeedPercent]), [["USB", 100]]);
  assert.deepEqual(out.hostBaseLayers, [{ profile: "USB", profileId: 0, baseLayerId: 1 }]);
  assert.equal(out.skipped.filter(reason => reason.includes("BT1")).length, 2);
});
