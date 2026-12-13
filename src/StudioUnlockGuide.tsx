/** Factory layout from landsfall.keymap and landsfall.dtsi; not a device readback. */
export function HalfLayout({ side, guide = true }: { side: "left" | "right"; guide?: boolean }) {
  const keys: { x: number; y: number; angle?: number; label?: string }[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 6; col++) keys.push({ x: col * 52, y: row * 52 });
  }
  if (side === "left") {
    for (let col = 0; col < 4; col++) keys.push({ x: col * 52, y: 156, label: col === 3 ? "1" : undefined });
    keys.push({ x: 213, y: 162, angle: 12 }, { x: 267, y: 180, angle: 24 }, { x: 317, y: 208, angle: 36, label: "2" });
  } else {
    keys.push({ x: -57, y: 208, angle: -36, label: "2" }, { x: -7, y: 180, angle: -24 }, { x: 47, y: 162, angle: -12 });
    for (let col = 2; col < 6; col++) keys.push({ x: col * 52, y: 156, label: col === 2 ? "1" : undefined });
  }
  return <svg viewBox={side === "left" ? "-5 -5 382 275" : "-65 -5 382 275"} role={guide ? "img" : undefined} aria-hidden={!guide}
    aria-label={guide ? `${side === "left" ? "左側" : "右側"}のキー配置。キー1を押しながらキー2を押します。` : undefined}>
    {keys.map((key, index) => <g key={index} transform={`translate(${key.x} ${key.y}) rotate(${key.angle ?? 0} 24 24)`}>
      <rect width="48" height="48" rx="6" className={guide && key.label ? "unlock-key-highlight" : "unlock-key"} />
      {!guide && <rect x="4" y="3" width="40" height="39" rx="5" className="key-top" />}
      {guide && key.label && <text x="24" y="25" textAnchor="middle" dominantBaseline="central" className="unlock-key-number">{key.label}</text>}
    </g>)}
  </svg>;
}

export default function StudioUnlockGuide() {
  return <>
    <h1 id="unlock-title">Studio のロックを解除</h1>
    <p>キーボードで図の <strong>1 を押したまま 2 を押します</strong>。解除すると設定画面が開きます。</p>
    <div className="unlock-layouts">
      <section><h2>左側 <small>Mac・Windows 用の初期配列</small></h2><HalfLayout side="left" /></section>
      <section><h2>右側 <small>Windows 用の初期配列のみ</small></h2><HalfLayout side="right" /></section>
    </div>
    <p className="unlock-note">図は初期配列です。割り当てを変更した場合は、現在の Studio Unlock キーを押してください。</p>
  </>;
}
