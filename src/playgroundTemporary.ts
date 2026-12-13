import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { StudioRpcCall } from "./studioRpc";
import { planPlayground, sameBinding, sameKeymap, sameLayout } from "./playgroundBindings";
import type { PlaygroundDetails, PlaygroundPlan } from "./playgroundBindings";
import { PlaygroundRecovery, restartAdvice } from "./playgroundRecovery";
import { trialRpc } from "./playgroundRpc";
import type { TrialSource } from "./playgroundRpc";

export type PlaygroundTemporary = {
  phase: "idle" | "saving" | "preparing" | "ready" | "restoring" | "blocked";
  message: string;
  reason: string | null;
  needsSave: boolean;
  save: () => Promise<boolean>;
  prepare: (layerId: number, side: 1 | 2, captured: () => boolean) => Promise<Keymap["layers"][number] | null>;
  restore: () => Promise<boolean>;
};

export type TrialStatus = Pick<PlaygroundTemporary, "phase" | "message">;
export const inactiveTrial: TrialStatus = { phase: "idle", message: "" };
type PendingTrial = {
  baseline: Keymap; expected: Keymap; source: TrialSource; plan: PlaygroundPlan;
  hostIndex: number; revision: string; attempted: number;
  confirmed?: Keymap["layers"][number];
};
const conflict = "キーマップが変更されました。接続し直して内容を確認してください。";
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const message = (cause: unknown) => cause instanceof Error ? cause.message : "試遊の状態を確認できません。";

// One instance per serial connection. RPCs are serialized by Studio; checks at
// actual send time also prevent canceled writes from draining out of its queue.
export class TemporaryPlayground {
  readonly recovery = new PlaygroundRecovery();
  private device: ReturnType<typeof trialRpc>;
  private status = inactiveTrial;
  private current?: PendingTrial;
  private task?: Promise<boolean>;
  private canceled = false;
  private interrupted = false;
  private closed = false;
  private timer?: number;
  private captured?: () => boolean;
  private pressed = new Set<string>();
  private lastKey = 0;
  private onState: (status: TrialStatus) => void;
  private onMap: (map: Keymap, dirty: boolean) => void;
  private call: StudioRpcCall;

  constructor(call: StudioRpcCall, serial: Uint8Array, onState: (status: TrialStatus) => void,
    onMap: (map: Keymap, dirty: boolean) => void) {
    this.call = call;
    this.device = trialRpc(call, serial);
    this.onState = onState;
    this.onMap = onMap;
  }

  get writable() { return !this.closed && this.status.phase === "idle" && !this.recovery.blocked; }
  get active() { return !this.closed && this.status.phase !== "idle" && this.status.phase !== "blocked"; }
  private update(phase: TrialStatus["phase"], text: string) {
    if (!this.closed) this.onState(this.status = { phase, message: text });
  }

  async onLoad(map: Keymap, dirty: boolean | undefined) {
    if (!this.recovery.blocked) return;
    const ok = await this.recovery.verifyRecovery(map, dirty).catch(() => false);
    if (ok) this.update("idle", "再接続後、試遊前の保存済みキーマップとの一致を確認しました。");
    else this.update("blocked", this.recovery.reason ?? restartAdvice);
  }

  private check = () => {
    if (this.closed || this.interrupted) throw new Error("試遊中に接続状態が変わりました。");
    if (this.canceled || document.hidden || (this.captured && !this.captured())) throw new Error("試遊の準備を中止しました。");
  };

  save(map: Keymap) {
    if (!this.writable || this.current) return Promise.resolve(false);
    this.canceled = this.interrupted = false;
    this.update("saving", "現在のキーマップを保存しています…");
    this.task = this.saveBeforeTrial(map);
    return this.task;
  }

  private async saveBeforeTrial(map: Keymap) {
    try {
      await this.device.identity();
      if (!sameKeymap(map, await this.device.read()) || !await this.device.dirty()) throw new Error(conflict);
      const response = await this.call({ keymap: { saveChanges: true } }, 8000, "試遊前のキーマップ保存", this.check);
      if (!response.keymap?.saveChanges?.ok) throw new Error("保存できませんでした。キーマップを確認してください。");
      const saved = await this.device.read();
      if (await this.device.dirty() || !sameKeymap(map, saved)) throw new Error("保存結果を確認できません。接続し直してください。");
      if (this.closed) return false;
      this.onMap(saved, false);
      this.update("idle", "キーマップを保存しました。試遊用の割り当てはまだ変更していません。");
      return true;
    } catch (cause) {
      this.update("idle", message(cause));
      return false;
    }
  }

  async prepare(map: Keymap, details: PlaygroundDetails, layerId: number, source: TrialSource, captured: () => boolean) {
    if (!captured() || !this.writable || this.recovery.reason || !source.policy.layerIds.includes(layerId)) return null;
    this.captured = captured;
    this.canceled = this.interrupted = false;
    this.update("preparing", "出力先と保存状態を確認しています…");
    this.task = this.apply(map, details, layerId, source);
    // Use only the actual verified readback; React may not have rendered
    // the updated keymap by the time the write promise resolves.
    return await this.task && captured() ? this.current?.confirmed ?? null : null;
  }

  private async apply(map: Keymap, details: PlaygroundDetails, layerId: number, source: TrialSource) {
    try {
      const plan = planPlayground(map, layerId, details, source.gestures);
      const host = await this.device.inspect(source);
      const baseline = await this.device.read();
      if (!sameKeymap(map, baseline) || await this.device.dirty()) throw new Error(conflict);
      this.check();
      await this.recovery.mark(baseline);
      const trial: PendingTrial = this.current = { baseline, expected: structuredClone(baseline), source, plan, ...host, attempted: 0 };
      this.check();
      const layer = trial.expected.layers.find(item => item.id === layerId)!;
      window.addEventListener("keydown", this.observeLetter, true);
      window.addEventListener("keyup", this.observeLetter, true);
      await wait(220);
      this.check();
      let actual = await this.device.read();
      if (await this.device.dirty()) throw new Error(conflict);
      for (const [index, change] of plan.changes.entries()) {
        this.check();
        if (await this.device.host(host.hostIndex) !== host.revision) throw new Error("出力先が変わりました。");
        this.check();
        this.update("preparing", `英字を一時適用しています（${index + 1} / ${plan.changes.length}）…`);
        if (!sameKeymap(actual, trial.expected)) throw new Error(conflict);
        await this.device.set(layerId, change.position, change.letter, () => {
          this.check();
          this.recovery.check();
          if (this.pressed.size || Date.now() - this.lastKey < 150) throw new Error("キーとパッドから指を離してください。");
          trial.attempted = index + 1; // the write may reach the MCU even if its response is lost
        });
        layer.bindings[change.position] = change.letter;
        actual = await this.device.read();
      }
      const finalHost = await this.device.inspect(source);
      if (finalHost.hostIndex !== host.hostIndex || finalHost.revision !== host.revision) throw new Error("出力先が変わりました。");
      if (!sameKeymap(actual, trial.expected) || !await this.device.dirty()) throw new Error(conflict);
      this.check();
      trial.confirmed = actual.layers.find(layer => layer.id === layerId);
      this.onMap(actual, true);
      this.update("ready", "");
      this.watch(trial);
      return true;
    } catch (cause) {
      if (this.current && !this.closed) await this.undo(message(cause));
      else {
        this.stopWatching();
        this.update(this.recovery.blocked ? "blocked" : "idle", message(cause));
      }
      return false;
    }
  }

  private watch(trial: PendingTrial) {
    this.timer = window.setTimeout(async () => {
      if (this.current !== trial || this.status.phase !== "ready") return;
      try {
        if (!this.captured?.()) throw new Error("ポインターの固定を解除しました。");
        this.recovery.check();
        if (await this.device.host(trial.hostIndex) !== trial.revision) throw new Error("出力先が変わりました。");
        if (this.status.phase !== "ready") return;
        if (!await this.device.dirty() || !sameKeymap(await this.device.read(), trial.expected)) throw new Error(conflict);
        if (this.current === trial && this.status.phase === "ready") this.watch(trial);
      } catch (cause) {
        if (this.current === trial && this.status.phase === "ready") void this.restore(message(cause));
      }
    }, 1000);
  }

  // Track only the trial letters, not text, device identity or event history.
  // ZMK resolves the binding again on release. Never rewrite a held slot.
  private observeLetter = (event: KeyboardEvent) => {
    if (!event.isTrusted || !this.current || !/^Key[A-Z]$/.test(event.code)) return;
    const usage = 0x70004 + event.code.charCodeAt(3) - 65;
    if (!this.current.plan.changes.some(change => change.letter.param1 === usage)) return;
    if (event.type === "keydown") this.pressed.add(event.code);
    else this.pressed.delete(event.code);
    this.lastKey = Date.now();
  };

  private stopWatching() {
    window.clearTimeout(this.timer);
    this.captured = undefined;
    window.removeEventListener("keydown", this.observeLetter, true);
    window.removeEventListener("keyup", this.observeLetter, true);
    this.pressed.clear();
  }

  async restore(reason = "") {
    if (!this.active) return true;
    this.canceled = true;
    if (this.status.phase === "ready") this.task = this.undo(reason);
    await this.task;
    return !this.closed && this.status.phase === "idle";
  }

  private async undo(reason: string) {
    const trial = this.current!;
    const { baseline, plan } = trial;
    this.update("restoring", "キーとパッドから指を離してください。割り当てを戻しています…");
    window.clearTimeout(this.timer);
    try {
      if (!trial.attempted) {
        this.recovery.clear();
        this.current = undefined;
        this.update("idle", reason);
        return true;
      }
      const check = () => {
        this.recovery.check();
        if (this.closed || this.interrupted || this.pressed.size || Date.now() - this.lastKey < 150) {
          throw new Error("安全にキーを戻せる状態を確認できません。");
        }
      };
      const deadline = Date.now() + 1800;
      await wait(220);
      while (this.pressed.size && Date.now() < deadline) await wait(50);
      if (this.lastKey) await wait(160);
      check();
      await this.device.identity();
      await this.device.checkLayout(trial.source.layouts);
      let actual = await this.device.read();
      if (!sameKeymap(actual, baseline) && !await this.device.dirty()) throw new Error("試遊中に保存状態が変わりました。");
      for (const change of plan.changes.slice(0, trial.attempted).reverse()) {
        check();
        if (!sameLayout(baseline, actual)) throw new Error(conflict);
        const live = actual.layers.find(layer => layer.id === plan.layerId)!.bindings[change.position];
        // Someone else's edit must never be overwritten. Restore only values
        // that this transaction actually sent and that still match exactly.
        if (!sameBinding(live, change.letter)) continue;
        await this.device.set(plan.layerId, change.position, change.original, check);
        actual = await this.device.read();
      }
      const dirty = await this.device.dirty();
      check();
      if (!sameKeymap(baseline, actual)) throw new Error(conflict);
      this.recovery.clear();
      this.current = undefined;
      this.onMap(actual, dirty);
      this.update("idle", reason + " 元の割り当てを確認しました。" +
        (dirty ? "本体の未保存マークは残りますが、試遊用の変更はありません。" : ""));
      return true;
    } catch (cause) {
      this.update("blocked", message(cause) + " " + restartAdvice);
      return false;
    } finally {
      this.stopWatching();
    }
  }

  interrupt() {
    if (!this.active) return;
    this.interrupted = true;
    void this.restore();
  }

  close() {
    if (this.current) this.update("blocked", restartAdvice);
    else if (this.active) this.update("idle", "");
    this.closed = true;
    this.stopWatching();
    this.recovery.close();
  }
}
