import { useState } from "react";
import type { SyntheticEvent } from "react";
import { APP_PORT_FILTER, applicationReturned, BOOT_PORT_FILTERS, downloadFirmware, driveWriteSupported,
  findBootloaderPort, inspectBootloaderDrive, isBootloaderPort, loadFirmwareManifest, pickBootloaderDrive,
  sendOverSerial, serialFlashSupported, touchForBootloader, uf2ToBin, writeToDrive } from "./firmwareFlash";
import type { FirmwareManifest } from "./firmwareFlash";

type Side = "left" | "right";
type Kind = "firmware" | "reset";

const sideName = (id: Side) => (id === "left" ? "左" : "右");

function errorName(error: unknown): unknown {
  return (error as { name?: unknown } | null | undefined)?.name;
}

/** Writes the firmware listed in public/firmware/manifest.json. Without it,
 * only restarting the keyboard into its bootloader is offered. */
export default function FirmwarePanel() {
  // undefined: not loaded yet; null: this Harbour has no firmware images.
  const [data, setData] = useState<FirmwareManifest | null | undefined>(undefined);
  const [central, setCentral] = useState<Side>("left");
  const [side, setSide] = useState<Side>("left");
  const [kind, setKind] = useState<Kind>("firmware");
  const [done, setDone] = useState<Record<Side, boolean>>({ left: false, right: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState<Uint8Array | null>(null); // Image waiting for a bootloader port.
  const driveSupported = driveWriteSupported();
  const serialSupported = serialFlashSupported();
  const load = (event: SyntheticEvent<HTMLDetailsElement>) => {
    if (!event.currentTarget.open || data !== undefined) return;
    loadFirmwareManifest().then(setData).catch((error) => {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : "ファームウェアの一覧を取得できませんでした。");
    });
  };
  const reset = kind === "reset";
  const file = (reset ? data?.reset : data?.files.find((f) => f.central === central && f.side === side)) ?? null;
  const other: Side = side === "left" ? "right" : "left";
  const finished = (result: string, afterReset: string) => {
    if (reset) {
      setKind("firmware");
      setMessage(`${result}${sideName(side)}側の設定とペアリングを消去するイメージです。${afterReset}`);
    } else {
      const both = done[other];
      setDone({ ...done, [side]: true });
      setMessage(result + (both ? "左右とも書き込みました。「USB で接続」から接続してください。" : `続けて${sideName(other)}側も同じ構成で書き込んでください。`));
    }
  };
  const guarded = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await work();
    } catch (error) {
      // A dismissed port or drive picker.
      if (errorName(error) === "NotFoundError" || errorName(error) === "AbortError") { setMessage(null); return; }
      setFailed(true);
      setMessage(error instanceof Error ? error.message : "書き込めませんでした。");
    } finally {
      setBusy(false);
    }
  };
  const flash = () => guarded(async () => {
    if (!file) return;
    setMessage("書き込み先のドライブを選んでください。");
    const drive = await pickBootloaderDrive();
    const model = await inspectBootloaderDrive(drive);
    setMessage(`${model} へ書き込む準備をしています…`);
    const bytes = await downloadFirmware(file);
    setMessage(`${model} へ書き込んでいます。ケーブルを抜かないでください…`);
    const confirmed = await writeToDrive(drive, bytes);
    const result = confirmed ? "書き込みました。" : "書き込みを送りました。ドライブが切断されたため完了は確認できていません。";
    finished(reset ? result : `${result}キーボードが再起動してドライブが消えれば成功です。`,
      "ドライブが消えたら、もう一度リセットボタンを 2 回押し、続けて通常のファームウェアを書き込んでください。");
  });
  // Second half of the serial update, once a bootloader port is at hand.
  const sendTo = async (port: SerialPort, bin: Uint8Array) => {
    setWaiting(null);
    await sendOverSerial(port, bin, (text) => setMessage(`${text} ケーブルを抜かないでください。`));
    setMessage("書き込みを送りました。キーボードの再起動を待っています…");
    const back = reset || (await applicationReturned(25000));
    finished(back ? "書き込みました。" : "書き込みを送りましたが、再起動は確認できませんでした。キーボードが動作するか確認してください。",
      "続けて通常のファームウェアを書き込んでください。");
  };
  const serial = () => guarded(async () => {
    if (!file) return;
    setWaiting(null);
    setMessage(`${sideName(side)}側のポートを選んでください。`);
    const port = await navigator.serial.requestPort({ filters: [APP_PORT_FILTER, ...BOOT_PORT_FILTERS] });
    setMessage("ファームウェアを準備しています…");
    const bin = uf2ToBin(await downloadFirmware(file));
    if (isBootloaderPort(port)) return sendTo(port, bin); // Already in the bootloader.
    setMessage("ブートローダーへ切り替えています…");
    await touchForBootloader(port);
    const boot = await findBootloaderPort(8000);
    if (boot) return sendTo(boot, bin);
    // First use, or firmware without the 1200 bps touch: the browser needs a
    // click to offer the bootloader's port.
    setWaiting(bin);
    setMessage("ブートローダーのポートを使う許可が必要です。「ブートローダーのポートを選んで続ける」を押してください。一覧に出ない場合は、リセットボタンをすばやく 2 回押してからもう一度押してください。");
  });
  const resume = () => guarded(async () => {
    const bin = waiting;
    if (!bin) return;
    const port = (await findBootloaderPort(0)) ?? (await navigator.serial.requestPort({ filters: BOOT_PORT_FILTERS }));
    await sendTo(port, bin);
  });
  const enterBootloader = () => guarded(async () => {
    setMessage("キーボードのポートを選んでください。");
    const port = await navigator.serial.requestPort({ filters: [APP_PORT_FILTER] });
    await touchForBootloader(port);
    setMessage("ブートローダーへの切り替えを指示しました。USB ドライブ（XIAO-SENSE など）が現れたら、書き込む UF2 ファイルをそのドライブへコピーしてください。現れない場合は、リセットボタンをすばやく 2 回押してください。");
  });
  const choice = <T extends string>(label: string, value: T, options: [T, string][], select: (value: T) => void) => (
    <label className="firmware-choice">
      {label}
      <select value={value} disabled={busy} onChange={(event) => {
        select(event.target.value as T);
        setMessage(null);
        setFailed(false);
      }}>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
  );
  return (
    <details className="firmware-panel" onToggle={load}>
      <summary>ファームウェアを書き込む</summary>
      {data === null && <>
        <p className="keymap-help firmware-file">この Harbour にはファームウェアが同梱されていません。</p>
        {serialSupported && <>
          <p className="keymap-help firmware-file">
            {"書き込む側だけを USB でつなぎ、「ブートローダーに切り替える」を押してポートを選ぶと、対応ファームウェアならリセットボタンを押さずにブートローダーへ切り替わります。"
              + "現れた USB ドライブへ UF2 ファイルをコピーしてください。"}
          </p>
          <div className="firmware-actions">
            <button className="secondary-button" type="button" disabled={busy} onClick={() => void enterBootloader()}>
              ブートローダーに切り替える
            </button>
          </div>
        </>}
      </>}
      {data && <>
        {!driveSupported && <p className="notice" role="status">このブラウザではドライブへ書き込めません。デスクトップ版の Chrome または Edge で開いてください。</p>}
        <ol className="keymap-help firmware-steps">
          <li>書き込む側だけを USB でつなぎ、下で構成と左右を選びます。</li>
          <li>「自動で書き込む」を押してポートを選びます。対応ファームウェアなら、そのままブートローダーへ切り替わって書き込まれます。</li>
          <li>自動で進まない場合は、リセットボタンをすばやく 2 回押して USB ドライブ（XIAO-SENSE など）を出し、「ドライブを選んで書き込む」で現れたドライブを選びます。</li>
          <li>左右とも同じ構成で書き込みます。片方だけ更新すると左右の通信ができません。</li>
        </ol>
        <div className="firmware-choices">
          {choice("構成", central, [["left", "左がセントラル（標準）"], ["right", "右がセントラル"]], (value) => {
            setCentral(value);
            setDone({ left: false, right: false });
          })}
          {choice("書き込む側", side, [["left", `左${done.left ? "（書き込み済み）" : ""}`], ["right", `右${done.right ? "（書き込み済み）" : ""}`]], setSide)}
          {data.reset && choice("書き込む内容", kind, [["firmware", "ファームウェア"], ["reset", "設定の消去（settings reset）"]], setKind)}
        </div>
        <p className="keymap-help firmware-file">
          {!file
            ? "この組み合わせのファームウェアはありません。"
            : reset
              ? `${file.name}（${Math.round(file.size / 1024)} KB）。保存済みの設定とペアリングをすべて消去します。左右どちらにも使えます。消去後は通常のファームウェアを書き込み直してください。`
              : `${file.name}（${"role" in file && file.role === "central" ? "セントラル" : "ペリフェラル"}・${Math.round(file.size / 1024)} KB）／ ${data.source?.branch ?? ""} ${String(data.source?.commit ?? "").slice(0, 7)} ／ ${data.builtAt ?? ""}`}
        </p>
        <div className="firmware-actions">
          {serialSupported && <button className="primary-button" type="button" title="リセットボタンを押さずに、USB シリアル経由で書き込みます"
            disabled={!file || busy} onClick={() => void serial()}>{busy ? "書き込み中…" : "自動で書き込む"}</button>}
          {waiting && <button className="primary-button" type="button" disabled={busy} onClick={() => void resume()}>
            ブートローダーのポートを選んで続ける</button>}
          <button className="secondary-button" type="button" disabled={!driveSupported || !file || busy}
            onClick={() => void flash()}>{busy ? "書き込み中…" : "ドライブを選んで書き込む"}</button>
        </div>
      </>}
      {message && <p className={failed ? "error" : "keymap-help"} role={failed ? "alert" : "status"}>{message}</p>}
      {data && !busy && !failed && !reset && done[side] && !done[other] &&
        <button className="secondary-button" type="button" onClick={() => {
          setSide(other);
          setMessage(`${sideName(other)}側を USB でつなぎ、リセットボタンを 2 回押してから「ドライブを選んで書き込む」を押してください。`);
        }}>{`次は${sideName(other)}側を書き込む`}</button>}
    </details>
  );
}
