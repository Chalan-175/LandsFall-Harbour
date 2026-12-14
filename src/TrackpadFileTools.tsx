import { useLayoutEffect, useRef, useState } from "react";
import type { StudioRpcCall } from "./studioRpc";
import { equalTrackpadSettings, trackpadProfileLabel } from "./trackpadSettingsProtocol";
import type { TrackpadCapabilities, TrackpadSettings, TrackpadSnapshot } from "./trackpadSettingsProtocol";
import { pickKeymapFile as pickJsonFile } from "./keymapFile";
import { downloadTrackpadFile, parseTrackpadFile, savedTrackpadSettings } from "./settingsBackup";

type Props = {
  callRpc: StudioRpcCall;
  snapshot: TrackpadSnapshot;
  caps: TrackpadCapabilities;
  disabled: boolean;
  dirty: boolean;
  replace: (next: TrackpadSettings) => void;
};

export default function TrackpadFileTools({ callRpc, snapshot, caps, disabled, dirty, replace }: Props) {
  const [note, setNote] = useState<string | null>(null);
  const [review, setReview] = useState<TrackpadSettings | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const { profileId, revision } = snapshot;
  const label = trackpadProfileLabel(profileId);

  // The file picker may outlive the active tab, connection, or editing target.
  // A status poll alone (unchanged revision) must not cancel a pending import.
  useLayoutEffect(() => {
    setReview(null);
    setNote(null);
    return () => { generation.current++; };
  }, [callRpc, caps, disabled, dirty, profileId, revision]);
  useLayoutEffect(() => {
    if (review && !dialog.current?.open) dialog.current?.showModal();
    else if (!review) dialog.current?.close();
  }, [review]);

  const exportProfile = () => {
    if (disabled) return;
    try {
      downloadTrackpadFile(savedTrackpadSettings(snapshot.saved, caps), profileId);
      setNote(`${label} の保存済みの設定を書き出しました。`);
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : "書き出せませんでした。");
    }
  };

  const importProfile = async () => {
    if (disabled || dirty) return;
    const request = ++generation.current;
    setNote(null);
    try {
      const file = await pickJsonFile();
      if (request !== generation.current || file === null) return;
      const next = parseTrackpadFile(file, snapshot.applied, profileId, caps);
      if (equalTrackpadSettings(next, savedTrackpadSettings(snapshot.applied, caps))) {
        setNote(`${label} の操作感に変更はありません。`);
      } else {
        setReview(next);
      }
    } catch (cause) {
      if (request === generation.current) setNote(cause instanceof Error ? cause.message : "読み込めませんでした。");
    }
  };

  return (
    <>
      <button type="button" className="secondary-button" disabled={disabled} onClick={exportProfile}
        title={`${label} の保存済みの操作感を JSON ファイルに書き出します`}>設定を書き出し</button>
      <button type="button" className="secondary-button" disabled={disabled || dirty} onClick={() => void importProfile()}
        title={`ファイルから ${label} の操作感だけを読み込みます`}>設定を読み込み</button>
      {(note || dirty) && <span className="keymap-help" role="status">{note ?? "読み込みの前に変更を保存または破棄してください。"}</span>}
      <dialog ref={dialog} className="settings-leave-dialog" aria-labelledby="profile-import-title" onCancel={() => setReview(null)}>
        {review && <>
          <h2 id="profile-import-title">{label} の操作感を読み込みますか？</h2>
          <p>ファイル内の {label} の操作感だけを一時反映します。ファイルにない項目は現在の値を維持します。</p>
          <p>キーボードに保存するには「保存」を選びます。「破棄」で保存済みの設定に戻せます。</p>
          <div className="panel-actions">
            <button type="button" className="secondary-button" autoFocus onClick={() => setReview(null)}>キャンセル</button>
            <button type="button" className="primary-button" disabled={disabled || dirty}
              onClick={() => { setReview(null); replace(review); }}>一時反映する</button>
          </div>
        </>}
      </dialog>
    </>
  );
}
