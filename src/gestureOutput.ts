import { keyLabel, modifiers } from "./keymapPresentation.ts";

// KeyboardEvent.code describes a key position, not the text produced by the OS.
// Use the same USB usage IDs as the keymap. Never record event.key or composed text.
const codes = new Map<number, string>();
function series(start: number, count: number, name: (offset: number) => string) {
  for (let i = 0; i < count; i++) codes.set(start + i, name(i));
}
series(4, 26, i => "Key" + String.fromCharCode(65 + i));
series(30, 10, i => "Digit" + (i + 1) % 10);
series(58, 12, i => "F" + (i + 1));
series(104, 12, i => "F" + (i + 13));
series(89, 9, i => "Numpad" + (i + 1));
const named: Record<number, string> = {
  40: "Enter", 41: "Escape", 42: "Backspace", 43: "Tab", 44: "Space", 45: "Minus", 46: "Equal",
  47: "BracketLeft", 48: "BracketRight", 49: "Backslash", 51: "Semicolon", 52: "Quote",
  53: "Backquote", 54: "Comma", 55: "Period", 56: "Slash", 57: "CapsLock", 70: "PrintScreen",
  71: "ScrollLock", 72: "Pause", 73: "Insert", 74: "Home", 75: "PageUp", 76: "Delete", 77: "End",
  78: "PageDown", 79: "ArrowRight", 80: "ArrowLeft", 81: "ArrowDown", 82: "ArrowUp",
  83: "NumLock", 84: "NumpadDivide", 85: "NumpadMultiply", 86: "NumpadSubtract", 87: "NumpadAdd",
  88: "NumpadEnter", 98: "Numpad0", 99: "NumpadDecimal", 100: "IntlBackslash", 101: "ContextMenu",
  103: "NumpadEqual", 135: "IntlRo", 136: "KanaMode", 137: "IntlYen", 138: "Convert",
  139: "NonConvert", 144: "Lang1", 145: "Lang2", 224: "ControlLeft", 225: "ShiftLeft",
  226: "AltLeft", 227: "MetaLeft", 228: "ControlRight", 229: "ShiftRight", 230: "AltRight", 231: "MetaRight",
};
for (const [usage, code] of Object.entries(named)) codes.set(Number(usage), code);
const usages = new Map([...codes].map(([usage, code]) => [code, usage]));

// ZMK: MB1, MB2, MB3, MB4, MB5 are 1, 2, 4, 8, 16. DOM button: 0, 2, 1, 3, 4.
const mouseButtons = [0, 2, 1, 3, 4];
const buttonLabels = ["左クリック", "中クリック", "右クリック", "戻るボタン", "進むボタン"];
const wheelLabels = ["上", "下", "左", "右"];
const modLabels = ["Ctrl", "Shift", "Alt", "GUI"];
export type Output =
  | { kind: "key"; code: string; mods: number }
  | { kind: "button"; button: number; mods: number }
  | { kind: "wheel"; direction: number; mods: number }
  | { kind: "drag"; mods: number };
type Flags = Pick<MouseEvent, "ctrlKey" | "shiftKey" | "altKey" | "metaKey">;
type Assignment = { label: string; expected?: Output; note?: string };

export function eventMask(event: Flags) {
  return Number(event.ctrlKey) | (Number(event.shiftKey) << 1) |
    (Number(event.altKey) << 2) | (Number(event.metaKey) << 3);
}

export function heldLabel(bits: number) {
  return modLabels.filter((_, i) => bits & (1 << i)).join(" + ");
}

// Chords and wheel events only report logical modifiers. They cannot prove
// left/right, the source device, or which gesture generated the output.
function logicalMask(bits: number) {
  return (bits | (bits >>> 4)) & 15;
}

export function modifierCode(code: string) {
  const usage = usages.get(code);
  return usage !== undefined && usage >= 224 && usage <= 231;
}

export function outputLabel(output: Output) {
  let label: string;
  if (output.kind === "key") {
    const usage = usages.get(output.code);
    label = usage === undefined ? "その他のキー" : keyLabel(0x70000 | usage);
    // A modifier pressed on its own is already named by the physical key.
    if (usage !== undefined && modifierCode(output.code)) {
      const own = 1 << ((usage - 224) % 4);
      return [heldLabel(output.mods & ~own), label].filter(Boolean).join(" + ");
    }
  } else if (output.kind === "button") {
    label = buttonLabels[output.button] || "その他のボタン";
  } else if (output.kind === "wheel") {
    label = wheelLabels[output.direction] + "スクロール";
  } else {
    label = "左ドラッグ";
  }
  return [heldLabel(output.mods), label].filter(Boolean).join(" + ");
}

export function wheelOutput(event: Pick<WheelEvent, "deltaX" | "deltaY"> & Flags): Output | null {
  const { deltaX: x, deltaY: y } = event;
  if (!x && !y) return null;
  const direction = Math.abs(x) > Math.abs(y) ? (x < 0 ? 2 : 3) : (y < 0 ? 0 : 1);
  return { kind: "wheel", direction, mods: eventMask(event) };
}

export function matchesOutput(target: Output, event: Output) {
  if (target.mods !== event.mods) return false;
  switch (target.kind) {
    case "key": return event.kind === "key" && event.code === target.code;
    case "button": return event.kind === "button" && event.button === target.button;
    case "wheel": return event.kind === "wheel" && event.direction === target.direction;
    case "drag": return event.kind === "drag";
  }
}

export function keyAssignment(value: number): Assignment {
  const page = (value >>> 16) & 255;
  const usage = value & 0xffff;
  const label = keyLabel(page === 0 ? (value | 0x70000) : value);
  const code = codes.get(usage);
  if ((page !== 7 && page !== 0) || !code) {
    return { label, note: "メディアキーや未対応のキーは OS 側の反応を確認してください。" };
  }
  if (code === "Escape") return { label, note: "Esc は試遊の終了に使うため、判定できません。" };
  const mods = logicalMask(value >>> 24) | (modifierCode(code) ? (1 << ((usage - 224) % 4)) : 0);
  const expected: Output = { kind: "key", code, mods };
  return { label, expected };
}

export function buttonAssignment(value: number): Assignment | null {
  const index = mouseButtons.findIndex((_, i) => (1 << i) === value);
  if (index < 0) return null;
  const expected: Output = { kind: "button", button: mouseButtons[index], mods: 0 };
  return { label: outputLabel(expected) + " (MB" + (index + 1) + ")", expected,
    note: index > 2 ? "ブラウザの「戻る」「進む」が実行される場合があります。" : undefined };
}

// LandsFall Gesture Scroll: param1 = modifier mask; param2 = up/down/left/right.
// ZMK Mouse Scroll: two signed 16-bit values, high X / low Y. A positive
// vertical HID wheel moves up; a negative DOM deltaY also indicates up.
export function scrollAssignment(custom: boolean, value: number, param2: number): Assignment | null {
  let direction = param2;
  const mask = custom ? value : 0;
  if (custom) {
    if (mask < 0 || mask > 255 || direction < 0 || direction > 3) return null;
  } else {
    const x = value >> 16, y = (value << 16) >> 16;
    if (!!x === !!y) return null; // no movement or two axes: no unique direction
    direction = x ? (x < 0 ? 2 : 3) : (y > 0 ? 0 : 1);
  }
  const expected: Output = { kind: "wheel", direction, mods: logicalMask(mask) };
  const label = [...modifiers.filter((_, i) => mask & (1 << i)), wheelLabels[direction] + "スクロール"].join(" + ");
  return { label, expected, note: "OS のスクロール方向や修飾キーで、ブラウザに届く方向が変わることがあります。" };
}
