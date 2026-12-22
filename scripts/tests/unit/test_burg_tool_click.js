#!/usr/bin/env node
/**
 * Node 单元测试：聚落工具（U）是“一次点击放一个”，不是 mousemove 连续落（2026-12-21）
 *
 * 背景（真机探针，scene-straight-s2.sitian）：
 *   setTool('burg') 后连发 4 个 mousemove（未点击）→ baseMap.burgs 0 → 4，落了
 *   “新城市 1..4”。根因：`placeSmartBurg` 被放在 `move.js#onMouseMove` 的 burg 分支里，
 *   而 `onCanvasClick` 没有 burg 分支。用户选“聚落”拖动/移动鼠标就会满地图长城镇。
 *
 * 判据（源码闸门，防以后拆文件再搬回去）：
 *   b1 move.js 不再有 tool==='burg' 的落点 / 不再解构 placeSmartBurg
 *   b2 canvasClick.js 在 click 层有 burg 分支且调用 placeSmartBurg(world)
 *   b3 该分支在剧本数据闸门（needsScenario：涂归属/地名/标记缺剧本才挡）之前（聚落是底图内容，不要求先选剧本）
 *   b4 ScenarioMap 把 placeSmartBurg 传进了 createCanvasClickHandlers 的 ctx
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }

const MOVE = 'src/renderer/src/scenario/interaction/move.js';
const CLICK = 'src/renderer/src/scenario/interaction/canvasClick.js';
const MAP = 'src/renderer/src/components/ScenarioMap.vue';

check('b1 move.js：mousemove 不再落聚落（无 burg 分支、不解构 placeSmartBurg）', () => {
  const src = read(MOVE);
  assert(!/tool\.value === 'burg'/.test(src), 'move.js 仍有 tool.value === \'burg\' 的 mousemove 分支');
  assert(!/placeSmartBurg\s*\(/.test(src), 'move.js 仍调用 placeSmartBurg（会在 mousemove 里落）');
  assert(!/^\s*placeSmartBurg,\s*$/m.test(src), 'move.js 仍解构 placeSmartBurg（说明还接着 mousemove 路径）');
  return 'move.js 无 burg 落点';
});

check('b2 canvasClick.js：有 burg 点击分支并调用 placeSmartBurg(world)', () => {
  const src = read(CLICK);
  assert(/^\s*placeSmartBurg,\s*$/m.test(src), 'canvasClick.js 的 ctx 没解构 placeSmartBurg');
  assert(/if \(tool\.value === 'burg'\) \{/.test(src), 'canvasClick.js 没有 tool.value === \'burg\' 分支');
  assert(/if \(tool\.value === 'burg'\) \{[\s\S]{0,300}placeSmartBurg\(world\);/.test(src),
    'burg 分支没有调用 placeSmartBurg(world)（落点必须用点击的世界坐标）');
  return 'click 分支 → placeSmartBurg(world)';
});

check('b3 burg 分支在剧本闸门之前（不要求先选剧本）', () => {
  const src = read(CLICK);
  const burgAt = src.indexOf("if (tool.value === 'burg') {");
  // 2026-12-22：旧单闸门 `viewMode !== 'scenario' || !selectedScenario` 改成按工具需要的
  // `needsScenario` 闸门（底图内容工具不再被挡）；判据改成 burg 分支在它两条之前。
  const needsAt = src.indexOf('const needsScenario = ');
  const gateAt = src.indexOf('\n  if (needsScenario && !selectedScenario.value) {');
  assert(burgAt >= 0 && needsAt > burgAt && gateAt > burgAt,
    `burg 分支 (${burgAt}) 不在剧本数据闸门 (needsScenario@${needsAt}, gate@${gateAt}) 之前`);
  return `burg@${burgAt} < needsScenario@${needsAt} < gate@${gateAt}`;
});

check('b4 ScenarioMap：placeSmartBurg 传进 createCanvasClickHandlers ctx', () => {
  const src = read(MAP);
  const i = src.indexOf('createCanvasClickHandlers({');
  assert(i >= 0, '找不到 createCanvasClickHandlers({ 调用');
  const tail = src.slice(i, i + 6000);
  const call = tail.slice(0, tail.indexOf('});') + 1);
  assert(/^\s*placeSmartBurg,\s*$/m.test(call), 'ScenarioMap 没把 placeSmartBurg 传进 canvasClick ctx');
  assert(/^\s*placeSmartBurg,\s*$/m.test(src.slice(src.indexOf('return {'), src.length)) || /placeSmartBurg/.test(src),
    'ScenarioMap 没暴露 placeSmartBurg');
  return 'ctx 透传 placeSmartBurg';
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
console.log(`\n=== 聚落点击落点 ${results.length - failed.length}/${results.length} 通过 ===`);
process.exit(failed.length ? 1 : 0);
