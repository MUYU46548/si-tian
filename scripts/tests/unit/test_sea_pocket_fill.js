#!/usr/bin/env node
/**
 * Node 单元测试：封闭小水坑填平（2026-12-31；问卷 1231-海区小碎片 S1=A）
 *
 * 用户原话（2026-12-31）：“另外别搞坏湖泊和河流”。
 * 判据（纯函数，Node 直接跑）：
 *   f1 夹具里有小水坑：400×300 / spacing 10 / seed 8 / 陆地 0.55 → 1 个 1 格封闭水坑（seaPocketFill=0 时仍是海）
 *   f2 默认 seaPocketFill=0.1 把它填成陆地：land=1、h>SEA_LEVEL、不再有 ≤3 格且 <阈值 的封闭水体；
 *      正常内水（320×200 / spacing 8 / seed 7 的 12 格内水 764）保留
 *   f3 别搞坏湖泊和河流：0 vs 0.1 → lake / river / flux / fluxUnits / slope 数组逐格全等；
 *      h / filled / flowTo 只在水坑格变（flowTo 指向相邻陆地格）；填完不积水（filled===h → 不是湖）
 *   f4 可关 / 可调 / 可复现：0 = 关；provinceCount 变了阈值跟着变（相对口径）；
 *      阈值再大也不填 >3 格的内水（格数上限守）；同参数两次逐一相同
 *   f5 产物：填后 growSeaZones 没有面积 < 0.1×平均陆地省面积的 inland 小碎片（正常内水在）；
 *      growProvinces 后水坑格有省归属（无陆上空洞）
 *   f6 源码闸门：genDefaults 有 seaPocketFill=0.1 + GEN_PARAM_META 一条；terrain 读 genParam(o,'seaPocketFill')
 *      且填平段在河流标记之后；scenarioEditing 透传 seaPocketFill 与 provinceCount
 *
 * 用法：node scripts/tests/unit/test_sea_pocket_fill.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `seapocket-${process.pid}-${Date.now()}`);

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
  // 与 test_sea_zones 同一口径：拷模块到 TMP、补 .js 扩展名、写 type:module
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
  const D = await imp('provinceGen/genDefaults.js');

  // 夹具 A：400×300 spacing10 seed8 陆地 .55 —— 原口径有 1 个 1 格封闭水坑（44 世界单位²）
  const cellsA = buildCells({ width: 400, height: 300, spacing: 10, jitter: 0.9, rng: mulberry32(8) });
  const baseA = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, seaPocketFill: 0 });
  const fixA = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, provinceCount: 30, seaPocketFill: 0.1 });
  // 夹具 B：320×200 spacing8 seed7 陆地 .45 —— 有 1 个 1 格水坑（54）与 1 个 12 格正常内水（764）
  const cellsB = buildCells({ width: 320, height: 200, spacing: 8, jitter: 0.9, rng: mulberry32(7) });
  const baseB = buildTerrain(cellsB, { seed: 7, landRatio: 0.45, seaPocketFill: 0 });
  const fixB = buildTerrain(cellsB, { seed: 7, landRatio: 0.45, provinceCount: 40, seaPocketFill: 0.1 });

  const tinyA = enclosedWater(cellsA, baseA).filter((p) => p.cells <= 3);
  const pocketSet = new Set();
  for (const p of tinyA) for (const id of p.ids) pocketSet.add(id);

  check('f1 夹具里有封闭小水坑（seaPocketFill=0 时它是海格）', () => {
    assert(tinyA.length >= 1, '夹具里没有 ≤3 格封闭水坑（判据空转）');
    const p = tinyA[0];
    assert(baseA.land[p.ids[0]] !== 1, `水坑格 ${p.ids[0]} 在关闭开关时不是海格`);
    assert(baseA.lake[p.ids[0]] !== 1, '水坑格在关闭开关时不该是湖');
    return `种下水坑 ${tinyA.length} 个：${tinyA.map((x) => `${x.cells}格/${Math.round(x.area)}u²`).join('、')}`;
  });

  check('f2 默认把它填成陆地（h>SEA_LEVEL）；正常内水保留', () => {
    const filledN = tinyA.reduce((s, p) => s + p.ids.length, 0);
    assert(fixA.stats.pocketCellsFilled === filledN, `填了 ${fixA.stats.pocketCellsFilled} 格，应 ${filledN}`);
    for (const id of pocketSet) {
      assert(fixA.land[id] === 1, `水坑格 ${id} 没变成陆地`);
      assert(fixA.h[id] > SEA_LEVEL, `水坑格 ${id} 高度 ${fixA.h[id]} 仍 ≤ 海平面 ${SEA_LEVEL}（渲染还是海色）`);
      assert(fixA.lake[id] !== 1, `水坑格 ${id} 被填成了湖（积水）`);
    }
    const tinyAfter = enclosedWater(cellsA, fixA).filter((p) => p.cells <= 3);
    assert(tinyAfter.length === 0, `填完后仍有 ≤3 格封闭水体：${JSON.stringify(tinyAfter.map((p) => [p.cells, Math.round(p.area)]))}`);
    // B：1 格水坑填掉；12 格（764）正常内水保留
    const tinyB = enclosedWater(cellsB, baseB).filter((p) => p.cells <= 3);
    assert(tinyB.length >= 1, 'B 夹具没有 ≤3 格水坑（判据空转）');
    const afterB = enclosedWater(cellsB, fixB);
    const bigB = afterB.filter((p) => p.cells > 3);
    assert(bigB.length === 1 && bigB[0].cells === 12, `B 的正常内水没保住：${JSON.stringify(afterB.map((p) => [p.cells, Math.round(p.area)]))}`);
    assert(afterB.filter((p) => p.cells <= 3).length === 0, 'B 仍有 ≤3 格小水坑没填');
    return `A 填 ${filledN} 格；B 填 1 格水坑、保住 12 格正常内水（面积 ${Math.round(bigB[0].area)}u²）`;
  });

  check('f3 湖泊/河流零破坏：lake/river/flux/fluxUnits/slope 逐格全等，h/filled/flowTo 只在水坑格变', () => {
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
      for (const i of d) assert(pocketSet.has(i), `${name} 在非水坑格 ${i} 变了（越界）`);
    }
    for (const id of pocketSet) {
      assert(Math.abs(fixA.h[id] - fixA.filled[id]) < 1e-6, `水坑格 ${id} 填后 filled≠h（会积水/成湖）`);
      const lowJ = fixA.flowTo[id];
      assert(lowJ >= 0 && fixA.land[lowJ] === 1, `水坑格 ${id} 的 flowTo=${lowJ} 没接到相邻陆地格`);
      assert(fixA.filled[lowJ] < fixA.filled[id], `水坑格 ${id} 填后没流向更低的邻格（不是沿水路走）`);
    }
    const lakeCount = baseA.stats.lakeCells;
    assert(fixA.stats.lakeCells === lakeCount, `湖格数变了：${lakeCount} → ${fixA.stats.lakeCells}`);
    assert(fixA.stats.riverCells === baseA.stats.riverCells, `河格数变了：${baseA.stats.riverCells} → ${fixA.stats.riverCells}`);
    return `lake/river/flux/fluxUnits/slope 全等；h/filled/flowTo 只变 ${diffIdx(baseA.h, fixA.h).length} 格（=水坑格）`;
  });

  check('f4 可关 / 可调 / 可复现：0=关；provinceCount 变了阈值跟着变；>3 格不填；同参数一致', () => {
    const offA = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, seaPocketFill: 0 });
    assert(eqArr(offA.land, baseA.land) && eqArr(offA.h, baseA.h) && eqArr(offA.filled, baseA.filled), 'seaPocketFill=0 时结果和旧口径不一样');
    // provinceCount 大 → 平均省面积小 → 阈值 < 44 → 不填
    const smallAvg = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, provinceCount: 300, seaPocketFill: 0.1 });
    assert(smallAvg.stats.pocketCellsFilled === 0, `provinceCount=300 时阈值应太小不该填，实际填了 ${smallAvg.stats.pocketCellsFilled}`);
    assert(eqArr(smallAvg.land, baseA.land), '阈值不达时改了 land');
    // 阈值再大也不填 >3 格内水：B 的 12 格内水保留
    const huge = buildTerrain(cellsB, { seed: 7, landRatio: 0.45, provinceCount: 40, seaPocketFill: 100 });
    assert(eqArr(huge.land, fixB.land), '阈值很大时把 >3 格内水也填了（格数上限没守住）');
    // 同参数两次一致
    const fixA2 = buildTerrain(cellsA, { seed: 8, landRatio: 0.55, provinceCount: 30, seaPocketFill: 0.1 });
    assert(eqArr(fixA.land, fixA2.land) && eqArr(fixA.h, fixA2.h) && eqArr(fixA.filled, fixA2.filled), '同参数两次结果不同（不可复现）');
    return `0=关 ✓ / 阈值随省数变 ✓ / >3 格不填 ✓ / 可复现 ✓`;
  });

  check('f5 产物：海区无小碎片（正常内水在）；水坑格有省归属', () => {
    const seaB0 = growSeaZones(cellsB, baseB, { zoneArea: 8, provinceCount: 40, rng: mulberry32(70) });
    const seaB1 = growSeaZones(cellsB, fixB, { zoneArea: 8, provinceCount: 40, rng: mulberry32(70) });
    let landArea = 0, landN = 0;
    for (let i = 0; i < cellsB.count; i++) if (fixB.land[i] === 1) { landArea += cellsB.area[i] || 1; landN++; }
    const avgProv = landArea / 40;
    const tinyZones = [];
    for (let k = 0; k < seaB1.count; k++) {
      if (seaB1.kinds[k] !== 'inland') continue;
      if (seaB1.areaSum[k] < avgProv * 0.1) tinyZones.push([k, Math.round(seaB1.areaSum[k])]);
    }
    assert(tinyZones.length === 0, `填完后的海区里仍有 <0.1×平均省面积的 inland 碎片：${JSON.stringify(tinyZones)}`);
    const in0 = seaB0.stats.inlandZones;
    const in1 = seaB1.stats.inlandZones;
    assert(in1 === in0 - 1, `inland 海区数应少 1（小碎片没单成区）：${in0} → ${in1}`);
    const inlandRest = [];
    for (let k = 0; k < seaB1.count; k++) if (seaB1.kinds[k] === 'inland') inlandRest.push(Math.round(seaB1.areaSum[k]));
    assert(inlandRest.some((a) => a >= 700), `正常内水（764）的海区没了：inland=${JSON.stringify(inlandRest)}`);
    // growProvinces：水坑格有省归属
    const prov = growProvinces(cellsA, fixA, { count: 30, rng: mulberry32(9) });
    for (const id of pocketSet) assert(prov.labels[id] >= 0, `水坑格 ${id} 填后没有省归属（陆上空洞）`);
    for (let i = 0; i < cellsA.count; i++) if (fixA.land[i] === 1) assert(prov.labels[i] >= 0, `陆格 ${i} 无省归属`);
    return `inland 海区 ${in0}→${in1}（剩 ${JSON.stringify(inlandRest)}）；省覆盖全部陆格`;
  });

  check('f6 源码闸门：默认值/面板 meta/透传/填平段在河流标记之后', () => {
    const DEFAULTS = D.CELLS_GEN_DEFAULTS;
    const meta = D.GEN_PARAM_META;
    assert(DEFAULTS.seaPocketFill === 0.1, `genDefaults.seaPocketFill 应为 0.1，实际 ${DEFAULTS.seaPocketFill}`);
    const hits = meta.filter((m) => m.key === 'seaPocketFill');
    assert(hits.length === 1, `GEN_PARAM_META 里 seaPocketFill 应恰好一条，实际 ${hits.length}`);
    const t = fs.readFileSync(path.join(SRC, 'provinceGen', 'terrain.js'), 'utf8').replace(/\r\n/g, '\n');
    const iRiver = t.indexOf('const river = new Uint8Array(n)');
    const iFill = t.indexOf("genParam(o, 'seaPocketFill')");
    assert(iRiver >= 0 && iFill > iRiver, '填平段不在河流标记之后（会造新湖/改河）');
    const se = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'), 'utf8').replace(/\r\n/g, '\n');
    assert(/seaPocketFill: genParam\(opts, 'seaPocketFill'\)/.test(se), 'scenarioEditing 没透传 seaPocketFill');
    const seg = se.slice(se.indexOf('const terrain = buildTerrain(cells, {'), se.indexOf('const terrain = buildTerrain(cells, {') + 900);
    assert(/provinceCount/.test(seg), 'buildTerrain 没传 provinceCount（平均省面积按错尺算）');
    const mk = fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'tools', 'make_cells_accept_scene.mjs'), 'utf8').replace(/\r\n/g, '\n');
    assert(/seaPocketFill: CELLS_GEN_DEFAULTS\.seaPocketFill/.test(mk), '验收夹具脚本没按 genDefaults 同口径传 seaPocketFill');
    return 'default=0.1 / meta 1 条 / terrain 在 river 之后 / scenarioEditing 透传 seaPocketFill+provinceCount / 夹具脚本同口径';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 封闭小水坑填平 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err && err.stack ? err.stack : err); process.exit(1); });
