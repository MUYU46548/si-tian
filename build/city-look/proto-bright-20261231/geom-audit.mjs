// geom-audit.mjs —— 扫描古城 MapLibre GeoJSON 的坏几何（NaN/Inf、连续重复点、退化环）
// 用法: node geom-audit.mjs [seed] [extent] [roadsep] [era] [styleDir]
import path from 'path';
import { pathToFileURL } from 'url';
import fs from 'fs';
const DIR = process.argv[6] || 'src';
const seed = process.argv[2] || 'aurelia';
const extent = Number(process.argv[3] || 520);
const roadsep = Number(process.argv[4] || 60);
const era = process.argv[5] || 'stone';
const base = path.resolve('.');
const { generateCityDoc } = await import(pathToFileURL(path.join(base, DIR, 'cityDoc.js')).href);
const AM = await import(pathToFileURL(path.join(base, DIR, 'cityAncientMap.js')).href);
const doc = generateCityDoc({ seed, extent, roadSep: roadsep, pop: 1, era });
const src = AM.ancientSourcesFromDoc(doc);

const bad = {};
let dup = {};
const dupDetail = {};
let selfInt = {};
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function segInt(p1, p2, p3, p4) {
  const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
let curFid = '';
function checkPts(id, kind, pts) {
  for (const p of pts) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) { bad[id] = (bad[id] || 0) + 1; break; }
  }
  let d = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i][0] === pts[i - 1][0] && pts[i][1] === pts[i - 1][1]) { d++; if (!dupDetail[id]) dupDetail[id] = []; dupDetail[id].push(curFid + '@' + i); }
  if (d) dup[id] = (dup[id] || 0) + d;
  if (kind === 'Polygon') {
    const r = pts[0];
    for (let i = 0; i < r.length - 1; i++) for (let j = i + 2; j < r.length - 1; j++) {
      if (i === 0 && j === r.length - 2) continue;
      if (segInt(r[i], r[i + 1], r[j], r[j + 1])) { selfInt[id] = (selfInt[id] || 0) + 1; if ((selfInt[id] || 0) > 3) return; }
    }
  }
}
for (const [id, fc] of Object.entries(src)) {
  let polys = 0, lines = 0;
  for (const f of fc.features || []) {
    const g = f.geometry;
    if (!g) continue;
    curFid = (f.properties && (f.properties.grade || f.properties.kind || f.properties.text)) || 'f' + polys + '/' + lines;
    if (g.type === 'Polygon') { polys++; for (const r of g.coordinates) checkPts(id, 'Polygon', r); }
    else if (g.type === 'LineString') { lines++; checkPts(id, 'Line', g.coordinates); }
    else if (g.type === 'MultiPolygon') { for (const p of g.coordinates) for (const r of p) checkPts(id, 'Polygon', r); }
    else if (g.type === 'MultiLineString') { for (const l of g.coordinates) checkPts(id, 'Line', l); }
  }
  console.log(`${id}: features=${(fc.features || []).length} poly=${polys} line=${lines}` +
    (bad[id] ? ' NONFINITE-RING' : '') + (dup[id] ? ' dupVerts=' + dup[id] : '') + (selfInt[id] ? ' selfIntersect=' + selfInt[id] : ''));
}
console.log('SUMMARY nonfinite:', JSON.stringify(bad), 'dup:', JSON.stringify(dup), 'selfInt:', JSON.stringify(selfInt));
console.log('DUP DETAIL:', JSON.stringify(dupDetail));
