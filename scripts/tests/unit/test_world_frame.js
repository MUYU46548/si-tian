#!/usr/bin/env node
/**
 * Node 单元测试：正式地图图幅边界 + 相机 clamp（2026-12-19，问卷 M1=A / P1=A）
 *
 * 用户原话：“地图好像从来没有一个可见的正式的边界……南北极总不能无限制顶上去吧？”
 *
 * 判据（纯函数 + 源码闸门，Node 直接跑）：
 *   w1 图幅矩形：有 heightmap 格点阵 → 按 spacing 取整的整幅矩形（不是陆地包围盒）
 *   w2 图幅矩形回落：没有 heightmap → 地形（含 extraRings）包围盒；空图返回 null
 *   w3 相机 clamp（图幅小于视口）：地图整块留在视口内，拖不走
 *   w4 相机 clamp（图幅大于视口）：视口整块留在图幅内，看不到图外海面
 *   w5 源码闸门：背景层画正式图框 + 南北极线；move/onWheel clamp；fitToView 用正式图幅
 *
 * 用法：node scripts/tests/unit/test_world_frame.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCEN = path.join(ROOT, 'src', 'renderer', 'src', 'scenario');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function near(a, b, msg) { if (!(Math.abs(a - b) <= 1e-6)) throw new Error(`${msg}: 期望 ${b}，实际 ${a}`); }

(async () => {
  const W = await import(pathToFileURL(path.join(SCEN, 'worldFrame.js')).href);

  check('w1 图幅矩形：有 heightmap 格点阵 → 按 spacing 取整的整幅矩形', () => {
    const pts = [];
    for (let row = 0; row < 4; row++) for (let col = 0; col < 5; col++) pts.push([10, 5]);
    const bm = { heightmap: { grid: { cellsX: 5, cellsY: 4, spacing: 10, points: pts } } };
    // 点故意只取格心范围（5..45 / 5..35），矩形应扩成格边 0..50 / 0..40
    bm.heightmap.grid.points = [[5, 5], [44, 34], [15, 20]];
    const r = W.mapWorldRect(bm);
    assert(r, '没算出图幅矩形');
    near(r.minX, 0, 'minX'); near(r.minY, 0, 'minY');
    near(r.maxX, 50, 'maxX'); near(r.maxY, 40, 'maxY');
    return `[0,0,50,40]（格点 5..44 / 5..34 → 取整到格边）`;
  });

  check('w2 图幅矩形回落：无 heightmap → 地形（含 extraRings）包围盒；空图 null', () => {
    const bm = {
      terrain: [
        { points: [{ x: 10, y: 20 }, { x: 100, y: 60 }], extraRings: [{ points: [{ x: 5, y: 4 }, { x: 110, y: 70 }] }] },
      ],
    };
    const r = W.mapWorldRect(bm);
    assert(r, '地形回落没算出矩形');
    near(r.minX, 5, 'minX'); near(r.minY, 4, 'minY'); near(r.maxX, 110, 'maxX'); near(r.maxY, 70, 'maxY');
    assert(W.mapWorldRect({ terrain: [] }) === null, '空地形应返回 null');
    assert(W.mapWorldRect(null) === null, 'null 底图应返回 null');
    return '[5,4,110,70] · 空图 null';
  });

  check('w3 相机 clamp：图幅小于视口 → 地图整块留在视口内，拖不走', () => {
    const rect = { minX: 0, minY: 0, maxX: 100, maxY: 80 };
    // 地图 100px 宽、视口 800px：cameraX ∈ [0, 700]
    let c = W.clampCameraRect(9999, 9999, 1, 800, 600, rect);
    near(c.x, 700, 'right clamp'); near(c.y, 520, 'bottom clamp');
    c = W.clampCameraRect(-999, -999, 1, 800, 600, rect);
    near(c.x, 0, 'left clamp'); near(c.y, 0, 'top clamp');
    c = W.clampCameraRect(300, 200, 1, 800, 600, rect);
    near(c.x, 300, '中间不动'); near(c.y, 200, '中间不动');
    return 'x∈[0,700] · y∈[0,520]';
  });

  check('w4 相机 clamp：图幅大于视口 → 视口整块留在图幅内（看不到图外）', () => {
    const rect = { minX: 0, minY: 0, maxX: 1600, maxY: 1000 };
    // scale=1：图 1600×1000、视口 1080×750 → camX∈[1080-1600, 0]=[-520,0]
    let c = W.clampCameraRect(500, 500, 1, 1080, 750, rect);
    near(c.x, 0, 'x hi'); near(c.y, 0, 'y hi');
    c = W.clampCameraRect(-9999, -9999, 1, 1080, 750, rect);
    near(c.x, -520, 'x lo'); near(c.y, -250, 'y lo');
    c = W.clampCameraRect(-200, -100, 1, 1080, 750, rect);
    near(c.x, -200, '中间不动'); near(c.y, -100, '中间不动');
    assert(W.clampCameraRect(1, 2, 0, 1080, 750, rect).x === 1, '非法 scale 应原样返回');
    return 'x∈[-520,0] · y∈[-250,0]';
  });

  check('w5 源码闸门：背景画框/极点 + 三处 clamp + fitToView 用正式图幅', () => {
    const bg = fs.readFileSync(path.join(SCEN, 'layers', 'background.js'), 'utf8').replace(/\r\n/g, '\n');
    const mv = fs.readFileSync(path.join(SCEN, 'interaction', 'move.js'), 'utf8').replace(/\r\n/g, '\n');
    const hp = fs.readFileSync(path.join(SCEN, 'interaction', 'helpers.js'), 'utf8').replace(/\r\n/g, '\n');
    assert(/mapWorldRect\(view\.baseMap\)/.test(bg), '背景层没按正式图幅画框');
    assert(/OUTSIDE_MAP_CSS/.test(bg) && /strokeRect\(/.test(bg), '背景层没有图外底色/四边图框');
    assert(/POLE_STROKE/.test(bg) && /fillText\('北极'/.test(bg) && /fillText\('南极'/.test(bg), '背景层没有南北极线/标识');
    assert(/mapScope\)\s*===\s*1/.test(bg) && /if \(!isGlobal\)/.test(bg),
      '南北极线/标识没有按 mapScope === 1 门控（局部地图会被标成北极/南极）');
    assert(/clampCameraRect\(/.test(mv), 'move.js 平移没有 clamp');
    assert(/clampCameraRect\(/.test(hp), 'helpers.onWheel 缩放没有 clamp');
    assert(/const box = mapWorldRect\(baseMap\.value\) \|\| terrainBBox\(/.test(hp), 'fitToView 没改用正式图幅矩形');
    assert(/view\.baseMap/.test(bg), '背景层拿不到 baseMap');
    return '图框+极点 / move / onWheel / fitToView';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 地图图幅边界 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('用例自身崩溃：', e && e.stack ? e.stack : e); process.exit(1); });
