#!/usr/bin/env node
/**
 * 地形/观感探针：同一 seed 生成 cells + 地形，量**政治档地形调制图**的起伏（2026-12-11）。
 *
 * 为什么量这个、不量别的：
 *   政治档上你看到的“山地隆起” = 国色 `overlay` 一张双向调制图（`heightmapRaster.js#buildShadeMap`
 *   的 `overlay` 模式）。国色是常量，所以**看起来有没有起伏、有没有亮面**完全由这张图决定。
 *   图恒等于 0.5 → 屏幕上是平涂。
 *
 * 🔴 2026-12-11 教训（别再用旧口径判）：这张图以前是 `multiply` 乘子（**只能压暗**），
 *   所以判据写成 `MAD/mean`；用户的原话是「我只看到阴影，没看到地形。EU4 的地形甚至是亮的，
 *   有山脉和高原的地方很亮」。现在必须**同时**看两条：
 *     · `madRatio ≥ 0.06`  —— 有起伏（不能是平涂）
 *     · `brightShare ≥ 0.15` —— **有亮面**（高原/山体真的比中性亮）
 *   只看第一条会漏掉“整幅只有阴影”这种丑法。
 *
 * 直接 import 生产实现，**不在探针里复制公式** —— 复制过一次，两边漂移过一次（0.0973 vs 0.0978 那次）。
 *
 * 用法：
 *   node --import ./scripts/tests/tools/_esm_register.mjs scripts/tests/tools/probe_terrain_detail.mjs --seed 7
 *   ... --ridge 0 --json
 * 参数：--seed --land --cells --width --height --ridge（山脊幅度）--alt --light --json
 */
import { buildCells } from '../../../src/renderer/src/utils/provinceGen/cells.js';
import { buildTerrain, SEA_LEVEL } from '../../../src/renderer/src/utils/provinceGen/terrain.js';
import { buildShadeMap } from '../../../src/renderer/src/utils/heightmapRaster.js';
import { COUNTRY_SHADE_GAINS } from '../../../src/renderer/src/scenario/reliefMode.js';
import { makeRng } from '../../../src/renderer/src/utils/voronoiBatch.js';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}
const num = (name, def) => {
  const v = Number(arg(name, def));
  return Number.isFinite(v) ? v : def;
};

const seed = num('seed', 7);
const landRatio = num('land', 0.4);
const width = num('width', 35000);
const height = num('height', 24000);
const cellsAcross = num('cells', 200);
const asJson = !!arg('json', false);

// 与 `generateCellsProvinces` 同一个格距口径（按“至少 24k 格”兜底）
const spacing = Math.min(
  Math.sqrt((width * height) / (5000 * 12)),
  Math.sqrt((width * height) / 24000) * (cellsAcross / 200),
);

const cells = buildCells({
  width, height, spacing, jitter: 0.9,
  rng: { next: makeRng(Math.abs(Math.floor(seed)) >>> 0 || 1) },
});
const terrainOpts = { seed, landRatio };
// 山脊幅度：默认 0（= 与旧世界完全一致）；量“生成器这一项有没有用”时传 --ridge 26
terrainOpts.ridgeAmp = num('ridge', 0);
const terrain = buildTerrain(cells, terrainOpts);

const cols = cells.cellsX | 0;
const rows = cells.cellsY | 0;
const gains = {
  altGain: num('alt', COUNTRY_SHADE_GAINS.altGain),
  lightGain: num('light', COUNTRY_SHADE_GAINS.lightGain),
  norm: COUNTRY_SHADE_GAINS.norm,
};
// **生产实现**（overlay 双向调制）：0..1，0.5 = 中性
const map = buildShadeMap(terrain.h, cols, rows, {
  overlay: true, ...gains, min: 0.06, max: 0.94, minSpread: 0.05,
});

const vals = [];
for (let i = 0; i < map.length; i++) if (terrain.land[i] === 1) vals.push(map[i]);
vals.sort((a, b) => a - b);
const n = vals.length;
const mean = vals.reduce((a, b) => a + b, 0) / n;
const med = vals[n >> 1];
const mad = vals.map((v) => Math.abs(v - med)).sort((a, b) => a - b)[n >> 1];
const q = (p) => vals[Math.min(n - 1, Math.floor(p * n))];
let bright = 0, dark = 0;
for (let i = 0; i < n; i++) { if (vals[i] >= 0.55) bright++; else if (vals[i] <= 0.45) dark++; }

let slopeSum = 0;
for (let i = 0; i < terrain.slope.length; i++) if (terrain.land[i] === 1) slopeSum += terrain.slope[i];
let capped = 0;
for (let i = 0; i < terrain.h.length; i++) if (terrain.land[i] === 1 && terrain.h[i] >= 99.5) capped++;

const res = {
  seed,
  ridgeAmp: terrainOpts.ridgeAmp,
  cells: cols + 'x' + rows,
  landRatioActual: +(n / (cols * rows)).toFixed(4),
  gains,
  mean: +mean.toFixed(4),
  p10: +q(0.10).toFixed(4), p50: +med.toFixed(4), p90: +q(0.90).toFixed(4),
  mad: +mad.toFixed(4),
  madRatio: +(mad / (med || 1)).toFixed(4),
  brightShare: +(bright / n).toFixed(4),
  darkShare: +(dark / n).toFixed(4),
  slopeMean: +(slopeSum / n).toFixed(4),
  cappedPct: +(100 * capped / n).toFixed(2),
  lakePct: +(100 * terrain.stats.lakeCells / n).toFixed(2),
  riverPct: +(100 * terrain.stats.riverCells / n).toFixed(2),
  pass: (mad / (med || 1)) >= 0.06 && (bright / n) >= 0.15,
};
if (asJson) { console.log(JSON.stringify(res, null, 2)); } else {
  console.log(`seed=${seed} ridge=${res.ridgeAmp} land=${res.landRatioActual} cells=${res.cells}`);
  console.log(`调制图  mean=${res.mean}  p10=${res.p10} p50=${res.p50} p90=${res.p90}`);
  console.log(`MAD=${res.mad}  MAD/p50=${res.madRatio}  **亮面=${(res.brightShare * 100).toFixed(1)}%**  `
    + `暗面=${(res.darkShare * 100).toFixed(1)}%  slopeMean=${res.slopeMean}`);
  console.log(`封顶=${res.cappedPct}%  湖=${res.lakePct}%  河=${res.riverPct}%`);
  console.log(res.pass
    ? '✅ 过（起伏 ≥0.06 且亮面 ≥15%）'
    : '❌ 不过 —— 要么太平，要么只有阴影没有亮面');
}
process.exitCode = res.pass ? 0 : 1;
