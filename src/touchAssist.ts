// Touch assists of the trackpad profile: corner taps, typing guards, precision pointing and cursor inertia.
// Carried natively in landsfall.trackpad.Settings (16-27) and
// Capabilities (24-36); firmware without them omits the capabilities
// and the controls stay hidden. Numbers: 0 selects the firmware default.
// Flags are inverted so that false (the proto3 default) means on.
import type { NumericRange } from "./trackpadSettingsProtocol";

const NUMBERS = [
  ["cursorInertiaStrengthPercent", 17], ["cursorInertiaDecayPercent", 18],
  ["precisionSpeedPercent", 19],
  ["typingGuardMs", 20], ["edgeTypingGuardMs", 21], ["edgeGuardWidthTenthMm", 23],
  ["cornerTopOuterAction", 24], ["cornerTopInnerAction", 25],
  ["cornerBottomOuterAction", 26], ["cornerBottomInnerAction", 27],
] as const;
const FLAGS = [
  ["cursorInertiaDisabled", 16],
  ["edgeTypingGuardDisabled", 22],
] as const;

export type TouchAssistNumberKey = typeof NUMBERS[number][0];
export type TouchAssistFlagKey = typeof FLAGS[number][0];
export type TouchAssistSettings = Record<TouchAssistNumberKey, number> & Record<TouchAssistFlagKey, boolean>;

export type TouchAssistCapabilities = {
  cursorInertiaStrengthPercent: NumericRange | null;
  cursorInertiaStrengthDefault: number;
  cursorInertiaDecayPercent: NumericRange | null;
  cursorInertiaDecayDefault: number;
  precisionSpeedPercent: NumericRange | null;
  typingGuardMs: NumericRange | null;
  edgeTypingGuardMs: NumericRange | null;
  edgeTypingGuardDefault: number;
  edgeGuardWidthTenthMm: NumericRange | null;
  edgeGuardWidthDefault: number;
  cornerActionCount: number;
  cornerSizeTenthMm: number;
};

export function defaultTouchAssistSettings(): TouchAssistSettings {
  const value = {} as TouchAssistSettings;
  for (const [name] of NUMBERS) value[name] = 0;
  for (const [name] of FLAGS) value[name] = false;
  return value;
}

/** Writes the non-default values; proto3 leaves defaults off the wire. */
export function encodeTouchAssistSettings(settings: TouchAssistSettings, put: (field: number, value: number) => void): void {
  for (const [name, field] of NUMBERS) if (settings[name]) put(field, settings[name]);
  for (const [name, field] of FLAGS) if (settings[name]) put(field, 1);
}

export function decodeTouchAssistSettings(num: (field: number) => number): TouchAssistSettings {
  const value = {} as TouchAssistSettings;
  for (const [name, field] of NUMBERS) value[name] = num(field);
  for (const [name, field] of FLAGS) value[name] = num(field) !== 0;
  return value;
}

/** A missing value equals the defaults, which is what the firmware applies. */
export function equalTouchAssistSettings(a: TouchAssistSettings | undefined, b: TouchAssistSettings | undefined): boolean {
  const x = a ?? defaultTouchAssistSettings(), y = b ?? defaultTouchAssistSettings();
  return NUMBERS.every(([name]) => x[name] === y[name]) && FLAGS.every(([name]) => x[name] === y[name]);
}

/** Undefined for firmware without the touch assists (no supports_cursor_inertia). */
export function decodeTouchAssistCapabilities(num: (field: number) => number,
                                              range: (field: number) => NumericRange | null): TouchAssistCapabilities | undefined {
  if (!num(24)) return undefined;
  return {
    cursorInertiaStrengthPercent: range(25), cursorInertiaStrengthDefault: num(26),
    cursorInertiaDecayPercent: range(27), cursorInertiaDecayDefault: num(28),
    precisionSpeedPercent: range(29),
    typingGuardMs: range(30),
    edgeTypingGuardMs: range(31), edgeTypingGuardDefault: num(32),
    edgeGuardWidthTenthMm: range(33), edgeGuardWidthDefault: num(34),
    cornerActionCount: num(35), cornerSizeTenthMm: num(36),
  };
}

export const CORNER_ACTIONS = ["なし", "右クリック", "中クリック", "戻る", "進む"];

type RangeKey = { [K in keyof TouchAssistCapabilities]: TouchAssistCapabilities[K] extends NumericRange | null ? K : never }[keyof TouchAssistCapabilities];
const RANGED: [TouchAssistNumberKey & RangeKey, string][] = [
  ["cursorInertiaStrengthPercent", "カーソル慣性で進む距離"],
  ["cursorInertiaDecayPercent", "カーソル慣性の伸び"],
  ["precisionSpeedPercent", "指を足したときのカーソル速度"],
  ["typingGuardMs", "打鍵ガード"],
  ["edgeTypingGuardMs", "外側端の打鍵中ガードの時間"],
  ["edgeGuardWidthTenthMm", "外側端の帯の幅"],
];
const CORNERS: [TouchAssistNumberKey, string][] = [
  ["cornerTopOuterAction", "上・外側の角"], ["cornerTopInnerAction", "上・内側の角"],
  ["cornerBottomOuterAction", "下・外側の角"], ["cornerBottomInnerAction", "下・内側の角"],
];

/** A message for the first invalid value, or null. */
export function validateTouchAssistSettings(settings: TouchAssistSettings | undefined,
                                            caps: TouchAssistCapabilities | undefined): string | null {
  if (!settings || !caps) return null;
  for (const [name, label] of RANGED) {
    const value = settings[name], range = caps[name];
    if (!Number.isInteger(value) || value < 0 || (value !== 0 && range && (value < range.min || value > range.max))) {
      return `${label}が範囲外です。`;
    }
  }
  for (const [name, label] of CORNERS) {
    const value = settings[name];
    if (!Number.isInteger(value) || value < 0 || value >= (caps.cornerActionCount || 1)) return `${label}の値が不正です。`;
  }
  return null;
}
