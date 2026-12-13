import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";

type Binding = Keymap["layers"][number]["bindings"][number];

export function tipTapCanHold(binding: Binding, behavior: string | undefined) {
  if (behavior !== "Key Press") return false;
  const key = binding.param1 & 0xffff;
  const page = (binding.param1 >>> 16) & 0xff;
  const modifier = (page === 0 || page === 7) && key >= 0xe0 && key <= 0xe7;
  return (binding.param1 >>> 24) !== 0 && key !== 0 && !modifier;
}
