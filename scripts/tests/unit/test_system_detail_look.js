#!/usr/bin/env node
/**
 * Node 单元测试：单系 3D 主视图壳（SystemDetail3DView）口径（2026-12-26）
 *
 * 背景：问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A
 *   “单系 2D 删掉，单系 3D 当唯一主视图”
 * 原 SystemDetailView.vue（2D 单系）已删 —— 本文件原先测的 2D 观感口径（ctx.ellipse 轨道环、
 * 近档更淡、切向字）随 2D 一起退场；改守新主视图壳仍必须守的那几条（同一套 systemOrbit 口径）：
 *
 *   ① 共享透视常量：SystemDetail3DView 从 systemOrbit 引 ORBIT_PERSPECTIVE，不自写第二份
 *   ② planetLayouts 公式位 / ＋天体落点 全吃 ORBIT_PERSPECTIVE
 *   ③ userMoved 旧坐标走共享 legacyOrbitPoint（只读换算回椭圆）
 *   ④ 主视图壳 = System3DView（main-view）+ spec3d（buildSystem3dScene）
 *   ⑤ 没有 2D 画布：不引 useCanvasRenderer、不画 ctx.ellipse
 *   ⑥ App.vue：system_detail 挂 SystemDetail3DView（SystemDetailView 已不在）
 *
 * 用法：node scripts/tests/unit/test_system_detail_look.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const HOST = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'SystemDetail3DView.vue');
const ORBIT = path.join(ROOT, 'src', 'renderer', 'src', 'composables', 'systemOrbit.js');
const APP = path.join(ROOT, 'src', 'renderer', 'src', 'App.vue');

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

const src = fs.readFileSync(HOST, 'utf8');
const orbitSrc = fs.readFileSync(ORBIT, 'utf8');
const appSrc = fs.readFileSync(APP, 'utf8');

check('d1 共享透视常量：SystemDetail3DView 从 systemOrbit 引 ORBIT_PERSPECTIVE，不自写第二份', () => {
  assert(/export const ORBIT_PERSPECTIVE = 0\.\d+;/.test(orbitSrc), 'systemOrbit.js 缺 ORBIT_PERSPECTIVE 唯一来源');
  assert(/import \{[^}]*ORBIT_PERSPECTIVE[^}]*\} from '\.\.\/composables\/systemOrbit'/.test(src),
    'SystemDetail3DView 没从 systemOrbit 引共享透视常量');
  assert(!/const ORBIT_PERSPECTIVE = 0\.\d+;/.test(src), 'SystemDetail3DView 自己又写了一份 ORBIT_PERSPECTIVE（第二份实现）');
  return 'ok';
});

check('d2 行星公式位 / ＋天体落点 全吃 ORBIT_PERSPECTIVE', () => {
  assert(/Math\.sin\(angle\) \* orbitRadius \* ORBIT_PERSPECTIVE/.test(src), 'planetLayouts 公式位 y 没乘透视');
  assert(/createBodyAt\(Math\.cos\(angle\) \* orbitRadius, Math\.sin\(angle\) \* orbitRadius \* ORBIT_PERSPECTIVE\)/.test(src),
    'createBody 新天体落点没乘透视（落在椭圆外）');
  assert(/ry \/ ORBIT_PERSPECTIVE/.test(src), 'orbitRadius 没把 y 还原回未压扁半径');
  return 'ok';
});

check('d3 userMoved 旧坐标走共享 legacyOrbitPoint（只读换算，不写盘）', () => {
  assert(/import \{[^}]*legacyOrbitPoint[^}]*\} from '\.\.\/composables\/systemOrbit'/.test(src),
    'SystemDetail3DView 没引 legacyOrbitPoint');
  assert(/legacyOrbitPoint\(px, py\)/.test(src), 'planetLayouts 没走 legacyOrbitPoint 换算旧圆坐标');
  assert(/const saved = planet\.userMoved/.test(src), 'userMoved 手动坐标分支没保留');
  return 'ok';
});

check('d4 主视图壳 = System3DView（main-view）+ spec3d（buildSystem3dScene）', () => {
  assert(/<System3DView/.test(src), '模板里没有 PascalCase 的 <System3DView>（小写会 resolve 不到）');
  assert(/main-view/.test(src), '没传 main-view（3D 还会显示“返回 2D”按钮）');
  assert(/:spec="spec3d"/.test(src), '没把 spec3d 传给 System3DView');
  assert(/buildSystem3dScene\(/.test(src), 'spec3d 没走 buildSystem3dScene');
  assert(/sectorName: systemSectorName\.value/.test(src), 'spec3d 没带 sectorName');
  return 'ok';
});

check('d5 没有 2D 画布：不引 useCanvasRenderer、不画 ctx.ellipse', () => {
  assert(!/useCanvasRenderer/.test(src), 'SystemDetail3DView 还引着 2D 画布渲染器（单系 2D 已删）');
  assert(!/ctx\.ellipse\(/.test(src), '还在画 2D 轨道环');
  assert(!/function drawPlanets\(/.test(src), '还在画 2D 行星');
  return 'ok';
});

check('d6 App.vue：system_detail 挂 SystemDetail3DView（SystemDetailView 已不在）', () => {
  assert(/SystemDetail3DView = defineAsyncComponent\(\(\) => import\('\.\/components\/SystemDetail3DView\.vue'\)\)/.test(appSrc),
    'App.vue 没 import SystemDetail3DView');
  assert(/<SystemDetail3DView[\s\S]{0,200}?v-if="store\.viewLevel === 'system_detail'"/.test(appSrc),
    'App.vue 的 system_detail 没挂 SystemDetail3DView');
  assert(!/components\/SystemDetailView\.vue/.test(appSrc), 'App.vue 还在 import 已删的 SystemDetailView.vue');
  return 'ok';
});

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
console.log(`\n=== 单系 3D 主视图壳 ${results.length - failed.length}/${results.length} 通过 ===`);
process.exit(failed.length ? 1 : 0);
