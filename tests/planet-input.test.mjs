import test from "node:test";
import assert from "node:assert/strict";
import { eventMask } from "../src/gestureOutput.ts";
import { createPlanetInput, planetBindings } from "../src/planetInput.ts";

const details = Object.fromEntries([
  "None", "Key Press", "Transparent", "Mouse Key Press", "Mouse Scroll", "Gesture Scroll", "User Macro",
].map((displayName, id) => [id, { displayName, metadata: [] }]));
const bind = (behaviorId, param1 = 0, param2 = 0) => ({ behaviorId, param1, param2 });
const kp = (usage, mods = 0) => bind(1, ((mods << 24) | 0x70000 | usage) >>> 0);

function map({ count = 78, slots = {}, changes = {}, right = false, version = 5 } = {}) {
  const row = { id: 6, name: "Trackpad", bindings: Array.from({ length: count }, (_, i) => slots[i] ?? bind(0)) };
  const saved = {
    single: false, continuous: false, sensitivity: Array(13).fill(100), modes: Array(18).fill(1),
    rotation: { modes: [1, 2], sensitivity: 90 }, threeFingerAction: "swipe",
  };
  const snapshot = version ? { apiVersion: version, status: 0, saved, applied: { ...saved, ...changes } } : null;
  return planetBindings(row, details, snapshot, right);
}
function session(options) {
  const bindings = map(options);
  const queue = [];
  const input = createPlanetInput(bindings, action => queue.push(action));
  const tap = (code, mods = 0) => { input.keyDown(code, mods, false); input.keyUp(code, mods); };
  return { input, queue, tap, entries: bindings.entries };
}

test("only firmware-supported virtual positions are exposed; drag replaces three-finger swipe", () => {
  for (const [count, expected] of [[50, 0], [58, 8], [72, 22], [74, 24], [76, 24], [78, 24], [79, 0]]) {
    const bindings = map({ count });
    assert.equal(bindings.entries.length, expected);
    assert(bindings.entries.every(b => b.status === "unassigned"));
  }
  const drag = map({ changes: { threeFingerAction: "drag" } });
  assert(drag.drag);
  assert.equal(drag.entries[0].position, 54);
  assert.equal(drag.entries.length, 20);
  assert.equal(map({ slots: { 72: kp(4) }, changes: { rotation: undefined } }).entries.at(-2).status, "unknown");
  assert.equal(map({ slots: { 70: kp(4) }, version: 0 }).entries[20].status, "unknown");
  assert.deepEqual(planetBindings(null, {}, null, false), { entries: [], drag: false });
});

test("swipe direction is the firmware slot, not the emitted key; compare the full logical modifier set", () => {
  const { queue, tap } = session({ slots: {
    50: kp(79, 1), 51: kp(5, 0x80), 52: kp(6), 53: kp(7),
    54: kp(8), 55: kp(9), 56: kp(10), 57: kp(11),
  } });
  tap("ArrowRight");
  tap("ArrowRight", 3);
  tap("KeyB", 1);
  assert.equal(queue.length, 0);
  tap("ArrowRight", 1);
  tap("KeyB", 8);
  for (const key of "CDEFGH") tap("Key" + key);
  assert.deepEqual(queue, [3, 4].flatMap(fingers =>
    ["left", "up", "down", "right"].map(direction => ({ type: "rocket", fingers, direction }))));
});

test("all edges and corners mirror only on the right pad with v5; rotation never mirrors", () => {
  const slots = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [58 + i, kp(4 + i)]));
  Object.assign(slots, { 72: kp(16), 73: kp(17) });
  for (const [right, version] of [[false, 5], [true, 4], [true, 5]]) {
    const { queue, tap } = session({ slots, right, version });
    for (const letter of "ABCDEFGHIJKLMN") tap("Key" + letter);
    const [a, b] = right && version === 5 ? ["right", "left"] : ["left", "right"];
    assert.deepEqual(queue.slice(0, 12), [
      "top", "top", "bottom", "bottom", a, a, b, b, "top-" + a, "top-" + b, "bottom-" + a, "bottom-" + b,
    ].map(edge => ({ type: "light", edge })));
    assert.deepEqual(queue.slice(12), [{ type: "rotate", direction: "cw" }, { type: "rotate", direction: "ccw" }]);
  }
});

test("hold ends on base keyup even after modifiers are released; OS autorepeat creates no gesture", () => {
  const modes = Array(18).fill(1);
  modes[16] = 0;
  modes[17] = 2;
  const { input, queue, entries, tap } = session({ changes: { modes }, slots: {
    70: kp(4, 1), 71: kp(5), 72: kp(6),
  } });
  assert.deepEqual(entries.slice(-4).map(b => b.mode), ["hold", "repeat", "once", "repeat"]);
  input.keyDown("ControlLeft", 1, false);
  input.keyDown("KeyA", 1, false);
  input.keyDown("KeyA", 1, true);
  input.keyDown("KeyA", 1, false);
  input.keyUp("ControlLeft", 0);
  assert.deepEqual(queue, [{ type: "pinch", direction: "in", phase: "start" }]);
  input.keyUp("KeyA", 0);
  assert.deepEqual(queue.at(-1), { type: "pinch", direction: "in", phase: "end" });
  tap("KeyB");
  tap("KeyB");
  input.keyDown("KeyB", 0, true);
  assert.deepEqual(queue.slice(2), Array(2).fill({ type: "pinch", direction: "out", phase: "pulse" }));
  input.keyDown("KeyA", 1, false);
  input.release();
  assert.deepEqual(queue.slice(-2), [{ type: "pinch", direction: "in", phase: "end" }, { type: "release" }]);
  input.keyUp("KeyA", 0);
  assert.equal(queue.at(-1).type, "release");
});

test("single and repeated pinches use one pulse per actual press, including legacy mode flags", () => {
  for (const continuous of [true, false]) {
    const { entries, input, queue, tap } = session({ version: 3,
      changes: { modes: undefined, continuous, single: !continuous }, slots: { 70: kp(4) } });
    assert.equal(entries[20].mode, continuous ? "repeat" : "once");
    input.keyDown("KeyA", 0, false);
    input.keyDown("KeyA", 0, true);
    input.keyUp("KeyA", 0);
    tap("KeyA");
    assert.deepEqual(queue, Array(2).fill({ type: "pinch", direction: "in", phase: "pulse" }));
  }
});

test("ambiguous signatures, including TipTap aliases, never hijack clicks, scrolling, or other actions", () => {
  const { entries, input, queue, tap } = session({ slots: {
    50: kp(4, 1), 51: kp(4, 16), 52: kp(5), 53: bind(3, 1), 54: bind(3, 2),
    55: bind(4, 1), 56: bind(5, 0, 1), 57: bind(6), 58: bind(2), 59: bind(1, 0xc00e9),
    60: kp(41), 61: bind(99), 62: kp(224), 74: kp(5),
  } });
  assert.deepEqual(entries.slice(0, 7).map(b => b.status), Array(7).fill("duplicate"));
  assert.deepEqual(entries.slice(7, 13).map(b => b.status), Array(6).fill("unknown"));
  tap("KeyA", 1);
  tap("KeyB");
  tap("Escape");
  tap("ControlLeft", 1);
  assert.deepEqual(queue, []);
  input.buttonDown(0, 0);
  input.buttonDown(2, 0);
  input.wheel(0, -100, 0);
  input.wheel(50, 60, 0);
  assert.deepEqual(queue, [
    { type: "click", button: "left" }, { type: "click", button: "right" },
    { type: "scroll", dx: 0, dy: -100 }, { type: "scroll", dx: 50, dy: 60 },
  ]);
});

test("Gesture Scroll matches both direction and exact modifier set, independently of left/right", () => {
  const axes = [[0, -20], [0, 20], [-20, 0], [20, 0]];
  const masks = [1, 2, 4, 8, 5, 10];
  const events = [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true },
    { ctrlKey: true, altKey: true }, { shiftKey: true, metaKey: true }];
  for (const side of [0, 4]) {
    const slots = Object.fromEntries(masks.flatMap((mods, i) => axes.map((_, j) =>
      [50 + (i * 4) + j, bind(5, mods << side, j)])));
    const { entries, queue, input } = session({ slots });
    assert(entries.every(item => item.status === "ready"));
    for (const [i, event] of events.entries()) {
      for (const [j, [dx, dy]] of axes.entries()) {
        input.wheel(dx, dy, eventMask(event));
        assert.deepEqual(queue.pop(), entries[(i * 4) + j].action);
      }
    }
    input.wheel(0, -12, 15); // no partial-match fallback
    assert.deepEqual(queue, []);
  }
});

test("Ctrl + up/down in the firmware pinch example remain distinct throughout a held reversal", () => {
  const { entries, input, queue } = session({
    slots: { 70: bind(5, 1, 1), 71: bind(5, 1, 0) }, changes: { modes: Array(18).fill(0) },
  });
  assert.deepEqual(entries.slice(20, 22).map(b => b.status), ["ready", "ready"]);
  input.keyDown("ControlLeft", 1, false);
  input.wheel(0, -18, 1);
  input.wheel(0, -9, 1);
  input.wheel(0, 3, 1);
  input.keyUp("ControlLeft", 0);
  assert.deepEqual(queue, ["out", "in"].flatMap(direction =>
    ["start", "end"].map(phase => ({ type: "pinch", direction, phase }))));
});

test("all Gesture Scroll masks and directions respect ordinary scrolling, aliases and TipTap", () => {
  const axes = [[0, -20], [0, 20], [-20, 0], [20, 0]];
  const choices = [0, 1, 2, 4, 8, 16, 32, 64, 128].flatMap((mask, i) =>
    axes.map(([dx, dy], direction) => ({
      binding: bind(5, mask, direction), mods: i ? 1 << ((i - 1) % 4) : 0, direction, dx, dy,
    })));
  // 5 representative virtual slots × 36 firmware choices × 36 peer choices.
  for (const slot of [51, 70, 73, 74, 77]) for (const target of choices) for (const peer of choices) {
    const { entries, queue, input } = session({ slots: { 50: target.binding, [slot]: peer.binding } });
    const distinct = target.mods !== peer.mods || target.direction !== peer.direction;
    const ready = !!target.mods && distinct;
    assert.equal(entries[0].status, ready ? "ready" : "duplicate");
    input.wheel(target.dx, target.dy, target.mods);
    assert.deepEqual(queue, !target.mods ? [{ type: "scroll", dx: target.dx, dy: target.dy }]
      : ready ? [entries[0].action] : []);
  }
  const legacy = map({ count: 76, slots: { 50: bind(5, 1), 51: bind(5, 2), 74: bind(5, 2), 75: bind(5, 1) } });
  assert.deepEqual(legacy.entries.slice(0, 2).map(b => b.status), ["duplicate", "duplicate"]);
  const drag = map({ changes: { threeFingerAction: "drag" }, slots: { 50: bind(5, 4), 54: bind(5, 4) } });
  assert.equal(drag.entries[0].status, "ready");
});

test("drag only pans after a real left press and nonzero movement; simple clicks still flash", () => {
  const { input, queue } = session({ changes: { threeFingerAction: "drag" } });
  input.move(0, 0, 0);
  input.move(Infinity, 1, 0);
  input.wheel(0, 0, 0);
  input.move(-3, 2, 0);
  input.buttonDown(0, 0);
  input.move(0, 0, 1);
  input.buttonUp(0);
  input.buttonDown(0, 0);
  input.move(4, 5, 1);
  input.move(2, 0, 1);
  input.buttonUp(0);
  input.move(5, -1, 0);
  assert.deepEqual(queue, [
    { type: "move", dx: -3, dy: 2 }, { type: "click", button: "left" },
    { type: "pan", dx: 4, dy: 5 }, { type: "pan", dx: 2, dy: 0 },
    { type: "pan-end" }, { type: "move", dx: 5, dy: -1 },
  ]);
});

test("drag ends once if mouseup was missed, while stopping the session cancels without spring or click", () => {
  const { input, queue } = session({ changes: { threeFingerAction: "drag" } });
  input.buttonDown(0, 0);
  input.move(4, 5, 1);
  input.move(0, 0, 0);
  input.buttonUp(0);
  input.move(-1, 2, 0);
  input.buttonDown(0, 0);
  input.move(1, 3, 1);
  input.release();
  input.buttonUp(0);
  assert.deepEqual(queue, [
    { type: "pan", dx: 4, dy: 5 }, { type: "pan-end" },
    { type: "move", dx: -1, dy: 2 }, { type: "pan", dx: 1, dy: 3 }, { type: "release" },
  ]);
});

test("modified wheels can hold only after a genuine modifier press, and mouse buttons follow DOM order", () => {
  const { input, queue } = session({ slots: { 70: bind(5, 1, 0), 71: bind(3, 4) },
    changes: { modes: Array(18).fill(0) } });
  input.wheel(0, -1, 1);
  input.keyDown("ControlLeft", 1, false);
  input.wheel(0, -1, 1);
  input.wheel(0, -3, 1);
  input.keyUp("ControlLeft", 0);
  input.buttonDown(1, 0);
  input.buttonUp(1);
  assert.deepEqual(queue, [
    { type: "pinch", direction: "in", phase: "pulse" },
    { type: "pinch", direction: "in", phase: "start" }, { type: "pinch", direction: "in", phase: "end" },
    { type: "pinch", direction: "out", phase: "start" }, { type: "pinch", direction: "out", phase: "end" },
  ]);
});
