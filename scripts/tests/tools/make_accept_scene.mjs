#!/usr/bin/env node
/**
 * make_accept_scene.mjs — 把 `proto_landform.mjs` 的 label 栅格落成一份**可打开的 `.sitian`**。
 *
 * 这是 P0「可复现验收场景」的产品侧一半：
 *   label 栅格 → `buildLabelOutlines` 轮廓（与产品同一条描边规则）→ 省份多边形
 *   + 高度图 grid/h/temp/prec/biome + 剧本 polities/ownership → `build/province-gen/scene.sitian`
 *
 * 口径：
 *   · 陆地省来自原型的生长结果；**海省也补**（粗一档），这样 `provinceCoastEdgesFor`
 *     能在同一张栅格上认出陆/海共边，海岸线才和填色同源（不再退回栅格海岸）。
 *   · 省份存 `fromGrid:true` + 原始格轮廓（不做 Chaikin）—— 平滑仍由渲染期
 *     `ringPointsForRender` 统一做（与产品同一份规则）。
 *   · 势力 / 颜色 / 归属全部来自原型，不在这里另做一套着色。
 *
 * 用法：
 *   node scripts/tests/tools/make_accept_scene.mjs [--seed 7] [--land 2500] [--polities 300]
 *
 * 密度口径（2026-11-29 用户拍板）：**EU4 区域密度 ≈250–300 省可见**，世界档只判
 * “大国/小国/无主”三层构图；默认 2500 陆省（+221 海省 ≈ 2715 总省）是验收场景，
 * 5000 省只留给 `scene-raw2.sitian` 作性能压测，不再作为观感验收目标。
 * 产物：
 *   build/province-gen/scene.sitian
 *   build/province-gen/baseline.json
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sceneContentHash, sceneFileHash } from './lib/sceneHash.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT_DIR = path.join(ROOT, 'build', 'province-gen');
const SAMPLE = path.join(ROOT, 'sample', '示例世界.sitian');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return v == null || v.startsWith('--') ? true : v;
}

/**
 * 势力规模摘要（2026-12-09）—— 与 `scripts/tests/tools/polity_sizes.py` 同口径：
 * 最大 / 中位 / Top10 占省 / 基尼 / 1–2 省小国数。判“世界档读不读得出大国/小国”就用这几个数。
 */
function politySizeSummary(ownership) {
  const count = new Map();
  for (const pid of Object.keys(ownership || {})) {
    const pol = ownership[pid];
    count.set(pol, (count.get(pol) || 0) + 1);
  }
  const vals = [...count.values()];
  const n = vals.length;
  if (!n) return null;
  const total = vals.reduce((a, b) => a + b, 0);
  const asc = vals.slice().sort((a, b) => a - b);
  let cum = 0;
  for (let i = 0; i < n; i++) cum += (i + 1) * asc[i];
  const gini = (2 * cum) / (n * total) - (n + 1) / n;
  const desc = vals.slice().sort((a, b) => b - a);
  return {
    polities: n,
    provinces: total,
    max: desc[0],
    median: desc[Math.floor(n / 2)],
    top10Share: +((100 * desc.slice(0, 10).reduce((a, b) => a + b, 0)) / total).toFixed(1),
    gini: +gini.toFixed(3),
    small12: vals.filter((v) => v <= 2).length,
  };
}

const SEED = Number(arg('seed', 7)) | 0;
const LAND_TARGET = Number(arg('land', 2500)) | 0;
const N_POL = Number(arg('polities', 300)) | 0;

// ── 1. 先生成 label 栅格（复用原型，一步都不用重写）────────────────────────
execFileSync(process.execPath, [
  path.join(__dirname, 'proto_landform.mjs'),
  '--seed', String(SEED), '--w', '900', '--h', '560',
  '--provinces', String(LAND_TARGET), '--polities', String(N_POL),
  // 无主比例（2026-12-02，用户选 C）：默认 0 = 全归属；`--unowned 0.1` 保留 10%
  '--unowned', String(arg('unowned', 0)),
  // 势力规模分布（2026-12-09，用户裁决：“做成生成世界时的可选参数，默认 2.0”）
  // `--polity-alpha off` 回到旧的近均匀口径（复现历史产物用）
  '--polity-alpha', String(arg('polity-alpha', 2.0)),
  // 酋邦倍数（吞并前先种 3×N_POL 个）：吞并次数 = 种子数 - 势力数，这才是尾巴的旋钮
  '--polity-seeds', String(arg('polity-seeds', 6)),
], { stdio: 'inherit' });

const scene = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'scene.json'), 'utf8'));
const W = scene.w, H = scene.h;
const landLabel = Int32Array.from(scene.label);          // -1 = 海
const L = scene.provinceCount;

// ── 2. 海省：粗一档的 BFS 生长（同一张栅格 → 海岸共边的端点/分段与陆侧一致）──
const seaCells = [];
for (let i = 0; i < landLabel.length; i++) if (landLabel[i] < 0) seaCells.push(i);
const SEA_SPACING = 34;
const seaLabel = new Int32Array(W * H).fill(-1);
const queue = [];
let seaId = 0;
for (let y = SEA_SPACING / 2; y < H; y += SEA_SPACING) {
  for (let x = SEA_SPACING / 2; x < W; x += SEA_SPACING) {
    const i = Math.round(y) * W + Math.round(x);
    if (landLabel[i] >= 0 || seaLabel[i] >= 0) continue;
    seaLabel[i] = seaId++;                                // 临时编号，后面压成 0..S-1
    queue.push(i);
  }
}
let qh = 0;
const NB4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
while (qh < queue.length) {
  const i = queue[qh++];
  const lab = seaLabel[i];
  const x = i % W, y = (i / W) | 0;
  for (const [dx, dy] of NB4) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const j = ny * W + nx;
    if (landLabel[j] >= 0 || seaLabel[j] >= 0) continue;
    seaLabel[j] = lab;
    queue.push(j);
  }
}
const seaUsed = new Map();
for (let i = 0; i < seaLabel.length; i++) {
  const l = seaLabel[i];
  if (l >= 0 && !seaUsed.has(l)) seaUsed.set(l, seaUsed.size);
}
const S = seaUsed.size;
const labelAll = new Int32Array(W * H);
for (let i = 0; i < labelAll.length; i++) {
  labelAll[i] = landLabel[i] >= 0 ? landLabel[i] : L + seaUsed.get(seaLabel[i]);
}
const totalLabels = L + S;

// 2026-12-10：先消掉 2×2 棋盘（对角接触）。描环是逐标签走的；遇到 a/d 同标签、
// b/c 同标签的对角块，两侧对同一个角的走法可以不同 → 共边角点序列不同 → 填色留缝。
// 把这种块的一格改成相邻标签，边界就没有歧义了（只动几格，不改海陆比例的量级）。
{
  let passes = 0, totalFixed = 0;
  for (; passes < 64; passes++) {
    let fixed = 0;
    for (let r = 0; r + 1 < H; r++) {
      for (let c = 0; c + 1 < W; c++) {
        const i00 = r * W + c, i10 = i00 + 1, i01 = i00 + W, i11 = i01 + 1;
        const a = labelAll[i00], b = labelAll[i10], cc = labelAll[i01], d = labelAll[i11];
        if (a === d && b === cc && a !== b) { labelAll[i11] = b; fixed++; }
      }
    }
    totalFixed += fixed;
    if (!fixed) break;
  }
}

// ── 3. 轮廓：走产品同一条 `buildLabelOutlines`（复制到临时 .mjs，源码不改）──
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-accept-'));
const srcOutline = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'gridOutline.js'), 'utf8');
fs.writeFileSync(path.join(tmpDir, 'gridOutline.mjs'), srcOutline);
const { buildLabelOutlines } = await import(pathToFileURL(path.join(tmpDir, 'gridOutline.mjs')).href);

const WORLD_W = 12000;
const CELL = WORLD_W / W;
const WORLD_H = CELL * H;
const outlines = buildLabelOutlines(labelAll, W, H, {
  cell: CELL, ox: 0, oy: 0,
  // 生成期只做“共线压缩”，不做 RDP（eps 大了会让相邻两省的共边简化成不同折线）。
  eps: 0, chaikinIters: 0,
  outside: -1, ignore: [],
  minAreaCells: 1,
});

// ── 3b. 共边平滑（一次算清，两侧共用）──────────────────────────────────────
// 为什么不在渲染期做：`ringPointsForRender` 是**逐环** Chaikin，相邻两省的共边会各自分叉，
// 填色之间留下几何缝。这里在生成期按**边**切链（每条边的另一侧标签唯一），同一条共边
// 两侧看到的是同一串角点 → 平滑结果逐点相同。输出 `fromGrid:false` + `preSmoothed:true`，
// 渲染期原样使用（`ringPointsForRender` 见到 preSmoothed 直接返回）。
function cornerKey(x, y) {
  return `${Math.round(x / CELL)}|${Math.round(y / CELL)}`;
}

/**
 * 共享共边链的 **RDP 简化**（只在这里做一次，两侧省用同一条链 → 不会分叉）。
 * 目的：分区边界是 13.3 世界单位一格的锯齿；不先简化，Chaikin 只会把锯齿磨成
 * “手抖的波浪线”（119% 档一眼可见）。先按 0.6 格容差抽掉小抖动，再 Chaikin 圆角。
 */
function rdpOpen(pts, eps) {
  if (!pts || pts.length <= 2 || !(eps > 0)) return pts;
  const first = pts[0], last = pts[pts.length - 1];
  let maxD = 0, idx = -1;
  const dx = last.x - first.x, dy = last.y - first.y;
  const len = Math.hypot(dx, dy);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const d = len > 1e-9
      ? Math.abs(dy * (p.x - first.x) - dx * (p.y - first.y)) / len
      : Math.hypot(p.x - first.x, p.y - first.y);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > eps) {
    const a = rdpOpen(pts.slice(0, idx + 1), eps);
    const b = rdpOpen(pts.slice(idx), eps);
    return a.slice(0, -1).concat(b);
  }
  return [first, last];
}

/**
 * 共享链的拉普拉斯平滑（端点钉死）—— 专治“格点分区的低频抖动”。
 * RDP 只抽掉小抖动；1~2 格幅度的波浪仍在，119% 档看起来就是手抖线。
 * 4 次 λ=0.5 把波浪压平，两侧省共用同一条链 → 不会分叉。
 */
function laplacianOpen(pts, iters, lambda = 0.5) {
  let p = pts.map((q) => ({ x: q.x, y: q.y }));
  for (let it = 0; it < iters; it++) {
    const q = p.map((v, i) => {
      if (i === 0 || i === p.length - 1) return v;
      return {
        x: v.x + lambda * ((p[i - 1].x + p[i + 1].x) / 2 - v.x),
        y: v.y + lambda * ((p[i - 1].y + p[i + 1].y) / 2 - v.y),
      };
    });
    p = q;
  }
  return p;
}

/**
 * ⚠️ RDP 不是方向对称的：同一条共边，从 A→B 和 B→A 简化会保留不同点，
 * 相邻两省各跑一遍就会**分叉**（2026-11-28 实测：填色之间出现大片米色楔形缝）。
 * 先按端点字典序定一个规范方向，简化后再转回来 —— 两侧得到同一串点。
 */
function rdpSymmetric(chain, eps) {
  if (!chain || chain.length <= 2) return chain;
  const a = chain[0], b = chain[chain.length - 1];
  const rev = (a.x > b.x) || (a.x === b.x && a.y > b.y);
  const src = rev ? chain.slice().reverse() : chain;
  const simp = rdpOpen(src, eps);
  return rev ? simp.slice().reverse() : simp;
}

function chaikinOpen(pts, iters) {
  let p = pts;
  for (let it = 0; it < iters; it++) {
    if (p.length < 3) break;
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      q.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      q.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

const chainSmoothCache = new Map();

/**
 * 共边链平滑：**按角点序列**归一化后只平滑一次（2026-12-10）。
 *
 * 旧口径按（两侧标签 + 端点）缓存 —— 端点相同但中间角点序列不同的两条链会命中同一个键，
 * 或者同一串点因为邻居判定不同而被算两次。结果就是相邻省各拿一份点，填色之间留缝。
 * 现在键 = 整条链的角点序列（正/反取字典序较小者），同一条共边**必然**拿到同一份点。
 */
function smoothChainShared(chain) {
  const keys = chain.map((p) => cornerKey(p.x, p.y));
  const fwd = keys.join('>');
  const revKeys = keys.slice().reverse();
  const rev = revKeys.join('>');
  const useFwd = fwd <= rev;
  const seq = useFwd ? chain : chain.slice().reverse();
  const key = useFwd ? fwd : rev;
  let sm = chainSmoothCache.get(key);
  if (!sm) {
    // 2026-12-10：网格描出来的边界是直角台阶；只做 RDP+Chaikin，台阶会并成长直段，
    // 放大像“钻石”。这里在**共用链**上加一层低频、连续、确定性的位移（两端权重为 0，
    // 交点钉死），把长直段弯成有机曲线；两侧仍是同一份点，不会出缝。
    const simp = rdpSymmetric(seq, CELL * 0.9);
    const dense = [];
    for (let i = 0; i < simp.length - 1; i++) {
      dense.push(simp[i]);
      dense.push({ x: (simp[i].x + simp[i + 1].x) / 2, y: (simp[i].y + simp[i + 1].y) / 2 });
    }
    dense.push(simp[simp.length - 1]);
    const m = dense.length;
    const disp = dense.map((p, i) => {
      const t = m > 1 ? i / (m - 1) : 0;
      const w = Math.sin(Math.PI * t);          // 两端为 0：交点不动
      const a1 = CELL * 0.55, a2 = CELL * 0.22;
      const wx1 = CELL * 9, wy1 = CELL * 11, wx2 = CELL * 3.2, wy2 = CELL * 3.8;
      const dx = a1 * Math.sin((p.y / wy1) * 2 * Math.PI + 1.3) * Math.cos((p.x / wx1) * 2 * Math.PI + 0.7)
        + a2 * Math.sin((p.y / wy2) * 2 * Math.PI + 2.6) * Math.cos((p.x / wx2) * 2 * Math.PI + 1.1);
      const dy = a1 * Math.cos((p.x / wx1) * 2 * Math.PI + 2.1) * Math.sin((p.y / wy1) * 2 * Math.PI + 0.4)
        + a2 * Math.cos((p.x / wx2) * 2 * Math.PI + 0.3) * Math.sin((p.y / wy2) * 2 * Math.PI + 1.9);
      return { x: p.x + dx * w, y: p.y + dy * w };
    });
    sm = chaikinOpen(disp, 3);
    chainSmoothCache.set(key, sm);
  }
  return useFwd ? sm : sm.slice().reverse();
}

/** 把可能跨多格的轴对齐边展开成逐格角点（保证每条边的另一侧标签唯一） */
function expandRing(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    out.push(a);
    const ca = Math.round(a.x / CELL), ra = Math.round(a.y / CELL);
    const cb = Math.round(b.x / CELL), rb = Math.round(b.y / CELL);
    if (ra === rb) {
      const step = Math.sign(cb - ca);
      for (let c = ca + step; c !== cb; c += step) out.push({ x: c * CELL, y: ra * CELL });
    } else if (ca === cb) {
      const step = Math.sign(rb - ra);
      for (let r = ra + step; r !== rb; r += step) out.push({ x: ca * CELL, y: r * CELL });
    }
  }
  return out;
}

/** 这条格边另一侧的标签（两条边共边时两侧看到的是同一条边 → 同一个邻居） */
function neighborLabelOfEdge(a, b, label) {
  const ca = Math.round(a.x / CELL), ra = Math.round(a.y / CELL);
  const cb = Math.round(b.x / CELL), rb = Math.round(b.y / CELL);
  const at = (r, c) => (r < 0 || c < 0 || r >= H || c >= W ? -999 : labelAll[r * W + c]);
  let l1, l2;
  if (ra === rb) { const r = ra, c = Math.min(ca, cb); l1 = at(r - 1, c); l2 = at(r, c); }
  else { const c = ca, r = Math.min(ra, rb); l1 = at(r, c - 1); l2 = at(r, c); }
  return l1 === label ? l2 : l1;
}

/**
 * 按“另一侧标签”切链（2026-12-10）。切点是**边**的属性，不是角的属性 ——
 * 两侧省看到的是同一串边、同一个邻居变化点，链的角点序列必然一致；
 * 平滑按整条角点序列缓存一次，两侧拿同一份点。
 */
function smoothRingShared(pts, label, iters = 2) {
  const ring0 = expandRing(pts);
  const n0 = ring0.length;
  if (n0 < 3) return ring0;
  const others = [];
  for (let i = 0; i < n0; i++) others.push(neighborLabelOfEdge(ring0[i], ring0[(i + 1) % n0], label));
  let start = -1;
  for (let i = 0; i < n0; i++) if (others[i] !== others[(i - 1 + n0) % n0]) { start = i; break; }
  if (start < 0) return chaikinOpen(ring0.concat([ring0[0]]), iters).slice(0, -1);
  const ring = ring0.slice(start).concat(ring0.slice(0, start));
  const oth = others.slice(start).concat(others.slice(0, start));
  const out = [];
  let chainStart = 0;
  for (let i = 1; i <= n0; i++) {
    if (i === n0 || oth[i] !== oth[i - 1]) {
      const chain = [];
      for (let k = chainStart; k <= i; k++) chain.push(ring[k % n0]);
      const sm = smoothChainShared(chain);
      for (let k = 0; k < sm.length - 1; k++) out.push(sm[k]);   // 末点 = 下一条链的起点
      chainStart = i % n0;
    }
  }
  return out;
}

function bboxArea(b) { return Math.max(1, (b[2] - b[0]) * (b[3] - b[1])); }

const provIdOf = (label) => `prov_accept_${label}`;
const terrain = [];
let landProvinces = 0, seaProvinces = 0, totalPoints = 0;
for (let label = 0; label < totalLabels; label++) {
  const list = outlines.get(label);
  if (!list || !list.length) continue;
  const isSea = label >= L;
  const rings = list.slice().sort((a, b) => bboxArea(b.bbox) - bboxArea(a.bbox));
  const points = rings[0].pts;
  const extraRings = rings.slice(1).map((r) => ({
    points: r.pts, kind: isSea ? 'sea' : 'land', fromGrid: true,
  }));
  terrain.push({
    id: provIdOf(label),
    name: isSea ? `海 ${label - L + 1}` : `省 ${label + 1}`,
    kind: isSea ? 'sea' : 'land',
    color: isSea ? '#6f8790' : '#9ec9a8',
    biome: '', culture: '', coast: false,
    points, ...(extraRings.length ? { extraRings } : {}),
    fromGrid: true,
  });
  totalPoints += points.length + extraRings.reduce((a, r) => a + r.points.length, 0);
  if (isSea) seaProvinces++; else landProvinces++;
}

// 2026-11-28 判定实验：`--no-smooth` = 完全不平滑，直接用 label 网格描出的原始环。
// 目的：分清“裂缝/波浪”是平滑造成的，还是描环本身就有缝。
const NO_SMOOTH = String(arg('no-smooth', '')) !== '';

/** 环清理：坐标量化 + 去连续重复点 + 去掉与首点重合的尾点（闭合交给 closePath）。 */
function cleanRing(pts) {
  const out = [];
  for (const p of pts || []) {
    const q = { x: +p.x.toFixed(4), y: +p.y.toFixed(4) };
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - q.x) > 1e-4 || Math.abs(last.y - q.y) > 1e-4) out.push(q);
  }
  while (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4) out.pop();
    else break;
  }
  return out;
}

// 生成期把每条共边链平滑一次（按边切链，两侧共用同一串点）；渲染期原样使用
for (const p of terrain) {
  if (NO_SMOOTH) {
    p.fromGrid = true;
    p.points = cleanRing(p.points);
    if (p.extraRings) p.extraRings = p.extraRings.map((r) => ({ ...r, points: cleanRing(r.points), fromGrid: false }));
    continue;
  }
  const label = Number(String(p.id).split('_').pop());
  p.points = smoothRingShared(p.points, label);
  if (p.extraRings) {
    p.extraRings = p.extraRings.map((r) => ({
      ...r, points: smoothRingShared(r.points, label), fromGrid: false, preSmoothed: true,
    }));
  }
  p.fromGrid = false;
  // 2026-12-10：标记“生成期已平滑、两侧共用同一串点”。渲染端见到必须原样使用 ——
  // 逐环再平滑会把共用链拆开（实测共用率 99.9% → 36%），缝就又回来了。
  p.preSmoothed = true;
}
// 自检（2026-12-10）：共边共用率。相邻省必须拿到同一串点，否则填色会留缝。
// 低于 99% 直接失败 —— 这是“缝”复发的闸门，不靠肉眼。
{
  const owner = new Map();
  for (const p of terrain) {
    for (const q of p.points) {
      const k = `${Math.round(q.x * 1000)},${Math.round(q.y * 1000)}`;
      let s = owner.get(k);
      if (!s) owner.set(k, s = new Set());
      s.add(p.id);
    }
  }
  let shared = 0, single = 0;
  for (const [, s] of owner) { if (s.size >= 2) shared++; else single++; }
  const ratio = shared / (shared + single);
  console.error(`[shared] ${shared}/${shared + single} = ${(ratio * 100).toFixed(2)}%`);
  if (ratio < 0.99) {
    console.error('❌ 共边共用率 < 99%，拒绝写出（填色会留缝）');
    process.exit(1);
  }
}
totalPoints = 0;
for (const p of terrain) {
  totalPoints += p.points.length + (p.extraRings || []).reduce((a, r) => a + r.points.length, 0);
}

// ── 4. 高度图（默认与省份同源；`--hm-scale 2` 时只把**地形栅格**抬到 1800×1120）──
// 高度要按**产品海平面**落：`heightmapRaster.RASTER_SEA_LEVEL = 20`。
// 原型里的 hn 是 0..0.34（海）/ 0.35..1（陆），直接 ×100 会让大半海面高过 20 → 被当成陆地涂米黄。
const HM_SCALE = Math.max(1, Number(arg('hm-scale', 1)) || 1);
const HW = W * HM_SCALE, HH = H * HM_SCALE;
const sampleSceneHeight = (x, y) => {
  const x0 = Math.max(0, Math.min(W - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(H - 1, Math.floor(y)));
  const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0)), fy = Math.max(0, Math.min(1, y - y0));
  const a = scene.height[y0 * W + x0], b = scene.height[y0 * W + x1];
  const c = scene.height[y1 * W + x0], d = scene.height[y1 * W + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
};
const hVals = new Array(HW * HH);
for (let r = 0; r < HH; r++) {
  for (let c = 0; c < HW; c++) {
    const v = sampleSceneHeight((c + 0.5) / HM_SCALE - 0.5, (r + 0.5) / HM_SCALE - 0.5);
    const hn = v / 255;
    hVals[r * HW + c] = +(hn < 0.34 ? (hn / 0.34) * 19 : 20 + ((hn - 0.34) / 0.66) * 80).toFixed(2);
  }
}
const HM_SPACING = CELL / HM_SCALE;
const gridPoints = new Array(HW * HH);
for (let r = 0; r < HH; r++) {
  for (let c = 0; c < HW; c++) {
    gridPoints[r * HW + c] = [+(c * HM_SPACING).toFixed(4), +(r * HM_SPACING).toFixed(4)];
  }
}
let landCells = 0;
for (let i = 0; i < hVals.length; i++) if (hVals[i] >= 20) landCells++;
const heightmap = {
  h: hVals,
  grid: { points: gridPoints, cellsX: HW, cellsY: HH, spacing: HM_SPACING },
  synthesized: true,
  cellCount: HW * HH,
  landCells,
  lakes: [],
  effectiveCellSize: HM_SPACING,
  maxInlandCells: 0,
  structure: { version: 2 },
  handEdits: [],
  genSeed: SEED,
  temp: new Array(HW * HH).fill(15),
  prec: new Array(HW * HH).fill(60),
  biome: new Array(HW * HH).fill(0),
  climateSpec: { latitudeSpanDeg: 120 },
};

// ── 5. 剧本：polities / ownership（陆省；海省与无主省不写）──────────────────
const polities = scene.polities.map((p) => ({ id: `P${p.id + 1}`, name: p.name, color: p.color }));
const ownership = {};
for (let label = 0; label < L; label++) {
  const o = scene.owner[label];
  if (o >= 0) ownership[provIdOf(label)] = `P${o + 1}`;
}

const now = new Date().toISOString();
const baseKey = 'accept_land';
const scenarioKey = `${baseKey}/验收时代`;
const baseMap = {
  id: baseKey,
  name: '验收底图',
  terrain,
  referenceImages: [],
  createdAt: now,
  updatedAt: now,
  rivers: [],
  heightmap,
  provenance: [{
    id: 'gen_accept_landform', kind: 'landmass', key: baseKey, at: now,
    seed: SEED, params: { seed: SEED, provinces: LAND_TARGET, polities: N_POL, worldW: WORLD_W, gridW: W, gridH: H },
  }],
  terrainLabels: [],
};
const scenario = {
  id: scenarioKey,
  ownerKey: baseKey,
  name: '验收时代',
  era: { roman: 'I', label: '验', startYear: '100', endYear: '300' },
  order: 1,
  group: 'default',
  description: '',
  hook: '',
  sourceNote: 'proto_landform.mjs / make_accept_scene.mjs',
  polities,
  ownership,
  labels: [],
  markers: [],
  createdAt: now,
  updatedAt: now,
};

const project = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
project.meta = {
  ...project.meta,
  id: 'accept-scene-' + SEED,
  name: '司天验收场景（原型）',
  updated: now,
};
project.snapshots = [];
project.scenarios = {
  ...project.scenarios,
  version: 2,
  baseMaps: { [baseKey]: baseMap },
  scenarios: { [scenarioKey]: scenario },
  slicePoints: [],
  groups: [],
};
project.maps = { mapData: {}, editor: {} };

const OUT_NAME = String(arg('out-name', 'scene'));
const outProject = path.join(OUT_DIR, `${OUT_NAME}.sitian`);
const tWrite = Date.now();
fs.writeFileSync(outProject, JSON.stringify(project));

const baseline = {
  scene: 'accept_land',
  seed: SEED,
  world: { w: WORLD_W, h: +WORLD_H.toFixed(2), cell: +CELL.toFixed(4) },
  grid: { w: W, h: H },
  heightmapGrid: { w: HW, h: HH, spacing: +HM_SPACING.toFixed(4), cells: HW * HH },
  provinces: { total: terrain.length, land: landProvinces, sea: seaProvinces },
  polities: N_POL,
  ownedProvinces: Object.keys(ownership).length,
  unownedLandProvinces: landProvinces - Object.keys(ownership).length,
  adjacencyEdges: scene.adjacencyEdges,
  colorsUsed: scene.colorsUsed,
  sameColorAdjacent: scene.sameColorAdj,
  landFraction: scene.landFraction,
  polygonPoints: totalPoints,
  // 势力规模分布（2026-12-09）：α 是口径，后面三个数是它的后果 —— 判“世界档读不读得出大国/小国”。
  polityAlpha: scene.polityAlpha,
  politySize: politySizeSummary(ownership),
  // 2026-12-09：两个指纹分开记。
  //   `contentSha256` —— 去时间戳、按键序归一之后的**内容**指纹：同 seed 必须一致（复现核对用它）。
  //   `fileSha256`    —— 裸文件：每次跑都会变（文件里有 6 处时刻），只用来确认"就是这个文件"。
  //   只记裸哈希 = 那条"连跑两次指纹一致"的判据永远红（实测 6d3367a2… vs a4ce74c6…）。
  contentSha256: sceneContentHash(project),
  fileSha256: sceneFileHash(fs.readFileSync(outProject)),
  bytes: fs.statSync(outProject).size,
  writeMs: Date.now() - tWrite,
};
fs.writeFileSync(path.join(OUT_DIR, `${OUT_NAME}-baseline.json`), JSON.stringify(baseline, null, 2));
console.log(JSON.stringify(baseline));
