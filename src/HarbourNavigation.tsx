import { useState, useSyncExternalStore } from "react";
import { BrandLockup } from "./ConnectionGate";
import HarbourIcon from "./HarbourIcon";
import MaterialIcon from "./MaterialIcon";
import WorkspaceTabs from "./WorkspaceTabs";
import SettingsSearch from "./SettingsSearch";
import { destinationFor, destinations, navigationGroups } from "./navigation";
import type { HarbourRoute } from "./navigation";
import type { createSettingsRegistry } from "./settingsEdits";
import type { PeripheralConnection } from "./trackpadActivationProtocol";

type Props = {
  route: HarbourRoute;
  navigate: (next: HarbourRoute) => void;
  narrow: boolean;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  deviceName: string;
  peripheral: PeripheralConnection;
  busy: boolean;
  trialRunning: boolean;
  disconnect: () => void;
  registry: ReturnType<typeof createSettingsRegistry>;
  gestureDirty: boolean;
  atiError: boolean;
};

function peripheralLabel(connection: PeripheralConnection) {
  switch (connection.status) {
    case "connected": return "左右接続済み";
    case "disconnected": return connection.sideMask === 1 ? "左側が未接続" : "右側が未接続";
    case "checking": return "左右を確認中";
    case "unsupported": return "左右の状態は取得不可";
    case "unavailable": return "左右の状態不明";
  }
}

export default function HarbourNavigation({ route, navigate, narrow, menuOpen, setMenuOpen, deviceName, peripheral,
  busy, trialRunning, disconnect, registry, gestureDirty, atiError }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const rail = !narrow && collapsed;
  const current = destinationFor(route);
  const warning = "トラックパッドセンサーエラーあり";
  useSyncExternalStore(registry.subscribe, registry.snapshot);
  const dirty = new Set<HarbourRoute>();
  for (const item of destinations) {
    // Gesture bindings share the keymap's save operation, but a physical-only
    // edit must not mark the gesture page as changed.
    if (item.route === "#/trackpad/gestures" ? gestureDirty
      : item.edits.some(id => registry.edits.get(id)?.dirty)) dirty.add(item.route);
  }
  return <>
    <button type="button" className="menu-toggle chrome-button" aria-label="ナビゲーションを開閉"
      aria-expanded={narrow ? menuOpen : !rail} aria-controls="app-navigation"
      title={narrow ? menuOpen ? "メニューを閉じる" : "メニューを開く" : rail ? "メニューを広げる" : "メニューを折りたたむ"}
      onClick={() => narrow ? setMenuOpen(!menuOpen) : setCollapsed(!collapsed)}>
      {narrow ? <MaterialIcon name={menuOpen ? "close" : "menu"} /> : <HarbourIcon name="sidebar" />}
      {narrow && !menuOpen && atiError && <span className="ati-menu-badge" role="img" aria-label={warning}><MaterialIcon name="warning" /></span>}
    </button>
    {menuOpen && <div className="nav-backdrop" aria-hidden="true" onClick={() => setMenuOpen(false)} />}
    <nav id="app-navigation" aria-label="主な機能"
      className={`app-navigation${rail ? " nav-rail" : ""}${menuOpen ? " menu-open" : ""}`}>
      <a className="sidebar-brand" href="#/keymap" aria-label="LandsFall Harbour キーボード"
        onClick={event => { event.preventDefault(); navigate("#/keymap"); }}><BrandLockup /></a>
      <div className="navigation-links">
        {navigationGroups.map(group => <div className="nav-group" key={group} role="group" aria-label={group}>
          <p className="nav-group-label" aria-hidden="true">{group}</p>
          {destinations.filter(item => item.group === group).map(item =>
            <a key={item.route} href={item.route} title={rail ? item.group + " · " + item.label : item.description}
              aria-current={route === item.route ? "page" : undefined}
              onClick={event => { event.preventDefault(); navigate(item.route); }}>
              <HarbourIcon name={item.route} />
              <span className="nav-label">{item.label}</span>
              {dirty.has(item.route) && <span className="nav-pending" role="img" aria-label="未保存の変更あり" title="未保存の変更あり" />}
              {atiError && item.route === "#/setup/trackpad" && <span className="nav-warning" role="img" aria-label={warning}><MaterialIcon name="warning" /></span>}
            </a>)}
        </div>)}
      </div>
      <div className="sidebar-device">
        <span title={deviceName}>{deviceName}</span>
        <small>USB 接続中 · {peripheralLabel(peripheral)}</small>
      </div>
    </nav>
    <header className="workspace-toolbar" inert={menuOpen}>
      <h1 className="workspace-title" tabIndex={-1}>
        <span>{current.group}</span>{current.label}
      </h1>
      <SettingsSearch route={route} navigate={navigate} dirty={dirty} trialRunning={trialRunning} busy={busy || menuOpen} />
      <div className="device-status" role="status" aria-atomic="true">
        <strong title={deviceName}>{deviceName}</strong>
        <span className={peripheral.status === "disconnected" ? "device-warning" : undefined}>
          USB 接続中 · {peripheralLabel(peripheral)}
        </span>
      </div>
      <button className="exit-settings chrome-button" type="button" aria-label="接続を解除して設定を終了する" title="USB 接続を解除して設定を終了"
        disabled={busy || menuOpen} onClick={disconnect}>
        <HarbourIcon name="disconnect" /><span>接続を解除</span>
      </button>
      {narrow && current.route !== "#/diagnostics" && <WorkspaceTabs label={current.group + "の種類"} route={route} navigate={navigate}
        tabs={destinations.filter(item => item.group === current.group).map(item => ({
          route: item.route, label: item.label, unsaved: dirty.has(item.route),
          warning: atiError && item.route === "#/setup/trackpad" ? warning : undefined,
        }))} />}
    </header>
  </>;
}
