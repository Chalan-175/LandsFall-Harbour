import { diagnosticEventName } from "./trackpadDiagnosticsProtocol.ts";
import type {
  DiagnosticInfo, DiagnosticPage, DiagnosticRecord, DiagnosticReply, DiagnosticSide,
  DiagnosticSideInfo,
} from "./trackpadDiagnosticsProtocol.ts";

export type CapturedSide = DiagnosticSideInfo & {
  records: DiagnosticRecord[];
  truncated: boolean;
  error: string | null;
};

export type DiagnosticCapture = {
  info: DiagnosticInfo;
  sides: CapturedSide[];
  capturedAt: string;
};

export type DiagnosticCall = (
  operation: "getInfo" | "readPage",
  side?: DiagnosticSide,
  sessionId?: string,
  after?: number,
  through?: number,
) => Promise<DiagnosticReply>;

const MAX_PAGES = 24; // 64 retained records need at most 22 three-record pages.

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : "診断ログの読み出しに失敗しました。";
}

function partialSide(info: DiagnosticSideInfo, error?: string): CapturedSide {
  return {
    ...info,
    records: [],
    truncated: !info.available || info.droppedCount > 0 || !!error,
    error: error ?? (info.available ? null : `取得開始時にこのMCUへ到達できませんでした (status ${info.status})`),
  };
}

function validatePage(page: DiagnosticPage, info: DiagnosticSideInfo, cursor: number): string | null {
  if (page.side !== info.side || page.sessionId !== info.sessionId) {
    return "取得中に診断MCUが再起動したか、異なるセッションのログが返りました。";
  }
  if (page.records.length > 3 ||
      (page.records.length === 0 && (page.firstSequence !== 0 || page.lastSequence !== 0))) {
    return "診断ページの件数または連番が正しくありません。";
  }
  if (page.records.length === 0) return null;
  if (page.firstSequence !== page.records[0].sequence ||
      page.lastSequence !== page.records[page.records.length - 1].sequence ||
      page.firstSequence <= cursor || page.lastSequence > info.lastSequence ||
      (page.firstSequence > cursor + 1 && !page.overwritten)) {
    return "診断ページの連番または取得範囲が正しくありません。";
  }
  for (let index = 1; index < page.records.length; index++) {
    if (page.records[index].sequence !== page.records[index - 1].sequence + 1) {
      return "診断ページ内の連番が連続していません。";
    }
  }
  return null;
}

export async function captureDiagnosticSide(
  call: DiagnosticCall,
  info: DiagnosticSideInfo,
  canContinue: () => boolean = () => true,
): Promise<CapturedSide> {
  const captured = partialSide(info);
  if (!info.available || !info.sessionId || info.lastSequence === 0) return captured;

  let cursor = Math.max(0, info.firstSequence - 1);
  for (let pageIndex = 0; cursor < info.lastSequence && pageIndex < MAX_PAGES; pageIndex++) {
    if (!canContinue()) {
      captured.truncated = true;
      captured.error = "取得中にHarbourの接続が終了しました。";
      break;
    }
    let reply: DiagnosticReply;
    try {
      reply = await call("readPage", info.side, info.sessionId, cursor, info.lastSequence);
    } catch (cause) {
      captured.truncated = true;
      captured.error = errorText(cause);
      break;
    }
    if (reply.kind !== "page") {
      captured.truncated = true;
      captured.error = reply.kind === "error"
        ? `診断RPCエラー ${reply.status}${reply.message ? `: ${reply.message}` : ""}`
        : "診断ページではない応答が返りました。";
      break;
    }
    const page = reply.page;
    const invalid = validatePage(page, info, cursor);
    if (invalid) {
      captured.truncated = true;
      captured.error = invalid;
      break;
    }
    captured.droppedCount = Math.max(captured.droppedCount, page.droppedCount);
    if (page.droppedCount > 0 || page.overwritten) captured.truncated = true;
    if (page.records.length === 0) {
      captured.truncated = true;
      captured.error = "取得対象の連番が残っていません。";
      break;
    }
    if (page.records[0].sequence > cursor + 1) captured.truncated = true;
    captured.records.push(...page.records);
    cursor = page.records[page.records.length - 1].sequence;
  }
  if (cursor < info.lastSequence && !captured.error) {
    captured.truncated = true;
    captured.error = "取得ページ数が上限に達しました。";
  }
  return captured;
}

export async function captureDiagnostics(
  call: DiagnosticCall,
  canContinue: () => boolean = () => true,
  onSideStart?: (side: DiagnosticSide) => void,
): Promise<DiagnosticCapture> {
  const response = await call("getInfo");
  if (response.kind === "error") {
    throw new Error(`診断RPCエラー ${response.status}${response.message ? `: ${response.message}` : ""}`);
  }
  if (response.kind !== "info") throw new Error("診断情報ではない応答が返りました。");
  const info = response.info;
  if (info.apiVersion !== 1) throw new Error(`診断RPC APIの版が一致しません (API ${info.apiVersion})。`);

  const sides: CapturedSide[] = [];
  for (const sideInfo of [info.left, info.right]) {
    onSideStart?.(sideInfo.side);
    sides.push(canContinue()
      ? await captureDiagnosticSide(call, sideInfo, canContinue)
      : partialSide(sideInfo, "取得中にHarbourの接続が終了しました。"));
  }
  return { info, sides, capturedAt: new Date().toISOString() };
}

export function formatDiagnosticCapture(capture: DiagnosticCapture): string {
  const lines: string[] = [];
  for (const sideName of ["left", "right"] as const) {
    const side = capture.sides.find((candidate) => candidate.side === sideName)
      ?? partialSide(capture.info[sideName], "この側の読み出しを開始できませんでした。");
    lines.push(JSON.stringify({
      type: "side", side: sideName, available: side.available,
      sessionId: side.sessionId, firstSequence: side.firstSequence,
      lastSequence: side.lastSequence, droppedCount: side.droppedCount,
      status: side.status, truncated: side.truncated, error: side.error,
      capturedAt: capture.capturedAt,
    }));
    for (const record of side.records) {
      lines.push(JSON.stringify({
        type: "record", side: sideName, sequence: record.sequence,
        uptimeMs: record.uptimeMs, event: diagnosticEventName(record.event),
        eventId: record.event, studioRequestId: record.studioRequestId,
        relayRequestId: record.relayRequestId, revision: record.revision,
        result: record.result,
      }));
    }
  }
  return lines.join("\n") + "\n";
}
