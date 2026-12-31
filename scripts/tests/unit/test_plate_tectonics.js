#!/usr/bin/env node
/**
 * Node 单元测试：板块构造（2026-12-23）
 *
 * 用户口径：“人家把大陆漂移板块构造经度纬度气候地形生物分布全做完了……那么多东西可以抄。”
 * 结构参照 Cartographer（MIT，见 THIRD_PARTY_NOTICES §8 / refs/SOURCES.md #6）的板块段，
 * 由 plates.js 纯 JS 重写；本用例只看**可机检的事实**：
 *   p1 默认关/开的口径：plateCount=0 不出现 stats.plates；默认 plateCount=8 有板块、造山、裂谷；
 *   p2 确定性：同 seed 两跑逐格一致；换 seed 变；
 *   p3 默认不动海岸线：plateBias=0 时 land 掩膜与 plateCount=0 逐格一致（只改高度）；
 *   p4 板块造山：plateMountains 1 vs 0，在板块抬升格上高度显著更高、其余格不变（或差很小）；
 *   p5 板块偏置：plateBias 2 把陆地拉向大陆板块（landOnContinental 升高）且海岸变化；
 *   p6 裂谷/边界扭曲参数可调；
 *   p7 接线源码闸门：terrain 读 5 个参数并调 buildPlateField；meta 有 5 项；plates.js 带 MIT 署名。
 * 用法：node scripts/tests/unit/test_plate_tectonics.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const GEN = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen');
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
function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const D = await import(pathToFileURL(path.join(GEN, 'genDefaults.js')).href);
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);
  const P = await import(pathToFileURL(path.join(GEN, 'plates.js')).href);
  const { buildCells } = C;
  const { buildTerrain } = T;
  const { buildPlateField } = P;

  const W = 1200, H = 800, SP = 16, SEED = 7, LAND = 0.42;
  const cells = buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(SEED) });
  const build = (o) => buildTerrain(cells, { seed: SEED, landRatio: LAND, ...o });
  const meanLand = (t) => { let s = 0, n = 0; for (let i = 0; i < cells.count; i++) if (t.land[i]) { s += t.h[i]; n++; } return s / Math.max(1, n); };
  const diffCells = (a, b, pred = () => true) => { let d = 0; for (let i = 0; i < cells.count; i++) if (pred(i) && a.h[i] !== b.h[i]) d++; return d; };

  check('p1 开关：plateCount=0 没有板块 stats；默认 plateCount=8 有板块/造山/裂谷', () => {
    assert(D.CELLS_GEN_DEFAULTS.plateCount === 8, `默认 plateCount 应为 8，实际 ${D.CELLS_GEN_DEFAULTS.plateCount}`);
    const off = build({ plateCount: 0 });
    assert(!('plates' in off.stats), 'plateCount=0 却出现了 stats.plates');
    const on = build({});
    const ps = on.stats.plates;
    assert(ps && ps.plateCount === 8 && ps.continentalPlates >= 1, `默认板块 stats 不对：${JSON.stringify(ps)}`);
    assert(ps.upliftCells > 0, 'upliftCells=0（没有造山带）');
    assert(ps.riftCells > 0, 'riftCells=0（没有裂谷/洋中脊）');
    assert(D.CELLS_GEN_DEFAULTS.plateBias === 1, '默认 plateBias 应为 1（大陆板块吸陆、海洋板块多海）');
    return `${JSON.stringify(ps)}`;
  });

  check('p2 确定性：同 seed 两跑逐格一致；换 seed 变', () => {
    const a = build({ plateCount: 8, plateBias: 1 });
    const b = build({ plateCount: 8, plateBias: 1 });
    let same = true;
    for (let i = 0; i < cells.count; i++) if (a.h[i] !== b.h[i] || a.land[i] !== b.land[i]) { same = false; break; }
    assert(same, '同 seed 两次板块地形不一致（不可复现）');
    const c = buildTerrain(cells, { seed: SEED + 1, landRatio: LAND, plateCount: 8, plateBias: 1 });
    let d = 0;
    for (let i = 0; i < cells.count; i++) if (a.h[i] !== c.h[i]) d++;
    assert(d > cells.count * 0.3, `换 seed 后地形变化太少（${d}/${cells.count}）`);
    return `same ✓ · 换 seed 改 ${d} 格`;
  });

  check('p3 plateBias=0 时不动海岸线（只改高度）；默认 plateBias=1 会改海岸', () => {
    const off = build({ plateCount: 0 });
    const on = build({ plateBias: 0 });
    let landDiff = 0, hDiff = 0;
    for (let i = 0; i < cells.count; i++) {
      if (off.land[i] !== on.land[i]) landDiff++;
      if (off.h[i] !== on.h[i]) hDiff++;
    }
    assert(landDiff === 0, `plateBias=0 却改了 ${landDiff} 个格的海陆归属（海岸线动了）`);
    assert(hDiff > cells.count * 0.1, `板块开了但高度几乎没变（${hDiff}/${cells.count}）`);
    const def = build({});
    let defLandDiff = 0;
    for (let i = 0; i < cells.count; i++) if (off.land[i] !== def.land[i]) defLandDiff++;
    assert(defLandDiff > 0, '默认 plateBias=1 却一格海岸都没动（板块没塑造成陆分布）');
    return `bias0: land 0 差异 / 高度改 ${hDiff} 格；默认 bias1: 海岸改 ${defLandDiff} 格`;
  });

  check('p4 板块造山：plateMountains 1 vs 0 只在有板块抬升的格上抬高', () => {
    const base = build({ plateCount: 8, plateBias: 1, plateMountains: 0, plateRifts: 0 });
    const up = build({ plateCount: 8, plateBias: 1, plateMountains: 1, plateRifts: 0 });
    const pf = buildPlateField(cells, { seed: SEED, plateCount: 8, landRatio: LAND, plateWarp: 1 });
    assert(pf && pf.uplift, 'buildPlateField 没返回 uplift');
    let hiN = 0, hiSum = 0, loN = 0, loSum = 0;
    for (let i = 0; i < cells.count; i++) {
      if (!up.land[i]) continue;
      const d = up.h[i] - base.h[i];
      if (pf.uplift[i] > 0.15) { hiN++; hiSum += d; } else if (pf.uplift[i] < 0.01) { loN++; loSum += d; }
    }
    assert(hiN > 0, '没有抬升格（uplift>0.15 的陆格为 0）');
    const hi = hiSum / hiN, lo = loN ? loSum / loN : 0;
    assert(hi > 1, `板块抬升格平均只高了 ${hi.toFixed(2)}（应 > 1）`);
    assert(loN > 0 && Math.abs(lo) < 0.06, `无抬升格也变了（平均 ${lo.toFixed(3)}，n=${loN}）`);
    return `抬升格 ${hiN} 个，平均 +${hi.toFixed(2)}；无抬升格平均 ${lo.toFixed(3)}`;
  });

  check('p5 板块偏置：plateBias=2 把陆地拉向大陆板块（landOnContinental 升高）、海岸随之变化', () => {
    const b0 = build({ plateCount: 8, plateBias: 0 });
    const b2 = build({ plateCount: 8, plateBias: 2 });
    const f0 = b0.stats.plates.landContFrac, f2 = b2.stats.plates.landContFrac;
    assert(f2 > f0 + 0.03, `偏置没把陆地拉向大陆板块：${f0.toFixed(3)} → ${f2.toFixed(3)}`);
    let landDiff = 0;
    for (let i = 0; i < cells.count; i++) if (b0.land[i] !== b2.land[i]) landDiff++;
    assert(landDiff > 0, 'plateBias 改了但海岸线一格没变');
    // 陆地格数仍由 landRatio 的分位阈值守恒（2026-12-31：填平封闭小水坑是阈值之后另一道工序，
    // 它加进 landCells 的格数随地形拓扑而变 —— 扣掉它再比阈值守恒，p5 才守的仍是“偏置不改占比”）
    const n0 = b0.stats.landCells - b0.stats.pocketCellsFilled, n2 = b2.stats.landCells - b2.stats.pocketCellsFilled;
    assert(n0 === n2, `陆地格数变了：${n0} → ${n2}（偏置不该改陆地占比；已扣掉水坑填平）`);
    return `landContFrac ${f0.toFixed(3)} → ${f2.toFixed(3)}；海岸改 ${landDiff} 格；阈值陆地 ${n0}（水坑填平 ${b0.stats.pocketCellsFilled}/${b2.stats.pocketCellsFilled} 格另计）`;
  });

  check('p6 裂谷/边界扭曲参数可调；plateCount 夹到 ≥3', () => {
    const r0 = build({ plateCount: 8, plateBias: 0, plateRifts: 0 });
    const r2 = build({ plateCount: 8, plateBias: 0, plateRifts: 2 });
    assert(diffCells(r0, r2) > 0, 'plateRifts 0→2 没有改变任何格的高度');
    const w0 = build({ plateCount: 8, plateBias: 1, plateWarp: 0 });
    const w2 = build({ plateCount: 8, plateBias: 1, plateWarp: 2 });
    assert(diffCells(w0, w2) > cells.count * 0.1, 'plateWarp 0→2 没改变地形');
    const tiny = build({ plateCount: 1 });
    assert(tiny.stats.plates.plateCount === 3, `plateCount=1 没夹到 3：${tiny.stats.plates.plateCount}`);
    return `rifts 改 ${diffCells(r0, r2)} 格 · warp 改 ${diffCells(w0, w2)} 格 · 最小 3 板块`;
  });

  check('p7 接线/署名闸门：terrain 读 5 个参数并调 buildPlateField；meta 5 项；plates.js 有 Cartographer/MIT 署名', () => {
    const ts = read(path.join(GEN, 'terrain.js'));
    for (const k of ['plateCount', 'plateWarp', 'plateBias', 'plateMountains', 'plateRifts']) {
      assert(ts.includes(`genParam(o, '${k}')`), `terrain.js 没读参数 ${k}`);
    }
    assert(/buildPlateField\(cells/.test(ts), 'terrain.js 没调 buildPlateField');
    const ps = read(path.join(GEN, 'plates.js'));
    assert(/Cartographer/.test(ps) && /MIT/.test(ps), 'plates.js 缺 Cartographer / MIT 署名');
    assert(/Copyright \(c\) 2026 Jianqi Pan/.test(ps), 'plates.js 缺原版权行（MIT 要求保留）');
    const meta = D.GEN_PARAM_META.filter((m) => m.group === '板块构造').map((m) => m.key).sort().join(',');
    assert(meta === 'plateBias,plateCount,plateMountains,plateRifts,plateWarp', `板块构造 meta 不齐：${meta}`);
    const defaults = fs.readFileSync(path.join(GEN, 'genDefaults.js'), 'utf8');
    for (const k of ['plateCount', 'plateMountains', 'plateRifts', 'plateBias', 'plateWarp']) {
      assert(defaults.includes(`${k}:`), `genDefaults.js 缺参数 ${k}`);
    }
    return 'terrain×5 / buildPlateField / meta×5 / MIT 署名齐';
  });

  check('p8 真实入口透传：generateCellsProvinces 把 5 个板块参数传给 buildTerrain', () => {
    const store = read(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'));
    for (const k of ['plateCount', 'plateMountains', 'plateRifts', 'plateBias', 'plateWarp']) {
      assert(new RegExp(`${k}: genParam\\(opts, '${k}'\\)`).test(store),
        `generateCellsProvinces 没有把 ${k} 透传给 buildTerrain（面板调了等于没调）`);
    }
    return 'store → buildTerrain 5/5 透传';
  });

  let fail = 0;
  for (const r of results) {
    if (r.ok) console.log(`✓ ${r.name}  —— ${r.detail}`);
    else { fail += 1; console.log(`✗ ${r.name}  —— ${r.detail}`); }
  }
  console.log(`\n=== 板块构造 ${results.length - fail}/${results.length} 通过 ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('用例自身崩溃：', e && e.stack ? e.stack : e); process.exit(1); });
