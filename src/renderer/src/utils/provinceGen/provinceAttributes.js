// utils/provinceGen/provinceAttributes.js — 省口径汇总（2026-12-24，用户问卷 S1=A / S2=A）
//
// 口径：**省是玩法/统计的唯一单位**；cell 只做自然地理生成源与专题图渲染。
// 这里按 `provinces.labels`（生成时）或 `heightmap.provinceOf`（重算派生时）把逐格数据
// 汇总成省字段；不新建第二套几何，也不改 `baseMap.terrain` 的省多边形。
//
// 产出（按省 id `cellprov_<p>` 索引）：
//   · population      省内 burg 人口合计 + 农村承载人口（首版系数可调）
//   · soilType        省内地块最多的土壤类型 key（`popThemeDefs.SOIL_KEYS`）
//   · soilFertility   省内非湖陆格平均肥力 0..100
//   · agri            省内非湖陆格平均农业潜力 0..100
//   · habitability    省内非湖陆格平均宜居度 0..100
//   · popCapacity     省内非湖陆格平均人口承载 0..100
//
// 文化/宗教的省摘要仍由 `provinceGen/scenario.js` 的 `culture.provinceCulture` 写入
// （`prov.cultureId / culture / religionId / religion`），这里不重复一套。
//
// 纯函数、确定性、无 DOM；不修改入参。

import { SOIL_KEYS } from '../popThemeDefs.js';

/** 首版农村人口系数：每格 `popCapacity/100 × 格面积 × 8` 人（与 1.68M burg 人口同量级） */
export const RURAL_POP_PER_AREA = 8;

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round1 = (v) => Math.round(v * 10) / 10;

/**
 * @param {object} o
 * @param {ArrayLike<number>} [o.labels] 逐格省编号（生成时 = `provinces.labels`；重算时 = `heightmap.provinceOf`）
 * @param {object} o.heightmap 高度图（需 `soil/soilFertility/agri/habitability/popCapacity`；可选 `h/lakes/grid`）
 * @param {ArrayLike<number>} [o.land] 逐格陆地掩膜（缺省由 `heightmap.h >= seaLevel` 推）
 * @param {ArrayLike<number>} [o.lake] 逐格湖掩膜（缺省由 `heightmap.lakes[].cells` 推）
 * @param {ArrayLike<object>} [o.burgs] 聚落（`province` 或 `cell` 定位到省；`population` 人口）
 * @param {number} [o.seaLevel] 海平面（缺省 `heightmap.shoreline` 或 20）
 * @param {number} [o.cellArea] 每格面积（缺省 `grid.spacing²`）
 * @param {number} [o.ruralPopPerArea] 农村人口系数（缺省 `RURAL_POP_PER_AREA`）
 * @returns {{provinceOf:number[], attributes:Object<string,object>}}
 */
export function computeProvinceAttributes(o = {}) {
  const hm = o.heightmap || {};
  const labels = o.labels || hm.provinceOf;
  const n = hm.h && hm.h.length ? hm.h.length : (labels ? labels.length : 0);
  if (!labels || !n) return { provinceOf: [], attributes: {} };
  const soil = hm.soil, fert = hm.soilFertility, agri = hm.agri;
  const hab = hm.habitability, cap = hm.popCapacity;
  if (!soil || !fert || !agri || !hab || !cap) {
    const of = new Int32Array(n);
    for (let i = 0; i < n; i++) of[i] = Number(labels[i]) >= 0 ? Number(labels[i]) : -1;
    return { provinceOf: Array.from(of), attributes: {} };
  }
  const seaLevel = num(o.seaLevel, num(hm.shoreline, 20));
  const land = o.land && o.land.length === n ? o.land : (() => {
    const a = new Uint8Array(n);
    if (hm.h) for (let i = 0; i < n; i++) a[i] = Number(hm.h[i]) >= seaLevel ? 1 : 0;
    else a.fill(1);
    return a;
  })();
  const lake = o.lake && o.lake.length === n ? o.lake : (() => {
    const a = new Uint8Array(n);
    for (const lk of (Array.isArray(hm.lakes) ? hm.lakes : [])) {
      if (!lk || !Array.isArray(lk.cells)) continue;
      for (const c of lk.cells) if (c >= 0 && c < n) a[c] = 1;
    }
    return a;
  })();
  const spacing = num(hm.grid && hm.grid.spacing, 8);
  const cellArea = num(o.cellArea, spacing * spacing);
  const ruralFactor = num(o.ruralPopPerArea, RURAL_POP_PER_AREA);

  const byP = new Map();
  const provinceOf = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const p = Number(labels[i]);
    provinceOf[i] = p >= 0 ? p : -1;
    if (p < 0) continue;
    if (land[i] !== 1 || lake[i] === 1) continue;
    let rec = byP.get(p);
    if (!rec) {
      rec = { cells: 0, soilCounts: new Array(SOIL_KEYS.length).fill(0), sumFert: 0, sumAgri: 0, sumHab: 0, sumCap: 0, rural: 0 };
      byP.set(p, rec);
    }
    rec.cells++;
    const st = soil[i] | 0;
    if (st >= 0 && st < rec.soilCounts.length) rec.soilCounts[st]++;
    const c = num(cap[i], 0);
    rec.sumFert += num(fert[i], 0);
    rec.sumAgri += num(agri[i], 0);
    rec.sumHab += num(hab[i], 0);
    rec.sumCap += c;
    rec.rural += (c / 100) * cellArea * ruralFactor;
  }

  const burgPop = new Map();
  for (const b of (Array.isArray(o.burgs) ? o.burgs : [])) {
    if (!b) continue;
    let p = Number.isFinite(Number(b.province)) ? Number(b.province) : -1;
    if (p < 0 && Number.isFinite(Number(b.cell))) {
      const c = Number(b.cell);
      if (c >= 0 && c < n) p = provinceOf[c];
    }
    if (p < 0) continue;
    burgPop.set(p, (burgPop.get(p) || 0) + num(b.population, 0));
  }

  const attributes = {};
  for (const [p, rec] of byP.entries()) {
    const count = Math.max(1, rec.cells);
    let dominant = 0, best = -1;
    for (let s = 1; s < rec.soilCounts.length; s++) {
      if (rec.soilCounts[s] > best) { best = rec.soilCounts[s]; dominant = s; }
    }
    attributes['cellprov_' + p] = {
      population: Math.round(rec.rural + (burgPop.get(p) || 0)),
      soilType: SOIL_KEYS[dominant] || 'none',
      soilFertility: round1(rec.sumFert / count),
      agri: round1(rec.sumAgri / count),
      habitability: round1(rec.sumHab / count),
      popCapacity: round1(rec.sumCap / count),
    };
  }
  return { provinceOf: Array.from(provinceOf), attributes };
}

/** 把属性表贴到省对象上（返回新数组，不改入参；海区/无属性省原样保留） */
export function applyProvinceAttributes(provinces, attributes) {
  const list = Array.isArray(provinces) ? provinces : [];
  return list.map((p) => {
    const a = p && attributes ? attributes[p.id] : null;
    return a ? { ...p, ...a } : p;
  });
}
