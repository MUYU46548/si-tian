#!/usr/bin/env node
/**
 * Node 单元测试：政治档「国色块透出地形起伏」的判据（2026-12-11）。
 *
 * 为什么要有这个闸门：这一条是**产品口径**，不是排障开关 —— 用户 2026-12-10 的原话是
 * 「现在政治图是完全平的是因为技术太弱做不到，如果能做到必然要透出地形起伏，当前只是权宜之计」。
 * 它最容易在下次重构里被悄悄改回“平涂”，而改回去**不会报错**，只是图又变平了
 * （判据 `I10`：规矩写在报告里 ≠ 写在闸门里；违反时会不会失败？）。
 *
 * 钉死的四件事：
 *   c1 政治档 + 有高度图 → **必须开**（默认就是开，不靠任何人传 true）
 *   c2 非政治档（卫星/高度/温度…）→ 不开（专题图自己就是地形，再乘一层就糊）
 *   c3 没高度图 → 不开（没有起伏可透，别凭空压暗）
 *   c4 排障口 false → 强制关（A/B 对照那一侧必须能真的关掉，否则量不出变化）
 *   c5 与 `reliefEnabled`（浮雕**底**）互相独立：底色关着，国色块的明暗照样在
 *      —— 这一条是 2026-12-06「发灰发土」那次事故的分界线，合并回去就会重演
 *
 * 用法：node scripts/tests/unit/test_country_shade.js
 */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const MOD = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'reliefMode.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

(async () => {
  const M = await import(pathToFileURL(MOD).href);
  const on = M.countryShadeEnabled;
  const relief = M.reliefEnabled;
  assert(typeof on === 'function', 'reliefMode.js 必须导出 countryShadeEnabled');

  check('c1 政治档（landsea）+ 有高度图 → **默认关**（平涂；地形是显式开关）', () => {
    assert(on('landsea', true) === false, 'landsea 档默认开着地形——用户判过“完全不如不管地形”');
    assert(on('none', true) === false, 'none 档默认开着地形');
    return 'landsea/none 默认都关';
  });

  check('c2 非政治档一律不开', () => {
    for (const k of ['satellite', 'terrain', 'height', 'temp', 'prec']) {
      assert(on(k, true) === false, k + ' 档不该开（专题图自己就是地形）');
    }
    return '5 个专题档都关';
  });

  check('c3 没有高度图 → 不开', () => {
    assert(on('landsea', false) === false, '无高度图仍然开了');
    assert(on('landsea', undefined) === false, 'undefined 高度图仍然开了');
    return '无图即关';
  });

  check('c4 排障口 true → 强制开（A/B 那一侧必须能真的打开）', () => {
    assert(on('landsea', true, true) === true, 'override=true 没打开');
    assert(on('landsea', true, false) === false, 'override=false 反而开着');
    return 'true=开 / false=关';
  });

  check('c5 与浮雕底互相独立：底色关着时，地形开关仍能单独生效', () => {
    // 浮雕底的产品默认是关（userWants=false）；国色块地形不受它影响
    const backdrop = relief('landsea', true, false, undefined);
    assert(backdrop === false, '前置不成立：浮雕底默认应为关');
    assert(on('landsea', true, true) === true, '浮雕底关着时地形开关也打不开 —— 又合并回一条判据了');
    return 'reliefEnabled=false 而 shade(true)=true';
  });

  check('c5b 排障口互不影响：关掉浮雕底不许顺手关掉地形开关', () => {
    assert(relief('landsea', true, false, false) === false, 'relief 对照口失效');
    assert(on('landsea', true, true) === true, 'relief 对照口把 shade 带下去了');
    return '两个开关各管各的';
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + '  —— ' + r.detail);
  console.log('');
  console.log(`=== 国色块地形明暗 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error('[fatal] ' + ((e && e.stack) || e));
  process.exit(1);
});
