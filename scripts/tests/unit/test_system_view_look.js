#!/usr/bin/env node
/**
 * Node 单元测试：域内 2D（SystemView）已删 —— 闸门（2026-12-26）
 *
 * 背景：问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A
 *   “单系 2D 删掉，单系 3D 当唯一主视图”；卷面写明：域内 2D 那一层按“删”走，不再重问。
 * 原 SystemView.vue（域内恒星系 2D 总览，1012 行）已删 —— 本文件原先测的 s1–s7 观感口径
 * （椭圆透视轨道环 / 行星小圆盘 / 舰队三角 / 航道共享色）随 2D 一起退场；改守“删干净了”：
 *
 *   g1 组件没了：SystemView.vue 不在；App.vue 不再 import / 不再挂 <system-view>
 *   g2 store 没了 'system' 层：selectDomain 落 domain；没有 viewLevel='system'；没有 backToSystem
 *   g3 App.vue 不再认 'system' 层（viewLevel === 'system' 不出现）；导出只剩 domain
 *   g4 layers store 不再有 system / system_detail 图层栈；LayerPanel 不再有 system 分支
 *   g5 能力没丢：邻系 / 部队卡·太空标记 / ＋天体 已搬进 SystemDetail3DView（3D 主视图壳）
 *
 * 用法：node scripts/tests/unit/test_system_view_look.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const SYSTEM_VIEW = path.join(SRC, 'components', 'SystemView.vue');
const APP = path.join(SRC, 'App.vue');
const STORE = path.join(SRC, 'store', 'geodata.js');
const LAYERS = path.join(SRC, 'store', 'layers.js');
const LAYER_PANEL = path.join(SRC, 'components', 'LayerPanel.vue');
const HOST3D = path.join(SRC, 'components', 'SystemDetail3DView.vue');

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

const appSrc = fs.readFileSync(APP, 'utf8');
const storeSrc = fs.readFileSync(STORE, 'utf8');
const layersSrc = fs.readFileSync(LAYERS, 'utf8');
const layerPanelSrc = fs.readFileSync(LAYER_PANEL, 'utf8');
const host3dSrc = fs.readFileSync(HOST3D, 'utf8');

check('g1 组件没了：SystemView.vue 不在；App.vue 不再 import / 不再挂 <system-view>', () => {
  assert(!fs.existsSync(SYSTEM_VIEW), 'SystemView.vue 还在（域内 2D 应已删）');
  assert(!/components\/SystemView\.vue/.test(appSrc), 'App.vue 还在 import SystemView.vue');
  assert(!/<system-view\b/i.test(appSrc), 'App.vue 模板里还挂着 <system-view>');
  assert(!/systemViewRef/.test(appSrc), 'App.vue 还留着 systemViewRef');
  return 'ok';
});

check("g2 store 没了 'system' 层：selectDomain 落 domain；没有 viewLevel='system'；没有 backToSystem", () => {
  assert(!/viewLevel\.value = 'system'/.test(storeSrc), "store 里还在把 viewLevel 设成 'system'");
  assert(!/function backToSystem\b/.test(storeSrc), 'store 还留着 backToSystem（域内 2D 已删）');
  assert(!/\bbackToSystem\b/.test(appSrc), 'App.vue 还在调 backToSystem');
  const m = storeSrc.match(/function selectDomain\(domain\) \{[\s\S]*?\n  \}/);
  assert(m, '找不到 selectDomain');
  assert(/viewLevel\.value = 'domain'/.test(m[0]), 'selectDomain 没落到 domain（选星域 = 留在星域地图）');
  return 'ok';
});

check("g3 App.vue 不再认 'system' 层（viewLevel === 'system' 不出现）；导出只剩 domain", () => {
  assert(!/viewLevel === 'system'/.test(appSrc), "App.vue 还在判 viewLevel === 'system'");
  assert(/viewExportSupported = computed\(\(\) => \['domain'\]\.includes\(store\.viewLevel\)\)/.test(appSrc),
    'viewExportSupported 应只剩 domain（system_detail 是 3D、system 已删）');
  assert(!/system: '域内恒星系总览'/.test(appSrc), '书签层级表里还留着 system（域内恒星系总览）');
  return 'ok';
});

check('g4 layers store 不再有 system / system_detail 图层栈；LayerPanel 不再有 system 分支', () => {
  assert(!/^\s{4}system: \{/m.test(layersSrc), 'layers.js 里还有 system 图层栈');
  assert(!/^\s{4}system_detail: \{/m.test(layersSrc), 'layers.js 里还有 system_detail 图层栈');
  assert(!/level === 'system'/.test(layerPanelSrc), 'LayerPanel 还在认 system 层');
  return 'ok';
});

check('g5 能力没丢：邻系 / 部队卡·太空标记 / ＋天体 已搬进 SystemDetail3DView（3D 主视图壳）', () => {
  assert(/const allNeighbors = computed\(/.test(host3dSrc), '3D 主视图壳缺 allNeighbors（邻系）');
  assert(/data-testid="system-neighbor-toggle"/.test(host3dSrc), '缺邻系面板开关');
  assert(/const systemFleetCards = computed\(/.test(host3dSrc), '3D 主视图壳缺 systemFleetCards（部队卡）');
  assert(/const systemSpaceMarkers = computed\(/.test(host3dSrc), '3D 主视图壳缺 systemSpaceMarkers（太空标记）');
  assert(/data-testid="system-fleet-toggle"/.test(host3dSrc), '缺部队/标记面板开关');
  assert(/data-testid="system-add-body"/.test(host3dSrc), '缺＋天体入口');
  assert(/function createBody\(/.test(host3dSrc), '缺 createBody');
  return 'ok';
});

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
console.log(`\n=== 域内 2D 已删闸门 ${results.length - failed.length}/${results.length} 通过 ===`);
process.exit(failed.length ? 1 : 0);
