// utils/provinceGen/polities.js — 省 → 势力（P2 收尾，2026-11-28）
//
// 为什么单独一层：验收口径是「全球约 300 势力 / 区域级 20」（D-273/274），
// 而省是 5000 个。政治图读的是**势力**，省界在同国国内不画（HRE 参考图口径）。
// 做法：把省当节点、省界当边，在省邻接图上做多源生长。
//
// 2026-12-02：加 `strengthBias` —— 无权重 BFS 所有势力等速长大，300 个势力一样大，
// 真实地图（EU4 也是）是少数大国 + 大量小国；加权多源 Dijkstra 让强种子扩得更远。
// 默认仍走旧 BFS（不传 strengthBias）；产品 `generateCellsProvinces` 显式传 1。

import { MinHeap } from './heap.js';

/**
 * 省邻接表（只看两侧都是省的共边；海岸不算）。
 * @param {object} cells
 * @param {Int32Array} labels 每格省号（-1 = 海/无主）
 * @param {number} provinceCount
 * @returns {Array<Set<number>>}
 */
export function provinceAdjacency(cells, labels, provinceCount) {
  const adj = Array.from({ length: provinceCount }, () => new Set());
  const seg = cells.segments;
  for (let s = 0; s < seg.length; s += 6) {
    const c0 = seg[s + 4];
    const c1 = seg[s + 5];
    if (c0 < 0 || c1 < 0) continue;
    const a = labels[c0];
    const b = labels[c1];
    if (a < 0 || b < 0 || a === b) continue;
    adj[a].add(b);
    adj[b].add(a);
  }
  return adj;
}

/**
 * 每个种子势力的强度：bias=1 时约 0.55…3.0（面积约差 25–30×），bias=0 时全 1。
 * 用 rng 三次方把分布压向弱国，少数强国拉满。
 */
function drawStrengths(n, rng, bias) {
  const s = new Float64Array(n);
  const b = Math.max(0, Number(bias) || 0);
  for (let i = 0; i < n; i++) s[i] = 1 + b * (2.45 * Math.pow(rng.next(), 3) - 0.45);
  return s;
}

/**
 * 省 → 势力：多源生长。
 *
 * 不传 `strengthBias` / `strengths` 时走旧 BFS（等速，向后兼容）；
 * 传了则走加权多源 Dijkstra —— 每一步代价 `1/strength`，强种子扩得更远，
 * 尺寸自然分化（少数大国 + 大量小国），不再“300 个势力一样大”。
 *
 * @param {Array<Set<number>>} adj `provinceAdjacency` 的结果
 * @param {{count:number, rng:{next:()=>number}, strengthBias?:number, strengths?:Float64Array}} o
 * @returns {{polityOf:Int32Array, seeds:Int32Array, count:number, sizes:Int32Array, stats:object}}
 */
export function growPolities(adj, o = {}) {
  const t0 = Date.now();
  const P = adj.length;
  const want = Math.max(2, Math.min(P, Number(o.count) || 300));
  const rng = o.rng;
  if (!rng || typeof rng.next !== 'function') throw new Error('growPolities: 需要显式 rng');

  const seeds = [];
  const picked = new Uint8Array(P);
  let guard = 0;
  while (seeds.length < want && guard++ < want * 200) {
    const p = Math.floor(rng.next() * P);
    if (picked[p]) continue;
    picked[p] = 1;
    seeds.push(p);
  }
  while (seeds.length < want) {                 // 兜底：图太小/随机撞车
    const p = seeds.length % P;
    if (!picked[p]) { picked[p] = 1; seeds.push(p); } else break;
  }

  const bias = Math.max(0, Number(o.strengthBias) || 0);
  const strengths = o.strengths && o.strengths.length >= seeds.length
    ? o.strengths
    : (bias > 0 ? drawStrengths(seeds.length, rng, bias) : null);

  const polityOf = new Int32Array(P).fill(-1);
  if (strengths) {
    // 加权多源 Dijkstra：first-pop 即最近（按 1/strength 计）
    const bestKey = new Float64Array(P).fill(Infinity);
    const bestSeed = new Int32Array(P).fill(-1);
    const heap = new MinHeap(Math.max(64, P * 2));
    for (let s = 0; s < seeds.length; s++) {
      const p = seeds[s];
      if (bestKey[p] > 0) {
        bestKey[p] = 0;
        bestSeed[p] = s;
        heap.push(0, p);
      }
    }
    while (heap.size > 0) {
      heap.pop();
      const key = heap.lastKey;
      const p = heap.lastValue;
      if (key > bestKey[p] + 1e-9) continue;   // 过期条目
      if (polityOf[p] >= 0) continue;
      const id = bestSeed[p];
      polityOf[p] = id;
      const step = 1 / Math.max(0.05, strengths[id] || 1);
      for (const nb of adj[p]) {
        if (polityOf[nb] >= 0) continue;
        const nk = key + step;
        if (nk < bestKey[nb] - 1e-12) {
          bestKey[nb] = nk;
          bestSeed[nb] = id;
          heap.push(nk, nb);
        }
      }
    }
  } else {
    // 旧口径：等速多源 BFS（默认，保持向后兼容）
    const queue = new Int32Array(P);
    let head = 0;
    let tail = 0;
    for (let s = 0; s < seeds.length; s++) {
      polityOf[seeds[s]] = s;
      queue[tail++] = seeds[s];
    }
    while (head < tail) {
      const p = queue[head++];
      const id = polityOf[p];
      for (const nb of adj[p]) {
        if (polityOf[nb] >= 0) continue;
        polityOf[nb] = id;
        queue[tail++] = nb;
      }
    }
  }

  // 2026-12-11：**无主区**（用户 S03 补答：「无主本来就是生成时的可选参数，不应该写死，
  // 用户自己设置」）。旧行为把每个省都占掉（没邻居的孤立省再自成一个势力），
  // 于是世界档永远读不出“无主”这一层，P0 的“读得出无主”验收项也就没法验。
  // 挖掉一片**连片**的省（从随机起点做 BFS）而不是撒胡椒面 —— 荒野在地图上本来就是一片。
  const unowned = Math.max(0, Math.min(0.9, Number(o.unowned) || 0));
  const freedByUnowned = new Uint8Array(P);
  if (unowned > 0) {
    const target = Math.round(P * unowned);
    const seen = new Uint8Array(P);
    let freed = 0;
    // 第一个连通域用随机起点（形状自然）；吃光一个岛还没到目标就接着吃下一个。
    // 🔴 实测教训：只吃“从随机起点能走到的那一片”时，起点落在小岛上会**悄悄达不到比例** ——
    //   5000 省要 12%，实际只挖了 443（8.9%），因为那座岛就那么大。参数不能“差不多”。
    let cursor = 0;
    let first = true;
    while (freed < target) {
      let start = -1;
      if (first) {
        start = Math.min(P - 1, Math.max(0, Math.floor(rng.next() * P)));
        first = false;
        if (seen[start]) start = -1;
      }
      while (start < 0 && cursor < P) { if (!seen[cursor]) start = cursor; cursor++; }
      if (start < 0) break;                       // 所有省都走遍了
      const q2 = [start];
      seen[start] = 1;
      for (let head = 0; head < q2.length && freed < target; head++) {
        const p = q2[head];
        if (polityOf[p] >= 0) { polityOf[p] = -1; freedByUnowned[p] = 1; freed++; }
        for (const nb of adj[p]) if (!seen[nb]) { seen[nb] = 1; q2.push(nb); }
      }
    }
  }

  // 孤立省（没有任何省邻居）：各自成一个势力。
  // ⚠️ 开了无主区时，被**主动挖掉**的那些必须保持 -1（它们不是“漏长的孤岛”）。
  let extra = seeds.length;
  for (let p = 0; p < P; p++) {
    if (polityOf[p] < 0 && !freedByUnowned[p]) polityOf[p] = extra++;
  }

  const total = extra;
  const sizes = new Int32Array(total);
  for (let p = 0; p < P; p++) if (polityOf[p] >= 0) sizes[polityOf[p]]++;

  const sorted = Array.from(sizes).filter((s) => s > 0).sort((a, b) => a - b);
  const q = (v) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(v * sorted.length))] : 0);
  const p10 = q(0.1);
  const p90 = q(0.9);
  const median = q(0.5);
  const maxSize = sorted.length ? sorted[sorted.length - 1] : 0;

  return {
    polityOf,
    seeds: Int32Array.from(seeds),
    count: total,
    sizes,
    stats: {
      provinces: P,
      polities: total,
      sizeP10: p10,
      sizeP50: median,
      sizeP90: p90,
      sizeMax: maxSize,
      sizeMaxOverMedian: median > 0 ? maxSize / median : 0,
      sizeRatio: p10 > 0 ? p90 / p10 : 0,
      weighted: !!strengths,
      strengthBias: bias,
      elapsedMs: Date.now() - t0,
    },
  };
}

/** 势力邻接（由省邻接与归属推导；画国界/染色要用）。 */
export function polityAdjacency(adj, polityOf) {
  const n = polityOf.length ? Math.max(...polityOf) + 1 : 0;
  const out = Array.from({ length: n }, () => new Set());
  for (let p = 0; p < adj.length; p++) {
    const a = polityOf[p];
    if (a < 0) continue;
    for (const nb of adj[p]) {
      const b = polityOf[nb];
      if (b < 0 || a === b) continue;
      out[a].add(b);
      out[b].add(a);
    }
  }
  return out;
}
