/**
 * cityDoc.js —— 城市文档（cityDoc）数据模型：`.sitian` 内城市的可存盘 / 可编辑形态
 *
 * ⚠️ 纯函数模块：无 DOM、无 IPC、无 Pinia 依赖（Node 侧可直接 import）。
 *
 * 定位（与 cityPlan.js 的分工）：
 *   - `cityPlan.js` = 生成器（街道场 → 流线 → 站点 → 街区），每次从种子重算；
 *   - 本模块 = **城市文档**：生成结果落成一份可序列化、可增量编辑的 JSON
 *     （编辑器改的是这份文档，不再是"改参数重算全城"）。
 *
 * `.sitian` 里的城市文档（v1）：
 *   {
 *     schema: 'sitian.city',
 *     version: '1.0.0',
 *     id: 'city',                         // 城市 id（对应产品 city 实体 id 或生成 id）
 *     name: '',                           // 城名（可为空）
 *     seed: 'city',                       // 生成种子（字符串，cityPlan 同口径）
 *     units: 'm',                         // 坐标单位：米（1px 原型 ≈ 1m，产品 CITY 16m 格距）
 *     frame: { w, h, origin: 'center' },  // 画幅（米），中心为原点 —— 与 cityPlan.js 一致
 *     params: { ... },                    // 生成参数快照（extent/roadSep/motif/rowSep/rowAlong）
 *     layers: {
 *       water:     { rivers: [], lakes: [] },
 *       roads:     [ { id, grade, pts:[[x,y],...] } ],
 *       blocks:    [ { id, poly:[[x,y],...], center:[x,y], area, cover } ],
 *       parcels:   [ { id, blockId, poly } ],
 *       landmarks: [ { id, kind, x, y, w, d } ],
 *       walls:     [ { id, kind, pts } ],
 *       labels:    [ { id, text, x, y, kind } ],
 *       districts: [ { id, name, blockIds:[] } ],
 *     },
 *     meta: { generator: 'cityPlan.generateCityBlocks', generatorVersion: 4, ... },
 *   }
 *
 * 版本约定：改结构 → 升 version + 在 normalizeCityDoc 里补迁移；v1 已落 `roads` + `blocks`
 * + `parcels`（2026-12-25：矩形街区 + 宗地），其余层（landmarks/walls/labels/districts/water）
 * 留空数组，编辑器后续填，**不删字段**。
 *
 * grade 命名（与原型「层级语义」一致）：`arterial` 主干 / `main` 主街 / `lane` 巷 /
 * `outer` 郊野路 / `highway` 官道。cityPlan 的 `majors`（落 families 的族）对应 `lane`，
 * `minors` 对应 `main`（见 generateCityDoc 内注释）。
 */

import { generateCityBlocks, polyArea, polyCenter } from './cityPlan.js';
import { rectifyBlockPoly, parcelsOf, parcelSeedOf, blockDens } from './cityParcels.js';

export const CITY_DOC_SCHEMA = 'sitian.city';
export const CITY_DOC_VERSION = '1.0.0';
export const CITY_DOC_UNITS = 'm';

export const ROAD_GRADES = ['arterial', 'main', 'lane', 'outer', 'highway'];
export const BLOCK_COVERS = ['built', 'park', 'garden', 'green'];
export const LANDMARK_KINDS = ['yamen', 'temple', 'market', 'tower', 'gate', 'dock', 'other'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPair = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const LAYER_ARRAYS = ['roads', 'blocks', 'parcels', 'landmarks', 'walls', 'labels', 'districts'];

/** 空城市文档（全默认值；供编辑器新建 / 测试用） */
export function emptyCityDoc(overrides = {}) {
  const doc = {
    schema: CITY_DOC_SCHEMA,
    version: CITY_DOC_VERSION,
    id: 'city',
    name: '',
    seed: 'city',
    units: CITY_DOC_UNITS,
    frame: { w: 800, h: 800, origin: 'center' },
    params: {},
    layers: {
      water: { rivers: [], lakes: [] },
      roads: [],
      blocks: [],
      parcels: [],
      landmarks: [],
      walls: [],
      labels: [],
      districts: [],
    },
    meta: {},
  };
  if (!isObj(overrides)) return doc;
  return normalizeCityDoc({ ...doc, ...overrides });
}

/**
 * 规范化（不校验语义）：补默认层 / 字段、深拷贝防别名。
 * 幂等：normalize(normalize(x)) 深等。
 */
export function normalizeCityDoc(raw) {
  if (!isObj(raw)) return emptyCityDoc();
  const src = isObj(raw) ? raw : {};
  const layers = isObj(src.layers) ? src.layers : {};
  const water = isObj(layers.water) ? layers.water : {};
  const out = {
    schema: typeof src.schema === 'string' && src.schema ? src.schema : CITY_DOC_SCHEMA,
    version: typeof src.version === 'string' && src.version ? src.version : CITY_DOC_VERSION,
    id: typeof src.id === 'string' && src.id ? src.id : 'city',
    name: typeof src.name === 'string' ? src.name : '',
    seed: typeof src.seed === 'string' ? src.seed : 'city',
    units: typeof src.units === 'string' && src.units ? src.units : CITY_DOC_UNITS,
    frame: {
      w: Number.isFinite(src.frame && src.frame.w) && src.frame.w > 0 ? src.frame.w : 800,
      h: Number.isFinite(src.frame && src.frame.h) && src.frame.h > 0 ? src.frame.h : 800,
      origin: src.frame && src.frame.origin === 'top-left' ? 'top-left' : 'center',
    },
    params: isObj(src.params) ? clone(src.params) : {},
    layers: {
      water: {
        rivers: Array.isArray(water.rivers) ? clone(water.rivers) : [],
        lakes: Array.isArray(water.lakes) ? clone(water.lakes) : [],
      },
    },
    meta: isObj(src.meta) ? clone(src.meta) : {},
  };
  for (const k of LAYER_ARRAYS) {
    out.layers[k] = Array.isArray(layers[k]) ? clone(layers[k]) : [];
  }
  return out;
}

/**
 * 校验城市文档结构。返回 { ok, errors }；errors 是字符串数组（空=通过）。
 * 只查结构/数值/唯一性，不查业务（如"街区不许重叠"由别的守卫管）。
 */
export function validateCityDoc(doc) {
  const errors = [];
  const push = (m) => { if (errors.length < 50) errors.push(m); };
  if (!isObj(doc)) return { ok: false, errors: ['doc 不是对象'] };

  if (doc.schema !== CITY_DOC_SCHEMA) push(`schema 应为 ${CITY_DOC_SCHEMA}，实际 ${String(doc.schema)}`);
  if (!/^\d+\.\d+\.\d+$/.test(String(doc.version || ''))) push(`version 非法：${String(doc.version)}`);
  if (doc.units !== CITY_DOC_UNITS) push(`units 应为 ${CITY_DOC_UNITS}，实际 ${String(doc.units)}`);
  if (!isObj(doc.frame)) push('缺 frame');
  else {
    if (!(Number.isFinite(doc.frame.w) && doc.frame.w > 0)) push('frame.w 非法');
    if (!(Number.isFinite(doc.frame.h) && doc.frame.h > 0)) push('frame.h 非法');
    if (doc.frame.origin !== 'center' && doc.frame.origin !== 'top-left') push(`frame.origin 非法：${String(doc.frame.origin)}`);
  }
  if (!isObj(doc.layers)) return { ok: false, errors: errors.concat('缺 layers') };

  const L = doc.layers;
  if (!isObj(L.water)) push('缺 layers.water');
  else {
    if (!Array.isArray(L.water.rivers)) push('layers.water.rivers 应为数组');
    if (!Array.isArray(L.water.lakes)) push('layers.water.lakes 应为数组');
  }
  for (const k of LAYER_ARRAYS) if (!Array.isArray(L[k])) push(`layers.${k} 应为数组`);

  const uniq = (arr, label, idOf) => {
    if (!Array.isArray(arr)) return;
    const seen = new Set();
    arr.forEach((it, i) => {
      const id = idOf(it);
      if (typeof id !== 'string' || !id) push(`${label}[${i}] 缺 id`);
      else if (seen.has(id)) push(`${label} id 重复：${id}`);
      else seen.add(id);
    });
  };

  if (Array.isArray(L.roads)) {
    uniq(L.roads, 'roads', (r) => r && r.id);
    L.roads.forEach((r, i) => {
      if (!isObj(r)) return push(`roads[${i}] 不是对象`);
      if (!ROAD_GRADES.includes(r.grade)) push(`roads[${i}].grade 非法：${String(r.grade)}`);
      if (!Array.isArray(r.pts) || r.pts.length < 2 || !r.pts.every(isPair)) push(`roads[${i}].pts 应为 ≥2 个数值点`);
    });
  }
  if (Array.isArray(L.blocks)) {
    uniq(L.blocks, 'blocks', (b) => b && b.id);
    L.blocks.forEach((b, i) => {
      if (!isObj(b)) return push(`blocks[${i}] 不是对象`);
      if (!Array.isArray(b.poly) || b.poly.length < 3 || !b.poly.every(isPair)) push(`blocks[${i}].poly 应为 ≥3 个数值点`);
      if (b.cover !== undefined && !BLOCK_COVERS.includes(b.cover)) push(`blocks[${i}].cover 非法：${String(b.cover)}`);
      if (b.center !== undefined && !isPair(b.center)) push(`blocks[${i}].center 非法`);
    });
  }
  if (Array.isArray(L.parcels)) {
    uniq(L.parcels, 'parcels', (p) => p && p.id);
    L.parcels.forEach((p, i) => {
      if (!isObj(p)) return push(`parcels[${i}] 不是对象`);
      if (!Array.isArray(p.poly) || p.poly.length < 3 || !p.poly.every(isPair)) push(`parcels[${i}].poly 应为 ≥3 个数值点`);
    });
  }
  if (Array.isArray(L.landmarks)) {
    uniq(L.landmarks, 'landmarks', (m) => m && m.id);
    L.landmarks.forEach((m, i) => {
      if (!isObj(m)) return push(`landmarks[${i}] 不是对象`);
      if (!(Number.isFinite(m.x) && Number.isFinite(m.y))) push(`landmarks[${i}] 坐标非法`);
    });
  }
  if (Array.isArray(L.walls)) uniq(L.walls, 'walls', (w) => w && w.id);
  if (Array.isArray(L.labels)) uniq(L.labels, 'labels', (l) => l && l.id);
  if (Array.isArray(L.districts)) uniq(L.districts, 'districts', (d) => d && d.id);

  return { ok: errors.length === 0, errors };
}

/** 文档摘要（读数/显示用） */
export function cityDocStats(doc) {
  const L = (doc && doc.layers) || {};
  const arr = (k) => (Array.isArray(L[k]) ? L[k] : []);
  const roadByGrade = {};
  for (const r of arr('roads')) roadByGrade[r.grade] = (roadByGrade[r.grade] || 0) + 1;
  return {
    roads: arr('roads').length,
    roadByGrade,
    blocks: arr('blocks').length,
    parcels: arr('parcels').length,
    landmarks: arr('landmarks').length,
    walls: arr('walls').length,
    labels: arr('labels').length,
    districts: arr('districts').length,
    rivers: ((L.water && L.water.rivers) || []).length,
    lakes: ((L.water && L.water.lakes) || []).length,
    blockArea: arr('blocks').reduce((s, b) => s + (Number.isFinite(b.area) ? b.area : 0), 0),
  };
}

/**
 * 生成城市文档：cityPlan 的街道网 + 街区（矩形化）+ 宗地（v1；P4 迁产品第一段）。
 * input 同 generateCityBlocks（seed/extent/lines/motif/roadSep/rowSep/rowAlong），
 * 另可给 name / id。
 *
 * grade 映射：cityPlan 的 `majors`（family:false，沿其布站的密族）→ `lane`；
 * `minors`（family:true，旋转 90° 的疏族）→ `main`。
 *
 * 街区：`cityParcels.rectifyBlockPoly`（原型 rectifyCells 同式）→ 沿最长边定向矩形（面积守恒 ×0.94，
 * 超出 frame 等比收进）；中心/面积按矩形实算（不是原 Voronoi 的）。
 * 宗地：每个街区按 `parcelsOf` 切成 `{ id:'p-<块序>-<宗地序>', blockId, poly, court? }`；
 * dens 按距城心半径 `blockDens`（城心密、外缘疏）。尚无形态档 → 取默认档（lotW=1，正交里坊）。
 */
export function generateCityDoc(input = {}) {
  const r = generateCityBlocks(input);
  const roads = [];
  (r.majors || []).forEach((l, i) => {
    roads.push({ id: `lane-${i}`, grade: 'lane', pts: clone(l.pts) });
  });
  (r.minors || []).forEach((l, i) => {
    roads.push({ id: `main-${i}`, grade: 'main', pts: clone(l.pts) });
  });
  const extent = Number.isFinite(r.extent) && r.extent > 0 ? r.extent : 300;
  const bounds = [-extent, -extent, extent, extent];
  const blocks = [];
  const parcels = [];
  (r.blocks || []).forEach((b, i) => {
    const id = b.id || `ward-${i}`;
    const raw = clone(b.polygon);
    const poly = rectifyBlockPoly(raw, { shrink: 0.94, bounds });
    const center = polyCenter(poly);
    const area = polyArea(poly);
    blocks.push({
      id,
      poly,
      center,
      area,
      cover: 'built',
    });
    const dens = blockDens(center[0], center[1], extent);
    const lots = parcelsOf(poly, center[0], center[1], parcelSeedOf(center[0], center[1]), dens, 1);
    lots.forEach((lot, k) => {
      const item = { id: `p-${i}-${k}`, blockId: id, poly: clone(lot.poly) };
      if (lot.court) item.court = true;
      parcels.push(item);
    });
  });
  const doc = emptyCityDoc({
    id: typeof input.id === 'string' && input.id ? input.id : 'city',
    name: typeof input.name === 'string' ? input.name : '',
    seed: typeof r.seed === 'string' ? r.seed : 'city',
    frame: { w: extent * 2, h: extent * 2, origin: 'center' },
    params: {
      seed: r.seed,
      extent: r.extent,
      motif: r.traits && r.traits.motif,
      roadSep: Number.isFinite(input.roadSep) ? input.roadSep : 60,
      rowSep: Number.isFinite(input.rowSep) ? input.rowSep : 0.8,
      rowAlong: Number.isFinite(input.rowAlong) ? input.rowAlong : 1.2,
    },
    layers: {
      roads,
      blocks,
      parcels,
    },
    meta: {
      generator: 'cityPlan.generateCityBlocks',
      generatorVersion: Number.isFinite(r.version) ? r.version : 4,
      rectified: true,
    },
  });
  return doc;
}
