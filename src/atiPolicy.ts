/** Only an error on an explicitly enabled side blocks ordinary trackpad settings. */
export function enabledSideHasAtiError(mask: number | null, errors: readonly boolean[]): boolean {
  return mask !== null && errors.some((error, side) => error && (mask & (1 << side)) !== 0);
}
