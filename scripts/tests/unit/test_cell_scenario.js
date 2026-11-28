#!/usr/bin/env node
/**
 * Node 单元测试：cells 产物 → 产品数据形态（src/renderer/src/utils/provinceGen/scenario.js）
 *
 * 为什么要有这一层判据：
 *   P5 接线时最容易犯的错，是把 cells 的几何**另存一套**塞给渲染层（M1 明令禁止的"第二套几何"）。
 *   适配器必须做到：省 = 产品认的 {id,name,points}、势力 = {id,name}、归属能对上、
 *   高度图的 grid 与 cells 同构；而且**多环省不能丢环**（洞/飞地）。
 *
 * 用法：node scripts/tests/unit/test_cell_scenario.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `cellscenario-${process.pid}-${Date.now()}`);

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}
function near(a, b, tol, label) {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`${label}: 期望 ${b} ±${tol}，实际 ${a}`);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

const ringArea = (pts) => {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    s += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return Math.abs(s / 2);
};

async function main() {
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  for (const f of ['cells.js', 'heap.js', 'terrain.js', 'provinces.js', 'borders.js', 'polities.js', 'scenario.js']) {
    fs.copyFileSync(path.join(SRC, 'provinceGen', f), path.join(TMP, 'provinceGen', f));
  }
  fs.copyFileSync(path.join(SRC, 'fmg', 'lattice.js'), path.join(TMP, 'fmg', 'lattice.js'));
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));

  const { buildCells } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'cells.js')).href);
  const { buildTerrain } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'terrain.js')).href);
  const { growProvinces } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'provinces.js')).href);
  const { buildProvinceBorders, buildProvinceRings, buildCoastRings } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'borders.js')).href);
  const { provinceAdjacency, growPolities } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'polities.js')).href);
  const { buildScenarioPayload } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'scenario.js')).href);

  const cells = buildCells({ width: 320, height: 200, spacing: 8, jitter: 0.9, rng: mulberry32(7) });
  const terrain = buildTerrain(cells, { seed: 7, landRatio: 0.45 });
  const provinces = growProvinces(cells, terrain, { count: 40, rng: mulberry32(8) });
  const borders = buildProvinceBorders(cells, provinces.labels, { smoothIters: 1 });
  const rings = buildProvinceRings(cells, provinces.labels, borders);
  const coastRings = buildCoastRings(cells, provinces.labels, { smoothIters: 1 });
  const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
  const polities = growPolities(padj, { count: 6, rng: mulberry32(9) });

  const payload = buildScenarioPayload({
    cells, terrain, provinces, polities, rings,
    coastRings,
    provinceNameOf: (i) => `省${i}`,
    polityNameOf: (k) => `国${k}`,
    colorOfProvince: () => '#887766',
    colorOfPolity: () => '#aa5544',
  });

  check('s1 省列表：只导出有环的省，且 id 唯一、点数 ≥3', () => {
    assert(payload.terrain.length > 0, '没有导出任何省');
    const ids = new Set();
    for (const p of payload.terrain) {
      assert(!ids.has(p.id), `id 重复：${p.id}`);
      ids.add(p.id);
      assert(p.points.length >= 3, `${p.id} 只有 ${p.points.length} 点`);
      assert(p.kind === 'land', `${p.id} kind=${p.kind}`);
      assert(typeof p.name === 'string' && p.name.length > 0, `${p.id} 没有名字`);
    }
    return `${payload.terrain.length} 省`;
  });

  check('s2 势力：只导出有省的势力，颜色/名字齐', () => {
    assert(payload.polities.length > 0, '没有导出势力');
    for (const g of payload.polities) {
      assert(/^cellpol_\d+$/.test(g.id), `势力 id 形状不对：${g.id}`);
      assert(g.name && g.color, `${g.id} 缺名字或颜色`);
    }
    assert(payload.polities.length <= polities.count, '势力数超过生成结果');
    return `${payload.polities.length} 势力`;
  });

  check('s3 归属：ownership 的键是省 id、值是已导出的势力 id', () => {
    const provIds = new Set(payload.terrain.map((p) => p.id));
    const polIds = new Set(payload.polities.map((g) => g.id));
    const keys = Object.keys(payload.ownership);
    assert(keys.length > 0, '没有任何归属');
    for (const k of keys) {
      assert(provIds.has(k), `归属键不在省列表：${k}`);
      assert(polIds.has(payload.ownership[k]), `归属值不在势力列表：${payload.ownership[k]}`);
    }
    return `${keys.length} 省有主`;
  });

  check('s4 高度图：grid 与 cells 同构、h 长度一致', () => {
    const { grid, h, shoreline } = payload.heightmap;
    eq(grid.cellsX, cells.cellsX, 'cellsX');
    eq(grid.cellsY, cells.cellsY, 'cellsY');
    eq(grid.points.length, cells.count, 'grid.points');
    eq(h.length, cells.count, 'h 长度');
    near(shoreline, terrain.seaLevel, 1e-9, 'shoreline');
    return `${grid.cellsX}×${grid.cellsY} / ${h.length} 格`;
  });

  check('s5 面积：省环面积之和 ≈ 陆地格面积之和（±10%）', () => {
    const cellByProv = new Float64Array(provinces.count);
    for (let i = 0; i < cells.count; i++) {
      const p = provinces.labels[i];
      if (p >= 0) cellByProv[p] += cells.area[i];
    }
    let ringSum = 0;
    let cellSum = 0;
    let worst = 0;
    let worstId = -1;
    for (const p of payload.terrain) {
      const idx = Number(String(p.id).split('_')[1]);
      let a = ringArea(p.points);
      for (const r of p.extraRings || []) a += ringArea(r.points);
      ringSum += a;
      cellSum += cellByProv[idx];
      const e = Math.abs(a - cellByProv[idx]) / Math.max(1e-6, cellByProv[idx]);
      if (e > worst) { worst = e; worstId = idx; }
    }
    const err = Math.abs(ringSum - cellSum) / Math.max(1e-6, cellSum);
    assert(err < 0.10, `面积误差 ${(err * 100).toFixed(2)}%；最差省 ${worstId} 误差 ${(worst * 100).toFixed(2)}%（openRings=${rings.stats.openRings}）`);
    return `${ringSum.toFixed(1)} / ${cellSum.toFixed(1)}（误差 ${(err * 100).toFixed(2)}%）`;
  });

  check('s6 meta：生成凭据齐全（generator/cells/provinces/polities/spacing）', () => {
    const m = payload.meta;
    eq(m.generator, 'cells', 'generator');
    eq(m.cells, cells.count, 'cells');
    eq(m.provinces, payload.terrain.length, 'provinces');
    eq(m.polities, payload.polities.length, 'polities');
    near(m.spacing, cells.spacing, 1e-9, 'spacing');
    return JSON.stringify(m);
  });

  check('s7 海岸环：来自同一批 cell 边，环数 > 0 且每环 ≥3 点', () => {
    assert(Array.isArray(payload.landFeatures), 'landFeatures 不是数组');
    assert(payload.landFeatures.length > 0, '一条海岸环都没有');
    for (const f of payload.landFeatures) {
      assert(f.points && f.points.length >= 3, '海岸环点数不足');
      for (const q of f.points) assert(Number.isFinite(q.x) && Number.isFinite(q.y), '海岸环坐标非数');
    }
    eq(payload.meta.coastRings, payload.landFeatures.length, 'coastRings 计数');
    return `${payload.landFeatures.length} 环 / ${payload.landFeatures.reduce((s, f) => s + f.points.length, 0)} 点`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  — ${r.detail}` : ''}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('测试崩溃：', (err && err.stack) || err);
  process.exitCode = 1;
}).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 不影响结论 */ }
});
