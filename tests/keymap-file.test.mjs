import assert from "node:assert/strict";
import { test } from "node:test";
import { buildKeymapFile, keymapImportChanges, keymapImportNotes, keymapImportSummary, planKeymapImport } from "../src/keymapFile.ts";

const details = { 1: { displayName: "Key Press" }, 2: { displayName: "Momentary Layer" } };
const deps = {
  parameters: (detail, param) => detail === details[2] && param === "param1" ? [{ layerId: true }] : [],
  validBinding: binding => binding.param2 === 0,
  equalBinding: (a, b) => a.behaviorId === b.behaviorId && a.param1 === b.param1 && a.param2 === b.param2,
};
const key = param1 => ({ behaviorId: 1, param1, param2: 0 });
const layer = (id, count) => ({ id, name: "Base", bindings: Array.from({ length: count }, () => key(0x70004)) });
const file = (...layers) => buildKeymapFile({ layers }, details, {}, "Other keyboard");
const plan = (input, ...layers) => planKeymapImport(input, { layers }, details, {}, deps);

test("map by layer order and common key numbers, including gesture slots but not extra positions", () => {
  const source = layer(30, 79);
  source.name = "Mac";
  for (const pos of [2, 50, 78]) source.bindings[pos] = key(0x70005);
  const target = layer(4, 78);
  const result = plan(file(source, layer(99, 78)), target);
  assert.deepEqual(result.drafts, [2, 50].map(keyPosition => ({ layerId: 4, keyPosition, binding: key(0x70005) })));
  assert.deepEqual(result.nameDrafts, { 4: "Mac" });
  assert.equal(keymapImportChanges(result), "割り当て 2 件とレイヤー名 1 件");
  assert.match(keymapImportNotes(result), /1 レイヤーでキー数が異なります/);
  assert.equal(result.extraLayers, 1);
  assert.deepEqual(target, layer(4, 78)); // planning is not application
});

test("a shorter file leaves the suffix untouched and remaps layer references by order", () => {
  const source = layer(10, 1);
  source.bindings[0] = { behaviorId: 2, param1: 12, param2: 0 };
  const result = plan(file(source, layer(12, 78)), layer(0, 78), layer(9, 78));
  assert.deepEqual(result.drafts, [{ layerId: 0, keyPosition: 0, binding: { behaviorId: 2, param1: 9, param2: 0 } }]);
});

test("never claim identical layouts or keymaps when changes cannot be imported", () => {
  const input = file(layer(0, 2));
  input.layers[0].bindings[0].behavior = "Unsupported";
  input.layers[0].bindings[1].param1 = -1;
  const result = plan(input, layer(0, 2));
  assert.equal(keymapImportChanges(result), "");
  assert.match(keymapImportSummary(result), /読み込める範囲に変更はありません/);
  assert.match(keymapImportSummary(result), /Unsupported/);
  assert.equal(result.invalid, 1);
});

test("reject ambiguous layer references and reordered indices before planning edits", () => {
  const f = file(layer(0, 2), layer(1, 2));
  f.layers[1].id = 0;
  assert.throws(() => plan(f, layer(1, 2)), /レイヤー/);
  f.layers[1].id = 1;
  f.layers.reverse();
  assert.throws(() => plan(f, layer(1, 2)), /レイヤー/);
});

test("unstable IDs and ambiguous display names must not substitute another behavior", () => {
  const f = file(layer(0, 2));
  f.layers[0].bindings[0].behavior = null;
  const result = planKeymapImport(f, { layers: [layer(0, 2)] },
    { ...details, 3: { displayName: "Key Press" } }, {}, deps);
  assert.deepEqual(result.drafts, []);
  assert.equal(result.invalid, 1);
  assert.ok(result.unknown.has("Key Press"));
});

test("a gesture-only action cannot be assigned to a physical key", () => {
  const f = file(layer(0, 51));
  for (const pos of [0, 50]) f.layers[0].bindings[pos].behavior = "Gesture Scroll";
  const result = planKeymapImport(f, { layers: [layer(0, 51)] },
    { ...details, 3: { displayName: "Gesture Scroll" } }, {}, deps);
  assert.deepEqual(result.drafts.map(d => d.keyPosition), [50]);
  assert.equal(result.invalid, 1);
});
