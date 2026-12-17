'use strict';
// 2026-12-17：provincePathForCached 缓存口径（模块级缓存复用 + 数据引用失效 + 直线/平滑开关分槽）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PROV = path.resolve(__dirname, '..', '..', '..', 'src', 'renderer', 'src', 'scenario', 'provincePathCache.js');

(async () => {
  const src = fs.readFileSync(PROV, 'utf8');
  const { provincePathForCached } = await import('data:text/javascript;base64,'
    + Buffer.from(src, 'utf8').toString('base64'));

  let rebuilds = 0;
  const build = (prov, straight) => ({ prov, straight, n: ++rebuilds });
  const prov = { points: [[0, 0], [1, 0], [0, 1]], extraRings: null, rings: null };

  const a = provincePathForCached(prov, false, build);
  const b = provincePathForCached(prov, false, build);
  assert.strictEqual(a, b, '同省同数据二次调用应命中同一 Path2D');
  assert.strictEqual(rebuilds, 1, '同数据只建一次');

  const straight = provincePathForCached(prov, true, build);
  assert.notStrictEqual(straight, a, '直线槽与曲线槽分开');
  assert.strictEqual(rebuilds, 2, '直线槽需建一次');

  prov.points = [[0, 0], [2, 0], [0, 2]];
  const c = provincePathForCached(prov, false, build);
  assert.notStrictEqual(c, a, 'points 换引用必须失效');
  assert.strictEqual(rebuilds, 3, '数据改动后重建一次');

  globalThis.window = { __RING_NO_SMOOTH__: true };
  const d = provincePathForCached(prov, false, build);
  assert.notStrictEqual(d, c, 'RING_NO_SMOOTH 开关进键');
  assert.strictEqual(rebuilds, 4, '对照开关切换后重建一次');
  delete globalThis.window;

  console.log('=== provincePathCache 4/4 通过 ===');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
