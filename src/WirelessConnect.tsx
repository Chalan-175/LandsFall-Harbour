import { wirelessAvailable } from "./wirelessTransport";

export default function WirelessConnect({ disabled, busy, onConnect }: { disabled: boolean; busy: boolean; onConnect: () => void }) {
  if (!wirelessAvailable()) {
    return <p className="keymap-help">このブラウザでは無線での接続を利用できません（Chrome / Edge が必要です）。</p>;
  }
  return (
    <>
      <button className="secondary-button connect-button" type="button" disabled={disabled} onClick={onConnect}>
        {busy ? "接続中…" : "無線で接続"}
      </button>
      <div className="notice wireless-connect-note" role="note">
        <strong>開発用: 無線接続後は USB 接続にも再起動が必要になる場合があります。</strong>
        <ol>
          <li>USB ケーブルを抜き、キーボードをこのコンピューターのスロットにします（キー入力が無線で届く状態）。USB が挿さっている間や、別のスロットを選んでいる間は応答しません。</li>
          <li>キーボードの Studio ロック解除キー（<code>&amp;studio_unlock</code>）を押します。接続中のキーボードは、解除している間だけ一覧に出ます（10 分操作がないと自動でロックされ、一覧から消えます）。</li>
          <li>「無線で接続」を押し、一覧からキーボードを選びます。</li>
        </ol>
        トラックパッドの操作感とデフォルトレイヤーは、接続中のスロットの分だけ変更できます。ほかの接続先の設定には USB を使ってください。
      </div>
    </>
  );
}
