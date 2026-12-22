#!/usr/bin/env node
/**
 * Node 单元测试：地名（剧本标注）改名入口（2026-12-22）
 *
 * 为什么单独守：地名与标记在同一张“标注与标记”列表里，但只有标记有改名面板；
 * 本轮补地名改名时，真正容易烂的是——
 *   · 写口不是白名单（一个 patch 顺手改了 x/y/color）；
 *   · 空串 / 非字符串被当成新名字写入（地名被清空或变成对象）；
 *   · undo 不还原、或没有排落盘（撤了但重开又回来）；
 *   · 对话框输入框只绑在显示上、没有把事件接到父层/交互层；
 *   · ScenarioMap.vue 物理行超过 5,762 棘轮。
 * 本测试是源码闸门（行为由真机探针 probeF 覆盖，不在这里起浏览器）。
 *
 * 用法：node scripts/tests/unit/test_scenario_label_rename.js
 * 退出码：0 = 全通过。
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

const STORE = 'src/renderer/src/store/geodataModules/scenarioEditing.js';
const MARKERS = 'src/renderer/src/scenario/interaction/markers.js';
const DIALOG = 'src/renderer/src/scenario/panels/ScenarioManagerDialog.vue';
const MAP = 'src/renderer/src/components/ScenarioMap.vue';

check('a1 写口存在且导出：updateScenarioLabel', () => {
  const s = read(STORE);
  assert(s.includes('function updateScenarioLabel('), '找不到 updateScenarioLabel');
  assert(/addScenarioLabel,\s*updateScenarioLabel,\s*removeScenarioLabel/.test(s), 'store 返回对象里没有导出 updateScenarioLabel');
  return 'function + export';
});

check('a2 写口只认 text：非字符串拒绝、空串拒绝、trim 非空；不碰其他字段', () => {
  const s = read(STORE);
  const at = s.indexOf('function updateScenarioLabel(');
  assert(at >= 0, '找不到 updateScenarioLabel');
  const end = s.indexOf('function removeScenarioLabel(', at);
  assert(end > at, '找不到 removeScenarioLabel 作为切片终点');
  const body = s.slice(at, end);
  assert(body.includes("typeof patch.text !== 'string'"), '缺少非字符串拒绝');
  assert(body.includes('patch.text.trim()'), '缺少 trim');
  assert(body.includes("empty-text"), '缺少空串拒绝');
  assert(body.includes("type: 'update-label'"), '缺少 undo 类型 update-label');
  assert(body.includes('scheduleAutoSaveScenarios()'), '缺少 undo/redo 落盘调度');
  assert(body.includes('arr[pos] = val'), '缺少原位替换（顺序=绘制叠层）');
  for (const k of ['next.x', 'next.y', 'next.color', 'next.size', 'next.id']) {
    assert(!body.includes(k), `写口不应改 ${k}（只认 text）`);
  }
  return '白名单 + 原位 undo/redo';
});

check('a3 对话框：地名行是可编辑输入框，事件改名 renameAnnotation 并带 readOnly 保护', () => {
  const s = read(DIALOG);
  assert(s.includes("row.kind === 'label'"), '没有按 label 分支渲染输入框');
  assert(s.includes("@change=\"$emit('renameAnnotation', row, $event)\""), '输入框没把 renameAnnotation 发出去');
  assert(s.includes("'renameAnnotation'"), 'emits 列表未声明 renameAnnotation');
  assert(s.includes("'anno-label-'"), '缺少 anno-label 测试 id');
  assert(s.includes(':disabled="readOnly"'), 'readOnly 时输入框没禁用');
  return '输入框 + emit + 只读禁用';
});

check('a4 交互层：onAnnotationRename 调唯一写口 updateScenarioLabel；空/失败恢复原值并回执', () => {
  const s = read(MARKERS);
  const at = s.indexOf('function onAnnotationRename(');
  assert(at >= 0, '找不到 onAnnotationRename');
  const end = s.indexOf('return {', at);
  const body = s.slice(at, end > at ? end : at + 1800);
  assert(body.includes('store.updateScenarioLabel(sc.id, row.ref, { text: nextText })'), '没有调用 updateScenarioLabel');
  assert(body.includes('if (!nextText)'), '缺少空串分支');
  assert(body.includes("el.value = row.text || ''"), '空/失败时没有恢复输入框原值');
  assert(body.includes("res.ok === false"), '缺少写口失败分支');
  assert(body.includes('可 Ctrl+Z 撤回'), '改名成功缺回执');
  assert(/onAnnotationRename,/.test(s.slice(s.lastIndexOf('return {'))), 'createMarkerActions 没有返回 onAnnotationRename');
  return '写口唯一 + 失败回执';
});

check('a5 ScenarioMap：模板绑定 renameAnnotation 事件到 dialog，解构拿到处理函数，行数 ≤5762', () => {
  const s = read(MAP);
  assert(s.includes('@rename-annotation="onAnnotationRename"'), '模板没绑 @rename-annotation');
  assert(s.includes('onAnnotationRename,'), 'setup 没从 createMarkerActions 解构 onAnnotationRename');
  const lines = s.split('\n').length - (s.endsWith('\n') ? 1 : 0);
  assert(lines <= 5762, `ScenarioMap.vue 行数 ${lines} > 5762`);
  return `行数 ${lines} ≤ 5762`;
});

check('a6 反例探针：本测试必须能抓出“把标记行也变输入框”的回归', () => {
  const s = read(DIALOG);
  assert(s.includes('<span v-else class="anno-text">{{ row.text }}</span>'), '标记行应保持静态文本（只有 label 行是输入框）');
  return 'marker 行仍是 span';
});

let failed = 0;
for (const r of results) {
  if (r.ok) console.log(`✓ ${r.name}  —— ${r.detail}`);
  else { failed++; console.log(`✗ ${r.name}  —— ${r.detail}`); }
}
console.log(`\n=== 地名改名入口 ${results.length - failed}/${results.length} 通过 ===`);
process.exit(failed ? 1 : 0);
