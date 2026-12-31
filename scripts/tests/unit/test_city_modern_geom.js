#!/usr/bin/env node
/**
 * Node 单元测试：现代城生成器基本几何正确性（2026-12-31）
 *
 * 背景（用户 12-31 口径）：地图设计得不好可以接受，但不能有基本错误——
 *   房屋互相卡在一起、路穿过楼、路在水里没有桥、桥断一半（桥止于河心）。
 * 本测试把这几条钉成硬判据，防止改生成器时再退化：
 *   G1 房屋两两不重叠（真实多边形相交面积 > 0.5 m² 即失败）
 *   G2 房屋不落水、不压路（河/湖/道路走廊；路线穿楼也算压路）
 *   G3 过河路段必须是 brunnel=bridge 桥段；桥段端点不能停在河心（可视范围内）
 *   G4 多尺度/多风格/多种子全部满足（300m 若干种子 + 180/520/600m）
 *
 * 用法：node scripts/tests/unit/test_city_modern_geom.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}
function makeInter(pc) {
  const fn = pc.intersection || (pc.default && pc.default.intersection);
  return (a, b) => {
    try {
      const r = fn([a], [b]);
      let s = 0;
      for (const poly of r) for (const ring of poly) s += ringArea(ring);
      return s;
    } catch (e) { return -1; }
  };
}
function aabb(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
  return [x0, y0, x1, y1];
}
const ov = (a, b, m = 0.01) => !(a[2] + m <= b[0] || b[2] + m <= a[0] || a[3] + m <= b[1] || b[3] + m <= a[1]);
function distPtSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy || 1e-9;
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}
function segCross(a, b, c, d) {
  const cr = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cr(a, b, c), d2 = cr(a, b, d), d3 = cr(c, d, a), d4 = cr(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function segInPoly(a, b, poly) {
  for (let i = 0; i < poly.length; i++) if (segCross(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
  return false;
}
function distToPolyline(p, pts) {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, distPtSeg(p, pts[i], pts[i + 1]));
  return d;
}
function riverPoly(rv) {
  const pts = rv.pts, ws = Array.isArray(rv.ws) && rv.ws.length === pts.length ? rv.ws : pts.map(() => rv.w || 16);
  const left = [], right = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-6;
    const nx = -dy / L, ny = dx / L, half = Math.max(1, (ws[i] || 16) / 2);
    left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
    right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
  }
  const ring = left.concat(right.slice().reverse());
  ring.push(ring[0]);
  return ring;
}

function auditDoc(d, interArea, extent) {
  const L = d.layers;
  const parcels = L.parcels || [], roads = L.roads || [], water = L.water || {};
  const bad = { overlap: 0, water: 0, road: 0, wetNoBridge: 0, bridgeHalf: 0, samples: [] };
  const pbb = parcels.map((p) => aabb(p.poly));
  // G1 房屋两两重叠
  for (let i = 0; i < parcels.length; i++) for (let j = i + 1; j < parcels.length; j++) {
    if (!ov(pbb[i], pbb[j])) continue;
    const a = interArea(parcels[i].poly, parcels[j].poly);
    if (a > 0.5) { bad.overlap++; if (bad.samples.length < 4) bad.samples.push('overlap ' + parcels[i].id + ' × ' + parcels[j].id + ' ' + Math.round(a) + 'm²'); }
  }
  // G2a 房屋落水
  const rpolys = (water.rivers || []).map(riverPoly);
  const lakes = (water.lakes || []).map((l) => l.poly);
  for (let i = 0; i < parcels.length; i++) {
    for (const rp of rpolys) { if (interArea(parcels[i].poly, rp) > 0.5) { bad.water++; if (bad.samples.length < 4) bad.samples.push('water ' + parcels[i].id); } }
    for (const lp of lakes) { if (interArea(parcels[i].poly, lp) > 0.5) { bad.water++; if (bad.samples.length < 4) bad.samples.push('lake ' + parcels[i].id); } }
  }
  // G2b 房屋压路 / 路穿楼（路线中心线穿过楼体，或楼顶点进入路面半宽-0.6m）
  for (let i = 0; i < parcels.length; i++) {
    const poly = parcels[i].poly, bb = pbb[i];
    let hit = false;
    for (const rd of roads) {
      const hw = (rd.w || 8) / 2;
      let near = false;
      for (const q of rd.pts) if (q[0] > bb[0] - hw && q[0] < bb[2] + hw && q[1] > bb[1] - hw && q[1] < bb[3] + hw) { near = true; break; }
      if (!near) continue;
      for (let k = 0; k + 1 < rd.pts.length; k++) if (segInPoly(rd.pts[k], rd.pts[k + 1], poly)) { hit = true; break; }
      if (!hit) for (const q of poly) if (distToPolyline(q, rd.pts) < hw - 0.6) { hit = true; break; }
      if (hit) { bad.road++; if (bad.samples.length < 4) bad.samples.push('road ' + parcels[i].id + ' × ' + rd.id); break; }
    }
  }
  // G3 过河路段必须带桥 + 桥段不能停在河心（可视范围内）
  const inRiver = (p, pad = 0) => {
    for (const rv of water.rivers || []) {
      const pts = rv.pts, ws = rv.ws || [];
      let best = Infinity, bw = 16;
      for (let k = 0; k + 1 < pts.length; k++) {
        const dd = distPtSeg(p, pts[k], pts[k + 1]);
        if (dd < best) { best = dd; bw = ws[k] || rv.w || 16; }
      }
      if (best < bw / 2 + pad) return rv;
    }
    return null;
  };
  const vis = (p) => Math.abs(p[0]) <= extent * 0.95 && Math.abs(p[1]) <= extent * 0.95;
  for (const rd of roads) {
    const anyDeep = rd.pts.some((p) => inRiver(p, -1.5));
    if (rd.brunnel === 'bridge') {
      const a = rd.pts[0], b = rd.pts[rd.pts.length - 1];
      if ((vis(a) && inRiver(a, -3)) || (vis(b) && inRiver(b, -3))) {
        bad.bridgeHalf++;
        if (bad.samples.length < 4) bad.samples.push('halfbridge ' + rd.id);
      }
    } else if (anyDeep) {
      bad.wetNoBridge++;
      if (bad.samples.length < 4) bad.samples.push('wet-no-bridge ' + rd.id);
    }
  }
  return bad;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-modern-geom-'));
  for (const f of ['cityModern.js', 'cityParcels.js', 'cityPlan.js', 'cityPlaces.js']) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href + '?t=' + Date.now());
  const M = await imp('cityModern.js');
  let pc = null;
  try { pc = require('polygon-clipping'); } catch (e) { /* 下面报错 */ }
  assert(pc, '缺少 polygon-clipping 依赖');
  const interArea = makeInter(pc);

  check('现代城 300m（12 个种子 × office）：无房屋重叠 / 无落水 / 无压路 / 无桥断', () => {
    const seeds = ['modern-drill', 'modern-packaged', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    let parcels = 0, bridges = 0;
    for (const s of seeds) {
      const d = M.generateModernCity({ seed: s, extent: 300, style: 'office' });
      const bad = auditDoc(d, interArea, 300);
      parcels += d.layers.parcels.length;
      bridges += d.layers.roads.filter((r) => r.brunnel === 'bridge').length;
      assert(bad.overlap === 0, s + ' 房屋重叠 ' + bad.overlap + ' 对：' + bad.samples.join('；'));
      assert(bad.water === 0, s + ' 房屋落水 ' + bad.water + ' 处：' + bad.samples.join('；'));
      assert(bad.road === 0, s + ' 房屋压路 ' + bad.road + ' 处：' + bad.samples.join('；'));
      assert(bad.wetNoBridge === 0, s + ' 过河无桥 ' + bad.wetNoBridge + ' 段：' + bad.samples.join('；'));
      assert(bad.bridgeHalf === 0, s + ' 桥断半截 ' + bad.bridgeHalf + ' 处：' + bad.samples.join('；'));
    }
    return seeds.length + ' 种子 / ' + parcels + ' 栋 / ' + bridges + ' 座桥 · 全部 0 缺陷';
  });

  check('现代城 多尺度 + 多风格（180/300/520/600m；auto/china/europe/industrial/mixed-residential）', () => {
    const cases = [
      ['x2', 180, 'auto'], ['x6', 300, 'china'], ['x7', 300, 'north-america'], ['x8', 300, 'industrial'],
      ['x9', 300, 'mixed-residential'], ['modern-drill', 520, 'office'], ['modern-packaged', 520, 'mixed-residential'],
      ['x1', 520, 'auto'], ['x3', 600, 'office'], ['x4', 600, 'auto'], ['x5', 600, 'europe'],
    ];
    for (const [s, e, st] of cases) {
      const d = M.generateModernCity({ seed: s, extent: e, style: st });
      const bad = auditDoc(d, interArea, e);
      assert(bad.overlap === 0, s + '/' + e + '/' + st + ' 房屋重叠 ' + bad.overlap + '：' + bad.samples.join('；'));
      assert(bad.water === 0, s + '/' + e + '/' + st + ' 房屋落水 ' + bad.water + '：' + bad.samples.join('；'));
      assert(bad.road === 0, s + '/' + e + '/' + st + ' 房屋压路 ' + bad.road + '：' + bad.samples.join('；'));
      assert(bad.wetNoBridge === 0, s + '/' + e + '/' + st + ' 过河无桥 ' + bad.wetNoBridge);
      assert(bad.bridgeHalf === 0, s + '/' + e + '/' + st + ' 桥断半截 ' + bad.bridgeHalf);
    }
    return cases.length + ' 组配置 · 全部 0 缺陷';
  });

  check('老城厢里弄回归：modern-drill 必须有老城厢地块，且其房屋不再两两对撞（12-31 前 165 对）', () => {
    const d = M.generateModernCity({ seed: 'modern-drill', extent: 300, style: 'office' });
    const old = d.layers.parcels.filter((p) => p.kind === 'old');
    assert(old.length >= 60, '应有老城厢里弄房屋，实际 ' + old.length);
    const bad = auditDoc(d, interArea, 300);
    assert(bad.overlap === 0, '重叠 ' + bad.overlap);
    return '老城厢 ' + old.length + ' 栋 · 0 重叠';
  });

  check('过河断桥专项：桥段必须真的跨河（含河内点），且两端都在岸外（可视范围内）', () => {
    for (const [s, e] of [['modern-drill', 300], ['x3', 600], ['x1', 520]]) {
      const d = M.generateModernCity({ seed: s, extent: e, style: 'office' });
      const rv = d.layers.water.rivers[0];
      const half = (rv && rv.w ? rv.w : 34) / 2;
      const distToRiver = (p) => distToPolyline(p, rv.pts);
      const brs = d.layers.roads.filter((r) => r.brunnel === 'bridge');
      assert(brs.length >= 2, s + ' 桥太少：' + brs.length);
      for (const rd of brs) {
        const a = rd.pts[0], b = rd.pts[rd.pts.length - 1];
        const mid = rd.pts[Math.floor(rd.pts.length / 2)];
        assert(distToRiver(mid) < half, s + ' 桥 ' + rd.id + ' 不在河上');
        const visA = Math.abs(a[0]) <= e * 0.95 && Math.abs(a[1]) <= e * 0.95;
        const visB = Math.abs(b[0]) <= e * 0.95 && Math.abs(b[1]) <= e * 0.95;
        if (visA) assert(distToRiver(a) >= half - 1.5, s + ' 桥 ' + rd.id + ' 起点在河心（dist=' + distToRiver(a).toFixed(1) + '）');
        if (visB) assert(distToRiver(b) >= half - 1.5, s + ' 桥 ' + rd.id + ' 终点在河心（dist=' + distToRiver(b).toFixed(1) + '）');
      }
    }
    return '3 组尺度 · 桥段两岸闭合';
  });

  console.log('');
  for (const r of results) console.log((r.ok ? '  ok   ' : '  FAIL ') + r.name + (r.detail ? '  — ' + r.detail : ''));
  const passed = results.filter((r) => r.ok).length;
  console.log('\n=== 现代城基础几何正确性：' + passed + '/' + results.length + ' 通过 ===');
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
