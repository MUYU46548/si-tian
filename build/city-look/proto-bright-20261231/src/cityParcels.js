/**
 * cityParcels.js —— 街区几何层：矩形化（rectify）+ 宗地切分（parcels）
 *
 * P4 迁产品（第一段）：把原型 `prototype/map-bing-style.html` 的 `rectifyCells` / `parcelsOf`
 * 算法按 product 坐标（米、中心原点、y 向上）平移过来。**纯函数、无 DOM / store / IPC 依赖**。
 *
 * 出处（同仓自研原型，非外部代码）：
 *   - `rectifyCells`（原型 P8）：Voronoi 单元 → 沿最长边定向的矩形（面积守恒、shrink 留巷缝）
 *   - `parcelsOf`（原型 P0/P5）：内缩 → 每条临街边切前缘条带 → 垂直切面宽 → 内院二分
 *   - `lotRoofRect`（原型 P6）：宗地的最小外接矩形四边收 gap（屋顶，不是缩一圈的楔形）
 *
 * 与原型的两处口径差（已在代码注释标出，不是漏迁）：
 *   1. 原型 `ihash(x, y, t)` 用全局数值 `SEED`；产品种子是字符串 → 先 `seedHashOf(seed)` 得 32 位整数。
 *   2. 原型 dens = `1 - ring/0.95`（ring 按椭圆城形 `CITY`/`CITY_R` 归一）；产品城形是圆形 extent
 *      → `ring = 距中心 / (extent * 0.95)`，dens 公式不变。
 *   3. 原型 `formNow().lotW` / `CUL.court` 是形态档倍率；产品暂无形态档 → 取默认档（正交里坊）基线 1 / 0.42。
 *
 * 未迁（留给后续切片，不冒充）：大院型街区（estate，原型会跳过宗地）。
 * 2026-12-25 补：路廊裁屋顶（原型 `buildRoadCorridor` + `clipRoofOfRoads`）—— 屋顶放下去前先裁掉越出路廊的部分；
 *   同日修“路仍穿房”：把原型的 nearHit 顶点启发式改成精确几何判据 segPolyDist < half（宽房屋被路从正中穿过也裁），
 *   并加 `buildWaterCorridor` / `clipPolyOutOfCorridor` 供城市自带河的河岸避让共用。
 */

import { seedHashOf, clipHalf, polyArea } from './cityPlan.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 原型 `ihash(x, y, t)` 同式（SEED 换成产品 seedHash） */
export function ihash(seedInt, x, y, t) {
  let h = ((seedInt >>> 0) ^ Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(t | 0, 0x27d4eb2f)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 字符串种子 → 内部数值种子（与 cityParcels 的 ihash 配对） */
export function parcelSeedInt(seed) {
  return seedHashOf(seed) >>> 0;
}

// ── 矩形化（原型 rectifyCells）────────────────────────────────────────

function polyCentroid(poly) {
  let cx = 0, cy = 0;
  for (const p of poly) { cx += p[0] / poly.length; cy += p[1] / poly.length; }
  return [cx, cy];
}

/**
 * 一个 Voronoi 单元 → 沿最长边定向的矩形（面积守恒：矩形面积 = 原胞面积 × shrink）。
 * @param {Array<[number,number]>} poly
 * @param {{shrink?:number, bounds?:[number,number,number,number]}} [opts]
 *   bounds = [minX, minY, maxX, maxY]：给了就把矩形等比收进框内（产品 frame 硬约束）
 * @returns {Array<[number,number]>} 4 点矩形；退化（面积太小 / 收边失败）返回原多边形
 */
export function rectifyBlockPoly(poly, opts = {}) {
  if (!Array.isArray(poly) || poly.length < 3) return Array.isArray(poly) ? poly.slice() : [];
  const shrink = Number.isFinite(opts.shrink) && opts.shrink > 0 ? opts.shrink : 0.94;
  const [cx, cy] = polyCentroid(poly);
  const area = polyArea(poly);
  if (area < 1) return poly.slice();

  // 最长边定向（与原型同：取最长一条边做 u 轴）
  let bi = 0, bl = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > bl) { bl = d; bi = i; }
  }
  const a = poly[bi], b = poly[(bi + 1) % poly.length];
  let ux = b[0] - a[0], uy = b[1] - a[1];
  const L = Math.hypot(ux, uy) || 1;
  ux /= L; uy /= L;
  const nx = -uy, ny = ux;

  // 投影半宽：长边取 OBB，短边按面积守恒反推（不超过 OBB 短边 ×1.15 —— 原型同式）
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of poly) {
    const du = (p[0] - cx) * ux + (p[1] - cy) * uy;
    const dv = (p[0] - cx) * nx + (p[1] - cy) * ny;
    u0 = Math.min(u0, du); u1 = Math.max(u1, du);
    v0 = Math.min(v0, dv); v1 = Math.max(v1, dv);
  }
  const longHalf = Math.max(u1 - u0, v1 - v0) / 2;
  const shortHalf = Math.min(
    Math.max((area * shrink) / (4 * longHalf), 2.5),
    (Math.min(u1 - u0, v1 - v0) / 2) * 1.15,
  );
  const useU = (u1 - u0) >= (v1 - v0);
  let hU = useU ? longHalf : shortHalf;
  let hV = useU ? shortHalf : longHalf;

  // frame 约束（产品特有）：矩形角点超框时等比收小（保持矩形），收过头退回原多边形
  if (Array.isArray(opts.bounds) && opts.bounds.length === 4) {
    const [minX, minY, maxX, maxY] = opts.bounds;
    let s = 1;
    for (const su of [1, -1]) for (const sv of [1, -1]) {
      const dx = su * hU * ux + sv * hV * nx;
      const dy = su * hU * uy + sv * hV * ny;
      if (dx > 1e-9) s = Math.min(s, Math.max(0, maxX - cx) / dx);
      else if (dx < -1e-9) s = Math.min(s, Math.max(0, cx - minX) / -dx);
      if (dy > 1e-9) s = Math.min(s, Math.max(0, maxY - cy) / dy);
      else if (dy < -1e-9) s = Math.min(s, Math.max(0, cy - minY) / -dy);
    }
    if (s < 1) {
      if (s < 0.5) return poly.slice();
      hU *= s; hV *= s;
    }
  }
  const P = (du, dv) => [cx + du * ux + dv * nx, cy + du * uy + dv * ny];
  return [P(-hU, -hV), P(hU, -hV), P(hU, hV), P(-hU, hV)];
}

// ── 宗地切分（原型 parcelsOf）─────────────────────────────────────────

/** 原型 insetConvex：多边形每边向内缩 d（保留 (p-o)·n <= 0 侧） */
export function insetConvex(poly, cx, cy, d) {
  let out = poly.slice();
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const L = Math.hypot(nx, ny) || 1;
    nx /= L; ny /= L;
    if ((cx - a[0]) * nx + (cy - a[1]) * ny > 0) { nx = -nx; ny = -ny; } // n 朝外
    out = clipHalf(out, [a[0] - nx * d, a[1] - ny * d], [nx, ny]);
    if (out.length < 3) return [];
  }
  return out;
}

/** 原型 longestEdge：最长边下标与长度 */
export function longestEdge(poly) {
  let bi = 0, bl = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > bl) { bl = d; bi = i; }
  }
  return { i: bi, len: bl };
}

/** 原型 splitByLine：按过 o、法向 n 的直线把多边形切两半 */
export function splitByLine(poly, o, n) {
  return [clipHalf(poly, o, n), clipHalf(poly, o, [-n[0], -n[1]])];
}

/** 原型 bands：沿 ang 方向切成宽约 w 的条带（条带长边顺 ang），jitter(k) 让分界错落 */
export function bands(poly, ang, w, jitter) {
  const n = [-Math.sin(ang), Math.cos(ang)];
  let lo = Infinity, hi = -Infinity;
  for (const q of poly) { const t = q[0] * n[0] + q[1] * n[1]; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  const k = Math.max(1, Math.round((hi - lo) / w));
  const out = [];
  let rest = poly;
  for (let i = 1; i < k && rest.length >= 3; i++) {
    const t = lo + ((hi - lo) * i) / k + jitter(i) * w * 0.32;
    const [a, b] = splitByLine(rest, [n[0] * t, n[1] * t], n);
    if (a.length >= 3) out.push(a);
    rest = b;
  }
  if (rest.length >= 3) out.push(rest);
  return out;
}

/**
 * 一个街区切成宗地（移植原型 parcelsOf）。
 * @param {Array<[number,number]>} poly 街区多边形（矩形化后的）
 * @param {number} cx 街区块质心 y 向上坐标
 * @param {number} cy
 * @param {number} seed 宗地种子（1..997 量级，原型 `(wi % 997) + 1` 同口径）
 * @param {number} dens 0..1 疏密档（城心高 → 面宽小、内院多切一刀）
 * @param {number} [lotW] 面宽倍率（形态档；默认 1 = 正交里坊）
 * @returns {Array<{poly:Array<[number,number]>, court:boolean}>}
 */
export function parcelsOf(poly, cx, cy, seed, dens = 0.5, lotW = 1) {
  const core = insetConvex(poly, cx, cy, 2.4);
  if (core.length < 3 || polyArea(core) < 20) return [];
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of core) {
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  const w = x1 - x0, h = y1 - y0;
  // 进深：地块太窄时按窄边收，免得条带吃掉整块
  const depth = Math.max(6, Math.min(13, Math.min(w, h) * 0.36));
  const out = [];
  let rest = core;
  const edges = core.length;
  for (let e = 0; e < edges && rest.length >= 3; e++) {
    const a = core[e], b = core[(e + 1) % edges];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const L = Math.hypot(nx, ny) || 1;
    nx /= L; ny /= L;
    if ((cx - a[0]) * nx + (cy - a[1]) * ny > 0) { nx = -nx; ny = -ny; } // n 朝外
    const o = [a[0] - nx * depth, a[1] - ny * depth];
    const strip = clipHalf(rest, o, [-nx, -ny]); // 靠这条街的一条（进深 = depth）
    rest = clipHalf(rest, o, [nx, ny]);          // 剩下的内院
    if (strip.length < 3) continue;
    // 沿街切成小宗地（临街宽度 5~9m；城心收窄 0.72×、墙根放宽 1.32×）
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const lotWidth = (5.5 + ihash(seed, e, seed, 901) * 3.5) * (1.32 - 0.60 * dens) * lotW;
    const lots = bands(strip, ang + Math.PI / 2, lotWidth, (k) => (ihash(seed, k, seed + e, 902) - 0.5) * 0.7);
    for (const lot of lots) if (lot.length >= 3 && polyArea(lot) > 10) out.push({ poly: lot, court: false });
  }
  // 内院：对半切 1~2 次（后进/天井）；城心更愿意多切一刀
  if (rest.length >= 3 && polyArea(rest) > 45) {
    const nSplit = polyArea(rest) > (760 - 360 * dens) ? 2 : 1;
    let r = rest;
    for (let s = 0; s < nSplit && r.length >= 3; s++) {
      const le = longestEdge(r);
      const a = r[le.i], b = r[(le.i + 1) % r.length];
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const n = [-Math.sin(ang), Math.cos(ang)];
      const rc = r.reduce((acc, p) => [acc[0] + p[0] / r.length, acc[1] + p[1] / r.length], [0, 0]);
      const jit = (ihash(seed, s, seed, 903) - 0.5) * Math.min(6, le.len * 0.2);
      const [p1, p2] = splitByLine(r, [rc[0] + n[0] * jit, rc[1] + n[1] * jit], n);
      if (p1.length >= 3 && polyArea(p1) > 15) out.push({ poly: p1, court: true });
      r = p2;
    }
    if (r.length >= 3 && polyArea(r) > 15) out.push({ poly: r, court: true });
  }
  return out;
}

/** 宗地种子（原型 `wi = round(cx*3)*73856093 ^ round(cy*5)*19349663; (wi % 997)+1` 同式） */
export function parcelSeedOf(cx, cy) {
  const wi = ((Math.round(cx * 3) * 73856093) ^ (Math.round(cy * 5) * 19349663)) >>> 0;
  return (wi % 997) + 1;
}

/**
 * 街区疏密档（原型 `dens = clamp(1 - ring/0.95)`，城心 1 → 外缘 0）。
 * ring 按产品圆形城形归一：距中心 / (extent * 0.95)。
 */
export function blockDens(cx, cy, extent) {
  const E = Number.isFinite(extent) && extent > 0 ? extent : 300;
  const ring = Math.hypot(cx, cy) / (E * 0.95);
  return clamp(1 - ring / 0.95, 0, 1);
}

/**
 * 屋顶矩形（原型 lotRoofRect）：沿宗地最长边定向的最小外接矩形，四边各收 gap。
 * 返回 null 表示地块太窄画不下。
 */
export function lotRoofRect(lot, gap = 0.8) {
  if (!Array.isArray(lot) || lot.length < 3) return null;
  const le = longestEdge(lot);
  const a = lot[le.i], b = lot[(le.i + 1) % lot.length];
  let ux = b[0] - a[0], uy = b[1] - a[1];
  const L = Math.hypot(ux, uy) || 1;
  ux /= L; uy /= L;
  const nx = -uy, ny = ux;
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of lot) {
    const du = p[0] * ux + p[1] * uy, dv = p[0] * nx + p[1] * ny;
    if (du < u0) u0 = du; if (du > u1) u1 = du;
    if (dv < v0) v0 = dv; if (dv > v1) v1 = dv;
  }
  const su = u1 - u0, sv = v1 - v0;
  const gu = Math.min(gap, su * 0.30), gv = Math.min(gap, sv * 0.30);
  if (su - 2 * gu < 1.2 || sv - 2 * gv < 1.2) return null;
  const P = (du, dv) => [du * ux + dv * nx, du * uy + dv * ny];
  return [P(u0 + gu, v0 + gv), P(u1 - gu, v0 + gv), P(u1 - gu, v1 - gv), P(u0 + gu, v1 - gv)];
}

// ── 路廊/水系带：建空间索引 + 精确裁剪（P10 治本；2026-12-25 修“路仍穿房”）────────
// 原型做法：房子放下去之前把越出路廊的部分裁掉（clipHalf），裁没了就不画 —— 房子与路同源、不跨路。
// 口径同原型：corridor 半宽 = (描边宽 + 1) / 2（贴路缘；描边宽取 `case || w`，与渲染同源）。
//
// 2026-12-25 修（产品实测 2385/7351 栋屋顶被路中线穿过，裁后仍剩 259 栋）：
//   原型判定用「屋顶顶点是否落在路中线 half+2 内」当 nearHit —— 房子宽于 ~6m 时路从正中间穿过，
//   四个角都离路中线 > half+2 → 根本不进裁剪分支。这里换成真正的几何判据：
//   `segPolyDist(路中线, 屋顶) < half` 才算碰路廊；裁剪后用同一判据复核，仍碰廊的整栋不画。
//   所有等级（含巷）都适用同一判据，不再分 removable。

/** 点到线段距离（旧 segPolyDist 里的 pd 闭包提到模块级：每轮生成调上万次，不再每次建闭包） */
function pdPoint(p, s0, s1) {
  const dx = s1[0] - s0[0], dy = s1[1] - s0[1];
  const L2 = dx * dx + dy * dy;
  let t = L2 > 1e-12 ? ((p[0] - s0[0]) * dx + (p[1] - s0[1]) * dy) / L2 : 0;
  t = clamp(t, 0, 1);
  const ex = p[0] - (s0[0] + t * dx), ey = p[1] - (s0[1] + t * dy);
  return Math.sqrt(ex * ex + ey * ey);
}

/** 线段到凸多边形的最近距离（0 = 相交或端点落在多边形内） */
function segPolyDist(a, b, poly) {
  let best = Infinity;
  // 端点在多边形内（射线法）——2026-12-29 性能：不再建 [a,b] 数组 / pd / cross 闭包
  {
    let insideA = false, insideB = false;
    const n = poly.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const p = poly[i], r = poly[j];
      if ((p[1] > a[1]) !== (r[1] > a[1]) && (a[0] < ((r[0] - p[0]) * (a[1] - p[1])) / (r[1] - p[1]) + p[0])) insideA = !insideA;
      if ((p[1] > b[1]) !== (r[1] > b[1]) && (b[0] < ((r[0] - p[0]) * (b[1] - p[1])) / (r[1] - p[1]) + p[0])) insideB = !insideB;
    }
    if (insideA || insideB) return 0;
  }
  const ax = a[0], ay = a[1], bx = b[0], by = b[1];
  const abx = bx - ax, aby = by - ay;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const c = poly[i], d = poly[(i + 1) % n];
    const cx = c[0], cy = c[1], dx = d[0], dy = d[1];
    // 线段 ab 与多边形边 cd 相交 → 0（cross(p,q,r) = (q0-p0)(r1-p1) - (q1-p1)(r0-p0)，逐项同旧式）
    const d1 = abx * (cy - ay) - aby * (cx - ax);
    const d2 = abx * (dy - ay) - aby * (dx - ax);
    const cdx = dx - cx, cdy = dy - cy;
    const d3 = cdx * (ay - cy) - cdy * (ax - cx);
    const d4 = cdx * (by - cy) - cdy * (bx - cx);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
    const dd = Math.min(pdPoint(c, a, b), pdPoint(d, a, b), pdPoint(a, c, d), pdPoint(b, c, d));
    if (dd < best) best = dd;
  }
  return best;
}

/** 从线段表建 24m 网格空间索引（路廊与水系带共用） */
function indexCorridor(segs, cell = 24) {
  const grid = new Map();
  segs.forEach((sg, idx) => {
    const x0 = Math.floor((Math.min(sg.a[0], sg.b[0]) - sg.half - 2) / cell);
    const x1 = Math.floor((Math.max(sg.a[0], sg.b[0]) + sg.half + 2) / cell);
    const y0 = Math.floor((Math.min(sg.a[1], sg.b[1]) - sg.half - 2) / cell);
    const y1 = Math.floor((Math.max(sg.a[1], sg.b[1]) + sg.half + 2) / cell);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const k = gx * 100003 + gy;
      let arr = grid.get(k);
      if (!arr) grid.set(k, arr = []);
      arr.push(idx);
    }
  });
  return { segs, grid, cell };
}

/**
 * 从 cityDoc.roads 建路廊空间索引（CELL=24m 网格，原型 buildRoadCorridor:3402 同式）。
 * widths: {grade: 路面宽} 或 {grade: {w, case}}；后者取 `case || w`（原型 `R.case || R.w`），
 * 保证路廊半宽与渲染描边宽同源。
 */
export function buildRoofCorridor(roads, widths, cell = 24, pad = 1) {
  const segs = [];
  for (const r of Array.isArray(roads) ? roads : []) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const spec = widths && widths[r.grade];
    const w = typeof spec === 'object' && spec !== null
      ? (Number.isFinite(spec.case) && spec.case > 0 ? spec.case : (Number.isFinite(spec.w) ? spec.w : 1.15))
      : (Number.isFinite(spec) ? spec : 1.15);
    const half = (w + pad) / 2;
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 2) continue;
      segs.push({ a, b, half, removable: half >= 2 });
    }
  }
  return indexCorridor(segs, cell);
}

/**
 * 城市水系（河）的避让带索引：rivers 中心线 ±(河宽/2 + pad)。
 * 与路廊同构，街区/宗地/屋顶可用同一套 clipPolyOutOfCorridor 裁出水面。
 */
export function buildWaterCorridor(water, pad = 5, cell = 24) {
  const segs = [];
  for (const r of (water && Array.isArray(water.rivers) ? water.rivers : [])) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const w = Number.isFinite(r.w) && r.w > 0 ? r.w : 24;
    const half = w / 2 + pad;
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 2) continue;
      segs.push({ a, b, half, removable: true });
    }
  }
  return indexCorridor(segs, cell);
}

// 2026-12-29 性能：复用戳记数组代替每次 new Set（corridorOverlap 一轮生成要调上万次，Set 分配占 GC 大头）。
// 返回的是共享数组——调用方只能立即遍历，不要存起来跨调用用（现仅 corridorOverlap / clipPolyOutOfCorridor 即时遍历）。
let _cvStamp = null, _cvId = 0;
const _cvOut = [];
function corridorSegsNear(corridor, poly) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of poly) {
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  const n = corridor.segs.length;
  if (!_cvStamp || _cvStamp.length < n) _cvStamp = new Int32Array(n + 64);
  if (++_cvId > 2000000000) { _cvStamp.fill(0); _cvId = 1; }
  const out = _cvOut; out.length = 0;
  const stamp = _cvStamp, id = _cvId;
  const C = corridor.cell;
  for (let gx = Math.floor(x0 / C); gx <= Math.floor(x1 / C); gx++) {
    for (let gy = Math.floor(y0 / C); gy <= Math.floor(y1 / C); gy++) {
      const arr = corridor.grid.get(gx * 100003 + gy);
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const i = arr[k];
        if (stamp[i] !== id) { stamp[i] = id; out.push(i); }
      }
    }
  }
  return out;
}

/** 多边形压进廊道的最大深度（米）；0 = 完全在廊道外。测试/复核用同一把尺 */
export function corridorOverlap(poly, corridor) {
  if (!corridor || !Array.isArray(poly) || poly.length < 3 || !corridor.segs.length) return 0;
  let pen = 0;
  for (const i of corridorSegsNear(corridor, poly)) {
    const sg = corridor.segs[i];
    const d = segPolyDist(sg.a, sg.b, poly);
    if (sg.half - d > pen) pen = sg.half - d;
  }
  return pen;
}

/** 点是否落在廊道带内（街区质心落在河面上 → 整块不出） */
export function pointInCorridor(p, corridor) {
  if (!corridor || !corridor.segs.length) return false;
  const gx = Math.floor(p[0] / corridor.cell), gy = Math.floor(p[1] / corridor.cell);
  for (const i of corridor.grid.get(gx * 100003 + gy) || []) {
    const sg = corridor.segs[i];
    const dx = sg.b[0] - sg.a[0], dy = sg.b[1] - sg.a[1];
    const L2 = dx * dx + dy * dy;
    let t = L2 > 1e-12 ? ((p[0] - sg.a[0]) * dx + (p[1] - sg.a[1]) * dy) / L2 : 0;
    t = clamp(t, 0, 1);
    if (Math.hypot(p[0] - (sg.a[0] + t * dx), p[1] - (sg.a[1] + t * dy)) < sg.half) return true;
  }
  return false;
}

/**
 * 把凸多边形裁到廊道带外：每遍找压得最深的一段路/河，沿它的法线在「质心侧」退半宽；
 * 多段夹击仍裁不净（或整块压在廊道上）→ 返回 null（整块不画）。
 * 路廊裁屋顶与河岸裁街区共用这一份实现。
 */
export function clipPolyOutOfCorridor(poly, corridor, opts = {}) {
  if (!corridor || !Array.isArray(poly) || poly.length < 3) return poly;
  const eps = Number.isFinite(opts.eps) ? opts.eps : 0.03;
  const maxPass = Number.isFinite(opts.passes) ? opts.passes : 24;
  let out = poly;
  for (let pass = 0; pass < maxPass && out && out.length >= 3; pass++) {
    let worst = null;
    for (const i of corridorSegsNear(corridor, out)) {
      const sg = corridor.segs[i];
      const pen = sg.half - segPolyDist(sg.a, sg.b, out);
      if (pen > eps && (!worst || pen > worst.pen)) worst = { sg, pen };
    }
    if (!worst) break;
    const sg = worst.sg;
    const vx = sg.b[0] - sg.a[0], vy = sg.b[1] - sg.a[1], L = Math.hypot(vx, vy) || 1;
    const nx = -vy / L, ny = vx / L;
    let cx = 0, cy = 0;
    for (const q of out) { cx += q[0] / out.length; cy += q[1] / out.length; }
    const cs = (cx - sg.a[0]) * nx + (cy - sg.a[1]) * ny;
    const sgn = cs >= 0 ? 1 : -1;
    const next = clipHalf(
      out,
      [sg.a[0] + sgn * nx * sg.half, sg.a[1] + sgn * ny * sg.half],
      [-sgn * nx, -sgn * ny],
    );
    if (next.length < 3) return null;
    const unchanged = next.length === out.length
      && next.every((q, k) => Math.abs(q[0] - out[k][0]) < 1e-9 && Math.abs(q[1] - out[k][1]) < 1e-9);
    if (unchanged) break;
    out = next;
  }
  if (!out || out.length < 3) return null;
  if (corridorOverlap(out, corridor) > eps) return null;
  return out;
}

/**
 * 屋顶避路廊：裁到路廊带外；裁没了 / 裁后面积 < minArea → null（整栋不画）。
 * minArea 默认 8（米制/原型 px 同量纲时）；按比例缩放的文档树由调用方传 8·S²。
 */
export function clipRoofOfRoads(roof, corridor, minArea = 8) {
  if (!corridor || !roof || roof.length < 3) return roof;
  const out = clipPolyOutOfCorridor(roof, corridor);
  if (!out || out.length < 3 || polyArea(out) < minArea) return null;
  return out;
}
