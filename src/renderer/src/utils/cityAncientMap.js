/**
 * cityAncientMap.js —— 城市 MapLibre「统一纸面制图」渲染（2027-01-02 统一画风 + 对象级时代混搭 + 3 套主题）
 *
 * 口径（筹划 q29–q33 / q35）：
 *   - 一个画风：纸面制图（以古城纸面制图为统一底）——现代城也画纸面风，不再用 Bright 观感；
 *   - isModernDoc 整城二选一 → 对象级：每个对象可带 era（'ancient' | 'modern'，缺省跟整城）；
 *     同一份 doc 里古/现对象混排，各用各的造型积木（现代平顶楼 / 现代宽路 / 现代地标），同一套纸面色板；
 *   - 主题 2–3 套统一纸面变体（paper 纸面 / ink 墨线 / celadon 青纸）可切，随城市存（doc.style.theme）；
 *   - 对象级 look = { color, width, opacity, size } → 线色 / 线宽倍率 / 不透明度 / 字号倍率 覆盖；
 *   - 图层级 doc.style.layers[key] = { opacity, order } → 图层透明度 + 重排（真改 MapLibre 层序）。
 *
 * 数据源（anc-*）与旧版同名（保证既有单测与 CityCanvas 口径不变）：
 *   anc-country · anc-suburb · anc-blocks · anc-yards · anc-trees · anc-parcels
 *   anc-water · anc-water-land · anc-moat · anc-roads · anc-bridges · anc-walls · anc-wall-points
 *   anc-landmarks · anc-landmark-compounds · anc-labels · anc-street-labels · anc-poi-labels · anc-pois
 */
import { lotRoofRect } from './cityParcels.js';
import { CITY_DOC_PALETTE } from './cityDocRender.js';
import { fontBase, docToLngLat } from './cityModernMap.js';
import { drawCanvasIcon } from './canvasIcon.js';
import { sampleCityPath } from './cityBezier.js';

const P = CITY_DOC_PALETTE;

// ── 主题（3 套统一纸面变体；paper = 2026-12-31 已签收的纸面配色，逐值不变）──────────────
const BASE_WALL_PAL = {
  stone: { case: '#7e7462', face: '#f2e9d4', tower: '#f4eddb', post: '#f5efdd', bridge: '#eae3d0', roof: '#a88f73', fence: '#9c855e' },
  earth: { case: '#b3a17c', face: '#dccfae', tower: '#cdbd9b', post: '#d3c3a0', bridge: '#cdbd9b', roof: '#9c855e', fence: '#9c855e' },
  ruin: { case: '#8b8271', face: '#e9e3d3', tower: '#ece7d8', post: '#ece7d8', bridge: '#e6e0d0', roof: '#b6afa1', fence: '#9c855e' },
  open: { case: '#cfcabc', face: '#fdfcf7', tower: '#f4eddb', post: '#f5efdd', bridge: '#eae3d0', roof: '#cfcabc', fence: '#9c855e' },
};
const BASE_LM_ROOF = {
  stone: { main: '#c8c9c6', mid: '#d5d6d3', light: '#e0e1de', dark: '#b3b5b2', stroke: '#8b8e8b' },
  earth: { main: '#bfa478', mid: '#d0b992', light: '#ddc9a5', dark: '#a68d64', stroke: '#7f6d4e' },
  ruin: { main: '#c4bdad', mid: '#d2ccbd', light: '#ddd8cb', dark: '#afa898', stroke: '#888174' },
  open: { main: '#e5e6eb', mid: '#eeeef1', light: '#f6f6f8', dark: '#d5d7dc', stroke: '#afb2b8' },
};
const BASE_FIELD_SOFT = {
  crop: ['#f3efde', '#efeadd', '#f5f1e4', '#eee9d8'],
  meadow: ['#e3efd7', '#dbeacb'],
  pasture: ['#e6f0da', '#dceaca'],
  orchard: ['#d9e8c6', '#d1e2bb'],
  garden: ['#ecefd8', '#e4ead0'],
  paddy: ['#ddebd0', '#d4e4c4'],
  forest: ['#cfe2c0', '#c6dcb5'],
  scrub: ['#ecefe0', '#e4e8d6'],
};
const BASE_ANC = {
  bg: '#f8f4f0',
  block: ['#f4efe8', '#f2ede6', '#f5f0e9', '#f3eee7'],
  cover: { built: '#f6f1eb', park: '#d8e8c8', garden: '#dbe9cc', green: '#ddeacf', orchard: '#d6e6c4' },
  palace: '#f3e9d8',
  vacant: '#f3efe9',
  roof: ['#dfdbd7', '#dfdbd7', '#dfdbd7'],
  roofCourt: '#dfe9d5',
  roofEdge: '#d6d1ca',
  water: '#AECFE2',
  waterEdge: '#93b9d1',
  islandOuter: '#e9e5d8',
  islandInner: '#d8e8c8',
  wetland: '#d6e6c8',
  moat: {
    water: { edge: '#93b9d1', fill: '#AECFE2', inner: '#c5deed' },
    dry: { edge: '#c8b992', fill: '#e3d7bb', inner: '#d2c3a1' },
  },
  road: {
    arterial: { w: 4.0, case: 5.8, fill: '#fea', edge: '#e9ac77' },
    main: { w: 2.8, case: 4.0, fill: '#fea', edge: '#e9ac77' },
    lane: { w: 1.15, case: 0, fill: '#ffffff', edge: '#cfcdca' },
    river: { w: 2.2, case: 3.2, fill: '#ffffff', edge: '#cfcdca' },
    outer: { w: 1.7, case: 2.7, fill: '#ffffff', edge: '#cfcdca' },
    highway: { w: 3.6, case: 5.3, fill: '#fea', edge: '#e9ac77' },
  },
  modernRoad: { arterial: 11, main: 7.5, lane: 5, river: 4.5, outer: 6, highway: 14 },
  modernRoof: ['#e3dfd7', '#d8d3ca', '#cbc6bb', '#bdb8ac'],
  landuse: { residential: '#f1ece4', commercial: '#f3e9dc', retail: '#f3e9dc', industrial: '#ece8e2', construction: '#ece8e2', railway: '#ece8e2', cemetery: '#dfe7d5', default: '#f3efe8' },
  tree: '#b9d2a4',
  treeEdge: '#9cb98a',
  roadCenter: '#d8c39a',
};

const THEME_DEFS = {
  paper: {
    label: '纸面', desc: '暖白纸底 · 明亮街坊（默认）',
    anc: BASE_ANC, wall: BASE_WALL_PAL, lmRoof: BASE_LM_ROOF, field: BASE_FIELD_SOFT,
  },
  ink: {
    label: '墨线', desc: '米黄纸底 · 重线稿 · 低饱和',
    anc: {
      ...BASE_ANC,
      bg: '#f3eee3',
      block: ['#ece5d8', '#e9e2d4', '#eee7db', '#ebe4d6'],
      cover: { built: '#eee8dc', park: '#d3e0c2', garden: '#d7e2c5', green: '#dae4c8', orchard: '#cfdcbb' },
      palace: '#ece0cb', vacant: '#ebe5d8',
      roof: ['#d6d0c4', '#d6d0c4', '#d6d0c4'], roofCourt: '#d5e0c8', roofEdge: '#c1b9aa',
      water: '#a6c6d8', waterEdge: '#7fa4bb', islandOuter: '#e4decf', islandInner: '#d1e0c2', wetland: '#cfdfc1',
      moat: { water: { edge: '#7fa4bb', fill: '#a6c6d8', inner: '#bcd8e6' }, dry: { edge: '#bfae86', fill: '#dccfae', inner: '#c9b892' } },
      road: {
        arterial: { w: 4.0, case: 5.8, fill: '#f6ecd2', edge: '#b08f62' },
        main: { w: 2.8, case: 4.0, fill: '#f6ecd2', edge: '#b08f62' },
        lane: { w: 1.15, case: 0, fill: '#fbf7ee', edge: '#b6ae9d' },
        river: { w: 2.2, case: 3.2, fill: '#fbf7ee', edge: '#b6ae9d' },
        outer: { w: 1.7, case: 2.7, fill: '#fbf7ee', edge: '#b6ae9d' },
        highway: { w: 3.6, case: 5.3, fill: '#f6ecd2', edge: '#b08f62' },
      },
      modernRoof: ['#dcd6c9', '#cfc9bb', '#c2bcae', '#b4ae9f'],
      landuse: { residential: '#ebe4d6', commercial: '#efe2d0', retail: '#efe2d0', industrial: '#e6e1d7', construction: '#e6e1d7', railway: '#e6e1d7', cemetery: '#d8e0cb', default: '#ece6da' },
      tree: '#aec89b', treeEdge: '#8fae7c', roadCenter: '#c4ac7e',
    },
    wall: {
      stone: { ...BASE_WALL_PAL.stone, case: '#6f6553', face: '#efe5cd' },
      earth: { ...BASE_WALL_PAL.earth, case: '#a08d68', face: '#d6c8a5' },
      ruin: { ...BASE_WALL_PAL.ruin, case: '#7d7565', face: '#e4ddcb' },
      open: { ...BASE_WALL_PAL.open, case: '#bdb7a7', face: '#f8f5ec' },
    },
    lmRoof: {
      stone: { main: '#c2beb4', mid: '#d0ccc1', light: '#dcd8ce', dark: '#ada99e', stroke: '#858176' },
      earth: { main: '#b89d72', mid: '#c9b28b', light: '#d6c29e', dark: '#9f865d', stroke: '#796747' },
      ruin: { main: '#bdb6a6', mid: '#cbc5b6', light: '#d6d1c4', dark: '#a8a191', stroke: '#817a6d' },
      open: { main: '#dfe0e4', mid: '#e8e8eb', light: '#f0f0f2', dark: '#cfd1d6', stroke: '#a9acb2' },
    },
    field: {
      crop: ['#efe8d4', '#ebe3cf', '#f2ebd8', '#e9e1cb'], meadow: ['#dbe8cc', '#d3e2c2'], pasture: ['#deead1', '#d4e3c1'],
      orchard: ['#d1e0bd', '#c9dab2'], garden: ['#e8ebd1', '#e0e6c8'], paddy: ['#d5e5c8', '#ccddbb'], forest: ['#c7dcb6', '#bed4ab'], scrub: ['#e8ebd8', '#e0e4ce'],
    },
  },
  celadon: {
    label: '青纸', desc: '淡青纸底 · 青绿水色',
    anc: {
      ...BASE_ANC,
      bg: '#edf2ec',
      block: ['#e4ebe3', '#e1e9e1', '#e6ede6', '#e3eae2'],
      cover: { built: '#e7ede5', park: '#cde1c4', garden: '#d2e3c8', green: '#d5e5cb', orchard: '#c9dcbd' },
      palace: '#e9e6d4', vacant: '#e3eae0',
      roof: ['#d2dad1', '#d2dad1', '#d2dad1'], roofCourt: '#cbe0c6', roofEdge: '#b9c5b9',
      water: '#a4c8d0', waterEdge: '#7daab5', islandOuter: '#dfe5d6', islandInner: '#cde0c5', wetland: '#cbe0c6',
      moat: { water: { edge: '#7daab5', fill: '#a4c8d0', inner: '#bcd9df' }, dry: { edge: '#b9b08a', fill: '#d8d1b4', inner: '#c5bd9d' } },
      road: {
        arterial: { w: 4.0, case: 5.8, fill: '#f1ecd6', edge: '#a99a72' },
        main: { w: 2.8, case: 4.0, fill: '#f1ecd6', edge: '#a99a72' },
        lane: { w: 1.15, case: 0, fill: '#fafaf3', edge: '#a8b3a6' },
        river: { w: 2.2, case: 3.2, fill: '#fafaf3', edge: '#a8b3a6' },
        outer: { w: 1.7, case: 2.7, fill: '#fafaf3', edge: '#a8b3a6' },
        highway: { w: 3.6, case: 5.3, fill: '#f1ecd6', edge: '#a99a72' },
      },
      modernRoof: ['#d6dfd6', '#c9d4ca', '#bcc9bf', '#aebdb2'],
      landuse: { residential: '#e2ebe2', commercial: '#e8e7d8', retail: '#e8e7d8', industrial: '#dfe6df', construction: '#dfe6df', railway: '#dfe6df', cemetery: '#cfe0c8', default: '#e4ece4' },
      tree: '#a9c99b', treeEdge: '#89ab7d', roadCenter: '#b9b28f',
    },
    wall: {
      stone: { ...BASE_WALL_PAL.stone, case: '#6e7a6c', face: '#eef0e2' },
      earth: { ...BASE_WALL_PAL.earth, case: '#9aa382', face: '#d3d6b5' },
      ruin: { ...BASE_WALL_PAL.ruin, case: '#788276', face: '#e2e6d8' },
      open: { ...BASE_WALL_PAL.open, case: '#b9c3b8', face: '#f6f8f2' },
    },
    lmRoof: {
      stone: { main: '#c2ccc2', mid: '#d0d9d0', light: '#dde5dd', dark: '#adb8ae', stroke: '#859187' },
      earth: { main: '#b3b085', mid: '#c4c198', light: '#d2cfaa', dark: '#9a986f', stroke: '#75734f' },
      ruin: { main: '#bcc6b8', mid: '#cad4c6', light: '#d5ded1', dark: '#a7b2a3', stroke: '#808c7e' },
      open: { main: '#dde5df', mid: '#e6ede7', light: '#eef4ee', dark: '#ccd6ce', stroke: '#a5b2a8' },
    },
    field: {
      crop: ['#e9eedb', '#e4ead6', '#edf2e0', '#e1e7d2'], meadow: ['#d2e6cc', '#c9e0c2'], pasture: ['#d6e9cf', '#cbe2c3'],
      orchard: ['#c8debb', '#c0d8b1'], garden: ['#e3ecd4', '#dbe6cb'], paddy: ['#cfe3cf', '#c5dcc6'], forest: ['#c2dab8', '#b8d2ad'], scrub: ['#e4ecdc', '#dce5d2'],
    },
  },
};

export const CITY_THEME_IDS = ['paper', 'ink', 'celadon'];
export const CITY_THEMES = CITY_THEME_IDS.map((id) => ({ id, label: THEME_DEFS[id].label, desc: THEME_DEFS[id].desc }));

export function themeOf(doc) {
  const t = doc && doc.style && doc.style.theme;
  return CITY_THEME_IDS.includes(t) ? t : 'paper';
}
export function themeDef(id) { return THEME_DEFS[CITY_THEME_IDS.includes(id) ? id : 'paper']; }
/** 主题色板（给渲染 / 导出 / 单测共用）：{ bg, block, cover, roof, water, road, wall:{stone..}, lmRoof, field, ... } */
export function themePaletteOf(doc) {
  const id = themeOf(doc);
  const d = THEME_DEFS[id];
  return { ...d.anc, wall: d.wall, lmRoof: d.lmRoof, field: d.field, theme: id };
}

// 兼容旧导出名（内部沿用）
const ERA_WALL_PAL = BASE_WALL_PAL;
const LM_ROOF_ERAS = BASE_LM_ROOF;
const ANC = BASE_ANC;
const FIELD_SOFT = BASE_FIELD_SOFT;

export const ANCIENT_SOURCE_IDS = [
  'anc-country', 'anc-suburb', 'anc-blocks', 'anc-yards', 'anc-trees', 'anc-parcels',
  'anc-water', 'anc-water-land', 'anc-moat', 'anc-roads', 'anc-bridges', 'anc-walls', 'anc-wall-points',
  'anc-landmarks', 'anc-landmark-compounds', 'anc-labels', 'anc-street-labels', 'anc-poi-labels', 'anc-pois',
];

const eraOfDoc = (doc) => {
  const e = (doc && doc.params && doc.params.era) || (doc && doc.meta && doc.meta.era) || 'stone';
  return ['stone', 'earth', 'ruin', 'open', 'modern'].includes(e) ? e : 'stone';
};
const protoScaleOf = (doc) => {
  const s = doc && doc.meta && doc.meta.proto && Number(doc.meta.proto.scale);
  return s > 0 ? s : 1;
};
/** 对象级时代：'ancient' | 'modern'（缺省跟整城） */
const objEra = (doc, obj) => {
  if (obj && (obj.era === 'modern' || obj.era === 'ancient')) return obj.era;
  return eraOfDoc(doc) === 'modern' ? 'modern' : 'ancient';
};
const lookOf = (obj) => (obj && obj.look && typeof obj.look === 'object' ? obj.look : null);
function lookProps(obj) {
  const lk = lookOf(obj);
  if (!lk) return null;
  const out = {};
  if (typeof lk.color === 'string' && lk.color) out.c = lk.color;
  if (Number.isFinite(lk.width) && lk.width > 0) out.wm = Math.max(0.2, Math.min(6, lk.width));
  if (Number.isFinite(lk.opacity)) out.op = Math.max(0.05, Math.min(1, lk.opacity));
  if (Number.isFinite(lk.size) && lk.size > 0) out.sm = Math.max(0.4, Math.min(4, lk.size));
  return Object.keys(out).length ? out : null;
}

// ── GeoJSON 小工具 ──
const fc = (features = []) => ({ type: 'FeatureCollection', features });
const feat = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
const toLL = (p) => docToLngLat(p[0], p[1]);
function dedupeLL(coords) {
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    const c = coords[i];
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const n = out.length;
    if (n && out[n - 1][0] === c[0] && out[n - 1][1] === c[1]) continue;
    out.push(c);
  }
  return out;
}
function ringOf(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  const out = dedupeLL(poly.map(toLL));
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  if (out.length < 3) return null;
  out.push(out[0]);
  return out;
}
function lineOf(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const out = dedupeLL(pts.map(toLL));
  return out.length >= 2 ? out : null;
}
function polyFeat(poly, props = {}) {
  const r = ringOf(poly);
  return r ? feat({ type: 'Polygon', coordinates: [r] }, props) : null;
}
function lineFeat(pts, props = {}) {
  const l = lineOf(pts);
  return l ? feat({ type: 'LineString', coordinates: l }, props) : null;
}
function bandPolygon(pts, widths) {
  const n = pts.length;
  if (n < 2) return null;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const nx = -dy / L, ny = dx / L;
    const half = Math.max(0.3, (Number(widths[i]) || 12) / 2);
    left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
    right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
  }
  return left.concat(right.reverse());
}
function rotRect(cx, cy, w, h, ang) {
  const ca = Math.cos(ang || 0), sa = Math.sin(ang || 0);
  const hw = w / 2, hh = h / 2;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [cx + u * ca - v * sa, cy + u * sa + v * ca]);
}
/** 道路/河流按 smooth + 贝塞尔柄采样后的线（无柄无 smooth 时原样返回） */
function pathOfLine(o) {
  if (!o || !Array.isArray(o.pts)) return null;
  if (o.smooth || (Array.isArray(o.handles) && o.handles.some((h) => h && (h.ox || h.oy || h.ix || h.iy)))) {
    return sampleCityPath(o.pts, o.handles, !!o.smooth, 8);
  }
  return o.pts;
}
const roadEraTag = (e) => (e === 'modern' ? 'm' : 'a');

/** 由 cityDoc（任意时代 / 混搭）构建全部 MapLibre GeoJSON 源 */
export function ancientSourcesFromDoc(doc) {
  const L = (doc && doc.layers) || {};
  const S = protoScaleOf(doc);
  const era = eraOfDoc(doc);
  const pal = themePaletteOf(doc);
  const wallPal = pal.wall[era] || pal.wall.stone;
  const roofPal = pal.lmRoof[era] || pal.lmRoof.stone;
  const q = {};
  for (const id of ANCIENT_SOURCE_IDS) q[id] = [];

  // ── 郊野：田块/林地/村舍 ──
  const fieldPal = pal.field || {};
  for (const b of (L.country && L.country.blocks) || []) {
    if (!b || !Array.isArray(b.poly)) continue;
    const kind = b.kind || 'crop';
    const arr = fieldPal[kind] || fieldPal.crop || ['#f3efde'];
    const idx = Math.abs(Math.floor((Number(b.tone) || 0) * 97)) % arr.length;
    const f = polyFeat(b.poly, { c: arr[idx], kind });
    if (f) q['anc-country'].push(f);
  }
  for (const h of (L.country && L.country.hamlets) || []) {
    for (const hh of (h && h.houses) || []) {
      const f = polyFeat(rotRect(hh.x, hh.y, hh.w, hh.h, hh.ang), { c: pal.roof[0], kind: 'house' });
      if (f) q['anc-country'].push(f);
    }
  }
  // ── 关厢（城郊小房）──
  for (const lot of (L.suburb && L.suburb.lots) || []) {
    const f = polyFeat(lot, { c: pal.roof[0] });
    if (f) q['anc-suburb'].push(f);
  }

  // ── 街坊底（含 cover / palace / vacant / 园圃 / 绿地 / 院地 / 现代用地）──
  for (const b of L.blocks || []) {
    if (!b || !Array.isArray(b.poly)) continue;
    const oe = objEra(doc, b);
    let c = null;
    const cover = b.cover || 'built';
    if (b.vacant) c = pal.vacant;
    else if (b.palace) c = pal.palace;
    else if (cover !== 'built') c = pal.cover[cover] || pal.cover.green;
    else if (oe === 'modern' || b.mapLanduse || b.landuse) c = pal.landuse[b.landuse || b.mapLanduse] || pal.landuse.default;
    else c = pal.block[(Number.isFinite(b.tone) ? b.tone : 0) % 4];
    const lp = lookProps(b) || {};
    if (lp.c) c = lp.c;
    const f = polyFeat(b.poly, { c, cover, e: roadEraTag(oe), ...(lp.op !== undefined ? { op: lp.op } : {}) });
    if (f) q['anc-blocks'].push(f);
    const yp = b.yardPoly;
    if (Array.isArray(yp) && yp.length >= 3 && yp.every((pt) => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))) {
      const fy = polyFeat(yp, { c: pal.roofCourt });
      if (fy) q['anc-yards'].push(fy);
    }
    // 街区树（古城围院树 / 现代沿街树）：统一纸面树点
    for (const t of b.trees || []) {
      if (!Array.isArray(t) || !Number.isFinite(t[0]) || !Number.isFinite(t[1])) continue;
      q['anc-trees'].push(feat({ type: 'Point', coordinates: toLL([t[0], t[1]]) }, { r: Number(t[2]) || 1.2 }));
    }
  }
  for (const t of (L.street && L.street.trees) || []) {
    if (!Array.isArray(t) || !Number.isFinite(t[0]) || !Number.isFinite(t[1])) continue;
    q['anc-trees'].push(feat({ type: 'Point', coordinates: toLL([t[0], t[1]]) }, { r: Number(t[2]) || 1.1 }));
  }

  // ── 屋顶：古城 parcel → lotRoofRect（退距留缝）；现代对象 → 平顶楼块（按层数分色）──
  const estateBlockIds = new Set();
  for (const b of L.blocks || []) {
    if (!b || !b.estate || !b.estatePlan) continue;
    estateBlockIds.add(b.id);
    for (const r of (b.estatePlan && b.estatePlan.roofs) || []) {
      const f = polyFeat(r, { c: pal.roof[0], e: 'a' });
      if (f) q['anc-parcels'].push(f);
    }
  }
  const blockById = new Map((L.blocks || []).map((b) => [b && b.id, b]));
  for (const p of L.parcels || []) {
    if (!p || !Array.isArray(p.poly) || p.poly.length < 3) continue;
    const blk = blockById.get(p.blockId);
    if (blk && estateBlockIds.has(blk.id)) continue;
    const oe = objEra(doc, p);
    const lp = lookProps(p) || {};
    let c;
    let poly = p.poly;
    if (oe === 'modern' || p.flat) {
      const fl = Number.isFinite(p.floors) ? p.floors : 3;
      const bin = fl >= 24 ? 3 : fl >= 12 ? 2 : fl >= 5 ? 1 : 0;
      c = lp.c || pal.modernRoof[bin];
      // 现代楼：平顶块（略退一点缝，避免相邻楼糊成一片）
      const gap = 0.25 * S;
      const roof = lotRoofRect(p.poly, gap);
      if (roof && roof.length >= 3) poly = roof;
    } else {
      const dens = blk && Number.isFinite(blk.dens) ? blk.dens : 0.6;
      const gap = (dens > 0.62 ? 0.7 : dens > 0.32 ? 0.8 : 0.9) * S;
      const roof = lotRoofRect(p.poly, gap);
      if (!roof || roof.length < 3) continue;
      poly = roof;
      const isCourt = p.court && (p.courtGreen !== undefined ? p.courtGreen : false);
      c = lp.c || (isCourt ? pal.roofCourt : pal.roof[0]);
    }
    const f = polyFeat(poly, { c, e: roadEraTag(oe), ...(lp.op !== undefined ? { op: lp.op } : {}) });
    if (f) q['anc-parcels'].push(f);
  }

  // ── 水系：湖 / 江 / 支流 / 护城河 ──
  for (const rv of (L.water && L.water.rivers) || []) {
    if (!rv || !Array.isArray(rv.pts) || rv.pts.length < 2) continue;
    const ws = Array.isArray(rv.ws) && rv.ws.length === rv.pts.length ? rv.ws : rv.pts.map(() => rv.w || 24);
    const pts = pathOfLine(rv);
    const ring = bandPolygon(pts, Array.isArray(rv.ws) && rv.ws.length === rv.pts.length ? ws : pts.map(() => rv.w || 24));
    const lp = lookProps(rv) || {};
    const f = ring ? polyFeat(ring, { c: lp.c || pal.water, e: roadEraTag(objEra(doc, rv)), ...(lp.op !== undefined ? { op: lp.op } : {}) }) : null;
    if (f) q['anc-water'].push(f);
  }
  for (const t of (L.water && L.water.tributaries) || []) {
    if (!t || !Array.isArray(t.pts) || t.pts.length < 2) continue;
    const lf = lineFeat(t.pts, { kind: 'stream' });
    if (lf) q['anc-water'].push(lf);
  }
  for (const lk of (L.water && L.water.lakes) || []) {
    if (!lk || !Array.isArray(lk.poly)) continue;
    const lp = lookProps(lk) || {};
    const f = polyFeat(lk.poly, { c: lp.c || pal.water, e: roadEraTag(objEra(doc, lk)), ...(lp.op !== undefined ? { op: lp.op } : {}) });
    if (f) q['anc-water'].push(f);
  }
  const morph = (L.water && L.water.morph) || {};
  for (const b of morph.braids || []) {
    if (!b || !Array.isArray(b.pts) || b.pts.length < 2) continue;
    const ws = Array.isArray(b.ws) && b.ws.length === b.pts.length ? b.ws : b.pts.map(() => 18);
    const ring = bandPolygon(b.pts, ws);
    const f = ring ? polyFeat(ring, { c: pal.water }) : null;
    if (f) q['anc-water'].push(f);
  }
  for (const s of morph.islands || []) {
    if (!s || !Array.isArray(s.poly) || s.poly.length < 3) continue;
    const fo = polyFeat(s.poly, { c: pal.islandOuter });
    if (fo) q['anc-water-land'].push(fo);
    if (Number.isFinite(s.cx) && Number.isFinite(s.cy)) {
      const inner = s.poly.map((p) => [s.cx + (p[0] - s.cx) * 0.72, s.cy + (p[1] - s.cy) * 0.72]);
      const fi = polyFeat(inner, { c: pal.islandInner });
      if (fi) q['anc-water-land'].push(fi);
    }
  }
  for (const w of morph.wetlands || []) {
    if (!w || !Array.isArray(w.poly) || w.poly.length < 3) continue;
    const f = polyFeat(w.poly, { c: pal.wetland });
    if (f) q['anc-water-land'].push(f);
  }
  const wall = L.walls && L.walls[0];
  if (wall && Array.isArray(wall.moat) && wall.moat.length) {
    for (const run of wall.moat) {
      const lf = lineFeat(run, { c: 'moat' });
      if (lf) q['anc-moat'].push(lf);
    }
  }

  // ── 道路（含关厢巷；对象级 era + look 覆盖）──
  for (const r of L.roads || []) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const oe = objEra(doc, r);
    const lp = lookProps(r) || {};
    const pts = pathOfLine(r);
    const props = { grade: r.grade || 'lane', e: roadEraTag(oe) };
    if (lp.c || lp.wm !== undefined || lp.op !== undefined) {
      props.ov = 1;
      if (lp.c) props.c = lp.c;
      if (lp.wm !== undefined) props.wm = lp.wm;
      if (lp.op !== undefined) props.op = lp.op;
    }
    const lf = lineFeat(pts, props);
    if (lf) q['anc-roads'].push(lf);
  }
  for (const lane of (L.suburb && L.suburb.lanes) || []) {
    const lf = lineFeat(lane, { grade: 'lane', e: 'a' });
    if (lf) q['anc-roads'].push(lf);
  }

  // ── 桥：pair 跨江桥 / cross 过水桥 ──
  for (const b of L.bridges || []) {
    if (!b) continue;
    const e = roadEraTag(objEra(doc, b));
    if (b.kind === 'pair' && Array.isArray(b.a) && Array.isArray(b.b)) {
      const lf = lineFeat([b.a, b.b], { kind: 'pair', e });
      if (lf) q['anc-bridges'].push(lf);
    } else if (b.kind === 'cross' && Array.isArray(b.pts) && b.pts.length >= 2) {
      const lf = lineFeat([b.pts[0], b.pts[b.pts.length - 1]], { kind: 'cross', grade: b.grade || 'lane', e });
      if (lf) q['anc-bridges'].push(lf);
    }
  }

  // ── 城墙 / 城门 / 敌台 / 水门 / 瓮城 / 残墙 / 开城环道 ──
  if (wall && Array.isArray(wall.loop) && wall.loop.length >= 3) {
    const loop = wall.loop, solid = wall.solid || [], n = loop.length;
    if (era === 'open') {
      const ring = loop.concat([loop[0]]);
      const lf = lineFeat(ring, { kind: 'ring' });
      if (lf) q['anc-walls'].push(lf);
    } else if (era !== 'modern') {
      let cur = [];
      const flush = () => { if (cur.length >= 2) { const lf = lineFeat(cur, { kind: 'wall' }); if (lf) q['anc-walls'].push(lf); } cur = []; };
      for (let i = 0; i < n; i++) {
        const a = loop[i], b = loop[(i + 1) % n];
        if (!solid[i]) { flush(); continue; }
        if (!cur.length) cur.push(a);
        cur.push(b);
      }
      flush();
      if (era === 'ruin') {
        let g = [];
        const flushG = () => { if (g.length >= 2) { const lf = lineFeat(g, { kind: 'gone' }); if (lf) q['anc-walls'].push(lf); } g = []; };
        for (let i = 0; i < n; i++) {
          const a = loop[i], b = loop[(i + 1) % n];
          if (solid[i]) { flushG(); continue; }
          if (!g.length) g.push(a);
          g.push(b);
        }
        flushG();
      }
      const thick = Number(wall.thick) || 2.2 * S;
      for (const wg of wall.waterGates || []) {
        const lf = lineFeat([[wg.ax, wg.ay], [wg.bx, wg.by]], { kind: 'watergate' });
        if (lf) q['anc-walls'].push(lf);
      }
      for (const bc of wall.barbicans || []) {
        if (!bc || !Array.isArray(bc.loop) || bc.loop.length < 3) continue;
        const lf = lineFeat(bc.loop.concat([bc.loop[0]]), { kind: 'barbican' });
        if (lf) q['anc-walls'].push(lf);
      }
      for (const t of wall.towers || []) {
        if (!t || !Number.isFinite(t.x)) continue;
        q['anc-wall-points'].push(feat({ type: 'Point', coordinates: toLL([t.x, t.y]) }, { kind: 'tower', r: thick * 1.15 }));
      }
      for (const g of wall.gates || []) {
        if (!g || !Number.isFinite(g.x)) continue;
        q['anc-wall-points'].push(feat({ type: 'Point', coordinates: toLL([g.x, g.y]) }, { kind: 'gate' }));
        if (g.bridge) {
          const d0 = thick / 2 + 1.5 * S, d1 = (Number(wall.moatD) || 0) + (Number(wall.moatW) || 0) / 2 + 2.5 * S;
          const A = [g.x + (g.nx || 0) * d0, g.y + (g.ny || 0) * d0];
          const B = [g.x + (g.nx || 0) * d1, g.y + (g.ny || 0) * d1];
          const lf = lineFeat([A, B], { kind: 'gatebridge' });
          if (lf) q['anc-walls'].push(lf);
        }
      }
    } else {
      // 现代城 + 手画新墙：只要有实墙段就按纸面城墙画（对象级时代混搭：现代城也能加一段古城墙）
      const hasWallSeg = solid.some(Boolean) || wall.custom;
      if (hasWallSeg) {
        let cur = [];
        const flush = () => { if (cur.length >= 2) { const lf = lineFeat(cur, { kind: 'wall' }); if (lf) q['anc-walls'].push(lf); } cur = []; };
        for (let i = 0; i < n; i++) {
          const a = loop[i], b = loop[(i + 1) % n];
          if (solid.length && !solid[i]) { flush(); continue; }
          if (!cur.length) cur.push(a);
          cur.push(b);
        }
        flush();
        for (const t of wall.towers || []) if (t && Number.isFinite(t.x)) q['anc-wall-points'].push(feat({ type: 'Point', coordinates: toLL([t.x, t.y]) }, { kind: 'tower' }));
        for (const g of wall.gates || []) if (g && Number.isFinite(g.x)) q['anc-wall-points'].push(feat({ type: 'Point', coordinates: toLL([g.x, g.y]) }, { kind: 'gate' }));
      }
    }
  }

  // ── 地标：院落主屋 + 地标点 ──
  const parcelBlockIds = new Set((L.parcels || []).map((p) => p && p.blockId).filter(Boolean));
  const inPoly = (p, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (((a[1] > p[1]) !== (b[1] > p[1])) && (p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0])) c = !c;
    }
    return c;
  };
  for (const lm of L.landmarks || []) {
    if (!lm || !Number.isFinite(lm.x)) continue;
    const oe = objEra(doc, lm);
    if (lm.compound && Number(lm.w) > 0 && Number(lm.d) > 0) {
      const blk = (L.blocks || []).find((b) => b && b.poly && inPoly([lm.x, lm.y], b.poly));
      if (!(blk && parcelBlockIds.has(blk.id))) {
        const f = polyFeat(rotRect(lm.x, lm.y, lm.w, lm.d, lm.ang || 0), { c: pal.lmRoof[era] ? pal.lmRoof[era].main : '#d5d0c9', kind: lm.kind || 'other' });
        if (f) q['anc-landmark-compounds'].push(f);
      }
    }
    q['anc-landmarks'].push(feat({ type: 'Point', coordinates: toLL([lm.x, lm.y]) }, {
      kind: lm.kind || 'other', name: lm.name || '', landmark: true, e: roadEraTag(oe),
    }));
  }

  // ── 标注：城名 / 坊名 / 地标名 / 路名 / POI 名（look.size → sm，look.color → c）──
  const roadById = new Map((L.roads || []).map((r) => [r && r.id, r]));
  for (const l of L.labels || []) {
    if (!l || !l.text || !Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
    const kind = l.kind || 'custom';
    const lp = lookProps(l) || {};
    const lprops = { ...(lp.sm !== undefined ? { sm: lp.sm } : {}), ...(lp.c ? { c: lp.c } : {}) };
    if (kind === 'street') {
      const rd = l.roadId ? roadById.get(l.roadId) : null;
      if (rd && Array.isArray(rd.pts) && rd.pts.length >= 2) {
        const lf = lineFeat(pathOfLine(rd), { text: String(l.text), kind: 'street', ...lprops });
        if (lf) q['anc-street-labels'].push(lf);
        continue;
      }
    }
    if (kind === 'poi') {
      q['anc-poi-labels'].push(feat({ type: 'Point', coordinates: toLL([l.x, l.y]) }, { text: String(l.text), kind: 'poi', ...lprops }));
      continue;
    }
    q['anc-labels'].push(feat({ type: 'Point', coordinates: toLL([l.x, l.y]) }, { text: String(l.text), kind, ...lprops }));
  }

  // ── POI 圆标（symbol 层自带避让）──
  for (const p of L.pois || []) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const icon = p.icon || 'map-pin';
    const lp = lookProps(p) || {};
    const color = lp.c || p.color || '#c9704a';
    const oe = objEra(doc, p);
    q['anc-pois'].push(feat({ type: 'Point', coordinates: toLL([p.x, p.y]) }, {
      id: p.id || '', kind: p.kind || 'shop', icon, color, name: p.name || '',
      e: roadEraTag(oe),
      badge: 'anc-badge-' + icon + '-' + String(color).replace('#', ''),
      ...(lp.sm !== undefined ? { sm: lp.sm } : {}),
    }));
  }

  const out = {};
  for (const id of ANCIENT_SOURCE_IDS) out[id] = fc(q[id]);
  return out;
}

// ── 米 → 当前 zoom 下的像素（MapLibre 相机口径与 cityModernMap.cameraForView 同一把尺）──
const WORLD_M_PER_PX_Z0 = 40075016.686 / 512;
const LAT_COS = Math.cos((31.2324 * Math.PI) / 180);
const PX_PER_M_Z0 = 1 / (WORLD_M_PER_PX_Z0 * LAT_COS);
export function metersToPxExpr(meters) {
  const m = Number(meters) || 0;
  return ['interpolate', ['exponential', 2], ['zoom'], 0, m * PX_PER_M_Z0, 24, m * PX_PER_M_Z0 * 16777216];
}
/** 带对象级宽度倍率（属性 wm，缺省 1）的宽度表达式 */
export function metersToPxExprW(meters, prop = 'wm') {
  const m = Number(meters) || 0;
  const k = ['coalesce', ['get', prop], 1];
  return ['interpolate', ['exponential', 2], ['zoom'], 0, ['*', m * PX_PER_M_Z0, k], 24, ['*', m * PX_PER_M_Z0 * 16777216, k]];
}

const ROAD_ORDER = ['outer', 'lane', 'river', 'main', 'highway', 'arterial'];
function roadWidthsM(pal, S) {
  const out = {};
  for (const [g, spec] of Object.entries(pal.road)) out[g] = { w: spec.w * S, case: spec.case * S };
  return out;
}

// ── 图层分组（给图层透明度 / 重排用）──
export const LAYER_GROUPS_DEFAULT = ['country', 'blocks', 'parcels', 'roads', 'landmarks', 'water', 'walls', 'bridges', 'pois', 'labels'];
export function layerGroupOf(id) {
  const s = String(id || '');
  if (s === 'anc-bg') return 'bg';
  if (s.startsWith('anc-country') || s.startsWith('anc-suburb')) return 'country';
  if (s === 'anc-blocks' || s === 'anc-yards' || s === 'anc-trees') return 'blocks';
  if (s.startsWith('anc-parcels')) return 'parcels';
  if (s === 'anc-water' || s === 'anc-water-outline' || s === 'anc-water-stream' || s === 'anc-water-land' || s.startsWith('anc-moat')) return 'water';
  if (s.startsWith('anc-road')) return 'roads';
  if (s.startsWith('anc-bridge')) return 'bridges';
  if (s.startsWith('anc-wall')) return 'walls';
  if (s.startsWith('anc-landmark')) return 'landmarks';
  if (s === 'anc-label-poi' || s.startsWith('anc-label')) return 'labels';
  if (s.startsWith('anc-poi')) return 'pois';
  return 'other';
}
/** 读图层级样式：{ opacity, order }（缺省 1 / 默认序） */
export function layerStyleOf(doc, key) {
  const st = doc && doc.style && doc.style.layers && doc.style.layers[key];
  const op = st && Number.isFinite(st.opacity) ? Math.max(0.05, Math.min(1, st.opacity)) : 1;
  const order = st && Number.isFinite(st.order) ? st.order : null;
  return { opacity: op, order };
}
const OPACITY_PROPS = ['fill-opacity', 'line-opacity', 'circle-opacity', 'icon-opacity', 'text-opacity', 'background-opacity'];

/** 把图层级透明度 + 重排应用到图层数组（纯函数，返回新数组） */
export function applyLayerStyleToLayers(doc, layers) {
  const out = layers.map((l) => ({ ...l }));
  // 透明度：按组乘到该层已有的 opacity 属性上（没有就补一个）
  const groupOp = {};
  for (const g of LAYER_GROUPS_DEFAULT) groupOp[g] = layerStyleOf(doc, g).opacity;
  for (const l of out) {
    const g = layerGroupOf(l.id);
    const op = g === 'bg' ? 1 : (groupOp[g] === undefined ? 1 : groupOp[g]);
    if (op >= 0.999 || !l.paint) continue;
    let hit = false;
    for (const k of OPACITY_PROPS) {
      if (l.paint[k] !== undefined) {
        const cur = l.paint[k];
        l.paint[k] = (typeof cur === 'number') ? cur * op : ['*', cur, op];
        hit = true;
      }
    }
    if (!hit) {
      const prop = l.type === 'fill' ? 'fill-opacity' : l.type === 'line' ? 'line-opacity' : l.type === 'circle' ? 'circle-opacity' : l.type === 'symbol' ? 'icon-opacity' : null;
      if (prop) l.paint[prop] = op;
    }
  }
  // 重排：按组的 order 排序（稳定；bg 永远最底）
  const orderOf = (g, i) => {
    if (g === 'bg') return -1e6;
    const idx = LAYER_GROUPS_DEFAULT.indexOf(g);
    const custom = layerStyleOf(doc, g).order;
    return Number.isFinite(custom) ? custom : (idx >= 0 ? idx : 50);
  };
  const withIdx = out.map((l, i) => ({ l, i, g: layerGroupOf(l.id) }));
  withIdx.sort((a, b) => {
    const oa = orderOf(a.g, a.i), ob = orderOf(b.g, b.i);
    if (oa !== ob) return oa - ob;
    return a.i - b.i;
  });
  return withIdx.map((x) => x.l);
}

/** 统一纸面制图 MapLibre 样式（全部 anc-* 源；空源先建好，load 后 updateAncientSources 灌数据） */
export function buildAncientStyle(doc, loc) {
  const S = protoScaleOf(doc);
  const era = eraOfDoc(doc);
  const pal = themePaletteOf(doc);
  const wallPal = pal.wall[era] || pal.wall.stone;
  const base = fontBase(loc);
  const sources = {};
  for (const id of ANCIENT_SOURCE_IDS) sources[id] = { type: 'geojson', data: fc() };
  const layers = [];
  const push = (l) => layers.push(l);

  push({ id: 'anc-bg', type: 'background', paint: { 'background-color': pal.bg } });
  push({ id: 'anc-country', type: 'fill', source: 'anc-country', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.9 } });
  push({ id: 'anc-suburb', type: 'fill', source: 'anc-suburb', paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': pal.roofEdge } });
  push({ id: 'anc-blocks', type: 'fill', source: 'anc-blocks', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': ['coalesce', ['get', 'op'], 1] } });
  push({ id: 'anc-yards', type: 'fill', source: 'anc-yards', paint: { 'fill-color': ['get', 'c'] } });
  // 树点（放大才出，全景不撒绿糖豆）
  push({
    id: 'anc-trees', type: 'circle', source: 'anc-trees', minzoom: 13.5,
    paint: {
      'circle-color': pal.tree, 'circle-stroke-color': pal.treeEdge, 'circle-stroke-width': 0.6,
      'circle-opacity': 0.92,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13.5, 0.9, 16, 2.2, 19, 4.8],
    },
  });
  // 屋顶：纸面暖灰楼块 + 极细浅边；对象级 op 可调透明
  push({ id: 'anc-parcels', type: 'fill', source: 'anc-parcels', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': ['coalesce', ['get', 'op'], 1], 'fill-outline-color': pal.roofEdge } });
  push({ id: 'anc-parcels-outline', type: 'line', source: 'anc-parcels', layout: { 'line-join': 'round' }, paint: { 'line-color': pal.roofEdge, 'line-width': metersToPxExpr(0.3 * S), 'line-opacity': 0.85 } });

  // 道路：郊野路 → 巷 → 滨河路 → 主街 → 官道 → 主干（古城纸面）+ 现代纸面宽路（e=m）+ 对象覆盖（ov）
  const rw = roadWidthsM(pal, S);
  for (const g of ROAD_ORDER) {
    const spec = pal.road[g];
    if (!spec) continue;
    const fltA = ['all', ['==', ['get', 'grade'], g], ['!', ['==', ['get', 'e'], 'm']], ['!=', ['get', 'ov'], 1]];
    const fltM = ['all', ['==', ['get', 'grade'], g], ['==', ['get', 'e'], 'm'], ['!=', ['get', 'ov'], 1]];
    const fltO = ['all', ['==', ['get', 'grade'], g], ['==', ['get', 'ov'], 1]];
    if (spec.case) {
      push({
        id: 'anc-road-' + g + '-case', type: 'line', source: 'anc-roads', filter: fltA,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': spec.edge, 'line-width': metersToPxExpr(rw[g].case) },
      });
    }
    push({
      id: 'anc-road-' + g, type: 'line', source: 'anc-roads', filter: fltA,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': spec.fill, 'line-width': metersToPxExpr(rw[g].w) },
    });
    // 对象级 look 覆盖（线色 / 线宽倍率 / 不透明度）
    if (spec.case) {
      push({
        id: 'anc-road-' + g + '-ov-case', type: 'line', source: 'anc-roads', filter: ['all', ['==', ['get', 'grade'], g], ['==', ['get', 'ov'], 1]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['coalesce', ['get', 'c'], spec.edge], 'line-width': metersToPxExprW(rw[g].case * 1.08, 'wm'), 'line-opacity': ['coalesce', ['get', 'op'], 1] },
      });
    }
    push({
      id: 'anc-road-' + g + '-ov', type: 'line', source: 'anc-roads', filter: fltO,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['coalesce', ['get', 'c'], spec.fill], 'line-width': metersToPxExprW(rw[g].w, 'wm'), 'line-opacity': ['coalesce', ['get', 'op'], 1] },
    });
    // 现代纸面宽路：更宽 + 淡米色路面 + 中线虚线（arterial / main / highway）
    const mw = (pal.modernRoad && pal.modernRoad[g]) || 0;
    if (mw > 0) {
      push({
        id: 'anc-road-m-' + g + '-case', type: 'line', source: 'anc-roads', filter: fltM,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': spec.edge, 'line-width': metersToPxExpr((mw + 2.2) * S) },
      });
      push({
        id: 'anc-road-m-' + g, type: 'line', source: 'anc-roads', filter: fltM,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': spec.fill, 'line-width': metersToPxExpr(mw * S) },
      });
      if (g === 'arterial' || g === 'main' || g === 'highway') {
        push({
          id: 'anc-road-m-' + g + '-center', type: 'line', source: 'anc-roads', filter: fltM,
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: { 'line-color': pal.roadCenter, 'line-width': metersToPxExpr(0.32 * S), 'line-dasharray': [3, 2.4], 'line-opacity': 0.85 },
        });
      }
      push({
        id: 'anc-road-m-' + g + '-ov', type: 'line', source: 'anc-roads', filter: ['all', ['==', ['get', 'grade'], g], ['==', ['get', 'e'], 'm'], ['==', ['get', 'ov'], 1]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['coalesce', ['get', 'c'], spec.fill], 'line-width': metersToPxExprW(mw * S, 'wm'), 'line-opacity': ['coalesce', ['get', 'op'], 1] },
      });
    }
  }

  // 地标院落主屋
  push({
    id: 'anc-landmark-compounds', type: 'fill', source: 'anc-landmark-compounds',
    paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': pal.roofEdge },
  });
  push({
    id: 'anc-landmark-compounds-line', type: 'line', source: 'anc-landmark-compounds',
    paint: { 'line-color': pal.roofEdge, 'line-width': metersToPxExpr(0.55 * S) },
  });

  // 水系（压在路上：水 → 墙 → 桥）
  push({ id: 'anc-water', type: 'fill', source: 'anc-water', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'c'], 'fill-opacity': ['coalesce', ['get', 'op'], 1], 'fill-outline-color': pal.waterEdge } });
  push({ id: 'anc-water-outline', type: 'line', source: 'anc-water', filter: ['==', ['geometry-type'], 'Polygon'], layout: { 'line-join': 'round' }, paint: { 'line-color': pal.waterEdge, 'line-width': metersToPxExpr(0.95 * S) } });
  push({ id: 'anc-water-stream', type: 'line', source: 'anc-water', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': pal.water, 'line-width': metersToPxExpr(2.0 * S) } });
  push({ id: 'anc-water-land', type: 'fill', source: 'anc-water-land', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': pal.waterEdge } });
  const wallObj = doc && doc.layers && doc.layers.walls && doc.layers.walls[0];
  if (wallObj && Array.isArray(wallObj.moat) && wallObj.moat.length) {
    const mp = pal.moat[wallObj.moatKind || 'water'] || pal.moat.water;
    const mw = Number(wallObj.moatW) || 7.5 * S;
    push({ id: 'anc-moat-case', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.edge, 'line-width': metersToPxExpr(mw + 2.6 * S) } });
    push({ id: 'anc-moat-fill', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.fill, 'line-width': metersToPxExpr(mw) } });
    push({ id: 'anc-moat-inner', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.inner, 'line-width': metersToPxExpr(mw * 0.4), 'line-opacity': 0.55 } });
  }

  // 城墙（含开城环道 / 残城虚线 / 水门 / 瓮城 / 门桥）
  if (era === 'open') {
    push({ id: 'anc-wall-ring-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'ring'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': pal.road.arterial.edge, 'line-width': metersToPxExpr(5.6 * S * 0.7) } });
    push({ id: 'anc-wall-ring-fill', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'ring'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': pal.road.arterial.fill, 'line-width': metersToPxExpr(3.9 * S * 0.7) } });
  } else {
    const thick = Number(wallObj && wallObj.thick) || 2.2 * S;
    push({ id: 'anc-wall-gone', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gone'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#c6bda6', 'line-width': metersToPxExpr(1.3 * S), 'line-dasharray': [3, 2.4] } });
    push({ id: 'anc-wall-case', type: 'line', source: 'anc-walls', filter: ['in', ['get', 'kind'], ['literal', ['wall', 'barbican']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(thick + 1.4 * S) } });
    push({ id: 'anc-wall-face', type: 'line', source: 'anc-walls', filter: ['in', ['get', 'kind'], ['literal', ['wall', 'barbican']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': wallPal.face, 'line-width': metersToPxExpr(Math.max(0.3, thick - 0.6 * S)) } });
    push({ id: 'anc-wall-watergate-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'watergate'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(thick * 0.9 + 1.3 * S) } });
    push({ id: 'anc-wall-watergate-face', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'watergate'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.face, 'line-width': metersToPxExpr(Math.max(0.3, thick * 0.9 - 0.4 * S)) } });
    push({ id: 'anc-wall-gatebridge-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gatebridge'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(6.6 * S) } });
    push({ id: 'anc-wall-gatebridge-fill', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gatebridge'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.bridge, 'line-width': metersToPxExpr(4.8 * S) } });
    push({ id: 'anc-wall-towers', type: 'circle', source: 'anc-wall-points', filter: ['==', ['get', 'kind'], 'tower'], paint: { 'circle-color': wallPal.tower, 'circle-stroke-color': wallPal.case, 'circle-stroke-width': 1.1, 'circle-radius': metersToPxExpr(thick * 1.15) } });
    push({ id: 'anc-wall-gates', type: 'circle', source: 'anc-wall-points', filter: ['==', ['get', 'kind'], 'gate'], paint: { 'circle-color': wallPal.tower, 'circle-stroke-color': wallPal.case, 'circle-stroke-width': 1.2, 'circle-radius': metersToPxExpr(Math.min(4.0 * S, 4.4)) } });
  }

  // 桥：干净的路面 + 路缘
  push({ id: 'anc-bridge-pair-case', type: 'line', source: 'anc-bridges', filter: ['==', ['get', 'kind'], 'pair'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#cfcdca', 'line-width': metersToPxExpr(5.0 * S) } });
  push({ id: 'anc-bridge-pair-fill', type: 'line', source: 'anc-bridges', filter: ['==', ['get', 'kind'], 'pair'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#ffffff', 'line-width': metersToPxExpr(3.4 * S) } });
  for (const g of ROAD_ORDER) {
    const spec = pal.road[g];
    if (!spec) continue;
    const flt = ['all', ['==', ['get', 'kind'], 'cross'], ['==', ['get', 'grade'], g]];
    if (spec.case) {
      push({ id: 'anc-bridge-cross-' + g + '-case', type: 'line', source: 'anc-bridges', filter: flt, layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': spec.edge, 'line-width': metersToPxExpr(spec.case * S) } });
    }
    push({ id: 'anc-bridge-cross-' + g, type: 'line', source: 'anc-bridges', filter: flt, layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': spec.fill, 'line-width': metersToPxExpr(spec.w * S) } });
  }

  // POI 圆标：白边彩圆 + 白色小图标（symbol 自带避让；look.size → sm 倍率）
  // 2027-01-02 POI 厚度（整城缩略下不再比现代样板稀疏）：整城视野（z≈16.3–16.6）徽章直径 24px×0.77≈18.5px，
  // icon-padding 5→3 让更多徽章能同时落位；POI 文字标注 minzoom 17.9→17.0
  push({
    id: 'anc-pois', type: 'symbol', source: 'anc-pois',
    layout: {
      'icon-image': ['get', 'badge'],
      'icon-size': ['interpolate', ['linear'], ['zoom'],
        14, ['*', 0.55, ['coalesce', ['get', 'sm'], 1]],
        16.5, ['*', 0.78, ['coalesce', ['get', 'sm'], 1]],
        17.4, ['*', 0.92, ['coalesce', ['get', 'sm'], 1]],
        20, ['*', 1.08, ['coalesce', ['get', 'sm'], 1]]],
      'icon-padding': 3,
    },
  });

  // 文字标注（深灰字 + 白描边；look.size → sm，look.color → c）
  const halo = 'rgba(255,255,255,0.92)';
  const textSize = (baseSize) => ['*', baseSize, ['coalesce', ['get', 'sm'], 1]];
  const textColor = (baseColor) => ['coalesce', ['get', 'c'], baseColor];
  push({
    id: 'anc-label-poi', type: 'symbol', source: 'anc-poi-labels', minzoom: 17.0,
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Regular'], 'text-size': textSize(9.5), 'text-offset': [0.8, 0], 'text-anchor': 'left', 'text-padding': 8, 'text-optional': true },
    paint: { 'text-color': textColor('#5b564b'), 'text-halo-color': halo, 'text-halo-width': 1.2 },
  });
  push({
    id: 'anc-label-street', type: 'symbol', source: 'anc-street-labels',
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'symbol-placement': 'line', 'text-size': textSize(9.5), 'text-letter-spacing': 0.05, 'text-padding': 14, 'text-optional': true, 'symbol-spacing': 360 },
    paint: { 'text-color': textColor('#4a5a6b'), 'text-halo-color': halo, 'text-halo-width': 1.5 },
  });
  push({
    id: 'anc-label-ward', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'ward'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': textSize(11.5), 'text-padding': 16 },
    paint: { 'text-color': textColor('#6b6252'), 'text-halo-color': halo, 'text-halo-width': 1.8 },
  });
  push({
    id: 'anc-label-landmark', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'landmark'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': textSize(11), 'text-padding': 16 },
    paint: { 'text-color': textColor('#4d3a2a'), 'text-halo-color': halo, 'text-halo-width': 1.8 },
  });
  push({
    id: 'anc-label-custom', type: 'symbol', source: 'anc-labels', filter: ['in', ['get', 'kind'], ['literal', ['custom', 'other']]],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Regular'], 'text-size': textSize(10.5), 'text-padding': 12 },
    paint: { 'text-color': textColor('#55504a'), 'text-halo-color': halo, 'text-halo-width': 1.4 },
  });
  push({
    id: 'anc-label-city', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'city'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': textSize(21), 'text-letter-spacing': 0.12, 'text-padding': 20 },
    paint: { 'text-color': textColor('#2b2b2b'), 'text-halo-color': halo, 'text-halo-width': 2.4 },
  });

  const styled = applyLayerStyleToLayers(doc, layers);
  return { version: 8, glyphs: base + 'maplibre-fonts/{fontstack}/{range}.pbf', sources, layers: styled };
}

/** 编辑/重生成后同步全部古城源 */
export function updateAncientSources(map, doc) {
  if (!map || !doc) return;
  const data = ancientSourcesFromDoc(doc);
  for (const id of ANCIENT_SOURCE_IDS) {
    const src = map.getSource && map.getSource(id);
    if (src && typeof src.setData === 'function') {
      try { src.setData(data[id] || fc()); } catch (e) { /* 未就绪源忽略 */ }
    }
  }
}

/** 按当前文档里的 POI（color × icon）预生成白边彩圆小徽章（不请求外网 sprite；symbol 层自带避让） */
export function addAncientMapIcons(map, doc) {
  if (!map || typeof document === 'undefined') return;
  const pois = (doc && doc.layers && doc.layers.pois) || [];
  const seen = new Set();
  for (const p of pois) {
    const icon = (p && p.icon) || 'map-pin';
    const lookColor = p && p.look && typeof p.look.color === 'string' && p.look.color ? p.look.color : '';
    const color = lookColor || (p && p.color) || '#c9704a';
    const id = 'anc-badge-' + icon + '-' + String(color).replace('#', '');
    if (seen.has(id)) continue;
    seen.add(id);
    try {
      if (map.hasImage && map.hasImage(id)) continue;
      const cv = document.createElement('canvas');
      cv.width = 48; cv.height = 48;
      const ctx = cv.getContext('2d');
      const circle = (r, fill, stroke, lw) => {
        ctx.beginPath(); ctx.arc(24, 24, r, 0, Math.PI * 2);
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
      };
      circle(22, '#fdfbf5', 'rgba(70,62,48,0.38)', 2);
      circle(18.2, color, null, 0);
      try { drawCanvasIcon(ctx, icon, 24, 24, 22, '#ffffff'); } catch (e) { /* 图标缺失只少个图标 */ }
      map.addImage(id, ctx.getImageData(0, 0, 48, 48), { pixelRatio: 2 });
    } catch (e) { /* 图标缺失不阻塞地图 */ }
  }
}

/** 图层开关 → 纸面 MapLibre 层显隐 */
export function applyAncientVisibility(map, vis) {
  if (!map || !map.getStyle) return;
  try {
    const layers = map.getStyle().layers || [];
    for (const l of layers) {
      if (!l || !l.id) continue;
      const id = String(l.id);
      let show = true;
      if (id === 'anc-bg') show = true;
      else if (id.startsWith('anc-country') || id.startsWith('anc-suburb')) show = vis.country !== false;
      else if (id === 'anc-blocks' || id === 'anc-yards' || id === 'anc-trees') show = vis.blocks !== false;
      else if (id.startsWith('anc-parcels')) show = vis.parcels !== false;
      else if (id === 'anc-water' || id === 'anc-water-outline' || id === 'anc-water-stream' || id === 'anc-water-land' || id.startsWith('anc-moat')) show = vis.water !== false;
      else if (id.startsWith('anc-road')) show = vis.roads !== false;
      else if (id.startsWith('anc-bridge')) show = vis.bridges !== false;
      else if (id.startsWith('anc-wall')) show = vis.walls !== false;
      else if (id.startsWith('anc-landmark')) show = vis.landmarks !== false;
      else if (id === 'anc-label-poi') show = vis.labels !== false && vis.pois !== false;
      else if (id.startsWith('anc-label')) show = vis.labels !== false;
      else if (id.startsWith('anc-poi')) show = vis.pois !== false;
      if (typeof map.setLayoutProperty === 'function') {
        try { map.setLayoutProperty(l.id, 'visibility', show ? 'visible' : 'none'); } catch (e) { /* 背景层无布局可见性 */ }
      }
    }
  } catch (e) { /* ignore */ }
}

export { eraOfDoc, objEra, ANC };
