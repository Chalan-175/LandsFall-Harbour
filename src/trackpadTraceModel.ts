import type {TraceFrame,TraceContact} from './trackpadTraceProtocol.ts';
export type TracePoint={x:number;y:number;t:number};
export type TracePath={key:number;slot:number;id:number;points:TracePoint[]};
export type TraceView={sequence:number;lastTime:number|null;elapsed:number;serial:number;markers:TraceContact[];paths:TracePath[];current:Record<number,number>;gaps:number};
export const newTraceView=():TraceView=>({sequence:0,lastTime:null,elapsed:0,serial:0,markers:[],paths:[],current:{},gaps:0});
/** Retain ten seconds, at most 64 disjoint segments and 1024 points per segment. */
export function appendTrace(view:TraceView,frames:TraceFrame[]):TraceView {
 const s:TraceView={...view,current:{...view.current},paths:view.paths.map(p=>({...p,points:[...p.points]}))};
 for(const f of frames){
  if(f.sequence<=s.sequence)throw new Error('重複または逆順の軌跡です。');
  const dt=s.lastTime===null?0:(f.t-s.lastTime)>>>0,gap=f.sequence!==s.sequence+1||dt>250||!!(f.flags&0xa000);
  s.elapsed+=dt;s.lastTime=f.t;s.sequence=f.sequence;
  if(gap){s.current={};s.gaps++;}
  s.markers=(f.flags&0xa000)?[]:f.contacts;
  for(const slot of [0,1,2,3]){
   const c=s.markers.find(c=>c.slot===slot);
   if(!c?.confidence){delete s.current[slot];continue;}
   let path=s.paths.find(p=>p.key===s.current[slot]);
   if(!path||path.id!==c.id){path={key:++s.serial,slot,id:c.id,points:[]};s.paths.push(path);s.current[slot]=path.key;}
   path.points.push({x:c.x,y:c.y,t:s.elapsed});if(path.points.length>1024)path.points.shift();
  }
  s.paths=s.paths.map(p=>({...p,points:p.points.filter(q=>s.elapsed-q.t<=10000)})).filter(p=>p.points.length).slice(-64);
 }
 return s;
}
