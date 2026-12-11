import protobuf from 'protobufjs/minimal.js';
import type {StudioRpcCall} from './studioRpc';
export type TraceContact={slot:number;id:number;x:number;y:number;confidence:boolean};
export type TraceFrame={sequence:number;t:number;flags:number;contacts:TraceContact[]};
export type TracePage={active:boolean;session:number;last:number;overwritten:number;filtered:boolean;maxX:number;maxY:number;frames:TraceFrame[]};
export function decodeTracePage(b:Uint8Array):TracePage {
 if(b.length<20||b[0]!==2||b[1]>1||b[18]>2||b[19]>1||b.length!==20+36*b[18])throw new Error('軌跡モニターに対応する左右UF2へ更新してください。取得応答の形式が一致しません。');
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength),frames:TraceFrame[]=[];
 const page={active:!!b[1],session:v.getUint32(2,true),last:v.getUint32(6,true),overwritten:v.getUint32(10,true),maxX:v.getUint16(14,true),maxY:v.getUint16(16,true),filtered:!!b[19],frames};
 if(!page.session||!page.maxX||!page.maxY)throw new Error('モニターのセッション・解像度が不正です。');
 for(let i=0;i<b[18];i++){
  const k=20+36*i,mask=b[k+10],confidence=b[k+11],flags=v.getUint16(k+8,true),contacts:TraceContact[]=[];
  if(mask>15||(confidence&~mask)||(flags&0x5000))throw new Error('接触状態が不正です。');
  for(let slot=0;slot<4;slot++)if(mask&(1<<slot)){
   const j=k+12+6*slot,x=v.getUint16(j,true),y=v.getUint16(j+2,true),id=v.getUint16(j+4,true);
   if(x>page.maxX||y>page.maxY||x===65535||y===65535||!id)throw new Error('接触座標・IDが不正です。');
   contacts.push({slot,id,x,y,confidence:!!(confidence&(1<<slot))});
  }
  const sequence=v.getUint32(k,true);if(!sequence||sequence>page.last||(frames.length&&sequence<=frames[frames.length-1].sequence))throw new Error('軌跡の連番が不正です。');
  frames.push({sequence,t:v.getUint32(k+4,true),flags,contacts});
 }
 return page;
}
export async function callTrace(call:StudioRpcCall,index:number,side:number,operation:number,session:number,after=0,filtered=false):Promise<TracePage|null>{
 const w=protobuf.Writer.create().uint32(8).uint32(operation).uint32(16).uint32(side).uint32(40).uint32(session).uint32(48).uint32(after).uint32(56).bool(filtered);
 const response=await call({custom:{call:{subsystemIndex:index,payload:w.finish()}}},6000,'トラックパッド軌跡モニター');
 const payload=response.custom?.call?.payload;if(!payload)throw new Error('軌跡モニターの応答がありません。');
 const r=protobuf.Reader.create(payload);let api=0,status=0,packet:Uint8Array|undefined;
 while(r.pos<r.len){const tag=r.uint32();if(tag===8)api=r.uint32();else if(tag===16)status=r.sint32();else if(tag===82)packet=r.bytes();else r.skipType(tag&7);}
 if(api!==3)throw new Error('軌跡モニター対応の左右UF2へ更新してください。');
 if(status)throw new Error(`モニター操作に失敗しました (${status})。USB接続・Studio unlock・対象側の接続を確認してください。`);
 if(operation===7)return null;
 if(!packet)throw new Error('軌跡モニターに未対応です。左右UF2を更新してください。');
 const page=decodeTracePage(packet);if(page.session!==session)throw new Error('取得セッションが変わりました。');return page;
}
