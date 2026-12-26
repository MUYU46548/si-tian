/**
 * cityPlaces.js —— 城市地点层（地标建筑 / POI / 地名文字）确定性生成器
 *
 * ⚠️ 纯函数模块：无 DOM / 无 store / 无 IPC。输入 cityDoc，输出三条同构层数组。
 *
 * 口径（方寸问卷 1225-sitian-city-port-s2 批复，2026-12-25）：
 *   - T1=D：POI 数百个（带图标、可检索可快速跳转）+ 地名文字上百条 + 地标建筑 ≤50 个（重点，
 *     不是 4~10 个）；三层都写进 cityDoc 对应层，再由 cityDocToArea 落进 AreaMap 的
 *     markers/texts 容器，因此每一条都能单独点选/改名/删除，也能整表导出再导入。
 *   - T2=C：这些对象与手画对象同容器，导出 JSON/CSV 走 areaPointsIo.js。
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

/** POI 类别（数百个小图标点；图标名全部在 canvasIcon.js 有实现） */
const POI_CATEGORIES = [
  { kind: 'shop', label: '铺', icon: 'store', weight: 16 },
  { kind: 'inn', label: '客栈', icon: 'bed', weight: 8 },
  { kind: 'tavern', label: '酒肆', icon: 'table', weight: 10 },
  { kind: 'tea', label: '茶肆', icon: 'shop', weight: 9 },
  { kind: 'apothecary', label: '药铺', icon: 'package', weight: 7 },
  { kind: 'smith', label: '铁匠铺', icon: 'factory', weight: 6 },
  { kind: 'books', label: '书肆', icon: 'layers', weight: 5 },
  { kind: 'grain', label: '粮行', icon: 'archive', weight: 7 },
  { kind: 'cloth', label: '布庄', icon: 'shop', weight: 7 },
  { kind: 'shrine', label: '小祠', icon: 'flame', weight: 6 },
  { kind: 'well', label: '井亭', icon: 'droplet', weight: 6 },
  { kind: 'house', label: '宅', icon: 'home', weight: 10 },
  { kind: 'stable', label: '马厩', icon: 'fence', weight: 4 },
  { kind: 'warehouse', label: '货栈', icon: 'package', weight: 5 },
  { kind: 'bridge', label: '桥', icon: 'route', weight: 3 },
  { kind: 'garden', label: '园', icon: 'tree', weight: 4 },
];

const POI_BAG = (() => {
  const bag = [];
  POI_CATEGORIES.forEach((c, i) => { for (let k = 0; k < c.weight; k++) bag.push(i); });
  return bag;
})();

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
  const dx = (h1 - 0.5) * Math.min(12, (x1 - x0) * 0.45);
  const dy = (h2 - 0.5) * Math.min(12, (y1 - y0) * 0.45);
  if (pointInPoly(b.poly, cx + dx, cy + dy)) return [cx + dx, cy + dy];
  if (pointInPoly(b.poly, cx + dx * 0.4, cy + dy * 0.4)) return [cx + dx * 0.4, cy + dy * 0.4];
  if (pointInPoly(b.poly, cx, cy)) return [cx, cy];
  let sx = 0, sy = 0;
  for (const p of b.poly) { sx += p[0]; sy += p[1]; }
  return [sx / b.poly.length, sy / b.poly.length];
}

/**
 * 生成城市地点层。
 * @param {object} doc cityDoc（含 frame/params/layers.blocks/layers.roads）
 * @returns {{landmarks:Array, pois:Array, labels:Array}}
 */
export function generateCityPlaces(doc) {
  const L = (doc && doc.layers) || {};
  const blocks = (Array.isArray(L.blocks) ? L.blocks : []).filter(b => b && Array.isArray(b.poly) && b.poly.length >= 3);
  const roads = (Array.isArray(L.roads) ? L.roads : []).filter(r => r && Array.isArray(r.pts) && r.pts.length >= 2);
  const extent = Number(doc && doc.frame && doc.frame.w) / 2 || Number(doc && doc.params && doc.params.extent) || 300;
  const seedInt = parcelSeedInt(doc && doc.seed);
  const rnd = (i, j, t) => ihash(seedInt, i, j, t);
  const usedNames = new Set();

  // 按层次排街区（core → mid → edge），同层按距城心排序 → 重要地标总落在城心/城门合理位置
  const ranked = blocks.map((b, idx) => ({
    b, idx,
    r: Math.hypot(b.center[0], b.center[1]),
    zone: zoneOf(b.center[0], b.center[1], extent),
  })).sort((a, b) => a.r - b.r);
  const byZone = { core: [], mid: [], edge: [] };
  for (const item of ranked) byZone[item.zone].push(item);

  // ── 1. 重点地标（≤50，默认 min(36, 模板数)）──
  const order = { core: 0, mid: 1, edge: 2 };
  const templates = LANDMARK_TEMPLATES.slice()
    .sort((a, b) => order[a.zone] - order[b.zone])
    .slice(0, 48);
  const landmarks = [];
  const cursor = { core: 0, mid: 0, edge: 0 };
  templates.forEach((t, i) => {
    const list = byZone[t.zone].length ? byZone[t.zone] : ranked;
    if (!list.length) return;
    const slot = list[cursor[t.zone]++ % list.length];
    const [x, y] = pointInBlock(slot.b, rnd(i, 11, 1), rnd(i, 11, 2));
    const name = uniqName(t.name, usedNames, i);
    landmarks.push({
      id: sid('lm', x, y, i), kind: t.kind, name, icon: t.icon,
      x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
      blockId: slot.b.id,
    });
  });

  // ── 2. POI（数百个；每街区 2~3 个，按城市规模封顶 120..480）──
  const poiTarget = clamp(Math.round(blocks.length * 2.4), 120, 480);
  const pois = [];
  for (let i = 0; i < poiTarget && blocks.length; i++) {
    const idx = Math.floor(rnd(i, 23, 3) * blocks.length) % blocks.length;
    const b = blocks[idx];
    const cat = POI_CATEGORIES[POI_BAG[Math.floor(rnd(i, 29, 4) * POI_BAG.length) % POI_BAG.length]];
    const [x, y] = pointInBlock(b, rnd(i, 31, 5), rnd(i, 31, 6));
    const head = rnd(i, 37, 7) < 0.72
      ? SURNAME[Math.floor(rnd(i, 41, 8) * SURNAME.length) % SURNAME.length]
      : PREFIX[Math.floor(rnd(i, 43, 9) * PREFIX.length) % PREFIX.length];
    const name = uniqName(head + cat.label, usedNames, i);
    pois.push({
      id: sid('poi', x, y, i), kind: cat.kind, name, icon: cat.icon,
      x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
      blockId: b.id,
    });
  }

  // ── 3. 地名文字（≥100：城名 + 坊名 + 街名 + 地标名 + POI 抽样）──
  const labels = [];
  const placed = [];
  const minDist = Math.max(9, extent * 0.045);
  const declutter = (x, y, min = minDist) => {
    for (const p of placed) if (Math.hypot(p[0] - x, p[1] - y) < min) return false;
    placed.push([x, y]);
    return true;
  };
  const addLabel = (i, text, x, y, kind, presetKey, min = minDist) => {
    if (!text || !declutter(x, y, min)) return;
    labels.push({ id: sid('label', x, y, i), text, kind, presetKey, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
  };

  const cityName = String(doc && doc.name || '').trim() || PREFIX[seedInt % PREFIX.length] + '城';
  addLabel(0, cityName, 0, extent * 0.82, 'city', 'city', 1); // 城名必落

  let n = 1;
  // 坊名：按四个象限 + 街区采样，≈ 10~16 条
  const wardTarget = clamp(Math.round(blocks.length / 9), 8, 16);
  const wardStep = Math.max(1, Math.floor(ranked.length / wardTarget));
  for (let i = 0; i < ranked.length && labels.length < 1 + wardTarget; i += wardStep) {
    const b = ranked[i].b;
    const name = uniqName(PREFIX[Math.floor(rnd(i, 53, 10) * PREFIX.length) % PREFIX.length] + '坊', usedNames, n);
    addLabel(n++, name, b.center[0], b.center[1], 'ward', 'region', minDist * 1.3);
  }
  // 街名：在道路中点附近，≈ 12~24 条
  const streetTarget = clamp(Math.round(roads.length * 1.2), 8, 24);
  for (let i = 0; i < Math.min(roads.length, streetTarget); i++) {
    const pts = roads[i].pts;
    const mid = pts[Math.floor(pts.length / 2)];
    const name = uniqName(PREFIX[Math.floor(rnd(i, 59, 11) * PREFIX.length) % PREFIX.length]
      + (roads[i].grade === 'lane' ? '巷' : '街'), usedNames, n);
    addLabel(n++, name, mid[0], mid[1], 'street', 'village', minDist * 1.1);
  }
  // 地标名：全部重点地标（避让后通常 20~36 条）
  for (const m of landmarks) addLabel(n++, m.name, m.x, m.y, 'landmark', 'town', minDist * 0.8);
  // POI 名抽样：补足到 ≥100 条（上限 180，避免过度拥挤）
  const labelTarget = clamp(Math.round(pois.length * 0.45), 110, 180);
  for (let i = 0; i < pois.length && labels.length < labelTarget; i += (labels.length < 100 ? 1 : 2)) {
    const p = pois[i];
    addLabel(n++, p.name, p.x, p.y, 'poi', 'building', minDist * 0.62);
  }

  return { landmarks, pois, labels };
}
