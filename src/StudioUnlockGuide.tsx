/** Factory layout from landsfall.keymap and landsfall.dtsi; not a device readback. */
function HalfLayout({ side }: { side: "left" | "right" }) {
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
  return <svg viewBox={side === "left" ? "-5 -5 382 275" : "-65 -5 382 275"} role="img"
    aria-label={`${side === "left" ? "左側" : "右側"}のキー配置。キー1を押しながらキー2を押します。`}>
    {keys.map((key, index) => <g key={index} transform={`translate(${key.x} ${key.y}) rotate(${key.angle ?? 0} 24 24)`}>
      <rect width="48" height="48" rx="6" className={key.label ? "unlock-key-highlight" : "unlock-key"} />
      {key.label && <text x="24" y="25" textAnchor="middle" dominantBaseline="central" className="unlock-key-number">{key.label}</text>}
    </g>)}
  </svg>;
}

export default function StudioUnlockGuide() {
  return <main className="unlock-gate" aria-labelledby="unlock-title">
    <div className="unlock-gate-content">
      <h1 id="unlock-title">Studio のロックを解除</h1>
      <p>接続を確認しました。Studio_Unlockキーを押してください。デフォルトでは、画像のキー1を押しながら、キー2を押してください。</p>
      <p className="unlock-note">以下は初期キーマップの案内です。キー割り当てを変更している場合は、変更後の割り当てを使用してください。</p>
      <div className="unlock-layouts">
        <section><h2>左側の場合</h2><HalfLayout side="left" /></section>
        <section><h2>右側の場合</h2><HalfLayout side="right" /></section>
      </div>
    </div>
  </main>;
}
