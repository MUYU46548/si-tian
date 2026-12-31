/**
 * cityProto.js —— 原型（prototype/map-bing-style.html）城市生成链的产品移植
 *
 * 2026-12-25 续（暮雨：“改后仍有部分穿房，而且路太怪……城墙等怎么没了？之前可是做了一堆东西的”）：
 *   前几轮产品侧只迁了 Cartographer 派生的街道场/矩形街区/宗地/水系骨架，观感与原型差一截：
 *   街区不贴路、朝向单一、没有城郭/地标大院/郊野/桥/湖。这里把原型 `buildCity()` 的整条生成链
 *   按原型口径搬进来（纯函数、无 DOM）：
 *     - 城市形状 urbanAt（椭圆 + 噪声边缘）/ 高度山体 / 江（RIVER 固定走向 + 宽度变化）/ 支流 / 湖
 *     - 街道场 buildField（底向 + 片区朝向 fbm + 老城环向 + 顺江 + 官道引导）/ 流线 / 站点 / 加权 Voronoi / 矩形化
 *     - 主干 pickArterials / 街网清理 cleanNetwork / 顺城街 / 滨河路 / 官道
 *     - 城外郊野 buildCountry（杜能圈田块/条田/林地/村舍）
 *     - 城郭 buildWall（urbanAt 等值环 → 城墙实/断段 → 城门 → 敌台 → 护城河 → 水门）
 *     - 地标大院 buildLandmarks（衙署/文庙/市集/鼓楼 占地院落 + 院落 op 计划）
 *     - 街区定性 classifyCells（建成/公园/园圃/贴墙绿带/河面/地标占位）
 *     - 跨江桥 pairBridges
 *   仍按产品口径输出：文档米制、中心原点、y 向上（frame = ±extent），
 *   原型 px（1600×1100，CITY=[820,560]，CITY_R=520）→ 产品：以 CITY 为中心取 1280×1280 方窗，
 *   scale = extent / 640，y 取反。输出 layers：water / roads / blocks / parcels / country / walls / landmarks。
 *
 * 注：城市文档的数据层仍落在 cityDoc 既有 schema（新增 country 层、water 里的支流/湖形、walls 几何、地标 plan）。
 *     原型里的时代/形态档/人口生长/关厢/宫城/街区细节（行道树/斑马线/渠化）暂未迁。
 */

import { seedHashOf, clipHalf, dedupe, polyArea } from './cityPlan.js';
import { rectifyBlockPoly, parcelsOf, parcelSeedOf, bands, lotRoofRect, buildRoofCorridor, clipPolyOutOfCorridor, corridorOverlap } from './cityParcels.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
// 注（2026-12-27）：试过把 Math.hypot 换 sqrt 提速，但 1ulp 舍入差会改变几何/哈希（逐字节不可复现已回退）。
const D2 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// ═══ 原型世界常量（px，y 向下）════════════════════════════════════════════
export const PROTO = { W: 1600, H: 1100, CITY: [820, 560], R: 520, HALF: 640 };

let SEED = 0;
/** 原型 ihash（全局 SEED → 本模块按 build 设置；确定性） */
function ihash(x, y, t) {
  let h = ((SEED ^ Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(t | 0, 0x27d4eb2f)) >>> 0);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// 稳定对象 ID（2026-12-26 编辑契约）：由几何位置散列（+ 重名序号）得出，不再用数组下标 ——
// 同 seed 重生成逐字节一致；局部增删对象不会让全城 ID 顺移（AreaMap 投影/手改对照都按 ID 认对象）。
let __idUsed = null;
function stableId(prefix, nums) {
  let h = 2166136261 >>> 0;
  for (const v of nums) {
    h ^= (Math.round(Number(v) * 4) | 0) >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h ^= h >>> 15;
  }
  const base = `${prefix}-${(h >>> 0).toString(36)}`;
  if (!__idUsed) return base;
  let id = base, k = 2;
  while (__idUsed.has(id)) id = `${base}-${k++}`;
  __idUsed.add(id);
  return id;
}
function vnoise(x, y, t) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const tx = x - ix, ty = y - iy;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const a = ihash(ix, iy, t), b = ihash(ix + 1, iy, t);
  const c = ihash(ix, iy + 1, t), d = ihash(ix + 1, iy + 1, t);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
function fbm(x, y, t, oct = 4) {
  let s = 0, a = 0.5, f = 1, sum = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f, t + i); sum += a; a *= 0.5; f *= 2; }
  return s / sum;
}

// ── 地形（原型 mountainMask/heightAt）：只用作田垄朝向与林地分片 ──
function mountainMask(x, y) {
  const n = fbm(x / 260, y / 260, 11, 3) - 0.5;
  const d1 = Math.hypot((x - 60) / 1.0, (y - 40) / 0.75);
  const d2 = Math.hypot((x - 980) / 1.2, (y + 220) / 0.5);
  return Math.max(1 - d1 / 760, 1 - d2 / 620) + n * 0.55;
}
function heightAt(x, y) {
  const m = Math.max(0, mountainMask(x, y));
  return m * (0.55 + 0.45 * fbm(x / 90, y / 90, 21, 5));
}

// ── 水系：原型 RIVER/TRIBUTARIES/LAKES（固定走向 → 城市自带水，不靠行星底图）──
const RIVER = [
  [-60, 250], [140, 300], [330, 360], [470, 470], [560, 600],
  [700, 690], [900, 720], [1080, 660], [1230, 560], [1420, 500], [1680, 470],
];
function catmull(pts, t) {
  const n = pts.length - 1;
  const i = Math.min(n - 1, Math.floor(t * n));
  const u = t * n - i;
  const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
  const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u);
  return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
}
const RIVER_SAMPLES = (() => {
  const out = [];
  for (let i = 0; i <= 260; i++) out.push(catmull(RIVER, i / 260));
  return out;
})();
function riverWidth(i) {
  const t = i / (RIVER_SAMPLES.length - 1);
  return 46 + 44 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + 16 * vnoise(t * 8, 0, 31);
}
function nearRiver(x, y) {
  // 2026-12-27 性能：261 点全扫太慢（生成热点 2%+）→ 粗扫每 8 点找最近，再在 ±16 窗口精扫（曲线平滑，结果一致）
  const n = RIVER_SAMPLES.length;
  let best = 1e18, bi = 0;
  for (let i = 0; i < n; i += 8) {
    const p = RIVER_SAMPLES[i];
    const dx = p[0] - x, dy = p[1] - y;
    const d = dx * dx + dy * dy;
    if (d < best) { best = d; bi = i; }
  }
  const lo = Math.max(0, bi - 16), hi = Math.min(n - 1, bi + 16);
  let best2 = 1e18, bi2 = bi;
  for (let i = lo; i <= hi; i++) {
    const p = RIVER_SAMPLES[i];
    const dx = p[0] - x, dy = p[1] - y;
    const d = dx * dx + dy * dy;
    if (d < best2) { best2 = d; bi2 = i; }
  }
  return { d: Math.sqrt(best2), i: bi2, half: riverWidth(bi2) / 2 };
}
const TRIBUTARIES = [
  [[120, 60], [180, 180], [300, 250], [360, 355]],
  [[820, 80], [800, 220], [690, 380], [610, 555]],
  [[1180, 1080], [1140, 900], [1120, 740], [1080, 660]],
  [[1480, 900], [1380, 780], [1310, 640], [1240, 560]],
  [[380, 1080], [420, 900], [470, 720], [520, 600]],
];
const LAKES = [
  { x: 260, y: 500, r: 46 }, { x: 300, y: 540, r: 30 },
  { x: 980, y: 300, r: 40 }, { x: 1040, y: 340, r: 26 },
  { x: 760, y: 880, r: 52 }, { x: 830, y: 920, r: 34 },
  { x: 1320, y: 780, r: 38 }, { x: 180, y: 820, r: 30 },
];
function nearLakePad(x, y, pad) {
  for (const l of LAKES) {
    const dx = (x - l.x) / (l.r + pad), dy = (y - l.y) / (l.r * 0.8 + pad);
    if (dx * dx + dy * dy < 1) return true;
  }
  return false;
}
function urbanAt(x, y) {
  const [CX, CY] = PROTO.CITY, R = PROTO.R;
  const dx = (x - CX) / 1.18, dy = (y - CY) / 0.92;
  const r = Math.hypot(dx, dy);
  const edge = fbm(x / 260, y / 260, 41, 3) - 0.5;
  const lobe = fbm(x / 520, y / 520, 42, 2) - 0.5;
  const mountain = Math.max(0, mountainMask(x, y));
  const u = 1 - r / R + edge * 0.55 + lobe * 0.32 - mountain * 0.5;
  return Math.max(0, Math.min(1, u * 2.4));
}
function ringNorm(x, y) {
  return Math.hypot((x - PROTO.CITY[0]) / 1.18, (y - PROTO.CITY[1]) / 0.92) / (PROTO.R * 0.95);
}
function waterDist(p) {
  const nr = nearRiver(p[0], p[1]);
  let d = nr.d - nr.half;
  for (const l of LAKES) d = Math.min(d, Math.hypot(p[0] - l.x, p[1] - l.y) - l.r * 0.85);
  return d;
}

// ── 几何小件 ──────────────────────────────────────────────────────────────
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = a[0] + dx * t, qy = a[1] + dy * t;
  const ex = p[0] - qx, ey = p[1] - qy;
  return { d: Math.sqrt(ex * ex + ey * ey), t, q: [qx, qy] };
}
function segIntersect(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, p: [a[0] + r[0] * t, a[1] + r[1] * t] };
}
function pointInPoly(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function loopDistTo(p, loop) {
  let d = 1e9;
  for (let i = 0; i < loop.length; i++) {
    const s = segDist(p, loop[i], loop[(i + 1) % loop.length]);
    if (s.d < d) d = s.d;
  }
  return d;
}
function areaDensity(x, y) { return 0.45 + fbm(x / 230, y / 230, 77, 3) * 1.15; }

// ── 加权 Voronoi（原型 voronoi：power diagram，站点可带权重）──
function voronoi(sites, bounds) {
  const [x0, y0, x1, y1] = bounds;
  const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const n = sites.length;
  const G = Math.max(1, Math.sqrt(((x1 - x0) * (y1 - y0)) / Math.max(1, n)) * 1.2);
  const GW = Math.max(1, Math.ceil((x1 - x0) / G)), GH = Math.max(1, Math.ceil((y1 - y0) / G));
  const grid = Array.from({ length: GW * GH }, () => []);
  const cellOf = (q) => [clamp(Math.floor((q[0] - x0) / G), 0, GW - 1), clamp(Math.floor((q[1] - y0) / G), 0, GH - 1)];
  sites.forEach((q, i) => { const [gx, gy] = cellOf(q); grid[gy * GW + gx].push(i); });
  const cells = [];
  const maxRing = Math.max(GW, GH);
  for (let i = 0; i < n; i++) {
    const s = sites[i];
    const [gx, gy] = cellOf(s);
    let cell = box;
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
        const ws = s[2] || 0, wt = t[2] || 0;
        const dx = t[0] - s[0], dy = t[1] - s[1];
        const d2 = dx * dx + dy * dy || 1;
        const f = (ws - wt) / (2 * d2);
        const m = [(s[0] + t[0]) / 2 - dx * f, (s[1] + t[1]) / 2 - dy * f];
        cell = clipHalf(cell, m, [dx, dy]);
        if (cell.length < 3) break;
      }
      if (cell.length < 3) break;
    }
    cells.push(cell);
  }
  return cells;
}

// ── 街道场（原型 buildField：fbm 片区朝向 + 环向 + 顺江 + 官道引导）──
const STEP = 5, GRAIN0 = 0.42;
// 2026-12-29 性能：格子表从 Map 换成“扁平数组（世界范围留 320px 余量）”——near 是生成最热函数之一，
// Map.get 换数组下标后快一截；结果与格子大小无关（near/scan 半径覆盖整格，点只落一格）。
class PtHash {
  constructor(cs) {
    this.cs = cs;
    this.x0 = -320; this.y0 = -320;
    this.nx = Math.ceil((PROTO.W + 640) / cs);
    this.ny = Math.ceil((PROTO.H + 640) / cs);
    this.g = new Array(this.nx * this.ny);
  }
  add(x, y, id) {
    const cs = this.cs;
    const i = Math.floor((x - this.x0) / cs), j = Math.floor((y - this.y0) / cs);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return;
    const k = i * this.ny + j;
    let a = this.g[k]; if (!a) this.g[k] = (a = []);
    a.push(x, y, id);
  }
  scan(x, y, r, self, visit) {
    const cs = this.cs, n = Math.ceil(r / cs);
    const ci = Math.floor((x - this.x0) / cs), cj = Math.floor((y - this.y0) / cs);
    const g = this.g, nx = this.nx, ny = this.ny;
    const i0 = ci - n < 0 ? 0 : ci - n, i1 = ci + n >= nx ? nx - 1 : ci + n;
    const j0 = cj - n < 0 ? 0 : cj - n, j1 = cj + n >= ny ? ny - 1 : cj + n;
    for (let i = i0; i <= i1; i++) {
      const base = i * ny;
      for (let j = j0; j <= j1; j++) {
        const a = g[base + j]; if (!a) continue;
        for (let t = 0; t < a.length; t += 3) {
          if (a[t + 2] === self) continue;
          const dx = a[t] - x, dy = a[t + 1] - y;
          if (visit(dx * dx + dy * dy, a, t)) return;
        }
      }
    }
  }
  near(x, y, r, self = -1) {
    // 2026-12-27 性能：内联扫描（原实现每次查询都建闭包 + scan 回调，占生成 5%）
    const cs = this.cs, r2 = r * r, n = Math.ceil(r / cs);
    const ci = Math.floor((x - this.x0) / cs), cj = Math.floor((y - this.y0) / cs);
    const g = this.g, nx = this.nx, ny = this.ny;
    const i0 = ci - n < 0 ? 0 : ci - n, i1 = ci + n >= nx ? nx - 1 : ci + n;
    const j0 = cj - n < 0 ? 0 : cj - n, j1 = cj + n >= ny ? ny - 1 : cj + n;
    for (let i = i0; i <= i1; i++) {
      const base = i * ny;
      for (let j = j0; j <= j1; j++) {
        const a = g[base + j]; if (!a) continue;
        for (let t = 0; t < a.length; t += 3) {
          if (a[t + 2] === self) continue;
          const dx = a[t] - x, dy = a[t + 1] - y;
          if (dx * dx + dy * dy < r2) return true;
        }
      }
    }
    return false;
  }
  nearest(x, y, r, self = -1) {
    let best = -1, bd = r * r;
    this.scan(x, y, r, self, (d, a, t) => { if (d < bd) { bd = d; best = a[t + 2]; } });
    return best;
  }
  nearestPoint(x, y, r, self = -1) {
    let best = null, bd = r * r;
    this.scan(x, y, r, self, (d, a, t) => { if (d < bd) { bd = d; best = [a[t], a[t + 1]]; } });
    return best;
  }
}
function blurArr(a, W, H, r, pass) {
  const tmp = new Float32Array(a.length);
  for (let p = 0; p < pass; p++) {
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      let s = 0, n = 0;
      for (let dj = -r; dj <= r; dj++) {
        const jj = j + dj; if (jj < 0 || jj >= H) continue;
        for (let di = -r; di <= r; di++) {
          const ii = i + di; if (ii < 0 || ii >= W) continue;
          s += a[jj * W + ii]; n++;
        }
      }
      tmp[j * W + i] = s / n;
    }
    a.set(tmp);
  }
}

const HIGHWAYS = [
  { pts: [[-40, 150], [300, 195], [700, 250], [1050, 252], [1380, 220], [1660, 180]], label: '官道' },
  { pts: [[170, 1140], [250, 880], [300, 620], [400, 380], [520, 150], [600, -40]], label: '驿路' },
];

function makeField(CFG, F) {
  const C = 8;
  const W = Math.ceil(PROTO.W / C) + 2, H = Math.ceil(PROTO.H / C) + 2;
  const fx = new Float32Array(W * H), fy = new Float32Array(W * H);
  const FU = { wob: 1, turn: 1, ring: 1, ringReach: 1, river: 1, road: 1 };
  const ringW = 2.0 * FU.ring;
  const guideSegs = [];
  for (const h of HIGHWAYS) for (let i = 0; i + 1 < h.pts.length; i++) guideSegs.push([h.pts[i], h.pts[i + 1]]);
  const [CX, CY] = PROTO.CITY, R = PROTO.R;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i - 0.5) * C, y = (j - 0.5) * C;
    let sx = 0, sy = 0;
    const add = (w, th) => { sx += w * Math.cos(2 * th); sy += w * Math.sin(2 * th); };
    add((0.6 + 0.5 * CFG.curvature) * FU.wob,
      GRAIN0 + (fbm(x / 420, y / 420, 701, 3) - 0.5) * (0.15 + 0.5 * CFG.curvature) * FU.turn
      + (fbm(x / 230, y / 230, 703, 3) - 0.5) * (1.6 * CFG.curvature) * FU.turn);
    const dx = x - CX, dy = y - CY, r = Math.hypot(dx, dy) || 1;
    if (r < R * 1.2) add(ringW * Math.exp(-r / (R * 0.18 * FU.ringReach)), Math.atan2(dy, dx) + Math.PI / 2);
    const nr = nearRiver(x, y);
    if (nr.d < 160) {
      const a = RIVER_SAMPLES[Math.max(0, nr.i - 3)];
      const b = RIVER_SAMPLES[Math.min(RIVER_SAMPLES.length - 1, nr.i + 3)];
      add(1.8 * FU.river * Math.exp(-nr.d / 55), Math.atan2(b[1] - a[1], b[0] - a[0]));
    }
    let bd = 1e9, bx = 0, by = 0;
    for (const [ga, gb] of guideSegs) {
      const sd = segDist([x, y], ga, gb);
      if (sd.d < bd) { bd = sd.d; bx = gb[0] - ga[0]; by = gb[1] - ga[1]; }
    }
    if (bd < 240) add(2.4 * FU.road * Math.exp(-bd / 110), Math.atan2(by, bx));
    fx[j * W + i] = sx; fy[j * W + i] = sy;
  }
  blurArr(fx, W, H, 2, 3); blurArr(fy, W, H, 2, 3);
  F.field = { C, W, H, fx, fy };
}
function fieldDir(F, x, y) {
  const { C, W, H, fx, fy } = F.field;
  const gx = clamp(x / C + 0.5, 0, W - 1.001);
  const gy = clamp(y / C + 0.5, 0, H - 1.001);
  const i = gx | 0, j = gy | 0, tx = gx - i, ty = gy - j;
  const k = j * W + i;
  const c = (fx[k] * (1 - tx) + fx[k + 1] * tx) * (1 - ty) + (fx[k + W] * (1 - tx) + fx[k + W + 1] * tx) * ty;
  const s = (fy[k] * (1 - tx) + fy[k + 1] * tx) * (1 - ty) + (fy[k + W] * (1 - tx) + fy[k + W + 1] * tx) * ty;
  return 0.5 * Math.atan2(s, c);
}
function openAt(x, y) {
  if (x < -8 || x > PROTO.W + 8 || y < -8 || y > PROTO.H + 8) return false;
  if (urbanAt(x, y) < 0.115) return false;
  const nr = nearRiver(x, y);
  return nr.d > nr.half + 4;
}

// ═══ 片区肌理（2026-12-26 路网生成重做）══════════════════════════════════════
// 真实地图的城不是“单中心放射 + 全城一个朝向”：先划片区（约 100 个，泊松盘采样），
// 每个片区自带 朝向角 / 密度 / 用地性格（res 居住、market 商市、civic 衙署寺观园地、
// craft 仓储作坊、garden 园圃菜地），街道场按片区朝向铺 → 不同片区不同肌理，交界处自然扭接。
function buildDistricts() {
  const [CX, CY] = PROTO.CITY, R = PROTO.R;
  const G = 122;
  const raw = [];
  for (let y = -50; y < PROTO.H + 50; y += G) for (let x = -50; x < PROTO.W + 50; x += G) {
    const px = x + (ihash(x | 0, y | 0, 1501) - 0.5) * G * 0.75;
    const py = y + (ihash(x | 0, y | 0, 1502) - 0.5) * G * 0.75;
    if (urbanAt(px, py) < 0.16) continue;
    raw.push([px, py]);
  }
  const districts = [];
  raw.forEach(([x, y]) => {
    const rx = Math.round(x), ry = Math.round(y);
    const r = Math.min(1, Math.hypot(x - CX, y - CY) / (R * 1.02));
    let off = (ihash(rx, ry, 1510) - 0.5) * 1.5;
    if (ihash(rx, ry, 1511) < 0.16) off += Math.PI / 4;   // 少量斜街片区
    if (ihash(rx, ry, 1514) < 0.22) off += Math.PI / 2;   // 部分片区转 90° → 全城不再一个主向
    let ang = GRAIN0 + off;
    const nr = nearRiver(x, y);
    if (nr.d < nr.half + 62) {
      // 沿江片区顺江岸方向（+小扰动）
      const a = RIVER_SAMPLES[Math.max(0, nr.i - 4)];
      const b = RIVER_SAMPLES[Math.min(RIVER_SAMPLES.length - 1, nr.i + 4)];
      ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + (ihash(rx, ry, 1512) - 0.5) * 0.34;
    }
    ang = ((ang % Math.PI) + Math.PI) % Math.PI;
    const dens = clamp((1.3 - 0.82 * r * r) * (0.80 + 0.40 * ihash(rx, ry, 1513)), 0.4, 1.32);
    const hu = ihash(rx + 7, ry + 3, 1520);
    let use = 'res';
    if (r < 0.4) use = hu < 0.34 ? 'market' : hu < 0.52 ? 'civic' : 'res';
    else if (hu < 0.1) use = 'market';
    else if (hu < 0.26) use = 'civic';
    else if (hu < 0.44) use = 'craft';
    else if (hu < 0.68) use = 'garden';
    districts.push({ i: districts.length, x, y, ang, dens, ring: r, use });
  });
  return districts;
}
/** 片区空间索引（20px 格 → 最近片区下标；供场/巷道间距/用地查询 O(1)） */
function districtGrid(districts) {
  const C = 20, OX = 4, OY = 4;
  const W = Math.ceil(PROTO.W / C) + 16, H = Math.ceil(PROTO.H / C) + 16;
  const idx = new Int16Array(W * H).fill(-1);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i - OX + 0.5) * C, y = (j - OY + 0.5) * C;
    let best = -1, bd = 1e18;
    for (let k = 0; k < districts.length; k++) {
      const d = districts[k], dx = d.x - x, dy = d.y - y, dd = dx * dx + dy * dy;
      if (dd < bd) { bd = dd; best = k; }
    }
    idx[j * W + i] = best;
  }
  return {
    C, OX, OY, W, H, districts,
    at(x, y) {
      const i = Math.floor(x / C + OX), j = Math.floor(y / C + OY);
      if (i < 0 || j < 0 || i >= W || j >= H) return null;
      const k = idx[j * W + i];
      return k >= 0 ? districts[k] : null;
    },
  };
}
/** 片区肌理街道场：片区朝向为主 + 长波弯曲 + 顺江 + 官道引导（去掉旧版“城心环形”→ 不再同心放射） */
function makeFieldDistrict(CFG, F, dgrid) {
  const C = 8;
  const W = Math.ceil(PROTO.W / C) + 2, H = Math.ceil(PROTO.H / C) + 2;
  const fx = new Float32Array(W * H), fy = new Float32Array(W * H);
  const guideSegs = [];
  for (const h of HIGHWAYS) for (let i = 0; i + 1 < h.pts.length; i++) guideSegs.push([h.pts[i], h.pts[i + 1]]);
  // 2026-12-29 性能：逐格内联（不再每格建 add 闭包 / segDist 不建数组与对象）——结果与旧式逐位一致
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i - 0.35) * C, y = (j - 0.35) * C;
    const d = dgrid.at(x, y);
    const base = d ? d.ang : GRAIN0;
    const th = base
      + (fbm(x / 300, y / 300, 1701, 3) - 0.5) * 0.42 * (0.6 + CFG.curvature)
      + (fbm(x / 92, y / 92, 1703, 2) - 0.5) * 0.26 * CFG.curvature;
    let sx = Math.cos(2 * th), sy = Math.sin(2 * th);
    const nr = nearRiver(x, y);
    if (nr.d < nr.half + 110) {
      const a = RIVER_SAMPLES[Math.max(0, nr.i - 3)];
      const b = RIVER_SAMPLES[Math.min(RIVER_SAMPLES.length - 1, nr.i + 3)];
      const w = 2.6 * Math.exp(-(nr.d - nr.half) / 42);
      const a2 = 2 * Math.atan2(b[1] - a[1], b[0] - a[0]);
      sx += w * Math.cos(a2); sy += w * Math.sin(a2);
    }
    let bd2 = 1e18, bx = 0, by = 0;
    for (let gi = 0; gi < guideSegs.length; gi++) {
      const g = guideSegs[gi], ga = g[0], gb = g[1];
      const gdx = gb[0] - ga[0], gdy = gb[1] - ga[1];
      const L2 = gdx * gdx + gdy * gdy;
      let tt = L2 > 1e-12 ? ((x - ga[0]) * gdx + (y - ga[1]) * gdy) / L2 : 0;
      tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
      const ex = x - (ga[0] + gdx * tt), ey = y - (ga[1] + gdy * tt);
      const dd = ex * ex + ey * ey;
      if (dd < bd2) { bd2 = dd; bx = gdx; by = gdy; }
    }
    const bd = Math.sqrt(bd2);
    if (bd < 190) {
      const w = 1.6 * Math.exp(-bd / 85);
      const a2 = 2 * Math.atan2(by, bx);
      sx += w * Math.cos(a2); sy += w * Math.sin(a2);
    }
    fx[j * W + i] = sx; fy[j * W + i] = sy;
  }
  blurArr(fx, W, H, 2, 3); blurArr(fy, W, H, 2, 3);
  F.field = { C, W, H, fx, fy };
}
function traceStreamlines(F, family, sepOf, hash, skipOf = null) {
  const lines = [], seeds = [], G = 22;
  for (let y = -G; y < PROTO.H + G; y += G) for (let x = -G; x < PROTO.W + G; x += G) {
    seeds.push([x + ihash(x | 0, y | 0, 711) * G, y + ihash(x | 0, y | 0, 712) * G]);
  }
  const [CX, CY] = PROTO.CITY;
  seeds.sort((a, b) => Math.hypot(a[0] - CX, a[1] - CY) - Math.hypot(b[0] - CX, b[1] - CY));
  const dirAt = (x, y, px, py) => {
    const a = fieldDir(F, x, y) + (family ? Math.PI / 2 : 0);
    let dx = Math.cos(a), dy = Math.sin(a);
    if (dx * px + dy * py < 0) { dx = -dx; dy = -dy; }
    return [dx, dy];
  };
  for (const [sx, sy] of seeds) {
    if (!openAt(sx, sy)) continue;
    // 片区稀疏化（2026-12-26）：按位置概率跳种 → 巷道疏密不均、偶有大块地（园圃/大院/空地），不是均匀铺满
    if (skipOf && ihash(Math.round(sx * 2), Math.round(sy * 2), 733 + family * 17) < skipOf(sx, sy)) continue;
    const sep = sepOf(sx, sy);
    if (hash.near(sx, sy, sep * 0.9)) continue;
    const id = lines.length, halves = [];
    for (const sg of [1, -1]) {
      const a0 = fieldDir(F, sx, sy) + (family ? Math.PI / 2 : 0);
      let px = Math.cos(a0) * sg, py = Math.sin(a0) * sg;
      let x = sx, y = sy;
      const seg = [];
      for (let st = 0; st < 700; st++) {
        const [dx, dy] = dirAt(x, y, px, py);
        const [dx2, dy2] = dirAt(x + (dx * STEP) / 2, y + (dy * STEP) / 2, dx, dy);
        if (dx2 * px + dy2 * py < 0.82) break;
        const nx2 = x + dx2 * STEP, ny2 = y + dy2 * STEP;
        if (!openAt(nx2, ny2)) break;
        if (hash.near(nx2, ny2, sepOf(nx2, ny2) * 0.55, id)) break;
        seg.push([nx2, ny2]);
        x = nx2; y = ny2; px = dx2; py = dy2;
        if (seg.length > 50 && Math.hypot(nx2 - sx, ny2 - sy) < STEP * 1.6) break;
      }
      halves.push(seg);
    }
    const pts = [...halves[1].reverse(), [sx, sy], ...halves[0]];
    if (pts.length * STEP < sep * 1.8) continue;
    lines.push(pts);
    for (const p of pts) hash.add(p[0], p[1], id);
  }
  return lines;
}
function cellSites(majors, minors, along, minSepOf) {
  const hash = new PtHash(8), cross = new PtHash(6), out = [];
  const siteHash = new PtHash(12);
  let siteN = 0;
  majors.forEach((l, k) => { for (const p of l) hash.add(p[0], p[1], k); });
  minors.forEach((l, k) => { for (const p of l) cross.add(p[0], p[1], k); });
  const addSite = (x, y) => {
    const minSep = minSepOf ? minSepOf(x, y) : 0;
    if (minSep > 0 && siteHash.near(x, y, minSep)) return;
    siteHash.add(x, y, siteN++);
    out.push([x, y]);
  };
  majors.forEach((pts, k) => {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = cum[cum.length - 1];
    const cuts = [0];
    let last = -1;
    for (let i = 0; i < pts.length; i++) {
      const id = cross.nearest(pts[i][0], pts[i][1], STEP * 0.9);
      if (id < 0 || id === last) continue;
      last = id;
      if (ihash(Math.round(pts[i][0]), Math.round(pts[i][1]), 731) < 0.10) continue;
      cuts.push(cum[i]);
    }
    cuts.push(L);
    const mids = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i], b = cuts[i + 1];
      if (b - a < along * 0.35) continue;
      const n = Math.max(1, Math.round((b - a) / (along * 1.5)));
      for (let t = 0; t < n; t++) mids.push(a + ((b - a) * (t + 0.5)) / n);
    }
    let j = 0;
    for (const sm of mids) {
      while (j + 2 < cum.length && cum[j + 1] < sm) j++;
      const a = pts[j], b = pts[j + 1] || pts[j];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d < 1e-6) continue;
      const t = (sm - cum[j]) / d;
      const qx = a[0] + (b[0] - a[0]) * t, qy = a[1] + (b[1] - a[1]) * t;
      const nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d;
      let gap = along;
      for (let s = 4; s <= along * 1.4; s += 3) {
        const mx = qx + nx * s, my = qy + ny * s;
        if (!openAt(mx, my) || hash.near(mx, my, 4, k)) { gap = s; break; }
      }
      addSite(qx + (nx * gap) / 2, qy + (ny * gap) / 2);
      addSite(qx - (nx * gap) / 2, qy - (ny * gap) / 2);
    }
  });
  return out;
}
function joinEnds(lines, others, reach) {
  const hash = new PtHash(6);
  others.forEach((l, k) => { for (const p of l) hash.add(p[0], p[1], -2 - k); });
  for (const l of lines) {
    if (l.length < 4) continue;
    for (const head of [true, false]) {
      const e = head ? l[0] : l[l.length - 1];
      const p = head ? l[2] : l[l.length - 3];
      const d = Math.hypot(e[0] - p[0], e[1] - p[1]);
      if (d < 1e-6) continue;
      const ux = (e[0] - p[0]) / d, uy = (e[1] - p[1]) / d;
      for (let s = 2; s <= reach; s += 2) {
        const mx = e[0] + ux * s, my = e[1] + uy * s;
        const hit = hash.nearestPoint(mx, my, 3.5);
        if (hit) { head ? l.unshift(hit) : l.push(hit); break; }
        if (!openAt(mx, my)) break;
      }
    }
  }
}
function pickArterials(mains) {
  const lineLen = (l) => { let s = 0; for (let i = 1; i < l.length; i++) s += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return s; };
  const [CX, CY] = PROTO.CITY;
  const wallEnd = (p) => { const nr = nearRiver(p[0], p[1]); return nr.d > nr.half + 22; };
  const pool = mains.map((l) => {
    if (l.length < 8) return null;
    const len = lineLen(l);
    if (len < 170) return null;
    if (!wallEnd(l[0]) && !wallEnd(l[l.length - 1])) return null;
    let dc = 1e9;
    for (const p of l) { const d = Math.hypot(p[0] - CX, p[1] - CY); if (d < dc) dc = d; }
    if (dc > 380) return null;
    return { l, len, dc, score: len * 0.6 - dc * 0.45 + (dc < 110 ? 380 : 0) + (dc < 45 ? 260 : 0) + (dc < 15 ? 150 : 0) };
  }).filter(Boolean).sort((a, b) => b.score - a.score);
  const picked = [];
  const closeTo = (l) => picked.some((p) => {
    for (let i = 0; i < l.length; i += 2) for (let j = 0; j < p.l.length; j += 2) {
      if (Math.hypot(l[i][0] - p.l[j][0], l[i][1] - p.l[j][1]) < 55) return true;
    }
    return false;
  });
  for (const o of pool) {
    if (picked.length >= 8) break;
    if (closeTo(o.l)) continue;
    picked.push(o);
  }
  if (picked.length < 4) {
    const rest = mains.slice().sort((a, b) => lineLen(b) - lineLen(a));
    for (const l of rest) {
      if (picked.length >= 4) break;
      if (lineLen(l) < 60 || picked.some((p) => p.l === l)) continue;
      picked.push({ l, len: lineLen(l) });
    }
  }
  return picked.map((o) => o.l);
}

// ── 城外郊野 buildCountry（杜能圈田块 + 条田 + 村舍/郊野路）──
function furlongAngle(x, y) {
  const gx = heightAt(x + 6, y) - heightAt(x - 6, y);
  const gy = heightAt(x, y + 6) - heightAt(x, y - 6);
  if (Math.hypot(gx, gy) > 0.02) return Math.atan2(gy, gx) + Math.PI / 2;
  return GRAIN0 + (fbm(x / 500, y / 500, 811, 2) - 0.5) * 0.9;
}
function buildCountry() {
  const sites = [];
  const G = 78;
  const [CX, CY] = PROTO.CITY, R = PROTO.R;
  for (let y = -G; y < PROTO.H + G; y += G) for (let x = -G; x < PROTO.W + G; x += G) {
    const px = x + ihash(x | 0, y | 0, 821) * G, py = y + ihash(x | 0, y | 0, 822) * G;
    if (px < -60 || px > PROTO.W + 60 || py < -60 || py > PROTO.H + 60) continue;
    if (urbanAt(px, py) > 0.30) continue;
    const nr = nearRiver(px, py);
    if (nr.d < nr.half + 8) continue;
    sites.push([px, py]);
  }
  const cells = voronoi(sites, [0, 0, PROTO.W, PROTO.H]);
  const blocks = [], lanes = [], hamlets = [];
  let i = 0;
  for (const poly of cells) {
    if (poly.length < 3) continue;
    const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
    const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
    if (urbanAt(cx, cy) > 0.26) continue;
    const nr = nearRiver(cx, cy);
    if (nr.d < nr.half + 4) continue;
    let span = 0;
    for (const p of poly) span = Math.max(span, Math.abs(p[0] - cx), Math.abs(p[1] - cy));
    if (span > 95) continue;
    const ring = Math.hypot(cx - CX, cy - CY) / R;
    const h = heightAt(cx, cy);
    const riverside = nr.d < nr.half + 120;
    const r = ihash(i++, 3, 831);
    let kind;
    if (h > 0.26 || r < 0.12) kind = 'forest';
    else if (riverside) kind = r < 0.55 ? 'meadow' : 'paddy';
    else if (ring < 1.25) kind = r < 0.42 ? 'garden' : r < 0.72 ? 'orchard' : 'pasture';
    else if (ring < 2.3) kind = r < 0.68 ? 'crop' : r < 0.86 ? 'pasture' : 'orchard';
    else kind = r < 0.26 ? 'crop' : r < 0.58 ? 'pasture' : r < 0.82 ? 'scrub' : 'forest';
    const ang = furlongAngle(cx, cy);
    const tone = ihash(i, 5, 832);
    const rec = { poly, kind, ang, tone, cx, cy, ring };
    if (kind === 'crop' || kind === 'paddy' || kind === 'garden') {
      const w = (kind === 'garden' ? 18 : 26) * (1 + Math.min(1.4, (ring - 1) * 0.5));
      const strips = bands(poly, ang, w, (k) => ihash(i, k, 833) - 0.5);
      rec.strips = strips.map((sp, si) => ({ poly: sp, tone: ihash(i, si + 40, 834) }));
    }
    blocks.push(rec);
    if (ring > 1.05 && ring < 2.5 && kind !== 'forest' && kind !== 'paddy' && ihash(i, 7, 835) < 0.22) {
      const laneAng = ang + (Math.PI / 2) * (ihash(i, 9, 836) < 0.5 ? 1 : -1);
      const len = 26 + ihash(i, 11, 837) * 26;
      const lane = [];
      for (let s = 0; s <= 4; s++) {
        const tt = s / 4 - 0.5;
        lane.push([cx + Math.cos(laneAng) * len * tt, cy + Math.sin(laneAng) * len * tt]);
      }
      const houses = [];
      const nh = 3 + Math.floor(ihash(i, 13, 838) * 5);
      for (let k = 0; k < nh; k++) {
        const tt = (k + 0.5) / nh - 0.5;
        const side = ihash(i, k + 20, 839) < 0.5 ? 1 : -1;
        const hx = cx + Math.cos(laneAng) * len * tt + Math.cos(laneAng + Math.PI / 2) * side * 8;
        const hy = cy + Math.sin(laneAng) * len * tt + Math.sin(laneAng + Math.PI / 2) * side * 8;
        houses.push([hx, hy, 8 + ihash(i, k + 30, 840) * 5, 6 + ihash(i, k + 41, 841) * 4, laneAng]);
      }
      hamlets.push({ x: cx, y: cy, houses });
      lanes.push(lane);
      const toCity = Math.atan2(CY - cy, CX - cx);
      const road = [];
      for (let s = 0; s <= 10; s++) {
        const tt = s / 10;
        const w = (ihash(i, s + 50, 842) - 0.5) * 7;
        const px = cx + Math.cos(toCity) * 96 * tt + Math.cos(toCity + Math.PI / 2) * w;
        const py = cy + Math.sin(toCity) * 96 * tt + Math.sin(toCity + Math.PI / 2) * w;
        road.push([px, py]);
        if (urbanAt(px, py) > 0.22) break;
      }
      if (road.length > 3) lanes.push(road);
    }
  }
  return { blocks, lanes, hamlets };
}

/** 关厢（原型 buildSuburb ① 段整段照搬，砖石城；残城缺口段不适用本档） */
function buildSuburbPx(wall, country) {
  const S = { lanes: [], lots: [], blocks: [], parks: [], steles: [], gateEnds: {}, stats: { clusters: 0, lots: 0, blocks: 0, parks: 0, steles: 0, gaps: 0, gapBlocks: 0 } };
  if (!wall || !wall.loop || wall.loop.length < 3) return S;
  const loop = wall.loop;
  const lotQuad = (x, y, ang, len, dep, off, side) => {
    const ux = Math.cos(ang), uy = Math.sin(ang), vx = -uy * side, vy = ux * side;
    const x0 = x + vx * off, y0 = y + vy * off, x1 = x + vx * (off + dep), y1 = y + vy * (off + dep);
    return [[x0 - (ux * len) / 2, y0 - (uy * len) / 2], [x0 + (ux * len) / 2, y0 + (uy * len) / 2],
      [x1 + (ux * len) / 2, y1 + (uy * len) / 2], [x1 - (ux * len) / 2, y1 - (uy * len) / 2]];
  };
  const wallClear = wall.era === 'open' ? 8 : wall.moatD + wall.moatW / 2 + 2;
  const dryLand = (x, y, pad) => x > 8 && x < PROTO.W - 8 && y > 8 && y < PROTO.H - 8
    && waterDist([x, y]) > pad && heightAt(x, y) < 0.32 && loopDistTo([x, y], loop) > wallClear + pad;
  const laneAt = (pts, s) => {
    let acc = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const L = D2(pts[i], pts[i + 1]);
      if (acc + L >= s) {
        const t = L ? (s - acc) / L : 0, a = pts[i], b = pts[i + 1];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[1] - a[1], b[0] - a[0])];
      }
      acc += L;
    }
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    return [b[0], b[1], Math.atan2(b[1] - a[1], b[0] - a[0])];
  };
  wall.gates.forEach((g, gi) => {
    const roll = ihash(gi, 11, 941);
    if (roll < 0.06) return;
    const nrm = g.n || [Math.cos(g.ang || 0), Math.sin(g.ang || 0)];
    let ux0 = Math.cos(g.ang || 0), uy0 = Math.sin(g.ang || 0);
    if (ux0 * nrm[0] + uy0 * nrm[1] < 0) { ux0 = -ux0; uy0 = -uy0; }
    let ddx = ux0 * 0.7 + nrm[0] * 0.5, ddy = uy0 * 0.7 + nrm[1] * 0.5;
    const ddl = Math.hypot(ddx, ddy) || 1; ddx /= ddl; ddy /= ddl;
    const start = wall.moatD + wall.moatW / 2 + 5;
    const want = 78 + ihash(gi, 12, 942) * 64 + (g.prio < 1 ? 22 : 0);
    const a0 = Math.atan2(ddy, ddx);
    const pts = [];
    let x = g.p[0] + nrm[0] * start, y = g.p[1] + nrm[1] * start, ang = a0, len = 0;
    pts.push([x, y]);
    while (len < want) {
      const bend = (ihash(gi, Math.round(len) + 20, 943) - 0.5) * 0.16;
      ang = ang * 0.7 + (a0 + bend) * 0.3;
      const tx = x + Math.cos(ang) * 6, ty = y + Math.sin(ang) * 6;
      if (!dryLand(tx, ty, 3) || pointInPoly(loop, tx, ty)) break;
      x = tx; y = ty; len += 6;
      pts.push([x, y]);
    }
    if (len < 16) return;
    S.lanes.push(pts);
    S.gateEnds[gi] = [x, y, ang];
    S.stats.clusters++;
    const sideLane = (lanePts, sd, off) => {
      const out = [];
      for (let i = 0; i < lanePts.length; i++) {
        const a = lanePts[Math.max(0, i - 1)], b = lanePts[Math.min(lanePts.length - 1, i + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
        out.push([lanePts[i][0] - (dy / L) * off * sd, lanePts[i][1] + (dx / L) * off * sd]);
      }
      return out;
    };
    const backRow = (side, fromPts, fromLen) => {
      for (let s = 6; s < fromLen - 8;) {
        const bl = 12 + ihash(gi, Math.round(s * 3) + side * 57, 947) * 12;
        const dep = 10 + ihash(gi, Math.round(s * 2) + side * 71, 948) * 10;
        if (ihash(gi, Math.round(s * 2) + side * 13, 949) < 0.82) {
          const [px, py, pa] = laneAt(fromPts, s + bl / 2);
          const q = lotQuad(px, py, pa, bl, dep, 12.4, side);
          if (q.every((p) => dryLand(p[0], p[1], 1.5))) { S.blocks.push({ poly: q, gap: false }); S.stats.blocks++; }
        }
        s += bl + 1.8;
      }
    };
    for (const side of [1, -1]) {
      for (let s = 2; s < len - 4;) {
        const wLot = 6 + ihash(gi, Math.round(s * 3) + side * 97, 944) * 3.5;
        if (ihash(gi, Math.round(s * 5) + side * 31, 945) > 0.04) {
          const [px, py, pa] = laneAt(pts, s + wLot / 2);
          const q = lotQuad(px, py, pa, wLot, 8 + ihash(gi, Math.round(s), 946) * 2.5, 2.2, side);
          if (q.every((p) => dryLand(p[0], p[1], 1.5))) { S.lots.push(q); S.stats.lots++; }
        }
        s += wLot + 0.5;
      }
      let shed = false;
      if (len >= 36) {
        const back = sideLane(pts, side, 15.5).slice(1, -1);
        const okN = back.filter((p) => dryLand(p[0], p[1], 2) && !pointInPoly(loop, p[0], p[1])).length;
        if (back.length > 4 && okN >= back.length * 0.7) {
          S.lanes.push(back);
          const blen = (back.length - 1) * 6;
          for (let s = 2; s < blen - 4;) {
            const wLot = 7 + ihash(gi, Math.round(s * 3) + side * 61, 961) * 4.5;
            if (ihash(gi, Math.round(s * 4) + side * 29, 962) > 0.10) {
              const [px, py, pa] = laneAt(back, s + wLot / 2);
              const q = lotQuad(px, py, pa, wLot, 8.5 + ihash(gi, Math.round(s), 963) * 3.5, 2.2, side);
              if (q.every((p) => dryLand(p[0], p[1], 1.5))) { S.lots.push(q); S.stats.lots++; }
            }
            s += wLot + 0.6;
          }
          for (let s = 4; s < blen - 6;) {
            const bl = 11 + ihash(gi, Math.round(s * 3) + side * 57, 947) * 11;
            const dep = 9 + ihash(gi, Math.round(s * 2) + side * 71, 948) * 8;
            if (ihash(gi, Math.round(s * 2) + side * 13, 949) < 0.84) {
              const [px, py, pa] = laneAt(back, s + bl / 2);
              const q = lotQuad(px, py, pa, bl, dep, 11.6, side);
              if (q.every((p) => dryLand(p[0], p[1], 1.5))) { S.blocks.push({ poly: q, gap: false }); S.stats.blocks++; }
            }
            s += bl + 1.6;
          }
          shed = true;
        }
      }
      if (!shed) backRow(side, pts, len);
    }
  });
  return S;
}
/** 郊野路接到各门（原型 extendCountryRoads 照搬）：从关厢末端（没关厢的从壕外）沿出城方向走，遇水/山/城/官道停 */
function extendCountryRoadsPx(wall, suburb, country) {
  if (!wall || !country || !wall.gates) return;
  wall.gates.forEach((g, gi) => {
    const nrm = g.n || [Math.cos(g.ang || 0), Math.sin(g.ang || 0)];
    let ux0 = Math.cos(g.ang || 0), uy0 = Math.sin(g.ang || 0);
    if (ux0 * nrm[0] + uy0 * nrm[1] < 0) { ux0 = -ux0; uy0 = -uy0; }
    let dx0 = ux0 * 0.7 + nrm[0] * 0.5, dy0 = uy0 * 0.7 + nrm[1] * 0.5;
    const dl = Math.hypot(dx0, dy0) || 1; dx0 /= dl; dy0 /= dl;
    const end = suburb && suburb.gateEnds && suburb.gateEnds[gi];
    let x, y, ang0;
    if (end) { x = end[0]; y = end[1]; ang0 = end[2]; } else {
      const st = wall.moatD + wall.moatW / 2 + 6;
      x = g.p[0] + nrm[0] * st; y = g.p[1] + nrm[1] * st; ang0 = Math.atan2(dy0, dx0);
    }
    const pts = [[x, y]];
    let ang = ang0, len = 0;
    const want = 150 + ihash(gi, 23, 1441) * 140;
    while (len < want) {
      const bend = (ihash(gi, Math.round(len) + 70, 1442) - 0.5) * 0.24;
      ang = ang * 0.8 + (ang0 + bend) * 0.2;
      const tx = x + Math.cos(ang) * 6, ty = y + Math.sin(ang) * 6;
      if (tx < 10 || tx > PROTO.W - 10 || ty < 10 || ty > PROTO.H - 10) break;
      if (waterDist([tx, ty]) < 3 || heightAt(tx, ty) > 0.42) break;
      if (pointInPoly(wall.loop, tx, ty)) break;
      x = tx; y = ty; len += 6;
      pts.push([x, y]);
      let nearHw = false;
      for (const h of HIGHWAYS) {
        for (let i = 0; i + 1 < h.pts.length; i++) if (segDist([x, y], h.pts[i], h.pts[i + 1]).d < 6) { nearHw = true; break; }
        if (nearHw) break;
      }
      if (nearHw) break;
    }
    if (pts.length > 5) country.lanes.push(pts);
  });
}

// ── 城郭（原型 buildWall 的砖石城口径：墙/门/敌台/护城河/水门）──
const WALL = { thick: 4.6, moat: 16, clear: 4.5, gap: 7, towerStep: 76 };
/** 时代档（2026-12-26 续，原型 ERA 整段移植）：墙厚/塔距/门数/壕宽/壕性/街宽/完整度（残城）/拆城（开城） */
const ERA = {
  stone: { name: '砖石城', thick: 4.6, towers: 76, gates: 8, moat: 16, moatKind: 'water', road: 1.0, barbican: 2 },
  earth: { name: '土城', thick: 8.6, towers: 132, gates: 3, moat: 14, moatKind: 'dry', road: 0.82 },
  ruin: { name: '残城', thick: 3.4, towers: 96, gates: 3, moat: 16, moatKind: 'water', road: 1.0, keep: 0.42 },
  open: { name: '开城', thick: 0, towers: 0, gates: 8, moat: 0, moatKind: 'none', road: 1.15, teardown: true },
};
const ERA_KEYS = ['stone', 'earth', 'ruin', 'open'];
function simplifyLoop(poly, tol) {
  const pts = [...poly, poly[0]];
  const n = pts.length;
  if (n < 6) return poly.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]], t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let best = -1, bd = t2;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      const d = L === 0 ? px * px + py * py : ((px * dy - py * dx) ** 2) / L;
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  const out = [];
  for (let i = 0; i < n - 1; i++) if (keep[i]) out.push(pts[i]);
  return out;
}
function tidyLoop(loop, minEdge) {
  let pts = loop.slice();
  for (let pass = 0; pass < 6; pass++) {
    const n0 = pts.length;
    if (n0 <= 8) break;
    const merged = [];
    for (let i = 0; i < n0; i++) {
      const a = pts[i], b = pts[(i + 1) % n0];
      const left = n0 - i - 1 + merged.length;
      if (D2(a, b) < minEdge && left + 1 >= 6) { merged.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); i++; }
      else merged.push(a);
    }
    const kept = [];
    for (let i = 0; i < merged.length; i++) {
      const prev = kept.length ? kept[kept.length - 1] : merged[merged.length - 1];
      const cur = merged[i], next = merged[(i + 1) % merged.length];
      const l1 = D2(prev, cur), l2 = D2(cur, next);
      const cos = ((cur[0] - prev[0]) * (next[0] - cur[0]) + (cur[1] - prev[1]) * (next[1] - cur[1])) / (l1 * l2 || 1);
      const drop = (cos < -0.35 && Math.min(l1, l2) < minEdge * 3) || cos > 0.997;
      if (drop && kept.length + (merged.length - i - 1) >= 6) continue;
      kept.push(cur);
    }
    pts = kept;
    if (pts.length === n0) break;
  }
  return pts;
}
function offsetLoop(loop, d) {
  const n = loop.length, out = [];
  const [CX, CY] = PROTO.CITY;
  for (let i = 0; i < n; i++) {
    const p = loop[(i - 1 + n) % n], v = loop[i], q = loop[(i + 1) % n];
    const e1x = v[0] - p[0], e1y = v[1] - p[1], l1 = Math.hypot(e1x, e1y) || 1;
    const e2x = q[0] - v[0], e2y = q[1] - v[1], l2 = Math.hypot(e2x, e2y) || 1;
    let nx = e1y / l1 + e2y / l2, ny = -(e1x / l1 + e2x / l2);
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl; ny /= nl;
    if (nx * (v[0] - CX) + ny * (v[1] - CY) < 0) { nx = -nx; ny = -ny; }
    out.push([v[0] + nx * d, v[1] + ny * d]);
  }
  return out;
}
function urbanWallLoop(thr) {
  const N0 = 168, rs = [];
  const [CX, CY] = PROTO.CITY, R = PROTO.R;
  for (let k = 0; k < N0; k++) {
    const th = (k / N0) * Math.PI * 2;
    const ux = Math.cos(th), uy = Math.sin(th);
    let last = 0, below = 0;
    for (let s = 16; s < R * 2.3; s += 6) {
      if (urbanAt(CX + ux * s, CY + uy * s) > thr) { last = s; below = 0; }
      else if ((below += 6) > 26) break;
    }
    rs.push(last || R * 0.5);
  }
  let sm = rs;
  for (let p = 0; p < 3; p++) sm = sm.map((v, k) => (sm[(k - 1 + N0) % N0] + v + sm[(k + 1) % N0]) / 3);
  const pts = [];
  for (let k = 0; k < N0; k++) {
    const th = (k / N0) * Math.PI * 2;
    pts.push([CX + Math.cos(th) * sm[k], CY + Math.sin(th) * sm[k]]);
  }
  return pts;
}
function wallDry(p) {
  const nr = nearRiver(p[0], p[1]);
  if (nr.d < nr.half + 1.5) return false;
  for (const l of LAKES) if (Math.hypot(p[0] - l.x, p[1] - l.y) < l.r * 0.85) return false;
  return true;
}
function densifyWall(loop) {
  const L = [], S = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const n = Math.max(2, Math.ceil(D2(a, b) / 3));
    let st = wallDry(a);
    L.push(a); S.push(st);
    for (let k = 1; k < n; k++) {
      const t = k / n, q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const s = wallDry(q);
      if (s !== st) { L.push(q); S.push(s); st = s; }
    }
  }
  return { loop: L, solid: S };
}
function loopCross(loop, a, b) {
  let best = null;
  for (let i = 0; i < loop.length; i++) {
    const hit = segIntersect(a, b, loop[i], loop[(i + 1) % loop.length]);
    if (hit && (!best || hit.t < best.t)) best = hit;
  }
  return best ? best.p : null;
}
function nearestOnLoop(loop, p) {
  let bd = 1e9, bq = null;
  for (let i = 0; i < loop.length; i++) {
    const s = segDist(p, loop[i], loop[(i + 1) % loop.length]);
    if (s.d < bd) { bd = s.d; bq = s.q; }
  }
  return { d: bd, q: bq };
}
function wallGates(loop, arterials) {
  const cand = [];
  for (const h of HIGHWAYS) for (let i = 0; i + 1 < h.pts.length; i++) {
    const p = loopCross(loop, h.pts[i], h.pts[i + 1]);
    if (p) cand.push({ p, ang: Math.atan2(h.pts[i + 1][1] - h.pts[i][1], h.pts[i + 1][0] - h.pts[i][0]), prio: 0 });
  }
  arterials.forEach((l, k) => {
    if (l.length < 4) return;
    for (const head of [true, false]) {
      const e = head ? l[0] : l[l.length - 1];
      const p2 = head ? l[1] : l[l.length - 2];
      if (D2(e, p2) < 1e-6) continue;
      const near = nearestOnLoop(loop, e);
      if (near.d > 46) continue;
      cand.push({ p: near.q, ang: Math.atan2(e[1] - p2[1], e[0] - p2[0]), prio: 1 + k * 1e-3 });
    }
  });
  cand.sort((a, b) => a.prio - b.prio);
  const out = [];
  for (const g of cand) {
    if (out.length >= 8) break;
    if (!wallDry(g.p)) continue;
    if (waterDist(g.p) < 12) continue;
    if (out.some((o) => D2(o.p, g.p) < 110)) continue;
    out.push(g);
  }
  return out;
}
function wallTowers(loop, solid, gates, step = WALL.towerStep) {
  const n = loop.length, out = [];
  const gateNear = (q) => gates.some((g) => D2(g.p, q) < 15);
  const free = (q, r) => !gateNear(q) && !out.some((t) => D2(t, q) < r);
  for (let i = 0; i < n; i++) {
    if (solid[i] !== solid[(i - 1 + n) % n] && free(loop[i], 9)) out.push(loop[i]);
  }
  const corners = [];
  for (let i = 0; i < n; i++) {
    const s0 = solid[(i - 1 + n) % n], s1 = solid[i];
    if (!s0 && !s1) continue;
    const p = loop[(i - 1 + n) % n], v = loop[i], q = loop[(i + 1) % n];
    const a1 = Math.atan2(v[1] - p[1], v[0] - p[0]), a2 = Math.atan2(q[1] - v[1], q[0] - v[0]);
    let turn = Math.abs(a2 - a1);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    corners.push({ p: v, turn });
  }
  corners.sort((a, b) => b.turn - a.turn);
  for (const c of corners) if (c.turn > 0.16 && free(c.p, 20)) out.push(c.p);
  let since = 0;
  for (let i = 0; i < n; i++) {
    if (!solid[i]) { since = 0; continue; }
    since += D2(loop[i], loop[(i + 1) % n]);
    if (since > step && free(loop[i], 14)) { out.push(loop[i]); since = 0; }
  }
  return out;
}
function wallMoat(loop, solid, d) {
  const out = offsetLoop(loop, d), runs = [];
  let cur = [];
  for (let i = 0; i < loop.length; i++) {
    if (!solid[i]) { if (cur.length > 1) runs.push(cur); cur = []; continue; }
    if (!cur.length) cur.push(out[i]);
    cur.push(out[(i + 1) % loop.length]);
  }
  if (cur.length > 1) runs.push(cur);
  return runs;
}
function moatToWater(p) {
  const pts = [];
  let x = p[0], y = p[1];
  for (let k = 0; k < 22; k++) {
    let bx = 0, by = 0, bd = waterDist([x, y]);
    for (let a = 0; a < 8; a++) {
      const th = (a / 8) * Math.PI * 2;
      const nx2 = x + Math.cos(th) * 3, ny2 = y + Math.sin(th) * 3;
      const d = waterDist([nx2, ny2]);
      if (d < bd - 1e-3) { bd = d; bx = nx2; by = ny2; }
    }
    if (!bx && !by) return [];
    x = bx; y = by; pts.push([x, y]);
    if (waterDist([x, y]) < 1.5) return pts;
  }
  return [];
}
function densifyLine(pts, step) {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const n = Math.max(1, Math.ceil(D2(a, b) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push(k ? [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] : a);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function wallWaterGates(loop, solid) {
  const n = loop.length, out = [];
  const seen = new Set();
  for (let i = 0; i < n; i++) {
    if (seen.has(i) || solid[i] || !solid[(i - 1 + n) % n]) continue;
    let j = i;
    while (j < i + n && !solid[j % n]) { seen.add(j % n); j++; }
    if (j >= i + n) break;
    const a = loop[(i - 1 + n) % n], b = loop[j % n];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let wet = 0;
    const steps = j - i;
    for (let k = 0; k < steps; k++) if (waterDist(loop[(i + k) % n]) < 5) wet++;
    if (steps > 0 && wet >= Math.max(1, steps * 0.35) && waterDist(mid) < 7 && D2(a, b) > 8) {
      out.push({ a, b, mid, span: D2(a, b), wet: wet / steps, pav: { w: Math.min(14, Math.max(9, D2(a, b) * 0.38)), h: 6.4 } });
    }
    i = (j % n) - 1;
  }
  return out;
}
/** 瓮城（月城）：原型 makeBarbican 整段移植（城门外、护城河外岸上围 D 形/方形小城，外门沿干道错位） */
function makeBarbican(g, gi, loop, solid, moatD, moatW, thick) {
  const nx = g.n[0], ny = g.n[1];
  const ux0 = Math.cos(g.ang), uy0 = Math.sin(g.ang);
  let ux = ux0, uy = uy0;
  if (ux * nx + uy * ny < 0) { ux = -ux; uy = -uy; }
  const align = Math.abs(ux * nx + uy * ny);
  if (align < 0.79) return null;
  const sx = -uy, sy = ux;
  const at = (u, v) => [g.p[0] + sx * u + ux * v, g.p[1] + sy * u + uy * v];
  const moatOut = moatD + moatW / 2;
  const hw = 11 + ihash(gi, 21, 961) * 4;
  const d = 8.5 + ihash(gi, 22, 962) * 3.5;
  const sinA = Math.sqrt(Math.max(0, 1 - align * align));
  const v0 = moatOut + 6 + hw * 1.5 * sinA;
  const shift = (ihash(gi, 23, 963) < 0.5 ? -1 : 1) * hw * 0.30;
  const round = ihash(gi, 24, 964) < 0.5;
  const outline = [];
  if (round) {
    for (let k = 0; k <= 10; k++) {
      const th = Math.PI * (1 - k / 10);
      outline.push(at(shift + Math.cos(th) * hw, v0 + Math.sin(th) * d));
    }
  } else {
    outline.push(at(shift - hw, v0), at(shift - hw, v0 + d), at(shift + hw, v0 + d), at(shift + hw, v0));
  }
  for (const q of outline) {
    if (q[0] < 12 || q[0] > PROTO.W - 12 || q[1] < 12 || q[1] > PROTO.H - 12) return null;
    if (waterDist(q) < 1.5 || heightAt(q[0], q[1]) > 0.32) return null;
    if (pointInPoly(loop, q[0], q[1])) return null;
    if ((q[0] - g.p[0]) * nx + (q[1] - g.p[1]) * ny < moatOut + 0.6) return null;
  }
  const m = outline.length;
  let best = null, bd = 1e9;
  for (let s = 6; s <= v0 + d + 6 && !best; s += 0.6) {
    const q = [g.p[0] + ux * s, g.p[1] + uy * s];
    for (let k = 0; k + 1 < m; k++) {
      const hit = segDist(q, outline[k], outline[k + 1]);
      if (hit.d < 0.7 && s < bd && D2(outline[0], q) > 4.5 && D2(outline[m - 1], q) > 4.5) {
        bd = s; best = { p: q, k };
      }
    }
  }
  if (!best) return null;
  const off = Math.abs((best.p[0] - g.p[0]) * sx + (best.p[1] - g.p[1]) * sy - shift);
  if (off < 2.2) return null;
  const gateAng = Math.atan2(uy, ux);
  return {
    loop: outline, gate: { p: best.p, ang: gateAng, dir: [ux, uy], k: best.k, pav: { w: 12, h: 7.2 } },
    inner: gi, hw, d, round, off, v0, shift, center: at(shift, v0 + d * 0.5),
  };
}
/** 城墙闭合环（不含城门；先出环 → 再定城门 → 再拉主干，门与路互相配合而不是从旧路网里挑门） */
function wallBaseLoop() {
  const base = offsetLoop(simplifyLoop(urbanWallLoop(0.115), 12), 2.5);
  const tidy = tidyLoop(base, 22);
  return densifyWall(tidy);
}
/** 城门布置：官道穿墙处必设门 + 环上最远点采样补足（间距 ≥112px，避开江面/洼地）；maxGates 随时代（土/残城 3 门） */
function planGates(loop, solid, maxGates = 8) {
  const chosen = [];
  const addGate = (p, ang, prio) => {
    if (chosen.length >= maxGates) return false;
    if (chosen.some((g) => D2(g.p, p) < 105)) return false;
    chosen.push({ p, ang, prio });
    return true;
  };
  for (const h of HIGHWAYS) for (let i = 0; i + 1 < h.pts.length; i++) {
    if (chosen.length >= maxGates) break;
    const p = loopCross(loop, h.pts[i], h.pts[i + 1]);
    if (!p || !wallDry(p) || waterDist(p) < 12) continue;
    addGate(p, Math.atan2(h.pts[i + 1][1] - h.pts[i][1], h.pts[i + 1][0] - h.pts[i][0]), 0);
  }
  const cand = [];
  for (let i = 0; i < loop.length; i += 3) {
    if (!solid[i]) continue;
    const p = loop[i];
    if (!wallDry(p) || waterDist(p) < 12) continue;
    if (chosen.some((g) => D2(g.p, p) < 105)) continue;
    cand.push(p);
  }
  while (chosen.length < maxGates) {
    let best = null, bs = -1;
    for (const p of cand) {
      let dm = 1e9;
      for (const g of chosen) dm = Math.min(dm, D2(g.p, p));
      const sc = dm + (ihash(Math.round(p[0]), Math.round(p[1]), 1441) - 0.5) * 26;
      if (dm > 112 && sc > bs) { bs = sc; best = p; }
    }
    if (!best) break;
    let bi = 0, bdd = 1e9;
    for (let i = 0; i < loop.length; i++) { const d = D2(loop[i], best); if (d < bdd) { bdd = d; bi = i; } }
    const a = loop[(bi - 1 + loop.length) % loop.length], b = loop[(bi + 1) % loop.length];
    let nx = b[1] - a[1], ny = -(b[0] - a[0]);
    const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
    if (nx * (best[0] - PROTO.CITY[0]) + ny * (best[1] - PROTO.CITY[1]) < 0) { nx = -nx; ny = -ny; }
    chosen.push({ p: best, ang: Math.atan2(ny, nx), prio: 1 + chosen.length * 0.01 });
    for (let k = cand.length - 1; k >= 0; k--) if (D2(cand[k], best) < 110) cand.splice(k, 1);
  }
  return chosen.slice(0, maxGates);
}
/** 把点从主江水面推开（控制点落水时沿径向挪到岸外；十字路口照旧由过水桥补桥） */
function pushOffRiver(p, pad = 8) {
  let q = [p[0], p[1]];
  for (let k = 0; k < 6; k++) {
    const nr = nearRiver(q[0], q[1]);
    if (nr.d > nr.half + pad) break;
    const rp = RIVER_SAMPLES[nr.i];
    const dx = q[0] - rp[0], dy = q[1] - rp[1], L = Math.hypot(dx, dy) || 1;
    const need = nr.half + pad - nr.d + 2;
    q = [q[0] + (dx / L) * need, q[1] + (dy / L) * need];
  }
  return q;
}
/**
 * 主干骨架（2026-12-26 重做）：不再从流线里“挑长线”。
 *   - 不规则内环（半径 82~165 起伏，不是圆）+ 每门一条弯曲放射到内环；
 *   - 挑 1~2 对接近对径的门，把两条放射用穿过城心的弯轴连起来（城门 ↔ 城心 ↔ 对门）；
 *   - 全部用 Catmull-Rom 平滑成曲线，转角平缓（真实地图的主干是长距离缓曲线，不是折线网）。
 */
function planArterials(gates, districts) {
  const [CX, CY] = PROTO.CITY;
  const hub = [CX + (ihash(3, 5, 1431) - 0.5) * 30, CY + (ihash(4, 5, 1432) - 0.5) * 24];
  const angOf = (p) => Math.atan2(p[1] - hub[1], p[0] - hub[0]);
  // ① 城心“老城小环”（不是大同心环：半径 52~104 强起伏的 7 边形小环，只是街市核周围一圈短路）
  const ringPts = [];
  const N = 7;
  for (let k = 0; k < N; k++) {
    const th = (k / N) * Math.PI * 2 + (ihash(k, 11, 1433) - 0.5) * 0.56;
    const rad = 54 + 46 * ihash(k, 13, 1434) + 26 * (fbm(Math.cos(th) * 1.3 + 5, Math.sin(th) * 1.3 + 5, 1435, 2) - 0.5) * 2;
    ringPts.push(pushOffRiver([hub[0] + Math.cos(th) * rad * 1.12, hub[1] + Math.sin(th) * rad * 0.9], 9));
  }
  const ringLine = smoothPath([...ringPts, ringPts[0]], 76);
  // ② 每门 → 老城小环的接入点（按方位 + 每门独立偏角，避免都扎向正圆心）
  const ringHit = (g, gi) => {
    const ga = angOf(g.p) + (ihash(gi, 23, 1436) - 0.5) * 0.55;
    let best = ringLine[0], bs = 1e9;
    for (const q of ringLine) {
      let da = Math.abs(angOf(q) - ga); if (da > Math.PI) da = 2 * Math.PI - da;
      if (da < bs) { bs = da; best = q; }
    }
    return best;
  };
  const bendCtrl = (p, q, key) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L;
    const amp = clamp(L * 0.14, 10, 36) * (ihash(key, 17, 1441) < 0.5 ? -1 : 1);
    const ph = ihash(key, 19, 1442) * 1.8 + 0.4;
    const ctrl = [p];
    const nC = L > 190 ? 4 : 3;
    for (let k = 1; k <= nC; k++) {
      const t = k / (nC + 1);
      const off = Math.sin(t * Math.PI) * amp * Math.sin(t * 3.4 + ph) + (ihash(key * 13 + k, 29, 1443) - 0.5) * amp * 0.35;
      ctrl.push(pushOffRiver([p[0] + dx * t + nx * off, p[1] + dy * t + ny * off], 7));
    }
    ctrl.push(q);
    return ctrl;
  };
  const gAng = gates.map((g) => angOf(g.p));
  const spokes = gates.map((g, gi) => {
    const q = ringHit(g, gi);
    return { g, q, line: smoothPath(bendCtrl(g.p, q, gi * 7 + 3), 44) };
  });
  // ③ 挑对径门对做穿城轴（只挑 1~2 对，避免全城蜘蛛网）
  const pairs = [];
  for (let i = 0; i < gates.length; i++) for (let j = i + 1; j < gates.length; j++) {
    let d = Math.abs(gAng[i] - gAng[j]); if (d > Math.PI) d = 2 * Math.PI - d;
    pairs.push({ i, j, dev: Math.abs(d - Math.PI), dist: D2(gates[i].p, gates[j].p) });
  }
  pairs.sort((a, b) => a.dev - b.dev || b.dist - a.dist);
  const used = new Set();
  const axes = [];
  for (const pr of pairs) {
    if (axes.length >= 2) break;
    if (used.has(pr.i) || used.has(pr.j) || pr.dev > 0.68) continue;
    const sa = spokes[pr.i], sb = spokes[pr.j];
    const A = gates[pr.i].p, B = gates[pr.j].p;
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L;
    const bend = (ihash(pr.i, pr.j, 1445) - 0.5) * 36;
    const mid = pushOffRiver([(sa.q[0] + sb.q[0]) / 2 + nx * bend * 0.7, (sa.q[1] + sb.q[1]) / 2 + ny * bend * 0.7], 9);
    const core = smoothPath([sa.q, mid, sb.q], 30);
    const full = [...sa.line.slice().reverse(), ...core.slice(1), ...sb.line.slice(1)];
    axes.push(full);
    used.add(pr.i); used.add(pr.j);
  }
  const out = [ringLine];
  spokes.forEach((s, i) => { if (!used.has(i)) out.push(s.line); });
  for (const a of axes) out.push(a);
  return out.filter((l) => l.length > 8);
}

function buildWall(arterials, gatesIn = null, wl = null, eraKey = 'stone') {
  const E = ERA[eraKey] || ERA.stone;
  const w = wl || wallBaseLoop();
  const { loop, solid } = { loop: w.loop.slice(), solid: w.solid.slice() };
  // 残城：按“完整度”把墙断成一段段（每 ~1~3 条边一块，ihash 定去留；原型 buildWall E.keep）
  if (E.keep) {
    let i = 0;
    while (i < solid.length) {
      const len = 1 + Math.floor(ihash(i, 5, 409) * 3);
      const keep = ihash(i, 3, 411) < E.keep;
      for (let k = 0; k < len && i < solid.length; k++, i++) if (!keep) solid[i] = false;
    }
  }
  const gates = (gatesIn || wallGates(loop, arterials)).filter((g) => {
    for (let i = 0; i < loop.length; i++) {
      if (!solid[i]) continue;
      if (segDist(g.p, loop[i], loop[(i + 1) % loop.length]).d < 0.5) return true;
    }
    return false;
  }).slice(0, E.gates);
  for (const g of gates) {
    let bi = 0, bd = 1e9;
    for (let i = 0; i < loop.length; i++) {
      if (!solid[i]) continue;
      const s = segDist(g.p, loop[i], loop[(i + 1) % loop.length]);
      if (s.d < bd) { bd = s.d; bi = i; }
    }
    loop.splice(bi + 1, 0, g.p);
    solid.splice(bi + 1, 0, true);
  }
  const gateIdx = gates.map((g) => loop.indexOf(g.p));
  const towers = (E.towers > 0 ? wallTowers(loop, solid, gates, E.towers) : []).map((p) => {
    let bi = 0, bd = 1e9;
    for (let i = 0; i < loop.length; i++) { const d = D2(loop[i], p); if (d < bd) { bd = d; bi = i; } }
    const a = loop[(bi - 1 + loop.length) % loop.length], b = loop[(bi + 1) % loop.length];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
    let nx = ty, ny = -tx;
    if (nx * (p[0] - PROTO.CITY[0]) + ny * (p[1] - PROTO.CITY[1]) < 0) { nx = -nx; ny = -ny; }
    const tip = [p[0] + nx * (E.thick / 2 + 5.2), p[1] + ny * (E.thick / 2 + 5.2)];
    return [p[0], p[1], nx, ny, Math.atan2(ty, tx), eraKey === 'stone' && waterDist(tip) > 1.2];
  });
  const moatD = E.thick / 2 + WALL.clear + E.moat / 2;
  const moat = (E.moat > 0 ? wallMoat(loop, solid, moatD) : []).map((r) => {
    const line = densifyLine(r, 6);
    if (E.moatKind === 'water') {                          // 水壕才挖进江/湖；干壕停在岸上
      line.unshift(...moatToWater(line[0]).reverse());
      line.push(...moatToWater(line[line.length - 1]));
    }
    return line;
  }).filter((r) => D2(r[0], r[r.length - 1]) > 8);
  for (const g of gates) {
    const k = loop.indexOf(g.p);
    const a = loop[(k - 1 + loop.length) % loop.length], b = loop[(k + 1) % loop.length];
    let nx = b[1] - a[1], ny = -(b[0] - a[0]);
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl; ny /= nl;
    if (nx * (g.p[0] - PROTO.CITY[0]) + ny * (g.p[1] - PROTO.CITY[1]) < 0) { nx = -nx; ny = -ny; }
    g.n = [nx, ny];
    if (!E.teardown) g.pav = { w: Math.round(WALL.gap * 2.4), h: Math.min(10.5, E.thick * 1.5 + 2.5) };
    else g.pav = null;
    const tx = -ny, ty = nx;
    g.bridge = [-9, 9].every((s) => moat.some((r) => r.some((q) =>
      D2(q, [g.p[0] + nx * moatD + tx * s, g.p[1] + ny * moatD + ty * s]) < 4.5)));
  }
  // 瓮城（砖石城最多 E.barbican 座，优先官道门；原型 P3 城郭细项）
  const barbicans = [];
  if (E.barbican) {
    const order = gates.map((g, i) => [g, i]).sort((a, b) => a[0].prio - b[0].prio);
    for (const [g, gi] of order) {
      if (barbicans.length >= E.barbican) break;
      if (barbicans.some((b) => D2(b.center, g.p) < 70)) continue;
      const b = makeBarbican(g, gi, loop, solid, moatD, E.moat, E.thick);
      if (b) barbicans.push(b);
    }
  }
  const waterGates = E.teardown ? [] : wallWaterGates(loop, solid);
  // 土城细节：木栅桩位（沿墙外沿每 ~4.5px 一根）+ 夯土层理条数（原型 buildWall detail）
  let detail = null;
  if (eraKey === 'earth') {
    const posts = [];
    for (let i = 0; i < loop.length; i++) {
      if (!solid[i]) continue;
      const a = loop[i], b = loop[(i + 1) % loop.length];
      const L = D2(a, b), m = Math.max(1, Math.round(L / 4.5));
      let tx = b[0] - a[0], ty = b[1] - a[1]; const ll = Math.hypot(tx, ty) || 1; tx /= ll; ty /= ll;
      let nx = ty, ny = -tx;
      if (nx * (a[0] - PROTO.CITY[0]) + ny * (a[1] - PROTO.CITY[1]) < 0) { nx = -nx; ny = -ny; }
      for (let k = 0; k < m; k++) {
        const t = (k + 0.5) / m;
        const px = a[0] + (b[0] - a[0]) * t + nx * (E.thick / 2 + 0.5);
        const py = a[1] + (b[1] - a[1]) * t + ny * (E.thick / 2 + 0.5);
        if (waterDist([px, py]) < 1) continue;
        posts.push([px, py, nx, ny]);
      }
    }
    detail = { posts, layers: 2 };
  }
  // 开城：门已记下（留作地名 + 关厢），墙/塔/壕全没有 —— solid 全灭，环城林荫道在 drawWall 里按 loop 画
  if (E.teardown) for (let i = 0; i < solid.length; i++) solid[i] = false;
  return { loop, solid, gates, gateIdx, towers, moat, moatD, thick: E.thick, moatW: E.moat, moatKind: E.moatKind, era: eraKey, barbicans, waterGates, detail };
}

// ── 地标大院（原型 buildLandmarks + 东方院落计划）──
const LM_SPEC = {
  yamen: { w: 78, d: 52, name: '衙署', icon: 'building' },
  temple: { w: 70, d: 54, name: '文庙', icon: 'church' },
  market: { w: 66, d: 44, name: '市集', icon: 'store' },
  tower: { w: 40, d: 32, name: '鼓楼', icon: 'castle' },
};
function lmPlotOps(w, d, ground, wallStroke) {
  return [
    { t: 'rect', u: 0, v: 0, w: w + 5, h: d + 5, fill: '#e8e1cf', stroke: '#c3b694', lw: 1.0 },
    { t: 'rect', u: 0, v: 0, w, h: d, fill: ground },
    { t: 'rect', u: 0, v: 0, w, h: d, stroke: wallStroke, lw: 1.9 },
    { t: 'rect', u: 0, v: 0, w: w - 2.8, h: d - 2.8, stroke: 'rgba(140,122,92,0.32)', lw: 0.7 },
  ];
}
function lmStallOps(rows) {
  const ops = [];
  rows.forEach((rv, ri) => {
    for (let k = 0; k < 7; k++) {
      const u = -27 + k * 9;
      if (ihash(k + 3, ri + 7, 1301) < 0.12) continue;
      const jx = (ihash(k, ri, 1302) - 0.5) * 1.2;
      ops.push({ t: 'roof', u: u + (u > 8 ? -2 : u < -8 ? 2 : 0) + jx, v: rv, w: 6.4, h: 4.0, tone: (k + ri) % 2 ? 'stallA' : 'stallB', ridge: false });
    }
  });
  return ops;
}
/** 东方院落形体计划（原型 landmarkPlan 砖石城默认分支；op 词汇：rect/roof/tree/plaza/ellipse） */
function landmarkPlan(kind, w, d) {
  const ops = [];
  const rect = (u, v, ww, hh, fill, stroke, lw) => ops.push({ t: 'rect', u, v, w: ww, h: hh, fill, stroke, lw });
  const roof = (u, v, ww, hh, tone, ridge = true) => ops.push({ t: 'roof', u, v, w: ww, h: hh, tone, ridge });
  const tree = (u, v, r) => ops.push({ t: 'tree', u, v, r });
  const ell = (u, v, rx, ry, fill, stroke, lw) => ops.push({ t: 'ellipse', u, v, rx, ry, fill, stroke, lw });
  const plot = (ground, wall) => ops.push(...lmPlotOps(w, d, ground, wall));
  if (kind === 'yamen') {
    plot('#f0e8d4', '#7b6b54');
    rect(0, -17, 7, 18, '#e8dcc0', null);
    rect(0, 16, 6, 18, '#e8dcc0', null);
    roof(0, -24.6, 15, 5.2, 'main');
    roof(-31.5, -13, 9, 19, 'mid');
    roof(31.5, -13, 9, 19, 'mid');
    roof(0, -6.5, 10.5, 4.0, 'main');
    rect(0, 4.2, 40, 15.5, '#e4d8bd', '#b8a889', 0.7);
    roof(0, 4.0, 34, 11.5, 'main');
    roof(-30.5, 4, 9, 13, 'mid');
    roof(30.5, 4, 9, 13, 'mid');
    roof(0, 16.8, 23, 8, 'mid');
    roof(-17, 22.6, 14, 5.4, 'light');
    roof(17, 22.6, 14, 5.4, 'light');
    // 2026-12-30 观感：前庭铺十字甬道 + 两侧院树（衙署院落不再只有几棵角树、一大片空地）
    rect(0, -17, 26, 1.5, '#e6dcc4', null);
    for (const [u, v, r] of [[-23, -9.5, 2.2], [23, -9.5, 2.2], [-21, 15.5, 2.0], [21, 15.5, 2.0], [-35, 20, 1.9], [35, 20, 1.9],
      [-14, -20.5, 1.9], [14, -20.5, 1.9], [-13, -10.5, 1.8], [13, -10.5, 1.8], [-19, -15, 1.7], [19, -15, 1.7],
      [-27.5, 22.5, 1.7], [27.5, 22.5, 1.7]]) tree(u, v, r);
    return ops;
  }
  if (kind === 'temple') {
    plot('#f1ead7', '#86694f');
    rect(0, -19.5, 6, 13, '#e9ddc2', null);
    rect(0, 14, 6, 26, '#e9ddc2', null);
    roof(0, -25.4, 13, 4.4, 'main');
    ell(0, -16.2, 12, 5.4, '#9dc8de', '#83b4c9', 1.1);
    rect(0, -16.2, 3.2, 13.6, '#efe7d2', '#b19f7f', 0.7);
    roof(0, -6.2, 12.5, 4.2, 'main');
    roof(-30.5, 6, 7, 28, 'mid');
    roof(30.5, 6, 7, 28, 'mid');
    rect(0, 9, 36, 18, '#e4d8bd', '#b8a889', 0.7);
    roof(0, 9, 30, 14.5, 'main');
    roof(0, 9, 17, 8, 'dark');
    roof(0, 22.6, 19, 7, 'mid');
    // 2026-12-30 观感：泮池两侧与后院补树（文庙院落层次）
    for (const [u, v, r] of [[-20, -11.5, 2.1], [20, -11.5, 2.1], [-21, 20.5, 2.0], [21, 20.5, 2.0], [-12, 20, 1.8], [12, 20, 1.8],
      [-11, -24, 1.7], [11, -24, 1.7], [-25, -19, 1.7], [25, -19, 1.7], [-23.5, 14, 1.7], [23.5, 14, 1.7],
      [-22, 22.5, 1.7], [22, 22.5, 1.7]]) tree(u, v, r);
    return ops;
  }
  if (kind === 'market') {
    ops.push({ t: 'plaza', w, d, ch: 4, fill: '#f5eedb', stroke: '#c8b892', lw: 1.3 });
    ops.push(...lmStallOps([-15, -6.2, 5.4, 14.6]));
    rect(0, 0, 10, 8, '#e8dcc0', '#b8a889', 0.7);
    roof(0, 0, 7.4, 5.6, 'main');
    for (const [u, v] of [[-28.5, -18.6], [28.5, -18.6], [-28.5, 18.6], [28.5, 18.6]]) tree(u, v, 1.7);
    return ops;
  }
  ops.push({ t: 'plaza', w, d, ch: 3.2, fill: '#f4edd9', stroke: '#c8b892', lw: 1.2 });
  rect(0, 0, 17, 15, '#e6d9bd', '#a8946f', 0.9);
  rect(0, 0, 13.5, 11.5, '#efe4c8', '#c0ac86', 0.6);
  roof(0, 0, 10.6, 8.6, 'main');
  roof(0, 0, 6.2, 5.2, 'dark');
  for (const [u, v] of [[-15, -12], [15, -12], [-15, 12], [15, 12]]) tree(u, v, 1.8);
  return ops;
}
function arterialJunctions(arterials) {
  const G = 12, grid = new Map(), pts = [];
  arterials.forEach((l, li) => { for (let i = 0; i < l.length; i += 2) { const p = [l[i][0], l[i][1], li]; pts.push(p); const k = (p[0] / G | 0) * 100003 + (p[1] / G | 0); let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(p); } });
  const acc = [];
  for (const p of pts) {
    const gx = p[0] / G | 0, gy = p[1] / G | 0;
    let hit = -1;
    for (let dx = -1; dx <= 1 && hit < 0; dx++) for (let dy = -1; dy <= 1 && hit < 0; dy++) {
      for (const q of grid.get((gx + dx) * 100003 + (gy + dy)) || []) {
        if (q[2] !== p[2] && Math.hypot(q[0] - p[0], q[1] - p[1]) < 7) { hit = 1; break; }
      }
    }
    if (hit > 0) acc.push(p);
  }
  const js = [];
  for (const p of acc) {
    let j = null;
    for (const q of js) if (Math.hypot(q[0] / q[2] - p[0], q[1] / q[2] - p[1]) < 15) { j = q; break; }
    if (j) { j[0] += p[0]; j[1] += p[1]; j[2]++; } else js.push([p[0], p[1], 1]);
  }
  return js.filter((j) => j[2] >= 2).map((j) => [j[0] / j[2], j[1] / j[2]]);
}
function buildLandmarks(wall, arterials) {
  const L = { items: [] };
  if (!wall || !wall.loop || wall.loop.length < 3) return L;
  const loop = wall.loop;
  const inside = (p) => pointInPoly(loop, p[0], p[1]);
  const junctions = arterialJunctions(arterials);
  const cands = [];
  arterials.forEach((line, li) => {
    for (let i = 2; i + 2 < line.length; i += 2) {
      const p = line[i], a = line[i - 2], b = line[i + 2];
      cands.push({ x: p[0], y: p[1], ang: Math.atan2(b[1] - a[1], b[0] - a[0]), li });
    }
  });
  const fits = (x, y, ang, w, d, side) => {
    const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
    const off = 2.6 + 1.6 + d / 2;
    const cx = x + nx * side * off, cy = y + ny * side * off;
    const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [cx + ux * (w / 2) * a + nx * side * (d / 2) * b, cy + uy * (w / 2) * a + ny * side * (d / 2) * b]);
    const pts = [cs[0], cs[1], cs[2], cs[3], [cx, cy], [x, y]];
    for (const q of pts) {
      if (!inside(q)) return null;
      if (q !== pts[5] && loopDistTo(q, loop) < 7) return null;
      if (waterDist(q) < 4.5 || nearLakePad(q[0], q[1], 3)) return null;
    }
    if (loopDistTo([cx, cy], loop) < 16) return null;
    return { cx, cy, cs };
  };
  const rectClash = (a, b, pad) => {
    const cornersOf = (r) => {
      const ux = Math.cos(r.ang), uy = Math.sin(r.ang), nx = -uy * r.side, ny = ux * r.side;
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [r.cx + ux * (r.w / 2) * p + nx * (r.d / 2) * q, r.cy + uy * (r.w / 2) * p + ny * (r.d / 2) * q]);
    };
    const inRect = (p, r) => {
      const ux = Math.cos(r.ang), uy = Math.sin(r.ang), nx = -uy * r.side, ny = ux * r.side;
      const dx = p[0] - r.cx, dy = p[1] - r.cy;
      return Math.abs(dx * ux + dy * uy) < r.w / 2 + pad && Math.abs(dx * nx + dy * ny) < r.d / 2 + pad;
    };
    return cornersOf(a).some((p) => inRect(p, b)) || cornersOf(b).some((p) => inRect(p, a));
  };
  const overlaps = (r, pad) => L.items.some((it) => rectClash(it, r, pad));
  const tryPlace = (kind, pick, scale = 1) => {
    const sp = LM_SPEC[kind];
    const w = Math.round(sp.w * scale), d = Math.round(sp.d * scale);
    for (const c of pick(w, d)) {
      for (const side of [1, -1]) {
        const f = fits(c.x, c.y, c.ang, w, d, side);
        if (!f) continue;
        const cand = { cx: f.cx, cy: f.cy, ang: c.ang, w, d, side };
        if (overlaps(cand, kind === 'tower' ? 18 : 9)) continue;
        const item = { kind, name: sp.name, icon: sp.icon, cx: f.cx, cy: f.cy, ang: c.ang, side, w, d, area: w * d, poly: f.cs, road: [c.x, c.y], plan: landmarkPlan(kind, w, d) };
        L.items.push(item);
        return item;
      }
    }
    return null;
  };
  const [CX, CY] = PROTO.CITY;
  const byCenter = cands.map((c) => ({ c, s: Math.hypot(c.x - CX, c.y - CY) })).sort((a, b) => a.s - b.s);
  const yamen = tryPlace('yamen', () => byCenter.map((o) => o.c));
  if (yamen) {
    const ring = cands
      .map((c) => ({ c, d: Math.hypot(c.x - yamen.cx, c.y - yamen.cy) }))
      .filter((o) => o.d > 120 && o.d < 280)
      .sort((a, b) => (Math.abs(a.d - 170) + ihash(a.c.x | 0, a.c.y | 0, 1211) * 70) - (Math.abs(b.d - 170) + ihash(b.c.x | 0, b.c.y | 0, 1211) * 70));
    tryPlace('temple', () => ring.map((o) => o.c));
  }
  if (junctions.length) {
    const nearJ = cands
      .map((c) => { let dj = 1e9; for (const j of junctions) dj = Math.min(dj, Math.hypot(j[0] - c.x, j[1] - c.y)); return { c, dj, s: Math.hypot(c.x - CX, c.y - CY) }; })
      .filter((o) => o.dj >= 14 && o.dj <= 34)
      .sort((a, b) => (a.s + a.dj * 0.4) - (b.s + b.dj * 0.4));
    tryPlace('tower', () => nearJ.map((o) => o.c));
  }
  if (!L.items.some((i) => i.kind === 'tower')) {
    const nearC = cands
      .map((c) => ({ c, s: Math.hypot(c.x - CX, c.y - CY) }))
      .filter((o) => o.s > 40 && o.s < 200)
      .sort((a, b) => a.s - b.s);
    tryPlace('tower', () => nearC.map((o) => o.c));
  }
  const riverCands = cands
    .map((c) => { const nr = nearRiver(c.x, c.y); const edge = nr.d - nr.half; return { c, edge, s: Math.abs(edge - 34) + ihash(c.x | 0, c.y | 0, 1212) * 50 }; })
    .filter((o) => o.edge > 10 && o.edge < 110)
    .sort((a, b) => a.s - b.s);
  const farFromYamen = (c) => { const y = L.items.find((i) => i.kind === 'yamen'); return !y || Math.hypot(c.x - y.cx, c.y - y.cy) > 120; };
  tryPlace('market', () => riverCands.filter((o) => farFromYamen(o.c)).map((o) => o.c));
  if (!L.items.some((i) => i.kind === 'market')) {
    const mid = cands.filter((c) => { const d = Math.hypot(c.x - CX, c.y - CY); return d > 100 && d < 240; }).sort((a, b) => ihash(a.x | 0, a.y | 0, 1213) - ihash(b.x | 0, b.y | 0, 1213));
    tryPlace('market', () => mid);
  }
  return L;
}

// ── 街区定性 classifyCells（原型 cover：built/park/orchard/belt/river/out/edge/lm）──
function classifyCells(cells, wall, landmarks) {
  const loop = wall && wall.loop && wall.loop.length > 3 ? wall.loop : null;
  const inWall = (x, y) => !loop || pointInPoly(loop, x, y);
  const lmPolys = (landmarks && landmarks.items) || [];
  const nearestLake = (x, y) => {
    for (const l of LAKES) if (Math.hypot(x - l.x, (y - l.y) / 0.8) < l.r + 10) return true;
    return false;
  };
  for (const cell of cells) {
    if (cell.length < 3) { cell.cover = 'out'; continue; }
    let cx = 0, cy = 0;
    for (const p of cell) { cx += p[0] / cell.length; cy += p[1] / cell.length; }
    cell.cx = cx; cell.cy = cy; cell.area = polyArea(cell);
    const u = urbanAt(cx, cy);
    if (u < 0.14) { cell.cover = 'out'; continue; }
    let span = 0, edgeOk = true;
    for (const p of cell) {
      span = Math.max(span, Math.abs(p[0] - cx), Math.abs(p[1] - cy));
      if (urbanAt(p[0], p[1]) < 0.10) edgeOk = false;
    }
    const nr = nearRiver(cx, cy);
    if (nr.d < nr.half) { cell.cover = 'river'; continue; }
    const t = ringNorm(cx, cy);
    cell.ring = t;
    if (!inWall(cx, cy)) { cell.cover = 'edge'; continue; }
    if (lmPolys.some((it) => pointInPoly(it.poly, cx, cy))) { cell.cover = 'lm'; continue; }
    if (!edgeOk || span > 92) { cell.cover = 'belt'; continue; }
    let cover = 'built';
    if (loop) {
      const dw = loopDistTo([cx, cy], loop);
      if (dw < 42) {
        const ang = Math.atan2(cy - PROTO.CITY[1], cx - PROTO.CITY[0]);
        const sec = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 20) % 20;
        if (ihash(sec, 3, 1101) < 0.34) cover = 'park';
      }
    }
    if (cover === 'built') {
      const edge = nr.d - nr.half;
      if (edge < 30 && ihash(Math.floor(nr.i / 10), 5, 1102) < 0.34) cover = 'park';
    }
    if (cover === 'built' && nearestLake(cx, cy)) cover = 'park';
    if (cover === 'built' && t > 0.48 && t < 0.88 && ihash(Math.floor(cx / 64), Math.floor(cy / 64), 1103) < 0.10) cover = 'orchard';
    if (cover === 'park' && t < 0.40) {
      const nearRiverEdge = nr.d - nr.half < 30;
      if (!nearRiverEdge && !nearestLake(cx, cy)) cover = 'built';
    }
    cell.cover = cover;
  }
}

// ── 街网裁剪/清理（原型 streetGroups / cleanNetwork / wallSideStreet）──
function landSegments(points, width = 0, minUrban = 0) {
  const out = [];
  let cur = [];
  const inWater = (p) => {
    const nr = nearRiver(p[0], p[1]);
    if (nr.d < nr.half + width * 0.3) return true;
    return minUrban > 0 && urbanAt(p[0], p[1]) < minUrban;
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(dist / 6));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (inWater(p)) { if (cur.length > 1) out.push(cur); cur = []; } else cur.push(p);
    }
  }
  const last = points[points.length - 1];
  if (!inWater(last)) cur.push(last);
  if (cur.length > 1) out.push(cur);
  return out;
}
function trimRuns(segs, minLen = 12) {
  const out = [];
  for (const s of segs) {
    let L = 0;
    for (let i = 0; i + 1 < s.length; i++) L += Math.hypot(s[i + 1][0] - s[i][0], s[i + 1][1] - s[i][1]);
    if (L >= minLen) out.push(s);
  }
  return out;
}
function cleanNetwork(groups) {
  const CELL = 12, grid = new Map(), items = [];
  for (const g of groups) for (const r of g.runs) items.push({ r, g });
  const runLen = (seg) => {
    let l = 0;
    for (let k = 0; k + 1 < seg.length; k++) l += Math.hypot(seg[k + 1][0] - seg[k][0], seg[k + 1][1] - seg[k][1]);
    return l;
  };
  const build = () => {
    grid.clear();
    items.forEach((it, idx) => {
      it.idx = idx;
      for (let k = 0; k + 1 < it.r.length; k++) {
        const a = it.r[k], b = it.r[k + 1];
        const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
        const y0 = Math.floor(Math.min(a[1], b[1]) / CELL), y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
        for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
          const kk = `${gx},${gy}`;
          if (!grid.has(kk)) grid.set(kk, []);
          grid.get(kk).push([idx, k]);
        }
      }
    });
  };
  const nearest = (p, self) => {
    let bd = 1e9, bq = null;
    const gx = Math.floor(p[0] / CELL), gy = Math.floor(p[1] / CELL);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
      for (const [idx, k] of grid.get(`${gx + dx},${gy + dy}`) || []) {
        if (idx === self) continue;
        const r = items[idx].r, a = r[k], b = r[k + 1];
        const s = segDist(p, a, b);
        if (s.d < bd) { bd = s.d; bq = s.q; }
      }
    }
    return { d: bd, q: bq };
  };
  build();
  for (const it of items) {
    for (const head of [true, false]) {
      const p = head ? it.r[0] : it.r[it.r.length - 1];
      const n = nearest(p, it.idx);
      if (n.q && n.d > 2.5 && n.d <= 26) {
        if (head) it.r.unshift([n.q[0], n.q[1]]);
        else it.r.push([n.q[0], n.q[1]]);
      }
    }
  }
  build();
  for (const g of groups) {
    g.runs = g.runs.filter((r) => {
      if (runLen(r) >= 64) return true;
      const it = items.find((x) => x.r === r);
      if (!it) return false;
      return nearest(r[0], it.idx).d <= 2.5 || nearest(r[r.length - 1], it.idx).d <= 2.5;
    });
  }
}
function wallSideStreet(wall) {
  if (!wall || !wall.loop.length) return [];
  const inner = offsetLoop(wall.loop, -8.5);
  const out = [];
  let cur = [];
  for (let i = 0; i < inner.length; i++) {
    const ok = wall.solid[i] && urbanAt(inner[i][0], inner[i][1]) > 0.13;
    if (ok) cur.push(inner[i]);
    else { if (cur.length > 2) out.push(cur); cur = []; }
  }
  if (cur.length > 2) out.push(cur);
  return out;
}
function riversideRuns() {
  const out = [];
  for (const side of [1, -1]) {
    const samples = [];
    for (let i = 0; i < RIVER_SAMPLES.length; i += 2) {
      const p = RIVER_SAMPLES[i];
      const a = RIVER_SAMPLES[Math.max(0, i - 1)], b = RIVER_SAMPLES[Math.min(RIVER_SAMPLES.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const off = riverWidth(i) / 2 + 12;
      const x = p[0] - (dy / L) * off * side, y = p[1] + (dx / L) * off * side;
      samples.push(urbanAt(x, y) > 0.18 ? [x, y] : null);
    }
    let run = [];
    const flush = () => { if (run.length > 3) out.push(run); run = []; };
    for (const s of samples) { if (s) run.push(s); else flush(); }
    flush();
  }
  return out;
}
function pairBridges(lines) {
  const ends = [];
  for (const l of lines) {
    if (l.length < 3) continue;
    for (const e of [l[0], l[l.length - 1]]) {
      const nr = nearRiver(e[0], e[1]);
      if (nr.d < nr.half + 12) ends.push(e);
    }
  }
  const pairs = [];
  for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
    const a = ends[i], b = ends[j];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < 24 || d > 240) continue;
    const mid = nearRiver((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    if (mid.d > 16) continue;
    pairs.push([d, a, b]);
  }
  pairs.sort((p, q) => p[0] - q[0]);
  const used = [], out = [];
  for (const [d, a, b] of pairs) {
    if (out.length >= 6) break;
    if (used.some((u) => Math.hypot(u[0] - a[0], u[1] - a[1]) < 70)) continue;
    if (used.some((u) => Math.hypot(u[0] - b[0], u[1] - b[1]) < 70)) continue;
    used.push(a, b);
    out.push([a, b]);
  }
  return out;
}
function chaikin(pts, iter) {
  let p = pts;
  for (let it = 0; it < iter; it++) {
    const q = [p[0]];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i], b = p[i + 1];
      q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      q.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}
function smoothPath(pts, n) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(catmull(pts, i / n));
  return out;
}

// ═══ 生成主链（2026-12-26 路网生成架构重做：片区肌理场 + 城门骨架主干 + 双族巷网）══
function build(CFG, eraKey = 'stone') {
  const E = ERA[eraKey] || ERA.stone;
  const F = {};
  const districts = buildDistricts();
  const dgrid = districtGrid(districts);
  makeFieldDistrict(CFG, F, dgrid);
  const dense = CFG.density;
  const [CX, CY] = PROTO.CITY, R = PROTO.R;
  const coreF = (x, y) => clamp(1 - Math.hypot(x - CX, y - CY) / (R * 1.08), 0, 1);
  const densAt = (x, y) => { const d = dgrid.at(x, y); return d ? d.dens : 0.75; };
  const useAt = (x, y) => { const d = dgrid.at(x, y); return d ? d.use : 'res'; };
  // 巷网密度“粒”：片区密度 × 核心加成 × 噪点；园圃片区稀、商市片区密
  const grain = (x, y) => {
    const d = densAt(x, y), u = useAt(x, y);
    const g = (0.42 + 0.66 * areaDensity(x, y)) * (0.66 + 0.46 * d) * (0.80 + 0.42 * coreF(x, y));
    return u === 'garden' ? g * 0.64 : u === 'civic' ? g * 0.85 : u === 'market' ? g * 1.08 : g;
  };
  const sepLaneA = (x, y) => 40 / (dense * grain(x, y));   // 顺肌理密巷
  const sepLaneB = (x, y) => 74 / (dense * grain(x, y));   // 横巷（更稀 → 院落式长条地块，不是均匀方格）
  const sepMainA = (x, y) => 190 / (dense * (0.68 + 0.42 * densAt(x, y)));
  const sepMainB = (x, y) => 240 / (dense * (0.68 + 0.42 * densAt(x, y)));
  const skipLane = (x, y) => {
    const u = useAt(x, y);
    let p = 0.30 - 0.20 * coreF(x, y);
    if (u === 'garden') p += 0.24; else if (u === 'civic') p += 0.10; else if (u === 'market') p -= 0.06;
    return clamp(p, 0.04, 0.62);
  };
  const skipMain = (x, y) => (useAt(x, y) === 'garden' ? 0.26 : 0.12);
  const laneA = traceStreamlines(F, 0, sepLaneA, new PtHash(12), skipLane);
  const laneB = traceStreamlines(F, 1, sepLaneB, new PtHash(12), skipLane);
  const mainA = traceStreamlines(F, 0, sepMainA, new PtHash(16), skipMain);
  const mainB = traceStreamlines(F, 1, sepMainB, new PtHash(16), skipMain);
  const laneAll = [...laneA, ...laneB];
  const mainAll = [...mainA, ...mainB];
  joinEnds(mainAll, laneAll, 22);
  joinEnds(laneAll, mainAll, 22);
  const bridges = pairBridges([...mainAll, ...laneAll]);
  // 主干骨架：先定城墙环 → 城门 → 城门对内环/穿城轴的平滑主干（不再从流线里挑）
  const wl = wallBaseLoop();
  const gates0 = planGates(wl.loop, wl.solid, E.gates);
  const arterials = planArterials(gates0, districts);
  const country = buildCountry();
  const wall = buildWall(arterials, gates0, wl, eraKey);
  const suburb = buildSuburbPx(wall, country);       // 关厢（原型 buildSuburb ①）
  extendCountryRoadsPx(wall, suburb, country);       // 郊野路接到各门（原型 extendCountryRoads）
  const landmarks = buildLandmarks(wall, arterials);
  // 东方中轴宫城只属砖石城（原型 buildPalaceAxis：非砖石时代不画）
  const palace = eraKey === 'stone'
    ? buildPalaceAxisPx([], landmarks, wall)
    : { cx: 0, cy: 0, ang: 0, side: 1, w: 0, d: 0, plan: [] };
  // 街网裁剪成路段：trunk 传 -12 → 跨江段伸进水面 3.6px，过水桥扫描必能命中（桥与路同轴）
  const runsOf = (lines, min, w = 0) => {
    const out = [];
    for (const l of lines) for (const seg of landSegments(l, w, 0.14)) out.push(seg);
    return trimRuns(out, min);
  };
  const groups = [
    { cls: 'minor', runs: [...runsOf(laneA, 12), ...runsOf(laneB, 12)] },
    { cls: 'major', runs: [...runsOf(mainA, 12), ...runsOf(mainB, 12), ...(eraKey === 'open' ? [] : trimRuns(wallSideStreet(wall), 12))] },
    { cls: 'trunk', runs: runsOf(arterials, 16, 4) },   // 主干路中线在岸边留 1.2px 收口（不落水）；桥面由下面的主干跨江扫描补
  ];
  cleanNetwork(groups);
  const riverside = riversideRuns();
  const crossings = findWaterCrossings(groups, HIGHWAYS, [
    { cls: 'river', runs: riverside },
    { cls: 'outer', runs: country.lanes },
  ]);
  const waterMorph = buildWaterMorphPx();
  return {
    cells: [], districts, dgrid, lanes: laneAll, mains: mainAll, arterials, groups,
    highways: HIGHWAYS, riverside, country, wall, suburb, landmarks, bridges, crossings, waterMorph, palace,
  };
}

// ── 坐标转换：原型 px → 产品文档米制（中心原点、y 向上）──
function makeT(extent) {
  const S = extent / PROTO.HALF;
  const [OX, OY] = PROTO.CITY;
  const T = (p) => [(p[0] - OX) * S, -(p[1] - OY) * S];
  const TP = (pts) => pts.map(T);
  return { S, T, TP };
}
// ── 水面判定 / 过水桥 / 水系形态（原型 tribIndex / inTrib / inLake / findWaterCrossings / buildWaterMorph）──
let TRIB_SMOOTH = null;
function tribSmooth() {
  if (!TRIB_SMOOTH) TRIB_SMOOTH = TRIBUTARIES.map((t) => chaikin(smoothPath(t, 46), 2));
  return TRIB_SMOOTH;
}
let TRIB_INDEX = null;
function tribIndex() {
  if (TRIB_INDEX) return TRIB_INDEX;
  const segs = [];
  for (const s of tribSmooth()) {
    for (let i = 0; i + 1 < s.length; i++) {
      const tt = (i + 0.5) / (s.length - 1);
      segs.push({ a: s[i], b: s[i + 1], half: (1.2 + 4.8 * tt) / 2 + 0.6 });
    }
  }
  const CELL = 24, grid = new Map();
  segs.forEach((sg, idx) => {
    const x0 = Math.floor((Math.min(sg.a[0], sg.b[0]) - 6) / CELL), x1 = Math.floor((Math.max(sg.a[0], sg.b[0]) + 6) / CELL);
    const y0 = Math.floor((Math.min(sg.a[1], sg.b[1]) - 6) / CELL), y1 = Math.floor((Math.max(sg.a[1], sg.b[1]) + 6) / CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const k = gx * 100003 + gy;
      let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(idx);
    }
  });
  TRIB_INDEX = { segs, grid, CELL };
  return TRIB_INDEX;
}
function inTribPx(x, y) {
  const { segs, grid, CELL } = tribIndex();
  const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    for (const i of grid.get((gx + dx) * 100003 + (gy + dy)) || []) {
      const s = segs[i];
      if (segDist([x, y], s.a, s.b).d < s.half) return true;
    }
  }
  return false;
}
function inLakePx(x, y) {
  for (const l of LAKES) {
    const dx = (x - l.x) / l.r, dy = (y - l.y) / (l.r * 0.8);
    if (dx * dx + dy * dy < 0.86 * 0.86) return true;
  }
  return false;
}
function riverFrame(t) {
  const i = Math.max(1, Math.min(RIVER_SAMPLES.length - 2, Math.round(t * (RIVER_SAMPLES.length - 1))));
  const p = RIVER_SAMPLES[i], a = RIVER_SAMPLES[i - 1], b = RIVER_SAMPLES[i + 1];
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  return { p, n: [-dy / L, dx / L], w: riverWidth(i) };
}
/** 扫路网找水面段（原型 findWaterCrossings）：支流 / 湖泊 / 官道跨江 → 过水桥 */
function findWaterCrossings(groups, highways, extraLines) {
  const list = [], placed = [];
  const waterAt = (p, cls) => {
    if (inTribPx(p[0], p[1])) return 'trib';
    if (inLakePx(p[0], p[1])) return 'lake';
    // 官道/滨河路/郊野路跨主江也算过水（原型街网已按江裁剪，只有这三类会碰江面）
    if (cls === 'highway' || cls === 'river' || cls === 'outer') {
      const nr = nearRiver(p[0], p[1]);
      if (nr.d < nr.half - 0.2) return 'river';
    }
    return null;
  };
  const scan = (raw, cls) => {
    const pts = densifyLine(raw, 2);
    let cur = [], kind = null;
    const flush = () => {
      if (cur.length >= 2) {
        const mid = cur[cur.length >> 1];
        const wetN = cur.filter((p) => waterAt(p, cls) === kind).length;
        if (wetN >= 2 && waterAt(mid, cls) === kind) {
          const clash = placed.some((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1]) < 9);
          if (!clash) {
            placed.push(mid);
            list.push({ pts: cur.slice(), cls, kind });
          }
        }
      }
      cur = []; kind = null;
    };
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], wk = waterAt(p, cls);
      if (wk) {
        if (kind && wk !== kind) { cur.push(p); flush(); }
        if (!cur.length && i > 0) cur.push(pts[i - 1]);
        if (!kind) kind = wk;
        cur.push(p);
      } else if (cur.length) {
        const nxt = pts[i + 1];
        if (nxt && waterAt(nxt, cls) === kind) continue;
        cur.push(p); flush();
      }
    }
    if (cur.length) flush();
  };
  for (const g of groups) for (const r of g.runs) scan(r, g.cls);
  for (const h of highways) scan(h.pts, 'highway');
  for (const ex of (extraLines || [])) for (const r of ex.runs) scan(r, ex.cls);
  return list;
}
/** 水系形态（原型 buildWaterMorph）：江心洲 / 汊道 / 湿地 / 渡口码头 / 湖岸绿带 */
function buildWaterMorphPx() {
  const N = RIVER_SAMPLES.length;
  const frameAt = (i) => {
    const p = RIVER_SAMPLES[i], a = RIVER_SAMPLES[Math.max(0, i - 2)], b = RIVER_SAMPLES[Math.min(N - 1, i + 2)];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { p, t: [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: [-(b[1] - a[1]) / L, (b[0] - a[0]) / L], half: riverWidth(i) / 2 };
  };
  const islands = [], braids = [], wetlands = [];
  for (let k = 0; k < 3; k++) {
    const t0 = [0.2, 0.57, 0.83][k];
    let bi = Math.round(t0 * (N - 1)), bw = 0;
    for (let d = -14; d <= 14; d++) {
      const i = Math.max(8, Math.min(N - 9, Math.round(t0 * (N - 1)) + d));
      const w = riverWidth(i) + (ihash(i, k, 971) - 0.5) * 10;
      if (w > bw) { bw = w; bi = i; }
    }
    const F = frameAt(bi);
    const hl = F.half * (0.52 + 0.16 * ihash(k, 1, 972));
    const hw = F.half * (0.13 + 0.05 * ihash(k, 2, 973));
    const shift = (ihash(k, 3, 974) - 0.5) * F.half * 0.24;
    const rot = (ihash(k, 4, 975) - 0.5) * 0.22;
    const poly = [];
    for (let a = 0; a < 16; a++) {
      const th = (a / 16) * Math.PI * 2;
      const wob = 0.82 + 0.30 * ihash(k * 16 + a, 5, 976);
      const u = Math.cos(th) * hl * wob, v = Math.sin(th) * hw * wob;
      const ur = u * Math.cos(rot) - v * Math.sin(rot), vr = u * Math.sin(rot) + v * Math.cos(rot);
      poly.push([F.p[0] + F.t[0] * ur + F.n[0] * (shift + vr), F.p[1] + F.t[1] * ur + F.n[1] * (shift + vr)]);
    }
    islands.push({ poly, cx: F.p[0] + F.n[0] * shift, cy: F.p[1] + F.n[1] * shift, ang: Math.atan2(F.t[1], F.t[0]) });
  }
  for (const t0 of [0.05, 0.12, 0.18, 0.9, 0.92, 0.66, 0.3]) {
    if (braids.length >= 2) break;
    const i0 = Math.max(6, Math.min(N - 20, Math.round(t0 * (N - 1))));
    const span = 11 + Math.floor(ihash(i0, 7, 977) * 4);
    const i1 = Math.min(N - 5, i0 + span);
    if (i1 - i0 < 8) continue;
    const side = ihash(i0, 8, 978) < 0.5 ? 1 : -1;
    const pts = [], ws = [];
    let rural = true;
    for (let i = i0; i <= i1; i++) {
      const u = (i - i0) / (i1 - i0);
      const F = frameAt(i);
      const ease = Math.sin(Math.PI * u);
      const bulge = (F.half + 3 + 6 * ihash(i, 9, 979)) * ease;
      const q = [F.p[0] + F.n[0] * side * bulge, F.p[1] + F.n[1] * side * bulge];
      if (urbanAt(q[0], q[1]) > 0.17) { rural = false; break; }
      pts.push(q);
      ws.push(1.6 + 2.6 * ease);
    }
    if (!rural) continue;
    const keep = [];
    for (let i = 0; i < pts.length; i++) {
      const F = frameAt(i0 + i);
      const bulge = Math.hypot(pts[i][0] - F.p[0], pts[i][1] - F.p[1]);
      if (bulge >= F.half * 0.72) keep.push(i);
    }
    if (keep.length < 4) continue;
    braids.push({ pts: keep.map((i) => pts[i]), ws: keep.map((i) => ws[i]), side });
  }
  const addWet = (x, y, rx, ry, ang) => {
    if (urbanAt(x, y) > 0.15) return;
    if (x < 30 || x > PROTO.W - 30 || y < 30 || y > PROTO.H - 30) return;
    const k = wetlands.length;
    const poly = [];
    for (let a = 0; a < 14; a++) {
      const th = (a / 14) * Math.PI * 2;
      const wob = 0.76 + 0.34 * ihash(k * 13 + a, 11, 980);
      const u = Math.cos(th) * rx * wob, v = Math.sin(th) * ry * wob;
      poly.push([x + u * Math.cos(ang) - v * Math.sin(ang), y + u * Math.sin(ang) + v * Math.cos(ang)]);
    }
    wetlands.push({ poly, cx: x, cy: y, rx, ry, ang, salt: k });
  };
  let wk = 0;
  for (const l of LAKES) {
    const a = ihash(l.x | 0, 12, 981) * Math.PI * 2;
    addWet(l.x + Math.cos(a) * l.r * 0.78, l.y + Math.sin(a) * l.r * 0.62, 12 + ihash(wk, 13, 982) * 12, 7 + ihash(wk, 14, 983) * 5, a);
    wk++;
  }
  for (let i = 10; i < N - 10; i += 6) {
    const F = frameAt(i);
    const side = ihash(i, 16, 985) < 0.5 ? 1 : -1;
    addWet(F.p[0] + F.n[0] * side * (F.half + 3), F.p[1] + F.n[1] * side * (F.half + 3),
      15 + ihash(i, 17, 986) * 13, 7 + ihash(i, 18, 987) * 5, Math.atan2(F.t[1], F.t[0]) + (ihash(i, 19, 988) - 0.5) * 0.7);
  }
  const piers = [];
  for (const [t, side, kind] of [[0.33, 1, 'ferry'], [0.66, -1, 'wharf']]) {
    const fr = riverFrame(t), half = fr.w / 2;
    const bank = [fr.p[0] + fr.n[0] * side * (half + 2.5), fr.p[1] + fr.n[1] * side * (half + 2.5)];
    const head = [fr.p[0] + fr.n[0] * side * (half - 7), fr.p[1] + fr.n[1] * side * (half - 7)];
    const pr = { kind, side, bank, head, t };
    if (kind === 'ferry') pr.route = [head.slice(), [fr.p[0] - fr.n[0] * side * (half + 2), fr.p[1] - fr.n[1] * side * (half + 2)]];
    piers.push(pr);
  }
  const lakes = [];
  for (const l of LAKES) {
    const poly = [], ring = [], belt = [];
    let beltW = 10.5;
    for (let a = 0; a < 30; a++) {
      const th = (a / 30) * Math.PI * 2;
      const rr = l.r * (0.80 + 0.26 * (0.55 * ihash(l.x | 0, a >> 1, 71) + 0.45 * Math.sin(th * 2 + l.y)));
      const rw = rr + beltW + 1.4 * Math.sin(th * 3 + l.x);
      poly.push([l.x + Math.cos(th) * rr, l.y + Math.sin(th) * rr * 0.8]);
      ring.push([l.x + Math.cos(th) * (rr + 4.4), l.y + Math.sin(th) * (rr + 4.4) * 0.8]);
      belt.push([l.x + Math.cos(th) * rw, l.y + Math.sin(th) * rw * 0.8]);
    }
    const rec = { cx: l.x, cy: l.y, r: l.r, poly, ring };
    if (urbanAt(l.x, l.y) > 0.18) { rec.belt = belt; rec.area = Math.max(0, polyArea(belt) - polyArea(poly)); }
    lakes.push(rec);
  }
  return { islands, braids, wetlands, piers, lakes };
}

/** 原型 drawEstate 的几何（大院街区：院墙内 2~3 进大屋 + 院子 + 树）—— 在原型 px 里算好给转换 */
function longestEdgePx(poly) {
  let bi = 0, bl = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > bl) { bl = d; bi = i; }
  }
  return { i: bi, len: bl };
}
function cellOBB(cell, inset, axesCell = null) {
  // 方向轴始终取“街区原朝向”（axesCell=裁路前的原街区），只把包围盒范围算在 cell（裁路后的地块）上；
  // 否则被路斜切出的斜边会被当成最长边 → 整座大院大屋转歪（实测歪 36°~45°）。
  const src = axesCell || cell;
  const le = longestEdgePx(src);
  const a = src[le.i], b = src[(le.i + 1) % src.length];
  let ux = b[0] - a[0], uy = b[1] - a[1];
  const L = Math.hypot(ux, uy) || 1; ux /= L; uy /= L;
  const nx = -uy, ny = ux;
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of cell) {
    const du = p[0] * ux + p[1] * uy, dv = p[0] * nx + p[1] * ny;
    if (du < u0) u0 = du; if (du > u1) u1 = du;
    if (dv < v0) v0 = dv; if (dv > v1) v1 = dv;
  }
  return { ux, uy, nx, ny, u0: u0 + inset, u1: u1 - inset, v0: v0 + inset, v1: v1 - inset };
}
function obbRect(o, a0, a1, b0, b1) {
  const P = (du, dv) => [du * o.ux + dv * o.nx, du * o.uy + dv * o.ny];
  return [P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)];
}
function estateFitsPx(cell, inset = 3.4, axesCell = null) {
  const o = cellOBB(cell, inset, axesCell);
  return o.u1 - o.u0 >= 10 && o.v1 - o.v0 >= 6;
}
function estatePlanPx(cell, inset = 3.4, axesCell = null) {
  const o = cellOBB(cell, inset, axesCell);
  const len = o.u1 - o.u0, wid = o.v1 - o.v0;
  const yard = obbRect(o, o.u0, o.u1, o.v0, o.v1);
  const along = len >= wid;
  const span = along ? len : wid, cross = along ? wid : len;
  const n = span > 44 ? 3 : 2;
  const m = 1.0, g = 2.4;
  const seg = (span - 2 * m - (n - 1) * g) / n;
  const depth = Math.min(cross - 2 * m, Math.max(6, cross * 0.62));
  const midCross = cross / 2;
  const roofs = [];
  for (let k = 0; k < n; k++) {
    const s0 = m + k * (seg + g), s1 = s0 + seg;
    const c0 = midCross - depth / 2, c1 = midCross + depth / 2;
    roofs.push(along ? obbRect(o, o.u0 + s0, o.u0 + s1, o.v0 + c0, o.v0 + c1) : obbRect(o, o.u0 + c0, o.u0 + c1, o.v0 + s0, o.v0 + s1));
  }
  const trees = [];
  if (ihash(cell.cx | 0, cell.cy | 0, 1163) < 0.7) {
    for (let k = 0; k < 2; k++) {
      const du = along ? o.u0 + m + seg * 0.5 : o.u0 + midCross + (ihash(k + 3, cell.cx | 0, 1164) - 0.5) * 4;
      const dv = along ? o.v0 + midCross + (ihash(k + 7, cell.cy | 0, 1165) - 0.5) * 4 : o.v0 + m + seg * 0.5;
      trees.push([du * o.ux + dv * o.nx, du * o.uy + dv * o.ny, 1.6]);
    }
  }
  return { yardFill: ihash(cell.cx | 0, cell.cy | 0, 1162) < 0.42 ? '#dde4cc' : '#e9e3d2', yard, roofs, trees };
}

/** 东方中轴宫城（原型 buildPalaceAxis：衙署朝向为中轴，宫城矩形内街区让位；4 进院落 plan） */
function buildPalaceAxisPx(cells, landmarks, wall) {
  const P = { cx: 0, cy: 0, ang: 0, side: 1, w: 0, d: 0, plan: [] };
  const y = ((landmarks && landmarks.items) || []).find((it) => it.kind === 'yamen');
  if (!y) return P;
  const built = cells.filter((c) => c.cover === 'built');
  const ux = Math.cos(y.ang), uy = Math.sin(y.ang);
  const nx = -uy * y.side, ny = ux * y.side;
  const proj = (c) => ({ lat: (c.cx - y.cx) * ux + (c.cy - y.cy) * uy, lon: (c.cx - y.cx) * nx + (c.cy - y.cy) * ny });
  let w = 180, d = 260;
  const worldOf = (u, v) => [y.cx + u * ux + v * nx, y.cy + u * uy + v * ny];
  const dry = (u, v) => {
    const p = worldOf(u, v);
    return waterDist(p) >= 4 && !nearLakePad(p[0], p[1], 3) && pointInPoly(wall && wall.loop ? wall.loop : [], p[0], p[1]);
  };
  for (let k = 0; k < 8; k++) {
    const probes = [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2], [0, -d / 2], [0, d / 2], [-w / 2, 0], [w / 2, 0]];
    if (probes.every(([u, v]) => dry(u, v))) break;
    w = Math.round(w * 0.86); d = Math.round(d * 0.82);
    if (w < 90 || d < 120) break;
  }
  for (const c of built) {
    const p = proj(c);
    if (Math.abs(p.lat) <= w / 2 && Math.abs(p.lon) <= d / 2) c.palace = true;
  }
  P.cx = y.cx; P.cy = y.cy; P.ang = y.ang; P.side = y.side; P.w = w; P.d = d;
  const ops = [];
  const rect = (u, v, ww, hh, fill, stroke, lw) => ops.push({ t: 'rect', u, v, w: ww, h: hh, fill, stroke, lw });
  const roof = (u, v, ww, hh, tone, ridge = true) => ops.push({ t: 'roof', u, v, w: ww, h: hh, tone, ridge });
  const tree = (u, v, r) => ops.push({ t: 'tree', u, v, r });
  const ell = (u, v, rx, ry, fill, stroke, lw) => ops.push({ t: 'ellipse', u, v, rx, ry, fill, stroke, lw });
  ops.push({ t: 'rect', u: 0, v: 0, w, h: d, fill: '#f1e9d5', stroke: '#7b6b54', lw: 1.4 });
  rect(0, d / 2 - 8, 34, 7, '#e8dcc0', '#b8a889', 0.7);
  rect(0, d / 2 - 20, 14, 10, '#e4d8bd', '#b8a889', 0.8);
  rect(0, 0, 11, d - 26, '#eee2c8', null);
  const N = 4, main = 1;
  const depth = (d - 34) / N;
  for (let i = 0; i < N; i++) {
    const vBack = d / 2 - 26 - i * depth;
    const vFront = vBack - depth;
    const vc = (vBack + vFront) / 2;
    const r = Math.abs(i - main) / Math.max(1, N - 1);
    const hw = Math.max(14, Math.round(42 * (1 - 0.3 * r)));
    const back = vBack - depth * 0.18;
    rect(0, vFront + 3, w - 8, 1.6, '#b8a889', null);
    roof(0, back, hw * 2, depth * 0.3, 'main');
    for (const sd of [-1, 1]) {
      roof(sd * (hw + 20), vc + depth * 0.18, 15, depth * 0.42, 'mid');
      roof(sd * (hw + 20), vc - depth * 0.18, 15, depth * 0.42, 'mid');
    }
    if (i === 0) ell(0, vc, 3.2, 3.2, '#e9dfc4', '#b8a889', 0.7);
    else if (i === main) { tree(-14, vc, 2.1); tree(14, vc, 2.1); }
    else if (i === N - 1) ell(0, vc, 10, 6, '#cfe3ea', '#9ec4d6', 0.9);
    // 2026-12-30 观感：宫城每进宫院两侧各补一棵院树；后苑水池两侧与池前补树（院落不再空荡）
    if (hw + 9.2 < w / 2) { tree(-(hw + 7), vc + depth * 0.10, 2.0); tree(hw + 7, vc + depth * 0.10, 2.0); }
    if (i === N - 1) { tree(-14.5, vc - 4.4, 1.7); tree(14.5, vc - 4.4, 1.7); tree(-14, vc + 1.6, 1.8); tree(14, vc + 1.6, 1.8); }
  }
  if (w >= 64) {
    for (const sd of [-1, 1]) {
      const u = sd * (w / 2 - 16);
      for (let k = 0; k < 4; k++) rect(u, 40 - k * 34, 16, 9, '#e6dcc4', '#b8a889', 0.6);
    }
    tree(-w / 2 + 26, -d / 2 + 30, 2.1); tree(w / 2 - 26, -d / 2 + 30, 2.1);
  }
  P.plan = ops;
  return P;
}

/** 折线裁进方框：返回框内连续段（Liang–Barsky 逐段裁剪） */
function clipPolylineToBox(pts, box) {
  if (!Array.isArray(pts) || pts.length < 2) return [];
  const [x0, y0, x1, y1] = box;
  const clipSeg = (a, b) => {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const p = [-dx, dx, -dy, dy];
    const q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-12) { if (q[i] < 0) return null; continue; }
      const r = q[i] / p[i];
      if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return [[a[0] + dx * t0, a[1] + dy * t0], [a[0] + dx * t1, a[1] + dy * t1]];
  };
  const runs = [];
  let cur = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const s = clipSeg(pts[i], pts[i + 1]);
    if (!s) { if (cur && cur.length > 1) runs.push(cur); cur = null; continue; }
    const [p0, p1] = s;
    if (cur && Math.hypot(cur[cur.length - 1][0] - p0[0], cur[cur.length - 1][1] - p0[1]) < 1e-6) cur.push(p1);
    else {
      if (cur && cur.length > 1) runs.push(cur);
      cur = [p0, p1];
    }
  }
  if (cur && cur.length > 1) runs.push(cur);
  return runs;
}
function convertPlan(plan, S, side) {
  const conv = (op) => {
    const o = { ...op };
    if (Number.isFinite(o.u)) o.u = o.u * S;
    if (Number.isFinite(o.v)) o.v = -side * o.v * S;
    for (const k of ['w', 'h', 'r', 'rx', 'ry']) if (Number.isFinite(o[k])) o[k] = o[k] * S;
    if (Number.isFinite(o.lw)) o.lw = o.lw * S;
    if (Array.isArray(o.pts)) o.pts = o.pts.map(([u, v]) => [u * S, -side * v * S]);
    return o;
  };
  return plan.map(conv);
}

// ═══ 街道细节（原型 P3 渠化 + 观感四轮路缘石/行道树/斑马线，整段移植；原型 px 坐标）═══════════
/** 路口检出（原型 findJunctions）：线段相交 + 端点贴靠 ≤2.6px，按 5px 并簇 → 路口中心 + 方向臂 */
function findJunctionsPx(groups) {
  const runs = [];
  groups.forEach((g) => g.runs.forEach((r) => runs.push({ r, cls: g.cls })));
  const segs = [];
  runs.forEach((ru, ri) => { for (let k = 0; k + 1 < ru.r.length; k++) segs.push({ ri, a: ru.r[k], b: ru.r[k + 1] }); });
  const CELL = 16, grid = new Map();
  const keyOf = (gx, gy) => gx * 100003 + gy;
  const cellsOf = (a, b) => {
    const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
    const y0 = Math.floor(Math.min(a[1], b[1]) / CELL), y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
    const out = [];
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) out.push(keyOf(gx, gy));
    return out;
  };
  segs.forEach((s, idx) => { for (const kk of cellsOf(s.a, s.b)) { let a = grid.get(kk); if (!a) grid.set(kk, (a = [])); a.push(idx); } });
  const contacts = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i], cand = new Set();
    for (const kk of cellsOf(s.a, s.b)) for (const j of grid.get(kk) || []) if (j > i && segs[j].ri !== s.ri) cand.add(j);
    if (!cand.size) continue;
    const rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1];
    for (const j of cand) {
      const t = segs[j], sx = t.b[0] - t.a[0], sy = t.b[1] - t.a[1];
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-9) continue;
      const qx = t.a[0] - s.a[0], qy = t.a[1] - s.a[1];
      const u = (qx * sy - qy * sx) / den, v = (qx * ry - qy * rx) / den;
      if (u < -1e-6 || u > 1 + 1e-6 || v < -1e-6 || v > 1 + 1e-6) continue;
      contacts.push({ x: s.a[0] + rx * u, y: s.a[1] + ry * u, r: [s.ri, t.ri] });
    }
  }
  for (let ri = 0; ri < runs.length; ri++) {
    const r = runs[ri].r;
    for (const p of [r[0], r[r.length - 1]]) {
      const gx = Math.floor(p[0] / CELL), gy = Math.floor(p[1] / CELL);
      let hit = null, bd = 2.6;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const idx of grid.get(keyOf(gx + dx, gy + dy)) || []) {
          const s = segs[idx]; if (s.ri === ri) continue;
          const dd = segDist(p, s.a, s.b);
          if (dd.d < bd) { bd = dd.d; hit = s; }
        }
      }
      if (hit) {
        const rx = hit.b[0] - hit.a[0], ry = hit.b[1] - hit.a[1];
        const L2 = rx * rx + ry * ry || 1;
        let t = ((p[0] - hit.a[0]) * rx + (p[1] - hit.a[1]) * ry) / L2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        contacts.push({ x: hit.a[0] + rx * t, y: hit.a[1] + ry * t, r: [ri, hit.ri] });
      }
    }
  }
  // 2026-12-29 性能：接触点聚类用 5px 网格邻域（原来 O(n²) 全扫）；每步候选仍按原始下标升序检查 → 顺序与旧实现一致
  const CCLUS = 5, cgrid = new Map();
  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    const k = Math.floor(c.x / CCLUS) * 100003 + Math.floor(c.y / CCLUS);
    let a = cgrid.get(k); if (!a) cgrid.set(k, (a = [])); a.push(i);
  }
  const ctmp = [];
  const used = new Array(contacts.length).fill(false), nodes = [];
  for (let i = 0; i < contacts.length; i++) {
    if (used[i]) continue;
    const q = [contacts[i]]; used[i] = true;
    for (let h = 0; h < q.length; h++) {
      const qx = q[h].x, qy = q[h].y;
      const gx = Math.floor(qx / CCLUS), gy = Math.floor(qy / CCLUS);
      ctmp.length = 0;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const a = cgrid.get((gx + dx) * 100003 + (gy + dy));
        if (a) for (let k = 0; k < a.length; k++) ctmp.push(a[k]);
      }
      ctmp.sort((a, b) => a - b);
      for (let k = 0; k < ctmp.length; k++) {
        const j = ctmp[k];
        if (used[j]) continue;
        const ddx = qx - contacts[j].x, ddy = qy - contacts[j].y;
        if (ddx * ddx + ddy * ddy <= 25) { used[j] = true; q.push(contacts[j]); }
      }
    }
    let cx = 0, cy = 0; const rs = new Set();
    for (const c of q) { cx += c.x; cy += c.y; c.r.forEach((ri) => rs.add(ri)); }
    nodes.push({ x: cx / q.length, y: cy / q.length, rs: [...rs] });
  }
  const rank = (c) => (c === 'trunk' ? 3 : c === 'major' ? 2 : c === 'minor' ? 1 : 0);
  const out = [];
  for (const nd of nodes) {
    const arms = [];
    for (const ri of nd.rs) {
      const r = runs[ri].r;
      let i0 = -1, i1 = -1;
      for (let i = 0; i < r.length; i++) {
        const dx = r[i][0] - nd.x, dy = r[i][1] - nd.y;
        if (dx * dx + dy * dy <= 72.25) { if (i0 < 0) i0 = i; i1 = i; }
      }
      if (i0 < 0) continue;
      const dirAt = (from, step) => {
        for (let i = from, c = 0; i >= 0 && i < r.length && c < 8; i += step, c++) {
          const dx = r[i][0] - nd.x, dy = r[i][1] - nd.y;
          if (Math.hypot(dx, dy) >= 9) return [dx, dy];
        }
        return null;
      };
      for (const v of [dirAt(i0 - 1, -1), dirAt(i1 + 1, 1)]) {
        if (!v) continue;
        const L = Math.hypot(v[0], v[1]) || 1;
        arms.push({ ang: Math.atan2(v[1], v[0]), ux: v[0] / L, uy: v[1] / L, cls: runs[ri].cls, ri });
      }
    }
    const merged = [];
    for (const a of arms) {
      const hit = merged.find((m) => Math.abs(Math.atan2(Math.sin(a.ang - m.ang), Math.cos(a.ang - m.ang))) < 0.4);
      if (hit) { if (rank(a.cls) > rank(hit.cls)) { hit.cls = a.cls; hit.ux = a.ux; hit.uy = a.uy; hit.ang = a.ang; } }
      else merged.push({ ...a });
    }
    if (merged.length < 3) continue;
    merged.sort((a, b) => a.ang - b.ang);
    out.push({ x: nd.x, y: nd.y, deg: merged.length, arms: merged, main: merged.some((a) => rank(a.cls) >= 2) });
  }
  return out;
}
/** 路口渠化（原型 channelize）：主/主干进口臂加宽 flare + 相邻臂尖角 (<56°) 导流岛 */
function channelizePx(groups) {
  const nodes = findJunctionsPx(groups);
  const islands = [];
  let flaredJ = 0, armsFlared = 0;
  for (const nd of nodes) {
    if (!nd.main) continue;
    let any = false;
    for (const a of nd.arms) {
      if (a.cls === 'trunk' || a.cls === 'major') { a.flare = a.cls === 'trunk' ? 9 : 7; armsFlared++; any = true; }
    }
    if (any) flaredJ++;
    const m = nd.arms.length;
    for (let i = 0; i < m; i++) {
      const a = nd.arms[i], b = nd.arms[(i + 1) % m];
      let gap = b.ang - a.ang; if (i === m - 1) gap += Math.PI * 2;
      if (gap < 0.3 || gap > 0.98) continue;
      const mid = a.ang + gap / 2;
      const r0 = 6.2, len = Math.min(4.6, Math.max(2.2, gap * 5.2));
      const tip = [nd.x + Math.cos(mid) * r0, nd.y + Math.sin(mid) * r0];
      const bx = nd.x + Math.cos(mid) * (r0 + len), by = nd.y + Math.sin(mid) * (r0 + len);
      islands.push({ jx: nd.x, jy: nd.y, x: bx, y: by, tip, ang: mid, gap, len });
    }
  }
  return { junctions: nodes.length, flaredJ, armsFlared, islands, nodes };
}
/** 路缘/行道树数据（原型 buildStreetDetail）：curbs 由渲染器按道路直接画；这里出行道树点（避水/避地标/避屋顶） */
function buildStreetDetailPx(groups, roofBoxes, landmarks) {
  const detail = { curbs: [], trees: [], crosswalks: [], stats: {} };
  const LM = (landmarks && landmarks.items) || [];
  const inLandmark = (x, y) => LM.some((it) => it.poly && pointInPoly(it.poly, x, y));
  const landOk = (x, y) => {
    if (x < 4 || x > PROTO.W - 4 || y < 4 || y > PROTO.H - 4) return false;
    if (urbanAt(x, y) < 0.14) return false;
    const nr = nearRiver(x, y);
    if (nr.d < nr.half + 2) return false;
    if (inTribPx(x, y) || inLakePx(x, y)) return false;
    return !inLandmark(x, y);
  };
  // 2026-12-29 性能：屋顶包围盒建 24px 网格，blockedByRoof 只查一格（原来每棵树都扫全部 2600 个屋顶盒）
  const RB_CELL = 24, rbGrid = new Map();
  for (const b of roofBoxes) {
    const gx0 = Math.floor((b[0] - 2.6) / RB_CELL), gx1 = Math.floor((b[2] + 2.6) / RB_CELL);
    const gy0 = Math.floor((b[1] - 2.6) / RB_CELL), gy1 = Math.floor((b[3] + 2.6) / RB_CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
      const k = gx * 100003 + gy; let a = rbGrid.get(k); if (!a) rbGrid.set(k, (a = [])); a.push(b);
    }
  }
  const blockedByRoof = (x, y, pad = 1.6) => {
    const arr = rbGrid.get(Math.floor(x / RB_CELL) * 100003 + Math.floor(y / RB_CELL));
    if (!arr) return false;
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad) return true;
    }
    return false;
  };
  const treeGroups = groups.filter((g) => g.cls === 'trunk');
  const step = 13;
  const RW = { trunk: { w: 4.0 }, major: { w: 2.8 } };
  for (const g of treeGroups) {
    const R = RW[g.cls]; if (!R) continue;
    const off = R.w / 2 + Math.max(0.9, R.w * 0.55) + 1.9;
    for (const run of g.runs) {
      let carry = ihash(Math.round(run[0][0]), Math.round(run[0][1]), 1701) * step;
      for (let i = 0; i + 1 < run.length; i++) {
        const a = run[i], b = run[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
        if (L < 0.01) continue;
        const nx = -dy / L, ny = dx / L;
        for (let s = step - carry; s < L; s += step) {
          const t = s / L, px = a[0] + dx * t, py = a[1] + dy * t;
          for (const side of [1, -1]) {
            const jx = (ihash(Math.round(px), Math.round(py), side > 0 ? 1702 : 1703) - 0.5) * 1.2;
            const x = px + nx * (off + jx) * side, y = py + ny * (off + jx) * side;
            const r = 1.5 + ihash(Math.round(x), Math.round(y), 1705) * 0.8;
            if (!landOk(x, y) || blockedByRoof(x, y, r * 0.5)) continue;
            detail.trees.push({ x, y, r });
          }
        }
        carry = (carry + L) % step;
      }
    }
  }
  detail.stats = { trees: detail.trees.length };
  return detail;
}
/** 斑马线（原型 buildCrosswalks）：只有主干经过的路口，在两条最高级臂上各画 2 条 */
function buildCrosswalksPx(channel) {
  const out = [];
  if (!channel || !channel.nodes) return out;
  const rank = (c) => (c === 'trunk' ? 2 : c === 'major' ? 1 : 0);
  const RW = { trunk: { w: 4.0 }, major: { w: 2.8 } };
  for (const nd of channel.nodes) {
    if (!nd.main || !nd.arms.some((a) => a.cls === 'trunk')) continue;
    const arms = nd.arms.filter((a) => rank(a.cls) >= 1).sort((a, b) => rank(b.cls) - rank(a.cls)).slice(0, 2);
    for (const arm of arms) {
      const R = RW[arm.cls];
      for (let k = 0; k < 2; k++) {
        const d = R.w / 2 + 2.2 + k * 2.6;
        out.push({ x: nd.x + arm.ux * d, y: nd.y + arm.uy * d, ang: arm.ang, half: R.w / 2 + 0.7, cls: arm.cls });
      }
    }
  }
  return out;
}

// ═══ 路由围合街区（架构重做 2026-12-26）════════════════════════════════════════
// 旧架构：Voronoi → 矩形化街区 → 切宗地 → 屋顶压路再裁/缩/让（补丁永远修不完）。
// 新架构：先有路网（含城墙闭合边界）→ 平面图节点/边 → 半边遍历取面 = 不规则街区；
// 街区天然由路网围合、互不重叠；建筑只在街区内网格化摆放并留出路廊净空。
function simplifyFacePx(pts, eps = 0.35) {
  // 闭合多边形 Douglas-Peucker（固定误差上界）：旧版逐点去共线反复 8 遍会把长弧越简越直甚至跨城拉直线，
  // 造成街区面互相覆盖（实测 1000+ 抽样点双覆盖）。DP 不会超过 eps。
  if (!pts || pts.length <= 4) return pts ? pts.slice() : pts;
  const dpChain = (chain) => {
    if (chain.length <= 2) return chain;
    const keep = new Uint8Array(chain.length);
    keep[0] = 1; keep[chain.length - 1] = 1;
    const stack = [[0, chain.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      if (b <= a + 1) continue;
      let mi = -1, md = eps;
      for (let i = a + 1; i < b; i++) {
        const dd = segDist(chain[i], chain[a], chain[b]);
        if (dd.d > md) { md = dd.d; mi = i; }
      }
      if (mi >= 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    const out = [];
    for (let i = 0; i < chain.length; i++) if (keep[i]) out.push(chain[i]);
    return out;
  };
  let k = 1, bd = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > bd) { bd = d; k = i; }
  }
  const a = dpChain(pts.slice(0, k + 1));
  const b = dpChain(pts.slice(k).concat([pts[0]]));
  const out = a.slice(0, -1).concat(b.slice(0, -1));
  return out.length >= 3 ? out : pts.slice();
}
function buildRoadFacesPx(groups, loop, extraLines = []) {
  const lines = [];
  for (const g of groups) for (const run of g.runs) if (run && run.length >= 2) lines.push(run);
  for (const ln of extraLines) if (ln && ln.length >= 2) lines.push(ln);
  if (loop && loop.length >= 3) lines.push(loop.concat([loop[0]]));
  const dense = lines.map((ln) => densifyLine(ln, 3.0));
  const segs = [];
  const lineEnds = [];   // 每条路线的真实端点（首/尾）→ 只给它们找 T 字贴靠（内部加密点不参与，省 90%+ 计算）
  for (const ln of dense) {
    const firstSeg = segs.length;
    for (let i = 0; i + 1 < ln.length; i++) {
      const a = ln[i], b = ln[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.08) continue;
      segs.push({ a, b, ts: null });   // 2026-12-29 性能：相交才建 ts=[0,1,…]（原来每条 2 万段都建数组、还排一次序）
    }
    if (segs.length > firstSeg) {
      lineEnds.push({ p: ln[0], si: firstSeg });
      lineEnds.push({ p: ln[ln.length - 1], si: segs.length - 1 });
    }
  }
  const N = segs.length;
  const CELL = 8;
  const gkey = (gx, gy) => gx * 100003 + gy;
  const grid = new Map();
  segs.forEach((s, i) => {
    const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - 2) / CELL), x1 = Math.floor((Math.max(s.a[0], s.b[0]) + 2) / CELL);
    const y0 = Math.floor((Math.min(s.a[1], s.b[1]) - 2) / CELL), y1 = Math.floor((Math.max(s.a[1], s.b[1]) + 2) / CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const k = gkey(gx, gy); let arr = grid.get(k); if (!arr) grid.set(k, (arr = [])); arr.push(i);
    }
  });
  // 线段两两真交点 → 记参数 t（2026-12-27：Set 换成复用数组+戳记，去掉每段 Set 分配）
  const seenCand = new Int32Array(N).fill(-1);
  const cand = [];
  for (let i = 0; i < N; i++) {
    const s = segs[i], rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1];
    const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - 2) / CELL), x1 = Math.floor((Math.max(s.a[0], s.b[0]) + 2) / CELL);
    const y0 = Math.floor((Math.min(s.a[1], s.b[1]) - 2) / CELL), y1 = Math.floor((Math.max(s.a[1], s.b[1]) + 2) / CELL);
    cand.length = 0;
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const arr = grid.get(gkey(gx, gy));
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const j = arr[k];
        if (j > i && seenCand[j] !== i) { seenCand[j] = i; cand.push(j); }
      }
    }
    for (let ci = 0; ci < cand.length; ci++) {
      const t = segs[cand[ci]], sx = t.b[0] - t.a[0], sy = t.b[1] - t.a[1];
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-9) continue;
      const qx = t.a[0] - s.a[0], qy = t.a[1] - s.a[1];
      const u = (qx * sy - qy * sx) / den, v = (qx * ry - qy * rx) / den;
      if (u >= -0.01 && u <= 1.01 && v >= -0.01 && v <= 1.01) {
        if (!s.ts) s.ts = [0, 1];
        if (!t.ts) t.ts = [0, 1];
        s.ts.push(Math.max(0, Math.min(1, u)));
        t.ts.push(Math.max(0, Math.min(1, v)));
      }
    }
  }
  // 端点贴靠到别的线段（T 字口）：给那条线段切一刀，并记下“端点 → 投影点”的小连接边
  // （过去靠大容差并点，会把相邻路口揉成一个点→边交叉→面互相覆盖；现在只做小容差并点+补短边）
  const ties = [];
  for (let ei = 0; ei < lineEnds.length; ei++) {
    const p = lineEnds[ei].p, i = lineEnds[ei].si;
    const gx = Math.floor(p[0] / CELL), gy = Math.floor(p[1] / CELL);
    const TOL2 = 1.3 * 1.3, MERGE2 = 0.45 * 0.45;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const cellArr = grid.get(gkey(gx + dx, gy + dy));
      if (!cellArr) continue;
      for (let k = 0; k < cellArr.length; k++) {
        const j = cellArr[k];
        if (j === i) continue;
        const t = segs[j];
        // 内联点到线段距离（避免每次建 {d,t,q} 对象 + Math.hypot）
        const dx2 = t.b[0] - t.a[0], dy2 = t.b[1] - t.a[1];
        const L2 = dx2 * dx2 + dy2 * dy2;
        let tt = L2 ? ((p[0] - t.a[0]) * dx2 + (p[1] - t.a[1]) * dy2) / L2 : 0;
        tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
        const ex = p[0] - (t.a[0] + dx2 * tt), ey = p[1] - (t.a[1] + dy2 * tt);
        const d2 = ex * ex + ey * ey;
        if (d2 < TOL2) {
          if (!t.ts) t.ts = [0, 1];
          t.ts.push(tt);
          // 0.45px 内的点会被 getNode 并成同一节点（补短边会自连），不必进 ties
          if (d2 > MERGE2) ties.push([p, t, tt]);
        }
      }
    }
  }
  // 节点合并（0.45px 内视为同点；更远的 T 字贴靠用短边连）
  const nodes = [], nodeGrid = new Map(), NG = 1.0, NTOL2 = 0.45 * 0.45;
  const getNode = (x, y) => {
    const gx = Math.floor(x / NG), gy = Math.floor(y / NG);
    let best = -1, bd = NTOL2;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const arr = nodeGrid.get(gkey(gx + dx, gy + dy));
      if (!arr) continue;
      for (let ai = 0; ai < arr.length; ai++) {
        const i = arr[ai];
        const q = nodes[i], d = (q[0] - x) * (q[0] - x) + (q[1] - y) * (q[1] - y);
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best >= 0) return best;
    const id = nodes.length; nodes.push([x, y]);
    const k = gkey(gx, gy); let arr = nodeGrid.get(k); if (!arr) nodeGrid.set(k, (arr = [])); arr.push(id);
    return id;
  };
  // 2026-12-29 性能：边/访问集合的键改成数值（u*1048576+v），不再拼 'a,b' 字符串（省很多短命字符串与 GC）
  const EKEY = (a, b) => (a < b ? a * 1048576 + b : b * 1048576 + a);
  const edges = [], edgeSeen = new Set();
  const numCmp = (a, b) => a - b;
  for (const s of segs) {
    const ts = s.ts;
    if (!ts) {
      // 没有交点的整段：直接两端成边（原路径 sort([0,1]) 后再取 0/1，等价）
      const id0 = getNode(s.a[0], s.a[1]);
      const id1 = getNode(s.b[0], s.b[1]);
      if (id0 !== id1) {
        const key = EKEY(id0, id1);
        if (!edgeSeen.has(key)) { edgeSeen.add(key); edges.push([id0, id1]); }
      }
      continue;
    }
    ts.sort(numCmp);
    let prev = -1;
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k];
      if (k > 0 && t - ts[k - 1] < 1e-6) continue;
      const id = getNode(s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t);
      if (prev >= 0 && id !== prev) {
        const key = EKEY(prev, id);
        if (!edgeSeen.has(key)) { edgeSeen.add(key); edges.push([prev, id]); }
      }
      prev = id;
    }
  }
  const addEdge = (a, b) => {
    if (a === b) return;
    const key = EKEY(a, b);
    if (!edgeSeen.has(key)) { edgeSeen.add(key); edges.push([a, b]); }
  };
  for (const [p, t, tt] of ties) {
    const a = getNode(p[0], p[1]);
    const b = getNode(t.a[0] + (t.b[0] - t.a[0]) * tt, t.a[1] + (t.b[1] - t.a[1]) * tt);
    addEdge(a, b);
  }
  // 残余交叉修复（并点/贴靠短边后仍可能有 7 对边相交）：在交点补节点并把两条边各切两段，直到平面图无交叉
  for (let pass = 0; pass < 6; pass++) {
    const C = 8, g2 = new Map(), ek = (gx, gy) => gx * 100003 + gy;
    const NE = edges.length;
    edges.forEach(([u, v], idx) => {
      const a = nodes[u], b = nodes[v];
      const gx0 = Math.floor((Math.min(a[0], b[0]) - 0.5) / C), gx1 = Math.floor((Math.max(a[0], b[0]) + 0.5) / C);
      const gy0 = Math.floor((Math.min(a[1], b[1]) - 0.5) / C), gy1 = Math.floor((Math.max(a[1], b[1]) + 0.5) / C);
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        const k = ek(gx, gy); let arr = g2.get(k); if (!arr) g2.set(k, (arr = [])); arr.push(idx);
      }
    });
    const splits = new Map(); let any = false;
    const seenE = new Int32Array(NE).fill(-1);
    const candE = [];
    for (let i = 0; i < NE; i++) {
      const [a, b] = edges[i], A = nodes[a], B = nodes[b];
      const rx = B[0] - A[0], ry = B[1] - A[1];
      const gx0 = Math.floor((Math.min(A[0], B[0]) - 0.5) / C), gx1 = Math.floor((Math.max(A[0], B[0]) + 0.5) / C);
      const gy0 = Math.floor((Math.min(A[1], B[1]) - 0.5) / C), gy1 = Math.floor((Math.max(A[1], B[1]) + 0.5) / C);
      candE.length = 0;
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        const arr = g2.get(ek(gx, gy));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const j = arr[k];
          if (j > i && seenE[j] !== i) { seenE[j] = i; candE.push(j); }
        }
      }
      for (let ci = 0; ci < candE.length; ci++) {
        const j = candE[ci];
        const [c, d] = edges[j];
        if (a === c || a === d || b === c || b === d) continue;
        const Cc = nodes[c], Dd = nodes[d];
        // 包围盒不重叠直接跳过（网格只按格近似，这里把同格但离得远的挡掉）
        if (Math.max(A[0], B[0]) < Math.min(Cc[0], Dd[0]) || Math.max(Cc[0], Dd[0]) < Math.min(A[0], B[0]) ||
            Math.max(A[1], B[1]) < Math.min(Cc[1], Dd[1]) || Math.max(Cc[1], Dd[1]) < Math.min(A[1], B[1])) continue;
        const sx = Dd[0] - Cc[0], sy = Dd[1] - Cc[1];
        const den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-9) continue;
        const qx = Cc[0] - A[0], qy = Cc[1] - A[1];
        const u = (qx * sy - qy * sx) / den, v = (qx * ry - qy * rx) / den;
        if (u <= 1e-4 || u >= 1 - 1e-4 || v <= 1e-4 || v >= 1 - 1e-4) continue;
        const X = [A[0] + rx * u, A[1] + ry * u];
        const nid = getNode(X[0], X[1]);
        let s1 = splits.get(i); if (!s1) splits.set(i, (s1 = [])); s1.push([u, nid]);
        let s2 = splits.get(j); if (!s2) splits.set(j, (s2 = [])); s2.push([v, nid]);
        any = true;
      }
    }
    if (!any) break;
    const nextEdges = [], ns = new Set();
    for (let i = 0; i < edges.length; i++) {
      const [a, b] = edges[i];
      const sp = splits.get(i);
      if (!sp) { nextEdges.push(edges[i]); continue; }
      sp.sort((x, y) => x[0] - y[0]);
      let prev = a;
      for (const [, nid] of sp) {
        if (nid === prev) continue;
        const key = EKEY(prev, nid);
        if (!ns.has(key)) { ns.add(key); nextEdges.push([prev, nid]); }
        prev = nid;
      }
      if (prev !== b) {
        const key = EKEY(prev, b);
        if (!ns.has(key)) { ns.add(key); nextEdges.push([prev, b]); }
      }
    }
    edges.length = 0;
    for (const e of nextEdges) edges.push(e);
  }
  const adj = nodes.map(() => []);
  for (const [u, v] of edges) { adj[u].push(v); adj[v].push(u); }
  const edgeAngle = (u, v) => Math.atan2(nodes[v][1] - nodes[u][1], nodes[v][0] - nodes[u][0]);
  const pos = adj.map((list, u) => {
    // 先算好每条出边的角度再排序（原来比较器里反复 atan2，同一批边算几十遍）
    const ang = new Map();
    for (const v of list) ang.set(v, edgeAngle(u, v));
    list.sort((a, b) => ang.get(a) - ang.get(b));
    const m = new Map();
    list.forEach((v, i) => m.set(v, i));
    return m;
  });
  const visited = new Set();
  const faces = [];
  for (let u0 = 0; u0 < nodes.length; u0++) {
    for (const v0 of adj[u0]) {
      if (visited.has(u0 * 1048576 + v0)) continue;
      const poly = [];
      let a = u0, b = v0, ok = true, guard = 0;
      while (true) {
        const key = a * 1048576 + b;
        if (visited.has(key)) { if (a === u0 && b === v0) break; ok = false; break; }
        visited.add(key);
        poly.push(nodes[a]);
        const list = adj[b];
        const idx = pos[b].get(a);
        if (idx === undefined || !list.length) { ok = false; break; }
        const nxt = list[(idx - 1 + list.length) % list.length];
        a = b; b = nxt;
        if (++guard > 300000) { ok = false; break; }
        if (a === u0 && b === v0) break;
      }
      if (!ok || poly.length < 3) continue;
      let sa = 0;
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        sa += p[0] * q[1] - q[0] * p[1];
      }
      // 约定里 idx-1（顺时针取下一臂）得到的是有界面正面积；反的是外包围面/细缝
      if (sa <= 50) continue;
      const simp = simplifyFacePx(poly, 0.35);
      if (simp.length < 3) continue;
      const ar = polyArea(simp);
      if (ar < 70) continue;
      // 面积质心（比顶点平均稳，凹街区也不会算出界）
      let crossSum = 0, cx = 0, cy = 0;
      for (let i = 0; i < simp.length; i++) {
        const p = simp[i], q = simp[(i + 1) % simp.length];
        const cr = p[0] * q[1] - q[0] * p[1];
        crossSum += cr; cx += (p[0] + q[0]) * cr; cy += (p[1] + q[1]) * cr;
      }
      if (Math.abs(crossSum) < 1e-6) continue;
      cx /= 3 * crossSum; cy /= 3 * crossSum;
      // 凹多边形面积质心可能落在面外（或被死胡同裂缝切开）：用水平扫描线找最宽内部区间中点兜底
      const badCenter = (x, y) => { const nr = nearRiver(x, y); if (nr.d < nr.half + 1) return true; return !!(loop && loop.length > 3 && !pointInPoly(loop, x, y)); };
      if (!pointInPoly(simp, cx, cy) || badCenter(cx, cy)) {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (const p of simp) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
        let best = null, bw = -1;
        for (let k = 1; k <= 9; k++) {
          const yy = y0 + (y1 - y0) * (k / 10);
          const xs = [];
          for (let i = 0; i < simp.length; i++) {
            const a = simp[i], b = simp[(i + 1) % simp.length];
            if ((a[1] > yy) !== (b[1] > yy)) xs.push(a[0] + (b[0] - a[0]) * ((yy - a[1]) / (b[1] - a[1])));
          }
          xs.sort((a, b) => a - b);
          for (let i = 0; i + 1 < xs.length; i += 2) {
            const xm = (xs[i] + xs[i + 1]) / 2;
            if (pointInPoly(simp, xm, yy) && !badCenter(xm, yy) && xs[i + 1] - xs[i] > bw) { bw = xs[i + 1] - xs[i]; best = [xm, yy]; }
          }
        }
        if (best) { cx = best[0]; cy = best[1]; }
      }
      if (loop && loop.length > 3 && !pointInPoly(loop, cx, cy)) continue;
      faces.push({ poly: simp, area: ar, cx, cy });
    }
  }
  return faces;
}

/**
 * 原型整城生成 + 转产品文档层。
 * @param {{seed?:string, extent?:number, roadSep?:number}} input
 * @returns {{layers:object, meta:object, stats:object}}
 */
/**
 * 人口连续生长（P13 移植，2026-12-26 续）：每户“入住人口”= 0.03 + 0.88 × 位置(城心早/墙根晚) + 0.09 × 沿街序号,
 * 只留一点哈希抖动避免前沿刀切；pop ≥ birth 才算已建 —— 宗地几何与 pop 无关，人多了只多出房子、已建位置永不动。
 */
function birthOf(ring, h) {
  const r = Math.max(0, Math.min(1, ring == null ? 0.6 : ring));
  return Math.min(1, 0.03 + 0.88 * r + 0.09 * h);
}

export function generateProtoCity(input = {}) {
  const seed = String(input.seed ?? 'city');
  SEED = seedHashOf(seed) >>> 0;
  __idUsed = new Set();
  const extent = Math.max(100, Number.isFinite(Number(input.extent)) ? Number(input.extent) : 300);
  const roadSep = Math.max(20, Number.isFinite(Number(input.roadSep)) ? Number(input.roadSep) : 60);
  const pop = clamp(Number.isFinite(Number(input.pop)) ? Number(input.pop) : 1, 0.15, 1);
  const era = ERA_KEYS.includes(input.era) ? input.era : 'stone';
  const CFG = { curvature: 0.35, density: clamp(60 / roadSep, 0.55, 1.9) };
  const city = build(CFG, era);
  const { S, T, TP } = makeT(extent);
  const [CX, CY] = PROTO.CITY;

  // 水面判定（原型 px）：宗地落水的直接不出（原型水压在上面盖住；这里不出=同一画面且“水不穿房”）
  // 2026-12-26：水面形状与渲染/对拍水掩膜同源（主江近岸线 + 真实湖多边形 + 支流 e0/e1 边宽 + 护城河），
  // 屋顶/宗地改为沿边采样 + 内部网格采样（带 1.2px 余量），端点/中点抽查漏掉的边角不再漏。
  const lakeRecs = (city.waterMorph.lakes || []);
  const lakePolysPx = lakeRecs.map((l) => l.poly);
  const lakeBeltsPx = lakeRecs.filter((l) => l.belt).map((l) => l.belt);
  const lakeBoxesPx = lakePolysPx.map((poly) => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of poly) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    return { x0, y0, x1, y1 };
  });
  // 空间网格索引（24px 格）：naive 逐段扫描会让湿地判定吃掉几秒；索引进点命中后只测同格几段。
  const makeSegGrid = (segs, cell, extra) => {
    const g = new Map();
    segs.forEach((sg, i) => {
      const h = sg.half + extra;
      const gx0 = Math.floor((Math.min(sg.a[0], sg.b[0]) - h) / cell), gx1 = Math.floor((Math.max(sg.a[0], sg.b[0]) + h) / cell);
      const gy0 = Math.floor((Math.min(sg.a[1], sg.b[1]) - h) / cell), gy1 = Math.floor((Math.max(sg.a[1], sg.b[1]) + h) / cell);
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        const k = gx * 100003 + gy; let arr = g.get(k); if (!arr) g.set(k, (arr = [])); arr.push(i);
      }
    });
    return { g, cell, segs };
  };
  const gridHit = (gr, x, y, pad) => {
    const arr = gr.g.get(Math.floor(x / gr.cell) * 100003 + Math.floor(y / gr.cell));
    if (!arr) return false;
    for (const i of arr) {
      const sg = gr.segs[i];
      if (segDist([x, y], sg.a, sg.b).d < sg.half + pad) return true;
    }
    return false;
  };
  const wMoatSegs = [];
  {
    // 只有水壕算水面（土城干壕 / 开城无壕不算）
    const hw = ((city.wall && city.wall.moatKind === 'water' ? city.wall.moatW : 0) || 0) / 2;
    if (hw > 0) for (const run of ((city.wall && city.wall.moat) || [])) {
      for (let i = 0; i + 1 < run.length; i++) wMoatSegs.push({ a: run[i], b: run[i + 1], half: hw });
    }
  }
  const wMoatGrid = wMoatSegs.length ? makeSegGrid(wMoatSegs, 24, 8) : null;
  // 支流精确宽度（与对拍水掩膜 / 渲染岸线同口径：e0=2.2 → e1=7.5 px，逐段 k=i/n）
  const wTribSegs = [];
  for (const line of tribSmooth()) {
    const n = line.length - 1;
    for (let i = 0; i < n; i++) wTribSegs.push({ a: line[i], b: line[i + 1], half: (2.2 + 5.3 * (i / n)) / 2 });
  }
  const wTribGrid = wTribSegs.length ? makeSegGrid(wTribSegs, 24, 8) : null;
  // 主江采样点索引（按河宽+余量挂格，避免每次 nearRiver 扫 261 点）
  const wRiverPts = [];
  for (let i = 0; i < RIVER_SAMPLES.length; i++) wRiverPts.push({ p: RIVER_SAMPLES[i], half: riverWidth(i) / 2 });
  const wRiverGrid = makeSegGrid(wRiverPts.map((q) => ({ a: q.p, b: q.p, half: q.half })), 32, 8);
  const riverHit = (x, y, pad) => {
    const arr = wRiverGrid.g.get(Math.floor(x / 32) * 100003 + Math.floor(y / 32));
    if (!arr) return false;
    for (const i of arr) {
      const q = wRiverPts[i];
      if (Math.hypot(q.p[0] - x, q.p[1] - y) < q.half + pad) return true;
    }
    return false;
  };
  const isWetPx = (x, y) => {
    const nr = nearRiver(x, y);
    if (nr.d < nr.half) return true;
    if (inLakePx(x, y)) return true;
    if (inTribPx(x, y)) return true;
    for (const lp of lakePolysPx) if (pointInPoly(lp, x, y)) return true;
    for (const belt of lakeBeltsPx) if (pointInPoly(belt, x, y)) return true;
    return false;
  };
  /** 渲染水面判定（pad=余量，px）：主江 / 湖多边形 / 支流 e 边宽 / 护城河；不含湖岸绿带 */
  const wetPad = (x, y, pad) => {
    if (riverHit(x, y, pad)) return true;
    for (let li = 0; li < lakePolysPx.length; li++) {
      const bx = lakeBoxesPx[li];
      if (x < bx.x0 - pad || x > bx.x1 + pad || y < bx.y0 - pad || y > bx.y1 + pad) continue;
      const lp = lakePolysPx[li];
      if (pointInPoly(lp, x, y)) return true;
      if (pad > 0) {
        for (let i = 0; i < lp.length; i++) {
          if (segDist([x, y], lp[i], lp[(i + 1) % lp.length]).d < pad) return true;
        }
      }
    }
    if (wMoatGrid && gridHit(wMoatGrid, x, y, pad)) return true;
    if (wTribGrid && gridHit(wTribGrid, x, y, pad)) return true;
    return false;
  };
  /** 屋顶/宗地避水（1.2px 余量）：顶点 + 沿边每 1.5px + 内部 1.5px 网格，任一点落入水面 → 不出 */
  const wetPoly = (poly) => {
    if (!poly || poly.length < 3) return true;
    const PAD = 1.2;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of poly) {
      if (wetPad(p[0], p[1], PAD)) return true;
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    }
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(L / 1.5));
      for (let k = 1; k < n; k++) {
        const t = k / n;
        if (wetPad(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, PAD)) return true;
      }
    }
    const step = 1.5;
    for (let x = x0 + step * 0.5; x < x1; x += step) {
      for (let y = y0 + step * 0.5; y < y1; y += step) {
        if (pointInPoly(poly, x, y) && wetPad(x, y, PAD)) return true;
      }
    }
    return false;
  };

  // 道路：lane / main / arterial / river（滨河路）/ highway / outer（郊野路）
  // 先出道路（在切宗地之前）：街区/宗地必须先让开路面，房子才不会被路裁成碎多边形。
  // 输出框 = 原型 px 方窗 [CITY±HALF]；越框的路段裁到框边（文档坐标严格落在 ±extent 内）
  const box = [CX - PROTO.HALF, CY - PROTO.HALF, CX + PROTO.HALF, CY + PROTO.HALF];
  const roads = [];
  const roadRunsPx = [];
  const emitRoads = (grade, lines) => {
    for (const run of lines) {
      for (const piece of clipPolylineToBox(run, box)) {
        if (piece.length >= 2) {
          const a = piece[0], b = piece[piece.length - 1], m = piece[piece.length >> 1];
          const id = stableId(grade, [a[0], a[1], b[0], b[1], m[0], m[1]]);
          roads.push({ id, grade, pts: TP(piece) });
          roadRunsPx.push({ grade, pts: piece });
        }
      }
    }
  };
  const minorRuns = city.groups.find((g) => g.cls === 'minor').runs;
  const majorRuns = city.groups.find((g) => g.cls === 'major').runs;
  const trunkRuns = city.groups.find((g) => g.cls === 'trunk').runs;
  const trunkHit = (run) => {
    for (let s = 0; s < 3; s++) {
      const p = run[Math.min(run.length - 1, Math.floor((run.length - 1) * ((s + 0.5) / 3)))];
      for (const tr of trunkRuns) {
        for (let i = 0; i + 1 < tr.length; i++) if (segDist(p, tr[i], tr[i + 1]).d < 2.5) return true;
      }
    }
    return false;
  };
  emitRoads('lane', minorRuns);
  emitRoads('main', majorRuns.filter((r) => !trunkHit(r)));
  emitRoads('arterial', trunkRuns);
  emitRoads('river', city.riverside);
  emitRoads('highway', city.highways.map((h) => h.pts));
  emitRoads('outer', city.country.lanes);
  // 房屋避让路廊（原型 px；半宽 = (w+2.5)/2）：除路面+净空外，main/arterial 还要算上两侧人行道带
  // band=max(0.9, 路宽*0.55)：main 半宽 3.8（路面2.0+带1.54+余量）、arterial 半宽 5.35（2.9+2.2+余量），
  // 否则 drawRoads 的人行道带（后画）会盖掉贴路房子一条边（实测 189 栋被子行道压边）。
  const ROAD_W_PX = { arterial: 8.2, main: 5.1, lane: 1.15, river: 3.2, outer: 2.7, highway: 5.3 };
  const corridorPx = buildRoofCorridor(
    roadRunsPx,
    Object.fromEntries(Object.entries(ROAD_W_PX).map(([g, w]) => [g, { w }])),
    24,
    2.5,
  );

  // 街区 + 宗地（原型 drawBlocks 口径：tone/court/gap/estate 与原型逐项一致）
  const blocks = [], parcels = [];
  const roofAudit = [];
  const roofBoxesPx = [];
  const pushRoofBox = (poly) => {
    if (!poly || poly.length < 3) return;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of poly) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    roofBoxesPx.push([x0, y0, x1, y1]);
  };
  // ═══ 街区 = 路网围合面（2026-12-26 架构重做）════════════════════════════════════
  // 先有路网（含城墙闭合圈）→ 平面图/半边遍历取面 = 不规则街区；街区天然由路围合、互不相交；
  // 建筑只在街区内按街区朝向网格摆放，离路廊/墙/地标/水面留空 → 不压路、不切、不歪、不互压。
  const faces = buildRoadFacesPx(city.groups, city.wall && city.wall.loop ? city.wall.loop : null, [RIVER_SAMPLES]);
  // 街区用地性质（2026-12-26 重做）：不再借旧 Voronoi 单元，直接按“面质心”所在片区性格 + 到江/湖/城墙距离 + 噪声定性
  const dgridCity = city.dgrid || null;
  const districtIds = (city.districts || []).map((d) => stableId('d', [d.x, d.y]));
  const palPx = city.palace || null;
  const inPalacePx = (x, y) => {
    if (!palPx || !palPx.w) return false;
    const ux = Math.cos(palPx.ang), uy = Math.sin(palPx.ang);
    const nx = -uy * palPx.side, ny = ux * palPx.side;
    const lat = (x - palPx.cx) * ux + (y - palPx.cy) * uy;
    const lon = (x - palPx.cx) * nx + (y - palPx.cy) * ny;
    return Math.abs(lat) <= palPx.w / 2 && Math.abs(lon) <= palPx.d / 2;
  };
  const nearLakeBlockPx = (x, y, pad) => {
    for (const l of LAKES) if (Math.hypot(x - l.x, (y - l.y) / 0.8) < l.r + pad) return true;
    return false;
  };
  // 街区内水面占比（采样）：沿江/湖的带状大块（质心不在河上、躲过了 riverEdge 判定）会变成
  // “又长又空的可建街区”——判成滨水绿带（park），不再按可建街区硬排行（2026-12-29）。
  const wetShareOf = (poly) => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const q of poly) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
    const st = Math.max(4, Math.max(x1 - x0, y1 - y0) / 18);
    let n = 0, w = 0;
    for (let x = x0 + st * 0.5; x < x1; x += st) for (let y = y0 + st * 0.5; y < y1; y += st) {
      if (!pointInPoly(poly, x, y)) continue;
      n++;
      if (wetPad(x, y, 0)) w++;
    }
    return n ? w / n : 0;
  };
  const lmPolysPx = ((city.landmarks && city.landmarks.items) || []).filter((it) => Array.isArray(it.poly) && it.poly.length >= 3);
  const wallLoopPx = city.wall && city.wall.loop && city.wall.loop.length > 3 ? city.wall.loop : null;
  const wallClr = wallLoopPx ? (city.wall.thick || 4) * 0.5 + 1.4 : 0;
  const polySamples = (poly) => {
    const out = [];
    let cx = 0, cy = 0;
    for (const p of poly) { cx += p[0] / poly.length; cy += p[1] / poly.length; }
    out.push([cx, cy]);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      out.push(a);
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(L / 3.5));
      for (let k = 1; k < n; k++) out.push([a[0] + (b[0] - a[0]) * (k / n), a[1] + (b[1] - a[1]) * (k / n)]);
    }
    return out;
  };
  const rectSamples = (rect) => {
    let cx = 0, cy = 0;
    for (const p of rect) { cx += p[0] / rect.length; cy += p[1] / rect.length; }
    const out = [[cx, cy], ...rect];
    for (let i = 0; i < rect.length; i++) {
      const a = rect[i], b = rect[(i + 1) % rect.length];
      out.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    }
    return out;
  };
  const clearOfWall = (poly) => {
    if (!wallLoopPx) return true;
    for (const p of rectSamples(poly)) if (loopDistTo(p, wallLoopPx) < wallClr) return false;
    return true;
  };
  const hitsLm = (poly) => {
    if (!lmPolysPx.length) return false;
    const pts = rectSamples(poly);
    let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
    for (const q of poly) { bx0 = Math.min(bx0, q[0]); by0 = Math.min(by0, q[1]); bx1 = Math.max(bx1, q[0]); by1 = Math.max(by1, q[1]); }
    for (const lm of lmPolysPx) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const q of lm.poly) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
      if (bx1 < x0 || bx0 > x1 || by1 < y0 || by0 > y1) continue;
      if (pts.some((p) => pointInPoly(lm.poly, p[0], p[1]))) return true;
    }
    return false;
  };
  const expandRect = (rect, m) => {
    let cx = 0, cy = 0;
    for (const p of rect) { cx += p[0] / rect.length; cy += p[1] / rect.length; }
    const n = rect.length, out = [];
    const outNormal = (a, b) => {
      const ex = b[0] - a[0], ey = b[1] - a[1], L = Math.hypot(ex, ey) || 1;
      let nx = -ey / L, ny = ex / L;
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if ((cx - mx) * nx + (cy - my) * ny > 0) { nx = -nx; ny = -ny; }
      return [nx, ny];
    };
    for (let i = 0; i < n; i++) {
      const p = rect[i], prev = rect[(i - 1 + n) % n], next = rect[(i + 1) % n];
      const n1 = outNormal(prev, p), n2 = outNormal(p, next);
      out.push([p[0] + (n1[0] + n2[0]) * m, p[1] + (n1[1] + n2[1]) * m]);
    }
    return out;
  };
  // 街区级预判（2026-12-29 性能）：离水/离墙远的街区不必逐个屋基做 wetPoly / clearOfWall（它们占宗地循环一半以上）。
  // 注意不能用 wetPad(cx,cy, fr+pad) 这种大 pad 调格子索引（格子只按 half+8 挂段，pad 大了会漏判 → 水压房）。
  // 2026-12-29 再优化：每个水体段先做包围盒快筛 + 用平方距离（不再每次 segDist 建数组/开方）——距水判定原 8ms/次生成
  const segD2 = (x, y, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    let tt = L2 > 1e-12 ? ((x - a[0]) * dx + (y - a[1]) * dy) / L2 : 0;
    tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
    const ex = x - (a[0] + dx * tt), ey = y - (a[1] + dy * tt);
    return ex * ex + ey * ey;
  };
  const waterSegBB = (segs) => segs.map((sg) => {
    const x0 = Math.min(sg.a[0], sg.b[0]), x1 = Math.max(sg.a[0], sg.b[0]);
    const y0 = Math.min(sg.a[1], sg.b[1]), y1 = Math.max(sg.a[1], sg.b[1]);
    return { a: sg.a, b: sg.b, h: sg.half, x0, y0, x1, y1 };
  });
  const riverBB = [];
  for (let i = 0; i + 1 < RIVER_SAMPLES.length; i++) {
    const a = RIVER_SAMPLES[i], b = RIVER_SAMPLES[i + 1];
    riverBB.push({ a, b, h: Math.max(riverWidth(i), riverWidth(i + 1)) / 2, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
  }
  const lakeBB = lakePolysPx.map((lp) => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const q of lp) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
    return { lp, x0, y0, x1, y1 };
  });
  const tribBB = waterSegBB(wTribSegs);
  const moatBB = waterSegBB(wMoatSegs);
  const nearWaterBlock = (x, y, pad) => {
    const pad2 = pad * pad;
    for (let i = 0; i < riverBB.length; i++) {
      const s = riverBB[i], hw = s.h + pad;
      if (x < s.x0 - hw || x > s.x1 + hw || y < s.y0 - hw || y > s.y1 + hw) continue;
      if (segD2(x, y, s.a, s.b) < hw * hw) return true;
    }
    for (let li = 0; li < lakeBB.length; li++) {
      const b = lakeBB[li];
      if (x < b.x0 - pad || x > b.x1 + pad || y < b.y0 - pad || y > b.y1 + pad) continue;
      const lp = b.lp;
      if (pointInPoly(lp, x, y)) return true;
      for (let i = 0; i < lp.length; i++) if (segD2(x, y, lp[i], lp[(i + 1) % lp.length]) < pad2) return true;
    }
    for (let i = 0; i < tribBB.length; i++) {
      const s = tribBB[i], hw = s.h + pad;
      if (x < s.x0 - hw || x > s.x1 + hw || y < s.y0 - hw || y > s.y1 + hw) continue;
      if (segD2(x, y, s.a, s.b) < hw * hw) return true;
    }
    for (let i = 0; i < moatBB.length; i++) {
      const s = moatBB[i], hw = s.h + pad;
      if (x < s.x0 - hw || x > s.x1 + hw || y < s.y0 - hw || y > s.y1 + hw) continue;
      if (segD2(x, y, s.a, s.b) < hw * hw) return true;
    }
    return false;
  };
  let faceGeo = { wet: true, wall: true };
  const faceAllowsRoof = (face, rect) => {
    if (!rect || rect.length < 3 || polyArea(rect) < 8) return false;
    if (corridorOverlap(rect, corridorPx) > 0.02) return false;
    // 外扩 1px 仍全在街区内 → 反推宗地（屋顶四边 +gap≤0.9px）也不会越出街区
    if (!sampleInPoly(face.poly, rectSamples(expandRect(rect, 1.0)))) return false;
    if (faceGeo.wall && !clearOfWall(rect)) return false;
    if (hitsLm(rect)) return false;
    if (faceGeo.wet && wetPoly(rect)) return false;
    return true;
  };
  function sampleInPoly(poly, pts) { for (const p of pts) if (!pointInPoly(poly, p[0], p[1])) return false; return true; }

  // 建筑形态按片区性格分化（2026-12-26）：商市临街窄开间深铺、居住院落留空、官署寺观疏朗大屋、仓储大作坊、园圃最疏
  const BUILD_USE = {
    market: { rowMin: 5.2, rowMax: 6.4, lotMin: 4.6, lotMax: 6.0, fill: 0.97, gap: 0.2, hole: 0.015, courtP: 0.04, suMin: 0.94, suRnd: 0.06, svMin: 0.84, svRnd: 0.14, bigP: 0.0 },
    res: { rowMin: 7.4, rowMax: 9.4, lotMin: 6.6, lotMax: 9.8, fill: 0.97, gap: 0.35, hole: 0.02, courtP: 0.07, suMin: 0.88, suRnd: 0.10, svMin: 0.76, svRnd: 0.18, bigP: 0.07 },
    civic: { rowMin: 10.0, rowMax: 13.5, lotMin: 8.0, lotMax: 12.0, fill: 0.82, gap: 1.1, hole: 0.11, courtP: 0.03, suMin: 0.76, suRnd: 0.18, svMin: 0.62, svRnd: 0.20, bigP: 0.16 },
    craft: { rowMin: 8.4, rowMax: 11.0, lotMin: 6.6, lotMax: 9.8, fill: 0.93, gap: 0.7, hole: 0.06, courtP: 0.02, suMin: 0.86, suRnd: 0.10, svMin: 0.74, svRnd: 0.16, bigP: 0.06 },
    garden: { rowMin: 8.6, rowMax: 11.6, lotMin: 6.8, lotMax: 9.8, fill: 0.87, gap: 1.2, hole: 0.09, courtP: 0.06, suMin: 0.78, suRnd: 0.16, svMin: 0.64, svRnd: 0.18, bigP: 0.05 },
  };
  faces.forEach((face, fi) => {
    const cx = face.cx, cy = face.cy;
    {
      let fr = 0;
      for (const q of face.poly) { const dd = Math.hypot(q[0] - cx, q[1] - cy); if (dd > fr) fr = dd; }
      faceGeo = {
        wet: nearWaterBlock(cx, cy, fr + 2.5),
        wall: !!wallLoopPx && loopDistTo([cx, cy], wallLoopPx) < fr + wallClr + 2,
      };
    }
    const d = dgridCity ? dgridCity.at(cx, cy) : null;
    const use = d ? d.use : 'res';
    const ring = ringNorm(cx, cy);
    const nr = nearRiver(cx, cy);
    const riverEdge = nr.d - nr.half;
    const inWall = !wallLoopPx || pointInPoly(wallLoopPx, cx, cy);
    const dw = wallLoopPx ? loopDistTo([cx, cy], wallLoopPx) : 999;
    const wi = ((Math.round(cx * 3) * 73856093) ^ (Math.round(cy * 5) * 19349663)) >>> 0;
    const h9 = ihash(Math.round(cx * 2), Math.round(cy * 2), 1901);
    const h10 = ihash(Math.round(cx), Math.round(cy), 1902);
    // 用地定性：片区性格打底 + 临江/临湖/贴墙绿化 + 小块碎面留绿
    let blkCover = 'built';
    if (!inWall) blkCover = h9 < 0.55 ? 'green' : 'orchard';
    else if (nearLakeBlockPx(cx, cy, 16)) blkCover = 'park';
    else if (riverEdge < 10 + 7 * h10) blkCover = h9 < 0.58 ? 'park' : 'orchard';
    else if (dw < 9) blkCover = h9 < 0.5 ? 'park' : 'orchard';
    else if (face.area < 150) blkCover = 'green';
    else if (use === 'garden') blkCover = h9 < 0.07 ? 'park' : h9 < 0.22 ? 'orchard' : 'built';
    else if (use === 'civic') blkCover = h9 < 0.03 ? 'park' : h9 < 0.12 ? 'orchard' : 'built';
    else if (use === 'craft') blkCover = h9 < 0.02 ? 'park' : h9 < 0.08 ? 'orchard' : 'built';
    else if (use === 'market') blkCover = h9 < 0.015 ? 'park' : 'built';
    else if (ring > 0.68) blkCover = h9 < 0.03 ? 'park' : h9 < 0.12 ? 'orchard' : 'built';
    else blkCover = h9 < 0.025 ? 'park' : 'built';
    // 沿江带状大块（水面占 1/4 以上）→ 滨水绿带；不再按可建街区处理（否则只剩稀疏孤儿房 + 大片空白）
    if (blkCover === 'built' && face.area > 1500 && faceGeo.wet && wetShareOf(face.poly) > 0.24) blkCover = 'park';
    const dens = clamp((0.42 + 0.58 * clamp(1 - ring * 0.72, 0, 1)) * (0.72 + 0.30 * (d ? d.dens : 0.8)) * (0.80 + 0.40 * h10), 0.18, 1);
    const polyDoc = TP(face.poly);
    const blk = {
      id: stableId('ward', [cx, cy]), poly: polyDoc, center: T([cx, cy]), area: polyArea(polyDoc),
      cover: blkCover, tone: wi % 4, dens, use, districtId: d ? (city.districtIds && city.districtIds[d.i]) || `d-${d.i}` : null,
    };
    if (blkCover === 'built' && inPalacePx(cx, cy)) {
      blk.palace = true;
    } else if (blkCover === 'built') {
      // 真实城市的大院（衙署/寺观/宗族大宅/仓场/园主宅）：按片区性格给概率——官署园地多、商市少
      const estateRate = { market: 0.09, res: 0.40, civic: 0.74, craft: 0.48, garden: 0.36 }[use] ?? 0.36;
      if (face.area > 200 && ihash(Math.round(cx) * 7, Math.round(cy) * 5, 1161) < estateRate) {
        // 整片形态（大院）到入住人口一次建成；还没到点 → 空园地（vacant）
        if (pop < birthOf(ring, ihash(Math.round(cx) * 7 + 1, Math.round(cy) * 5 + 3, 1172))) blk.vacant = true;
        let ep = null;
        if (!blk.vacant) for (let inset = 2.6; inset <= 13.4; inset += 1.2) {
          if (!estateFitsPx(face.poly, inset, face.poly)) break;
          const cand = estatePlanPx(face.poly, inset, face.poly);
          // 不规则街区里不要求整组大屋全落进面内：留能落进去的（≥1 座且达到 1/3 即可成院）
          const okR = cand.roofs.filter((r) => faceAllowsRoof(face, r));
          if (okR.length >= Math.max(1, Math.ceil(cand.roofs.length * 0.34))) { ep = { ...cand, roofs: okR }; break; }
        }
        if (ep) {
          const estRoofsPx = ep.roofs;
          if (estRoofsPx.length) {
            blk.estate = true;
            for (const r of estRoofsPx) pushRoofBox(r);
            blk.estatePlan = {
              yardFill: ep.yardFill,
              yard: TP(ep.yard),
              roofs: estRoofsPx.map(TP),
              trees: ep.trees.filter(([x, y]) => !isWetPx(x, y) && pointInPoly(face.poly, x, y) && clearOfWall([[x - 0.01, y - 0.01], [x + 0.01, y - 0.01], [x + 0.01, y + 0.01], [x - 0.01, y + 0.01]])).map(([x, y, r]) => [T([x, y])[0], T([x, y])[1], r * S]),
            };
            for (let ri = 0; ri < estRoofsPx.length; ri++) roofAudit.push({ kind: 'estate', blk, idx: ri, poly: estRoofsPx[ri], dropped: false });
          }
        }
      }
    }
    blocks.push(blk);
    if (blkCover !== 'built' || blk.estate || blk.palace || blk.vacant) return;
    // 普通建筑：沿街区主朝向做“扫描行”（每行按街区多边形求交得可建区间，再按面宽切地块）；
    // 行长/面宽/疏密/留空/摆向由片区性格（BUILD_USE）+ 街区密度决定，不再是全城同一种排法。
    const o0 = cellOBB(face.poly, 0, face.poly);
    const rot90 = ihash(fi * 5 + 3, 23, 1190) < 0.24;
    const o = rot90
      ? { ux: o0.nx, uy: o0.ny, nx: -o0.ux, ny: -o0.uy, u0: o0.v0, u1: o0.v1, v0: -o0.u1, v1: -o0.u0 }
      : o0;
    const gapPx = dens > 0.62 ? 0.7 : dens > 0.32 ? 0.8 : 0.9;
    const P = BUILD_USE[use] || BUILD_USE.res;
    let rowH = P.rowMax - (P.rowMax - P.rowMin) * dens;
    let lotWBase = P.lotMax - (P.lotMax - P.lotMin) * dens;
    // 街区形态（2026-12-26）：dense 连排密铺 / court 围院（街区内芯留院，四周一圈房） / sparse 疏落大院
    // ——同一个片区里也有三种肌理，不再全城一种等距阵列
    const spanU = o.u1 - o.u0, spanV = o.v1 - o.v0;
    const smallBlk = face.area < 560 || Math.min(spanU, spanV) < rowH * 2.7;   // 小街区/窄楔形：不搞围院疏落，排满
    // 小街区/窄块按可用宽度等比收小行高与面宽（不再“大屋放不下 → 整块变空/变公园”）
    if (smallBlk) {
      const kFit = clamp(Math.min(spanU / (lotWBase * 2.4), spanV / (rowH * 2.4)), 0.52, 1);
      rowH *= kFit; lotWBase *= kFit;
    }
    const styleRoll = ihash(fi * 7 + 1, 41, 1193);
    let bStyle = 'dense';
    if (use === 'market') bStyle = styleRoll < 0.80 ? 'dense' : 'court';
    else if (use === 'res') bStyle = styleRoll < 0.46 ? 'dense' : styleRoll < 0.84 ? 'court' : 'sparse';
    else if (use === 'craft') bStyle = styleRoll < 0.34 ? 'dense' : styleRoll < 0.66 ? 'court' : 'sparse';
    else if (use === 'civic') bStyle = styleRoll < 0.40 ? 'court' : 'sparse';
    else bStyle = styleRoll < 0.34 ? 'court' : 'sparse';
    if (smallBlk) bStyle = 'dense';
    // 围院：内院尺寸按“外圈放得下一排房”反推（不能拍脑袋按 20% 缩，否则小街区外圈薄得放不下房 → 空块）；
    // 放不下整圈就直接改连排，不再产出“空大块 + 一两座孤儿房”
    let yard = null;
    if (bStyle === 'court') {
      const needU = lotWBase * 0.95 + 3.2, needV = rowH + 3.2;
      if (spanU > needU * 2 + 3 && spanV > needV * 2 + 3) {
        // 2026-12-29 观感：内院按“外圈两排房 + 院子”反推，并给院子封顶——大街区不再只围一圈房留出巨大空芯，
        // 中心只留一个规整小院（最多约两排进深 + 9px），其余照常排屋；小街区仍按比例缩。
        const yardU = Math.min(spanU * 0.50, needU * 2 + 6), yardV = Math.min(spanV * 0.50, needV * 2 + 6);
        const midU = (o.u0 + o.u1) / 2, midV = (o.v0 + o.v1) / 2;
        yard = { u0: midU - yardU / 2, u1: midU + yardU / 2, v0: midV - yardV / 2, v1: midV + yardV / 2 };
      } else bStyle = 'dense';
    }
    blk.style = bStyle;
    const gapS = P.gap * (bStyle === 'dense' ? 0.6 : bStyle === 'sparse' ? 1.35 : 1);
    const fillS = smallBlk ? 1 : clamp(P.fill + (bStyle === 'dense' ? 0.05 : bStyle === 'sparse' ? -0.05 : 0), 0.2, 0.985);
    const holeS = smallBlk ? 0 : P.hole * (bStyle === 'dense' ? 0.55 : bStyle === 'sparse' ? 1.25 : 1);
    const Puv = (u, v) => [u * o.ux + v * o.nx, u * o.uy + v * o.ny];
    const polyUV = face.poly.map((p) => [p[0] * o.ux + p[1] * o.uy, p[0] * o.nx + p[1] * o.ny]);
    // 2026-12-30 观感：围院内院存一条院地多边形（渲染铺浅绿院地 + 树干/井台落在里面；外圈仍是屋）
    if (yard) blk.yardPoly = [Puv(yard.u0, yard.v0), Puv(yard.u1, yard.v0), Puv(yard.u1, yard.v1), Puv(yard.u0, yard.v1)].map(TP);
    const holes = [];
    let seq = 0, rowIdx = 0;
    const pStart = parcels.length, rStart = roofAudit.length;
    // 街区边界就是道路中心线：行/列都按“这段边界实际路廊半宽 + 1px 外扩余量”让开（巷 1.83 / 主街 3.8 / 主干 5.35），
    // 再叠加 0.35~0.85px 随机退让 → 街沿不笔直、贴主街/主干也不白丢整排
    const corrHalfAt = (p) => {
      const segs = corridorPx.segs;
      if (!segs.length) return 0;
      const C = corridorPx.cell || 24;
      const gx = Math.floor(p[0] / C), gy = Math.floor(p[1] / C);
      let m = 0;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const i of corridorPx.grid.get((gx + dx) * 100003 + (gy + dy)) || []) {
          const sg = segs[i];
          const dd = sg.half - segDist(p, sg.a, sg.b).d;
          if (dd > m) m = dd;
        }
      }
      return m;
    };
    const cV0 = Math.max(1.86, corrHalfAt(Puv((o.u0 + o.u1) * 0.5, o.v0 + 0.6))) + 1.05;
    const cV1 = Math.max(1.86, corrHalfAt(Puv((o.u0 + o.u1) * 0.5, o.v1 - 0.6))) + 1.05;
    let v = o.v0 + cV0 + rowH * 0.32;
    const vEnd = o.v1 - cV1 - rowH * 0.42;
    while (v <= vEnd) {
      const rowHj = rowH * (0.85 + 0.30 * ihash(fi * 29 + rowIdx, 33, 1195));    // 行距抖动 → 不像等距阵列
      const lwB = lotWBase * (0.86 + 0.26 * ihash(fi * 17 + rowIdx, 51, 1194));   // 每行面宽基准略变
      const xs = [];
      for (let i = 0; i < polyUV.length; i++) {
        const a = polyUV[i], b = polyUV[(i + 1) % polyUV.length];
        if ((a[1] > v) !== (b[1] > v)) xs.push(a[0] + (b[0] - a[0]) * ((v - a[1]) / (b[1] - a[1])));
      }
      xs.sort((a, b) => a - b);
      const edgeI = 0.25 + 0.4 * ihash(fi * 13 + rowIdx, 9, 1191);
      for (let ii = 0; ii + 1 < xs.length; ii += 2) {
        const a = xs[ii] + Math.max(edgeI, corrHalfAt(Puv(xs[ii] + 0.5, v)) + 0.92);
        const b = xs[ii + 1] - Math.max(edgeI, corrHalfAt(Puv(xs[ii + 1] - 0.5, v)) + 0.92);
        if (b - a < 2.6) continue;
        let u = a + ihash(fi * 31 + rowIdx, 7, 1185) * lwB * 0.22;
        while (u < b) {
          let lotW = lwB * (0.70 + 0.66 * ihash(Math.round(u * 3) + fi * 7, Math.round(v * 3), 1186));
          if (u + lotW > b) lotW = b - u;   // 行尾地块收窄塞满，不留整段空边
          if (lotW < 2.9) break;
          const cu = u + lotW * 0.5;
          u += lotW + gapS;
          if (yard && cu > yard.u0 && cu < yard.u1 && v > yard.v0 && v < yard.v1) continue;   // 围院内芯留院
          const hg = ihash(Math.round(cu * 3) + fi * 11, Math.round(v * 3) + 5, 1187);
          if (hg < holeS * 1.5) { holes.push([cu, v]); u += lwB * (0.6 + hg * 3.2); continue; }   // 院内空地/菜畦/巷口缺口（记位置，稍后可能补一棵树）
          const h1 = ihash(Math.round(cu * 2) + fi * 13, Math.round(v * 2), 1181);
          if (h1 > fillS) continue;
          const h2 = ihash(Math.round(cu * 2) + fi * 17, Math.round(v * 3), 1183);
          const h3 = ihash(Math.round(cu * 3), Math.round(v * 2) + fi * 19, 1184);
          const suCap = Math.max(1.8, lotW + gapS - 0.25);
          let su = Math.min(suCap, lotW * (P.suMin + P.suRnd * h2));
          let sv = Math.max(2.2, rowHj * (P.svMin + P.svRnd * h3));
          if (h3 < P.bigP) { su = Math.min(suCap, lotW * 0.9); sv = rowHj * 0.82; }   // 偶发大屋/厅堂
          let hu = su / 2, hv = sv / 2;
          let ok = false;
          // 贴边/斜边地块：逐级内收再试（1 → 0.8 → 0.64 → 0.52），别整块丢成空白
          for (const sc of [1, 0.8, 0.64, 0.52]) {
            const hu2 = hu * sc, hv2 = hv * sc;
            const r2 = [Puv(cu - hu2, v - hv2), Puv(cu + hu2, v - hv2), Puv(cu + hu2, v + hv2), Puv(cu - hu2, v + hv2)];
            if (faceAllowsRoof(face, r2)) { hu = hu2; hv = hv2; ok = true; break; }
          }
          if (!ok) continue;
          const lu = hu + gapPx, lv = hv + gapPx;
          const lotPx = [Puv(cu - lu, v - lv), Puv(cu + lu, v - lv), Puv(cu + lu, v + lv), Puv(cu - lu, v + lv)];
          const roof0 = lotRoofRect(lotPx, gapPx);
          if (!roof0 || corridorOverlap(roof0, corridorPx) > 0.02 || !sampleInPoly(face.poly, rectSamples(roof0)) || (faceGeo.wet && wetPoly(roof0))) continue;
          pushRoofBox(lotRoofRect(lotPx, 1.0));
          const cw = Puv(cu, v);
          const item = {
            id: stableId('p', [cw[0], cw[1]]), blockId: blk.id, poly: TP(lotPx),
            tone: (ihash(Math.round(cu * 2), Math.round(v * 2), 1152) * 3) | 0,
          };
          if (h1 < P.courtP) { item.court = true; item.courtGreen = ihash(Math.round(cu * 3), Math.round(v * 3), 1151) < 0.42; }
          parcels.push(item);
          roofAudit.push({ kind: 'lot', item, lotPx, gapPx, poly: roof0, dropped: false });
        }
      }
      v += rowHj;
      rowIdx++;
    }
    // 人口生长（P13 移植）：按“沿街连片序号”算每户入住人口；没到点的户先不出现（已建位置永不动）
    const lotsN = parcels.length - pStart;
    if (lotsN > 0) {
      for (let k = 0; k < lotsN; k++) {
        const t = lotsN > 1 ? k / (lotsN - 1) : 0.5;
        const birth = birthOf(ring, 0.85 * t + 0.15 * ihash(k + 1, Math.round(cx) * 7 + Math.round(cy) * 13, 1171));
        parcels[pStart + k].birth = Math.round(birth * 1000) / 1000;
        roofAudit[rStart + k].birth = birth;
      }
      if (pop < 1) {
        for (let k = lotsN - 1; k >= 0; k--) {
          if (pop < roofAudit[rStart + k].birth) {
            parcels.splice(pStart + k, 1);
            roofAudit.splice(rStart + k, 1);
          }
        }
      }
      const builtN = parcels.length - pStart;
      if (builtN === 0) blk.vacant = true;           // 一户都还没入住 → 空园地
      else if (builtN < lotsN) blk.grow = 'partial';  // 部分建成（沿街连片推进的前沿）
    }
    // 2026-12-30 观感：“院里有树、有空地”——围院内院铺草地后放 1~3 棵树（约一半的院再加一口井），
    // 排屋留空（hole/gap）处偶发补 1~2 棵树；都要求不压屋顶盒 / 不压路廊 / 不落水 / 在街区内。
    {
      const trees = [];
      const freeSpot = (x, y, r) => {
        if (!pointInPoly(face.poly, x, y)) return false;
        if (faceGeo.wet && isWetPx(x, y)) return false;
        if (faceGeo.wall && !clearOfWall([[x - 0.01, y - 0.01], [x + 0.01, y - 0.01], [x + 0.01, y + 0.01], [x - 0.01, y + 0.01]])) return false;
        // 多留 0.35px：屋顶盒按 gap=1.0 内缩、实际屋顶 gap 0.7~0.9，别让树冠擦到屋角
        const x0 = x - r - 0.35, x1 = x + r + 0.35, y0 = y - r - 0.35, y1 = y + r + 0.35;
        for (let i = 0; i < roofBoxesPx.length; i++) {
          const bx = roofBoxesPx[i];
          if (x1 >= bx[0] && x0 <= bx[2] && y1 >= bx[1] && y0 <= bx[3]) return false;
        }
        if (corridorOverlap([[x - 0.8, y - 0.8], [x + 0.8, y - 0.8], [x + 0.8, y + 0.8], [x - 0.8, y + 0.8]], corridorPx) > 0.02) return false;
        return true;
      };
      const addTree = (x, y, r) => {
        if (!freeSpot(x, y, r)) return false;
        if (trees.some((t) => Math.hypot(t[0] - x, t[1] - y) < 3.4)) return false;
        trees.push([x, y, r]);
        return true;
      };
      let well = null;
      if (yard) {
        const yw = yard.u1 - yard.u0, yh = yard.v1 - yard.v0;
        const yArea = yw * yh;
        const cu = (yard.u0 + yard.u1) / 2, cv = (yard.v0 + yard.v1) / 2;
        if (yArea > 24 && ihash(Math.round(cx * 3) + 1, Math.round(cy * 3) + 4, 1177) < 0.50) {
          const jx = (ihash(Math.round(cx * 3) + 5, Math.round(cy * 3) + 2, 1175) - 0.5) * Math.max(0, yw * 0.34);
          const jy = (ihash(Math.round(cx * 3) + 2, Math.round(cy * 3) + 9, 1176) - 0.5) * Math.max(0, yh * 0.34);
          const wp = Puv(cu + jx, cv + jy);
          if (freeSpot(wp[0], wp[1], 1.4)) well = [wp[0], wp[1], 1.25];
        }
        // 每院 1~3 棵（不再每个院都排满 4 棵）；约 1/4 的院只留草地不种树 → 不呈“一院必一树”的阵列感
        const vacantYard = ihash(Math.round(cx * 3) + 6, Math.round(cy * 3) + 8, 1178) < 0.24;
        const n = vacantYard ? 0 : Math.max(1, Math.min(3, Math.round(yArea / 110)));
        for (let k = 0; k < n * 3 && trees.length < n; k++) {
          const fx = ihash(Math.round(cx * 3) + k * 31 + 1, Math.round(cy * 3) + k * 17 + 3, 1196);
          const fy = ihash(Math.round(cx * 3) + k * 13 + 2, Math.round(cy * 3) + k * 29 + 7, 1197);
          const uu = cu + (fx - 0.5) * Math.max(0, yw - 3.2);
          const vv = cv + (fy - 0.5) * Math.max(0, yh - 3.2);
          const p = Puv(uu, vv);
          const rr = 1.25 + 0.55 * ihash(Math.round(cx * 3) + k * 7, Math.round(cy * 3) + k * 3, 1198);
          if (well && Math.hypot(p[0] - well[0], p[1] - well[1]) < 2.8) continue;
          addTree(p[0], p[1], rr);
        }
      }
      let hAdded = 0;
      for (let k = 0; k < holes.length && hAdded < 2; k++) {
        const hroll = ihash(Math.round(holes[k][0] * 5) + 3, Math.round(holes[k][1] * 7) + 1, 1200);
        if (hroll > 0.55) continue;   // 缺口约一半补树，其余留空地
        const p = Puv(holes[k][0], holes[k][1]);
        const rr = 1.25 + 0.5 * ihash(Math.round(holes[k][0] * 3), Math.round(holes[k][1] * 3), 1199);
        if (addTree(p[0], p[1], rr)) hAdded++;
      }
      if (trees.length) blk.trees = trees.map(([x, y, r]) => { const q = T([x, y]); return [q[0], q[1], r * S]; });
      if (well) { const q = T([well[0], well[1]]); blk.well = [q[0], q[1], well[2] * S]; }
    }
  });

  // 极小的碎面/三角块可能一户都放不下（或人口未到一户没建）→ 改判小公园（不留“空纸块 + 孤儿房”的怪块）
  {
    const hasParcel = new Set(parcels.map((p) => p.blockId));
    for (const b of blocks) {
      if ((b.cover || 'built') === 'built' && !b.estate && !b.palace && !b.vacant && !hasParcel.has(b.id)) {
        if (pop >= 1) b.cover = 'park';               // 人口全满仍放不下房 = 碎面 → 小公园
        else b.vacant = true;                         // 人口未到：空园地
      }
    }
  }

  // 屋顶互压清理（2026-12-26）：矩形化街区会和相邻街区的矩形叠边 → 少数房子互相压叠（实测 58 对）。
  // 逐户检查已接受的屋顶；压叠时把后一户等比内收（保持朝向）直到完全让开，收不进就整栋不出。
  {
    const CELL = 24;
    const accepted = [];
    const grid = new Map();
    const gkey = (gx, gy) => gx * 100003 + gy;
    const bboxOfP = (poly) => {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const p of poly) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      return [x0, y0, x1, y1];
    };
    const overlapConvex = (A, B) => {
      for (const P of [A, B]) {
        for (let i = 0; i < P.length; i++) {
          const a = P[i], b = P[(i + 1) % P.length];
          const nx = -(b[1] - a[1]), ny = b[0] - a[0];
          let amin = 1e9, amax = -1e9, bmin = 1e9, bmax = -1e9;
          for (const q of A) { const v = q[0] * nx + q[1] * ny; if (v < amin) amin = v; if (v > amax) amax = v; }
          for (const q of B) { const v = q[0] * nx + q[1] * ny; if (v < bmin) bmin = v; if (v > bmax) bmax = v; }
          if (Math.min(amax, bmax) - Math.max(amin, bmin) < 0.25) return false;
        }
      }
      return true;
    };
    const nearAccepted = (poly) => {
      const bb = bboxOfP(poly);
      const seen = new Set();
      for (let gx = Math.floor(bb[0] / CELL); gx <= Math.floor(bb[2] / CELL); gx++) {
        for (let gy = Math.floor(bb[1] / CELL); gy <= Math.floor(bb[3] / CELL); gy++) {
          for (const i of grid.get(gkey(gx, gy)) || []) seen.add(i);
        }
      }
      return seen;
    };
    const tryAccept = (poly) => {
      for (const i of nearAccepted(poly)) if (overlapConvex(poly, accepted[i])) return false;
      return true;
    };
    const addAccepted = (poly) => {
      const i = accepted.length;
      accepted.push(poly);
      const bb = bboxOfP(poly);
      for (let gx = Math.floor(bb[0] / CELL); gx <= Math.floor(bb[2] / CELL); gx++) {
        for (let gy = Math.floor(bb[1] / CELL); gy <= Math.floor(bb[3] / CELL); gy++) {
          const k = gkey(gx, gy); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(i);
        }
      }
    };
    const shrinkPoly = (poly, f) => {
      let cx = 0, cy = 0;
      for (const p of poly) { cx += p[0] / poly.length; cy += p[1] / poly.length; }
      return poly.map((p) => [cx + (p[0] - cx) * f, cy + (p[1] - cy) * f]);
    };
    for (const e of roofAudit) {
      let poly = e.poly;
      if (!tryAccept(poly)) {
        let ok = false;
        if (e.kind === 'estate') {
          for (let k = 0; k < 10; k++) {
            poly = shrinkPoly(poly, 0.86);
            if (polyArea(poly) < 12) break;
            if (corridorOverlap(poly, corridorPx) > 0.03) continue;
            if (tryAccept(poly)) { ok = true; break; }
          }
        } else {
          let lp = e.lotPx;
          for (let k = 0; k < 10; k++) {
            lp = shrinkPoly(lp, 0.86);
            const r = lotRoofRect(lp, e.gapPx);
            if (!r || polyArea(r) < 8) break;
            if (corridorOverlap(r, corridorPx) > 0.03) continue;
            if (tryAccept(r)) { e.lotPx = lp; poly = r; ok = true; break; }
          }
        }
        if (!ok) { e.dropped = true; continue; }
        e.poly = poly;
      }
      addAccepted(poly);
      if (e.kind === 'lot' && e.lotPx) e.item.poly = TP(e.lotPx);
    }
    const estGroups = new Map();
    for (const e of roofAudit) if (e.kind === 'estate') { let a = estGroups.get(e.blk); if (!a) estGroups.set(e.blk, a = []); a.push(e); }
    for (const [blk, arr] of estGroups) blk.estatePlan.roofs = arr.filter((e) => !e.dropped).map((e) => TP(e.poly));
    const dropItems = new Set();
    for (const e of roofAudit) if (e.kind === 'lot' && e.dropped) dropItems.add(e.item);
    if (dropItems.size) for (let i = parcels.length - 1; i >= 0; i--) if (dropItems.has(parcels[i])) parcels.splice(i, 1);
  }

  // 过水桥（2026-12-26 重做）：直接扫“输出后的每一条道路 × 渲染水面”找湿段，按路段等级出桥。
  // 修掉旧 findWaterCrossings 的三个洞：① placed 9px 去重把 trunk(arterial)/major 的桥吞掉；
  // ② 湖只用 0.86r 椭圆、收不进真实湖岸多边形；③ 只看支流/湖/官道跨江，完全没算护城河（城门/郊野路/官道跨壕无桥）。
  const crossings = [];
  {
    // 路廊半宽（px，与渲染 CITY_DOC_PALETTE.roadWidth 同源）：按“路面压到水”判跨水，不只按中心线落水判
    // → 切线擦过湖岸/壕边的残余像素也被桥面盖住（否则肉眼可见水压路未补桥）。
    const ROAD_HALF_PX = { arterial: 2.9, main: 2.0, lane: 0.575, river: 1.6, outer: 1.35, highway: 2.65 };
    const extendEnd = (p, q, d) => {
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1;
      return [p[0] + (dx / L) * d, p[1] + (dy / L) * d];
    };
    for (const rr of roadRunsPx) {
      const pts = densifyLine(rr.pts, 1.2);
      if (pts.length < 2) continue;
      const pad = (ROAD_HALF_PX[rr.grade] || 1.0) + 0.4;
      const wetRoad = (p) => wetPad(p[0], p[1], pad);
      let i = 0;
      while (i < pts.length) {
        if (!wetRoad(pts[i])) { i++; continue; }
        let j = i;
        while (j + 1 < pts.length && wetRoad(pts[j + 1])) j++;
        const a0 = i > 0 ? i - 1 : i;
        const b0 = j + 1 < pts.length ? j + 1 : j;
        let seg = pts.slice(a0, b0 + 1);
        if (seg.length >= 2) {
          seg[0] = extendEnd(seg[1], seg[0], 2.0);
          seg[seg.length - 1] = extendEnd(seg[seg.length - 2], seg[seg.length - 1], 2.0);
          crossings.push({ pts: seg, cls: rr.grade, kind: 'water' });
        } else if (seg.length === 1) {
          const p = seg[0];
          crossings.push({ pts: [[p[0] - 1.5, p[1]], [p[0] + 1.5, p[1]]], cls: rr.grade, kind: 'water' });
        }
        i = j + 1;
      }
    }
    // 主干跨江/湖/壕桥：主干路段在岸边收口（road 中心线不落水，单测硬口径），桥面按主干原线在湿段上生成；
    // 桥两端外延 2.4px 与岸边路段搭接，仍是“桥与路同轴”。
    const artHalf = (ROAD_HALF_PX.arterial || 2.9) + 0.4;
    for (const line of (city.arterials || [])) {
      for (const piece of clipPolylineToBox(line, box)) {
        const pts = densifyLine(piece, 1.2);
        if (pts.length < 2) continue;
        const wetRoad = (p) => wetPad(p[0], p[1], artHalf);
        let i = 0;
        while (i < pts.length) {
          if (!wetRoad(pts[i])) { i++; continue; }
          let j = i;
          while (j + 1 < pts.length && wetRoad(pts[j + 1])) j++;
          const a0 = i > 0 ? i - 1 : i, b0 = j + 1 < pts.length ? j + 1 : j;
          const seg = pts.slice(a0, b0 + 1);
          if (seg.length >= 2) {
            seg[0] = extendEnd(seg[1], seg[0], 2.4);
            seg[seg.length - 1] = extendEnd(seg[seg.length - 2], seg[seg.length - 1], 2.4);
            const m = seg[seg.length >> 1];
            const dup = crossings.some((c) => c.pts.some((q) => Math.hypot(q[0] - m[0], q[1] - m[1]) < 5));
            if (!dup) crossings.push({ pts: seg, cls: 'arterial', kind: 'water' });
          }
          i = j + 1;
        }
      }
    }
  }

  // 水系：主江（变宽）、支流（原型 tribSmooth 同源）、湖（原型 waterMorph.lakes：城区湖才带绿带）、形态层
  const riverPts = [];
  const riverWs = [];
  for (let i = 0; i < RIVER_SAMPLES.length; i++) {
    riverPts.push(T(RIVER_SAMPLES[i]));
    riverWs.push(riverWidth(i) * S);
  }
  const avgW = riverWs.reduce((s, v) => s + v, 0) / Math.max(1, riverWs.length);
  const tributaries = tribSmooth().map((line, k) => ({
    id: `trib-${k}`, pts: TP(line), w0: 1.2 * S, w1: 6.0 * S, e0: 2.2 * S, e1: 7.5 * S,
  }));
  const M = city.waterMorph;
  const lakes = M.lakes.map((l, k) => {
    const rec = { id: `lake-${k}`, cx: T([l.cx, l.cy])[0], cy: T([l.cx, l.cy])[1], r: l.r * S, poly: TP(l.poly), ring: TP(l.ring) };
    if (l.belt) { rec.belt = TP(l.belt); rec.area = l.area * S * S; }
    return rec;
  });
  const morph = {
    islands: M.islands.map((s) => ({ poly: TP(s.poly), cx: T([s.cx, s.cy])[0], cy: T([s.cx, s.cy])[1], ang: -s.ang })),
    braids: M.braids.map((b) => ({ pts: TP(b.pts), ws: b.ws.map((w) => w * S), side: b.side })),
    wetlands: M.wetlands.map((w) => ({
      poly: TP(w.poly), cx: T([w.cx, w.cy])[0], cy: T([w.cx, w.cy])[1], rx: w.rx * S, ry: w.ry * S, ang: -w.ang, salt: w.salt,
    })),
    piers: M.piers.map((pr) => ({
      kind: pr.kind, side: pr.side, bank: T(pr.bank), head: T(pr.head), t: pr.t,
      ...(pr.route ? { route: pr.route.map(T) } : {}),
    })),
  };
  const water = {
    rivers: [{ id: 'river-0', pts: riverPts, ws: riverWs, w: avgW }],
    tributaries,
    lakes,
    morph,
  };

  // 城郭
  const W = city.wall;
  const walls = [{
    id: 'wall-0', kind: 'wall', era: W.era || era,
    thick: W.thick * S, moatW: W.moatW * S, moatD: W.moatD * S, moatKind: W.moatKind || 'water',
    ...(W.detail ? {
      detail: {
        layers: W.detail.layers || 0,
        posts: W.detail.posts.map(([x, y, nx, ny]) => ({ x: T([x, y])[0], y: T([x, y])[1], nx, ny: -ny })),
      },
    } : {}),
    loop: TP(W.loop), solid: W.solid.map((v) => !!v),
    gates: W.gates.map((g) => ({
      x: T(g.p)[0], y: T(g.p)[1], ang: -g.ang, nx: g.n[0], ny: -g.n[1],
      bridge: !!g.bridge, pav: g.pav ? { w: g.pav.w * S, h: g.pav.h * S } : null,
    })),
    towers: W.towers.map((t) => ({
      x: T([t[0], t[1]])[0], y: T([t[0], t[1]])[1], nx: t[2], ny: -t[3], ang: -t[4], protrude: !!t[5],
    })),
    moat: W.moat.map(TP),
    barbicans: (W.barbicans || []).map((bc) => ({
      loop: TP(bc.loop), inner: bc.inner, round: !!bc.round, hw: bc.hw * S, d: bc.d * S,
      center: T(bc.center), off: bc.off * S,
      gate: {
        x: T(bc.gate.p)[0], y: T(bc.gate.p)[1], ang: -bc.gate.ang,
        dir: [bc.gate.dir[0], -bc.gate.dir[1]], k: bc.gate.k,
        pav: bc.gate.pav ? { w: bc.gate.pav.w * S, h: bc.gate.pav.h * S } : null,
      },
    })),
    waterGates: W.waterGates.map((wg) => ({
      ax: T(wg.a)[0], ay: T(wg.a)[1], bx: T(wg.b)[0], by: T(wg.b)[1],
      mx: T(wg.mid)[0], my: T(wg.mid)[1], span: wg.span * S,
      pav: wg.pav ? { w: wg.pav.w * S, h: wg.pav.h * S } : null,
    })),
  }];

  // 地标大院
  const landmarks = city.landmarks.items.map((it, i) => ({
    id: stableId('lm', [it.cx, it.cy]), kind: it.kind, name: it.name, icon: it.icon, compound: true,
    x: T([it.cx, it.cy])[0], y: T([it.cx, it.cy])[1],
    cx: T([it.cx, it.cy])[0], cy: T([it.cx, it.cy])[1],
    ang: -it.ang, side: it.side, w: it.w * S, d: it.d * S,
    poly: TP(it.poly), plan: convertPlan(it.plan, S, it.side),
  }));

  // 郊野（田块/条田/村舍）
  const country = {
    blocks: city.country.blocks.map((b, i) => ({
      id: `field-${i}`, kind: b.kind, tone: b.tone, ang: -b.ang,
      cx: T([b.cx, b.cy])[0], cy: T([b.cx, b.cy])[1],
      poly: TP(b.poly),
      strips: (b.strips || []).map((s) => ({ poly: TP(s.poly), tone: s.tone })),
    })),
    hamlets: city.country.hamlets.map((h) => ({
      x: T([h.x, h.y])[0], y: T([h.x, h.y])[1],
      houses: h.houses.map(([x, y, w, hh, ang]) => ({ x: T([x, y])[0], y: T([x, y])[1], w: w * S, h: hh * S, ang: -ang })),
    })),
  };

  // 关厢（原型 suburb：城门外关厢路 / 沿街铺面 / 背街 / 后排院落；遗址公园/碑本档无）
  const SUB = city.suburb;
  const clipRun = (line) => {
    const out = [];
    for (const piece of clipPolylineToBox(line, box)) if (piece.length >= 2) out.push(TP(piece));
    return out;
  };
  const suburb = {
    lanes: SUB.lanes.flatMap(clipRun),
    lots: SUB.lots.map((q) => TP(q)),
    blocks: SUB.blocks.map((b) => ({ poly: TP(b.poly), gap: !!b.gap })),
    parks: SUB.parks.map((pk) => ({ poly: TP(pk.poly), cx: T([pk.cx, pk.cy])[0], cy: T([pk.cx, pk.cy])[1] })),
    steles: SUB.steles.map((st) => ({ x: T([st.x, st.y])[0], y: T([st.x, st.y])[1] })),
  };

  // 桥：跨江配对桥（streetGroups 断头街配对）+ 过水桥（扫输出道路 × 渲染水面）
  const clsGrade = { minor: 'lane', major: 'main', trunk: 'arterial', highway: 'highway', river: 'river', outer: 'outer', lane: 'lane', main: 'main', arterial: 'arterial' };
  const bridges = [];
  city.bridges.forEach(([a, b], i) => bridges.push({ id: stableId('bridge', [a[0], a[1], b[0], b[1]]), kind: 'pair', a: T(a), b: T(b) }));
  crossings.forEach((c, i) => {
    const p0 = c.pts[0], p1 = c.pts[c.pts.length - 1];
    bridges.push({
      id: stableId('cross', [p0[0], p0[1], p1[0], p1[1]]), kind: 'cross', grade: clsGrade[c.cls] || 'lane', water: c.kind,
      pts: TP(c.pts),
    });
  });
  // 2026-12-31 修“桥压桥”（用户确认它们不是立交桥，是生成副作用）：
  // 路网交叉点落在水面上时两条路各切一段桥 → 两座桥在同一水面相交；或斜切江面的主干桥与跨江配对桥相交。
  // 处理：按道路等级从高到低贪心保留桥；会与已保留桥相交的桥直接丢掉（路面在水面下本就不可见，丢掉桥后
  // 该路视觉上自然止于岸边，不会再出现水面上的 X 形叠桥）。配对桥优先级最低，冲突时先让路给真正的过水桥。
  {
    const rank = { arterial: 0, highway: 1, main: 2, river: 3, outer: 4, lane: 5 };
    const bRank = (b) => (b.kind === 'pair' ? 9 : (rank[b.grade] ?? 5));
    const bPts = (b) => (b.kind === 'pair' ? [b.a, b.b] : b.pts);
    const segHit = (p1, p2, p3, p4) => {
      const rx = p2[0] - p1[0], ry = p2[1] - p1[1], sx = p4[0] - p3[0], sy = p4[1] - p3[1];
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-9) return false;
      const t = ((p3[0] - p1[0]) * sy - (p3[1] - p1[1]) * sx) / den;
      const u = ((p3[0] - p1[0]) * ry - (p3[1] - p1[1]) * rx) / den;
      return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
    };
    const bridgesCross = (A, B) => {
      const pa = bPts(A), pb = bPts(B);
      if (!Array.isArray(pa) || !Array.isArray(pb)) return false;
      for (let i = 0; i + 1 < pa.length; i++) {
        for (let j = 0; j + 1 < pb.length; j++) {
          if (segHit(pa[i], pa[i + 1], pb[j], pb[j + 1])) return true;
        }
      }
      return false;
    };
    const sorted = bridges.slice().sort((x, y) => (bRank(x) - bRank(y)) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    const kept = [];
    for (const b of sorted) {
      if (kept.some((k) => bridgesCross(b, k))) continue;
      kept.push(b);
    }
    bridges.length = 0;
    for (const b of kept) bridges.push(b);
  }

  // 宫城（原型 buildPalaceAxis：与地标同款 plan 词汇；宫城内街区只铺底 + plan 压上）
  const PAL = city.palace;
  const palace = PAL && PAL.plan && PAL.plan.length
    ? {
      cx: T([PAL.cx, PAL.cy])[0], cy: T([PAL.cx, PAL.cy])[1], ang: -PAL.ang, side: PAL.side,
      w: PAL.w * S, d: PAL.d * S, plan: convertPlan(PAL.plan, S, PAL.side),
    }
    : null;

  // 街道细节层（原型 drawStreets 渲染层）：行道树 / 斑马线 / 路口渠化（展宽 + 导流岛）
  const channelPx = channelizePx(city.groups);
  const streetPx = buildStreetDetailPx(city.groups, roofBoxesPx, city.landmarks);
  const crossPx = buildCrosswalksPx(channelPx);
  const gradeOfCls = { minor: 'lane', major: 'main', trunk: 'arterial' };
  const street = {
    trees: streetPx.trees.map((t) => { const q = T([t.x, t.y]); return { x: q[0], y: q[1], r: t.r * S }; }),
    crosswalks: crossPx.map((c) => { const q = T([c.x, c.y]); return { x: q[0], y: q[1], ang: -c.ang, half: c.half * S, cls: gradeOfCls[c.cls] || 'main' }; }),
    channel: {
      flares: channelPx.nodes.flatMap((nd) => {
        if (!nd.main) return [];
        const q = T([nd.x, nd.y]);
        return nd.arms.filter((a) => a.flare).map((a) => ({ x: q[0], y: q[1], dx: a.ux, dy: -a.uy, cls: gradeOfCls[a.cls] || 'main', flare: a.flare }));
      }),
      islands: channelPx.islands.map((isl) => { const q = T([isl.x, isl.y]), tp = T([isl.tip[0], isl.tip[1]]); return { x: q[0], y: q[1], tip: tp, ang: -isl.ang, len: isl.len * S }; }),
    },
  };

  // 片区层（2026-12-26 编辑契约）：每片区 朝向/密度/用地性格 + 多边形（Voronoi 裁在输出窗内）
  const districts = (() => {
    const ds = city.districts || [];
    if (!ds.length) return [];
    const polys = voronoi(ds.map((d) => [d.x, d.y]), [0, 0, PROTO.W, PROTO.H]);
    return ds.map((d, i) => ({
      id: districtIds[i] || `d-${i}`,
      cx: T([d.x, d.y])[0], cy: T([d.x, d.y])[1],
      ang: -d.ang, dens: Math.round(d.dens * 100) / 100, use: d.use,
      ...(polys[i] && polys[i].length >= 3 ? { poly: TP(polys[i]) } : {}),
    }));
  })();

  const stats = {
    roads: roads.length,
    roadByGrade: roads.reduce((m, r) => { m[r.grade] = (m[r.grade] || 0) + 1; return m; }, {}),
    blocks: blocks.length,
    parcels: parcels.length,
    estates: blocks.filter((b) => b.estate).length,
    vacant: blocks.filter((b) => b.vacant).length,
    districts: districts.length,
    palace: palace ? 1 : 0,
    fields: country.blocks.length,
    gates: walls[0].gates.length,
    towers: walls[0].towers.length,
    era,
    landmarks: landmarks.length,
    bridges: bridges.length,
    crossings: crossings.length,
    riverW: Math.round(avgW),
    suburbLanes: suburb.lanes.length,
    suburbLots: suburb.lots.length,
    suburbBlocks: suburb.blocks.length,
    streetTrees: street.trees.length,
    crosswalks: street.crosswalks.length,
    junctions: channelPx.junctions,
    islands: street.channel.islands.length,
    barbicans: (W.barbicans || []).length,
  };
  return {
    layers: { water, roads, blocks, parcels, country, suburb, walls, landmarks, bridges, street, districts, ...(palace ? { palace } : {}) },
    meta: {
      proto: { halfPx: PROTO.HALF, origin: [CX, CY], scale: S },
      seedInt: SEED,
      curvature: CFG.curvature,
      density: CFG.density,
      generator: 'cityProto (prototype/map-bing-style.html 移植 · 片区肌理/城门骨架/用地分化重做 · 人口生长/时代档)',
      generatorVersion: 4,
      rectified: true,
      pop,
      era,
      eraName: (ERA[era] || ERA.stone).name,
    },
    stats,
  };
}
