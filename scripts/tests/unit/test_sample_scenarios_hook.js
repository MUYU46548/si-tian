#!/usr/bin/env node
/**
 * Node 单元测试：示例项目两条剧本都有 hook / description（2026-12-24）
 *   · 卡片墙不再每张都印「（未写钩子文案）」；
 *   · 示例生成器 make_sample_world.py 也写这两项，避免重新生成又变空。
 *
 * 用法：node scripts/tests/unit/test_sample_scenarios_hook.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SAMPLE = path.join(ROOT, 'sample', '示例世界.sitian');
const GENERATOR = path.join(ROOT, 'scripts', 'tests', 'tools', 'make_sample_world.py');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

check('h1 示例项目两条剧本 hook 非空（卡片墙不再印占位）', () => {
  const j = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  const sc = (j.scenarios && j.scenarios.scenarios) || {};
  const names = ['示例时代一', '示例时代二'];
  for (const n of names) {
    const key = `sample_land/${n}`;
    const s = sc[key];
    assert(s, `示例项目缺剧本 ${key}`);
    assert(typeof s.hook === 'string' && s.hook.trim().length > 0, `${key} 的 hook 仍为空`);
    assert(typeof s.description === 'string' && s.description.trim().length > 0, `${key} 的 description 仍为空`);
  }
  return `hook：${sc['sample_land/示例时代一'].hook} / ${sc['sample_land/示例时代二'].hook}`;
});

check('h2 示例生成器也写 hook/description（重新生成不会又变空）', () => {
  const src = fs.readFileSync(GENERATOR, 'utf8').replace(/\r\n/g, '\n');
  for (const n of ['示例时代一', '示例时代二']) {
    assert(src.includes(`name: '${n}'`), `生成器没有 ${n}`);
  }
  assert((src.match(/hook: '十四个势力分据河谷与草原，旧秩序尚未被打破。'/g) || []).length >= 2, 'cells/voronoi 两路第一时代 hook 没都写');
  assert((src.match(/hook: '边地易主、盟约重排，新的强权开始吞并邻邦。'/g) || []).length >= 2, 'cells/voronoi 两路第二时代 hook 没都写');
  assert(src.includes("description: '示例世界的第一段历史。"), '第一时代 description 没写');
  assert(src.includes("description: '示例世界的第二段历史。"), '第二时代 description 没写');
  return '两路生成器都写 hook/description';
});

let bad = 0;
for (const r of results) {
  if (!r.ok) bad++;
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
}
console.log(`\n${results.length - bad}/${results.length} 通过`);
process.exitCode = bad ? 1 : 0;
