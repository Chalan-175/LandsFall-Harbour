import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { eventMask } from "./gestureOutput";
import { createPlanetInput } from "./planetInput";
import type { PlanetAction, PlanetBindings } from "./planetInput";

type Options = {
  active: boolean;
  target: string;
  fieldRef: RefObject<HTMLElement | null>;
  onAction: (action: PlanetAction) => void;
};
type Prepare = (captured: () => boolean) => Promise<PlanetBindings | null>;
const denied = "ポインターを固定できませんでした。ブラウザの許可を確認して、もう一度試してください。";

export function usePlanetInput({ active, target, fieldRef, onAction }: Options) {
  const [phase, setPhase] = useState<"idle" | "requesting" | "applying" | "running">("idle");
  const [error, setError] = useState("");
  const session = useRef<{ close: () => void } | null>(null);
  const requesting = useRef<AbortController | null>(null);
  const stop = useCallback(() => session.current?.close(), []);
  // A keymap changes as a result of this very transaction. Only a different
  // layer, pad, gesture mode, or route should retire the session.
  useLayoutEffect(() => stop, [active, target, fieldRef, onAction, stop]);

  const start = useCallback((prepare: Prepare) => {
    const field = fieldRef.current;
    if (!active || !field || session.current || document.hidden || !field.isConnected) return;
    if (requesting.current) {
      setError("前のポインター固定の許可を確認してください。応答がなければ試遊画面を開き直してください。");
      return;
    }
    if (typeof field.requestPointerLock !== "function" || document.pointerLockElement) {
      setError(denied);
      return;
    }
    setError("");
    setPhase("requesting");
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const permission = requesting.current = new AbortController();
    const requestOptions = { signal: permission.signal };
    const ownsLock = () => document.pointerLockElement === field;
    const captured = () => !controller.signal.aborted && ownsLock() && document.activeElement === field &&
      !document.hidden && field.isConnected;
    let applying = false;
    let input: ReturnType<typeof createPlanetInput> | null = null;
    const timer = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setError("ポインターの固定を確認できなかったため、試遊を中止しました。応答がなければ試遊画面を開き直してください。");
        close();
      }
    }, 20000);

    function close() {
      if (controller.signal.aborted) return;
      controller.abort();
      session.current = null;
      setPhase("idle");
      if (ownsLock()) document.exitPointerLock();
      if (input) input.release();
      else onAction({ type: "release" }); // Also cancel partially applied bindings.
    }
    function settleRequest() {
      window.clearTimeout(timer);
      permission.abort();
      if (requesting.current === permission) requesting.current = null;
    }
    function fail() {
      settleRequest();
      if (controller.signal.aborted || applying) return;
      setError(denied);
      close();
    }
    function block(event: Event) {
      if (!captured() || !event.isTrusted) return false;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      return true;
    }
    const attachInput = () => {
      // Consume field events while programming, but dispatch absolutely
      // nothing to the scene until the read-back bindings have been verified.
      field.addEventListener("mousemove", event => {
        if (block(event)) input?.move(event.movementX, event.movementY, event.buttons);
      }, options);
      field.addEventListener("mousedown", event => {
        if (block(event)) input?.buttonDown(event.button, eventMask(event));
      }, options);
      field.addEventListener("mouseup", event => {
        if (block(event)) input?.buttonUp(event.button);
      }, options);
      field.addEventListener("wheel", event => {
        if (!block(event)) return;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(1, field.clientHeight) : 1;
        input?.wheel(event.deltaX * unit, event.deltaY * unit, eventMask(event));
      }, { ...options, passive: false });
      for (const type of ["click", "auxclick", "dblclick", "contextmenu", "dragstart"]) {
        field.addEventListener(type, block, options);
      }
      field.addEventListener("keydown", event => {
        // Temporary assignments are letters only. Preserve keyboard navigation.
        if (event.code === "Tab") { close(); return; }
        if (block(event) && !event.isComposing) input?.keyDown(event.code, eventMask(event), event.repeat);
      }, options);
      field.addEventListener("keyup", event => {
        if (block(event)) input?.keyUp(event.code, eventMask(event));
      }, options);
    };

    const granted = () => {
      if (!ownsLock()) return;
      settleRequest();
      if (controller.signal.aborted) {
        // An older browser's grant can arrive after Escape or navigation.
        if (!session.current) document.exitPointerLock();
        return;
      }
      if (applying) return;
      if (!captured()) { close(); return; }
      applying = true;
      document.addEventListener("pointerlockchange", () => { if (!ownsLock()) close(); }, options);
      attachInput();
      setPhase("applying");
      void prepare(captured).then(bindings => {
        if (!captured() || !bindings) { close(); return; }
        input = createPlanetInput(bindings, onAction);
        setPhase("running");
      }).catch(() => {
        if (!controller.signal.aborted) setError("試遊用の割り当てを確認できませんでした。");
        close();
      });
    };

    session.current = { close };
    document.addEventListener("pointerlockchange", granted, requestOptions);
    document.addEventListener("pointerlockerror", fail, requestOptions);
    document.addEventListener("visibilitychange", () => { if (document.hidden) close(); }, options);
    window.addEventListener("blur", close, options);
    window.addEventListener("pagehide", close, options);
    window.addEventListener("hashchange", close, options);
    window.addEventListener("popstate", close, options);
    field.addEventListener("blur", close, options);
    field.addEventListener("keydown", event => {
      if (event.code === "Escape" || event.key === "Escape") close();
    }, options);
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "nearest" });
    try {
      // This must run in the same trusted click as dialog.close(). Modern
      // browsers return a promise; older ones signal only via document events.
      const result = field.requestPointerLock();
      if (result) {
        permission.abort();
        result.then(() => ownsLock() ? granted() : fail(), fail);
      }
    } catch {
      fail();
    }
  }, [active, fieldRef, onAction]);

  return { start, stop, running: phase === "running", pending: phase === "requesting" || phase === "applying",
    applying: phase === "applying", error };
}
