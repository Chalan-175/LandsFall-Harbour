import test from "node:test";
import assert from "node:assert/strict";
import { compareFeel, duplicatePreset, preparePreset, PRESET_KEY, readShelf, writeShelf } from "../src/feelPresetLibrary.ts";
import { defaultTrackpadSettings } from "../src/trackpadSettingsProtocol.ts";
import { hasFeelConflict, reconcileFeelDraft } from "../src/trackpadRefresh.ts";

const range = (min, max) => ({ min, max });
const caps = {
  apiVersion: 4, schemaVersion: 2, supportsSettings: true, bleProfileCount: 2,
  cursorSensitivityPercent: range(25, 400), scrollSpeedPercent: range(10, 300), scrollStartTenthsMm: range(0, 100),
  accelerationThreshold: range(1, 1000), accelerationSaturation: range(2, 2000), accelerationMaxPercent: range(100, 3000),
  inertiaStartThreshold: range(1, 1000), inertiaDecayPercent: range(1, 99), inertiaMaxDurationMs: range(0, 5000),
  inertiaUnlimitedDurationMs: 0, inertiaInitialVelocityPercent: range(100, 1000),
};
const current = { ...defaultTrackpadSettings(), scrollStartTenthsMm: 7 };
const saved = { name: "CAD用", settings: current };

function memory(source = null) {
  return {
    getItem(key) { assert.equal(key, PRESET_KEY); return source; },
    setItem(key, text) { assert.equal(key, PRESET_KEY); source = text; },
  };
}

test("local presets round-trip without capturing device IDs or a target profile", () => {
  const store = memory();
  const shelf = writeShelf(readShelf(store), [saved], store);
  assert.deepEqual(readShelf(store), shelf);
  assert.deepEqual(JSON.parse(store.getItem(PRESET_KEY)), [saved]);
  assert.equal(duplicatePreset(shelf.items, "  ｃａｄ用  "), true);
  assert.equal(duplicatePreset(shelf.items, "動画用"), false);
  writeShelf(shelf, [], store);
  assert.deepEqual(readShelf(store).items, []);
});

test("malformed, foreign or future browser records cannot be applied or overwritten", () => {
  const invalid = [
    "{", "null", "{}", JSON.stringify([saved, { ...saved, name: "ｃａｄ用" }]),
    ...[{ schemaVersion: 1 }, { invertY: 1 }, { scrollSpeedPercent: null },
      { cursorSensitivityPercent: -1 }, { scrollStartTenthsMm: 0.5 }, { profileId: 3 }]
      .map(payload => JSON.stringify([{ name: "A", settings: { ...current, ...payload } }])),
  ];
  for (const source of invalid) {
    const store = memory(source);
    const shelf = readShelf(store);
    assert.ok(shelf.error, source);
    assert.equal(shelf.items.length, 0);
    assert.throws(() => writeShelf(shelf, [], store));
    assert.equal(store.getItem(PRESET_KEY), source);
  }
});

test("blocked storage, failed writes and newer data from another tab do not erase the shelf", () => {
  assert.ok(readShelf({ getItem() { throw new Error("blocked"); } }).error);
  const store = memory(JSON.stringify([saved]));
  const shelf = readShelf(store);
  assert.throws(() => writeShelf(shelf, [saved, { ...saved, name: "ｃａｄ用" }], store), /invalid/);
  assert.throws(() => writeShelf(shelf, [{ ...saved, settings: { ...current, schemaVersion: 99 } }], store), /invalid/);
  assert.throws(() => writeShelf(shelf, [], { ...store, setItem() { throw new Error("quota"); } }), /quota/);
  assert.deepEqual(readShelf(store).items, [saved]);
  store.setItem(PRESET_KEY, "[]");
  assert.throws(() => writeShelf(shelf, [saved], store), /stale/);
  assert.equal(store.getItem(PRESET_KEY), "[]");
});

test("presets are checked against the target without mutating the source or current settings", () => {
  const older = Object.freeze(defaultTrackpadSettings());
  const result = preparePreset(older, current, caps);
  assert.equal(result.error, null);
  assert.equal(result.settings.scrollStartTenthsMm, current.scrollStartTenthsMm);
  assert.equal(older.scrollStartTenthsMm, undefined);
  assert.ok(preparePreset(current, older, { ...caps, scrollStartTenthsMm: undefined }).error);
  assert.equal(preparePreset(older, older, caps).error, null);
  for (const patch of [{ cursorSensitivityPercent: 500 }, { accelerationThreshold: 360 },
    { scrollSpeedPercent: 105 }, { schemaVersion: 1 }, { accelerationMaxPercent: 90 },
    { scrollStartTenthsMm: 101 }, { inertiaMaxDurationMs: 49 }, { inertiaInitialVelocityPercent: 1100 }]) {
    assert.ok(preparePreset({ ...current, ...patch }, current, caps).error, JSON.stringify(patch));
  }
});

test("only the changed fields appear with the units and labels shown in the editor", () => {
  assert.deepEqual(compareFeel(current, current), []);
  const next = { ...current, cursorSensitivityPercent: 90, scrollStartTenthsMm: 12, invertY: true,
    inertiaInitialVelocityPercent: 150, inertiaMaxDurationMs: 600 };
  assert.deepEqual(compareFeel(current, next).map(({ from, to }) => [from, to]), [
    ["100%", "90%"], ["0.7 mm", "1.2 mm"], ["オフ", "オン"], ["1 倍", "1.5 倍"], ["上限なし", "600 ms"],
  ]);
});

test("a poll can update runtime indicators but may not change the baseline for auto-apply", () => {
  const base = { applied: current, revision: "10", runtimeProfileId: 0 };
  const other = { ...current, cursorSensitivityPercent: 125 };
  assert.equal(hasFeelConflict(base, { ...base, runtimeProfileId: 1, runtimeSettings: other }), false);
  assert.equal(hasFeelConflict(base, { ...base, revision: "11" }), true);
  assert.equal(hasFeelConflict(base, { ...base, applied: other }), true);
});

test("an external revision followed by refresh adopts the device value, never stages an untouched old value", () => {
  const incoming = { ...current, cursorSensitivityPercent: 177 };
  const refreshed = reconcileFeelDraft({ ...current }, current, incoming);
  assert.equal(refreshed.draft, incoming);
  assert.equal(refreshed.review, false);
  const draft = { ...current, cursorSensitivityPercent: 111 };
  const preserved = reconcileFeelDraft(draft, current, incoming);
  assert.equal(preserved.draft, draft);
  assert.equal(preserved.review, true);
  assert.equal(reconcileFeelDraft(draft, current, { ...draft }).review, false);
});
