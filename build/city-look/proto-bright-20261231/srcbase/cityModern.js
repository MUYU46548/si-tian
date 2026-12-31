/**
 * cityModern.js —— 现代城生成器（2026-12-30 重写：移植 build/fictional-sample/gen_city.py）
 *
 * 来源：已签收问卷《1230-现代城重做下一步-路线与基线-3问》(S1=A S3=B)、《1230-现代城样张三选一-风格基线-1问》(B=Bright)、
 *       《1230-虚构Bright样张-验收与下一步-1问》(B=打磨一轮再接入)。样张 v7 的生成器（gen_city.py，1270 行）
 *       整段移植为 JS，产品侧由 MapLibre + modernBrightStyle.json 出图（cityModernMap.js）。
 *
 * 生成结构（与 gen_city.py 同构）：
 *   局部米制 (u,v) 网格 → 轻旋转 + 缓弯贴到文档米 → 主/次/支路网（内部支路把超街坊切成 ~80–120m 街坊）
 *   → 斜向干道走廊真实裁切街坊（斜边沿街排楼，不是把路画在楼上）
 *   → 专属超街坊（公园+湖 / 政务文化 / 商业综合体+塔楼 / 大学 / 医院 / 产业园 / 公园2 / 车站 / 体育场 / 电视塔）
 *   → 普通街坊按用地排楼（围合小区 / 老城厢里弄 / 沿街商业 / 办公 / 厂房 / 小公园 + 补空隙小体量）
 *   → 城南弯曲河道 + 两岸滨河绿带（过河路段自动标桥）
 *   → POI（OpenMapTiles 语义 class + rank，MapLibre Bright 的 poi 层直接用）+ 片区名 place 标签
 *
 * 输出仍为 cityDoc 同构 layers（water/roads/blocks/parcels/landmarks/pois/labels/walls/bridges/districts/street），
 * 同 seed + 同参数逐字节一致；纯虚构，不含任何真实 OSM 数据。
 */
import { parcelSeedInt } from './cityParcels.js';
import { POI_KIND_COLOR } from './cityPlaces.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const TAU = Math.PI * 2;
const round2 = (v) => Math.round(v * 100) / 100;
const r2 = (p) => [round2(p[0]), round2(p[1])];

export const MODERN_ERA = { key: 'modern', name: '现代城' };
/** 现代城道路宽度（m，文档口径；MapLibre 样式里另有按 class 的像素宽） */
export const MODERN_ROAD_W = { arterial: 17.6, main: 13.2, lane: 9.2, river: 4.4, outer: 6, highway: 20 };

// ── 确定性 PRNG（mulberry32；同 seed 逐字节一致）──
function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fnvId(prefix, nums) {
  let h = 2166136261 >>> 0;
  for (const v of nums) {
    h ^= (Math.round(Number(v) * 10) | 0) >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0;
    h ^= h >>> 15;
  }
  return `${prefix}-${(h >>> 0).toString(36)}`;
}

// ── 平面几何助手（局部坐标）──
function sarea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s * 0.5;
}
const polyArea = (pts) => (pts && pts.length >= 3 ? Math.abs(sarea(pts)) : 0);
const ccw = (pts) => (sarea(pts) < 0 ? pts.slice().reverse() : pts);
function aabb(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return [x0, y0, x1, y1];
}
const overlap = (a, b, m = 0.3) => !(a[2] + m <= b[0] || b[2] + m <= a[0] || a[3] + m <= b[1] || b[3] + m <= a[1]);
function distPtSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy || 1e-9;
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2, 0, 1);
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}
function polyCentroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}
function clipHalfPlane(poly, origin, normal) {
  const out = [];
  const n = poly.length;
  if (!n) return out;
  const sp0 = (p) => (p[0] - origin[0]) * normal[0] + (p[1] - origin[1]) * normal[1];
  for (let i = 0; i < n; i++) {
    const P = poly[i], Q = poly[(i + 1) % n];
    const sp = sp0(P), sq = sp0(Q);
    if (sp >= -1e-7) out.push(P);
    if ((sp > 1e-7 && sq < -1e-7) || (sp < -1e-7 && sq > 1e-7)) {
      const t = sp / (sp - sq);
      out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]);
    }
  }
  return out;
}
function clipRectPoly(poly, F) {
  let p = poly;
  p = clipHalfPlane(p, [-F, 0], [1, 0]);
  p = clipHalfPlane(p, [F, 0], [-1, 0]);
  p = clipHalfPlane(p, [0, -F], [0, 1]);
  p = clipHalfPlane(p, [0, F], [0, -1]);
  return p;
}
function insetPoly(polyCCW, d) {
  const bb = aabb(polyCCW); const pad = 30;
  let out = [[bb[0] - pad, bb[1] - pad], [bb[2] + pad, bb[1] - pad], [bb[2] + pad, bb[3] + pad], [bb[0] - pad, bb[3] + pad]];
  for (let i = 0; i < polyCCW.length; i++) {
    const a = polyCCW[i], b = polyCCW[(i + 1) % polyCCW.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const nx = -dy / L, ny = dx / L;
    out = clipHalfPlane(out, [a[0] + nx * d, a[1] + ny * d], [nx, ny]);
    if (out.length < 3) return null;
  }
  if (polyArea(out) <= 8) return null;
  return ccw(out);
}
function edgeDistPoly(polyCCW, x, y) {
  let best = 1e9;
  for (let i = 0; i < polyCCW.length; i++) {
    const a = polyCCW[i], b = polyCCW[(i + 1) % polyCCW.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const d = (dx * (y - a[1]) - dy * (x - a[0])) / L;
    if (d < best) best = d;
  }
  return best;
}
function clipCorridor(poly, origin, normal, hw) {
  const n = normal;
  const p1 = clipHalfPlane(poly, [origin[0] + n[0] * hw, origin[1] + n[1] * hw], n);
  const p2 = clipHalfPlane(poly, [origin[0] - n[0] * hw, origin[1] - n[1] * hw], [-n[0], -n[1]]);
  return [p1, p2].filter((p) => p.length >= 3 && polyArea(p) > 1);
}
function densify(pts, step = 12.0) {
  const out = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.floor(L / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * (k / n), a[1] + (b[1] - a[1]) * (k / n)]);
  }
  return out;
}

// ── 建筑轮廓库（局部坐标，中心 0,0；全部正交/C 形/切角/十字）──
function shRect(W, D) { return ccw([[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2]]); }

function shH(W, D) {
  const wl = W * rnd(0.26, 0.34), wr = W * rnd(0.26, 0.34), dm = D * rnd(0.54, 0.68);
  return ccw([[-W / 2, -D / 2], [-W / 2 + wl, -D / 2], [-W / 2 + wl, -dm / 2], [W / 2 - wr, -dm / 2], [W / 2 - wr, -D / 2], [W / 2, -D / 2],
    [W / 2, D / 2], [W / 2 - wr, D / 2], [W / 2 - wr, dm / 2], [-W / 2 + wl, dm / 2], [-W / 2 + wl, D / 2], [-W / 2, D / 2]]);
}
function shNotch(W, D) {
  const nw = W * rnd(0.22, 0.38), nd = D * rnd(0.20, 0.34);
  return ccw([[-W / 2, -D / 2], [-nw / 2, -D / 2], [-nw / 2, -D / 2 + nd], [nw / 2, -D / 2 + nd], [nw / 2, -D / 2], [W / 2, -D / 2],
    [W / 2, D / 2], [-W / 2, D / 2]]);
}
function shU(W, D) {
  const ww = W * rnd(0.18, 0.28), db = D * rnd(0.28, 0.40);
  return ccw([[-W / 2, -D / 2], [-W / 2 + ww, -D / 2], [-W / 2 + ww, D / 2 - db], [W / 2 - ww, D / 2 - db], [W / 2 - ww, -D / 2], [W / 2, -D / 2],
    [W / 2, D / 2], [-W / 2, D / 2]]);
}
function shL(W, D) {
  const ww = W * rnd(0.28, 0.42), dd = D * rnd(0.28, 0.42);
  return ccw([[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, -D / 2 + dd], [-W / 2 + ww, -D / 2 + dd], [-W / 2 + ww, D / 2], [-W / 2, D / 2]]);
}
function shT(W, D) {
  const ww = W * rnd(0.26, 0.38), db = D * rnd(0.30, 0.42);
  return ccw([[-W / 2, D / 2], [-ww / 2, D / 2], [-ww / 2, -D / 2], [ww / 2, -D / 2], [ww / 2, D / 2], [W / 2, D / 2],
    [W / 2, D / 2 - db], [-W / 2, D / 2 - db]]);
}
function shChamfer(W, D) {
  const c = Math.min(W, D) * rnd(0.14, 0.24);
  return ccw([[-W / 2 + c, -D / 2], [W / 2 - c, -D / 2], [W / 2, -D / 2 + c], [W / 2, D / 2 - c], [W / 2 - c, D / 2], [-W / 2 + c, D / 2], [-W / 2, D / 2 - c], [-W / 2, -D / 2 + c]]);
}
function shCross(W, D) {
  const ww = W * rnd(0.34, 0.46), dd = D * rnd(0.34, 0.46);
  return ccw([[-ww / 2, -D / 2], [ww / 2, -D / 2], [ww / 2, -dd / 2], [W / 2, -dd / 2], [W / 2, dd / 2], [ww / 2, dd / 2],
    [ww / 2, D / 2], [-ww / 2, D / 2], [-ww / 2, dd / 2], [-W / 2, dd / 2], [-W / 2, -dd / 2], [-ww / 2, -dd / 2]]);
}
function shEllipse(rx, ry, n = 18, jitter = 0.0) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const th = (TAU * k) / n;
    const j = 1 + (jitter ? rnd(-jitter, jitter) : 0);
    pts.push([Math.cos(th) * rx * j, Math.sin(th) * ry * j]);
  }
  return ccw(pts);
}
function shBlob(cx, cy, rx, ry, n = 18, jit = 0.18) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const th = (TAU * k) / n;
    const f = 1 + jit * (0.7 * Math.sin(3 * th + rnd(0, TAU)) + 0.5 * Math.sin(5 * th + rnd(0, TAU))) + rnd(-0.06, 0.06);
    pts.push([cx + Math.cos(th) * rx * f, cy + Math.sin(th) * ry * f]);
  }
  return ccw(pts);
}
function place(shape, cu, cv, rot = 0) {
  if (rot) return shape.map(([x, y]) => [cu - y, cv + x]);
  return shape.map(([x, y]) => [cu + x, cv + y]);
}
function rotPts(pts, deg) {
  const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return pts.map(([x, y]) => [x * ca - y * sa, x * sa + y * ca]);
}
function placeRot(shape, cu, cv, ang) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  return shape.map(([x, y]) => [cu + x * ca - y * sa, cv + x * sa + y * ca]);
}
function shapeAny(W, D, kind) {
  if (kind === 'H') return shH(W, D);
  if (kind === 'notch') return shNotch(W, D);
  if (kind === 'U') return shU(W, D);
  if (kind === 'L') return shL(W, D);
  if (kind === 'T') return shT(W, D);
  if (kind === 'chamfer') return shChamfer(W, D);
  if (kind === 'cross') return shCross(W, D);
  const r = rnd();
  if (r < 0.34) return shH(W, D);
  if (r < 0.55) return shNotch(W, D);
  if (r < 0.72) return shL(W, D);
  if (r < 0.82) return shT(W, D);
  if (r < 0.90) return shU(W, D);
  return shH(W, D);
}

// ── 生成上下文（单次 generateModernCity 内有效；同步执行，无并发）──
let C = null;
function rnd(a = 0, b = 1) { return a + R() * (b - a); }
function ri(a, b) { return Math.floor(rnd(a, b + 1)); }
function choice(arr) { return arr[Math.min(arr.length - 1, Math.floor(R() * arr.length))]; }
function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
let R = null;

const CLS_GRADE = { primary: 'arterial', secondary: 'main', tertiary: 'main', minor: 'lane', service: 'lane', path: 'lane' };
const CLS_W = { primary: 17.6, secondary: 13.6, tertiary: 12.8, minor: 9.2, service: 5.4, path: 5.0 };
const ROAD_HALF = { primary: 8.8, secondary: 6.8, tertiary: 6.4, minor: 4.6, service: 2.6, path: 1.2 };

function toDoc(u, v) {
  const x = u * C.ct - v * C.st;
  const y = u * C.st + v * C.ct;
  const F = C.F;
  const x2 = x + F * 0.085 * Math.sin(y / (F * 1.43) + 0.7 + C.wph) + F * 0.026 * Math.sin((x + y) / (F * 0.87) + 0.4);
  const y2 = y + F * 0.075 * Math.sin(x / (F * 1.52) + 2.0 + C.wph * 0.5) + F * 0.024 * Math.cos((x - y) / (F * 1.0) + 0.9);
  return [x2, y2];
}
function mapPolyLocal(polyLocal, maxLen = 16) {
  const sub = [];
  for (let i = 0; i < polyLocal.length; i++) {
    const a = polyLocal[i], b = polyLocal[(i + 1) % polyLocal.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.ceil(L / maxLen));
    for (let j = 0; j < k; j++) sub.push([a[0] + (b[0] - a[0]) * (j / k), a[1] + (b[1] - a[1]) * (j / k)]);
  }
  return sub.map(([u, v]) => r2(toDoc(u, v)));
}
function riverVc(u) { return C.riverV + 12 * Math.sin(u / (C.F * 1.15) + C.riverPhase); }
function inRiverLocal(u, v, pad = 0) { return Math.abs(v - riverVc(u)) < C.canalHalf + pad; }
function inCanalBand(u, v, pad = 0) { return Math.abs(v - C.riverV) < C.bandHalf + pad; }

function rectPoly(rect) {
  const [u0, v0, u1, v1] = rect;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
}

// ── 记账：街坊 / 宗地 / 道路 / 树丛绿地 / 湖 / POI ──
function makeBlock(polyLocal, opts = {}) {
  let poly = mapPolyLocal(polyLocal, 16);
  if (!poly || poly.length < 3) return null;
  if (!opts.noClip) poly = clipRectPoly(poly, C.F).map(r2);
  if (!poly || poly.length < 3) return null;
  if (sarea(poly) < 0) poly.reverse();
  const area = polyArea(poly);
  if (area < (opts.minArea || 24)) return null;
  const center = r2(polyCentroid(poly));
  const id = C.uniq(fnvId(opts.prefix || 'ward', [center[0], center[1], C.blockSeq++]));
  const cover = opts.cover || 'built';
  const b = {
    id, poly, center, area: Math.round(area),
    tone: Math.abs(Math.round(center[0] * 3 + center[1] * 7)) % 3,
    cover,
    modern: true,
    use: opts.use || (cover === 'built' ? 'res' : 'garden'),
    landuse: opts.landuse || (cover === 'built' ? 'res' : 'park'),
    ...(opts.mapLanduse ? { mapLanduse: opts.mapLanduse } : {}),
    ...(opts.coverClass ? { coverClass: opts.coverClass } : {}),
    ...(opts.site ? { site: opts.site } : {}),
  };
  C.blocks.push(b);
  return b;
}
function addBuiltBlock(rect, opts = {}) {
  const b = makeBlock(rectPoly(rect), { ...opts, cover: 'built' });
  if (b) {
    const bb = aabb(rectPoly(rect));
    b._loc = { rect, bb, cx: (bb[0] + bb[2]) / 2, cy: (bb[1] + bb[3]) / 2 };
  }
  return b;
}
function addGreen(polyLocal, coverClass = 'grass', cover = 'green', minArea = 40) {
  return makeBlock(polyLocal, { cover, coverClass, landuse: 'park', minArea, prefix: coverClass === 'wood' ? 'wood' : 'grn' });
}
function addLake(polyLocal, name) {
  const mapped = mapPolyLocal(polyLocal, 12);
  if (!mapped || mapped.length < 3) return null;
  const cc = polyCentroid(mapped);
  if (Math.abs(cc[0]) > C.F - 8 || Math.abs(cc[1]) > C.F - 8) return null;
  const poly = mapped.map(r2);
  if (sarea(poly) < 0) poly.reverse();
  if (polyArea(poly) < 60) return null;
  const r = round2(Math.sqrt(polyArea(poly) / Math.PI));
  const lk = { id: 'lake-' + C.lakes.length, poly, name: name || '', x: round2(cc[0]), y: round2(cc[1]), cx: round2(cc[0]), cy: round2(cc[1]), r };
  C.lakes.push(lk);
  if (name) C.lakeNames.push(lk);
  return lk;
}

function roadMidLocal(pts) {
  let bi = 0, bl = -1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const L = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (L > bl) { bl = L; bi = i; }
  }
  return [(pts[bi][0] + pts[bi + 1][0]) / 2, (pts[bi][1] + pts[bi + 1][1]) / 2];
}
function chunkRuns(pts, inside, bridge) {
  // 2026-12-31 修“桥断一半”：原实现按点 classifying，出河那一段（河内点→岸外点）被切进普通路
  // → 桥只剩河内半截、靠岸一小段成了“水上的普通路”。现在在岸线交点处精确切开：桥段从一岸岸线
  // 到另一岸岸线，两段共用同一个交点（几何连续不断缝）。
  const n = pts.length;
  if (n < 2) return [];
  const inArr = pts.map(inside);
  const runs = [];
  let cur = { bridge: !!inArr[0], pts: [pts[0]] };
  for (let i = 0; i + 1 < n; i++) {
    const a = pts[i], b = pts[i + 1], ia = inArr[i], ib = inArr[i + 1];
    if (ia === ib) { cur.pts.push(b); continue; }
    // 二分找岸线交点
    let lo = 0, hi = 1;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) / 2;
      const m = [a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid];
      if (inside(m) === ia) lo = mid; else hi = mid;
    }
    const t = (lo + hi) / 2;
    const cp = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    cur.pts.push(cp);
    if (cur.pts.length >= 2) runs.push(cur);
    cur = { bridge: !!ib, pts: [cp, b] };
  }
  if (cur.pts.length >= 2) runs.push(cur);
  return runs;
}
function addRoad(ptsLocal, cls, opts = {}) {
  if (!ptsLocal || ptsLocal.length < 2) return null;
  const grade = opts.grade || CLS_GRADE[cls] || 'main';
  const w = opts.w || CLS_W[cls] || 9;
  const dpts = densify(ptsLocal, 12.0);
  const runs = chunkRuns(dpts, (p) => inRiverLocal(p[0], p[1], 0.6));
  const out = [];
  let named = false;
  for (const run of runs) {
    if (run.pts.length < 2) continue;
    const docPts = run.pts.map(([u, v]) => r2(toDoc(u, v)));
    const rd = {
      id: C.uniq(fnvId('road', [docPts[0][0], docPts[0][1], docPts[docPts.length - 1][0], docPts[docPts.length - 1][1], C.roadSeq++])),
      grade, cls, pts: docPts, w,
    };
    if (opts.oneway) rd.oneway = opts.oneway;
    if (run.bridge) rd.brunnel = 'bridge';
    if (opts.name && !run.bridge && !named) { rd.name = opts.name; named = true; }
    C.roads.push(rd);
    out.push(rd);
    if (run.bridge) {
      C.bridges.push({ id: 'br-' + (C.bridges.length), kind: 'cross', grade, water: 'water', pts: docPts, fromRoad: true });
    }
  }
  if (opts.name && out.length) {
    const mainRd = out.find((r) => r.name) || out[0];
    const mid = roadMidLocal(ptsLocal);
    const [mx, my] = toDoc(mid[0], mid[1]);
    C.roadLabels.push({ roadId: mainRd.id, roadClass: mainRd.grade, text: opts.name, x: round2(mx), y: round2(my) });
  }
  return out;
}

function styleFloors(style, ringN, fh) {
  if (style === 'office') return Math.round(clamp((24 + fh * 30) * (1.22 - ringN * 0.5), 12, 56));
  if (style === 'commercial') return Math.round(clamp(5 + fh * 10, 5, 16));
  if (style === 'mixed-residential') return Math.round(clamp(4 + fh * 6, 4, 12));
  if (style === 'industrial') return fh > 0.5 ? 2 : 1;
  return Math.round(clamp(2 + fh * 4.5, 1, 6));
}
function floorStyleFor(kind, ringN) {
  const fh = R();
  if (C.reqStyle !== 'auto') return { style: C.reqStyle, floors: styleFloors(C.reqStyle, ringN, fh) };
  if (kind === 'office') return { style: 'office', floors: styleFloors('office', ringN * 0.55, fh) };
  if (kind === 'comm') return { style: 'commercial', floors: Math.max(3, Math.round(3 + fh * 6)) };
  if (kind === 'mall') return { style: 'commercial', floors: Math.round(4 + fh * 4) };
  if (kind === 'ind') return { style: 'industrial', floors: fh > 0.55 ? 2 : 1 };
  const rs = C.resStyle;
  let floors;
  if (rs === 'china') floors = Math.round(3 + fh * 3);
  else if (rs === 'mixed-residential') floors = Math.round(4 + fh * 4);
  else if (rs === 'north-america') floors = Math.round(2 + fh * 1.4);
  else if (rs === 'europe') floors = Math.round(3 + fh * 2.4);
  else floors = Math.round(2 + fh * 1.6);
  if (kind === 'old') floors = Math.max(1, Math.min(3, floors - 2));
  if (kind === 'aux') floors = fh > 0.5 ? 2 : 1;
  if (kind === 'civic') floors = Math.round(clamp(3 + fh * 4, 3, 8));
  return { style: rs, floors: Math.max(1, floors) };
}

function addBuilding(ptsLocal, kind = 'res', poiKind = null, opts = {}) {
  const b = C.curBlock;
  if (!b) return null;
  // 人口：低人口按概率空置（专属地标建筑 keep:true 不丢）
  if (!opts.keep && C.pop < 1 && rnd() > C.pop) return null;
  if (!ptsLocal || ptsLocal.length < 3) return null;
  const pts = ccw(ptsLocal);
  const cl = polyCentroid(pts);
  // 斜向干道走廊里不放楼（2026-12-31：大城 2 条斜向干道时，大建筑中心与角点都不在走廊里、
  // 但走廊从楼身中间穿过去 → 补一条“整块多边形是否被走廊裁掉面积”的判据，按真裁切结果判）
  const ptsArea = polyArea(pts);
  for (const d of C.diags) {
    if (distPtSeg(cl, [d.ax, d.ay], [d.bx, d.by]) < d.hw + 1.0) return null;
    for (const q of pts) if (distPtSeg(q, [d.ax, d.ay], [d.bx, d.by]) < d.hw + 0.4) return null;
    const pieces = clipCorridor(pts, [d.ax, d.ay], [d.nx, d.ny], d.hw + 0.3);
    let aout = 0;
    for (const pc of pieces) aout += polyArea(pc);
    if (aout < ptsArea - 0.5) return null;
  }
  // 河里不放楼
  if (inRiverLocal(cl[0], cl[1], 3.0)) return null;
  for (const q of pts) if (inRiverLocal(q[0], q[1], 1.5)) return null;
  // 贴到文档（贴边的楼裁剪到画幅内，保证宗地全在 ±extent 内；剪没了的丢弃）
  let docPts = pts.map(([u, v]) => r2(toDoc(u, v)));
  if (sarea(docPts) < 0) docPts.reverse();
  if (sarea(clipRectPoly(docPts, C.F)) < 0) { /* 朝向以原多边形为准 */ }
  docPts = clipRectPoly(docPts, C.F).map(r2);
  if (docPts.length < 3) return null;
  if (sarea(docPts) < 0) docPts.reverse();
  const area = polyArea(docPts);
  if (area < 6) return null;
  const cDoc = polyCentroid(docPts);
  const ringN = clamp(Math.hypot(cDoc[0], cDoc[1]) / Math.max(1, C.F), 0, 1);
  const info = floorStyleFor(kind, ringN);
  const salt = C.bldSeq++;
  const id = C.uniq(fnvId('bld', [cDoc[0], cDoc[1], salt]));
  const parcel = {
    id, blockId: b.id, poly: docPts.map(r2), flat: true,
    floors: info.floors, height: Math.round(info.floors * 3.2 * 10) / 10,
    style: info.style, kind, tone: salt % 3,
  };
  C.parcels.push(parcel);
  if (!C.blockBuildings.has(b.id)) C.blockBuildings.set(b.id, []);
  C.blockBuildings.get(b.id).push(parcel);
  if (poiKind) C.poiSpots.push({ x: round2(cDoc[0]), y: round2(cDoc[1]), kind: poiKind });
  return parcel;
}

// ── POI 元数据：OpenMapTiles class → 司天图标/配色（MapLibre 图标与 Canvas2D 兜底都用）──
const POI_META = {
  cafe: ['cafe', 'table'], restaurant: ['restaurant', 'table'], fast_food: ['restaurant', 'table'],
  bakery: ['bakery', 'shop'], grocery: ['market', 'store'], clothing_store: ['shop', 'store'],
  shop: ['shop', 'store'], bank: ['bank', 'building'], pharmacy: ['pharmacy', 'package'],
  lodging: ['hotel', 'bed'], cinema: ['cinema', 'star'], florist: ['shop', 'tree'],
  ice_cream: ['cafe', 'table'], hairdresser: ['shop', 'swords'], furniture: ['shop', 'shop'],
  doctors: ['hospital', 'shield'], post: ['post', 'package'], parking: ['parking', 'map-pin'],
  information: ['office', 'flag'], commercial: ['office', 'building'], park: ['park', 'tree'],
  museum: ['bookstore', 'flag'], theatre: ['cinema', 'star'], library: ['bookstore', 'layers'],
  town_hall: ['office', 'building'], school: ['school', 'layers'], college: ['school', 'layers'],
  hospital: ['hospital', 'shield'], railway_metro: ['metro', 'route'], bus: ['bus', 'route'],
  attraction: ['park', 'star'], garden: ['park', 'tree'], stadium: ['park', 'flag'],
  office: ['office', 'building'], laundry: ['shop', 'shop'], industrial: ['factory', 'factory'],
  swimming: ['park', 'anchor'], parking_garage: ['parking', 'map-pin'],
};
function addPoiDoc(cls, name, x, y, rank = 12, extra = null) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (Math.abs(x) > C.F - 2 || Math.abs(y) > C.F - 2) return null;
  const meta = POI_META[cls] || ['shop', 'store'];
  const kind = meta[0], icon = meta[1];
  const p = {
    id: C.uniq(fnvId('poi', [x, y, C.poiSeq++])),
    kind, mapClass: cls, rank: clamp(Math.round(rank), 1, 24),
    name: String(name), icon, color: POI_KIND_COLOR[kind] || '#7b8a9b',
    x: round2(x), y: round2(y),
    ...(extra || {}),
  };
  C.pois.push(p);
  return p;
}
function addPoi(cls, name, localP, rank = 12, extra = null) {
  const [x, y] = toDoc(localP[0], localP[1]);
  return addPoiDoc(cls, name, x, y, rank, extra);
}

// 线段裁剪到矩形外：返回落在矩形外的子段（Liang-Barsky 求矩形内区间）
function clipSegOutsideRect(a, b, r) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dy, dy], q = [a[0] - r[0], r[2] - a[0], a[1] - r[1], r[3] - a[1]];
  let inside = true;
  for (let k = 0; k < 4; k++) {
    if (Math.abs(p[k]) < 1e-12) { if (q[k] < 0) { inside = false; break; } continue; }
    const t = q[k] / p[k];
    if (p[k] < 0) { if (t > t1) { inside = false; break; } if (t > t0) t0 = t; }
    else { if (t < t0) { inside = false; break; } if (t < t1) t1 = t; }
  }
  if (!inside) return [[a, b]];
  const parts = [];
  const P = (t) => [a[0] + dx * t, a[1] + dy * t];
  if (t0 > 1e-6) parts.push([a, P(t0)]);
  if (t1 < 1 - 1e-6) parts.push([P(t1), b]);
  return parts;
}
/** 步道绕开建筑：按障碍 AABB（外扩 path 半宽 2.5m + 0.5m 余量）逐段裁剪，落在楼里的那截直接不画（2026-12-31 修“路压楼”） */
function addPathAvoiding(pts, obstacles, cls = 'path') {
  if (!pts || pts.length < 2) return;
  const pad = 3.0;
  const rects = obstacles.map((o) => [o[0] - pad, o[1] - pad, o[2] + pad, o[3] + pad]);
  const segs = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    let pieces = [[pts[i], pts[i + 1]]];
    for (const r of rects) {
      const next = [];
      for (const sg of pieces) next.push(...clipSegOutsideRect(sg[0], sg[1], r));
      pieces = next;
      if (!pieces.length) break;
    }
    for (const sg of pieces) {
      if (Math.hypot(sg[1][0] - sg[0][0], sg[1][1] - sg[0][1]) > 0.4) segs.push(sg);
    }
  }
  const runs = [];
  let cur = null;
  for (const sg of segs) {
    if (cur && Math.hypot(cur[cur.length - 1][0] - sg[0][0], cur[cur.length - 1][1] - sg[0][1]) < 1e-6) cur.push(sg[1]);
    else { cur = [sg[0], sg[1]]; runs.push(cur); }
  }
  for (const run of runs) addRoad(run, cls);
}

// ── 街区类型：生成建筑（移植自 gen_city.py）──
function fillGaps(inner, occupied, kind, nTry = 36, maxN = 3, smin = 5.5, smax = 11.0) {
  const [u0, v0, u1, v1] = inner;
  let placed = 0;
  for (let t = 0; t < nTry; t++) {
    if (placed >= maxN) break;
    const w = rnd(smin, smax), d = rnd(smin, smax);
    if (u1 - u0 < w + 3 || v1 - v0 < d + 3) break;
    const cx = rnd(u0 + w / 2 + 1.0, u1 - w / 2 - 1.0);
    const cy = rnd(v0 + d / 2 + 1.0, v1 - d / 2 - 1.0);
    const r = rnd();
    const shp = r < 0.45 ? shRect(w, d) : (r < 0.65 ? shL(w, d) : (r < 0.84 ? shNotch(w, d) : shChamfer(w, d)));
    const pts = place(rotPts(shp, rnd(-9, 9)), cx, cy);
    const bb = aabb(pts);
    if (bb[0] < u0 + 0.4 || bb[2] > u1 - 0.4 || bb[1] < v0 + 0.4 || bb[3] > v1 - 0.4) continue;
    if (occupied.some((o) => overlap(bb, o, 0.35))) continue;
    if (addBuilding(pts, kind, null)) { occupied.push(bb); placed++; }
  }
}

/** 现代围合式小区：四周沿街一排排 10–21m 小楼 + 内部塔楼 + 小院 */
function genResModern(rect) {
  const [u0, v0, u1, v1] = rect;
  const W = u1 - u0, H = v1 - v0;
  if (W < 26 || H < 26) return;
  const occupied = [];
  const tryPlace = (pts, kind, poi) => {
    const bb = aabb(pts);
    if (occupied.some((o) => overlap(bb, o, 0.15))) return false;
    if (!addBuilding(pts, kind, poi)) return false;
    occupied.push(bb);
    return true;
  };
  const edgeDepths = {};
  for (const side of ['bottom', 'top']) {
    const depth = rnd(10.0, 12.2);
    edgeDepths[side] = depth;
    let x = u0 + 2.0;
    while (x < u1 - 2.0 - 7.5) {
      let w = rnd(10.5, 21.5);
      if (x + w > u1 - 2.0) w = u1 - 2.0 - x;
      if (w < 7.0) break;
      const gap = rnd(0.6, 2.2);
      const cx = x + w / 2;
      const cy = side === 'bottom' ? (v0 + 1.2 + depth / 2) : (v1 - 1.2 - depth / 2);
      const r = rnd();
      let shp = r < 0.34 ? shH(w, depth) : (r < 0.62 ? shNotch(w, depth) : (r < 0.78 && w > 12 ? shL(w, depth) : (r < 0.88 && w > 12 ? shChamfer(w, depth) : shRect(w, depth))));
      shp = rotPts(shp, rnd(-2.4, 2.4));
      tryPlace(place(shp, cx, cy), 'res', 'res');
      x += w + gap;
    }
  }
  const y0 = v0 + (edgeDepths.bottom || 11.5) + 2.6;
  const y1 = v1 - (edgeDepths.top || 11.5) - 2.6;
  if (y1 - y0 > 11.0) {
    for (const side of ['left', 'right']) {
      const depth = rnd(10.0, 12.0);
      let y = y0 + rnd(0, 1.0);
      while (y < y1 - 7.5) {
        let w = rnd(12.0, 19.5);
        if (y + w > y1) w = y1 - y;
        if (w < 7.5) break;
        const cy = y + w / 2;
        const cx = side === 'left' ? (u0 + 1.2 + depth / 2) : (u1 - 1.2 - depth / 2);
        const r = rnd();
        let shp = r < 0.32 ? shH(depth, w) : (r < 0.60 ? shNotch(depth, w) : (r < 0.78 ? shChamfer(depth, w) : shRect(depth, w)));
        shp = rotPts(shp, rnd(-2.4, 2.4));
        tryPlace(place(shp, cx, cy), 'res', 'res');
        y += w + rnd(1.0, 2.4);
      }
    }
  }
  const iu0 = u0 + 14.2, iv0 = v0 + 15.2, iu1 = u1 - 14.2, iv1 = v1 - 15.2;
  if (iu1 - iu0 > 13 && iv1 - iv0 > 13) {
    const area = (iu1 - iu0) * (iv1 - iv0);
    const nt = Math.max(1, Math.min(6, Math.round(area / 270)));
    const placedC = [];
    for (let k = 0; k < 70; k++) {
      if (placedC.length >= nt) break;
      const cx = rnd(iu0 + 6.6, iu1 - 6.6), cy = rnd(iv0 + 6.6, iv1 - 6.6);
      if (placedC.some((q) => Math.hypot(cx - q[0], cy - q[1]) < 13.8)) continue;
      const sz = rnd(13.2, 17.2);
      const shp = rnd() < 0.45 ? shChamfer(sz, sz * rnd(0.92, 1.08)) : (rnd() < 0.5 ? shCross(sz * 0.94, sz) : shH(sz, sz * 0.92));
      const pts = place(rotPts(shp, rnd(-11, 11)), cx, cy);
      if (tryPlace(pts, 'res', 'res')) placedC.push([cx, cy]);
    }
    if (iu1 - iu0 > 17 && iv1 - iv0 > 15 && rnd() < 0.68) {
      const gx = rnd(iu0 + 2, Math.max(iu0 + 3, (iu0 + iu1) / 2 - 6));
      const gy = rnd(iv0 + 2, Math.max(iv0 + 3, (iv0 + iv1) / 2 - 6));
      const gx1 = gx + rnd(14, 24), gy1 = gy + rnd(10, 18);
      // 2026-12-31：小院绿地 + 园路先查是否压到已放的楼（原来直接叠上去，路穿楼）
      const gbb = [gx, gy, gx1, gy1];
      if (gx1 < u1 - 1 && gy1 < v1 - 1 && !occupied.some((o) => overlap(gbb, o, 1.2))) {
        addGreen([[gx, gy], [gx1, gy], [gx1, gy1], [gx, gy1]], 'grass');
        addRoad([[gx, (gy + gy1) / 2], [gx1, (gy + gy1) / 2]], 'path');
        occupied.push(gbb);
      }
    }
  }
  fillGaps(rect, occupied, 'aux', 42, 3, 5.5, 10.5);
}

/** 老城厢里弄：一排排 7–11m 面宽小房子 + 服务弄堂 */
function genResOld(rect) {
  const [u0, v0, u1, v1] = rect;
  const W = u1 - u0, H = v1 - v0;
  if (W < 25 || H < 25) return;
  // 2026-12-31 修“里弄两排房屋对撞”：原来弄距 23–27m、进深 10.5–12.8m + 2.2m 退距，
  // 两侧楼最远吃到 15m 以上，相邻两条弄堂的楼直接叠在一起（modern-drill 165 对重叠）。
  // 现在按进深反推弄距（两排之间固定留 3m 院落间隙），L 形房不再比进深多出一截。
  const depth = rnd(9.5, 11.5);
  const M = 2.9;                      // 弄堂中心 → 楼外墙（service 半宽 2.7 + 0.2）
  const laneGap = 2 * (M + depth) + 3.0;
  const lanes = [];
  for (let y = v0 + M + depth + 0.8; y <= v1 - M - depth - 0.8; y += laneGap) lanes.push(y);
  for (const laneY of lanes) {
    addRoad([[u0 + 0.2, laneY], [u1 - 0.2, laneY]], 'service');
    for (const side of [-1, 1]) {
      const cy = laneY + side * (M + depth / 2);
      let x = u0 + rnd(0.8, 2.0);
      while (x < u1 - 7.5) {
        let w = rnd(7.2, 10.8);
        if (x + w > u1 - 0.8) break;
        if (rnd() < 0.045) { x += w * 0.8; continue; }
        const cx = x + w / 2;
        let pts;
        if (rnd() < 0.06 && w > 9.0) pts = place(shL(w, depth), cx, cy);
        else pts = place(shRect(w, depth), cx, cy);
        addBuilding(pts, 'old', rnd() < 0.42 ? 'old' : null);
        x += w + rnd(0.3, 1.0);
      }
    }
  }
}

/** 沿 rect 某条边放一栋 */
function edgeBuilding(inner, side, w, depth, shape = 'any', lateral = 0.0) {
  const [u0, v0, u1, v1] = inner;
  let cx, cy, rot = 0;
  if (side === 'bottom') { cx = u0 + w / 2 + lateral; cy = v0 + 1.0 + depth / 2; }
  else if (side === 'top') { cx = u0 + w / 2 + lateral; cy = v1 - 1.0 - depth / 2; }
  else if (side === 'left') { cx = u0 + 1.0 + depth / 2; cy = v0 + w / 2 + lateral; rot = 1; }
  else { cx = u1 - 1.0 - depth / 2; cy = v0 + w / 2 + lateral; rot = 1; }
  let shp;
  if (shape === 'any') shp = rnd() < 0.6 ? shapeAny(w, depth) : shRect(w, depth);
  else shp = shapeAny(w, depth, shape);
  return { pts: place(shp, cx, cy, rot), c: [cx, cy], rot };
}

function genCommercial(rect) {
  const [u0, v0, u1, v1] = rect;
  const W = u1 - u0, H = v1 - v0;
  if (W < 22 || H < 20) return;
  const occupied = [];
  const tryPlace = (pts) => {
    const bb = aabb(pts);
    if (occupied.some((o) => overlap(bb, o, 0.15))) return false;
    if (!addBuilding(pts, 'comm', 'comm')) return false;
    occupied.push(bb);
    return true;
  };
  for (const side of ['bottom', 'top']) {
    const depth = rnd(15.0, 21.0);
    let x = u0 + 1.8;
    while (x < u1 - 1.8 - 8.0) {
      let w = rnd(17.0, 35.0);
      if (x + w > u1 - 1.8) w = u1 - 1.8 - x;
      if (w < 9.0) break;
      const gap = rnd(0.9, 2.4);
      let shape;
      if (w > 30 && rnd() < 0.22) shape = 'U';
      else if (rnd() < 0.30) shape = 'L';
      else if (rnd() < 0.42) shape = 'notch';
      else shape = 'any';
      const eb = edgeBuilding(rect, side, w, depth, shape, x - u0);
      tryPlace(eb.pts);
      x += w + gap;
    }
  }
  if (H - 50.0 > 12.0) {
    for (const side of ['left', 'right']) {
      const depth = rnd(14.0, 19.0);
      let y = v0 + 25.0;
      while (y < v1 - 25.0 - 8.0) {
        let w = rnd(15.0, 29.0);
        if (y + w > v1 - 25.0) w = v1 - 25.0 - y;
        if (w < 8.5) break;
        const eb = edgeBuilding(rect, side, w, depth, 'any', y - v0);
        tryPlace(eb.pts);
        y += w + rnd(1.0, 2.4);
      }
    }
  }
  const iu0 = u0 + 22.0, iv0 = v0 + 22.0, iu1 = u1 - 22.0, iv1 = v1 - 22.0;
  if (iu1 - iu0 > 10 && iv1 - iv0 > 10) {
    if (rnd() < 0.80) {
      for (let k = 0; k < 2; k++) {
        const cx = rnd(iu0 + 6, Math.max(iu0 + 7, iu1 - 6));
        const cy = rnd(iv0 + 6, Math.max(iv0 + 7, iv1 - 6));
        if (iu1 - iu0 > 14 && iv1 - iv0 > 13) {
          const shp = rnd() < 0.5 ? shChamfer(rnd(13, 18), rnd(12, 17)) : shL(rnd(16, 23), rnd(14, 19));
          tryPlace(place(rotPts(shp, rnd(-16, 16)), cx, cy));
        }
      }
    } else {
      addGreen([[iu0, iv0], [iu1, iv0], [iu1, iv1], [iu0, iv1]], 'grass');
      addRoad([[iu0, (iv0 + iv1) / 2], [iu1, (iv0 + iv1) / 2]], 'path');
      occupied.push([iu0, iv0, iu1, iv1]);   // 2026-12-31：中庭绿地+园路占位，补空隙小楼不许再压上去
    }
  }
  fillGaps(rect, occupied, 'aux', 30, 2, 5.0, 9.5);
}

function genOffice(rect) {
  const [u0, v0, u1, v1] = rect;
  const W = u1 - u0, H = v1 - v0;
  if (W < 26 || H < 24) return;
  const occupied = [];
  const tryPlace = (pts) => {
    const bb = aabb(pts);
    if (occupied.some((o) => overlap(bb, o, 0.15))) return false;
    if (!addBuilding(pts, 'office', 'office')) return false;
    occupied.push(bb);
    return true;
  };
  const wmain = W * rnd(0.66, 0.82), dmain = H * rnd(0.36, 0.46);
  const mainShape = rnd() < 0.42 ? shU(wmain, dmain) : (rnd() < 0.5 ? shL(wmain, dmain) : shH(wmain, dmain));
  const mcx = u0 + W * rnd(0.46, 0.56), mcy = v1 - 2.6 - dmain / 2;
  tryPlace(place(mainShape, mcx, mcy));
  let x = u0 + 2.2;
  while (x < u1 - 2.2 - 9.0) {
    let w = rnd(15.0, 27.0);
    if (x + w > u1 - 2.2) w = u1 - 2.2 - x;
    if (w < 9.0) break;
    const depth = rnd(12.5, 16.5);
    const shp = rnd() < 0.45 ? shNotch(w, depth) : (rnd() < 0.35 ? shL(w, depth) : shH(w, depth));
    tryPlace(place(shp, x + w / 2, v0 + 1.8 + depth / 2));
    x += w + rnd(1.6, 3.4);
  }
  for (const side of ['left', 'right']) {
    if (rnd() < 0.25) continue;
    const depth = Math.min(14.0, W * 0.20);
    if (H - 36.0 < 12) continue;
    const h = Math.min(rnd(22, 34), H - 36.0);
    const cy = rnd(v0 + 22.0, Math.max(v0 + 22.0, v1 - 14.0 - h)) + h / 2;
    const cx = side === 'left' ? (u0 + 1.7 + depth / 2) : (u1 - 1.7 - depth / 2);
    tryPlace(place(shapeAny(depth, h, rnd() < 0.5 ? 'L' : 'H'), cx, cy));
  }
  if (rnd() < 0.65) {
    const px = rnd(u0 + 24, Math.max(u0 + 25, u1 - 24));
    const py = rnd(v0 + 22, Math.max(v0 + 23, v1 - dmain - 12));
    tryPlace(place(rotPts(shChamfer(17, 17), rnd(-9, 9)), px, py));
  }
  const pu0 = u0 + 6, pv0 = v0 + 8;
  const pu1 = Math.min(u1 - 6, pu0 + W * 0.32), pv1 = Math.min(v1 - 8, pv0 + 10);
  if (pu1 - pu0 > 10 && pv1 - pv0 > 7 && !occupied.some((o) => overlap([pu0, pv0, pu1, pv1], o, 0))) {
    addGreen([[pu0, pv0], [pu1, pv0], [pu1, pv1], [pu0, pv1]], 'grass');
    occupied.push([pu0, pv0, pu1, pv1]);     // 2026-12-31：绿地占位，补空隙小楼不再压上去
  }
  fillGaps(rect, occupied, 'aux', 32, 2, 5.0, 9.5);
}

function genIndustrial(rect) {
  const [u0, v0, u1, v1] = rect;
  const W = u1 - u0, H = v1 - v0;
  if (W < 30 || H < 28) return;
  const occupied = [];
  const tryPlace = (pts) => {
    const bb = aabb(pts);
    if (occupied.some((o) => overlap(bb, o))) return false;
    if (!addBuilding(pts, 'ind', 'ind')) return false;
    occupied.push(bb);
    return true;
  };
  for (const side of ['bottom', 'top', 'left']) {
    if (rnd() < 0.2) continue;
    const depth = rnd(20, 27);
    let pts;
    if (side === 'bottom' || side === 'top') {
      const w = Math.min(rnd(40, 64), W - 12);
      if (w < 26) continue;
      const x = rnd(u0 + 3, Math.max(u0 + 4, u1 - 3 - w));
      const cx = x + w / 2;
      const cy = side === 'bottom' ? (v0 + 2.0 + depth / 2) : (v1 - 2.0 - depth / 2);
      pts = place(shapeAny(w, depth, rnd() < 0.4 ? 'L' : (rnd() < 0.3 ? 'T' : 'notch')), cx, cy);
    } else {
      const h = Math.min(rnd(34, 56), H - 14);
      if (h < 22) continue;
      const y = rnd(v0 + 3, Math.max(v0 + 4, v1 - 3 - h));
      pts = place(shapeAny(depth, h, rnd() < 0.5 ? 'notch' : 'L'), u0 + 2.0 + depth / 2, y + h / 2);
    }
    tryPlace(pts);
  }
  fillGaps(rect, occupied, 'aux', 24, 2, 6.0, 11.0);
}

function genMinipark(rect) {
  const [u0, v0, u1, v1] = rect;
  addGreen([[u0, v0], [u1, v0], [u1, v1], [u0, v1]], 'grass', 'park', 60);
  addRoad([[u0 + 2, (v0 + v1) / 2], [u1 - 2, (v0 + v1) / 2]], 'path');
  addRoad([[u0 + 2, v0 + 3], [u0 + 2 + 0.4 * (u1 - u0), v1 - 3]], 'path');
}

/** 被斜向大道斜切的凸多边形街坊：沿每条边（含斜边）排楼 + 内部点楼 */
function genPolyBlock(polyIn, btype) {
  const poly = ccw(polyIn);
  if (polyArea(poly) < 150) return;
  const [cx, cy] = polyCentroid(poly);
  let wmin, wmax, dmin, dmax, gmin, gmax, kind, poi;
  if (btype === 'commercial') { wmin = 15; wmax = 28; dmin = 13; dmax = 18; gmin = 1.0; gmax = 2.4; kind = 'comm'; poi = 'comm'; }
  else if (btype === 'office') { wmin = 13; wmax = 22; dmin = 11; dmax = 15; gmin = 1.3; gmax = 2.8; kind = 'office'; poi = 'office'; }
  else if (btype === 'industrial') { wmin = 14; wmax = 26; dmin = 12; dmax = 17; gmin = 1.4; gmax = 3.0; kind = 'ind'; poi = 'ind'; }
  else { wmin = 10; wmax = 18; dmin = 9.5; dmax = 12.0; gmin = 0.7; gmax = 2.1; kind = 'res'; poi = 'res'; }
  const occupied = [];
  const tryPut = (pts) => {
    for (const q of pts) if (edgeDistPoly(poly, q[0], q[1]) < 0.25) return false;
    const bb = aabb(pts);
    if (occupied.some((o) => overlap(bb, o, 0.1))) return false;
    if (!addBuilding(pts, kind, poi)) return false;
    occupied.push(bb);
    return true;
  };
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const L = Math.hypot(ex, ey);
    if (L < wmin * 2 + 2.5) continue;
    const ux = ex / L, uy = ey / L;
    let nx = -uy, ny = ux;
    if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
    const ang = Math.atan2(ey, ex);
    const margin = Math.min(L * 0.20, dmax + 1.4);
    let t = margin + rnd(0, 1.0);
    while (t < L - margin - 6.5) {
      let w = rnd(wmin, wmax);
      if (t + w > L - margin) w = L - margin - t;
      if (w < 6.5) break;
      const depth = rnd(dmin, dmax);
      const gap = rnd(gmin, gmax);
      const mx = a[0] + ux * (t + w / 2) + nx * (1.05 + depth / 2);
      const my = a[1] + uy * (t + w / 2) + ny * (1.05 + depth / 2);
      const r = rnd();
      let shp;
      if (kind === 'res') shp = r < 0.34 ? shH(w, depth) : (r < 0.62 ? shNotch(w, depth) : (r < 0.78 && w > 12 ? shL(w, depth) : (r < 0.88 && w > 12 ? shChamfer(w, depth) : shRect(w, depth))));
      else shp = r < 0.3 ? shL(w, depth) : (r < 0.6 ? shNotch(w, depth) : (r < 0.72 && w > 26 ? shU(w, depth) : (r < 0.86 ? shH(w, depth) : shRect(w, depth))));
      tryPut(placeRot(shp, mx, my, ang + rnd(-0.03, 0.03)));
      t += w + gap;
    }
  }
  const inner = insetPoly(poly, dmax + 2.6);
  if (inner) {
    const ibb = aabb(inner);
    const areaIn = polyArea(inner);
    const nt = kind === 'res' ? Math.max(1, Math.min(4, Math.round(areaIn / 260))) : Math.max(1, Math.min(3, Math.round(areaIn / 330)));
    const placedC = [];
    for (let k = 0; k < 70; k++) {
      if (placedC.length >= nt) break;
      const x = rnd(ibb[0] + 6, ibb[2] - 6), y = rnd(ibb[1] + 6, ibb[3] - 6);
      if (edgeDistPoly(inner, x, y) < 5.0) continue;
      if (placedC.some((q) => Math.hypot(x - q[0], y - q[1]) < 13.5)) continue;
      const sz = kind === 'res' ? rnd(13.0, 17.0) : rnd(15.0, 19.5);
      const shp = rnd() < 0.5 ? shChamfer(sz, sz * rnd(0.92, 1.08)) : (rnd() < 0.5 ? shCross(sz * 0.94, sz) : shH(sz, sz * 0.92));
      if (tryPut(place(rotPts(shp, rnd(-12, 12)), x, y))) placedC.push([x, y]);
    }
    if (areaIn > 650 && rnd() < 0.42) {
      const gx = rnd(ibb[0] + 2, Math.max(ibb[0] + 3, ibb[2] - 20));
      const gy = rnd(ibb[1] + 2, Math.max(ibb[1] + 3, ibb[3] - 16));
      const gp = [[gx, gy], [gx + rnd(12, 20), gy], [gx + rnd(12, 20), gy + rnd(9, 15)], [gx + rnd(1, 4), gy + rnd(9, 15)]];
      if (gp.every((q) => edgeDistPoly(poly, q[0], q[1]) > 1.0)) addGreen(gp, 'grass');
    }
  }
}

// ── 专属超街坊（公园 / 政务文化 / 商业综合体 / 大学 / 医院 / 产业园 / 车站 / 体育场 / 电视塔）──
function siteRectOf(rect) {
  const [u0, v0, u1, v1] = rect;
  const W = u1 - u0, H = v1 - v0;
  const s = clamp(Math.min(W / 250, H / 220), 0.55, 1.05);
  return { u0, v0, u1, v1, W, H, s };
}
function setCur(block) { C.curBlock = block; }

function buildPark(rect, second) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const s = R0.s;
  const b = makeBlock(rectPoly([u0, v0, u1, v1]), {
    cover: 'park', landuse: 'park', use: 'garden', minArea: 200, prefix: 'park',
    site: { kind: 'park', ...(second ? { sub: 'second' } : {}), ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(H) },
  });
  if (!b) return;
  setCur(b);
  // 湖
  const lr = Math.min(W, H);
  const lcx = cu + (second ? -0.06 * W : 0.08 * W), lcy = cv + (second ? 0.04 * H : -0.02 * H);
  // 2026-12-31：湖面收一点（lry ≤ 0.16·lr）—— 原尺寸在 520/600m 大城里北岸顶到博物馆底边（楼落水）
  const lrx = Math.min(second ? 42 : 62, lr * (second ? 0.22 : 0.26));
  const lry = Math.min(second ? 24 : 34, lr * (second ? 0.10 : 0.16));
  const lakeName = second ? (C.lakeNamesPool[1] || '望江池') : C.lakeNamesPool[0];
  addLake(shBlob(lcx, lcy, lrx, lry, second ? 22 : 26, second ? 0.22 : 0.20), lakeName);
  // 草地斑块 + 林斑
  const gpts = [
    [u0 + 0.20 * W, v0 + 0.14 * H, 0.16 * W, 0.09 * H], [u1 - 0.20 * W, v0 + 0.13 * H, 0.17 * W, 0.085 * H],
    [u0 + 0.20 * W, v1 - 0.15 * H, 0.15 * W, 0.085 * H], [u1 - 0.22 * W, v1 - 0.14 * H, 0.16 * W, 0.08 * H],
  ];
  for (const [gx, gy, grx, gry] of gpts) addGreen(shBlob(gx, gy, grx, gry, 16, 0.20), 'grass');
  for (let k = 0; k < 4; k++) {
    const wx = u0 + rnd(0.08, 0.2) * W + k * (W * 0.82) / 3.2;
    const wy = v1 - rnd(0.08, 0.16) * H;
    addGreen(place(shEllipse(rnd(15, 25) * s, rnd(9, 15) * s, 14, 0.12), wx, wy), 'wood');
  }
  // 公园建筑：博物馆（L 形）/ 展廊 / 亭子（2026-12-31 重排：原展廊压在博物馆左臂上、亭子压进博物馆底边）
  const obs = [];
  const addPB = (pts) => { if (addBuilding(pts, 'civic', null, { keep: true })) obs.push(aabb(pts)); };
  const mb = addPB(place(shL(Math.min(88 * s, 0.40 * W), Math.min(44 * s, 0.24 * H)), u0 + 0.36 * W, v1 - 0.17 * H));
  addPB(place(shNotch(Math.min(34 * s, 0.16 * W), Math.min(20 * s, 0.10 * H)), u0 + 0.68 * W, v1 - 0.17 * H));
  addPB(place(shEllipse(10 * s, 9 * s, 14), u0 + 0.07 * W, v0 + 0.50 * H));
  addPB(place(shRect(9 * s, 6 * s), u0 + 0.20 * W, v0 + 0.16 * H));
  // 环湖步道 + 园路（2026-12-31：按建筑 AABB 切段，不再穿过博物馆/亭子）
  const ringP = [];
  for (let k = 0; k < 30; k++) {
    const th = (TAU * k) / 30;
    const f = 1 + 0.10 * Math.sin(3 * th + 1.2) + 0.06 * Math.sin(5 * th + 0.4);
    ringP.push([lcx + Math.cos(th) * lrx * 1.32 * f, lcy + Math.sin(th) * lry * 1.42 * f]);
  }
  ringP.push(ringP[0], ringP[1]);
  addPathAvoiding(ringP, obs);
  addPathAvoiding([[u0 + 4, cv + 0.08 * H], [lcx - lrx, lcy + 0.2 * lry], [lcx, lcy + lry * 1.45], [lcx + lrx, lcy + lry * 0.8], [u1 - 4, cv + 0.22 * H]], obs);
  addPathAvoiding([[u0 + 0.12 * W, v0 + 4], [u0 + 0.17 * W, v0 + 0.18 * H], [lcx - lrx * 0.8, lcy - lry * 0.7]], obs);
  // POI
  if (!second) {
    addPoi('museum', C.cityShort + '市博物馆', [u0 + 0.34 * W, v1 - 0.18 * H], 1);
    addPoi('park', C.parkName, [lcx + lrx * 1.45, lcy - lry * 1.05], 1);
    addPoi('parking', '中央公园停车场', [u0 + 0.22 * W, v0 + 0.12 * H], 4);
    addPoi('cafe', C.shopWord() + '咖啡', [u0 + 0.28 * W, v1 - 0.28 * H], 11);
  } else {
    addPoi('park', C.parkName2, [cu, cv], 3);
    addPoi('cafe', C.shopWord() + '咖啡', [u0 + 0.24 * W, v0 + 0.2 * H], 12);
  }
  void mb;
}

function buildCivic(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const s = R0.s;
  const vMid = v0 + H * 0.52;
  // 北块：市民中心（site civic）
  const bn = addBuiltBlock([u0, vMid, u1, v1], {
    mapLanduse: 'commercial', use: 'civic', landuse: 'civic',
    site: { kind: 'civic', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(v1 - vMid) },
  });
  if (bn) {
    setCur(bn);
    const Hn = v1 - vMid;
    // 2026-12-31 重排（市民中心 U + 北翼 + 剧院椭圆 + 方厅原先把彼此压住）：四处落位互不重叠
    addBuilding(place(shU(Math.min(124 * s, W * 0.48), Math.min(60 * s, Hn * 0.58)), u0 + 0.32 * W, vMid + 0.40 * Hn), 'civic', null, { keep: true });
    addBuilding(place(shNotch(Math.min(40 * s, W * 0.18), Math.min(16 * s, Hn * 0.16)), u0 + 0.32 * W, vMid + 0.90 * Hn), 'civic', null, { keep: true });
    // 大剧院：椭圆厅 + 方厅
    const tx = u0 + 0.80 * W, ty = vMid + 0.42 * Hn;
    addBuilding(place(shEllipse(Math.min(28 * s, W * 0.10), Math.min(22 * s, Hn * 0.26), 20, 0.04), tx, ty), 'civic', null, { keep: true });
    addBuilding(place(shRect(Math.min(18 * s, W * 0.06), Math.min(30 * s, Hn * 0.34)), u0 + 0.64 * W, vMid + 0.36 * Hn), 'civic', null, { keep: true });
    addGreen([[u0 + 0.02 * W, vMid + 0.05 * Hn], [u0 + 0.06 * W, vMid + 0.05 * Hn], [u0 + 0.06 * W, v1 - 0.05 * Hn], [u0 + 0.02 * W, v1 - 0.05 * Hn]], 'grass');
    addPoi('town_hall', C.cityShort + '市市民中心', [u0 + 0.32 * W, vMid + 0.42 * Hn], 1);
    addPoi('theatre', C.cityShort + '大剧院', [tx, ty], 1);
  }
  // 南块：图书馆（site library）
  const bs = addBuiltBlock([u0, v0, u1, vMid], {
    mapLanduse: 'commercial', use: 'civic', landuse: 'civic',
    site: { kind: 'library', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(vMid - v0) },
  });
  if (bs) {
    setCur(bs);
    const Hs = vMid - v0;
    const lx = u0 + 0.42 * W, ly = v0 + 0.46 * Hs;
    addBuilding(place(shL(Math.min(84 * s, W * 0.34), Math.min(44 * s, Hs * 0.46)), lx, ly), 'civic', null, { keep: true });
    addBuilding(place(shEllipse(Math.min(16 * s, W * 0.07), Math.min(16 * s, Hs * 0.16), 16, 0.03), u0 + 0.78 * W, v0 + 0.58 * Hs), 'civic', null, { keep: true });
    addGreen([[u0 + 0.06 * W, v0 + 0.20 * Hs], [u0 + 0.20 * W, v0 + 0.20 * Hs], [u0 + 0.20 * W, v0 + 0.56 * Hs], [u0 + 0.06 * W, v0 + 0.56 * Hs]], 'grass');
    addRoad([[u0 + 6, v0 + 0.10 * Hs], [u1 - 6, v0 + 0.10 * Hs]], 'path');
    addPoi('library', C.cityShort + '图书馆', [lx, ly], 2);
  }
}

function buildMall(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const s = R0.s;
  const vMid = v0 + H * 0.54;
  const uc = (u0 + u1) / 2;
  // 北块：商场（site mall）
  const bm = addBuiltBlock([u0, vMid, u1, v1], {
    mapLanduse: 'commercial', use: 'market', landuse: 'commercial',
    site: { kind: 'mall', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(v1 - vMid) },
  });
  if (bm) {
    setCur(bm);
    const Hn = v1 - vMid;
    // 2026-12-31 重排：商场 U 主体（x 0.14–0.86W）与左翼/绿地不再互相压住
    addBuilding(place(shU(Math.min(190 * s, W * 0.72), Math.min(100 * s, Hn * 0.64)), uc, vMid + 0.46 * Hn), 'mall', 'comm', { keep: true });
    addBuilding(place(shNotch(Math.min(30 * s, W * 0.10), Math.min(28 * s, Hn * 0.30)), u0 + 0.07 * W, vMid + 0.24 * Hn), 'comm', 'comm', { keep: true });
    addGreen([[u0 + 0.02 * W, vMid + 0.44 * Hn], [u0 + 0.11 * W, vMid + 0.44 * Hn], [u0 + 0.11 * W, vMid + 0.72 * Hn], [u0 + 0.02 * W, vMid + 0.72 * Hn]], 'grass');
    addPoi('shop', C.cityShort + '中心', [uc, vMid + 0.48 * Hn], 2);
  }
  // 南块：两栋办公/酒店塔楼（各占一块，site tower）
  const uMid = u0 + W * 0.5;
  const bw = addBuiltBlock([u0, v0, uMid, vMid], {
    mapLanduse: 'commercial', use: 'market', landuse: 'commercial',
    site: { kind: 'tower', sub: 'finance', ang: Math.round(C.ang * 1000) / 1000, w: round2(W * 0.5), h: round2(vMid - v0) },
  });
  const be = addBuiltBlock([uMid, v0, u1, vMid], {
    mapLanduse: 'commercial', use: 'market', landuse: 'commercial',
    site: { kind: 'tower', sub: 'intl', ang: Math.round(C.ang * 1000) / 1000, w: round2(W * 0.5), h: round2(vMid - v0) },
  });
  const Hs = vMid - v0;
  if (bw) {
    setCur(bw);
    const tx = u0 + 0.26 * W, ty = v0 + 0.55 * Hs;
    addBuilding(place(shChamfer(Math.min(28 * s, W * 0.11), Math.min(28 * s, Hs * 0.5)), tx, ty), 'office', null, { keep: true });
    addBuilding(place(shRect(Math.min(22 * s, W * 0.09), Math.min(26 * s, Hs * 0.42)), tx - 0.1 * W, ty - 0.2 * Hs), 'comm', 'comm', { keep: true });
    addPoi('office', C.cityShort + '国际大厦', [tx, ty], 3);
  }
  if (be) {
    setCur(be);
    const tx = u1 - 0.24 * W, ty = v0 + 0.52 * Hs;
    addBuilding(place(shCross(Math.min(27 * s, W * 0.11), Math.min(25 * s, Hs * 0.46)), tx, ty), 'office', null, { keep: true });
    addBuilding(place(shNotch(Math.min(34 * s, W * 0.13), Math.min(30 * s, Hs * 0.5)), u1 - 0.09 * W, v0 + 0.78 * Hs), 'comm', 'comm', { keep: true });
    addPoi('lodging', C.cityShort + '国际酒店', [tx, ty], 3);
  }
}

function buildUniversity(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const s = R0.s;
  const b = addBuiltBlock([u0, v0, u1, v1], {
    mapLanduse: 'school', use: 'civic', landuse: 'civic',
    site: { kind: 'university', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(H) },
  });
  if (!b) return;
  setCur(b);
  // 2026-12-31 重排：主楼/教学楼/西翼/东楼/运动场各自占独立区块（原先 L 形西翼与主楼、教学楼互撞）
  addBuilding(place(shU(Math.min(150 * s, W * 0.56), Math.min(50 * s, H * 0.20)), u0 + 0.42 * W, v0 + 0.80 * H), 'civic', null, { keep: true });
  addBuilding(place(shRect(Math.min(56 * s, W * 0.18), Math.min(34 * s, H * 0.14)), u0 + 0.85 * W, v0 + 0.80 * H), 'civic', null, { keep: true });
  for (let k = 0; k < 3; k++) {
    addBuilding(place(shH(Math.min(70 * s, W * 0.30), Math.min(13 * s, H * 0.06)), u0 + 0.28 * W, v0 + (0.44 - k * 0.085) * H), 'civic', null, { keep: true });
  }
  addBuilding(place(shL(Math.min(36 * s, W * 0.16), Math.min(24 * s, H * 0.10)), u0 + 0.88 * W, v0 + 0.58 * H), 'civic', null, { keep: true });
  // 运动场：草地 + 跑道
  const fx = u0 + 0.70 * W, fy = v0 + 0.28 * H;
  addGreen([[fx - 0.22 * W, fy - 0.12 * H], [fx + 0.22 * W, fy - 0.12 * H], [fx + 0.22 * W, fy + 0.12 * H], [fx - 0.22 * W, fy + 0.12 * H]], 'grass');
  const ring = [];
  for (let k = 0; k < 25; k++) { const th = (TAU * k) / 25; ring.push([fx + Math.cos(th) * 0.24 * W, fy + Math.sin(th) * 0.14 * H]); }
  ring.push(ring[0], ring[1]);
  addRoad(ring, 'path');
  addRoad([[u0 + 8, v0 + 0.10 * H], [u0 + 0.72 * W, v0 + 0.10 * H]], 'path');
  addPoi('college', C.cityShort + '大学', [u0 + 0.42 * W, v0 + 0.82 * H], 2);
  addPoi('cafe', C.shopWord() + '咖啡', [u0 + 0.30 * W, v0 + 0.32 * H], 12);
}

function buildHospital(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const s = R0.s;
  const b = addBuiltBlock([u0, v0, u1, v1], {
    mapLanduse: 'hospital', use: 'civic', landuse: 'civic',
    site: { kind: 'hospital', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(H) },
  });
  if (!b) return;
  setCur(b);
  const obs = [];
  const addHB = (pts) => { if (addBuilding(pts, 'civic', null, { keep: true })) obs.push(aabb(pts)); };
  addHB(place(shH(Math.min(130 * s, W * 0.52), Math.min(42 * s, H * 0.20)), u0 + 0.50 * W, v0 + 0.78 * H));
  addHB(place(shL(Math.min(86 * s, W * 0.32), Math.min(50 * s, H * 0.22)), u0 + 0.24 * W, v0 + 0.46 * H));
  addHB(place(shNotch(Math.min(64 * s, W * 0.26), Math.min(40 * s, H * 0.18)), u0 + 0.76 * W, v0 + 0.38 * H));
  addHB(place(shH(Math.min(52 * s, W * 0.21), Math.min(13 * s, H * 0.06)), u0 + 0.82 * W, v0 + 0.62 * H));
  addHB(place(shH(Math.min(52 * s, W * 0.21), Math.min(13 * s, H * 0.06)), u0 + 0.82 * W, v0 + 0.52 * H));
  addGreen(shBlob(u0 + 0.52 * W, v0 + 0.2 * H, 0.1 * W, 0.07 * H, 14, 0.2), 'grass');
  addGreen(shBlob(u0 + 0.12 * W, v0 + 0.2 * H, 0.07 * W, 0.06 * H, 14, 0.2), 'grass');
  addRoad([[u0 + 8, v0 + 0.12 * H], [u0 + 0.18 * W, v0 + 0.16 * H]], 'service');
  // 2026-12-31：院内步道原先直接穿过 L 形住院楼，改为按建筑 AABB 剪开（楼里那截不画）
  addPathAvoiding([[u0 + 8, v0 + 0.12 * H], [u0 + 0.18 * W, v0 + 0.34 * H], [u0 + 0.42 * W, v0 + 0.56 * H]], obs);
  addPoi('hospital', C.cityShort + '区人民医院', [u0 + 0.50 * W, v0 + 0.78 * H], 1);
  addPoi('pharmacy', C.cityShort + '区人民医院门诊药房', [u0 + 0.24 * W, v0 + 0.48 * H], 7);
}

function buildIndustrial(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const s = R0.s;
  const b = addBuiltBlock([u0, v0, u1, v1], { mapLanduse: 'industrial', use: 'craft', landuse: 'industrial' });
  if (!b) return;
  setCur(b);
  addBuilding(place(shL(Math.min(84 * s, W * 0.34), Math.min(44 * s, H * 0.2)), u0 + 0.24 * W, v0 + 0.80 * H), 'ind', null, { keep: true });
  addBuilding(place(shT(Math.min(70 * s, W * 0.28), Math.min(40 * s, H * 0.17)), u0 + 0.66 * W, v0 + 0.82 * H), 'ind', null, { keep: true });
  addBuilding(place(shH(Math.min(84 * s, W * 0.34), Math.min(30 * s, H * 0.13)), u0 + 0.48 * W, v0 + 0.46 * H), 'ind', null, { keep: true });
  addBuilding(place(shNotch(Math.min(58 * s, W * 0.23), Math.min(34 * s, H * 0.15)), u0 + 0.82 * W, v0 + 0.22 * H), 'ind', null, { keep: true });
  addBuilding(place(shRect(Math.min(38 * s, W * 0.15), Math.min(24 * s, H * 0.10)), u0 + 0.14 * W, v0 + 0.18 * H), 'ind', null, { keep: true });
  addRoad([[u0 + 6, v0 + 0.08 * H], [u1 - 6, v0 + 0.08 * H]], 'service');
  addPoi('commercial', C.cityShort + '创意产业园', [u0 + 0.48 * W, v0 + 0.46 * H], 3);
  addPoi('cafe', C.shopWord() + '咖啡（园区店）', [u0 + 0.24 * W, v0 + 0.80 * H], 9);
}

function buildStation(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const s = R0.s;
  const b = addBuiltBlock([u0, v0, u1, v1], {
    mapLanduse: 'railway', use: 'civic', landuse: 'civic',
    site: { kind: 'station', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(H) },
  });
  if (!b) return;
  setCur(b);
  addBuilding(place(shRect(Math.min(150 * s, W * 0.62), Math.min(56 * s, H * 0.32)), u0 + 0.5 * W, v0 + 0.56 * H), 'civic', null, { keep: true });
  addBuilding(place(shRect(Math.min(110 * s, W * 0.46), Math.min(14 * s, H * 0.08)), u0 + 0.5 * W, v0 + 0.28 * H), 'civic', null, { keep: true });
  addBuilding(place(shL(Math.min(40 * s, W * 0.17), Math.min(28 * s, H * 0.14)), u0 + 0.16 * W, v0 + 0.80 * H), 'comm', 'comm', { keep: true });
  addRoad([[u0 + 6, v0 + 0.2 * H], [u1 - 6, v0 + 0.2 * H]], 'service');
  addPoi('railway_metro', C.cityShort + '站', [u0 + 0.5 * W, v0 + 0.56 * H], 2);
  addPoi('bus', C.cityShort + '站公交枢纽', [u0 + 0.24 * W, v0 + 0.24 * H], 5);
}

function buildStadium(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const b = addBuiltBlock([u0, v0, u1, v1], {
    mapLanduse: 'commercial', use: 'civic', landuse: 'civic',
    site: { kind: 'stadium', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(H) },
  });
  if (!b) return;
  setCur(b);
  addGreen(place(shEllipse(W * 0.34, H * 0.28, 22), cu, cv), 'grass');
  addBuilding(place(shEllipse(W * 0.26, H * 0.20, 24), cu, cv), 'civic', null, { keep: true });
  addBuilding(place(shRect(Math.min(30 * (R0.s || 1), W * 0.14), Math.min(12 * (R0.s || 1), H * 0.08)), u0 + 0.14 * W, v0 + 0.14 * H), 'comm', 'comm', { keep: true });
  const ring = [];
  for (let k = 0; k < 24; k++) { const th = (TAU * k) / 24; ring.push([cu + Math.cos(th) * W * 0.36, cv + Math.sin(th) * H * 0.30]); }
  ring.push(ring[0], ring[1]);
  addRoad(ring, 'path');
  addPoi('stadium', C.cityShort + '市体育场', [cu, cv], 3);
}

function buildTvTower(rect) {
  const R0 = siteRectOf(rect);
  const pad = Math.min(8, R0.W * 0.05, R0.H * 0.05);
  const u0 = R0.u0 + pad, v0 = R0.v0 + pad, u1 = R0.u1 - pad, v1 = R0.v1 - pad;
  const W = u1 - u0, H = v1 - v0;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const s = R0.s;
  const b = addBuiltBlock([u0, v0, u1, v1], {
    mapLanduse: 'commercial', use: 'civic', landuse: 'civic',
    site: { kind: 'tower', sub: 'tv', ang: Math.round(C.ang * 1000) / 1000, w: round2(W), h: round2(H) },
  });
  if (!b) return;
  setCur(b);
  addGreen(shBlob(cu, cv, W * 0.34, H * 0.28, 18, 0.12), 'grass');
  addBuilding(place(shEllipse(Math.min(22 * s, W * 0.16), Math.min(22 * s, H * 0.18), 16), cu, cv), 'civic', null, { keep: true });
  addBuilding(place(shRect(Math.min(40 * s, W * 0.2), Math.min(24 * s, H * 0.12)), cu + 0.22 * W, cv - 0.18 * H), 'comm', 'comm', { keep: true });
  addRoad([[u0 + 6, cv - 0.28 * H], [u1 - 6, cv - 0.28 * H]], 'path');
  addPoi('attraction', C.cityShort + '电视塔', [cu, cv], 1);
}

// ── 城南弯曲河道 + 两岸滨河绿带（过河路段自动标桥）──
function buildCanal() {
  const F = C.F, sc = C.riverScale, half = C.canalHalf;
  const uL = -F * 1.12, uR = F * 1.12;
  const center = [];
  for (let k = 0; k <= 24; k++) { const u = uL + (k / 24) * (uR - uL); center.push([u, riverVc(u)]); }
  const docCenter = center.map(([u, v]) => r2(toDoc(u, v)));
  C.rivers.push({ id: 'river-0', pts: docCenter, ws: center.map(() => round2(half * 2)), w: round2(half * 2), name: C.riverName });
  const u0 = -F * 1.06, u1 = F * 1.06, kSteps = 16;
  const bandN = [], bandS = [], bankPath = [];
  for (let k = 0; k <= kSteps; k++) { const u = u0 + (k / kSteps) * (u1 - u0); bandN.push([u, riverVc(u) + half + 1.5]); }
  for (let k = kSteps; k >= 0; k--) { const u = u0 + (k / kSteps) * (u1 - u0); bandN.push([u, riverVc(u) + half + 1.5 + 46 * sc]); }
  addGreen(bandN, 'grass', 'park', 90);
  for (let k = 0; k <= kSteps; k++) { const u = u0 + (k / kSteps) * (u1 - u0); bandS.push([u, riverVc(u) - half - 1.5]); }
  for (let k = kSteps; k >= 0; k--) { const u = u0 + (k / kSteps) * (u1 - u0); bandS.push([u, riverVc(u) - half - 1.5 - 34 * sc]); }
  addGreen(bandS, 'grass', 'park', 90);
  for (let k = 0; k <= 28; k++) { const u = u0 + (k / 28) * (u1 - u0); bankPath.push([u, riverVc(u) + half + 36 * sc]); }
  addRoad(bankPath, 'path');
}

// 成段的普通超街坊：内部支路切成小街坊，按用地排楼
function processRegularSuperblock(sp, UCls, VCls) {
  const [ua, va, ub, vb] = sp.rect;
  const i = sp.i, j = sp.j;
  const W = ub - ua, H = vb - va;
  const innerBase = [ua + ROAD_HALF[UCls[i]] + 1.0, va + ROAD_HALF[VCls[j]] + 1.0, ub - ROAD_HALF[UCls[i + 1]] - 1.0, vb - ROAD_HALF[VCls[j + 1]] - 1.0];
  if (innerBase[2] - innerBase[0] < 24 || innerBase[3] - innerBase[1] < 24) return;
  // 老城厢里弄（限 2 个超街坊，避开城心核心区）
  const oldOk = C.oldUsed < 2 && W >= 110 && H >= 90 && sp.ring > 0.18 && R() < 0.30;
  if (oldOk) {
    C.oldUsed++;
    const b = makeBlock(rectPoly(innerBase), { mapLanduse: 'residential', use: 'res', landuse: 'res' });
    if (!b) return;
    setCur(b);
    genResOld(innerBase);
    return;
  }
  const us = [[ua, UCls[i]]], vs = [[va, VCls[j]]];
  const addInternal = (lo, hi, alongU, orthoLo, orthoHi) => {
    const rst = R();
    let n = rst < 0.55 ? 2 : (rst < 0.94 ? 1 : 0);
    // 切出来的小街坊每格至少 ~55m，太窄的格子里放不下围合小区（H<26 会空着）
    const maxN = Math.max(0, Math.floor((hi - lo - 16) / 68));
    n = Math.min(n, maxN);
    let fracs = [];
    if (n === 1) fracs = [rnd(0.34, 0.66)];
    else if (n === 2) fracs = [rnd(0.24, 0.36), rnd(0.62, 0.76)];
    const out = [];
    for (const fr of fracs) {
      const pos = lo + (hi - lo) * fr;
      const clsI = R() < 0.62 ? 'tertiary' : 'minor';
      let nm = null;
      if (C.minorNamed < 18 && R() < (clsI === 'tertiary' ? 0.86 : 0.66)) nm = C.nextMinorName(clsI);
      const cnt = Math.floor((orthoHi - orthoLo) / 12.0) + 1;
      const pts = [];
      for (let k = 0; k < cnt; k++) pts.push(alongU ? [pos, orthoLo + k * 12.0] : [orthoLo + k * 12.0, pos]);
      if (pts.length >= 2) addRoad(pts, clsI, nm ? { name: nm } : {});
      out.push([pos, clsI]);
    }
    return out;
  };
  us.push(...addInternal(ua, ub, true, va, vb));
  vs.push(...addInternal(va, vb, false, ua, ub));
  us.push([ub, UCls[i + 1]]);
  vs.push([vb, VCls[j + 1]]);
  us.sort((a, b) => a[0] - b[0]);
  vs.sort((a, b) => a[0] - b[0]);
  const cu = (ua + ub) / 2, cv = (va + vb) / 2;
  const core = Math.hypot(cu, cv) / C.F < 0.40;
  for (let a = 0; a + 1 < us.length; a++) {
    for (let b = 0; b + 1 < vs.length; b++) {
      const [ua2, cl] = us[a], [ub2, cr] = us[a + 1];
      const [va2, cb] = vs[b], [vb2, ct2] = vs[b + 1];
      const inner = [ua2 + ROAD_HALF[cl] + 0.9, va2 + ROAD_HALF[cb] + 0.9, ub2 - ROAD_HALF[cr] - 0.9, vb2 - ROAD_HALF[ct2] - 0.9];
      if (inner[2] - inner[0] < 16 || inner[3] - inner[1] < 16) continue;
      // 斜向干道走廊 → 把街坊切两片
      let pieces = [ccw(rectPoly(inner))];
      for (const d of C.diags) {
        const next = [];
        for (const pc of pieces) next.push(...clipCorridor(pc, [d.ax, d.ay], [d.nx, d.ny], d.hw));
        pieces = next;
        if (!pieces.length) break;
      }
      if (!pieces.length) continue;
      const cut = pieces.length > 1;
      const r = R();
      let btype;
      if (core) btype = r < 0.46 ? 'commercial' : (r < 0.74 ? 'office' : 'res_modern');
      else if (r < 0.08) btype = 'minipark';
      else if (r < 0.18) btype = 'office';
      else if (r < 0.30) btype = 'commercial';
      else btype = 'res_modern';
      if (!C.hasIndustrialBlock && !C.forceIndUsed && !cut && inner[2] - inner[0] >= 38 && inner[3] - inner[1] >= 32) { btype = 'industrial'; C.forceIndUsed = true; }
      if (cut && btype === 'minipark') btype = 'res_modern';
      if (btype === 'minipark') {
        const pb = makeBlock(rectPoly(inner), { cover: 'park', coverClass: 'grass', landuse: 'park', use: 'garden', minArea: 80, prefix: 'park' });
        if (pb) genMiniparkPaths(inner);
        continue;
      }
      const mapLanduse = btype === 'commercial' || btype === 'office' ? 'commercial' : btype === 'industrial' ? 'industrial' : 'residential';
      const use = btype === 'commercial' ? 'market' : btype === 'office' ? 'cbd' : btype === 'industrial' ? 'craft' : 'res';
      const landuse = btype === 'commercial' || btype === 'office' ? 'cbd' : btype === 'industrial' ? 'industrial' : 'res';
      for (const piece of pieces) {
        if (polyArea(piece) < 130) continue;
        const blk = makeBlock(piece, { mapLanduse, use, landuse, minArea: 60, prefix: 'ward' });
        if (!blk) continue;
        setCur(blk);
        if (cut) {
          genPolyBlock(piece, btype);
        } else if (btype === 'commercial') genCommercial(inner);
        else if (btype === 'office') genOffice(inner);
        else if (btype === 'industrial') genIndustrial(inner);
        else genResModern(inner);
      }
    }
  }
}
function genMiniparkPaths(rect) {
  const [u0, v0, u1, v1] = rect;
  addRoad([[u0 + 2, (v0 + v1) / 2], [u1 - 2, (v0 + v1) / 2]], 'path');
  addRoad([[u0 + 2, v0 + 3], [u0 + 2 + 0.4 * (u1 - u0), v1 - 3]], 'path');
}

const RES_STYLES = ['china', 'mixed-residential', 'north-america', 'europe', 'japan'];
const ALL_STYLES = ['china', 'north-america', 'europe', 'japan', 'office', 'industrial', 'commercial', 'mixed-residential'];

/**
 * 生成现代城（cityDoc.layers 同构）。
 * @param {{seed?:string, extent?:number, roadSep?:number, pop?:number, style?:string, name?:string}} input
 */
export function generateModernCity(input = {}) {
  const seed = String(input.seed ?? 'city');
  const seedInt = parcelSeedInt(seed) >>> 0;
  const extent = Math.max(100, Number.isFinite(Number(input.extent)) ? Number(input.extent) : 300);
  const roadSep = Math.max(20, Number.isFinite(Number(input.roadSep)) ? Number(input.roadSep) : 60);
  const pop = clamp(Number.isFinite(Number(input.pop)) ? Number(input.pop) : 1, 0.15, 1);
  const reqStyle = ALL_STYLES.includes(input.style) ? input.style : 'auto';
  R = makeRng((seedInt ^ 0x9e3779b9) >>> 0);

  const F = extent;
  const scaleR = clamp(F / 300, 0.75, 1.35);
  const ang = (rnd() - 0.5) * 0.22;
  const used = new Set();
  const uq = (base) => { let id = base, k = 2; while (used.has(id)) id = `${base}-${k++}`; used.add(id); return id; };
  const CITY_WORDS = ['云港', '澄江', '临川', '望海', '青岚', '白鹭', '栖霞', '凤鸣', '江陵', '松川'];
  const RIVER_WORDS = ['澄江', '澜江', '望江', '清溪', '青川'];
  const LAKE_WORDS = ['镜湖', '荷风池', '澄湖', '望月湖', '栖霞湖', '白鹭湖'];
  const PARK_WORDS = ['中央公园', '镜湖公园', '云栖公园', '芳草公园'];
  const cityShort = choice(CITY_WORDS);
  const resStyle = reqStyle !== 'auto' && RES_STYLES.includes(reqStyle) ? reqStyle : choice(RES_STYLES);
  C = {
    F, extent, seedInt, pop, reqStyle, resStyle,
    ct: Math.cos(ang), st: Math.sin(ang), ang, wph: rnd(0, TAU),
    riverV: -F + 82 * scaleR, riverScale: scaleR, canalHalf: 17,
    riverPhase: rnd(0, TAU), riverName: choice(RIVER_WORDS), lakeNamesPool: shuffled(LAKE_WORDS),
    parkName: choice(PARK_WORDS), parkName2: '望江公园',
    cityShort, cityLabelName: String(input.name || '').trim() || (cityShort + '市'),
    diags: [], roads: [], blocks: [], parcels: [], bridges: [], poiSpots: [], pois: [], labels: [], lakes: [], lakeNames: [], rivers: [], districts: [],
    roadLabels: [], blockBuildings: new Map(), used, uniq: uq,
    roadSeq: 0, blockSeq: 0, bldSeq: 0, poiSeq: 0, labelSeq: 0,
    curBlock: null, minorNamed: 0, oldUsed: 0,
    hasIndustrialBlock: false, forceIndUsed: false,
    usedPoiNames: new Set(),
    nextMinorName: null, shopWord: null, addRoadRef: null,
  };
  // 词表
  const minorBag = shuffled(['青石', '梧桐', '春雨', '听雨', '松林', '竹溪', '荷风', '白露', '立夏', '小满', '谷雨', '浣溪', '石桥', '东篱', '知书', '明德', '尚礼', '博学', '雅集', '清风', '月泉', '云影', '鹿鸣', '初见', '拾光', '和风', '知音', '花溪', '柳浪', '青梧', '望舒', '朝露', '星河', '知行', '崇文', '敬业', '乐群', '新民', '尚德']);
  const nameBag = shuffled(['望江', '中央', '学府', '文景', '云栖', '青禾', '锦城', '东港', '和平', '世纪', '澄江', '滨河', '文教', '南岸', '春晖', '锦绣', '北里', '南环', '西环', '创意', '新丰', '云港', '朝阳', '长宁', '北辰', '南湖', '星河', '金融', '科技', '临港', '白露', '柳岸']);
  const usedRoadNames = new Set();
  let nameIdx = 0, minorIdx = 0;
  const nextRoadName = (cls, kind) => {
    const suffix = cls === 'primary' ? '大道' : cls === 'secondary' ? (kind === 'diag' ? '路' : '路') : (R() < 0.5 ? '路' : '街');
    for (let t = 0; t < nameBag.length; t++) {
      const nm = nameBag[(nameIdx + t) % nameBag.length] + suffix;
      if (!usedRoadNames.has(nm)) { usedRoadNames.add(nm); nameIdx = (nameIdx + t + 1) % nameBag.length; return nm; }
    }
    const prefs = ['东', '西', '南', '北', '新', '老', '上', '下'];
    for (const pf of prefs) for (const w of nameBag) {
      const nm = pf + w + suffix;
      if (!usedRoadNames.has(nm)) { usedRoadNames.add(nm); return nm; }
    }
    return '新路' + usedRoadNames.size;
  };
  C.nextMinorName = (clsI) => {
    if (minorIdx >= minorBag.length) return null;
    const w = minorBag[minorIdx++];
    const sfx = clsI === 'tertiary' ? (R() < 0.5 ? '路' : '街') : (R() < 0.5 ? '街' : '巷');
    const nm = w + sfx;
    if (usedRoadNames.has(nm)) return null;
    usedRoadNames.add(nm); C.minorNamed++; return nm;
  };
  const shopBag = shuffled(['云栖', '望江', '青禾', '拾光', '小满', '初见', '谷雨', '白露', '鹿鸣', '松间', '听雨', '梧桐', '和风', '夕照', '南岸', '知行', '沐阳', '留白', '竹影', '花溪', '月泉', '青岚', '石桥', '立夏', '清欢', '暮野', '一隅', '半山', '微光', '有间']);
  let shopIdx = 0;
  C.shopWord = () => { const w = shopBag[shopIdx % shopBag.length]; shopIdx++; return w; };

  // ── 1) 路网网格 ──
  const vBlock0 = -F + 178 * scaleR;
  const cols = clamp(Math.round((2 * F) / 235), 2, 9);
  const rowsArea = F - vBlock0;
  const rows = clamp(Math.round(rowsArea / 175), 3, 8);
  const pitchU = (2 * F) / cols, pitchV = rowsArea / rows;
  const uLines = [], vLines = [];
  for (let i = 0; i <= cols; i++) uLines.push(-F + i * pitchU);
  for (let j = 0; j <= rows; j++) vLines.push(vBlock0 + j * pitchV);
  const midU = Math.floor(cols / 2), midV = Math.floor(rows / 2);
  const classU = (i) => (i === midU ? 'primary' : (i % 2 === 0 ? 'secondary' : 'tertiary'));
  const classV = (j) => (j === midV ? 'primary' : (j % 2 === 0 ? 'secondary' : 'tertiary'));
  const UCls = uLines.map((_, i) => classU(i));
  const VCls = vLines.map((_, j) => classV(j));
  const vSpan = 30; // 越出画幅一点，路画到边
  for (let i = 0; i <= cols; i++) {
    const pts = densify([[uLines[i], -F - vSpan], [uLines[i], F + vSpan]], 12.0);
    addRoad(pts, UCls[i], { name: nextRoadName(UCls[i], 'u') });
  }
  for (let j = 0; j <= rows; j++) {
    const pts = densify([[-F - 10, vLines[j]], [F + 10, vLines[j]]], 12.0);
    // 河带内的水平路不画（保留河岸）
    if (vLines[j] < vBlock0 - 5) continue;
    addRoad(pts, VCls[j], { name: nextRoadName(VCls[j], 'v') });
  }
  // ── 2) 斜向干道（1 条；大城 2 条）──
  const addDiag = (a0, off) => {
    const ux = Math.cos(a0), uy = Math.sin(a0), nx = -uy, ny = ux;
    const A = [nx * off - ux * F * 2.0, ny * off - uy * F * 2.0];
    const B = [nx * off + ux * F * 2.0, ny * off + uy * F * 2.0];
    // Liang-Barsky 裁到画幅 ±(F*1.03)
    const lim = F * 1.03;
    let t0 = 0, t1 = 1; const dx = B[0] - A[0], dy = B[1] - A[1];
    const pp = [-dx, dx, -dy, dy], qq = [A[0] + lim, lim - A[0], A[1] + lim, lim - A[1]];
    let ok = true;
    for (let k = 0; k < 4; k++) {
      if (Math.abs(pp[k]) < 1e-12) { if (qq[k] < 0) { ok = false; break; } continue; }
      const t = qq[k] / pp[k];
      if (pp[k] < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
    }
    if (!ok || t1 - t0 < 0.05) return;
    const a = [A[0] + dx * t0, A[1] + dy * t0], b = [A[0] + dx * t1, A[1] + dy * t1];
    const d = { ax: a[0], ay: a[1], bx: b[0], by: b[1], ux, uy, nx, ny, hw: 7.8 };
    C.diags.push(d);
    const pts = densify([a, b], 12.0);
    addRoad(pts, 'secondary', { name: nextRoadName('secondary', 'diag') });
  };
  addDiag(0.56 + rnd(-0.10, 0.10), (rnd(-0.10, 0.16)) * F);
  if (F >= 400) addDiag(-0.62 + rnd(-0.10, 0.10), (rnd(-0.14, 0.12)) * F);

  // ── 3) 河道 + 滨河绿带 ──
  buildCanal();

  // ── 4) 超街坊：专属 / 普通 ──
  const supers = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const u0 = uLines[i], u1 = uLines[i + 1], v0 = vLines[j], v1 = vLines[j + 1];
    // 2026-12-31：专属超街坊原先直接拿网格单元（路中心线）当场地，pad ≤8m < 干道半宽（8.8m）
    // → 场地/地标楼压进周边道路。这里先按四条边界路的半宽再内缩 1m，和普通街坊 innerBase 同口径。
    const inner = [u0 + ROAD_HALF[UCls[i]] + 1.0, v0 + ROAD_HALF[VCls[j]] + 1.0, u1 - ROAD_HALF[UCls[i + 1]] - 1.0, v1 - ROAD_HALF[VCls[j + 1]] - 1.0];
    supers.push({ i, j, rect: [u0, v0, u1, v1], inner, cx: (u0 + u1) / 2, cy: (v0 + v1) / 2, ring: Math.hypot((u0 + u1) / 2, (v0 + v1) / 2) / F, special: null });
  }
  const DEFS = [['park', 0.20], ['civic', 0.30], ['mall', 0.38], ['university', 0.46], ['hospital', 0.42], ['industrial', 0.56], ['park2', 0.60], ['station', 0.50], ['stadium', 0.62], ['tv', 0.36]];
  const budget = clamp(supers.length - Math.max(2, Math.round(supers.length * 0.45)), 3, DEFS.length);
  const taken = new Set();
  let specialCount = 0;
  for (const [kind, target] of DEFS) {
    if (specialCount >= budget) break;
    let best = null, bs = -1e9;
    for (const sp of supers) {
      if (taken.has(sp)) continue;
      const sc = -Math.abs(sp.ring - target) * 3 + R() * 0.6;
      if (sc > bs) { bs = sc; best = sp; }
    }
    if (!best) break;
    taken.add(best);
    best.special = kind;
    specialCount++;
  }
  // 先建专属，再建普通（保证 hasIndustrialBlock 先确定）
  for (const sp of supers) {
    if (!sp.special) continue;
    if (sp.special === 'park') buildPark(sp.inner, false);
    else if (sp.special === 'park2') buildPark(sp.inner, true);
    else if (sp.special === 'civic') buildCivic(sp.inner);
    else if (sp.special === 'mall') buildMall(sp.inner);
    else if (sp.special === 'university') buildUniversity(sp.inner);
    else if (sp.special === 'hospital') buildHospital(sp.inner);
    else if (sp.special === 'industrial') { buildIndustrial(sp.inner); C.hasIndustrialBlock = true; }
    else if (sp.special === 'station') buildStation(sp.inner);
    else if (sp.special === 'stadium') buildStadium(sp.inner);
    else if (sp.special === 'tv') buildTvTower(sp.inner);
  }
  for (const sp of supers) {
    if (sp.special) continue;
    processRegularSuperblock(sp, UCls, VCls);
  }
  C.curBlock = null;

  // ── 5) 公交站 / 地铁站（按画幅缩放，位置沿用样张的相对落点）──
  {
    const kp = F / 700;
    const busPts = [[-0.10, 0.21], [-0.10, -0.03], [-0.10, 0.43], [-0.10, -0.69], [0.27, -0.36], [1.01, 0.24], [0.64, -0.09], [-0.47, 0.29], [0.33, -0.33]];
    const words = shuffled(['望江', '云栖', '青禾', '学府', '和平', '世纪', '澄江', '滨河', '东港', '南湖', '北辰', '锦绣']);
    for (let k = 0; k < busPts.length; k++) {
      const [u, v] = busPts[k];
      addPoi('bus', words[k % words.length] + '公交站', [u * 700 * kp, v * 700 * kp], 8);
    }
    const metroPts = [[0.59, 0.17, C.parkName], [-0.10, -0.17, null], [0.27, 0.53, null], [1.01, -0.5, null]];
    const roadNames = C.roadLabels.map((l) => l.text);
    for (let k = 0; k < metroPts.length; k++) {
      const [u, v, nm] = metroPts[k];
      const rr = roadNames[(k * 3 + 1) % Math.max(1, roadNames.length)] || '人民路';
      const stationName = nm ? (nm.replace(/公园|湖|池/, '') + '公园站') : (rr.replace(/大道|路|街|巷/, '') + '站');
      addPoi('railway_metro', stationName, [u * 700 * kp, v * 700 * kp], 2);
    }
  }

  // ── 6) 普通 POI（沿商业/老城/住宅/办公/园区建筑落点）──
  const CATS_COMM = [['restaurant', '餐厅', 13], ['cafe', '咖啡', 12], ['fast_food', '快餐', 9], ['bakery', '面包房', 6], ['grocery', '超市', 6], ['clothing_store', '服饰', 7], ['shop', '生活馆', 8], ['bank', '银行', 5], ['pharmacy', '药房', 5], ['lodging', '酒店', 4], ['cinema', '影城', 2], ['florist', '花艺', 4], ['ice_cream', '甜品', 5], ['hairdresser', '美发', 4], ['furniture', '家居', 3], ['doctors', '诊所', 3]];
  const CATS_OLD = [['restaurant', '面馆', 9], ['fast_food', '小吃', 10], ['cafe', '咖啡馆', 5], ['bakery', '糕点', 5], ['grocery', '杂货店', 7], ['pharmacy', '药房', 3], ['florist', '花店', 3], ['laundry', '洗衣店', 3], ['hairdresser', '理发店', 3], ['shop', '布艺店', 4], ['ice_cream', '糖水铺', 3]];
  const CATS_RES = [['grocery', '生鲜', 8], ['cafe', '咖啡', 5], ['bakery', '面包房', 5], ['pharmacy', '药房', 6], ['laundry', '洗衣', 5], ['hairdresser', '美发', 4], ['florist', '花店', 3], ['doctors', '社区诊所', 3], ['shop', '便利店', 7]];
  const CATS_OFF = [['bank', '银行', 6], ['cafe', '咖啡', 6], ['post', '邮政所', 2], ['parking', '停车场', 4], ['information', '服务中心', 2], ['restaurant', '餐厅', 4]];
  const CATS_IND = [['cafe', '咖啡', 4], ['shop', '买手店', 3], ['commercial', '设计事务所', 3], ['restaurant', '食堂', 2], ['parking', '停车场', 2]];
  const catsBy = { comm: CATS_COMM, old: CATS_OLD, res: CATS_RES, office: CATS_OFF, ind: CATS_IND };
  const keepProb = { comm: 0.55, old: 0.80, res: 0.22, office: 0.55, ind: 0.30 };
  const pickWeighted = (cats) => {
    const tot = cats.reduce((s, c) => s + c[2], 0);
    const r = R() * tot;
    let acc = 0;
    for (const c of cats) { acc += c[2]; if (r <= acc) return c; }
    return cats[cats.length - 1];
  };
  const uniquePoiName = (base) => {
    if (!C.usedPoiNames.has(base)) { C.usedPoiNames.add(base); return base; }
    for (let k = 0; k < 6; k++) {
      const w2 = C.shopWord();
      const alt = w2 + base.replace(/^.{2}/, '');
      if (!C.usedPoiNames.has(alt)) { C.usedPoiNames.add(alt); return alt; }
    }
    return null;
  };
  const bankWords = ['云港银行', '澄江农商银行', '云港工商银行'];
  const bankSub = ['澄江支行', '学府路支行', '世纪大道支行'];
  for (const sp of C.poiSpots) {
    if (R() > (keepProb[sp.kind] || 0.2)) continue;
    const cat = pickWeighted(catsBy[sp.kind] || CATS_RES);
    const cls = cat[0], label = cat[1];
    let nm;
    if (cls === 'bank') nm = choice(bankWords) + choice(bankSub);
    else if (cls === 'parking') nm = choice(['中央公园', '云港中心', '市民中心', '学府路', '滨河']) + '停车场';
    else if (cls === 'post') nm = C.cityShort + '邮政所';
    else nm = C.shopWord() + label;
    const uniq = uniquePoiName(nm);
    if (!uniq) continue;
    let rank = ri(7, 15);
    if (cls === 'cafe' || cls === 'restaurant' || cls === 'grocery' || cls === 'bank') rank = ri(7, 11);
    addPoiDoc(cls, uniq, sp.x, sp.y, rank);
  }
  // 补足下限（小城/低人口也保证 ≥130 个 POI，全景圆标才有东西可避让）
  if (C.pois.length < 132) {
    const spotsAll = C.poiSpots.slice();
    let guard = 0;
    while (C.pois.length < 132 && spotsAll.length && guard++ < 600) {
      const sp = spotsAll[(guard * 37) % spotsAll.length];
      const cat = pickWeighted(CATS_RES.concat(CATS_COMM));
      const nm = uniquePoiName(C.shopWord() + cat[1]);
      if (!nm) continue;
      addPoiDoc(cat[0], nm, sp.x + rnd(-3, 3), sp.y + rnd(-3, 3), ri(7, 15));
    }
  }

  // ── 7) 片区名 / 城名 / 路名 / POI 小字标注 ──
  const addLabel = (obj) => {
    const l = { id: uq(fnvId('label', [obj.x, obj.y, C.labelSeq++])), ...obj, x: round2(obj.x), y: round2(obj.y) };
    C.labels.push(l);
    return l;
  };
  addLabel({ text: C.cityLabelName, kind: 'city', presetKey: 'city', x: 0, y: F * 0.9 });
  const placeDefs = [
    [-0.66, 0.56, 'suburb', '老城厢'], [0.36, -0.30, 'suburb', '中央商务区'], [0.40, 0.34, 'neighbourhood', '镜湖街道'],
    [0.60, 0.58, 'neighbourhood', '云栖坊'], [-0.62, 0.14, 'neighbourhood', '青禾里'], [-0.56, -0.24, 'neighbourhood', '澄江里'],
    [0.58, -0.26, 'neighbourhood', '望江里'], [-0.60, -0.40, 'neighbourhood', '创意园'], [0.18, -0.90, 'neighbourhood', '南岸'],
    [0.60, 0.18, 'neighbourhood', '东港社区'],
  ];
  for (const [fx, fy, cls, nm] of placeDefs) {
    let [x, y] = toDoc(fx * F, fy * F);
    x = clamp(x, -F + 14, F - 14); y = clamp(y, -F + 14, F - 14);
    addLabel({ text: nm, kind: 'ward', mapClass: cls, x, y, presetKey: 'region' });
  }
  for (const rl of C.roadLabels) {
    addLabel({ text: rl.text, kind: 'street', presetKey: rl.roadClass === 'arterial' ? 'village' : 'village', x: rl.x, y: rl.y, roadId: rl.roadId, roadClass: rl.roadClass });
  }
  // POI 小字（Canvas2D 兜底/搜索用；MapLibre 自己按 rank/zoom 显示 POI 名）
  const poiForLabel = C.pois.slice().sort((a, b) => (a.rank - b.rank) || (a.id < b.id ? -1 : 1)).slice(0, 110);
  for (const p of poiForLabel) addLabel({ text: p.name, kind: 'poi', presetKey: 'building', x: p.x, y: p.y });

  // ── 8) 片区（兼容旧 districts 结构）──
  {
    const ddefs = [[0.02, 0.12, 'market', 1.25], [0.30, 0.34, 'civic', 0.9], [-0.34, 0.30, 'res', 0.82], [-0.34, -0.24, 'craft', 0.75], [0.36, -0.22, 'res', 0.82], [0, -0.80, 'garden', 0.45]];
    ddefs.forEach(([fx, fy, use, dens], i) => {
      const [x, y] = toDoc(fx * F, fy * F);
      C.districts.push({ id: uq(fnvId('d', [x, y, i])), cx: round2(x), cy: round2(y), ang: Math.round(ang * 1000) / 1000, dens, use });
    });
  }

  const water = {
    rivers: C.rivers,
    tributaries: [],
    lakes: C.lakes,
    morph: { islands: [], braids: [], wetlands: [], piers: [] },
  };
  const roads = C.roads, blocks = C.blocks, parcels = C.parcels, bridges = C.bridges, districts = C.districts;
  const meta = {
    proto: { halfPx: 640, origin: [820, 560], scale: extent / 640 },
    seedInt,
    curvature: 0.25,
    density: clamp(60 / roadSep, 0.55, 1.9),
    generator: 'cityModern (移植 gen_city · 现代矢量街区)',
    generatorVersion: 7,
    rectified: true,
    pop,
    era: 'modern',
    eraName: MODERN_ERA.name,
    style: reqStyle,
    styleLabel: reqStyle === 'auto' ? '自动' : reqStyle,
    styleFamilies: reqStyle === 'auto' ? ['office', 'commercial', resStyle, 'industrial'] : [reqStyle],
  };
  const roadByGrade = roads.reduce((m, r) => { m[r.grade] = (m[r.grade] || 0) + 1; return m; }, {});
  const stats = {
    roads: roads.length, roadByGrade, blocks: blocks.length, parcels: parcels.length,
    districts: districts.length, lakes: C.lakes.length, bridges: bridges.length,
    sites: blocks.filter((b) => b.site).length, pois: C.pois.length, labels: C.labels.length,
    era: 'modern', style: reqStyle,
  };
  // 清理生成期临时字段
  for (const b of blocks) delete b._loc;
  const out = {
    layers: {
      water, roads, blocks, parcels, country: { blocks: [], hamlets: [] },
      walls: [], landmarks: [], bridges, districts, pois: C.pois, labels: C.labels,
      street: { trees: [], crosswalks: [], busStops: [], channel: { flares: [], islands: [] } },
    },
    meta: { ...meta, stats },
    stats,
  };
  C = null; R = null;
  return out;
}
