import { useLayoutEffect, useRef, useState } from "react";
import type { StudioRpcCall } from "./studioRpc";
import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { KeymapFile } from "./keymapFile";
import { collectSettingsBackup, downloadSettingsBackup } from "./settingsBackup";

type Props = {
  callRpc: StudioRpcCall | null;
  device: string | null;
  disabledReason: string | null;
  currentSession: (call: StudioRpcCall) => boolean;
  buildKeymap: (data: Keymap) => KeymapFile;
};

export default function SettingsBackupButton({ callRpc, device, disabledReason, currentSession, buildKeymap }: Props) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const generation = useRef(0);
  useLayoutEffect(() => {
    setBusy(false);
    setNote(null);
    return () => { generation.current++; };
  }, [callRpc, disabledReason, device]);

  const run = async () => {
    if (!callRpc || busy || disabledReason) return;
    const request = ++generation.current;
    const isCurrent = () => generation.current === request && currentSession(callRpc);
    setBusy(true);
    setNote("保存済みの設定を読み出しています…");
    try {
      const backup = await collectSettingsBackup(callRpc, { device, isCurrent, buildKeymap });
      if (!isCurrent()) return;
      downloadSettingsBackup(backup);
      setNote(backup.skipped.length
        ? `一部の設定を書き出しました。含まれない項目: ${backup.skipped.join(" ／ ")}`
        : "保存済みの設定を書き出しました。");
    } catch (cause) {
      if (generation.current === request) setNote(cause instanceof Error ? cause.message : "書き出せませんでした。");
    } finally {
      if (generation.current === request) setBusy(false);
    }
  };
  return (
    <div className="settings-backup">
      <button type="button" className="secondary-button" disabled={!callRpc || busy || !!disabledReason} onClick={() => void run()}
        title="全接続先の保存済みの設定を1つの JSON に書き出します。一時設定は含みません。">
        全設定を書き出し
      </button>
      <p className="keymap-help" role="status">{disabledReason ?? note ?? "保存済みの設定のみ。読み込みはキーマップと操作感に対応します。"}</p>
    </div>
  );
}
