export const harbourRoutes = [
  "#/keymap", "#/keyboard/default-layer", "#/trackpad/feel", "#/trackpad/activation", "#/trackpad/gestures", "#/trackpad/playground", "#/setup/keys", "#/setup/trackpad",
  "#/diagnostics",
] as const;
export type HarbourRoute = typeof harbourRoutes[number];

export function parseRoute(hash: string): HarbourRoute {
  if (hash === "#/keyboard") return "#/keymap";
  if(hash==="#/key-trial" || hash==="#/setup")return "#/setup/keys";
  if(hash==="#/pointer-playground")return "#/trackpad/playground";
  if(hash==="#/trackpad/calibration")return "#/diagnostics";
  return harbourRoutes.find((route) => route === hash) ?? "#/keymap";
}

// One transition owns the gate until cleanup finishes. Repeated clicks and
// history events share its promise, so the first requested destination wins.
export function createNavigationGate(
  beforeNavigate: () => Promise<void | boolean>,
  commit: (route: HarbourRoute, canceled?: boolean) => void,
  initialRoute: HarbourRoute = "#/keymap",
) {
  let current = initialRoute;
  let pending: Promise<void> | null = null;
  return {
    request(next: HarbourRoute): Promise<void> {
      if (pending) return pending;
      if (next === current) { commit(current); return Promise.resolve(); }
      pending = Promise.resolve().then(beforeNavigate).then(allowed => {
        if (allowed === false) { commit(current, true); return; }
        current = next;
        commit(next);
      }).finally(() => { pending = null; });
      return pending;
    },
  };
}

export async function finishTrialBeforeNavigation(trial: {
  isOperating: () => boolean;
  waitForIdle: () => Promise<void>;
  isActive: () => boolean;
  stop: () => Promise<void>;
  waitForClose: () => Promise<void>;
}): Promise<void> {
  while (trial.isOperating()) await trial.waitForIdle();
  if (trial.isActive()) await trial.stop();
  await trial.waitForClose();
}
