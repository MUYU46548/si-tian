#!/usr/bin/env node
/**
 * build/round-1232-terrain-redo/sample_terrain_eu4.mjs
 *
 * 地形路线 B（问卷 1231-sitian-terrain-route · R1=B · R2=A）第一张 2D 样图（2026-12-31）
 *
 * 口径：高清高度 + 地形类别材质 + 法线光照（EU4 那套的 2D 版）。
 *   · 数据：build/eu4-scale/bench-p3000-g512.sitian（3000 省；heightmap 512×302；含 biome/temp/prec）
 *     为什么用它：示例世界只有 196×122 + 只有 h；这张是矩阵里的大地图，有 154k 格 + 群系通道。
 *   · 地形类别（material，不是 EU4 的 terrain.bmp 原图，是我们按数据按同一分层原则派生的）：
 *       biome（群系）→ 草 / 落叶林 / 雨林 / 针叶林 / 冻原 / 冰川 / 荒漠 … 的基础材质色
 *       + 海拔（t）→ 高山转岩、雪线转雪；+ 坡度陡 → 转岩
 *       + 每类的确定性微纹理（粗糙度不同：森林斑驳、草地细纹、岩/高处碎石皱纹）
 *   · 法线光照：逐像素法线（由高度梯度）+ 主光 NW + 补光 SE + 谷地 AO + 海拔提亮
 *   · 不改产品源码、不接 store；原型样机。
 *
 * 输出：eu4-before-fit.png（现 height 档口径复刻，同图）、eu4-after-fit.png、eu4-landmask-fit.png、metrics-eu4.json
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT_W = 1280;
// 2026-12-31 用户：“我希望更克制，太过写实反而会滑入恐怖谷。只要看起来有点山脉和盆地的样子就很厉害了”
// TIERAIN_MODE=vivid 回到上一版（夸张）；默认 = 克制版
const RESTRAINED = process.env.TERRAIN_MODE !== 'vivid';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => { const u = clamp01(t); return u * u * (3 - 2 * u); };
const lerp = (a, b, t) => a + (b - a) * t;
const hexRgb = (hex) => {
  const s = hex[0] === '#' ? hex.slice(1) : hex;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
};

// ── PNG 写盘（同 sample_terrain.mjs）──────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function writePng(file, rgba, w, h) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

// ── 读数据（3000 省 bench）────────────────────────────────────────────────
const projFile = process.env.TERRAIN_PROJECT
  ? path.resolve(ROOT, process.env.TERRAIN_PROJECT)
  : path.join(ROOT, 'build', 'eu4-scale', 'bench-p3000-g512.sitian');
const TAG = process.env.TERRAIN_TAG || 'eu4';
const proj = JSON.parse(fs.readFileSync(projFile, 'utf8'));
const baseMap = Object.values(proj.scenarios.baseMaps)[0];
const hm = baseMap.heightmap;
const g = hm.grid;
const cols = g.cellsX | 0, rows = g.cellsY | 0;
const spacing = Number(g.spacing);
const h = hm.h;
const biome = hm.biome || null;
const seaLevel = 20;
const p0 = g.points[0];
const ox = p0[0] - spacing / 2, oy = p0[1] - spacing / 2;
const worldW = cols * spacing, worldH = rows * spacing;
const ppu = OUT_W / worldW;
const OUT_H = Math.round(worldH * ppu);
const nPix = OUT_W * OUT_H;

const landVals = [];
for (let i = 0; i < h.length; i++) if (h[i] >= seaLevel) landVals.push(h[i]);
landVals.sort((a, b) => a - b);
const q = (p) => landVals[Math.min(landVals.length - 1, Math.floor(landVals.length * p))];
const spanLo = q(0.02), spanHi = q(0.98);

// ── 色带（before 用 HYPSO；after 用材质映射）──────────────────────────────
const HYPSO_LAND = ['#a9c489', '#bfd09a', '#d5d9aa', '#ddd2a3', '#d0bd92', '#c0a780', '#b09478'].map(hexRgb);
const HYPSO_BANDS = [0, 0.45, 0.63, 0.76, 0.86, 0.93, 0.975];
const TERRAIN_SEA_STOPS = [
  [0.00, 132, 186, 214], [0.10, 112, 170, 202], [0.25, 88, 146, 180],
  [0.45, 62, 112, 146], [0.65, 46, 88, 118], [1.00, 36, 69, 95],
];
const FLAT_SEA = [36, 69, 95];
function sampleStops(stops, t) {
  const v = clamp(t, stops[0][0], stops[stops.length - 1][0]);
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, r0, g0, b0] = stops[i];
    const [t1, r1, g1, b1] = stops[i + 1];
    if (v <= t1) {
      const k = t1 === t0 ? 0 : (v - t0) / (t1 - t0);
      return [r0 + (r1 - r0) * k, g0 + (g1 - g0) * k, b0 + (b1 - b0) * k];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}
function terrainSeaColor(u) {
  const t = clamp01(u);
  const deep = clamp01((t - 0.02) / (0.5 - 0.02));
  const a = sampleStops(TERRAIN_SEA_STOPS, t);
  return [lerp(a[0], FLAT_SEA[0], deep), lerp(a[1], FLAT_SEA[1], deep), lerp(a[2], FLAT_SEA[2], deep)];
}
// 色带连续插值（画图打磨：硬分带 → 软过渡）
function sampleRamp(list, t) {
  const u = clamp01(t);
  if (u <= 0) return list[0];
  if (u >= 1) return list[list.length - 1];
  const f = u * (list.length - 1), i = Math.floor(f), k = f - i;
  const a = list[i], b = list[i + 1] || a;
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}
// 克制版海面（2026-12-31 画图打磨）：去掉宽亮光晕，只留很窄一圈近岸色，其余平海
const NEAR_SEA = [78, 118, 148];
function restrainedSeaColor(u) {
  const deep = smooth(clamp01(clamp01(u) / 0.20));
  return [lerp(NEAR_SEA[0], FLAT_SEA[0], deep), lerp(NEAR_SEA[1], FLAT_SEA[1], deep), lerp(NEAR_SEA[2], FLAT_SEA[2], deep)];
}
function landBandIndex(t) {
  const v = clamp01(t);
  let idx = 0;
  for (let i = 0; i < HYPSO_BANDS.length; i++) if (v >= HYPSO_BANDS[i]) idx = i;
  return Math.min(HYPSO_LAND.length - 1, idx);
}

// ── 地形类别材质（EU4 那套的 2D 派生）：biome → 基础色 + 粗糙度 ───────────
// 下标 = heightMath.BIOME_KEYS 顺序（0 海洋 / 1 热沙漠 / 2 冷沙漠 / 3 热带草原 / 4 草原 /
//   5 热带季雨林 / 6 温带落叶林 / 7 热带雨林 / 8 温带雨林 / 9 针叶林 / 10 冻原 /
//   11 冰川 / 12 湿地 / 13 地中海灌丛 / 14 高山 / 15 海滩）
const BIOME_MAT = [
  null,
  { col: [206, 186, 142], rough: 0.85 }, // 热沙漠
  { col: [186, 172, 150], rough: 0.85 }, // 冷沙漠
  { col: [186, 174, 116], rough: 0.70 }, // 热带草原
  { col: [153, 171, 100], rough: 0.60 }, // 草原
  { col: [102, 134, 88], rough: 0.95 },  // 热带季雨林
  { col: [93, 127, 82], rough: 1.00 },   // 温带落叶林
  { col: [66, 112, 72], rough: 1.05 },   // 热带雨林
  { col: [78, 116, 86], rough: 1.00 },   // 温带雨林
  { col: [79, 108, 91], rough: 1.00 },   // 针叶林
  { col: [152, 146, 124], rough: 0.80 }, // 冻原
  { col: [236, 240, 243], rough: 0.30 }, // 冰川
  { col: [112, 132, 98], rough: 0.55 },  // 湿地
  { col: [166, 162, 96], rough: 0.70 },  // 地中海灌丛
  { col: [142, 138, 128], rough: 1.00 }, // 高山
  { col: [222, 210, 170], rough: 0.45 }, // 海滩
];
const ROCK = [138, 128, 116];
const SNOW = [242, 244, 247];
const ROCK_ROUGH = 1.15;

// ── 采样/噪声 ─────────────────────────────────────────────────────────────
const H_AT = (c, r, arr = h) => arr[clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)] || 0;
function smoothGrid(src, C, R, passes = 1) {
  const w = [1, 4, 6, 4, 1], ws = 16;
  let cur = src;
  for (let p = 0; p < passes; p++) {
    const tmp = new Float32Array(C * R);
    for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += (cur[y * C + clamp(x + k, 0, C - 1)] || 0) * w[k + 2];
      tmp[y * C + x] = s / ws;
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
// 湖泊掩膜（21:23 用户：“湖泊就是湖泊，别再给我一堆里海，没让区分时令湖”）：
//   从 hm.lakes 的格集求值（不按海面/咸水/季节分类）；湖泊用单一平色，不退化成海面浅滩。
const lakeCell = new Float32Array(cols * rows);
if (Array.isArray(hm.lakes)) {
  for (const lk of hm.lakes) {
    for (const ci of (lk.cells || [])) {
      const ii = ci | 0;
      if (ii >= 0 && ii < cols * rows) lakeCell[ii] = 1;
    }
  }
}
const LAKE_COL = [82, 118, 140];

function gridFrac(wx, wy) {
  let fc = (wx - ox) / spacing - 0.5;
  let fr = (wy - oy) / spacing - 0.5;
  fc = clamp(fc, 0, cols - 1);
  fr = clamp(fr, 0, rows - 1);
  const c0 = Math.floor(fc), r0 = Math.floor(fr);
  return { c0, r0, c1: Math.min(cols - 1, c0 + 1), r1: Math.min(rows - 1, r0 + 1), tc: fc - c0, tr: fr - r0 };
}
function cubicW(t) {
  const t2 = t * t, t3 = t2 * t;
  return [(-t + 2 * t2 - t3) / 2, (2 - 5 * t2 + 3 * t3) / 2, (t + 4 * t2 - 3 * t3) / 2, (-t2 + t3) / 2];
}
function bicubicH(wx, wy, arr) {
  const fc = (wx - ox) / spacing - 0.5, fr = (wy - oy) / spacing - 0.5;
  const c = Math.floor(fc), r = Math.floor(fr);
  const tc = fc - c, tr = fr - r;
  const wx4 = cubicW(tc), wy4 = cubicW(tr);
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    let rowSum = 0;
    for (let i = 0; i < 4; i++) rowSum += H_AT(c - 1 + i, r - 1 + j, arr) * wx4[i];
    sum += rowSum * wy4[j];
  }
  return sum;
}
function bilinearH(wx, wy) {
  const f = gridFrac(wx, wy);
  const h00 = H_AT(f.c0, f.r0), h01 = H_AT(f.c1, f.r0), h10 = H_AT(f.c0, f.r1), h11 = H_AT(f.c1, f.r1);
  return lerp(lerp(h00, h01, f.tc), lerp(h10, h11, f.tc), f.tr);
}
function bilinearCell(wx, wy, arr) {
  const f = gridFrac(wx, wy);
  const a = H_AT(f.c0, f.r0, arr), b = H_AT(f.c1, f.r0, arr), c = H_AT(f.c0, f.r1, arr), d = H_AT(f.c1, f.r1, arr);
  return lerp(lerp(a, b, f.tc), lerp(c, d, f.tc), f.tr);
}
function hash2(ix, iy, seed) {
  let n = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695040);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return ((n >>> 0) / 4294967296) * 2 - 1;
}
// Perlin 梯度噪声（2026-12-31 换掉 value noise：后者有轴对齐的横/竖条纹，v3 图上实测可见）
function perlin(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const g = (cx, cy) => { const a = hash2(cx, cy, seed) * Math.PI; return [Math.cos(a), Math.sin(a)]; };
  const g00 = g(ix, iy), g10 = g(ix + 1, iy), g01 = g(ix, iy + 1), g11 = g(ix + 1, iy + 1);
  const n00 = g00[0] * fx + g00[1] * fy;
  const n10 = g10[0] * (fx - 1) + g10[1] * fy;
  const n01 = g01[0] * fx + g01[1] * (fy - 1);
  const n11 = g11[0] * (fx - 1) + g11[1] * (fy - 1);
  return lerp(lerp(n00, n10, ux), lerp(n01, n11, ux), uy) * 1.4;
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

// ── 海深场（同 sample_terrain.mjs：chamfer 距离 → p70 → 1-exp）────────────
function chamferDistance(n, C, R, isSource) {
  const FAR = 1e9, D2 = Math.SQRT2;
  const dist = new Float32Array(n).fill(FAR);
  for (let i = 0; i < n; i++) if (isSource(i)) dist[i] = 0;
  for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
    const i = y * C + x; let d = dist[i]; if (d === 0) continue;
    if (x > 0) d = Math.min(d, dist[i - 1] + 1);
    if (y > 0) {
      d = Math.min(d, dist[i - C] + 1);
      if (x > 0) d = Math.min(d, dist[i - C - 1] + D2);
      if (x < C - 1) d = Math.min(d, dist[i - C + 1] + D2);
    }
    dist[i] = d;
  }
  for (let y = R - 1; y >= 0; y--) for (let x = C - 1; x >= 0; x--) {
    const i = y * C + x; let d = dist[i]; if (d === 0) continue;
    if (x < C - 1) d = Math.min(d, dist[i + 1] + 1);
    if (y < R - 1) {
      d = Math.min(d, dist[i + C] + 1);
      if (x < C - 1) d = Math.min(d, dist[i + C + 1] + D2);
      if (x > 0) d = Math.min(d, dist[i + C - 1] + D2);
    }
    dist[i] = d;
  }
  return dist;
}
const seaDist = chamferDistance(cols * rows, cols, rows, (i) => (h[i] || 0) >= seaLevel);
const dvals = [];
for (let i = 0; i < seaDist.length; i++) if (seaDist[i] > 0 && seaDist[i] < 1e8) dvals.push(seaDist[i]);
dvals.sort((a, b) => a - b);
const seaRef = Math.max(2, dvals[Math.floor(dvals.length * 0.7)] || 2);
const seaT = new Float32Array(cols * rows);
for (let i = 0; i < seaT.length; i++) if (seaDist[i] > 0 && seaDist[i] < 1e8) seaT[i] = 1 - Math.exp(-seaDist[i] / seaRef);
function seaCellInterp(wx, wy) {
  return bilinearCell(wx, wy, seaT);
}

// ── 矢量海岸掩膜：baseMap.terrain 的陆地多边形 → 2× 超采样 → 0..1 alpha ──────
// 为什么：高度格阈值（h≥20）的海岸是格子台阶（v3 图实测）；产品里海岸是矢量省/陆格，
//   这里按同一份矢量陆地多边形栅格化，海岸线才和产品一致。
function rasterLandAlpha(polys, minX, minY, w, hgt, ppuOut, ss = 2) {
  const W = w * ss, H = hgt * ss, pp = ppuOut * ss;
  const mask = new Uint8Array(W * H);
  for (const poly of polys || []) {
    const raw = poly && poly.points;
    if (!Array.isArray(raw) || raw.length < 3) continue;
    const pts = [];
    for (const p of raw) {
      const x = Array.isArray(p) ? +p[0] : +(p && p.x);
      const y = Array.isArray(p) ? +p[1] : +(p && p.y);
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
    }
    if (pts.length < 3) continue;
    let yMin = Infinity, yMax = -Infinity;
    for (const p of pts) { if (p[1] < yMin) yMin = p[1]; if (p[1] > yMax) yMax = p[1]; }
    const y0 = Math.max(0, Math.floor((yMin - minY) * pp));
    const y1 = Math.min(H - 1, Math.ceil((yMax - minY) * pp));
    for (let sy = y0; sy <= y1; sy++) {
      const yw = minY + (sy + 0.5) / pp;
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a[1] <= yw && b[1] > yw) || (b[1] <= yw && a[1] > yw)) {
          const k = (yw - a[1]) / (b[1] - a[1]);
          xs.push(a[0] + (b[0] - a[0]) * k);
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.ceil((xs[k] - minX) * pp - 0.5));
        const xb = Math.min(W - 1, Math.floor((xs[k + 1] - minX) * pp - 0.5));
        for (let sx = xa; sx <= xb; sx++) mask[sy * W + sx] = 1;
      }
    }
  }
  const alpha = new Float32Array(w * hgt);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let dy = 0; dy < ss; dy++) for (let dx = 0; dx < ss; dx++) sum += mask[(y * ss + dy) * W + (x * ss + dx)];
    alpha[y * w + x] = sum / (ss * ss);
  }
  return alpha;
}
// 海岸掩膜（2026-12-31 实测）：bench 的 baseMap.terrain 是 3000 个均匀格点（不是海岸线，
//   栅格化出来满屏圆点），不能当海岸用 → 它用**平滑高度场**阈值；正常项目（scene-cells）用
//   baseMap.terrain 的 land 多边形（矢量海岸，与产品一致）。
const COAST_MODE = process.env.TERRAIN_COAST || (projFile.includes('bench-p3000') ? 'height' : 'vector');
const landMask = new Uint8Array(nPix);
let landAlphaArr;
// 格级陆地掩膜（2026-12-31 负海拔盆地）：陆侧高度只把**海格**钳到海平面，陆格保留原始 h
//   （包括低于海平面的盆底）。旧写法 `hLand = max(h, seaLevel)` 会把盆底抹平 → 看不到盆地。
//   vector 模式按同一份陆地多边形栅格化到格级；height 模式用 h 阈值 + depression 通道。
let cellLand = null;
if (COAST_MODE === 'vector') {
  const landPolys = (baseMap.terrain || []).filter((f) => f && f.kind !== 'sea');
  // ⚠️ 2026-12-31 实测：省除了主环 `points` 还有 `extraRings`（飞地/分离陆块；72 省样本 8 省 12 环）。
  //   只画主环 → 飞地没被盖住 → 渲染成“山被挖掉的水洞”（用户 20:25 报的倒退）。extraRings 也要进陆地掩膜。
  const landRings = [];
  for (const f of landPolys) {
    landRings.push(f);
    for (const r of (f.extraRings || [])) {
      if (Array.isArray(r)) landRings.push({ points: r });
      else if (r && Array.isArray(r.points)) landRings.push(r);
    }
  }
  landAlphaArr = rasterLandAlpha(landRings, ox, oy, OUT_W, OUT_H, ppu, 2);
  const cellAlpha = rasterLandAlpha(landRings, ox, oy, cols, rows, 1 / spacing, 1);
  cellLand = new Uint8Array(cols * rows);
  for (let i = 0; i < cellLand.length; i++) cellLand[i] = cellAlpha[i] > 0.5 ? 1 : 0;
} else {
  const hSmMask = smoothGrid(h, cols, rows);
  landAlphaArr = new Float32Array(nPix);
  for (let sy = 0; sy < OUT_H; sy++) {
    const wy = oy + (sy + 0.5) / ppu;
    for (let sx = 0; sx < OUT_W; sx++) {
      const idx = sy * OUT_W + sx;
      const hbl = bilinearCell(ox + (sx + 0.5) / ppu, wy, hSmMask);
      landAlphaArr[idx] = smooth((hbl - seaLevel + 0.35) / 1.1);
    }
  }
  cellLand = new Uint8Array(cols * rows);
  const dep = hm.depression;
  for (let i = 0; i < cellLand.length; i++) cellLand[i] = ((h[i] || 0) >= seaLevel || (dep && dep[i])) ? 1 : 0;
}
for (let i = 0; i < nPix; i++) landMask[i] = landAlphaArr[i] > 0.5 ? 1 : 0;
const hLand = new Float32Array(h.length);
for (let i = 0; i < h.length; i++) hLand[i] = cellLand[i] ? (h[i] || 0) : seaLevel;
const SMOOTH_PASSES = Number(process.env.TERRAIN_SMOOTH ?? 1);
const hSm = SMOOTH_PASSES > 0 ? smoothGrid(hLand, cols, rows, SMOOTH_PASSES) : hLand;
const hSm2 = RESTRAINED ? smoothGrid(hLand, cols, rows, 3) : null;   // 大坡面（宏观明暗用）
const hSmPeak = RESTRAINED ? smoothGrid(hLand, cols, rows, 8) : null; // 高峰软化（21:23 三角山）

// ── BEFORE：现 height 档口径复刻（HYPSO 7 档 + 双线性 + 等高线 + 海深收敛）──
function renderBefore() {
  const rgba = new Uint8Array(nPix * 4);
  const vv = new Float32Array(nPix);
  const cellCol = new Uint8Array(cols * rows * 3);
  for (let i = 0; i < cols * rows; i++) {
    const hs = h[i] || 0;
    const c = hs < seaLevel ? terrainSeaColor(seaT[i])
      : HYPSO_LAND[landBandIndex(clamp01((hs - spanLo) / Math.max(1e-6, spanHi - spanLo)))];
    cellCol[i * 3] = c[0] | 0; cellCol[i * 3 + 1] = c[1] | 0; cellCol[i * 3 + 2] = c[2] | 0;
  }
  for (let sy = 0; sy < OUT_H; sy++) {
    const wy = oy + (sy + 0.5) / ppu;
    for (let sx = 0; sx < OUT_W; sx++) {
      const wx = ox + (sx + 0.5) / ppu;
      const f = gridFrac(wx, wy);
      const i00 = (f.r0 * cols + f.c0) * 3, i01 = (f.r0 * cols + f.c1) * 3;
      const i10 = (f.r1 * cols + f.c0) * 3, i11 = (f.r1 * cols + f.c1) * 3;
      let rr = 0, gg = 0, bb = 0;
      for (let k = 0; k < 3; k++) {
        const top = cellCol[i00 + k] + (cellCol[i01 + k] - cellCol[i00 + k]) * f.tc;
        const bot = cellCol[i10 + k] + (cellCol[i11 + k] - cellCol[i10 + k]) * f.tc;
        const v = top + (bot - top) * f.tr;
        if (k === 0) rr = v; else if (k === 1) gg = v; else bb = v;
      }
      const idx = sy * OUT_W + sx;
      vv[idx] = bilinearH(wx, wy);
      const a = landAlphaArr[idx];
      if (a < 1) {
        const seaC = terrainSeaColor(seaCellInterp(wx, wy));
        rr = lerp(seaC[0], rr, a); gg = lerp(seaC[1], gg, a); bb = lerp(seaC[2], bb, a);
      }
      const p = idx * 4;
      rgba[p] = clamp(rr, 0, 255); rgba[p + 1] = clamp(gg, 0, 255); rgba[p + 2] = clamp(bb, 0, 255); rgba[p + 3] = 255;
    }
  }
  for (let sy = 0; sy < OUT_H; sy++) for (let sx = 0; sx < OUT_W; sx++) {
    const i = sy * OUT_W + sx;
    const band = Math.floor(vv[i] / 6);
    let edge = false;
    if (sx > 0 && Math.floor(vv[i - 1] / 6) !== band) edge = true;
    if (!edge && sy > 0 && Math.floor(vv[i - OUT_W] / 6) !== band) edge = true;
    if (!edge) continue;
    const p = i * 4;
    rgba[p] = clamp(rgba[p] * 0.88, 0, 255);
    rgba[p + 1] = clamp(rgba[p + 1] * 0.88, 0, 255);
    rgba[p + 2] = clamp(rgba[p + 2] * 0.88, 0, 255);
  }
  return rgba;
}

// ── AFTER：EU4 路线 2D 样图 ───────────────────────────────────────────────
function renderAfter() {
  const rgba = new Uint8Array(nPix * 4);
  const Hf = new Float32Array(nPix);
  const HfM = new Float32Array(nPix);
  const T = new Float32Array(nPix);
  const LOWER = new Float32Array(nPix);   // 低于海平面的深度（世界单位；0 = 不低于海面）
  const seaTc = new Float32Array(nPix);
  const matRough = new Float32Array(nPix);
  const matCol = new Float32Array(nPix * 3);

  // 第一遍：高度 + 材质（biome 基础色/粗糙度 → 双线性）+ 海拔 t + 海陆掩膜
  for (let sy = 0; sy < OUT_H; sy++) {
    const wy = oy + (sy + 0.5) / ppu;
    for (let sx = 0; sx < OUT_W; sx++) {
      const wx = ox + (sx + 0.5) / ppu;
      const idx = sy * OUT_W + sx;
      seaTc[idx] = seaCellInterp(wx, wy);
      const hb = bicubicH(wx, wy, hSm);
      const t = clamp01((hb - spanLo) / Math.max(1e-6, spanHi - spanLo));
      T[idx] = t;
      LOWER[idx] = hb < seaLevel ? seaLevel - hb : 0;
      // 材质（cell 级 biome 色 → 双线性）
      const f = gridFrac(wx, wy);
      const idxs = [f.r0 * cols + f.c0, f.r0 * cols + f.c1, f.r1 * cols + f.c0, f.r1 * cols + f.c1];
      const ws = [(1 - f.tc) * (1 - f.tr), f.tc * (1 - f.tr), (1 - f.tc) * f.tr, f.tc * f.tr];
      let rr = 0, gg = 0, bb = 0, rough = 0, wsum = 0;
      for (let k = 0; k < 4; k++) {
        const bv = biome ? (biome[idxs[k]] | 0) : 4;
        const m = BIOME_MAT[bv] || BIOME_MAT[4];
        rr += m.col[0] * ws[k]; gg += m.col[1] * ws[k]; bb += m.col[2] * ws[k];
        rough += m.rough * ws[k]; wsum += ws[k];
      }
      if (wsum > 1e-6) { rr /= wsum; gg /= wsum; bb /= wsum; rough /= wsum; }
      matCol[idx * 3] = rr; matCol[idx * 3 + 1] = gg; matCol[idx * 3 + 2] = bb;
      matRough[idx] = RESTRAINED ? 0.7 : rough;   // 克制版纹理粗糙度也不绑气候（常数）
      // 微起伏（按材质粗糙度加权；很少量，只给法线一点颗粒，不是"斑点噪声"）
      const wxw = wx + 2.2 * fbm(wx / 22, wy / 22, 3, 2);
      const wyw = wy + 2.2 * fbm(wx / 22 + 11.7, wy / 22 - 5.1, 5, 2);
      const d1 = fbm(wxw / 7.5, wyw / 7.5, 23, 3);
      const d2 = fbm(wxw / 2.8, wyw / 2.8, 37, 2);
      const reliefAmp = (0.35 + 0.55 * rough) * (0.35 + 0.65 * t);
      Hf[idx] = hb + ((RESTRAINED ? 0.35 : 0.65) * d1 + (RESTRAINED ? 0.10 : 0.22) * d2) * reliefAmp;
      if (RESTRAINED) {
        // 2026-12-31 21:10 用户：“高的山太高，有种刻意的高。平原太平，看不见丘陵。”
        //   → 低地（t<0.1，过渡到 0.45）叠一层宽缓丘陵（确定性 fbm，波长 ~13–32 世界单位），
        //     只进大坡面高度场（影响明暗），不改颜色、不绑气候。高海拔另做压缩（见 T → tC）。
        const low = 1 - smooth((t - 0.10) / 0.35);
        const hill = fbm(wx / 32, wy / 32, 211, 3) + 0.45 * fbm(wx / 13, wy / 13, 223, 2);
        // 高峰软化（21:23）：t>0.45 逐渐混入更强平滑的坡面（8 遍），削掉尖三角/尖峰
        const hiW = smooth((t - 0.45) / 0.35);
        const hM = lerp(bicubicH(wx, wy, hSm2), bicubicH(wx, wy, hSmPeak), hiW);
        HfM[idx] = hM + low * 1.9 * hill;
      } else {
        HfM[idx] = Hf[idx];
      }
    }
  }
  // 第二遍：逐像素梯度/法线
  const gxs = new Float32Array(nPix), gys = new Float32Array(nPix);
  const gxM = new Float32Array(nPix), gyM = new Float32Array(nPix);
  const slopes = [];
  const slopesM = [];
  for (let sy = 0; sy < OUT_H; sy++) for (let sx = 0; sx < OUT_W; sx++) {
    const idx = sy * OUT_W + sx;
    if (!landMask[idx]) continue;
    const xl = sx > 0 && landMask[idx - 1] ? idx - 1 : idx;
    const xr = sx < OUT_W - 1 && landMask[idx + 1] ? idx + 1 : idx;
    const yu = sy > 0 && landMask[idx - OUT_W] ? idx - OUT_W : idx;
    const yd = sy < OUT_H - 1 && landMask[idx + OUT_W] ? idx + OUT_W : idx;
    const dx = xr !== xl ? (Hf[xr] - Hf[xl]) / ((xr - xl) / ppu) : 0;
    const dy = yd !== yu ? (Hf[yd] - Hf[yu]) / ((yd - yu) / ppu) : 0;
    gxs[idx] = dx; gys[idx] = dy;
    slopes.push(Math.hypot(dx, dy));
    if (RESTRAINED) {
      const md = (arr, a, b) => (b !== a ? (arr[b] - arr[a]) / ((b - a) / ppu) : 0);
      gxM[idx] = md(HfM, xl, xr);
      gyM[idx] = md(HfM, yu, yd);
      slopesM.push(Math.hypot(gxM[idx], gyM[idx]));
    }
  }
  slopes.sort((a, b) => a - b);
  const p80 = slopes[Math.floor(slopes.length * 0.8)] || 0.2;
  const K = (RESTRAINED ? 0.40 : 0.66) / Math.max(1e-6, p80);
  slopesM.sort((a, b) => a - b);
  const p80M = slopesM[Math.floor(slopesM.length * 0.8)] || 0.2;
  const KM = 0.55 / Math.max(1e-6, p80M);
  // 主光 NW + 补光 SE（EU4 地形是"亮"的：不靠把一半压黑来出立体）
  const L1 = [-0.55, -0.55, 0.63], L2 = [0.55, 0.55, 0.45];
  const n1 = Math.hypot(...L1), n2 = Math.hypot(...L2);
  L1[0] /= n1; L1[1] /= n1; L1[2] /= n1;
  L2[0] /= n2; L2[1] /= n2; L2[2] /= n2;
  const flat = 0.34 + 0.72 * L1[2] + 0.12 * L2[2];

  // 第三遍：材质 + 海拔/坡度覆盖（岩/雪）+ 微纹理 + 光照
  for (let sy = 0; sy < OUT_H; sy++) {
    const wy = oy + (sy + 0.5) / ppu;
    for (let sx = 0; sx < OUT_W; sx++) {
      const idx = sy * OUT_W + sx;
      const p = idx * 4;
      const wx = ox + (sx + 0.5) / ppu;
      const seaC = RESTRAINED ? restrainedSeaColor(seaTc[idx]) : terrainSeaColor(seaTc[idx]);
      const landAlpha = landAlphaArr[idx];
      const lakeA = smooth(clamp01((bilinearCell(wx, wy, lakeCell) - 0.25) / 0.5));
      if (landAlpha <= 0) {
        const c0 = lerp(seaC[0], LAKE_COL[0], lakeA);
        const c1 = lerp(seaC[1], LAKE_COL[1], lakeA);
        const c2 = lerp(seaC[2], LAKE_COL[2], lakeA);
        rgba[p] = c0 | 0; rgba[p + 1] = c1 | 0; rgba[p + 2] = c2 | 0; rgba[p + 3] = 255;
        continue;
      }
      const t = T[idx];
      // 高海拔压缩（2026-12-31 21:10）：t 上限从 1 压到 ~0.77 → 色带不走到深褐、山不“刻意高”
      const tC = t / (1 + 0.30 * t);
      const rough = matRough[idx];
      let base = [matCol[idx * 3], matCol[idx * 3 + 1], matCol[idx * 3 + 2]];
      if (RESTRAINED) {
        // 克制版（2026-12-31）：底色只用海拔分层设色（不绑 biome/climate）；20:57 画图打磨：
        //   硬分带 → 连续软过渡（sampleRamp），但色相仍取 HYPSO_LAND 那套亲切色。
        // 21:45 负海拔盆地：低于海平面的陆格用“浅盐洼”色带（不绑气候，只看 h 与海面的差）。
        //   22:0x 改：不再纯白（像雪），改浅灰沙色 [216,211,182] → 盆底 [198,198,170]，且从海面起
        //   1.2 个高度单位内平滑过渡（不出现硬边白块）。
        const depth = LOWER[idx];
        const baseQ = sampleRamp(HYPSO_LAND, tC);
        let hq = baseQ;
        if (depth > 0) {
          const d = clamp01(depth / 8);
          const a = smooth(clamp01(depth / 1.2));
          const salt = [lerp(216, 198, d), lerp(211, 198, d), lerp(182, 170, d)];
          hq = [lerp(baseQ[0], salt[0], a), lerp(baseQ[1], salt[1], a), lerp(baseQ[2], salt[2], a)];
        }
        base = [
          clamp(hq[0], 96, 208),
          clamp(hq[1], 96, 208),
          clamp(hq[2], 96, 208),
        ];
      }
      // 非气候地貌色（画图打磨，只从 h 算）：曲率符号 → 谷绿 / 脊浅岩
      let cN = 0;
      if (sx > 0 && sx < OUT_W - 1 && sy > 0 && sy < OUT_H - 1) {
        const lapM = HfM[idx - 1] + HfM[idx + 1] + HfM[idx - OUT_W] + HfM[idx + OUT_W] - 4 * HfM[idx];
        cN = clamp(lapM * 0.10, -1, 1);
      }
      if (RESTRAINED) {
        const valley = Math.max(0, cN), ridge = Math.max(0, -cN);
        if (valley > 0) base = [lerp(base[0], 138, 0.18 * valley), lerp(base[1], 166, 0.18 * valley), lerp(base[2], 116, 0.18 * valley)];
        if (ridge > 0) base = [lerp(base[0], 188, 0.22 * ridge), lerp(base[1], 182, 0.22 * ridge), lerp(base[2], 168, 0.22 * ridge)];
      }
      // 高山 → 岩；雪线以上 → 雪；陡坡 → 岩（EU4 的 terrain 类别同样按海拔/坡度分层）
      const rockHigh = RESTRAINED ? smooth((tC - 0.66) / 0.10) * 0.22 : smooth((t - 0.74) / 0.20) * 0.80;
      const snow = RESTRAINED ? 0 : smooth((t - 0.93) / 0.07) * 0.78;
      const slopeN = Math.hypot(gxs[idx], gys[idx]) / Math.max(1e-6, p80);
      const rock = RESTRAINED
        ? Math.min(0.7, rockHigh + 0.42 * smooth((slopeN - 1.30) / 1.1) + 0.12 * Math.max(0, -cN))
        : Math.min(1, rockHigh + 0.40 * smooth((slopeN - 1.15) / 1.0));
      const rockCol = RESTRAINED ? [160, 152, 140] : ROCK;
      const snowCol = RESTRAINED ? [232, 235, 238] : SNOW;
      if (rock > 0) base = [lerp(base[0], rockCol[0], rock), lerp(base[1], rockCol[1], rock), lerp(base[2], rockCol[2], rock)];
      if (snow > 0) base = [lerp(base[0], snowCol[0], snow), lerp(base[1], snowCol[1], snow), lerp(base[2], snowCol[2], snow)];
      // 微纹理（确定性 fbm，按材质粗糙度/岩性加权；亮度调制为主，不刷亮点）
      const texA = fbm(wx / 5.0, wy / 5.0, 101, 3);
      const texB = fbm(wx / 1.9, wy / 1.9, 131, 2);
      const ridged = (1 - Math.abs(fbm(wx / 3.2, wy / 3.2, 151, 2))) - 0.35;
      const texMul = RESTRAINED
        ? 1 + (0.04 * texA + 0.02 * texB) * Math.max(0.25, rough) + 0.02 * rock * ridged
        : 1 + (0.14 * texA + 0.07 * texB) * Math.max(0.25, rough) + 0.12 * rock * ridged;
      // 法线光照
      const nx = -gxs[idx] * K, ny = -gys[idx] * K;
      const nz = 1, nl = Math.hypot(nx, ny, nz);
      const lam1 = Math.max(0, (nx * L1[0] + ny * L1[1] + nz * L1[2]) / nl);
      const lam2 = Math.max(0, (nx * L2[0] + ny * L2[1] + nz * L2[2]) / nl);
      let lit;
      if (RESTRAINED) {
        // 多尺度明暗（画图打磨）：大坡面做主光（±0.27），细沟只留弱一层（±0.09）
        const lx = -gxM[idx] * KM, ly = -gyM[idx] * KM;
        const ll = Math.hypot(lx, ly, 1);
        const lm1 = Math.max(0, (lx * L1[0] + ly * L1[1] + L1[2]) / ll);
        const lm2 = Math.max(0, (lx * L2[0] + ly * L2[1] + L2[2]) / ll);
        const hiDamp = 1 - 0.30 * t;   // 山越高明暗越收（不“刻意高”）
        lit = 1 + hiDamp * (0.27 * (lm1 - 0.629) + 0.06 * (lm2 - 0.501) + 0.09 * (lam1 - 0.629));
        lit *= 0.99 + 0.02 * t;
        if (sx > 0 && sx < OUT_W - 1 && sy > 0 && sy < OUT_H - 1) {
          const lapM = HfM[idx - 1] + HfM[idx + 1] + HfM[idx - OUT_W] + HfM[idx + OUT_W] - 4 * HfM[idx];
          lit *= 1 + clamp(lapM * 0.03, -0.04, 0.03);
        }
        lit = clamp(lit, 0.80, 1.18);
      } else {
        lit = (0.34 + 0.72 * lam1 + 0.12 * lam2) / flat;
        lit *= 0.96 + 0.10 * t;
        if (sx > 0 && sx < OUT_W - 1 && sy > 0 && sy < OUT_H - 1) {
          const lap = Hf[idx - 1] + Hf[idx + 1] + Hf[idx - OUT_W] + Hf[idx + OUT_W] - 4 * Hf[idx];
          lit *= 1 + clamp(lap * 0.06, -0.08, 0.06);
        }
        lit = clamp(lit, 0.48, 1.32);
      }
      let r = base[0] * texMul * lit, gg = base[1] * texMul * lit, bb = base[2] * texMul * lit;
      if (lakeA > 0) {
        r = lerp(r, LAKE_COL[0], lakeA); gg = lerp(gg, LAKE_COL[1], lakeA); bb = lerp(bb, LAKE_COL[2], lakeA);
      }
      if (landAlpha < 1) {
        r = lerp(seaC[0], r, landAlpha); gg = lerp(seaC[1], gg, landAlpha); bb = lerp(seaC[2], bb, landAlpha);
      }
      rgba[p] = clamp(r, 0, 255); rgba[p + 1] = clamp(gg, 0, 255); rgba[p + 2] = clamp(bb, 0, 255); rgba[p + 3] = 255;
    }
  }
  return { rgba, landMask, K, p80 };
}

// ── 陆地高频能量（同前；node 3×3 高斯口径）─────────────────────────────────
function highFrequency(rgba, landMask) {
  const lum = new Float32Array(nPix);
  for (let i = 0; i < nPix; i++) lum[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  const tmp = new Float32Array(nPix);
  for (let y = 0; y < OUT_H; y++) for (let x = 0; x < OUT_W; x++) {
    const i = y * OUT_W + x;
    const l = lum[x > 0 ? i - 1 : i], c = lum[i], r = lum[x < OUT_W - 1 ? i + 1 : i];
    tmp[i] = (l + 2 * c + r) / 4;
  }
  let tot = 0, cnt = 0;
  for (let y = 1; y < OUT_H - 1; y += 2) for (let x = 1; x < OUT_W - 1; x += 2) {
    const i = y * OUT_W + x;
    if (!landMask[i]) continue;
    const blur = (tmp[i - OUT_W] + 2 * tmp[i] + tmp[i + OUT_W]) / 4;
    tot += Math.abs(lum[i] - blur);
    cnt++;
  }
  return { hf: cnt ? tot / cnt : 0, samples: cnt };
}

// ── 跑 ────────────────────────────────────────────────────────────────────
const t0 = Date.now();
const before = renderBefore();
const tBefore = Date.now() - t0;
const t1 = Date.now();
const after = renderAfter();
const tAfter = Date.now() - t1;

const mask = after.landMask;
const hfBefore = highFrequency(before, mask);
const hfAfter = highFrequency(after.rgba, mask);
writePng(path.join(HERE, `${TAG}-before-fit.png`), before, OUT_W, OUT_H);
writePng(path.join(HERE, `${TAG}-after-fit.png`), after.rgba, OUT_W, OUT_H);
const maskRgba = new Uint8Array(nPix * 4);
for (let i = 0; i < nPix; i++) {
  const v = mask[i] ? 255 : 0;
  maskRgba[i * 4] = v; maskRgba[i * 4 + 1] = v; maskRgba[i * 4 + 2] = v; maskRgba[i * 4 + 3] = 255;
}
writePng(path.join(HERE, `${TAG}-landmask-fit.png`), maskRgba, OUT_W, OUT_H);

const biomeHist = {};
if (biome) for (let i = 0; i < biome.length; i++) biomeHist[biome[i]] = (biomeHist[biome[i]] || 0) + 1;
// 负海拔盆地读数（2026-12-31）：depression 通道 + 原始 h 的最低值
const basinInfo = { cells: 0, minHeight: null };
if (Array.isArray(hm.depression)) {
  for (let i = 0; i < hm.depression.length; i++) {
    if (!hm.depression[i]) continue;
    basinInfo.cells++;
    const hv = h[i] || 0;
    if (basinInfo.minHeight === null || hv < basinInfo.minHeight) basinInfo.minHeight = hv;
  }
}
const metrics = {
  route: '问卷 1231-sitian-terrain-route · R1=B（EU4 路线 2D）/ R2=A（边界放开）',
  data: path.relative(ROOT, projFile).replace(/\\/g, '/'),
  coastMode: COAST_MODE,
  heightmap: { cellsX: cols, cellsY: rows, spacing: Number(spacing.toFixed(4)), cells: cols * rows, channels: Object.keys(hm).filter((k) => !['h', 'grid'].includes(k)) },
  output: { w: OUT_W, h: OUT_H, pxPerWorldUnit: Number(ppu.toFixed(4)), zoom: 'fit' },
  landHeight: { p2: spanLo, p98: spanHi, seaLevel },
  inlandBasin: basinInfo,
  smoothPasses: SMOOTH_PASSES,
  biomeHist,
  before: { hf: Number(hfBefore.hf.toFixed(2)), samples: hfBefore.samples, ms: tBefore },
  after: { hf: Number(hfAfter.hf.toFixed(2)), samples: hfAfter.samples, ms: tAfter, normalK: Number(after.K.toFixed(4)), slopeP80: Number(after.p80.toFixed(4)) },
};
fs.writeFileSync(path.join(HERE, `metrics-${TAG}.json`), JSON.stringify(metrics, null, 2), 'utf8');
console.log(JSON.stringify(metrics, null, 2));
