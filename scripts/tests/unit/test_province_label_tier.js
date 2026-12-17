#!/usr/bin/env node
/**
 * Node 单元测试：省名档位按“省的屏幕宽度”判（EU4 口径，2026-11-29）
 *
 * 判据（用户拍板）：
 *   ① 省屏幕宽度 ≥ 40px → province；12~40px → polity；< 12px → abbr
 *   ② 地形平均宽度算法：跳过海省、按 terrain 数组引用缓存总面积
 *   ③ 退化输入不崩（null / 0 缩放）
 *
 * 用法：node scripts/tests/unit/test_province_label_tier.js
 */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => results.push({ name, ok: true }))
    .catch((e) => results.push({ name, ok: false, detail: String((e && e.message) || e) }));
}

(async () => {
  const M = await import(pathToFileURL(path.join(ROOT, 'src/renderer/src/utils/polityLabels.js')).href);
  const eq = (a, b, msg) => { if (a !== b) throw new Error(`${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

  await check('省屏幕宽度 → 档位', () => {
    eq(M.polityLabelTierByProvinceWidth(100), 'province', '100px');
    eq(M.polityLabelTierByProvinceWidth(80), 'province', '80px 边界');
    eq(M.polityLabelTierByProvinceWidth(50), 'province', '50px（恢复 40px 档：放大到能看清省界即出省名）');
    eq(M.polityLabelTierByProvinceWidth(40), 'province', '40px 边界');
    eq(M.polityLabelTierByProvinceWidth(39.9), 'polity', '39.9px');
    eq(M.polityLabelTierByProvinceWidth(12), 'polity', '12px 边界');
    eq(M.polityLabelTierByProvinceWidth(11.9), 'abbr', '11.9px');
    eq(M.polityLabelTierByProvinceWidth(0), 'polity', '0 退化');
    eq(M.polityLabelTierByProvinceWidth(NaN), 'polity', 'NaN 退化');
  });

  await check('地形平均宽度 → 档位（跳海省 / 缓存）', () => {
    const sq = (x) => ({ kind: 'land', points: [[x, 0], [x + 10, 0], [x + 10, 10], [x, 10]] });
    const sea = { kind: 'sea', points: [[0, 0], [100, 0], [100, 100], [0, 100]] };
    const terrain = [sq(0), sq(20), sea];
    // 两省各 100 面积 → 平均 100 → 宽 10；40px 档：缩放 ≥4 → province
    eq(M.provinceLabelTierFor(terrain, 8), 'province', '80px');
    eq(M.provinceLabelTierFor(terrain, 5), 'province', '50px');
    eq(M.provinceLabelTierFor(terrain, 4), 'province', '40px 边界');
    eq(M.provinceLabelTierFor(terrain, 2), 'polity', '20px');
    eq(M.provinceLabelTierFor(terrain, 1), 'abbr', '10px');
    // 缓存命中（同数组、换缩放）
    eq(M.provinceLabelTierFor(terrain, 3.9), 'polity', '39px（缓存后）');
    // 退化
    eq(M.provinceLabelTierFor(null, 5), 'polity', 'null 地形');
    eq(M.provinceLabelTierFor([], 5), 'polity', '空地形');
  });

  await check('地形面积缓存跟随数组引用失效', () => {
    const sq = (x, size) => ({ kind: 'land', points: [[x, 0], [x + size, 0], [x + size, size], [x, size]] });
    const a = [sq(0, 10)];
    const b = [sq(0, 80)];   // 80×80 → 宽 80；缩放 1 → 80px
    eq(M.provinceLabelTierFor(a, 5), 'province', 'a 50px');
    eq(M.provinceLabelTierFor(b, 1), 'province', 'b 80px');
    eq(M.provinceLabelTierFor(a, 1), 'abbr', 'a 10px（不能被 b 污染）');
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '  OK' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) process.exit(1);
})().catch((e) => { console.error('用例异常：', e); process.exit(1); });
