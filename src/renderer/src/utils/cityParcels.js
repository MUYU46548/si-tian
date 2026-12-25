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
 * 2026-12-25 补：路廊裁屋顶（原型 `buildRoadCorridor` + `clipRoofOfRoads`）—— 屋顶放下去前先裁掉越出路廊的部分。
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

// ── 路廊裁屋顶（原型 buildRoadCorridor + clipRoofOfRoads；P10 治本）────────
// 原型做法：房子放下去之前把越出路廊的部分裁掉（clipHalf），裁没了就不画 —— 房子与路同源、不跨路。
// 口径同原型：corridor 半宽 = (路面宽 + 1) / 2（贴路缘）；removeOnCross = 主级路（canCutRemove）真穿过就整栋不画，
// 细巷只裁不剔（1px 细线穿过房子视觉上就是贴巷，不值得整栋删）。

/** 从 cityDoc.roads 建路廊空间索引（CELL=24m 网格）。widths: {grade: 路面宽}；可裁路径：grade !== 'lane' */
export function buildRoofCorridor(roads, widths, cell = 24) {
  const segs = [];
  for (const r of Array.isArray(roads) ? roads : []) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const w = widths && Number.isFinite(widths[r.grade]) ? widths[r.grade] : 2.2;
    const half = (w + 1) / 2;
    const removable = r.grade !== 'lane';
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 2) continue;
      segs.push({ a, b, half, removable });
    }
  }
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

function nearSegs(corridor, poly) {
  const set = new Set();
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of poly) {
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  const C = corridor.cell;
  for (let gx = Math.floor(x0 / C); gx <= Math.floor(x1 / C); gx++) {
    for (let gy = Math.floor(y0 / C); gy <= Math.floor(y1 / C); gy++) {
      for (const i of corridor.grid.get(gx * 100003 + gy) || []) set.add(i);
    }
  }
  return set;
}

/**
 * 抄 clearOf：多路一遍遍裁屋顶，直到不碰路廊；返回 null = 整栋被路吃掉，不画。
 * @param {Array<[number,number]>} roof
 * @param {{segs:Array, grid:Map, cell:number}} corridor buildRoofCorridor 的结果
 */
export function clipRoofOfRoads(roof, corridor) {
  if (!corridor || !roof || roof.length < 3) return roof;
  let out = roof;
  for (let pass = 0; pass < 8 && out && out.length >= 3; pass++) {
    let changed = false;
    for (const i of nearSegs(corridor, out)) {
      const sg = corridor.segs[i];
      const vx = sg.b[0] - sg.a[0], vy = sg.b[1] - sg.a[1], L = Math.hypot(vx, vy) || 1;
      const nx = -vy / L, ny = vx / L;
      // 这段路是否真穿过当前屋顶（两侧都有顶点）；单角贴路是正常临街，不裁
      let pos = 0, neg = 0, nearHit = 0;
      for (const q of out) {
        const side = (q[0] - sg.a[0]) * nx + (q[1] - sg.a[1]) * ny;
        if (side > 0) pos++; else if (side < 0) neg++;
        const t = Math.max(0, Math.min(1, ((q[0] - sg.a[0]) * vx + (q[1] - sg.a[1]) * vy) / (L * L)));
        if (Math.hypot(q[0] - sg.a[0] - t * vx, q[1] - sg.a[1] - t * vy) < sg.half + 2) nearHit++;
      }
      if (pos >= 1 && neg >= 1 && pos + neg >= 4 && nearHit) {
        // 裁掉越界那半，保留质心侧主体；边界点放在路半宽外，保留侧整体退让出路廊
        let cx = 0, cy = 0;
        for (const q of out) { cx += q[0] / out.length; cy += q[1] / out.length; }
        const cs = (cx - sg.a[0]) * nx + (cy - sg.a[1]) * ny;
        const keepN = cs >= 0 ? [-nx, -ny] : [nx, ny];
        const keepO = cs >= 0
          ? [sg.a[0] + nx * (sg.half + 0.5), sg.a[1] + ny * (sg.half + 0.5)]
          : [sg.a[0] - nx * (sg.half + 0.5), sg.a[1] - ny * (sg.half + 0.5)];
        const clipped = clipHalf(out, keepO, keepN);
        // 产品修（原型只比顶点数）：矩形被裁掉一侧后仍是 4 点，长度不变但坐标变了 → 必须比坐标
        if (clipped.length >= 3 && !(clipped.length === out.length
          && clipped.every((q, k) => Math.abs(q[0] - out[k][0]) < 1e-9 && Math.abs(q[1] - out[k][1]) < 1e-9))) { out = clipped; changed = true; }
      }
    }
    if (!changed) break;
  }
  // 裁后仍被主级路穿过 → 整栋不画；细巷（lane）只裁不剔
  for (const i of nearSegs(corridor, out)) {
    const sg = corridor.segs[i];
    if (!sg.removable) continue;
    const vx = sg.b[0] - sg.a[0], vy = sg.b[1] - sg.a[1], L = Math.hypot(vx, vy) || 1;
    const nx = -vy / L, ny = vx / L;
    let pos = 0, neg = 0, hit = 0;
    for (const q of out) {
      const side = (q[0] - sg.a[0]) * nx + (q[1] - sg.a[1]) * ny;
      if (side > 0) pos++; else if (side < 0) neg++;
      const t = Math.max(0, Math.min(1, ((q[0] - sg.a[0]) * vx + (q[1] - sg.a[1]) * vy) / (L * L)));
      if (Math.hypot(q[0] - sg.a[0] - t * vx, q[1] - sg.a[1] - t * vy) < sg.half + 2) hit++;
    }
    if (pos >= 2 && neg >= 2 && hit) return null;
  }
  if (!out || out.length < 3 || polyArea(out) < 8) return null;
  return out;
}
