import test from "node:test";
import assert from "node:assert/strict";
import { tipTapCanHold } from "../src/tipTapBindings.ts";
import {
  buttonAssignment, eventMask, heldLabel, keyAssignment, matchesOutput, outputLabel,
  scrollAssignment, wheelOutput,
} from "../src/gestureOutput.ts";
test("match physical key codes with exactly the observed logical modifiers; never match text", () => {
  const target = keyAssignment(0x8007000e);
  assert.equal(target.label, "R GUI + K");
  const event = { kind: "key", code: "KeyK", mods: eventMask({ metaKey: true }) };
  assert(matchesOutput(target.expected, event));
  assert(!matchesOutput(target.expected, { ...event, mods: 9 }));
  assert(!matchesOutput(target.expected, { ...event, code: "KeyJ" }));
  assert(!matchesOutput(target.expected, { kind: "button", button: 0, mods: 8 }));
  assert.equal(outputLabel(event), "GUI + K");
  assert.equal(outputLabel({ ...event, code: "UnlistedCode", key: "private text", mods: 0 }), "その他のキー");
  assert.equal(heldLabel(7), "Ctrl + Shift + Alt");
  assert.equal(keyAssignment(4).expected.code, "KeyA");
  assert.equal(keyAssignment(0x700e2).expected.mods, 4);
  assert.equal(keyAssignment(0x70029).expected, undefined);
  assert.equal(keyAssignment(0xc00e9).expected, undefined);
  assert.equal(keyAssignment(0x7ffff).expected, undefined);
});

test("button masks use DOM button order, not ZMK bit order; unsupported combinations never guess", () => {
  assert.deepEqual([1, 2, 4, 8, 16].map(mask => buttonAssignment(mask).expected.button), [0, 2, 1, 3, 4]);
  assert.equal(buttonAssignment(3), null);
  assert.equal(buttonAssignment(32), null);
  assert(!matchesOutput(buttonAssignment(2).expected, { kind: "button", button: 2, mods: 1 }));

});

test("Gesture Scroll modifiers, signed Mouse Scroll axes and real host wheel deltas", () => {
  for (const [index, [deltaX, deltaY, raw]] of [[0, -1, 1], [0, 1, 65535], [-1, 0, 0xffff0000], [1, 0, 0x10000]].entries()) {
    const actual = wheelOutput({ deltaX, deltaY, ctrlKey: true });
    const custom = scrollAssignment(true, 16, index);
    const standard = scrollAssignment(false, raw, 0);
    assert(matchesOutput(custom.expected, actual));
    assert(!matchesOutput(standard.expected, actual));
    assert(matchesOutput(standard.expected, { ...actual, mods: 0 }));
  }
  assert.equal(wheelOutput({ deltaX: 0, deltaY: 0 }), null);
  assert.equal(scrollAssignment(true, 0, 4), null);
  assert.equal(scrollAssignment(false, 0x10001, 0), null);
  assert.equal(scrollAssignment(false, 0, 0), null);
});

test("only a non-modifier key with implicit modifiers supports TipTap hold", () => {
  const binding = param1 => ({ param1 });
  assert.equal(tipTapCanHold(binding(0x0407002b), "Key Press"), true);
  assert.equal(tipTapCanHold(binding(0x0407002b), "Mouse Key Press"), false);
  assert.equal(tipTapCanHold(binding(0x040700e2), "Key Press"), false);
  assert.equal(tipTapCanHold(binding(0x0007002b), "Key Press"), false);
});
