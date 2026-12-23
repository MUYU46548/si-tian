// utils/provinceGen/settlements.js — cells 聚落生成（2026-12-23）
//
// 结构参照 **Cartographer**（Jannchie/cartographer，MIT，Copyright (c) 2026 Jianqi Pan）
// `src/gen/world.ts#makeLabels` 的城市段：**宜居度评分 + 最小间距贪心选点**。
// 本文件为纯 JS 自写（非复制上游 TS），量纲与数据形状适配司天 cells：
//   · 评分：温度舒适度（高斯，峰值 15℃）、降水（700mm 饱和、>2600mm 扣分）、
//     海拔（越高越扣）、高纬（>55° 扣）、河流（河格 + ln 汇流）、海港（离岸 1~2 格）、
//     湖岸、坡度（越陡越扣）、再加确定性噪声；
//   · 选点：分数降序，贪心 + 已选点最小间距（世界单位 = 格距 × settlementSpacing）；
//   · 司天差异：先给每个有可居陆地的**势力**落一座首都（该势力辖格最高分），
//     再按陆地格数补城镇（不占首都格、不破最小间距）；
//   · 命名：复用 `names.js`（同一 seed 可复现；与省/势力/海域名不重名 → 传 exclude）。
// 默认参数见 `genDefaults.js`：settlementDensity / settlementSpacing。
//
// 输出 `burgs[]` 字段按既有消费方契约（azgaar-parser / features.drawBurgsLayer /
// scenarioTextPlacement.collectBurgLabels）：id, name, x, y, capital, population, size；
// 另带 polity / province / cell 供后续派生（渲染不依赖）。纯函数、确定性、无 DOM。

import { generateNames } from './names.js';
import { hash2 } from './noise.js';

/** 不可选址的群系索引（与 heightMath.BIOME_KEYS 对齐）：0 ocean / 11 glacier / 12 wetland / 14 alpine */
const EXCLUDED_BIOMES = new Set([0, 11, 12, 14]);
const SIZE_KEYS = new Set(['capital', 'city', 'town', 'village']);

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const round2 = (v) => Math.round(v * 100) / 100;
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * 在 cells 上生成聚落（首都 + 城镇）。
 *
 * @param {object} o
 * @param {object} o.cells `buildCells` 产物
 * @param {object} o.terrain `buildTerrain` 产物
 * @param {{labels:Int32Array,count:number,sizes:Int32Array}} o.provinces `growProvinces` 产物
 * @param {{polityOf:Int32Array,count:number,sizes:Int32Array}} o.polities `growPolities` 产物
 * @param {ArrayLike<number>} o.temp 逐格年均温（℃）
 * @param {ArrayLike<number>} o.prec 逐格年降水（mm）
 * @param {ArrayLike<number>} o.biome 逐格群系索引
 * @param {number} [o.latitudeSpanDeg=120]
 * @param {number} [o.seed=7]
 * @param {number} [o.density=1] 0 = 不生成；城镇目标数 = 陆地格数 / 300 × density
 * @param {number} [o.spacingMul=5] 最小间距（× 格距）
 * @param {string[]} [o.excludeNames] 已占用的名字（省/势力/海域名）
 * @returns {{burgs:Array, stats:object}}
 */
export function generateSettlements(o = {}) {
  const cells = o.cells;
  const terrain = o.terrain;
  const provinces = o.provinces;
  const polities = o.polities;
  const temp = o.temp;
  const prec = o.prec;
  const biome = o.biome;
  const empty = (reason) => ({ burgs: [], stats: { total: 0, capitals: 0, towns: 0, reason } });
  if (!cells || !terrain || !provinces || !polities || !(cells.count > 0)) return empty('missing-input');
  const n = cells.count;
  if (!temp || !prec || !biome || temp.length < n || prec.length < n || biome.length < n) return empty('no-climate');
  const density = Math.max(0, num(o.density, 1));
  if (!(density > 0)) return empty('disabled');

  const seed = num(o.seed, 7) | 0;
  const spacing = Number(cells.spacing) > 0 ? Number(cells.spacing) : 8.165;
  const spacingMul = clamp(num(o.spacingMul, 5), 1, 100);
  const minSep = spacing * spacingMul;
  const seaLevel = num(terrain.seaLevel, 20);
  const span = Number.isFinite(Number(o.latitudeSpanDeg)) && Number(o.latitudeSpanDeg) > 0
    ? Number(o.latitudeSpanDeg) : 120;
  const height = Number(cells.height) > 0 ? Number(cells.height) : 1;

  // 离海格数（BFS，海格 = 0；陆地 = 到最近海格的格步数）—— 港口的判据
  const coast = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    if (terrain.land[i] !== 1) { coast[i] = 0; queue[qt++] = i; }
  }
  while (qh < qt) {
    const cur = queue[qh++];
    const nb = cells.neighbors[cur];
    if (!nb) continue;
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      if (coast[j] >= 0) continue;
      coast[j] = coast[cur] + 1;
      queue[qt++] = j;
    }
  }

  // ── 宜居度评分（Cartographer makeLabels 城市段的结构，量纲适配）──────────────
  const score = new Float64Array(n).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    if (terrain.land[i] !== 1 || terrain.lake[i] === 1) continue;
    const b = biome[i] | 0;
    if (EXCLUDED_BIOMES.has(b)) continue;
    const t = Number(temp[i]) || 0;
    const pr = Number(prec[i]) || 0;
    const h = Number(terrain.h[i]) || seaLevel;
    const alt = clamp((h - seaLevel) / (100 - seaLevel), 0, 1);
    const y = cells.points ? cells.points[i * 2 + 1] : 0;
    const lat = (0.5 - clamp(y / height, 0, 1)) * span;
    let s = 2 * Math.exp(-Math.pow((t - 15) / 9, 2))
      + Math.min(1, pr / 700) - Math.max(0, (pr - 2600) / 2000);
    s -= alt * 1.5;
    s -= Math.max(0, Math.abs(lat) - 55) * 0.05;
    if (terrain.river && terrain.river[i] === 1) {
      const f = Number(terrain.fluxUnits ? terrain.fluxUnits[i] : 0) || 1;
      s += 0.9 + 0.25 * Math.log(Math.max(1, f / 20));
    }
    const cd = coast[i];
    if (cd > 0 && cd < 2.2) s += 1.1;
    const nb = cells.neighbors[i];
    if (nb) {
      for (let k = 0; k < nb.length; k++) {
        if (terrain.lake[nb[k]] === 1) { s += 0.8; break; }
      }
    }
    if (terrain.slope) s -= Number(terrain.slope[i]) * 1.5;
    s += (hash2(i, 0, seed) - 0.5) * 0.7;
    score[i] = s;
  }

  // 省面积（世界单位²）→ 首都人口系数
  const provCount = provinces.count | 0;
  const labels = provinces.labels;
  const provArea = new Float64Array(provCount);
  for (let i = 0; i < n; i++) {
    const p = labels[i];
    if (p >= 0 && p < provCount) provArea[p] += Number(cells.area ? cells.area[i] : 1) || 0;
  }
  const areas = [];
  for (let p = 0; p < provCount; p++) if (provArea[p] > 0) areas.push(provArea[p]);
  areas.sort((a, b) => a - b);
  const medianArea = areas.length ? areas[areas.length >> 1] : 1;

  const posOf = (i) => {
    let x = cells.centroid ? cells.centroid[i * 2] : NaN;
    let y = cells.centroid ? cells.centroid[i * 2 + 1] : NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      x = cells.points[i * 2];
      y = cells.points[i * 2 + 1];
    }
    return { x: round2(x), y: round2(y) };
  };

  // ── 首都：每个有可居陆地的势力取最高分格 ──────────────────────────────────
  const polCount = polities.count | 0;
  const polityOf = polities.polityOf;
  const bestCell = new Int32Array(polCount).fill(-1);
  const bestScore = new Float64Array(polCount).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    if (!(score[i] > -1e30)) continue;
    const p = labels[i];
    if (p < 0) continue;
    const k = polityOf[p];
    if (k < 0 || k >= polCount) continue;
    if (score[i] > bestScore[k]) { bestScore[k] = score[i]; bestCell[k] = i; }
  }
  const capitalCells = new Uint8Array(n);
  const capitals = [];
  for (let k = 0; k < polCount; k++) {
    const c = bestCell[k];
    if (c < 0) continue;
    capitalCells[c] = 1;
    capitals.push({ cell: c, polity: k, province: labels[c], score: score[c] });
  }

  // 城镇目标数：陆地格数 / 300 × 密度（默认 24k 格地图 → 约 30 座；随陆地/密度线性）
  let landCells = 0;
  for (let i = 0; i < n; i++) if (terrain.land[i] === 1) landCells++;
  const targetTowns = Math.max(0, Math.round((landCells / 300) * density));
  const needNames = capitals.length + targetTowns;
  const names = needNames > 0 ? generateNames({
    count: needNames, seed: seed + 17, kind: 'province',
    exclude: Array.isArray(o.excludeNames) ? o.excludeNames : [],
  }) : [];

  const popOfCapital = (p, sc) => {
    const af = clamp(provArea[p] / Math.max(1, medianArea), 0.3, 5);
    const sf = clamp(0.8 + sc * 0.3, 0.3, 3);
    return Math.round(clamp(18000 * af * sf, 2000, 1000000));
  };
  const popOfTown = (sc) => {
    const sf = clamp(0.8 + sc * 0.25, 0.2, 3);
    return Math.round(clamp(6000 * sf, 200, 200000));
  };
  const sizeOf = (pop, capital) => {
    if (capital) return 'capital';
    if (pop >= 100000) return 'city';
    if (pop >= 5000) return 'town';
    return 'village';
  };

  const burgs = [];
  let nameIdx = 0;
  const placeBurg = (cell, capital, population) => {
    const pos = posOf(cell);
    const p = labels[cell];
    const burg = {
      id: burgs.length + 1,
      name: names[nameIdx++] || `城${burgs.length + 1}`,
      x: pos.x,
      y: pos.y,
      capital: capital ? 1 : 0,
      population,
      size: sizeOf(population, capital),
      polity: p >= 0 ? (polityOf[p] | 0) : -1,
      province: p | 0,
      cell,
    };
    burgs.push(burg);
    return burg;
  };

  for (const cap of capitals) {
    placeBurg(cap.cell, true, popOfCapital(cap.province, cap.score));
  }

  // ── 城镇：分数降序 + 最小间距 ──────────────────────────────────────────────
  const cand = [];
  for (let i = 0; i < n; i++) if (score[i] > -1e30 && !capitalCells[i]) cand.push(i);
  cand.sort((a, b) => (score[b] - score[a]) || (a - b));
  let towns = 0;
  const sep2 = minSep * minSep;
  for (let ci = 0; ci < cand.length && towns < targetTowns; ci++) {
    const i = cand[ci];
    const pos = posOf(i);
    let ok = true;
    for (let b = 0; b < burgs.length; b++) {
      const dx = burgs[b].x - pos.x;
      const dy = burgs[b].y - pos.y;
      if (dx * dx + dy * dy < sep2) { ok = false; break; }
    }
    if (!ok) continue;
    placeBurg(i, false, popOfTown(score[i]));
    towns++;
  }

  // 兜底：任何未知 size（理论上不会）回退到按人口，画布不会读到 undefined
  for (const b of burgs) if (!SIZE_KEYS.has(b.size)) b.size = sizeOf(b.population, b.capital === 1);

  return {
    burgs,
    stats: {
      total: burgs.length,
      capitals: capitals.length,
      towns,
      targetTowns,
      landCells,
      minSep: round2(minSep),
      density,
    },
  };
}
