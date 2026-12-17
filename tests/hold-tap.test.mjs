import assert from "node:assert/strict";
import { test } from "node:test";
import { holdTap, holdTapGroups } from "../src/holdTap.ts";
import { bindingLabel } from "../src/keymapPresentation.ts";

test("Studio IDs are grouped by family and sorted independently of the active binding", () => {
  const names = { 1: "Mod-Tap (Balanced)", 2: "Layer-Tap (Tap Unless Interrupted)",
    3: "Layer-Tap", 4: "Layer-Tap (Tap Preferred)", 5: "Mod-Tap", 6: "Layer-Tap (Balanced)" };
  const groups = holdTapGroups([2, 1, 4, 3, 6, 5], names);
  assert.deepEqual(groups.get("layer").map(m => m.id), [3, 4, 6, 2]);
  assert.deepEqual(groups.get("mod").map(m => m.id), [5, 1]);
  assert.equal(groups.get("mod")[0].label, "Hold Preferred");
  assert.equal(holdTapGroups([3], names).get("layer").length, 1);
  assert.equal(holdTap("Mod-Tap (Custom)"), undefined);
  assert.equal(holdTap(undefined), undefined);
});

test("every flavor preserves the tap and hold legends", () => {
  for (const kind of ["Layer-Tap", "Mod-Tap"]) {
    for (const suffix of ["", " (Tap Preferred)", " (Balanced)", " (Tap Unless Interrupted)"]) {
      const key = { hidUsage: { keyboardMax: 255 } };
      const layer = kind === "Layer-Tap";
      const detail = { displayName: kind + suffix, metadata: [
        { param1: [layer ? { layerId: true } : key], param2: [key] },
      ] };
      const label = bindingLabel({ behaviorId: 1, param1: layer ? 3 : 0x700e0, param2: 0x7002c }, detail, []);
      assert.equal(label, layer ? "● Space  ▬ L3" : "● Space  ▬ L Ctrl");
    }
  }
});
