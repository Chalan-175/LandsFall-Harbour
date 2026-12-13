import type { BehaviorParameterValueDescription as Parameter, GetBehaviorDetailsResponse as Detail } from '@zmkfirmware/zmk-studio-ts-client/behaviors';

export const keycodes = new Map<number, string>();
for (let i = 0; i < 26; i++) keycodes.set(0x70004 + i, String.fromCharCode(65 + i));
'1234567890'.split('').forEach((name, i) => keycodes.set(0x7001e + i, name));
const special: Record<number, string> = {40:'Enter',41:'Esc',42:'Backspace',43:'Tab',44:'Space',45:'−',46:'=',47:'[',48:']',49:'\\',50:'Non-US #',51:';',52:"'",53:'`',54:',',55:'.',56:'/',57:'Caps Lock',70:'Print Screen',71:'Scroll Lock',72:'Pause',73:'Insert',74:'Home',75:'Page Up',76:'Delete',77:'End',78:'Page Down',79:'→',80:'←',81:'↓',82:'↑',100:'Non-US \\',101:'Menu',135:'ろ / Intl 1',136:'かな / Intl 2',137:'¥ / Intl 3',138:'変換',139:'無変換',144:'かな',145:'英数',224:'L Ctrl',225:'L Shift',226:'L Alt',227:'L GUI',228:'R Ctrl',229:'R Shift',230:'R Alt',231:'R GUI'};
Object.assign(special, {83:'Num Lock',84:'KP /',85:'KP *',86:'KP −',87:'KP +',88:'KP Enter',98:'KP 0',99:'KP .',103:'KP ='});
for(let i=0;i<9;i++) special[89+i]=`KP ${i+1}`;
Object.entries(special).forEach(([code,name]) => keycodes.set(0x70000 + Number(code), name));
for(let i=0;i<12;i++) keycodes.set(0x7003a+i, `F${i+1}`);
for(let i=0;i<12;i++) keycodes.set(0x70068+i, `F${i+13}`);
Object.entries({181:'Next track',182:'Previous track',183:'Stop',205:'Play / Pause',226:'Mute',233:'Volume +',234:'Volume −',111:'Brightness +',112:'Brightness −'}).forEach(([code,name])=>keycodes.set(0xc0000+Number(code),name));
export const modifiers = ['L Ctrl','L Shift','L Alt','L GUI','R Ctrl','R Shift','R Alt','R GUI'];
export function keyLabel(value:number):string {
 const base = value & 0xffffff;
 const mods = modifiers.filter((_,i)=>(value >>> 24) & (1 << i));
 return [...mods, keycodes.get(base) ?? `HID 0x${base.toString(16).toUpperCase()}`].join(' + ');
}
export function accepts(p:Parameter, value:number):boolean {
 return !Number.isInteger(value) || value < 0 || value > 0xffffffff ? false : p.nil !== undefined ? value === 0 : p.constant !== undefined ? value === p.constant : p.range ? value >= p.range.min && value <= p.range.max : p.layerId !== undefined ? Number.isInteger(value) && value >= 0 : p.hidUsage !== undefined ? ((value >>> 16 & 255) === 7 ? (value & 65535) <= p.hidUsage.keyboardMax : (value >>> 16 & 255) === 12 && (value & 65535) <= p.hidUsage.consumerMax) : false;
}
export function parameters(detail:Detail | undefined, param:'param1'|'param2', first:number):Parameter[] {
 if(!detail) return [];
 return detail.metadata.filter(set=>param==='param1'||set.param1.some(p=>accepts(p,first))||set.param1.length===0).flatMap(set=>set[param]);
}
const compactKeys: Record<string, string> = {
 Backspace: '⌫', Enter: '↵', Space: '␣', 'Caps Lock': 'Caps',
 'Print Screen': 'PrtSc', 'Scroll Lock': 'ScrLk', 'Num Lock': 'Num',
 'Page Up': 'PgUp', 'Page Down': 'PgDn', Insert: 'Ins', Delete: 'Del',
 'L Shift': 'L⇧', 'R Shift': 'R⇧', 'L Ctrl': 'LCtrl', 'R Ctrl': 'RCtrl',
 'L Alt': 'LAlt', 'R Alt': 'RAlt', 'L GUI': 'LGUI', 'R GUI': 'RGUI',
 'Previous track': 'Prev', 'Next track': 'Next', 'Play / Pause': '⏯',
 'Volume +': 'Vol+', 'Volume −': 'Vol−', 'Brightness +': 'Bri+', 'Brightness −': 'Bri−',
};

const compactBehaviors: Record<string, string> = {
 momentarylayer: 'mo', togglelayer: 'tog', tolayer: 'to', layerlock: 'll',
 stickylayer: 'sl', stickykey: 'sk', bluetooth: 'bt', outputselection: 'out',
};

const compactBluetoothCommands: Record<string, string> = {
 'Next Profile': 'BT\nNext',
 'Previous Profile': 'BT\nPrev',
 'Clear Selected Profile': 'BT\nClr',
 'Clear All Profiles': 'BT\nClr All',
};

const compactOutputs: Record<string, string> = {
 'Toggle Outputs': 'Out ↔',
 'USB Output': '→USB',
 'BLE Output': '→BLE',
 'No Output': 'Out ×',
};

export function parameterLabel(value:number, options:Parameter[], layers:{id:number;name:string}[], compact = false):string {
 const p=options.find(p=>accepts(p,value));
 if(p?.hidUsage) {
  const label = keyLabel(value);
  return compact ? label.split(' + ').map(key => compactKeys[key] ?? key).join('+') : label;
 }
 if(p?.layerId && compact) return `L${value}`;
 if(p?.layerId) return `L${value}${layers.find(l=>l.id===value)?.name ? ` · ${layers.find(l=>l.id===value)!.name}`:''}`;
 if(p?.constant !== undefined) return p.name || String(value);
 return String(value);
}
export function bindingLabel(binding:{behaviorId:number;param1:number;param2:number}, detail:Detail|undefined, layers:{id:number;name:string}[], compact = false):string {
 if(!detail && compact) return `?${binding.behaviorId}`;
 if(!detail) return `動作 ID ${binding.behaviorId}（詳細未取得）`;
 if (compact && /^mouse key press$/i.test(detail.displayName)) {
  return parameterLabel(binding.param1, parameters(detail, 'param1', binding.param1), layers, true);
 }
 const name = compact ? compactBehaviors[detail.displayName.toLowerCase().replace(/[ -]/g, '')] ?? detail.displayName : detail.displayName;
 if(!detail.metadata.length && (binding.param1 || binding.param2)) {
  return compact ? name : `${name} · P1 ${binding.param1} · P2 ${binding.param2}`;
 }
 const p1=parameters(detail,'param1',binding.param1), p2=parameters(detail,'param2',binding.param1);
 const a=parameterLabel(binding.param1,p1,layers,compact), b=parameterLabel(binding.param2,p2,layers,compact);
 if (compact && /^bluetooth$/i.test(detail.displayName)) {
  const profile = `BT${binding.param2 + 1}`;
  if (a === 'Select Profile' && p2.some(option => accepts(option, binding.param2))) return profile;
  if (a === 'Disconnect Profile' && p2.some(option => accepts(option, binding.param2))) return `${profile}\nDisc`;
  if (Object.hasOwn(compactBluetoothCommands, a)) return compactBluetoothCommands[a];
 }
 if (compact && /^output selection$/i.test(detail.displayName) && Object.hasOwn(compactOutputs, a)) {
  return compactOutputs[a];
 }
 if(/^(mod|layer)[ -]?tap$/i.test(detail.displayName)) return `● ${b}  ▬ ${a}`;
 const values=[p1.some(p=>!p.nil)?a:'',p2.some(p=>!p.nil)?b:''].filter(Boolean);
 if(/^key[ -]?press$/i.test(detail.displayName)) return values.join(' · ') || detail.displayName;
 if(/^transparent$/i.test(detail.displayName)) return '▽';
 if(/^(none|no operation)$/i.test(detail.displayName)) return '—';
 return [name,...values].join(compact ? ' ' : ' · ');
}
export function defaultParameter(options:Parameter[], layers:{id:number}[]):number {
 const p=options[0];
 return p?.constant ?? p?.range?.min ?? (p?.layerId ? layers[0]?.id ?? 0 : p?.hidUsage ? (p.hidUsage.keyboardMax>=4 ? 0x70004 : 0xc0000) : 0);
}

/** Expand keycap notation where there is room for words. */
export function describeBinding(label: string): string {
  if (label === "▽") return "下のレイヤーを使用";
  if (label === "—") return "動作なし";
  return label.replace(/^● /, "単押し ").replace("  ▬ ", "、長押し ");
}

const searchAliases: Record<string, string> = {
  Enter: "改行 エンター return", Space: "空白 スペース", Backspace: "削除", Delete: "削除",
  "→": "矢印 右 right", "←": "矢印 左 left", "↑": "矢印 上 up", "↓": "矢印 下 down",
  "L GUI": "command cmd win ⌘ 左", "R GUI": "command cmd win ⌘ 右",
  "L Alt": "option ⌥ 左", "R Alt": "option ⌥ 右",
  "Volume +": "音量 上げる", "Volume −": "音量 下げる", Mute: "消音 ミュート",
  "Brightness +": "輝度 明るさ 上げる", "Brightness −": "輝度 明るさ 下げる",
  "Next track": "次の曲", "Previous track": "前の曲", "Play / Pause": "再生 一時停止", Stop: "停止",
};

function searchText(text: string) {
  return text.normalize("NFKC").toLowerCase().replaceAll("−", "-").replace(/\s/g, "");
}

export function matchesKeySearch(label: string, query: string) {
  const term = searchText(query);
  return [label, compactKeys[label], searchAliases[label]].some(value => value && searchText(value).includes(term));
}
