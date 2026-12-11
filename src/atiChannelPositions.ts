/** Physical positions supplied by a firmware snapshot with a verified mapping. */
export type AtiChannelPosition = { column: number; row: number };
export type AtiKeyPosition = {
  column: number;
  row: number;
  channels: AtiChannelPosition[];
};

/** Group zero-reference physical channels into the 6 × 4 key grid. */
export function groupAtiChannels(channels: readonly AtiChannelPosition[]): AtiKeyPosition[] {
  const keys = new Map<number, AtiKeyPosition>();
  const seen = new Set<number>();
  for (const channel of channels) {
    const { column, row } = channel;
    if (!Number.isInteger(column) || !Number.isInteger(row) ||
        column < 0 || column >= 18 || row < 0 || row >= 12) {
      throw new Error("センサーチャネルの物理座標が範囲外です。");
    }
    const channelId = row * 18 + column;
    if (seen.has(channelId)) continue;
    seen.add(channelId);
    const keyColumn = Math.floor(column / 3);
    const keyRow = Math.floor(row / 3);
    const keyId = keyRow * 6 + keyColumn;
    let key = keys.get(keyId);
    if (!key) {
      key = { column: keyColumn, row: keyRow, channels: [] };
      keys.set(keyId, key);
    }
    key.channels.push({ column, row });
  }
  return [...keys.entries()].sort(([a], [b]) => a - b).map(([, key]) => ({
    ...key,
    channels: key.channels.sort((a, b) => a.row - b.row || a.column - b.column),
  }));
}
