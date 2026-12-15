import { gestureRegionMax, gestureRegionMin, gestureSharedRegionValueCount } from "./gestureSettingsProtocol.ts";

export const padWidthMm = 97.5;
export const padHeightMm = 64;
export const gestureRegions = [
  { label: "上辺", x: "center", y: "start", yIndex: 0, arrow: "↔" },
  { label: "下辺", x: "center", y: "end", yIndex: 1, arrow: "↔" },
  { label: "左辺", x: "start", y: "center", xIndex: 2, arrow: "↕" },
  { label: "右辺", x: "end", y: "center", xIndex: 3, arrow: "↕" },
  { label: "左上の角", x: "start", y: "start", xIndex: 4, yIndex: 5, arrow: "↘" },
  { label: "右上の角", x: "end", y: "start", xIndex: 6, yIndex: 7, arrow: "↙" },
  { label: "左下の角", x: "start", y: "end", xIndex: 8, yIndex: 9, arrow: "↗" },
  { label: "右下の角", x: "end", y: "end", xIndex: 10, yIndex: 11, arrow: "↖" },
] as const;
export type GestureRegion = {
  label: string; x: "start" | "center" | "end"; y: "start" | "center" | "end";
  cutout?: boolean; arrow: string; xIndex?: number; yIndex?: number;
};

export function gestureRegionOnPad(index: number, mirrored: boolean, rightPad = false): GestureRegion {
  const region: GestureRegion = gestureRegions[index];
  const arrows: Record<string, string> = { "↘": "↙", "↙": "↘", "↗": "↖", "↖": "↗" };
  const label = mirrored && index >= 2 ? ["外側", "内側", "外側上の角", "内側上の角",
    "外側下の角", "内側下の角"][index - 2] : region.label;
  return mirrored && rightPad && region.x !== "center" ? {
    ...region, label, x: region.x === "start" ? "end" : "start", arrow: arrows[region.arrow] ?? region.arrow,
  } : { ...region, label };
}

export function regionIndices(region: GestureRegion, sharedCorners = false) {
  if (sharedCorners && region.xIndex !== undefined && region.yIndex !== undefined) return [4, 5] as const;
  return [region.xIndex ?? null, region.yIndex ?? null] as const;
}

export function regionBounds(region: GestureRegion, values: readonly number[]) {
  const [x, y] = regionIndices(region, values.length === gestureSharedRegionValueCount);
  const width = x === null ? 100 : values[x] / (2 * padWidthMm) * 100;
  const height = y === null ? 100 : values[y] / (2 * padHeightMm) * 100;
  if (region.cutout) return { left: region.x === "end" ? 200 / 3 - width : 100 / 3,
    top: 75 - height, width, height };
  return { left: region.x === "end" ? 100 - width : 0,
    top: region.y === "end" ? 100 - height : 0, width, height };
}

export function resizeRegion(region: GestureRegion, values: readonly number[], x: number, y: number) {
  const [xIndex, yIndex] = regionIndices(region, values.length === gestureSharedRegionValueCount);
  // Round mirrored coordinates the same way at an exact half-step.
  const clamp = (mm: number) => Math.min(gestureRegionMax, Math.max(gestureRegionMin, Math.round(mm * 2 + 1e-9)));
  if (region.cutout) {
    x += region.x === "end" ? 1 / 3 : -1 / 3;
    y += 0.25;
  }
  const result = [...values];
  if (xIndex !== null) result[xIndex] = clamp((region.x === "end" ? 1 - x : x) * padWidthMm);
  if (yIndex !== null) result[yIndex] = clamp((region.y === "end" ? 1 - y : y) * padHeightMm);
  return result;
}
