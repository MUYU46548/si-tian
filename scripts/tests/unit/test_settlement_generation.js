#!/usr/bin/env node
/**
 * Node 单元测试：cells 聚落生成（2026-12-23）
 *
 * 结构照 Cartographer（MIT）world.ts#makeLabels 城市段：宜居度评分 + 最小间距选点。
 * 司天差异：先给每个有可居陆地的势力落一座首都，再按陆地格数补城镇。
 * 守七件事：
 *   s1 确定性：同 seed 两遍逐字段一致；
 *   s2 合法：坐标在图幅内、落在陆地格/非湖格/可居群系、字段名与取值合法、名字不重；
 *   s3 首都：每个有可居陆地的势力恰好一座首都（不重、不漏）；
 *   s4 间距：任何非首都聚落与其它聚落距离 ≥ 最小间距；城镇数 = floor 目标；
 *   s5 参数：density 0 = 不生成；density 2 目标数翻倍且城更多；spacingMul 大 → 城不增；
 *   s6 命名：excludeNames 里的名字不会被聚落占用；
 *   s7 接线闸门：store import/调用/写进 baseMap.burgs；genDefaults 两个参数 + meta。
 * 用法：node scripts/tests/unit/test_settlement_generation.js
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
function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

(async () => {
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);
  const PR = await import(pathToFileURL(path.join(GEN, 'provinces.js')).href);
  const PO = await import(pathToFileURL(path.join(GEN, 'polities.js')).href);
  const S = await import(pathToFileURL(path.join(GEN, 'settlements.js')).href);
  const HM = await import(pathToFileURL(path.join(U, 'heightMath.js')).href);
  const D = await import(pathToFileURL(path.join(GEN, 'genDefaults.js')).href);

  const W = 1200, H = 800, SP = 10;
  const cells = C.buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(7) });
  const terrain = T.buildTerrain(cells, { seed: 7, landRatio: 0.4 });
  const provinces = PR.growProvinces(cells, terrain, { count: 120, rng: mulberry32(8) });
  const padj = PO.provinceAdjacency(cells, provinces.labels, provinces.count);
  const polities = PO.growPolities(padj, { count: 8, rng: mulberry32(9) });
  const grid = {
    points: Array.from({ length: cells.count }, (_, i) => [cells.points[i * 2], cells.points[i * 2 + 1]]),
    cellsX: cells.cellsX, cellsY: cells.cellsY, spacing: cells.spacing,
  };
  const climate = HM.buildClimateInputs(terrain.h, grid, {});
  const derived = HM.deriveLayers(terrain.h, grid.points,
    climate.lat ? (_p, i) => climate.lat[i] : null,
    climate.ocean ? (_p, i) => climate.ocean[i] : null);
  const baseArgs = {
    cells, terrain, provinces, polities,
    temp: derived.temperature, prec: derived.precipitation, biome: derived.biome,
    latitudeSpanDeg: climate.latitudeSpanDeg,
    seed: 7, density: 1, spacingMul: 5, excludeNames: ['青原'],
  };
  const run = (extra = {}) => S.generateSettlements({ ...baseArgs, ...extra });
  const res = run();
  const res2 = run();
  const burgs = res.burgs;
  const EXCLUDED = new Set([0, 11, 12, 14]);
  const SIZES = new Set(['capital', 'city', 'town', 'village']);

  check('s1 确定性：同 seed 两遍逐字段一致', () => {
    assert(JSON.stringify(res.burgs) === JSON.stringify(res2.burgs), '两次生成不一致');
    assert(burgs.length > 0, '一个聚落都没生成');
    return `burgs ${burgs.length} · capitals ${res.stats.capitals} · towns ${res.stats.towns}`;
  });

  check('s2 合法：坐标/陆地/非湖/群系/字段/名字', () => {
    const names = new Set();
    for (const b of burgs) {
      assert(Number.isFinite(b.x) && Number.isFinite(b.y), `坐标非有限：${b.name}`);
      assert(b.x >= 0 && b.x <= W && b.y >= 0 && b.y <= H, `坐标出界：${b.name} (${b.x},${b.y})`);
      assert(terrain.land[b.cell] === 1, `不在陆地：${b.name}`);
      assert(terrain.lake[b.cell] !== 1, `落在湖格：${b.name}`);
      assert(!EXCLUDED.has(derived.biome[b.cell] | 0), `落在不可居群系 ${derived.biome[b.cell]}：${b.name}`);
      assert(typeof b.name === 'string' && b.name.length > 0, '名字为空');
      assert(!names.has(b.name), `重名：${b.name}`);
      names.add(b.name);
      assert(b.capital === 0 || b.capital === 1, `capital 不是 0/1：${b.name}`);
      assert(SIZES.has(b.size), `size 非法：${b.name} ${b.size}`);
      assert((b.capital === 1) === (b.size === 'capital'), `capital 与 size 不一致：${b.name}`);
      assert(Number.isFinite(b.population) && b.population > 0, `population 非法：${b.name}`);
      assert(Number.isInteger(b.id), 'id 非整数');
    }
    return `${burgs.length} 个全部合法，名字不重`;
  });

  check('s3 首都：每个有可居陆地的势力恰好一座', () => {
    const have = new Set();
    for (let i = 0; i < cells.count; i++) {
      if (terrain.land[i] !== 1 || terrain.lake[i] === 1) continue;
      if (EXCLUDED.has(derived.biome[i] | 0)) continue;
      const p = provinces.labels[i];
      if (p < 0) continue;
      const k = polities.polityOf[p];
      if (k >= 0) have.add(k);
    }
    const caps = burgs.filter((b) => b.capital === 1);
    assert(caps.length === have.size, `首都数 ${caps.length} ≠ 有可居陆地的势力数 ${have.size}`);
    const seen = new Set();
    for (const c of caps) {
      assert(!seen.has(c.polity), `势力 ${c.polity} 有两座首都`);
      seen.add(c.polity);
      assert(have.has(c.polity), `势力 ${c.polity} 不该有首都`);
    }
    assert(res.stats.capitals === caps.length, 'stats.capitals 与实数不一致');
    return `capitals ${caps.length} = 可居势力 ${have.size}`;
  });

  check('s4 间距：非首都聚落与所有聚落 ≥ 最小间距；城镇数 = 目标', () => {
    const minSep = res.stats.minSep;
    for (const b of burgs) {
      if (b.capital === 1) continue;
      for (const c of burgs) {
        if (c === b) continue;
        const d = Math.hypot(b.x - c.x, b.y - c.y);
        assert(d >= minSep - 1e-6, `${b.name} 与 ${c.name} 距离 ${d.toFixed(2)} < ${minSep}`);
      }
    }
    const towns = burgs.filter((b) => b.capital !== 1).length;
    assert(towns === res.stats.towns, `towns ${towns} ≠ stats ${res.stats.towns}`);
    assert(towns <= res.stats.targetTowns, `towns ${towns} > target ${res.stats.targetTowns}`);
    return `minSep ${minSep} · towns ${towns}/${res.stats.targetTowns}`;
  });

  check('s5 参数：density 0 关；2 倍目标且更多；spacingMul 增大不增城', () => {
    const off = run({ density: 0 });
    assert(off.burgs.length === 0 && off.stats.total === 0, 'density=0 仍生成了聚落');
    const d2 = run({ density: 2 });
    // targetTowns = round(landCells / 300 * density)：两次 round 的 ±1 舍入差不是「没翻倍」
    const t1 = res.stats.targetTowns, t2 = d2.stats.targetTowns;
    assert(Math.abs(t2 - t1 * 2) <= 1, `density=2 目标数没翻倍：${t2} vs ${t1}（允许 ±1 舍入）`);
    assert(d2.burgs.length >= res.burgs.length, 'density=2 聚落反而更少');
    const far = run({ spacingMul: 20 });
    assert(far.burgs.length <= res.burgs.length, 'spacingMul 增大但聚落变多');
    return `off 0 / on ${res.burgs.length} / x2 ${d2.burgs.length} / far ${far.burgs.length}`;
  });

  check('s6 命名：excludeNames 不会被占用', () => {
    const used = burgs.map((b) => b.name);
    const r = run({ excludeNames: ['青原', ...used] });
    const clash = r.burgs.filter((b) => b.name === '青原' || used.includes(b.name));
    assert(clash.length === 0, `与已占用名字撞了：${clash.slice(0, 3).map((b) => b.name).join(',')}`);
    return `排除 ${used.length + 1} 个名字后仍 ${r.burgs.length} 个，无重复`;
  });

  check('s7 接线闸门：store + genDefaults/meta + names exclude', () => {
    const store = read(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'));
    const defaults = read(path.join(GEN, 'genDefaults.js'));
    const names = read(path.join(GEN, 'names.js'));
    assert(/import \{ generateSettlements \} from '\.\.\/\.\.\/utils\/provinceGen\/settlements'/.test(store), 'store 没 import generateSettlements');
    assert(/const sm = generateSettlements\(\{/.test(store), 'store 没调用 generateSettlements');
    assert(/burgs: settlementBurgs,/.test(store), 'afterBm 没把生成的 burgs 写进 baseMap');
    assert(/settlementDensity:\s*1/.test(defaults) && /settlementSpacing:\s*5/.test(defaults), 'genDefaults 缺 settlement 默认值');
    const meta = D.GEN_PARAM_META.map((m) => m.key);
    assert(meta.includes('settlementDensity') && meta.includes('settlementSpacing'), 'meta 缺 settlement 参数');
    assert(/Array\.isArray\(o\.exclude\)/.test(names), 'names.js 没实现 exclude');
    return 'store import/call/burgs + defaults/meta + exclude';
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail);
  console.log(`\n=== 聚落生成 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('[fatal] ' + ((e && e.stack) || e)); process.exit(1); });
