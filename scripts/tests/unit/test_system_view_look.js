#!/usr/bin/env node
/**
 * Node 单元测试：② SystemView（域内恒星系 2D）的观感口径（2026-12-25 吸收群星）
 *
 *   ① 轨道 = 椭圆透视（`ORBIT_PERSPECTIVE` 同一常量管轨道环与行星位置）+ 近景更淡
 *   ② 行星 = 小圆盘（有明暗：左上高光 + 右下暗边）
 *   ③ 舰队 = 小三角 + 数字（按 `store.fleetCards` 的 systemId 汇总）
 *   ④ 航道颜色/线型走共享 `hyperlaneColor` + `hyperlaneStroke`（不许再自带蓝/紫两色）
 *
 * 用法：node scripts/tests/unit/test_system_view_look.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SV = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'SystemView.vue');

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

const src = fs.readFileSync(SV, 'utf8');

check('s1 椭圆透视：轨道环与行星位置吃同一个共享 ORBIT_PERSPECTIVE 常量', () => {
  const orbitSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'composables', 'systemOrbit.js'), 'utf8');
  assert(/export const ORBIT_PERSPECTIVE = 0\.\d+;/.test(orbitSrc), 'systemOrbit.js 缺 ORBIT_PERSPECTIVE（唯一来源）');
  assert(/import \{[^}]*ORBIT_PERSPECTIVE[^}]*\} from '\.\.\/composables\/systemOrbit'/.test(src), 'SystemView 没从 systemOrbit 引共享透视常量');
  assert(!/const ORBIT_PERSPECTIVE = 0\.\d+;/.test(src), 'SystemView 自己又写了一份 ORBIT_PERSPECTIVE（第二份实现，③ 会漂）');
  assert(/ctx\.ellipse\(system\.x, system\.y, r, r \* ORBIT_PERSPECTIVE/.test(src), '轨道环没用椭圆（仍是正圆 arc）');
  assert(/Math\.sin\(angle\) \* orbitRadius \* ORBIT_PERSPECTIVE/.test(src), '行星布局 y 没乘透视系数（环是椭圆、星是正圆 → 星不在环上）');
  assert((src.match(/orbitRadius \* ORBIT_PERSPECTIVE/g) || []).length >= 2, 'applyLayout 与 createPlanet 两处都要乘透视');
  return 'ok';
});

check('s2 轨道环近景更淡 + 细虚线/细实线相间', () => {
  assert(/const alpha = Math\.max\(0\.05, Math\.min\(0\.24, 0\.24 - \(scale - 0\.6\) \* 0\.16\)\)/.test(src), '缺近景更淡的 alpha 公式');
  assert(/ring % 2 === 0 \? \[3, 4\] : \[\]/.test(src), '缺细虚线/细实线相间');
  return 'ok';
});

check('s3 行星小圆盘有明暗（左上高光 + 右下暗边），不是纯色点', () => {
  assert(/planet\.x - planetR \* 0\.35, planet\.y - planetR \* 0\.35/.test(src), '缺左上高光的径向渐变');
  assert(/rgba\(0,0,0,0\.45\)/.test(src), '缺右下暗边');
  return 'ok';
});

check('s4 舰队 = 小三角 + 数字（按 fleetCards 的 systemId 汇总），并 watch 重绘', () => {
  assert(/function drawSystemFleets\(/.test(src), '缺 drawSystemFleets');
  assert(/drawSystemFleets\(ctx\)/.test(src), 'onRender 没调 drawSystemFleets');
  assert(/store\.fleetCards/.test(src), '没读 store.fleetCards');
  assert(/countBySystem/.test(src), '没按 systemId 汇总');
  assert(/moveTo\(x, y - r\)/.test(src), '缺小三角');
  assert(/watch\(\(\) => store\.fleetCards/.test(src), 'fleetCards 变化没触发重绘');
  return 'ok';
});

check('s5 航道走共享 hyperlaneColor + hyperlaneStroke（与星域视图同一份口径）', () => {
  assert(/import \{ hyperlaneColor, hyperlaneStroke \} from '\.\.\/utils\/galaxyLayout'/.test(src), '没 import 共享航道色/线型');
  assert(/hyperlaneColor\(h,/.test(src), 'drawHyperlanes 没调 hyperlaneColor');
  assert(/hyperlaneStroke\(h,/.test(src), 'drawHyperlanes 没调 hyperlaneStroke');
  assert(!/rgba\(170, 120, 240/.test(src), '旧的跨域紫线还写死在 SystemView 里（第二套实现）');
  assert(!/rgba\(100, 180, 230/.test(src), '旧的同域蓝虚线还写死在 SystemView 里（第二套实现）');
  return 'ok';
});

check('s6 舰队三角按 kind 分色：色值唯一来源 FLEET_KINDS.color（fleet=绿 / army=琥珀）', () => {
  assert(/import \{ FLEET_KINDS \} from '\.\.\/store\/geodataModules\/spaceEditing'/.test(src), 'SystemView 没引 FLEET_KINDS');
  assert(!/ctx\.fillStyle = 'rgba\(120, 230, 150, 0\.92\)'/.test(src), '三角还写死绿色（没按 kind 分色）');
  assert(/ctx\.fillStyle = kind\.color/.test(src), '三角没用 kind.color 上色');
  assert(/rec\.army > rec\.fleet \? 'army' : 'fleet'/.test(src), '两种都有时没按数量多的那种上色（并列→fleet）');
  const se = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'spaceEditing.js'), 'utf8');
  const colors = [...se.matchAll(/key: '(fleet|army)',[^}]*color: '([^']+)'/g)].map(m => m[2]);
  assert(colors.length === 2 && colors[0] !== colors[1], `FLEET_KINDS 两类颜色应不同，实测 ${JSON.stringify(colors)}`);
  return colors.join(' / ');
});

check('s7 userMoved 旧坐标走共享 legacyOrbitPoint 只读换算（与单系 2D 同口径）', () => {
  assert(/legacyOrbitPoint/.test(src), 'SystemView 没接 legacyOrbitPoint');
  assert(/plSaved \? legacyOrbitPoint\(planet\.coordinate\.x - sysX, planet\.coordinate\.y - sysY\) : null/.test(src), 'SystemView 没按相对恒星偏移判旧坐标');
  assert(/x: leg \? sysX \+ leg\.x : sysX \+ Math\.cos\(angle\) \* orbitRadius/.test(src), 'x 没走换算结果');
  assert(/y: leg \? sysY \+ leg\.y : sysY \+ Math\.sin\(angle\) \* orbitRadius \* ORBIT_PERSPECTIVE/.test(src), 'y 没走换算结果');
  return 'ok';
});

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
console.log(`\n=== 域内恒星系视图观感 ${results.length - failed.length}/${results.length} 通过 ===`);
process.exit(failed.length ? 1 : 0);
