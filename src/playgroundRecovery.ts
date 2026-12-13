import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";

export const restartAdvice =
  "試遊用の割り当てが残っている可能性があります。保存せず、キーボードの電源を入れ直してから再接続してください。";
const unavailable = "このブラウザで復旧情報を保護できません。サイトのデータ保存設定を確認してください。";
const memory = new Map<string, string>();

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

// Only a device-specific key and the fingerprint of a known-clean keymap are
// persisted. A later connection may verify recovery, never replay old writes.
export class PlaygroundRecovery {
  reason: string | null = "機器を確認しています。";
  blocked = false;
  private key = "";
  private release?: () => void;
  private closed = false;

  async open(serial: Uint8Array) {
    if (!serial?.length || !serial.some(byte => byte !== 0)) {
      this.reason = "機器を識別できないため、一時割り当ては使えません。";
      return;
    }
    try {
      this.key = "landsfall.harbour.playground.v1." + await digest("Harbour trial:" + Array.from(serial).join(":"));
      if (this.closed) return;
      this.blocked = !!this.marker();
      if (!navigator.locks) { this.reason = unavailable; return; }
      // Keep the same keyboard from being edited via a second Harbour tab.
      await new Promise<void>((resolve, reject) => {
        void navigator.locks.request(this.key, { ifAvailable: true }, lock => {
          if (this.closed || !lock) {
            this.blocked = true;
            this.reason = "別のタブがこのキーボードを使用中です。そちらで接続を解除してから再接続してください。";
            resolve();
            return;
          }
          return new Promise<void>(release => {
            this.release = release;
            this.blocked = !!this.marker();
            this.reason = this.blocked ? restartAdvice : null;
            resolve();
          });
        }).catch(reject);
      });
    } catch {
      this.reason = unavailable;
      this.blocked ||= memory.has(this.key);
    }
  }

  private marker() {
    return localStorage.getItem(this.key) ?? memory.get(this.key);
  }

  async verifyRecovery(map: Keymap, dirty: boolean | undefined) {
    if (!this.blocked || !this.release || this.closed || dirty !== false) return false;
    const hash = await digest(JSON.stringify(map));
    if (this.closed || hash !== this.marker()) return false;
    this.clear();
    return true;
  }

  async mark(map: Keymap) {
    if (this.reason || this.closed || !this.release) throw new Error(this.reason ?? unavailable);
    const hash = await digest(JSON.stringify(map));
    if (this.closed) throw new Error("接続が切れました。");
    try {
      if (this.marker()) { this.blocked = true; throw new Error(); }
      localStorage.setItem(this.key, hash);
      memory.set(this.key, hash);
      this.check();
    } catch {
      this.blocked ||= memory.has(this.key);
      throw new Error(this.blocked ? restartAdvice : unavailable);
    }
  }

  check() {
    const original = memory.get(this.key);
    if (this.closed || !this.release || !original || localStorage.getItem(this.key) !== original) {
      throw new Error("試遊の復旧情報を確認できません。");
    }
  }

  clear() {
    if (this.closed || !this.release) throw new Error(restartAdvice);
    localStorage.removeItem(this.key);
    memory.delete(this.key);
    this.blocked = false;
    this.reason = null;
  }

  close() {
    this.closed = true;
    this.release?.();
    this.release = undefined;
  }
}
