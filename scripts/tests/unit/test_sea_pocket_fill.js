#!/usr/bin/env node
/**
 * Node 单元测试：内陆海区不保留（2026-12-31；用户“内陆海区不保留”）
 * 原文件名为 `test_sea_pocket_fill.js`，原先是“≤3 格封闭小水坑填平”；现按用户新口径扩展为
 * **所有不与图幅外海连通的封闭水域都填成陆地**，不再让 seaZones 生成 seaKind='inland'。
 *
 * 判据（纯函数，Node 直接跑）：
 *   f1 夹具里有封闭水域（含 1 格小水坑与 12 格内水；fillInlandSeas=0 时都还是海格）
 *   f2 默认 fillInlandSeas=1 把所有封闭水域都填成陆地（包括 12 格内水）：land=1、h>SEA_LEVEL、
 *      lake!=1、填完不再有封闭水体
 *   f3 湖泊/河流零破坏：0 vs 1 → lake/river/flux/fluxUnits/slope 逐格全等；h/filled/flowTo
 *      只在被填格变；填完 filled===h（不积水），flowTo 接相邻陆地且 filled[邻]<filled[本格]
 *   f4 可关 / 可复现：fillInlandSeas=0 保持旧口径；不随 provinceCount 变（新口径不看面积阈值）；
 *      同参数两次一致
 *   f5 产物：fillInlandSeas=0 时 growSeaZones 有 inland 海区；默认填充后 inlandZones=0；
 *      growProvinces 后所有陆格（含被填格）都有省归属
 *   f6 源码闸门：genDefaults.fillInlandSeas=1 + GEN_PARAM_META 一条；terrain 读
 *      genParam(o,'fillInlandSeas') 且填平段在河流标记之后；scenarioEditing 透传；
 *      夹具脚本按 genDefaults 同口径
 *
 * 用法：node scripts/tests/unit/test_sea_pocket_fill.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `inlandsea-${process.pid}-${Date.now()}`);

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}

/** 4-连通封闭水体（不贴图幅边）：返回 [{cells, area, ids}]（只看 land!==1 的格） */
function enclosedWater(cells, terrain) {
  const n = cells.count;
  const seen = new Uint8Array(n);
  const out = [];
  for (let s = 0; s < n; s++) {
    if (terrain.land[s] === 1 || seen[s]) continue;
    const comp = [s];
    seen[s] = 1;
    let touchesBorder = false;
    let area = 0;
    for (let q = 0; q < comp.length; q++) {
      const c = comp[q];
      area += cells.area[c] || 1;
      const cx = cells.centroid[c * 2];
      const cy = cells.centroid[c * 2 + 1];
      if (cx < cells.spacing * 1.5 || cy < cells.spacing * 1.5 || cx > cells.width - cells.spacing * 1.5 || cy > cells.height - cells.spacing * 1.5) touchesBorder = true;
      const nb = cells.neighbors[c];
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        if (terrain.land[j] !== 1 && !seen[j]) { seen[j] = 1; comp.push(j); }
      }
    }
    if (!touchesBorder) out.push({ cells: comp.length, area, ids: comp });
  }
  return out;
}
function eqArr(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function diffIdx(a, b) {
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) out.push(i);
  return out;
}

async function main() {
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  for (const f of fs.readdirSync(path.join(SRC, 'provinceGen'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'provinceGen', f), path.join(TMP, 'provinceGen', f));
  }
  for (const f of fs.readdirSync(path.join(SRC, 'fmg'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'fmg', f), path.join(TMP, 'fmg', f));
  }
  for (const f of fs.readdirSync(SRC)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, f), path.join(TMP, f));
  }
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g,
    (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixSpec(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(TMP);
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));

  const imp = (rel) => import(pathToFileURL(path.join(TMP, rel)).href);
  const { buildCells } = await imp('provinceGen/cells.js');
  const { buildTerrain, SEA_LEVEL } = await imp('provinceGen/terrain.js');
  const { growProvinces } = await imp('provinceGen/provinces.js');
  const { growSeaZones } = await imp('provinceGen/seaZones.js');
  const { lakeBoundaryRings } = await imp('provinceGen/lakeRings.js');
  const D = await imp('provinceGen/genDefaults.js');

  // 夹具 A：400×300 spacing10 seed8 陆地 .55 —— 有封闭小水坑
  const cellsA = buildCells({ width: 400, height: 300, spacing: 10, jitter: 0.9, rng: mulberry32(8) });
  const baseA = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, fillInlandSeas: 0 });
  const fixA = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, provinceCount: 30, fillInlandSeas: 1 });
  // 夹具 B：320×200 spacing8 seed7 陆地 .45 —— 有 1 个 1 格水坑与 1 个 12 格内水
  const cellsB = buildCells({ width: 320, height: 200, spacing: 8, jitter: 0.9, rng: mulberry32(7) });
  const baseB = buildTerrain(cellsB, { seed: 7, landRatio: 0.45, fillInlandSeas: 0 });
  const fixB = buildTerrain(cellsB, { seed: 7, landRatio: 0.45, provinceCount: 40, fillInlandSeas: 1 });

  const allA = enclosedWater(cellsA, baseA);
  const allB = enclosedWater(cellsB, baseB);
  const setA = new Set();
  for (const p of allA) for (const id of p.ids) setA.add(id);
  const setB = new Set();
  for (const p of allB) for (const id of p.ids) setB.add(id);

  check('f1 夹具里有封闭水域（fillInlandSeas=0 时都还是海格）', () => {
    assert(allA.length >= 1, 'A 夹具没有封闭水域（判据空转）');
    assert(allB.length >= 2, 'B 夹具应同时有 1 格水坑与 12 格内水');
    for (const p of allB) for (const id of p.ids) {
      assert(baseB.land[id] !== 1, `封闭水体格 ${id} 在关闭开关时不是海格`);
      assert(baseB.lake[id] !== 1, '封闭水体格在关闭开关时不该是湖');
    }
    return `A ${allA.map((x) => x.cells + '格').join('/')}；B ${allB.map((x) => x.cells + '格/' + Math.round(x.area) + 'u²').join('、')}`;
  });

  check('f2 默认 fillInlandSeas=1 把所有封闭水域填成陆地（大小都不留）', () => {
    assert(fixA.stats.pocketCellsFilled === setA.size, `A 填了 ${fixA.stats.pocketCellsFilled} 格，应 ${setA.size}`);
    assert(fixB.stats.pocketCellsFilled === setB.size, `B 填了 ${fixB.stats.pocketCellsFilled} 格，应 ${setB.size}`);
    assert(fixA.stats.inlandSeaCellsFilled === setA.size, 'inlandSeaCellsFilled 别名应等于 pocketCellsFilled');
    for (const id of setA) {
      assert(fixA.land[id] === 1, `A 水格 ${id} 没变成陆地`);
      assert(fixA.h[id] > SEA_LEVEL, `A 水格 ${id} 高度 ${fixA.h[id]} 仍 ≤ 海平面`);
      assert(fixA.lake[id] !== 1, `A 水格 ${id} 被填成了湖`);
    }
    for (const id of setB) assert(fixB.land[id] === 1, `B 水格 ${id} 没变成陆地`);
    assert(enclosedWater(cellsA, fixA).length === 0, 'A 填完后仍有封闭水体');
    assert(enclosedWater(cellsB, fixB).length === 0, 'B 填完后仍有封闭水体（12 格内水应一并填平）');
    return `A 填 ${setA.size} 格；B 填 ${setB.size} 格（1 格水坑 + 12 格内水都填）`;
  });

  check('f3 湖泊/河流零破坏：lake/river/flux/fluxUnits/slope 逐格全等，h/filled/flowTo 只在被填格变', () => {
    for (const [name, arrA, arrB] of [
      ['lake', baseA.lake, fixA.lake],
      ['river', baseA.river, fixA.river],
      ['flux', baseA.flux, fixA.flux],
      ['fluxUnits', baseA.fluxUnits, fixA.fluxUnits],
      ['slope', baseA.slope, fixA.slope],
    ]) {
      const d = diffIdx(arrA, arrB);
      assert(d.length === 0, `${name} 有 ${d.length} 格变了（用户：别搞坏湖泊和河流）：前几格 ${d.slice(0, 8).join(',')}`);
    }
    for (const [name, arrA, arrB] of [
      ['h', baseA.h, fixA.h],
      ['filled', baseA.filled, fixA.filled],
      ['flowTo', baseA.flowTo, fixA.flowTo],
    ]) {
      const d = diffIdx(arrA, arrB);
      for (const i of d) assert(setA.has(i), `${name} 在非封闭水格 ${i} 变了（越界）`);
    }
    for (const id of setA) {
      assert(Math.abs(fixA.h[id] - fixA.filled[id]) < 1e-6, `水格 ${id} 填后 filled≠h（会积水/成湖）`);
      const lowJ = fixA.flowTo[id];
      assert(lowJ >= 0 && fixA.land[lowJ] === 1, `水格 ${id} 的 flowTo=${lowJ} 没接到相邻陆地格`);
      assert(fixA.filled[lowJ] < fixA.filled[id], `水格 ${id} 填后没流向更低的邻格（不是沿水路走）`);
    }
    assert(fixA.stats.lakeCells === baseA.stats.lakeCells, `湖格数变了：${baseA.stats.lakeCells} → ${fixA.stats.lakeCells}`);
    assert(fixA.stats.riverCells === baseA.stats.riverCells, `河格数变了：${baseA.stats.riverCells} → ${fixA.stats.riverCells}`);
    return `lake/river/flux/fluxUnits/slope 全等；h/filled/flowTo 只变 ${diffIdx(baseA.h, fixA.h).length} 格（=被填格）`;
  });

  check('f4 可关 / 可复现：0=旧口径；不随 provinceCount 变（不再有面积阈值）；同参数一致', () => {
    const offA = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, fillInlandSeas: 0 });
    assert(eqArr(offA.land, baseA.land) && eqArr(offA.h, baseA.h) && eqArr(offA.filled, baseA.filled), 'fillInlandSeas=0 时结果和旧口径不一样');
    const smallAvg = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, provinceCount: 300, fillInlandSeas: 1 });
    assert(eqArr(smallAvg.land, fixA.land), 'provinceCount 变了填充结果就变（新口径不该看面积阈值）');
    const twice = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, provinceCount: 30, fillInlandSeas: 1 });
    assert(eqArr(fixA.land, twice.land) && eqArr(fixA.h, twice.h) && eqArr(fixA.filled, twice.filled), '同参数两次结果不同（不可复现）');
    return `0=关 ✓ / provinceCount 不影响 ✓ / 可复现 ✓`;
  });

  check('f5 产物：inland 海区从有到 0；被填格与全部陆格都有省归属', () => {
    const seaB0 = growSeaZones(cellsB, baseB, { zoneArea: 8, provinceCount: 40, rng: mulberry32(70) });
    const seaB1 = growSeaZones(cellsB, fixB, { zoneArea: 8, provinceCount: 40, rng: mulberry32(70) });
    assert(seaB0.stats.inlandZones >= 1, '旧口径 B 应有 inland 海区（判据空转）');
    assert(seaB1.stats.inlandZones === 0, `默认填平后仍有 inland 海区：${seaB1.stats.inlandZones}`);
    const prov = growProvinces(cellsA, fixA, { count: 30, rng: mulberry32(9) });
    for (const id of setA) assert(prov.labels[id] >= 0, `被填格 ${id} 没有省归属（陆上空洞）`);
    for (let i = 0; i < cellsA.count; i++) if (fixA.land[i] === 1) assert(prov.labels[i] >= 0, `陆格 ${i} 无省归属`);
    return `B inland 海区 ${seaB0.stats.inlandZones} → ${seaB1.stats.inlandZones}；省覆盖全部陆格`;
  });

  check('f6 源码闸门：默认值/面板 meta/透传/填平段在河流标记之后', () => {
    const DEFAULTS = D.CELLS_GEN_DEFAULTS;
    const meta = D.GEN_PARAM_META;
    assert(DEFAULTS.fillInlandSeas === 1, `genDefaults.fillInlandSeas 应为 1，实际 ${DEFAULTS.fillInlandSeas}`);
    const hits = meta.filter((m) => m.key === 'fillInlandSeas');
    assert(hits.length === 1, `GEN_PARAM_META 里 fillInlandSeas 应恰好一条，实际 ${hits.length}`);
    const t = fs.readFileSync(path.join(SRC, 'provinceGen', 'terrain.js'), 'utf8').replace(/\r\n/g, '\n');
    const iRiver = t.indexOf('const river = new Uint8Array(n)');
    const iFill = t.indexOf("genParam(o, 'fillInlandSeas')");
    assert(iRiver >= 0 && iFill > iRiver, '填平段不在河流标记之后（会造新湖/改河）');
    const se = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'), 'utf8').replace(/\r\n/g, '\n');
    assert(/fillInlandSeas: genParam\(opts, 'fillInlandSeas'\)/.test(se), 'scenarioEditing 没透传 fillInlandSeas');
    const mk = fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'tools', 'make_cells_accept_scene.mjs'), 'utf8').replace(/\r\n/g, '\n');
    assert(/fillInlandSeas: .*CELLS_GEN_DEFAULTS\.fillInlandSeas/.test(mk), '验收夹具脚本没按 genDefaults 同口径传 fillInlandSeas');
    return 'default=1 / meta 1 条 / terrain 在 river 之后 / scenarioEditing 透传 / 夹具脚本同口径';
  });

  check('f7 湖面几何：lakeBoundaryRings 对相邻湖格给出闭合环；scenario 附 rings；省填色后画湖面', () => {
    const fakeCells = {
      polys: [
        new Float64Array([0, 0, 8, 0, 8, 8, 0, 8]),
        new Float64Array([8, 0, 16, 0, 16, 8, 8, 8]),
      ],
    };
    const rings = lakeBoundaryRings(fakeCells, { cells: [0, 1] });
    assert(rings.length === 1, `两个相邻格应得 1 个外环，实际 ${rings.length}`);
    assert(rings[0].length === 6, `外环应有 6 个顶点，实际 ${rings[0].length}`);
    let a2 = 0;
    for (let i = 0; i < rings[0].length; i++) {
      const p = rings[0][i], q = rings[0][(i + 1) % rings[0].length];
      a2 += p.x * q.y - q.x * p.y;
    }
    assert(Math.abs(Math.abs(a2 / 2) - 128) < 1e-6, `环面积应 128，实际 ${Math.abs(a2 / 2)}`);
    const sc = fs.readFileSync(path.join(SRC, 'provinceGen', 'scenario.js'), 'utf8').replace(/\r\n/g, '\n');
    assert(/lakeBoundaryRings\(cells, lk\)/.test(sc) && /rings/.test(sc), 'scenario.js 没给 lakes 附 rings');
    const pv = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'provinces.js'), 'utf8').replace(/\r\n/g, '\n');
    assert(/import \{ drawLakeSurfaces \}/.test(pv) && /if \(fills\) drawLakeSurfaces\(c, view\)/.test(pv), '省填色层没接 drawLakeSurfaces');
    const lk = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'lakes.js'), 'utf8').replace(/\r\n/g, '\n');
    assert(/rings/.test(lk) && /c\.fill\('evenodd'\)/.test(lk) && /c\.stroke\(\)/.test(lk), '湖面层没按 rings 画平涂/岸线');
    return `2 格合并外环 ${rings[0].length} 点 / 面积 128；scenario→rings→drawLakeSurfaces 已接`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 内陆海区不保留 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err && err.stack ? err.stack : err); process.exit(1); });
