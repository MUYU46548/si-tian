/**
 * cityVariantSet.js —— 一城多形态容器（cityDoc 的外层）
 *
 * ⚠️ 纯函数模块：无 DOM、无 IPC、无 Pinia 依赖（Node 侧可直接 import）。
 *
 * 定位（与 cityDoc.js 的分工）：
 *   - `cityDoc.js` = 一份城市文档（某个形态档 × 时代的生成/手改结果）；
 *   - 本模块 = 一座城市的**容器**：多个 variant + 当前视图模式。
 *
 * 拍板依据（2026-12-22，见 docs/plan/CITY_DOC_SCHEMA_20261221.md §5/§6.4）：
 *   cities[cityId] = {
 *     id, name, activeView,
 *     variants: [ { key:'<form>@<era>', form, era, params, doc|null } ]
 *   }
 *   - `form`/`era` 是生成参数（形态档：规整/同心/山脊/编织；时代：石/土/残/开），
 *     不是独立资产；`doc:null` = 未手改 → 按 params 懒生成；非 null = 手改过的完整 cityDoc。
 *   - `activeView` 是**渲染开关**（terrain/political/population/culture），不进 cityDoc，
 *     不产生新数据。当前数据层只有 roads+blocks，后三种视图待生成链补数据后再接渲染。
 *
 * 边界：
 *   - 不依赖 cityPlan 的 form/era 支持：resolveVariant 把 form/era 透传给注入的 generator，
 *     生成器可以暂时忽略它们（generateCityDoc 现在就忽略），未来接上即可。
 *   - 手改 variant 的 doc 走 §6.3「整份替换」：本模块只负责不可变替换，不含确认/备份 UI。
 */

import { normalizeCityDoc, validateCityDoc } from './cityDoc.js';

/** 视图模式：仅声明开关，渲染实现待生成链补齐数据后接 */
export const CITY_VIEWS = ['terrain', 'political', 'population', 'culture'];
export const DEFAULT_VIEW = 'terrain';

/** 默认形态档 / 时代（取自原型 FORM_PRESETS / ERA，用户可自定义，不用于校验限制） */
export const DEFAULT_FORMS = ['ortho', 'concentric', 'ridge', 'woven'];
export const DEFAULT_ERAS = ['stone', 'earth', 'ruin', 'open'];

/** 生成参数默认值（与 cityDoc.generateCityDoc 同口径） */
export const DEFAULT_VARIANT_PARAMS = {
  seed: 'city', extent: 300, motif: 'drift', roadSep: 60, rowSep: 0.8, rowAlong: 1.2,
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const str = (v, d) => (typeof v === 'string' && v ? v : d);

/** variant 的稳定 key：<form>@<era> */
export function variantKey(form, era) {
  return `${str(form, 'city')}@${str(era, 'stone')}`;
}

/** 空容器（供新建城市 / 测试用） */
export function emptyCityVariantSet(overrides = {}) {
  const base = { id: 'city', name: '', activeView: DEFAULT_VIEW, variants: [] };
  if (!isObj(overrides)) return base;
  return normalizeCityVariantSet({ ...base, ...overrides });
}

/**
 * 规范化：补默认字段、深拷贝防别名、按 key 去重（后者优先，顺序稳定）。
 * 幂等：normalize(normalize(x)) 深等。不校验业务语义。
 */
export function normalizeCityVariantSet(raw) {
  if (!isObj(raw)) return emptyCityVariantSet();
  const out = {
    id: str(raw.id, 'city'),
    name: typeof raw.name === 'string' ? raw.name : '',
    activeView: CITY_VIEWS.includes(raw.activeView) ? raw.activeView : DEFAULT_VIEW,
    variants: [],
  };
  const byKey = new Map();
  for (const v of (Array.isArray(raw.variants) ? raw.variants : [])) {
    if (!isObj(v)) continue;
    const form = str(v.form, '');
    const era = str(v.era, '');
    if (!form || !era) continue;
    const key = str(v.key, '') || variantKey(form, era);
    byKey.set(key, {
      key,
      form,
      era,
      params: isObj(v.params) ? clone(v.params) : {},
      doc: v.doc === null || v.doc === undefined ? null : normalizeCityDoc(v.doc),
    });
  }
  out.variants = Array.from(byKey.values());
  return out;
}

/**
 * 校验容器结构。返回 { ok, errors }。
 * 查 activeView 合法、variants 数组、key 唯一且与 form@era 一致、doc 结构合法。
 * 不查业务（形态档是否属于预设、时代是否属于预设——用户可自定义）。
 */
export function validateCityVariantSet(set) {
  const errors = [];
  const push = (m) => { if (errors.length < 50) errors.push(m); };
  if (!isObj(set)) return { ok: false, errors: ['set 不是对象'] };
  if (!CITY_VIEWS.includes(set.activeView)) push(`activeView 非法：${String(set.activeView)}`);
  if (!Array.isArray(set.variants)) return { ok: false, errors: errors.concat('variants 应为数组') };

  const seen = new Set();
  set.variants.forEach((v, i) => {
    const at = `variants[${i}]`;
    if (!isObj(v)) return push(`${at} 不是对象`);
    const form = str(v.form, '');
    const era = str(v.era, '');
    if (!form) push(`${at}.form 缺失`);
    if (!era) push(`${at}.era 缺失`);
    const key = str(v.key, '');
    if (!key) push(`${at}.key 缺失`);
    else if (seen.has(key)) push(`${at}.key 重复：${key}`);
    else seen.add(key);
    if (form && era && key && key !== variantKey(form, era)) push(`${at}.key 应为 ${variantKey(form, era)}，实际 ${key}`);
    if (v.params !== undefined && !isObj(v.params)) push(`${at}.params 应为对象`);
    if (v.doc !== null && v.doc !== undefined) {
      const r = validateCityDoc(v.doc);
      if (!r.ok) r.errors.slice(0, 3).forEach((m) => push(`${at}.doc ${m}`));
    }
  });
  return { ok: errors.length === 0, errors };
}

/** 按 form/era 取 variant（未命中返回 null） */
export function getVariant(set, form, era) {
  if (!set || !Array.isArray(set.variants)) return null;
  const key = variantKey(form, era);
  return set.variants.find((v) => v && v.key === key) || null;
}

/**
 * 不可变写入 variant 的 params / doc（不存在的 form@era 则新增）。
 * 只接受 patch.params 与 patch.doc；form/era 由入参定位，避免 key 漂移。
 */
export function setVariant(set, form, era, patch = {}) {
  const base = normalizeCityVariantSet(set);
  const key = variantKey(form, era);
  const idx = base.variants.findIndex((v) => v.key === key);
  const prev = idx >= 0 ? base.variants[idx] : { key, form, era, params: clone(DEFAULT_VARIANT_PARAMS), doc: null };
  const next = { ...prev };
  if (isObj(patch.params)) next.params = clone(patch.params);
  if (Object.prototype.hasOwnProperty.call(patch, 'doc')) {
    next.doc = patch.doc === null || patch.doc === undefined ? null : normalizeCityDoc(patch.doc);
  }
  const variants = base.variants.slice();
  if (idx >= 0) variants[idx] = next;
  else variants.push(next);
  return normalizeCityVariantSet({ ...base, variants });
}

/**
 * 取 variant 的可用 cityDoc：doc 已落盘则直接返回（手改结果）；
 * 否则调 generator({...params, form, era, id, name}) 懒生成（不写回 set）。
 * @throws 未落盘且未提供 generator 时显式报错（不静默返回 null）
 */
export function resolveVariant(set, form, era, generator) {
  const v = getVariant(set, form, era);
  if (!v) return null;
  if (v.doc) return normalizeCityDoc(v.doc);
  if (typeof generator !== 'function') {
    throw new Error(`resolveVariant: ${v.key} 的 doc 未落盘且未提供 generator`);
  }
  const raw = generator({ ...v.params, form: v.form, era: v.era, id: (set && set.id) || 'city', name: (set && set.name) || '' });
  return raw ? normalizeCityDoc(raw) : null;
}

/** 容器读数（显示 / 测试用） */
export function cityVariantSetStats(set) {
  const variants = (set && Array.isArray(set.variants)) ? set.variants : [];
  return {
    variants: variants.length,
    authored: variants.filter((v) => v && v.doc).length,
    lazy: variants.filter((v) => v && !v.doc).length,
    activeView: (set && set.activeView) || DEFAULT_VIEW,
    keys: variants.map((v) => v && v.key).filter(Boolean),
  };
}
