// utils/provinceGen/polities.js — 省 → 势力（P2 收尾，2026-11-28）
//
// 为什么单独一层：验收口径是「全球约 300 势力 / 区域约 20」（D-273/274），
// 而省是 5000 个。政治图读的是**势力**，省界在同国内部不画（HRE 参考图口径）。
// 做法：把省当节点、省界当边，在省邻接图上做多源 BFS（等权 = 势力大小大致均匀）。
// 结构参照 FMG 的 states（在 provinces 之上再聚一层），**代码自写**。

/**
 * 省邻接表（只看两侧都是省的共边；海岸不算）。
 *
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
 * 省 → 势力：多源 BFS（等权）。每个势力从自己的种子省出发，吃掉没主的邻居。
 *
 * @param {Array<Set<number>>} adj `provinceAdjacency` 的结果
 * @param {{count:number, rng:{next:()=>number}, weight?:Float64Array}} o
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

  const polityOf = new Int32Array(P).fill(-1);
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
  // 孤立省（没有任何省邻接）：各自成一个势力
  let extra = seeds.length;
  for (let p = 0; p < P; p++) {
    if (polityOf[p] < 0) polityOf[p] = extra++;
  }

  const total = extra;
  const sizes = new Int32Array(total);
  for (let p = 0; p < P; p++) if (polityOf[p] >= 0) sizes[polityOf[p]]++;

  const sorted = Array.from(sizes).filter((s) => s > 0).sort((a, b) => a - b);
  const q = (v) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(v * sorted.length))] : 0);
  const p10 = q(0.1);
  const p90 = q(0.9);

  return {
    polityOf,
    seeds: Int32Array.from(seeds),
    count: total,
    sizes,
    stats: {
      provinces: P,
      polities: total,
      sizeP10: p10,
      sizeP50: q(0.5),
      sizeP90: p90,
      sizeRatio: p10 > 0 ? p90 / p10 : 0,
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
