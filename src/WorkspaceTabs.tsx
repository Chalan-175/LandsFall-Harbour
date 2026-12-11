import MaterialIcon from "./MaterialIcon";
import type { HarbourRoute } from "./navigation";

type Tab = { route: HarbourRoute; label: string; warning?: string; unsaved?: boolean };

type Props = {
  label: string;
  tabs: readonly Tab[];
  route: HarbourRoute;
  navigate: (route: HarbourRoute) => void;
};

/** Shared route-based workspace navigation. */
export default function WorkspaceTabs({ label, tabs, route, navigate }: Props) {
  return <div className="workspace-heading">
    <nav className="workspace-tabs" aria-label={label}>
      {tabs.map((tab) => <a key={tab.route} href={tab.route}
        aria-current={route === tab.route ? "page" : undefined}
        onClick={(event) => { event.preventDefault(); navigate(tab.route); }}>{tab.label}
        {tab.unsaved && <span className="workspace-tab-unsaved" role="img" aria-label="未保存の変更あり" title="未保存の変更あり"><MaterialIcon name="circle" /></span>}
        {tab.warning && <span className="workspace-tab-warning" role="img" aria-label={tab.warning}><MaterialIcon name="warning" /></span>}</a>)}
    </nav>
  </div>;
}
