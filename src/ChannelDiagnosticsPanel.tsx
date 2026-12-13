import MaterialIcon from './MaterialIcon';
import WarningMessage from './WarningMessage';
import { sensorCellForKey, channelIndices, channelsWithinLimits, sideHealthClear } from './atiOverlay';
import type { ChannelCapture } from './channelDiagnostics';
import type { AtiSide } from './useAtiDiagnostics';
import type { PhysicalLayouts } from '@zmkfirmware/zmk-studio-ts-client/keymap';

function PhysicalSide({ side, layouts, result, healthClear }: { side: number; layouts: PhysicalLayouts | null; result: ChannelCapture | null; healthClear: boolean }) {
  const keys = layouts?.layouts[layouts.activeLayoutIndex]?.keys.slice(side * 25, side * 25 + 25) ?? [];
  if (keys.length !== 25) return <p>物理キー配置を取得できません。</p>;
  const minX = Math.min(...keys.map(key => key.x)), minY = Math.min(...keys.map(key => key.y));
  const width = Math.max(...keys.map(key => key.x + key.width)) - minX;
  const height = Math.max(...keys.map(key => key.y + key.height)) - minY;
  if (width <= 0 || height <= 0) return <p>物理キー配置を表示できません。</p>;
  return <div className="physical-layout sensor-physical-layout" role="group" aria-label={`${side ? '右側' : '左側'}の物理キー配置と暫定的なセンサーチャネル表示`} style={{aspectRatio: `${width} / ${height}`}}>
    {keys.map((key, i) => {
      const cell = sensorCellForKey(side, i);
      const indices = result?.page.mapping && cell ? channelIndices(cell.row, cell.col) : [];
      const healthCheck = !!cell && !result && healthClear;
      const checked = healthCheck || (!!result && channelsWithinLimits(indices, result.values, result.disabled));
      const affected = !!result && indices.some(index => !result.disabled[index] && (result.values[index] === 0 || result.values[index] === 1023));
      return <div key={i} className={`physical-key sensor-physical-key ${affected ? 'channel-key-limit' : ''} ${checked ? 'trial-key-pressed' : ''}`} role="group"
        aria-label={`キー位置 ${side * 25 + i}${healthCheck ? '、側全体のセンサーエラーなし、個別チャネル未測定' : indices.length ? `、暫定センサー領域 ${cell!.row + 1}行${cell!.col + 1}列${checked ? '、9チャネルの調整値は範囲内' : ''}` : '、センサーチャネル表示なし'}`} style={{
        left: `${(key.x - minX) / width * 100}%`, top: `${(key.y - minY) / height * 100}%`,
        width: `${key.width / width * 100}%`, height: `${key.height / height * 100}%`,
        transform: `rotate(${key.r / 100}deg)`, transformOrigin: `${(key.rx - key.x) / key.width * 100}% ${(key.ry - key.y) / key.height * 100}%`,
      }}>
        {checked && <MaterialIcon name="check" className="trial-check" />}
        {result && indices.length > 0 && <div className={checked ? "sr-only" : "channel-cells sensor-overlay"}>{indices.map(index => {
          const disabled = result.disabled[index], value = result.values[index];
          const kind = disabled ? '無効' : value === 0 ? '下限' : value === 1023 ? '上限' : '範囲内';
          return <span key={index} className={!disabled && (value === 0 || value === 1023) ? 'channel-limit' : ''}
            role="img" aria-label={`チャネル${index} 調整値${value} ${kind}`} title={`チャネル${index}：${value}（${kind}）`}>
            <MaterialIcon name={disabled ? 'remove' : value === 0 ? 'arrow_downward' : value === 1023 ? 'arrow_upward' : 'circle'} />
          </span>;
        })}</div>}
      </div>;
    })}
  </div>;
}

export function SetupTrackpad({ sides, mask, refresh, layouts }: { sides: AtiSide[]; mask: number | null; refresh: (side: number) => void; layouts: PhysicalLayouts | null }) {
  if (mask === null) return <p role="status">トラックパッドの使用側を確認できません。接続とファームウェアの対応状況を確認してください。</p>;
  if (!mask) return <p role="status">トラックパッドの使用側が無効に設定されています。</p>;
  return <div className="channel-sides">{['左側', '右側'].map((label, side) => {
      if (!(mask & (1 << side))) return null;
      const state = sides[side], result = state.result;
      return <section key={side} aria-label={`${label}トラックパッド`}>
        <h3>{label}トラックパッド</h3>
        <div className="ati-status-row">
          <button type="button" className="secondary-button ati-refresh" aria-label={`${label}の${state.busy ? '再診断中' : '再診断（ATIを再実行）'}`}
            title={state.busy ? '再診断中…' : '再診断（ATIを再実行）'} disabled={state.busy || state.health?.lifecycle !== 2} onClick={() => refresh(side)}>
            <MaterialIcon name={state.busy ? 'progress' : 'refresh'} className={state.busy ? 'ati-spinner' : ''} />
          </button>
          <p role="status">{!state.busy && sideHealthClear(state.health, state.error) && !state.message.startsWith('LandsFallを再起動してHarbourに接続し直してください。') && !state.message.startsWith('別の診断後の状態を確認しました。') ? 'この側でセンサーエラーは検出されていません。' : state.message}</p>
        </div>
        {state.error && <WarningMessage>センサーFPCの接続を確認してください。確認の際は、LandsFallからUSBケーブル・電池を取り外し、電源を切った状態で作業してください</WarningMessage>}
        <PhysicalSide side={side} layouts={layouts} result={result} healthClear={sideHealthClear(state.health, state.error)} />
        <p className="keymap-help">{result?.page.mapping ? "キーとセンサーの位置対応は暫定です。" : "側全体の状態を示します。個別のチャネルの測定結果ではありません。"}</p>
        <p>再診断の前に、対象側のトラックパッドから指や物を離してください。再診断中はその側の入力が一時停止します。</p>
        {result && !result.page.mapping && <p>センサー内の位置対応を確認できないため、チャネル図を表示できません。</p>}
        {result?.page.mapping && <p>前回取得：{new Date(result.acquiredAt).toLocaleString()}</p>}
      </section>;
    })}</div>;
}
