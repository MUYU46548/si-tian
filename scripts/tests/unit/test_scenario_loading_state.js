#!/usr/bin/env node
/**
 * Node 单元测试：首进剧本的“载入中 ≠ 没有底图”（2026-12-19，用户反馈）
 *
 * 事实：点卡片进编辑器后，ScenarioMap 要等字体（≤300ms）+ getCurrentBaseMapKey IPC +
 * 首帧冷渲染（实测 ~1.5–3.2s）才把 baseMapKey 落定；这期间模板因 `!baseMap` 显示
 * “这个项目里还没有底图”+“导入 .map / 新建空底图”按钮，用户以为是没建底图（实测打包版
 * DOM 采样 build/backup-1219-keepalive/dom-probe.out：emptyHint=true 约 1.9s，无任何加载态）。
 * 本用例钉死修复后的形状：
 *   l1 ScenarioMap 模板：先 `!baseMap && baseMapResolving` 显示载入提示（data-testid=scenario-loading-hint），
 *     真正的空态必须是 `v-else-if="!baseMap"`；载入提示不许带新建底图按钮。
 *   l2 baseMapResolving 初始 true，首帧画完（fitToView/render 之后）置 false；!cvs 早退也置 false。
 *   l3 CSS：载入提示有转圈动画（.scenario-loading-hint .eh-title::before + @keyframes）。
 *   l4 App.vue：enterScenarioMode 同步切 scenarioMode + scenarioEntering=true 再 await loadScenarios，
 *     进入期间 scenarioEditorVisible 必须为 false；loading 元素 data-testid="scenario-loading" 带文字。
 *  负向探针：去掉 loading 判断 / 去掉 v-else-if / 去掉 engine entering 门 → 必须各自报红。
 * 用法：node scripts/tests/unit/test_scenario_loading_state.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const R = path.join(ROOT, 'src', 'renderer', 'src');
const SFC = path.join(R, 'components', 'ScenarioMap.vue');
const CSS = path.join(R, 'components', 'scenario-map.css');
const APP = path.join(R, 'App.vue');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function readText(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }

const SRC = readText(SFC);
const CSS_SRC = readText(CSS);
const APP_SRC = readText(APP);

function checkMapTemplate(src) {
  const iLoad = src.indexOf('data-testid="scenario-loading-hint"');
  const iEmpty = src.indexOf('data-testid="scenario-empty-hint"');
  assert(iLoad > 0, 'ScenarioMap 模板缺 data-testid="scenario-loading-hint"（载入提示）');
  assert(iEmpty > 0, 'ScenarioMap 模板缺 data-testid="scenario-empty-hint"（真无底图空态）');
  assert(iLoad < iEmpty, '载入提示必须在“还没有底图”空态之前/之上（v-if → v-else-if）');
  const loadTag = src.slice(src.lastIndexOf('<div', iLoad), iLoad);
  assert(loadTag.includes('!baseMap && baseMapResolving'),
    '载入提示的 v-if 必须是 `!baseMap && baseMapResolving`（解析中才显示）');
  assert(loadTag.includes('scenario-loading-hint'), '载入提示要带 scenario-loading-hint 类（转圈动画挂它）');
  const emptyTag = src.slice(src.lastIndexOf('<div', iEmpty), iEmpty);
  assert(emptyTag.includes('v-else-if="!baseMap"'),
    '真正的空态必须是 v-else-if="!baseMap"（否则解析中会同时出现两套提示）');
  const loadBlock = src.slice(iLoad, iEmpty);
  assert(!loadBlock.includes('empty-import-map') && !loadBlock.includes('empty-new-basemap'),
    '载入提示块里不许出现“导入 .map / 新建空底图”按钮（用户会被引去重建底图）');
  assert(loadBlock.includes('正在载入底图'), '载入提示必须写明“正在载入底图…”（而不是只说“稍候”）');
}
function checkResolvingVar(src) {
  assert(/const baseMapResolving = ref\(true\)/.test(src), '必须有 `const baseMapResolving = ref(true)`（初始=解析中）');
  const iMounted = src.indexOf('onMounted(async () => {');
  assert(iMounted > 0, '找不到 onMounted');
  const seg = src.slice(iMounted, iMounted + 9000);
  const iFit = seg.indexOf('fitToView();');
  assert(iFit > 0, 'onMounted 里找不到首帧 fitToView()');
  // 2026-12-20 首进分帧：同步路径立即置 false；分帧路径等 onActive(false) 分帧真的画完再置 false。
  assert(/^\s*baseMapResolving\.value = firstFrameRunner\.active\(\);?/m.test(seg.slice(iFit)),
    '首帧 fitToView/render 之后必须按分帧是否还在跑决定 baseMapResolving（同步立即 false、分帧等画完）');
  assert(/onActive: \(v\) => \{ firstFrameBusy\.value = v; if \(!v\) baseMapResolving\.value = false; \}/.test(src),
    '分帧结束时必须把 baseMapResolving 置 false（onActive(false)）');
  assert(/if \(!cvs\) \{ baseMapResolving\.value = false; return; \}/.test(seg),
    '!cvs 早退分支也要把 baseMapResolving 置 false（否则永远显示载入中）');
}
function checkCss(src) {
  assert(src.includes('.scenario-loading-hint .eh-title::before'), 'CSS 缺载入提示的转圈伪元素');
  assert(src.includes('@keyframes scenario-loading-spin'), 'CSS 缺转圈动画 @keyframes scenario-loading-spin');
  assert(/animation:\s*scenario-loading-spin/.test(src), '转圈层没挂 animation');
}
function checkAppEnter(app) {
  const tpl = app.slice(app.indexOf('<main class="main-content">'), app.indexOf('</main>'));
  assert(tpl.includes('data-testid="scenario-loading"'), 'App.vue 模板缺 data-testid="scenario-loading"（读取等待态）');
  assert(tpl.includes('正在读取历史剧本'), '读取等待态必须有可见文字（不是空 div）');
  const iEdit = app.indexOf('const scenarioEditorVisible');
  const head = app.slice(iEdit, iEdit + 400);
  assert(head.includes('!scenarioEntering.value'), 'scenarioEditorVisible 必须带 !scenarioEntering.value（读取期间不许挂 ScenarioMap）');
  const iFn = app.indexOf('async function enterScenarioMode()');
  assert(iFn > 0, 'App.vue 找不到 enterScenarioMode');
  const body = app.slice(iFn, iFn + 2600);
  const iMode = body.indexOf('scenarioMode.value = true');
  const iEntering = body.indexOf('scenarioEntering.value = true');
  const iAwait = body.indexOf('await window.sitianAPI.loadScenarios()');
  assert(iMode > 0 && iEntering > 0 && iAwait > 0, 'enterScenarioMode 必须 set scenarioMode/scenarioEntering 再 await loadScenarios');
  assert(iMode < iAwait && iEntering < iAwait, '切模块 + 置 entering 必须在 await loadScenarios 之前（先有反馈再等）');
  assert(/finally\s*\{[\s\S]*scenarioEntering\.value = false[\s\S]*scenarioPickerVisible\.value = !window\.__SKIP_SCENARIO_PICKER/.test(body),
    'loadScenarios 之后必须在 finally 里清 scenarioEntering 并落 pickerVisible（异常也不能卡在读取态）');
}

function negativeProbes() {
  let hit = false;
  try { checkMapTemplate(SRC.replace('v-else-if="!baseMap"', 'v-if="!baseMap"')); } catch (e) { hit = true; }
  assert(hit, '负向探针：空态改回 v-if 后模板检测器没报错');
  hit = false;
  try { checkMapTemplate(SRC.replace('!baseMap && baseMapResolving', '!baseMap')); } catch (e) { hit = true; }
  assert(hit, '负向探针：载入提示去掉 baseMapResolving 条件后检测器没报错');
  hit = false;
  try { checkResolvingVar(SRC.replace('  baseMapResolving.value = firstFrameRunner.active();', '  // baseMapResolving.value = firstFrameRunner.active();')); } catch (e) { hit = true; }
  assert(hit, '负向探针：删掉首帧后置 false 后检测器没报错');
  hit = false;
  try { checkAppEnter(APP_SRC.replace(' && !scenarioEntering.value', '')); } catch (e) { hit = true; }
  assert(hit, '负向探针：scenarioEditorVisible 去掉 entering 门后检测器没报错');
}

function main() {
  check('l1 ScenarioMap 模板：载入提示（先）→ 真无底图空态（v-else-if），载入块无新建按钮', () => { checkMapTemplate(SRC); return '顺序正确'; });
  check('l2 baseMapResolving：初值 true + 首帧后置 false + !cvs 早退置 false', () => { checkResolvingVar(SRC); return '3 处齐'; });
  check('l3 CSS：载入提示转圈（伪元素 + keyframes + animation）', () => { checkCss(CSS_SRC); return '有动画'; });
  check('l4 App.vue：进入即切模块显示读取等待；entering 期间不挂编辑器；finally 收口', () => { checkAppEnter(APP_SRC); return '先反馈后等待'; });
  check('l5 负向探针：去掉 v-else-if / losing 解析条件 / 去掉置 false / 去掉 entering 门 → 各自报红', () => { negativeProbes(); return '4/4 报红'; });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 首进剧本载入态 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

try { main(); } catch (err) { console.error(err); process.exit(1); }
