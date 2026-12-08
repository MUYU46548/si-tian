#!/usr/bin/env node
/**
 * 只读探针：概览档下「3–4 格短棍」还在不在画布上（卡 `066a58db` 的判据前置测量）。
 *
 * 为什么先量：那张卡写于 2026-11-08，当时渲染层**没有长度闸门**；12-03 才立了
 * **按宽度**的分级（`riverPassesLod`，远档只画 width 高的主河）。宽度与长度高度相关 ——
 * 所以卡上说的"48% 短棍"可能早已被宽度 LOD 挡掉。不先量就加第二套闸门 = 违反本项目红线。
 *
 * 做工与 `_audit_river_scale.mjs` 完全同一套（同一轮廓、同一管线、同一引擎）。
 * 用法：node scripts/tests/tools/_audit_river_lod_short.mjs [--cells 192] [--seed 7]
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '..', '..', '..');
const UTILS = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };

async function loadViaTmp(entry) {
  const seen = new Map();
  const queue = [entry];
  while (queue.length) {
    const f = queue.pop().replace(/\\/g, '/');
    if (seen.has(f)) continue;
    const src = fs.readFileSync(path.join(UTILS, f), 'utf8');
    seen.set(f, src);
    for (const m of src.matchAll(/from '(\.\.?\/[^']+)'/g)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
      queue.push(rel.endsWith('.js') ? rel : rel + '.js');
    }
  }
  const tmpRoot = path.join(ROOT, 'build', '.tmp-modules');
  fs.mkdirSync(tmpRoot, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(tmpRoot, 'run-'));
  for (const [f, src] of seen) {
    const fixed = src.replace(/from '(\.\.?\/[^']+)'/g, (all, spec) => (spec.endsWith('.js') ? all : `from '${spec}.js'`));
    const dest = path.join(tmp, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fixed);
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const mod = await import(pathToFileURL(path.join(tmp, entry)).href);
  fs.rmSync(tmp, { recursive: true, force: true });
  return mod;
}

const mkRing = (cx, cy, r, n, wobble, seed) => {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const w = 1 + Math.sin(a * 3 + seed) * wobble + Math.sin(a * 7 + seed * 2) * wobble * 0.5;
    pts.push({ x: cx + Math.cos(a) * r * w, y: cy + Math.sin(a) * r * w * 0.72 });
  }
  return pts;
};
const RING = [
  { id: 'p1', name: 'A', kind: 'land', color: '#c9a06a', points: mkRing(0, 0, 900, 90, 0.16, 1.2) },
  { id: 'p2', name: 'B', kind: 'land', color: '#a8b98a', points: mkRing(600, 380, 330, 50, 0.2, 2.7) },
];

const PIPE = await loadViaTmp('terrainPipeline.js');
const R = await loadViaTmp('fmg/rivers.js');
const POL = await loadViaTmp('riverPolish.js');
const P = await loadViaTmp('terrainParams.js');
const C = await loadViaTmp('coastline.js');

const CELLS = Number(arg('cells', '192'));
const SEED = Number(arg('seed', '7'));
const MIN_FLUX = Number(arg('minflux', '120'));

// 产品口径：面板参数 → toSynthesisOptions（8 河口排水骨架 + 260 丘陵）→ terrainPipeline
const mask = C.buildLandMask(RING);
const t = PIPE.synthesizeTerrain(RING, P.toSynthesisOptions(
  P.normalizeTerrainParams({ cellsAcross: CELLS, seed: SEED }).params, { isLand: mask.lookup }));
const hm = t && (t.heightmap || t);
if (!hm || !hm.grid) { console.log('❌ 合成失败', Object.keys(t || {})); process.exit(1); }
const net = R.buildRiverNetwork({ grid: hm.grid, h: hm.h, lakes: hm.lakes }, { minFlux: MIN_FLUX });
const list = net.rivers || [];
const wMax = Math.max(0, ...list.map((r) => Number(r && r.width) || 0));

const bucket = (n) => (n <= 2 ? '<=2' : n <= 4 ? '3-4' : n <= 6 ? '5-6' : n <= 10 ? '7-10' : n <= 20 ? '11-20' : '21+');
const hist = {};
for (const r of list) { const k = bucket((r.points || []).length); hist[k] = (hist[k] || 0) + 1; }
// ⚠️ 口径：卡 `066a58db` 数的是 `cells.length`（**格数**）；`points.length` 是含 meander 插点的点列。
//    两个口径差 3~4 倍，混用会得出相反结论 —— 两种都印出来。
const histCells = {};
for (const r of list) { const k = bucket((r.cells || []).length); histCells[k] = (histCells[k] || 0) + 1; }

console.log(`格 ${hm.grid && hm.grid.cellsX}×${hm.grid && hm.grid.cellsY} / spacing ${(hm.grid && hm.grid.spacing || 0).toFixed(2)} / 河 ${list.length} 条 / 最宽 ${wMax.toFixed(3)}`);
console.log(`【全部·按格数 cells】${JSON.stringify(histCells)}   ← 卡的口径`);
console.log(`【全部·按点列 points】${JSON.stringify(hist)}`);
const shortAll = list.filter((r) => (r.cells || []).length <= 4).length;
console.log(`短棍（cells ≤4 格）${shortAll} 条 = ${(100 * shortAll / Math.max(1, list.length)).toFixed(0)}%`);

console.log('\n【按 LOD 分级后还在画面上的】（宽度分级 = 现状唯一闸门）');
for (const scale of [0.45, 0.487, 1.0, 3.0]) {
  const frac = POL.riverLodMinFrac(scale);
  const kept = list.filter((r) => POL.riverPassesLod(Number(r && r.width) || 0, wMax, scale));
  const short = kept.filter((r) => (r.cells || []).length <= 4).length;
  const kh = {};
  for (const r of kept) { const k = bucket((r.cells || []).length); kh[k] = (kh[k] || 0) + 1; }
  console.log(`  scale ${String(scale).padEnd(6)} 阈值 ${(frac * 100).toFixed(1)}% → 留 ${String(kept.length).padStart(4)}/${list.length} 条`
    + `，其中 cells≤4 ${String(short).padStart(3)} 条  ${JSON.stringify(kh)}`);
}
