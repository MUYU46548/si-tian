#!/usr/bin/env node
/**
 * Node 单元测试：省口径汇总（2026-12-24，问卷 S1=A / S2=A）
 *
 * 守七件事：
 *   p1 映射：provinceOf 与 provinces.labels 逐格一致（海格 -1）；
 *   p2 均值：省土壤/肥力/农业/宜居/承载 = 该省非湖陆格的平均（与 cell 数组对得上）；
 *   p3 人口：burg 人口 + 农村承载人口，不重复计；burg 用 province 或 cell 都能归省；
 *   p4 海/湖：海格不归省，湖格不进均值/不产生农村人口；
 *   p5 回退/应用：只给 provinceOf 也能重算；applyProvinceAttributes 不碰海区；缺数组不抛；
 *   p6 接线：scenario / scenarioEditing / ProvincePropsPanel 三处都接上；
 *   p7 确定性：同输入两遍逐字段一致。
 *
 * 用法：node scripts/tests/unit/test_province_attributes.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const GEN = path.join(SRC, 'utils', 'provinceGen');
const U = path.join(SRC, 'utils');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

(async () => {
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);
  const PR = await import(pathToFileURL(path.join(GEN, 'provinces.js')).href);
  const PT = await import(pathToFileURL(path.join(GEN, 'popThemes.js')).href);
  const PA = await import(pathToFileURL(path.join(GEN, 'provinceAttributes.js')).href);
  const DEFS = await import(pathToFileURL(path.join(U, 'popThemeDefs.js')).href);
  const HM = await import(pathToFileURL(path.join(U, 'heightMath.js')).href);

  const W = 1200, H = 800, SP = 10;
  const cells = C.buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(7) });
  const terrain = T.buildTerrain(cells, { seed: 7, landRatio: 0.4 });
  const provinces = PR.growProvinces(cells, terrain, { count: 120, rng: mulberry32(8) });
  const grid = {
    points: Array.from({ length: cells.count }, (_, i) => [cells.points[i * 2], cells.points[i * 2 + 1]]),
    cellsX: cells.cellsX, cellsY: cells.cellsY, spacing: cells.spacing,
  };
  const climate = HM.buildClimateInputs(terrain.h, grid, {});
  const derived = HM.deriveLayers(terrain.h, grid.points,
    climate.lat ? (_p, i) => climate.lat[i] : null,
    climate.ocean ? (_p, i) => climate.ocean[i] : null);
  const pop = PT.buildPopThemes({
    cells, terrain, temp: derived.temperature, prec: derived.precipitation, biome: derived.biome,
    latitudeSpanDeg: climate.latitudeSpanDeg, seed: 7,
  });
  const hm = {
    h: terrain.h, grid, lakes: [],
    soil: pop.soil, soilFertility: pop.soilFertility, agri: pop.agri,
    habitability: pop.habitability, popCapacity: pop.popCapacity,
  };
  const n = cells.count;
  const base = PA.computeProvinceAttributes({ labels: provinces.labels, heightmap: hm, land: terrain.land, lake: terrain.lake });
  const base2 = PA.computeProvinceAttributes({ labels: provinces.labels, heightmap: hm, land: terrain.land, lake: terrain.lake });

  const firstProv = (() => {
    for (let p = 0; p < provinces.count; p++) {
      for (let i = 0; i < n; i++) if (provinces.labels[i] === p && terrain.land[i] === 1 && terrain.lake[i] !== 1) return p;
    }
    return -1;
  })();

  check('p1 映射：provinceOf 与 provinces.labels 逐格一致（海格 -1）', () => {
    assert(base.provinceOf.length === n, `provinceOf 长度 ${base.provinceOf.length} ≠ ${n}`);
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const want = provinces.labels[i] >= 0 ? provinces.labels[i] : -1;
      if (base.provinceOf[i] !== want) bad++;
    }
    assert(bad === 0, `${bad} 格 provinceOf 与 labels 不一致`);
    assert(firstProv >= 0, '用例自身：找不到有陆格的省');
    return `${n} 格一致 · 样本省 ${firstProv}`;
  });

  check('p2 均值：省字段 = 该省非湖陆格的平均（与 cell 数组对得上）', () => {
    const a = base.attributes['cellprov_' + firstProv];
    assert(a, `省 ${firstProv} 没有属性`);
    let c = 0, sf = 0, ag = 0, hb = 0, cp = 0;
    const sc = new Array(DEFS.SOIL_KEYS.length).fill(0);
    for (let i = 0; i < n; i++) {
      if (provinces.labels[i] !== firstProv || terrain.land[i] !== 1 || terrain.lake[i] === 1) continue;
      c++; sf += pop.soilFertility[i]; ag += pop.agri[i]; hb += pop.habitability[i]; cp += pop.popCapacity[i];
      sc[pop.soil[i] | 0]++;
    }
    const near = (x, y) => Math.abs(x - y) <= 0.06;
    assert(near(a.soilFertility, sf / c), `肥力 ${a.soilFertility} ≠ ${sf / c}`);
    assert(near(a.agri, ag / c), `农业 ${a.agri} ≠ ${ag / c}`);
    assert(near(a.habitability, hb / c), `宜居 ${a.habitability} ≠ ${hb / c}`);
    assert(near(a.popCapacity, cp / c), `承载 ${a.popCapacity} ≠ ${cp / c}`);
    let dom = 0;
    for (let s = 1; s < sc.length; s++) if (sc[s] > sc[dom]) dom = s;
    assert(a.soilType === DEFS.SOIL_KEYS[dom], `土壤类型 ${a.soilType} ≠ ${DEFS.SOIL_KEYS[dom]}`);
    return `省 ${firstProv}: ${a.soilType} / 肥 ${a.soilFertility} / 农 ${a.agri} / 宜 ${a.habitability} / 承 ${a.popCapacity}`;
  });

  check('p3 人口：burg 人口 + 农村承载，不重复计；province/cell 都能归省', () => {
    const p = firstProv;
    let cellOfP = -1;
    for (let i = 0; i < n; i++) if (provinces.labels[i] === p && terrain.land[i] === 1 && terrain.lake[i] !== 1) { cellOfP = i; break; }
    let rural = 0;
    for (let i = 0; i < n; i++) {
      if (provinces.labels[i] !== p || terrain.land[i] !== 1 || terrain.lake[i] === 1) continue;
      rural += (pop.popCapacity[i] / 100) * (cells.spacing * cells.spacing) * PA.RURAL_POP_PER_AREA;
    }
    const burgs = [
      { province: p, population: 1234 },
      { cell: cellOfP, population: 500 }, // 用 cell 归省
      { province: -1, cell: cellOfP, population: 100 }, // province 非法时回落 cell
    ];
    const withBurgs = PA.computeProvinceAttributes({ labels: provinces.labels, heightmap: hm, land: terrain.land, lake: terrain.lake, burgs });
    const got = withBurgs.attributes['cellprov_' + p].population;
    const want = Math.round(rural + 1234 + 500 + 100);
    assert(got === want, `人口 ${got} ≠ ${want}（农村 ${rural.toFixed(1)} + burg 1834）`);
    const noBurgs = base.attributes['cellprov_' + p].population;
    assert(noBurgs === Math.round(rural), `无 burg 时应为农村人口 ${Math.round(rural)}，实际 ${noBurgs}`);
    return `有 burg ${got} / 无 burg ${noBurgs}（农村 ${rural.toFixed(1)}）`;
  });

  check('p4 海/湖：海格不归省，湖格不进均值/不产生农村人口', () => {
    const labels = [0, 0, 1, -1];
    const h = [30, 30, 30, 12];
    const soil = [1, 2, 3, 1];
    const fert = [10, 20, 30, 40];
    const agri = [10, 20, 30, 40];
    const hab = [10, 20, 30, 40];
    const cap = [10, 20, 30, 40];
    const out = PA.computeProvinceAttributes({
      labels, land: [1, 1, 1, 0], lake: [0, 1, 0, 0],
      heightmap: { h, soil, soilFertility: fert, agri, habitability: hab, popCapacity: cap, grid: { spacing: 10 } },
      burgs: [{ province: 0, population: 1000 }, { cell: 2, population: 500 }],
    });
    const a0 = out.attributes['cellprov_0'], a1 = out.attributes['cellprov_1'];
    assert(a0 && a1, '两个陆省都应有权属性');
    assert(a0.soilType === 'alluvial' && a0.soilFertility === 10, `省0 应只算格0（alluvial/10），实际 ${a0.soilType}/${a0.soilFertility}`);
    assert(a0.population === 1080, `省0 人口应为 80+1000=1080，实际 ${a0.population}`);
    assert(a1.population === 740, `省1 人口应为 240+500=740，实际 ${a1.population}`);
    assert(!out.attributes['cellprov_3'], '海格不该产生省属性');
    assert(out.provinceOf[3] === -1, '海格 provinceOf 应为 -1');
    return `省0 ${a0.population} / 省1 ${a1.population}`;
  });

  check('p5 回退/应用：provinceOf 可重算；applyProvinceAttributes 不碰海区；缺数组不抛', () => {
    const again = PA.computeProvinceAttributes({ labels: base.provinceOf, heightmap: hm, land: terrain.land, lake: terrain.lake });
    assert(JSON.stringify(again.attributes) === JSON.stringify(base.attributes), '用 provinceOf 重算结果不一致');
    const list = [{ id: 'cellprov_0', name: '甲' }, { id: 'cellsea_0', name: '海' }];
    const applied = PA.applyProvinceAttributes(list, { cellprov_0: { population: 12, soilType: 'brown', soilFertility: 34, agri: 56, habitability: 78, popCapacity: 90 } });
    assert(applied[0].population === 12 && applied[0].soilType === 'brown', '陆省没贴上属性');
    assert(applied[1].population === undefined && applied[1].name === '海', '海区被贴了省属性');
    assert(list[0].population === undefined, 'applyProvinceAttributes 改了入参');
    const empty = PA.computeProvinceAttributes({ labels: [0, 1], heightmap: { h: [30, 30] } });
    assert(Object.keys(empty.attributes).length === 0, '缺 soil/agri 等数组时不该伪造属性');
    return `重算一致 · 海区不动 · 缺数组空属性`;
  });

  check('p6 接线：scenario / scenarioEditing / ProvincePropsPanel', () => {
    const scenario = read(path.join(GEN, 'scenario.js'));
    const store = read(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'));
    const panel = read(path.join(SRC, 'scenario', 'panels', 'ProvincePropsPanel.vue'));
    const rs = read(path.join(U, 'heightmapResample.js'));
    assert(/import \{ computeProvinceAttributes \} from '\.\/provinceAttributes\.js'/.test(scenario), 'scenario.js 没 import computeProvinceAttributes');
    assert(/heightmap\.provinceOf = plain\(provAttrs\.provinceOf\)/.test(scenario), 'scenario.js 没写 heightmap.provinceOf');
    assert(/Object\.assign\(prov, a\)/.test(scenario), 'scenario.js 没把省属性贴到 outTerrain');
    assert(/import \{ computeProvinceAttributes \} from '\.\.\/\.\.\/utils\/provinceGen\/provinceAttributes'/.test(store), 'store 没 import computeProvinceAttributes');
    assert(/const provAttrs = computeProvinceAttributes\(\{/.test(store), 'generateCellsProvinces 没按 burg 补省人口');
    assert(/const attrs = computeProvinceAttributes\(\{ labels: hm\.provinceOf/.test(store), 'deriveAllLayers 没按 provinceOf 重算省属性');
    assert(/terrainBefore/.test(store) && /terrainAfter/.test(store), 'deriveAllLayers 的 undo/redo 没带省属性');
    assert(/province-stats/.test(panel) && /hasProvinceStats/.test(panel), '省份面板没显示省字段');
    assert(/SOIL_TYPES/.test(panel), '省份面板没走土壤类型单源');
    assert(/hasNeg/.test(rs), 'resample 没保住 provinceOf 的 -1（海格会变 65535）');
    return 'scenario + store 生成/重算 + 面板 + resample 齐全';
  });

  check('p7 确定性：同输入两遍逐字段一致', () => {
    assert(JSON.stringify(base) === JSON.stringify(base2), '两遍结果不一致');
    assert(base.provinceOf.length === n && Object.keys(base.attributes).length > 0, '结果为空');
    return `${Object.keys(base.attributes).length} 个省 · ${n} 格`;
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail);
  console.log(`\n=== 省口径汇总 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('[fatal] ' + ((e && e.stack) || e)); process.exit(1); });
