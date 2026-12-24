#!/usr/bin/env node
/**
 * Node 单元测试：Pop/专题（土壤 / 流域 / 农业潜力 / 宜居度）—— 2026-12-24
 *
 * 口径来源：`build/round-1223-planetforge/manual-text.txt` A5–A8（竞品手册，自写实现）。
 * 守八件事：
 *   p1 确定性：同输入两遍逐字段一致；
 *   p2 合法：海/湖为零、陆格土壤编码/肥力/农业/宜居/承载都在合法范围；
 *   p3 土壤分类：沙漠/黑土/沼泽/冰川/冲积土按手册口径分得开；
 *   p4 流域：编号连续、面积/出口类型/格数自洽、图例主要流域按面积排序；
 *   p5 连续专题：农业/宜居有高低分布（不是全图同色）；
 *   p6 回退路径：只给 heightmap 也能重算（“重算派生图层”用）；
 *   p7 渲染：四档海格平海色、陆格上色、分类/连续图例、图层分类函数；
 *   p8 接线闸门：scenario / scenarioEditing / ScenarioMap / overlays / resample。
 *
 * 用法：node scripts/tests/unit/test_pop_themes.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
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
  const PT = await import(pathToFileURL(path.join(GEN, 'popThemes.js')).href);
  const DEFS = await import(pathToFileURL(path.join(U, 'popThemeDefs.js')).href);
  const HM = await import(pathToFileURL(path.join(U, 'heightMath.js')).href);

  // ── 临时目录：把渲染层纯模块搬出来（Node 不认省略扩展名的 import）──
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-pop-themes-'));
  fs.mkdirSync(path.join(tmp, 'scenario'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'utils'), { recursive: true });
  for (const f of ['heightmapChannels.js', 'seaDepth.js', 'landmassRelief.js', 'popThemeDefs.js']) {
    fs.copyFileSync(path.join(U, f), path.join(tmp, 'utils', f));
  }
  const fixSpec = (src) => src.replace(/from '(\.{1,2}\/[^']+)'/g,
    (all, spec) => (spec.endsWith('.js') ? all : `from '${spec}.js'`));
  fs.writeFileSync(path.join(tmp, 'utils', 'heightmapRaster.js'),
    fixSpec(read(path.join(U, 'heightmapRaster.js'))));
  fs.writeFileSync(path.join(tmp, 'scenario', 'layerMode.js'),
    fixSpec(read(path.join(SRC, 'scenario', 'layerMode.js'))));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const HR = await import(pathToFileURL(path.join(tmp, 'utils', 'heightmapRaster.js')).href);
  const L = await import(pathToFileURL(path.join(tmp, 'scenario', 'layerMode.js')).href);

  const W = 1200, H = 800, SP = 10;
  const cells = C.buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(7) });
  const terrain = T.buildTerrain(cells, { seed: 7, landRatio: 0.4 });
  const grid = {
    points: Array.from({ length: cells.count }, (_, i) => [cells.points[i * 2], cells.points[i * 2 + 1]]),
    cellsX: cells.cellsX, cellsY: cells.cellsY, spacing: cells.spacing,
  };
  const climate = HM.buildClimateInputs(terrain.h, grid, {});
  const derived = HM.deriveLayers(terrain.h, grid.points,
    climate.lat ? (_p, i) => climate.lat[i] : null,
    climate.ocean ? (_p, i) => climate.ocean[i] : null);
  const baseArgs = {
    cells, terrain, temp: derived.temperature, prec: derived.precipitation, biome: derived.biome,
    latitudeSpanDeg: climate.latitudeSpanDeg, seed: 7,
  };
  const res = PT.buildPopThemes(baseArgs);
  const res2 = PT.buildPopThemes(baseArgs);
  const n = cells.count;
  const lakeCells = (() => { let c = 0; for (let i = 0; i < n; i++) if (terrain.lake[i] === 1) c++; return c; })();
  const landCells = (() => { let c = 0; for (let i = 0; i < n; i++) if (terrain.land[i] === 1) c++; return c; })();

  check('p1 确定性：同输入两遍逐字段一致', () => {
    const eq = (a, b) => JSON.stringify(Array.from(a)) === JSON.stringify(Array.from(b));
    assert(eq(res.soil, res2.soil) && eq(res.soilFertility, res2.soilFertility), '土壤/肥力两次不一致');
    assert(eq(res.basin, res2.basin) && eq(res.agri, res2.agri), '流域/农业两次不一致');
    assert(eq(res.habitability, res2.habitability) && eq(res.popCapacity, res2.popCapacity), '宜居/承载两次不一致');
    assert(JSON.stringify(res.basinInfo) === JSON.stringify(res2.basinInfo), '流域摘要两次不一致');
    assert(JSON.stringify(res.stats) === JSON.stringify(res2.stats), '统计两次不一致');
    return `soil ${res.stats.soilCounts.reduce((a, b) => a + b, 0)} 格 · basin ${res.basinCount} · agri 均值 ${res.stats.meanAgri}`;
  });

  check('p2 合法：海/湖为零，陆格数值都在范围内', () => {
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const land = terrain.land[i] === 1 && terrain.lake[i] !== 1;
      if (!land) {
        if (res.soil[i] !== 0 || res.basin[i] !== 0 || res.agri[i] !== 0 || res.habitability[i] !== 0 || res.popCapacity[i] !== 0) bad++;
        continue;
      }
      if (!(res.soil[i] > 0 && res.soil[i] < DEFS.SOIL_TYPES.length)) bad++;
      if (res.soilFertility[i] > 100 || res.agri[i] > 100 || res.habitability[i] > 100 || res.popCapacity[i] > 100) bad++;
      if (res.basin[i] < 1 || res.basin[i] > res.basinCount) bad++;
    }
    assert(bad === 0, `有 ${bad} 格越界/海湖没清零`);
    assert(res.stats.landCells === landCells && res.stats.lakeCells === lakeCells, 'land/lake 统计不对');
    return `${landCells} 陆格 / ${lakeCells} 湖格全部合法`;
  });

  check('p3 土壤分类：沙漠/黑土/沼泽/冰川/冲积土按手册口径分得开', () => {
    // 3×3 合成网格：中间一格是河，另一格是湖，其余按群系
    const cols = 3, rows = 3, m = cols * rows;
    const pts = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) pts.push([c * 10, r * 10]);
    const h = new Array(m).fill(40);
    const temp = new Array(m).fill(15);
    const prec = new Array(m).fill(45);
    const biome = new Array(m).fill(4); // grassland
    biome[0] = 1; temp[0] = 30; prec[0] = 5;   // hot_desert → desert
    biome[1] = 12;                              // wetland → peat
    biome[2] = 11;                              // glacier → ice
    const river = new Array(m).fill(0); river[4] = 1;
    const lake = new Array(m).fill(0); lake[8] = 1;
    const terr = { h, land: new Array(m).fill(1), slope: new Array(m).fill(0), river, lake, filled: h };
    const out = PT.buildPopThemes({ grid: { points: pts, cellsX: cols, cellsY: rows, spacing: 10 }, terrain: terr, temp, prec, biome });
    const names = Array.from(out.soil, (v) => DEFS.SOIL_TYPES[v] ? DEFS.SOIL_TYPES[v].key : '?');
    assert(names[0] === 'desert', `热荒漠应为 desert，实际 ${names[0]}`);
    assert(names[1] === 'peat', `湿地应为 peat，实际 ${names[1]}`);
    assert(names[2] === 'ice', `冰川应为 ice，实际 ${names[2]}`);
    assert(names[4] === 'alluvial', `河格应为 alluvial，实际 ${names[4]}`);
    assert(names[8] === 'none', `湖格应为 none，实际 ${names[8]}`);
    return names.join(',');
  });

  check('p4 流域：编号连续、面积/出口类型/格数自洽、按面积排序', () => {
    assert(res.basinCount > 0, '一个流域都没有');
    const seen = new Set();
    let cellSum = 0, areaSum = 0;
    for (const b of res.basinInfo) {
      assert(Number.isInteger(b.id) && b.id >= 1 && b.id <= res.basinCount, `流域 id 越界：${b.id}`);
      assert(!seen.has(b.id), `流域 id 重复：${b.id}`);
      seen.add(b.id);
      assert(['sea', 'lake', 'inland'].includes(b.outletType), `出口类型非法：${b.outletType}`);
      assert(b.cells > 0 && b.area > 0, `流域 ${b.id} 面积为 0`);
      cellSum += b.cells; areaSum += b.area;
    }
    assert(cellSum === landCells - lakeCells, `流域格数 ${cellSum} ≠ 非湖陆格 ${landCells - lakeCells}`);
    for (let i = 1; i < res.basinInfo.length; i++) {
      assert(res.basinInfo[i - 1].area >= res.basinInfo[i].area, 'basinInfo 没按面积降序');
    }
    assert(res.stats.outletCounts.sea + res.stats.outletCounts.lake + res.stats.outletCounts.inland === res.basinCount,
      '出口类型计数与流域总数不一致');
    return `${res.basinCount} 个流域 · 最大面积 ${res.basinInfo[0].area} · 出口 ${JSON.stringify(res.stats.outletCounts)}`;
  });

  check('p5 连续专题：农业潜力 / 宜居度有高低分布（不是全图同色）', () => {
    const range = (arr) => {
      let lo = 100, hi = 0;
      for (let i = 0; i < n; i++) {
        if (terrain.land[i] !== 1 || terrain.lake[i] === 1) continue;
        if (arr[i] < lo) lo = arr[i];
        if (arr[i] > hi) hi = arr[i];
      }
      return { lo, hi };
    };
    const a = range(res.agri), hb = range(res.habitability);
    assert(a.hi - a.lo >= 20, `农业潜力跨度过小：${a.lo}..${a.hi}`);
    assert(hb.hi - hb.lo >= 20, `宜居度跨度过小：${hb.lo}..${hb.hi}`);
    assert(res.stats.meanAgri > 0 && res.stats.meanAgri < 100, '农业均值不合理');
    assert(res.stats.meanHabitability > 0 && res.stats.meanHabitability < 100, '宜居均值不合理');
    return `农业 ${a.lo}..${a.hi}（均值 ${res.stats.meanAgri}） · 宜居 ${hb.lo}..${hb.hi}（均值 ${res.stats.meanHabitability}）`;
  });

  check('p6 回退路径：只给 heightmap 也能重算（重算派生图层用）', () => {
    const out = PT.buildPopThemes({
      h: terrain.h, grid, temp: derived.temperature, prec: derived.precipitation, biome: derived.biome,
      lakes: terrain.lake ? [] : [],
      seaLevel: terrain.seaLevel, latitudeSpanDeg: climate.latitudeSpanDeg,
    });
    assert(out.soil.length === n && out.basin.length === n && out.agri.length === n, '回退路径数组长度不对');
    assert(out.basinCount > 0, '回退路径没算出流域');
    assert(out.stats.landCells > 0, '回退路径没认出陆地');
    assert(out.soil.some((v) => v > 0), '回退路径土壤全是 0');
    return `basin ${out.basinCount} · agri 均值 ${out.stats.meanAgri}`;
  });

  check('p7 渲染：四档海格平海色、陆格上色、图例/图层分类正确', () => {
    const sea = HR.FLAT_SEA_RGB;
    const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    const hm = {
      h: [30, 30, 30, 12, 30],
      soil: [1, 6, 0, 1, 11],
      basin: [1, 2, 0, 1, 2],
      basinCount: 2,
      basinInfo: [{ id: 1, area: 10, cells: 1, outletType: 'sea' }, { id: 2, area: 5, cells: 1, outletType: 'lake' }],
      agri: [80, 10, 0, 80, 20],
      habitability: [80, 10, 0, 80, 20],
      temp: [15, 15, 15, 15, 15], prec: [50, 50, 50, 50, 50], biome: [4, 1, 0, 4, 11],
      grid: { cellsX: 5, cellsY: 1, spacing: 10, points: [[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]] },
    };
    for (const kind of ['soil', 'basin', 'agri', 'habitability']) {
      const pal = L.layerPaletteFor(hm, kind);
      assert(same(HR.cellColor(kind, 3, hm, pal, {}), sea), `${kind} 海格没有用平海色`);
      assert(!same(HR.cellColor(kind, 0, hm, pal, {}), sea), `${kind} 陆格被画成海色`);
    }
    // 土壤：0 = 无土（湖）→ 海色；不同土壤类型颜色不同
    assert(same(HR.cellColor('soil', 2, hm, L.layerPaletteFor(hm, 'soil'), {}), sea), '土壤 0 没走海色');
    assert(!same(HR.cellColor('soil', 0, hm, null, {}), HR.cellColor('soil', 1, hm, null, {})), '两种土壤同色');
    // 流域：两个流域颜色不同；分类调色板长度 = 数量 + 1
    const bp = L.layerPaletteFor(hm, 'basin');
    assert(bp.length === 3, `流域调色板长度应为 3，实际 ${bp.length}`);
    assert(!same(HR.cellColor('basin', 0, hm, bp, {}), HR.cellColor('basin', 1, hm, bp, {})), '两个流域同色');
    // 连续：高值比低值更绿/更亮
    assert(!same(HR.cellColor('agri', 0, hm, null, {}), HR.cellColor('agri', 1, hm, null, {})), '农业高低同色');
    assert(!same(HR.cellColor('habitability', 0, hm, null, {}), HR.cellColor('habitability', 1, hm, null, {})), '宜居高低同色');
    // 图例
    const soilLg = HR.layerLegendInfo('soil', hm);
    assert(soilLg && soilLg.swatches.length >= 3, '土壤图例缺分类色块');
    const basinLg = HR.layerLegendInfo('basin', hm);
    assert(basinLg && basinLg.swatches.length === 2 && /入海/.test(basinLg.swatches[0].label), '流域图例缺出口类型');
    const agriLg = HR.layerLegendInfo('agri', hm);
    assert(agriLg && agriLg.stops.length >= 5 && agriLg.ticks.length >= 3, '农业图例缺色带/刻度');
    assert(HR.layerLegendInfo('habitability', hm).stops.length >= 5, '宜居图例缺色带');
    // 分类函数
    for (const id of ['soil', 'basin', 'agri', 'habitability']) {
      assert(L.isPopThemeLayer(id), `isPopThemeLayer 漏了 ${id}`);
      assert(L.isFilledBaseLayer(id), `isFilledBaseLayer 漏了 ${id}（会照填省色）`);
      assert(L.isAnyRasterLayer(id), `isAnyRasterLayer 漏了 ${id}（栅格不会画）`);
      assert(!L.isRasterBaseLayer(id), `${id} 不该算地形底图（会多画海深）`);
    }
    return `四档海陆/图例/分类函数全过`;
  });

  check('p8 接线闸门：scenario / scenarioEditing / ScenarioMap / overlays / resample', () => {
    const scenario = read(path.join(GEN, 'scenario.js'));
    const store = read(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'));
    const sm = read(path.join(SRC, 'components', 'ScenarioMap.vue'));
    const ov = read(path.join(SRC, 'scenario', 'layers', 'overlays.js'));
    const rs = read(path.join(U, 'heightmapResample.js'));
    assert(/import \{ buildPopThemes \} from '\.\/popThemes\.js'/.test(scenario), 'scenario.js 没 import buildPopThemes');
    assert(/soil: plain\(pop\.soil\)/.test(scenario) && /basinInfo: pop\.basinInfo/.test(scenario)
      && /river: plain\(terrain\.river\)/.test(scenario), 'scenario.js 没把专题字段/河流掩膜写进 heightmap');
    assert(/import \{ buildPopThemes \} from '\.\.\/\.\.\/utils\/provinceGen\/popThemes'/.test(store), 'store 没 import buildPopThemes');
    assert(/seed,\s*\n\s*coastRings/.test(store), 'generateCellsProvinces 没把 seed 传给 buildScenarioPayload');
    assert(/const pop = buildPopThemes\(\{/.test(store) && /river: hm\.river/.test(store), 'deriveAllLayers 没调用 buildPopThemes/带河流掩膜');
    assert(/\.\.\.popFields/.test(store) && /\.\.\.oldPop/.test(store), 'deriveAllLayers 的 redo/undo 没带专题字段');
    assert(/isPopThemeLayer/.test(sm) && /layerPaletteFor\(hm, kind\)/.test(sm), 'ScenarioMap 没接新四档');
    assert(/drawSwatchLegend/.test(ov), 'overlays.js 没接分类图例');
    assert(/soilFertility', 'agri', 'habitability', 'popCapacity'/.test(rs), 'resample 没把连续专题纳入插值');
    assert(/maxV > 65535/.test(rs), 'resample 没按流域编号选容器（>255 会被 Uint8 截断）');
    return '五处接线齐全';
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail);
  console.log(`\n=== Pop/专题 ${results.length - fails.length}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('[fatal] ' + ((e && e.stack) || e)); process.exit(1); });
