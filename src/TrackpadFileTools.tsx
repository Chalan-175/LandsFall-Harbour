// Export and import of one connection's trackpad profile. Import also reads
// that connection's profile from a full settings backup.
import { useState } from "react";
import type { TrackpadSettings } from "./trackpadSettingsProtocol";
import { downloadTrackpadFile, parseTrackpadFile, pickJsonText } from "./settingsBackup";

type Props = {
  draft: TrackpadSettings;
  profileLabel: string;
  disabled: boolean;
  /** Template for values the file lacks. */
  makeDefault: () => TrackpadSettings;
  replace: (next: TrackpadSettings) => void;
};

export default function TrackpadFileTools({ draft, profileLabel, disabled, makeDefault, replace }: Props) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="secondary-button" title="表示中の接続先の設定を JSON ファイルに保存します"
        onClick={() => { downloadTrackpadFile(draft, profileLabel); setNote(`${profileLabel}用の設定を書き出しました。`); }}>
        設定を書き出し
      </button>
      <button type="button" className="secondary-button" disabled={disabled}
        title="JSON ファイル（全設定のファイルも可）の設定を表示中の接続先へ読み込みます（保存するまで一時適用）"
        onClick={async () => {
          try {
            const file = await pickJsonText();
            if (!file) return;
            replace(parseTrackpadFile(file.text, { ...makeDefault(), ...draft }, profileLabel));
            setNote(`${file.name} を読み込みました。内容を確認して保存してください。`);
          } catch (cause) {
            setNote(cause instanceof Error ? cause.message : "読み込めませんでした。");
          }
        }}>
        設定を読み込み
      </button>
      {note && <span className="keymap-help" role="status">{note}</span>}
    </>
  );
}
