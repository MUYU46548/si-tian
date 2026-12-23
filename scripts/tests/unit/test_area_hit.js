#!/usr/bin/env node
/**
 * Node 单元测试：areaHit.js（区域对象命中/几何测量纯函数）
 *
 * 覆盖：点到线段距离、折线最近线段（含加点下标）、折线顶点命中（取最近、阈值）、
 *       文本宽度估值（CJK 1em / 其余 0.56em）、文本包围盒命中。
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function pickTmpRoot() {
  const cands = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : ''];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-areahit-'));
  fs.copyFileSync(path.join(SRC_DIR, 'areaHit.js'), path.join(tmp, 'areaHit.js'));
  fs.mkdirSync(path.join(tmp, 'ofmp'), { recursive: true });
  fs.copyFileSync(path.join(SRC_DIR, 'ofmp', 'line-math.js'), path.join(tmp, 'ofmp', 'line-math.js'));
  fs.copyFileSync(path.join(SRC_DIR, 'ofmp', 'simplify.js'), path.join(tmp, 'ofmp', 'simplify.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const H = await import(pathToFileURL(path.join(tmp, 'areaHit.js')).href + '?t=' + Date.now());
  const S = await import(pathToFileURL(path.join(tmp, 'ofmp', 'simplify.js')).href + '?t=' + Date.now());

  check('distPointToSegment：垂距 + 投影参数 + 最近点', () => {
    const r = H.distPointToSegment(5, 3, 0, 0, 10, 0);
    assert(near(r.dist, 3) && near(r.t, 0.5) && near(r.x, 5) && near(r.y, 0), `错：${JSON.stringify(r)}`);
  });

  check('distPointToSegment：端点外夹到 0/1（不外推）', () => {
    const a = H.distPointToSegment(-5, 0, 0, 0, 10, 0);
    assert(near(a.dist, 5) && a.t === 0 && a.x === 0, `左端外错：${JSON.stringify(a)}`);
    const b = H.distPointToSegment(20, 8, 0, 0, 10, 0);
    assert(near(b.dist, Math.hypot(10, 8)) && b.t === 1 && b.x === 10, `右端外错：${JSON.stringify(b)}`);
  });

  check('nearestPolylineSegment：取最近的一段并给出下标/最近点', () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    const r = H.nearestPolylineSegment(pts, 100, 60);
    assert(r && r.index === 1 && near(r.dist, 0) && near(r.x, 100) && near(r.y, 60), `错：${JSON.stringify(r)}`);
    const r2 = H.nearestPolylineSegment(pts, 40, 5);
    assert(r2 && r2.index === 0 && near(r2.dist, 5) && near(r2.t, 0.4), `错：${JSON.stringify(r2)}`);
  });

  check('nearestPolylineSegment：超出 maxDist 返回 null；点数不足返回 null', () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    assert(H.nearestPolylineSegment(pts, 50, 20, 8) === null, '超阈值应返回 null');
    assert(H.nearestPolylineSegment(pts, 50, 20, 20) !== null, '刚好在阈值应命中');
    assert(H.nearestPolylineSegment([{ x: 0, y: 0 }], 0, 0) === null, '单点应返回 null');
  });

  check('nearestPolylineSegment：加点插入下标 = 线段起点 + 1', () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    const seg = H.nearestPolylineSegment(pts, 50, 1, 5);
    const next = pts.map(p => ({ ...p }));
    next.splice(seg.index + 1, 0, { x: seg.x, y: seg.y });
    assert(next.length === 4 && near(next[1].x, 50) && near(next[1].y, 0), `插入错：${JSON.stringify(next)}`);
  });

  check('hitPolylineVertex：两个顶点都在半径内时取最近的', () => {
    const pts = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 100, y: 0 }];
    const r = H.hitPolylineVertex(pts, 4, 0, 10);
    assert(r && r.index === 1 && near(r.dist, 1), `错：${JSON.stringify(r)}`);
  });

  check('hitPolylineVertex：稠密折线按相邻间距封顶（线段中点不被吞成顶点）', () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }];
    assert(H.hitPolylineVertex(pts, 5, 0, 8) === null, '正中（5,0）应不命中（gap 10 → 封顶 4.5）');
    const a = H.hitPolylineVertex(pts, 1.5, 0, 8);
    assert(a && a.index === 0, '贴近顶点 (1.5,0) 应命中 index 0');
    const dense = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }];
    assert(H.hitPolylineVertex(dense, 2, 0, 8) === null, '密段中点（2,0）应不命中（gap 4 → 封顶 1.8）');
    const b = H.hitPolylineVertex(dense, 0.5, 0, 8);
    assert(b && b.index === 0, '密段贴顶点 (0.5,0) 应命中');
  });

  check('hitPolylineVertex：超出半径返回 null', () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    assert(H.hitPolylineVertex(pts, 50, 0, 10) === null, '应返回 null');
    assert(H.hitPolylineVertex([], 0, 0, 10) === null, '空数组应返回 null');
  });

  check('estimateTextWidth：CJK 1em / 其余 0.56em', () => {
    assert(near(H.estimateTextWidth('中文', 16), 32), `中文错：${H.estimateTextWidth('中文', 16)}`);
    assert(near(H.estimateTextWidth('ab', 16), 17.92), `拉丁错：${H.estimateTextWidth('ab', 16)}`);
    assert(H.estimateTextWidth('', 16) === 0, '空串应为 0');
    assert(near(H.estimateTextWidth('A中', 10), 15.6), `混合错：${H.estimateTextWidth('A中', 10)}`);
  });

  check('hitTextLabel：中心命中、边缘外不中、pad 外扩生效', () => {
    const label = { text: '丰竹镇', x: 100, y: 200, fontSize: 20 };
    assert(H.hitTextLabel(label, 100, 200) === true, '中心应命中');
    assert(H.hitTextLabel(label, 100 + 30, 200) === true, '刚好字宽边应命中（3×20/2=30）');
    assert(H.hitTextLabel(label, 100 + 31, 200) === false, '字宽外 1 应不中');
    assert(H.hitTextLabel(label, 100 + 33, 200, 3) === true, 'pad 3 应外扩命中');
    assert(H.hitTextLabel(label, 100, 200 + 20) === false, '纵向超界应不中');
    assert(H.hitTextLabel(label, 100, 200 + 12) === true, '纵向 0.6*20=12 边界应命中');
  });

  check('OFMP simplifyPolylinePoints：纯 JS 回退简化冗余控制点', () => {
    const line = [0, 10, 20, 30, 40, 50].map(x => ({ x, y: 0 }));
    const r = S.simplifyPolylinePoints(line, 1);
    assert(r.length === 2 && r[0].x === 0 && r[1].x === 50, `直线简化错：${JSON.stringify(r)}`);
    const zig = [{ x: 0, y: 0 }, { x: 10, y: 3 }, { x: 20, y: 20 }, { x: 30, y: 3 }, { x: 40, y: 0 }];
    const r2 = S.simplifyPolylinePoints(zig, 5);
    assert(r2.length === 3 && r2[1].x === 20 && r2[1].y === 20, `折线简化应保留拐点又去冗余：${JSON.stringify(r2)}`);
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✅ ' : '❌ ') + r.name + (r.detail ? ' — ' + r.detail : ''));
  console.log(`\n=== areaHit：${results.length - bad.length}/${results.length} 通过 ===`);
  process.exit(bad.length === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(2); });
