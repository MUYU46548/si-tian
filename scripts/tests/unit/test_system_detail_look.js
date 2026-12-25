#!/usr/bin/env node
/**
 * Node 单元测试：③ SystemDetailView（单系 2D）观感口径（2026-12-25 吸收群星 `星系视图1/2`）
 *
 *   ① 轨道 = **椭圆透视**（与 SystemView 共享 `systemOrbit.ORBIT_PERSPECTIVE` 唯一来源，不许各写一份）
 *   ② 行星公式位 / 新建天体落点 / 拖拽吸附 / 吸附预览 / 双星小轨道 全吃同一个透视系数
 *   ③ 近档轨道**更淡**（老口径 0.30 比中档还亮，与参照图相反）→ ORBIT_RING_ALPHA.near < mid
 *   ④ 轨道环改 ctx.ellipse（正圆 arc 已不存在）；近档刻度沿椭圆
 *   ⑤ 行星名切向按椭圆导数求（不是正圆 atan2(y,x)+π/2）
 *
 * 用法：node scripts/tests/unit/test_system_detail_look.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SV = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'SystemDetailView.vue');
const ORBIT = path.join(ROOT, 'src', 'renderer', 'src', 'composables', 'systemOrbit.js');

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
const orbitSrc = fs.readFileSync(ORBIT, 'utf8');

check('d1 共享透视常量：SystemDetailView 从 systemOrbit 引 ORBIT_PERSPECTIVE，不自写第二份', () => {
  assert(/export const ORBIT_PERSPECTIVE = 0\.\d+;/.test(orbitSrc), 'systemOrbit.js 缺 ORBIT_PERSPECTIVE 唯一来源');
  assert(/import \{[^}]*ORBIT_PERSPECTIVE[^}]*\} from '\.\.\/composables\/systemOrbit'/.test(src), 'SystemDetailView 没从 systemOrbit 引共享透视常量');
  assert(!/const ORBIT_PERSPECTIVE = 0\.\d+;/.test(src), 'SystemDetailView 自己又写了一份 ORBIT_PERSPECTIVE（第二份实现）');
  return 'ok';
});

check('d2 行星公式位 / 新建天体 / 拖拽吸附 / 预览 全吃 ORBIT_PERSPECTIVE', () => {
  assert(/Math\.sin\(angle\) \* orbitRadius \* ORBIT_PERSPECTIVE/.test(src), 'planetLayouts 公式位 y 没乘透视');
  assert(/createBodyAt\(Math\.cos\(angle\) \* orbitRadius, Math\.sin\(angle\) \* orbitRadius \* ORBIT_PERSPECTIVE\)/.test(src), 'createBody 新天体落点没乘透视（落在椭圆外）');
  assert(/wy \/ ORBIT_PERSPECTIVE/.test(src), 'applyOrbitSnap 没把 y 还原回未压扁半径');
  assert(/py \/ ORBIT_PERSPECTIVE/.test(src), 'drawOrbitDragPreview 没把 y 还原回未压扁半径');
  assert(/ctx\.ellipse\(0, 0, snapped, snapped \* ORBIT_PERSPECTIVE/.test(src), '拖拽预览轨道仍是正圆');
  assert(/const by = Math\.sin\(a\) \* 30 \* ORBIT_PERSPECTIVE;/.test(src), '双星小轨道位置没乘透视');
  return 'ok';
});

check('d3 轨道环 = ctx.ellipse；不再用正圆 arc 画轨道环', () => {
  assert(/ctx\.ellipse\(0, 0, r, r \* ORBIT_PERSPECTIVE, 0, 0, Math\.PI \* 2\)/.test(src), 'in drawOrbitRings 缺椭圆轨道');
  const ringBlock = src.slice(src.indexOf('function drawOrbitRings'), src.indexOf('function drawStar'));
  assert(!/ctx\.arc\(0, 0, r,/.test(ringBlock), 'drawOrbitRings 里还有正圆 arc');
  assert(/ctx\.moveTo\(Math\.cos\(a\) \* r, Math\.sin\(a\) \* r \* ORBIT_PERSPECTIVE\)/.test(src), '近档刻度没沿椭圆');
  return 'ok';
});

check('d4 近档轨道更淡：ORBIT_RING_ALPHA.near < mid，且随 scale 再淡', () => {
  const m = src.match(/const ORBIT_RING_ALPHA = \{([\s\S]*?)\};/);
  assert(m, '缺 ORBIT_RING_ALPHA 表');
  const body = m[1];
  const nums = {};
  for (const tier of ['far', 'mid', 'near']) {
    const mm = body.match(new RegExp(tier + ':\\s*\\{\\s*has:\\s*([0-9.]+),\\s*empty:\\s*([0-9.]+)\\s*\\}'));
    assert(mm, `ORBIT_RING_ALPHA.${tier} 解析失败`);
    nums[tier] = { has: Number(mm[1]), empty: Number(mm[2]) };
  }
  assert(nums.near.has < nums.mid.has, `近档 has ${nums.near.has} 应 < 中档 ${nums.mid.has}`);
  assert(nums.near.empty < nums.mid.empty, `近档 empty ${nums.near.empty} 应 < 中档 ${nums.mid.empty}`);
  assert(nums.far.has < nums.mid.has, '远景应比中档淡');
  assert(/const fade = near \? Math\.max\([0-9.]+, 1 - \(scale - 1\.1\) \* [0-9.]+\) : 1;/.test(src), '缺近档随 scale 继续变淡的 fade');
  return `near=${nums.near.has}/${nums.near.empty} mid=${nums.mid.has}/${nums.mid.empty}`;
});

check('d5 行星名切向按椭圆导数（参数角 atan2(y/P, x) + 导数 atan2(P·cos, −sin)）', () => {
  assert(/const pa = Math\.atan2\(planet\.y \/ ORBIT_PERSPECTIVE, planet\.x\);/.test(src), '缺椭圆参数角');
  assert(/const tangent = Math\.atan2\(Math\.cos\(pa\) \* ORBIT_PERSPECTIVE, -Math\.sin\(pa\)\);/.test(src), '切向没按椭圆导数求');
  return 'ok';
});

check('d7 userMoved 旧坐标（椭圆透视前按正圆存的）接共享 legacyOrbitPoint + 只读换算回椭圆（不写盘）', () => {
  assert(/legacyOrbitPoint/.test(src), 'SystemDetailView 没接 legacyOrbitPoint（共享实现）');
  assert(/const probe = saved && !dragging \? legacyOrbitPoint\(px, py\) : null;/.test(src), '缺 probe（拖拽中不能走 legacy 判据）');
  assert(/const ry = probe \? probe\.y : py;/.test(src), '旧坐标没把 y 压回透视（仍掉在椭圆外）');
  assert(/probe \? probe\.radius : Math\.hypot\(px, ry \/ ORBIT_PERSPECTIVE\)/.test(src), 'orbitRadius 没吃换算后的 radius');
  assert(!/function snapOrbitRadius/.test(src), 'SystemDetailView 还留着自己的 snapOrbitRadius（第二份实现）');
  return 'ok';
});

let mod = null;
(async () => {
  // d6 数值自洽：公式位 + ORBIT_PERSPECTIVE 落在椭圆上（(x/r)^2 + (y/(r·P))^2 = 1）
  try {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-detail-look-'));
    fs.copyFileSync(ORBIT, path.join(tmp, 'systemOrbit.js'));
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
    mod = await import(pathToFileURL(path.join(tmp, 'systemOrbit.js')).href + '?t=' + Date.now());
    const P = mod.ORBIT_PERSPECTIVE;
    assert(P > 0.2 && P < 0.7, `ORBIT_PERSPECTIVE 合理区间 0.2~0.7，实际 ${P}`);
    let worst = 0;
    for (let i = 0; i < 12; i++) {
      const { angle, orbitRadius } = mod.planetOrbitLayout(i);
      const x = Math.cos(angle) * orbitRadius;
      const y = Math.sin(angle) * orbitRadius * P;
      worst = Math.max(worst, Math.abs((x / orbitRadius) ** 2 + (y / (orbitRadius * P)) ** 2 - 1));
    }
    assert(worst < 1e-12, `行星落点不在椭圆上：max err=${worst}`);
    results.push({ name: 'd6 数值自洽：12 个公式位落点全在椭圆上', ok: true, detail: `P=${P} maxErr=${worst.toExponential(1)}` });
  } catch (err) {
    results.push({ name: 'd6 数值自洽：12 个公式位落点全在椭圆上', ok: false, detail: (err && err.message) || String(err) });
  }

  // d8 数值自洽：共享 legacyOrbitPoint 把旧圆坐标换算回椭圆（新椭圆坐标 / 轴上坐标不动）
  try {
    assert(mod && typeof mod.legacyOrbitPoint === 'function', 'systemOrbit.js 缺 legacyOrbitPoint（共享实现）');
    const P = mod.ORBIT_PERSPECTIVE;
    const a = mod.legacyOrbitPoint(0, 110);            // 旧圆：半径 110 正下方（标准槽）
    assert(a.legacy === true, '旧圆坐标 (0,110) 应判 legacy');
    assert(Math.abs(a.y - 110 * P) < 1e-9 && Math.abs(a.radius - 110) < 1e-9,
      `旧圆坐标应换算成 y=${110 * P}、r=110，实测 ${JSON.stringify(a)}`);
    const b = mod.legacyOrbitPoint(0, 110 * P);         // 新椭圆坐标：不动
    assert(b.legacy === false && b.y === 110 * P, '新椭圆坐标不该被动');
    const c = mod.legacyOrbitPoint(110, 0);             // 轴上：两种口径一致
    assert(c.legacy === false && c.y === 0, '轴上坐标不该判 legacy');
    const d = mod.legacyOrbitPoint(75 * Math.SQRT1_2, 75 * Math.SQRT1_2); // 旧圆 45°：半径 75 槽
    assert(d.legacy === true && Math.abs(d.radius - 75) < 1e-6, '旧圆 45° 坐标应判 legacy（r≈75）');
    results.push({ name: 'd8 数值自洽：legacyOrbitPoint 旧圆坐标 → 椭圆', ok: true, detail: `(0,110) → y=${a.y.toFixed(2)} r=${a.radius}` });
  } catch (err) {
    results.push({ name: 'd8 数值自洽：legacyOrbitPoint 旧圆坐标 → 椭圆', ok: false, detail: (err && err.message) || String(err) });
  }

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 单系 2D 观感 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
})();
