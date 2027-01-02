#!/usr/bin/env node
/**
 * Node 单元测试：生成器几何三件（2027-01-02，编辑器前置卷）
 *   ① 断头路：路端头（非出框 / 非贴城墙城门桥头 / 非挨着别的路）= 0
 *   ② 桥衔接：路面落在水里的段必须有整跨桥盖住 = 0 未架桥；桥头落水 = 0；桥-桥相交 = 0
 *   ③ POI 厚度：整城视野下 POI 徽章直径 ≥ 16px（24px 底 × icon-size）、icon-padding ≤ 3、POI 文字标注 minzoom ≤ 17.2
 *   另：同 seed 两次生成逐字节一致（修补确定性）；修补统计写进 meta.geomFix
 *
 * 用法：node scripts/tests/unit/test_city_geom_fix.js
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const FILES = [
  'cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js',
  'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityBezier.js', 'cityAncientMap.js',
  'cityEdit.js', 'cityProject.js', 'canvasIcon.js', 'cityDocRender.js',
  'normalizeId.js', 'planetClasses.js', 'planetPalettes.js', 'projectSchema.js',
];

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2; t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}
function distPolyline(pts, p) { let d = 1e9; for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, segDist(p, pts[i], pts[i + 1])); return d; }
function inPoly(poly, x, y) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if (((a[1] > y) !== (b[1] > y)) && (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])) c = !c; } return c; }
function bandPolys(rivers) {
  const out = [];
  for (const rv of rivers || []) {
    if (!Array.isArray(rv.pts) || rv.pts.length < 2) continue;
    const pts = rv.pts; const ws = Array.isArray(rv.ws) && rv.ws.length === pts.length ? rv.ws : pts.map(() => rv.w || 16);
    const left = [], right = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1]; const L = Math.hypot(dx, dy) || 1e-9;
      const nx = -dy / L, ny = dx / L; const half = Math.max(1, (ws[i] || 16) / 2);
      left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]); right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
    }
    out.push(left.concat(right.reverse()));
  }
  return out;
}
function segInt(p1, p2, p3, p4) {
  const rx = p2[0] - p1[0], ry = p2[1] - p1[1], sx = p4[0] - p3[0], sy = p4[1] - p3[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((p3[0] - p1[0]) * sy - (p3[1] - p1[1]) * sx) / den;
  const u = ((p3[0] - p1[0]) * ry - (p3[1] - p1[1]) * rx) / den;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}
const bp = (b) => (b.kind === 'pair' ? [b.a, b.b] : b.pts);

function audit(doc) {
  const L = doc.layers; const hw = doc.frame.w / 2, hh = doc.frame.h / 2;
  const roads = L.roads || [];
  const waters = bandPolys(L.water.rivers).concat((L.water.lakes || []).map((lk) => lk.poly));
  const wall = L.walls && L.walls[0];
  const gates = wall ? (wall.gates || []) : [];
  const bridgeEnds = [];
  for (const b of L.bridges || []) { if (b.kind === 'pair') bridgeEnds.push(b.a, b.b); else if (Array.isArray(b.pts)) bridgeEnds.push(b.pts[0], b.pts[b.pts.length - 1]); }
  let dead = 0;
  for (const r of roads) {
    if (!Array.isArray(r.pts) || r.pts.length < 2) continue;
    for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) {
      let ok = Math.abs(p[0]) >= hw - 1.5 || Math.abs(p[1]) >= hh - 1.5;
      if (!ok && wall && Array.isArray(wall.loop)) {
        let d = 1e9; for (let i = 0; i < wall.loop.length; i++) d = Math.min(d, segDist(p, wall.loop[i], wall.loop[(i + 1) % wall.loop.length]));
        if (d <= 1.2 + (wall.thick || 2) / 2) ok = true;
      }
      if (!ok) for (const g of gates) if (Math.hypot(g.x - p[0], g.y - p[1]) <= 5) { ok = true; break; }
      if (!ok) for (const be of bridgeEnds) if (Math.hypot(be[0] - p[0], be[1] - p[1]) <= 1.5) { ok = true; break; }
      if (!ok) for (const r2 of roads) { if (r2 === r) continue; if (distPolyline(r2.pts, p) <= 0.8) { ok = true; break; } }
      if (!ok) dead++;
    }
  }
  let wetSegs = 0, wetUnbridged = 0;
  const bridgeSegs = [];
  for (const b of L.bridges || []) { const q = bp(b); if (Array.isArray(q)) bridgeSegs.push(q); }
  for (const r of roads) {
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const a = r.pts[i], b = r.pts[i + 1]; const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (!waters.some((w) => inPoly(w, mid[0], mid[1]))) continue;
      wetSegs++;
      let covered = false;
      for (const bs of bridgeSegs) if (distPolyline(bs, mid) <= Math.max(2.5, (r.w || 4) * 0.6)) { covered = true; break; }
      if (!covered) wetUnbridged++;
    }
  }
  let endsInWater = 0;
  for (const b of L.bridges || []) {
    const q = bp(b); if (!Array.isArray(q)) continue;
    for (const e of [q[0], q[q.length - 1]]) {
      if (!e) continue;
      if (Math.abs(e[0]) >= hw - 0.8 || Math.abs(e[1]) >= hh - 0.8) continue; // 桥出画幅不算落水
      if (waters.some((w) => inPoly(w, e[0], e[1]))) endsInWater++;
    }
  }
  let cross = 0;
  const B = L.bridges || [];
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    const A = bp(B[i]), C = bp(B[j]); if (!Array.isArray(A) || !Array.isArray(C)) continue;
    let hit = false;
    for (let a = 0; a + 1 < A.length && !hit; a++) for (let c = 0; c + 1 < C.length && !hit; c++) if (segInt(A[a], A[a + 1], C[c], C[c + 1])) hit = true;
    if (hit) cross++;
  }
  return { dead, wetSegs, wetUnbridged, endsInWater, cross, roads: roads.length, bridges: B.length };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-geomfix-'));
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  const ASSETS = path.join(ROOT, 'src', 'renderer', 'src', 'assets');
  fs.copyFileSync(path.join(ASSETS, 'modernBrightStyle.json'), path.join(tmp, 'modernBrightStyle.json'));
  let mm = fs.readFileSync(path.join(SRC, 'cityModernMap.js'), 'utf8');
  mm = mm.replace("from '../assets/modernBrightStyle.json'", "from './modernBrightStyle.json' with { type: 'json' }");
  fs.writeFileSync(path.join(tmp, 'cityModernMap.js'), mm);
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href + '?t=' + Date.now());
  const D = await imp('cityDoc.js');
  const AM = await imp('cityAncientMap.js');
  const results = [];
  const check = (name, fn) => { try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); } catch (e) { results.push({ name, ok: false, detail: (e && e.message) || String(e) }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };

  const samples = [
    ['石城 aurelia 520m', { seed: 'aurelia', extent: 260, roadSep: 60, era: 'stone', pop: 1 }],
    ['石城 梓坂城 600m', { seed: '梓坂城', extent: 300, roadSep: 60, era: 'stone', pop: 1, name: '梓坂城' }],
    ['现代城 aurelia 600m', { seed: 'aurelia-mod', extent: 300, roadSep: 60, era: 'modern', style: 'office', pop: 1 }],
  ];

  check('① 断头路：三种子路端头都有着落（出框 / 城墙城门桥头 / 接上别的路）', () => {
    const parts = [];
    for (const [label, input] of samples) {
      const a = audit(D.generateCityDoc(input));
      assert(a.dead === 0, `${label} 仍有断头端 ${a.dead} 个`);
      parts.push(`${label} ${a.roads} 路/0 断头`);
    }
    return parts.join(' · ');
  });

  check('② 桥衔接：水面湿段全有桥、桥头全在岸上、桥-桥相交 0', () => {
    const parts = [];
    for (const [label, input] of samples) {
      const a = audit(D.generateCityDoc(input));
      assert(a.wetUnbridged === 0, `${label} 湿段未架桥 ${a.wetUnbridged}/${a.wetSegs}`);
      assert(a.endsInWater === 0, `${label} 桥头落水 ${a.endsInWater}`);
      assert(a.cross === 0, `${label} 桥-桥相交 ${a.cross}`);
      parts.push(`${label} 湿段 ${a.wetSegs} 全盖 · ${a.bridges} 桥`);
    }
    return parts.join(' · ');
  });

  check('修补确定性：同 seed 两次生成逐字节一致；meta.geomFix 有读数', () => {
    const inp = { seed: 'aurelia', extent: 260, roadSep: 60, era: 'stone', pop: 1 };
    const a = JSON.stringify(D.generateCityDoc(inp));
    const b = JSON.stringify(D.generateCityDoc(inp));
    assert(a === b, '同 seed 两次生成不一致');
    const fx = JSON.parse(a).meta.geomFix;
    assert(fx && fx.dead && fx.bridge && fx.dead.extended + fx.bridge.cut + fx.bridge.fixedEnds + fx.bridge.added > 0, 'geomFix 无修补读数');
    return `extended ${fx.dead.extended} · trimmed ${fx.dead.trimmed} · dropped ${fx.dead.dropped} · cut ${fx.bridge.cut} · fixedEnds ${fx.bridge.fixedEnds} · added ${fx.bridge.added}`;
  });

  check('③ POI 厚度：整城视野徽章直径 ≥ 16px、避让间距收紧、标注下放到 17 级', () => {
    const stone = D.generateCityDoc({ seed: 'aurelia', extent: 260, roadSep: 60, era: 'stone', pop: 1 });
    const style = AM.buildAncientStyle(stone, { href: 'http://localhost:5180/', protocol: 'http:' });
    const poi = style.layers.find((l) => l.id === 'anc-pois');
    const lab = style.layers.find((l) => l.id === 'anc-label-poi');
    assert(poi && lab, '缺 anc-pois / anc-label-poi 层');
    const expr = poi.layout['icon-size'];
    const evalAt = (z) => {
      assert(Array.isArray(expr) && expr[0] === 'interpolate', 'icon-size 应为 interpolate');
      const stops = [];
      for (let i = 3; i < expr.length; i += 2) stops.push([expr[i], expr[i + 1]]);
      assert(stops.length >= 2, 'icon-size 插值档不足');
      let k;
      if (z <= stops[0][0]) k = stops[0][1];
      else if (z >= stops[stops.length - 1][0]) k = stops[stops.length - 1][1];
      else {
        let a = stops[0], b = stops[stops.length - 1];
        for (let i = 0; i + 1 < stops.length; i++) if (z >= stops[i][0] && z <= stops[i + 1][0]) { a = stops[i]; b = stops[i + 1]; break; }
        k = [a[1], b[1], (z - a[0]) / (b[0] - a[0])];
      }
      // 系数 × coalesce(get sm, 1)：取 sm=1
      const coeff = (v) => {
        if (typeof v === 'number') return v;
        if (Array.isArray(v) && v[0] === '*') return v[1];
        if (Array.isArray(v) && v[0] === 'interpolate') return null;
        return NaN;
      };
      if (Array.isArray(k) && k.length === 3) {
        const v0 = coeff(k[0]), v1 = coeff(k[1]);
        assert(Number.isFinite(v0) && Number.isFinite(v1), 'icon-size 插值端点应为系数');
        return v0 + (v1 - v0) * k[2];
      }
      return coeff(k);
    };
    const sizeAt = evalAt(16.4);
    const dia = 24 * sizeAt; // 48px 徽章 @2x → 24 CSS px 底
    assert(dia >= 16, `整城视野徽章直径仅 ${dia.toFixed(1)}px（应 ≥16px）`);
    assert((poi.layout['icon-padding'] ?? 2) <= 3, `icon-padding ${poi.layout['icon-padding']} 应 ≤3`);
    assert(lab.minzoom <= 17.2, `POI 文字标注 minzoom ${lab.minzoom} 应 ≤17.2`);
    const nPoi = (stone.layers.pois || []).length;
    assert(nPoi >= 480, `石城 POI 仅 ${nPoi}`);
    return `z16.4 徽章 ${dia.toFixed(1)}px（系数 ${sizeAt.toFixed(2)}）· padding ${poi.layout['icon-padding']} · 标注 minzoom ${lab.minzoom} · POI ${nPoi}`;
  });

  for (const r of results) console.log((r.ok ? '  ok   ' : '  FAIL ') + r.name + (r.detail ? '  — ' + r.detail : ''));
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n=== 生成器几何三件（断头路/桥衔接/POI 厚度）：${passed}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(passed === results.length ? 0 : 1);
}
main().catch((e) => { console.error('测试运行失败：', (e && e.stack) || e); process.exit(1); });
