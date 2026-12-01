#!/usr/bin/env node
/**
 * Node 单元测试：项目保存的竞态守卫顺序（2026-12-01，cells undo 偶发不落盘）
 *
 * 背景：`saveProjectNow` 里的 `snapshotOf` 是“保存开始时项目引用”的判定依据。
 * 它必须**紧跟 merged 捕获**（第一个 await 之前）—— 旧写法记在 `snapshotStateChunked`
 * 的 await **之后**：若 await 期间 undo / syncFromCanvas 把 `project.value` 换成“已回退”
 * 的新对象，守卫拿到的就是新引用，会误判“保存期间没人改过”，保存完成时把旧 merged
 * 写回内存+磁盘（表象：undo 后内存已回、磁盘还是生成后的值，drill_cells_electron e6 偶发）。
 *
 * 这条用例守顺序（源码闸门）+ 一条负向探针（把顺序换回去必须红）。
 *
 * 用法：node scripts/tests/unit/test_project_save_race.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'projectStore.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

/** 返回 {ok, why}：snapshotOf 必须出现在第一个 `await snapshotStateChunked` 之前 */
function checkOrder(src) {
  const fnAt = src.indexOf('async function saveProjectNow');
  assert(fnAt >= 0, '找不到 saveProjectNow');
  const mergedAt = src.indexOf('const merged =', fnAt);
  const snapshotAt = src.indexOf('const snapshotOf = project.value;', fnAt);
  const awaitAt = src.indexOf('await snapshotStateChunked', fnAt);
  assert(mergedAt > 0, '找不到 `const merged =`');
  assert(snapshotAt > 0, '找不到 `const snapshotOf = project.value;`');
  assert(awaitAt > 0, '找不到 `await snapshotStateChunked`');
  if (!(mergedAt < snapshotAt)) return { ok: false, why: `snapshotOf 在 merged 之前（merged=${mergedAt} snapshot=${snapshotAt}）` };
  if (!(snapshotAt < awaitAt)) return { ok: false, why: `snapshotOf 在第一个 await 之后（snapshot=${snapshotAt} await=${awaitAt}）` };
  return { ok: true, why: 'merged → snapshotOf → await' };
}

const SRC_TEXT = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');

check('p1 顺序：snapshotOf 必须紧跟 merged、在 snapshotStateChunked 之前', () => {
  const r = checkOrder(SRC_TEXT);
  assert(r.ok, r.why);
  return r.why;
});

check('p2 守卫仍然存在：project.value !== snapshotOf 的分支必须在保存成功路径里', () => {
  const fn = SRC_TEXT.slice(SRC_TEXT.indexOf('async function saveProjectNow'));
  assert(fn.includes('project.value !== snapshotOf'), 'superseded 分支不见了（守卫被删）');
  assert(fn.includes('superseded: true'), 'superseded 返回值不见了');
  assert(fn.includes('scheduleAutoSave();'), 'superseded 后没重排保存（会丢后一笔编辑）');
  return 'superseded 分支完整';
});

check('p4 失败重试：瞬时错误（EPERM/占用）必须排重试，且只在 dirty 时', () => {
  const fn = SRC_TEXT.slice(SRC_TEXT.indexOf('async function saveProjectNow'));
  assert(fn.includes('isTransientSaveError'), '没有瞬时错误判据');
  assert(fn.includes('scheduleSaveRetry()'), 'catch 里没有重排保存（失败后磁盘会一直停在旧值）');
  assert(/if\s*\(\s*dirty\.value\s*&&\s*isTransientSaveError/.test(fn), '重试没有 dirty 守卫');
  assert(SRC_TEXT.includes('SAVE_RETRY_MAX'), '没有重试次数上限（会无限重试）');
  assert(SRC_TEXT.includes('clearSaveRetry()'), '成功路径没有清重试计数');
  return '瞬时错误退避重试 + 上限 + 成功清零';
});

check('p3 反向探针：把 snapshotOf 挪回 await 之后，checkOrder 必须报错', () => {
  const line = 'const snapshotOf = project.value;';
  const src = SRC_TEXT;
  const a = src.indexOf(line);
  assert(a > 0, '源里没有 snapshotOf');
  // 把这一行从原位置剪掉，插到 await snapshotStateChunked 之后
  const without = src.slice(0, a) + src.slice(a + line.length);
  const awaitIdx = without.indexOf('await snapshotStateChunked');
  // 🔴 插入点必须在 `await snapshotStateChunked` **这个 token 之后**：
  //    插在它前面的话 `indexOf` 仍会早于 await（第一版探针就是这么空转的）。
  const insertAt = awaitIdx + 'await snapshotStateChunked'.length;
  const moved = without.slice(0, insertAt) + '\n      ' + line + '\n' + without.slice(insertAt);
  const r = checkOrder(moved);
  assert(!r.ok, '挪到 await 之后竟然还能过（闸门是空转的）');
  return r.why;
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
console.log(`\n=== 保存竞态守卫顺序 ${results.length - failed.length}/${results.length} 通过 ===`);
process.exit(failed.length ? 1 : 0);
