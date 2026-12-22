#!/usr/bin/env node
/**
 * Node 单元测试：底图编辑视图（viewMode='base'）下道路/地名/标记不再被剧本着色闸门挡死（2026-12-22）
 *
 * 真机复现：build/round-1222-edit/probeG.log（改前 road 0→0 / label 0→0 / marker 0→0，全部无提示；
 * 改后 build/round-1222-edit/probeG-after.log：road 0→1 + 回执、label 0→1、marker 0→1）。
 * 真机无剧本提示与涂归属 base 只有回执：build/round-1222-edit/probeH.log。
 * 本测试是源码闸门（行为由上述真机探针覆盖）。
 *
 * 用法：node scripts/tests/unit/test_canvas_click_base_tools.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
}
/** 只留代码行（注释里引用旧闸门不算）：避免“注释里写着”被当成真代码。 */
function codeOnly(s) {
  return s.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
}
function hasOldGate(s) {
  return codeOnly(s).includes("if (viewMode.value !== 'scenario' || !selectedScenario.value) return;");
}

const SRC = 'src/renderer/src/scenario/interaction/canvasClick.js';

check('a1 旧闸门已移除：不再是 viewMode 不是 scenario 或没剧本就整段 return', () => {
  const s = read(SRC);
  assert(!hasOldGate(s), '旧闸门还在（代码行，不是注释）');
  return '旧闸门已移除';
});

check('a2 needsScenario 只锁需要剧本数据的三件（paint/label/marker），缺剧本都有回执', () => {
  const s = read(SRC);
  assert(s.includes("const needsScenario = tool.value === 'paint' || tool.value === 'label' || tool.value === 'marker';"), 'needsScenario 不在/名单不对');
  assert(s.includes('if (needsScenario && !selectedScenario.value)'), '缺剧本守卫不在');
  assert(s.includes('涂归属需要先在左栏选一个历史剧本（或新建一个）'), '缺涂归属缺剧本回执');
  assert(s.includes('属于历史剧本 —— 先在左栏选一个剧本（或新建一个）'), '缺地名/标记缺剧本回执');
  return 'paint/label/marker + 回执';
});

check('a3 道路与地貌不再要求剧本/着色模式，分支仍在', () => {
  const s = read(SRC);
  const atNeed = s.indexOf('const needsScenario');
  const atRoad = s.indexOf("tool.value === 'road'");
  const atRelief = s.indexOf("tool.value === 'relief'");
  assert(atNeed >= 0 && atRoad > atNeed && atRelief > atNeed, 'road/relief 分支不在 needsScenario 之后');
  // 在 road/relief 分支之前，不应再有其它“return 掉”的无条件 viewMode 闸门挡住它们（paint 的带 tool 条件守卫除外）
  const between = s.slice(atNeed, Math.min(atRoad, atRelief));
  const hardGate = /if\s*\(\s*viewMode\.value\s*!==\s*'scenario'\s*\)\s*return;/.test(between);
  assert(!hardGate, 'needsScenario 之后仍有裸 viewMode 闸门把道路/地貌挡掉');
  return 'road/relief 不受着色模式限制';
});

check('a4 marker 分支不再以 viewMode 为条件，且不再用原生 alert；涂归属在 base 视图只回执', () => {
  const s = read(SRC);
  assert(!s.includes("if (viewMode.value === 'scenario' && selectedScenario.value) {"), 'marker 分支仍在判断 viewMode');
  assert(s.includes("alert('请先在剧本模式下使用标记工具')") === false, 'marker 仍用原生 alert');
  assert(s.includes("tool.value === 'paint' && viewMode.value !== 'scenario'"), '缺少涂归属 base 视图守卫');
  assert(s.includes('涂归属在“剧本”视图才有颜色可看'), '缺少涂归属 base 视图回执');
  return 'marker 回执 + paint base 回执';
});

check('a5 负向探针：把旧闸门拼回去，a1 判据必须失败（证明这条不是永远绿）', () => {
  const s = read(SRC);
  const fakeOld = s.replace('const needsScenario =', "if (viewMode.value !== 'scenario' || !selectedScenario.value) return;\n  const needsScenario =");
  assert(hasOldGate(fakeOld), '探针构造失败：旧闸门重放后 hasOldGate 应为 true');
  return '旧闸门重放 → a1 会红';
});

let failed = 0;
for (const r of results) {
  if (r.ok) console.log(`✓ ${r.name}  —— ${r.detail}`);
  else { failed++; console.log(`✗ ${r.name}  —— ${r.detail}`); }
}
console.log(`\n=== 底图编辑 base 工具闸门 ${results.length - failed}/${results.length} 通过 ===`);
process.exit(failed ? 1 : 0);
