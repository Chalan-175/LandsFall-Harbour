import test from "node:test";
import assert from "node:assert/strict";
import { planPlayground, sameKeymap } from "../src/playgroundBindings.ts";
import { PlaygroundRecovery } from "../src/playgroundRecovery.ts";

const none = () => ({ behaviorId: 1, param1: 0, param2: 0 });
const key = usage => ({ behaviorId: 2, param1: 0x70000 | usage, param2: 0 });
const transient = { behaviorId: 3, param1: 0, param2: 0 };
const mapOf = () => ({
  availableLayers: 8,
  maxLayerNameLength: 16,
  layers: [0, 6].map(id => ({ id, name: `Layer ${id}`, bindings: Array.from({ length: 78 }, none) })),
});
const details = {
  1: { displayName: "None", metadata: [] },
  2: { displayName: "Key Press", metadata: [{ param1: [{ hidUsage: { keyboardMax: 231, consumerMax: 0 } }], param2: [] }] },
  3: { displayName: "Transparent", metadata: [] },
};
const defaults = { applied: { rotation: {} } };

test("playground plans only distinct, restorable virtual slots on one non-base layer", () => {
  const map = mapOf();
  const original = structuredClone(map);
  const plan = planPlayground(map, 6, details, defaults);
  assert.deepEqual(plan.changes.map(item => item.position), Array.from({ length: 24 }, (_, i) => 50 + i));
  assert.equal(new Set(plan.changes.map(item => item.letter.param1)).size, 24);
  assert.ok(plan.changes.every(item => item.letter.behaviorId === 2 && item.letter.param2 === 0));
  const drag = planPlayground(map, 6, details, { applied: { rotation: {}, threeFingerAction: "drag" } });
  assert.equal(drag.changes[0].position, 54);
  assert.equal(drag.changes.length, 20);
  assert.ok(sameKeymap(map, original));
  assert.throws(() => planPlayground(map, 0, details, defaults), /有効レイヤー/);
  map.layers[1].bindings[50].behaviorId = 999;
  assert.throws(() => planPlayground(map, 6, details, defaults), /変更と復元/);
});

test("effective TipTap letters are reserved, including a lower layer behind Transparent", () => {
  const map = mapOf();
  map.layers[0].bindings[74] = key(4);
  map.layers[1].bindings[74] = transient;
  map.layers[1].bindings[75] = key(5);
  const { changes } = planPlayground(map, 6, details, defaults);
  assert.equal(changes[0].letter.param1, 0x70006);
  assert.equal(changes.at(-1).letter.param1, 0x7001d);
  map.layers[1].bindings[76] = key(6);
  assert.throws(() => planPlayground(map, 6, details, defaults), /英字が足りません/);
});

test("a recovery marker is device-specific and clears only after a clean matching readback", async () => {
  const disk = new Map();
  const held = new Set();
  const previous = Object.fromEntries(["navigator", "localStorage"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const storage = {
    getItem: key => disk.get(key) ?? null,
    setItem: (key, value) => disk.set(key, value),
    removeItem: key => disk.delete(key),
  };
  const navigator = { locks: {
    async request(name, _options, action) {
      if (held.has(name)) return action(null);
      held.add(name);
      try { return await action({ name }); }
      finally { held.delete(name); }
    },
  } };
  Object.defineProperties(globalThis, {
    navigator: { configurable: true, value: navigator },
    localStorage: { configurable: true, value: storage },
  });
  const id = Uint8Array.from([6, 9, 10]);
  const instances = [];
  async function connection(serial) {
    const recovery = new PlaygroundRecovery();
    instances.push(recovery);
    await recovery.open(serial);
    return recovery;
  }
  try {
    const map = mapOf();
    const unidentified = await connection(new Uint8Array(8));
    assert.match(unidentified.reason, /機器を識別できない/);
    unidentified.close();
    const first = await connection(id);
    assert.equal(first.reason, null);
    await first.mark(map);
    const [[storageKey, checksum]] = disk.entries();
    assert.match(storageKey, /\.[0-9a-f]{64}$/);
    assert.match(checksum, /^[0-9a-f]{64}$/);
    const otherTab = await connection(id);
    assert.equal(otherTab.blocked, true);
    otherTab.close();
    const originalLocks = navigator.locks;
    navigator.locks = undefined;
    const withoutLocks = await connection(id);
    assert.equal(withoutLocks.blocked, true);
    withoutLocks.close();
    navigator.locks = originalLocks;
    const otherDevice = await connection(Uint8Array.from([6, 9, 11]));
    assert.equal(otherDevice.blocked, false);
    otherDevice.close();
    first.close();
    await new Promise(resolve => setImmediate(resolve));
    const afterDisconnect = await connection(id);
    assert.equal(afterDisconnect.blocked, true);
    assert.equal(await afterDisconnect.verifyRecovery(map, true), false);
    assert.equal(await afterDisconnect.verifyRecovery(map, undefined), false);
    const changed = structuredClone(map);
    changed.layers[1].bindings[50] = key(5);
    assert.equal(await afterDisconnect.verifyRecovery(changed, false), false);
    assert.equal(await afterDisconnect.verifyRecovery(map, false), true);
    assert.equal(afterDisconnect.blocked, false);
    assert.equal(disk.size, 0);
  } finally {
    instances.forEach(item => item.close());
    for (const [key, description] of Object.entries(previous)) {
      if (description) Object.defineProperty(globalThis, key, description);
      else delete globalThis[key];
    }
  }
});
