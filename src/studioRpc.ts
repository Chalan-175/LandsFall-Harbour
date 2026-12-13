import { call_rpc } from "@zmkfirmware/zmk-studio-ts-client";
import type { RpcConnection } from "@zmkfirmware/zmk-studio-ts-client";

export class StudioRpcTimeoutError extends Error {}

export type StudioRpcCall = (
  request: Parameters<typeof call_rpc>[1],
  timeoutMs: number,
  description: string,
  beforeSend?: () => void,
) => ReturnType<typeof call_rpc>;

export function createStudioRpcCall(
  connection: RpcConnection,
  onTimeout: (description: string) => void,
): { call: StudioRpcCall; close: () => void } {
  let queue: Promise<void> = Promise.resolve();
  let closed = false;

  const call: StudioRpcCall = (request, timeoutMs, description, beforeSend) => {
    const operation = queue.then(async () => {
      if (closed) throw new Error("Studio RPC の接続は終了しました。");
      // A pending trial write may have been canceled behind a sensor read.
      beforeSend?.();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          call_rpc(connection, request),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new StudioRpcTimeoutError(`${description}の応答がありません。`)), timeoutMs);
          }),
        ]);
      } catch (cause) {
        if (cause instanceof StudioRpcTimeoutError) {
          closed = true;
          onTimeout(description);
        }
        throw cause;
      } finally {
        clearTimeout(timer);
      }
    });
    queue = operation.then(() => {}, () => {});
    return operation;
  };

  return { call, close: () => { closed = true; } };
}
