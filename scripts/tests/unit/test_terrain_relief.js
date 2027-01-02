#!/usr/bin/env node
/**
 * Node 单元测试：地形档新渲染（utils/terrainRaster.js，2027-01-01）
 *
 * 背景：筹划 `sh-20261231-g2a0td` 第一格；样机 `build/round-1232-terrain-redo/sample_terrain_eu4.mjs`
 * 已获用户方向点头（克制版），本模块把它接到产品 ScenarioMap 的“地形”档（height）。
 * 这些是纯函数，错了不会抛异常 —— 只会让地形“看着怪”/又踩旧坑，所以逐条钉在这里：
 *
 *   r1 陆地环掩膜：环内是陆、环外是海；产出尺寸正确、全不透明、两遍逐像素一致（确定性）
 *   r2 环**并集**：省的主环 + 内嵌 extraRing（飞地）→ 环内仍是陆（奇偶规则会把它挖成洞）
 *   r3 没有环时的退路：平滑高度过海平面 + `depression`（盆底 h<20 仍当陆，不画成海）
 *   r4 海色克制版：近岸浅带 → 平海（u≥0.2 即 `FLAT_SEA_RGB`，与画布底色同值）
 *   r5 “立体”开关：opts.shade=1 与 0 的像素必须不同（勾了没反应 = 缺接线）
 *   r6 源码守卫：没有 Math.random（渲染确定性，Spec S-11）
 *   r7 掩膜缓存指纹：数组引用不变恒等；写口替换数组必变（改了省界缓存必须重烘）
 *
 * 用法：node scripts/tests/unit/test_terrain_relief.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
// 产品源码是打包器风格（相对 import 不带 .js）；Node ESM 要扩展名 → 整份拷到 TMP 并补 .js
const TMP = path.join(ROOT, 'build', '_unit-tmp', `terrain-relief-${process.pid}-${Date.now()}`);
fs.cpSync(SRC, TMP, { recursive: true });
{
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g, (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixSpec(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(TMP);
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
}

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

(async () => {
  const T = await import(pathToFileURL(path.join(TMP, 'terrainRaster.js')).href);
  const LM = await import(pathToFileURL(path.join(TMP, 'reliefLandMask.js')).href);
  const { renderTerrainPixels, terrainReliefSeaColor } = T;

  function makeGrid(cols, rows, spacing, hAt) {
    const pts = [];
    const h = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      pts.push([c * spacing, r * spacing]);
      h[r * cols + c] = hAt(c, r);
    }
    return { h, grid: { cellsX: cols, cellsY: rows, spacing, points: pts } };
  }
  // 世界坐标 → 输出像素（与 buildHeightmapRaster 的包围盒口径同：格点包围盒 ± 一格）
  function pxOf(out, wx, wy) {
    const sx = Math.floor((wx - out.minX) * out.ppu);
    const sy = Math.floor((wy - out.minY) * out.ppu);
    assert(sx >= 0 && sx < out.w && sy >= 0 && sy < out.h, `像素越界 (${wx},${wy})`);
    const p = (sy * out.w + sx) * 4;
    return [out.rgba[p], out.rgba[p + 1], out.rgba[p + 2], out.rgba[p + 3]];
  }
  const blueish = (rgb) => rgb[2] > rgb[0] + 8 && rgb[2] >= rgb[1];

  // 12×9 格 / spacing 20 → 世界 0..220 × 0..160；包围盒 = [-20,260]×[-20,180]（260×200）
  const hm = makeGrid(12, 9, 20, (c, r) => (c >= 3 && c <= 8 && r >= 2 && r <= 6) ? 30 + (c - 3) * 8 + (r - 2) * 4 : 12);
  // 人工陆地环（矩形，含几格 h=12 的“海格”→ 证明矢量环优先于 h 阈值）
  const ring = [[40, 30], [180, 30], [180, 130], [40, 130]];
  const ringOpts = { bakeWidth: 130, landRings: [ring], landKey: 'r1' };
  const out1 = renderTerrainPixels(hm, ringOpts);
  const out1b = renderTerrainPixels(hm, ringOpts);

  check('r1 陆地环掩膜：环内是陆、环外是海；尺寸/不透明/确定性', () => {
    assert(out1 && out1.w === 130 && out1.h === 100, `输出尺寸错：${out1 && out1.w}×${out1 && out1.h}`);
    // 世界 (10,10)：环外 → 海色（蓝）
    const sea = pxOf(out1, 10, 10);
    assert(blueish(sea), `环外应是海色，实际 rgb=${sea.slice(0, 3)}`);
    // 世界 (110,80)：环内 → 陆色（HYPSO 色带，非蓝）
    const land = pxOf(out1, 110, 80);
    assert(!blueish(land), `环内应是陆色，实际 rgb=${land.slice(0, 3)}`);
    // 世界 (40..60 的格子 c=2 本来是 h=12 的海格）—— 环把它盖成陆
    const c2 = pxOf(out1, 50, 80);
    assert(!blueish(c2), `矢量环应优先于 h 阈值（c=2 那块仍是海色 rgb=${c2.slice(0, 3)}）`);
    // 世界 (200,80)：c=10 格 h=60 但环外 → 仍按海画（环说了算）
    const outside = pxOf(out1, 200, 80);
    assert(blueish(outside), `环外高格仍应画海（实际 rgb=${outside.slice(0, 3)}）`);
    for (let i = 3; i < out1.rgba.length; i += 4) assert(out1.rgba[i] === 255, `第 ${i >> 2} 像素透明`);
    // r6 确定性：同一输入两遍逐像素一致
    assert(out1.rgba.length === out1b.rgba.length, '两遍尺寸不一致');
    for (let i = 0; i < out1.rgba.length; i++) assert(out1.rgba[i] === out1b.rgba[i], `两遍像素不同（index ${i}）`);
    return `环内 rgb=${land.slice(0, 3).join(',')} / 环外 rgb=${sea.slice(0, 3).join(',')}；不透明 ${out1.w * out1.h} 像素`;
  });

  check('r2 环并集：主环 + 内嵌 extraRing（飞地）→ 环内仍是陆、不是洞', () => {
    // 大环 [40..180] 里再套一个 [90..140] 的小环（像省的 extraRings 落在主环里面）
    const inner = [[90, 60], [140, 60], [140, 110], [90, 110]];
    const out = renderTerrainPixels(hm, { bakeWidth: 130, landRings: [ring, inner], landKey: 'r2' });
    const p = pxOf(out, 115, 85);   // 小环内（奇偶规则会判成洞 → 海色）
    assert(!blueish(p), `内嵌环里应是陆（并集），实际 rgb=${p.slice(0, 3)}`);
    return `内嵌环像素 rgb=${p.slice(0, 3).join(',')}（不是海）`;
  });

  // 13×13 / spacing 20：7×7 陆（h=35）里挖一个 3×3 的盆底（h=12 + depression=1）
  const hmB = makeGrid(13, 13, 20, (c, r) => {
    if (c >= 3 && c <= 9 && r >= 3 && r <= 9) return (c >= 5 && c <= 7 && r >= 5 && r <= 7) ? 12 : 35;
    return 12;
  });
  check('r3 没有环时的退路：高度阈值 + depression（盆底当陆、不画成海）', () => {
    const dep = new Uint8Array(13 * 13);
    for (let r = 5; r <= 7; r++) for (let c = 5; c <= 7; c++) dep[r * 13 + c] = 1;
    const hmDep = { h: hmB.h, grid: hmB.grid, depression: dep };
    const withDep = renderTerrainPixels(hmDep, { bakeWidth: 140 });
    const noDep = renderTerrainPixels(hmB, { bakeWidth: 140 });
    // 盆底中心：c=6,r=6 → 世界 (120,120)
    const pDep = pxOf(withDep, 120, 120);
    const pNo = pxOf(noDep, 120, 120);
    assert(!blueish(pDep), `有 depression 时盆底应是陆地浅色，实际 rgb=${pDep.slice(0, 3)}`);
    assert(blueish(pNo), `没 depression 时中心低格应是海色（对照），实际 rgb=${pNo.slice(0, 3)}`);
    // 纯陆格（c=3,r=3 → 世界 60,60）两种情形都应是陆
    assert(!blueish(pxOf(noDep, 60, 60)), '纯陆地格被画成海了');
    return `盆底 rgb=${pDep.slice(0, 3).join(',')} / 无 depression 对照 rgb=${pNo.slice(0, 3).join(',')}`;
  });

  check('r4 海色克制版：近岸浅带 → 平海（u≥0.2 = FLAT_SEA_RGB）', () => {
    const s0 = terrainReliefSeaColor(0), s02 = terrainReliefSeaColor(0.2), s1 = terrainReliefSeaColor(1);
    assert(s0[2] > s0[0] + 40, `近岸色应是蓝（实际 ${s0}）`);
    assert(s0[0] >= 70 && s0[0] <= 84, `u=0 应是近岸 [78,118,148]，实际 ${s0}`);
    assert(Math.abs(s02[0] - 36) < 1e-6 && Math.abs(s02[1] - 69) < 1e-6 && Math.abs(s02[2] - 95) < 1e-6,
      `u=0.2 应收敛到平海 [36,69,95]，实际 ${s02}`);
    assert(s1[0] === s02[0] && s1[1] === s02[1] && s1[2] === s02[2], 'u=1 应仍是平海');
    return `u=0 → ${s0.map((v) => v.toFixed(0)).join(',')}；u≥0.2 → ${s02.join(',')}`;
  });

  check('r5 “立体”开关：opts.shade=1 与 0 的像素必须不同', () => {
    const a = renderTerrainPixels(hm, { bakeWidth: 130, landRings: [ring], landKey: 'r5', shade: 0 });
    const b = renderTerrainPixels(hm, { bakeWidth: 130, landRings: [ring], landKey: 'r5', shade: 1 });
    let n = 0;
    for (let i = 0; i < a.rgba.length; i += 4) {
      if (a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1] || a.rgba[i + 2] !== b.rgba[i + 2]) n++;
    }
    assert(n > a.w * a.h * 0.02, `shade 开关几乎没影响画布（只差 ${n} 像素）——勾了没反应的坑`);
    return `${n} 个像素随“立体”变化`;
  });

  check('r6 源码守卫：没有 Math.random（确定性，Spec S-11）', () => {
    const src = fs.readFileSync(path.join(SRC, 'terrainRaster.js'), 'utf8');
    assert(!/Math\s*\.\s*random/.test(src), 'terrainRaster.js 里出现 Math.random');
    return '无 Math.random';
  });

  check('r7 掩膜缓存指纹：同引用恒等、换数组必变', () => {
    const prov = (i, extra) => ({
      id: `p${i}`, kind: 'land',
      points: [{ x: i, y: 0 }, { x: i + 1, y: 0 }, { x: i + 1, y: 1 }],
      ...(extra ? { extraRings: [{ points: [{ x: i + 2, y: 0 }, { x: i + 2, y: 0.5 }, { x: i + 3, y: 0.5 }] }] } : {}),
    });
    const terrain = Array.from({ length: 8 }, (_, i) => prov(i));
    const feats = [];
    const bm = { terrain, landFeatures: feats };
    const k1 = LM.reliefLandRingsKey(bm);
    const k2 = LM.reliefLandRingsKey({ terrain, landFeatures: feats });
    assert(k1 === k2, `同数组引用应恒等：${k1} ≠ ${k2}`);
    const terrain2 = Array.from({ length: 8 }, (_, i) => prov(i));   // 写口整体换数组
    const k3 = LM.reliefLandRingsKey({ terrain: terrain2, landFeatures: feats });
    assert(k3 !== k1, `terrain 换数组后指纹应变（还是 ${k1}）`);
    const feat = [{ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }];
    const sparse = { terrain: terrain.slice(0, 3), landFeatures: feat };
    const k4 = LM.reliefLandRingsKey(sparse);
    assert(k4.startsWith('features:'), `稀疏省图应走 features，实际 ${k4}`);
    assert(LM.reliefLandRingsKey({ terrain: sparse.terrain, landFeatures: feat }) === k4, 'features 数组同引用应恒等');
    return `${k1} → ${k3}`;
  });

  check('r8 软钳制（问卷 1232 S2=C）：默认软 vs 硬(0) 有像素差、确定性、开关进缓存键', () => {
    assert(typeof T.lightSoftW === 'function', '缺 lightSoftW 导出');
    assert(Math.abs(T.lightSoftW() - 0.12) < 1e-9, `默认柔度应为 0.12，实测 ${T.lightSoftW()}`);
    globalThis.window = { __SITIAN_LIGHT_SOFT__: 0 };
    try { assert(T.lightSoftW() === 0, '排障口 0 没认成硬夹'); } finally { delete globalThis.window; }
    globalThis.window = { __SITIAN_LIGHT_SOFT__: 0.3 };
    try { assert(T.lightSoftW() === 0.3, '排障口 0.3 没认'); } finally { delete globalThis.window; }
    const opts = { bakeWidth: 130, landRings: [ring], landKey: 'r8', shade: 0 };
    let hard;
    globalThis.window = { __SITIAN_LIGHT_SOFT__: 0 };
    try { hard = renderTerrainPixels(hm, opts); } finally { delete globalThis.window; }
    const soft1 = renderTerrainPixels(hm, opts);
    const soft2 = renderTerrainPixels(hm, opts);
    let diff = 0, sd = 0;
    for (let i = 0; i < soft1.rgba.length; i += 4) {
      if (soft1.rgba[i] !== soft2.rgba[i] || soft1.rgba[i + 1] !== soft2.rgba[i + 1] || soft1.rgba[i + 2] !== soft2.rgba[i + 2]) sd++;
      if (soft1.rgba[i] !== hard.rgba[i] || soft1.rgba[i + 1] !== hard.rgba[i + 1] || soft1.rgba[i + 2] !== hard.rgba[i + 2]) diff++;
    }
    assert(sd === 0, `软钳制不确定（${sd} 像素两遍不同）`);
    assert(diff > 0, '软钳制 vs 硬夹 0 像素差 —— 没接上');
    return `软/硬差异 ${diff} 像素 · 两遍逐像素一致`;
  });

  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n=== 地形档新渲染 ${passed}/${results.length} 通过 ===`);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
