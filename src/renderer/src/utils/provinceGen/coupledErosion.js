// utils/provinceGen/coupledErosion.js — 构造抬升 × 河流侵蚀耦合（cells 图版，2026-12-23）
//
// 为什么要有它（2026-12-23 实测，见 build/round-1223-plates/probe_quality.mjs）：
//   · 旧的可选侵蚀（`terrainErosion.js#erodeTerrain`）是**地形定稿后的后处理**：
//     下切 → V 谷 → 削峰。实测 23912 格 / seed 7：河 772→747→714、最长源—海 935→754/774，
//     河没变多反而变少、扇状度只降 0.011~0.015 —— 「能用，但没让水系变好」。
//   · 根因不是下切力不够，是**没有把"抬升"放进同一个循环**：没有持续物源，水只能把已有
//     地形削平，切不出"主干下切 + 两侧分水岭保持"的树枝状谷地。
//
// 结构参照 **Cartographer**（Jannchie/cartographer，MIT，Copyright (c) 2026 Jianqi Pan）
// 的 `src/gen/erosion.ts#streamPowerErosion`：每轮
//   ① 填洼（priority-flood，保证每格都有受水点）；
//   ② 最陡下降取受水点（严格下降 → 无环）；
//   ③ 拓扑序累计汇水面积；
//   ④ **隐式解** dh/dt = U − K·A^m·S（下游先解，上游用已更新的受水点高度）；
//   ⑤ 坡面扩散（风化/蠕移）。
// **本文件为纯 JS 自写**，在司天 cells 图上实现（Voronoi 共享边邻居 + cells.area 面积，
// 不是规则栅格）；没有复制上游 TS 原文。抄源登记：THIRD_PARTY_NOTICES.md §8 /
// refs/SOURCES.md #6。量纲适配司天：h 0..100、海平面 20；只改陆地格（海格保持 12）。
//
// 不变量（与 `terrainErosion.js#erodeTerrain` 一致，单测守）：
//   · 只动陆格：海格高度/陆地集合/陆地格数不变，陆格不低于海平面；
//   · 确定性：无 Math.random，邻居按点序升序；同输入同输出；
//   · `iterations <= 0` = 关闭：一个值都不改，返回 applied:false。
//
// 口径：汇水面积按物理面积算（cells.area / REF_SPACING²），距离同尺度归一化
// （dist / REF_SPACING），因此同一片物理地形换分辨率时 K·A^m 的量纲不变。

import { MinHeap } from './heap.js';

/** 归一化参照格距（世界单位）；取 1600×1000 / 24k 格的典型格距 8.165（不是写死的产物参数） */
export const REF_SPACING = 8.165;

/** 默认参数（单一事实源；`genDefaults.js` 通过 genParam 取同一份初值） */
export const COUPLED_EROSION_DEFAULTS = Object.freeze({
  iterations: 0,     // 迭代轮数（0 = 关；上限 60）
  upliftRate: 0.12,  // 每轮抬升量（高度点）
  kf: 0.02,          // 侵蚀系数 K（隐式解里的 f = K·A^m / d）
  m: 0.5,            // 汇水面积指数（stream power 的 A^m）
  diffusion: 0.08,   // 坡面扩散系数（每轮向邻居均值挪多少）
  baseUplift: 0.4,   // 无板块抬升场时的基础抬升比例（板块抬升 = uplift[i] 叠加）
});

const nowMs = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());

function clampInt(v, lo, hi) {
  const x = Math.round(Number(v) || 0);
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * 构造抬升 × 河流侵蚀耦合（就地修改 `h`；cells 只读）。
 *
 * @param {object} cells `buildCells` 的产物（points / neighbors / area / width / height / spacing）
 * @param {ArrayLike<number>} h 高度（0..100；海平面 = seaLevel，海格 < seaLevel）
 * @param {object} [opts]
 * @param {number} [opts.seaLevel=20]
 * @param {number} [opts.iterations=0] 迭代轮数（0 = 关）
 * @param {number} [opts.upliftRate=0.12] 每轮抬升量（高度点）
 * @param {number} [opts.kf=0.02] 侵蚀系数
 * @param {number} [opts.m=0.5] 面积指数
 * @param {number} [opts.diffusion=0.08] 坡面扩散系数
 * @param {number} [opts.baseUplift=0.4] 基础抬升比例
 * @param {ArrayLike<number>|null} [opts.uplift=null] 板块抬升场（0..~1.5；缺省 = 只有基础抬升）
 * @returns {{iterations:number, applied:boolean, landCells:number, meanBefore:number,
 *   meanAfter:number, carved:number, raised:number, erodedCells:number, ms:number}}
 */
export function coupledErosion(cells, h, opts = {}) {
  const t0 = nowMs();
  const out = {
    iterations: 0, applied: false, landCells: 0, meanBefore: 0, meanAfter: 0,
    carved: 0, raised: 0, erodedCells: 0, ms: 0,
  };
  if (!cells || !cells.count || !h || h.length < cells.count) {
    out.ms = Math.round(nowMs() - t0);
    return out;
  }
  const n = cells.count;
  const D = COUPLED_EROSION_DEFAULTS;
  const p = (k, d) => (Number.isFinite(opts[k]) ? Number(opts[k]) : d);
  const seaLevel = p('seaLevel', 20);
  const iterations = clampInt(p('iterations', D.iterations), 0, 200);
  const upliftRate = Math.max(0, p('upliftRate', D.upliftRate));
  const kf = Math.max(0, p('kf', D.kf));
  const m = Number.isFinite(opts.m) ? opts.m : D.m;
  const diffusion = Math.max(0, Math.min(0.45, p('diffusion', D.diffusion)));
  const baseUplift = Math.max(0, p('baseUplift', D.baseUplift));
  const upliftField = opts.uplift && opts.uplift.length >= n ? opts.uplift : null;

  // 陆格掩膜（海格保持原值 12）
  const land = new Uint8Array(n);
  let landCells = 0;
  let meanBefore = 0;
  for (let i = 0; i < n; i++) {
    if (Number(h[i]) >= seaLevel) { land[i] = 1; landCells++; meanBefore += Number(h[i]); }
  }
  meanBefore = landCells ? meanBefore / landCells : 0;
  out.landCells = landCells;
  out.meanBefore = Math.round(meanBefore * 100) / 100;
  if (!(iterations > 0) || !landCells) {
    out.meanAfter = out.meanBefore;
    out.ms = Math.round(nowMs() - t0);
    return out;
  }
  out.applied = true;

  // 相对海平面的高度 e（陆格 > 0，海格 = 0）—— 与上游 0 = 海平面 同构
  const e = new Float64Array(n);
  let maxE = 0, sumArea = 0, areaCells = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(h[i]);
    if (land[i]) { e[i] = Math.max(0, v - seaLevel); if (e[i] > maxE) maxE = e[i]; }
    const a = Number(cells.area ? cells.area[i] : 0);
    if (a > 0) { sumArea += a; areaCells++; }
  }
  const medianArea = areaCells ? sumArea / areaCells : 1;
  const refArea = REF_SPACING * REF_SPACING;
  const areaOf = (i) => {
    const a = Number(cells.area ? cells.area[i] : 0);
    return (a > 0 ? a : medianArea) / refArea;
  };

  // 邻居表（CSR）：cells.neighbors 是排序后的 Int32Array；同时预算每对的距离
  const nStart = new Int32Array(n + 1);
  let degSum = 0;
  for (let i = 0; i < n; i++) {
    const nb = cells.neighbors[i];
    nStart[i] = degSum;
    degSum += nb ? nb.length : 0;
  }
  nStart[n] = degSum;
  const nAdj = new Int32Array(degSum);
  const nDist = new Float64Array(degSum);
  const px = (i) => cells.points[i * 2];
  const py = (i) => cells.points[i * 2 + 1];
  const spacing = Number(cells.spacing) > 0 ? Number(cells.spacing) : REF_SPACING;
  {
    let at = 0;
    for (let i = 0; i < n; i++) {
      const nb = cells.neighbors[i];
      if (!nb) continue;
      const xi = px(i), yi = py(i);
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        nAdj[at] = j;
        nDist[at] = Math.max(0.5, Math.hypot(px(j) - xi, py(j) - yi));
        at++;
      }
    }
  }
  // 图幅边缘的陆格 = 出口（local 地图允许陆地顶满边界；global 地图边缘本来就是海）
  const width = Number(cells.width) || 0;
  const height = Number(cells.height) || 0;
  const onBorder = (i) => {
    if (!(width > 0 && height > 0)) return false;
    const x = px(i), y = py(i);
    const pad = spacing * 1.05;
    return x < pad || y < pad || x > width - pad || y > height - pad;
  };

  const eps = Math.max(1e-3, maxE / 2000);
  const filled = new Float64Array(n);
  const parent = new Int32Array(n);
  const visited = new Uint8Array(n);
  const rec = new Int32Array(n);
  const recD = new Float64Array(n);
  const donorStart = new Int32Array(n + 1);
  const donors = new Int32Array(n);
  const fillPos = new Int32Array(n);
  const stack = new Int32Array(n);
  const area = new Float64Array(n);
  const tmp = new Float64Array(n);
  const heap = new MinHeap(Math.max(1024, Math.min(n, 1 << 16)));
  const U = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!land[i]) continue;
    U[i] = upliftRate * (baseUplift + (upliftField ? Math.max(0, Number(upliftField[i]) || 0) : 0));
  }
  const maxEAllowed = Math.max(0.5, 100 - seaLevel);   // 上限 100 高度点
  const minE = 0.02;

  for (let it = 0; it < iterations; it++) {
    // ① 填洼 + 记父边（受水点兜底）。海格/图幅边界陆格 = 基准面
    heap.clear();
    visited.fill(0);
    parent.fill(-1);
    filled.set(e);
    for (let i = 0; i < n; i++) {
      if (land[i] && !onBorder(i)) continue;
      visited[i] = 1;
      heap.push(land[i] ? e[i] : 0, i);
    }
    while (heap.pop()) {
      const level = heap.lastKey;
      const c = heap.lastValue;
      for (let k = nStart[c]; k < nStart[c + 1]; k++) {
        const j = nAdj[k];
        if (visited[j]) continue;
        if (!land[j]) { visited[j] = 1; continue; }    // 海格不参与填洼，但水体是基准
        visited[j] = 1;
        parent[j] = c;
        const raised = Math.max(e[j], level + eps);
        filled[j] = raised;
        heap.push(raised, j);
      }
    }

    // ② 受水点：最陡下降（严格下降）；填平洼地内没有下降的格用填洼父边
    for (let i = 0; i < n; i++) {
      if (!land[i]) { rec[i] = i; recD[i] = 1; continue; }
      rec[i] = i;
      recD[i] = 1;
      const hi = filled[i];
      let best = 0;
      let bestJ = -1;
      let bestD = 1;
      for (let k = nStart[i]; k < nStart[i + 1]; k++) {
        const j = nAdj[k];
        const sl = (hi - (land[j] ? filled[j] : 0)) / nDist[k];
        if (sl > best) { best = sl; bestJ = j; bestD = nDist[k]; }
      }
      if (bestJ >= 0 && best > 0) { rec[i] = bestJ; recD[i] = bestD; }
      else if (parent[i] >= 0 && parent[i] !== i) { rec[i] = parent[i]; recD[i] = spacing; }
      else if (onBorder(i)) { rec[i] = i; }
    }

    // ③ 供水者 CSR + 拓扑序（从基准面往上游）
    donorStart.fill(0);
    for (let i = 0; i < n; i++) {
      if (land[i] && rec[i] !== i) donorStart[rec[i] + 1]++;
    }
    for (let i = 0; i < n; i++) donorStart[i + 1] += donorStart[i];
    fillPos.set(donorStart.subarray(0, n));
    for (let i = 0; i < n; i++) {
      if (land[i] && rec[i] !== i) donors[fillPos[rec[i]]++] = i;
    }
    let ns = 0;
    for (let i = 0; i < n; i++) if (rec[i] === i) stack[ns++] = i;
    for (let q = 0; q < ns; q++) {
      const c = stack[q];
      for (let k = donorStart[c]; k < donorStart[c + 1]; k++) {
        const d = donors[k];
        if (ns < n) stack[ns++] = d;
      }
    }

    // ④ 汇水面积（按物理面积，相对 REF_SPACING²）
    for (let i = 0; i < n; i++) area[i] = land[i] ? areaOf(i) : 0;
    for (let q = ns - 1; q >= 0; q--) {
      const i = stack[q];
      const r = rec[i];
      if (!land[i] || r === i) continue;
      area[r] += area[i];
    }

    // ⑤ 隐式解：下游先解（拓扑序 = 基准面 → 上游），上游用已更新的受水点高度
    for (let q = 0; q < ns; q++) {
      const i = stack[q];
      if (!land[i]) continue;
      const r = rec[i];
      if (r === i) continue;
      const a = area[i];
      const f = kf * (m === 0.5 ? Math.sqrt(Math.max(0, a)) : Math.pow(Math.max(0, a), m)) * REF_SPACING / Math.max(0.5, recD[i]);
      const hi = e[i] + U[i];
      const er = r >= 0 ? e[r] : 0;
      let ne = (hi + f * er) / (1 + f);
      if (ne < minE) ne = minE;
      if (ne > maxEAllowed) ne = maxEAllowed;
      e[i] = ne;
    }

    // ⑥ 坡面扩散（风化/蠕移）；只作用陆格，海格保持 0
    if (diffusion > 0) {
      tmp.set(e);
      for (let i = 0; i < n; i++) {
        if (!land[i]) continue;
        const s0 = nStart[i], s1 = nStart[i + 1];
        if (s1 <= s0) continue;
        let sum = 0;
        for (let k = s0; k < s1; k++) {
          const j = nAdj[k];
          sum += land[j] ? e[j] : 0;
        }
        const mean = sum / (s1 - s0);
        let ne = e[i] + diffusion * (mean - e[i]);
        if (ne < minE) ne = minE;
        if (ne > maxEAllowed) ne = maxEAllowed;
        tmp[i] = ne;
      }
      e.set(tmp);
    }
    out.iterations++;
  }

  // 写回：只写陆格；统计净变化
  let meanAfter = 0, carved = 0, raised = 0, erodedCells = 0;
  for (let i = 0; i < n; i++) {
    if (!land[i]) continue;
    const nh = seaLevel + e[i];
    const before = Number(h[i]);
    if (before - nh > 1e-6) { carved += before - nh; erodedCells++; }
    else if (nh - before > 1e-6) raised += nh - before;
    h[i] = Math.round(nh * 100) / 100;
    meanAfter += h[i];
  }
  out.meanAfter = landCells ? Math.round((meanAfter / landCells) * 100) / 100 : 0;
  out.carved = Math.round(carved * 10) / 10;
  out.raised = Math.round(raised * 10) / 10;
  out.erodedCells = erodedCells;
  out.ms = Math.round(nowMs() - t0);
  return out;
}
