const flavors = ["Hold Preferred", "Tap Preferred", "Balanced", "Tap Unless Interrupted"];

// The unsuffixed Studio names are the original LandsFall hold-preferred bindings.
export function holdTap(name?: string) {
  const match = /^(mod|layer)[ -]?tap(?: \((.+)\))?$/i.exec(name ?? "");
  if (!match) return;
  const rank = match[2] ? flavors.indexOf(match[2]) : 0;
  if (rank < 0) return;
  return { kind: match[1].toLowerCase(), rank, label: flavors[rank] };
}

export function holdTapGroups(ids: number[], names: Record<number, string>) {
  const groups = new Map<string, { id: number; rank: number; label: string }[]>();
  for (const id of ids) {
    const tap = holdTap(names[id]);
    if (!tap) continue;
    const group = groups.get(tap.kind) ?? [];
    group.push({ id, rank: tap.rank, label: tap.label });
    groups.set(tap.kind, group);
  }
  for (const group of groups.values()) group.sort((a, b) => a.rank - b.rank);
  return groups;
}
