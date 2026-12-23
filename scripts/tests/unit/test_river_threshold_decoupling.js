#!/usr/bin/env node
/**
 * Node 单元测试：河网成河阈值“按物理汇水面积”解耦（2026-12-23）
 *
 * 病根（卡 河流阈值口径raw-flux-与格数耦合-352e9684）：
 *   `buildRiverNetwork` 默认用 `minFlux`（格点汇流计数 × 降水），阈值与格数耦联 ——
 *   同一张 1600×1000 图，12k / 24k / 48k 三档分辨率按**物理陆地面积**算的河密度会漂 3 倍。
 * 修法（复用已有 `minDrainageArea`，不另写公式）：成河阈值改成世界单位² 的汇水面积；
 *   `genDefaults.riverMinDrainageArea` 默认 140（≈旧 flux 120 在默认图的等价物）。
 *
 * 守四件事：
 *   r1 默认值 + meta + store 透传：默认 140 是唯一事实源，面板/生成器读同一份；
 *   r2 解耦：同图三档分辨率，面积阈值下“每物理陆地面积河数”漂移 ≤1.25×；
 *   r3 对照：旧 flux 阈值同口径漂移 ≥2×（证明不是图本身没漂，是阈值在起作用）；
 *   r4 等价：默认分辨率档上面积 140 与 flux 120 的河数相近（≤1.4×）；面积阈值确实换算成 minFlux。
 * 用法：node scripts/tests/unit/test_river_threshold_decoupling.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const GEN = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen');
const U = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return {
    next() {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

(async () => {
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);
  const D = await import(pathToFileURL(path.join(GEN, 'genDefaults.js')).href);
  const HM = await import(pathToFileURL(path.join(U, 'heightMath.js')).href);
  const R = await import(pathToFileURL(path.join(U, 'fmg', 'rivers.js')).href);

  const W = 1200, H = 800;
  const rows = [];
  for (const target of [8000, 16000, 32000]) {
    const sp = Math.sqrt((W * H) / target);
    const cells = C.buildCells({ width: W, height: H, spacing: sp, jitter: 0.9, rng: makeRng(7) });
    const grid = {
      points: Array.from({ length: cells.count }, (_, i) => [cells.points[i * 2], cells.points[i * 2 + 1]]),
      cellsX: cells.cellsX, cellsY: cells.cellsY, spacing: sp,
    };
    const t = T.buildTerrain(cells, { seed: 7, landRatio: 0.4 });
    const climate = HM.buildClimateInputs(t.h, grid, {});
    const derived = HM.deriveLayers(t.h, grid.points,
      climate.lat ? (_p, i) => climate.lat[i] : null,
      climate.ocean ? (_p, i) => climate.ocean[i] : null);
    const hm = {
      h: Array.from(t.h), grid,
      temp: Array.from(derived.temperature), prec: Array.from(derived.precipitation),
      biome: Array.from(derived.biome), lakes: [],
    };
    let landArea = 0;
    for (let i = 0; i < cells.count; i++) if (t.land[i]) landArea += cells.area[i];
    const areaNet = R.buildRiverNetwork(hm, { minDrainageArea: 140 });
    const fluxNet = R.buildRiverNetwork(hm, { minFlux: 120 });
    rows.push({
      cells: cells.count,
      landArea,
      areaRivers: areaNet.rivers.length,
      areaDensity: areaNet.rivers.length / landArea,
      fluxRivers: fluxNet.rivers.length,
      fluxDensity: fluxNet.rivers.length / landArea,
      areaMinFlux: areaNet.stats.minFlux,
      fluxMinFlux: fluxNet.stats.minFlux,
    });
  }
  const ratio = (vals) => Math.max(...vals) / Math.min(...vals);

  check('r1 默认值/meta/store：riverMinDrainageArea 默认 140 且是唯一事实源', () => {
    assert(D.CELLS_GEN_DEFAULTS.riverMinDrainageArea === 140,
      `默认应为 140，实际 ${D.CELLS_GEN_DEFAULTS.riverMinDrainageArea}`);
    assert(D.CELLS_GEN_DEFAULTS.riverMinSourceRise === 0, '河源高出海面默认应为 0');
    const meta = D.GEN_PARAM_META.find((m) => m.key === 'riverMinDrainageArea');
    assert(meta && /140/.test(meta.hint || ''), 'meta 提示没写默认 140');
    const store = read(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'));
    assert(store.includes("genParam(opts, 'riverMinDrainageArea')")
      && /minDrainageArea: genParam\(opts, 'riverMinDrainageArea'\)/.test(store),
      'store 没把 riverMinDrainageArea 传成 buildRiverNetwork 的 minDrainageArea');
    return 'defaults 140 / meta / store 透传';
  });

  check('r2 解耦：三档分辨率下面积阈值河密度漂移 ≤1.25×', () => {
    const r = ratio(rows.map((x) => x.areaDensity));
    assert(r <= 1.25, `面积阈值河密度漂了 ${r.toFixed(2)}×（应 ≤1.25）：${rows.map((x) => x.areaRivers).join('/')}`);
    const totals = rows.map((x) => x.areaRivers);
    assert(Math.max(...totals) / Math.min(...totals) <= 1.25,
      `面积阈值总河数随分辨率漂 ${(Math.max(...totals) / Math.min(...totals)).toFixed(2)}×`);
    return `密度比 ${r.toFixed(2)}× · 河数 ${totals.join('/')}`;
  });

  check('r3 对照：旧 flux 阈值同口径漂移 ≥2×（证明是阈值在起作用）', () => {
    const r = ratio(rows.map((x) => x.fluxDensity));
    assert(r >= 2, `旧 flux 阈值只漂 ${r.toFixed(2)}×，对照组失效`);
    return `flux 漂 ${r.toFixed(2)}× · 河数 ${rows.map((x) => x.fluxRivers).join('/')}`;
  });

  check('r4 等价：默认密度档面积 140 ≈ flux 120；面积阈值确实换算成 minFlux', () => {
    const mid = rows[1];
    const eq = Math.max(mid.areaRivers, mid.fluxRivers) / Math.min(mid.areaRivers, mid.fluxRivers);
    assert(eq <= 1.4, `中间档河数差 ${eq.toFixed(2)}×（面积 ${mid.areaRivers} vs flux ${mid.fluxRivers}）`);
    const mf = rows.map((x) => x.areaMinFlux);
    assert(new Set(mf.map((v) => v.toFixed(2))).size === mf.length,
      `面积阈值没随分辨率换算成不同 minFlux：${mf.join(',')}`);
    return `中间档 ${mid.areaRivers} vs ${mid.fluxRivers}（${eq.toFixed(2)}×）；minFlux ${mf.map((v) => v.toFixed(1)).join('/')}`;
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail);
  console.log(`\n=== 河网阈值解耦 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('[fatal] ' + ((e && e.stack) || e)); process.exit(1); });
