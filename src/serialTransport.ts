import type { RpcTransport } from "@zmkfirmware/zmk-studio-ts-client/transport/index";

export type HarbourSerialTransport = RpcTransport & { close: () => Promise<void> };

function alreadyOpen(error: unknown): boolean {
  return error instanceof Error && /already open/i.test(error.message);
}

async function waitForUnlockedStreams(port: SerialPort): Promise<void> {
  const deadline = Date.now() + 5000;
  while (port.readable?.locked || port.writable?.locked) {
    if (Date.now() >= deadline) {
      throw new Error("シリアルポートの入出力を解除できませんでした。Chrome の Harbour タブを再読み込みしてください。");
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export async function connectSerial(): Promise<HarbourSerialTransport> {
  const port = await navigator.serial.requestPort({});
  try {
    await port.open({ baudRate: 12500 });
  } catch (error) {
    if (!alreadyOpen(error)) throw error;
    // A previous client may have aborted its streams without closing the port.
    await waitForUnlockedStreams(port);
    await port.close();
    await port.open({ baudRate: 12500 });
  }

  const readable = port.readable;
  const writable = port.writable;
  if (!readable || !writable) {
    await port.close();
    throw new Error("シリアルポートの入出力を開始できませんでした。");
  }

  const abortController = new AbortController();
  const info = port.getInfo();
  let closing = false;
  let closePromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closePromise) return closePromise;
    closing = true;
    abortController.abort();
    closePromise = (async () => {
      await waitForUnlockedStreams(port);
      if (port.readable || port.writable) await port.close();
    })();
    return closePromise;
  };
  abortController.signal.addEventListener("abort", () => {
    if (!closing) void close().catch(() => { /* The session close path reports this error. */ });
  }, { once: true });

  return {
    label: `${info.usbVendorId ?? ""}:${info.usbProductId ?? ""}`,
    abortController,
    readable,
    writable,
    close,
  };
}
