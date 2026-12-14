import { HOST_BASE_LAYER_SUBSYSTEM, decodeHostBaseLayerReply, encodeHostBaseLayerRequest } from "./hostBaseLayerProtocol.ts";
import type { StudioRpcCall } from "./studioRpc";

// Discovery must be read-only. The firmware reports error 10 without a
// snapshot for other BT slots. Never ask for profile 0 over a wireless link.
export async function activeWirelessProfile(call: StudioRpcCall): Promise<number> {
  const list = await call({ custom: { listCustomSubsystems: {} } }, 5000, "無線の接続先を確認");
  const host = list.custom?.listCustomSubsystems?.subsystems.find(item => item.identifier === HOST_BASE_LAYER_SUBSYSTEM);
  const mismatch = "使用中の BT スロットを確認できません。USB で接続してください。";
  if (!host) throw new Error(mismatch);
  const read = async (profile?: number) => {
    const payload = encodeHostBaseLayerRequest(profile ? "getSettings" : "getCapabilities", profile);
    const reply = await call({ custom: { call: { subsystemIndex: host.index, payload } } }, 5000, "BT スロットの確認");
    const data = reply.custom?.call?.payload;
    if (!data) throw new Error(mismatch);
    return decodeHostBaseLayerReply(data);
  };
  const caps = await read();
  if (caps.kind !== "capabilities" || caps.capabilities.bleProfileCount > 32) throw new Error(mismatch);
  for (let id = 1; id <= caps.capabilities.bleProfileCount; id++) {
    const reply = await read(id);
    if (reply.kind === "error" && reply.code === 10 && !reply.snapshot) continue;
    if (reply.kind === "snapshot" && reply.snapshot.profileId === id && reply.snapshot.runtimeProfileId === id) return id;
    throw new Error(mismatch);
  }
  throw new Error(mismatch);
}
