import protobuf from 'protobufjs/minimal.js';
const { Reader } = protobuf;
export type AtiHealth = { boot: number; sampled: number; lifecycle: number; requested: number; actual: number; sequence: number; generation: number; lastError: number; error: boolean; transitioning: boolean };
export function decodeAtiHealth(bytes: Uint8Array): AtiHealth {
  const r = Reader.create(bytes); let api = 0, status = 0, health: Uint8Array | undefined;
  while (r.pos < r.len) {
    const t = r.uint32();
    if (t === 8) api = r.uint32();
    else if (t === 16) status = r.sint32();
    else if (t === 178) health = r.bytes();
    else r.skipType(t & 7);
  }
  if (api === 2 && status === -22) throw new Error('センサー状態取得要求（operation 7）が拒否されました。実機にセンサー状態RPC追加後のファームウェアが書き込まれているか確認してください。API 2でも旧版は未対応です。（状態 -22）');
  if (api !== 2 || status || !health) throw new Error(`センサー状態を取得できません（API ${api}、状態 ${status}）。`);
  const h = Reader.create(health), f: Record<number, number> = {};
  while (h.pos < h.len) { const t = h.uint32(); if ((t & 7) === 0) f[t >>> 3] = t >>> 3 === 8 ? h.sint32() : h.uint32(); else h.skipType(t & 7); }
  const n = (k: number) => f[k] ?? 0;
  if (!n(1) || n(3) > 5 || n(4) > 2 || n(5) > 2) throw new Error('センサー状態応答が不正です。');
  return {boot:n(1),sampled:n(2),lifecycle:n(3),requested:n(4),actual:n(5),sequence:n(6),generation:n(7),lastError:n(8),error:!!n(9),transitioning:!!n(10)};
}
