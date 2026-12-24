#!/usr/bin/env node
/**
 * Node 单元测试：地形笔刷（terrainBrush.js，移植 Terrace Lab LandscapeMapEditor.gd）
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

function makeRegion(cols, rows, spacing, h0 = 30) {
  const h = new Float32Array(cols * rows).fill(h0);
  return { cols, rows, spacing, originX: 0, originY: 0, seaLevel: 20, h };
}
const mid = (r) => ({ x: (r.cols / 2) * r.spacing, z: (r.rows / 2) * r.spacing });

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-brush-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.copyFileSync(path.join(SRC, 'terrainBrush.js'), path.join(tmp, 'terrainBrush.js'));
  const B = await import(pathToFileURL(path.join(tmp, 'terrainBrush.js')).href + '?t=' + Date.now());

  check('B1 raise：中心升高、半径外不动、clamp 生效', () => {
    const r = makeRegion(20, 20, 4.8, 30);
    const st = B.beginStroke(r, mid(r).x, mid(r).z);
    const ok = B.paintStroke(r.h, r, st, { wx: mid(r).x, wz: mid(r).z, tool: 'raise', radius: 12, strength: 10, delta: 0.2 });
    assert(ok, '未生效');
    const center = (10 * 20 + 10);
    const far = (0 * 20 + 0);
    assert(r.h[center] > 30.5, '中心未升高：' + r.h[center]);
    assert(r.h[far] === 30, '半径外被改：' + r.h[far]);
    // clamp：抬到 maxH 不越界
    const st2 = B.beginStroke(r, mid(r).x, mid(r).z);
    for (let i = 0; i < 30; i++) B.paintStroke(r.h, r, st2, { wx: mid(r).x, wz: mid(r).z, tool: 'raise', radius: 20, strength: 100, delta: 0.5, maxH: 40 });
    assert(Math.max(...r.h) <= 40 + 1e-4, '越过 maxH：' + Math.max(...r.h));
  });

  check('B2 lower：中心降低且不低于 minH', () => {
    const r = makeRegion(16, 16, 4.8, 30);
    const st = B.beginStroke(r, mid(r).x, mid(r).z);
    B.paintStroke(r.h, r, st, { wx: mid(r).x, wz: mid(r).z, tool: 'lower', radius: 10, strength: 20, delta: 0.5, minH: 25 });
    assert(r.h[8 * 16 + 8] < 30, '未降低');
    assert(Math.min(...r.h) >= 25 - 1e-4, '低于 minH：' + Math.min(...r.h));
  });

  check('B3 smooth：尖峰被邻域拉平、邻居被抬高', () => {
    const r = makeRegion(15, 15, 4.8, 30);
    r.h[7 * 15 + 7] = 60;
    const st = B.beginStroke(r, 7 * 4.8, 7 * 4.8);
    for (let i = 0; i < 8; i++) {
      B.paintStroke(r.h, r, st, { wx: 7 * 4.8, wz: 7 * 4.8, tool: 'smooth', radius: 12, strength: 8, delta: 0.3 });
    }
    assert(r.h[7 * 15 + 7] < 45, '尖峰未被削平：' + r.h[7 * 15 + 7]);
    assert(r.h[7 * 15 + 8] > 30, '邻居未被填高');
  });

  check('B4 flatten：连续涂抹后逼近落笔点高度', () => {
    const r = makeRegion(15, 15, 4.8, 30);
    for (let i = 0; i < r.h.length; i++) r.h[i] = 30 + (i % 15);
    const hx = 7 * 4.8, hz = 7 * 4.8;
    const st = B.beginStroke(r, hx, hz);
    const target = st.flatten;
    for (let i = 0; i < 12; i++) {
      B.paintStroke(r.h, r, st, { wx: hx, wz: hz, tool: 'flatten', radius: 14, strength: 8, delta: 0.3 });
    }
    let diff = 0, n = 0;
    for (let z = 5; z <= 9; z++) for (let x = 5; x <= 9; x++) { diff += Math.abs(r.h[z * 15 + x] - target); n++; }
    assert(diff / n < 0.8, '未压平到目标高度，平均差 ' + (diff / n));
  });

  check('B5 历史：endStroke → undo/redo、无变化不入栈、上限 64', () => {
    const r = makeRegion(12, 12, 4.8, 30);
    const hist = B.resetHistory({ entries: [], cursor: 0 });
    const st = B.beginStroke(r, 6 * 4.8, 6 * 4.8);
    B.paintStroke(r.h, r, st, { wx: 6 * 4.8, wz: 6 * 4.8, tool: 'raise', radius: 10, strength: 10, delta: 0.3 });
    const patch = B.endStroke(r.h, st);
    assert(patch && patch.before.size > 0 && patch.after.size === patch.before.size, 'patch 结构错');
    B.pushHistory(hist, patch);
    const raised = r.h[6 * 12 + 6];
    assert(B.undo(hist, r.h) && Math.abs(r.h[6 * 12 + 6] - 30) < 1e-6, 'undo 未还原：' + r.h[6 * 12 + 6]);
    assert(B.redo(hist, r.h) && Math.abs(r.h[6 * 12 + 6] - raised) < 1e-6, 'redo 未恢复');
    // 无变化：delta=0 不产生笔画
    const st2 = B.beginStroke(r, 6 * 4.8, 6 * 4.8);
    assert(!B.paintStroke(r.h, r, st2, { wx: 6 * 4.8, wz: 6 * 4.8, tool: 'raise', radius: 10, strength: 10, delta: 0 }), 'delta=0 应无效');
    assert(B.endStroke(r.h, st2) === null, '无变化应返回 null');
    // 上限 64：推 70 条，只留 64，cursor 指向末尾
    for (let i = 0; i < 70; i++) B.pushHistory(hist, patch);
    assert(hist.entries.length === 64 && hist.cursor === 64, '历史上限错：' + hist.entries.length + '/' + hist.cursor);
    assert(B.redo(hist, r.h) === false, '末尾 redo 应为 false');
  });

  check('B6 源码守卫：MIT 署名与上游出处', () => {
    const src = fs.readFileSync(path.join(SRC, 'terrainBrush.js'), 'utf8');
    assert(src.includes('Copyright (c) 2026 BugMaker') && src.includes('MIT License'), '缺 MIT 署名');
    assert(src.includes('vendor/lowpoly-terrain/Scripts/World/LandscapeMapEditor.gd'), '缺上游出处');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' —— ' + r.detail));
  console.log(`\n=== 地形笔刷 ${results.length - bad.length}/${results.length} 通过 ===`);
  process.exitCode = bad.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
