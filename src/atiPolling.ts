/** A health response must not overwrite a diagnostic started after the read began. */
export function isCurrentHealthPoll(startEpoch: number, currentEpoch: number, busy: boolean): boolean {
  return startEpoch === currentEpoch && !busy;
}
