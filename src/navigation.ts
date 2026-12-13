import { gestureEditIds } from "./settingsEditOperations.ts";

// The sidebar, compact tabs, search and leave guard share the same destinations.
// Keep the route IDs stable: saved links continue to open the requested panel.
export const destinations = [
  {
    route: "#/keymap", group: "キーボード", label: "キーマップ", edits: ["keymap"],
    description: "キーの割り当て・レイヤーの追加と名前の変更",
    keywords: "keymap layers key binding キー配列 キー配置 キー割り当て キーバインド 検索 修飾キー 長押し 単押し",
  },
  {
    route: "#/keyboard/default-layer", group: "キーボード", label: "デフォルトレイヤー", edits: ["host-base"],
    description: "USB・BT の接続先ごとにベースレイヤーを選択",
    keywords: "default base layer bluetooth ble 初期レイヤー 起動 プロファイル",
  },
  {
    route: "#/trackpad/feel", group: "トラックパッド", label: "操作感", edits: ["trackpad-feel"],
    description: "感度・スクロール・慣性・操作感プリセット",
    keywords: "trackpad mouse cursor pointer speed scroll preset profile save BT USB bluetooth 速度 加速 反転 カーソル ポインター 接続先 比較 登録 このブラウザ 保存",
  },
  {
    route: "#/trackpad/activation", group: "トラックパッド", label: "有効レイヤー", edits: ["trackpad-activation"],
    description: "トラックパッドを使う側とレイヤーを指定",
    keywords: "trackpad activation layer side 左右 左側 右側 無効 切り替え",
  },
  {
    route: "#/trackpad/gestures", group: "トラックパッド", label: "ジェスチャー", edits: gestureEditIds,
    description: "指の本数・方向ごとの動作とキー割り当て",
    keywords: "trackpad gesture swipe tiptap tip tap rotation スワイプ タップ クリック ドラッグ 回転 ピンチ 辺 角 ホールド 同時押し 修飾キー",
  },
  {
    route: "#/trackpad/playground", group: "トラックパッド", label: "試遊", edits: [],
    description: "深海を漂うクリオネとトラックパッドの動きを試す",
    keywords: "trackpad mouse pointer playground clione deep sea カーソル マウス 練習 ゲーム テスト 深海観測室 観測灯 水滴 発光弾 ピンチ ジェスチャー試遊",
  },
  {
    route: "#/setup/keys", group: "初期設定", label: "キーの反応確認", edits: [],
    description: "キーを押して左右の入力をテスト",
    keywords: "keyboard test trial setup キーボード キー試験 反応しない チェック 接続 ペアリング",
  },
  {
    route: "#/setup/trackpad", group: "初期設定", label: "トラックパッドの確認", edits: [],
    description: "センサーの状態とエラーを確認",
    keywords: "trackpad setup test ati calibration 調整 テスト 反応しない キャリブレーション 左右 接続",
  },
  {
    route: "#/diagnostics", group: "開発者向け", label: "診断", edits: ["processing"],
    description: "座標補正・IIR・センサーの診断ログ",
    keywords: "developer processing diagnostics log debug 開発者向け診断 開発者向け設定 処理設定 チャンネル チャネル デバッグ",
  },
] as const;

export type Destination = typeof destinations[number];
export type HarbourRoute = Destination["route"];
export const harbourRoutes = destinations.map(item => item.route);
export const navigationGroups = [...new Set(destinations.map(item => item.group))];

export function destinationFor(route: HarbourRoute) {
  return destinations.find(item => item.route === route)!;
}

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[ぁ-ゖ]/g, kana => String.fromCharCode(kana.charCodeAt(0) + 96));
}

export function searchDestinations(query: string): Destination[] {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...destinations];
  return destinations.flatMap(item => {
    const label = normalize(item.label);
    const group = normalize(item.group);
    const description = normalize(item.description);
    const aliases = normalize(item.keywords);
    let score = 0;
    for (const term of terms) {
      if (label === term) score += 8;
      else if (label.includes(term)) score += 5;
      else if (group.includes(term)) score += 3;
      else if (description.includes(term)) score += 2;
      else if (aliases.includes(term)) score++;
      else return [];
    }
    return [{ item, score }];
  }).sort((a, b) => b.score - a.score).map(result => result.item);
}

export function parseRoute(hash: string): HarbourRoute {
  if (hash === "#/keyboard") return "#/keymap";
  if(hash==="#/key-trial" || hash==="#/setup")return "#/setup/keys";
  if(hash==="#/pointer-playground")return "#/trackpad/playground";
  if(hash==="#/trackpad/calibration")return "#/diagnostics";
  return harbourRoutes.find((route) => route === hash) ?? "#/keymap";
}

// One transition owns the gate until cleanup finishes. Repeated clicks and
// history events share its promise, so the first requested destination wins.
export function createNavigationGate(
  beforeNavigate: () => Promise<void | boolean>,
  commit: (route: HarbourRoute, canceled?: boolean) => void,
  initialRoute: HarbourRoute = "#/keymap",
) {
  let current = initialRoute;
  let pending: Promise<void> | null = null;
  return {
    request(next: HarbourRoute): Promise<void> {
      if (pending) return pending;
      if (next === current) { commit(current); return Promise.resolve(); }
      pending = Promise.resolve().then(beforeNavigate).then(allowed => {
        if (allowed === false) { commit(current, true); return; }
        current = next;
        commit(next);
      }).finally(() => { pending = null; });
      return pending;
    },
  };
}

export async function finishTrialBeforeNavigation(trial: {
  isOperating: () => boolean;
  waitForIdle: () => Promise<void>;
  isActive: () => boolean;
  stop: () => Promise<void>;
  waitForClose: () => Promise<void>;
}): Promise<void> {
  while (trial.isOperating()) await trial.waitForIdle();
  if (trial.isActive()) await trial.stop();
  await trial.waitForClose();
}
