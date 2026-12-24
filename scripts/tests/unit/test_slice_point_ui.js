#!/usr/bin/env node
/**
 * Node 单元测试：切片点书签的 UI 管理入口（2026-12-24）
 *   · ScenarioTimeline：书签菜单（改名/改日期/删除）+ edit-slice-point 事件；
 *   · timeline.js：onEditSlicePoint 只调 store 既有四个写口，日期用 parseDateText；
 *   · ScenarioMap：把 edit-slice-point 接上；
 *   · store：四个写口都在（增/改名/改日期/删 + 一条 undo 由 test_82 真机覆盖）。
 *
 * 用法：node scripts/tests/unit/test_slice_point_ui.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TIMELINE = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioTimeline.vue');
const ACTIONS = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'interaction', 'timeline.js');
const MAP = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue');
const STORE = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }
function read(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }

const timeline = read(TIMELINE);
const actions = read(ACTIONS);
const map = read(MAP);
const store = read(STORE);

check('u1 时间轴书签可点/右键打开菜单，菜单三项齐全', () => {
  assert(timeline.includes('@click.stop="openBookmarkMenu($event, sp)"'), '书签没有点击菜单');
  assert(timeline.includes('@contextmenu.prevent.stop="openBookmarkMenu($event, sp)"'), '书签没有右键菜单');
  assert(timeline.includes('@pointerdown.stop'), '书签按下没挡住轨道拖动（点书签会跳年份）');
  assert(timeline.includes('data-testid="tl-bookmark-menu"'), '缺少菜单根 testid');
  for (const id of ['tl-bookmark-rename', 'tl-bookmark-date', 'tl-bookmark-delete']) {
    assert(timeline.includes(`data-testid="${id}"`), `缺少菜单项 ${id}`);
  }
  assert(timeline.includes("'edit-slice-point'"), '没有 edit-slice-point 事件');
  return '菜单 + 三项 + 事件';
});

check('u2 菜单操作只派发事件，不在组件里直接改 store', () => {
  const start = timeline.indexOf('function bookmarkAction(');
  assert(start >= 0, '缺少 bookmarkAction');
  const end = timeline.indexOf('\n}', start);
  const body = timeline.slice(start, end < 0 ? timeline.length : end);
  assert(body.includes("emit('edit-slice-point'"), 'bookmarkAction 没有派发 edit-slice-point');
  assert(!body.includes('store.'), '组件里不该直接改 store');
  return 'bookmarkAction → emit';
});

check('u3 timeline.js 三个动作分别调 rename/update/remove 三个 store 写口', () => {
  const start = actions.indexOf('async function onEditSlicePoint');
  assert(start >= 0, '缺少 onEditSlicePoint');
  const end = actions.indexOf('\n}\n', start);
  const body = actions.slice(start, end < 0 ? actions.length : end);
  for (const fn of ['store.renameSlicePoint(', 'store.updateSlicePoint(', 'store.removeSlicePoint(']) {
    assert(body.includes(fn), `onEditSlicePoint 没调 ${fn}`);
  }
  assert(body.includes('parseDateText('), '改日期没有用 parseDateText（会接受脏日期）');
  assert(body.includes("action === 'rename'") && body.includes("action === 'date'") && body.includes("action === 'delete'"), '三个 action 分支不全');
  assert(actions.includes('onEditSlicePoint,'), 'timeline.js 没导出 onEditSlicePoint');
  return 'rename / update / remove + parseDateText';
});

check('u4 ScenarioMap 接上 edit-slice-point；store 四个写口都在', () => {
  assert(map.includes('@edit-slice-point="onEditSlicePoint"'), 'ScenarioMap 模板没接 edit-slice-point');
  assert(map.includes('onEditSlicePoint,'), 'ScenarioMap 没从 createTimelineActions 解构 onEditSlicePoint');
  for (const fn of ['function addSlicePoint', 'function renameSlicePoint', 'function updateSlicePoint', 'function removeSlicePoint']) {
    assert(store.includes(fn), `store 缺 ${fn}`);
  }
  assert(store.includes('commitSlicePoints'), 'store 缺统一 commitSlicePoints（一条 undo）');
  return '模板接线 + 四个写口';
});

check('u5 菜单可达性：按钮 ≥28px 高、书签命中区放大到 ≥28px', () => {
  assert(timeline.includes('min-height: 28px'), '菜单按钮没有 ≥28px 高');
  assert(timeline.includes('inset: -11px'), '书签命中区没有放大（7px 菱形点不中）');
  assert(timeline.includes('min-width: 170px'), '菜单太窄');
  return '28px / 29px 命中区';
});

let bad = 0;
for (const r of results) {
  if (!r.ok) bad++;
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
}
console.log(`\n${results.length - bad}/${results.length} 通过`);
process.exitCode = bad ? 1 : 0;
