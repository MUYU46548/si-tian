// utils/provinceGen/provinces.js — 省形状：种子 + 地形代价生长（P2，2026-11-28）
//
// 口径（D-275 C / M1=A）：
//   · 省不再由"等面积格网标签"给出，而是**在 cells 上按地形代价生长**：
//     高地/陡坡/湖/河都更"贵"，于是扩张前沿停在它们身上 —— 省界自然贴山脊、河谷、湖岸；
//   · 多源 Dijkstra（每个种子一个源），累计代价最小的种子赢得该格；
//   · 只长陆格；海格留 -1（不属于任何省）。
//
// 结构参照 Azgaar FMG 的 provinces 生成（种子 → 按代价 grow → 省界落 cells 边）。
// **代码自写**：FMG 用 cells.grow 的队列实现，这里用显式最小堆 + 邻接表。
//
// 产出只有 label（每格属于哪个省）。几何不在这里做：
//   省界 = 相邻两格 label 不同时的那条 cells 共边（`borders.js` 组链、平滑一次）。

import { MinHeap } from './heap.js';

/** 生长代价默认值（可按观感调；P2 阶段用离线图对比后再定档） */
export const DEFAULT_GROW_COST = Object.freeze({
  base: 1.0,          // 每跨一格的基础代价（平地近似等面积）
  heightWeight: 8.0,  // 高程（0..100 归一化后）× 权重 → 高地贵
  slopeWeight: 4.5,   // 坡度 0..1 → 陡坡贵
  riverCost: 1.1,     // 过河略贵 → 省界倾向沿河
  lakeCost: 6.0,      // 湖面很贵 → 省界不切湖
});

/**
 * 在 cells 上生长省。
 *
 * @param {object} cells `buildCells` 产物
 * @param {object} terrain `buildTerrain` 产物
 * @param {object} [o]
 * @param {number} [o.count=5000] 目标省数
 * @param {{next:()=>number}} o.rng 显式随机流（产品侧传 `fmg/rng.createFmgRandom`，脚本里传同一族 mulberry32）
 * @param {object} [o.cost] 覆盖 `DEFAULT_GROW_COST` 的字段
 * @returns {{labels:Int32Array, seeds:Int32Array, count:number,
 *   sizes:Int32Array, areaSum:Float64Array, centroids:Float64Array, stats:object}}
 */
export function growProvinces(cells, terrain, o = {}) {
  const t0 = Date.now();
  const n = cells.count;
  const want = Math.max(2, Number(o.count) || 5000);
  const rng = o.rng;
  if (!rng || typeof rng.next !== 'function') throw new Error('growProvinces: 需要显式 rng');
  const cost = { ...DEFAULT_GROW_COST, ...(o.cost || {}) };

  const landIdx = [];
  for (let i = 0; i < n; i++) if (terrain.land[i] === 1) landIdx.push(i);
  if (landIdx.length < want) {
    throw new Error(`growProvinces: 陆地格 ${landIdx.length} 少于省数 ${want}，加大 cells 密度或减省`);
  }

  // ── 1. 种子：按"宜居度"加权抽样（低地/河边密 → 城邦；高山疏 → 大邦）──────
  // 为什么不再等间距：等间距 + 相近代价 = 等面积拼块（用户 2026-11-26..28 反复否定的观感）。
  // 权重只决定"哪里更容易建制"；省的实际大小由种子密度 + 生长代价共同决定。
  let landArea = 0;
  for (let k = 0; k < landIdx.length; k++) landArea += cells.area[landIdx[k]] || 1;
  const weights = new Float64Array(landIdx.length);
  const cum = new Float64Array(landIdx.length);
  let totalW = 0;
  for (let k = 0; k < landIdx.length; k++) {
    const i = landIdx[k];
    const low = 1 - terrain.h[i] / 100;
    const w = 0.05 + 1.8 * low * low + (terrain.river[i] ? 0.8 : 0) - terrain.slope[i] * 0.9;
    weights[k] = Math.max(0.02, w);
    totalW += weights[k];
    cum[k] = totalW;
  }
  const pickWeighted = () => {
    const r = rng.next() * totalW;
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < r) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  const minDist = Math.sqrt(landArea / want) * 0.3;   // 只防"两省同格/贴脸"，不再强制等间距
  const gridCell = Math.max(1, minDist);
  const buckets = new Map();
  const seeds = [];
  const picked = new Set();
  const keyOf = (x, y) => `${Math.floor(x / gridCell)}|${Math.floor(y / gridCell)}`;
  const tooClose = (x, y) => {
    const gx = Math.floor(x / gridCell);
    const gy = Math.floor(y / gridCell);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const arr = buckets.get(`${gx + ox}|${gy + oy}`);
        if (!arr) continue;
        for (const s of arr) {
          const dx = cells.points[s * 2] - x;
          const dy = cells.points[s * 2 + 1] - y;
          if (dx * dx + dy * dy < minDist * minDist) return true;
        }
      }
    }
    return false;
  };
  let guard = 0;
  while (seeds.length < want && guard++ < want * 40) {
    const c = landIdx[pickWeighted()];
    if (picked.has(c)) continue;
    const x = cells.points[c * 2];
    const y = cells.points[c * 2 + 1];
    if (tooClose(x, y)) continue;
    const k = keyOf(x, y);
    const arr = buckets.get(k);
    if (arr) arr.push(c); else buckets.set(k, [c]);
    picked.add(c);
    seeds.push(c);
  }
  // 极小间距导致凑不满时，放宽到纯加权补齐（保持"省数"这个验收口径）
  while (seeds.length < want) {
    const c = landIdx[pickWeighted()];
    if (picked.has(c)) continue;
    picked.add(c);
    seeds.push(c);
  }

  // ── 2. 多源 Dijkstra：每个种子一个源，累计代价最小者赢得该格 ──────────────
  const labels = new Int32Array(n).fill(-1);
  const dist = new Float64Array(n).fill(Infinity);
  const heap = new MinHeap(Math.max(1024, Math.min(n * 4, 1 << 20)));
  for (let s = 0; s < seeds.length; s++) {
    const c = seeds[s];
    labels[c] = s;
    dist[c] = 0;
    heap.push(0, c);
  }
  const hNorm = (i) => terrain.h[i] / 100;
  while (heap.pop()) {
    const d = heap.lastKey;
    const c = heap.lastValue;
    if (d > dist[c] + 1e-9) continue;             // 过期条目
    const lab = labels[c];
    if (lab < 0) continue;
    const nb = cells.neighbors[c];
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      if (terrain.land[j] !== 1) continue;        // 不跨海
      const step = cost.base
        + hNorm(j) * cost.heightWeight
        + terrain.slope[j] * cost.slopeWeight
        + (terrain.lake[j] ? cost.lakeCost : 0)
        + (terrain.river[j] ? cost.riverCost : 0);
      const nd = d + step;
      if (nd < dist[j] - 1e-9) {
        dist[j] = nd;
        labels[j] = lab;
        heap.push(nd, j);
      }
    }
  }

  // ── 3. 每省统计（面积/形心；P3 的标签落点直接用形心）────────────────────
  const sizes = new Int32Array(seeds.length);
  const areaSum = new Float64Array(seeds.length);
  const sx = new Float64Array(seeds.length);
  const sy = new Float64Array(seeds.length);
  let assigned = 0;
  for (let i = 0; i < n; i++) {
    const lab = labels[i];
    if (lab < 0) continue;
    assigned++;
    sizes[lab]++;
    const a = cells.area[i] || 1;
    areaSum[lab] += a;
    sx[lab] += cells.centroid[i * 2] * a;
    sy[lab] += cells.centroid[i * 2 + 1] * a;
  }
  const centroids = new Float64Array(seeds.length * 2);
  let used = 0;
  let minSize = Infinity;
  let maxSize = 0;
  for (let s = 0; s < seeds.length; s++) {
    if (sizes[s] > 0) used++;
    if (sizes[s] > 0 && sizes[s] < minSize) minSize = sizes[s];
    if (sizes[s] > maxSize) maxSize = sizes[s];
    const a = areaSum[s] || 1;
    centroids[s * 2] = sx[s] / a;
    centroids[s * 2 + 1] = sy[s] / a;
  }

  // 大小分布（"大邦 + 城邦"的机器判据：p90/p10 越大越分化；1.0 = 等面积拼块）
  const sortedSizes = [];
  for (let s = 0; s < sizes.length; s++) if (sizes[s] > 0) sortedSizes.push(sizes[s]);
  sortedSizes.sort((a, b) => a - b);
  const q = (p) => (sortedSizes.length
    ? sortedSizes[Math.min(sortedSizes.length - 1, Math.floor(p * sortedSizes.length))]
    : 0);
  const sizeP10 = q(0.1);
  const sizeP50 = q(0.5);
  const sizeP90 = q(0.9);

  return {
    labels,
    seeds: Int32Array.from(seeds),
    count: used,
    sizes,
    areaSum,
    centroids,
    stats: {
      landCells: landIdx.length,
      assigned,
      unassignedLand: landIdx.length - assigned,
      minSize: Number.isFinite(minSize) ? minSize : 0,
      maxSize,
      meanSize: used ? assigned / used : 0,
      sizeP10: Number.isFinite(sizeP10) ? sizeP10 : 0,
      sizeP50: Number.isFinite(sizeP50) ? sizeP50 : 0,
      sizeP90: Number.isFinite(sizeP90) ? sizeP90 : 0,
      sizeRatio: sizeP10 > 0 ? sizeP90 / sizeP10 : 0,
      elapsedMs: Date.now() - t0,
    },
  };
}
