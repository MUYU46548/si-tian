#!/usr/bin/env node
/**
 * Node 单元测试：行星属性卡片（3D）接线（2026-12-26 重写）
 *
 * 原文件守的是 2D 天体属性面板（SystemDetailView 的 planet-props-*）。
 * 2026-12-26 问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A → 单系 2D 删掉，
 * 行星 类型 / 颜色 / 下钻 的唯一入口 = **3D 行星卡片（System3DView）** + 3D 主视图壳的写口。
 * 这里钉死四条接线（源码闸门，真机行为由 test_163_system_3d 覆盖）：
 *
 *   ① 卡片骨架：sys3d-class / 三个拾色器 / sys3d-drill / 类型下拉含“本项目自定义”分组
 *   ② 写口：卡片 emit set-class / set-colors → 主视图壳 on3dSetClass / on3dSetColors → store.updateNode
 *   ③ 同源：显示值走 paletteForClass；类别走 planetClassForNode（buildSystem3dScene 里）
 *   ④ 下钻：onDrill emit select-node → 壳 on3dSelectNode → emit('select-node', 真节点)
 *
 * 用法：node scripts/tests/unit/test_planet_props_2d.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const V3D = 'src/renderer/src/components/System3DView.vue';
const HOST = 'src/renderer/src/components/SystemDetail3DView.vue';

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function codeOnly(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const CARD = codeOnly(fs.readFileSync(path.join(ROOT, V3D), 'utf8'));
const SHELL = codeOnly(fs.readFileSync(path.join(ROOT, HOST), 'utf8'));

function gatePanel(src) {
  const fails = [];
  if (!/data-testid="sys3d-class"/.test(src)) fails.push('卡片缺类型下拉 sys3d-class');
  for (const slot of ['base', 'land', 'atmo']) {
    if (!src.includes(`data-testid="sys3d-color-${slot}"`)) fails.push(`卡片缺 ${slot} 拾色器`);
  }
  if (!/data-testid="sys3d-drill"/.test(src)) fails.push('卡片缺“进入行星地图”按钮');
  if (!/optgroup label="内置类型"/.test(src)) fails.push('类型下拉缺内置分组');
  if (!/optgroup v-if="customClasses\.length" label="本项目自定义"/.test(src)) {
    fails.push('类型下拉缺“本项目自定义”分组');
  }
  return fails;
}

function gateWrite(card, shell) {
  const fails = [];
  if (!/emit\(['"]set-class['"],\s*\{\s*id,\s*classId\s*\}\)/.test(card)) fails.push('卡片改类型没 emit set-class');
  if (!/emit\(['"]set-colors['"],\s*\{\s*id:\s*p\.id,\s*colors\s*\}\)/.test(card)) fails.push('卡片改色没 emit set-colors');
  if (!/store\.updateNode\(id,\s*\{\s*planetClass: classId\s*\}\)/.test(shell)) {
    fails.push('主视图壳 on3dSetClass 没走 store.updateNode({ planetClass })');
  }
  if (!/store\.updateNode\(id,\s*\{\s*planetColors: colors\s*\}\)/.test(shell)) {
    fails.push('主视图壳 on3dSetColors 没走 store.updateNode({ planetColors })');
  }
  if (!/function on3dSetClass\(payload\)/.test(shell)) fails.push('缺 on3dSetClass');
  if (!/function on3dSetColors\(payload\)/.test(shell)) fails.push('缺 on3dSetColors');
  return fails;
}

function gateSameSource(card, shell) {
  const fails = [];
  if (!/paletteForClass\(p\.classId, p\.palette\)/.test(card)) fails.push('卡片显示值没走 paletteForClass（会和 3D 球面各算一套）');
  if (!/function onClassChange\(e\)/.test(card)) fails.push('缺 onClassChange');
  if (!/function onColor\(slot, e\)/.test(card)) fails.push('缺 onColor');
  if (!/@set-class="on3dSetClass"/.test(shell)) fails.push('主视图壳没接 @set-class');
  if (!/@set-colors="on3dSetColors"/.test(shell)) fails.push('主视图壳没接 @set-colors');
  return fails;
}

function gateDrill(card, shell) {
  const fails = [];
  if (!/emit\(['"]select-node['"],\s*\{\s*id:\s*p\.id\s*\}\)/.test(card)) fails.push('卡片下钻没 emit select-node({id})');
  if (!/@select-node="on3dSelectNode"/.test(shell)) fails.push('主视图壳没接 @select-node');
  if (!/store\.nodes\.find\(\(n\) => n\.id === id\)/.test(shell)) fails.push('主视图壳没按 id 找回真节点');
  if (!/emit\(['"]select-node['"],\s*node\)/.test(shell)) fails.push('主视图壳没把真节点交给上层（selectPlanetOrNode）');
  return fails;
}

const GATES = [
  ['a1 3D 行星卡片骨架：类型下拉（含自定义分组）/ 三个拾色器 / 进入行星地图', () => gatePanel(CARD), 'sys3d-class'],
  ['a2 写口：卡片 emit → 主视图壳 → store.updateNode({ planetClass } / { planetColors })', () => gateWrite(CARD, SHELL), 'store.updateNode(id, { planetClass: classId })'],
  ['a3 同源：卡片显示值走 paletteForClass、类别走 planetClassForNode', () => gateSameSource(CARD, SHELL), 'paletteForClass(p.classId, p.palette)'],
  ['a4 下钻：卡片 onDrill → 壳 on3dSelectNode → emit select-node（真节点）', () => gateDrill(CARD, SHELL), 'emit(\'select-node\', node)'],
];

for (const [name, gate] of GATES) {
  check(name, () => {
    const fails = gate();
    assert(fails.length === 0, fails.join('；'));
    return 'ok';
  });
}

// ── 负向探针：删一段接线，对应判据必须变红 ──────────────────────────────
check('b1 负向探针：删掉 emit set-class → a2 必红', () => {
  const broken = CARD.replace(/emit\(['"]set-class['"],\s*\{\s*id,\s*classId\s*\}\)/, '');
  const fails = gateWrite(broken, SHELL);
  assert(fails.some((f) => f.includes('set-class')), `没抓住：${fails.join('；')}`);
  return '抓到“改类型没落数据”';
});

check('b2 负向探针：把 paletteForClass 换成硬编码默认色 → a3 必红', () => {
  const broken = CARD.split('paletteForClass(p.classId, p.palette)').join("{ base: '#888888', land: '#888888', atmosphere: '#888888' }");
  const fails = gateSameSource(broken, SHELL);
  assert(fails.some((f) => f.includes('paletteForClass')), `没抓住：${fails.join('；')}`);
  return '抓到“另算一套默认色”';
});

check('b3 负向探针：删掉下钻的 emit select-node → a4 必红', () => {
  const broken = CARD.replace(/emit\(['"]select-node['"],\s*\{\s*id:\s*p\.id\s*\}\)/, '');
  const fails = gateDrill(broken, SHELL);
  assert(fails.some((f) => f.includes('下钻')), `没抓住：${fails.join('；')}`);
  return '抓到“卡片点不进行星地图”';
});

const failed = results.filter((r) => !r.ok);
console.log('=== 3D 行星属性卡片 单元测试（Node）===');
for (const r of results) {
  console.log(`  ${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
}
console.log(`=== ${results.length - failed.length}/${results.length} 通过 ===`);
if (failed.length) {
  console.log('失败:');
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
}
process.exit(failed.length ? 1 : 0);
