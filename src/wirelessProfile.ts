import { HOST_BASE_LAYER_SUBSYSTEM, decodeHostBaseLayerReply, encodeHostBaseLayerRequest } from "./hostBaseLayerProtocol.ts";
import { TRACKPAD_SCHEMA_VERSION, TRACKPAD_SUBSYSTEM, decodeTrackpadReply, encodeTrackpadRequest } from "./trackpadSettingsProtocol.ts";
import type { StudioRpcCall } from "./studioRpc";

export type WirelessPreview = { slot: number; baseLayer: number; cursor: number; scroll: number };

const mismatch = "使用中の BT スロットと設定を確認できません。USB で接続してください。";

// This development-only check does not mount the settings UI or send its
// auto-apply, save, restore or keymap commands. Only probe BT slots; USB is 0.
export async function readWirelessPreview(call: StudioRpcCall): Promise<WirelessPreview> {
  const info = await call({ core: { getDeviceInfo: true } }, 5000, "機器の確認");
  if (info.core?.getDeviceInfo?.name !== "LandsFall") throw new Error("LandsFall を選択してください。");
  const list = await call({ custom: { listCustomSubsystems: {} } }, 5000, "無線の接続先を確認");
  const systems = list.custom?.listCustomSubsystems?.subsystems;
  const host = systems?.find(item => item.identifier === HOST_BASE_LAYER_SUBSYSTEM);
  const pad = systems?.find(item => item.identifier === TRACKPAD_SUBSYSTEM);
  if (!host || !pad || host.index === pad.index) throw new Error(mismatch);
  const read = async (subsystemIndex: number, payload: Uint8Array) => {
    const reply = await call({ custom: { call: { subsystemIndex, payload } } }, 5000, "BT スロットの確認");
    const data = reply.custom?.call?.payload;
    if (!data) throw new Error(mismatch);
    return data;
  };
  const caps = decodeHostBaseLayerReply(await read(host.index, encodeHostBaseLayerRequest("getCapabilities")));
  if (caps.kind !== "capabilities" || caps.capabilities.bleProfileCount > 32) throw new Error(mismatch);
  const padCaps = decodeTrackpadReply(await read(pad.index, encodeTrackpadRequest("getCapabilities")));
  if (padCaps.kind !== "capabilities" || !padCaps.capabilities.supportsSettings ||
      padCaps.capabilities.schemaVersion !== TRACKPAD_SCHEMA_VERSION ||
      padCaps.capabilities.bleProfileCount !== caps.capabilities.bleProfileCount) throw new Error(mismatch);

  for (let slot = 1; slot <= caps.capabilities.bleProfileCount; slot++) {
    const reply = decodeHostBaseLayerReply(await read(host.index, encodeHostBaseLayerRequest("getSettings", slot)));
    // Only an explicit refusal without data is evidence to try the next slot.
    if (reply.kind === "error" && reply.code === 10 && !reply.snapshot) continue;
    if (reply.kind !== "snapshot" || reply.snapshot.profileId !== slot || reply.snapshot.runtimeProfileId !== slot ||
        !reply.snapshot.ready || reply.snapshot.applyError || !reply.snapshot.savedLayerAvailable) throw new Error(mismatch);
    const data = await read(pad.index, encodeTrackpadRequest("getSettings", undefined, undefined, slot));
    const state = decodeTrackpadReply(data);
    if (state.kind !== "snapshot" || state.snapshot.profileId !== slot || state.snapshot.runtimeProfileId !== slot ||
        !state.snapshot.commonReady || state.snapshot.preview) throw new Error(mismatch);
    const { schemaVersion, cursorSensitivityPercent: cursor, scrollSpeedPercent: scroll } = state.snapshot.runtimeSettings;
    const c = padCaps.capabilities;
    if (schemaVersion !== TRACKPAD_SCHEMA_VERSION || cursor < c.cursorSensitivityPercent.min ||
        cursor > c.cursorSensitivityPercent.max || scroll < c.scrollSpeedPercent.min || scroll > c.scrollSpeedPercent.max ||
        !cursor || !scroll) throw new Error(mismatch);
    return { slot, baseLayer: reply.snapshot.savedBaseLayerId, cursor, scroll };
  }
  throw new Error(mismatch);
}
