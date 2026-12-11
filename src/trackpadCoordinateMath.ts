import {processingMap} from './trackpadProcessingProtocol.ts';
import type {ProcessingSettings} from './trackpadProcessingProtocol.ts';
type SensorGeometry={maxX:number;maxY:number};
const roundSigned=(n:number,d:number)=>Math.sign(n)*Math.floor((Math.abs(n)+d/2)/d);
export function correctTrackpadPoint(point:{x:number;y:number},p:ProcessingSettings,g:SensorGeometry) {
  const raw=[Math.round(point.x),Math.round(point.y)],res=[g.maxX,g.maxY],blocks=[6,4];
  const pos=raw.map((r,k)=>{const block=Math.min(blocks[k]-1,Math.floor(r*blocks[k]/res[k])),start=Math.floor(res[k]*block/blocks[k]),span=Math.floor(res[k]*(block+1)/blocks[k])-start,q=(r-start)*4;return {span,cell:Math.min(3,Math.floor(q/span)),rem:q>=span*4?span:q%span};});
  const [u,v]=pos,map=processingMap(p),out=raw.map((r,k)=>{
    const a=map[v.cell][u.cell][k]*(u.span-u.rem)+map[v.cell][u.cell+1][k]*u.rem;
    const b=map[v.cell+1][u.cell][k]*(u.span-u.rem)+map[v.cell+1][u.cell+1][k]*u.rem;
    return r+roundSigned((a*(v.span-v.rem)+b*v.rem)*pos[k].span,u.span*v.span*32768);
  });return {x:out[0],y:out[1]};
}
