#!/usr/bin/env node
/**
 * test_label_engine.js — 标签排布引擎（utils/labelEngine.js）
 *
 * 守五件事：
 *   e1. fit-before-drop：大字号放不下 → 缩字号放下，而不是直接丢；
 *   e2. 优先级：两个重叠 spec，高优先级先落、低的被丢；
 *   e3. 候选落点：第一个落点被障碍挡住 → 用第二个落点；
 *   e4. 已落标签之间不互相压（引擎自己保证）；
 *   e5. 空文字 / 无 measure 退化不抛。
 *
 * 用法：node scripts/tests/unit/test_label_engine.js
 */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, detail: String((e && e.message) || e) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const measure = (text, fs) => ({ w: String(text).length * fs * 0.6, h: fs });

(async () => {
  const M = await import(pathToFileURL(path.join(ROOT, 'src/renderer/src/utils/labelEngine.js')).href);

  await check('e1 fit-before-drop：缩字号放下', () => {
    const out = M.layoutLabelSpecs([{ id: 'a', text: '长长长', fontRange: [10, 40], x: 0, y: 0 }], {
      measure, viewport: { x0: -20, y0: -20, x1: 20, y1: 20 },
    });
    assert(out.length === 1, '应当放下，实际丢了');
    assert(out[0].fontSize < 40, '应当缩过字号');
  });

  await check('e2 优先级：高的先落、低的被丢', () => {
    const out = M.layoutLabelSpecs([
      { id: 'low', text: '低', priority: 1, fontRange: [20, 20], x: 0, y: 0 },
      { id: 'high', text: '高', priority: 9, fontRange: [20, 20], x: 0, y: 0 },
    ], { measure });
    assert(out.length === 1, '只该落一个');
    assert(out[0].id === 'high', '应当是高优先级');
  });

  await check('e3 候选落点：第一个被挡用第二个', () => {
    const out = M.layoutLabelSpecs([{
      id: 'a', text: '字', fontRange: [20, 20],
      anchors: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
    }], { measure, collide: (r) => r.x0 < 10 && r.x1 > -10 && r.y0 < 10 && r.y1 > -10 });
    assert(out.length === 1, '应当用第二个落点放下');
    assert(out[0].x === 200, '落点应为第二个');
  });

  await check('e4 已落标签不互相压', () => {
    const out = M.layoutLabelSpecs([
      { id: 'a', text: '甲', priority: 9, fontRange: [20, 20], x: 0, y: 0 },
      { id: 'b', text: '乙', priority: 8, fontRange: [20, 20], x: 0, y: 0 },
    ], { measure });
    assert(out.length === 1, '重叠的第二个应当被丢');
  });

  await check('e5 退化：空文字 / 无 measure', () => {
    assert(M.layoutLabelSpecs([{ id: 'a', text: '' }], { measure }).length === 0, '空文字应跳过');
    assert(M.layoutLabelSpecs([{ id: 'a', text: '字' }], {}).length === 0, '无 measure 应返回空');
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '  OK' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) process.exit(1);
})().catch((e) => { console.error('用例异常：', e); process.exit(1); });
