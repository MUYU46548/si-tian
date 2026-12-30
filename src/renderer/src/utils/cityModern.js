/**
 * cityModern.js —— 现代城生成器（2026-12-30 重写：现代矢量街区图）
 *
 * 画风基线（问卷 1230-现代城画风重做-4问 已签收）：当代普通城市、OSM / 高德城市档。
 * 结构从“椭圆形街区 + 15m 小格塞 OFMP 模板”换成：
 *   路网先行 → 街坊（斜向大道真的切街坊） → 按用地沿街排楼 → 预留地标场地。
 *   - 画面铺满画框（不再裁成椭圆孤岛）；
 *   - 主街 8m / 主干 13m + 两条斜向大道，斜大道切出真实朝街的街坊；
 *   - 住宅：沿街一排排 8–14m 宽的排屋 / 板楼 + 内院绿地（yardPoly）；不再每 15m 一个模板；
 *   - 商务核心：沿街商业裙楼 + 街坊内部 1–4 栋塔楼（高楼层，给真阴影）；
 *   - 工业：大跨厂房 + 堆场；
 *   - 地标：先占整块街坊（block.site），由 cityPlaces 落成有 plot 的真场地（车站/体育场/医院/大学/商场/市政厅/图书馆/电视塔/两个公园），不再把 18×12m 小图标钉在楼上；
 *   - auto 风格按用地固定：办公 office / 商业 commercial / 工业 industrial / 一种住宅母题（全城统一，不再同街混 5 套）。
 *
 * 兼容：仍输出 cityDoc 同构 layers（water/roads/blocks/parcels/districts/country/walls/landmarks/bridges/street），
 * 建筑仍是 parcels（flat:true + floors + style + kind + tone），同 seed 同参数逐字节一致。
 */
import { ihash, parcelSeedInt } from './cityParcels.js';
import { OFMP_STYLE_TEMPLATES } from './ofmpStyles.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const TAU = Math.PI * 2;

export const MODERN_ERA = { key: 'modern', name: '现代城' };
/** 现代城道路宽度（m）：渲染层 MODERN_ROAD_RENDER 与此同步 */
export const MODERN_ROAD_W = { arterial: 13, main: 8, lane: 5, river: 4.4, outer: 5, highway: 15 };
const SIDEWALK_PAD = 1.6;   // 街坊边离路缘的人行道 + 退线

const STYLE_KEYS = Object.keys(OFMP_STYLE_TEMPLATES);
const RES_POOL = ['china', 'mixed-residential', 'north-america', 'europe', 'japan'];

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
const round2 = (v) => Math.round(v * 100) / 100;
const r2 = (p) => [round2(p[0]), round2(p[1])];

// ── 凸多边形几何工具（全部在“局部网格坐标 (u,v)”里做，最后 toDoc 贴到文档）──
function signedArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}
const polyAreaAbs = (poly) => Math.abs(signedArea(poly));
function ensureCCW(poly) { return signedArea(poly) < 0 ? poly.slice().reverse() : poly; }
function centroidOf(poly) {
  let x = 0, y = 0;
  for (const p of poly) { x += p[0]; y += p[1]; }
  return [x / poly.length, y / poly.length];
}
function bboxOf(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (((a[1] > y) !== (b[1] > y)) && (x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])) inside = !inside;
  }
  return inside;
}
/** 点到凸多边形各边的最小内距（CCW 为正） */
function convexEdgeDist(poly, x, y) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const d = (dx * (y - a[1]) - dy * (x - a[0])) / L; // CCW 内侧为正
    if (d < best) best = d;
  }
  return best;
}
function polyInsideWithMargin(polyCCW, inner, margin = 0) {
  for (const p of inner) if (convexEdgeDist(polyCCW, p[0], p[1]) < margin) return false;
  return true;
}
/** 凸多边形对半平面保留（origin + normal 一侧 >= 0） */
function clipHalfPlane(poly, origin, normal) {
  const out = [];
  const s = (p) => (p[0] - origin[0]) * normal[0] + (p[1] - origin[1]) * normal[1];
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    const sa = s(A), sb = s(B);
    if (sa >= -1e-7) out.push(A);
    if ((sa > 1e-7 && sb < -1e-7) || (sa < -1e-7 && sb > 1e-7)) {
      const t = sa / (sa - sb);
      out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
    }
  }
  return out;
}
function clipRect(poly, F) {
  let p = poly;
  p = clipHalfPlane(p, [-F, 0], [1, 0]);
  p = clipHalfPlane(p, [F, 0], [-1, 0]);
  p = clipHalfPlane(p, [0, -F], [0, 1]);
  p = clipHalfPlane(p, [0, F], [0, -1]);
  return p;
}
/** 去掉斜向大道走廊（局部坐标：过 p0、法线 n 的带状 |dist| < hw） */
function clipCorridor(poly, p0, n, hw) {
  const plus = clipHalfPlane(poly, [p0[0] + n[0] * hw, p0[1] + n[1] * hw], n);
  const minus = clipHalfPlane(poly, [p0[0] - n[0] * hw, p0[1] - n[1] * hw], [-n[0], -n[1]]);
  return [plus, minus].filter((p) => p.length >= 3 && polyAreaAbs(p) > 1);
}
/** 凸多边形内缩 d（CCW）：用各边内移半平面裁大框求交，短边/斜切角不会像“逐角求交”那样自交 */
function insetConvex(polyCCW, d) {
  const bb = bboxOf(polyCCW);
  const pad = 12;
  let out = [[bb.x0 - pad, bb.y0 - pad], [bb.x1 + pad, bb.y0 - pad], [bb.x1 + pad, bb.y1 + pad], [bb.x0 - pad, bb.y1 + pad]];
  for (let i = 0; i < polyCCW.length; i++) {
    const a = polyCCW[i], b = polyCCW[(i + 1) % polyCCW.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const nx = -dy / L, ny = dx / L;   // CCW 内侧法线
    out = clipHalfPlane(out, [a[0] + nx * d, a[1] + ny * d], [nx, ny]);
    if (!out || out.length < 3) return null;
  }
  if (polyAreaAbs(out) <= 10) return null;
  return ensureCCW(out);
}
/** 让长边在 toDoc 扭曲后仍贴着弯道路缘 */
function subdivideEdges(poly, maxLen = 18) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.ceil(L / maxLen));
    for (let j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * (j / k), a[1] + (b[1] - a[1]) * (j / k)]);
  }
  return out;
}
/** 折线裁剪到方框 [-F,F]^2（Liang-Barsky 逐段） */
function clipPolyline(pts, box) {
  const [x0, y0, x1, y1] = box;
  const out = [];
  let cur = [];
  const clipSeg = (a, b) => {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const p = [-dx, dx, -dy, dy];
    const q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-12) { if (q[i] < 0) return null; continue; }
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return [[a[0] + dx * t0, a[1] + dy * t0], [a[0] + dx * t1, a[1] + dy * t1]];
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const seg = clipSeg(pts[i], pts[i + 1]);
    if (!seg) { if (cur.length > 1) out.push(cur); cur = []; continue; }
    if (!cur.length) cur.push(seg[0]);
    else {
      const last = cur[cur.length - 1];
      if (Math.hypot(last[0] - seg[0][0], last[1] - seg[0][1]) > 1e-6) { if (cur.length > 1) out.push(cur); cur = [seg[0]]; }
    }
    cur.push(seg[1]);
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** OFMP 模板 → 单栋建筑轮廓库（按风格；只取边长比例正常的单栋，用于沿街地块的多样外轮廓） */
function buildFootprintPool() {
  const pools = {};
  for (const sk of STYLE_KEYS) {
    const list = [];
    const tpls = (OFMP_STYLE_TEMPLATES[sk].templates || []).slice(0, 140);
    for (const t of tpls) {
      for (const b of t.buildings || []) {
        const ring = b.ring;
        if (!Array.isArray(ring) || ring.length < 4) continue;
        const bb = bboxOf(ring);
        if (!(bb.w > 0.05 && bb.h > 0.05)) continue;
        const asp = bb.w / bb.h;
        if (asp < 0.3 || asp > 3.2) continue;
        list.push({ ring, bb, asp });
      }
    }
    // 去重太胖/重复：最多保留 90 个
    pools[sk] = list.slice(0, 90);
  }
  return pools;
}

/** 在某建筑轮廓库里按目标长宽比挑一个，映射到局部矩形 [-W/2,W/2]×[-D/2,D/2] 内（局部坐标，y 为进深） */
function footprintInBox(pool, W, D, rnd, salt) {
  if (!pool || !pool.length) return null;
  const target = W / Math.max(1, D);
  let best = null, bs = 1e9;
  for (let k = 0; k < 5; k++) {
    const it = pool[Math.floor(rnd(salt, 120 + k, 121) * pool.length) % pool.length];
    const sc = Math.abs(Math.log((it.asp || 1) / target)) + rnd(salt, 122 + k, 123) * 0.35;
    if (sc < bs) { bs = sc; best = it; }
  }
  if (!best) return null;
  const { ring, bb } = best;
  const sc = Math.min((W * 0.94) / Math.max(0.01, bb.w), (D * 0.94) / Math.max(0.01, bb.h));
  const pts = ring.map((p) => [(p[0] - bb.cx) * sc, (p[1] - bb.cy) * sc]);
  const ar = signedArea(pts);
  if (Math.abs(ar) <= 0.2) return null;
  if (ar < 0) pts.reverse();
  return pts;
}

const STYLE_RES = {
  china: { w: [7.5, 11], d: [8.5, 10], gap: 0.8, floors: (r) => Math.round(4 + r * 3) },
  'mixed-residential': { w: [9, 13], d: [8.5, 10.5], gap: 1.1, floors: (r) => Math.round(4 + r * 5) },
  'north-america': { w: [8, 12], d: [8, 9.5], gap: 1.4, floors: (r) => Math.round(2 + r * 1.6) },
  europe: { w: [7.5, 10.5], d: [8.5, 10], gap: 0.6, floors: (r) => Math.round(3 + r * 3) },
  japan: { w: [7, 10], d: [7.5, 9.5], gap: 0.8, floors: (r) => Math.round(2 + r * 1.8) },
  industrial: { w: [14, 20], d: [12, 16], gap: 1.4, floors: () => 1 },
};
const DEFAULT_RES = STYLE_RES.china;

function defaultFloors(style, ringN, fh) {
  if (style === 'office') return Math.round(clamp((12 + fh * 36) * (1.28 - ringN * 0.62), 6, 56));
  if (style === 'commercial') return Math.round(clamp(3 + fh * 9, 3, 16));
  if (style === 'mixed-residential') return Math.round(clamp(4 + fh * 6, 4, 12));
  return Math.round(clamp(2 + fh * 3.2, 1, 8));
}

/**
 * 生成现代城（cityDoc.layers 同构）。
 * @param {{seed?:string, extent?:number, roadSep?:number, pop?:number, style?:string}} input
 */
export function generateModernCity(input = {}) {
  const seed = String(input.seed ?? 'city');
  const seedInt = parcelSeedInt(seed) >>> 0;
  const extent = Math.max(100, Number.isFinite(Number(input.extent)) ? Number(input.extent) : 300);
  const roadSep = Math.max(20, Number.isFinite(Number(input.roadSep)) ? Number(input.roadSep) : 60);
  const pop = clamp(Number.isFinite(Number(input.pop)) ? Number(input.pop) : 1, 0.15, 1);
  const reqStyle = STYLE_KEYS.includes(input.style) ? input.style : 'auto';
  const rnd = (i, j, t) => ihash(seedInt, i, j, t);
  const S = extent / 640;
  const F = extent * 0.985;
  const frameBox = [-F, -F, F, F];

  // 街道网格整体轻微旋转 + 低频平滑位移（缓弯，不像尺子画的棋盘，但不再把模板扭歪）
  const baseAng = (rnd(1, 2, 3) < 0.5 ? 0 : Math.PI / 2) + (rnd(3, 4, 5) - 0.5) * 0.20;
  const ca = Math.cos(baseAng), sa = Math.sin(baseAng);
  const rot = (u, v) => [u * ca - v * sa, u * sa + v * ca];
  const wAmp = extent * 0.026;
  const wPh = rnd(6, 7, 8) * TAU;
  const warp = (x, y) => [
    x + wAmp * (0.85 * Math.sin(y / (extent * 0.42) + wPh) + 0.25 * Math.sin((x + y) / (extent * 0.28) + 1.7)),
    y + wAmp * (0.85 * Math.sin(x / (extent * 0.46) + 2.1 + wPh * 0.5) + 0.25 * Math.cos((x - y) / (extent * 0.3) + 0.8)),
  ];
  const toDoc = (u, v) => { const p = rot(u, v); return warp(p[0], p[1]); };
  const mapPoly = (localPoly, maxLen = 18) => {
    const sub = subdivideEdges(localPoly, maxLen);
    return clipRect(sub.map(([u, v]) => r2(toDoc(u, v))), F);
  };

  // ── 路网：大街区（默认 300m 画幅 ≈ 6×6 街坊），主街 8m，每 3 条一条 13m 主干 ──
  const pitch = clamp(roadSep * 1.22, 64, 94) * (extent / 300);
  const nSpan = Math.ceil((extent * 1.55) / pitch) + 1;
  const lines = [];
  for (let i = -nSpan; i <= nSpan; i++) {
    const jit = (rnd(i, 17, 11) - 0.5) * pitch * 0.10;
    const pos = i * pitch + jit;
    if (Math.abs(pos) > extent * 1.58) continue;
    const ai = Math.abs(i);
    const grade = ai % 3 === 0 ? 'arterial' : (ai % 2 === 0 ? 'main' : 'lane');
    lines.push({ pos, grade, idx: i });
  }
  lines.sort((a, b) => a.pos - b.pos);
  if (!lines.some((l) => Math.abs(l.pos) < pitch * 0.25)) {
    lines.push({ pos: 0, grade: 'arterial', idx: 0 });
    lines.sort((a, b) => a.pos - b.pos);
  }
  const linesU = lines.slice();
  const linesV = lines.map((l) => ({ ...l, pos: l.pos + (rnd(l.idx, 19, 23) - 0.5) * pitch * 0.06 }));
  linesV.sort((a, b) => a.pos - b.pos);

  // ── 两条斜向大道（局部直线 → 旋转 → 裁到画框；街区会被它切出真实朝街的斜边）──
  const diagonals = [];
  {
    // 两条斜向大道从城心两侧穿过（离中心 ≥0.26e）：把斜切留给中外圈街坊，别把中心商务区切成碎三角
    const defs = [
      { ang: 0.60 + (rnd(11, 12, 13) - 0.5) * 0.10, off: extent * (0.30 + rnd(17, 18, 19) * 0.12) },
      { ang: -0.58 + (rnd(14, 15, 16) - 0.5) * 0.10, off: -extent * (0.27 + rnd(20, 21, 22) * 0.12) },
    ];
    for (const d of defs) {
      const ux = Math.cos(d.ang), uy = Math.sin(d.ang);
      const nx = -uy, ny = ux;
      const p0 = [nx * d.off, ny * d.off];
      const line = [];
      const L = extent * 2.1;
      for (let j = 0; j <= 30; j++) {
        const s = -L + (j / 30) * 2 * L;
        const [x, y] = toDoc(p0[0] + ux * s, p0[1] + uy * s);
        line.push([x, y]);
      }
      const segs = clipPolyline(line, frameBox);
      for (const seg of segs) {
        if (seg.length >= 2) {
          diagonals.push({
            p0, ux, uy, nx, ny, pts: seg,
            id: fnvId('road', [seg[0][0], seg[0][1], seg[seg.length - 1][0], seg[seg.length - 1][1], 9001]),
          });
        }
      }
    }
  }

  // ── 河（城南一侧横穿画幅；两岸留街坊）──
  const riverLocal = [];
  const riverWs = [];
  const riverPhase = rnd(31, 32, 33) * TAU;
  const riverOff = -(extent * 0.58) + (rnd(35, 36, 37) - 0.5) * extent * 0.08;
  for (let k = 0; k <= 36; k++) {
    const u = -extent * 1.55 + (k / 36) * extent * 3.1;
    const v = riverOff + Math.sin(u / (extent * 0.9) + riverPhase) * extent * 0.042 + Math.sin(u / (extent * 0.38) + 1.3) * extent * 0.016;
    riverLocal.push([u, v]);
    riverWs.push((30 + 8 * Math.sin(u / (extent * 0.55) + 0.9) + 3 * (rnd(k, 41, 42) - 0.5)) * (extent / 300));
  }
  const riverDoc = riverLocal.map(([u, v]) => r2(toDoc(u, v)));
  const riverSegs = [];
  for (let i = 0; i + 1 < riverDoc.length; i++) {
    riverSegs.push({ a: riverDoc[i], b: riverDoc[i + 1], wa: riverWs[i], wb: riverWs[i + 1] });
  }
  const riverDistAt = (x, y) => {
    let best = 1e9, half = 15;
    for (const s of riverSegs) {
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1];
      const L2 = dx * dx + dy * dy || 1e-9;
      const t = clamp(((x - s.a[0]) * dx + (y - s.a[1]) * dy) / L2, 0, 1);
      const d = Math.hypot(x - (s.a[0] + dx * t), y - (s.a[1] + dy * t));
      if (d < best) { best = d; half = (s.wa + (s.wb - s.wa) * t) / 2; }
    }
    return { d: best, half };
  };
  const nearRiver = (x, y, pad = 0) => { const q = riverDistAt(x, y); return q.d < q.half + pad; };

  // ── 道路：网格线 + 斜向大道（裁剪到画框）──
  const roads = [];
  const roadRuns = [];
  const pushRoad = (pts, grade) => {
    if (!Array.isArray(pts) || pts.length < 2) return;
    const a = pts[0], b = pts[pts.length - 1];
    const id = fnvId('road', [a[0], a[1], b[0], b[1], MODERN_ROAD_W[grade] || 8]);
    const clean = pts.map(r2);
    const road = { id, grade, pts: clean, w: MODERN_ROAD_W[grade] || 8 };
    roads.push(road);
    roadRuns.push(road);
  };
  for (const l of linesU) {
    const pts = [];
    const span = extent * 1.62;
    for (let j = 0; j <= 26; j++) {
      const [x, y] = toDoc(l.pos, -span + (j / 26) * 2 * span);
      pts.push([x, y]);
    }
    for (const seg of clipPolyline(pts, frameBox)) pushRoad(seg, l.grade);
  }
  for (const l of linesV) {
    const pts = [];
    const span = extent * 1.62;
    for (let j = 0; j <= 26; j++) {
      const [x, y] = toDoc(-span + (j / 26) * 2 * span, l.pos);
      pts.push([x, y]);
    }
    for (const seg of clipPolyline(pts, frameBox)) pushRoad(seg, l.grade);
  }
  for (const d of diagonals) pushRoad(d.pts, 'arterial');

  // ── 跨河桥：路穿水段（加密采样找连续段）──
  const bridges = [];
  for (const r of roadRuns) {
    // 加密路点到 ~6m 步长
    const dense = [];
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(L / 6));
      for (let k = 0; k < n; k++) dense.push([a[0] + (b[0] - a[0]) * (k / n), a[1] + (b[1] - a[1]) * (k / n)]);
    }
    dense.push(r.pts[r.pts.length - 1]);
    let i = 0;
    while (i < dense.length) {
      if (!nearRiver(dense[i][0], dense[i][1], 0.6)) { i++; continue; }
      let j = i;
      while (j + 1 < dense.length && nearRiver(dense[j + 1][0], dense[j + 1][1], 0.6)) j++;
      const a0 = Math.max(0, i - 1), b0 = Math.min(dense.length - 1, j + 2);
      const seg = dense.slice(a0, b0 + 1);
      if (seg.length >= 2) {
        const p0 = seg[0], p1 = seg[seg.length - 1];
        bridges.push({ id: fnvId('cross', [p0[0], p0[1], p1[0], p1[1]]), kind: 'cross', grade: r.grade, water: 'water', pts: seg.map(r2) });
      }
      i = j + 1;
    }
  }

  // ── 片区（6 个：商务 / 政务文化 / 居住 ×2 / 工业 / 滨河绿带）──
  const districts = [];
  {
    const defs = [
      { cx: 0, cy: 0, use: 'market', dens: 1.25 },
      { cx: extent * 0.36, cy: extent * 0.30, use: 'civic', dens: 0.9 },
      { cx: -extent * 0.42, cy: extent * 0.28, use: 'res', dens: 0.82 },
      { cx: -extent * 0.44, cy: -extent * 0.30, use: 'craft', dens: 0.75 },
      { cx: extent * 0.42, cy: -extent * 0.32, use: 'res', dens: 0.82 },
      { cx: 0, cy: riverOff * 0.86, use: 'garden', dens: 0.45 },
    ];
    defs.forEach((d, i) => {
      districts.push({
        id: fnvId('d', [d.cx, d.cy, i]),
        cx: round2(d.cx), cy: round2(d.cy),
        ang: Math.round(baseAng * 1000) / 1000, dens: d.dens, use: d.use,
      });
    });
  }
  const districtAt = (x, y) => {
    let best = 0, bd = 1e18;
    for (let i = 0; i < districts.length; i++) {
      const d = districts[i];
      const dd = (d.cx - x) ** 2 + (d.cy - y) ** 2;
      if (dd < bd) { bd = dd; best = i; }
    }
    return { i: best, d: districts[best] };
  };

  // 现代城水：主河 + 无随机湖（公园水体由地标画在 plot 内）
  const water = {
    rivers: [{ id: 'river-0', pts: riverDoc, ws: riverWs.map((w) => round2(w)), w: round2(riverWs.reduce((s, v) => s + v, 0) / riverWs.length) }],
    tributaries: [],
    lakes: [],
    morph: { islands: [], braids: [], wetlands: [], piers: [] },
  };

  // ── 街坊（网格单元内缩路缘 → 被斜向大道切 → 裁到画框）──
  const usedIds = new Set();
  const uniq = (base) => {
    let id = base, k = 2;
    while (usedIds.has(id)) id = `${base}-${k++}`;
    usedIds.add(id);
    return id;
  };
  const halfAt = (arr, idx) => (MODERN_ROAD_W[arr[idx] ? arr[idx].grade : 'main'] || 8) / 2;
  const blocks = [];
  const internal = new Map(); // blockId → { loc: locPoly, frameSafe, riverSafe }
  const diagHw = MODERN_ROAD_W.arterial / 2 + SIDEWALK_PAD;

  for (let ui = 0; ui + 1 < linesU.length; ui++) {
    const u0 = linesU[ui].pos, u1 = linesU[ui + 1].pos;
    const iu0 = u0 + halfAt(linesU, ui) + SIDEWALK_PAD;
    const iu1 = u1 - halfAt(linesU, ui + 1) - SIDEWALK_PAD;
    if (iu1 - iu0 < 16) continue;
    for (let vi = 0; vi + 1 < linesV.length; vi++) {
      const v0 = linesV[vi].pos, v1 = linesV[vi + 1].pos;
      const iv0 = v0 + halfAt(linesV, vi) + SIDEWALK_PAD;
      const iv1 = v1 - halfAt(linesV, vi + 1) - SIDEWALK_PAD;
      if (iv1 - iv0 < 16) continue;
      // 整格在画框外就跳过
      const cellDoc = [[iu0, iv0], [iu1, iv0], [iu1, iv1], [iu0, iv1]].map(([u, v]) => toDoc(u, v));
      const cb = bboxOf(cellDoc);
      if (cb.x1 < -F - 4 || cb.x0 > F + 4 || cb.y1 < -F - 4 || cb.y0 > F + 4) continue;

      let pieces = [ensureCCW([[iu0, iv0], [iu1, iv0], [iu1, iv1], [iu0, iv1]])];
      for (const d of diagonals) {
        // 斜向大道在局部坐标里是直线：p0 + t·u；法线 n
        const next = [];
        for (const pc of pieces) next.push(...clipCorridor(pc, d.p0, [d.nx, d.ny], diagHw));
        pieces = next;
        if (!pieces.length) break;
      }
      for (const loc of pieces) {
        const locCCW = ensureCCW(loc);
        if (polyAreaAbs(locCCW) < 320) continue;
        const centerLoc = centroidOf(locCCW);
        const [cx, cy] = toDoc(centerLoc[0], centerLoc[1]);
        if (Math.abs(cx) > F + 4 || Math.abs(cy) > F + 4) continue;
        const mapped = mapPoly(locCCW, 16);
        if (!mapped || mapped.length < 3) continue;
        const poly = mapped.map(r2);
        if (signedArea(poly) < 0) poly.reverse();
        const area = polyAreaAbs(poly);
        if (area < 300) continue;
        const cDoc = centroidOf(poly);
        if (Math.abs(cDoc[0]) > F || Math.abs(cDoc[1]) > F) continue;
        const ringN = clamp(Math.hypot(cDoc[0], cDoc[1]) / Math.max(1, extent), 0, 1);
        const { i: dIdx, d } = districtAt(cDoc[0], cDoc[1]);
        let use = d.use;
        // 城心 0.25e 内一律算商务核心区（现代城必须有可读的 CBD，不靠随机落在哪个片区）
        if (ringN < 0.25 && use !== 'garden') use = 'market';
        const h1 = rnd(dIdx * 131 + Math.round(cDoc[0] * 3), Math.round(cDoc[1] * 3), 81);
        const h2 = rnd(Math.round(cDoc[0] * 3), Math.round(cDoc[1] * 3), 83);
        const rq = riverDistAt(cDoc[0], cDoc[1]);
        const nearR = rq.d < rq.half + 26;
        let cover = 'built';
        if (use === 'garden') cover = h1 < 0.45 ? 'park' : 'green';
        else if (nearR) cover = h1 < 0.5 ? 'park' : 'green';
        else if (h1 < 0.055) cover = h1 < 0.02 ? 'park' : 'green';
        if (cover !== 'built' && area < 500) cover = 'green';
        let landuse = use === 'market' ? 'cbd'
          : use === 'civic' ? 'civic'
          : use === 'craft' ? 'industrial'
          : 'res';
        if (cover !== 'built') landuse = 'park';
        const dens = Math.round(clamp(0.35 + d.dens * 0.5 * (1.15 - ringN * 0.5), 0.2, 1) * 100) / 100;
        const polyCenter = r2(centroidOf(poly));
        const id = uniq(fnvId('ward', [polyCenter[0], polyCenter[1], blocks.length]));
        const block = {
          id,
          poly,
          center: polyCenter,
          area: Math.round(area),
          tone: Math.round(h2 * 3) % 3,
          dens,
          cover,
          use,
          landuse,
          districtId: d.id,
          modern: true,
        };
        const birth = 0.04 + 0.20 * ringN + 0.08 * h2;
        if (cover === 'built' && pop < birth) block.vacant = true;
        // 是否整块在画框内（地标只能落在完整街坊上）；是否整块离河（不让地标草地盖到河面）
        const cornersSafe = locCCW.every(([u, v]) => { const p = toDoc(u, v); return Math.abs(p[0]) < F * 0.96 && Math.abs(p[1]) < F * 0.96; });
        const riverSafe = locCCW.every(([u, v]) => { const p = toDoc(u, v); const q = riverDistAt(p[0], p[1]); return q.d > q.half + 3.2; });
        internal.set(id, { loc: locCCW, frameSafe: cornersSafe, riverSafe, centerLoc });
        blocks.push(block);
      }
    }
  }

  // ── 地标场地：先占整块街坊，避免普通楼压进去 ──
  const usedSites = new Set();
  const sites = [];
  const pickSite = (kind, sub, targetRing, minArea, opts = {}) => {
    let best = null, bs = -1e9;
    for (const b of blocks) {
      if (usedSites.has(b.id)) continue;
      const it = internal.get(b.id);
      if (!it || !it.frameSafe) continue;
      if (b.vacant) continue;
      if (opts.wantCover && b.cover !== opts.wantCover) continue;
      if (opts.noCover && b.cover === opts.noCover) continue;
      if (opts.avoidCbd && b.landuse === 'cbd') continue;
      if (!opts.allowPark && b.cover !== 'built') continue;
      if (opts.requireRiverSafe && !it.riverSafe) continue;
      if (opts.nearRiver) {
        const q = riverDistAt(b.center[0], b.center[1]);
        if (!(q.d < q.half + 46) || !it.riverSafe) continue;
      } else if (opts.farRiver) {
        const q = riverDistAt(b.center[0], b.center[1]);
        if (!(q.d > q.half + 55)) continue;
      }
      if ((b.area || 0) < minArea) continue;
      const ring = Math.hypot(b.center[0], b.center[1]) / extent;
      const score = -Math.abs(ring - targetRing) * 3 + Math.min(1, (b.area || 0) / (minArea * 2)) * 0.5
        + rnd(Math.round(b.center[0]), Math.round(b.center[1]), 707) * 0.35;
      if (score > bs) { bs = score; best = b; }
    }
    if (!best) return null;
    usedSites.add(best.id);
    const it = internal.get(best.id);
    // 地标局部朝向：沿街坊第一条边（≈ baseAng + 微旋转）
    let ang = baseAng;
    let bestLen = 0;
    for (let i = 0; i < best.poly.length; i++) {
      const a = best.poly[i], c = best.poly[(i + 1) % best.poly.length];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L > bestLen) { bestLen = L; ang = Math.atan2(c[1] - a[1], c[0] - a[0]); }
    }
    // 以 ang 为轴算局部包围盒（plot 的长宽）
    const ca2 = Math.cos(ang), sa2 = Math.sin(ang);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of best.poly) {
      const dx = p[0] - best.center[0], dy = p[1] - best.center[1];
      const lx = dx * ca2 + dy * sa2, ly = -dx * sa2 + dy * ca2;
      if (lx < x0) x0 = lx; if (lx > x1) x1 = lx;
      if (ly < y0) y0 = ly; if (ly > y1) y1 = ly;
    }
    const w = Math.max(20, x1 - x0), h = Math.max(20, y1 - y0);
    best.site = { kind, ...(sub ? { sub } : {}), ang: Math.round(ang * 1000) / 1000, w: round2(w), h: round2(h) };
    if (kind === 'park') { best.cover = 'park'; best.use = 'garden'; best.landuse = 'park'; delete best.vacant; }
    else {
      best.landuse = (kind === 'mall' || kind === 'tower') ? 'cbd'
        : (kind === 'station' || kind === 'hospital' || kind === 'university' || kind === 'stadium' || kind === 'civic' || kind === 'library') ? 'civic'
        : best.landuse;
      delete best.vacant;
    }
    sites.push({ id: best.id, kind, sub });
    return best;
  };
  pickSite('park', 'central', 0.10, 1900, { farRiver: true, allowPark: true, wantCover: 'built', avoidCbd: true });
  pickSite('park', 'riverside', 0.55, 1300, { nearRiver: true, allowPark: true, anyCover: true });
  pickSite('civic', '', 0.22, 1600, { allowPark: false, avoidCbd: true });
  pickSite('tower', '', 0.18, 900, { allowPark: false });
  pickSite('mall', '', 0.30, 1600, { allowPark: false });
  pickSite('stadium', '', 0.52, 1900, { allowPark: false, avoidCbd: true });
  pickSite('station', '', 0.55, 1800, { allowPark: false, avoidCbd: true });
  pickSite('hospital', '', 0.44, 1400, { allowPark: false, avoidCbd: true });
  pickSite('university', '', 0.66, 1900, { allowPark: false, avoidCbd: true });
  pickSite('library', '', 0.40, 1200, { allowPark: false, avoidCbd: true });

  // ── 建筑轮廓库 + 风格 ──
  const footprints = buildFootprintPool();
  const resStyle = reqStyle !== 'auto'
    ? reqStyle
    : (rnd(201, 202, 203) < 0.52 ? 'china'
      : rnd(204, 205, 206) < 0.42 ? 'mixed-residential'
        : rnd(207, 208, 209) < 0.4 ? 'north-america'
          : rnd(210, 211, 212) < 0.5 ? 'europe' : 'japan');
  const styleFor = (lu) => {
    if (reqStyle !== 'auto') return reqStyle;
    if (lu === 'cbd') return 'office';
    if (lu === 'civic') return 'office';
    if (lu === 'industrial') return 'industrial';
    return resStyle;
  };

  const parcels = [];
  const parcelsTmp = []; // 与 parcels 同步的局部多边形（排树避让用）
  const usedParcelSalt = new Map();
  const addParcel = (block, localPoly, info) => {
    const docPolyRaw = localPoly.map(([u, v]) => toDoc(u, v));
    const cc = centroidOf(docPolyRaw);
    if (Math.abs(cc[0]) > F - 1.5 || Math.abs(cc[1]) > F - 1.5) return false;
    // 避河：任一顶点或中心进水/太贴岸 → 不放
    if (nearRiver(cc[0], cc[1], 1.5)) return false;
    for (const q of docPolyRaw) if (nearRiver(q[0], q[1], 0.8)) return false;
    const poly = clipRect(docPolyRaw.map(r2), F);
    if (poly.length < 3) return false;
    const area = polyAreaAbs(poly);
    if (area < 6) return false;
    if (signedArea(poly) < 0) poly.reverse();
    const floors = Math.max(1, Math.round(info.floors || 1));
    const cdb = [round2(cc[0]), round2(cc[1])];
    let salt = (block._salt = (block._salt || 0) + 1);
    const id = uniq(fnvId('bld', [cdb[0], cdb[1], salt]));
    const parcel = {
      id, blockId: block.id, poly: poly.map(r2), flat: true,
      floors, height: Math.round(floors * 3.2 * 10) / 10,
      style: info.style || 'auto', kind: info.kind || 'yes',
      tone: Math.round((info.tone ?? 0.5) * 3) % 3,
    };
    parcels.push(parcel);
    parcelsTmp.push({ blockId: block.id, local: localPoly, doc: poly });
    return true;
  };

  // 沿一条街坊边排地块（局部坐标）：朝街、间距均匀但有抖动；每块一栋房
  const placeRows = (block, locCCW, cfg) => {
    const n = locCCW.length;
    const cLoc = centroidOf(locCCW);
    const halfDepth = cfg.depth[1];
    for (let ei = 0; ei < n; ei++) {
      const a = locCCW[ei], b = locCCW[(ei + 1) % n];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const L = Math.hypot(ex, ey);
      if (L < cfg.width[0] * 2 + 4) continue;
      const ux = ex / L, uy = ey / L;
      let nx = -uy, ny = ux;
      // 朝街坊内部
      if ((cLoc[0] - a[0]) * nx + (cLoc[1] - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
      const margin = Math.min(L * 0.22, halfDepth + 1.0);
      let t = margin + rnd(Math.round(a[0] * 3), Math.round(a[1] * 3), 301 + block.tone) * 1.2;
      let guard = 0;
      while (t < L - margin && guard++ < 24) {
        const fw = cfg.width[0] + rnd(Math.round(a[0] * 7 + t), Math.round(a[1] * 7), 303) * (cfg.width[1] - cfg.width[0]);
        if (t + fw > L - margin) break;
        const fd = cfg.depth[0] + rnd(Math.round(b[0] * 5), Math.round(b[1] * 5 + t), 307) * (cfg.depth[1] - cfg.depth[0]);
        const gap = cfg.gap;
        const W = Math.max(4, fw - gap), D = Math.max(6, fd);
        const setback = 0.65;
        const cxL = a[0] + ux * (t + fw / 2) + nx * (setback + D / 2);
        const cyL = a[1] + uy * (t + fw / 2) + ny * (setback + D / 2);
        const salt = Math.round((a[0] + t) * 13 + ei * 17) + 5;
        let foot = null;
        if (rnd(salt, 311, 313) < 0.62) {
          const fp = footprintInBox(footprints[cfg.style] || footprints.china, W, D, rnd, salt);
          if (fp) {
            foot = fp.map(([q0, q1]) => [cxL + ux * q0 + nx * q1, cyL + uy * q0 + ny * q1]);
          }
        }
        if (!foot) {
          foot = [
            [cxL - ux * W / 2 - nx * D / 2, cyL - uy * W / 2 - ny * D / 2],
            [cxL + ux * W / 2 - nx * D / 2, cyL + uy * W / 2 - ny * D / 2],
            [cxL + ux * W / 2 + nx * D / 2, cyL + uy * W / 2 + ny * D / 2],
            [cxL - ux * W / 2 + nx * D / 2, cyL - uy * W / 2 + ny * D / 2],
          ];
        }
        if (!polyInsideWithMargin(locCCW, foot, 0.25)) { t += fw + cfg.gap; continue; }
        const fh = rnd(salt, 317, 319);
        const floors = cfg.floors(fh);
        addParcel(block, foot, { style: cfg.style, floors, kind: cfg.kind || 'yes', tone: rnd(salt, 321, 323) });
        t += fw + cfg.gap;
      }
    }
  };

  // 塔楼 + 沿街商业裙楼（商务核心 / 显式 office,commercial）
  const placeTowerBlock = (block, locCCW, opts) => {
    const ringN = clamp(Math.hypot(block.center[0], block.center[1]) / extent, 0, 1);
    const stripDepth = opts.strips ? opts.stripDepth : 0;
    if (opts.strips) {
      const cfg = {
        style: opts.stripStyle, width: [10, 18], depth: [Math.max(7, stripDepth - 1.0), stripDepth],
        gap: 1.0, floors: (r) => Math.round(2 + r * 2.2), kind: 'yes',
      };
      placeRows(block, locCCW, cfg);
    }
    const inner = insetConvex(locCCW, (opts.strips ? stripDepth + 1.2 : 3.0));
    if (!inner || polyAreaAbs(inner) < 160) return;
    const bb = bboxOf(inner);
    const targetN = clamp(Math.round(polyAreaAbs(inner) / (opts.density || 460)), 1, 4);
    const cInner = centroidOf(inner);
    // 候选点：四角（1/4、3/4 处）先放 → 放得下就是 2–4 栋塔楼组团；四角都放不下才退回正中 1 栋
    const cands = [];
    for (const fy of [0.25, 0.75]) for (const fx of [0.25, 0.75]) {
      const x = bb.x0 + fx * bb.w;
      const y = bb.y0 + fy * bb.h;
      if (convexEdgeDist(inner, x, y) < 4.2) continue;
      cands.push({ x, y, s: rnd(Math.round(fx * 100) + block.tone, Math.round(fy * 100), 441) });
    }
    cands.sort((a, b) => a.s - b.s);
    {
      const x = bb.x0 + 0.5 * bb.w, y = bb.y0 + 0.5 * bb.h;
      if (convexEdgeDist(inner, x, y) >= 4.2) cands.push({ x, y });
    }
    const placed = [];
    for (let ci = 0; ci < cands.length && placed.length < targetN; ci++) {
      const { x, y } = cands[ci];
      const salt = 401 + block.tone * 7 + ci * 19;
      const tw = 13.0 + rnd(salt, 419, 421) * 3.5;
      const td = 12.0 + rnd(salt, 423, 425) * 3.2;
      if (placed.some((q) => Math.hypot(q.x - x, q.y - y) < (q.r + Math.max(tw, td) * 0.5 + 2.0))) continue;
      const rect = [[x - tw / 2, y - td / 2], [x + tw / 2, y - td / 2], [x + tw / 2, y + td / 2], [x - tw / 2, y + td / 2]];
      if (!polyInsideWithMargin(inner, rect, 1.2)) continue;
      const fh = rnd(salt, 427, 429);
      const floors = opts.floors(ringN, fh);
      const ok = addParcel(block, rect, {
        style: opts.style, floors, kind: floors >= 12 ? 'tower' : 'yes', tone: rnd(salt, 431, 433),
      });
      if (ok) placed.push({ x, y, r: Math.max(tw, td) * 0.5 });
    }
  };

  // 工业：大跨厂房 + 堆场
  const placeShedBlock = (block, locCCW, styleKey) => {
    const inner = insetConvex(locCCW, 3.0);
    if (!inner) return;
    const bb = bboxOf(inner);
    const cols = clamp(Math.round(bb.w / 24), 1, 3);
    const rows = clamp(Math.round(bb.h / 22), 1, 3);
    const cw = bb.w / cols, ch = bb.h / rows;
    let any = false;
    for (let ci = 0; ci < cols; ci++) for (let cj = 0; cj < rows; cj++) {
      const salt = 501 + ci * 7 + cj * 3 + block.tone * 11;
      if (rnd(salt, 511, 513) < 0.10) continue;
      const w = Math.max(12, cw - (4.6 + rnd(salt, 515, 517) * 2.2));
      const d = Math.max(10, ch - (4.6 + rnd(salt, 519, 521) * 2.2));
      const x = bb.x0 + cw * (ci + 0.5) + (rnd(salt, 523, 525) - 0.5) * 0.8;
      const y = bb.y0 + ch * (cj + 0.5) + (rnd(salt, 527, 529) - 0.5) * 0.8;
      const rect = [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]];
      if (!polyInsideWithMargin(inner, rect, 1.1)) continue;
      if (addParcel(block, rect, {
        style: styleKey, floors: rnd(salt, 531, 533) < 0.35 ? 2 : 1, kind: 'shed', tone: rnd(salt, 535, 537),
      })) any = true;
    }
    if (any) {
      const yard = mapPoly(inner, 16);
      if (yard && yard.length >= 3) { block.yardPoly = yard.map(r2); block.yardKind = 'yard'; }
    }
  };

  // ── 逐街坊填建筑 ──
  for (const b of blocks) {
    if (b.site || b.cover !== 'built' || b.vacant) continue;
    const it = internal.get(b.id);
    if (!it) continue;
    const locCCW = it.loc;
    const lu = b.landuse;
    const styleKey = styleFor(lu);
    const ringN = clamp(Math.hypot(b.center[0], b.center[1]) / extent, 0, 1);

    if (reqStyle === 'auto') {
      if (lu === 'cbd') {
        placeTowerBlock(b, locCCW, {
          style: 'office', strips: true, stripStyle: 'commercial', stripDepth: 8.0,
          density: 420, floors: (rn, fh) => defaultFloors('office', rn, fh),
        });
        continue;
      }
      if (lu === 'civic') {
        // 政务文化：围院板楼（宽面宽、4–8 层、浅院地）
        const cfg = {
          style: 'office', width: [16, 26], depth: [10, 13], gap: 2.0,
          floors: (r) => Math.round(clamp(3 + r * 5 * (1.15 - ringN * 0.2), 3, 9)), kind: 'civic',
        };
        placeRows(b, locCCW, cfg);
        const yard = insetConvex(locCCW, 14.5);
        if (yard && polyAreaAbs(yard) > 140) {
          const yp = mapPoly(yard, 16);
          if (yp && yp.length >= 3) { b.yardPoly = yp.map(r2); b.yardKind = 'green'; }
        }
        continue;
      }
      if (lu === 'industrial') {
        placeShedBlock(b, locCCW, 'industrial');
        continue;
      }
      // 住宅：沿街排屋 / 板楼 + 内院绿地
      const sr = STYLE_RES[styleKey] || DEFAULT_RES;
      placeRows(b, locCCW, {
        style: styleKey, width: sr.w, depth: sr.d, gap: sr.gap,
        floors: (r) => Math.round(clamp(sr.floors(r) + (ringN < 0.35 ? 1 : 0), 1, 12)), kind: 'yes',
      });
      const yard = insetConvex(locCCW, sr.d[1] + 1.6);
      if (yard && polyAreaAbs(yard) > 160) {
        const yp = mapPoly(yard, 16);
        if (yp && yp.length >= 3) { b.yardPoly = yp.map(r2); b.yardKind = 'green'; }
      }
      continue;
    }

    // 显式选了风格：整城统一用该风格（drill J / H 依赖 p.style 唯一）
    if (styleKey === 'office' || styleKey === 'commercial') {
      placeTowerBlock(b, locCCW, {
        style: styleKey, strips: true, stripStyle: styleKey, stripDepth: 8,
        density: styleKey === 'office' ? 420 : 700,
        floors: (rn, fh) => defaultFloors(styleKey, rn, fh),
      });
    } else if (styleKey === 'industrial') {
      placeShedBlock(b, locCCW, 'industrial');
    } else {
      const sr = STYLE_RES[styleKey] || DEFAULT_RES;
      placeRows(b, locCCW, {
        style: styleKey, width: sr.w, depth: sr.d, gap: sr.gap,
        floors: (r) => sr.floors(r), kind: 'yes',
      });
      const yard = insetConvex(locCCW, sr.d[1] + 1.6);
      if (yard && polyAreaAbs(yard) > 160) {
        const yp = mapPoly(yard, 16);
        if (yp && yp.length >= 3) { b.yardPoly = yp.map(r2); b.yardKind = 'green'; }
      }
    }
  }

  // ── 院内树（现代城：只给住宅/政务院里点几棵，不沿街乱撒）──
  {
    const byBlock = new Map();
    for (const p of parcelsTmp) {
      if (!byBlock.has(p.blockId)) byBlock.set(p.blockId, []);
      byBlock.get(p.blockId).push(p);
    }
    blocks.forEach((b, bi) => {
      if (!Array.isArray(b.yardPoly) || b.yardKind !== 'green') return;
      if (b.landuse !== 'res' && b.landuse !== 'civic' && b.use !== 'garden' && !(b.cover === 'built' && b.site && b.site.kind === 'campus')) {
        if (!(b.site && (b.site.kind === 'hospital' || b.site.kind === 'university' || b.site.kind === 'civic' || b.site.kind === 'library'))) return;
      }
      const yp = b.yardPoly;
      const bb = bboxOf(yp);
      const nWant = clamp(Math.round((b.area || 2000) / 380), 2, 9);
      const trees = [];
      const list = byBlock.get(b.id) || [];
      let tries = 0;
      while (trees.length < nWant && tries++ < 60) {
        const salt = bi * 97 + tries * 13 + 7;
        const x = bb.x0 + rnd(salt, 601, 603) * bb.w;
        const y = bb.y0 + rnd(salt, 605, 607) * bb.h;
        if (!pointInPoly(yp, x, y)) continue;
        let bad = false;
        for (const p of list) {
          if (pointInPoly(p.doc, x, y)) { bad = true; break; }
          const pb = bboxOf(p.doc);
          if (x > pb.x0 - 1.5 && x < pb.x1 + 1.5 && y > pb.y0 - 1.5 && y < pb.y1 + 1.5 && pointInPoly(p.doc, x, y)) { bad = true; break; }
        }
        if (bad) continue;
        if (trees.some((q) => Math.hypot(q[0] - x, q[1] - y) < 4.6)) continue;
        trees.push([round2(x), round2(y), round2(1.45 + rnd(salt, 609, 611) * 0.75)]);
      }
      if (trees.length) b.trees = trees;
    });
  }

  const meta = {
    proto: { halfPx: 640, origin: [820, 560], scale: S },
    seedInt,
    curvature: 0.25,
    density: clamp(60 / roadSep, 0.55, 1.9),
    generator: 'cityModern (现代矢量街区 · 当代城市)',
    generatorVersion: 6,
    rectified: true,
    pop,
    era: 'modern',
    eraName: MODERN_ERA.name,
    style: reqStyle,
    styleLabel: reqStyle === 'auto' ? '自动' : (OFMP_STYLE_TEMPLATES[reqStyle] && OFMP_STYLE_TEMPLATES[reqStyle].label) || reqStyle,
    ofmpAttribution: '建筑轮廓部分来自 © OpenStreetMap contributors (ODbL-1.0)，经 OFMP building 整理',
    styleFamilies: reqStyle === 'auto' ? ['office', 'commercial', resStyle, 'industrial'] : [reqStyle],
  };
  const stats = {
    roads: roads.length,
    roadByGrade: roads.reduce((m, r) => { m[r.grade] = (m[r.grade] || 0) + 1; return m; }, {}),
    blocks: blocks.length,
    parcels: parcels.length,
    districts: districts.length,
    lakes: 0,
    bridges: bridges.length,
    sites: sites.length,
    era: 'modern',
    style: reqStyle,
  };
  return {
    layers: {
      water, roads, blocks, parcels, country: { blocks: [], hamlets: [] },
      walls: [], landmarks: [], bridges, districts,
      street: { trees: [], crosswalks: [], busStops: [], channel: { flares: [], islands: [] } },
    },
    meta: { ...meta, stats },
    stats,
  };
}
