/**
 * cityProject.js —— 城市参数/存档的纯函数层（project.cities[cityId] 的读写与规范化）
 *
 * 存档口径（筹划 q8 A / q18 A）：
 *   - 没手改的城：只存参数（project.cities[cityId] = { params }），**不落 cityDoc**（cityDoc 0 字节）；
 *   - 手改过的城：整份 cityDoc + 锁定 写进 project.cities[cityId]（≤2.5MB/城，超了据实报）；
 *   - 未动过的城：project.cities 里没有这个 id（0 字节）；
 *   - 打开城市页：doc 已存则读回；否则用 params 现场生成（同 seed 同参数逐字节一致）。
 */
import { CITY_ERAS, CITY_STYLES, generateCityDoc, normalizeCityDoc, validateCityDoc, cityDocStats, compactCityDoc } from './cityDoc.js';
import { normalizeLocks, emptyLocks } from './cityLock.js';

export const CITY_DOC_MAX_BYTES = 2.5 * 1024 * 1024;
// 默认城市半径 260m（直径 520m，验收红线里的“默认 520m 城”）
export const DEFAULT_CITY_PARAMS = {
  seed: '', extent: 260, roadSep: 60, era: 'stone', pop: 1, style: 'auto',
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** 参数规范化（seed 留空 = 用城市 id；范围与面板滑块一致） */
export function normalizeCityParams(raw, fallback = {}) {
  const r = isObj(raw) ? raw : {};
  const fb = isObj(fallback) ? fallback : {};
  const seedRaw = typeof r.seed === 'string' ? r.seed.trim() : (r.seed != null ? String(r.seed).trim() : '');
  const seed = seedRaw || (typeof fb.seed === 'string' ? fb.seed : '') || '';
  return {
    seed,
    extent: Math.min(600, Math.max(120, Math.round(num(r.extent, num(fb.extent, DEFAULT_CITY_PARAMS.extent))))),
    roadSep: Math.min(120, Math.max(24, Math.round(num(r.roadSep, num(fb.roadSep, DEFAULT_CITY_PARAMS.roadSep))))),
    era: CITY_ERAS.includes(r.era) ? r.era : (CITY_ERAS.includes(fb.era) ? fb.era : DEFAULT_CITY_PARAMS.era),
    pop: Math.min(1, Math.max(0.15, Math.round(num(r.pop, num(fb.pop, DEFAULT_CITY_PARAMS.pop)) * 100) / 100)),
    style: CITY_STYLES.includes(r.style) ? r.style : (CITY_STYLES.includes(fb.style) ? fb.style : DEFAULT_CITY_PARAMS.style),
  };
}

/** 该城的参数是不是“默认值”（seed=城市 id；其余全默认）—— 是则未手改的城在 .sitian 里 0 字节（连 params 都不写） */
export function isDefaultCityParams(params, cityId) {
  const p = normalizeCityParams(params, { seed: String(cityId || 'city') });
  const seed = p.seed || String(cityId || 'city');
  return seed === String(cityId || 'city')
    && p.extent === DEFAULT_CITY_PARAMS.extent
    && p.roadSep === DEFAULT_CITY_PARAMS.roadSep
    && p.era === DEFAULT_CITY_PARAMS.era
    && p.pop === DEFAULT_CITY_PARAMS.pop
    && p.style === DEFAULT_CITY_PARAMS.style;
}

/** 取城市记录（不改 project）：{ params, doc, locks, authored } */
export function cityRecordOf(project, cityId) {
  const cities = project && isObj(project.cities) ? project.cities : {};
  const raw = isObj(cities[cityId]) ? cities[cityId] : null;
  const params = normalizeCityParams(raw && raw.params, { seed: String(cityId || 'city') });
  if (!params.seed) params.seed = String(cityId || 'city');
  const doc = raw && isObj(raw.doc) ? raw.doc : null;
  const locks = normalizeLocks((raw && raw.locks) || (doc && doc.locks) || null);
  return { params, doc, locks, authored: !!doc };
}

/** cityDoc 序列化字节数（没手改 = 0） */
export function cityRecordDocBytes(record) {
  if (!record || !record.doc) return 0;
  try { return JSON.stringify(record.doc).length; } catch (e) { return 0; }
}

/** 落盘形态：没 doc 只写 params；有 doc 写 params + doc + locks（保证 ≤2.5MB） */
export function cityRecordForSave(record) {
  const params = normalizeCityParams(record && record.params);
  if (!record || !record.doc) return { params };
  const doc = compactCityDoc(normalizeCityDoc(record.doc));
  doc.locks = normalizeLocks(record.locks || doc.locks);
  return { params, doc, locks: doc.locks };
}

/** 把一条记录写进 project（返回新 project；record=null 删除该城条目） */
export function withCityRecord(project, cityId, record) {
  const base = isObj(project) ? project : {};
  const cities = isObj(base.cities) ? { ...base.cities } : {};
  if (record === null || record === undefined) delete cities[cityId];
  else {
    const saved = cityRecordForSave(record);
    if (!saved.doc && saved.params) cities[cityId] = { params: saved.params };
    else cities[cityId] = saved;
  }
  return { ...base, cities };
}

/**
 * 解析当前应显示的城市文档（未手改 → 用参数现场生成；手改 → 读回并规范化）。
 * @returns {{ doc:object, authored:boolean, params:object, locks:object, errors:string[] }}
 */
export function resolveCityDoc(project, cityId, entityName = '') {
  const rec = cityRecordOf(project, cityId);
  if (rec.doc) {
    const doc = normalizeCityDoc(rec.doc);
    const v = validateCityDoc(doc);
    return { doc, authored: true, params: rec.params, locks: normalizeLocks(rec.locks), errors: v.ok ? [] : v.errors };
  }
  const params = { ...rec.params, seed: rec.params.seed || String(cityId || 'city') };
  const doc = generateCityDoc({ ...params, id: cityId, name: entityName || '' });
  return { doc, authored: false, params, locks: normalizeLocks(rec.locks || doc.locks), errors: [] };
}

/** 读回/存档体检：体积读数（drill/单测用） */
export function citySaveReading(project, cityId) {
  const rec = cityRecordOf(project, cityId);
  const recordBytes = rec.doc ? JSON.stringify(cityRecordForSave(rec)).length : (Object.prototype.hasOwnProperty.call((project && project.cities) || {}, cityId) ? JSON.stringify({ params: rec.params }).length : 0);
  return {
    authored: rec.authored,
    docBytes: cityRecordDocBytes(rec),
    recordBytes,
    overLimit: cityRecordDocBytes(rec) > CITY_DOC_MAX_BYTES,
    stats: rec.doc ? cityDocStats(rec.doc) : null,
  };
}

export { normalizeLocks, emptyLocks };
