import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { PlanetAction } from "./planetInput";
import { advancePlanet, applyPlanetAction, createPlanet, restPlanet } from "./planetMotion";
import { createPlanetRenderer } from "./planetRenderer";
import "./planetScene.css";

export type PlanetSceneHandle = {
  dispatch: (action: PlanetAction) => void;
  reset: () => void;
};

// The host owns input capture, focus, status and release. This surface only
// consumes already classified actions and never installs input handlers.
const PlanetScene = forwardRef<PlanetSceneHandle, { active: boolean }>(function PlanetScene({ active }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const zoom = useRef<HTMLSpanElement>(null);
  const controller = useRef<PlanetSceneHandle & { setActive: (active: boolean) => void } | null>(null);

  useImperativeHandle(ref, () => ({
    dispatch: action => controller.current?.dispatch(action),
    reset: () => controller.current?.reset(),
  }), []);

  useLayoutEffect(() => {
    const field = canvas.current!;
    const context = field.getContext("2d", { alpha: false });
    if (!context) return;
    const render = createPlanetRenderer(context);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let planet = createPlanet();
    let playing = false;
    let visible = false;
    let frame = 0;
    let idle = 0;
    let width = 0;
    let height = 0;

    function draw() {
      frame = 0;
      if (!playing || !visible || document.hidden || !width || !height) return;
      const now = performance.now();
      const more = advancePlanet(planet, now, reduced.matches);
      render(planet, now, reduced.matches);
      const readout = planet.scale.toFixed(2) + "×";
      if (zoom.current && zoom.current.textContent !== readout) zoom.current.textContent = readout;
      if (more) schedule();
      // Only the slow wingbeat runs at rest. A live input cancels the wait
      // and resumes full-rate drawing at the very next available frame.
      else if (!reduced.matches) idle = window.setTimeout(schedule, 35);
    }

    function schedule() {
      window.clearTimeout(idle);
      if (!playing || !visible || document.hidden || !width || !height) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else if (!frame) frame = requestAnimationFrame(draw);
    }

    function resize() {
      width = field.clientWidth;
      height = field.clientHeight;
      if (!width || !height) return schedule();
      const density = Math.min(2, window.devicePixelRatio, 1280 / Math.max(width, height));
      const w = Math.round(width * density), h = Math.round(height * density);
      if (field.width !== w) field.width = w;
      if (field.height !== h) field.height = h;
      schedule();
    }

    controller.current = {
      dispatch(action) {
        if (!playing) return;
        applyPlanetAction(planet, action, performance.now(), width, height);
        schedule();
      },
      reset() { planet = createPlanet(); schedule(); },
      setActive(next) {
        playing = next;
        if (!next) restPlanet(planet);
        resize();
      },
    };
    const observer = new ResizeObserver(resize);
    observer.observe(field);
    const viewport = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    viewport.observe(field);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("resize", resize);
    reduced.addEventListener("change", schedule);
    return () => {
      controller.current = null;
      window.clearTimeout(idle);
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("resize", resize);
      reduced.removeEventListener("change", schedule);
    };
  }, []);

  useLayoutEffect(() => controller.current?.setActive(active), [active]);

  return <div className="planet-scene" aria-hidden="true">
    <canvas width="1" height="1" ref={canvas} />
    <svg className="planet-finder" viewBox="-300 -200 600 400">
      <path d="M-295-180v-15h15 M280-195h15v15 M295 180v15h-15 M-280 195h-15v-15" />
      <path d="M-293 0h12 M293 0h-12 M0 193v-10" />
      <path className="planet-graduations" d="M-293-40h5 M-293-20h5 M-293 20h5 M-293 40h5
        M293-40h-5 M293-20h-5 M293 20h-5 M293 40h-5" />
      <path className="planet-reticle" d="M-12-5v-7h7 M5-12h7v7 M12 5v7h-7 M-5 12h-7v-7" />
    </svg>
    <span className="planet-zoom" ref={zoom}>1.00×</span>
  </div>;
});

export default PlanetScene;
