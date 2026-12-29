/**
 * cityModern.js —— 现代/未来城生成器（无城墙/护城河、宽路大街区、平顶楼/高层、机动车道）
 *
 * ⚠️ 纯函数模块：无 DOM / store / IPC。输出与 cityDoc 完全同构（street 与 cityProto 同系）：
 *   layers: { water, roads, blocks, parcels, districts, country, walls:[], landmarks:[], bridges, street?, ... }
 *   meta:   { proto:{ halfPx:640, origin:[820,560], scale:extent/640 }, seedInt, generator, generatorVersion, era:'modern', eraName:'现代城', ... }
 *
 * 建筑模板：8 套 OFMP 模板子集（ofmpStyles.js，ODbL）：
 *   china 中式住宅 / north-america 北美住宅 / europe 欧式住宅 / japan 日式町屋 /
 *   office 高层办公 / industrial 工业 / commercial 商业街区 / mixed-residential 混合住宅
 *   style='auto' 按街区用地性格自动选；显式传 style 时整城统一用该套。
 *
 * 约定：
 *   - 同 seed + 同参数 → 逐字节一致（全部用 ihash + 位置散列 id）。
 *   - 建筑多边形直接写在 parcel.poly（flat:true + floors + style），渲染层按现代平顶楼画。
 *   - 无城墙：walls = []；无水壕。
 *   - 道路更宽：arterial 16m / main 10m / lane 5.5m / highway 20m / outer 6m（写入 road.w 供渲染）。
 */
import { ihash, parcelSeedInt } from './cityParcels.js';
import { OFMP_STYLE_TEMPLATES } from './ofmpStyles.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const TAU = Math.PI * 2;

export const MODERN_ERA = { key: 'modern', name: '现代城' };
export const MODERN_ROAD_W = { arterial: 16, main: 10, lane: 5.5, river: 4.5, outer: 6, highway: 20 };

const STYLE_KEYS = Object.keys(OFMP_STYLE_TEMPLATES);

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

function bboxOfRings(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

function polyArea2(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (((a[1] > y) !== (b[1] > y)) && (x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])) inside = !inside;
  }
  return inside;
}

/** 折线裁剪到方框 [x0,y0,x1,y1]（Liang-Barsky 逐段） */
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

function distToPolyline(pts, x, y) {
  let best = 1e9;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1;
    let t = ((x - a[0]) * dx + (y - a[1]) * dy) / L2;
    t = clamp(t, 0, 1);
    const d = Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t));
    if (d < best) best = d;
  }
  return best;
}

/** 椭圆湖多边形（16 边 + 扰动） */
function lakePoly(cx, cy, rx, ry, seed, salt) {
  const pts = [];
  const n = 18;
  for (let i = 0; i < n; i++) {
    const th = (i / n) * TAU;
    const k = 0.86 + 0.26 * ihash(seed, i, salt, 77);
    pts.push([cx + Math.cos(th) * rx * k, cy + Math.sin(th) * ry * k]);
  }
  return pts;
}

function makeDistrictId(prefix, nums) { return fnvId(prefix, nums); }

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
  const frame = extent * 0.985;

  // 街道网格整体轻微旋转（真实城多不是正南北）
  const baseAng = (rnd(1, 2, 3) < 0.5 ? 0 : Math.PI / 2) + (rnd(3, 4, 5) - 0.5) * 0.22;
  const ca = Math.cos(baseAng), sa = Math.sin(baseAng);
  const rot = (u, v) => [u * ca - v * sa, u * sa + v * ca];
  const inv = (x, y) => [x * ca + y * sa, -x * sa + y * ca];
  // 2026-12-29 观感：给正交网格加一个低频平滑位移场——街道是缓弯、街块是歪斜四边形，不再是尺子画的棋盘。
  // 只作用在“网格 (u,v) → 文档坐标”这一层（roads / blocks / parcels 都走 toDoc）；河道湖面保持原位，
  // 建筑避河避湖仍用变形后的坐标判（nearRiver/nearLake 不变）。
  const wAmp = extent * 0.055;
  const wPh = rnd(6, 7, 8) * TAU;
  const warp = (x, y) => [
    x + wAmp * (0.82 * Math.sin(y / (extent * 0.40) + wPh) + 0.34 * Math.sin((x + y) / (extent * 0.26) + 1.7)),
    y + wAmp * (0.82 * Math.sin(x / (extent * 0.44) + 2.1 + wPh * 0.5) + 0.34 * Math.cos((x - y) / (extent * 0.28) + 0.8)),
  ];
  const toDoc = (u, v) => { const p = rot(u, v); return warp(p[0], p[1]); };

  // 网格线（局部坐标）：pitch 比古城大（大街区，但不至于空荡），随 extent 等比缩放保持街区数稳定
  const pitch = clamp(roadSep * 0.95, 52, 84) * (extent / 300);
  const nMax = Math.ceil(extent / pitch) + 1;
  const linesU = [], linesV = [];
  for (let i = -nMax; i <= nMax; i++) {
    const jit = (rnd(i, 7, 11) - 0.5) * pitch * 0.15;
    const pos = i * pitch + jit;
    if (Math.abs(pos) > extent * 1.06) continue;
    // 道路等级：主干（每 3 条）→ 主街（偶数）→ 支路/巷（奇数），机动车道分级明显
    const ai = Math.abs(i);
    const grade = ai % 3 === 0 ? 'arterial' : (ai % 2 === 0 ? 'main' : 'lane');
    linesU.push({ pos, grade, idx: i });
    linesV.push({ pos, grade, idx: i });
  }
  if (!linesU.some((l) => Math.abs(l.pos) < pitch * 0.4)) {
    linesU.push({ pos: 0, grade: 'arterial', idx: 0 });
    linesV.push({ pos: 0, grade: 'arterial', idx: 0 });
  }
  linesU.sort((a, b) => a.pos - b.pos);
  linesV.sort((a, b) => a.pos - b.pos);

  // 斜向大道（2 条，穿过中心附近）：局部坐标直线 → 旋转 → 裁剪到方框
  const diagonals = [];
  {
    const dAngs = [0.62 + (rnd(11, 12, 13) - 0.5) * 0.18, -0.58 + (rnd(14, 15, 16) - 0.5) * 0.18];
    const offs = [-(rnd(17, 18, 19) - 0.5) * extent * 0.32, (rnd(20, 21, 22) - 0.5) * extent * 0.32];
    for (let k = 0; k < 2; k++) {
      const a = baseAng + dAngs[k];
      const ox = -Math.sin(a) * offs[k], oy = Math.cos(a) * offs[k];
      const L = extent * 2.4;
      const line = [];
      for (let j = 0; j <= 16; j++) {
        const s = -L + (j / 16) * 2 * L;
        line.push(warp(ox + Math.cos(a) * s, oy + Math.sin(a) * s));
      }
      for (const seg of clipPolyline(line, [-frame, -frame, frame, frame])) {
        if (seg.length >= 2) diagonals.push({ pts: seg, grade: 'arterial', id: fnvId('road', [seg[0][0], seg[0][1], seg[seg.length - 1][0], seg[seg.length - 1][1], 9001]) });
      }
    }
  }

  // 河（局部坐标：沿 u 方向流经城南一侧，轻微弯曲；局部 → 旋转到文档坐标）
  const riverLocal = [];
  const riverWs = [];
  const riverPhase = rnd(31, 32, 33) * TAU;
  const riverOff = -(extent * 0.60) - (rnd(35, 36, 37) - 0.5) * extent * 0.12;
  for (let k = 0; k <= 28; k++) {
    const u = -extent * 1.35 + (k / 28) * extent * 2.7;
    const v = riverOff + Math.sin(u / extent * 2.1 + riverPhase) * extent * 0.075 + Math.sin(u / extent * 0.9 + 1.3) * extent * 0.03;
    riverLocal.push([u, v]);
    riverWs.push((22 + 7 * Math.sin(u / extent * 2.4 + 0.9) + 3 * (rnd(k, 41, 42) - 0.5)) * (extent / 300));
  }
  const riverDoc = riverLocal.map(([u, v]) => rot(u, v));
  const riverHalfAtDoc = (x, y) => {
    const [u, v] = inv(x, y);
    // 找最近局部段并按段插值河宽
    let best = 1e9, bi = 0, bt = 0;
    for (let i = 0; i + 1 < riverLocal.length; i++) {
      const a = riverLocal[i], b = riverLocal[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const L2 = dx * dx + dy * dy || 1;
      const t = clamp(((u - a[0]) * dx + (v - a[1]) * dy) / L2, 0, 1);
      const d = Math.hypot(u - (a[0] + dx * t), v - (a[1] + dy * t));
      if (d < best) { best = d; bi = i; bt = t; }
    }
    const w = riverWs[bi] + (riverWs[bi + 1] - riverWs[bi]) * bt;
    return { d: best, half: w / 2 };
  };
  const nearRiver = (x, y, pad = 0) => {
    const r = riverHalfAtDoc(x, y);
    return r.d < r.half + pad;
  };

  // 道路（局部网格线 → 旋转 → 裁剪）
  const roads = [];
  const roadRuns = []; // 文档坐标，用于桥与标注
  const pushRoad = (pts, grade) => {
    if (!Array.isArray(pts) || pts.length < 2) return;
    const a = pts[0], b = pts[pts.length - 1];
    const id = fnvId('road', [a[0], a[1], b[0], b[1], MODERN_ROAD_W[grade] || 8]);
    roads.push({ id, grade, pts, w: MODERN_ROAD_W[grade] || 8 });
    roadRuns.push({ id, grade, pts });
  };
  for (const l of linesU) {
    const pts = [];
    for (let j = 0; j <= 12; j++) pts.push(toDoc(l.pos, -frame * 1.25 + (j / 12) * frame * 2.5));
    for (const seg of clipPolyline(pts, [-frame, -frame, frame, frame])) pushRoad(seg, l.grade);
  }
  for (const l of linesV) {
    const pts = [];
    for (let j = 0; j <= 12; j++) pts.push(toDoc(-frame * 1.25 + (j / 12) * frame * 2.5, l.pos));
    for (const seg of clipPolyline(pts, [-frame, -frame, frame, frame])) pushRoad(seg, l.grade);
  }
  for (const d of diagonals) pushRoad(d.pts, d.grade);

  // 跨河桥：路穿水段 → bridge.kind='cross'（沿路中线，两端多伸 2m 搭到岸边）
  const bridges = [];
  for (const r of roadRuns) {
    const pts = r.pts;
    let i = 0;
    while (i < pts.length) {
      if (!nearRiver(pts[i][0], pts[i][1], 1)) { i++; continue; }
      let j = i;
      while (j + 1 < pts.length && nearRiver(pts[j + 1][0], pts[j + 1][1], 1)) j++;
      const a0 = Math.max(0, i - 1), b0 = Math.min(pts.length - 1, j + 1);
      const seg = pts.slice(a0, b0 + 1);
      if (seg.length >= 2) {
        const p0 = seg[0], p1 = seg[seg.length - 1];
        bridges.push({ id: fnvId('cross', [p0[0], p0[1], p1[0], p1[1]]), kind: 'cross', grade: r.grade, water: 'water', pts: seg });
      }
      i = j + 1;
    }
  }

  // 湖（2 个左右，落在公园/边缘；避开河）
  const lakes = [];
  {
    const want = 2;
    for (let k = 0; k < want; k++) {
      try {
        const ang = rnd(50 + k, 51, 52) * TAU;
        const rr = extent * (0.45 + rnd(53 + k, 54, 55) * 0.32);
        const [u, v] = [Math.cos(ang) * rr, Math.sin(ang) * rr * 0.8];
        const [cx, cy] = rot(u, v);
        if (nearRiver(cx, cy, 30)) continue;
        const rx = extent * (0.075 + rnd(56 + k, 57, 58) * 0.04);
        const ry = rx * (0.62 + rnd(59 + k, 60, 61) * 0.3);
        const poly = lakePoly(cx, cy, rx, ry, seedInt, 300 + k);
        lakes.push({
          id: fnvId('lake', [cx, cy]), cx, cy, r: rx * 0.92, poly,
          ring: poly.map((p) => [cx + (p[0] - cx) * 1.16, cy + (p[1] - cy) * 1.16]),
          belt: poly.map((p) => [cx + (p[0] - cx) * 1.38, cy + (p[1] - cy) * 1.38]),
          area: polyArea2(poly),
        });
      } catch (e) { /* 忽略 */ }
    }
  }
  const nearLake = (x, y, pad = 0) => {
    for (const l of lakes) {
      if (pointInPoly(l.poly, x, y)) return true;
      for (let i = 0; i < l.poly.length; i++) {
        const a = l.poly[i], b = l.poly[(i + 1) % l.poly.length];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const L2 = dx * dx + dy * dy || 1;
        const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / L2, 0, 1);
        if (Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t)) < pad) return true;
      }
    }
    return false;
  };

  const water = {
    rivers: [{ id: 'river-0', pts: riverDoc, ws: riverWs, w: riverWs.reduce((s, v) => s + v, 0) / Math.max(1, riverWs.length) }],
    tributaries: [],
    lakes,
    morph: { islands: [], braids: [], wetlands: [], piers: [] },
  };

  // 片区（6 个：城心商务 / 政务文化 / 居住 / 工业 / 滨河公园 / 站前商业）
  const districts = [];
  {
    const defs = [
      { cx: 0, cy: 0, use: 'market', dens: 1.25, ang: baseAng },
      { cx: extent * 0.36, cy: extent * 0.30, use: 'civic', dens: 0.85, ang: baseAng },
      { cx: -extent * 0.42, cy: extent * 0.28, use: 'res', dens: 0.78, ang: baseAng },
      { cx: -extent * 0.44, cy: -extent * 0.34, use: 'craft', dens: 0.72, ang: baseAng },
      { cx: extent * 0.42, cy: -extent * 0.36, use: 'res', dens: 0.74, ang: baseAng },
      { cx: 0, cy: riverOff * 0.8, use: 'garden', dens: 0.45, ang: baseAng },
    ];
    defs.forEach((d, i) => {
      districts.push({
        id: makeDistrictId('d', [d.cx, d.cy, i]),
        cx: Math.round(d.cx * 10) / 10, cy: Math.round(d.cy * 10) / 10,
        ang: Math.round(d.ang * 1000) / 1000, dens: d.dens, use: d.use,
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

  // 街区（网格单元内缩半路宽）
  const blocks = [];
  const parcels = [];
  const usedIds = new Set();
  const uniq = (base) => {
    let id = base, k = 2;
    while (usedIds.has(id)) id = `${base}-${k++}`;
    usedIds.add(id);
    return id;
  };
  const localHalfAt = (lines, pos) => {
    let best = null, bd = 1e9;
    for (const l of lines) { const d = Math.abs(l.pos - pos); if (d < bd) { bd = d; best = l; } }
    return best ? (MODERN_ROAD_W[best.grade] || 10) / 2 : 5;
  };
  // 模板缓存（局部包围盒）
  const tplInfo = {};
  for (const sk of STYLE_KEYS) {
    tplInfo[sk] = (OFMP_STYLE_TEMPLATES[sk].templates || []).map((t) => {
      const bb = bboxOfRings([t.ring || [], ...t.buildings.map((b) => b.ring)]);
      return { t, bb: { ...bb, w: bb.w || 2, h: bb.h || 2 } };
    }).filter((x) => x.t.buildings.length > 0);
  }
  const RES_STYLES = ['china', 'north-america', 'europe', 'japan', 'mixed-residential'];
  const styleForUse = (use, bi) => {
    if (reqStyle !== 'auto') return reqStyle;
    if (use === 'market') return rnd(bi, 71, 73) < 0.5 ? 'office' : 'commercial';
    if (use === 'civic') return 'office';
    if (use === 'craft') return 'industrial';
    return RES_STYLES[Math.floor(rnd(bi, 71, 72) * RES_STYLES.length) % RES_STYLES.length];
  };
  const defaultFloors = (style, ring, fh) => {
    if (style === 'office') return Math.round(clamp((10 + fh * 34) * (1.25 - ring * 0.55), 6, 56));
    if (style === 'commercial') return Math.round(clamp(2 + fh * 10, 2, 28));
    if (style === 'mixed-residential') return Math.round(1 + fh * 4);
    if (style === 'china') return Math.round(2 + fh * 6);
    if (style === 'north-america') return Math.round(1 + fh * 2.2);
    if (style === 'europe') return Math.round(1 + fh * 3.2);
    if (style === 'japan') return Math.round(1 + fh * 1.9);
    return Math.round(1 + fh * 1.6);
  };

  for (let ui = 0; ui + 1 < linesU.length; ui++) {
    const u0 = linesU[ui].pos, u1 = linesU[ui + 1].pos;
    if (u1 - u0 < pitch * 0.35) continue;
    for (let vi = 0; vi + 1 < linesV.length; vi++) {
      const v0 = linesV[vi].pos, v1 = linesV[vi + 1].pos;
      if (v1 - v0 < pitch * 0.35) continue;
      // 只保留中心椭圆内的街区（边界避让：四角都在 1.04 半径内）
      const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      const maxR = Math.max(...corners.map(([u, v]) => Math.hypot(u / (extent * 0.95), v / (extent * 0.9))));
      if (maxR > 1.02) continue;
      const padU0 = localHalfAt(linesU, u0) + 2.2, padU1 = localHalfAt(linesU, u1) + 2.2;
      const padV0 = localHalfAt(linesV, v0) + 2.2, padV1 = localHalfAt(linesV, v1) + 2.2;
      const iu0 = u0 + padU0, iu1 = u1 - padU1, iv0 = v0 + padV0, iv1 = v1 - padV1;
      if (iu1 - iu0 < 14 || iv1 - iv0 < 14) continue;
      const cu = (iu0 + iu1) / 2, cv = (iv0 + iv1) / 2;
      const [cx, cy] = toDoc(cu, cv);
      if (Math.abs(cx) > frame || Math.abs(cy) > frame) continue;
      const polyLocal = [[iu0, iv0], [iu1, iv0], [iu1, iv1], [iu0, iv1]];
      const poly = polyLocal.map(([u, v]) => toDoc(u, v)).map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
      // 位移后四角仍须落在画幅内（否则整块不要；建筑也不会越出 frame）
      if (poly.some(([x, y]) => Math.abs(x) > frame || Math.abs(y) > frame)) continue;
      const area = polyArea2(poly);
      const bi = ui * 100 + vi;
      const ringN = clamp(Math.hypot(cx, cy) / Math.max(1, extent), 0, 1);
      const { i: dIdx, d } = districtAt(cx, cy);
      const h1 = rnd(bi, 81, 82), h2 = rnd(bi, 83, 84), h3 = rnd(bi, 85, 86);
      // 河/湖/边缘 → 绿地；其余按片区性格（现代城以建成街区为主，只留少量公园，避免“开发区”空荡感）
      let cover = 'built';
      const riverHit = nearRiver(cx, cy, 2);
      if (riverHit || nearLake(cx, cy, 1)) cover = h1 < 0.6 ? 'park' : 'green';
      else if (area < 700) cover = 'green';
      else if (d.use === 'garden') cover = h1 < 0.2 ? 'park' : h1 < 0.32 ? 'orchard' : 'built';
      else if (h1 < 0.045) cover = h1 < 0.022 ? 'park' : 'green';
      const dens = Math.round(clamp(0.35 + d.dens * 0.5 * (1.15 - ringN * 0.5), 0.2, 1) * 100) / 100;
      const block = {
        id: uniq(fnvId('ward', [cx, cy, 1])),
        poly, center: [Math.round(cx * 100) / 100, Math.round(cy * 100) / 100],
        area: Math.round(area), tone: bi % 3, dens, cover,
        use: d.use, districtId: d.id, modern: true,
      };
      // 人口生长：按 城心早 / 外围晚 的概率整块空着（现代城只空一小部分）
      const birth = 0.10 + 0.38 * ringN + 0.12 * h3;
      if (cover === 'built' && pop < birth) block.vacant = true;
      blocks.push(block);
      if (cover !== 'built' || block.vacant) continue;

      // ── 建筑：OFMP 模板按 2×2（或 2×1）子地块放入街区（内缩到路内）→ 写实地图量级的建筑密度 ──
      const baseStyle = styleForUse(d.use, bi);
      const cellW = iu1 - iu0, cellH = iv1 - iv0;
      // 现代城建筑密度往写实地图靠：按街区可用尺寸切 ~15m 的子地块（办公塔楼/住宅排屋都能铺满街坊）
      const cols = Math.max(1, Math.min(4, Math.round(cellW / 15)));
      const rows = Math.max(1, Math.min(4, Math.round(cellH / 15)));
      const placeSub = (sx0, sx1, sy0, sy1, salt, styleKey) => {
        const scx = (sx0 + sx1) / 2, scy = (sy0 + sy1) / 2;
        const sW = Math.max(0, sx1 - sx0), sH = Math.max(0, sy1 - sy0);
        if (sW < 8 || sH < 8) return false;
        const pool = tplInfo[styleKey] || [];
        let placed = false;
        if (pool.length) {
          const pick = pool[Math.floor(rnd(salt, 91, 92) * pool.length) % pool.length];
          const swap = rnd(salt, 93, 94) < 0.5 && Math.abs(sW - sH) > 10;
          // 模板坐标 y 向上；swap 时旋转 90°（(tx,ty) → (-ty,tx)）
          const tRot = swap ? (p) => [-p[1], p[0]] : (p) => [p[0], p[1]];
          let wx = 0, wy = 0;
          for (const b of pick.t.buildings) for (const p of b.ring) {
            const q = tRot(p); wx = Math.max(wx, Math.abs(q[0])); wy = Math.max(wy, Math.abs(q[1]));
          }
          const sc = Math.min((sW * 0.94) / Math.max(0.2, wx * 2), (sH * 0.94) / Math.max(0.2, wy * 2));
          if (sc > 1.2) {
            const jx = (rnd(salt, 95, 96) - 0.5) * sW * 0.05;
            const jy = (rnd(salt, 97, 98) - 0.5) * sH * 0.05;
            const fh = rnd(salt, 99, 100);
            pick.t.buildings.forEach((b, bj) => {
              const ring = b.ring.map((p) => { const q = tRot(p); return [scx + jx + q[0] * sc, scy + jy + q[1] * sc]; });
              const cLocal = bboxOfRings([ring]);
              const [bx, by] = toDoc(cLocal.cx, cLocal.cy);
              if (nearRiver(bx, by, 2) || nearLake(bx, by, 1)) return;
              const ringDoc = ring.map(([u, v]) => toDoc(u, v)).map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
              const barea = polyArea2(ringDoc);
              if (barea < 4) return;
              let floors = b.levels && b.levels > 0 ? b.levels : 0;
              if (styleKey === 'office' || styleKey === 'commercial') floors = Math.max(floors || 0, defaultFloors(styleKey, ringN, fh));
              else if (!floors) floors = defaultFloors(styleKey, ringN, fh);
              floors = Math.round(clamp(floors, 1, 80));
              const tone = Math.round((rnd(bi * 31 + salt + bj, 104, 105) * 3)) % 3;
              parcels.push({
                id: uniq(fnvId('bld', [bx, by, salt, bj])), blockId: block.id,
                poly: ringDoc, flat: true, floors, height: Math.round(floors * 32) / 10,
                style: styleKey, kind: b.kind || 'yes', tone,
                ...(b.colour ? { colour: b.colour } : {}),
                ...(b.material ? { material: b.material } : {}),
              });
              placed = true;
            });
          }
        }
        // 模板放不下：退化为 1 栋矩形平顶楼，保证子地块不空
        if (!placed) {
          const lx0 = sx0 + sW * 0.14, lx1 = sx1 - sW * 0.14, ly0 = sy0 + sH * 0.14, ly1 = sy1 - sH * 0.14;
          if (lx1 - lx0 < 4 || ly1 - ly0 < 4) return false;
          const ring = [[lx0, ly0], [lx1, ly0], [lx1, ly1], [lx0, ly1]].map(([u, v]) => toDoc(u, v));
          const c0 = bboxOfRings([ring]);
          if (nearRiver(c0.cx, c0.cy, 3) || nearLake(c0.cx, c0.cy, 2)) return false;
          const fh = rnd(salt, 108, 109);
          const floors = Math.round(defaultFloors(styleKey, ringN, fh));
          parcels.push({
            id: uniq(fnvId('bld', [c0.cx, c0.cy, salt])), blockId: block.id,
            poly: ring.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]),
            flat: true, floors: clamp(floors, 1, 80), height: Math.round(clamp(floors, 1, 80) * 32) / 10,
            style: styleKey, kind: 'yes', tone: (bi + salt) % 3,
          });
          placed = true;
        }
        return placed;
      };
      const gap = 1.8;
      for (let ci = 0; ci < cols; ci++) {
        for (let cj = 0; cj < rows; cj++) {
          const sx0 = iu0 + (cellW * ci) / cols + (ci ? gap : 1.8);
          const sx1 = iu0 + (cellW * (ci + 1)) / cols - (ci + 1 < cols ? gap : 1.8);
          const sy0 = iv0 + (cellH * cj) / rows + (cj ? gap : 1.8);
          const sy1 = iv0 + (cellH * (cj + 1)) / rows - (cj + 1 < rows ? gap : 1.8);
          const salt = bi * 37 + ci * 7 + cj * 3 + 1;
          // 居住地块自动风格时让相邻子地块风格交错（更像真城市）
          const altRes = RES_STYLES[(RES_STYLES.indexOf(baseStyle) + 2) % RES_STYLES.length] || 'china';
          const styleKey = reqStyle === 'auto' && (d.use === 'res')
            ? ((bi + ci + cj) % 2 === 0 ? baseStyle : altRes)
            : baseStyle;
          placeSub(sx0, sx1, sy0, sy1, salt, styleKey);
        }
      }
    }
  }

  const meta = {
    proto: { halfPx: 640, origin: [820, 560], scale: S },
    seedInt,
    curvature: 0.35,
    density: clamp(60 / roadSep, 0.55, 1.9),
    generator: 'cityModern (现代/未来城 · OFMP 建筑模板)',
    generatorVersion: 5,
    rectified: true,
    pop,
    era: 'modern',
    eraName: MODERN_ERA.name,
    style: reqStyle,
    styleLabel: reqStyle === 'auto' ? '自动' : (OFMP_STYLE_TEMPLATES[reqStyle] && OFMP_STYLE_TEMPLATES[reqStyle].label) || reqStyle,
    ofmpAttribution: '建筑模板 © OpenStreetMap contributors (ODbL-1.0)，经 OFMP building 整理',
  };
  const stats = {
    roads: roads.length,
    roadByGrade: roads.reduce((m, r) => { m[r.grade] = (m[r.grade] || 0) + 1; return m; }, {}),
    blocks: blocks.length,
    parcels: parcels.length,
    districts: districts.length,
    lakes: lakes.length,
    bridges: bridges.length,
    era: 'modern',
    style: reqStyle,
  };
  return {
    layers: {
      water, roads, blocks, parcels, country: { blocks: [], hamlets: [] },
      walls: [], landmarks: [], bridges, districts,
      street: { trees: [], crosswalks: [], channel: { flares: [], islands: [] } },
    },
    meta: { ...meta, stats },
    stats,
  };
}
