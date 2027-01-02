// utils/terrainRaster.js — “地形”档（height）的新渲染：海拔分层设色 + 多尺度法线晕渲 + 平色湖
//（2027-01-01；路线问卷 1231-sitian-terrain-route · R1=B / R2=A）
//
// ── 它解决什么 ────────────────────────────────────────────────────────────────
// 旧 `height` 档只有**逐格取色**（`heightmapRaster#cellColor` 的 HYPSO 分带）+ 双线性上采样
// + 等高线，没有逐像素的坡向/曲率/微起伏 —— 用户 2026-12-31 的原话是“地形搞过十几轮了，
// 从未成功”，样图对照后拍板走欧盟 4 路线（高清高度 + 地形材质 + 法线光照）的 2D 版。
// 本模块是样机 `build/round-1232-terrain-redo/sample_terrain_eu4.mjs`（克制版口径）
// 接到产品里的那一份 —— 只给 **ScenarioMap 的地形档** 用；PlanetMap 仍走旧的
// `buildHeightmapRaster`（本轮不动它，也不改它的口径）。
//
// ── 口径（逐条搬自用户点头的克制版样机，2026-12-31 21:5x）────────────────────
//   · 底色 = HYPSO_LAND 连续色带（海拔分层设色，不绑气候/群系/雪）；高海拔做 t/(1+0.30t)
//     压缩（“高的山太高、有种刻意的高”）；低于海平面的陆格（depression）走浅盐洼色带。
//   · 明暗 = 多尺度法线（大坡面 3 遍平滑做主光、细坡 1 遍平滑做弱层、谷地 AO 很轻）；
//     低地叠宽缓丘陵（确定性 fBm，只进大坡面高度场，不改颜色、不绑气候）。
//   · 材质细节 = 确定性 Perlin fBm 微纹理（亮度调制为主，不刷亮点；不引随机数）。
//   · 湖 = 平色 `LAKE_RGB`（不区分时令/咸淡，按 `hm.lakes` 的格集双线性求值）；
//     海 = 近岸窄带 → 平海 `FLAT_SEA_RGB`（与画布底色同值）。
//   · 陆地 = **省并集环（含 extraRings）栅格化** 的 alpha（与矢量海岸同一条线）；
//     没给环（稀疏省/导入图）才退回“平滑高度过海平面 + depression”的掩膜。
//   · 可调：`opts.shade`（“立体”勾选，0 = 默认克制明暗；>0 加强起伏明暗）。
//
// ── 边界 ─────────────────────────────────────────────────────────────────────
// 纯计算 + 一个离屏 canvas（同 `heightmapRaster`：不碰 Vue / store，缓存由调用方管）。
// 分块口径同旧平滑档：`opts.progressive` 给定时先铺一张粗档再按 24ms 预算逐行精修；
// `window.__SITIAN_RASTER_SYNC__ = true` 一律同步烘到底（用例/导出要确定性）。
// 无 DOM 环境（Node 单测）用 `renderTerrainPixels` 走同一份逐像素实现（不建 canvas）。

import { buildSeaDepth } from './seaDepth';
import {
  BAKE_BASE_WIDTH,
  FLAT_SEA_RGB,
  HYPSO_LAND,
  RASTER_SEA_LEVEL,
  buildLakeCellMap,
  hexToRgb,
  landHeightSpan,
} from './heightmapRaster';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => { const u = clamp01(t); return u * u * (3 - 2 * u); };
const lerp = (a, b, t) => a + (b - a) * t;

const HYPSO_RGB = HYPSO_LAND.map(hexToRgb);
const NEAR_SEA = [78, 118, 148];
const FLAT_SEA = FLAT_SEA_RGB;
const LAKE_RGB = [82, 118, 140];
const ROCK_RGB = [160, 152, 140];

// 主光 NW + 补光 SE（EU4 地形是“亮”的：不靠把一半压黑来出立体）
const LIGHT_1 = norm3([-0.55, -0.55, 0.63]);
const LIGHT_2 = norm3([0.55, 0.55, 0.45]);
function norm3(v) { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }

// 2027-01-02（问卷 `1232-sitian-terrain-lighting` S1=A / S2=C）：光方向保持固定西北不动；
// 背光面从“硬钳制”改成“软钳制”——旧口径 `max(0,dot)` + `clamp(lit,lo,hi)` 让陡背光坡
// 到下限后一片同暗、失去梯度；新口径 dot 用软底、lit 用 tanh 软夹，越过边界平滑减速、
// 背光面仍暗但保留渐变。排障口 `window.__SITIAN_LIGHT_SOFT__`：0 = 旧硬夹（同机位 A/B）；
// 正数 = 软钳制柔度（默认 0.12；上限 0.6）。
const LIGHT_SOFT_DEFAULT = 0.12;
export function lightSoftW() {
  const o = (typeof window !== 'undefined' && window) ? window.__SITIAN_LIGHT_SOFT__ : undefined;
  if (o === undefined || o === null || o === '') return LIGHT_SOFT_DEFAULT;
  const n = Number(o);
  if (!Number.isFinite(n) || n < 0) return LIGHT_SOFT_DEFAULT;
  return Math.min(0.6, n);
}
/** 软底：d≥0 时近似 d，d→负时平滑趋近 0（替代 `max(0,d)` 的折点） */
const softDot = (d, k) => 0.5 * (d + Math.hypot(d, k));
/** 软夹：区间内原样，越过 lo/hi 用 tanh 平滑减速（保留梯度，不再一刀切平） */
function lightSoftClamp(x, lo, hi, w) {
  if (x < lo) return lo - w * Math.tanh((lo - x) / w);
  if (x > hi) return hi + w * Math.tanh((x - hi) / w);
  return x;
}

/**
 * 克制版海面：近岸窄带 `NEAR_SEA` → 迅速收敛到平海 `FLAT_SEA_RGB`（与画布底色同值）。
 * 不按离岸远近平带（等高线交给矢量等深线层），避免“栅格包围盒边缘露出一圈矩形海色框”。
 * @param {number} u 海深场 t（0 = 岸线，1 = 最深）
 */
export function terrainReliefSeaColor(u) {
  const out = [0, 0, 0];
  terrainReliefSeaInto(u, out);
  return out;
}

/** 同一份海色口径的“写进 out”版本（逐像素用，避免一百万次数组分配） */
export function terrainReliefSeaInto(u, out) {
  const deep = smooth(clamp01(clamp01(u) / 0.20));
  out[0] = lerp(NEAR_SEA[0], FLAT_SEA[0], deep);
  out[1] = lerp(NEAR_SEA[1], FLAT_SEA[1], deep);
  out[2] = lerp(NEAR_SEA[2], FLAT_SEA[2], deep);
  return out;
}

// ── 确定性噪声（原型同口径；梯度方向表化掉 cos/sin —— 每像素上百次三角运算会拖成 4–5 秒）─
const GRAD = (() => {
  const t = new Float32Array(2048);
  for (let i = 0; i < 1024; i++) {
    const a = ((i / 1024) * 2 - 1) * Math.PI;
    t[i * 2] = Math.cos(a);
    t[i * 2 + 1] = Math.sin(a);
  }
  return t;
})();

function hashBits(ix, iy, seed) {
  let n = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695040);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return n >>> 0;
}

function perlin(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const h00 = ((hashBits(ix, iy, seed) >>> 22) & 1023) << 1;
  const h10 = ((hashBits(ix + 1, iy, seed) >>> 22) & 1023) << 1;
  const h01 = ((hashBits(ix, iy + 1, seed) >>> 22) & 1023) << 1;
  const h11 = ((hashBits(ix + 1, iy + 1, seed) >>> 22) & 1023) << 1;
  const n00 = GRAD[h00] * fx + GRAD[h00 + 1] * fy;
  const n10 = GRAD[h10] * (fx - 1) + GRAD[h10 + 1] * fy;
  const n01 = GRAD[h01] * fx + GRAD[h01 + 1] * (fy - 1);
  const n11 = GRAD[h11] * (fx - 1) + GRAD[h11 + 1] * (fy - 1);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return (a + (b - a) * uy) * 1.4;
}

function fbm(x, y, seed, oct) {
  let sum = 0, amp = 1, norm = 0, px = x, py = y;
  for (let o = 0; o < oct; o++) {
    sum += amp * perlin(px, py, seed + o * 131);
    norm += amp; amp *= 0.5;
    const nx = 0.8 * px - 0.6 * py, ny = 0.6 * px + 0.8 * py;   // 每层旋转，破格
    px = nx * 2.03; py = ny * 2.03;
  }
  return sum / norm;
}

// ── 5-tap 高斯（原型的 smoothGrid：[1,4,6,4,1]/16 可分离，逐遍）─────────────────
function smoothGrid(src, C, R, passes = 1) {
  const w = [1, 4, 6, 4, 1], ws = 16;
  let cur = src;
  for (let p = 0; p < passes; p++) {
    const tmp = new Float32Array(C * R);
    for (let y = 0; y < R; y++) {
      const row = y * C;
      for (let x = 0; x < C; x++) {
        let s = 0;
        for (let k = -2; k <= 2; k++) s += (cur[row + clamp(x + k, 0, C - 1)] || 0) * w[k + 2];
        tmp[row + x] = s / ws;
      }
    }
    const out = new Float32Array(C * R);
    for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += tmp[clamp(y + k, 0, R - 1) * C + x] * w[k + 2];
      out[y * C + x] = s / ws;
    }
    cur = out;
  }
  return cur;
}

// ── 陆地环 → alpha（逐环扫描线填充后**并集** + 2× 超采样；同一件事只此一份）─────────
// 并集（OR）而不是全环奇偶：省份的 `extraRings` 会落在本省主环里面（飞地/内岛）——
// 奇偶规则会把它挖成洞（实测：样机 OR 是陆、奇偶是洞，差 2134 像素）。与产品
// `reliefLandMask#provinceUnionRings` 的“每环填一次”同一条口径（与矢量海岸同一条线）。
function ringsAlpha(rings, minX, minY, w, hgt, ppu, ss = 1) {
  const W = w * ss, H = hgt * ss, pp = ppu * ss;
  const mask = new Uint8Array(W * H);
  const xy = (p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p && p.x), Number(p && p.y)]);
  const starts = [];      // 每行起止的边桶（环形复用）

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    if (!ring || ring.length < 3) continue;
    // 规范化：丢掉非有限点、首尾闭合（与样机 rasterLandAlpha 的过滤口径一致）
    const pts = [];
    for (let i = 0; i < ring.length; i++) {
      const q = xy(ring[i]);
      if (Number.isFinite(q[0]) && Number.isFinite(q[1])) pts.push(q);
    }
    if (pts.length < 3) continue;
    // 拆边 + 按起始行入桶
    let top = H, bottom = 0;
    let any = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if (a[1] === b[1]) continue;
      let ya = a[1], yb = b[1], xa = a[0], xb = b[0];
      if (ya > yb) { const ty = ya; ya = yb; yb = ty; const tx = xa; xa = xb; xb = tx; }
      const first = Math.max(0, Math.ceil((ya - minY) * pp - 0.5));
      const last = Math.min(H - 1, Math.ceil((yb - minY) * pp - 0.5) - 1);
      if (first > last) continue;
      const inv = (xb - xa) / (yb - ya);
      const edge = { first, last, xa, ya, inv };
      if (!starts[first]) starts[first] = [];
      starts[first].push(edge);
      if (first < top) top = first;
      if (last > bottom) bottom = last;
      any = true;
    }
    if (!any) continue;
    const active = [];
    const xs = [];
    for (let sy = top; sy <= bottom; sy++) {
      const bucket = starts[sy];
      if (bucket) {
        for (let k = 0; k < bucket.length; k++) active.push(bucket[k]);
        starts[sy] = null;
      }
      xs.length = 0;
      // 清掉已结束的边，剩下边算出本行交点
      let w2 = 0;
      const yw = minY + (sy + 0.5) / pp;
      for (let i = 0; i < active.length; i++) {
        const e = active[i];
        if (sy > e.last) continue;
        active[w2++] = e;
        xs.push(e.xa + (yw - e.ya) * e.inv);
      }
      active.length = w2;
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.ceil((xs[k] - minX) * pp - 0.5));
        const xb = Math.min(W - 1, Math.floor((xs[k + 1] - minX) * pp - 0.5));
        const rowOff = sy * W;
        for (let sx = xa; sx <= xb; sx++) mask[rowOff + sx] = 1;
      }
    }
    // 桶里可能有本环没消费到的残留（环与环之间互不共享）——清掉本环用过的桶
    for (let sy = 0; sy < starts.length && sy < H; sy++) {
      if (starts[sy]) starts[sy] = null;
    }
    starts.length = 0;
  }

  const alpha = new Float32Array(w * hgt);
  if (ss <= 1) {
    for (let i = 0; i < alpha.length; i++) alpha[i] = mask[i] ? 1 : 0;
  } else {
    const denom = ss * ss;
    for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = 0; dy < ss; dy++) {
        const rowOff = (y * ss + dy) * W;
        for (let dx = 0; dx < ss; dx++) sum += mask[rowOff + x * ss + dx];
      }
      alpha[y * w + x] = sum / denom;
    }
  }
  return alpha;
}

// ── 输出矩形（与 `buildHeightmapRaster` 同一口径：格点包围盒 ± 一格；o​pts.view 可覆盖）──
function terrainRect(hm, opts) {
  const pts = hm && hm.grid && hm.grid.points;
  if (!Array.isArray(pts) || !pts.length) return null;
  const spacing = Number(hm.grid.spacing) || 14.4;
  const vw = opts && opts.view;
  if (vw && Number.isFinite(vw.minX) && Number.isFinite(vw.minY) && vw.w > 0 && vw.h > 0) {
    return { minX: vw.minX, minY: vw.minY, w: vw.w, h: vw.h };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0], y = pts[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  minX -= spacing; minY -= spacing; maxX += spacing; maxY += spacing;
  return { minX, minY, w: Math.max(1, Math.ceil(maxX - minX)), h: Math.max(1, Math.ceil(maxY - minY)) };
}

// ── 格级准备（按高度图对象 + 陆地环口径缓存：粗细两档 / 多次调用不重复平滑 12 遍）──────
const PREP_CACHE = new WeakMap();
const RINGS_ID = new WeakMap();
let ringsSeq = 0;
function ringsCacheId(rings) {
  if (!Array.isArray(rings) || !rings.length) return 'none';
  let id = RINGS_ID.get(rings);
  if (!id) { id = ++ringsSeq; RINGS_ID.set(rings, id); }
  return 'r' + id;
}

function getGridPrep(hm, opts) {
  const grid = hm && hm.grid;
  const h = hm && hm.h;
  if (!grid || !h || !h.length) return null;
  const cols = grid.cellsX | 0, rows = grid.cellsY | 0;
  if (!(cols > 1) || !(rows > 1) || cols * rows > h.length) return null;
  const spacing = Number(grid.spacing) || 14.4;
  const p0 = grid.points && grid.points[0];
  if (!p0) return null;
  const ox = p0[0] - spacing / 2, oy = p0[1] - spacing / 2;
  const seaLevel = Number.isFinite(opts && opts.seaLevel) ? opts.seaLevel : RASTER_SEA_LEVEL;
  const rings = opts && Array.isArray(opts.landRings) && opts.landRings.length ? opts.landRings : null;
  const ringsKey = rings ? String((opts && opts.landKey) || ringsCacheId(rings)) : 'none';
  const cacheKey = `${ringsKey}|${seaLevel}`;
  let per = PREP_CACHE.get(hm);
  if (!per) { per = new Map(); PREP_CACHE.set(hm, per); }
  const hit = per.get(cacheKey);
  if (hit) return hit;

  const n = cols * rows;
  const dep = hm.depression;
  let cellLand;
  let maskH = null;
  if (rings) {
    const cellAlpha = ringsAlpha(rings, ox, oy, cols, rows, 1 / spacing, 1);
    cellLand = new Uint8Array(n);
    for (let i = 0; i < n; i++) cellLand[i] = cellAlpha[i] > 0.5 ? 1 : 0;
  } else {
    cellLand = new Uint8Array(n);
    for (let i = 0; i < n; i++) cellLand[i] = ((Number(h[i]) || 0) >= seaLevel || (dep && dep[i])) ? 1 : 0;
    // 没环时的海陆掩膜：平滑后的“等效高度”（盆底提到海平面略上，别把内流盆地画成海）
    const src = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const hv = Number(h[i]) || 0;
      src[i] = (dep && dep[i]) ? seaLevel + 0.7 : hv;
    }
    maskH = smoothGrid(src, cols, rows, 1);
  }

  const hLand = new Float32Array(n);
  for (let i = 0; i < n; i++) hLand[i] = cellLand[i] ? (Number(h[i]) || 0) : seaLevel;
  const hSm = smoothGrid(hLand, cols, rows, 1);
  const hSm2 = smoothGrid(hLand, cols, rows, 3);
  const hSmPeak = smoothGrid(hLand, cols, rows, 8);

  const span = landHeightSpan(h, seaLevel);
  const lo = span.lo, hi = span.hi;
  const spanInv = 1 / Math.max(1e-6, hi - lo);

  // 海深场：产品单源 `buildSeaDepth`（与等深线/导出同一条口径）；没有海 → null（按 0 处理）。
  // forceDistance：新地形的海要有样机里用户点头那条**近岸浅带**（离岸距离场）；
  // 若走默认口径，海格 h 只要有 1.5 以上起伏就会切“真海深” → 整片海同深、近岸带消失。
  let seaT = null;
  try {
    const sd = buildSeaDepth(hm, { seaLevel, forceDistance: true });
    if (sd && sd.t) seaT = sd.t;
  } catch (e) { seaT = null; }

  const lakeMap = buildLakeCellMap(hm);
  let lakeCell = null;
  if (lakeMap && lakeMap.size) {
    lakeCell = new Float32Array(n);
    for (const i of lakeMap.keys()) {
      if (i >= 0 && i < n) lakeCell[i] = 1;
    }
  }

  const prep = { cols, rows, spacing, ox, oy, seaLevel, rings, cellLand, maskH, hSm, hSm2, hSmPeak, lo, hi, spanInv, seaT, lakeCell };
  // 2027-01-02（WebGL 逐像素后显形的问题）：细坡/微纹理噪声的波长是**世界单位**（7.5 / 2.8 / 5 / 1.9），
  // 老烘焙在低 ppu 时它们是亚像素（被平均掉）；改成逐像素后它们在任何缩放下都画出来 ——
  // 3000 省图（格距 40 世界）整片平原被 2–5 像素的“绒毛”盖住（数据里根本没有这个细节）。
  // 口径：只有**数据撑得住**的噪声才画 —— 格距 ≥ 2 世界（sample72/示例重做后）保留 100%；
  // 格距越大衰减越狠（3000 图 40 → 0.05，只留大坡面明暗）。CPU 与 GL 共用这一个系数。
  prep.detail = clamp(2.0 / Math.max(0.1, spacing), 0.05, 1);
  if (per.size > 4) per.clear();
  per.set(cacheKey, prep);
  return prep;
}

/** 每列/每行预计算插值索引与权重（双三次 16 点 + 双线性 4 点，避免逐像素算多项式）*/
function buildLattice(prep, rect, cw, ch) {
  const { cols, rows, spacing, ox, oy } = prep;
  const ppu = cw / Math.max(1, rect.w);
  const colB4 = new Int32Array(cw * 4), colBW = new Float32Array(cw * 4);
  const colC0 = new Int32Array(cw), colC1 = new Int32Array(cw), colTc = new Float32Array(cw);
  const colWX = new Float32Array(cw);
  for (let sx = 0; sx < cw; sx++) {
    const wx = rect.minX + (sx + 0.5) / ppu;
    colWX[sx] = wx;
    // 双三次：原始 frac（边界靠索引 clamp，与原型 bicubicH 一致）
    const fRaw = (wx - ox) / spacing - 0.5;
    const c = Math.floor(fRaw), t = fRaw - c;
    const t2 = t * t, t3 = t2 * t;
    const ws = [(-t + 2 * t2 - t3) / 2, (2 - 5 * t2 + 3 * t3) / 2, (t + 4 * t2 - 3 * t3) / 2, (-t2 + t3) / 2];
    for (let i = 0; i < 4; i++) {
      colB4[sx * 4 + i] = clamp(c - 1 + i, 0, cols - 1);
      colBW[sx * 4 + i] = ws[i];
    }
    // 双线性：frac clamp 到 [0, cols-1]
    let fc = fRaw;
    if (fc < 0) fc = 0; else if (fc > cols - 1) fc = cols - 1;
    const c0 = Math.floor(fc);
    colC0[sx] = c0;
    colC1[sx] = c0 < cols - 1 ? c0 + 1 : c0;
    colTc[sx] = fc - c0;
  }
  const rowB4 = new Int32Array(ch * 4), rowBW = new Float32Array(ch * 4);
  const rowR0 = new Int32Array(ch), rowR1 = new Int32Array(ch), rowTr = new Float32Array(ch);
  const rowWY = new Float32Array(ch);
  for (let sy = 0; sy < ch; sy++) {
    const wy = rect.minY + (sy + 0.5) / ppu;
    rowWY[sy] = wy;
    const fRaw = (wy - oy) / spacing - 0.5;
    const r = Math.floor(fRaw), t = fRaw - r;
    const t2 = t * t, t3 = t2 * t;
    const ws = [(-t + 2 * t2 - t3) / 2, (2 - 5 * t2 + 3 * t3) / 2, (t + 4 * t2 - 3 * t3) / 2, (-t2 + t3) / 2];
    for (let j = 0; j < 4; j++) {
      rowB4[sy * 4 + j] = clamp(r - 1 + j, 0, rows - 1);
      rowBW[sy * 4 + j] = ws[j];
    }
    let fr = fRaw;
    if (fr < 0) fr = 0; else if (fr > rows - 1) fr = rows - 1;
    const r0 = Math.floor(fr);
    rowR0[sy] = r0;
    rowR1[sy] = r0 < rows - 1 ? r0 + 1 : r0;
    rowTr[sy] = fr - r0;
  }
  return { ppu, colB4, colBW, colC0, colC1, colTc, colWX, rowB4, rowBW, rowR0, rowR1, rowTr, rowWY };
}

const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/**
 * 逐像素渲染任务（可同步跑完，也可按预算逐行跑）。
 * 阶段：mask（陆地 alpha）→ p1（高度/地形场）→ p2（梯度）→ stats（坡向 p80）→ p3（取色+光照）。
 */
function createTerrainJob(prep, rect, cw, ch, opts) {
  const { cols } = prep;
  const seaLevel = prep.seaLevel;
  const lo = prep.lo, hi = prep.hi, spanInv = prep.spanInv;
  // 2027-01-02（问卷 1232-sitian-terrain-landscape S1=A）：政治档无主地块要露真地形（EU4 口径），
  // 这时地形栅格垫在国色块下面；政治档的海面仍是“平涂”（12-02 口径），不要近岸浅带 →
  // `flatSea` 让海/无陆地像素一律 = FLAT_SEA（与画布底色 / 政治平海同值），陆地照常出地形。
  const flatSea = !!(opts && opts.flatSea);
  const shade = opts && Number.isFinite(opts.shade) && opts.shade > 0 ? opts.shade : 0;
  const lightGain = 1 + 0.7 * shade;
  // 2027-01-01 第 2 刀（先量再改，refs/MANIFEST §九/§十 同口径）：
  //   改前（无省界栅格）陆地 MAD/p50 0.0509、山地带 0.0544、平原带 0.0393；
  //   参照：§九 山地单国色块 0.161~0.28（最平下限 0.083）、§十 平原 0.045~0.079。
  //   明暗幅度不够 → 大坡面主光 0.27→0.62、高海拔衰减 0.30→0.12（“高的山太高”是色带/压缩的事，
  //   tC 压缩仍保留；起伏明暗不该在山顶被压掉），细坡层 0.09→0.05（只保留弱一层，不做颗粒噪声）。
  const litLo = Math.max(0.68, 0.72 - 0.05 * shade);
  const litHi = Math.min(1.32, 1.28 + 0.05 * shade);

  // 2027-01-02 软钳制（S2=C）：lightSoftW()===0 → 旧硬夹（A/B 对照）；>0 → 软底 dot + tanh 软夹 lit
  const softW = lightSoftW();
  const softK = 0.08;
  const hardDot = (d) => (d > 0 ? d : 0);
  const dotFn = softW > 0 ? (d) => softDot(d, softK) : hardDot;
  const base1 = dotFn(LIGHT_1[2]), base2 = dotFn(LIGHT_2[2]);
  const clampLit = softW > 0 ? (x) => lightSoftClamp(x, litLo, litHi, softW) : (x) => clamp(x, litLo, litHi);

  const L = buildLattice(prep, rect, cw, ch);
  const ppu = L.ppu;
  const nPix = cw * ch;

  // 陆地 alpha：省并集环（2× 超采样羽化）；没环时用平滑高度阈值
  let landAlpha;
  if (prep.rings) {
    landAlpha = ringsAlpha(prep.rings, rect.minX, rect.minY, cw, ch, ppu, 2);
  } else {
    landAlpha = new Float32Array(nPix);
    const mh = prep.maskH;
    for (let sy = 0; sy < ch; sy++) {
      const r0 = L.rowR0[sy] * cols, r1 = L.rowR1[sy] * cols, tr = L.rowTr[sy];
      for (let sx = 0; sx < cw; sx++) {
        const c0 = L.colC0[sx], c1 = L.colC1[sx], tc = L.colTc[sx];
        const top = mh[r0 + c0] + (mh[r0 + c1] - mh[r0 + c0]) * tc;
        const bot = mh[r1 + c0] + (mh[r1 + c1] - mh[r1 + c0]) * tc;
        const v = top + (bot - top) * tr;
        landAlpha[sy * cw + sx] = smooth((v - seaLevel + 0.35) / 1.1);
      }
    }
  }
  const landMask = new Uint8Array(nPix);
  for (let i = 0; i < nPix; i++) landMask[i] = landAlpha[i] > 0.5 ? 1 : 0;

  // 逐像素中间场
  const HB = new Float32Array(nPix);       // hSm 的 bicubic 高度（t 与低于海平面深度都由它算）
  const Hf = new Float32Array(nPix);       // 细坡高度场（含微起伏）
  const HfM = new Float32Array(nPix);      // 大坡面高度场（含低地丘陵 + 高峰软化）
  const gx = new Float32Array(nPix), gy = new Float32Array(nPix);
  const gxM = new Float32Array(nPix), gyM = new Float32Array(nPix);
  const rgba = new Uint8ClampedArray(nPix * 4);

  const { hSm, hSm2, hSmPeak, seaT, lakeCell } = prep;
  const detail = prep.detail == null ? 1 : prep.detail;   // 数据撑得住的细噪声比例（见 getGridPrep）
  const seaCol = [0, 0, 0];

  let state = 0;   // 0 p1 / 1 p2 / 2 p3 / 3 done
  let cursor = 0;
  let done = false;
  let p80 = 1, K = 0.4, p80M = 1, KM = 0.55;

  // 逐行取 3 个双三次场 + 噪声微起伏
  function pass1Row(sy) {
    const wy = L.rowWY[sy];
    const rb = sy * 4;
    const r0 = L.rowB4[rb], r1 = L.rowB4[rb + 1], r2 = L.rowB4[rb + 2], r3 = L.rowB4[rb + 3];
    const w0 = L.rowBW[rb], w1 = L.rowBW[rb + 1], w2 = L.rowBW[rb + 2], w3 = L.rowBW[rb + 3];
    const o0 = r0 * cols, o1 = r1 * cols, o2 = r2 * cols, o3 = r3 * cols;
    const base = sy * cw;
    for (let sx = 0; sx < cw; sx++) {
      const idx = base + sx;
      const wx = L.colWX[sx];
      const cb = sx * 4;
      let ha = 0, hb2 = 0, hp = 0;
      for (let i = 0; i < 4; i++) {
        const cc = L.colB4[cb + i], cwgt = L.colBW[cb + i];
        ha += (hSm[o0 + cc] * w0 + hSm[o1 + cc] * w1 + hSm[o2 + cc] * w2 + hSm[o3 + cc] * w3) * cwgt;
        hb2 += (hSm2[o0 + cc] * w0 + hSm2[o1 + cc] * w1 + hSm2[o2 + cc] * w2 + hSm2[o3 + cc] * w3) * cwgt;
        hp += (hSmPeak[o0 + cc] * w0 + hSmPeak[o1 + cc] * w1 + hSmPeak[o2 + cc] * w2 + hSmPeak[o3 + cc] * w3) * cwgt;
      }
      HB[idx] = ha;
      const t = clamp01((ha - lo) * spanInv);
      const reliefAmp = 0.735 * (0.35 + 0.65 * t);
      const wxw = wx + 2.2 * fbm(wx / 22, wy / 22, 3, 2);
      const wyw = wy + 2.2 * fbm(wx / 22 + 11.7, wy / 22 - 5.1, 5, 2);
      const d1 = fbm(wxw / 7.5, wyw / 7.5, 23, 3);
      const d2 = fbm(wxw / 2.8, wyw / 2.8, 37, 2);
      Hf[idx] = ha + detail * (0.35 * d1 + 0.10 * d2) * reliefAmp;
      // 低地宽缓丘陵（只进大坡面高度场；21:10“平原太平，看不见丘陵”）
      const low = 1 - smooth((t - 0.10) / 0.35);
      const hill = fbm(wx / 32, wy / 32, 211, 3) + 0.45 * fbm(wx / 13, wy / 13, 223, 2);
      // 高峰软化（21:23“左上角三角形山”）：高阶平滑混入
      const hiW = smooth((t - 0.45) / 0.35);
      HfM[idx] = hb2 + (hp - hb2) * hiW + detail * low * 1.9 * hill;
    }
  }

  function pass2Row(sy) {
    const base = sy * cw;
    for (let sx = 0; sx < cw; sx++) {
      const idx = base + sx;
      if (!landMask[idx]) continue;
      const xl = sx > 0 && landMask[idx - 1] ? idx - 1 : idx;
      const xr = sx < cw - 1 && landMask[idx + 1] ? idx + 1 : idx;
      const yu = sy > 0 && landMask[idx - cw] ? idx - cw : idx;
      const yd = sy < ch - 1 && landMask[idx + cw] ? idx + cw : idx;
      gx[idx] = xr !== xl ? (Hf[xr] - Hf[xl]) / ((xr - xl) / ppu) : 0;
      // 🔴 2027-01-02（GL 对照查出）：纵向梯度除数必须是**行差**，不是索引差。
      //   旧写法 `(yd - yu) / ppu`：yd-yu 是 2×cw（索引差）= 1200，不是 2 —— gy 被除掉了 cw 倍
      //   （600 宽时纵向坡度只剩 1/600，等于只有东西向坡在打光、南北向坡不亮不暗）。
      //   实测 p80 0.2227（应 0.3406，×1.53）；改这里后 CPU 与 GL 同口径。
      const rowSpan = (yd - yu) / cw;
      const gyDen = rowSpan / ppu;
      gy[idx] = yd !== yu ? (Hf[yd] - Hf[yu]) / gyDen : 0;
      gxM[idx] = xr !== xl ? (HfM[xr] - HfM[xl]) / ((xr - xl) / ppu) : 0;
      gyM[idx] = yd !== yu ? (HfM[yd] - HfM[yu]) / gyDen : 0;
    }
  }

  function computeStats() {
    const slopes = new Float32Array(nLand());
    const slopesM = new Float32Array(slopes.length);
    let k = 0;
    for (let i = 0; i < nPix; i++) {
      if (!landMask[i]) continue;
      slopes[k] = Math.hypot(gx[i], gy[i]);
      slopesM[k] = Math.hypot(gxM[i], gyM[i]);
      k++;
    }
    slopes.sort();
    slopesM.sort();
    p80 = slopes[Math.floor(slopes.length * 0.8)] || 0.2;
    K = 0.40 / Math.max(1e-6, p80);
    p80M = slopesM[Math.floor(slopesM.length * 0.8)] || 0.2;
    KM = 0.55 / Math.max(1e-6, p80M);
  }
  let landCount = -1;
  function nLand() {
    if (landCount >= 0) return landCount;
    let c = 0;
    for (let i = 0; i < nPix; i++) if (landMask[i]) c++;
    landCount = c;
    return c;
  }

  function pass3Row(sy) {
    const wy = L.rowWY[sy];
    const base = sy * cw;
    for (let sx = 0; sx < cw; sx++) {
      const idx = base + sx;
      const p = idx * 4;
      const wx = L.colWX[sx];
      // 海色（近岸窄带 → 平海）；政治档垫图（flatSea）= 一律平海，不画近岸浅带
      let seaR = FLAT_SEA[0], seaG = FLAT_SEA[1], seaB = FLAT_SEA[2];
      if (!flatSea) {
        let seaU = 0;
        if (seaT) {
          const r0 = L.rowR0[sy] * cols, r1 = L.rowR1[sy] * cols, tr = L.rowTr[sy];
          const c0 = L.colC0[sx], c1 = L.colC1[sx], tc = L.colTc[sx];
          const top = seaT[r0 + c0] + (seaT[r0 + c1] - seaT[r0 + c0]) * tc;
          const bot = seaT[r1 + c0] + (seaT[r1 + c1] - seaT[r1 + c0]) * tc;
          seaU = top + (bot - top) * tr;
        }
        terrainReliefSeaInto(seaU, seaCol);
        seaR = seaCol[0]; seaG = seaCol[1]; seaB = seaCol[2];
      }
      let lakeA = 0;
      if (lakeCell) {
        const r0 = L.rowR0[sy] * cols, r1 = L.rowR1[sy] * cols, tr = L.rowTr[sy];
        const c0 = L.colC0[sx], c1 = L.colC1[sx], tc = L.colTc[sx];
        const top = lakeCell[r0 + c0] + (lakeCell[r0 + c1] - lakeCell[r0 + c0]) * tc;
        const bot = lakeCell[r1 + c0] + (lakeCell[r1 + c1] - lakeCell[r1 + c0]) * tc;
        lakeA = smooth(clamp01((top + (bot - top) * tr - 0.25) / 0.5));
      }
      const la = landAlpha[idx];
      if (la <= 0) {
        rgba[p] = lerp(seaR, LAKE_RGB[0], lakeA) | 0;
        rgba[p + 1] = lerp(seaG, LAKE_RGB[1], lakeA) | 0;
        rgba[p + 2] = lerp(seaB, LAKE_RGB[2], lakeA) | 0;
        rgba[p + 3] = 255;
        continue;
      }
      const hb = HB[idx];
      const t = clamp01((hb - lo) * spanInv);
      const depth = hb < seaLevel ? seaLevel - hb : 0;
      const tC = t / (1 + 0.30 * t);
      // 底色：HYPSO_LAND 连续色带（海拔分层设色）
      const f = clamp01(tC) * (HYPSO_RGB.length - 1);
      const ii = Math.floor(f), kk = f - ii;
      const ca = HYPSO_RGB[ii], cbb = HYPSO_RGB[Math.min(HYPSO_RGB.length - 1, ii + 1)] || ca;
      let br = ca[0] + (cbb[0] - ca[0]) * kk;
      let bg = ca[1] + (cbb[1] - ca[1]) * kk;
      let bb = ca[2] + (cbb[2] - ca[2]) * kk;
      if (depth > 0) {
        const d = clamp01(depth / 8);
        const a = smooth(clamp01(depth / 1.2));
        br = lerp(br, lerp(216, 198, d), a);
        bg = lerp(bg, lerp(211, 198, d), a);
        bb = lerp(bb, lerp(182, 170, d), a);
      }
      br = clamp(br, 96, 208); bg = clamp(bg, 96, 208); bb = clamp(bb, 96, 208);
      // 曲率符号 → 谷绿 / 脊浅岩（只从高度场算，不绑气候）
      let cN = 0, lapM = 0;
      if (sx > 0 && sx < cw - 1 && sy > 0 && sy < ch - 1) {
        lapM = HfM[idx - 1] + HfM[idx + 1] + HfM[idx - cw] + HfM[idx + cw] - 4 * HfM[idx];
        cN = clamp(lapM * 0.10, -1, 1);
      }
      const valley = cN > 0 ? cN : 0, ridge = cN < 0 ? -cN : 0;
      if (valley > 0) {
        br = lerp(br, 138, 0.18 * valley); bg = lerp(bg, 166, 0.18 * valley); bb = lerp(bb, 116, 0.18 * valley);
      }
      if (ridge > 0) {
        br = lerp(br, 188, 0.22 * ridge); bg = lerp(bg, 182, 0.22 * ridge); bb = lerp(bb, 168, 0.22 * ridge);
      }
      // 高山 → 岩；陡坡 → 岩
      const rockHigh = smooth((tC - 0.66) / 0.10) * 0.22;
      const slopeN = Math.hypot(gx[idx], gy[idx]) / Math.max(1e-6, p80);
      const rock = Math.min(0.7, rockHigh + 0.42 * smooth((slopeN - 1.30) / 1.1) + 0.12 * (cN < 0 ? -cN : 0));
      if (rock > 0) {
        br = lerp(br, ROCK_RGB[0], rock); bg = lerp(bg, ROCK_RGB[1], rock); bb = lerp(bb, ROCK_RGB[2], rock);
      }
      // 微纹理（确定性 fBm；亮度调制为主，不刷亮点）
      const texA = fbm(wx / 5.0, wy / 5.0, 101, 3);
      const texB = fbm(wx / 1.9, wy / 1.9, 131, 2);
      const ridged = (1 - Math.abs(fbm(wx / 3.2, wy / 3.2, 151, 2))) - 0.35;
      const texMul = 1 + detail * ((0.04 * texA + 0.02 * texB) * 0.7 + 0.02 * rock * ridged);
      // 多尺度法线光照（大坡面主光 + 细坡弱层）
      const nx = -gx[idx] * K, ny = -gy[idx] * K;
      const nl = Math.hypot(nx, ny, 1);
      const lam1 = dotFn((nx * LIGHT_1[0] + ny * LIGHT_1[1] + LIGHT_1[2]) / nl);
      const lx = -gxM[idx] * KM, ly = -gyM[idx] * KM;
      const ll = Math.hypot(lx, ly, 1);
      const lm1 = dotFn((lx * LIGHT_1[0] + ly * LIGHT_1[1] + LIGHT_1[2]) / ll);
      const lm2 = dotFn((lx * LIGHT_2[0] + ly * LIGHT_2[1] + LIGHT_2[2]) / ll);
      // 起伏明暗按海拔分档（refs/MANIFEST §十：平地几乎不加地形、山地才夸张；§九：山地单国色块 MAD/p50 ≥0.083）：
      //   t≤0.15 → ×0.55（平原只留很淡的丘陵明暗），t≥0.60 → ×1.10（高原/山脊读得出走向）。
      // 不写成 hiDamp=1−0.30t 那种“越高越压”了 —— 那正是改前山地 MAD/p50 只有 0.0544 的原因之一。
      const altGain = 0.55 + 0.55 * smooth((t - 0.15) / 0.45);
      let lit = 1 + altGain * (lightGain * (0.62 * (lm1 - base1) + 0.06 * (lm2 - base2) + 0.05 * (lam1 - base1)));
      lit *= 0.99 + 0.02 * t;
      if (sx > 0 && sx < cw - 1 && sy > 0 && sy < ch - 1) {
        lit *= 1 + clamp(lapM * 0.03, -0.04, 0.03);
      }
      lit = clampLit(lit);
      let r = br * texMul * lit, g = bg * texMul * lit, b = bb * texMul * lit;
      if (lakeA > 0) {
        r = lerp(r, LAKE_RGB[0], lakeA); g = lerp(g, LAKE_RGB[1], lakeA); b = lerp(b, LAKE_RGB[2], lakeA);
      }
      if (la < 1) {
        r = lerp(seaR, r, la); g = lerp(seaG, g, la); b = lerp(seaB, b, la);
      }
      rgba[p] = clamp(r, 0, 255) | 0;
      rgba[p + 1] = clamp(g, 0, 255) | 0;
      rgba[p + 2] = clamp(b, 0, 255) | 0;
      rgba[p + 3] = 255;
    }
  }

  const job = {
    get done() { return done; },
    progress() {
      if (done) return 1;
      if (state === 0) return (cursor / ch) * 0.55;
      if (state === 1) return 0.55 + (cursor / ch) * 0.15;
      if (state === 2) return 0.70 + (cursor / ch) * 0.30;
      return 0.9;
    },
    /** 按预算跑；budgetMs <= 0 / Infinity 表示一直跑到完 */
    step(budgetMs) {
      const t0 = nowMs();
      const limit = budgetMs > 0 && Number.isFinite(budgetMs) ? budgetMs : Infinity;
      while (!done) {
        if (state === 0) {
          if (cursor === ch) { state = 1; cursor = 0; continue; }
          pass1Row(cursor++);
        } else if (state === 1) {
          if (cursor === ch) { state = 2; cursor = 0; continue; }
          pass2Row(cursor++);
        } else if (state === 2) {
          computeStats();
          state = 3; cursor = 0;
          continue;
        } else if (state === 3) {
          if (cursor === ch) { done = true; break; }
          pass3Row(cursor++);
        }
        if (nowMs() - t0 >= limit) return done;
      }
      return done;
    },
    rgba,
    landMask,
    // 坡度归一化（2027-01-02：给 GL 对照/排障用；CPU 的 p80 与 GL 的 `terrainGLSlope` 同一口径）
    get slope() { return { K, KM, p80, p80M }; },
    cw,
    ch,
    writeInto(data) { data.set(rgba); },
  };
  return job;
}

/**
 * 纯像素渲染（Node 单测 / 对照用；不建 canvas）。
 * @returns {{rgba:Uint8ClampedArray, w:number, h:number, minX:number, minY:number,
 *            worldW:number, worldH:number, ppu:number, landMask:Uint8Array}|null}
 */
export function renderTerrainPixels(hm, opts) {
  opts = opts || {};
  if (!Number.isFinite(opts.bakeWidth)) opts = { ...opts, bakeWidth: BAKE_BASE_WIDTH };
  const prep = getGridPrep(hm, opts);
  if (!prep) return null;
  const rect = terrainRect(hm, opts);
  if (!rect) return null;
  const ppu = opts.bakeWidth / Math.max(1, rect.w);
  const cw = Math.max(1, Math.ceil(rect.w * ppu));
  const ch = Math.max(1, Math.ceil(rect.h * ppu));
  const job = createTerrainJob(prep, rect, cw, ch, opts);
  job.step(Infinity);
  return {
    rgba: job.rgba, w: cw, h: ch, minX: rect.minX, minY: rect.minY,
    worldW: rect.w, worldH: rect.h, ppu, landMask: job.landMask,
    slope: job.slope,
  };
}

/**
 * 烘一张地形档栅格（与 `buildHeightmapRaster` 同返回形状：`{canvas, minX, minY, w, h}`）。
 * 浏览器环境用；Node（无 document）返回 null。
 */
export function buildTerrainRaster(hm, opts) {
  opts = opts || {};
  if (typeof document === 'undefined' || !document) return null;
  if (!Number.isFinite(opts.bakeWidth)) opts = { ...opts, bakeWidth: BAKE_BASE_WIDTH };
  const t0 = nowMs();
  const __log = (phase, extra) => {
    if (typeof window === 'undefined' || !window) return;
    const arr = (window.__SITIAN_BAKE_LOG__ = window.__SITIAN_BAKE_LOG__ || []);
    arr.push({ phase, kind: 'height', ms: Math.round((nowMs() - t0) * 10) / 10, ...(extra || {}) });
    if (arr.length > 40) arr.splice(0, arr.length - 40);
  };
  const prep = getGridPrep(hm, opts);
  if (!prep) return null;
  const rect = terrainRect(hm, opts);
  if (!rect) return null;
  const ppu = opts.bakeWidth / Math.max(1, rect.w);
  const cw = Math.max(1, Math.ceil(rect.w * ppu));
  const ch = Math.max(1, Math.ceil(rect.h * ppu));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const rc = canvas.getContext('2d');
  if (!rc) return null;
  const img = rc.createImageData(cw, ch);
  const clock = nowMs;
  const syncOnly = typeof window !== 'undefined' && window && window.__SITIAN_RASTER_SYNC__;
  const progressive = syncOnly ? null : (opts && opts.progressive);

  if (!progressive) {
    const job = createTerrainJob(prep, rect, cw, ch, opts);
    __log('prep-done', { cw, ch, cells: prep.cols * prep.rows });
    job.step(Infinity);
    job.writeInto(img.data);
    rc.putImageData(img, 0, 0);
    __log('sync-done', { cw, ch });
    return { canvas, minX: rect.minX, minY: rect.minY, w: rect.w, h: rect.h };
  }

  // 先铺一张 1/10 宽的粗档（几百毫秒内就有图），再按预算逐行精修；完成时才 putImageData
  try {
    const coarse = buildTerrainRaster(hm, {
      ...opts, progressive: null, bakeWidth: Math.max(96, Math.round(cw / 10)),
    });
    if (coarse && coarse.canvas) {
      rc.imageSmoothingEnabled = true;
      rc.drawImage(coarse.canvas, 0, 0, cw, ch);
    }
  } catch (e) { /* 粗档失败就留白，精修会补上 */ }

  const state = { done: false, progress: 0 };
  canvas.__sitianBake = state;
  const budgetMs = Math.max(8, Number(progressive.budgetMs) || 24);
  const schedule = typeof setTimeout === 'function'
    ? (fn) => setTimeout(fn, 24)
    : (typeof requestAnimationFrame === 'function' ? (fn) => requestAnimationFrame(fn) : null);
  const job = createTerrainJob(prep, rect, cw, ch, opts);
  __log('prep-done', { cw, ch, cells: prep.cols * prep.rows });

  const finish = () => {
    job.writeInto(img.data);
    rc.putImageData(img, 0, 0);
    state.done = true;
    state.progress = 1;
    __log('progressive-done', { cw, ch, budgetMs });
    if (typeof progressive.onDone === 'function') {
      try { progressive.onDone(canvas); } catch (e) { /* 回调出错不影响烘焙结果 */ }
    }
  };
  const tick = () => {
    job.step(budgetMs);
    state.progress = job.progress();
    if (job.done) { finish(); return; }
    if (schedule) schedule(tick);
    else finish();
  };
  if (schedule) schedule(tick); else finish();
  return { canvas, minX: rect.minX, minY: rect.minY, w: rect.w, h: rect.h };
}

// ── WebGL2 逐像素地形（2027-01-02，问卷 `1232-sitian-terrain-vector-render` S1=A）────────────
// 下面这几个导出只给 `utils/terrainGL.js` 用：把 CPU 逐像素管线里“与分辨率无关的场”交给 GPU
// （平滑高度场 / 陆地掩膜 / 坡度归一化），逐像素取色与光照在片元着色器里按**屏幕像素**算。
// 共用同一份 `getGridPrep`（平滑 1/3/8 遍、海深、湖格口径都不另算），噪声也搬同一份
// `hashBits / perlin / fbm`（GLSL 侧逐字复刻）——不新建第二套地形算法。

/** 当前高度图 + 掩膜口径的“存储准备”对象（GL 侧只读它里面已算好的数组）。没有高度图 → null */
export function terrainGLPrep(hm, opts) {
  const prep = getGridPrep(hm, opts || {});
  return prep || null;
}

/** 栅格输出矩形（与 CPU 烘焙同一个 `terrainRect`；GL 用它当世界裁切框，框外透明） */
export function terrainGLRect(hm, opts) {
  return terrainRect(hm, opts || {});
}

/** 取色/光照要用的常量（与 CPU 逐像素同一份来源，改一个两边同时变） */
export function terrainGLPalette() {
  return {
    hypso: HYPSO_LAND.map(hexToRgb),
    lake: LAKE_RGB.slice(),
    rock: ROCK_RGB.slice(),
    nearSea: NEAR_SEA.slice(),
    flatSea: FLAT_SEA.slice(),
    light1: LIGHT_1.slice(),
    light2: LIGHT_2.slice(),
  };
}

/** 梯度方向表（1024 个方向 × cos/sin；与 CPU `perlin` 同一份 `GRAD`）→ GL 侧上传成 RG32F 纹理 */
export function terrainGLGrad() {
  return GRAD;
}

/**
 * 陆地掩膜纹理（有省并集环时）：按世界尺寸把环并集栅格化一次（2× 格数、夹 2048…4096 宽）。
 * 着色器用它代替 CPU 的 `ringsAlpha`；没有环 → null（着色器改用 `maskH` 阈值口径）。
 * 缓存在 prep 上（prep 按 环/海平面 口径缓存，环变了就是新 prep）。
 */
export function terrainGLMask(hm, opts) {
  const prep = getGridPrep(hm, opts || {});
  const rect = terrainRect(hm, opts || {});
  if (!prep || !rect) return null;
  if (!prep.rings) return null;
  const key = `${prep.cols}x${prep.rows}|${rect.minX.toFixed(2)},${rect.minY.toFixed(2)},${rect.w.toFixed(2)},${rect.h.toFixed(2)}`;
  if (prep.glMask && prep.glMask.key === key) return prep.glMask;
  const w = Math.min(4096, Math.max(2048, prep.cols * 2));
  const h = Math.max(1, Math.round(w * rect.h / Math.max(1, rect.w)));
  const alpha = ringsAlpha(prep.rings, rect.minX, rect.minY, w, h, w / Math.max(1, rect.w), 1);
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(clamp01(alpha[i]) * 255);
  const m = { key, w, h, data, minX: rect.minX, minY: rect.minY, worldW: rect.w, worldH: rect.h };
  prep.glMask = m;
  return m;
}

// 逐点取三张平滑场（双三次）+ 同口径噪声 → CPU pass1 的 HB / Hf / HfM（p80 采样估计用）
function cubicW(t) { const t2 = t * t, t3 = t2 * t; return [(-t + 2 * t2 - t3) / 2, (2 - 5 * t2 + 3 * t3) / 2, (t + 4 * t2 - 3 * t3) / 2, (-t2 + t3) / 2]; }
function bicubicField(arr, prep, wx, wy) {
  const { cols, rows, spacing, ox, oy } = prep;
  const fx = (wx - ox) / spacing - 0.5, fy = (wy - oy) / spacing - 0.5;
  const cx = Math.floor(fx), cy = Math.floor(fy);
  const wxw = cubicW(fx - cx), wyw = cubicW(fy - cy);
  let v = 0;
  for (let j = 0; j < 4; j++) {
    const yy = clamp(cy - 1 + j, 0, rows - 1) * cols;
    let row = 0;
    for (let i = 0; i < 4; i++) row += (arr[yy + clamp(cx - 1 + i, 0, cols - 1)] || 0) * wxw[i];
    v += row * wyw[j];
  }
  return v;
}
function terrainFieldsAt(prep, wx, wy) {
  const detail = prep.detail == null ? 1 : prep.detail;
  const HB = bicubicField(prep.hSm, prep, wx, wy);
  const hb2 = bicubicField(prep.hSm2, prep, wx, wy);
  const hp = bicubicField(prep.hSmPeak, prep, wx, wy);
  const t = clamp01((HB - prep.lo) * prep.spanInv);
  const reliefAmp = 0.735 * (0.35 + 0.65 * t);
  const wxw = wx + 2.2 * fbm(wx / 22, wy / 22, 3, 2);
  const wyw = wy + 2.2 * fbm(wx / 22 + 11.7, wy / 22 - 5.1, 5, 2);
  const d1 = fbm(wxw / 7.5, wyw / 7.5, 23, 3);
  const d2 = fbm(wxw / 2.8, wyw / 2.8, 37, 2);
  const Hf = HB + detail * (0.35 * d1 + 0.10 * d2) * reliefAmp;
  const low = 1 - smooth((t - 0.10) / 0.35);
  const hill = fbm(wx / 32, wy / 32, 211, 3) + 0.45 * fbm(wx / 13, wy / 13, 223, 2);
  const hiW = smooth((t - 0.45) / 0.35);
  const HfM = hb2 + (hp - hb2) * hiW + detail * low * 1.9 * hill;
  return { HB, Hf, HfM };
}

/** 排障/单测用：任意世界点的三张场（HB/Hf/HfM）。与片元着色器 pass1 同一公式。 */
export function terrainGLFieldsAt(hm, opts, wx, wy) {
  const prep = getGridPrep(hm, opts || {});
  if (!prep) return null;
  return terrainFieldsAt(prep, wx, wy);
}

/**
 * 坡度归一化（与 CPU `computeStats` 的 p80 同口径）：按当前“每世界单位多少像素” ppu，
 * 在陆地上取 ~900 个确定性样点估 p80 → K = 0.40/p80、KM = 0.55/p80M。
 * ppu 按 2^(1/8) 取档缓存（缩放连续变化时不重复算；只影响明暗幅度，与数据无关）。
 */
export function terrainGLSlope(hm, opts, ppu) {
  const prep = getGridPrep(hm, opts || {});
  if (!prep || !(ppu > 0)) return { K: 0.40 / 0.2, KM: 0.55 / 0.2, p80: 0.2, p80M: 0.2 };
  const q = Math.pow(2, Math.round(Math.log2(ppu) * 8) / 8);
  let cache = prep.glSlope;
  if (!cache) cache = prep.glSlope = new Map();
  const hit = cache.get(q);
  if (hit) return hit;
  // 2027-01-02（与 CPU 的 p80 对齐）：按 **栅格像素** 均匀采样（不是按格心稀疏采样 —— 格距 8 世界、
  // 噪声周期 2.8 世界，按格心采样会和噪声拍频，实测验出 p80 0.34 vs CPU 0.22，明暗强了 1.5×）。
  // 取 ~4000 个确定性样点：像素步长 stride、隔行按黄金比错位（破规则格与噪声的拍频）；
  // 陆/海按最近格心的 cellLand 近似（与 CPU 的像素掩膜同源，差一圈海岸抗锯齿）。
  const { cols, rows, spacing, ox, oy, cellLand } = prep;
  const rect = terrainRect(hm, opts || {});
  const pxW = Math.max(1, Math.round(rect.w * q));
  const pxH = Math.max(1, Math.round(rect.h * q));
  const stride = Math.max(1, Math.round(Math.sqrt((pxW * pxH) / 4000)));
  const dx = 1 / q;
  const slopes = [], slopesM = [];
  let rowIdx = 0;
  for (let sy = stride >> 1; sy < pxH; sy += stride, rowIdx++) {
    const shift = Math.floor((rowIdx * 0.6180339887 % 1) * stride);
    for (let sx0 = (stride >> 1) + shift; sx0 < pxW; sx0 += stride) {
      const wx = rect.minX + (sx0 + 0.5) / q, wy = rect.minY + (sy + 0.5) / q;
      // 陆/海判据必须与 CPU 的像素掩膜同口径：有环 → 格心 cellLand（环覆盖率）；没环 → maskH 双线性
      // 过阈值（`smooth((v - sea + 0.35)/1.1) > 0.5`，与 `createTerrainJob` 的 landAlpha 逐字一致）。
      let isLand;
      if (!prep.rings && prep.maskH) {
        const fx = (wx - ox) / spacing - 0.5, fy = (wy - oy) / spacing - 0.5;
        const ix = clamp(Math.floor(fx), 0, cols - 1), iy = clamp(Math.floor(fy), 0, rows - 1);
        const ix1 = Math.min(ix + 1, cols - 1), iy1 = Math.min(iy + 1, rows - 1);
        const tx = clamp(fx - ix, 0, 1), ty = clamp(fy - iy, 0, 1);
        const mh = prep.maskH;
        const v0 = mh[iy * cols + ix] + (mh[iy * cols + ix1] - mh[iy * cols + ix]) * tx;
        const v1 = mh[iy1 * cols + ix] + (mh[iy1 * cols + ix1] - mh[iy1 * cols + ix]) * tx;
        isLand = smooth(clamp01((v0 + (v1 - v0) * ty - prep.seaLevel + 0.35) / 1.1)) > 0.5;
      } else {
        const ci = clamp(Math.round((wx - ox) / spacing - 0.5), 0, cols - 1);
        const cj = clamp(Math.round((wy - oy) / spacing - 0.5), 0, rows - 1);
        isLand = !!cellLand[cj * cols + ci];
      }
      if (!isLand) continue;
      const l = terrainFieldsAt(prep, wx - dx, wy), r = terrainFieldsAt(prep, wx + dx, wy);
      const u = terrainFieldsAt(prep, wx, wy - dx), d = terrainFieldsAt(prep, wx, wy + dx);
      slopes.push(Math.hypot((r.Hf - l.Hf) / (2 * dx), (d.Hf - u.Hf) / (2 * dx)));
      slopesM.push(Math.hypot((r.HfM - l.HfM) / (2 * dx), (d.HfM - u.HfM) / (2 * dx)));
    }
  }
  slopes.sort((a, b) => a - b);
  slopesM.sort((a, b) => a - b);
  const p80 = slopes[Math.floor(slopes.length * 0.8)] || 0.2;
  const p80M = slopesM[Math.floor(slopesM.length * 0.8)] || 0.2;
  const out = { K: 0.40 / Math.max(1e-6, p80), KM: 0.55 / Math.max(1e-6, p80M), p80, p80M };
  cache.set(q, out);
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return out;
}
