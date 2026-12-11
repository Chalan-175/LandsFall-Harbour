/** Results are observations from one explicitly requested diagnostic capture. */
export type AtiDiagnosticResult<T> =
  | { state: "ok" }
  | { state: "error"; reference: T }
  | { state: "error-reference-unavailable"; cause: unknown }
  | { state: "unavailable"; cause: unknown };

/**
 * Read references only after an explicitly requested status read reports ATI
 * error. The transport must ensure that the reference and flag belong to a
 * consistent capture; this helper does not validate hardware snapshots.
 */
export async function captureAtiDiagnostic<T>(
  readStatus: () => Promise<{ atiError: boolean }>,
  readReference: () => Promise<T>,
): Promise<AtiDiagnosticResult<T>> {
  let status: { atiError: boolean };
  try {
    status = await readStatus();
  } catch (cause) {
    return { state: "unavailable", cause };
  }
  if (!status.atiError) return { state: "ok" };
  try {
    return { state: "error", reference: await readReference() };
  } catch (cause) {
    return { state: "error-reference-unavailable", cause };
  }
}
