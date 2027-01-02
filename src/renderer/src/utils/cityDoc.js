/**
 * cityDoc.js —— 城市文档（cityDoc）数据模型：`.sitian` 内城市的可存盘 / 可编辑形态
 *
 * ⚠️ 纯函数模块：无 DOM、无 IPC、无 Pinia 依赖（Node 侧可直接 import）。
 *
 * `.sitian` 里的城市文档（v1）：
 *   {
 *     schema: 'sitian.city', version: '1.0.0', id, name, seed,
 *     units: 'm', frame: { w, h, origin: 'center' },
 *     params: { seed, extent, roadSep, motif:'proto', water:true },
 *     layers: {                                            // 编辑契约详见 docs/city-doc-editable-contract.md
 *       water:     { rivers:[{id,pts,ws,w}], tributaries:[{id,pts,w0,w1,edge}], lakes:[{id,cx,cy,r,poly,ring,belt}], morph? },
 *       roads:     [ { id, grade, pts } ]            // lane/main/arterial/river(滨河路)/highway/outer(郊野路)
 *       blocks:    [ { id, poly, center, area, tone, dens,
 *                      cover:'built'|'park'|'orchard'|'green',
 *                      use?:'market'|'res'|'civic'|'craft'|'garden', style?:'dense'|'court'|'sparse',
 *                      districtId?, estate?:true, estatePlan?:{yardFill,yard,roofs,trees}, palace?:true } ]
 *       parcels:   [ { id, blockId, poly, tone, court?, courtGreen? } ]        // 宗地=屋基；屋顶由 lotRoofRect 派生
 *       districts: [ { id, cx, cy, ang, dens, use, poly } ]   // 片区肌理（朝向/密度/用地性格）
 *       country:   { blocks:[{id,kind,tone,ang,cx,cy,poly,strips}], hamlets:[{x,y,houses}] }   // 城外郊野
 *       walls:     [ { id, kind:'wall', era:'stone', thick, moatW, moatD, loop, solid, gates, towers, moat, waterGates, barbicans? } ]
 *       landmarks: [ { id, kind, name, icon, x, y, w, d, ang, poly, plan, compound:true } ]    // 占地大院（plan = 院落 op 计划）
 *       bridges:   [ { id, kind:'cross', grade, water:'water', pts } | { id, kind:'pair', a, b } ]
 *       pois:      [ { id, kind, name, icon, x, y, blockId, source? } ]
 *       labels:    [ { id, text, x, y, kind, presetKey } ]
 *       palace?, suburb?, street?                              // 宫城 plan / 关厢 / 街道细节（行道树·斑马线·渠化）
 *     },
 *     meta: { proto:{ halfPx, origin, scale }, seedInt, generator:'cityProto ...', generatorVersion:4, rectified:true, pop, era, eraName, stats },
 *   }
 *
 * 编辑契约（2026-12-26）：cityDoc 是城市**唯一可编辑源文档**；AreaMap 里的 citydoc-* 对象只是它的投影。
 *   所有对象 id 由几何位置散列（stableId/sid）生成：同 seed 同参数重生成逐字节一致，局部增删不会让全城 ID 顺移。
 *
 * 2026-12-25 续（暮雨反馈）：生成链换成 `cityProto.js`（原型 prototype/map-bing-style.html 的 buildCity 移植）：
 *   街道场/流线/加权 Voronoi/矩形化/宗地 + 郊野 + 城郭（墙/门/敌台/护城河/水门）+ 地标大院 + 江/支流/湖 + 跨江桥。
 *   旧的简化生成器（cityPlan/cityWater 直驱）退场；cityPlan cityParcels 仅作几何库（裁剪/宗地/矩形化）复用。
 */

import { generateProtoCity } from './cityProto.js';
import { generateCityPlaces } from './cityPlaces.js';
import { polyArea } from './cityPlan.js';
import { generateModernCity } from './cityModern.js';
import { normalizeLocks, emptyLocks } from './cityLock.js';
import { fixGeneratedGeometry } from './cityGeomFix.js';

export const CITY_DOC_SCHEMA = 'sitian.city';
export const CITY_DOC_VERSION = '1.0.0';
export const CITY_DOC_UNITS = 'm';

export const CITY_ERAS = ['stone', 'earth', 'ruin', 'open', 'modern'];
export const CITY_STYLES = ['auto', 'china', 'north-america', 'europe', 'japan', 'office', 'industrial', 'commercial', 'mixed-residential'];
export const ROAD_GRADES = ['arterial', 'main', 'lane', 'river', 'outer', 'highway'];
export const BLOCK_COVERS = ['built', 'park', 'garden', 'green', 'orchard'];
export const LANDMARK_KINDS = ['yamen', 'temple', 'market', 'tower', 'gate', 'dock', 'other'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPair = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const numOf = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

const LAYER_ARRAYS = ['roads', 'blocks', 'parcels', 'landmarks', 'pois', 'walls', 'labels', 'districts', 'bridges'];

/**
 * 生成器直出文档的组装（2026-12-27 性能）：与 normalizeCityDoc 产出同形同键序，但**不深拷贝**生成器
 * 刚造好的新对象（省 ~30ms/次 + 一批 GC；emptyCityDoc 内部会整份 clone 一遍）。
 */
function assembleGeneratedCityDoc(src) {
  const L = isObj(src.layers) ? src.layers : {};
  const water = isObj(L.water) ? L.water : {};
  const country = isObj(L.country) ? L.country : {};
  const frame = isObj(src.frame) ? src.frame : {};
  const layers = {
    water: {
      rivers: Array.isArray(water.rivers) ? water.rivers : [],
      lakes: Array.isArray(water.lakes) ? water.lakes : [],
      tributaries: Array.isArray(water.tributaries) ? water.tributaries : [],
      ...(isObj(water.morph) ? { morph: water.morph } : {}),
    },
    country: {
      blocks: Array.isArray(country.blocks) ? country.blocks : [],
      hamlets: Array.isArray(country.hamlets) ? country.hamlets : [],
    },
  };
  for (const k of LAYER_ARRAYS) layers[k] = Array.isArray(L[k]) ? L[k] : [];
  if (isObj(L.palace)) layers.palace = L.palace;
  if (isObj(L.suburb)) layers.suburb = L.suburb;
  if (isObj(L.street)) layers.street = L.street;
  return {
    schema: CITY_DOC_SCHEMA,
    version: CITY_DOC_VERSION,
    id: typeof src.id === 'string' && src.id ? src.id : 'city',
    name: typeof src.name === 'string' ? src.name : '',
    seed: typeof src.seed === 'string' ? src.seed : 'city',
    units: CITY_DOC_UNITS,
    frame: {
      w: Number.isFinite(frame.w) && frame.w > 0 ? frame.w : 800,
      h: Number.isFinite(frame.h) && frame.h > 0 ? frame.h : 800,
      origin: frame.origin === 'top-left' ? 'top-left' : 'center',
    },
    params: isObj(src.params) ? src.params : {},
    locks: emptyLocks(),
    layers,
    meta: isObj(src.meta) ? src.meta : {},
  };
}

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
    locks: emptyLocks(),
    layers: {
      water: { rivers: [], lakes: [], tributaries: [] },
      roads: [],
      blocks: [],
      parcels: [],
      country: { blocks: [], hamlets: [] },
      landmarks: [],
      pois: [],
      walls: [],
      bridges: [],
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
  const country = isObj(layers.country) ? layers.country : {};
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
    locks: normalizeLocks(src.locks),
    layers: {
      water: {
        rivers: Array.isArray(water.rivers) ? clone(water.rivers) : [],
        lakes: Array.isArray(water.lakes) ? clone(water.lakes) : [],
        tributaries: Array.isArray(water.tributaries) ? clone(water.tributaries) : [],
        ...(isObj(water.morph) ? { morph: clone(water.morph) } : {}),
      },
      country: {
        blocks: Array.isArray(country.blocks) ? clone(country.blocks) : [],
        hamlets: Array.isArray(country.hamlets) ? clone(country.hamlets) : [],
      },
    },
    meta: isObj(src.meta) ? clone(src.meta) : {},
  };
  for (const k of LAYER_ARRAYS) {
    out.layers[k] = Array.isArray(layers[k]) ? clone(layers[k]) : [];
  }
  if (isObj(layers.palace)) out.layers.palace = clone(layers.palace);
  if (isObj(layers.suburb)) out.layers.suburb = clone(layers.suburb);
  if (isObj(layers.street)) out.layers.street = clone(layers.street);
  // 三级样式（2027-01-02）：主题 + 图层透明度/重排（对象级 look 挂在对象上，随对象走）
  // 只在存在时透传（生成器直出文档没有 style → 与旧版逐字节一致）
  if (isObj(src.style)) out.style = clone(src.style);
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
    if (L.water.tributaries !== undefined && !Array.isArray(L.water.tributaries)) push('layers.water.tributaries 应为数组');
    if (L.water.morph !== undefined && !isObj(L.water.morph)) push('layers.water.morph 应为对象');
  }
  for (const k of LAYER_ARRAYS) if (!Array.isArray(L[k])) push(`layers.${k} 应为数组`);
  if (L.country !== undefined) {
    if (!isObj(L.country)) push('layers.country 应为对象');
    else {
      if (!Array.isArray(L.country.blocks)) push('layers.country.blocks 应为数组');
      if (!Array.isArray(L.country.hamlets)) push('layers.country.hamlets 应为数组');
    }
  }
  if (L.palace !== undefined) {
    if (!isObj(L.palace)) push('layers.palace 应为对象');
    else if (!Array.isArray(L.palace.plan)) push('layers.palace.plan 应为数组');
  }
  if (L.suburb !== undefined) {
    if (!isObj(L.suburb)) push('layers.suburb 应为对象');
    else for (const k of ['lanes', 'lots', 'blocks', 'parks', 'steles']) {
      if (!Array.isArray(L.suburb[k])) push(`layers.suburb.${k} 应为数组`);
    }
  }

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
  for (const key of ['landmarks', 'pois']) {
    if (Array.isArray(L[key])) {
      uniq(L[key], key, (m) => m && m.id);
      L[key].forEach((m, i) => {
        if (!isObj(m)) return push(`${key}[${i}] 不是对象`);
        if (!(Number.isFinite(m.x) && Number.isFinite(m.y))) push(`${key}[${i}] 坐标非法`);
      });
    }
  }
  if (Array.isArray(L.walls)) {
    uniq(L.walls, 'walls', (w) => w && w.id);
    L.walls.forEach((w, i) => {
      if (!isObj(w)) return push(`walls[${i}] 不是对象`);
      if (Array.isArray(w.loop)) {
        for (const p of w.loop) if (!isPair(p)) { push(`walls[${i}].loop 应为数值点`); break; }
      }
    });
  }
  if (Array.isArray(L.bridges)) {
    L.bridges.forEach((b, i) => {
      if (!isObj(b)) return push(`bridges[${i}] 不是对象`);
      if (b.kind === 'cross' || (!b.a && Array.isArray(b.pts))) {
        if (!Array.isArray(b.pts) || b.pts.length < 2 || !b.pts.every(isPair)) push(`bridges[${i}].pts 应为 ≥2 个数值点`);
      } else if (!isPair(b.a) || !isPair(b.b)) push(`bridges[${i}] 应为 {a,b} 数值点`);
    });
  }
  if (Array.isArray(L.labels)) uniq(L.labels, 'labels', (l) => l && l.id);
  if (Array.isArray(L.districts)) uniq(L.districts, 'districts', (d) => d && d.id);
  if (doc.locks !== undefined) {
    if (!isObj(doc.locks)) push('locks 应为对象');
    else {
      for (const k of ['layers', 'objects', 'blocks']) {
        if (doc.locks[k] !== undefined && !Array.isArray(doc.locks[k])) push(`locks.${k} 应为数组`);
      }
    }
  }

  if (doc.style !== undefined && !isObj(doc.style)) push('style 应为对象');
  return { ok: errors.length === 0, errors };
}

/**
 * 存档量化（2026-12-29）：写盘前把几何数值压到 2~3 位小数（坐标 1cm；角度/单位向量/密度等 3 位），
 * 结构、id、字符串不动；运行期内存文档保持全精度。默认 520m 石城整份 JSON 体积约 -55%。
 */
const COMPACT_KEEP = new Set(['seedInt', 'scale']);
const COMPACT_3 = /(ang|dx|dy|nx|ny|px|py|dens|density|curvature|pop|birth|t|k)$/;
export function compactCityDoc(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const walk = (v, key) => {
    if (typeof v === 'number') {
      if (!Number.isFinite(v) || Number.isInteger(v) || COMPACT_KEEP.has(key)) return v;
      const f = COMPACT_3.test(key) ? 1000 : 100;
      const r = Math.round(v * f) / f;
      return r === 0 ? 0 : r;
    }
    if (Array.isArray(v)) {
      const out = new Array(v.length);
      for (let i = 0; i < v.length; i++) out[i] = walk(v[i], key);
      return out;
    }
    if (v && typeof v === 'object') {
      const out = {};
      for (const k of Object.keys(v)) out[k] = walk(v[k], k);
      return out;
    }
    return v;
  };
  return walk(doc, '');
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
    pois: arr('pois').length,
    walls: arr('walls').length,
    labels: arr('labels').length,
    districts: arr('districts').length,
    rivers: ((L.water && L.water.rivers) || []).length,
    lakes: ((L.water && L.water.lakes) || []).length,
    fields: ((L.country && L.country.blocks) || []).length,
    blockArea: arr('blocks').reduce((s, b) => s + (Number.isFinite(b.area) ? b.area : 0), 0),
  };
}

/**
 * 生成城市文档（原型生成链移植版，2026-12-25 续）。
 * input: { seed, extent, roadSep, name, id }
 * 输出 layers：water（江/支流/湖）/ roads / blocks / parcels / country（郊野）/ walls（城郭）/ landmarks（地标大院）/ bridges；
 * 再由 cityPlaces 补 POI / 地名标注（40 个地标里 4 个主地标带占地院落 plan）。
 */
export function generateCityDoc(input = {}) {
  const seed = typeof input.seed === 'string' && input.seed ? input.seed : 'city';
  const extent = Math.max(100, numOf(input.extent, 300));
  const roadSep = Math.max(20, numOf(input.roadSep, 60));
  // 人口（P13 移植）：0.15~1，默认 1 = 建满；小于 1 时按“城心早/墙根晚 + 沿街连片”逐户入住
  const pop = Math.min(1, Math.max(0.15, numOf(input.pop == null || input.pop === '' ? 1 : input.pop, 1)));
  // 时代档（原型 ERA + 2026-12-27 现代/未来档）：stone 砖石城 / earth 土城 / ruin 残城 / open 开城 / modern 现代城
  const era = CITY_ERAS.includes(input.era) ? input.era : 'stone';
  const style = CITY_STYLES.includes(input.style) ? input.style : 'auto';
  const docId = typeof input.id === 'string' && input.id ? input.id : 'city';
  const docName = typeof input.name === 'string' ? input.name : '';

  // ── 现代/未来城：无墙无壕、宽路大街区、OFMP 平顶楼/高层、机动车道 ──
  if (era === 'modern') {
    const modern = generateModernCity({ seed, extent, roadSep, pop, style, name: docName });
    // 2027-01-02 生成器几何修补（断头路 / 桥衔接）：先修路桥，再让地点层按修好的路网落点
    const mfix = fixGeneratedGeometry({ frame: { w: extent * 2, h: extent * 2 }, layers: modern.layers, meta: modern.meta });
    if (modern.stats) {
      modern.stats.roads = modern.layers.roads.length;
      modern.stats.roadByGrade = modern.layers.roads.reduce((m, r) => { m[r.grade] = (m[r.grade] || 0) + 1; return m; }, {});
      modern.stats.bridges = modern.layers.bridges.length;
    }
    const baseDoc = {
      id: docId, name: docName, seed,
      frame: { w: extent * 2, h: extent * 2, origin: 'center' },
      params: { extent, era: 'modern', style },
      meta: modern.meta,
      layers: modern.layers,
    };
    const places = generateCityPlaces(baseDoc);
    // 2026-12-30 接入 Bright 样张：POI 与片区/路名标注直接用生成器（gen_city 移植版）产出的
    // OpenMapTiles 语义数据（class/rank 供 MapLibre 样式使用）；地标仍由 cityPlaces 按整块场地生成。
    const modernPois = Array.isArray(modern.layers.pois) && modern.layers.pois.length ? modern.layers.pois : places.pois;
    const modernLabels = Array.isArray(modern.layers.labels) && modern.layers.labels.length ? modern.layers.labels.slice() : places.labels.slice();
    const seenLm = new Set(modernLabels.filter((l) => l && l.text).map((l) => l.text + '@' + Math.round(l.x) + ',' + Math.round(l.y)));
    let lbSeq = modernLabels.length;
    for (const lm of places.landmarks) {
      const key = lm.name + '@' + Math.round(lm.x) + ',' + Math.round(lm.y);
      if (seenLm.has(key)) continue;
      seenLm.add(key);
      modernLabels.push({ id: 'lmlb-' + (lbSeq++), text: lm.name, kind: 'landmark', presetKey: 'town', x: lm.x, y: lm.y });
    }
    const mdoc = assembleGeneratedCityDoc({
      id: docId,
      name: docName,
      seed,
      frame: { w: extent * 2, h: extent * 2, origin: 'center' },
      params: {
        seed, extent, roadSep, pop, era, style,
        motif: 'modern', water: modern.layers.water.rivers.length > 0, proto: false,
      },
      layers: {
        ...modern.layers,
        landmarks: places.landmarks,
        pois: modernPois,
        labels: modernLabels,
      },
      meta: {
        ...modern.meta,
        stats: modern.stats,
        geomFix: mfix,
      },
    });
    return mdoc;
  }

  const proto = generateProtoCity({ seed, extent, roadSep, pop, era });
  const L = proto.layers;
  // 2027-01-02 生成器几何修补（断头路 / 桥衔接）：同 seed 同结果，只动 roads/bridges 的几何；
  // 先修再出地点层，POI/地名与修好的路网一致
  const gfix = fixGeneratedGeometry({ frame: { w: extent * 2, h: extent * 2 }, layers: L, meta: proto.meta });
  if (proto.stats) {
    proto.stats.roads = L.roads.length;
    proto.stats.roadByGrade = L.roads.reduce((m, r) => { m[r.grade] = (m[r.grade] || 0) + 1; return m; }, {});
    proto.stats.bridges = L.bridges.length;
  }
  // 时代联动词表（原型 ERA_WORDS）：同一座城按时代换称法
  const ERA_LM_NAMES = {
    stone: { yamen: '衙署', temple: '文庙', tower: '鼓楼', market: '市集' },
    earth: { yamen: '县衙', temple: '城隍庙', tower: '望楼', market: '草市' },
    ruin: { yamen: '旧衙', temple: '残庙', tower: '残楼', market: '废市' },
    open: { yamen: '市政厅', temple: '学堂', tower: '钟楼', market: '市场' },
    modern: { yamen: '市政厅', temple: '图书馆', tower: '电视塔', market: '商业中心' },
  };
  const eraNames = ERA_LM_NAMES[era] || ERA_LM_NAMES.stone;

  // ── 地标：主地标（衙署/文庙/市集/鼓楼）用原位大院（带 plan），其余沿用地点层的模板点位 ──
  const major = L.landmarks.slice();
  const majorByKind = new Map(major.map((m) => [m.kind, m]));
  const minorDoc = {
    seed,
    name: typeof input.name === 'string' ? input.name : '',
    frame: { w: extent * 2, h: extent * 2 },
    params: { extent },
    layers: { blocks: L.blocks.filter((b) => !b.vacant), roads: L.roads, water: L.water },
  };
  const places = generateCityPlaces(minorDoc);
  const replaceName = { yamen: '衙署', temple: '文庙', tower: '鼓楼', market: '东市' };   // 模板名（cityPlaces 常量）
  const landmarks = places.landmarks.map((lm) => {
    for (const [kind, nm] of Object.entries(replaceName)) {
      if (lm.name === nm && majorByKind.has(kind)) {
        const m = majorByKind.get(kind);
        majorByKind.delete(kind);
        return {
          ...lm,
          kind: m.kind,
          name: eraNames[kind] || m.name,
          icon: m.icon,
          x: m.x, y: m.y,
          compound: true, cx: m.cx, cy: m.cy, ang: m.ang, side: m.side, w: m.w, d: m.d, poly: m.poly, plan: m.plan,
        };
      }
    }
    return lm;
  });
  // 若有主地标没匹配到模板名（如换词表），直接追加
  for (const [kind, m] of majorByKind) landmarks.push({ ...m, name: eraNames[kind] || m.name });
  // 地标名标注同步到新位置（旧模板名 → 时代名）
  const oldToNew = {};
  for (const [kind, nm] of Object.entries(replaceName)) oldToNew[nm] = eraNames[kind] || nm;
  const lmByName = new Map(landmarks.map((m) => [m.name, m]));
  const labels = places.labels.map((lb) => {
    if (lb.kind !== 'landmark') return lb;
    const nm = oldToNew[lb.text] || lb.text;
    const m = lmByName.get(nm);
    return m ? { ...lb, text: m.name, x: m.x, y: m.y } : lb;
  });

  const doc = assembleGeneratedCityDoc({
    id: docId,
    name: docName,
    seed,
    frame: { w: extent * 2, h: extent * 2, origin: 'center' },
    params: {
      seed,
      extent,
      roadSep,
      pop,
      era,
      style,
      motif: 'proto',
      water: L.water.rivers.length > 0,
      proto: true,
    },
    layers: {
      water: L.water,
      roads: L.roads,
      blocks: L.blocks,
      parcels: L.parcels,
      country: L.country,
      walls: L.walls,
      landmarks,
      pois: places.pois,
      labels,
      bridges: L.bridges,
      districts: Array.isArray(L.districts) ? L.districts : [],
      ...(L.palace ? { palace: L.palace } : {}),
      ...(L.suburb ? { suburb: L.suburb } : {}),
      ...(L.street ? { street: L.street } : {}),
    },
    meta: {
      ...proto.meta,
      stats: proto.stats,
      geomFix: gfix,
    },
  });
  return doc;
}

/** 供测试/导出：宗地面积合计（与 cityParcels 口径一致） */
export function parcelsArea(doc) {
  return ((doc && doc.layers && doc.layers.parcels) || []).reduce((s, p) => s + polyArea(p.poly), 0);
}
