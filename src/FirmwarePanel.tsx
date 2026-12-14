// Link to the maintained distribution, not a copy of its binaries. This
// component must not request access to a port, a file or a USB drive.
export default function FirmwarePanel() {
  return (
    <details className="firmware-panel">
      <summary>ファームウェアの入手と手動更新</summary>
      <p>Harbour からは書き込みません。作業前に未保存の設定を保存し、Harbour との接続を終了してください。</p>
      <ol>
        <li>
          <a href="https://github.com/Chalan-175/LandsFall/blob/main/README.md#10-動作確認"
            target="_blank" rel="noopener noreferrer">公式の配布先と図解手順（別タブ）</a>で、トラックパッドにする側を選びます。
          同じフォルダーから左右両方の <code>.uf2</code> を入手してください。
        </li>
        <li>PC に片側だけを USB 接続し、背面のリセットスイッチを素早く 2 回押します。</li>
        <li>
          <code>XIAO-BOOT</code> ドライブが表示されたら、左側には <code>landsfall_left-</code>、
          右側には <code>landsfall_right-</code> で始まるファイルをコピーします。左右やドライブを特定できない場合は中止してください。
        </li>
        <li>ドライブが自動で取り外されてからケーブルを抜き、もう片側も同じ手順で更新してください。</li>
      </ol>
    </details>
  );
}
