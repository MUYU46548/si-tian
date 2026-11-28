// utils/provinceGen/cells.js — cells 底座（P1，2026-11-28）
//
// 结构参照 Azgaar Fantasy Map Generator 的 cells/graph 划分（点阵 → Delaunay → Voronoi →
// 邻接/边），**代码自写，未复制上游源码**。S2=C 已定「结构照抄、代码自写」；对应关系写在
// `docs/plan/FMG_CELL_20261128.md` 的「模块 ↔ 上游对应表」。
//
// 为什么要有这一层：
//   现在的省 = 栅格标签 → 轮廓 → **逐环 Chaikin**。逐环平滑让相邻省各切各的共边，
//   于是出现 1–2px 米色缝 / 楔形缝 / 格点台阶（用户 2026-11-26..28 反复报障）。
//   cells 方案里相邻两格共用的边是**同一对 Voronoi 顶点**，两边引用同一份坐标，天生零缝；
//   平滑放到"共边链"上做一次（P2），而不是每省各做各的。
//
// 输出全部是纯数据（无 DOM / Vue / store）：
//   points     Float64Array(count*2)   格心（世界坐标）
//   polys      Array<Float64Array>     每格多边形（x,y 交替，逆时针，已裁到图幅）
//   neighbors  Array<Int32Array>       邻接（按**裁切后的共享边**判定，升序）
//   edges      Int32Array              邻接对（a<b，每对一次）
//   segments   Float64Array            stride 6: x1,y1,x2,y2,a,b（a/b = -1 表示图幅边界）
//   area       Float64Array            多边形面积
//   centroid   Float64Array(count*2)   面积加权形心
//
// 口径：
//   · 点在抖动网格上（与 `utils/fmg/lattice.js#placePoints` 同一份放置规则，抖动/随机流一致）；
//   · 图幅外补一圈"幽灵点"，让每个真实格都成为 Delaunay 内点 → 多边形有界；
//   · 多边形顶点 = 三角形外心（Voronoi 顶点），再按图幅裁切；
//   · 所有坐标量化到 1e-3 世界单位：共边两侧**逐位相同**，渲染端不必再容差合并。

import Delaunator from 'delaunator';
import { placePoints } from '../fmg/lattice.js';

/** 坐标量化格边长（世界单位）。1e-3 远小于真实格距（≥4），又足以让共边逐位相同。 */
export const CELL_QUANTUM = 1e-3;

const quantize = (v) => Math.round(v / CELL_QUANTUM) * CELL_QUANTUM;

function circumcenter(ax, ay, bx, by, cx, cy) {
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (!Number.isFinite(d) || Math.abs(d) < 1e-12) {
    // 退化三角形（三点共线）：用重心兜底，保证每个三角形都有有限的外心
    return [(ax + bx + cx) / 3, (ay + by + cy) / 3];
  }
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  return [
    (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d,
    (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d,
  ];
}

/** 图幅外一圈幽灵点（不含重复角点）：只用来把真实格围成内点。 */
function ghostRing(width, height, spacing) {
  const x0 = -spacing;
  const x1 = width + spacing;
  const y0 = -spacing;
  const y1 = height + spacing;
  const nx = Math.max(2, Math.ceil((x1 - x0) / spacing));
  const ny = Math.max(2, Math.ceil((y1 - y0) / spacing));
  const out = [];
  for (let i = 0; i <= nx; i++) {
    const x = x0 + ((x1 - x0) * i) / nx;
    out.push([x, y0], [x, y1]);
  }
  for (let j = 1; j < ny; j++) {
    const y = y0 + ((y1 - y0) * j) / ny;
    out.push([x0, y], [x1, y]);
  }
  return out;
}

const cutX = (a, b, x) => {
  if (Math.abs(b[0] - a[0]) < 1e-12) return [x, a[1]];
  const t = (x - a[0]) / (b[0] - a[0]);
  return [x, a[1] + t * (b[1] - a[1])];
};
const cutY = (a, b, y) => {
  if (Math.abs(b[1] - a[1]) < 1e-12) return [a[0], y];
  const t = (y - a[1]) / (b[1] - a[1]);
  return [a[0] + t * (b[0] - a[0]), y];
};

/** 多边形裁到 [0,width]×[0,height]（Sutherland–Hodgman，四个半平面）。 */
function clipToBox(pts, width, height) {
  const planes = [
    { inside: (p) => p[0] >= 0, cut: (a, b) => cutX(a, b, 0) },
    { inside: (p) => p[0] <= width, cut: (a, b) => cutX(a, b, width) },
    { inside: (p) => p[1] >= 0, cut: (a, b) => cutY(a, b, 0) },
    { inside: (p) => p[1] <= height, cut: (a, b) => cutY(a, b, height) },
  ];
  let cur = pts;
  for (const pl of planes) {
    if (!cur.length) return [];
    const out = [];
    for (let i = 0; i < cur.length; i++) {
      const p = cur[i];
      const prev = cur[(i + cur.length - 1) % cur.length];
      const pIn = pl.inside(p);
      const prevIn = pl.inside(prev);
      if (pIn) {
        if (!prevIn) out.push(pl.cut(prev, p));
        out.push(p);
      } else if (prevIn) {
        out.push(pl.cut(prev, p));
      }
    }
    cur = out;
  }
  return cur;
}

/** 用量化 + 去重后的点列算有向面积（鞋带）。 */
function signedArea(flat) {
  let s = 0;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    s += flat[j * 2] * flat[i * 2 + 1] - flat[i * 2] * flat[j * 2 + 1];
  }
  return s / 2;
}

/** 面积加权形心；退化（面积≈0）时回落顶点均值。 */
function centroidOf(flat, area) {
  if (!(Math.abs(area) > 1e-9)) {
    let sx = 0;
    let sy = 0;
    const n = flat.length / 2;
    for (let i = 0; i < n; i++) {
      sx += flat[i * 2];
      sy += flat[i * 2 + 1];
    }
    return n ? [sx / n, sy / n] : [0, 0];
  }
  let cx = 0;
  let cy = 0;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const cross = flat[j * 2] * flat[i * 2 + 1] - flat[i * 2] * flat[j * 2 + 1];
    cx += (flat[j * 2] + flat[i * 2]) * cross;
    cy += (flat[j * 2 + 1] + flat[i * 2 + 1]) * cross;
  }
  const f = 1 / (6 * area);
  return [cx * f, cy * f];
}

/**
 * 建 cells 底座。
 *
 * @param {object} o
 * @param {number} o.width  图幅宽（世界单位）
 * @param {number} o.height 图幅高
 * @param {number} o.spacing 格距（点阵间距；实际格数 ≈ width*height/spacing²）
 * @param {number} [o.jitter=0.9] 抖动（0..0.9，与 `placePoints` 同口径）
 * @param {{next:()=>number}} o.rng 显式随机流（`fmg/rng.createFmgRandom` 的产物）
 * @returns {{width:number,height:number,spacing:number,cellsX:number,cellsY:number,
 *   count:number,points:Float64Array,polys:Array<Float64Array>,neighbors:Array<Int32Array>,
 *   area:Float64Array,centroid:Float64Array,stats:object}}
 */
export function buildCells({ width, height, spacing, jitter = 0.9, rng } = {}) {
  const w = Number(width) > 0 ? Number(width) : 1600;
  const h = Number(height) > 0 ? Number(height) : 1000;
  const sp = Number(spacing) > 0 ? Number(spacing) : 16;
  if (!rng || typeof rng.next !== 'function') throw new Error('buildCells: 需要显式 rng');

  const lattice = placePoints({ width: w, height: h, spacing: sp, jitter }, rng);
  const { cellsX, cellsY, points: rawPoints } = lattice;
  const count = cellsX * cellsY;
  if (count < 3) throw new Error(`buildCells: 格数太少（${count}），网格参数不对`);

  // 点阵去重兜底：抖动后若两点重合（float 截断），Delaunator 会静默丢点 → 缺格。
  const seen = new Set();
  const pts = [];
  for (let i = 0; i < count; i++) {
    let [x, y] = rawPoints[i];
    let guard = 0;
    let key = `${x}|${y}`;
    while (seen.has(key) && guard++ < 8) {
      x += 0.013;
      y += 0.011;
      key = `${x}|${y}`;
    }
    seen.add(key);
    pts.push([x, y]);
  }
  const ghosts = ghostRing(w, h, sp);
  const all = pts.concat(ghosts);

  const del = Delaunator.from(all);
  const { triangles, halfedges } = del;
  const triCount = triangles.length / 3;

  // ── 1. Voronoi 顶点 = 三角形外心 ────────────────────────────────────────
  const vert = new Float64Array(triCount * 2);
  const px = (i) => all[i][0];
  const py = (i) => all[i][1];
  for (let t = 0; t < triCount; t++) {
    const a = triangles[t * 3];
    const b = triangles[t * 3 + 1];
    const c = triangles[t * 3 + 2];
    const [cx, cy] = circumcenter(px(a), py(a), px(b), py(b), px(c), py(c));
    vert[t * 2] = cx;
    vert[t * 2 + 1] = cy;
  }

  // ── 2. 每个点的一条出边（用来绕点走一圈）───────────────────────────────
  const startHalf = new Int32Array(all.length).fill(-1);
  for (let e = 0; e < triangles.length; e++) {
    const v = triangles[e];
    if (startHalf[v] === -1) startHalf[v] = e;
  }

  // ── 3. 绕点取外心 → 多边形 → 裁到图幅 ─────────────────────────────────
  const polys = new Array(count);
  const area = new Float64Array(count);
  const centroid = new Float64Array(count * 2);
  for (let i = 0; i < count; i++) {
    const start = startHalf[i];
    const ring = [];
    if (start !== -1) {
      let e = start;
      let guard = 0;
      while (guard++ < 4096) {
        const t = (e / 3) | 0;
        ring.push(t);
        const k = e - t * 3;
        const opp = halfedges[t * 3 + ((k + 2) % 3)];
        if (opp === -1) break;              // 幽灵点以外才会出现；真实点是内点，正常不会到
        if (triangles[opp] !== i) break;    // 拓扑异常：宁可少一角，也不死循环
        e = opp;
        if (e === start) break;
      }
    }
    const raw = [];
    for (const t of ring) raw.push([vert[t * 2], vert[t * 2 + 1]]);
    const clipped = clipToBox(raw, w, h);

    // 量化 + 去重（共边逐位相同的前提）
    const flat = [];
    let lastX = NaN;
    let lastY = NaN;
    for (const [x0, y0] of clipped) {
      const x = quantize(Math.max(0, Math.min(w, x0)));
      const y = quantize(Math.max(0, Math.min(h, y0)));
      if (x === lastX && y === lastY) continue;
      flat.push(x, y);
      lastX = x;
      lastY = y;
    }
    if (flat.length >= 4) {
      // 首尾重复点去掉
      const n = flat.length / 2;
      if (flat[0] === flat[(n - 1) * 2] && flat[1] === flat[(n - 1) * 2 + 1]) flat.length = (n - 1) * 2;
    }
    if (flat.length < 6) {
      // 兜底：退化格用 0 面积 + 格心形心，保证下标阵列长度与 count 一致
      polys[i] = new Float64Array(0);
      area[i] = 0;
      centroid[i * 2] = pts[i][0];
      centroid[i * 2 + 1] = pts[i][1];
      continue;
    }
    let s = signedArea(flat);
    if (s < 0) {
      // 统一成逆时针（正面积）
      const rev = [];
      for (let k = flat.length - 2; k >= 0; k -= 2) rev.push(flat[k], flat[k + 1]);
      flat.length = 0;
      flat.push(...rev);
      s = -s;
    }
    const poly = Float64Array.from(flat);
    polys[i] = poly;
    area[i] = s;
    const [cx, cy] = centroidOf(poly, s);
    centroid[i * 2] = quantize(Number.isFinite(cx) ? cx : pts[i][0]);
    centroid[i * 2 + 1] = quantize(Number.isFinite(cy) ? cy : pts[i][1]);
  }

  // ── 4. 邻接 + 共边：按**裁切后**的共享边判定 ────────────────────────────
  // 为什么不用 Delaunay 边直接当邻接：贴边两格的外心连线可能整段落在图幅外（三角退化时
  // 外心会跑很远），裁切后它们在图上并不相邻 —— Delaunay 说相邻、眼睛看不相邻。
  // 用共享边判定，邻接就与"图上真的贴着"一致；顺带拿到每段共边的端点，
  // P2 的共边链直接用这一份（两侧引用同一份坐标 = 零缝）。
  const first = new Map();          // 段键 → { cell, x1, y1, x2, y2 }（cell=-1 = 已被配对消费）
  const seg = [];                   // stride 6: x1,y1,x2,y2,a,b（a/b = -1 表示图幅边界）
  let nonManifold = 0;
  const segKeyOf = (x1, y1, x2, y2) => {
    const k1 = `${x1},${y1}`;
    const k2 = `${x2},${y2}`;
    return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
  };
  for (let i = 0; i < count; i++) {
    const poly = polys[i];
    const n = poly.length / 2;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const x1 = poly[k * 2];
      const y1 = poly[k * 2 + 1];
      const x2 = poly[j * 2];
      const y2 = poly[j * 2 + 1];
      if (x1 === x2 && y1 === y2) continue;
      const key = segKeyOf(x1, y1, x2, y2);
      const f = first.get(key);
      if (!f) {
        first.set(key, { cell: i, x1, y1, x2, y2 });
      } else if (f.cell === i) {
        // 同一格重复的同一条段（量化把相邻两段并成一段）：忽略，别算成非流形
      } else if (f.cell >= 0) {
        seg.push(f.x1, f.y1, f.x2, f.y2, f.cell, i);
        f.cell = -1;
      } else {
        nonManifold++;              // 第三格也声称有这条段：量化冲突，记账
      }
    }
  }
  let boundaryCount = 0;
  for (const f of first.values()) if (f.cell >= 0) boundaryCount++;
  const segments = Float64Array.from(seg);

  // 邻接只取"两条真实格之间的段"
  const nbrSet = Array.from({ length: count }, () => new Set());
  for (let s = 0; s < segments.length; s += 6) {
    const a = segments[s + 4];
    const b = segments[s + 5];
    if (a < 0 || b < 0 || a === b) continue;
    nbrSet[a].add(b);
    nbrSet[b].add(a);
  }
  const neighbors = new Array(count);
  const edges = [];
  for (let i = 0; i < count; i++) {
    const uniq = Array.from(nbrSet[i]).sort((x, y) => x - y);
    neighbors[i] = Int32Array.from(uniq);
    for (const j of uniq) if (i < j) edges.push(i, j);
  }

  // ── 5. 统计（判据与排障用）────────────────────────────────────────────
  let sumArea = 0;
  let minArea = Infinity;
  let maxArea = 0;
  let degSum = 0;
  let degMin = Infinity;
  let degMax = 0;
  let degenerate = 0;
  const sortedAreas = [];
  for (let i = 0; i < count; i++) {
    const a = area[i];
    sumArea += a;
    if (a > 0) sortedAreas.push(a);
    if (a < minArea) minArea = a;
    if (a > maxArea) maxArea = a;
    if (!(a > 0)) degenerate++;
    const d = neighbors[i].length;
    degSum += d;
    if (d < degMin) degMin = d;
    if (d > degMax) degMax = d;
  }
  sortedAreas.sort((x, y) => x - y);
  const medianArea = sortedAreas.length ? sortedAreas[(sortedAreas.length / 2) | 0] : 0;

  const points = new Float64Array(count * 2);
  for (let i = 0; i < count; i++) {
    points[i * 2] = pts[i][0];
    points[i * 2 + 1] = pts[i][1];
  }

  return {
    width: w,
    height: h,
    spacing: sp,
    cellsX,
    cellsY,
    count,
    points,
    polys,
    neighbors,
    area,
    centroid,
    edges: Int32Array.from(edges),
    segments,
    stats: {
      sumArea,
      boxArea: w * h,
      areaError: Math.abs(sumArea - w * h) / Math.max(1e-9, w * h),
      minArea: Number.isFinite(minArea) ? minArea : 0,
      maxArea,
      medianArea,
      meanDegree: count ? degSum / count : 0,
      degreeMin: Number.isFinite(degMin) ? degMin : 0,
      degreeMax: degMax,
      degenerate,
      interiorSegments: segments.length / 6,
      boundarySegments: boundaryCount,
      nonManifold,
    },
  };
}

/** 取第 i 格的多边形点列（`[{x,y}]`，逆时针）。渲染/导出用。 */
export function cellPolygon(cells, i) {
  const poly = cells && cells.polys ? cells.polys[i] : null;
  if (!poly || !poly.length) return [];
  const out = new Array(poly.length / 2);
  for (let k = 0; k < out.length; k++) out[k] = { x: poly[k * 2], y: poly[k * 2 + 1] };
  return out;
}

/** 世界坐标 → 最近的格（网格槽位近似，O(1)；精确落格用 `cellAt` 的邻域搜索）。 */
export function cellSlotAt(cells, x, y) {
  const col = Math.max(0, Math.min(cells.cellsX - 1, Math.floor(x / cells.spacing)));
  const row = Math.max(0, Math.min(cells.cellsY - 1, Math.floor(y / cells.spacing)));
  return row * cells.cellsX + col;
}
