import {SettingsTransitionContext} from "./settingsEdits";
import {useContext,useState} from "react";
import type {StudioRpcCall} from "./studioRpc";
import TrackpadProcessingPanel from "./TrackpadProcessingPanel";
import TrackpadDiagnosticsPanel from "./TrackpadDiagnosticsPanel";
export default function DeveloperPanel({callRpc,studioUnlocked,active}:{callRpc:StudioRpcCall|null;studioUnlocked:boolean|null;active:boolean}) {
  const [tab,setTab]=useState("processing");
  const confirmLeave=useContext(SettingsTransitionContext);
  async function changeTab(next:string) {
    if(next===tab || (confirmLeave && !await confirmLeave()))return;
    setTab(next);
  }
  return <div className="tabbed-workspace" style={{height:"100%"}}><div className="workspace-heading">
    <nav className="workspace-tabs" aria-label="開発者設定の種類"><button type="button" aria-pressed={tab==="processing"} onClick={()=>void changeTab("processing")}>座標補正・IIR</button><button type="button" aria-pressed={tab==="logs"} onClick={()=>void changeTab("logs")}>診断ログ</button></nav></div>
    <div className="tab-content" hidden={tab!=="processing"}><TrackpadProcessingPanel callRpc={callRpc} studioUnlocked={studioUnlocked} active={active&&tab==="processing"}/></div>
    <div className="tab-content" hidden={tab!=="logs"}><TrackpadDiagnosticsPanel callRpc={callRpc}/></div>
  </div>;
}
