import {useEffect,useRef,useState} from 'react';
import type {StudioRpcCall} from './studioRpc';
import {callTrace} from './trackpadTraceProtocol';
import {appendTrace,newTraceView} from './trackpadTraceModel';
import type {TraceView} from './trackpadTraceModel';
type Props={open:boolean;callRpc:StudioRpcCall|null;index:number|null;unlocked:boolean;onClose:()=>void};
type Session={id:number;side:number;filtered:boolean;cancelled:boolean;view:TraceView;renewed:number;maxX:number;maxY:number};
const colors=['#6495ed','#c2d4f4','#8da7cf','#e8edf6'];
export default function TrackpadTraceDialog({open,callRpc,index,unlocked,onClose}:Props){
 const dialog=useRef<HTMLDialogElement>(null),context=useRef<Session|null>(null);
 const [side,setSide]=useState(0),[filtered,setFiltered]=useState(false),[markers,setMarkers]=useState(true),[trails,setTrails]=useState(true);
 const [view,setView]=useState(newTraceView),[geometry,setGeometry]=useState({maxX:6000,maxY:4000});
 const [busy,setBusy]=useState(false),[running,setRunning]=useState(false),[message,setMessage]=useState('表示する側を選んで開始してください。');
 async function stop(){const ctx=context.current;context.current=null;setRunning(false);setView(v=>({...v,markers:[],current:{}}));if(!ctx)return;ctx.cancelled=true;
  if(callRpc&&index!==null)try{await callTrace(callRpc,index,ctx.side,7,ctx.id);}catch{setMessage('停止の応答を確認できませんでした。最終更新から最大3.5秒でデバイス側の取得が終了します。');}
 }
 async function close(){setBusy(true);await stop();setBusy(false);onClose();}
 useEffect(()=>{if(open){dialog.current?.showModal();setView(newTraceView());setMessage('表示する側を選んで開始してください。');}else{void stop();dialog.current?.close();}},[open]);
 useEffect(()=>{if(!callRpc||index===null){setRunning(false);setView(newTraceView());}
  return()=>{const ctx=context.current;if(ctx){ctx.cancelled=true;context.current=null;if(callRpc&&index!==null)void callTrace(callRpc,index,ctx.side,7,ctx.id).catch(()=>{});}};
 },[callRpc,index]);
 useEffect(()=>{if(!unlocked&&context.current){void stop();setMessage('Studioがlockされたため取得を停止しました。');}},[unlocked]);
 async function start(useIir=filtered){
  if(!callRpc||index===null||context.current)return;setBusy(true);setView(newTraceView());
  const ctx:Session={id:crypto.getRandomValues(new Uint32Array(1))[0]||1,side,filtered:useIir,cancelled:false,view:newTraceView(),renewed:Date.now(),maxX:0,maxY:0};context.current=ctx;
  try{const first=await callTrace(callRpc,index,side,5,ctx.id,0,useIir);if(ctx.cancelled)return;if(!first?.active||first.filtered!==useIir)throw new Error('表示モードの開始を確認できません。');
   ctx.maxX=first.maxX;ctx.maxY=first.maxY;setGeometry({maxX:first.maxX,maxY:first.maxY});setRunning(true);setMessage('取得中です。最大4本の指を表示します。');void poll(ctx);
  }catch(e){if(!ctx.cancelled){await stop();setMessage(e instanceof Error?e.message:String(e));}}finally{setBusy(false);}
 }
 async function poll(ctx:Session){if(!callRpc||index===null)return;
  try{while(context.current===ctx&&!ctx.cancelled){
   if(Date.now()-ctx.renewed>=900){await callTrace(callRpc,index,ctx.side,6,ctx.id);ctx.renewed=Date.now();}
   const page=await callTrace(callRpc,index,ctx.side,8,ctx.id,ctx.view.sequence);if(ctx.cancelled)return;
   if(!page?.active||page.filtered!==ctx.filtered||page.maxX!==ctx.maxX||page.maxY!==ctx.maxY)throw new Error('取得状態・解像度が変わりました。');
   if(page.last<ctx.view.sequence||(!page.frames.length&&page.last>ctx.view.sequence))throw new Error('取得ページが不正です。');
   ctx.view=appendTrace(ctx.view,page.frames);setView(ctx.view);
   if(ctx.view.sequence>=page.last)await new Promise(resolve=>setTimeout(resolve,15));
  }}catch(e){if(!ctx.cancelled){await stop();setMessage(e instanceof Error?e.message:String(e));}}
 }
 async function changeIir(value:boolean){const resume=!!context.current;setBusy(true);await stop();setFiltered(value);setView(newTraceView());if(resume)await start(value);setBusy(false);}
 const outline=side===1?'M0 0H97.5V64H32.5V48H0Z':'M0 0H97.5V48H65V64H0Z';
 const x=(value:number)=>value*97.5/geometry.maxX,y=(value:number)=>value*64/geometry.maxY;
 return <dialog ref={dialog} className="channel-dialog trace-dialog" aria-labelledby="trace-title" onCancel={e=>{e.preventDefault();void close();}}>
  <h2 id="trace-title">指の軌跡モニター</h2>
  <p>補正前のセンサー座標を表示します。モニター中は対象側をActiveにし、トラックパッドのMouse/PTP出力を一時停止します。キー操作は継続します。</p>
  <fieldset disabled={busy||running}><legend>表示する側</legend>{[0,1].map(i=><label key={i}><input type="radio" name="trace-side" checked={side===i} onChange={()=>{setSide(i);setView(newTraceView());}}/>{i?'右':'左'}</label>)}</fieldset>
  <div className="trace-options">
   <label><input type="checkbox" checked={markers} onChange={e=>setMarkers(e.target.checked)}/>指のマーカーを表示</label>
   <label><input type="checkbox" checked={trails} onChange={e=>setTrails(e.target.checked)}/>軌跡を表示（直近10秒）</label>
   <label><input type="checkbox" checked={filtered} disabled={busy} onChange={e=>void changeIir(e.target.checked)}/>IIRを適用</label>
  </div>
  <p role="status">{message}</p>
  <p>接触：{view.markers.length}本 ／ データ欠落・追跡リセット：{view.gaps}回 ／ IIR：{filtered?'あり':'なし'}</p>
  <svg className="trace-plot" viewBox="-2 -2 101.5 68" role="img" aria-label={`${side?'右':'左'}トラックパッドのキーグリッドと最大4本の指の位置・軌跡`}>
   <defs><clipPath id="trace-area"><path d={outline}/></clipPath></defs><path d={outline} fill="none" stroke="currentColor" strokeWidth=".3"/>
   <g clipPath="url(#trace-area)">
    {[1,2,3,4,5].map(i=><path key={`x${i}`} d={`M${i*16.25} 0V64`} stroke="currentColor" strokeWidth=".15" opacity=".4"/>)}
    {[1,2,3].map(i=><path key={`y${i}`} d={`M0 ${i*16}H97.5`} stroke="currentColor" strokeWidth=".15" opacity=".4"/>)}
    {trails&&view.paths.map(path=><polyline key={path.key} data-trace-slot={path.slot} points={path.points.map(p=>`${x(p.x)},${y(p.y)}`).join(' ')} fill="none" stroke={colors[path.slot]} strokeWidth=".35"/>)}
    {markers&&view.markers.map(c=><g key={`${c.slot}:${c.id}`} data-marker-slot={c.slot}><circle cx={x(c.x)} cy={y(c.y)} r=".9" fill={c.confidence?colors[c.slot]:'none'} stroke={colors[c.slot]} strokeWidth=".3"/><text x={x(c.x)+1.2} y={y(c.y)-1.2} fill={colors[c.slot]} fontSize="2.5">{c.slot+1}</text></g>)}
   </g>
  </svg>
  <p>{[0,1,2,3].map(i=><span key={i} style={{color:colors[i],marginRight:16}}>指{i+1}</span>)}中抜きマーカーは低Confidenceです。離脱・再接触・欠落の前後は軌跡をつなぎません。上がセンサーYの小さい側です。</p>
  <p>IIRは開始時にMCUで適用済みのBeta・速度設定を使います。切替時は取得を再開して軌跡を消去します。通常の補正・IIR設定や保存値は変更しません。IC内IIRが有効な場合、その処理はモニターの切替でも維持されます。</p>
  <div className="trace-actions">
   <button type="button" className="secondary-button" disabled={running||busy||!unlocked||!callRpc||index===null} onClick={()=>void start()}>表示を開始</button>
   <button type="button" className="secondary-button" disabled={!running||busy} onClick={()=>void stop().then(()=>setMessage('取得を停止しました。'))}>停止</button>
   <button type="button" className="secondary-button" disabled={busy} onClick={()=>{const ctx=context.current;if(ctx){ctx.view={...ctx.view,paths:[],current:{},markers:[],gaps:0};setView(ctx.view);}else setView(newTraceView());}}>軌跡を消去</button>
   <button type="button" className="secondary-button" disabled={busy} onClick={()=>void close()}>閉じる</button>
  </div>
 </dialog>;
}
