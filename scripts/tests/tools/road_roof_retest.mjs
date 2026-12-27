#!/usr/bin/env node
/**
 * 路穿房独立复测（与仓内 test_city_parcels 的判法无关）
 * 用法：node 路穿房复测.mjs <司天仓库根目录> [输出目录] [seed1,seed2,...]
 * 读 <仓>/src/renderer/src/utils/{cityPlan,cityParcels,cityDoc}.js，按产品同一顺序生成城市并裁屋顶，
 * 然后用线段-多边形真相交独立判定：裁剪之后还有多少屋顶被道路中心线穿过。
 * 退出码：任一城市主街残留 > 0 → 1（红着=没交付）。
 * 仓库内副本（2026-12-26）：判断逻辑与外部复测稿逐字一致，仅把 copy 清单补齐传递依赖
 *   cityPlaces.js / cityProto.js（1cb20eb 起 cityDoc 改为引入原型整链后，原 3 文件副本会 ERR_MODULE_NOT_FOUND）。
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
const ROOT = process.argv[2];
if (!ROOT) { console.error('用法：node 路穿房复测.mjs <司天仓库根目录> [输出目录] [seed,seed,...]'); process.exit(2); }
const OUT = process.argv[3] || path.join(process.cwd(), '路穿房复测_出图');
const SEEDS = (process.argv[4] || 'aurelia,thornwick,qsun,yuelling').split(',');
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-roadroof-'));
for (const f of ['cityPlan.js', 'cityParcels.js', 'cityPlaces.js', 'cityProto.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityDoc.js']) fs.copyFileSync(path.join(ROOT, 'src/renderer/src/utils', f), path.join(tmp, f));
fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href);
const P = await imp('cityParcels.js');
const D = await imp('cityDoc.js');

const W = { arterial: 4.2, main: 2.6, lane: 1.1, outer: 1.2, highway: 3.2 }; // 同 cityDocRender.CITY_DOC_PALETTE.roadWidth
const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
const strict = (d1, d2) => (d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6);
const segInt = (p1, p2, p3, p4) => strict(cross(p3, p4, p1), cross(p3, p4, p2)) && strict(cross(p1, p2, p3), cross(p1, p2, p4));
/** 凸多边形内部是否被线段 a-b 真相交（擦边、端点接触不算） */
function segHitsInterior(poly, a, b) {
  for (let i = 1; i + 1 < poly.length; i++) {
    const t = [poly[0], poly[i], poly[i + 1]];
    for (let k = 0; k < 3; k++) if (segInt(t[k], t[(k + 1) % 3], a, b)) return true;
  }
  return false;
}
const COL = { lane: '#d8c9b4', main: '#e6cfa3' };
let worst = 0;
for (const seed of SEEDS) for (const extent of [300, 600]) {
  const doc = D.generateCityDoc({ seed, extent });
  const cor = P.buildRoofCorridor(doc.layers.roads, W);
  const segs = cor.segs;
  const hits = [];
  let total = 0;
  for (const p of doc.layers.parcels) {
    const raw = P.lotRoofRect(p.poly, 0.8);
    if (!raw) continue;
    total++;
    const c = P.clipRoofOfRoads(raw, cor);
    if (!c) continue;
    for (const sg of segs) {
      if (!segHitsInterior(c, sg.a, sg.b)) continue;
      hits.push({ c, g: sg.removable ? 'main' : 'lane' });
      break;
    }
  }
  const main = hits.filter((h) => h.g === 'main').length;
  worst = Math.max(worst, main);
  console.log(`${seed.padEnd(10)} 幅${extent}  屋顶${total}  裁剪后仍被中心线穿过：主街 ${main}  巷 ${hits.length - main}`);
  if (!main) continue;
  // 出图：取第一处主街残留，周围 90 米，红圈=主街穿、蓝圈=巷穿
  const h0 = hits.find((h) => h.g === 'main');
  const cx = h0.c.reduce((s, q) => s + q[0], 0) / h0.c.length;
  const cy = h0.c.reduce((s, q) => s + q[1], 0) / h0.c.length;
  const half = 45, S = 10;
  const X = (v) => ((v - (cx - half)) * S).toFixed(1), Y = (v) => (((cy + half) - v) * S).toFixed(1);
  let s = '';
  const poly = (pts, fill, extra = '') => `<polygon points="${pts.map((q) => X(q[0]) + ',' + Y(q[1])).join(' ')}" fill="${fill}" ${extra}/>`;
  for (const b of doc.layers.blocks) s += poly(b.poly, '#e4dfd3', 'stroke="#c9c2b4" stroke-width="0.6"');
  for (const p of doc.layers.parcels) {
    const raw = P.lotRoofRect(p.poly, 0.8);
    const c = raw && P.clipRoofOfRoads(raw, cor);
    if (c) s += poly(c, '#8d8f93', 'stroke="#5f6165" stroke-width="0.5"');
  }
  for (const g of ['lane', 'main']) for (const r of doc.layers.roads) {
    if (r.grade !== g) continue;
    s += `<polyline points="${r.pts.map((q) => X(q[0]) + ',' + Y(q[1])).join(' ')}" fill="none" stroke="${COL[g]}" stroke-width="${(W[g] * S).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  for (const h of hits) {
    const px = h.c.reduce((t, v) => t + v[0], 0) / h.c.length, py = h.c.reduce((t, v) => t + v[1], 0) / h.c.length;
    if (Math.abs(px - cx) > half || Math.abs(py - cy) > half) continue;
    s += `<circle cx="${X(px)}" cy="${Y(py)}" r="${h.g === 'main' ? 15 : 10}" fill="none" stroke="${h.g === 'main' ? '#e02020' : '#1c6be0'}" stroke-width="2.5"/>`;
  }
  const size = half * 2 * S;
  fs.writeFileSync(path.join(OUT, `${seed}_${extent}_主街穿房.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="100%" height="100%" fill="#f2efe7"/>${s}</svg>`);
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
console.log(worst > 0 ? `\n红：${worst} 处主街残留（在 ${OUT} 看图）` : '\n绿：主街残留 0');
process.exit(worst > 0 ? 1 : 0);
