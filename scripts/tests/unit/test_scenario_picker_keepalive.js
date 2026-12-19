#!/usr/bin/env node
/**
 * Node 单元测试：换剧本保活（2026-12-19，卡 `1219-反馈0532-实机仍卡换剧本入-fa5a99ec`）
 *
 * 要守的形状：
 *   k1 App.vue：`<keep-alive>` 包住 `<scenario-map v-if="scenarioEditorVisible">`，
 *      并且有 `:key="scenarioMapInstanceKey"` —— 没有 key 就分不清“同底图复用”和“跨底图重挂”。
 *   k2 App.vue 的 handlePickerEdit：同底图不改 key，跨底图递增 key；exitScenarioMode 递增 key
 *      并清 ownerKey（离开模块后不复用旧项目的实例）。
 *   k3 ScenarioMap.vue：render() 失活时早退；导入并在 applyInitialScenario 定义之后
 *      调用 createMapLifecycle；onMounted 里 markApplied。
 *   k4 mapLifecycle.js：失活摘 window 监听 + ResizeObserver.disconnect；激活补回 +
 *      applyCanvasSize + 换剧本（applyInitialScenario）+ render；首次激活不重复跑（交给 onMounted）。
 *
 * 负向探针：合成缺任一形状的源码，对应检测器必须报红（否则判据空转）。
 * 用法：node scripts/tests/unit/test_scenario_picker_keepalive.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const R = path.join(ROOT, 'src', 'renderer', 'src');
const APP = path.join(R, 'App.vue');
const SFC = path.join(R, 'components', 'ScenarioMap.vue');
const LC = path.join(R, 'scenario', 'interaction', 'mapLifecycle.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
/** index 是 LF、工作树是 CRLF —— 读源码先归一化 */
function readText(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }

const SRC = readText(SFC);
const APP_SRC = readText(APP);
const LC_SRC = readText(LC);

function keepAliveBlock(app) {
  const m = app.match(/<keep-alive[\s\S]*?<\/keep-alive>/);
  return m ? m[0] : '';
}
function pickerEditBody(app) {
  const i = app.indexOf('function handlePickerEdit');
  if (i < 0) return '';
  return app.slice(i, i + 900);
}
function exitBody(app) {
  const i = app.indexOf('function exitScenarioMode');
  if (i < 0) return '';
  return app.slice(i, i + 400);
}
function renderFnSource(src) {
  const i = src.indexOf('function render() {');
  return i < 0 ? '' : src.slice(i, i + 260);
}

function checkAppKeepAlive(app) {
  const blk = keepAliveBlock(app);
  assert(blk, 'App.vue 没有 <keep-alive>…</keep-alive> 包住 ScenarioMap');
  assert(blk.includes('v-if="scenarioEditorVisible"'), 'keep-alive 里的 <scenario-map> 必须仍绑 v-if="scenarioEditorVisible"（test_118 层级门）');
  assert(blk.includes(':key="scenarioMapInstanceKey"'), '<scenario-map> 缺 :key="scenarioMapInstanceKey"（同底图复用/跨底图重挂靠它）');
}
function checkAppPickerEdit(app) {
  const body = pickerEditBody(app);
  assert(body, 'App.vue 找不到 handlePickerEdit');
  assert(/ownerKey/.test(body) && body.includes('scenarioMapInstanceKey.value += 1'),
    'handlePickerEdit 里必须按 ownerKey 是否变化决定 scenarioMapInstanceKey 递增（跨底图重挂）');
  assert(/if\s*\(\s*scenarioMapOwnerKey\.value\s*&&\s*ownerKey/.test(body),
    'handlePickerEdit 的递增必须带“当前已知底图 key 且与卡片底图不同”的条件（否则首次选卡就会重挂）');
}
function checkAppExit(app) {
  const body = exitBody(app);
  assert(body, 'App.vue 找不到 exitScenarioMode');
  assert(body.includes('scenarioMapInstanceKey.value += 1'), 'exitScenarioMode 必须递增 key（离开模块后丢掉保活实例）');
  assert(/scenarioMapOwnerKey\.value\s*=\s*''/.test(body), 'exitScenarioMode 必须清空 scenarioMapOwnerKey');
}
function checkSfcImportPlacement(src) {
  const imp = src.indexOf("from '../scenario/interaction/mapLifecycle'");
  assert(imp > 0, 'ScenarioMap.vue 没有 import mapLifecycle');
  const call = src.indexOf('createMapLifecycle({');
  assert(call > 0, 'ScenarioMap.vue 没有调用 createMapLifecycle');
  const after = src.indexOf('applyInitialScenario', call);
  const decl = src.lastIndexOf('function applyInitialScenario', call);
  const declConst = src.lastIndexOf('applyInitialScenario }', call);
  assert(after > 0, 'createMapLifecycle 的参数里缺 applyInitialScenario（激活时就地换剧本）');
  // 必须在 applyInitialScenario 定义（createTimelineActions 解构）之后调用，否则 setup 期 TDZ
  const definedAt = src.lastIndexOf('applyInitialScenario', src.indexOf('createTimelineActions({'));
  assert(definedAt >= 0 && call > definedAt,
    'createMapLifecycle 必须在 applyInitialScenario 定义之后调用（否则 setup 同步段读到 TDZ）');
  assert(declConst >= 0 || decl >= 0, '找不到 applyInitialScenario 的导出解构');
}
function checkSfcRenderGuard(src) {
  const r = renderFnSource(src);
  assert(r.includes('mapLifecycle.isDeactivated()'), 'render() 必须在失活时早退（否则卡片墙期间仍会画/清画布）');
}
function checkSfcMarkApplied(src) {
  assert(/const initialScenarioApplied = applyInitialScenario\(props\.initialScenarioId\);[\s\S]{0,120}mapLifecycle\.markApplied\(/.test(src),
    'onMounted 里 applyInitialScenario 之后必须 mapLifecycle.markApplied(...)（激活时据此判断换没换剧本）');
}
function checkLifecycle(src) {
  assert(src.includes('onActivated') && src.includes('onDeactivated'), 'mapLifecycle.js 必须注册 onActivated/onDeactivated');
  assert(src.includes('removeEventListener'), '失活时必须摘 window 监听');
  assert(src.includes('addEventListener'), '激活时必须补回 window 监听');
  assert(src.includes('ro.disconnect()'), '失活时必须断开 ResizeObserver（0×0 会把画布宽高清成 0）');
  assert(src.includes('ro.observe('), '激活时必须重新 observe');
  assert(src.includes('applyCanvasSize()'), '激活时必须同步画布尺寸');
  assert(src.includes('applyInitialScenario('), '激活时 initialScenarioId 变了必须 applyInitialScenario');
  assert(src.includes('o.render()'), '激活后必须重绘');
  const iDeact = src.indexOf('onDeactivated(');
  const iAct = src.indexOf('onActivated(');
  assert(iDeact > 0 && iAct > iDeact, 'onDeactivated / onActivated 的注册顺序不对（都应存在且失活在前）');
  assert(src.includes('firstActivation'), '首次挂载也会触发 onActivated —— 必须有首挂跳过标记（交给 onMounted）');
}

// ── 负向探针：缺任一形状必须被检测器点名 ──────────────────────────────────
function negativeProbes() {
  const badApp = (s) => s;
  const appNoKey = APP_SRC.replace(':key="scenarioMapInstanceKey"', '');
  let hit = false;
  try { checkAppKeepAlive(appNoKey); } catch (e) { hit = true; }
  assert(hit, '负向探针：去掉 :key 后 keep-alive 检测器没有报错');
  const appNoBump = APP_SRC.replace(/scenarioMapInstanceKey\.value \+= 1/g, 'void 0');
  hit = false;
  try { checkAppPickerEdit(appNoBump); } catch (e) { hit = true; }
  assert(hit, '负向探针：去掉跨底图 key 递增后 handlePickerEdit 检测器没有报错');
  const sfcNoGuard = SFC.replace('|| mapLifecycle.isDeactivated()', '');
  hit = false;
  try { checkSfcRenderGuard(sfcNoGuard); } catch (e) { hit = true; }
  assert(hit, '负向探针：去掉失活早退后 render 检测器没有报错');
  const lcNoObserve = LC_SRC.replace('ro.disconnect();', '');
  hit = false;
  try { checkLifecycle(lcNoObserve); } catch (e) { hit = true; }
  assert(hit, '负向探针：去掉 ResizeObserver.disconnect 后生命周期检测器没有报错');
}

function main() {
  check('k1 App.vue：keep-alive 包住 scenarioEditorVisible 的 ScenarioMap + 实例 key', () => { checkAppKeepAlive(APP_SRC); return 'keep-alive + :key'; });
  check('k2 App.vue：handlePickerEdit 同底图复用 / 跨底图递增 key', () => { checkAppPickerEdit(APP_SRC); return 'ownerKey 判定'; });
  check('k2b App.vue：exitScenarioMode 递增 key 并清 ownerKey', () => { checkAppExit(APP_SRC); return '退出不复用旧实例'; });
  check('k3 ScenarioMap.vue：import + 定义顺序 + render 失活早退 + markApplied', () => {
    checkSfcImportPlacement(SRC);
    checkSfcRenderGuard(SRC);
    checkSfcMarkApplied(SRC);
    return '4 项形状齐';
  });
  check('k4 mapLifecycle.js：失活摘监听/断开 RO，激活补回/换剧本/重绘，首挂跳过', () => { checkLifecycle(LC_SRC); return '8 项形状齐'; });
  check('k5 负向探针：缺 :key / 缺 key 递增 / 缺失活早退 / 缺 RO 断开 → 各自报红', () => { negativeProbes(); return '4/4 报红'; });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 换剧本保活 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

try { main(); } catch (err) { console.error(err); process.exit(1); }
