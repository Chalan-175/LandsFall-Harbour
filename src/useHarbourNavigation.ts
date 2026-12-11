import { useEffect, useRef, useState } from "react";
import { createNavigationGate, parseRoute } from "./navigation";
import type { HarbourRoute } from "./navigation";

export function useHarbourNavigation(beforeNavigate: () => Promise<void | boolean>) {
  const [route, setRoute] = useState<HarbourRoute>(() => parseRoute(window.location.hash));
  const [menuOpen, setMenuOpen] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const workspace = useRef<HTMLElement>(null);
  const before = useRef(beforeNavigate);
  before.current = beforeNavigate;
  const historyIndex = useRef<number>(window.history.state?.harbourIndex ?? 0);
  const gate = useRef<ReturnType<typeof createNavigationGate> | null>(null);
  if (!gate.current) gate.current = createNavigationGate(() => before.current(), (next, canceled) => {
    const entryIndex = window.history.state?.harbourIndex;
    if (canceled) {
      if (window.location.hash !== next) {
        const offset = typeof entryIndex === "number" ? historyIndex.current - entryIndex : 0;
        if (offset) window.history.go(offset);
        else window.history.replaceState({ ...window.history.state, harbourIndex: historyIndex.current }, "", next);
      }
      return;
    }
    if (window.location.hash !== next) {
      historyIndex.current++;
      window.history.pushState({ harbourIndex: historyIndex.current }, "", next);
    } else {
      historyIndex.current = typeof entryIndex === "number" ? entryIndex : historyIndex.current + 1;
      window.history.replaceState({ ...window.history.state, harbourIndex: historyIndex.current }, "", next);
    }
    setRoute(next);
    setMenuOpen(false);
  }, parseRoute(window.location.hash));
  const navigate = (next: HarbourRoute) => {
    setNavigating(true);
    void gate.current!.request(next).finally(() => setNavigating(false));
  };
  useEffect(() => {
    const onHashChange = () => navigate(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    window.history.replaceState({ ...window.history.state, harbourIndex: historyIndex.current }, "", parseRoute(window.location.hash));
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 760px)");
    const onChange = () => { if (!narrow.matches) setMenuOpen(false); };
    narrow.addEventListener("change", onChange);
    return () => narrow.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (menuOpen) return;
    const screen = workspace.current?.querySelector(".screen:not([hidden])");
    const tab = screen?.querySelector<HTMLElement>('.workspace-tabs [aria-current="page"], .workspace-tabs [aria-pressed="true"]');
    if (tab) tab.focus();
    else {
      const heading = screen?.querySelector<HTMLElement>("h2");
      if (heading) { heading.tabIndex = -1; heading.focus(); }
    }
  }, [route, menuOpen]);
  return { route, menuOpen, setMenuOpen, navigating, workspace, navigate };
}
