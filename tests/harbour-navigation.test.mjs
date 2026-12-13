import test from "node:test";
import assert from "node:assert/strict";
import {
  createNavigationGate, destinationFor, finishTrialBeforeNavigation, harbourRoutes, parseRoute, searchDestinations,
} from "../src/navigation.ts";
import { findAssignments, physicalKeyCount } from "../src/assignmentSearch.ts";
import { runSettingsEdits } from "../src/settingsEditOperations.ts";

test("menu, compact tabs, search, deep links and leave guards share all nine destinations", () => {
  const expected = {
    "#/keymap": ["keymap"], "#/keyboard/default-layer": ["host-base"],
    "#/trackpad/feel": ["trackpad-feel"], "#/trackpad/activation": ["trackpad-activation"],
    "#/trackpad/gestures": ["gesture-settings", "keymap"], "#/trackpad/playground": [],
    "#/setup/keys": [], "#/setup/trackpad": [], "#/diagnostics": ["processing"],
  };
  assert.deepEqual(harbourRoutes, Object.keys(expected));
  assert.deepEqual(searchDestinations("　").map(item => item.route), harbourRoutes);
  for (const route of harbourRoutes) {
    assert.equal(parseRoute(route), route);
    assert.deepEqual(destinationFor(route).edits, expected[route]);
  }
  assert.equal(parseRoute("#/keyboard"), "#/keymap");
  assert.equal(parseRoute("#/key-trial"), "#/setup/keys");
  assert.equal(parseRoute("#/setup"), "#/setup/keys");
  assert.equal(parseRoute("#/pointer-playground"), "#/trackpad/playground");
  assert.equal(parseRoute("#/trackpad/calibration"), "#/diagnostics");
  assert.equal(parseRoute("#/unknown"), "#/keymap");
});

test("Japanese search handles kana, full-width input, aliases, multiple terms and empty results", () => {
  const first = query => searchDestinations(query)[0]?.route;
  assert.equal(first("きーまっぷ"), "#/keymap");
  assert.equal(first("ぷりせっと　ＢＴ"), "#/trackpad/feel");
  assert.equal(first("感度"), "#/trackpad/feel");
  assert.equal(first("ｔＩＰｔＡＰ"), "#/trackpad/gestures");
  assert.equal(first("ログ"), "#/diagnostics");
  assert.equal(first("試遊"), "#/trackpad/playground");
  assert.equal(first("深海 くりおね"), "#/trackpad/playground");
  assert.equal(first("深海観測室"), "#/trackpad/playground");
  assert.equal(first("水滴 発光弾"), "#/trackpad/playground");
  assert.equal(first("Ｃｌｉｏｎｅ"), "#/trackpad/playground");
  assert.equal(first("センサー エラー"), "#/setup/trackpad");
  assert.equal(first("レイヤー 接続先"), "#/keyboard/default-layer");
  assert.equal(first("ごみ箱"), undefined);
});

test("search cannot bypass leave cancellation or race an active trial's cleanup", async () => {
  let allow = false;
  const events = [];
  const gate = createNavigationGate(async () => {
    if (!allow) return false;
    let running = true;
    await finishTrialBeforeNavigation({
      isOperating: () => running,
      waitForIdle: async () => { events.push("idle"); running = false; },
      isActive: () => true,
      stop: async () => { events.push("stop"); },
      waitForClose: async () => { events.push("close"); },
    });
  }, (route, canceled) => events.push(canceled ? "stay:" + route : route), "#/setup/keys");
  const target = searchDestinations("感度")[0].route;
  await gate.request(target);
  assert.deepEqual(events, ["stay:#/setup/keys"]);
  allow = true;
  const first = gate.request(target);
  assert.equal(gate.request("#/diagnostics"), first);
  await first;
  assert.deepEqual(events, ["stay:#/setup/keys", "idle", "stop", "close", target]);
});

test("session interruption during confirmation never continues with the next registered edit", async () => {
  for (const choice of ["save", "discard"]) {
    let active = true;
    const actions = [];
    const edits = new Map(["first", "next"].map(label => [label, {
      label, dirty: true, canSave: true, canDiscard: true,
      [choice]: async () => { actions.push(label); active = false; return true; },
    }]));
    const result = await runSettingsEdits(edits, ["first", "next"], choice, () => active);
    assert.deepEqual(actions, ["first"]);
    assert.deepEqual(result, { completed: ["first"], failed: "next" });
  }
});

const hid = { hidUsage: { keyboardMax: 255, consumerMax: 300 } };
const details = {
  1: { displayName: "Key Press", metadata: [{ param1: [hid], param2: [] }] },
  2: { displayName: "Mod-Tap", metadata: [{ param1: [hid], param2: [hid] }] },
  3: { displayName: "Transparent", metadata: [] },
};
const kp = param1 => ({ behaviorId: 1, param1, param2: 0 });
const layer = (id, bindings) => ({ id, name: "Layer " + id, bindings });

test("assignment search uses real layer IDs and drafts, including tap-hold, modifiers and localized labels", () => {
  const layers = [
    layer(7, [kp(0x70004), kp(0x7002c), kp(0x7003a), kp(0x70043)]),
    layer(13, [kp(0x08070004), { behaviorId: 2, param1: 0x700e2, param2: 0x70028 }, kp(0xc00e9), kp(0x70004)]),
  ];
  const draft = [{ layerId: 13, keyPosition: 3, binding: kp(0x70028) }];
  const hits = query => findAssignments(query, layers, 4, details, draft).matches.map(item => [item.layerId, item.position]);
  assert.deepEqual(hits("Ａ"), [[7, 0], [13, 0]]);
  assert.deepEqual(hits("cmd+a"), [[13, 0]]);
  assert.deepEqual(hits("F1"), [[7, 2]]);
  assert.deepEqual(hits("改行"), [[13, 1], [13, 3]]);
  assert.deepEqual(hits("長押し option"), [[13, 1]]);
  assert.deepEqual(hits("音量"), [[13, 2]]);
  assert.deepEqual(hits(""), []);
  assert.equal(layers[1].bindings[3].param1, 0x70004);
});

test("displayed modifier names match verbatim without confusing left/right with letter keys", () => {
  const bindings = [kp(0x02070004), kp(0x700e5), kp(0x700e0), kp(0x7000f), kp(0x70015)];
  const hits = query => findAssignments(query, [layer(1, bindings)], 5, details, []).matches.map(hit => hit.position);
  assert.deepEqual(hits("L Shift + A"), [0]);
  assert.deepEqual(hits("L Shift"), [0]);
  assert.deepEqual(hits("R Shift"), [1]);
  assert.deepEqual(hits("L Ctrl"), [2]);
  assert.deepEqual(hits("L"), [3]);
  assert.deepEqual(hits("R"), [4]);
});

test("physical search excludes virtual gesture slots and incompatible or missing layouts", () => {
  for (const count of [50, 58, 72, 74, 76, 78]) {
    const bindings = Array.from({ length: count }, (_, index) => kp(index < 50 ? 0x70004 : 0x70028));
    for (const size of [50, count]) {
      assert.equal(physicalKeyCount(count, size), 50);
      assert.equal(findAssignments("Enter", [layer(4, bindings)], size, details, []).matches.length, 0);
      assert.equal(findAssignments("A", [layer(4, bindings)], size, details, []).matches.length, 50);
    }
    for (const size of [0, 49]) {
      assert.deepEqual(findAssignments("A", [layer(4, bindings)], size, details, []), { matches: [], skipped: 1 });
    }
  }
});
