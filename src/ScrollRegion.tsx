import MaterialIcon from "./MaterialIcon";
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
export default function ScrollRegion({children}:{children:ReactNode}) {
 const ref=useRef<HTMLDivElement>(null);
 const [edges,setEdges]=useState({above:false,below:false});
 useEffect(()=>{
  const el=ref.current!;
  const update=()=>setEdges(previous=>{
   const next={above:el.scrollTop>2,below:el.scrollHeight-el.clientHeight-el.scrollTop>2};
   return previous.above===next.above&&previous.below===next.below?previous:next;
  });
  const resize=new ResizeObserver(update);
  resize.observe(el);
  const observeChildren=()=>{for(const child of el.children) resize.observe(child);update();};
  const mutation=new MutationObserver(observeChildren);
  mutation.observe(el,{childList:true,subtree:true,characterData:true});
  el.addEventListener('scroll',update,{passive:true});
  observeChildren();
  return ()=>{resize.disconnect();mutation.disconnect();el.removeEventListener('scroll',update);};
 },[]);
 return <div className="scroll-region"><div className={`scroll-edge scroll-edge-top ${edges.above?'visible':''}`} aria-hidden="true"><MaterialIcon name="arrow_upward" /> 上にも項目があります</div><div ref={ref} className="panel-scroll" tabIndex={0} role="region" aria-label="画面の内容（スクロールできます）">{children}</div><div className={`scroll-edge scroll-edge-bottom ${edges.below?'visible':''}`} aria-hidden="true"><MaterialIcon name="arrow_downward" /> 続きをスクロール</div></div>;
}
