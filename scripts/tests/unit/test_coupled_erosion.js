#!/usr/bin/env node
/**
 * Node 单元测试：构造抬升 × 河流侵蚀耦合（2026-12-23，P2 第二刀）
 * 守六件事（对应 `provinceGen/coupledErosion.js` 文件头的不变量）：
 *   c1 默认关：不传 / 传 0 与旧版逐值一致，且 stats 不出现 coupledErosion 键；
 *   c2 确定性：同 seed 两遍逐格一致；
 *   c3 陆地/海格守恒：海格保持 12、land 掩膜与格数不变、陆格不低于海平面、不高于 100；
 *   c4 真生效：开启后 carved>0、erodedCells>0、平均陆高下降，且 stats 记账齐全；
 *   c5 参数可调：轮数 / 抬升速率 / K / 扩散 改了产物必须变（写了不生效 = 红）；
 *   c6 接线闸门：terrain 读 4 个参数 + 调 coupledErosion；store 透传板块 5 项 + 耦合 4 项 +
 *      河网 2 项；genDefaults 默认值/meta 齐全；THIRD_PARTY_NOTICES 有 Cartographer 侵蚀署名。
 * 用法：node scripts/tests/unit/test_coupled_erosion.js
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
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

(async () => {
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);
  const D = await import(pathToFileURL(path.join(GEN, 'genDefaults.js')).href);

  const W = 6000, H = 4000, SPACING = 160;
  const cells = C.buildCells({ width: W, height: H, spacing: SPACING, jitter: 0.9, rng: makeRng(7) });
  const baseOpts = { seed: 7, landRatio: 0.4, ridgeAmp: 32 };
  const build = (extra = {}) => T.buildTerrain(cells, { ...baseOpts, ...extra });
  const meanLand = (t) => {
    let s = 0, n = 0;
    for (let i = 0; i < t.h.length; i++) if (t.land[i] === 1) { s += t.h[i]; n++; }
    return n ? s / n : 0;
  };

  const base = build();                                   // 默认 = 40 轮（2026-12-23 用户拍板）
  const off = build({ upliftErosionIterations: 0 });      // 显式关 = 旧输出
  const e30 = build({ upliftErosionIterations: 30 });
  const e30b = build({ upliftErosionIterations: 30 });
  const e60 = build({ upliftErosionIterations: 60 });
  const lowRate = build({ upliftErosionIterations: 30, upliftErosionRate: 0.02 });
  const highRate = build({ upliftErosionIterations: 30, upliftErosionRate: 0.3 });
  const lowK = build({ upliftErosionIterations: 30, upliftErosionK: 0.005 });
  const highK = build({ upliftErosionIterations: 30, upliftErosionK: 0.05 });
  const flat = build({ upliftErosionIterations: 30, upliftErosionDiffusion: 0 });
  const smooth = build({ upliftErosionIterations: 30, upliftErosionDiffusion: 0.2 });

  check('c1 默认 40 轮：关闭(0) = 旧行为逐字节；默认开启且 stats 记 40 轮', () => {
    assert(!('coupledErosion' in off.stats), '显式 0 却出现 coupledErosion 键');
    // 2026-12-31：高度上封顶从 clamp(…,100)（硬截 → 平顶三角山）改成“92 以上按本图最高点线性压到 99.5”，
    // 锚点随之更新（旧 103470749 → 491566436 → 3310692069）；这是那一次**有意**的数据层改动，不是侵蚀逻辑漂移。
    assert(hashArr(off.h) === 3310692069, `显式 0 与旧版逐字节不一致：h ${hashArr(off.h)}（锚点 3310692069）`);
    assert(base.stats.coupledErosion && base.stats.coupledErosion.iterations === 40,
      `默认耦合侵蚀轮数不是 40：${base.stats.coupledErosion && base.stats.coupledErosion.iterations}`);
    assert(hashArr(base.h) !== hashArr(off.h), '默认开启后 h 没变');
    assert(eqArr(Array.from(base.land), Array.from(off.land)), '默认与关闭的 land 不一致');
    return `off h ${hashArr(off.h)} / base h ${hashArr(base.h)}`;
  });

  check('c2 确定性：同 seed 两遍逐格一致', () => {
    assert(eqArr(e30.h, e30b.h), 'h 不一致');
    assert(eqArr(Array.from(e30.land), Array.from(e30b.land)), 'land 不一致');
    assert(eqArr(e30.filled, e30b.filled), 'filled 不一致');
    assert(eqArr(e30.slope, e30b.slope), 'slope 不一致');
    return `h ${hashArr(e30.h)}`;
  });

  check('c3 守恒：海格仍 12、land 掩膜/格数不变、陆格在 [20,100]', () => {
    assert(e30.stats.coupledErosion && e30.stats.coupledErosion.iterations === 30, 'stats.coupledErosion.iterations 不对');
    assert(e30.stats.landCells === base.stats.landCells, `陆地格数变了：${base.stats.landCells} → ${e30.stats.landCells}`);
    for (let i = 0; i < e30.h.length; i++) {
      if (e30.land[i] !== base.land[i]) throw new Error(`land 掩膜在 ${i} 变了`);
      if (e30.land[i] === 0) {
        if (e30.h[i] !== base.h[i]) throw new Error(`海格 ${i} 被改：${base.h[i]} → ${e30.h[i]}`);
      } else if (!(e30.h[i] >= 20 && e30.h[i] <= 100)) {
        throw new Error(`陆格 ${i} 越界：${e30.h[i]}`);
      }
    }
    return `land ${base.stats.landCells} / sea 12 不变`;
  });

  check('c4 真生效：carved>0、erodedCells>0、平均陆高下降', () => {
    const st = e30.stats.coupledErosion;
    assert(st.carved > 0, 'carved 不是正数');
    assert(st.erodedCells > 0, 'erodedCells=0（侵蚀没动）');
    assert(meanLand(off) - meanLand(e30) > 0.01, `平均陆高没降：${meanLand(off).toFixed(2)} → ${meanLand(e30).toFixed(2)}`);
    assert(hashArr(off.h) !== hashArr(e30.h), 'h 完全没变');
    return `meanLand ${meanLand(off).toFixed(2)} → ${meanLand(e30).toFixed(2)} / carved ${st.carved} / eroded ${st.erodedCells}`;
  });

  check('c5 参数可调：轮数 / 抬升速率 / K / 扩散改了都变产物', () => {
    assert(hashArr(e30.h) !== hashArr(e60.h), '轮数 30 vs 60 产物相同');
    assert(meanLand(off) - meanLand(e60) > meanLand(off) - meanLand(e30), '轮数更多但平均陆高没有更低');
    assert(hashArr(lowRate.h) !== hashArr(highRate.h), '抬升速率 0.02 vs 0.3 产物相同');
    assert(hashArr(lowK.h) !== hashArr(highK.h), 'K 0.005 vs 0.05 产物相同');
    assert(hashArr(flat.h) !== hashArr(smooth.h), '扩散 0 vs 0.2 产物相同');
    return '4 参数均可影响产物';
  });

  check('c6 接线闸门：terrain 调用 + store 透传（板块/耦合/河网）+ defaults/meta + 署名', () => {
    const terrainSrc = read(path.join(GEN, 'terrain.js'));
    const storeSrc = read(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'));
    const defaultsSrc = read(path.join(GEN, 'genDefaults.js'));
    const notices = read(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'));
    assert(/from '\.\/coupledErosion\.js'/.test(terrainSrc), 'terrain.js 没引入 coupledErosion');
    assert(/coupledErosion\(cells, h, \{/.test(terrainSrc), 'terrain.js 没调用 coupledErosion');
    for (const k of ['upliftErosionIterations', 'upliftErosionRate', 'upliftErosionK', 'upliftErosionDiffusion']) {
      assert(new RegExp(`genParam\\(o, '${k}'\\)`).test(terrainSrc), `terrain 没读 ${k}`);
      assert(new RegExp(`${k}: genParam\\(opts, '${k}'\\)`).test(storeSrc), `store 没透传 ${k}`);
      assert(new RegExp(`${k}:`).test(defaultsSrc), `genDefaults 缺 ${k}`);
      assert(new RegExp(`key: '${k}'`).test(defaultsSrc), `meta 缺 ${k}`);
    }
    for (const k of ['plateCount', 'plateMountains', 'plateRifts', 'plateBias', 'plateWarp']) {
      assert(new RegExp(`${k}: genParam\\(opts, '${k}'\\)`).test(storeSrc), `store 没透传板块参数 ${k}`);
    }
    for (const k of ['riverMinDrainageArea', 'riverMinSourceRise']) {
      assert(new RegExp(`key: '${k}'`).test(defaultsSrc), `meta 缺河网参数 ${k}`);
      assert(storeSrc.includes(`genParam(opts, '${k}')`), `store 没透传河网参数 ${k}`);
    }
    assert(/minDrainageArea/.test(storeSrc) && /minSourceRise/.test(storeSrc), 'store 没把河网阈值传给 buildRiverNetwork');
    assert(/streamPowerErosion|最小隐式|隐式解/.test(notices) && /erosion\.ts/.test(notices), 'THIRD_PARTY_NOTICES 缺 Cartographer 侵蚀署名');
    assert(D.CELLS_GEN_DEFAULTS.upliftErosionIterations === 40, `耦合侵蚀默认应为 40（2026-12-23 拍板），实际 ${D.CELLS_GEN_DEFAULTS.upliftErosionIterations}`);
    assert(D.CELLS_GEN_DEFAULTS.riverMinDrainageArea === 140, `河网成河面积默认应为 140（与旧 flux120 等价、跨分辨率不漂），实际 ${D.CELLS_GEN_DEFAULTS.riverMinDrainageArea}`);
    assert(D.CELLS_GEN_DEFAULTS.riverMinSourceRise === 0, '河源高出海面默认应为 0');
    return 'terrain 调用 + store 11 项透传 + defaults/meta + 署名';
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail);
  console.log(`\n=== 耦合侵蚀 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('[fatal] ' + ((e && e.stack) || e)); process.exit(1); });
