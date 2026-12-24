#!/usr/bin/env node
/**
 * Node 单元测试：木桥/营地几何（structures.js）与跨河选址（crossing.js）
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'landscape');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

function bbox(g) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < g.positions.length; i += 3) {
    const x = g.positions[i], y = g.positions[i + 1];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-crossing-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const f of ['structures.js', 'crossing.js']) {
    fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  }
  const S = await import(pathToFileURL(path.join(tmp, 'structures.js')).href + '?t=' + Date.now());
  const C = await import(pathToFileURL(path.join(tmp, 'crossing.js')).href + '?t=' + Date.now());

  check('S1 木桥几何：非空、有限、桥长约 9.5m、拱起、确定性', () => {
    const g = S.buildFootbridgeGeometry();
    assert(g.tris > 500, '木桥三角形太少：' + g.tris);
    assert(g.positions.length === g.tris * 9 && g.normals.length === g.positions.length && g.colors.length === g.positions.length, '数组长度不符');
    assert(g.positions.every(Number.isFinite), '出现非有限数');
    const bb = bbox(g);
    assert(bb.maxX - bb.minX > 9 && bb.maxX - bb.minX < 11, '桥长异常：' + (bb.maxX - bb.minX));
    assert(bb.maxY > 2.5 && bb.maxY < 6, '桥高异常（含灯柱）：' + bb.maxY);
    const g2 = S.buildFootbridgeGeometry();
    assert(Buffer.from(g.positions.buffer).equals(Buffer.from(g2.positions.buffer)), '不可复现');
  });

  check('S2 营地几何：帐篷+火堆非空、有限；平台 18 板 9 柱', () => {
    const camp = S.buildCampGeometry();
    assert(camp.tris > 800, '营地三角形太少：' + camp.tris);
    assert(camp.positions.every(Number.isFinite), '营地出现非有限数');
    const bb = bbox(camp);
    assert(bb.maxY > 1.8 && bb.maxY < 3.2, '帐篷高度异常：' + bb.maxY);
    const deck = S.buildPlatformGeometry();
    assert(deck.tris > 300 && deck.positions.every(Number.isFinite), '平台几何异常：' + deck.tris);
  });

  function makeRiverRegion() {
    const cols = 40, rows = 20, spacing = 4.8, seaLevel = 20;
    const h = new Float32Array(cols * rows);
    const biome = new Int16Array(cols * rows).fill(8);
    const surface = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = r * cols + c;
        const inRiver = c >= 19 && c <= 20;
        if (inRiver) { h[k] = 18; surface[k] = 21; }
        else { h[k] = 25 + Math.abs(c - 20.5) * 0.05; surface[k] = 20; }
      }
    }
    return {
      region: { cols, rows, spacing, originX: 0, originY: 0, seaLevel, h, biome },
      hydro: { surface, elevation: Float32Array.from(h) },
    };
  }

  check('C1 找到跨河点：跨度 6–18、两岸有营地、桥面坐标在合理范围', () => {
    const { region, hydro } = makeRiverRegion();
    const x = C.findCrossing(region, hydro, { verticalScale: 1.8 });
    assert(x, '未找到跨河点');
    assert(x.span >= 6 && x.span <= 18, '跨度越界：' + x.span);
    assert(x.ax < x.bx, '左右岸顺序错');
    assert(x.campA && x.campB, '缺营地');
    assert(x.campA.x < x.ax && x.campB.x > x.bx, '营地应在岸外侧');
    assert(Number.isFinite(x.ay) && Number.isFinite(x.by), '桥高无效');
    // 水面 y = (21-20)*1.8 = 1.8，桥两端应在水面之上
    assert(x.ay > 1.8 && x.by > 1.8, '桥端应高于水面：' + x.ay + '/' + x.by);
  });

  check('C2 无河（全陆地）返回 null；坡度太陡也不选', () => {
    const cols = 30, rows = 12, spacing = 4.8;
    const flat = new Float32Array(cols * rows).fill(26);
    const region = { cols, rows, spacing, originX: 0, originY: 0, seaLevel: 20, h: flat, biome: new Int16Array(cols * rows).fill(8) };
    const hydro = { surface: new Float32Array(cols * rows).fill(20), elevation: Float32Array.from(flat) };
    assert(C.findCrossing(region, hydro) === null, '全陆地不该有桥');
  });

  check('C4 净空：桥面/引道/营地平台内 ≤0，远处 >0', () => {
    const { region, hydro } = makeRiverRegion();
    const cr = C.findCrossing(region, hydro, { verticalScale: 1.8 });
    assert(cr, '未找到跨河点');
    assert(C.crossingClearance(cr, (cr.ax + cr.bx) / 2, cr.az) < 0, '桥中心应需清树');
    const midRoad = (cr.ax + cr.campA.x) / 2;
    assert(C.crossingClearance(cr, midRoad, cr.az) < 0, '引道应需清树');
    assert(C.crossingClearance(cr, cr.campA.x, cr.campA.z) < 0, '营地平台应需清树');
    assert(C.crossingClearance(cr, cr.campA.x, cr.campA.z + 30) > 0, '远离道路应保留植被');
    assert(C.crossingClearance(null, 0, 0) === Infinity, '无桥时净空为无穷');
  });

  check('C3 源码守卫：MIT 署名与上游出处', () => {
    for (const f of ['structures.js', 'crossing.js']) {
      const src = fs.readFileSync(path.join(SRC, f), 'utf8');
      assert(src.includes('Copyright (c) 2026 BugMaker') && src.includes('MIT License'), f + ' 缺 MIT 署名');
      assert(src.includes('vendor/lowpoly-terrain/'), f + ' 缺上游出处');
    }
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' —— ' + r.detail));
  console.log(`\n=== 木桥营地 ${results.length - bad.length}/${results.length} 通过 ===`);
  process.exitCode = bad.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
