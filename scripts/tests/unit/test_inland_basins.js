#!/usr/bin/env node
/**
 * Node 单元测试：高度平滑封顶 + 负海拔内流盆地（2026-12-31）
 *
 * 用户原话：
 *   · “左上角那个三角形山还是忍俊不禁” → 根因是生成器把 hh 硬截 100，出现平顶高原（旧 scene-cells 实测 4053 格 = 100）
 *   · “另外好像目前还没发现负数海拔的盆地” → 生成器从来没有低于海平面（20）的陆格
 *
 * 守四件事：
 *   b1 高度平滑封顶：陆高 ≤ 99.5、没有任何格卡在 100（旧 clamp 的平顶消失）
 *   b2 coastline/水文不动：只动 h，land 掩膜/格数、lake、filled、slope、river、flowTo 逐格不变
 *   b3 内陆洼地：inlandBasinDepth=8 → 有陆格 h<20（盆底 = 12），depression 掩膜恰好等于“陆 + h<20”；
 *      默认 0 = 关（无 depression 键、stats 无 inlandBasin、无陆格低于海平面）
 *   b4 气候派生不把盆底当海：payload.heightmap.h 保留负海拔，但 biome 不是 ocean(0)
 *   b5 确定性：同参数两次逐格一致
 *
 * 用法：node scripts/tests/unit/test_inland_basins.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
// 产品源码是打包器风格（相对 import 不带 .js）；Node ESM 要扩展名 → 整份拷到 TMP 并补 .js
const TMP = path.join(ROOT, 'build', '_unit-tmp', `inland-${process.pid}-${Date.now()}`);
fs.cpSync(SRC, TMP, { recursive: true });
{
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g, (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixSpec(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(TMP);
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
}
const GEN = path.join(TMP, 'provinceGen');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return { next() { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}
function eqArr(a, b, eps = 1e-9) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(Number(a[i]) - Number(b[i])) > eps) return false;
  return true;
}

(async () => {
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);
  const S = await import(pathToFileURL(path.join(GEN, 'scenario.js')).href);

  const W = 6000, H = 4000, SPACING = 160;
  const cells = C.buildCells({ width: W, height: H, spacing: SPACING, jitter: 0.9, rng: makeRng(7) });
  const baseOpts = { seed: 7, landRatio: 0.4, ridgeAmp: 32 };
  const build = (extra = {}) => T.buildTerrain(cells, { ...baseOpts, ...extra });

  const base = build();
  const basin = build({ inlandBasinDepth: 8 });
  const basin2 = build({ inlandBasinDepth: 8 });
  const countLand = (t) => t.stats.landCells;
  const landBelow = (t) => {
    const out = [];
    for (let i = 0; i < t.h.length; i++) if (t.land[i] === 1 && t.h[i] < t.seaLevel) out.push(i);
    return out;
  };

  check('b1 高度平滑封顶：陆高 ≤ 99.5，没有格卡在 100', () => {
    let max = -1;
    for (let i = 0; i < base.h.length; i++) if (base.land[i] === 1) max = Math.max(max, base.h[i]);
    assert(base.stats.landCells > 50, `夹具陆地太少（${base.stats.landCells}）——阈值失效`);
    assert(max <= 99.5001, `陆高超过 99.5：${max}`);
    assert(max > 60, `最高点太低（${max}），城市/山地不够`);
    let at100 = 0;
    for (let i = 0; i < base.h.length; i++) if (base.land[i] === 1 && base.h[i] >= 100 - 1e-4) at100++;
    assert(at100 === 0, `仍有 ${at100} 格卡在 100（平顶三角山没消掉）`);
    return `max h ${max} / land ${countLand(base)}`;
  });

  check('b2 只动 h：land/lake/filled/slope/river/flowTo 逐格不变', () => {
    assert(countLand(basin) === countLand(base), `陆地格数变了：${countLand(base)} → ${countLand(basin)}`);
    assert(eqArr(Array.from(basin.land), Array.from(base.land), 0), 'land 掩膜变了');
    assert(eqArr(Array.from(basin.lake), Array.from(base.lake), 0), 'lake 变了');
    assert(eqArr(basin.filled, base.filled), 'filled 变了');
    assert(eqArr(basin.slope, base.slope), 'slope 变了');
    assert(eqArr(Array.from(basin.river), Array.from(base.river), 0), 'river 变了');
    assert(eqArr(Array.from(basin.flowTo), Array.from(base.flowTo), 0), 'flowTo 变了');
    return 'land/lake/filled/slope/river/flowTo 全等';
  });

  check('b3 内陆洼地：depth=8 → 盆底 12；默认 0 = 关', () => {
    assert(!('depression' in base), '默认生成器不该有 depression 键');
    assert(!('inlandBasin' in base.stats), '默认生成器不该有 stats.inlandBasin');
    assert(landBelow(base).length === 0, '默认生成器出现低于海平面的陆格');
    assert(basin.depression && basin.depression.length === basin.h.length, '缺 depression 掩膜');
    const below = landBelow(basin);
    assert(below.length >= 5, `低于海平面的陆格太少：${below.length}`);
    let marked = 0, minH = Infinity;
    for (let i = 0; i < basin.depression.length; i++) {
      if (basin.depression[i]) marked++;
      if (basin.land[i] === 1 && basin.h[i] < minH) minH = basin.h[i];
    }
    assert(marked === below.length, `depression 掩膜与“陆+h<20”不一致：${marked} vs ${below.length}`);
    for (const i of below) assert(basin.lake[i] !== 1, `盆底格 ${i} 同时被标成湖`);
    assert(Math.abs(minH - 12) < 0.01, `盆底不是 20−8=12：${minH}`);
    assert(basin.stats.inlandBasin && basin.stats.inlandBasin.depth === 8 && basin.stats.inlandBasin.cells === below.length,
      `stats.inlandBasin 不对：${JSON.stringify(basin.stats.inlandBasin)}`);
    return `盆底 h=${minH} / 洼地 ${below.length} 格`;
  });

  check('b4 气候派生把盆底当陆地：payload.h<20 但 biome≠ocean(0)', () => {
    // 最小 payload：一个假省（三角形三环），只为把 buildScenarioPayload 跑通
    const prov = {
      count: 1,
      labels: new Int32Array(cells.count).fill(0),
    };
    const rings = { rings: [[[{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]]] };
    const polities = { count: 1, sizes: [1], polityOf: new Int32Array(cells.count).fill(0) };
    const payload = S.buildScenarioPayload({
      cells, terrain: basin, provinces: prov, polities, rings,
      provinceNameOf: () => '测试省', polityNameOf: () => '测试国',
      colorOfProvince: () => '#888888', colorOfPolity: () => '#aa5555',
    });
    const below = landBelow(basin);
    assert(below.length > 0, '夹具没有盆底格');
    let bad = 0;
    for (const i of below) {
      if (payload.heightmap.h[i] >= 20) bad++;
      if (payload.heightmap.biome[i] === 0) bad++;
    }
    assert(bad === 0, `${bad} 个盆底格在落盘里被当成海（h≥20 或 biome=ocean）`);
    return `${below.length} 格：h 保留负海拔、biome 仍是陆地`;
  });

  check('b5 确定性：同参数两遍逐格一致', () => {
    assert(eqArr(basin.h, basin2.h), 'h 不一致');
    assert(eqArr(Array.from(basin.depression), Array.from(basin2.depression), 0), 'depression 不一致');
    return 'h/depression 一致';
  });

  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n=== 平滑封顶 + 负海拔盆地 ${passed}/${results.length} 通过 ===`);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(passed === results.length ? 0 : 1);
})();
