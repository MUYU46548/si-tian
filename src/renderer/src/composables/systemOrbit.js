/**
 * 单恒星系行星轨道布局（确定性算法，批次 B4 抽取为共享 composable）
 *
 * 与原 SystemView.applyLayout / createPlanet 内联公式逐一等价：
 *   orbit = floor(pIdx / 3) + 1        每圈 3 颗，轨道号从 1 起
 *   posInOrbit = pIdx % 3
 *   angle = (posInOrbit / 3) * 2π + orbit * 0.4
 *   orbitRadius = 40 + orbit * 35
 *
 * 禁止在此引入随机数（渲染抖动红线）。
 */

export function planetOrbitLayout(pIdx) {
  const orbit = Math.floor(pIdx / 3) + 1;
  const posInOrbit = pIdx % 3;
  const angle = (posInOrbit / 3) * Math.PI * 2 + orbit * 0.4;
  const orbitRadius = 40 + orbit * 35;
  return { orbit, posInOrbit, angle, orbitRadius };
}

// 轨道环绘制参数（与 SystemView.drawSystemOrbits 一致：40 起步、步长 35）
export const ORBIT_RING_START = 40;
export const ORBIT_RING_STEP = 35;

// 轨道透视压缩系数（y 方向 ×0.42）：`星系视图1` 的轨道是**同心椭圆**不是正圆。
// 2026-12-25 ③ 抽到这里做**唯一来源**：域内 SystemsView 与单系 SystemDetailView 共用同一常量——
// 轨道环、行星落点、拖拽吸附、行星名切向全吃这一个值（画在哪就命中在哪；不许两边各写一份）。
export const ORBIT_PERSPECTIVE = 0.42;

// 拖拽轨道吸附：标准轨道槽 = 40 + 35×n（与 planetOrbitLayout 的 orbitRadius 同族）。
export const ORBIT_SNAP_THRESHOLD = 12;
export function snapOrbitRadius(r) {
  const n = Math.round((r - ORBIT_RING_START) / ORBIT_RING_STEP);
  return Math.max(ORBIT_RING_START, ORBIT_RING_START + Math.max(0, n) * ORBIT_RING_STEP);
}

/**
 * `userMoved` 旧坐标识别（2026-12-25 尾巴）：椭圆透视**之前**拖出来的坐标按**正圆**存
 * （dx = cos·r, dy = sin·r）；直接当椭圆坐标画会掉在轨道圈外、半径也被放大。
 * 只读换算、不写盘：正圆半径比椭圆反解半径更贴标准轨道槽（且贴槽）→ 认它按圆算，
 * y 乘透视系数 → 落回同角度的椭圆。返回 { legacy, x, y, radius }（x 不变）。
 * **唯一实现**：单系 2D（SystemDetailView）与域内 2D（SystemView）共用。
 */
export function legacyOrbitPoint(dx, dy, perspective = ORBIT_PERSPECTIVE) {
  const flatR = Math.hypot(dx, dy);
  const perspR = Math.hypot(dx, dy / perspective);
  const flatOff = Math.abs(flatR - snapOrbitRadius(flatR));
  const perspOff = Math.abs(perspR - snapOrbitRadius(perspR));
  if (flatOff < perspOff && flatOff < ORBIT_SNAP_THRESHOLD) {
    return { legacy: true, x: dx, y: dy * perspective, radius: flatR };
  }
  return { legacy: false, x: dx, y: dy, radius: perspR };
}

// 行星配色/半径（与原 SystemView 本地常量一致，抽取共享避免两视图漂移）
const PLANET_COLORS = { planet: '#5cb85c', city: '#f0ad4e', town: '#d9853b', location: '#888888' };
const PLANET_RADII = { planet: 7, city: 5, town: 4, location: 3 };

export function getPlanetColor(layer) {
  return PLANET_COLORS[layer] || '#888888';
}

// A2: 支持 per-node 大小覆盖（存储在 geodata.json 的 sizeOverride 字段）
export function getPlanetRadius(layer, node) {
  if (node?.sizeOverride && node.sizeOverride > 0) return node.sizeOverride;
  return PLANET_RADII[layer] || 3;
}

// 恒星半径（A2：支持覆盖）
const STAR_RADIUS = 16;
export function getStarRadius(node) {
  if (node?.sizeOverride && node.sizeOverride > 0) return node.sizeOverride;
  return STAR_RADIUS;
}

// 恒星光谱类型配色（Morgan-Keenan 分类，按温度从高到低 O→M）
export const STAR_COLORS = {
  O: { center: '#9bb0ff', mid: '#4a6fff', outer: '#2a4fcf', glow: '#4a6fff' },
  B: { center: '#aabfff', mid: '#5a8fff', outer: '#3a6fdf', glow: '#5a8fff' },
  A: { center: '#cad7ff', mid: '#8faaff', outer: '#6f8adf', glow: '#8faaff' },
  F: { center: '#f8f7ff', mid: '#c8d8ff', outer: '#a8b8df', glow: '#c8d8ff' },
  G: { center: '#ffd2a1', mid: '#ff9933', outer: '#cc6600', glow: '#ff9933' },
  K: { center: '#ffcc6f', mid: '#ff7700', outer: '#cc4400', glow: '#ff7700' },
  M: { center: '#ff6666', mid: '#cc0000', outer: '#990000', glow: '#cc0000' },
  // 2027-01-02 恒星类型补全（对齐 Stellaris / Celestia / SpaceEngine 的恒星家族）：
  WD: { center: '#f4f8ff', mid: '#b9c8e6', outer: '#6f7fa6', glow: '#cfe0ff' },   // 白矮星（小、白蓝、亮）
  RG: { center: '#ffdcae', mid: '#ff7a3c', outer: '#8a2a12', glow: '#ff6a2c' },   // 红巨星（大、橙红）
  BD: { center: '#d9a07a', mid: '#7a3f36', outer: '#2a1512', glow: '#b56a4a' },   // 褐矮星（小、暗红褐）
  // 特殊天体（G4）：不是光谱型，是稀有天体（黑洞吸积盘紫 / 中子星极亮青白 / 脉冲星青白）
  BH: { center: '#b388ff', mid: '#5b2ea6', outer: '#140a2a', glow: '#8b5cf6' },
  NS: { center: '#eafcff', mid: '#7fd8ff', outer: '#2f7fc4', glow: '#a5e9ff' },
  PSR: { center: '#f4fdff', mid: '#9fe8ff', outer: '#2f7fc4', glow: '#7fdcff' },
};

// 光谱类型 / 特殊天体选项（编辑面板与恒星卡共用唯一来源）
// （视觉半径 / 光晕倍数在 utils/system3dScene.js 的 STAR_LOOKS 里，按 starType 一处定义）
export const STAR_TYPES = [
  { key: 'O', label: 'O型（蓝星）' },
  { key: 'B', label: 'B型（蓝白星）' },
  { key: 'A', label: 'A型（白星）' },
  { key: 'F', label: 'F型（黄白星）' },
  { key: 'G', label: 'G型（黄星）' },
  { key: 'K', label: 'K型（橙星）' },
  { key: 'M', label: 'M型（红星）' },
  { key: 'WD', label: '白矮星' },
  { key: 'RG', label: '红巨星' },
  { key: 'BD', label: '褐矮星' },
  { key: 'NS', label: '中子星（特殊天体）' },
  { key: 'PSR', label: '脉冲星（特殊天体）' },
  { key: 'BH', label: '黑洞（特殊天体）' },
];

export function getStarColor(starType) {
  return STAR_COLORS[starType] || STAR_COLORS.G;
}

// ===== 罗马数字轨道排序（标准化命名 衡佑Ⅲ / 津廊Ⅵd / 衡佑Ⅲa） =====
// 轨道顺序应来自世界观数据（罗马数字），而非文件扫描顺序；无数字者保持原序（稳定排序）
const ROMAN_CHARS = { 'Ⅰ': 1, 'Ⅱ': 2, 'Ⅲ': 3, 'Ⅳ': 4, 'Ⅴ': 5, 'Ⅵ': 6, 'Ⅶ': 7, 'Ⅷ': 8, 'Ⅸ': 9, 'Ⅹ': 10, 'Ⅺ': 11, 'Ⅻ': 12 };

function asciiRomanValue(tok) {
  const V = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  let total = 0;
  for (let i = 0; i < tok.length; i++) {
    const v = V[tok[i]];
    const next = V[tok[i + 1]] || 0;
    total += v < next ? -v : v;
  }
  return total;
}

// 从 displayName/name/tags 提取轨道序号（首个罗马数字）；无则 Infinity
export function planetOrbitOrderKey(node) {
  const sources = [node.displayName, node.name, ...(node.tags || [])];
  for (const s of sources) {
    if (!s) continue;
    for (const ch of s) {
      if (ROMAN_CHARS[ch]) return ROMAN_CHARS[ch];
    }
  }
  for (const s of sources) {
    if (!s) continue;
    const m = s.match(/(?:^|[^A-Za-z])([IVXLC]{1,6})(?![A-Za-z])/);
    if (m) {
      const v = asciiRomanValue(m[1]);
      if (v > 0) return v;
    }
  }
  return Infinity;
}

// 稳定排序：按轨道序号升序，同号（含卫星 Ⅲa）保持原相对顺序
export function sortPlanetsByOrbit(list) {
  return list
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (planetOrbitOrderKey(a.p) - planetOrbitOrderKey(b.p)) || (a.i - b.i))
    .map(x => x.p);
}
