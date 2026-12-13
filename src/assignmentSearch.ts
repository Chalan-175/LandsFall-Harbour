import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import { bindingLabel, describeBinding, matchesKeySearch } from "./keymapPresentation.ts";
import { hasGestureBindings, landsfallPhysicalKeyCount } from "./trackpadGestures.ts";

type Binding = Keymap["layers"][number]["bindings"][number];
export type BindingDraft = { layerId: number; keyPosition: number; binding: Binding };
export type AssignmentMatch = { layerId: number; position: number; label: string };

// Layouts can contain only the hardware keys or include virtual gestures too.
// A missing/mismatched physical layout cannot safely locate an assignment.
export function physicalKeyCount(bindingCount: number, layoutCount: number) {
  const count = hasGestureBindings(bindingCount) ? landsfallPhysicalKeyCount : bindingCount;
  return layoutCount === bindingCount || layoutCount === count ? Math.min(count, landsfallPhysicalKeyCount) : 0;
}

function matchesAssignment(label: string, compact: string, behavior: string, terms: string[]) {
  const parts = label.replace(/^● /, "").split(/  ▬ | · | \+ /);
  const expanded = describeBinding(label);
  return terms.every(term => {
    // "A" should locate A and Shift+A, not Alt, Space or every Layer Tap.
    // F1 likewise must not pick up F10–F19.
    if (/^(?:[a-z0-9]|f\d+)$/i.test(term)) {
      return parts.some(part => part.toLowerCase() === term || part.toLowerCase() === "kp " + term);
    }
    return [label, compact, expanded, behavior, ...parts].some(value => matchesKeySearch(value, term));
  });
}

export function findAssignments(
  query: string, layers: Keymap["layers"], layoutCount: number,
  details: Record<number, GetBehaviorDetailsResponse>, drafts: BindingDraft[],
) {
  // Preserve side-specific modifiers as one term. A lone L/R is a letter key.
  const terms = query.normalize("NFKC").trim().toLowerCase()
    .replace(/\b([lr])\s+(ctrl|shift|alt|gui)\b/g, "$1$2")
    .split(/\s+|\+(?=\S)/).filter(Boolean);
  const matches: AssignmentMatch[] = [];
  let skipped = 0;
  if (!terms.length) return { matches, skipped };
  const edits = new Map(drafts.map(edit => [edit.layerId + ":" + edit.keyPosition, edit.binding]));
  for (const layer of layers) {
    const count = physicalKeyCount(layer.bindings.length, layoutCount);
    if (!count) { skipped++; continue; }
    for (let position = 0; position < count; position++) {
      const binding = edits.get(layer.id + ":" + position) ?? layer.bindings[position];
      const detail = details[binding.behaviorId];
      const label = bindingLabel(binding, detail, layers);
      const compact = bindingLabel(binding, detail, layers, true);
      if (matchesAssignment(label, compact, detail?.displayName ?? "", terms)) {
        matches.push({ layerId: layer.id, position, label: describeBinding(label) });
      }
    }
  }
  return { matches, skipped };
}
