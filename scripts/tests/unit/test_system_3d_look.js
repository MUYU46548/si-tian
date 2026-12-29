#!/usr/bin/env node
/**
 * Node 单元测试：④ System3DView 观感口径（2026-12-25 吸收群星 `星系视图1`）
 *
 *   ① 轨道线 = **多圈细虚线**（LineDashedMaterial + computeLineDistances，闭合 Line 折线）
 *   ② 卫星轨道也虚线（同口径）
 *   ③ 星系名移到底部横幅（nameplate），星区名（所属星域名）副行斜体/宽字距/低饱和
 *   ④ SystemDetailView 把所属星域名（parentId → star_domain）塞进 spec3d.sectorName
 *
 * 用法：node scripts/tests/unit/test_system_3d_look.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const V3D = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'System3DView.vue');
// 2026-12-26：单系 2D 删掉 → 这些 spec3d 口径改由 3D 主视图壳（SystemDetail3DView）来守
const V2D = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'SystemDetail3DView.vue');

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
function stripComments(src) {
  return src.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const raw3d = fs.readFileSync(V3D, 'utf8');
const src3d = stripComments(raw3d);
const raw2d = fs.readFileSync(V2D, 'utf8');
const src2d = stripComments(raw2d);

check('t1 轨道线 = 细虚线（LineDashedMaterial + computeLineDistances），不再是实线 LineBasicMaterial/LineLoop', () => {
  assert(/new THREE\.LineDashedMaterial\(\{[\s\S]{0,160}?dashSize:\s*0\.\d+,\s*gapSize:\s*0\.\d+/.test(src3d), '主轨道不是 LineDashedMaterial（缺 dashSize/gapSize）');
  assert(/const orbitLine = new THREE\.Line\(track\(orbitGeo\), track\(orbitMat\)\);\s*\n\s*orbitLine\.computeLineDistances\(\);\s*\n\s*scene\.add\(orbitLine\);/.test(src3d), '缺 Line + computeLineDistances()（不调它虚线材质退化成实线）');
  assert(!/new THREE\.LineBasicMaterial\(\{ color: 0x6d84a8/.test(src3d), '主轨道还是旧的实线 LineBasicMaterial');
  assert(/for \(let k = 0; k <= 128; k\+\+\)/.test(src3d), '主轨道折线没闭合（k<=128 首尾同点）');
  return 'ok';
});

check('t2 卫星轨道也虚线（mOrbitLine + computeLineDistances）', () => {
  assert(/new THREE\.LineDashedMaterial\(\{[\s\S]{0,140}?dashSize:\s*0\.12,\s*gapSize:\s*0\.12/.test(src3d), '卫星轨道不是 LineDashedMaterial');
  assert(/const mOrbitLine = new THREE\.Line\(track\(mOrbitGeo\), track\(mOrbitMat\)\);\s*\n\s*mOrbitLine\.computeLineDistances\(\)/.test(src3d), '卫星轨道缺 computeLineDistances');
  assert(!/new THREE\.LineBasicMaterial\(\{ color: 0x8b949e/.test(src3d), '卫星轨道还是旧的实线');
  return 'ok';
});

check('t3 星系名移到底部横幅（nameplate），顶部 HUD 不再印星系名', () => {
  assert(/data-testid="sys3d-nameplate"/.test(src3d), '缺 nameplate（data-testid=sys3d-nameplate）');
  assert(/class="sys3d-nameplate-name">\{\{ spec\.star\.name \}\} 恒星系/.test(src3d), 'nameplate 没放星系名');
  assert(/v-if="spec\.sectorName" class="sys3d-nameplate-sector"/.test(src3d), '缺星区名副行');
  assert(!/sys3d-title">\{\{ spec\.star\.name \}\}/.test(src3d), '顶部 HUD 还印着星系名（与底部横幅重复）');
  assert(/\.sys3d-nameplate\s*\{[\s\S]{0,160}?left: 50%;[\s\S]{0,80}?bottom:/.test(raw3d), 'nameplate 不在地部居中（left:50% + bottom）');
  assert(/\.sys3d-nameplate-sector\s*\{[\s\S]{0,160}?font-style: italic;[\s\S]{0,80}?letter-spacing: 0\.22em;/.test(raw3d), '星区名不是斜体 + 宽字距');
  assert(/\.sys3d-nameplate-sector\s*\{[\s\S]{0,200}?color: var\(--ui-muted-foreground\);/.test(raw3d), '星区名不是低饱和灰（--ui-muted-foreground）');
  // 2026-12-25 尾巴：星名字距略宽 → 收回 0.06em（星区名的宽字距保留）
  assert(/\.sys3d-nameplate-name\s*\{[\s\S]{0,80}?letter-spacing: 0\.06em;/.test(raw3d), '星名字距没收（应 0.06em）');
  return 'ok';
});

check('t4 SystemDetail3DView 把所属星域名（parentId → star_domain）塞进 spec3d.sectorName', () => {
  assert(/systemSectorName = computed\(/.test(src2d), '缺 systemSectorName computed');
  assert(/n\.id === sys\.parentId && n\.layer === 'star_domain'/.test(src2d), '没沿 parentId 找 star_domain');
  assert(/sectorName: systemSectorName\.value/.test(src2d), 'spec3d 没带 sectorName');
  return 'ok';
});

check('t5 3D 名标取星系名：主恒星节点接入后 starName 变“XX主星”，名标不能跟着走', () => {
  assert(/starName:\s*props\.system\?\.displayName \|\| props\.system\?\.name \|\| starName\.value/.test(src2d),
    'spec3d.starName 应先取星系节点名（props.system.displayName / name），再回退 starName（2026-12-26 P2）');
  return 'ok';
});

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
console.log(`\n=== 单系 3D 观感 ${results.length - failed.length}/${results.length} 通过 ===`);
process.exit(failed.length ? 1 : 0);
