#!/usr/bin/env node
/**
 * city_look_metrics.mjs —— 生成某 seed 的 cityDoc + 结构指标（新验收口径，2026-12-26）
 *
 * 用法：node scripts/tests/tools/city_look_metrics.mjs --seed aurelia --extent 520 --out build/city-look/aurelia/city-doc.json
 * 输出：写 city-doc.json（给 city_look.py 渲染）与 metrics.json（同目录），stdout 打一行摘要表。
 *
 * 指标（原型 px 口径，1 原型 px = extent/640 米）：
 *   - 片区：数量、肌理朝向离散度（不同朝向片区数 / 朝向标准差°）
 *   - 路网：各等级总长、路网密度（主+次+巷 长 / 城墙内面积 ×1000）、交叉口数、交叉口间距 p10/p50/p90、
 *           巷/主街断头路比例、主干/主街弯曲度（每 100px 转角°）
 *   - 街区：建成街区面积 p10/p50/p90、长宽比中位；用地占比（建成/大院/公园/园圃/绿带）
 *   - 建筑：宗地数、屋顶数、建筑覆盖率（屋顶面积/建成街区面积）、屋顶面宽/进深中位、层高杂项
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateCityDoc, validateCityDoc, cityDocStats } from '../../../src/renderer/src/utils/cityDoc.js';
import { lotRoofRect } from '../../../src/renderer/src/utils/cityParcels.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const seed = arg('seed', 'aurelia');
const extent = Number(arg('extent', '520')) || 520;
const roadSep = Number(arg('roadsep', '60')) || 60;
const pop = Number(arg('pop', '1')) || 1;
const era = arg('era', 'stone');
const outRel = arg('out', 'build/city-look/product/city-doc.json');
const outPath = path.resolve(ROOT, outRel);
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const t0 = Date.now();
const doc = generateCityDoc({ seed, extent, roadSep, pop, era });
const genMs = Date.now() - t0;
const v = validateCityDoc(doc);
if (!v.ok) { console.error('cityDoc 校验失败:', v.errors); process.exit(1); }
fs.writeFileSync(outPath, JSON.stringify(doc));

const L = doc.layers;
const S = doc.meta.proto.scale;
const px = (a) => a / (S * S); // doc m² → 原型 px²
const plen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };
const polyArea = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; } return Math.abs(a) / 2; };
const pct = (arr, q) => { if (!arr.length) return 0; const a = arr.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * q))]; };
const med = (arr) => pct(arr, 0.5);
const r1 = (v) => Math.round(v * 10) / 10;

// ── 片区 ──
const districts = L.districts || [];
const dAng = districts.map((d) => { let a = ((d.ang || 0) % Math.PI + Math.PI) % Math.PI; if (a > Math.PI / 2) a -= Math.PI; return a; });
const dMean = dAng.length ? dAng.reduce((s, v) => s + v, 0) / dAng.length : 0;
const dStd = dAng.length ? Math.sqrt(dAng.reduce((s, v) => s + (v - dMean) ** 2, 0) / dAng.length) : 0;
const orientClusters = [];
for (const a of dAng) { if (!orientClusters.some((b) => Math.min(Math.abs(a - b), Math.PI - Math.abs(a - b)) < (8 * Math.PI) / 180)) orientClusters.push(a); }
const useCount = {};
for (const d of districts) useCount[d.use || 'res'] = (useCount[d.use || 'res'] || 0) + 1;

// ── 街区/屋顶 ──
const wall = L.walls && L.walls[0];
const wallAreaPx = wall ? px(polyArea(wall.loop)) : px((extent * 2) ** 2);
const coverCount = {}, coverArea = {};
const builtAreas = [], builtAspects = [];
const lotWs = [], lotDs = [];
let roofAreaPx = 0, roofCount = 0, estRoofs = 0;
const byBlock = new Map();
for (const p of L.parcels) { if (!byBlock.has(p.blockId)) byBlock.set(p.blockId, []); byBlock.get(p.blockId).push(p); }
const aspectOf = (poly) => {
  // 用最长边的方向做 OBB（与生成器同口径）
  let bi = 0, bl = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > bl) { bl = d; bi = i; }
  }
  const a = poly[bi], b = poly[(bi + 1) % poly.length];
  const L0 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / L0, uy = (b[1] - a[1]) / L0;
  const vx = -uy, vy = ux;
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of poly) {
    const du = p[0] * ux + p[1] * uy, dv = p[0] * vx + p[1] * vy;
    if (du < u0) u0 = du; if (du > u1) u1 = du; if (dv < v0) v0 = dv; if (dv > v1) v1 = dv;
  }
  const w = u1 - u0, h = v1 - v0;
  return { w, h, ar: w >= h ? w / Math.max(1e-6, h) : h / Math.max(1e-6, w) };
};
for (const b of L.blocks || []) {
  const cover = b.palace ? 'palace' : b.cover || 'built';
  const key = b.estate ? 'estate' : cover;
  coverCount[key] = (coverCount[key] || 0) + 1;
  const ap = px(b.area || polyArea(b.poly));
  coverArea[key] = (coverArea[key] || 0) + ap;
  if (key === 'built') {
    builtAreas.push(ap);
    const o = aspectOf(b.poly);
    builtAspects.push(o.ar);
    for (const p of byBlock.get(b.id) || []) {
      const lp = { ...p, poly: p.poly };
      const oo = aspectOf(lp.poly);
      lotWs.push(oo.w * S); lotDs.push(oo.h * S);
      const dens = Number.isFinite(b.dens) ? b.dens : 0.6;
      const gap = (dens > 0.62 ? 0.7 : dens > 0.32 ? 0.8 : 0.9) * S;
      const r = lotRoofRect(p.poly, gap);
      if (r) { roofAreaPx += px(polyArea(r)); roofCount++; }
    }
  } else if (key === 'estate' && b.estatePlan) {
    for (const r of b.estatePlan.roofs || []) { roofAreaPx += px(polyArea(r)); roofCount++; estRoofs++; }
  }
}
const builtAreaPx = (coverArea.built || 0) + (coverArea.estate || 0);
const totalBlockAreaPx = Object.values(coverArea).reduce((s, v) => s + v, 0);

// ── 路网 ──
const lenByGrade = {};
let laneMainLen = 0;
for (const r of L.roads || []) {
  const l = plen(r.pts) / S;
  lenByGrade[r.grade] = (lenByGrade[r.grade] || 0) + l;
  if (r.grade === 'lane' || r.grade === 'main' || r.grade === 'arterial') laneMainLen += l;
}
// 交叉口：路段两两求交（按 24px 格索引），交点聚类 7px
const roadSegs = [];
for (const r of L.roads || []) {
  if (r.grade === 'outer' || r.grade === 'highway' || r.grade === 'river') continue;
  const P = r.pts.map((q) => [q[0] / S, q[1] / S]);
  for (let i = 0; i + 1 < P.length; i++) roadSegs.push({ a: P[i], b: P[i + 1], id: r.id });
}
const G = 24, sgrid = new Map();
roadSegs.forEach((sg, i) => {
  const x0 = Math.floor(Math.min(sg.a[0], sg.b[0]) / G), x1 = Math.floor(Math.max(sg.a[0], sg.b[0]) / G);
  const y0 = Math.floor(Math.min(sg.a[1], sg.b[1]) / G), y1 = Math.floor(Math.max(sg.a[1], sg.b[1]) / G);
  for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
    const k = gx * 100003 + gy; let a = sgrid.get(k); if (!a) sgrid.set(k, (a = [])); a.push(i);
  }
});
const jpts = [];
for (let i = 0; i < roadSegs.length; i++) {
  const s = roadSegs[i];
  const x0 = Math.floor(Math.min(s.a[0], s.b[0]) / G), x1 = Math.floor(Math.max(s.a[0], s.b[0]) / G);
  const y0 = Math.floor(Math.min(s.a[1], s.b[1]) / G), y1 = Math.floor(Math.max(s.a[1], s.b[1]) / G);
  const seen = new Set();
  for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) for (const j of sgrid.get(gx * 100003 + gy) || []) {
    if (j <= i || seen.has(j)) continue; seen.add(j);
    const t = roadSegs[j];
    if (t.id === s.id) continue;
    const rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1], sx = t.b[0] - t.a[0], sy = t.b[1] - t.a[1];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) continue;
    const qx = t.a[0] - s.a[0], qy = t.a[1] - s.a[1];
    const u = (qx * sy - qy * sx) / den, v = (qx * ry - qy * rx) / den;
    if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) continue;
    jpts.push([s.a[0] + rx * u, s.a[1] + ry * u]);
  }
}
const jnodes = [];
for (const p of jpts) {
  let hit = null;
  for (const nd of jnodes) if (Math.abs(nd.x - p[0]) < 7 && Math.abs(nd.y - p[1]) < 7 && Math.hypot(nd.x - p[0], nd.y - p[1]) < 7) { hit = nd; break; }
  if (hit) { hit.x = (hit.x * hit.n + p[0]) / (hit.n + 1); hit.y = (hit.y * hit.n + p[1]) / (hit.n + 1); hit.n++; } else jnodes.push({ x: p[0], y: p[1], n: 1 });
}
const jSpacing = [];
for (let i = 0; i < jnodes.length; i++) {
  let bd = 1e9;
  for (let j = 0; j < jnodes.length; j++) if (i !== j) { const d = Math.hypot(jnodes[i].x - jnodes[j].x, jnodes[i].y - jnodes[j].y); if (d < bd) bd = d; }
  if (bd < 1e8) jSpacing.push(bd);
}
// 断头路：巷/主街端点离其他路 > 5px
const endPts = [];
for (const r of L.roads || []) {
  if (r.grade !== 'lane' && r.grade !== 'main') continue;
  const P = r.pts.map((q) => [q[0] / S, q[1] / S]);
  for (const e of [P[0], P[P.length - 1]]) endPts.push({ p: e, id: r.id, g: r.grade });
}
let deadEnds = 0, endTotal = 0;
for (const ep of endPts) {
  endTotal++;
  let near = false;
  for (const sg of roadSegs) {
    if (sg.id === ep.id) continue;
    const [x, y] = ep.p, [ax, ay] = sg.a, [bx, by] = sg.b;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < 5) { near = true; break; }
  }
  if (!near) deadEnds++;
}
// 弯曲度：每 100px 的平均转角°
const curveOf = (grades) => {
  let turn = 0, len = 0;
  for (const r of L.roads || []) {
    if (!grades.includes(r.grade)) continue;
    const P = r.pts.map((q) => [q[0] / S, q[1] / S]);
    for (let i = 1; i + 1 < P.length; i++) {
      const a1 = Math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0]);
      const a2 = Math.atan2(P[i + 1][1] - P[i][1], P[i + 1][0] - P[i][0]);
      let d = Math.abs(a2 - a1); if (d > Math.PI) d = 2 * Math.PI - d;
      turn += d;
      len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    }
  }
  return len > 0 ? (turn * 180 / Math.PI) / (len / 100) : 0;
};

const stats = cityDocStats(doc);
const metrics = {
  seed, extent, roadSep, pop, era, genMs,
  origin: doc.meta.proto.origin,
  covers: { count: coverCount, areaPct: Object.fromEntries(Object.entries(coverArea).map(([k, v]) => [k, r1((v / Math.max(1, totalBlockAreaPx)) * 100)])) },
  districts: { n: districts.length, orientClusters: orientClusters.length, orientStdDeg: r1((dStd * 180) / Math.PI), use: useCount },
  blocks: {
    builtN: builtAreas.length,
    areaPx: { p10: r1(pct(builtAreas, 0.1)), p50: r1(med(builtAreas)), p90: r1(pct(builtAreas, 0.9)) },
    aspectP50: r1(med(builtAspects)), aspectP90: r1(pct(builtAspects, 0.9)),
  },
  buildings: {
    parcels: stats.parcels, roofs: roofCount, roofsFromEstates: estRoofs,
    roofCoveragePct: r1((roofAreaPx / Math.max(1, builtAreaPx)) * 100),
    lotWpx: r1(med(lotWs)), lotDpx: r1(med(lotDs)),
  },
  roads: {
    lenPx: Object.fromEntries(Object.entries(lenByGrade).map(([k, v]) => [k, Math.round(v)])),
    densityPer1000px2: r1((laneMainLen / Math.max(1, wallAreaPx)) * 1000),
    junctions: jnodes.length,
    junctionSpacingPx: { p10: r1(pct(jSpacing, 0.1)), p50: r1(med(jSpacing)), p90: r1(pct(jSpacing, 0.9)) },
    deadEndPct: r1((deadEnds / Math.max(1, endTotal)) * 100),
    curveArterialDegPer100: r1(curveOf(['arterial'])),
    curveMainDegPer100: r1(curveOf(['main'])),
  },
  stats,
};
fs.writeFileSync(path.join(path.dirname(outPath), 'metrics.json'), JSON.stringify(metrics, null, 1));
console.log(`[look] ${seed} extent=${extent} gen=${genMs}ms covers=${JSON.stringify(metrics.covers.areaPct)}`);
console.log(`[look] 片区 ${districts.length} 个 / 朝向 ${orientClusters.length} 簇 σ=${metrics.districts.orientStdDeg}° ${JSON.stringify(useCount)}`);
console.log(`[look] 路网 密度=${metrics.roads.densityPer1000px2}/1000px² 交叉口=${jnodes.length} 间距p50=${metrics.roads.junctionSpacingPx.p50} 断头=${metrics.roads.deadEndPct}% 弯主=${metrics.roads.curveArterialDegPer100}° 弯次=${metrics.roads.curveMainDegPer100}°`);
console.log(`[look] 街区 建成${builtAreas.length} 面积p50=${metrics.blocks.areaPx.p50} 长宽比p50=${metrics.blocks.aspectP50} | 屋顶${roofCount} 覆盖率=${metrics.buildings.roofCoveragePct}% 面宽=${metrics.buildings.lotWpx} 进深=${metrics.buildings.lotDpx}`);
