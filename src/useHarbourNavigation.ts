import { useEffect, useRef, useState } from "react";
import { createNavigationGate, parseRoute } from "./navigation";
import type { HarbourRoute } from "./navigation";

export function useHarbourNavigation(beforeNavigate: () => Promise<void | boolean>, visible: boolean) {
  const [route, setRoute] = useState<HarbourRoute>(() => parseRoute(window.location.hash));
  const [menuOpen, setMenuOpen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  const menuWasOpen = useRef(false);
  const previousRoute = useRef(route);
  const [navigating, setNavigating] = useState(false);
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
    const query = window.matchMedia("(max-width: 760px)");
    const onChange = () => {
      setNarrow(query.matches);
      if (!query.matches) setMenuOpen(false);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!visible) { setMenuOpen(false); return; }
    const dismissed = menuWasOpen.current && !menuOpen && previousRoute.current === route;
    menuWasOpen.current = menuOpen;
    previousRoute.current = route;
    if (menuOpen) {
      document.querySelector<HTMLElement>('#app-navigation [aria-current="page"]')?.focus();
      const close = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !document.querySelector("dialog[open]")) setMenuOpen(false);
      };
      window.addEventListener("keydown", close);
      return () => window.removeEventListener("keydown", close);
    }
    if (dismissed) {
      document.querySelector<HTMLButtonElement>(".menu-toggle")?.focus();
      return;
    }
    document.querySelector<HTMLElement>(".workspace-title")?.focus({ preventScroll: true });
    document.querySelector<HTMLElement>('#app-navigation [aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [route, menuOpen, visible]);
  useEffect(() => {
    if (visible && narrow && !menuOpen) {
      document.querySelector('.workspace-toolbar [aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [route, visible, narrow, menuOpen]);
  return { route, narrow, menuOpen, setMenuOpen, navigating, navigate };
}
