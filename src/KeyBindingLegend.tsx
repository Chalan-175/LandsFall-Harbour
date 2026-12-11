export default function KeyBindingLegend({ label }: { label: string }) {
  if (!label.startsWith("● ") || !label.includes("  ▬ ")) return <span className="key-legend-text">{label}</span>;
  const [tap, hold] = label.slice(2).split("  ▬ ");
  return <span className="tap-hold-legend">
    <span><i aria-hidden="true">●</i><span className="sr-only">単押し: </span><span className="key-legend-text">{tap}</span></span>
    <span><i aria-hidden="true">▬</i><span className="sr-only">長押し: </span><span className="key-legend-text">{hold}</span></span>
  </span>;
}
