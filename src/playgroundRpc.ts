import { SetLayerBindingResponse } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { BehaviorBinding, PhysicalLayouts } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import { LockState } from "@zmkfirmware/zmk-studio-ts-client/core";
import { decodeHostBaseLayerReply, encodeHostBaseLayerRequest, HOST_BASE_LAYER_SUBSYSTEM } from "./hostBaseLayerProtocol.ts";
import { ACTIVATION_SUBSYSTEM, decodeActivationReply, encodeActivationRequest, equalActivationPolicies } from "./trackpadActivationProtocol.ts";
import type { ActivationPolicy } from "./trackpadActivationProtocol.ts";
import { callGestureSettings, equalGestureSettings, gestureSettingsSubsystem } from "./gestureSettingsProtocol.ts";
import type { GestureSnapshot } from "./gestureSettingsProtocol.ts";
import type { StudioRpcCall } from "./studioRpc.ts";

export type TrialSource = {
  layouts: PhysicalLayouts;
  policy: ActivationPolicy;
  gestures: GestureSnapshot;
  side: 1 | 2;
};

// The trial transaction never calls save or discard. The separately confirmed
// pre-trial save is handled before entering it, and its result is read back.
export function trialRpc(call: StudioRpcCall, serial: Uint8Array) {
  const timeout = 8000;
  async function custom(index: number, payload: Uint8Array) {
    const result = await call({ custom: { call: { subsystemIndex: index, payload } } }, timeout, "試遊の対応確認");
    const response = result.custom?.call;
    if (response?.subsystemIndex !== index || !response.payload) throw new Error("試遊設定の応答を確認できません。");
    return response.payload;
  }
  async function identity() {
    const response = await call({ core: { getDeviceInfo: true } }, timeout, "試遊の機器確認");
    const device = response.core?.getDeviceInfo?.serialNumber;
    if (device?.length !== serial.length || !device.every((value, i) => value === serial[i])) {
      throw new Error("接続機器が変わりました。");
    }
    const state = await call({ core: { getLockState: true } }, timeout, "Studio ロック確認");
    if (state.core?.getLockState !== LockState.ZMK_STUDIO_CORE_LOCK_STATE_UNLOCKED) {
      throw new Error("Studio のロックを解除してください。");
    }
  }
  async function checkLayout(layouts: PhysicalLayouts) {
    const response = await call({ keymap: { getPhysicalLayouts: true } }, timeout, "試遊のキー配置確認");
    if (JSON.stringify(response.keymap?.getPhysicalLayouts) !== JSON.stringify(layouts)) {
      throw new Error("物理キー配置を再確認できません。接続し直してください。");
    }
  }
  async function host(index: number) {
    const profile = decodeHostBaseLayerReply(await custom(index, encodeHostBaseLayerRequest("getSettings", 0)));
    if (profile.kind !== "snapshot" || profile.snapshot.profileId !== 0 || profile.snapshot.runtimeProfileId !== 0 ||
        !profile.snapshot.ready || !profile.snapshot.savedLayerAvailable || profile.snapshot.applyError) {
      throw new Error("キーボードの出力先を USB にしてください。");
    }
    return profile.snapshot.revision;
  }
  async function inspect(source: TrialSource) {
    await identity();
    await checkLayout(source.layouts);
    const result = await call({ custom: { listCustomSubsystems: {} } }, timeout, "試遊の対応確認");
    const index = (identifier: string) => {
      const matches = result.custom?.listCustomSubsystems?.subsystems.filter(item => item.identifier === identifier);
      if (matches?.length !== 1) throw new Error("このファームウェアでは試遊の条件を確認できません。");
      return matches[0].index;
    };
    const activation = decodeActivationReply(await custom(index(ACTIVATION_SUBSYSTEM), encodeActivationRequest("getSettings")));
    if (activation.kind !== "snapshot" || activation.snapshot.temporary ||
        !equalActivationPolicies(activation.snapshot.applied, source.policy) ||
        !equalActivationPolicies(activation.snapshot.saved, source.policy)) {
      throw new Error("使用側と有効レイヤーの設定を確認し、保存してください。");
    }
    const pad = source.side === 1 ? activation.snapshot.left : activation.snapshot.right;
    if (!(source.policy.sideMask & source.side) || !pad.connected || !pad.synchronized || pad.lifecycle !== 2 || pad.error) {
      throw new Error("選択したパッドの接続と同期を確認してください。");
    }
    const gestures = await callGestureSettings(call, index(gestureSettingsSubsystem), 0);
    if (gestures.status || gestures.apiVersion !== source.gestures.apiVersion || gestures.revision !== source.gestures.revision ||
        !equalGestureSettings(gestures.applied, source.gestures.applied) || !equalGestureSettings(gestures.saved, gestures.applied)) {
      throw new Error("ジェスチャーの発動設定が変わりました。設定を再確認し、保存してください。");
    }
    const hostIndex = index(HOST_BASE_LAYER_SUBSYSTEM);
    return { hostIndex, revision: await host(hostIndex) };
  }
  async function dirty() {
    const response = await call({ keymap: { checkUnsavedChanges: true } }, timeout, "試遊前後の未保存状態の確認");
    const value = response.keymap?.checkUnsavedChanges;
    if (typeof value !== "boolean") throw new Error("キーマップの未保存状態を確認できません。");
    return value;
  }
  async function read() {
    const result = await call({ keymap: { getKeymap: true } }, timeout, "試遊用の割り当て確認");
    if (!result.keymap?.getKeymap) throw new Error("キーマップを読み戻せません。");
    return result.keymap.getKeymap;
  }
  async function set(layerId: number, keyPosition: number, binding: BehaviorBinding, beforeSend: () => void) {
    const response = await call({ keymap: { setLayerBinding: { layerId, keyPosition, binding } } },
      timeout, "試遊用の割り当て変更", beforeSend);
    if (response.keymap?.setLayerBinding !== SetLayerBindingResponse.SET_LAYER_BINDING_RESP_OK) {
      throw new Error(`位置 ${keyPosition} の書き換えを確認できません。`);
    }
  }
  return { identity, checkLayout, inspect, host, dirty, read, set };
}
