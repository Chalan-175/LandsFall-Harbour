import type { BehaviorBinding, Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import type { GestureSnapshot } from "./gestureSettingsProtocol.ts";
import { accepts, parameters } from "./keymapPresentation.ts";
import { hasGestureBindings, landsfallPhysicalKeyCount, rotationGestureBindingCount, tipTapPositions } from "./trackpadGestures.ts";

export type PlaygroundDetails = Record<number, GetBehaviorDetailsResponse>;
export type Change = { position: number; original: BehaviorBinding; letter: BehaviorBinding };

export function sameBinding(a: BehaviorBinding, b: BehaviorBinding) {
  return a.behaviorId === b.behaviorId && a.param1 === b.param1 && a.param2 === b.param2;
}

export function validBinding(binding: BehaviorBinding, detail: GetBehaviorDetailsResponse | undefined) {
  return !!detail && (["param1", "param2"] as const).every(param => {
    const options = parameters(detail, param, binding.param1);
    return options.length ? options.some(option => accepts(option, binding[param])) : binding[param] === 0;
  });
}

export function sameLayout(a: Keymap, b: Keymap) {
  return a.availableLayers === b.availableLayers && a.maxLayerNameLength === b.maxLayerNameLength &&
    a.layers.length === b.layers.length && a.layers.every((layer, i) => {
      const other = b.layers[i];
      return layer.id === other.id && layer.name === other.name && layer.bindings.length === other.bindings.length;
    });
}

export function sameKeymap(a: Keymap, b: Keymap) {
  return sameLayout(a, b) && a.layers.every((layer, i) =>
    layer.bindings.every((binding, j) => sameBinding(binding, b.layers[i].bindings[j])));
}

// Never infer a behavior ID from a factory layout; local IDs vary by build.
// None and Transparent are real, restorable behaviors. A missing ID is not.
export function planPlayground(map: Keymap, layerId: number, details: PlaygroundDetails, gestures: GestureSnapshot) {
  const layer = map.layers.find(item => item.id === layerId);
  if (!layer || layerId < 2 || !hasGestureBindings(layer.bindings.length) ||
      new Set(map.layers.map(item => item.id)).size !== map.layers.length) {
    throw new Error("ジェスチャーに対応した有効レイヤーを選んでください。");
  }
  const keyPress = Object.entries(details).filter(([, detail]) => /^key press$/i.test(detail.displayName));
  if (keyPress.length !== 1 || !keyPress[0][1].metadata.some(set => set.param1.some(option => option.hidUsage))) {
    throw new Error("英字を送る動作を特定できません。");
  }
  const behaviorId = Number(keyPress[0][0]);
  const reserved = new Set<number>();
  for (let position = tipTapPositions[0][0]; position < layer.bindings.length; position++) {
    const own = layer.bindings[position];
    // A transparent TipTap can resolve to a lower layer in mouse mode.
    const possible = /^transparent$/i.test(details[own.behaviorId]?.displayName)
      ? map.layers.slice(0, map.layers.indexOf(layer)).map(item => item.bindings[position]) : [own];
    for (const binding of possible) {
      if (binding?.behaviorId === behaviorId && binding.param1 < 0x1000000) reserved.add(binding.param1 | 0x70000);
    }
  }
  const letters = Array.from({ length: 26 }, (_, index) => 0x70004 + index).filter(code => !reserved.has(code));
  const start = landsfallPhysicalKeyCount + (gestures.applied.threeFingerAction === "drag" ? 4 : 0);
  const end = Math.min(layer.bindings.length, gestures.applied.rotation ? rotationGestureBindingCount : 72);
  if (letters.length < end - start) throw new Error("TipTap と重複しない英字が足りません。");
  const changes: Change[] = [];
  for (let position = start; position < end; position++) {
    const original = layer.bindings[position];
    const letter = { behaviorId, param1: letters[position - start], param2: 0 };
    if (!validBinding(original, details[original.behaviorId]) || !validBinding(letter, details[behaviorId])) {
      throw new Error(`位置 ${position} の変更と復元を確認できないため、書き換えません。`);
    }
    if (!sameBinding(original, letter)) changes.push({ position, original, letter });
  }
  if (!changes.length) throw new Error("すでに試遊用の英字と同じです。");
  return { layerId, changes };
}

export type PlaygroundPlan = ReturnType<typeof planPlayground>;
