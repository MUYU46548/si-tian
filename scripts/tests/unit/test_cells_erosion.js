#!/usr/bin/env node
/**
 * Node 单元测试：cells 生成器的**可选河成侵蚀层**（2026-12-23 P2）
 *
 * 守五件事：
 *   c1 默认关：不传 / 传 0 与旧版逐字节一致（h/land/filled/slope 哈希相同，且 stats 不出现 erosion）
 *   c2 同 seed 确定性：开侵蚀跑两遍，h/land/filled/slope 逐格一致
 *   c3 陆地/海格守恒：海格高度保持 12（SEA_LEVEL-8），陆地格集合与陆地格数不变，陆地不低于海平面
 *   c4 侵蚀真的生效：平均陆高下降、carved>0、V 谷/坡面松弛计数非零、无断头河
 *   c5 参数可调：轮数 1 vs 3、强度 1 vs 3 产物不同且更强；轮数 99 被夹到 6；负数当 0（不出现 erosion）
 *
 * 用法：node scripts/tests/unit/test_cells_erosion.js
 * 退出码：0 = 全通过；1 = 有失败
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const GEN = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen');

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

function hashArr(a) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < a.length; i++) {
    h ^= Math.round(Number(a[i]) * 100) | 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function eqArr(a, b, eps = 1e-9) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > eps) return false;
  return true;
}

(async () => {
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);

  const W = 6000, H = 4000, SPACING = 160;
  const cells = C.buildCells({ width: W, height: H, spacing: SPACING, jitter: 0.9, rng: makeRng(7) });
  const baseOpts = { seed: 7, landRatio: 0.4, ridgeAmp: 32 };
  const build = (extra = {}) => T.buildTerrain(cells, { ...baseOpts, ...extra });
  const meanLand = (t) => {
    let s = 0, n = 0;
    for (let i = 0; i < t.h.length; i++) if (t.land[i] === 1) { s += t.h[i]; n++; }
    return n ? s / n : 0;
  };
  const landCount = (t) => t.stats.landCells;

  const base = build();
  const zero = build({ erodeIterations: 0 });
  const e1 = build({ erodeIterations: 1 });
  const e3 = build({ erodeIterations: 3 });
  const e2a = build({ erodeIterations: 2 });
  const e2b = build({ erodeIterations: 2 });
  const s1 = build({ erodeIterations: 2, erodeStrength: 1 });
  const s3 = build({ erodeIterations: 2, erodeStrength: 3 });
  const neg = build({ erodeIterations: -5 });
  const huge = build({ erodeIterations: 99 });

  check('c1 默认关：不传 / 传 0 与旧版逐字节一致，且 stats 不出现 erosion', () => {
    assert(eqArr(base.h, zero.h) && eqArr(Array.from(base.land), Array.from(zero.land))
      && eqArr(base.filled, zero.filled) && eqArr(base.slope, zero.slope), '不传与传 0 的输出不一致');
    assert(!('erosion' in base.stats) && !('erosion' in zero.stats), '默认路径 stats 多了 erosion 键');
    return `h hash ${hashArr(base.h)} / land ${landCount(base)}`;
  });

  check('c2 同 seed 确定性：开侵蚀跑两遍逐格一致', () => {
    assert(eqArr(e2a.h, e2b.h), 'h 不一致');
    assert(eqArr(Array.from(e2a.land), Array.from(e2b.land)), 'land 不一致');
    assert(eqArr(e2a.filled, e2b.filled), 'filled 不一致');
    assert(eqArr(e2a.slope, e2b.slope), 'slope 不一致');
    return `h hash ${hashArr(e2a.h)}`;
  });

  check('c3 陆地/海格守恒：海格保持 12、陆地集合/格数不变、陆地不低于海平面', () => {
    const seaH = new Set();
    for (let i = 0; i < base.h.length; i++) if (base.land[i] === 0) seaH.add(base.h[i]);
    assert(seaH.size === 1 && seaH.has(12), `海格高度不止一个值：${[...seaH].slice(0, 5).join(',')}`);
    for (const t of [e1, e3]) {
      assert(landCount(t) === landCount(base), `陆地格数变了：${landCount(base)} → ${landCount(t)}`);
      assert(eqArr(Array.from(t.land), Array.from(base.land)), 'land 掩膜不一致');
      for (let i = 0; i < t.h.length; i++) {
        if (t.land[i] === 0) assert(t.h[i] === base.h[i], `海格 ${i} 被改了：${base.h[i]} → ${t.h[i]}`);
        else assert(t.h[i] >= 20, `陆格 ${i} 被切到海平面下：${t.h[i]}`);
      }
    }
    return `land ${landCount(base)} / sea ${base.h.length - landCount(base)}`;
  });

  check('c4 侵蚀生效：平均陆高下降、carved>0、V 谷/坡面计数非零、无断头河', () => {
    const d1 = meanLand(base) - meanLand(e1);
    const d3 = meanLand(base) - meanLand(e3);
    assert(d1 > 0.01, `1 轮侵蚀平均陆高没有下降：${meanLand(base).toFixed(2)} → ${meanLand(e1).toFixed(2)}`);
    assert(d3 > d1, `3 轮下降幅度没超过 1 轮：${d1.toFixed(2)} vs ${d3.toFixed(2)}`);
    assert(e1.stats.erosion && e1.stats.erosion.iterations === 1, 'stats.erosion.iterations 不是 1');
    assert(e1.stats.erosion.carved > 0, 'carved 不是正数');
    assert(e1.stats.erosion.widenCells > 0, 'widenCells=0（V 谷没有动）');
    assert(e1.stats.erosion.relaxCells > 0, 'relaxCells=0（坡面松弛没有动）');
    assert(e1.stats.erosion.brokenRivers === 0, `出现断头河：${e1.stats.erosion.brokenRivers}`);
    return `meanLand ${meanLand(base).toFixed(2)} → ${meanLand(e1).toFixed(2)} → ${meanLand(e3).toFixed(2)} / carved ${e3.stats.erosion.carved}`;
  });

  check('c5 参数可调：轮数/强度都改变产物且更强，超界夹到 6、负数当 0', () => {
    assert(hashArr(e1.h) !== hashArr(e3.h), '轮数 1 vs 3 的 h 完全一样（轮数没接）');
    assert(meanLand(base) - meanLand(e3) > meanLand(base) - meanLand(e1), '轮数更多但下切没有更多');
    assert(hashArr(s1.h) !== hashArr(s3.h), '强度 1 vs 3 的 h 完全一样（强度没接）');
    assert(meanLand(base) - meanLand(s3) > meanLand(base) - meanLand(s1), '强度 3 下切没比强度 1 多');
    assert(huge.stats.erosion && huge.stats.erosion.iterations === 6, `超界轮数没夹到 6：${huge.stats.erosion && huge.stats.erosion.iterations}`);
    assert(!neg.stats.erosion && eqArr(base.h, neg.h), '负数轮数没有当 0（仍动了地形）');
    return `iter ${hashArr(e1.h)}≠${hashArr(e3.h)} / strength ${hashArr(s1.h)}≠${hashArr(s3.h)} / cap=${huge.stats.erosion.iterations}`;
  });

  check('c6 接线闸门：terrain.js 调 erodeTerrain、scenarioEditing 透传两个参数', () => {
    const terrainSrc = fs.readFileSync(path.join(GEN, 'terrain.js'), 'utf8');
    const storeSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'), 'utf8');
    const defaultsSrc = fs.readFileSync(path.join(GEN, 'genDefaults.js'), 'utf8');
    assert(/erodeTerrain\(/.test(terrainSrc), 'terrain.js 没有调用 erodeTerrain');
    assert(/genParam\(o, 'erodeIterations'\)/.test(terrainSrc) && /genParam\(o, 'erodeStrength'\)/.test(terrainSrc), 'terrain.js 没有读 erode 参数');
    assert(/genParam\(opts, 'erodeIterations'\)/.test(storeSrc) && /genParam\(opts, 'erodeStrength'\)/.test(storeSrc), 'generateCellsProvinces 没有透传 erode 参数');
    assert(/erodeIterations:\s*0/.test(defaultsSrc) && /erodeStrength:\s*2\.8/.test(defaultsSrc), 'genDefaults 缺 erode 默认值（0 / 2.8）');
    return 'erodeTerrain + genParam×2 + store 透传 + 默认 0';
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + '  —— ' + r.detail);
  console.log('');
  console.log(`=== cells 侵蚀层 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error('[fatal] ' + ((e && e.stack) || e));
  process.exit(1);
});
