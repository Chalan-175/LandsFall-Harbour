/** Provisional sensor-grid placement for the LandsFall 25-key half, pending hardware verification. */
export function sensorCellForKey(side: number, position: number): { row: number; col: number } | null {
  if ((side !== 0 && side !== 1) || !Number.isInteger(position) || position < 0 || position >= 25) return null;
  if (position < 18) return { row: Math.floor(position / 6), col: position % 6 };
  if (side === 0 && position < 22) return { row: 3, col: position - 18 };
  if (side === 1 && position >= 21) return { row: 3, col: position - 19 };
  return null;
}
export function channelIndices(row: number, col: number): number[] {
  return Array.from({ length: 9 }, (_, i) => (row * 3 + Math.floor(i / 3)) * 18 + col * 3 + i % 3);
}

/** A check requires all nine channels to have valid readings and none disabled or at a limit. */
export function channelsWithinLimits(indices: readonly number[], values: readonly number[], disabled: readonly boolean[]): boolean {
  return indices.length === 9 && indices.every(index =>
    Number.isInteger(values[index]) && values[index] > 0 && values[index] < 1023 && disabled[index] === false);
}

/** Health alone is a side-wide observation; it does not measure individual channels. */
export function sideHealthClear(health: { lifecycle: number; error: boolean } | null, latchedError: boolean): boolean {
  return health?.lifecycle === 2 && !health.error && !latchedError;
}
