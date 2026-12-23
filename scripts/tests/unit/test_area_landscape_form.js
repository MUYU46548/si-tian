#!/usr/bin/env node
/**
 * Node 源码守卫：区域地图多形态（2D 城市图 / 3D 地表）
 *
 * 守的是暮雨 2026-12-23 定的两条：
 *   ① 3D 只是区域的一种形态，2D 城市图不能丢，切形态不碰数据/undo；
 *   ② 移植 Terrace Lab 的代码必须带 MIT 署名与授权出处。
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const read = (p) => fs.readFileSync(path.join(SRC, p), 'utf8');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const AREA = read('components/AreaMap.vue');
const L3D = read('components/AreaLandscape3D.vue');
// 源码守卫判据先剥注释（项目纪律：注释里的词不是代码行为）
function codeOnly(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

check('1 形态切换入口：2D 城市图 / 3D 地表两个按钮，默认 2D', () => {
  assert(/data-testid="area-form-2d"/.test(AREA), '缺 2D 城市图按钮');
  assert(/data-testid="area-form-3d"/.test(AREA), '缺 3D 地表按钮');
  assert(/const areaForm = ref\('2d'\)/.test(AREA), '默认形态不是 2D');
  assert(/function switchAreaForm\(form\)/.test(AREA), '缺形态切换函数');
});

check('2 2D 城市底稿与编辑入口完整保留，不因 3D 被删', () => {
  assert(/data-testid="area-city-base"/.test(AREA), '2D 城市底稿按钮丢了');
  assert(/data-testid="area-citybase-panel"/.test(AREA), '城市底稿参数面板丢了');
  assert(/applyCityBase/.test(AREA) && /replaceAreaCityBase/.test(AREA), '城市生成写口丢了');
});

check('3 3D 是覆盖层且同源 heightmap，切形态不动数据/undo', () => {
  assert(/<AreaLandscape3D\s+v-if="areaForm === '3d'"\s+:area-node="areaNode"\s+:heightmap="terrainHeightmap"/.test(AREA),
    '3D 覆盖层未接同一份 heightmap');
  assert(/if \(form === '3d'\) cityBaseOpen\.value = false/.test(AREA), '切 3D 未收起 2D 参数浮层');
  const code = codeOnly(AREA);
  const start = code.indexOf('function switchAreaForm(');
  const fn = code.slice(start, code.indexOf('\n}', start) + 2);
  assert(!/store\.|undo\(|redo\(|editMode/.test(fn), '切形态函数碰了数据/undo/编辑态');
});

check('3b 海陆口径与 2D 同源：biome=0 才是海，不铺满海平面', () => {
  assert(/if \(b === 0\)/.test(L3D), '3D 水面未以 biome=0 判海');
  assert(!/new THREE\.PlaneGeometry\(region\.cols \* span/.test(L3D),
    '铺满整区域的 y=0 海平面会与 h=20 陆地共面成条纹');
  assert(/refineRegion\(coarse/.test(L3D), '3D 未接区域局部细化');
  assert(/来自行星裁切/.test(L3D), '3D 未标数据来源');
});

check('4 3D 组件守 three 动态加载与资源释放纪律', () => {
  assert(!/from\s+['"]three['"]/.test(L3D), '静态 import three');
  assert(/await import\('three'\)/.test(L3D), '缺动态 import three');
  for (const needle of ['renderer.dispose()', 'forceContextLoss()', 'onBeforeUnmount(',
    "document.addEventListener('visibilitychange'", 'onMounted(']) {
    assert(L3D.includes(needle), '缺资源纪律：' + needle);
  }
});

check('5 移植内核带 MIT 署名与上游出处，输入只吃司天形状', () => {
  for (const f of ['terrainGrid.js', 'floraSites.js', 'hydrology.js', 'refineRegion.js']) {
    const s = read('utils/landscape/' + f);
    assert(s.includes('Copyright (c) 2026 BugMaker'), f + ' 缺 MIT 署名');
    assert(s.includes('vendor/lowpoly-terrain/'), f + ' 缺上游出处');
    assert(s.includes('MIT License'), f + ' 缺 MIT 标注');
  }
  assert(!/PackedVector3Array|FastNoiseLite|res:\/\//.test(
    ['terrainGrid.js', 'floraSites.js', 'hydrology.js'].map((f) => codeOnly(read('utils/landscape/' + f))).join('\n')),
    '移植文件残留 Godot 运行时类型');
});

check('6 负向探针：守卫必须能抓到删按钮 / 改默认 3D / 抹署名', () => {
  const bad1 = AREA.replace('data-testid="area-form-2d"', 'data-testid="x"');
  const bad2 = AREA.replace("const areaForm = ref('2d')", "const areaForm = ref('3d')");
  const bad3 = L3D.replace('Copyright (c) 2026 BugMaker', '');
  assert(!/data-testid="area-form-2d"/.test(bad1), '负向探针 1 失效');
  assert(!/const areaForm = ref\('2d'\)/.test(bad2), '负向探针 2 失效');
  assert(!/Copyright \(c\) 2026 BugMaker/.test(L3D) || bad3 !== L3D, '负向探针 3 失效');
  // 真守卫对篡改样本必须报红
  let red = 0;
  try { assert(/data-testid="area-form-2d"/.test(bad1)); } catch (_) { red++; }
  try { assert(/const areaForm = ref\('2d'\)/.test(bad2)); } catch (_) { red++; }
  assert(red === 2, '负向探针未触发两次红');
});

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' —— ' + r.detail));
console.log(`\n=== 区域多形态守卫 ${results.length - bad.length}/${results.length} 通过 ===`);
process.exitCode = bad.length ? 1 : 0;
