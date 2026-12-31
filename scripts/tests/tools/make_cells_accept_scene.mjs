#!/usr/bin/env node
/**
 * make_cells_accept_scene.mjs — 用**产品 cells 管线**生成可复现验收场景（方案 A，2026-12-02）。
 *
 * 背景：上一版验收场景用的是 D-275 C 换代前的 `proto_landform`（WIP、未验证），
 * 900×560 栅格 + 均分势力 → 轮廓钝、300 势力一样大。这里改走产品同一条 cells 链路：
 *   buildCells → buildTerrain → growProvinces → buildProvinceBorders/Rings/CoastRings
 *   → growPolities（再按“少数大国 + 多小国”合并）→ buildScenarioPayload → 写 .sitian
 *
 * 口径：
 *   · **大图**：48000×30000 世界，spacing=24 → 2000×1250=250 万格；5228 省，每省约 478 格
 *     （旧场景 900×560 只有约 44 格/省，这是“轮廓钝”的根；spacing 40 时仍有 4px 台阶）。
 *   · 平滑与**产品生成器同一口径**（2026-12-30）：默认取 `genDefaults.js` 的 `borderSmooth`（2）。
 *     旧脚本自己写死 smooth=5 —— 验证过的几何根本不是产品画出来的那一份。
 *     ⚠ 噪声 `borderNoise` 仍默认 0（产品默认 0.16）：这张图 2.5M 格，加噪声后环点
 *     8.0M（陆 7.8M）→ JSON.stringify 直接 `Invalid string length`（>512MB 字符串上限），
 *     传不进产品也不能加载。要加噪声用 `--noise 0.16` 并自己控图幅尺寸/省数。
 *     RDP 仍默认 1.5：这是**只为控体积**的链级简化（产品不简化；2.5M 格图不简化会 >512MB 写不出）。
 *   · 落库的每个环必须带 `preSmoothed: true`（验收夹具校验器 A1 守）。
 *   · **大小分化**：8 个大国吃掉约 40% 陆地，其余 292 个小势力；大小比约 20× 以上。
 *   · 颜色：对势力邻接图做 DSATUR，28 色，保证同色不相邻。
 *   · 不写产品源码；只落 `build/accept-scene/scene-cells.sitian` 与 baseline。
 *
 * 用法：
 *   node scripts/tests/tools/make_cells_accept_scene.mjs [--provinces 5228] [--polities 300]
 *        [--w 48000] [--h 30000] [--spacing 40] [--seed 7]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalSceneSha256, sceneRingStats } from '../../lib/acceptFixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const SAMPLE = path.join(ROOT, 'sample', '示例世界.sitian');
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };
const OUT = path.resolve(ROOT, arg('out', 'build/accept-scene/scene-cells.sitian'));
const OUT_DIR = path.dirname(OUT);
const W = Number(arg('w', 48000)) || 48000;
const H = Number(arg('h', 30000)) || 30000;
const SPACING = Number(arg('spacing', 24)) || 24;
const PROVINCES = Number(arg('provinces', 5228)) || 5228;
const POLITIES = Number(arg('polities', 300)) || 300;
const SEED = Number(arg('seed', 7)) || 7;
// 2026-12-30：三个省形参数都从产品单源 genDefaults 取（main 里 imp 之后才赋值）。
// 显式命令行 `--smooth` / `--noise` / `--rdp` 仍可覆盖（对照实验用），默认不再自己写死。
const SMOOTH_ARG = arg('smooth', '');
const NOISE_ARG = arg('noise', '');   // 乘数（× spacing），对应 genDefaults.borderNoise
const RDP_ARG = arg('rdp', '');
let SMOOTH = 0;      // 省界/海岸 Chaikin 次数（genDefaults.borderSmooth）
let NOISE_AMP = 0;   // 省界噪声振幅 = spacing × genDefaults.borderNoise
let RDP_EPS = 1.5;   // 链级 RDP：控件体积（产品不 RDP；0 = 不简化，画质对照用）
const LAND = Number(arg('land', 0.46)) || 0.46;
const UNOWNED_SHARE = Math.max(0, Number(arg('unowned-share', 0.08)) || 0); // 0 = 不要无主区
// 2026-12-19 返工（S1=B）：EU4 式海区 = 完整大多边形（近海/内海/远海只是属性）。
// `--sea-area 0` = 生成无海区的对照场景。
const SEA_AREA = (() => {
  const v = arg('sea-area', '');
  if (v === '') return 6;
  const n = Number(v);
  return Number.isFinite(n) ? n : 6;
})();
// 2026-12-21（用户：“EU4 中是非常平直的多边形”）：海-海分界直线化容差 = spacing × 该值（0 = 关）
const SEA_STRAIGHT = (() => {
  const v = arg('sea-straight', '');
  if (v === '') return 1.25;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 1.25;
})();
// 2026-12-31（用户：内陆海区不保留）：默认取 genDefaults.fillInlandSeas；
// `--fill-inland-seas 0` = 保留旧口径的内陆海（仅对照）。
const FILL_INLAND_SEAS = (() => {
  const v = arg('fill-inland-seas', '');
  if (v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
})();
// 2026-12-31（用户：“负数海拔的盆地”）：内陆洼地深度 0..12；缺省取 genDefaults（默认 0）。
const INLAND_BASIN_DEPTH = (() => {
  const v = arg('inland-basin-depth', '');
  if (v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
})();
// 2026-12-19：地图范围（1 全球 / 0 局部）+ 边缘摆动 + 高纬破碎（与 genDefaults 同口径，可命令行覆盖）
const MAP_SCOPE = arg('map-scope', '') === '0' ? 0 : 1;
const EDGE_WOBBLE = arg('edge-wobble', '') === '' ? null : Number(arg('edge-wobble', ''));
const POLAR_BAND = arg('polar-frag-band', '') === '' ? null : Number(arg('polar-frag-band', ''));
const POLAR_AMP = arg('polar-frag-amp', '') === '' ? null : Number(arg('polar-frag-amp', ''));

const TMP = path.join(ROOT, 'build', '_unit-tmp', `cells-scene-${process.pid}-${Date.now()}`);
fs.cpSync(path.join(SRC, 'provinceGen'), path.join(TMP, 'provinceGen'), { recursive: true });
fs.cpSync(path.join(SRC, 'fmg'), path.join(TMP, 'fmg'), { recursive: true });
// 2026-12-10：climate/culture 上线后 provinceGen 还 import 了 utils 根下的 heightMath / lakes /
// culture* —— 旧版只拷两个子目录，生成器一跑就 ERR_MODULE_NOT_FOUND（12-09 之后一直坏着）。
// 把 utils 根下的 *.js 一并拷到 TMP 根（provinceGen 的 `../xxx` 正好指到这里）。
for (const f of fs.readdirSync(SRC)) {
  if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, f), path.join(TMP, f));
}
// Node ESM 要求相对 import 带扩展名；产品源码是打包器解析的，不带 `.js`。
// 旧版只 import 了自身目录、恰好都带扩展名；climate/culture 上线后出现了 `../heightMath`
// 这种无扩展名引用 → ERR_MODULE_NOT_FOUND。这里把 TMP 下所有相对 import 补上 `.js`。
{
  const fixExt = (s) => s.replace(/from '(\.\.?\/[A-Za-z0-9_\-/]+)'/g, (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixExt(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(TMP);
}
console.error('[tmp]', TMP, 'heightMath=', fs.existsSync(path.join(TMP, 'heightMath.js')), 'files=', fs.readdirSync(TMP).length);
fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));

const imp = (rel) => import(pathToFileURL(path.join(TMP, rel)).href);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rngOf = (seed) => ({ next: mulberry32(seed) });

function colorGraph(n, adj, paletteSize = 40) {
  // 邻接不撞色 + 均匀铺色：按度数降序，每次取“邻居没用过、全局用得最少”的色。
  // （纯 DSATUR 只求最少色，212 个势力会只用 5 色，整张图重复得没法读。）
  const color = new Int32Array(n).fill(-1);
  const use = new Int32Array(paletteSize);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => adj[b].size - adj[a].size);
  for (const i of order) {
    const banned = new Set();
    for (const j of adj[i]) if (color[j] >= 0) banned.add(color[j]);
    let best = -1, bestUse = Infinity;
    for (let c = 0; c < paletteSize; c++) {
      if (!banned.has(c) && use[c] < bestUse) { best = c; bestUse = use[c]; }
    }
    if (best < 0) {
      for (let c = 0; c < paletteSize; c++) if (use[c] < bestUse) { best = c; bestUse = use[c]; }
    }
    color[i] = best; use[best]++;
  }
  let used = 0;
  for (let c = 0; c < paletteSize; c++) if (use[c] > 0) used++;
  return { color, colors: used };
}

async function main() {
  const { buildCells } = await imp('provinceGen/cells.js');
  const { buildTerrain } = await imp('provinceGen/terrain.js');
  const { growProvinces } = await imp('provinceGen/provinces.js');
  const { buildProvinceBorders, buildProvinceRings, buildCoastRings } = await imp('provinceGen/borders.js');
  const { growSeaZones, buildSeaZoneGeometry } = await imp('provinceGen/seaZones.js');
  const { provinceAdjacency, growPolities, polityAdjacency } = await imp('provinceGen/polities.js');
  const { buildScenarioPayload } = await imp('provinceGen/scenario.js');
  const { generateNames } = await imp('provinceGen/names.js');
  const { CELLS_GEN_DEFAULTS } = await imp('provinceGen/genDefaults.js');
  SMOOTH = Number(SMOOTH_ARG !== '' ? SMOOTH_ARG : CELLS_GEN_DEFAULTS.borderSmooth);
  NOISE_AMP = Number(NOISE_ARG !== '' ? NOISE_ARG : 0) * SPACING;
  RDP_EPS = Number(RDP_ARG !== '' ? RDP_ARG : 1.5);
  console.log(`[0/6] 省形参数（产品单源 genDefaults）：smooth=${SMOOTH} noiseAmp=${NOISE_AMP.toFixed(2)} rdp=${RDP_EPS}`);

  const t0 = Date.now();
  console.log(`[1/6] cells ${W}×${H} spacing=${SPACING}（${Math.round(W / SPACING)}×${Math.round(H / SPACING)} 格）`);
  const cells = buildCells({ width: W, height: H, spacing: SPACING, jitter: 0.9, rng: rngOf(SEED) });

  const t1 = Date.now();
  const terrain = buildTerrain(cells, {
    seed: SEED, landRatio: LAND, mapScope: MAP_SCOPE,
    provinceCount: PROVINCES,
    fillInlandSeas: FILL_INLAND_SEAS == null ? CELLS_GEN_DEFAULTS.fillInlandSeas : FILL_INLAND_SEAS,
    inlandBasinDepth: INLAND_BASIN_DEPTH == null ? CELLS_GEN_DEFAULTS.inlandBasinDepth : INLAND_BASIN_DEPTH,
    ...(Number.isFinite(EDGE_WOBBLE) ? { edgeWobble: EDGE_WOBBLE } : {}),
    ...(Number.isFinite(POLAR_BAND) ? { polarFragBand: POLAR_BAND } : {}),
    ...(Number.isFinite(POLAR_AMP) ? { polarFragAmp: POLAR_AMP } : {}),
  });
  let landCells = 0;
  for (let i = 0; i < cells.count; i++) landCells += terrain.land[i] ? 1 : 0;
  console.log(`[2/6] terrain ${Date.now() - t1}ms · 陆 ${(100 * landCells / cells.count).toFixed(1)}%`);

  const t2 = Date.now();
  const provinces = growProvinces(cells, terrain, { count: PROVINCES, rng: rngOf(SEED + 1) });
  console.log(`[3/6] provinces ${Date.now() - t2}ms · ${provinces.count}（每省约 ${(cells.count / provinces.count).toFixed(1)} 格）`);

  const t3 = Date.now();
  // 2026-12-19：RDP 改到**链级**（borders.js#simplifyChain，一条共边链只简化一次）——
  // 旧写法逐环 simplifyRing 会把相邻两省共边简化成两串不同的点，buildEdgeIndex 认不出共边
  // → 海区线/省界断掉（1600×1000 场景实测 205 处悬空端）。链级简化两侧拿同一份点。
  const borders = buildProvinceBorders(cells, provinces.labels, { smoothIters: SMOOTH, noiseAmp: NOISE_AMP, rdpEps: RDP_EPS });
  const rings = buildProvinceRings(cells, provinces.labels, borders);
  const coastRings = buildCoastRings(cells, provinces.labels, { smoothIters: SMOOTH, noiseAmp: NOISE_AMP, rdpEps: RDP_EPS });
  const sea = growSeaZones(cells, terrain, {
    zoneArea: SEA_AREA,
    provinceCount: provinces.count,
    rng: rngOf(SEED + 5),
  });
  const seaGeo = buildSeaZoneGeometry(cells, sea, {
    smoothIters: SMOOTH,
    noiseAmp: NOISE_AMP,
    rdpEps: RDP_EPS,
    innerRdpEps: SPACING * SEA_STRAIGHT,
  });
  console.log(`[4/6] rings/coast ${Date.now() - t3}ms · ${rings.rings.length} 环 / ${coastRings.length} 海岸 / 海区 ${sea.count}（近海 ${sea.stats.coastalZones} / 内海 ${sea.stats.inlandZones} / 远海 ${sea.stats.openZones}）`);

  const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
  // 2026-12-02：产品加权生长（strengthBias=1）—— 少数大国 + 大量小国，不再事后合并
  const pol = growPolities(padj, { count: POLITIES, rng: rngOf(SEED + 2), strengthBias: 1 });
  // 与产品 action 同步：额外的一省岛国并到最近的多省势力（种子即使 1 省也保留）
  for (let p = 0; p < provinces.count; p++) {
    const k = pol.polityOf[p];
    if (k < 0 || pol.sizes[k] !== 1) continue;
    if (k < pol.seeds.length) continue;
    const px = provinces.centroids[p * 2] || 0;
    const py = provinces.centroids[p * 2 + 1] || 0;
    let best = -1, bestD = Infinity;
    for (let q = 0; q < provinces.count; q++) {
      if (q === p) continue;
      const kq = pol.polityOf[q];
      if (kq < 0 || pol.sizes[kq] <= 1) continue;
      const dx = (provinces.centroids[q * 2] || 0) - px;
      const dy = (provinces.centroids[q * 2 + 1] || 0) - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = q; }
    }
    if (best >= 0) {
      pol.sizes[k] -= 1;
      pol.polityOf[p] = pol.polityOf[best];
      pol.sizes[pol.polityOf[best]] += 1;
    }
  }
  const sizesNow = Array.from(pol.sizes).filter((s) => s > 0).sort((a, b) => a - b);
  const medNow = sizesNow[Math.floor(sizesNow.length / 2)] || 1;
  const maxNow = sizesNow[sizesNow.length - 1] || 1;
  const t4 = Date.now();
  const merged = pol.polityOf;
  const size = Array.from(pol.sizes);
  const aliveIds = [];
  for (let k = 0; k < pol.count; k++) if (size[k] > 0) aliveIds.push(k);
  aliveIds.sort((a, b) => size[b] - size[a]);
  const bigSeeds = aliveIds.slice(0, Math.min(6, aliveIds.length));
  const bigSet = new Set(bigSeeds);
  console.log(`[5/6] polities 加权 ${Date.now() - t4}ms · ${pol.count} 个 · max/median ${(maxNow / medNow).toFixed(1)}× · 大国 ${bigSeeds.map((k) => size[k]).join('/')}`);
  // ── 5b. 成片无主区：在“小国连通块”里选一块离大国最远的边疆，整片去掉归属 ──
  // 只吞小国（不动大国），BFS 保证连片；无主省写 biome='alpine'，
  // 让 unownedProvinceColor 混出灰绿（不是 beach 的沙黄）。
  const provsByMerged = Array.from({ length: pol.count }, () => []);
  for (let p = 0; p < provinces.count; p++) {
    const k = merged[p];
    if (k >= 0) provsByMerged[k].push(p);
  }
  const mcx = new Float64Array(pol.count), mcy = new Float64Array(pol.count);
  for (let k = 0; k < pol.count; k++) {
    if (!(size[k] > 0)) continue;
    let a = 0, sx = 0, sy = 0;
    for (const p of provsByMerged[k]) {
      const ar = provinces.areaSum[p] || 1;
      a += ar; sx += (provinces.centroids[p * 2] || 0) * ar; sy += (provinces.centroids[p * 2 + 1] || 0) * ar;
    }
    if (a > 0) { mcx[k] = sx / a; mcy[k] = sy / a; }
  }
  const bigC = bigSeeds.map((k) => [mcx[k], mcy[k]]);
  // 找最大陆块：无主种子必须在大陆块里，否则会落在小岛上，BFS 只能吞 2 个省
  const comp = new Int32Array(provinces.count).fill(-1);
  let bestComp = 0, bestCompSize = 0, compId = 0;
  for (let p = 0; p < provinces.count; p++) {
    if (comp[p] >= 0) continue;
    comp[p] = compId;
    const q = [p];
    let head = 0;
    while (head < q.length) {
      const x = q[head++];
      for (const nb of (padj[x] || [])) if (comp[nb] < 0) { comp[nb] = compId; q.push(nb); }
    }
    if (q.length > bestCompSize) { bestCompSize = q.length; bestComp = compId; }
    compId++;
  }
  const targetUnowned = Math.floor(provinces.count * UNOWNED_SHARE);
  let unownedProv = 0;
  const unownedOwners = new Set();
  let seedProv = -1, bestD = -1;
  for (let p = 0; p < provinces.count; p++) {
    if (comp[p] !== bestComp) continue;
    const k = merged[p];
    if (k < 0 || bigSet.has(k)) continue;
    const px = provinces.centroids[p * 2] || 0, py = provinces.centroids[p * 2 + 1] || 0;
    let d = Infinity;
    for (const [bx, by] of bigC) d = Math.min(d, (px - bx) ** 2 + (py - by) ** 2);
    if (d > bestD) { bestD = d; seedProv = p; }
  }
  if (seedProv < 0) seedProv = 0;
  {
    const q = [seedProv];
    const seen = new Set([seedProv]);
    while (q.length && unownedProv < targetUnowned) {
      const p = q.shift();
      const old = merged[p];
      if (old < 0) continue;
      merged[p] = -1;
      size[old] -= 1;
      unownedOwners.add(old);
      unownedProv++;
      for (const nb of (padj[p] || [])) {
        if (!seen.has(nb)) { seen.add(nb); q.push(nb); }
      }
    }
  }
  const bigSizesNow = bigSeeds.map((k) => size[k]).sort((a, b) => b - a);
  console.log(`[5b/6] 无主区 ${unownedProv} 省 / 触及 ${unownedOwners.size} 个势力（目标 ${targetUnowned}）· 大国 ${bigSizesNow.join('/')}`);
  // 合并后的势力邻接 + 颜色（28 色，同色不相邻）
  const adjP2 = polityAdjacency(padj, merged);
  const alive = [];
  for (let k = 0; k < pol.count; k++) if (size[k] > 0) alive.push(k);
  const remap = new Int32Array(pol.count).fill(-1);
  alive.forEach((k, i) => { remap[k] = i; });
  const adjAlive = alive.map((k) => new Set(Array.from(adjP2[k] || []).map((j) => remap[j]).filter((j) => j >= 0)));
  const col = colorGraph(alive.length, adjAlive, 40);
  let sameColorAdj = 0;
  for (let i = 0; i < alive.length; i++) {
    for (const j of adjAlive[i]) if (j > i && col.color[i] === col.color[j]) sameColorAdj++;
  }
  const PALETTE = ['#c4544a', '#cf7a3e', '#cfa843', '#9aab4f', '#6fa556', '#4f9484',
    '#4a80ad', '#5a6fae', '#7669ae', '#9a5f96', '#b5637e', '#a87a5a',
    '#7f8f9e', '#8a9a63', '#c9a05a', '#8f6f9a', '#b9776b', '#c79a5f',
    '#c9bf6d', '#8fae7b', '#6fa79a', '#6f8dbf', '#8a7dbf', '#b0799f',
    '#8f8470', '#7fb0c2', '#a8b56b', '#6f9a8a', '#b08a6a', '#9a7f6a',
    '#8aa07a', '#7a9a9a', '#9a8aa0', '#b07a9a', '#a0a06a', '#6a8ab0',
    '#b06a6a', '#7a9a6a', '#a08a5a', '#6a9a8a'];
  const colorOfPol = (k) => {
    const i = remap[k];
    return i >= 0 ? PALETTE[col.color[i] % PALETTE.length] : '#9a9a9a';
  };
  console.log(`[5/6] colors ${col.colors} · 存活 ${alive.length} · max/median ${(maxNow / medNow).toFixed(1)}×`);
  const bigSizes = bigSeeds.map((s) => size[s]).sort((a, b) => b - a);
  const smallSizes = alive.filter((k) => !bigSet.has(k)).map((k) => size[k]).sort((a, b) => b - a);
  console.log(`      大国 ${bigSizes.join('/')} · 小国中位 ${smallSizes[Math.floor(smallSizes.length / 2)] || 0} · 最大/中位 ${(bigSizes[0] / Math.max(1, smallSizes[Math.floor(smallSizes.length / 2)] || 1)).toFixed(1)}×`);

  // ── 6. 名称 + 写 .sitian ──
  const provNames = generateNames({ count: provinces.count, seed: SEED + 3, kind: 'province' });
  const polNames = generateNames({ count: pol.count, seed: SEED + 4, kind: 'polity' });
  const seaNames = generateNames({ count: sea.count, seed: SEED + 5, kind: 'sea' });
  const payload = buildScenarioPayload({
    cells, terrain, provinces, polities: { ...pol, polityOf: merged, sizes: Int32Array.from(size) },
    rings, coastRings,
    sea, seaRings: seaGeo.rings,
    seaNameOf: (i) => seaNames[i] || `海域 ${i + 1}`,
    mapScope: MAP_SCOPE,
    provinceNameOf: (i) => provNames[i] || `新省 ${i + 1}`,
    polityNameOf: (k) => polNames[k] || `势力 ${k + 1}`,
    colorOfProvince: (i) => colorOfPol(merged[i] >= 0 ? merged[i] : 0),
    colorOfPolity: (k) => colorOfPol(k),
  });
  // 无主省：biome 写成 alpine（灰绿），避免 unownedProvinceColor 混出 beach 沙黄
  const ownedIds = new Set(Object.keys(payload.ownership));
  let unownedInTerrain = 0;
  for (const prov of payload.terrain) {
    if (prov.kind === 'sea') continue;
    if (ownedIds.has(prov.id)) continue;
    prov.biome = 'alpine';
    prov.color = '#d8d2c2';
    unownedInTerrain++;
  }
  // 无主区中心/包围盒（给真机截图取景用）
  let ux = 0, uy = 0, un = 0;
  let uMinX = Infinity, uMinY = Infinity, uMaxX = -Infinity, uMaxY = -Infinity;
  for (let p = 0; p < provinces.count; p++) {
    if (merged[p] >= 0) continue;
    const x = provinces.centroids[p * 2] || 0, y = provinces.centroids[p * 2 + 1] || 0;
    ux += x; uy += y; un++;
    uMinX = Math.min(uMinX, x); uMinY = Math.min(uMinY, y);
    uMaxX = Math.max(uMaxX, x); uMaxY = Math.max(uMaxY, y);
  }
  const unownedCentroid = un ? { x: +(ux / un).toFixed(1), y: +(uy / un).toFixed(1) } : null;

  const sample = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  const s = sample.scenarios;
  const bmKey = Object.keys(s.baseMaps)[0];
  const bm = s.baseMaps[bmKey];
  bm.terrain = payload.terrain;
  bm.heightmap = payload.heightmap;
  bm.landFeatures = payload.landFeatures;
  bm.rivers = [];
  bm.terrainLabels = [];
  bm.burgs = [];
  for (const sc of Object.values(s.scenarios)) {
    sc.polities = payload.polities;
    sc.ownership = payload.ownership;
    sc.labels = [];
    sc.markers = [];
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let totalPts = 0, landPts = 0, seaPts = 0, landRings = 0, seaRings = 0;
  for (const p of payload.terrain) {
    for (const r of [p, ...(p.extraRings || [])]) {
      const n = ((r && r.points) || []).length;
      totalPts += n;
      if (p.kind === 'sea') { seaPts += n; seaRings++; } else { landPts += n; landRings++; }
    }
  }
  console.log(`[6/6] 落库前点账：${payload.terrain.length} 省 / 环点 ${totalPts}（陆 ${landPts} @ ${landRings} 环 / 海 ${seaPts} @ ${seaRings} 环；smooth=${SMOOTH} noiseAmp=${NOISE_AMP.toFixed(2)} rdp=${RDP_EPS}）`);
  fs.writeFileSync(OUT, JSON.stringify(sample));
  const baseName = path.basename(OUT).replace(/\.sitian$/i, '');
  const baseline = {
    scene: 'accept_cells',
    seed: SEED,
    world: { w: W, h: H, spacing: SPACING },
    grid: { w: cells.cellsX, h: cells.cellsY, cells: cells.count },
    provinces: {
      total: payload.terrain.length,
      land: payload.terrain.filter((p) => p.kind !== 'sea').length,
      requested: PROVINCES,
      grew: provinces.count,
      cellsPerProvince: +(cells.count / Math.max(1, provinces.count)).toFixed(1),
      // 2026-12-30：环总数与 preSmoothed 覆盖（验收夹具校验器 A1/A2 读这里）
      rings: sceneRingStats(sample).rings,
      preSmoothed: sceneRingStats(sample).preSmoothed,
    },
    seaZones: {
      total: payload.terrain.filter((p) => p.kind === 'sea').length,
      coastal: sea.stats.coastalZones,
      inland: sea.stats.inlandZones,
      open: sea.stats.openZones,
      zoneArea: SEA_AREA,
    },
    // 2026-12-30：省形口径（与产品 genDefaults 比对，A4 守）+ 内容指纹（A3 守）
    genParams: {
      borderSmooth: SMOOTH,
      borderNoise: SPACING > 0 ? +(NOISE_AMP / SPACING).toFixed(4) : 0,
      rdpEps: RDP_EPS,
      spacing: SPACING,
      seaBorderStraight: SEA_STRAIGHT,
      seaZoneArea: SEA_AREA,
      fillInlandSeas: FILL_INLAND_SEAS == null ? CELLS_GEN_DEFAULTS.fillInlandSeas : FILL_INLAND_SEAS,
      inlandBasinDepth: INLAND_BASIN_DEPTH == null ? CELLS_GEN_DEFAULTS.inlandBasinDepth : INLAND_BASIN_DEPTH,
      // 有意偏离产品默认：2.5M 格 + 噪声 → 环点 8.0M → JSON 超 V8 字符串上限（>512MB）
      genDefaultsBorderNoise: CELLS_GEN_DEFAULTS.borderNoise,
      borderNoiseOverridden: NOISE_AMP === 0 && NOISE_ARG === '',
    },
    mapScope: {
      mode: MAP_SCOPE ? 'global' : 'local',
      edgeWobble: Number.isFinite(EDGE_WOBBLE) ? EDGE_WOBBLE : null,
      polarFragBand: Number.isFinite(POLAR_BAND) ? POLAR_BAND : null,
      polarFragAmp: Number.isFinite(POLAR_AMP) ? POLAR_AMP : null,
    },
    polities: { total: payload.polities.length, requested: POLITIES, big: bigSeeds.length, bigSizes, smallMedian: smallSizes[Math.floor(smallSizes.length / 2)] || 0 },
    colors: { used: col.colors, sameColorAdjacent: sameColorAdj },
    unowned: { target: targetUnowned, actual: unownedInTerrain, polities: unownedOwners.size, centroid: unownedCentroid },
    contentSha256: canonicalSceneSha256(sample),   // A3 守：同 seed 同生成器必须一致
    bytes: fs.statSync(OUT).size,
    ms: Date.now() - t0,
  };
  fs.writeFileSync(path.join(OUT_DIR, baseName + '-baseline.json'), JSON.stringify(baseline, null, 2));
  console.log(`[6/6] 写出 ${OUT}（${(baseline.bytes / 1e6).toFixed(1)} MB / ${baseline.ms}ms）`);
  console.log(JSON.stringify(baseline));
  fs.rmSync(TMP, { recursive: true, force: true });
}

main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
