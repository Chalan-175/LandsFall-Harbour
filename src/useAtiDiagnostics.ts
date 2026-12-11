import { useEffect, useRef, useState } from 'react';
import { CHANNEL_SUBSYSTEM, ChannelDiagnosticError, channelRequest, decodeChannelPage, readChannelCapture } from './channelDiagnostics';
import type { ChannelCapture } from './channelDiagnostics';
import { decodeAtiHealth } from './atiHealth';
import { isCurrentHealthPoll } from './atiPolling';
import type { AtiHealth } from './atiHealth';
import type { StudioRpcCall } from './studioRpc';
export type AtiSide = { health: AtiHealth | null; error: boolean; open: boolean; busy: boolean; result: ChannelCapture | null; message: string; epoch: number; pending: boolean };
const fresh = (): AtiSide => ({health:null,error:false,open:false,busy:false,result:null,message:'状態未取得',epoch:0,pending:false});
export function useAtiDiagnostics(callRpc: StudioRpcCall | null, viewing: boolean) {
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  const [sides, setSides] = useState<AtiSide[]>([fresh(),fresh()]);
  const actions = useRef({ open: (_side: number) => {}, close: (_side: number) => {}, refresh: (_side: number) => {} });
  useEffect(() => {
    let live = true, index: number | undefined, capturing = false;
    const state = [fresh(),fresh()];
    const boots = [0,0];
    const recalibrate = [false,false];
    const emit = () => { if (live) setSides(state.map(s => ({...s}))); };
    const invalidate = (s: AtiSide) => { const side=state.indexOf(s);if(side>=0)recalibrate[side]=false;s.epoch++; s.pending=false; s.busy=false; };
    const rpc = async (side: number, op: number, id=0, offset=0) => {
      if (!live || index === undefined || !callRpc) throw new Error('診断接続は終了しました。');
      const r = await callRpc({custom:{call:{subsystemIndex:index,payload:channelRequest(op,side,id,offset)}}},8000,'トラックパッドセンサー診断');
      if (!r.custom?.call?.payload) throw new Error('トラックパッドセンサー診断応答がありません。');
      return r.custom.call.payload;
    };
    const drain = async () => {
      if (capturing || !live) return;
      capturing=true;
      try {
        for (;;) {
          const side = state.findIndex(s => s.pending);
          if (side < 0 || !live) break;
          const s=state[side], epoch=s.epoch;
          s.pending=false;
          const runAti=recalibrate[side];recalibrate[side]=false;
          const valid = () => live && s.epoch===epoch;
          const boot = s.health?.boot;
          if (!s.health || s.health.lifecycle!==2) {
            s.busy=false; s.message='センサーの初期化が完了してから再試行してください。'; emit(); continue;
          }
          s.busy=true; s.message=runAti?'センサーを自動調整して再診断中…':'調整値を取得中…'; emit();
          try {
            let superseded = false;
            const result=await readChannelCapture(async (op,id,offset)=>decodeChannelPage(await rpc(side,op,id,offset)),valid,runAti?9:8, () => { superseded = true; });
            // Recheck live health before publishing a capture that may span a recovery.
            const health=decodeAtiHealth(await rpc(side,7));
            if (valid() && health.boot===boot && health.lifecycle===2 && health.error) {
              s.error=true; s.health=health;
              if(result){s.result=result;s.message=superseded ? '新しい診断結果を表示しています。' : 'センサーエラーを検出しました。';}
              else {s.result=null;s.pending=true;s.message='トラックパッドセンサーエラーを再検知しました。調整値を取得し直します。';}
            } else if(valid() && health.boot===boot && health.lifecycle===2 && !health.error) {
              invalidate(s);s.error=false;s.open=false;s.result=null;s.health=health;s.message=superseded ? '別の診断後の状態を確認しました。再診断の完了は未確認です。' : runAti ? '再診断が完了しました。センサーエラーはありません。' : 'トラックパッドセンサーエラーは解消しました。';
            } else if (valid()) { throw new Error('診断後のセンサー状態を確認できませんでした。'); }
          } catch(e) { if(valid()) s.message=`LandsFallを再起動してHarbourに接続し直してください。${e instanceof ChannelDiagnosticError && e.code !== undefined ? `（エラーコード：${e.code}）` : ''}`; }
          finally { if(valid()) s.busy=false; emit(); }
        }
      } finally { capturing=false; }
    };
    actions.current={
      open: side => {const s=state[side];if(!s.error || !s.health || s.health.lifecycle!==2)return;s.open=true;if(!s.result && !s.busy)s.pending=true;emit();void drain();},
      close: side => {const s=state[side];s.open=false;invalidate(s);emit();},
      refresh: side => {const s=state[side];if(s.health?.lifecycle === 2 && !s.busy && !s.pending){s.epoch++;recalibrate[side]=true;s.pending=true;s.busy=true;s.message='センサーを自動調整して再診断中…';emit();void drain();}},
    };
    emit();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      for(let side=0;side<2 && live;side++) {
        const s=state[side];
        if (s.busy) continue;
        const pollEpoch = s.epoch;
        try {
          const h=decodeAtiHealth(await rpc(side,7)); if(!live)return;
          if (!isCurrentHealthPoll(pollEpoch, s.epoch, s.busy)) continue;
          const old=s.health;
          if(boots[side] && boots[side]!==h.boot){invalidate(s);s.error=false;s.open=false;s.result=null;}
          boots[side]=h.boot; s.health=h;
          if(h.lifecycle!==2){invalidate(s);s.open=false;if (!s.message.startsWith('LandsFallを再起動してHarbourに接続し直してください。')) s.message=['初期確認中','初期化中','','復旧中','センサー不在','センサー異常'][h.lifecycle];}
          else if(!h.error){invalidate(s);s.error=false;s.open=false;s.result=null;if (!s.message.startsWith('LandsFallを再起動してHarbourに接続し直してください。') && !s.message.startsWith('再診断が完了しました。') && !s.message.startsWith('別の診断後の状態を確認しました。')) s.message='最後に観測したトラックパッドセンサーエラー：なし';}
          else {
            const first=!s.error;
            s.error=true;
            if(first){invalidate(s);s.result=null;s.pending=true;}
            else if(viewingRef.current && old && old.sequence!==h.sequence)s.pending=true;
            if(first && !s.busy)s.message='最後に観測したトラックパッドセンサーエラー：あり';
          }
        } catch(e) { if(!live)return; if (!isCurrentHealthPoll(pollEpoch, s.epoch, s.busy)) continue; invalidate(s);s.health=null;s.open=false;s.message=e instanceof Error?e.message:'状態不明'; }
        emit();
      }
      void drain();
      if(live)timer=setTimeout(()=>void poll(),viewingRef.current?500:1000);
    };
    if(callRpc)void callRpc({custom:{listCustomSubsystems:{}}},6000,'トラックパッドセンサー診断の確認').then(r=>{
      if(!live)return;
      index=r.custom?.listCustomSubsystems?.subsystems.find(s=>s.identifier===CHANNEL_SUBSYSTEM)?.index;
      if(index===undefined){state.forEach(s=>s.message='トラックパッドセンサー診断RPC未対応');emit();return;}
      void poll();
    }).catch(e=>{state.forEach(s=>s.message=String(e));emit();});
    else {state.forEach(s=>s.message='未接続：状態不明');emit();}
    return ()=>{live=false;clearTimeout(timer);state.forEach(invalidate);};
  },[callRpc]);
  return {sides,open:(side:number)=>actions.current.open(side),close:(side:number)=>actions.current.close(side),refresh:(side:number)=>actions.current.refresh(side)};
}
