import {useAutoApply,useSettingsEdit} from "./settingsEdits";
import {useEffect,useRef,useState} from "react";
import TrackpadTraceDialog from "./TrackpadTraceDialog";
import ScrollRegion from "./ScrollRegion";
import type {StudioRpcCall} from "./studioRpc";
import {PROCESSING_SUBSYSTEM,callProcessing,validProcessing,processingDefaults,processingMap,mapControls} from "./trackpadProcessingProtocol";
import type {ProcessingSettings,ProcessingSnapshot} from "./trackpadProcessingProtocol";
type Props={callRpc:StudioRpcCall|null;studioUnlocked:boolean|null;active:boolean};
const same=(a:ProcessingSettings,b:ProcessingSettings)=>Object.keys(a).every(k=>a[k as keyof ProcessingSettings]===b[k as keyof ProcessingSettings]);
const controls=["X 上","X 中","X 下","Y 上","Y 下","Y 中心ずれ"];
function MapPreview({settings}:{settings:ProcessingSettings}) {
  const map=processingMap(settings);
  const point=(i:number,j:number)=>`${20+(i/4+map[j][i][0]/32768)*240},${20+(j/4+map[j][i][1]/32768)*240}`;
  return <figure><svg viewBox="0 0 280 280" style={{width:"min(100%, 280px)"}} role="img" aria-label="1キー分の5×5補正マップ。破線が無補正、実線が補正後。上がセンサーYの小さい側。">
    {[0,1,2,3,4].map(i=><g key={i}><path d={`M ${20+i*60} 20 V 260 M 20 ${20+i*60} H 260`} fill="none" stroke="currentColor" opacity=".25" strokeDasharray="3 3"/>
      <polyline points={[0,1,2,3,4].map(j=>point(i,j)).join(" ")} fill="none" stroke="var(--accent, #6495ed)"/>
      <polyline points={[0,1,2,3,4].map(j=>point(j,i)).join(" ")} fill="none" stroke="var(--accent, #6495ed)"/>
      {[0,1,2,3,4].map(j=><circle key={j} cx={20+(i/4+map[j][i][0]/32768)*240} cy={20+(j/4+map[j][i][1]/32768)*240} r="2" fill="currentColor"/>)}</g>)}
  </svg><figcaption>1キー分の生成マップ（入力値のプレビュー）。破線：無補正／実線：補正後。上：Y=0、下：Y最大。</figcaption></figure>;
}
export default function TrackpadProcessingPanel({callRpc,studioUnlocked,active}:Props) {
  const [monitoring,setMonitoring]=useState(false);
  const [index,setIndex]=useState<number|null>(null),[snapshots,setSnapshots]=useState<(ProcessingSnapshot|null)[]>([null,null]);
  const [draft,setDraft]=useState<ProcessingSettings>({...processingDefaults});
  const [status,setStatus]=useState("USB接続後に設定を読み込みます。"),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
  const [writing,setWriting]=useState<number|null>(null),[uncertain,setUncertain]=useState(false);
  const generation=useRef(0),lock=useRef(false);
  const snapshot=snapshots[0],valid=validProcessing(draft),dirty=!!snapshot&&!same(draft,snapshot.settings);
  const canWrite=!!callRpc&&index!==null&&!!studioUnlocked&&!busy&&!uncertain&&!!snapshot;
  const needsSync=snapshots.some(s=>s&&!s.synchronized);
  useEffect(()=>{if(!active)setMonitoring(false);},[active]);
  useEffect(()=>{let alive=true;const gen=++generation.current;setIndex(null);setSnapshots([null,null]);setUncertain(false);
    if(!callRpc){setStatus("USB接続後に設定を読み込みます。");return;}
    void(async()=>{try{
      const listing=await callRpc({custom:{listCustomSubsystems:{}}},6000,"座標処理の対応確認");
      const sub=listing.custom?.listCustomSubsystems?.subsystems.find(s=>s.identifier===PROCESSING_SUBSYSTEM);
      if(!sub)throw new Error("このファームウェアは5×5補正・共通IIR設定に未対応です。対応する左右UF2へ更新してください。");
      const values=await Promise.all([0,1].map(s=>callProcessing(callRpc,sub.index,s,0)));
      if(alive&&generation.current===gen){setIndex(sub.index);setSnapshots(values);setDraft({...values[0].settings});setStatus("左右共通の設定を読み込みました。編集した値は自動で反映します。");}
    }catch(e){if(alive)setStatus(e instanceof Error?e.message:String(e));}})();
    return()=>{alive=false;generation.current++;};
  },[callRpc,retry]);
  useEffect(()=>{
    if(!active||!callRpc||index===null||!needsSync||busy)return;
    let canceled=false;let timer:ReturnType<typeof setTimeout>;const gen=generation.current;
    const poll=async()=>{if(lock.current){timer=setTimeout(()=>void poll(),800);return;}
      try{const values=await Promise.all([0,1].map(s=>callProcessing(callRpc,index,s,0)));if(canceled||generation.current!==gen)return;setSnapshots(values);if(values.some(s=>!s.synchronized))timer=setTimeout(()=>void poll(),1500);}catch(e){if(!canceled)setStatus(String(e));}};
    timer=setTimeout(()=>void poll(),800);return()=>{canceled=true;clearTimeout(timer);};
  },[active,callRpc,index,needsSync,snapshot?.revision,busy]);
  async function run(operation:number) {
    if(lock.current||!callRpc||index===null||!snapshot)return false;
    lock.current=true;setBusy(true);setWriting(operation);const gen=generation.current;
    try{
      const result=await callProcessing(callRpc,index,0,operation,snapshot.revision,operation===1?draft:undefined);
      if(gen!==generation.current)return false;
      setSnapshots([result,null]);
      if(result.status) {
        setStatus(`設定操作に失敗しました (${result.status})。反映状態を確認してください。`);
        return false;
      }
      setDraft(previous => {
        if(operation===1 && previous!==draft) return previous;
        if(operation===0 && !same(previous,snapshot.settings)) return {...previous};
        return {...result.settings};
      });
      setUncertain(false);
      setStatus(operation===2?"左右共通の設定を保存しました。未接続側は再接続時に同期します。"
        :operation===0?"左右の反映状態を更新しました。"
        :operation===3?"変更を破棄しました。"
        :"共通設定を受け付けました。左右の反映状態を確認してください。");
      try {
        const right=await callProcessing(callRpc,index,1,0);
        if(gen===generation.current)setSnapshots([result,right]);
      } catch {
        if(gen===generation.current)setStatus("右側の反映状態を確認できませんでした。");
      }
      return gen===generation.current;
    }catch(e){
      if(gen===generation.current){
        setUncertain(true);
        setStatus(`${e instanceof Error?e.message:String(e)} 反映状態を更新してください。`);
      }
      return false;
    }finally{lock.current=false;setBusy(false);setWriting(null);}
  }
  const applying=writing===1;
  const canSave=canWrite&&!dirty&&snapshot?.temporary===true;
  const canDiscard=!!snapshot&&!busy&&!uncertain&&(snapshot.temporary?canWrite:dirty);
  const discard=async()=>{
    if(!snapshot||lock.current||!canDiscard)return false;
    if(snapshot.temporary)return run(3);
    setDraft({...snapshot.settings});setStatus("編集中の変更を破棄しました。");
    return true;
  };
  useAutoApply(draft,active&&!monitoring&&canWrite&&valid&&dirty,()=>run(1));
  useSettingsEdit("processing",{
    label:"座標補正・MCU IIR",dirty:dirty||snapshot?.temporary===true||writing===4,
    canSave,canDiscard,save:()=>run(2),discard,
  });
  function edit(key:keyof ProcessingSettings,value:number){setDraft(p=>({...p,[key]:value}));}
  const label=(s:ProcessingSnapshot|null)=>!s?"状態不明":s.driver?.lifecycle===4?"ICなし":s.driver?.lifecycle===5?"IC異常":s.status?"未接続・未同期":!s.synchronized?"反映待ち":s.temporary?"一時適用済み":s.hasSaved?"保存済み":"工場値";
  return <section className="panel" aria-label="座標補正・MCU IIR（左右共通）"><ScrollRegion>
    <p>処理順：センサー座標 → キーピッチごとの5×5補正 → 各MCUのdynamic IIR → 左右統合。マップとIIR設定は左右共通、フィルタの履歴は左右独立です。IC内dynamic IIRは無効で、ここではMCU側のIIRを調整します。</p>
    <p>{[0,1].map(i=><span key={i}>{i?" ／ 右：":"左："}{label(snapshots[i])}</span>)}</p>
    <p role="status">{applying?"変更を反映中…":dirty?"未反映の編集があります。":snapshot?.temporary?"未保存の変更があります。":""} {status}</p>
    {!studioUnlocked&&<p>変更するにはUSB接続してStudioをunlockしてください。</p>}
    <div className="trackpad-settings-grid"><fieldset disabled={(busy&&!applying)||!snapshot||!studioUnlocked||uncertain}><legend>5×5キーピッチ補正</legend>
      {mapControls.map((key,i)=><label key={key}>{controls[i]}<input type="number" min={key==="yCenter"?"-0.5":"-0.9"} max={key==="yCenter"?"0.5":"0.9"} step="0.001" value={Number.isFinite(draft[key])?draft[key]/1000:""} onChange={e=>edit(key,e.target.value===""?NaN:Math.round(+e.target.value*1000))}/></label>)}
      <p>1キーを5×5格子で表し、Xは6区画、Yは4区画で繰り返します。Xは左右対称で、上・中・下の強さを変えられます。Yは上下別の強さと中心ずれを指定します。「上」はセンサーYが小さい側です。</p>
      <p>正の強度は中間位置をキー境界へ、負はキー中心へ寄せます。Y中心ずれの正はYが大きい側へ動かします。すべて0で無補正です。中心ずれ1.0はキーピッチの1/8に相当します。キー境界は連続です。</p>
      {valid&&<MapPreview settings={draft}/>}
    </fieldset>
    <fieldset disabled={(busy&&!applying)||!snapshot||!studioUnlocked||uncertain}><legend>共通 MCU dynamic IIR</legend>
      <label>Bottom Beta（0〜256）<input type="number" min="0" max="256" step="1" value={Number.isFinite(draft.bottomBeta)?draft.bottomBeta:""} onChange={e=>edit("bottomBeta",e.target.value===""?NaN:+e.target.value)}/></label>
      <label>Bottom Speed（pixel/s）<input type="number" min="0" max="999999" step="1" value={Number.isFinite(draft.bottomSpeed)?draft.bottomSpeed:""} onChange={e=>edit("bottomSpeed",e.target.value===""?NaN:+e.target.value)}/></label>
      <label>Top Speed（pixel/s）<input type="number" min="1" max="1000000" step="1" value={Number.isFinite(draft.topSpeed)?draft.topSpeed:""} onChange={e=>edit("topSpeed",e.target.value===""?NaN:+e.target.value)}/></label>
      <p>低速ではBottom Beta、高速では256（無濾波）へ補間します。小さいBetaほど強く平滑化し、0では低速時の座標を保持します。256でIIRを無効にできます。</p>
      <p>速度は補正後のセンサー座標の移動量と実測時間から計算します。pixelはセンサー解像度の単位です。Betaは15ms基準で、取得間隔の変化は時間補正します。</p>
    </fieldset>
    <fieldset disabled={(busy&&!applying)||!snapshot||!studioUnlocked||uncertain}><legend>高速移動後の静止検出</legend>
      <label><input type="checkbox" checked={!!draft.stopEnabled} onChange={e=>edit("stopEnabled",e.target.checked?1:0)}/>静止検出でIIRの残差を打ち切る</label>
      {([
        ["stopFastSpeed","高速移動の判定速度（sensor pixel/s）",1,1000000],
        ["stopArmMs","検出受付時間（ms）",1,2000],
        ["stopRadius","静止・再開判定の半径（sensor pixel）",1,100],
        ["stopQuietMs","静止確認時間（ms）",1,250],
        ["stopSamples","静止確認の最小サンプル数",2,32],
      ] as const).map(([key,title,min,max])=><label key={key}>{title}<input type="number" min={min} max={max} step="1" disabled={!draft.stopEnabled} value={Number.isFinite(draft[key])?draft[key]:""} onChange={e=>edit(key,e.target.value===""?NaN:+e.target.value)}/></label>)}
      <p>最初からゆっくり動かす場合は静止候補に入らず、通常のIIRを維持します。高速判定速度以上で動かした後、速度が下がると静止候補を作ります。「静止とみなす速度」の閾値はありません。</p>
      <p>検出受付時間は、最後の高速移動から候補を開始・作り直せる期限です。候補の基準位置から半径内に、確認時間以上かつ最小サンプル数以上留まると静止と判定します。半径を超えたら、期限内ならその位置で候補を作り直します。期限内に始まった候補は期限後も確認を続けます。</p>
      <p>なだらかに減速して期限を過ぎると、停止を検出しない場合があります。受付時間を延ばすと対象が広がりますが、高速移動後の微調整も対象になりやすくなります。非常にゆっくりした移動も半径内に留まれば静止と判断します。</p>
      <p>半径を大きくするとノイズに強くなる一方、微動を止めやすくなり、再開にも大きな移動が必要です。確認時間・サンプル数を増やすと判定が慎重になります。両方の条件を満たす必要があり、取得間隔によって実際の停止までの時間は変わります。</p>
      <p>停止時の未出力移動量は破棄し、半径を超えた累積変位で再開します。MouseとPTPの各指に適用し、PTPでは指を離すまで位置の差を保持します。Bottom Betaが0または256の場合は発動しません。pixelは画面ではなくセンサー座標の単位です。</p>
    </fieldset></div>
    {!valid&&<p role="alert">補正強度は−0.9〜0.9、中心ずれは−0.5〜0.5、Betaは0〜256、速度は0以上かつBottom &lt; Top ≤ 1,000,000にしてください。静止検出は速度1〜1,000,000、受付時間1〜2,000ms、確認時間1〜250ms、半径1〜100、サンプル数2〜32です。</p>}
    {[0,1].map(i=>{const s=snapshots[i];return s?.driver&&<p key={i}>{i?"右":"左"}の適用値：X={s.driver.settings.coefficient/1000} / {s.driver.settings.xMiddle/1000} / {s.driver.settings.xLower/1000}、Y={s.driver.settings.yUpper/1000} / {s.driver.settings.yLower/1000}、中心ずれ={s.driver.settings.yCenter/1000}、Beta={s.driver.settings.bottomBeta}、Bottom={s.driver.settings.bottomSpeed}、Top={s.driver.settings.topSpeed} pixel/s。静止検出={s.driver.settings.stopEnabled?"有効":"無効"}、高速={s.driver.settings.stopFastSpeed}、受付={s.driver.settings.stopArmMs}ms、半径={s.driver.settings.stopRadius}、確認={s.driver.settings.stopQuietMs}ms / {s.driver.settings.stopSamples}回。解像度 {s.driver.maxX} × {s.driver.maxY}。</p>;})}
    <p>保存値は左右共通で、ホスト別の操作感とは独立しています。既存の共通補正・IIR保存値は引き継ぎ、静止検出には初期値を追加します。設定変更時にだけマップを生成し、通常の補正・IIRは整数演算で各側が実行します。</p>
  </ScrollRegion><TrackpadTraceDialog open={monitoring} callRpc={callRpc} index={index} unlocked={!!studioUnlocked} onClose={()=>setMonitoring(false)}/><div className="panel-actions">
    <button type="button" className="secondary-button" disabled={!canWrite} onClick={()=>setMonitoring(true)}>指の軌跡モニター</button>
    <button type="button" className="primary-button" disabled={!canSave} onClick={()=>void run(2)}>保存</button>
    <button type="button" className="secondary-button" disabled={!canDiscard} onClick={()=>void discard()}>破棄</button>
    <button type="button" className="secondary-button" disabled={!canWrite||monitoring} onClick={()=>void run(4)}>工場値にリセット</button>
    <button type="button" className="secondary-button" disabled={busy||!snapshot} onClick={()=>void run(0)}>反映状態を更新</button>
    <button type="button" className="secondary-button" disabled={busy||!callRpc||dirty||!!snapshot?.temporary} onClick={()=>setRetry(v=>v+1)}>対応を再確認</button>
  </div></section>;
}
