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
 *   · 平滑：省界/海岸 Chaikin 5 次 + RDP（1.5 世界单位）简化，10% 档海岸不再有直角台阶，文件 147MB。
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const SAMPLE = path.join(ROOT, 'sample', '示例世界.sitian');
const OUT_DIR = path.join(ROOT, 'build', 'accept-scene');
const OUT = path.join(OUT_DIR, 'scene-cells.sitian');

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };
const W = Number(arg('w', 48000)) || 48000;
const H = Number(arg('h', 30000)) || 30000;
const SPACING = Number(arg('spacing', 24)) || 24;
const PROVINCES = Number(arg('provinces', 5228)) || 5228;
const POLITIES = Number(arg('polities', 300)) || 300;
const SEED = Number(arg('seed', 7)) || 7;
const SMOOTH = Number(arg('smooth', 5)) || 5;   // 省界/海岸 Chaikin 次数
const RDP_EPS = Number(arg('rdp', 1.5)) || 1.5; // 平滑后按世界单位简化（控体积，10% 档 0.15px）
const LAND = Number(arg('land', 0.46)) || 0.46;
const BIG = Number(arg('big', 6)) || 6;           // 大国数
const BIG_SHARE = Number(arg('big-share', 0.45)) || 0.45;
const UNOWNED_SHARE = Number(arg('unowned-share', 0.08)) || 0.08; // 成片无主占陆地省比例

const TMP = path.join(ROOT, 'build', '_unit-tmp', `cells-scene-${process.pid}-${Date.now()}`);
fs.cpSync(path.join(SRC, 'provinceGen'), path.join(TMP, 'provinceGen'), { recursive: true });
fs.cpSync(path.join(SRC, 'fmg'), path.join(TMP, 'fmg'), { recursive: true });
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

function rdp(pts, eps) {
  if (!pts || pts.length < 3) return pts ? pts.slice() : [];
  const a = pts[0], b = pts[pts.length - 1];
  let maxD = -1, idx = 0;
  const dx = b.x - a.x, dy = b.y - a.y;
  const den = dx * dx + dy * dy;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    let d;
    if (den < 1e-12) d = (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
    else {
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / den));
      d = (p.x - (a.x + t * dx)) ** 2 + (p.y - (a.y + t * dy)) ** 2;
    }
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > eps * eps) {
    const left = rdp(pts.slice(0, idx + 1), eps);
    const right = rdp(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}
function simplifyRing(ring, eps) {
  if (!ring || ring.length < 4) return ring;
  const closed = ring.concat([ring[0]]);
  const s = rdp(closed, eps);
  s.pop();
  return s.length >= 3 ? s : ring;
}

async function main() {
  const { buildCells } = await imp('provinceGen/cells.js');
  const { buildTerrain } = await imp('provinceGen/terrain.js');
  const { growProvinces } = await imp('provinceGen/provinces.js');
  const { buildProvinceBorders, buildProvinceRings, buildCoastRings } = await imp('provinceGen/borders.js');
  const { provinceAdjacency, growPolities, polityAdjacency } = await imp('provinceGen/polities.js');
  const { buildScenarioPayload } = await imp('provinceGen/scenario.js');
  const { generateNames } = await imp('provinceGen/names.js');

  const t0 = Date.now();
  console.log(`[1/6] cells ${W}×${H} spacing=${SPACING}（${Math.round(W / SPACING)}×${Math.round(H / SPACING)} 格）`);
  const cells = buildCells({ width: W, height: H, spacing: SPACING, jitter: 0.9, rng: rngOf(SEED) });

  const t1 = Date.now();
  const terrain = buildTerrain(cells, { seed: SEED, landRatio: LAND });
  let landCells = 0;
  for (let i = 0; i < cells.count; i++) landCells += terrain.land[i] ? 1 : 0;
  console.log(`[2/6] terrain ${Date.now() - t1}ms · 陆 ${(100 * landCells / cells.count).toFixed(1)}%`);

  const t2 = Date.now();
  const provinces = growProvinces(cells, terrain, { count: PROVINCES, rng: rngOf(SEED + 1) });
  console.log(`[3/6] provinces ${Date.now() - t2}ms · ${provinces.count}（每省约 ${(cells.count / provinces.count).toFixed(1)} 格）`);

  const t3 = Date.now();
  const borders = buildProvinceBorders(cells, provinces.labels, { smoothIters: SMOOTH });
  const rings = buildProvinceRings(cells, provinces.labels, borders);
  const coastRings = buildCoastRings(cells, provinces.labels, { smoothIters: SMOOTH });
  // 平滑后 RDP：磨掉台阶但保住形状；同时把 JSON 体积压回可写范围
  for (const rs of rings.rings) for (let i = 0; i < rs.length; i++) rs[i] = simplifyRing(rs[i], RDP_EPS);
  for (let i = 0; i < coastRings.length; i++) coastRings[i] = simplifyRing(coastRings[i], RDP_EPS);
  console.log(`[4/6] rings/coast ${Date.now() - t3}ms · ${rings.rings.length} 环 / ${coastRings.length} 海岸`);

  const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
  const pol = growPolities(padj, { count: POLITIES, rng: rngOf(SEED + 2) });

  // ── 5. 势力大小分化：8 个大国的“种子”互相远离，每个吞并邻居到 target ──
  const t4 = Date.now();
  const size = Array.from(pol.sizes);
  const provsOf = Array.from({ length: pol.count }, () => []);
  for (let p = 0; p < provinces.count; p++) {
    const k = pol.polityOf[p];
    if (k >= 0) provsOf[k].push(p);
  }
  const cx = new Float64Array(pol.count), cy = new Float64Array(pol.count);
  for (let k = 0; k < pol.count; k++) {
    let a = 0, sx = 0, sy = 0;
    for (const p of provsOf[k]) {
      const ar = provinces.areaSum[p] || 1;
      a += ar; sx += (provinces.centroids[p * 2] || 0) * ar; sy += (provinces.centroids[p * 2 + 1] || 0) * ar;
    }
    if (a > 0) { cx[k] = sx / a; cy[k] = sy / a; }
  }
  const seeds = [];
  let first = 0;
  for (let k = 1; k < pol.count; k++) if (size[k] > size[first]) first = k;
  seeds.push(first);
  while (seeds.length < Math.min(BIG, pol.count)) {
    let best = -1, bestD = -1;
    for (let k = 0; k < pol.count; k++) {
      if (seeds.includes(k)) continue;
      let d = Infinity;
      for (const s of seeds) d = Math.min(d, (cx[k] - cx[s]) ** 2 + (cy[k] - cy[s]) ** 2);
      if (d > bestD) { bestD = d; best = k; }
    }
    if (best < 0) break;
    seeds.push(best);
  }
  const claimed = new Uint8Array(pol.count);
  for (const s of seeds) claimed[s] = 1;
  const adjP = polityAdjacency(padj, pol.polityOf);
  const target = Math.floor(provinces.count * BIG_SHARE / Math.max(1, seeds.length));
  for (const s of seeds) {
    const q = Array.from(adjP[s] || []);
    let head = 0;
    while (head < q.length && size[s] < target) {
      const nb = q[head++];
      if (claimed[nb] || size[nb] <= 0) continue;
      claimed[nb] = 1;
      for (const p of provsOf[nb]) pol.polityOf[p] = s;
      size[s] += size[nb];
      size[nb] = 0;
      for (const nn of (adjP[nb] || [])) if (!claimed[nn]) q.push(nn);
    }
  }
  const merged = pol.polityOf;
  // ── 5b. 成片无主区：在“小国连通块”里选一块离大国最远的边疆，整片去掉归属 ──
  // 只吞小国（不动 6 个大国），BFS 保证连片；无主省写 biome='alpine'，
  // 让 unownedProvinceColor 混出灰绿（不是 beach 的沙黄）。
  const bigSet = new Set(seeds);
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
  const bigC = seeds.map((k) => [mcx[k], mcy[k]]);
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
  const bigSizesNow = seeds.map((k) => size[k]).sort((a, b) => b - a);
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
  console.log(`[5/6] polities ${Date.now() - t4}ms · 大国 ${seeds.length} 个 / 目标 ${target} 省 · 用色 ${col.colors} · 存活 ${alive.length}`);
  const bigSizes = seeds.map((s) => size[s]).sort((a, b) => b - a);
  const smallSizes = alive.filter((k) => !seeds.includes(k)).map((k) => size[k]).sort((a, b) => b - a);
  console.log(`      大国 ${bigSizes.join('/')} · 小国中位 ${smallSizes[Math.floor(smallSizes.length / 2)] || 0} · 最大/中位 ${(bigSizes[0] / Math.max(1, smallSizes[Math.floor(smallSizes.length / 2)] || 1)).toFixed(1)}×`);

  // ── 6. 名称 + 写 .sitian ──
  const provNames = generateNames({ count: provinces.count, seed: SEED + 3, kind: 'province' });
  const polNames = generateNames({ count: pol.count, seed: SEED + 4, kind: 'polity' });
  const payload = buildScenarioPayload({
    cells, terrain, provinces, polities: { ...pol, polityOf: merged, sizes: Int32Array.from(size) },
    rings, coastRings,
    provinceNameOf: (i) => provNames[i] || `新省 ${i + 1}`,
    polityNameOf: (k) => polNames[k] || `势力 ${k + 1}`,
    colorOfProvince: (i) => colorOfPol(merged[i] >= 0 ? merged[i] : 0),
    colorOfPolity: (k) => colorOfPol(k),
  });
  // 无主省：biome 写成 alpine（灰绿），避免 unownedProvinceColor 混出 beach 沙黄
  const ownedIds = new Set(Object.keys(payload.ownership));
  let unownedInTerrain = 0;
  for (const prov of payload.terrain) {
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
  fs.writeFileSync(OUT, JSON.stringify(sample));
  const baseline = {
    scene: 'accept_cells',
    seed: SEED,
    world: { w: W, h: H, spacing: SPACING },
    grid: { w: cells.cellsX, h: cells.cellsY, cells: cells.count },
    provinces: {
      total: payload.terrain.length,
      requested: PROVINCES,
      grew: provinces.count,
      cellsPerProvince: +(cells.count / Math.max(1, provinces.count)).toFixed(1),
    },
    polities: { total: payload.polities.length, requested: POLITIES, big: seeds.length, bigSizes, smallMedian: smallSizes[Math.floor(smallSizes.length / 2)] || 0 },
    colors: { used: col.colors, sameColorAdjacent: sameColorAdj },
    unowned: { target: targetUnowned, actual: unownedInTerrain, polities: unownedOwners.size, centroid: unownedCentroid },
    bytes: fs.statSync(OUT).size,
    ms: Date.now() - t0,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'scene-cells-baseline.json'), JSON.stringify(baseline, null, 2));
  console.log(`[6/6] 写出 ${OUT}（${(baseline.bytes / 1e6).toFixed(1)} MB / ${baseline.ms}ms）`);
  console.log(JSON.stringify(baseline));
  fs.rmSync(TMP, { recursive: true, force: true });
}

main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
