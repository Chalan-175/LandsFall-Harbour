import landsfallLogo from "./assets/landsfall-logo.webp";
import { HalfLayout } from "./StudioUnlockGuide";
import MaterialIcon from "./MaterialIcon";
import HarbourIcon from "./HarbourIcon";
import WarningMessage from "./WarningMessage";

export function BrandLockup() {
  return (
    <span className="brand-lockup">
      <picture className="logo-crop">
        <source srcSet={landsfallLogo} type="image/webp" />
        <img src={`${import.meta.env.BASE_URL}landsfall-logo.png`} alt="LandsFall" />
      </picture>
      <span className="harbour-word">HARBOUR<span className="harbour-rule" /></span>
    </span>
  );
}

type Props = {
  isLoading: boolean;
  isClosing: boolean;
  closeFailed: boolean;
  error: string | null;
  connect: () => Promise<void>;
};

export default function ConnectionGate({ isLoading, isClosing, closeFailed, error, connect }: Props) {
  const serialAvailable = typeof navigator !== "undefined" && "serial" in navigator;
  return <main className="connection-gate" aria-label="接続案内">
    <div className="connection-content">
      <div className="connection-identity">
        <BrandLockup />
        <div className="connection-illustration" aria-hidden="true">
          <HalfLayout side="left" guide={false} /><HalfLayout side="right" guide={false} />
        </div>
      </div>
      <div className="connection-instructions">
        <h1>LandsFall を接続</h1>
        <ol className="connection-steps" id="connection-steps">
          <li><strong>セントラル側</strong>とパソコンを、データ通信対応の USB ケーブルでつなぎます。</li>
          <li>「USB で接続」を押し、一覧でキーボードのポートを選びます。</li>
        </ol>
        {!serialAvailable && <div role="status"><WarningMessage>
          {window.isSecureContext
            ? "このブラウザでは Web Serial を利用できません。デスクトップ版の Chrome または Edge で開いてください。"
            : "Web Serial には安全な接続が必要です。HTTPS または localhost で開いてください。"}
        </WarningMessage></div>}
        {error && <p className="error" role="alert">{error}</p>}
        {closeFailed ? <button type="button" className="primary-button connect-button"
          onClick={() => window.location.reload()}>ページを再読み込み</button>
          : <button className="primary-button connect-button" type="button" aria-describedby="connection-steps"
              disabled={!serialAvailable || isLoading || isClosing} onClick={() => void connect()}>
            {isLoading || isClosing ? <MaterialIcon name="progress" className="ati-spinner" /> : <HarbourIcon name="usb" />}
            {isClosing ? "接続を終了中…" : isLoading ? "接続中…" : "USB で接続"}
          </button>}
        <details className="connection-help">
          <summary>一覧にキーボードが表示されないとき</summary>
          <p>セントラル側は、左右のうちパソコンと通信する側です。書き込んだファームウェアに合わせて接続する側を確認してください。</p>
          <p>充電専用ケーブルでは接続できません。別のケーブルや USB ポートも試してください。</p>
        </details>
      </div>
    </div>
  </main>;
}
