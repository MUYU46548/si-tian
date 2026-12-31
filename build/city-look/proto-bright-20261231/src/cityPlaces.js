/**
 * cityPlaces.js —— 城市地点层（地标建筑 / POI / 地名文字）确定性生成器
 *
 * ⚠️ 纯函数模块：无 DOM / 无 store / 无 IPC。输入 cityDoc，输出三条同构层数组。
 *
 * 口径（方寸问卷 1225-sitian-city-port-s2 批复，2026-12-25；2026-12-27 续：现代城 + 彩色 POI + 路名沿线）：
 *   - T1=D：POI 数百个（带图标/颜色/可检索可快速跳转）+ 地名文字上百条 + 地标建筑 ≤50 个；
 *     三层都写进 cityDoc 对应层，再由 cityDocToArea 落进 AreaMap 的 markers/texts 容器。
 *   - 2026-12-27：POI 带 color（彩色圆标）；街名 labels 带 roadId（渲染层沿路排字“路名沿线”）；
 *     现代/未来城（era=modern）用现代地标与 POI 词表。
 *
 * 命名：自有确定性词表（不读 Obsidian / OFMP 私有格式；产品模块只吃自家代码写出的数据形状）。
 * 坐标：cityDoc 局部米制、中心原点、y 向上（与 blocks/roads 同系）。
 * 确定性：同一份 doc（seed + 几何）→ 逐字节一致；同 seed 同参数重生成 id 稳定。
 */

import { parcelSeedInt, ihash } from './cityParcels.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** 稳定对象 ID：几何坐标 + 序号散列（与 cityProto.stableId 同口径；不再用数组下标） */
function sid(prefix, x, y, salt) {
  let h = 2166136261 >>> 0;
  for (const v of [Math.round(x * 100) | 0, Math.round(y * 100) | 0, salt | 0]) {
    h ^= v >>> 0; h = Math.imul(h, 16777619) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h ^= h >>> 15;
  }
  return `${prefix}-${(h >>> 0).toString(36)}`;
}
const PREFIX = ['东', '西', '南', '北', '中', '上', '下', '新', '古', '青', '石', '柳',
  '云', '金', '玉', '白', '长', '安', '永', '定', '兴', '宁', '清', '明', '崇', '仁', '义', '礼', '智', '信'];
const SURNAME = ['张', '李', '王', '陈', '赵', '刘', '孙', '周', '吴', '郑', '冯', '褚',
  '卫', '蒋', '沈', '韩', '杨', '朱', '秦', '尤', '许', '何', '吕', '施', '孔', '曹', '严', '华'];
const MODERN_WORDS = ['望江', '云栖', '星河', '滨河', '曙光', '和平', '中山', '解放', '人民', '金融',
  '科技', '临港', '朝阳', '长宁', '锦绣', '青禾', '环城', '北辰', '南湖', '东港'];

/** 重点地标模板（带体量/职能；图标名 ∈ canvasIcon.js 的 CANVAS_ICON_PATHS） */
const LANDMARK_TEMPLATES = [
  { kind: 'yamen', name: '衙署', icon: 'building', zone: 'core' },
  { kind: 'temple', name: '文庙', icon: 'church', zone: 'core' },
  { kind: 'tower', name: '鼓楼', icon: 'castle', zone: 'core' },
  { kind: 'market', name: '东市', icon: 'store', zone: 'core' },
  { kind: 'market', name: '西市', icon: 'store', zone: 'core' },
  { kind: 'temple', name: '城隍庙', icon: 'church', zone: 'core' },
  { kind: 'granary', name: '常平仓', icon: 'archive', zone: 'core' },
  { kind: 'academy', name: '书院', icon: 'home', zone: 'core' },
  { kind: 'tower', name: '钟楼', icon: 'castle', zone: 'core' },
  { kind: 'temple', name: '武庙', icon: 'shield', zone: 'core' },
  { kind: 'shrine', name: '社稷坛', icon: 'flame', zone: 'core' },
  { kind: 'yamen', name: '巡检司', icon: 'building', zone: 'core' },
  { kind: 'market', name: '南市', icon: 'store', zone: 'mid' },
  { kind: 'market', name: '北市', icon: 'store', zone: 'mid' },
  { kind: 'gate', name: '东门', icon: 'door-open', zone: 'edge' },
  { kind: 'gate', name: '西门', icon: 'door-open', zone: 'edge' },
  { kind: 'gate', name: '南门', icon: 'door-open', zone: 'edge' },
  { kind: 'gate', name: '北门', icon: 'door-open', zone: 'edge' },
  { kind: 'temple', name: '东岳庙', icon: 'church', zone: 'mid' },
  { kind: 'temple', name: '天后宫', icon: 'church', zone: 'mid' },
  { kind: 'tower', name: '望火楼', icon: 'castle', zone: 'mid' },
  { kind: 'granary', name: '广济仓', icon: 'archive', zone: 'mid' },
  { kind: 'yamen', name: '驿馆', icon: 'building', zone: 'mid' },
  { kind: 'academy', name: '县学', icon: 'home', zone: 'mid' },
  { kind: 'other', name: '织造局', icon: 'factory', zone: 'mid' },
  { kind: 'other', name: '药局', icon: 'package', zone: 'mid' },
  { kind: 'shrine', name: '先贤祠', icon: 'flame', zone: 'mid' },
  { kind: 'temple', name: '观音阁', icon: 'church', zone: 'mid' },
  { kind: 'gate', name: '水门', icon: 'door-open', zone: 'edge' },
  { kind: 'dock', name: '官渡', icon: 'anchor', zone: 'edge' },
  { kind: 'other', name: '演武场', icon: 'swords', zone: 'edge' },
  { kind: 'granary', name: '义仓', icon: 'archive', zone: 'edge' },
  { kind: 'temple', name: '关帝庙', icon: 'church', zone: 'edge' },
  { kind: 'temple', name: '龙王庙', icon: 'church', zone: 'edge' },
  { kind: 'shrine', name: '文昌阁', icon: 'star', zone: 'mid' },
  { kind: 'other', name: '善堂', icon: 'home', zone: 'mid' },
  { kind: 'other', name: '驿亭', icon: 'route', zone: 'edge' },
  { kind: 'other', name: '碑亭', icon: 'map-pin', zone: 'mid' },
  { kind: 'other', name: '贡院', icon: 'building', zone: 'core' },
  { kind: 'temple', name: '清真寺', icon: 'church', zone: 'mid' },
];

/** 现代城地标（市政/文化/交通/医疗/体育/商业/公园） */
const MODERN_LANDMARKS = [
  { kind: 'civic', name: '市政厅', icon: 'building', zone: 'core' },
  { kind: 'civic', name: '图书馆', icon: 'layers', zone: 'core' },
  { kind: 'civic', name: '博物馆', icon: 'archive', zone: 'core' },
  { kind: 'station', name: '中央车站', icon: 'route', zone: 'core' },
  { kind: 'civic', name: '大剧院', icon: 'star', zone: 'core' },
  { kind: 'civic', name: '美术馆', icon: 'gem', zone: 'core' },
  { kind: 'civic', name: '科技馆', icon: 'sparkles', zone: 'core' },
  { kind: 'civic', name: '会展中心', icon: 'building', zone: 'core' },
  { kind: 'civic', name: '大学', icon: 'layers', zone: 'mid' },
  { kind: 'hospital', name: '市立医院', icon: 'shield', zone: 'mid' },
  { kind: 'hospital', name: '儿童医院', icon: 'shield', zone: 'mid' },
  { kind: 'stadium', name: '体育场', icon: 'flag', zone: 'mid' },
  { kind: 'tower', name: '电视塔', icon: 'castle', zone: 'core' },
  { kind: 'mall', name: '中央商场', icon: 'store', zone: 'core' },
  { kind: 'mall', name: '百货大楼', icon: 'store', zone: 'mid' },
  { kind: 'hotel', name: '国际酒店', icon: 'bed', zone: 'core' },
  { kind: 'mall', name: '步行街', icon: 'store', zone: 'core' },
  { kind: 'civic', name: '警察局', icon: 'shield', zone: 'mid' },
  { kind: 'civic', name: '消防站', icon: 'flame', zone: 'mid' },
  { kind: 'civic', name: '邮政总局', icon: 'package', zone: 'mid' },
  { kind: 'park', name: '中央公园', icon: 'tree', zone: 'mid' },
  { kind: 'park', name: '滨河公园', icon: 'tree', zone: 'edge' },
  { kind: 'park', name: '植物园', icon: 'tree', zone: 'edge' },
  { kind: 'dock', name: '客运码头', icon: 'anchor', zone: 'edge' },
  { kind: 'station', name: '东站', icon: 'route', zone: 'edge' },
  { kind: 'station', name: '西站', icon: 'route', zone: 'edge' },
  { kind: 'tower', name: '金融中心', icon: 'building', zone: 'core' },
  { kind: 'tower', name: '国际中心', icon: 'building', zone: 'core' },
  { kind: 'mall', name: '夜市', icon: 'store', zone: 'mid' },
  { kind: 'civic', name: '文化宫', icon: 'building', zone: 'mid' },
];

/** POI 类别（数百个小图标点；图标名全部在 canvasIcon.js 有实现；color = 彩色圆标底色） */
const POI_CATEGORIES = [
  { kind: 'shop', label: '铺', icon: 'store', weight: 16, color: '#d08a3e' },
  { kind: 'inn', label: '客栈', icon: 'bed', weight: 8, color: '#7d6dc0' },
  { kind: 'tavern', label: '酒肆', icon: 'table', weight: 10, color: '#c65a44' },
  { kind: 'tea', label: '茶肆', icon: 'shop', weight: 9, color: '#4f9a6a' },
  { kind: 'apothecary', label: '药铺', icon: 'package', weight: 7, color: '#3c8d8a' },
  { kind: 'smith', label: '铁匠铺', icon: 'factory', weight: 6, color: '#6f7076' },
  { kind: 'books', label: '书肆', icon: 'layers', weight: 5, color: '#4b6cb7' },
  { kind: 'grain', label: '粮行', icon: 'archive', weight: 7, color: '#b18c3c' },
  { kind: 'cloth', label: '布庄', icon: 'shop', weight: 7, color: '#b25a87' },
  { kind: 'shrine', label: '小祠', icon: 'flame', weight: 6, color: '#9b6b3f' },
  { kind: 'well', label: '井亭', icon: 'droplet', weight: 6, color: '#3f86b0' },
  { kind: 'house', label: '宅', icon: 'home', weight: 10, color: '#8f8b7b' },
  { kind: 'stable', label: '马厩', icon: 'fence', weight: 4, color: '#8c7452' },
  { kind: 'warehouse', label: '货栈', icon: 'package', weight: 5, color: '#7d6b58' },
  { kind: 'bridge', label: '桥', icon: 'route', weight: 3, color: '#5f7f95' },
  { kind: 'garden', label: '园', icon: 'tree', weight: 4, color: '#4f8f5a' },
];

/** 现代城 POI 配色：只有 7 类低饱和色（2026-12-30 问卷 S3：收掉 22 色满屏彩点） */
const MODERN_POI_PAL = {
  food: '#c97a55', retail: '#c6a04f', health: '#c65b55', edu: '#6f8fc0',
  transit: '#4b93a0', office: '#7b8a9b', leisure: '#6fa36b',
};
/** 现代城 POI 类别（咖啡/餐厅/地铁/医院/银行…）——颜色只挂 7 类 */
const MODERN_POI_CATEGORIES = [
  { kind: 'cafe', label: '咖啡', icon: 'table', weight: 12, color: MODERN_POI_PAL.food },
  { kind: 'restaurant', label: '餐厅', icon: 'table', weight: 12, color: MODERN_POI_PAL.food },
  { kind: 'bakery', label: '面包房', icon: 'shop', weight: 6, color: MODERN_POI_PAL.food },
  { kind: 'market', label: '超市', icon: 'store', weight: 8, color: MODERN_POI_PAL.retail },
  { kind: 'bank', label: '银行', icon: 'building', weight: 7, color: MODERN_POI_PAL.office },
  { kind: 'hotel', label: '酒店', icon: 'bed', weight: 6, color: MODERN_POI_PAL.leisure },
  { kind: 'hospital', label: '医院', icon: 'shield', weight: 4, color: MODERN_POI_PAL.health },
  { kind: 'pharmacy', label: '药店', icon: 'package', weight: 5, color: MODERN_POI_PAL.health },
  { kind: 'school', label: '学校', icon: 'layers', weight: 5, color: MODERN_POI_PAL.edu },
  { kind: 'bookstore', label: '书店', icon: 'layers', weight: 4, color: MODERN_POI_PAL.retail },
  { kind: 'metro', label: '地铁站', icon: 'route', weight: 5, color: MODERN_POI_PAL.transit },
  { kind: 'bus', label: '公交站', icon: 'route', weight: 6, color: MODERN_POI_PAL.transit },
  { kind: 'parking', label: '停车场', icon: 'map-pin', weight: 5, color: MODERN_POI_PAL.transit },
  { kind: 'police', label: '派出所', icon: 'shield', weight: 3, color: MODERN_POI_PAL.office },
  { kind: 'post', label: '邮局', icon: 'package', weight: 3, color: MODERN_POI_PAL.office },
  { kind: 'cinema', label: '影院', icon: 'star', weight: 4, color: MODERN_POI_PAL.leisure },
  { kind: 'gym', label: '健身房', icon: 'swords', weight: 4, color: MODERN_POI_PAL.leisure },
  { kind: 'park', label: '公园', icon: 'tree', weight: 5, color: MODERN_POI_PAL.leisure },
  { kind: 'dock', label: '码头', icon: 'anchor', weight: 2, color: MODERN_POI_PAL.transit },
  { kind: 'office', label: '写字楼', icon: 'building', weight: 9, color: MODERN_POI_PAL.office },
  { kind: 'factory', label: '工厂', icon: 'factory', weight: 5, color: MODERN_POI_PAL.office },
  { kind: 'temple', label: '寺观', icon: 'church', weight: 3, color: MODERN_POI_PAL.leisure },
];

/** 现代城地标场地（由 cityModern 的 block.site 落成；先占整块街坊，不叠在楼上） */
const MODERN_SITE_DEFS = {
  park: { kind: 'park', name: '中央公园', icon: 'tree' },
  park_second: { kind: 'park', name: '望江公园', icon: 'tree' },
  park_riverside: { kind: 'park', name: '滨河公园', icon: 'tree' },
  stadium: { kind: 'stadium', name: '体育场', icon: 'flag' },
  station: { kind: 'station', name: '中央车站', icon: 'route' },
  hospital: { kind: 'hospital', name: '市立医院', icon: 'shield' },
  university: { kind: 'university', name: '大学', icon: 'layers' },
  mall: { kind: 'mall', name: '中央商场', icon: 'store' },
  civic: { kind: 'civic', name: '市政厅', icon: 'building' },
  library: { kind: 'library', name: '图书馆', icon: 'layers' },
  tower: { kind: 'tower', name: '电视塔', icon: 'castle' },
  tower_finance: { kind: 'tower', name: '金融中心', icon: 'building' },
  tower_intl: { kind: 'tower', name: '国际中心', icon: 'building' },
  tower_tv: { kind: 'tower', name: '电视塔', icon: 'castle' },
};

/** kind → 默认圆标颜色（手建 POI / 渲染兜底共用） */
export const POI_KIND_COLOR = (() => {
  const m = {};
  for (const c of POI_CATEGORIES.concat(MODERN_POI_CATEGORIES)) if (!m[c.kind]) m[c.kind] = c.color;
  return m;
})();

const makeBag = (cats) => {
  const bag = [];
  cats.forEach((c, i) => { for (let k = 0; k < c.weight; k++) bag.push(i); });
  return bag;
};
const POI_BAG = makeBag(POI_CATEGORIES);
const MODERN_POI_BAG = makeBag(MODERN_POI_CATEGORIES);

function uniqName(base, used, idx) {
  if (!used.has(base)) { used.add(base); return base; }
  const alt = `${base}·${idx + 1}`;
  if (!used.has(alt)) { used.add(alt); return alt; }
  let n = 2;
  while (used.has(`${base}·${n}`)) n++;
  const out = `${base}·${n}`;
  used.add(out);
  return out;
}

/** 现代城命名：重名就换一个词，绝不加「·数字」后缀（问卷 S3：整城档 0 条带编号的名字） */
function uniqModernName(prefixIdx, suffix, used) {
  const n = MODERN_WORDS.length;
  for (let t = 0; t < n; t++) {
    const nm = MODERN_WORDS[((prefixIdx % n) + n + t * 3) % n] + suffix;
    if (!used.has(nm)) { used.add(nm); return nm; }
  }
  return MODERN_WORDS[((prefixIdx % n) + n) % n] + suffix;
}

/** 区域分层：按距城心半径分 core / mid / edge */
function zoneOf(cx, cy, extent) {
  const r = Math.hypot(cx, cy) / Math.max(1, extent);
  return r < 0.42 ? 'core' : (r < 0.76 ? 'mid' : 'edge');
}

/** 点是否在凸多边形内（射线法；街区被河岸裁成凸多边形后，抖动落点不能落到河面上） */
function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (((a[1] > y) !== (b[1] > y)) && (x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])) inside = !inside;
  }
  return inside;
}

/** 在街区内取一个确定性的落点（质心附近抖动，必须仍落在街区内 — 裁过河岸的街区包围盒中心可能在河上） */
function pointInBlock(b, h1, h2) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of b.poly) {
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  const cx = Number.isFinite(b.center && b.center[0]) ? b.center[0] : (x0 + x1) / 2;
  const cy = Number.isFinite(b.center && b.center[1]) ? b.center[1] : (y0 + y1) / 2;
  // 现代大街区要铺满整块（古城小街区只抖 ~12m，避免跨出街坊）
  const capX = b.modern ? (x1 - x0) * 0.36 : 12;
  const capY = b.modern ? (y1 - y0) * 0.36 : 12;
  const dx = (h1 - 0.5) * Math.min(capX, (x1 - x0) * 0.45);
  const dy = (h2 - 0.5) * Math.min(capY, (y1 - y0) * 0.45);
  if (pointInPoly(b.poly, cx + dx, cy + dy)) return [cx + dx, cy + dy];
  if (pointInPoly(b.poly, cx + dx * 0.4, cy + dy * 0.4)) return [cx + dx * 0.4, cy + dy * 0.4];
  if (pointInPoly(b.poly, cx, cy)) return [cx, cy];
  let sx = 0, sy = 0;
  for (const p of b.poly) { sx += p[0]; sy += p[1]; }
  return [sx / b.poly.length, sy / b.poly.length];
}

function roadMidAndGrade(road) {
  const pts = road.pts || [];
  if (pts.length < 2) return [0, 0];
  // 取最长可见段的中点附近（避免落在拐角）
  let bi = 0, bl = -1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const L = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (L > bl) { bl = L; bi = i; }
  }
  return [(pts[bi][0] + pts[bi + 1][0]) / 2, (pts[bi][1] + pts[bi + 1][1]) / 2];
}

const GRADE_ORDER = { arterial: 0, main: 1, highway: 2, river: 3, outer: 4, lane: 5 };

/**
 * 生成城市地点层。
 * @param {object} doc cityDoc（含 frame/params/layers.blocks/layers.roads）
 * @returns {{landmarks:Array, pois:Array, labels:Array}}
 */
export function generateCityPlaces(doc) {
  const L = (doc && doc.layers) || {};
  const era = (doc && doc.params && doc.params.era) || (doc && doc.meta && doc.meta.era) || 'stone';
  const isModern = era === 'modern';
  const allBlocks = Array.isArray(L.blocks) ? L.blocks : [];
  const blocks = allBlocks.filter((b) => b && Array.isArray(b.poly) && b.poly.length >= 3 && !b.vacant);
  const placeBlocks = (isModern ? blocks.filter((b) => (b.cover || 'built') === 'built') : blocks);
  const useBlocks = placeBlocks.length ? placeBlocks : blocks;
  const roads = (Array.isArray(L.roads) ? L.roads : []).filter((r) => r && Array.isArray(r.pts) && r.pts.length >= 2);
  const extent = Number(doc && doc.frame && doc.frame.w) / 2 || Number(doc && doc.params && doc.params.extent) || 300;
  const seedInt = parcelSeedInt(doc && doc.seed);
  const rnd = (i, j, t) => ihash(seedInt, i, j, t);
  const usedNames = new Set();

  // 按层次排街区（core → mid → edge），同层按距城心排序 → 重要地标总落在城心/城门合理位置
  const ranked = useBlocks.map((b, idx) => ({
    b, idx,
    r: Math.hypot(b.center[0], b.center[1]),
    zone: zoneOf(b.center[0], b.center[1], extent),
  })).sort((a, b) => a.r - b.r);
  const byZone = { core: [], mid: [], edge: [] };
  for (const item of ranked) byZone[item.zone].push(item);

  // ── 1. 重点地标（≤50）──
  const order = { core: 0, mid: 1, edge: 2 };
  const tplSrc = isModern ? MODERN_LANDMARKS : LANDMARK_TEMPLATES;
  const templates = tplSrc.slice()
    .sort((a, b) => order[a.zone] - order[b.zone])
    .slice(0, 48);
  const segClear = (x, y, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1e-9;
    const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / L2, 0, 1);
    return Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t));
  };
  const landmarks = [];
  if (isModern) {
    // 2026-12-30 重做：现代地标不再随机钉在楼上——只认 cityModern 预留的整块场地（block.site），
    // 一地块一标，plot/朝向/长宽随地块进 doc；渲染按真场地画校园（车站/体育场/医院/大学/公园…）。
    let li = 0;
    for (const b of blocks) {
      if (!b || !b.site || !b.site.kind) continue;
      const key = b.site.sub ? (b.site.kind + '_' + b.site.sub) : b.site.kind;
      const def = MODERN_SITE_DEFS[key] || MODERN_SITE_DEFS[b.site.kind];
      if (!def) continue;
      const x = Number.isFinite(b.center && b.center[0]) ? b.center[0] : 0;
      const y = Number.isFinite(b.center && b.center[1]) ? b.center[1] : 0;
      if (!usedNames.has(def.name)) usedNames.add(def.name);
      landmarks.push({
        id: sid('lm', x, y, li++), kind: def.kind, name: def.name, icon: def.icon,
        x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
        blockId: b.id, modern: true, plot: b.poly, poly: b.poly,
        ang: Number.isFinite(b.site.ang) ? b.site.ang : 0,
        w: Number.isFinite(b.site.w) ? b.site.w : 60,
        h: Number.isFinite(b.site.h) ? b.site.h : 60,
        ...(b.site.sub ? { sub: b.site.sub } : {}),
      });
    }
  } else {
    const cursor = { core: 0, mid: 0, edge: 0 };
    templates.forEach((t, i) => {
      const list = byZone[t.zone].length ? byZone[t.zone] : ranked;
      if (!list.length) return;
      const sl = list[cursor[t.zone]++ % list.length];
      const p = pointInBlock(sl.b, rnd(i, 11, 1), rnd(i, 11, 2));
      const x = p[0], y = p[1];
      const name = uniqName(t.name, usedNames, i);
      landmarks.push({
        id: sid('lm', x, y, i), kind: t.kind, name, icon: t.icon,
        x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
        blockId: sl.b.id,
      });
    });
  }

  // ── 2. POI（现代城 2026-12-30 降噪：只留 120 个，7 类低饱和色；古城区仍 120..480）──
  const catList = isModern ? MODERN_POI_CATEGORIES : POI_CATEGORIES;
  const bag = isModern ? MODERN_POI_BAG : POI_BAG;
  const poiTarget = isModern
    ? 120
    : clamp(Math.round(useBlocks.length * 2.4), 120, 480);
  const pois = [];
  for (let i = 0; i < poiTarget && useBlocks.length; i++) {
    const idx = Math.floor(rnd(i, 23, 3) * useBlocks.length) % useBlocks.length;
    const b = useBlocks[idx];
    const cat = catList[bag[Math.floor(rnd(i, 29, 4) * bag.length) % bag.length]];
    let x, y;
    {
      const p0 = pointInBlock(b, rnd(i, 31, 5), rnd(i, 31, 6));
      x = p0[0]; y = p0[1];
      if (isModern && roads.length) {
        // 2026-12-30：现代城斜向大道会穿过街区 → POI 别落在路面上（试 10 个点，挑离路最远/不在路上的）
        let fallback = null;
        for (let k = 0; k < 10; k++) {
          const q = k === 0 ? p0 : pointInBlock(b, rnd(i * 13 + k * 7, 31 + k, 5), rnd(i * 17 + k * 11, 31 + k, 6));
          let clear = 1e9;
          for (const r of roads) {
            if (!r || !Array.isArray(r.pts)) continue;
            const half = (Number(r.w) > 0 ? r.w : 8) / 2 + 0.8;
            for (let s = 0; s + 1 < r.pts.length; s++) {
              const d = segClear(q[0], q[1], r.pts[s], r.pts[s + 1]) - half;
              if (d < clear) clear = d;
            }
          }
          if (clear >= 0) { x = q[0]; y = q[1]; fallback = null; break; }
          if (!fallback || clear > fallback.c) fallback = { x: q[0], y: q[1], c: clear };
        }
        if (fallback) { x = fallback.x; y = fallback.y; }
      }
    }
    let name;
    if (isModern) {
      const wi = Math.floor(rnd(i, 43, 9) * MODERN_WORDS.length) % MODERN_WORDS.length;
      name = uniqModernName(wi, cat.label, usedNames);
    } else {
      const head = rnd(i, 37, 7) < 0.72
        ? SURNAME[Math.floor(rnd(i, 41, 8) * SURNAME.length) % SURNAME.length]
        : PREFIX[Math.floor(rnd(i, 43, 9) * PREFIX.length) % PREFIX.length];
      name = uniqName(head + cat.label, usedNames, i);
    }
    const p = {
      id: sid('poi', x, y, i), kind: cat.kind, name, icon: cat.icon, color: cat.color,
      x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
      blockId: b.id,
    };
    pois.push(p);
  }

  // ── 3. 地名文字（≥100：城名 + 坊名/片区名 + 路名（沿线）+ 地标名 + POI 抽样）──
  const labels = [];
  const placed = [];
  const minDist = Math.max(9, extent * 0.045);
  const declutter = (x, y, min = minDist) => {
    for (const p of placed) if (Math.hypot(p[0] - x, p[1] - y) < min) return false;
    placed.push([x, y]);
    return true;
  };
  const addLabel = (i, text, x, y, kind, presetKey, min = minDist, extra = null) => {
    if (!text) return;
    if (!(extra && extra.along) && !declutter(x, y, min)) return;
    labels.push({
      id: sid('label', x, y, i), text, kind, presetKey,
      x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
      ...(extra || {}),
    });
  };

  const cityName = String(doc && doc.name || '').trim()
    || (isModern ? MODERN_WORDS[seedInt % MODERN_WORDS.length] + '市' : PREFIX[seedInt % PREFIX.length] + '城');
  addLabel(0, cityName, 0, extent * 0.82, 'city', 'city', 1); // 城名必落

  let n = 1;
  // 坊名/片区名
  if (isModern) {
    const wardTarget = clamp(Math.round(useBlocks.length / 4), 5, 10);
    const wardStep = Math.max(1, Math.floor(ranked.length / wardTarget));
    for (let i = 0; i < ranked.length && labels.length < 1 + wardTarget; i += wardStep) {
      const b = ranked[i].b;
      const wi = Math.floor(rnd(i, 53, 10) * MODERN_WORDS.length) % MODERN_WORDS.length;
      const name = uniqModernName(wi, '区', usedNames);
      addLabel(n++, name, b.center[0], b.center[1], 'ward', 'region', minDist * 1.3);
    }
  } else {
    const wardTarget = clamp(Math.round(blocks.length / 9), 8, 16);
    const wardStep = Math.max(1, Math.floor(ranked.length / wardTarget));
    for (let i = 0; i < ranked.length && labels.length < 1 + wardTarget; i += wardStep) {
      const b = ranked[i].b;
      const name = uniqName(PREFIX[Math.floor(rnd(i, 53, 10) * PREFIX.length) % PREFIX.length] + '坊', usedNames, n);
      addLabel(n++, name, b.center[0], b.center[1], 'ward', 'region', minDist * 1.3);
    }
  }
  // 路名（带 roadId，渲染层沿路排字）：按等级优先挑主干与主街
  const roadsForName = roads.slice().sort((a, b) => (GRADE_ORDER[a.grade] ?? 9) - (GRADE_ORDER[b.grade] ?? 9));
  const namedRoadIds = new Set();
  const streetBudget = isModern ? 24 : clamp(Math.round(roads.length * 1.2), 8, 24);
  for (let i = 0; i < roadsForName.length && namedRoadIds.size < streetBudget; i++) {
    const rd = roadsForName[i];
    if (!rd || !rd.id || namedRoadIds.has(rd.id)) continue;
    if (!isModern && rd.grade === 'outer') continue;
    if (isModern && rd.grade === 'lane') continue;
    const mid = roadMidAndGrade(rd);
    let text;
    if (isModern) {
      const wi = Math.floor(rnd(i, 59, 11) * MODERN_WORDS.length) % MODERN_WORDS.length;
      const suffix = rd.grade === 'arterial' ? '大道' : rd.grade === 'highway' ? '高速' : rd.grade === 'main' ? '路' : '街';
      text = uniqModernName(wi, suffix, usedNames);
    } else {
      text = uniqName(PREFIX[Math.floor(rnd(i, 59, 11) * PREFIX.length) % PREFIX.length]
        + (rd.grade === 'lane' ? '巷' : rd.grade === 'arterial' ? '大街' : '街'), usedNames, n);
    }
    namedRoadIds.add(rd.id);
    // 路名不需要 declutter（沿线排字不会和点标抢位置）
    addLabel(n++, text, mid[0], mid[1], 'street', 'village', minDist * 0.5, { roadId: rd.id, roadClass: rd.grade });
  }
  // 地标名：全部重点地标（古城区 20~36 条；现代城只有 10 个真场地）
  for (const m of landmarks) addLabel(n++, m.name, m.x, m.y, 'landmark', 'town', minDist * 0.8);
  // POI 名：现代城只给放大档准备（整城档渲染层在 <3.0 px/m 不画），总量封顶 90；古城区仍按旧口径
  const labelTarget = isModern ? 130 : clamp(Math.round(pois.length * 0.45), 110, 220);
  for (let i = 0; i < pois.length && labels.length < labelTarget; i += (isModern || labels.length < 100 ? 1 : 2)) {
    const p = pois[i];
    addLabel(n++, p.name, p.x, p.y, 'poi', 'building', minDist * (isModern ? 0.36 : 0.62));
  }

  return { landmarks, pois, labels };
}
