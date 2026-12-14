// Touch assists of the trackpad profile: cursor inertia and precision pointing.
// Carried natively in landsfall.trackpad.Settings (16-19) and
// Capabilities (24-29); firmware without them omits the capabilities
// and the controls stay hidden. Numbers: 0 selects the firmware default.
// Optional fields: omission preserves the device value; 0 and false are explicit writes.
import type { NumericRange } from "./trackpadSettingsProtocol";

const NUMBERS = [
  ["cursorInertiaStrengthPercent", 17], ["cursorInertiaDecayPercent", 18],
  ["precisionSpeedPercent", 19],
] as const;
const FLAGS = [
  ["cursorInertiaDisabled", 16],
] as const;

export type TouchAssistNumberKey = typeof NUMBERS[number][0];
export type TouchAssistFlagKey = typeof FLAGS[number][0];
export type TouchAssistSettings = Partial<Record<TouchAssistNumberKey, number> & Record<TouchAssistFlagKey, boolean>>;

export type TouchAssistCapabilities = {
  supportsCursorInertia: boolean;
  cursorInertiaStrengthPercent: NumericRange | null;
  cursorInertiaStrengthDefault: number;
  cursorInertiaDecayPercent: NumericRange | null;
  cursorInertiaDecayDefault: number;
  precisionSpeedPercent: NumericRange | null;
};

/** The reset action must never synthesize controls from a newer firmware. */
export function defaultTouchAssistSettings(caps: TouchAssistCapabilities): TouchAssistSettings {
  const value: TouchAssistSettings = {};
  if (caps.supportsCursorInertia) value.cursorInertiaDisabled = true;
  for (const [name] of RANGED) if (caps[name]) value[name] = 0;
  return value;
}

export function encodeTouchAssistSettings(settings: TouchAssistSettings, put: (field: number, value: number) => void): void {
  for (const [name, field] of NUMBERS) {
    const value = settings[name];
    if (value !== undefined) put(field, value);
  }
  for (const [name, field] of FLAGS) {
    const value = settings[name];
    if (value !== undefined) put(field, Number(value));
  }
}

export function decodeTouchAssistSettings(num: (field: number) => number | undefined): TouchAssistSettings | undefined {
  const settings: TouchAssistSettings = {};
  for (const [name, field] of NUMBERS) {
    const value = num(field);
    if (value !== undefined) settings[name] = value;
  }
  for (const [name, field] of FLAGS) {
    const value = num(field);
    if (value !== undefined) settings[name] = value !== 0;
  }
  return Object.keys(settings).length > 0 ? settings : undefined;
}

export function equalTouchAssistSettings(a: TouchAssistSettings | undefined, b: TouchAssistSettings | undefined): boolean {
  return NUMBERS.every(([name]) => a?.[name] === b?.[name]) && FLAGS.every(([name]) => a?.[name] === b?.[name]);
}

export function decodeTouchAssistCapabilities(num: (field: number) => number,
                                              range: (field: number) => NumericRange | null): TouchAssistCapabilities | undefined {
  const supportsCursorInertia = num(24) !== 0;
  const caps = {
    supportsCursorInertia,
    cursorInertiaStrengthPercent: supportsCursorInertia ? range(25) : null, cursorInertiaStrengthDefault: num(26),
    cursorInertiaDecayPercent: supportsCursorInertia ? range(27) : null, cursorInertiaDecayDefault: num(28),
    precisionSpeedPercent: range(29),
  };
  return Object.keys(defaultTouchAssistSettings(caps)).length > 0 ? caps : undefined;
}

type RangeKey = { [K in keyof TouchAssistCapabilities]: TouchAssistCapabilities[K] extends NumericRange | null ? K : never }[keyof TouchAssistCapabilities];
const RANGED: [TouchAssistNumberKey & RangeKey, string][] = [
  ["cursorInertiaStrengthPercent", "カーソル慣性で進む距離"],
  ["cursorInertiaDecayPercent", "カーソル慣性の伸び"],
  ["precisionSpeedPercent", "指を足したときのカーソル速度"],
];

/** A message for the first invalid value, or null. */
export function validateTouchAssistSettings(settings: TouchAssistSettings | undefined,
                                            caps: TouchAssistCapabilities | undefined): string | null {
  if (settings === undefined) return null;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return "カーソル補助設定の形式が不正です。";
  if (!caps) return "このファームウェアはカーソル補助設定に対応していません。";
  const supported = defaultTouchAssistSettings(caps);
  if (Object.keys(settings).some(name => !Object.hasOwn(supported, name))) {
    return "このファームウェアでは使えない操作感の設定が含まれています。";
  }
  for (const [name] of FLAGS) {
    if (name in settings && typeof settings[name] !== "boolean") return "カーソル補助のオン・オフが不正です。";
  }
  for (const [name, label] of RANGED) {
    if (!(name in settings)) continue;
    const value = settings[name], range = caps[name];
    if (value === undefined || !Number.isInteger(value) || value < 0 || (value !== 0 && range && (value < range.min || value > range.max))) {
      return `${label}が範囲外です。`;
    }
  }
  return null;
}
