// utils/provinceGen/plates.js — 板块构造场（2026-12-23）
//
// 用户口径：“人家把大陆漂移板块构造经度纬度气候地形生物分布全做完了……那么多东西可以抄。”
// 结构参照 **Cartographer**（Jannchie/cartographer，MIT，Copyright (c) 2026 Jianqi Pan）
// 的 `src/gen/terrain.ts` 板块段：扭曲 Voronoi 板块（最佳候选采样 + Fisher–Yates 洗牌分陆洋板块）、
// 汇聚边界造山（伴生高原/岛弧带）、离散边界裂谷与洋中脊、板块内部古老褶皱。
// **本文件为纯 JS 自写**（不复制上游 TS 原文），量纲适配司天 cells（h 0..100 / 海平面 20），
// 噪声走本仓 `noise.js` 同一套值噪声 fBm，随机走固定 mulberry32（同 seed 逐位可复现）。
// 抄源登记：refs/SOURCES.md #6 / THIRD_PARTY_NOTICES.md §8（Cartographer，MIT）。

import { clamp, fbm, fbmDev, smoothstepEdge, hash2 } from './noise.js';

/** 固定 mulberry32（与 fmg/rng 同族；只暴露 next/range/normal） */
function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  let spare = null;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const range = (lo, hi) => lo + (hi - lo) * next();
  const normal = () => {
    if (spare != null) { const s = spare; spare = null; return s; }
    let u = 0, v = 0, s = 0;
    do { u = next() * 2 - 1; v = next() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s);
    spare = v * m;
    return u * m;
  };
  return { next, range, normal };
}

/**
 * 在 cells 上算板块场。`plateCount <= 0` 返回 null（= 关闭，旧行为逐字节不变）。
 *
 * @param {object} cells buildCells 产物（points 扁平数组 / count / width / height）
 * @param {object} o
 * @param {number} [o.seed]
 * @param {number} [o.plateCount] 板块数（0 = 关）
 * @param {number} [o.landRatio] 目标陆地占比（决定大陆板块数量）
 * @param {number} [o.plateWarp] 边界扭曲强度倍率（默认 1）
 * @returns {{bias:Float32Array, uplift:Float32Array, rift:Float32Array, plateId:Int16Array,
 *   plates:Array, stats:object}|null}
 */
export function buildPlateField(cells, o = {}) {
  const rawCount = Math.round(Number(o.plateCount) || 0);
  if (!(rawCount > 0) || !cells || !cells.count) return null;
  const K = Math.max(3, rawCount);
  const seed = Number.isFinite(Number(o.seed)) ? (Number(o.seed) | 0) : 1;
  const W = cells.width;
  const H = cells.height;
  const A = W / H;
  const landRatio = clamp(Number(o.landRatio) || 0.4, 0.05, 0.9);
  const warp = Number.isFinite(Number(o.plateWarp)) ? Math.max(0, Number(o.plateWarp)) : 1;
  const rng = makeRng(Math.imul(seed, 2654435761) >>> 0);
  const n = cells.count;

  // —— 板块中心：最佳候选采样（12 个候选里取离已有板块最远的）→ 分布均匀 ——
  const plates = [];
  for (let i = 0; i < K; i++) {
    let bestX = 0, bestY = 0, bestD = -1;
    for (let c = 0; c < 12; c++) {
      const x = rng.range(-0.1, A + 0.1);
      const y = rng.range(-0.1, 1.1);
      let md = Infinity;
      for (const q of plates) {
        const dx = q.x - x;
        const dy = q.y - y;
        const d = dx * dx + dy * dy;
        if (d < md) md = d;
      }
      if (md > bestD) { bestD = md; bestX = x; bestY = y; }
    }
    const ang = rng.range(0, Math.PI * 2);
    const sp = rng.range(0.25, 1);
    plates.push({
      x: bestX, y: bestY,
      vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
      bias: 0, continental: false,
    });
  }
  // 大陆板块数 ~ 陆地占比；Fisher–Yates（不用 sort+随机比较，跨引擎可复现）
  const order = plates.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  const nc = Math.max(1, Math.round(K * clamp(landRatio * 1.15, 0.1, 0.8)));
  for (let i = 0; i < K; i++) {
    const pl = plates[order[i]];
    pl.continental = i < nc;
    pl.bias = (pl.continental ? 0.2 : -0.22) + rng.normal() * 0.06;
  }

  const bias = new Float32Array(n);
  const uplift = new Float32Array(n);
  const rift = new Float32Array(n);
  const plateId = new Int16Array(n);
  const d2 = new Float64Array(K);
  const softSigma = 0.012;
  const softCut = softSigma * 24;
  const nWarp = seed + 101;
  const nChain = seed + 103;
  const nRidge = seed + 105;
  const nBw = seed + 107;
  const bwBase = 0.04;
  let upliftCells = 0, riftCells = 0;

  for (let i = 0; i < n; i++) {
    const x = cells.points[i * 2];
    const y = cells.points[i * 2 + 1];
    const u = x / H;
    const v = y / H;
    // 两级域扭曲：大尺度弯曲 + 小尺度破碎 —— 边界不是直 Voronoi 边
    const w1 = fbmDev(fbm(u * 1.2, v * 1.2, nWarp, 4));
    const w2 = fbmDev(fbm(u * 1.2 + 5.2, v * 1.2 + 1.3, nWarp + 1, 4));
    const qu = u + 0.18 * warp * w1;
    const qv = v + 0.18 * warp * w2;
    const su = qu + 0.05 * warp * fbmDev(fbm(qu * 4 + 11.1, qv * 4 - 3.3, nWarp + 2, 3));
    const sv = qv + 0.05 * warp * fbmDev(fbm(qu * 4 - 7.7, qv * 4 + 9.9, nWarp + 3, 3));

    let i1 = 0, i2 = 1;
    for (let k = 0; k < K; k++) {
      const pl = plates[k];
      const ex = pl.x - qu;
      const ey = pl.y - qv;
      d2[k] = ex * ex + ey * ey;
    }
    if (d2[1] < d2[0]) { i1 = 1; i2 = 0; }
    for (let k = 2; k < K; k++) {
      if (d2[k] < d2[i1]) { i2 = i1; i1 = k; } else if (d2[k] < d2[i2]) i2 = k;
    }
    // 软分配的板块偏置（边界附近混合，不硬切）
    let bs = 0, ws = 0;
    for (let k = 0; k < K; k++) {
      const dd = d2[k] - d2[i1];
      if (dd > softCut) continue;
      const w = Math.exp(-dd / softSigma);
      bs += w * plates[k].bias;
      ws += w;
    }
    bias[i] = ws > 0 ? bs / ws : plates[i1].bias;
    plateId[i] = i1;

    const P1 = plates[i1];
    const P2 = plates[i2];
    const cx = P2.x - P1.x;
    const cy = P2.y - P1.y;
    const cl = Math.sqrt(cx * cx + cy * cy) + 1e-9;
    // 到 Voronoi 平分线的精确距离 + 法向相对速度（>0 = 汇聚）
    const bd = (d2[i2] - d2[i1]) / (2 * cl);
    const conv = ((P1.vx - P2.vx) * cx + (P1.vy - P2.vy) * cy) / cl;
    const bw = bwBase * (0.75 + 0.5 * (fbmDev(fbm(qu * 3, qv * 3, nBw, 2)) * 0.5 + 0.5));
    const bg = bd / bw;
    const bgw = bd / (bw * 3.2);
    const g = Math.exp(-bg * bg);
    const gw = Math.exp(-bgw * bgw);
    const up = smoothstepEdge(0.05, 1.1, conv);
    const chain = 0.35 + 0.65 * smoothstepEdge(-0.35, 0.45, fbmDev(fbm(su * 3, sv * 3, nChain, 2)) + 0.35);
    const ridge = 1 - Math.abs(2 * fbm(su * 7, sv * 7, nRidge, 5) - 1);
    let t = g * up * chain * (0.25 + 1.05 * ridge) + gw * up * 0.16 * chain;
    // 离散边界：陆上裂谷、洋底洋中脊
    const div = smoothstepEdge(0.1, 1, -conv);
    const br = bd / 0.022;
    const rv = Math.exp(-br * br) * div * (0.5 + ridge);
    // 板块内部古老褶皱（如阿巴拉契亚）：只在中频噪声高的地方加一点
    const oldM = smoothstepEdge(0.15, 0.55, fbmDev(fbm(su * 1.3 + 9, sv * 1.3, nChain + 7, 3)) * 0.5 + 0.5);
    const old = oldM > 0 ? (1 - Math.abs(2 * fbm(su * 5, sv * 5, nRidge + 3, 5) - 1)) * oldM * 0.3 : 0;
    t += old;
    uplift[i] = t;
    rift[i] = rv;
    if (t > 0.05) upliftCells++;
    if (rv > 0.05) riftCells++;
  }

  return {
    bias, uplift, rift, plateId, plates,
    stats: { plateCount: K, continentalPlates: nc, upliftCells, riftCells },
  };
}

/** 给单测/探针用的确定性小函数：按 cell 中心取 0..1 的散列（不参与生成） */
export function plateHash(i, seed) {
  return hash2(i, 0, (seed | 0) + 977);
}
