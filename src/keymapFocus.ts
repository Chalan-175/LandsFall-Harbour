export type Point = { x: number; y: number };
export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

// Use screen-space centres, not firmware order: thumbs can be rotated and
// adjacent keys on the two halves need not have adjacent position IDs.
export function adjacentKey(points: Point[], index: number, key: ArrowKey): number {
  const origin = points[index];
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const direction = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  let best = index;
  let score = Infinity;
  points.forEach((point, i) => {
    const x = point.x - origin.x, y = point.y - origin.y;
    const forward = (horizontal ? x : y) * direction;
    const lateral = Math.abs(horizontal ? y : x);
    if (forward <= 0 || lateral > forward) return;
    const distance = forward + lateral * 2;
    if (distance < score) {
      best = i;
      score = distance;
    }
  });
  return best;
}
