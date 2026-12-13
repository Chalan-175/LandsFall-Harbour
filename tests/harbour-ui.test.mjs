// Node 24+: node --test tests/harbour-ui.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { adjacentKey } from "../src/keymapFocus.ts";
import { describeBinding, keycodes, matchesKeySearch } from "../src/keymapPresentation.ts";
import { gestureTargets } from "../src/trackpadGestures.ts";

test("keyboard navigation follows rendered positions, including staggered thumbs and the split", () => {
  const points = [{ x: 100, y: 0 }, { x: 35, y: 0 }, { x: 0, y: 0 }, { x: 41, y: 36 }];
  assert.equal(adjacentKey(points, 1, "ArrowRight"), 0);
  assert.equal(adjacentKey(points, 1, "ArrowLeft"), 2);
  assert.equal(adjacentKey(points, 1, "ArrowDown"), 3);
  assert.equal(adjacentKey(points, 3, "ArrowUp"), 1);
  assert.equal(adjacentKey(points, 0, "ArrowRight"), 0);
});

test("key labels expand keycap notation without guessing unknown firmware values", () => {
  assert.equal(describeBinding("● Enter  ▬ L Ctrl"), "単押し Enter、長押し L Ctrl");
  assert.equal(describeBinding("▽"), "下のレイヤーを使用");
  assert.equal(describeBinding("—"), "動作なし");
  assert.equal(describeBinding("HID 0x1234"), "HID 0x1234");
});

test("search understands full width letters, abbreviations and Japanese aliases", () => {
  const search = term => [...keycodes.values()].filter(label => matchesKeySearch(label, term));
  assert.deepEqual(search("音量"), ["Volume +", "Volume −"]);
  assert.deepEqual(search("VOL-"), ["Volume −"]);
  assert.deepEqual(search("改行"), ["Enter"]);
  assert.deepEqual(search("ＥＮＴＥＲ"), ["Enter", "KP Enter"]);
  assert.equal(search("矢印").length, 4);
  assert.equal(search("").length, keycodes.size);
});

test("gesture picker covers each supported slot exactly once across firmware layouts", () => {
  for (const count of [58, 72, 74, 76, 78]) {
    for (const threeFingerDrag of [false, true]) {
      const targets = gestureTargets({
        showExtended: count >= 72, showRotation: count >= 74, threeFingerDrag,
        mirrored: count === 78, tipTapBindingCount: count >= 76 ? count : 0,
      });
      const slots = targets.flatMap(target => target.positions).sort((a, b) => a - b);
      assert.deepEqual(slots, Array.from({ length: count - 50 }, (_, i) => i + 50));
      assert.equal(targets[0].name === "3本指ドラッグ", threeFingerDrag);
      if (count === 76) assert.equal(targets.at(-1).name, "TipTap");
      if (count === 78) assert.equal(targets.at(-1).name, "3本指 TipTap");
    }
  }
});
