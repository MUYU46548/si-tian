/**
 * cityPlan.js —— 确定性城市街道网推导（**移植**，不是自研）
 *
 * ## 出处（每个公式都标了源码行号，禁止在此文件里"自己发明"）
 *
 * 抄源：Cartographer（MIT，Copyright (c) 2026 Jianqi Pan）
 *   refs/SOURCES.md #6；源码 clone 在 E:/CODE/CangKu/Temp/cartographer-src
 *   - tensor.ts:99-158  fieldTraits：母题与场的权重
 *   - tensor.ts:164-323 buildField：16m 格点倍角场 + 3 遍方框模糊 + 双线性插值
 *   - tensor.ts:325-385 PtHash：点空间哈希
 *   - tensor.ts:412-484 traceStreamlines：Jobard–Lefer 等距流线追踪
 *   - tensor.ts:406 STEP=5；tensor.ts:33 CELL=16
 *   - gen/util.ts:102-127 blur：方框模糊（可分离、O(n)）
 *   - ctx.ts:453-472 keyOf/hashAt；ctx.ts:524-530 mix
 *   - geom.ts:268 resample
 *
 * ## 与上游的差异（只做减法，不改公式）
 *
 * 1. 地形接口换成司天能给的：上游 Ctx.T 提供 slopeAt/heightAt/waterAt/waterGrad，
 *    这里只留「岸线线段」（AreaMap 的河流/海岸）与「干道线段」，等高线暂不接（司天没有高度场）。
 * 2. 只移植场的构建 + 流线追踪；片区站点/Voronoi/建筑（wards.ts/generate.ts）不在本文件。
 *
 * ## 坐标系：米，画幅中心为原点。纯函数，无 DOM / three / Vue。
 */

/** 场取样格距（米）—— 上游 tensor.ts:33 CELL=16 */
export const CELL = 16;
/** 流线积分步长（米）—— 上游 tensor.ts:406 STEP=5 */
export const TRACE_STEP = 5;
/** 场模糊半径与遍数 —— 上游 tensor.ts:302 blur(fx,W,H,2,3) */
export const BLUR_RADIUS = 2;
export const BLUR_PASSES = 3;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** 上游 ctx.ts:453-464 keyOf */
function keyOf(tag, i = 0) {
  let h = 0x811c9dc5;
  for (let k = 0; k < tag.length; k++) h = Math.imul(h ^ tag.charCodeAt(k), 0x01000193);
  if (i) h = Math.imul(h ^ Math.imul(i, 0x9e3779b1), 0x85ebca77) ^ (h >>> 15);
  return h >>> 0;
}

/** 上游 ctx.ts:524-530 mix */
export function mix(k, a, b = 0) {
  let h = (k ^ Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 种子字符串 → seedHash（上游 ctx.ts 用 seedHash ^ keyOf(tag,i) 作 mix 的 k） */
export function seedHashOf(seed) {
  return keyOf(String(seed ?? 'city'));
}

/** 上游 ctx.ts:470-472 hashAt：相对画幅中心、按半米取整，规模无关 */
export function hashAt(seedHash, q, tag, i = 0, origin = [0, 0]) {
  return mix(
    seedHash ^ keyOf(tag, i),
    Math.round((q[0] - origin[0]) * 2),
    Math.round((q[1] - origin[1]) * 2),
  );
}

/** 上游 gen/util.ts:102-127 blur（可分离方框模糊，原地修改 a） */
export function blur(a, W, H, radius, passes = 3, tmp = new Float32Array(W * H)) {
  const r = Math.max(1, Math.round(radius));
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += a[row + clamp(x, 0, W - 1)];
      for (let x = 0; x < W; x++) {
        tmp[row + x] = acc / (2 * r + 1);
        acc += a[row + clamp(x + r + 1, 0, W - 1)] - a[row + clamp(x - r, 0, W - 1)];
      }
    }
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, H - 1) * W + x];
      for (let y = 0; y < H; y++) {
        a[y * W + x] = acc / (2 * r + 1);
        acc += tmp[clamp(y + r + 1, 0, H - 1) * W + x] - tmp[clamp(y - r, 0, H - 1) * W + x];
      }
    }
  }
  return a;
}

/** 上游 geom.ts:187 segDist 的点到线段距离部分 */
function segDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  if (L2 < 1e-12) return dist(p, a);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
  t = clamp(t, 0, 1);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** 上游 geom.ts:268 resample：折线按 step 重采样 */
export function resample(line, step) {
  if (line.length < 2) return line.slice();
  const out = [line[0]];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const d = dist(a, b);
    if (d < 1e-12) continue;
    let t = step - acc;
    while (t <= d) {
      const k = t / d;
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
      t += step;
    }
    acc = (acc + d) % step;
  }
  return out;
}

/** 上游 tensor.ts:325-385 PtHash（点空间哈希，按 cell 分桶，跳过 self id） */
class PtHash {
  constructor(cs) { this.cs = cs; this.m = new Map(); }
  key(i, j) { return j * 100003 + i; }
  add(q, id) {
    const k = this.key(Math.floor(q[0] / this.cs), Math.floor(q[1] / this.cs));
    let a = this.m.get(k);
    if (!a) this.m.set(k, (a = []));
    a.push(q[0], q[1], id);
  }
  /** 上游 tensor.ts:354-365 nearest：r 米内最近点属于哪条线（没有为 -1） */
  nearest(q, r) {
    let best = -1;
    let bd = r * r;
    const n = Math.ceil(r / this.cs);
    const ci = Math.floor(q[0] / this.cs);
    const cj = Math.floor(q[1] / this.cs);
    for (let j = cj - n; j <= cj + n; j++) {
      for (let i = ci - n; i <= ci + n; i++) {
        const a = this.m.get(this.key(i, j));
        if (!a) continue;
        for (let t = 0; t < a.length; t += 3) {
          const dx = a[t] - q[0];
          const dy = a[t + 1] - q[1];
          const d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = a[t + 2]; }
        }
      }
    }
    return best;
  }
  /** 原型 PtHash.nearestPoint：r 米内最近点的坐标（joinEnds 接丁字口用） */
  nearestPoint(q, r) {
    let best = null, bd = r * r;
    const n = Math.ceil(r / this.cs);
    const ci = Math.floor(q[0] / this.cs), cj = Math.floor(q[1] / this.cs);
    for (let j = cj - n; j <= cj + n; j++) {
      for (let i = ci - n; i <= ci + n; i++) {
        const a = this.m.get(this.key(i, j));
        if (!a) continue;
        for (let t = 0; t < a.length; t += 3) {
          const dx = a[t] - q[0], dy = a[t + 1] - q[1];
          const d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = [a[t], a[t + 1]]; }
        }
      }
    }
    return best;
  }
  near(q, r, self = -1) {
    const r2 = r * r;
    const n = Math.ceil(r / this.cs);
    const ci = Math.floor(q[0] / this.cs);
    const cj = Math.floor(q[1] / this.cs);
    for (let j = cj - n; j <= cj + n; j++) {
      for (let i = ci - n; i <= ci + n; i++) {
        const a = this.m.get(this.key(i, j));
        if (!a) continue;
        for (let t = 0; t < a.length; t += 3) {
          if (a[t + 2] === self) continue;
          const dx = a[t] - q[0];
          const dy = a[t + 1] - q[1];
          if (dx * dx + dy * dy < r2) return true;
        }
      }
    }
    return false;
  }
}

/**
 * 上游 tensor.ts:99-158 fieldTraits（只取 drift/river 两种母题需要的权重；
 * concentric/spine/terrace 的完整取值在源码，后续要加照抄即可，不自己编）。
 */
export function fieldTraits(seedHash, center, opts = {}) {
  const h = (tag) => hashAt(seedHash, center, `tensor.${tag}`, 0, center);
  const motif = opts.motif || (opts.shoreLines && opts.shoreLines.length ? 'river' : 'drift');
  const t = {
    motif,
    wob: (0.25 + 0.45 * h('wob')),
    wobScale: 280 + 360 * h('wobScale'),
    contour: 2.2 + 2.2 * h('contour'),
    shore: 1.2 + 1.4 * h('shore'),
    shoreReach: 90,
    // 原型 buildField:404/418：老城环向权 2.0、作用半径 0.18·CITY_R（仅城心一两圈），
    // 不是 Cartographer 覆盖全城的弱环向（那会让全场被单一底向拉成平行长带）
    ring: 1.25,
    ringReach: 0.18,
    grid: 0.4,
    radial: 0,
    road: 2.8,
    roadReach: 0.8,
  };
  if (motif === 'river') {
    t.shore = 3.5 + 2 * h('shore.m');
    t.shoreReach = 260 + 200 * h('shore.r');
  } else {
    t.wob = 0.6 + 0.5 * h('wob.m');
    t.wobScale = 220 + 220 * h('wobScale.m');
  }
  return t;
}

/**
 * 上游 tensor.ts:164-323 buildField：格点倍角场 + 模糊 + 双线性插值。
 * 输入 lines: [{points:[[x,y]...], kind:'shore'|'road', weight?}]。
 */
export function buildField(opts) {
  const {
    seedHash, center = [0, 0], extent = 400, pad = 60, traits,
    lines = [],
  } = opts;
  const x0 = center[0] - Math.ceil((extent + pad) / CELL) * CELL;
  const y0 = center[1] - Math.ceil((extent + pad) / CELL) * CELL;
  const W = Math.ceil((2 * extent + pad - (x0 - center[0])) / CELL) + 1;
  const H = W;
  const fx = new Float32Array(W * H);
  const fy = new Float32Array(W * H);

  // 上游 tensor.ts:177-195：线段抽稀 + 分桶（roadReach 用）
  const segs = [];
  for (const line of lines) {
    if (line.kind !== 'road') continue;
    const thin = resample(line.points, 15);
    for (let i = 0; i + 1 < thin.length; i++) segs.push([thin[i], thin[i + 1], num(line.weight, 1)]);
  }
  const SB = 60;
  const reach = CELL * 4 * traits.roadReach;
  const grid = new Map();
  const sk = (i, j) => j * 100003 + i;
  for (let k = 0; k < segs.length; k++) {
    const [a, b] = segs[k];
    const i0 = Math.floor((Math.min(a[0], b[0]) - reach) / SB);
    const i1 = Math.floor((Math.max(a[0], b[0]) + reach) / SB);
    const j0 = Math.floor((Math.min(a[1], b[1]) - reach) / SB);
    const j1 = Math.floor((Math.max(a[1], b[1]) + reach) / SB);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const key = sk(i, j);
      let arr = grid.get(key);
      if (!arr) grid.set(key, (arr = []));
      arr.push(k);
    }
  }
  // 岸线抽稀（上游 shore 走 waterGrad；这里用岸线段的垂向梯度方向）
  const shore = [];
  for (const line of lines) {
    if (line.kind !== 'shore') continue;
    const thin = resample(line.points, 15);
    for (let i = 0; i + 1 < thin.length; i++) shore.push([thin[i], thin[i + 1], num(line.weight, 1)]);
  }

  // 上游 tensor.ts:199-221：两层值噪声（lattice hash + smoothstep 双线性）
  const lattice = new Map();
  const latticeAt = (layer, scale, i, j) => {
    const key = (layer * 200003 + (i + 50000)) * 200003 + (j + 50000);
    let v = lattice.get(key);
    if (v === undefined) lattice.set(key, (v = hashAt(seedHash, [center[0] + i * scale, center[1] + j * scale], layer ? 'tensor.wob2' : 'tensor.wob', 0, center)));
    return v;
  };
  const noise = (q, scale, layer) => {
    const gx = (q[0] - center[0]) / scale;
    const gy = (q[1] - center[1]) / scale;
    const ix = Math.floor(gx), iy = Math.floor(gy);
    const tx = gx - ix, ty = gy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    return (
      (latticeAt(layer, scale, ix, iy) * (1 - sx) + latticeAt(layer, scale, ix + 1, iy) * sx) * (1 - sy) +
      (latticeAt(layer, scale, ix, iy + 1) * (1 - sx) + latticeAt(layer, scale, ix + 1, iy + 1) * sx) * sy - 0.5
    );
  };

  // 上游 tensor.ts:226-233 addVec：无向走向 → 倍角向量 ((x²−y²),2xy)/|v|²，perp 取垂直
  const addVec = (out, w, x, y, perp) => {
    const L2 = x * x + y * y;
    if (L2 < 1e-12 || w <= 0) return;
    const k = perp ? -w / L2 : w / L2;
    out[0] += k * (x * x - y * y);
    out[1] += k * 2 * x * y;
  };

  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const q = [x0 + i * CELL, y0 + j * CELL];
      const out = [0, 0];
      // 上游 tensor.ts:249-257：底向 + 摆动（倍角里转 2*wob）
      const wob = traits.wob * (noise(q, traits.wobScale, 0) * 1.4 + noise(q, traits.wobScale * 0.45, 1) * 0.6);
      const cw = Math.cos(wob), sw = Math.sin(wob);
      const c2 = cw * cw - sw * sw, s2 = 2 * sw * cw;
      out[0] += traits.grid * c2;
      out[1] += traits.grid * s2;
      // 上游 tensor.ts:258-269：绕城心环向（径向倍角取反）
      const rx = q[0] - center[0], ry = q[1] - center[1];
      const dc = Math.hypot(rx, ry);
      if (dc > 1 && dc < extent * 1.2) {
        const ringW = traits.ring * Math.exp(-dc / Math.max(24, extent * traits.ringReach));
        const rc = -(rx * rx - ry * ry) / (dc * dc);
        const rs = -(2 * rx * ry) / (dc * dc);
        out[0] += ringW * (rc * cw - rs * sw);
        out[1] += ringW * (rs * cw + rc * sw);
      }
      // 上游 tensor.ts:277-282：岸线（perp：沿水边走）
      for (const [a, b, w] of shore) {
        const d = segDistance(q, a, b);
        if (d < traits.shoreReach * 2) {
          addVec(out, traits.shore * w * Math.exp(-d / traits.shoreReach), b[0] - a[0], b[1] - a[1], true);
        }
      }
      // 上游 tensor.ts:283-296：干道（perp=false：沿路走）
      let bd = reach * 3, bx = 0, by = 0, bw = 1;
      for (const k of grid.get(sk(Math.floor(q[0] / SB), Math.floor(q[1] / SB))) || []) {
        const [a, b, w] = segs[k];
        const d = segDistance(q, a, b);
        if (d < bd) { bd = d; bx = b[0] - a[0]; by = b[1] - a[1]; bw = w; }
      }
      if (bd < reach * 3) addVec(out, traits.road * bw * Math.exp(-bd / reach), bx, by, false);
      const k = j * W + i;
      fx[k] = out[0];
      fy[k] = out[1];
    }
  }
  // 上游 tensor.ts:301-303：模糊，流线才长得长、拐得缓（这是自研版缺的关键一刀）
  blur(fx, W, H, BLUR_RADIUS, BLUR_PASSES);
  blur(fy, W, H, BLUR_RADIUS, BLUR_PASSES);

  // 上游 tensor.ts:304-321：倍角取半角 + 双线性插值
  const dir = (q) => {
    const gx = clamp((q[0] - x0) / CELL, 0, W - 1.001);
    const gy = clamp((q[1] - y0) / CELL, 0, H - 1.001);
    const i = Math.floor(gx), j = Math.floor(gy);
    const tx = gx - i, ty = gy - j;
    const k = j * W + i;
    const c0 = (fx[k] * (1 - tx) + fx[k + 1] * tx) * (1 - ty) + (fx[k + W] * (1 - tx) + fx[k + W + 1] * tx) * ty;
    const s0 = (fy[k] * (1 - tx) + fy[k + 1] * tx) * (1 - ty) + (fy[k + W] * (1 - tx) + fy[k + W + 1] * tx) * ty;
    const L = Math.hypot(c0, s0);
    if (L < 1e-9) return [1, 0];
    const c = c0 / L;
    const x = Math.sqrt(Math.max(0, (1 + c) / 2));
    const y = Math.sqrt(Math.max(0, (1 - c) / 2));
    return [x, s0 < 0 ? -y : y];
  };
  return { dir, grid: { x0, y0, W, H } };
}

/**
 * 上游 tensor.ts:412-484 traceStreamlines：等距流线（Jobard–Lefer）。
 * opts: { family:boolean(副走向), sep:(q)=>number, open:(q)=>bool, bounds:[x0,y0,x1,y1], fixed: P[][] }
 */
export function traceStreamlines(seedHash, center, F, o) {
  const hash = new PtHash(clamp(o.sep(center) * 0.45, 16, 64));
  o.fixed.forEach((line, k) => {
    for (const q of resample(line, 6)) hash.add(q, -2 - k);
  });
  const lines = [];
  const field = (q) => {
    const d = F.dir(q);
    return o.family ? [-d[1], d[0]] : d;
  };
  const dirAt = (q, px, py) => {
    let [dx, dy] = field(q);
    if (dx * px + dy * py < 0) { dx = -dx; dy = -dy; }
    return [dx, dy];
  };
  const trace = (s, sep, id) => {
    const halves = [];
    for (const sg of [1, -1]) {
      const d0 = field(s);
      let px = d0[0] * sg, py = d0[1] * sg;
      let q = s;
      const seg = [];
      for (let st = 0; st < 900; st++) {
        const d1 = dirAt(q, px, py);
        const mid = [q[0] + (d1[0] * TRACE_STEP) / 2, q[1] + (d1[1] * TRACE_STEP) / 2];
        const d2 = dirAt(mid, d1[0], d1[1]);
        const nq = [q[0] + d2[0] * TRACE_STEP, q[1] + d2[1] * TRACE_STEP];
        if (d2[0] * px + d2[1] * py < 0.8) break;
        if (!o.open(nq)) break;
        const sp = Math.min(sep, o.sep(nq));
        if (hash.near(nq, sp * 0.55, id)) break;
        seg.push(nq);
        q = nq;
        px = d2[0]; py = d2[1];
        if (seg.length > 40 && dist(nq, s) < TRACE_STEP * 1.5) break;
      }
      halves.push(seg);
    }
    return [...halves[1].reverse(), s, ...halves[0]];
  };
  const [bx0, by0, bx1, by1] = o.bounds;
  const c = center;
  const G = 30;
  const seeds = [];
  for (let j = Math.floor((by0 - c[1]) / G); j * G + c[1] <= by1; j++) {
    for (let i = Math.floor((bx0 - c[0]) / G); i * G + c[0] <= bx1; i++) {
      const cell = [c[0] + i * G, c[1] + j * G];
      const q = [
        cell[0] + (hashAt(seedHash, cell, 'tensor.seed.x', o.family ? 1 : 0, center) - 0.5) * G,
        cell[1] + (hashAt(seedHash, cell, 'tensor.seed.y', o.family ? 1 : 0, center) - 0.5) * G,
      ];
      seeds.push([dist(q, c) + hashAt(seedHash, cell, 'tensor.seed.o', o.family ? 1 : 0, center) * G, q]);
    }
  }
  seeds.sort((a, b) => a[0] - b[0]);
  for (const [, s] of seeds) {
    if (!o.open(s)) continue;
    const sep = o.sep(s);
    if (hash.near(s, sep * 0.9)) continue;
    const id = lines.length;
    const pts = trace(s, sep, id);
    if (pts.length * TRACE_STEP < sep * 1.6) continue;
    lines.push({ pts, sep });
    for (const q of pts) hash.add(q, id);
  }
  return lines;
}

/**
 * 原型 pickArterials（map-bing-style.html:652-683）：主干 = 疏族主街的子集。
 * 街坊天然以主干为界，宽度顺序（主干 > 主街 > 巷）与间距顺序（疏 > 中 > 密）一致；
 * 绝不另积一遍流线当主干（那会穿过街坊、切地块，即"又粗又细没语义"的根因）。
 * 产品无江/城墙，wallEnd 用「端点接近城缘」、dc 阈值按 extent 等比缩放。
 */
export function pickArterials(mains, center, extent, open) {
  const E = Math.max(100, extent);
  const C = center || [0, 0];
  const lineLen = (l) => {
    let s = 0;
    for (let i = 1; i < l.length; i++) s += dist(l[i], l[i - 1]);
    return s;
  };
  // 端头“到头”= 到城缘，或到河岸（2026-12-25：有穿城河时主街停在河岸，不算半截路）
  const wallEnd = (p) => dist(p, C) >= E * 0.72 || (typeof open === 'function' && !open(p));
  const pool = mains.map((l) => {
    if (l.pts.length < 8) return null;
    const len = lineLen(l.pts);
    if (len < E * 0.55) return null;
    if (!wallEnd(l.pts[0]) && !wallEnd(l.pts[l.pts.length - 1])) return null;
    let dc = 1e9;
    for (const p of l.pts) {
      const d = dist(p, C);
      if (d < dc) dc = d;
    }
    if (dc > E * 0.95) return null;
    return {
      l, len, dc,
      score: len * 0.6 - dc * 0.45 + (dc < E * 0.28 ? 380 : 0) + (dc < E * 0.12 ? 260 : 0) + (dc < E * 0.04 ? 150 : 0),
    };
  }).filter(Boolean).sort((a, b) => b.score - a.score);
  const picked = [];
  const minGap = E * 0.14;
  const closeTo = (l) => picked.some((p) => {
    for (let i = 0; i < l.pts.length; i += 2) {
      for (let j = 0; j < p.l.pts.length; j += 2) {
        if (dist(l.pts[i], p.l.pts[j]) < minGap) return true;
      }
    }
    return false;
  });
  // 主干只占疏族的一部分：小城（河把主街切短后只剩几条）也要留住“主街”这一级，不能全提成主干
  const maxPick = Math.max(1, Math.min(8, Math.floor(mains.length * 0.6)));
  for (const o of pool) {
    if (picked.length >= maxPick) break;
    if (closeTo(o.l)) continue;
    picked.push(o);
  }
  // 兜底：城太小时至少 1~4 条主干（始终给 main 留 ≥2 条）
  const floorPick = mains.length >= 3 ? Math.min(maxPick, Math.max(1, Math.min(4, mains.length - 2))) : 0;
  if (picked.length < floorPick) {
    const rest = mains.slice().sort((a, b) => lineLen(b.pts) - lineLen(a.pts));
    for (const l of rest) {
      if (picked.length >= floorPick) break;
      if (lineLen(l.pts) < E * 0.2 || picked.some((p) => p.l === l)) continue;
      picked.push({ l, len: lineLen(l.pts) });
    }
  }
  return picked.map((o) => o.l);
}

/**
 * 城市街道网：建场 → 追两族流线。
 * input: { seed, extent, lines:[{points,kind:'road'|'shore'}], motif, roadSep }
 */
/** 原型 joinEnds：街的端头往前探到另一条线（丁字口），不再留断头路 */
export function joinEnds(lines, others, reach, open) {
  const hash = new PtHash(6);
  others.forEach((l, k) => { for (const q of l.pts) hash.add(q, -2 - k); });
  for (const l of lines) {
    if (l.pts.length < 4) continue;
    for (const head of [true, false]) {
      const e = head ? l.pts[0] : l.pts[l.pts.length - 1];
      const p = head ? l.pts[2] : l.pts[l.pts.length - 3];
      const d = dist(e, p);
      if (d < 1e-6) continue;
      const ux = (e[0] - p[0]) / d, uy = (e[1] - p[1]) / d;
      for (let st = 2; st <= reach; st += 2) {
        const m = [e[0] + ux * st, e[1] + uy * st];
        const hit = hash.nearestPoint(m, 3.5);
        if (hit) { head ? l.pts.unshift(hit) : l.pts.push(hit); break; }
        if (open && !open(m)) break;
      }
    }
  }
  return lines;
}

export function generateStreetField(input = {}) {
  const seed = input.seed ?? 'city';
  const seedHash = seedHashOf(seed);
  const center = [num(input.center && input.center[0], 0), num(input.center && input.center[1], 0)];
  const extent = Math.max(100, num(input.extent, 400));
  const lines = (input.lines || []).map((l) => ({
    kind: l.kind === 'shore' ? 'shore' : 'road',
    points: (l.points || []).map((p) => (Array.isArray(p) ? [num(p[0], 0), num(p[1], 0)] : [num(p.x, 0), num(p.y, 0)])),
    weight: num(l.weight, 1),
  }));
  const traits = fieldTraits(seedHash, center, { motif: input.motif, shoreLines: lines.filter((l) => l.kind === 'shore') });
  const F = buildField({ seedHash, center, extent, pad: 60, traits, lines });
  const sep = Math.max(20, num(input.roadSep, 60));
  const bounds = [center[0] - extent, center[1] - extent, center[0] + extent, center[1] + extent];
  // open = 城区圆内 + 调用方可选禁区（如城市自带河的河面，2026-12-25）：原型 openAt 的司天版
  const userOpen = typeof input.openAt === 'function' ? input.openAt : null;
  const open = (q) => Math.hypot(q[0] - center[0], q[1] - center[1]) <= extent && (!userOpen || userOpen(q));
  // 原型 buildCity 的径向 grain（城心密、墙根疏）+ 疏密两族街距（19:76 @ roadSep=60）：
  // 窄而密 = 巷（fam 0），宽而疏 = 主街（fam 1）；同距会让两族流线织成十字网、街区不贴街线。
  const grain = (q) => {
    const t = Math.min(1, Math.hypot(q[0] - center[0], q[1] - center[1]) / (extent * 0.95));
    return 1.24 - 0.62 * t * t;
  };
  const sepLane = (q) => Math.max(10, (sep * 19 / 60) / grain(q));
  const sepMain = (q) => Math.max(30, (sep * 76 / 60) / grain(q));
  const majors = traceStreamlines(seedHash, center, F, { sep: sepLane, open, bounds, fixed: [], family: false });
  const minors = traceStreamlines(seedHash, center, F, { sep: sepMain, open, bounds, fixed: [], family: true });
  joinEnds(minors, majors, 24, open);
  // 主干 = 疏族主街（minors）的子集，街坊以主干为界；其余疏族为主街，密族为巷
  const arterials = pickArterials(minors, center, extent, open);
  const arterialSet = new Set(arterials);
  const mainStreets = minors.filter((l) => !arterialSet.has(l));
  return {
    version: 3,
    seed,
    center,
    extent,
    traits,
    field: F,
    majors,
    minors,
    arterials,
    mainStreets,
    sepLane,
    sepMain,
    fieldGrid: F.grid,
    stats: {
      major: majors.length,
      minor: minors.length,
      arterial: arterials.length,
      mainStreet: mainStreets.length,
      majorPoints: majors.reduce((s, l) => s + l.pts.length, 0),
      minorPoints: minors.reduce((s, l) => s + l.pts.length, 0),
    },
  };
}

// ════════════════════════════════════════════════════════════════════════
// 街区层：站点 + Voronoi（移植自 cartographer-src 的 tensor.ts / geom.ts / outer.ts）
// tensor.ts:501-562 cellSites；geom.ts:409-477 voronoiNb；geom.ts:84-112 clipHalf/dedupe
// ════════════════════════════════════════════════════════════════════════

const lerpP = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** 上游 geom.ts:84-102 clipHalf：用平分线裁凸多边形（保留 side<=0 的一半） */
export function clipHalf(poly, o, n) {
  const out = [];
  const len = poly.length;
  if (!len) return out;
  const side = (p) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
  let prev = poly[len - 1];
  let sp = side(prev);
  for (let i = 0; i < len; i++) {
    const cur = poly[i];
    const sc = side(cur);
    if (sc <= 0) {
      if (sp > 0) out.push(lerpP(prev, cur, sp / (sp - sc)));
      out.push(cur);
    } else if (sp <= 0) out.push(lerpP(prev, cur, sp / (sp - sc)));
    prev = cur;
    sp = sc;
  }
  return dedupe(out);
}

/** 上游 geom.ts:104-112 dedupe */
export function dedupe(poly, eps = 1e-6) {
  const out = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > eps || Math.abs(q[1] - p[1]) > eps) out.push(p);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) <= eps
    && Math.abs(out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

/**
 * 上游 geom.ts:409-477 voronoiNb：逐站点用平分线裁包围盒 + 邻接。
 * 这里去掉 memo（司天单次生成，不需要成长动画缓存）。
 */
export function voronoiNb(sites, bounds) {
  const [x0, y0, x1, y1] = bounds;
  const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const n = sites.length;
  const G = Math.max(1, Math.sqrt(((x1 - x0) * (y1 - y0)) / Math.max(1, n)) * 1.2);
  const GW = Math.max(1, Math.ceil((x1 - x0) / G));
  const GH = Math.max(1, Math.ceil((y1 - y0) / G));
  const grid = Array.from({ length: GW * GH }, () => []);
  const cellOf = (q) => [clamp(Math.floor((q[0] - x0) / G), 0, GW - 1), clamp(Math.floor((q[1] - y0) / G), 0, GH - 1)];
  sites.forEach((q, i) => {
    const [gx, gy] = cellOf(q);
    grid[gy * GW + gx].push(i);
  });
  const cells = [];
  const nb = [];
  const maxRing = Math.max(GW, GH);
  for (let i = 0; i < n; i++) {
    const s = sites[i];
    const [gx, gy] = cellOf(s);
    let cell = box;
    const used = [];
    for (let ring = 0; ring <= maxRing; ring++) {
      if (ring > 1) {
        let far = 0;
        for (const p of cell) far = Math.max(far, (p[0] - s[0]) ** 2 + (p[1] - s[1]) ** 2);
        if (((ring - 1) * G) / 2 > Math.sqrt(far)) break;
      }
      const cand = [];
      for (let yy = gy - ring; yy <= gy + ring; yy++) {
        if (yy < 0 || yy >= GH) continue;
        for (let xx = gx - ring; xx <= gx + ring; xx++) {
          if (xx < 0 || xx >= GW) continue;
          if (Math.max(Math.abs(xx - gx), Math.abs(yy - gy)) !== ring) continue;
          for (const j of grid[yy * GW + xx]) if (j !== i) cand.push(j);
        }
      }
      cand.sort((a, b) => ((sites[a][0] - s[0]) ** 2 + (sites[a][1] - s[1]) ** 2) - ((sites[b][0] - s[0]) ** 2 + (sites[b][1] - s[1]) ** 2));
      for (const j of cand) {
        const t = sites[j];
        const m = [(s[0] + t[0]) / 2, (s[1] + t[1]) / 2];
        const next = clipHalf(cell, m, [t[0] - s[0], t[1] - s[1]]);
        if (next.length !== cell.length || next.some((p, k) => p !== cell[k])) used.push(j);
        cell = next;
        if (cell.length < 3) break;
      }
      if (cell.length < 3) break;
    }
    cells.push(cell);
    const list = [];
    for (const j of used) {
      const t = sites[j];
      let on = 0;
      for (const p of cell) if (Math.abs(dist(p, s) - dist(p, t)) < 0.05) on++;
      if (on >= 2) list.push(j);
    }
    nb.push(list);
  }
  for (let i = 0; i < n; i++) for (const j of nb[i]) if (!nb[j].includes(i)) nb[j].push(i);
  return { cells, nb };
}

/**
 * 上游 tensor.ts:501-562 cellSites：两族流线围成的格子中心作站点。
 * 站点喂给 Voronoi 后，单元边界贴着流线 —— 街坊因此顺坡、顺河弯。
 */
export function cellSites(seedHash, center, majors, minors, o) {
  const hash = new PtHash(8);
  majors.forEach((l, k) => { for (const q of l.pts) hash.add(q, k); });
  const cross = new PtHash(6);
  minors.forEach((l, k) => { for (const q of l.pts) cross.add(q, k); });
  const siteHash = new PtHash(12);
  const out = [];
  // 原型 cellSites 的关键修复（2026-12-25 补齐）：相邻主线量到的是同一个格子中心，
  // 不去重会留成对相距 ~4px 的站点进 Voronoi → 切出 5~6 边碎单元、边界不贴街线。
  const addSite = (q) => {
    const minSep = typeof o.minSepOf === 'function' ? o.minSepOf(q[0], q[1]) : 0;
    if (minSep > 0 && siteHash.near(q, minSep)) return;
    siteHash.add(q, out.length);
    out.push(q);
  };
  majors.forEach((l, k) => {
    const step = typeof o.along === 'function' ? o.along(l.pts[0]) : 48;
    const pts = l.pts;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
    const L = cum[cum.length - 1];
    const cuts = [0];
    let last = -1;
    for (let i = 0; i < pts.length; i++) {
      const id = cross.nearest(pts[i], TRACE_STEP * 0.75);
      if (id < 0 || id === last) continue;
      last = id;
      if (hashAt(seedHash, pts[i], 'tensor.merge', 0, center) < o.merge) continue;
      cuts.push(cum[i]);
    }
    cuts.push(L);
    const mids = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i];
      const b = cuts[i + 1];
      if (b - a < step * 0.35) continue;
      const n = Math.max(1, Math.round((b - a) / (step * 1.5)));
      for (let t = 0; t < n; t++) mids.push(a + ((b - a) * (t + 0.5)) / n);
    }
    let j = 0;
    for (const sm of mids) {
      while (j + 2 < cum.length && cum[j + 1] < sm) j++;
      const a = pts[j];
      const b = pts[j + 1] ?? pts[j];
      const d = dist(a, b);
      if (d < 1e-9) continue;
      const t = (sm - cum[j]) / d;
      const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const nx = -(b[1] - a[1]) / d;
      const ny = (b[0] - a[0]) / d;
      for (const sg of [1, -1]) {
        let gap = step;
        for (let s = 4; s <= step * 1.4; s += 3) {
          const m = [q[0] + nx * s * sg, q[1] + ny * s * sg];
          if (!o.open(m) || hash.near(m, 4, k)) { gap = s; break; }
        }
        addSite([q[0] + nx * (gap / 2) * sg, q[1] + ny * (gap / 2) * sg]);
      }
    }
  });
  return out;
}

/** 多边形面积（鞋带，绝对值） */
export function polyArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

/** 多边形质心 */
export function polyCenter(poly) {
  let x = 0, y = 0;
  for (const p of poly) { x += p[0]; y += p[1]; }
  return [x / poly.length, y / poly.length];
}

/**
 * 完整城市：场 → 两族流线 → 站点 → Voronoi 街区。
 * input 同 generateStreetField，另可给 rowSep/rowAlong（上游 outer.ts:181-182 = 0.8/1.2）。
 */
export function generateCityBlocks(input = {}) {
  const field = generateStreetField(input);
  const { seedHash } = { seedHash: seedHashOf(field.seed) };
  const center = field.center;
  const extent = field.extent;
  const rowSep = num(input.rowSep, 0.8);
  const rowAlong = num(input.rowAlong, 1.2);
  const sepLane = field.sepLane || (() => 19);
  const sepMain = field.sepMain || (() => 76);
  const baseSep = (x, y) => Math.sqrt(sepLane([x, y]) * sepMain([x, y]));
  const userOpen = typeof input.openAt === 'function' ? input.openAt : null;
  const sites = cellSites(seedHash, center, field.majors, field.minors, {
    open: (q) => Math.hypot(q[0] - center[0], q[1] - center[1]) <= extent && (!userOpen || userOpen(q)),
    along: () => (rowSep > 0 && rowAlong > 0 ? (sepLane(center) / rowSep) * rowAlong * 1.68 : 48),
    minSepOf: (x, y) => baseSep(x, y) * 0.465,
    merge: field.traits.motif === 'drift' ? 0.12 : 0.08,
  });
  const bounds = [center[0] - extent, center[1] - extent, center[0] + extent, center[1] + extent];
  const { cells, nb } = voronoiNb(sites, bounds);
  const blocks = [];
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.length < 3) continue;
    const c = polyCenter(cell);
    const dc = Math.hypot(c[0] - center[0], c[1] - center[1]);
    const a = polyArea(cell);
    if (dc > extent || a < 30) continue;
    blocks.push({ id: `ward-${i}`, site: sites[i], polygon: cell, center: c, area: a, neighbors: nb[i] });
  }
  return {
    version: 4,
    seed: field.seed,
    center,
    extent,
    traits: field.traits,
    majors: field.majors,
    minors: field.minors,
    arterials: field.arterials,
    mainStreets: field.mainStreets,
    sites,
    blocks,
    stats: {
      ...field.stats,
      sites: sites.length,
      blocks: blocks.length,
      blockArea: blocks.reduce((s, b) => s + b.area, 0),
    },
  };
}
