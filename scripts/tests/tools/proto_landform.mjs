#!/usr/bin/env node
/**
 * proto_landform.mjs — “省形状换代”（D-275 C）的**形状原型**，第一版。
 *
 * 目标不是产品代码，而是**尽快拿到一张能判断方向的图**：
 *   噪声地形 → 海岸线 → 按坡度/山脊长出来的省界（不是等面积 Voronoi）→ 300 个连续势力 → 邻接图着色。
 * 产物是 label 栅格 + 高度 + 归属的 JSON，由 `render_landform_preview.py` 画成 PNG 看效果。
 *
 * 口径（与产品现有生成器的差别）：
 *   · 现在的省 = “格网标签 → 轮廓 → Chaikin”，本质是等面积拼块；
 *   · 这里 = 先有地形，再按**地形代价**从种子生长，省界天然贴山脊/河谷，大小随地形不等。
 *
 * 用法：
 *   node scripts/tests/tools/proto_landform.mjs [--seed 7] [--w 900] [--h 560] [--provinces 5000] [--polities 300]
 * 产物：
 *   build/province-gen/scene.json   （w/h/height/label/owner/polities/palette/统计）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return v == null || v.startsWith('--') ? true : v;
}

const SEED = Number(arg('seed', 7)) | 0;
const W = Math.max(64, Number(arg('w', 900)) | 0);
const H = Math.max(48, Number(arg('h', 560)) | 0);
const N_PROV = Math.max(8, Number(arg('provinces', 5000)) | 0);
const N_POL = Math.max(2, Number(arg('polities', 300)) | 0);
// 势力规模分布（2026-12-09，用户裁决：“先 D，做成生成世界时的可选参数，默认 2.0”）
//   · α > 0 → 幂律：抽 w = U^(-1/α) 再按权重把陆地预算分下去（少数大国 + 长尾小国）；
//   · α <= 0 / 传 off → 旧口径（对数正态，3..60 省，几乎等高），用于复现历史产物。
const POLITY_ALPHA = Number(arg('polity-alpha', 2.0));
// 幂律口径先种 N_SEED 个“酋邦”再吞并到 N_POL（见下面的 3c 段）；旧口径种子数就是势力数。
// `--polity-seeds N`：种子倍数，这才是**真正决定尾巴有多重**的旋钮（吞并次数 = N_SEED - N_POL）。
const SEED_RATIO = Math.max(1, Number(arg('polity-seeds', 6)) || 6);
const N_SEED = POLITY_ALPHA > 0 ? Math.round(N_POL * SEED_RATIO) : N_POL;
const LAND_FRACTION = Number(arg('land', 0.46));

// ── 随机与噪声（值噪声 + 平滑插值，纯函数、可复现）──────────────────────────
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED * 7919 + 17);

function hash2(ix, iy, s) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
function vnoise(x, y, s) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = smooth(fx), v = smooth(fy);
  const a = hash2(ix, iy, s), b = hash2(ix + 1, iy, s);
  const c = hash2(ix, iy + 1, s), d = hash2(ix + 1, iy + 1, s);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
function fbm(x, y, s, oct = 6) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f, s + i * 131);
    norm += amp; amp *= 0.5; f *= 2.02;
  }
  return sum / norm;
}

// ── 1. 高度场：域扭曲 fBm + 大陆遮罩 ────────────────────────────────────────
const height = new Float32Array(W * H);
const centers = [
  { cx: 0.36, cy: 0.46, rx: 0.42, ry: 0.34 },
  { cx: 0.66, cy: 0.55, rx: 0.40, ry: 0.36 },
  { cx: 0.52, cy: 0.24, rx: 0.26, ry: 0.20 },
  { cx: 0.18, cy: 0.72, rx: 0.20, ry: 0.16 },
];
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / Math.max(1e-9, b - a)));
  return t * t * (3 - 2 * t);
};
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const nx = x / W, ny = y / H;
    const wx = fbm(nx * 3.1 + 11.3, ny * 3.1 + 3.7, SEED + 1) - 0.5;
    const wy = fbm(nx * 3.1 + 7.9, ny * 3.1 + 19.2, SEED + 2) - 0.5;
    const sx = nx + wx * 0.28, sy = ny + wy * 0.28;
    let mask = -1e9;
    for (const c of centers) {
      const dx = (sx - c.cx) / c.rx, dy = (sy - c.cy) / c.ry;
      mask = Math.max(mask, 1 - (dx * dx + dy * dy));
    }
    // 大陆基底 + 山系（低频遮罩 × 中频脊）——先有大山脉，再加细节
    const base = fbm(sx * 4.2, sy * 4.2, SEED + 3, 5);
    const ridge = 1 - Math.abs(fbm(sx * 7.0 + 4.2, sy * 7.0 + 8.8, SEED + 4, 4) * 2 - 1);
    const mountainMask = smoothstep(0.46, 0.78, fbm(sx * 2.4 + 13.1, sy * 2.4 + 5.7, SEED + 9, 4));
    let v = base * 0.55 + ridge * 0.12 + mask * 0.62 - 0.30 + mountainMask * 0.20;
    v += (fbm(sx * 16, sy * 16, SEED + 5, 3) - 0.5) * 0.025;   // 细节（别太碎）
    height[y * W + x] = v;
  }
}

// 按分位数定海岸线（保证陆地占比可控）
function quantile(arr, q) {
  const a = Float32Array.from(arr);
  a.sort();
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))))];
}
const seaLevel = quantile(height, 1 - LAND_FRACTION);
const land = new Uint8Array(W * H);
let landCount = 0;
for (let i = 0; i < height.length; i++) if (height[i] > seaLevel) { land[i] = 1; landCount++; }

// 高度归一到 0..1（海面以下压到 0..0.35，陆地 0.35..1）
let hMin = Infinity, hMax = -Infinity;
for (let i = 0; i < height.length; i++) { if (height[i] < hMin) hMin = height[i]; if (height[i] > hMax) hMax = height[i]; }
const hn = new Float32Array(W * H);
for (let i = 0; i < height.length; i++) {
  if (land[i]) {
    const t = (height[i] - seaLevel) / Math.max(1e-9, hMax - seaLevel);
    hn[i] = 0.35 + 0.65 * Math.min(1, Math.max(0, t));
  } else {
    const t = (height[i] - hMin) / Math.max(1e-9, seaLevel - hMin);
    hn[i] = 0.34 * Math.min(1, Math.max(0, t));
  }
}

// 坡度（用于生长代价：省界优先落在陡坡/山脊）
const slope = new Float32Array(W * H);
for (let y = 1; y < H - 1; y++) {
  for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const gx = Math.abs(hn[i + 1] - hn[i - 1]);
    const gy = Math.abs(hn[i + W] - hn[i - W]);
    slope[i] = gx + gy;
  }
}

// ── 2. 省份：在陆地上撒种子，按地形代价生长 ────────────────────────────────
// 种子密度按“目标省数”反推，再乘 0.72：低地加权与碰撞会吃掉一部分，实测约 1.4 倍补偿。
const spacing = Math.max(3, Math.sqrt(landCount / N_PROV) * 0.86);
const seeds = [];
for (let y = spacing * 0.5; y < H; y += spacing) {
  for (let x = spacing * 0.5; x < W; x += spacing) {
    const px = Math.min(W - 2, Math.max(1, Math.round(x + (rnd() - 0.5) * spacing * 0.9)));
    const py = Math.min(H - 2, Math.max(1, Math.round(y + (rnd() - 0.5) * spacing * 0.9)));
    const i = py * W + px;
    if (!land[i]) continue;
    // 低地多放种子（省更碎），山地少放（省更大）——大小不一
    const p = 0.55 + 0.45 * (1 - hn[i]);
    if (rnd() > p) continue;
    seeds.push({ x: px, y: py, i });
  }
}

// 二进制小顶堆
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v; const topK = k[0], topV = v[0];
    const lastK = k.pop(), lastV = v.pop();
    if (k.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= k.length) break;
        if (c + 1 < k.length && k[c + 1] < k[c]) c++;
        if (k[c] >= lastK) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lastK; v[i] = lastV;
    }
    return [topK, topV];
  }
}

const label = new Int32Array(W * H).fill(-1);
const heap = new Heap();
const NB = [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414]];
for (let s = 0; s < seeds.length; s++) {
  const i = seeds[s].i;
  label[i] = s;
  heap.push(0, i);
}
while (heap.size) {
  const [cost, i] = heap.pop();
  const x = i % W, y = (i / W) | 0;
  const lab = label[i];
  for (const [dx, dy, dist] of NB) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const j = ny * W + nx;
    if (!land[j] || label[j] >= 0) continue;
    const step = (1 + 14 * slope[j] + 0.12 * rnd()) * dist;
    const nc = cost + step;
    label[j] = lab;
    heap.push(nc, j);
  }
}

// 3×3 众数滤波一遍：把锯齿边界磨成自然曲线（不动海）
function majority(passes) {
  for (let p = 0; p < passes; p++) {
    const next = Int32Array.from(label);
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (!land[i]) continue;
        const cnt = new Map();
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const j = (y + dy) * W + (x + dx);
          if (land[j] && label[j] >= 0) cnt.set(label[j], (cnt.get(label[j]) || 0) + 1);
        }
        let best = label[i], bc = 0;
        for (const [l, c] of cnt) if (c > bc || (c === bc && l === label[i])) { bc = c; best = l; }
        next[i] = best;
      }
    }
    label.set(next);
  }
}
majority(2);

// 丢弃 <3 格的碎省：并到共边最多的邻居
const cellCount = new Map();
for (let i = 0; i < label.length; i++) if (label[i] >= 0) cellCount.set(label[i], (cellCount.get(label[i]) || 0) + 1);
const remap = new Int32Array(seeds.length).fill(-1);
const keep = [];
for (let s = 0; s < seeds.length; s++) if ((cellCount.get(s) || 0) >= 3) { remap[s] = keep.length; keep.push(s); }
for (let i = 0; i < label.length; i++) {
  const l = label[i];
  if (l < 0 || remap[l] >= 0) continue;
  // 找邻居里最大的省
  const x = i % W, y = (i / W) | 0;
  let best = -1, bc = -1;
  for (const [dx, dy] of NB) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const j = ny * W + nx; const l2 = label[j];
    if (l2 < 0 || remap[l2] < 0) continue;
    const c = cellCount.get(l2) || 0;
    if (c > bc) { bc = c; best = l2; }
  }
  label[i] = best >= 0 ? best : l;
}
for (let i = 0; i < label.length; i++) {
  const l = label[i];
  if (l >= 0) label[i] = remap[l] >= 0 ? remap[l] : l;
}
const provN = keep.length;

// 重编号（碎省并完后可能留下空号）
const used = new Map();
for (let i = 0; i < label.length; i++) {
  const l = label[i];
  if (l >= 0 && !used.has(l)) used.set(l, used.size);
}
for (let i = 0; i < label.length; i++) if (label[i] >= 0) label[i] = used.get(label[i]);
const provinceCount = used.size;

// ── 3. 势力：省邻接图上长 300 个连续块（大小不一，留无主）────────────────────
const adjSets = Array.from({ length: provinceCount }, () => new Set());
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x, a = label[i];
    if (a < 0) continue;
    if (x + 1 < W) { const b = label[i + 1]; if (b >= 0 && b !== a) { adjSets[a].add(b); adjSets[b].add(a); } }
    if (y + 1 < H) { const b = label[i + W]; if (b >= 0 && b !== a) { adjSets[a].add(b); adjSets[b].add(a); } }
  }
}
const adj = adjSets.map((s) => [...s]);
const provArea = new Int32Array(provinceCount);
for (let i = 0; i < label.length; i++) if (label[i] >= 0) provArea[label[i]]++;

// 省中心与平均高度（势力种子偏向低地；高地留无主）
const provCx = new Float32Array(provinceCount), provCy = new Float32Array(provinceCount);
const provHeight = new Float32Array(provinceCount);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const l = label[y * W + x];
    if (l < 0) continue;
    provCx[l] += x; provCy[l] += y; provHeight[l] += hn[y * W + x];
  }
}
for (let p = 0; p < provinceCount; p++) {
  const n = Math.max(1, provArea[p]);
  provCx[p] /= n; provCy[p] /= n; provHeight[p] /= n;
}

// 种子：低地优先 + 最小间距（高地/深山留无主，像参考图边缘的灰地形）
// 幂律口径先种 N_SEED 个“酋邦”（N_SEED = 3×N_POL），长大后再**吞并**到 N_POL 个 ——
// 规模的重尾是被吞并出来的。只调“目标省数”不够：实测 300 个种子同时生长，
// 大目标只会被邻居围死，最终最大仍只有 69 省（2026-12-09 的第一次尝试）。
const minD2 = (Math.sqrt(landCount / N_SEED) * 0.5) ** 2;
const cand = [...Array(provinceCount).keys()]
  .filter((p) => provHeight[p] < 0.78)
  .sort((a, b) => provArea[b] - provArea[a]);
for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
const polSeeds = [];
const farEnough = (p) => polSeeds.every((q) => (provCx[q] - provCx[p]) ** 2 + (provCy[q] - provCy[p]) ** 2 >= minD2);
for (const p of cand) { if (polSeeds.length >= N_SEED) break; if (farEnough(p)) polSeeds.push(p); }
for (const p of cand) { if (polSeeds.length >= N_SEED) break; if (!polSeeds.includes(p)) polSeeds.push(p); }

const owner = new Int32Array(provinceCount).fill(-1);   // -1 无主，0..N_POL-1 势力
if (process.env.PROTO_DEBUG) {
  console.error('[dbg]', JSON.stringify({
    provinceCount, cand: cand.length, seeds: polSeeds.length,
    hmin: Math.min(...provHeight), hmax: Math.max(...provHeight),
    amin: Math.min(...provArea), amax: Math.max(...provArea),
  }));
}
const frontier = polSeeds.map((p, id) => { owner[p] = id; return new Set(adj[p].filter((q) => owner[q] < 0)); });
// 目标省数：
//   · 幂律：先不设上限（都尽量长成小块，规模留给后面的吞并决定）；
//   · 旧口径：对数正态，均值 ~10 省、长尾到 60（几乎等高，世界档读不出大国/小国）。
const targets = POLITY_ALPHA > 0
  ? polSeeds.map(() => provinceCount)
  : polSeeds.map(() => Math.min(60, Math.max(3, Math.round(Math.exp(2.6 + (rnd() - 0.5) * 1.15)))));
const sizes = new Int32Array(polSeeds.length);
let claimed = polSeeds.length;
while (claimed < provinceCount) {
  let moved = false;
  const order = [...Array(polSeeds.length).keys()].sort(() => rnd() - 0.5);
  for (const id of order) {
    if (sizes[id] >= targets[id]) continue;
    const f = frontier[id];
    if (!f || !f.size) continue;
    const arr = [...f].filter((q) => owner[q] < 0);
    if (!arr.length) { f.clear(); continue; }
    // 形状：贴着自己已有领土最多（紧凑，不长触须）+ 低地优先 + 一点随机
    let q = arr[0], bestScore = -Infinity;
    for (const cand of arr) {
      let contacts = 0;
      for (const nb of adj[cand]) if (owner[nb] === id) contacts++;
      const score = contacts * 2.4 - provHeight[cand] * 1.6 + rnd() * 0.7;
      if (score > bestScore) { bestScore = score; q = cand; }
    }
    if (owner[q] >= 0) { f.delete(q); continue; }
    f.delete(q);
    owner[q] = id; sizes[id]++; claimed++; moved = true;
    for (const nb of adj[q]) if (owner[nb] < 0) f.add(nb);
  }
  if (!moved) break;
}

// ── 4. 无主收尾（2026-12-02）：默认**不留无主**，比例可调 ──────────────────
// 上面的生长按“每个势力目标 3~60 省”停手，300 势力 × 中位 13 省只覆盖 ~80% 陆地，
// 剩下 20% 连成一片 → 用户看图以为是“不可通行地块”。默认改成全归属；
// `--unowned 0.1` 可保留 10% 无主（生成面板/命令行都走这个参数）。
const UNOWNED_RATIO = Math.max(0, Math.min(0.9, Number(arg('unowned', 0)) || 0));
{
  const keepUnowned = Math.round(provinceCount * UNOWNED_RATIO);
  const wantOwned = provinceCount - keepUnowned;
  let owned = owner.filter((o) => o >= 0).length;
  if (owned < wantOwned) {
    // 多源生长到**所有 adj 连通**的省：每轮从“已属省”的未属邻居里挑一个并入它
    let guard = 0;
    while (owned < wantOwned && guard++ < provinceCount * 4) {
      let moved = false;
      for (let q = 0; q < provinceCount && owned < wantOwned; q++) {
        if (owner[q] >= 0) continue;
        let best = -1, bestContacts = 0;
        for (const nb of adj[q]) {
          if (owner[nb] < 0) continue;
          let c = 0;
          for (const nn of adj[nb]) if (owner[nn] === owner[nb]) c++;
          if (c > bestContacts) { bestContacts = c; best = owner[nb]; }
        }
        if (best >= 0) { owner[q] = best; sizes[best]++; owned++; moved = true; }
      }
      if (!moved) break;
    }
    // 完全孤立的省（没有已属邻居）：并到最近的已属省（按质心距离）
    for (let q = 0; q < provinceCount; q++) {
      if (owner[q] >= 0) continue;
      let best = -1, bestD = Infinity;
      for (let b = 0; b < provinceCount; b++) {
        if (owner[b] < 0) continue;
        const dx = provCx[b] - provCx[q], dy = provCy[b] - provCy[q];
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = owner[b]; }
      }
      if (best >= 0) owner[q] = best;
    }
  }
}

// ── 3c. 幂律吞并（2026-12-09）：N_SEED 个酋邦 → N_POL 个势力 ─────────────────
// 规则：每轮挑**最小**的那个，按 `规模^α` 偏好并进邻居 —— 富者愈富，规模因此长出重尾。
// 为什么挑“最小”而不是随机：随机合并会留下一堆一等一的小国，重尾长不出来。
// 为什么按 size^α 而不固定并给最大：α 就是那把旋钮（α 越大越集中；α→0 近似随机并）。
if (POLITY_ALPHA > 0 && polSeeds.length > N_POL) {
  const members = new Map();
  for (let p = 0; p < provinceCount; p++) {
    if (owner[p] < 0) continue;
    if (!members.has(owner[p])) members.set(owner[p], []);
    members.get(owner[p]).push(p);
  }
  const centroid = (list) => {
    let sx = 0, sy = 0;
    for (const p of list) { sx += provCx[p]; sy += provCy[p]; }
    return [sx / list.length, sy / list.length];
  };
  while (members.size > N_POL) {
    let small = -1, smallSize = Infinity;
    for (const [id, list] of members) {
      if (list.length < smallSize) { small = id; smallSize = list.length; }
    }
    const smallList = members.get(small);
    const tally = new Map();
    for (const p of smallList) {
      for (const nb of adj[p]) {
        const o = owner[nb];
        if (o >= 0 && o !== small && members.has(o)) tally.set(o, (tally.get(o) || 0) + 1);
      }
    }
    let best = -1;
    if (tally.size) {
      let bestScore = -Infinity;
      for (const [id, contacts] of tally) {
        const w = Math.pow(members.get(id).length, POLITY_ALPHA) * (1 + contacts * 0.15);
        const score = w * (0.5 + rnd());
        if (score > bestScore) { bestScore = score; best = id; }
      }
    } else {
      // 孤岛（四周全被海/未属格隔开）：按质心最近的势力并，保证计数一定收敛到 N_POL
      const [cx, cy] = centroid(smallList);
      let bestD = Infinity;
      for (const [id, list] of members) {
        if (id === small) continue;
        const [qx, qy] = centroid(list);
        const d = (qx - cx) ** 2 + (qy - cy) ** 2;
        if (d < bestD) { bestD = d; best = id; }
      }
    }
    const dst = members.get(best);
    for (const p of smallList) { owner[p] = best; dst.push(p); }
    members.delete(small);
  }
  // 压实 id 到 0..N_POL-1（后面的着色、统计、`.sitian` 都按下标取）
  const ids = [...members.keys()].sort((a, b) => a - b);
  const remapId = new Map(ids.map((id, i) => [id, i]));
  for (let p = 0; p < provinceCount; p++) if (owner[p] >= 0) owner[p] = remapId.get(owner[p]);
}

// ── 4b. 邻接图着色（DSATUR，16 色）──────────────────────────────────────────
const polAdj = Array.from({ length: N_POL }, () => new Set());
for (let a = 0; a < provinceCount; a++) {
  if (owner[a] < 0) continue;
  for (const b of adj[a]) {
    if (owner[b] < 0 || owner[b] === owner[a]) continue;
    polAdj[owner[a]].add(owner[b]); polAdj[owner[b]].add(owner[a]);
  }
}
// 28 色：不追求“最少颜色”，追求“相邻不同 + 一眼能分出很多家”
const PALETTE = [
  '#C0392B', '#2E86AB', '#D4A017', '#6A994E', '#8E5572', '#B5651D', '#3F7CAC',
  '#C97B84', '#5B8E7D', '#9B5DE5', '#E07A5F', '#457B9D', '#A7C957', '#BC6C25',
  '#7F5539', '#4A6FA5', '#B23A48', '#2A9D8F', '#E9C46A', '#264653', '#8AB17D',
  '#A44A3F', '#577590', '#F4A261', '#43AA8B', '#9C6644', '#6D597A', '#B5838D',
].map((hex) => {
  // 2026-12-02（用户：“势力色太粉”）：统一下压明度、提一点饱和 —— 政治水洗 0.50 是把颜色
  // 混到地形上，原色越亮越容易读成粉彩纸屑；压到 0.78 明度后才是“国家块面”。
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const gray = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = (v) => Math.max(0, Math.min(255, Math.round(gray + (v - gray) * 1.12)));
  r = Math.round(sat(r) * 0.78); g = Math.round(sat(g) * 0.78); b = Math.round(sat(b) * 0.78);
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
});
const colorOf = new Int32Array(N_POL).fill(-1);
const colorUse = new Int32Array(PALETTE.length);
function dsatur() {
  const uncolored = new Set([...Array(N_POL).keys()]);
  while (uncolored.size) {
    let best = -1, bestSat = -1, bestDeg = -1;
    for (const v of uncolored) {
      const sat = new Set();
      for (const n of polAdj[v]) if (colorOf[n] >= 0) sat.add(colorOf[n]);
      const deg = polAdj[v].size;
      if (sat.size > bestSat || (sat.size === bestSat && deg > bestDeg)) { best = v; bestSat = sat.size; bestDeg = deg; }
    }
    const used = new Set();
    for (const n of polAdj[best]) if (colorOf[n] >= 0) used.add(colorOf[n]);
    // 在“邻居没用过”的颜色里挑**全局用得最少**的 → 颜色多、相邻仍不同
    let pick = -1, pickUse = Infinity;
    for (let c = 0; c < PALETTE.length; c++) {
      if (used.has(c)) continue;
      if (colorUse[c] < pickUse) { pickUse = colorUse[c]; pick = c; }
    }
    if (pick < 0) { for (let c = 0; c < PALETTE.length; c++) if (!used.has(c)) { pick = c; break; } }
    colorOf[best] = pick;
    colorUse[pick]++;
    uncolored.delete(best);
  }
}
dsatur();
let sameColorAdj = 0;
for (let a = 0; a < N_POL; a++) for (const b of polAdj[a]) if (a < b && colorOf[a] === colorOf[b]) sameColorAdj++;
const colorsUsed = new Set([...colorOf]).size;

// ── 5. 产物 ────────────────────────────────────────────────────────────────
const outDir = path.join(ROOT, 'build', 'province-gen');
fs.mkdirSync(outDir, { recursive: true });
const hByte = Array.from(hn, (v) => Math.round(Math.max(0, Math.min(1, v)) * 255));
const scene = {
  engine: 'proto-landform-v1',
  seed: SEED,
  w: W, h: H,
  landFraction: +(landCount / (W * H)).toFixed(4),
  provinceCount,
  polityCount: N_POL,
  polityAlpha: POLITY_ALPHA > 0 ? POLITY_ALPHA : 0,
  ownedProvinces: owner.filter((o) => o >= 0).length,
  adjacencyEdges: polAdj.reduce((a, s) => a + s.size, 0) / 2,
  colorsUsed,
  sameColorAdj,
  palette: PALETTE,
  polities: [...Array(N_POL).keys()].map((id) => {
    const cells = provArea.reduce((a, n, p) => a + (owner[p] === id ? n : 0), 0);
    return { id, name: `邦 ${String(id + 1).padStart(3, '0')}`, color: PALETTE[colorOf[id]], cells };
  }),
  owner: Array.from(owner),
  label: Array.from(label),
  height: hByte,
};
fs.writeFileSync(path.join(outDir, 'scene.json'), JSON.stringify(scene));
// 规模读数一律从最终 `owner` 现算 —— 吞并之后 `sizes`（生长阶段的计数）已经过期。
const ownerCounts = new Map();
for (let p = 0; p < provinceCount; p++) {
  if (owner[p] >= 0) ownerCounts.set(owner[p], (ownerCounts.get(owner[p]) || 0) + 1);
}
const stats = {
  seed: SEED, w: W, h: H, landFraction: scene.landFraction,
  provinceCount, polityCount: N_POL, ownedProvinces: scene.ownedProvinces,
  unownedProvinces: provinceCount - scene.ownedProvinces,
  adjacencyEdges: scene.adjacencyEdges, colorsUsed, sameColorAdj,
  polityAlpha: POLITY_ALPHA > 0 ? POLITY_ALPHA : 0,
  politySizeMax: Math.max(0, ...ownerCounts.values()),
  politySizeMin: Math.min(...ownerCounts.values()),
  provinceAreaMin: Math.min(...provArea), provinceAreaMax: Math.max(...provArea),
};
fs.writeFileSync(path.join(outDir, 'stats.json'), JSON.stringify(stats, null, 2));
console.log(JSON.stringify(stats));
