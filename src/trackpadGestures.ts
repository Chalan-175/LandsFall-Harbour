// LandsFall gesture_position_processor in boards/shields/landsfall/landsfall.dtsi.
export const landsfallPhysicalKeyCount = 50;
export const gestureDirections = [
  { label: "左", arrow: "←" },
  { label: "上", arrow: "↑" },
  { label: "下", arrow: "↓" },
  { label: "右", arrow: "→" },
] as const;
export const gestureGroups = [3, 4].map((fingers, group) => ({
  fingers,
  gestures: gestureDirections.map((direction, index) => ({
    ...direction,
    position: landsfallPhysicalKeyCount + group * gestureDirections.length + index,
  })),
}));

// Display order differs from the firmware position order above.
export const gestureRows = [1, 2, 0, 3].map(index => ({
  ...gestureDirections[index],
  assignments: gestureGroups.map(group => ({ fingers: group.fingers, ...group.gestures[index] })),
}));

export function hasGestureBindings(bindingCount: number) {
  return bindingCount === 58 || hasExtendedGestureBindings(bindingCount);
}


export const extendedGestureBindingCount = 72;
export const rotationGestureBindingCount = 74;
export const legacyTipTapBindingCount = 76;
export const directionalTipTapBindingCount = 78;
export const tipTapPositions = [[74, 75], [76, 77]] as const;

export function hasExtendedGestureBindings(bindingCount: number) {
  return bindingCount === extendedGestureBindingCount || bindingCount === rotationGestureBindingCount ||
    bindingCount === legacyTipTapBindingCount || bindingCount === directionalTipTapBindingCount;
}
export const extendedGestureGroups = [
  { title: "辺", labels: ["上辺・左", "上辺・右", "下辺・左", "下辺・右",
    "左辺・上", "左辺・下", "右辺・上", "右辺・下"], first: 58 },
  { title: "角から中心へ", labels: ["左上", "右上", "左下", "右下"], first: 66 },
  { title: "ピンチ", labels: ["ピンチイン", "ピンチアウト"], first: 70 },
  { title: "2本指回転", labels: ["時計回り", "反時計回り"], first: 72 },
].map(({ title, labels, first }) => ({
  title,
  gestures: labels.map((label, index) => ({ label, position: first + index })),
}));


export const gestureRegionPositions = [
  [58, 59], [60, 61], [62, 63], [64, 65], [66], [67], [68], [69],
] as const;

export function gestureRegionIndex(position: number) {
  return gestureRegionPositions.findIndex(group => group.some(value => value === position));
}

export function gestureSettingsIndices(position: number) {
  const index = position - landsfallPhysicalKeyCount;
  if (index < 8) {
    const axis = index % 4 === 0 || index % 4 === 3 ? 0 : 1;
    return { mode: index, sensitivity: Math.floor(index / 4) * 2 + axis };
  }
  if (index < 16) {
    const edge = Math.floor((index - 8) / 2);
    return { mode: 8 + edge, sensitivity: 4 + edge };
  }
  return { mode: index - 4, sensitivity: index < 20 ? index - 8 : index < 22 ? 12 : 13 };
}

export function gestureName(position: number, mirrored: boolean) {
  if (position < 58) {
    const group = gestureGroups[Math.floor((position - 50) / 4)];
    const direction = group?.gestures.find(gesture => gesture.position === position)?.label;
    return `${group.fingers}本指スワイプ・${direction}`;
  }
  if (mirrored && position >= 62 && position <= 69) {
    return ["外側・上", "外側・下", "内側・上", "内側・下",
      "外側上の角", "内側上の角", "外側下の角", "内側下の角"][position - 62];
  }
  const tapGroup = tipTapGroupIndex(position);
  if (tapGroup >= 0) return `${tapGroup + 2}本指 TipTap・${position === tipTapPositions[tapGroup][0] ? "内側" : "外側"}`;
  return extendedGestureGroups.flatMap(group => group.gestures).find(gesture => gesture.position === position)?.label ?? "";
}

export function isPinchGesture(position: number) {
  return position === 70 || position === 71;
}

export function isRotationGesture(position: number) {
  return position === 72 || position === 73;
}

function tipTapGroupIndex(position: number) {
  return tipTapPositions.findIndex(pair => pair.some(item => item === position));
}

export function isTipTapGesture(position: number) {
  return tipTapGroupIndex(position) >= 0;
}

export function gesturePair(position: number): readonly number[] {
  if (position >= 50 && position < 58) {
    const start = position < 54 ? 50 : 54;
    const direction = position - start;
    return direction === 0 || direction === 3 ? [start, start + 3] : [start + 1, start + 2];
  }
  const region = gestureRegionIndex(position);
  if (region >= 0) return gestureRegionPositions[region];
  if (isPinchGesture(position)) return [70, 71];
  if (isRotationGesture(position)) return [72, 73];
  const tapGroup = tipTapGroupIndex(position);
  if (tapGroup >= 0) return tipTapPositions[tapGroup];
  return [position];
}

export function gesturePairName(position: number, mirrored: boolean) {
  const [first, second] = gesturePair(position);
  if (second === undefined) return gestureName(first, mirrored);
  if (isPinchGesture(first)) return "ピンチ";
  if (isRotationGesture(first)) return "2本指回転";
  if (isTipTapGesture(first)) return gestureName(first, mirrored).split("・")[0];
  const [name] = gestureName(first, mirrored).split("・");
  return `${name}・${[50, 54, 58, 60].includes(first) ? "左右" : "上下"}`;
}

export function gestureDirectionName(position: number, mirrored: boolean) {
  const name = gestureName(position, mirrored);
  if (gesturePair(position).length === 1) return "動作";
  return name.split("・").at(-1) ?? name;
}

export function enabledGesturePads(mask: number | null) {
  return (["左", "右"] as const).filter((_, index) => ((mask ?? 0) & (1 << index)) !== 0);
}

// The name picker and the diagram-less fallback must offer exactly the
// assignments supported by this keymap and firmware, including legacy TipTap.
export function gestureTargets({ showRotation, showExtended, threeFingerDrag, mirrored, tipTapBindingCount }: {
  showRotation: boolean; showExtended: boolean; threeFingerDrag: boolean; mirrored: boolean; tipTapBindingCount: number;
}) {
  const targets: { positions: readonly number[]; name: string }[] = [];
  const end = showRotation ? rotationGestureBindingCount : showExtended ? extendedGestureBindingCount : 58;
  for (let position = landsfallPhysicalKeyCount; position < end; position++) {
    if (threeFingerDrag && position < 54) {
      if (position === landsfallPhysicalKeyCount) {
        targets.push({ positions: gestureGroups[0].gestures.map(item => item.position), name: "3本指ドラッグ" });
      }
      continue;
    }
    const positions = gesturePair(position);
    if (positions[0] === position) targets.push({ positions, name: gesturePairName(position, mirrored) });
  }
  for (const positions of tipTapPositions) {
    if (positions[0] >= tipTapBindingCount) continue;
    targets.push({ positions, name: tipTapBindingCount === directionalTipTapBindingCount
      ? gesturePairName(positions[0], mirrored) : "TipTap" });
  }
  return targets;
}
