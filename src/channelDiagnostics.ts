import protobuf from 'protobufjs/minimal.js';
const { Reader, Writer } = protobuf;
export class ChannelDiagnosticError extends Error {
  readonly code: number | undefined;
  constructor(message: string, code?: number) { super(message); this.code = code; }
}
export const CHANNEL_SUBSYSTEM = 'landsfall__channel_diagnostics';
export type ChannelPage = { api: number; status: number; id: number; captureStatus: number; started: number; ended: number; before: number; after: number; config: number; atiStatus?: number; restoreStatus?: number; offset: number; mask: number; mapping: boolean; columns: number; rows: number; kind: number; values: number[] };
export function channelRequest(operation: number, side: number, id = 0, offset = 0) {
  return Writer.create().uint32(8).uint32(operation).uint32(16).uint32(side).uint32(24).uint32(id).uint32(32).uint32(offset).finish();
}
export function decodeChannelPage(bytes: Uint8Array): ChannelPage {
  const r = Reader.create(bytes), fields: Record<number, number> = {}, values: number[] = [];
  while (r.pos < r.len) {
    const tag = r.uint32(), field = tag >>> 3, wire = tag & 7;
    if (field === 20 && wire === 2) {
      const end = r.uint32() + r.pos;
      while (r.pos < end) values.push(r.uint32());
      if (r.pos !== end) throw new Error('不正なCompensation配列です。');
    } else if (field === 20 && wire === 0) values.push(r.uint32());
    else if (wire === 0) fields[field] = (field === 2 || field === 4 || field === 23 || field === 24) ? r.sint32() : r.uint32();
    else r.skipType(wire);
  }
  const n = (f: number) => fields[f] ?? 0;
  if (n(1) !== 2 || n(21) !== 1 || n(14) !== 18 || n(15) !== 12) throw new Error('チャネル診断APIの版・測定種別・寸法に対応していません。');
  if (values.length > 8 || values.some(v => v > 1023)) throw new Error('調整値の応答が不正です。');
  return { api:n(1),status:n(2),id:n(3),captureStatus:n(4),started:n(5),ended:n(6),before:n(7),after:n(8),config:n(9),atiStatus:n(23),restoreStatus:n(24),offset:n(10),mask:n(12),mapping:!!n(13),columns:n(14),rows:n(15),kind:n(21),values };
}
export type ChannelCapture = { page: ChannelPage; values: number[]; disabled: boolean[]; acquiredAt: string };
export async function readChannelCapture(call: (op: number, id: number, offset: number) => Promise<ChannelPage>, alive: () => boolean, startOperation: 8 | 9 = 8, onSuperseded?: () => void): Promise<ChannelCapture | null> {
  const check = () => { if (!alive()) throw new Error('診断取得を終了しました。'); };
  check();
  const start = await call(startOperation, 0, 0); check();
  // A peripheral can start the job but fail to return a consistent ID through the relay.
  // In that case, read the latest snapshot and leave the requested ATI completion unconfirmed.
  const startIdUnconfirmed = start.status === -116;
  if (!startIdUnconfirmed && (start.status || !start.id)) throw new ChannelDiagnosticError(`取得を開始できません (${start.status})。対応ファームウェアとセンサーの状態を確認してください。`, start.status || undefined);
  let first: ChannelPage | undefined;
  let captureId = startIdUnconfirmed ? 0 : start.id, replacements = 0;
  if (startIdUnconfirmed) onSuperseded?.();
  const values: number[] = [], disabled: boolean[] = [];
  for (let offset = 0; offset < 216;) {
    let p: ChannelPage | undefined;
    for (let tries = 0; tries < 160; tries++) {
      check(); p = await call(2, captureId, offset); check();
      if (p.status === -116) {
        if (++replacements > 3) throw new ChannelDiagnosticError('診断結果が繰り返し更新されました。', -116);
        captureId = 0; offset = 0; first = undefined; values.length = 0; disabled.length = 0;
        onSuperseded?.(); p = undefined; break;
      }
      if (p.status) throw new ChannelDiagnosticError(`診断結果を取得できません (${p.status})。再取得してください。`, p.status);
      if (!p.id || (captureId !== 0 && p.id !== captureId)) throw new Error('診断結果のIDが一致しません。');
      captureId = p.id;
      if (p.captureStatus !== -119) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!p) continue;
    if (p.captureStatus) throw new ChannelDiagnosticError(`診断未完了または取得失敗 (${p?.captureStatus})。`, p?.captureStatus || undefined);
    if (p.restoreStatus) throw new ChannelDiagnosticError(`診断後の状態復帰に失敗しました (${p.restoreStatus})。`, p.restoreStatus);
    if (startOperation === 9 && p.atiStatus && !((startIdUnconfirmed || replacements > 0) && p.atiStatus === -61)) throw new ChannelDiagnosticError(`センサーの自動調整に失敗しました (${p.atiStatus})。`, p.atiStatus);
    if (!(p.after & 8)) return null;
    if (p.offset !== offset || p.values.length !== Math.min(8, 216 - offset) || (p.mask >>> p.values.length) !== 0) throw new Error('診断ページが不完全です。');
    if (first && ['started','ended','before','after','config','mapping'].some(k => first![k as keyof ChannelPage] !== p![k as keyof ChannelPage])) throw new Error('診断ページの整合性を確認できません。');
    first ??= p;
    p.values.forEach((v, i) => { values.push(v); disabled.push(!!(p!.mask & (1 << i))); });
    offset += p.values.length;
  }
  return { page: first!, values, disabled, acquiredAt: new Date().toISOString() };
}
