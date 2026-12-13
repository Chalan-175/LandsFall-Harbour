import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { GestureSnapshot } from "./gestureSettingsProtocol.ts";
import { gestureModeLabels } from "./gestureSettingsProtocol.ts";
import { gestureName, gestureSettingsIndices, hasGestureBindings, isRotationGesture,
  landsfallPhysicalKeyCount, tipTapPositions } from "./trackpadGestures.ts";
import { buttonAssignment, keyAssignment, matchesOutput, modifierCode, scrollAssignment } from "./gestureOutput.ts";
import type { Output } from "./gestureOutput.ts";

export type PlanetAction =
  | { type: "move" | "pan" | "scroll"; dx: number; dy: number }
  | { type: "pan-end" }
  | { type: "click"; button: "left" | "right" }
  | { type: "pinch"; direction: "in" | "out"; phase: "pulse" | "start" | "end" }
  | { type: "rotate"; direction: "cw" | "ccw" }
  | { type: "rocket"; fingers: 3 | 4; direction: "left" | "right" | "up" | "down" }
  | { type: "light"; edge: "top" | "right" | "bottom" | "left" | "top-left" | "top-right" | "bottom-left" | "bottom-right" }
  | { type: "release" };

type Layer = Keymap["layers"][number];
type Details = Record<number, GetBehaviorDetailsResponse>;
export type PlanetBinding = {
  position: number;
  name: string;
  label: string;
  output?: Output;
  mode: "hold" | "once" | "repeat" | "unknown";
  action: PlanetAction;
  status: "ready" | "duplicate" | "unassigned" | "unknown";
};
export type PlanetBindings = { entries: PlanetBinding[]; drag: boolean };

// A binding refers to the selected layer's virtual slot, not necessarily to a
// direction key. For example, a swipe left can be mapped to Ctrl+Right.
function effect(position: number, mirror: boolean): PlanetAction {
  if (position < 58) return {
    type: "rocket", fingers: position < 54 ? 3 : 4,
    direction: (["left", "up", "down", "right"] as const)[(position - 50) % 4],
  };
  if (position < 70) {
    const edges = ["top", "top", "bottom", "bottom", "left", "left", "right", "right",
      "top-left", "top-right", "bottom-left", "bottom-right"] as const;
    let slot = position - 58;
    if (mirror && position >= 62) slot ^= position < 66 ? 2 : 1;
    return { type: "light", edge: edges[slot] };
  }
  if (position < 72) return { type: "pinch", direction: position === 70 ? "in" : "out", phase: "pulse" };
  return { type: "rotate", direction: position === 72 ? "cw" : "ccw" };
}

function gestureMode(position: number, snapshot: GestureSnapshot | null): PlanetBinding["mode"] {
  if (!snapshot) return "unknown";
  const settings = snapshot.applied;
  const { mode } = gestureSettingsIndices(position);
  const value = position >= 72 ? settings.rotation?.modes[mode - gestureModeLabels.length]
    : settings.modes?.[mode] ?? (settings.continuous ? 2 : settings.single ? 1 : 0);
  return value === 0 ? "hold" : value === 1 ? "once" : value === 2 ? "repeat" : "unknown";
}

function assignment(binding: Layer["bindings"][number], details: Details) {
  const { behaviorId, param1, param2 } = binding;
  const name = details[behaviorId]?.displayName;
  const behavior = name?.toLowerCase();
  if (behavior === "key press") return keyAssignment(param1);
  if (behavior === "mouse key press") return buttonAssignment(param1) ?? { label: name };
  if (behavior === "gesture scroll" || behavior === "mouse scroll") {
    return scrollAssignment(behavior === "gesture scroll", param1, param2) ?? { label: name };
  }
  if (behavior === "none" || behavior === "no operation") return null;
  return { label: name || "動作の詳細未取得" };
}

function ambiguous(output: Output, all: Output[]) {
  // Ordinary clicks and scrolling have no origin field. Never turn them into
  // a special effect, or guess between virtual slots with identical outputs.
  return (!output.mods && (output.kind === "wheel" ||
    (output.kind === "button" && (output.button === 0 || output.button === 2)))) ||
    all.some(other => other !== output && matchesOutput(other, output));
}

export function planetBindings(layer: Layer | null | undefined, details: Details,
  snapshot: GestureSnapshot | null, right: boolean): PlanetBindings {
  const drag = snapshot?.applied.threeFingerAction === "drag";
  const entries: PlanetBinding[] = [];
  if (!layer || !hasGestureBindings(layer.bindings.length)) return { entries, drag: false };
  const mirrored = (snapshot?.apiVersion ?? 0) >= 5;
  const outputs: Output[] = [];
  for (let position = landsfallPhysicalKeyCount; position < layer.bindings.length; position++) {
    if (drag && position < 54) continue;
    const result = assignment(layer.bindings[position], details);
    const output = result?.expected;
    // TipTap is not a planet action. Its output must still participate in
    // collision detection so a tap cannot masquerade as e.g. a pinch.
    if (output) outputs.push(output);
    if (position >= tipTapPositions[0][0]) continue;
    const mode = gestureMode(position, snapshot);
    const unavailable = (position >= 58 && !snapshot) ||
      (position >= 72 && !snapshot?.applied.rotation);
    // A lone modifier could just be the beginning of a different chord.
    const observable = output && !(output.kind === "key" && modifierCode(output.code));
    entries.push({
      position, name: (isRotationGesture(position) ? "2本指回転・" : "") + gestureName(position, mirrored),
      label: result?.label ?? "割り当てなし", output, mode,
      action: effect(position, mirrored && right),
      status: !result ? "unassigned" : unavailable || !observable ? "unknown" : "ready",
    });
  }
  for (const entry of entries) {
    if (entry.status === "ready" && entry.output && ambiguous(entry.output, outputs)) entry.status = "duplicate";
  }
  return { entries, drag };
}

type Emit = (action: PlanetAction) => void;
type Pinch = Extract<PlanetAction, { type: "pinch" }>;

// A session contains transient button state only. No coordinates, key text or
// input history are retained once the user releases the pointer.
export function createPlanetInput(bindings: PlanetBindings, emit: Emit) {
  const available = bindings.entries.filter(item => item.status === "ready");
  const pressed = new Set<string>();
  let held: { action: Pinch; source: string; mods: number } | null = null;
  let modifiers = 0;
  let leftDown = false;
  let panning = false;

  function releasePinch() {
    if (held) emit({ ...held.action, phase: "end" });
    held = null;
  }
  function match(output: Output, source: string) {
    const entry = available.find(candidate => candidate.output && matchesOutput(candidate.output, output));
    if (!entry) return false;
    const { action, mode } = entry;
    // WheelEvent has no up event. Hold a modified wheel only if we observed
    // the modifier down ourselves and can follow its release.
    if (action.type === "pinch" && mode === "hold" &&
        (output.kind !== "wheel" || (output.mods & modifiers) === output.mods)) {
      if (held?.source === source) return true;
      releasePinch();
      held = { source, action, mods: output.kind === "wheel" ? output.mods : 0 };
      emit({ ...action, phase: "start" });
    } else {
      if (action.type === "pinch") releasePinch();
      emit(action);
    }
    return true;
  }
  return {
    keyDown(code: string, mods: number, repeat: boolean) {
      if (modifierCode(code)) modifiers = mods;
      // The firmware sends separate presses for actual movement-linked repeats.
      // OS key autorepeat must not synthesize additional gestures.
      if (repeat || pressed.has(code)) return;
      if (match({ kind: "key", code, mods }, code)) pressed.add(code);
    },
    keyUp(code: string, mods: number) {
      pressed.delete(code);
      if (modifierCode(code)) modifiers = mods;
      // Keyup can arrive after the chord's modifier has already been released.
      if (held && (held.source === code || (mods & held.mods) !== held.mods)) releasePinch();
    },
    buttonDown(button: number, mods: number) {
      if (button === 0) {
        if (bindings.drag) leftDown = true;
        else emit({ type: "click", button: "left" });
      } else if (button === 2) {
        emit({ type: "click", button: "right" });
      } else {
        match({ kind: "button", button, mods }, "button" + button);
      }
    },
    buttonUp(button: number) {
      if (held?.source === "button" + button) releasePinch();
      if (button === 0 && leftDown) {
        emit(panning ? { type: "pan-end" } : { type: "click", button: "left" });
        leftDown = panning = false;
      }
    },
    move(dx: number, dy: number, buttons: number) {
      // A missed mouseup must not leave the planet suspended at the rim.
      if (leftDown && !(buttons & 1)) {
        if (panning) emit({ type: "pan-end" });
        leftDown = panning = false;
      }
      if ((!dx && !dy) || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      if (leftDown) {
        panning = true;
        emit({ type: "pan", dx, dy });
      } else {
        emit({ type: "move", dx, dy });
      }
    },
    wheel(dx: number, dy: number, mods: number) {
      if ((!dx && !dy) || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      const direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 2 : 3) : (dy < 0 ? 0 : 1);
      if (mods && match({ kind: "wheel", direction, mods }, "wheel" + direction + ":" + mods)) return;
      if (!mods) emit({ type: "scroll", dx, dy });
    },
    release() {
      releasePinch();
      pressed.clear();
      leftDown = panning = false;
      modifiers = 0;
      emit({ type: "release" });
    },
  };
}
