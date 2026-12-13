import { equalTrackpadSettings } from "./trackpadSettingsProtocol.ts";
import type { TrackpadSettings, TrackpadSnapshot } from "./trackpadSettingsProtocol.ts";

// A poll or failed operation is allowed to refresh runtime indicators, but it
// must not silently move the baseline that decides whether a draft is dirty.
export function hasFeelConflict(baseline: TrackpadSnapshot, incoming: TrackpadSnapshot) {
  return baseline.revision !== incoming.revision || !equalTrackpadSettings(baseline.applied, incoming.applied);
}

// A manual read is never consent to send a draft. Compare it to the last
// accepted baseline, not to a newer revision noticed by background polling.
export function reconcileFeelDraft(draft: TrackpadSettings, baseline: TrackpadSettings, incoming: TrackpadSettings) {
  const review = !equalTrackpadSettings(draft, baseline) && !equalTrackpadSettings(draft, incoming);
  return { draft: review ? draft : incoming, review };
}
