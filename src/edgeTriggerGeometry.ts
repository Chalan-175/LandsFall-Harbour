import { edgeCrossMin, edgeTravelMax, edgeTravelMin } from "./gestureSettingsProtocol.ts";
import type { EdgeTrigger } from "./gestureSettingsProtocol.ts";

// The plot spans ±24 mm on both axes. Values are in half-millimetres.
const extent = 48;
export function edgePlotPoint(along: number, across: number, vertical: boolean) {
  const percent = (value: number) => 50 + value / (2 * extent) * 100;
  return vertical ? [percent(across), percent(along)] : [percent(along), percent(across)];
}

export function edgeTriggerAtPoint(x: number, y: number, vertical: boolean): EdgeTrigger {
  const fromCenter = (value: number) => Math.round(Math.abs(value - .5) * (2 * extent));
  const along = fromCenter(vertical ? y : x);
  const across = fromCenter(vertical ? x : y);
  const travel = Math.max(edgeTravelMin, Math.min(edgeTravelMax, along));
  return { travel, cross: Math.max(edgeCrossMin, Math.min(travel, across)) };
}

export function edgeTriggerZones(trigger: EdgeTrigger, vertical: boolean) {
  return [-1, 1].map(sign => {
    const outer = extent * trigger.cross / trigger.travel;
    const points = [[sign * trigger.travel, -trigger.cross], [sign * extent, -outer],
      [sign * extent, outer], [sign * trigger.travel, trigger.cross]];
    return `polygon(${points.map(([along, across]) =>
      edgePlotPoint(along, across, vertical).map(value => `${value}%`).join(" ")).join(", ")})`;
  });
}
