#!/usr/bin/env node
/**
 * build/round-1232-terrain-redo/sample_terrain.mjs
 *
 * 历史剧本救活 P1 · 地形样机（原型，不进产品源码）2026-12-31
 *
 * 目的：给筹划"地形诊断 → 一张地形样图你点头"提供第一张样图 + 数字。
 * 数据：sample/示例世界.sitian（示例项目，heightmap 196×122；只有 h，没有 biome/terrain 通道）。
 * 机位：适屏（地图世界矩形 1600×996 → 输出 1280×796 像素，0.8 px/世界单位）。
 *
 * 输出：
 *   before-fit.png  —— 复刻当前产品 `height` 档口径（逐格 HYPSO 色带 + 双线性放大 + 逐格 shade=0
 *                      + 等高线 6 单位压暗 12% + 海深收敛），数据与代码口径照 heightmapRaster.js。
 *   after-fit.png   —— 逐像素候选：bicubic 高度 + 逐像素法线光照 + 多尺度确定性微起伏 + 连续设色。
 *   landmask-fit.png—— 陆地掩膜（白=陆），给 measure_hf.py 量"陆地高频能量"用。
 *   metrics.json    —— 数据维度、陆地高度分位、斜率统计、陆地高频能量（before/after）。
 *
 * 口径对照：refs/SOURCES.md §三（EU4 heightmap 5632×2048 + world_normal 法线光照；
 *   陆地高频能量 3.13~8.34，1444 欧洲 7.14；司天 12-11 实测 3.2）。
 * 不做什么：不改产品源码、不写 .sitian、不接 store/UI；EU4 地形资产管线不做（筹划口径）。
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT_W = 1280;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => { const u = clamp01(t); return u * u * (3 - 2 * u); };
const lerp = (a, b, t) => a + (b - a) * t;

function hexRgb(hex) {
  const s = hex[0] === '#' ? hex.slice(1) : hex;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

// ── PNG（RGBA，无滤波）────────────────────────────────────────────────────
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
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
}

// ── 读数据 ────────────────────────────────────────────────────────────────
const projFile = path.join(ROOT, 'sample', '示例世界.sitian');
const proj = JSON.parse(fs.readFileSync(projFile, 'utf8'));
const baseMap = Object.values(proj.scenarios.baseMaps)[0];
const hm = baseMap.heightmap;
const g = hm.grid;
const cols = g.cellsX | 0, rows = g.cellsY | 0;
const spacing = Number(g.spacing);
const h = hm.h;
const seaLevel = 20;
const p0 = g.points[0];
const ox = p0[0] - spacing / 2, oy = p0[1] - spacing / 2;
const worldW = cols * spacing, worldH = rows * spacing;
const ppu = OUT_W / worldW;
const OUT_H = Math.round(worldH * ppu);
const nPix = OUT_W * OUT_H;

// 海平面/陆地高度分位（与 landHeightSpan 同口径：p2/p98）
const landVals = [];
for (let i = 0; i < h.length; i++) if (h[i] >= seaLevel) landVals.push(h[i]);
landVals.sort((a, b) => a - b);
const q = (p) => landVals[Math.min(landVals.length - 1, Math.floor(landVals.length * p))];
const spanLo = q(0.02), spanHi = q(0.98);

// ── 色带与海色（照 heightmapRaster.js 的值）───────────────────────────────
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
function sampleRamp(list, t) {
  const u = clamp01(t);
  if (u <= 0) return list[0];
  if (u >= 1) return list[list.length - 1];
  const f = u * (list.length - 1);
  const i = Math.floor(f);
  const k = f - i;
  const a = list[i], b = list[i + 1] || a;
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}
function landBandIndex(t) {
  const v = clamp01(t);
  let idx = 0;
  for (let i = 0; i < HYPSO_BANDS.length; i++) if (v >= HYPSO_BANDS[i]) idx = i;
  return Math.min(HYPSO_LAND.length - 1, idx);
}

// ── 海深场（简化同源：chamfer 距离 → p70 → 1-exp）─────────────────────────
function chamferDistance(n, C, R, isSource) {
  const FAR = 1e9;
  const D2 = Math.SQRT2;
  const dist = new Float32Array(n).fill(FAR);
  for (let i = 0; i < n; i++) if (isSource(i)) dist[i] = 0;
  for (let y = 0; y < R; y++) {
    for (let x = 0; x < C; x++) {
      const i = y * C + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) {
        d = Math.min(d, dist[i - C] + 1);
        if (x > 0) d = Math.min(d, dist[i - C - 1] + D2);
        if (x < C - 1) d = Math.min(d, dist[i - C + 1] + D2);
      }
      dist[i] = d;
    }
  }
  for (let y = R - 1; y >= 0; y--) {
    for (let x = C - 1; x >= 0; x--) {
      const i = y * C + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x < C - 1) d = Math.min(d, dist[i + 1] + 1);
      if (y < R - 1) {
        d = Math.min(d, dist[i + C] + 1);
        if (x < C - 1) d = Math.min(d, dist[i + C + 1] + D2);
        if (x > 0) d = Math.min(d, dist[i + C - 1] + D2);
      }
      dist[i] = d;
    }
  }
  return dist;
}
const seaDist = chamferDistance(cols * rows, cols, rows, (i) => (h[i] || 0) >= seaLevel);
const dvals = [];
for (let i = 0; i < seaDist.length; i++) if (seaDist[i] > 0 && seaDist[i] < 1e8) dvals.push(seaDist[i]);
dvals.sort((a, b) => a - b);
const seaRef = Math.max(2, dvals[Math.floor(dvals.length * 0.7)] || 2);
const seaT = new Float32Array(cols * rows);
for (let i = 0; i < seaT.length; i++) {
  if (seaDist[i] > 0 && seaDist[i] < 1e8) seaT[i] = 1 - Math.exp(-seaDist[i] / seaRef);
}

// ── 格采样（同 buildSmoothRaster 的 uniform grid 口径）────────────────────
function gridFrac(wx, wy) {
  let fc = (wx - ox) / spacing - 0.5;
  let fr = (wy - oy) / spacing - 0.5;
  fc = clamp(fc, 0, cols - 1);
  fr = clamp(fr, 0, rows - 1);
  const c0 = Math.floor(fc), r0 = Math.floor(fr);
  return { c0, r0, c1: Math.min(cols - 1, c0 + 1), r1: Math.min(rows - 1, r0 + 1), tc: fc - c0, tr: fr - r0 };
}
const H_AT = (c, r, arr = h) => arr[clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)] || 0;

// 源高度的轻度高斯（σ≈1 格；[1,4,6,4,1]/16，可分离，边界钳位）——
// 2026-12-31 实测：源 h 逐格有抖动，直接逐像素取法线会把它放大成"黑点/砂纸"（TERRAIN_DETAIL=0 也还在），
// 所以取法线/设色前先滤掉格级噪声；海陆掩膜仍用**原始** h 的双线性值（海岸位置不跟着动）。
function smoothGrid(src, C, R, passes = 1) {
  const w = [1, 4, 6, 4, 1];
  const ws = 16;
  let cur = src;
  for (let p = 0; p < passes; p++) {
    const tmp = new Float32Array(C * R);
    for (let y = 0; y < R; y++) {
      for (let x = 0; x < C; x++) {
        let s = 0;
        for (let k = -2; k <= 2; k++) s += (cur[y * C + clamp(x + k, 0, C - 1)] || 0) * w[k + 2];
        tmp[y * C + x] = s / ws;
      }
    }
    const out = new Float32Array(C * R);
    for (let y = 0; y < R; y++) {
      for (let x = 0; x < C; x++) {
        let s = 0;
        for (let k = -2; k <= 2; k++) s += tmp[clamp(y + k, 0, R - 1) * C + x] * w[k + 2];
        out[y * C + x] = s / ws;
      }
    }
    cur = out;
  }
  return cur;
}
const hSm = smoothGrid(h, cols, rows, 1);

// ── BEFORE：复刻当前 height 档（逐格色 → 双线性；等高线；海深收敛）────────
function cellRgb(i) {
  const hs = h[i] || 0;
  if (hs < seaLevel) return terrainSeaColor(seaT[i]);
  const t = clamp01((hs - spanLo) / Math.max(1e-6, spanHi - spanLo));
  return HYPSO_LAND[landBandIndex(t)];
}
const cellCol = new Uint8Array(cols * rows * 3);
for (let i = 0; i < cols * rows; i++) {
  const c = cellRgb(i);
  cellCol[i * 3] = c[0] | 0; cellCol[i * 3 + 1] = c[1] | 0; cellCol[i * 3 + 2] = c[2] | 0;
}
function renderBefore() {
  const rgba = new Uint8Array(nPix * 4);
  const vv = new Float32Array(nPix);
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
      const h00 = h[f.r0 * cols + f.c0] || 0, h01 = h[f.r0 * cols + f.c1] || 0;
      const h10 = h[f.r1 * cols + f.c0] || 0, h11 = h[f.r1 * cols + f.c1] || 0;
      vv[sy * OUT_W + sx] = lerp(lerp(h00, h01, f.tc), lerp(h10, h11, f.tc), f.tr);
      const p = (sy * OUT_W + sx) * 4;
      rgba[p] = clamp(rr, 0, 255); rgba[p + 1] = clamp(gg, 0, 255); rgba[p + 2] = clamp(bb, 0, 255); rgba[p + 3] = 255;
    }
  }
  // 等高线：按整档跳变压暗 0.88（与 contourRows 同口径）
  for (let sy = 0; sy < OUT_H; sy++) {
    for (let sx = 0; sx < OUT_W; sx++) {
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
  }
  return rgba;
}

// ── AFTER：逐像素候选 ─────────────────────────────────────────────────────
// 连续设色（比 HYPSO_LAND 更饱和、绿→麦→褐→灰白；明暗全交给光照）
const AFTER_RAMP = [
  [0.00, hexRgb('#809e6c')],
  [0.16, hexRgb('#8aa871')],
  [0.34, hexRgb('#9fb47c')],
  [0.50, hexRgb('#b7bb83')],
  [0.66, hexRgb('#b8a67d')],
  [0.80, hexRgb('#a58d70')],
  [0.88, hexRgb('#8f8a7e')],
  [0.95, hexRgb('#989489')],
  [1.00, hexRgb('#a19d92')],
];
function afterRamp(t) {
  const v = clamp01(t);
  for (let i = 0; i < AFTER_RAMP.length - 1; i++) {
    const [t0, a] = AFTER_RAMP[i];
    const [t1, b] = AFTER_RAMP[i + 1];
    if (v <= t1) {
      const k = (v - t0) / (t1 - t0);
      return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
    }
  }
  return AFTER_RAMP[AFTER_RAMP.length - 1][1];
}
// 确定性值噪声（无 Math.random；固定 seed）
function hash2(ix, iy, seed) {
  let n = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695040);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return ((n >>> 0) / 4294967296) * 2 - 1;
}
function vnoise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}
function fbm(x, y, seed, oct) {
  let sum = 0, amp = 1, freq = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    sum += amp * vnoise(x * freq, y * freq, seed + o * 131);
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;   // ≈ [-0.7, 0.7]
}
function cubicW(t) { // Catmull-Rom
  const t2 = t * t, t3 = t2 * t;
  return [(-t + 2 * t2 - t3) / 2, (2 - 5 * t2 + 3 * t3) / 2, (t + 4 * t2 - 3 * t3) / 2, (-t2 + t3) / 2];
}
function bicubicH(wx, wy, arr = hSm) {
  const fc = (wx - ox) / spacing - 0.5;
  const fr = (wy - oy) / spacing - 0.5;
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

function renderAfter() {
  const rgba = new Uint8Array(nPix * 4);
  const landMask = new Uint8Array(nPix);
  const Hf = new Float32Array(nPix);
  const Hbase = new Float32Array(nPix);
  const Hraw = new Float32Array(nPix);
  const T = new Float32Array(nPix);
  const seaTc = new Float32Array(nPix);

  // 第一遍：高度（bicubic）+ 微起伏 + 连续设色基准 + 陆地掩膜（海陆以双线性 h 的 18.5..21 羽化）
  for (let sy = 0; sy < OUT_H; sy++) {
    const wy = oy + (sy + 0.5) / ppu;
    for (let sx = 0; sx < OUT_W; sx++) {
      const wx = ox + (sx + 0.5) / ppu;
      const idx = sy * OUT_W + sx;
      const hb = bicubicH(wx, wy);
      const hbl = bilinearH(wx, wy);
      Hbase[idx] = hb;
      Hraw[idx] = hbl;
      seaTc[idx] = seaCellInterp(wx, wy);
      const landAlpha = smooth((hbl - 18.5) / 2.5);
      landMask[idx] = landAlpha > 0.5 ? 1 : 0;
      const t = clamp01((hb - spanLo) / Math.max(1e-6, spanHi - spanLo));
      T[idx] = t;
      // 微起伏（第三版，2026-12-31）：只走**光滑多尺度 fBm**（振幅随频率收敛），不要 ridged/abs 尖点
      // —— 第三版之前试过 ridged + 细噪声：图上变成"砂纸/点状噪点"（HF 6.79 但丑），已弃。
      const wxw = wx + 6.0 * fbm(wx / 46, wy / 46, 3, 2);
      const wyw = wy + 6.0 * fbm(wx / 46 + 17.3, wy / 46 - 9.1, 5, 2);
      const big = fbm(wxw / 42, wyw / 42, 11, 3);
      const hills = fbm(wxw / 16, wyw / 16, 23, 3);
      const mid = fbm(wxw / 7.5, wyw / 7.5, 31, 2);
      const reliefAmp = 0.30 + 0.70 * t;   // 低地弱、山地强
      // 数据边界（1.6 格内）把微起伏收掉：否则贴边的陆格会出暗边/方块（第一版实测）
      const dc = Math.min(wx - ox, ox + worldW - wx, wy - oy, oy + worldH - wy) / spacing;
      const borderFade = smooth(dc / 1.6);
      // 诊断口：TERRAIN_DETAIL=0 关掉合成微起伏（只看源高度 + 法线光照）
      const detailScale = Number(process.env.TERRAIN_DETAIL ?? 0);
      Hf[idx] = hb + detailScale * (2.2 * big + 1.30 * hills + 0.45 * mid) * reliefAmp * borderFade;
    }
  }
  // 第二遍：逐像素法线 + 光照 + 连续设色
  const gxs = new Float32Array(nPix), gys = new Float32Array(nPix);
  const slopes = [];
  for (let sy = 0; sy < OUT_H; sy++) {
    for (let sx = 0; sx < OUT_W; sx++) {
      const idx = sy * OUT_W + sx;
      if (!landMask[idx]) continue;
      const xl = sx > 0 && landMask[idx - 1] ? idx - 1 : idx;
      const xr = sx < OUT_W - 1 && landMask[idx + 1] ? idx + 1 : idx;
      const yu = sy > 0 && landMask[idx - OUT_W] ? idx - OUT_W : idx;
      const yd = sy < OUT_H - 1 && landMask[idx + OUT_W] ? idx + OUT_W : idx;
      const dx = (xr !== xl) ? (Hf[xr] - Hf[xl]) / ((xr - xl) / ppu) : 0;
      const dy = (yd !== yu) ? (Hf[yd] - Hf[yu]) / ((yd - yu) / ppu) : 0;
      gxs[idx] = dx; gys[idx] = dy;
      slopes.push(Math.hypot(dx, dy));
    }
  }
  slopes.sort((a, b) => a - b);
  const p80 = slopes[Math.floor(slopes.length * 0.8)] || 0.2;
  const K = 0.62 / Math.max(1e-6, p80);           // 把常见坡度的法线倾角定到 ~0.55
  // 光从左上（NW）来：L = normalize(-0.55, -0.55, 0.63)
  const L = [-0.55, -0.55, 0.63];
  const Llen = Math.hypot(L[0], L[1], L[2]);
  L[0] /= Llen; L[1] /= Llen; L[2] /= Llen;

  for (let sy = 0; sy < OUT_H; sy++) {
    const wy = oy + (sy + 0.5) / ppu;
    for (let sx = 0; sx < OUT_W; sx++) {
      const idx = sy * OUT_W + sx;
      const p = idx * 4;
      const wx = ox + (sx + 0.5) / ppu;
      const seaC = terrainSeaColor(seaTc[idx]);
      const landAlpha = smooth((bilinearH(wx, wy) - 18.5) / 2.5);
      if (landAlpha <= 0) {
        rgba[p] = seaC[0] | 0; rgba[p + 1] = seaC[1] | 0; rgba[p + 2] = seaC[2] | 0; rgba[p + 3] = 255;
        continue;
      }
      const t = T[idx];
      // 第二版（2026-12-31 用户反馈）：保留改前“分层设色”的亲切色带（HYPSO_LAND 7 档），不加岩石化灰褐
      const base = HYPSO_LAND[landBandIndex(t)];
      // 法线光照
      const nx = -gxs[idx] * K, ny = -gys[idx] * K, nz = 1;
      const nlen = Math.hypot(nx, ny, nz);
      const lam = Math.max(0, (nx * L[0] + ny * L[1] + nz * L[2]) / nlen);
      // 轻山体明暗：平地为 1.0，只给 ±0.4 的柔和起伏（不压成“沙盘模型”的强对比）
      let lit = 1 + 0.42 * (lam - 0.63);
      lit *= 0.97 + 0.06 * t;
      // 谷地 AO：二阶差分负（凹）压暗
      if (sx > 0 && sx < OUT_W - 1 && sy > 0 && sy < OUT_H - 1) {
        const lap = Hf[idx - 1] + Hf[idx + 1] + Hf[idx - OUT_W] + Hf[idx + OUT_W] - 4 * Hf[idx];
        lit *= 1 + clamp(lap * 0.04, -0.04, 0.03);
      }
      lit = clamp(lit, 0.80, 1.16);
      let r = base[0] * lit, gg = base[1] * lit, bb = base[2] * lit;
      // 海陆羽化
      if (landAlpha < 1) {
        r = lerp(seaC[0], r, landAlpha); gg = lerp(seaC[1], gg, landAlpha); bb = lerp(seaC[2], bb, landAlpha);
      }
      rgba[p] = clamp(r, 0, 255); rgba[p + 1] = clamp(gg, 0, 255); rgba[p + 2] = clamp(bb, 0, 255); rgba[p + 3] = 255;
    }
  }
  // 等高线（保留改前的亲切“地形图”感）：按整档跳变压暗 10%（6 单位一档，只压陆地）
  for (let sy = 0; sy < OUT_H; sy++) {
    for (let sx = 0; sx < OUT_W; sx++) {
      const idx = sy * OUT_W + sx;
      if (!landMask[idx]) continue;
      const band = Math.floor(Hraw[idx] / 6);
      let edge = false;
      if (sx > 0 && landMask[idx - 1] && Math.floor(Hraw[idx - 1] / 6) !== band) edge = true;
      if (!edge && sy > 0 && landMask[idx - OUT_W] && Math.floor(Hraw[idx - OUT_W] / 6) !== band) edge = true;
      if (!edge) continue;
      const p = idx * 4;
      rgba[p] = clamp(rgba[p] * 0.90, 0, 255);
      rgba[p + 1] = clamp(rgba[p + 1] * 0.90, 0, 255);
      rgba[p + 2] = clamp(rgba[p + 2] * 0.90, 0, 255);
    }
  }
  return { rgba, landMask, K, p80 };
}
function seaCellInterp(wx, wy) {
  const f = gridFrac(wx, wy);
  const s00 = seaT[f.r0 * cols + f.c0], s01 = seaT[f.r0 * cols + f.c1];
  const s10 = seaT[f.r1 * cols + f.c0], s11 = seaT[f.r1 * cols + f.c1];
  return lerp(lerp(s00, s01, f.tc), lerp(s10, s11, f.tc), f.tr);
}

// ── 陆地高频能量（灰度；3×3 高斯近似 [1,2,1]×[1,2,1]/16；每 2 像素采样；只算陆地）──
function highFrequency(rgba, landMask) {
  const lum = new Float32Array(nPix);
  for (let i = 0; i < nPix; i++) {
    lum[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  }
  const tmp = new Float32Array(nPix);
  for (let y = 0; y < OUT_H; y++) {
    for (let x = 0; x < OUT_W; x++) {
      const i = y * OUT_W + x;
      const l = lum[x > 0 ? i - 1 : i], c = lum[i], r = lum[x < OUT_W - 1 ? i + 1 : i];
      tmp[i] = (l + 2 * c + r) / 4;
    }
  }
  let tot = 0, cnt = 0;
  for (let y = 1; y < OUT_H - 1; y += 2) {
    for (let x = 1; x < OUT_W - 1; x += 2) {
      const i = y * OUT_W + x;
      if (!landMask[i]) continue;
      const up = tmp[i - OUT_W], dn = tmp[i + OUT_W];
      const blur = (up + 2 * tmp[i] + dn) / 4;
      tot += Math.abs(lum[i] - blur);
      cnt++;
    }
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

// before 的陆地掩膜：用 h>=20（双线性）——与 after 同一条海陆判据
const beforeMask = new Uint8Array(nPix);
for (let sy = 0; sy < OUT_H; sy++) {
  for (let sx = 0; sx < OUT_W; sx++) {
    const wx = ox + (sx + 0.5) / ppu, wy = oy + (sy + 0.5) / ppu;
    beforeMask[sy * OUT_W + sx] = bilinearH(wx, wy) >= seaLevel ? 1 : 0;
  }
}
const hfBefore = highFrequency(before, beforeMask);
const hfAfter = highFrequency(after.rgba, after.landMask);

writePng(path.join(HERE, 'before-fit.png'), before, OUT_W, OUT_H);
writePng(path.join(HERE, 'after-fit.png'), after.rgba, OUT_W, OUT_H);
// 掩膜 PNG（白=陆）
const maskRgba = new Uint8Array(nPix * 4);
for (let i = 0; i < nPix; i++) {
  const v = after.landMask[i] ? 255 : 0;
  maskRgba[i * 4] = v; maskRgba[i * 4 + 1] = v; maskRgba[i * 4 + 2] = v; maskRgba[i * 4 + 3] = 255;
}
writePng(path.join(HERE, 'landmask-fit.png'), maskRgba, OUT_W, OUT_H);

const metrics = {
  data: 'sample/示例世界.sitian',
  heightmap: { cellsX: cols, cellsY: rows, spacing: Number(spacing.toFixed(4)), cells: cols * rows, channels: Object.keys(hm).filter((k) => k !== 'h' && k !== 'grid') },
  output: { w: OUT_W, h: OUT_H, pxPerWorldUnit: Number(ppu.toFixed(4)), zoom: 'fit' },
  landHeight: { p2: spanLo, p98: spanHi, seaLevel },
  before: { hf: Number(hfBefore.hf.toFixed(2)), samples: hfBefore.samples, ms: tBefore },
  after: { hf: Number(hfAfter.hf.toFixed(2)), samples: hfAfter.samples, ms: tAfter, normalK: Number(after.K.toFixed(4)), slopeP80: Number(after.p80.toFixed(4)) },
  target: { note: 'EU4 实测陆地高频能量 3.13~8.34（1444 欧洲 7.14）；司天 2026-12-11 实测 3.2；目标 >= 6.5', goal: 6.5 },
};
fs.writeFileSync(path.join(HERE, 'metrics.json'), JSON.stringify(metrics, null, 2), 'utf8');
console.log(JSON.stringify(metrics, null, 2));
