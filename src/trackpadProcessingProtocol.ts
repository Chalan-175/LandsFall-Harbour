import protobuf from "protobufjs/minimal.js";
import type {StudioRpcCall} from "./studioRpc";
const {Reader,Writer}=protobuf;
export const PROCESSING_SUBSYSTEM="landsfall__trackpad_processing";
export type ProcessingSettings={coefficient:number;xMiddle:number;xLower:number;yUpper:number;yLower:number;yCenter:number;bottomBeta:number;bottomSpeed:number;topSpeed:number;stopEnabled:number;stopFastSpeed:number;stopArmMs:number;stopQuietMs:number;stopRadius:number;stopSamples:number};
export const processingDefaults:ProcessingSettings={coefficient:500,xMiddle:500,xLower:500,yUpper:500,yLower:500,yCenter:0,bottomBeta:60,bottomSpeed:5333,topSpeed:233333,stopEnabled:1,stopFastSpeed:5333,stopArmMs:120,stopQuietMs:30,stopRadius:2,stopSamples:3};
export const mapControls=["coefficient","xMiddle","xLower","yUpper","yLower","yCenter"] as const;
export function validProcessing(p:ProcessingSettings) {
  return Object.values(p).every(Number.isInteger)&&mapControls.every(k=>Math.abs(p[k])<=(k==="yCenter"?500:900))&&p.bottomBeta>=0&&p.bottomBeta<=256&&p.bottomSpeed>=0&&p.bottomSpeed<p.topSpeed&&p.topSpeed<=1000000&&[0,1].includes(p.stopEnabled)&&p.stopFastSpeed>=1&&p.stopFastSpeed<=1000000&&p.stopArmMs>=1&&p.stopArmMs<=2000&&p.stopQuietMs>=1&&p.stopQuietMs<=250&&p.stopRadius>=1&&p.stopRadius<=100&&p.stopSamples>=2&&p.stopSamples<=32;
}
export function encodeProcessing(p:ProcessingSettings) {
  if(!validProcessing(p))throw new Error("補正強度は−0.9〜0.9、中心ずれは−0.5〜0.5、Betaは0〜256、速度はBottom < Top ≤ 1,000,000にしてください。");
  const b=new Uint8Array(36),v=new DataView(b.buffer);mapControls.forEach((k,i)=>v.setInt16(2*i,p[k],true));
  v.setUint16(12,p.bottomBeta,true);v.setUint32(14,p.bottomSpeed,true);v.setUint32(18,p.topSpeed,true);
  v.setUint16(22,p.stopEnabled,true);v.setUint32(24,p.stopFastSpeed,true);v.setUint16(28,p.stopArmMs,true);v.setUint16(30,p.stopQuietMs,true);v.setUint16(32,p.stopRadius,true);v.setUint16(34,p.stopSamples,true);return b;
}
export function decodeProcessing(b:Uint8Array):ProcessingSettings {
  if(b.length!==36)throw new Error("座標処理設定の長さが不正です。対応する左右UF2へ更新してください。");const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const p={...processingDefaults,bottomBeta:v.getUint16(12,true),bottomSpeed:v.getUint32(14,true),topSpeed:v.getUint32(18,true),stopEnabled:v.getUint16(22,true),stopFastSpeed:v.getUint32(24,true),stopArmMs:v.getUint16(28,true),stopQuietMs:v.getUint16(30,true),stopRadius:v.getUint16(32,true),stopSamples:v.getUint16(34,true)};
  mapControls.forEach((k,i)=>p[k]=v.getInt16(2*i,true));
  if(!validProcessing(p))throw new Error("座標処理設定の範囲が不正です。");return p;
}
const roundSigned=(n:number,d:number)=>Math.sign(n)*Math.floor((Math.abs(n)+d/2)/d);
/** Identical Q15 node quantization to iqs915x_map_generate. Coordinates: sensor +X/+Y. */
export function processingMap(p:ProcessingSettings) {
  const a=[p.xMiddle,p.coefficient,p.xMiddle,p.xLower,p.xMiddle];
  const y=[0,-2*p.yUpper+p.yCenter,2*p.yCenter,2*p.yLower+p.yCenter,0];
  return y.map((dy,j)=>a.map((_,i)=>[(i===1?-1:i===3?1:0)*roundSigned(a[j]*32768,8000)||0,roundSigned(dy*32768,16000)]));
}
export type ProcessingSnapshot={status:number;settings:ProcessingSettings;saved:ProcessingSettings;revision:number;temporary:boolean;synchronized:boolean;hasSaved:boolean;
  driver:{settings:ProcessingSettings;pending:boolean;lifecycle:number;maxX:number;maxY:number;generation:number}|null};
export function decodeProcessingReply(bytes:Uint8Array):ProcessingSnapshot {
  const r=Reader.create(bytes);let api=0,status=0,settings:ProcessingSettings|undefined,saved:ProcessingSettings|undefined,revision=0,temporary=false,synchronized=false,hasSaved=false;
  let driver:ProcessingSnapshot["driver"]=null;
  while(r.pos<r.len){const tag=r.uint32();switch(tag>>>3){
    case 1:api=r.uint32();break;case 2:status=r.sint32();break;case 3:settings=decodeProcessing(r.bytes());break;case 4:saved=decodeProcessing(r.bytes());break;
    case 5:{const b=r.bytes();if(b.length!==48||b[0]!==3||b[1]>1||b[3]>5)throw new Error("ドライバ状態が不正です。");const v=new DataView(b.buffer,b.byteOffset,b.byteLength);driver={settings:decodeProcessing(b.subarray(8,44)),pending:!!b[1],lifecycle:b[3],maxX:v.getUint16(4,true),maxY:v.getUint16(6,true),generation:v.getUint32(44,true)};break;}
    case 6:revision=r.uint32();break;case 7:temporary=r.bool();break;case 8:synchronized=r.bool();break;case 9:hasSaved=r.bool();break;default:r.skipType(tag&7);
  }}
  if(api!==3||!settings||!saved||!revision)throw new Error("座標処理APIに未対応、または状態が不完全です。");
  return {status,settings,saved,revision,temporary,synchronized,hasSaved,driver};
}
export async function callProcessing(call:StudioRpcCall,index:number,side:number,operation:number,revision=0,settings?:ProcessingSettings) {
  const w=Writer.create().uint32(8).uint32(operation).uint32(16).uint32(side).uint32(32).uint32(revision);
  if(settings)w.uint32(26).bytes(encodeProcessing(settings));
  const response=await call({custom:{call:{subsystemIndex:index,payload:w.finish()}}},6000,"座標補正・IIR設定");
  if(!response.custom?.call?.payload)throw new Error("座標処理RPCの応答がありません。");return decodeProcessingReply(response.custom.call.payload);
}
