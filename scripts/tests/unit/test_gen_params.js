#!/usr/bin/env node
/**
 * Node 单元测试：生成器参数**真的可调**（2026-12-11）。
 *
 * 用户原话：「生成器本来就主要是给用户自己调参数，像《我的世界》创存档那样随便玩的，
 * 你居然写死，那生成器里写死的东西不知道还有多少，这是极其严重的失误。」
 *
 * 所以这个闸门不看“代码里有没有常数”，只看**改参数产物会不会变**：
 * 参数写进 DEFAULTS 却没接进生成器 = 用户调了没反应 = 红。
 *
 * 钉死五件事：
 *   c1 `genParam` 把 0 当有效值（`Number(v) || d` 那种写法会把 0 当空 —— 真踩过）
 *   c2 山脊幅度：0 → 40，坡度变大（且 0 时不长山）
 *   c3 高度曲线：0.6 → 2.6，平均海拔变（低地更平 / 山地更陡）
 *   c4 陆地占比：0.2 → 0.6，实际陆地格数跟着变
 *   c5 海岸细节权重：0 → 5，陆地轮廓改变（同一个 seed 下陆地集合不同）
 *
 * 用法：node scripts/tests/unit/test_gen_params.js
 */
'use strict';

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
  return { next() { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}

(async () => {
  const D = await import(pathToFileURL(path.join(GEN, 'genDefaults.js')).href);
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);

  const W = 9000, H = 6000, SPACING = 240;      // 小图，几万格以内，跑得快
  const build = (extra) => {
    const cells = C.buildCells({ width: W, height: H, spacing: SPACING, jitter: 0.9, rng: makeRng(7) });
    const terrain = T.buildTerrain(cells, { seed: 7, landRatio: 0.4, ...extra });
    return { cells, terrain };
  };
  const landCount = (t) => t.stats.landCells;
  const slopeMean = (t) => {
    let s = 0, n = 0;
    for (let i = 0; i < t.slope.length; i++) if (t.land[i] === 1) { s += t.slope[i]; n++; }
    return n ? s / n : 0;
  };
  const meanHeight = (t) => {
    let s = 0, n = 0;
    for (let i = 0; i < t.h.length; i++) if (t.land[i] === 1) { s += t.h[i]; n++; }
    return n ? s / n : 0;
  };
  const landSignature = (t) => {
    let sig = 0;
    for (let i = 0; i < t.land.length; i++) sig = (sig * 31 + t.land[i]) >>> 0;
    return sig;
  };

  check('c1 genParam 把 0 当有效值（0 不是“空”）', () => {
    assert(D.genParam({ ridgeAmp: 0 }, 'ridgeAmp') === 0, 'ridgeAmp:0 被当成空、回落成了默认值');
    assert(D.genParam({}, 'ridgeAmp') === D.CELLS_GEN_DEFAULTS.ridgeAmp, '缺省没回落默认值');
    assert(D.genParam({ ridgeAmp: 12 }, 'ridgeAmp') === 12, '显式值没生效');
    return '0 / 缺省 / 显式 三条都对';
  });

  check('c2 山脊幅度可调：0 → 40 坡度变大', () => {
    const a = slopeMean(build({ ridgeAmp: 0 }).terrain);
    const b = slopeMean(build({ ridgeAmp: 40 }).terrain);
    assert(b > a * 1.15, `坡度没跟着变：${a.toFixed(4)} → ${b.toFixed(4)}（要 +15% 以上）`);
    return `${a.toFixed(4)} → ${b.toFixed(4)}`;
  });

  check('c3 高度曲线可调：0.6 → 2.6 平均海拔变低（低地更平）', () => {
    const a = meanHeight(build({ heightCurve: 0.6 }).terrain);
    const b = meanHeight(build({ heightCurve: 2.6 }).terrain);
    assert(Math.abs(a - b) > 3, `平均海拔几乎没动：${a.toFixed(1)} vs ${b.toFixed(1)}`);
    return `${a.toFixed(1)} → ${b.toFixed(1)}`;
  });

  check('c4 陆地占比可调：0.2 → 0.6 陆地格数跟着变', () => {
    const a = landCount(build({ landRatio: 0.2 }).terrain);
    const b = landCount(build({ landRatio: 0.6 }).terrain);
    assert(b > a * 1.8, `陆地格数没跟着变：${a} → ${b}`);
    return `${a} → ${b} 格`;
  });

  check('c5 海岸细节可调：detailAmp 0 → 5 陆地轮廓改变（同 seed）', () => {
    const a = landSignature(build({ detailAmp: 0 }).terrain);
    const b = landSignature(build({ detailAmp: 5 }).terrain);
    assert(a !== b, 'detailAmp 改了但陆地轮廓一模一样 —— 参数没接进 score');
    return `签名 ${a} ≠ ${b}`;
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + '  —— ' + r.detail);
  console.log('');
  console.log(`=== 生成器参数可调 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error('[fatal] ' + ((e && e.stack) || e));
  process.exit(1);
});
