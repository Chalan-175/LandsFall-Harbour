import ScrollRegion from "./ScrollRegion";
import { useRef, useState } from "react";

const targetPositions = [
  { left: "12%", top: "20%" },
  { left: "70%", top: "16%" },
  { left: "60%", top: "68%" },
  { left: "17%", top: "72%" },
];

export default function PointerPlayground() {
  const [targetIndex, setTargetIndex] = useState(0);
  const [done, setDone] = useState({ click: false, right: false, drag: false, scroll: false });
  const [dragging, setDragging] = useState(false);
  const [overDrop, setOverDrop] = useState(false);
  const [tokenPosition, setTokenPosition] = useState<{ x: number; y: number } | null>(null);
  const dragField = useRef<HTMLDivElement>(null);
  const dropZone = useRef<HTMLDivElement>(null);
  const scrollStart = useRef<number | null>(null);
  const scrollMin = useRef(0);
  const scrollMax = useRef(0);

  const moveTarget = () => {
    const next = targetIndex + 1;
    setTargetIndex(next % targetPositions.length);
    if (next >= targetPositions.length) setDone((previous) => ({ ...previous, click: true }));
  };

  const reset = () => {
    setTargetIndex(0);
    setDone({ click: false, right: false, drag: false, scroll: false });
    setDragging(false);
    setOverDrop(false);
    setTokenPosition(null);
    scrollStart.current = null;
    scrollMin.current = 0;
    scrollMax.current = 0;
  };

  return (
    <section id="pointer-playground" className="panel playground-panel" aria-label="ポインタ試遊エリア">
      <ScrollRegion>
      <button className="secondary-button" type="button" onClick={reset}>最初から試す</button>
      <p className="keymap-help">LandsFallのトラックパッドでも、普通のマウスでも試せます。同じ課題を繰り返して操作感を比べてください。エリア外では通常どおりPCを操作できます。</p>
      <div className="playground-grid">
        <div className="playground-task">
          <h3>移動と左クリック {done.click && <span aria-label="完了">✓</span>}</h3>
          <p>青い的を順に4回クリックします。</p>
          <div className="target-field">
            <button type="button" className="target-button" style={targetPositions[targetIndex]}
              onClick={moveTarget} aria-label={`的 ${targetIndex + 1} / 4`} />
          </div>
        </div>
        <div className="playground-task">
          <h3>右クリック {done.right && <span aria-label="完了">✓</span>}</h3>
          <p>枠内を右クリックして、試遊メニューを開きます。</p>
          <div className="right-click-field" onContextMenu={(event) => { event.preventDefault(); setDone((previous) => ({ ...previous, right: true })); }}>
            {done.right ? "試遊メニュー：右クリックを確認しました" : "ここで右クリック"}
          </div>
        </div>
        <div className="playground-task">
          <h3>ドラッグ {done.drag && <span aria-label="完了">✓</span>}</h3>
          <p>丸を押したまま、右の枠へ運びます。</p>
          <div className="drag-field" ref={dragField}
            onPointerMove={(event) => {
              if (!dragging || !dragField.current || !dropZone.current) return;
              const field = dragField.current.getBoundingClientRect();
              const drop = dropZone.current.getBoundingClientRect();
              setTokenPosition({ x: event.clientX - field.left, y: event.clientY - field.top });
              setOverDrop(event.clientX >= drop.left && event.clientX <= drop.right &&
                event.clientY >= drop.top && event.clientY <= drop.bottom);
            }}
            onPointerUp={(event) => {
              const drop = dropZone.current?.getBoundingClientRect();
              const inside = !!drop && event.clientX >= drop.left && event.clientX <= drop.right &&
                event.clientY >= drop.top && event.clientY <= drop.bottom;
              if (dragging && inside) {
                setDone((previous) => ({ ...previous, drag: true }));
              }
              setDragging(false);
              setOverDrop(false);
              setTokenPosition(null);
            }}>
            <button type="button" className="drag-token" style={tokenPosition ? {
              left: tokenPosition.x, top: tokenPosition.y, transform: "translate(-50%, -50%)",
            } : undefined} onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragging(true);
            }} onLostPointerCapture={() => { setDragging(false); setOverDrop(false); }}
              aria-label="ドラッグする丸">●</button>
            <div ref={dropZone} className={`drop-zone ${overDrop ? "drop-zone-active" : ""}`}>ここへ</div>
          </div>
        </div>
        <div className="playground-task">
          <h3>上下スクロール {done.scroll && <span aria-label="完了">✓</span>}</h3>
          <p>枠内を下へ、次に上へスクロールします。</p>
          <div className="scroll-field" onScroll={(event) => {
            const top = event.currentTarget.scrollTop;
            if (scrollStart.current === null) scrollStart.current = top;
            scrollMax.current = Math.max(scrollMax.current, top);
            scrollMin.current = Math.min(scrollMin.current, top);
            if (scrollMax.current - scrollMin.current > 100 && scrollMax.current - top > 80) {
              setDone((previous) => ({ ...previous, scroll: true }));
            }
          }}>
            {Array.from({ length: 12 }, (_, index) => <div key={index}>スクロール項目 {index + 1}</div>)}
          </div>
        </div>
      </div>
      </ScrollRegion>
    </section>
  );
}
