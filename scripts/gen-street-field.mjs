#!/usr/bin/env node
/**
 * 城市街区可视化（验证 cityPlan.js 的移植结果）—— scripts/gen-street-field.mjs
 * 画完整链条：张量场 → 两族流线街道 → cellSites 站点 → Voronoi 街区。
 * 用法：node scripts/gen-street-field.mjs [--seed thornwick] [--extent 400] [--river] [--out build/street-field]
 */
import fs from 'fs';
import path from 'path';
import { generateCityBlocks, seedHashOf, hashAt, polyCenter } from '../src/renderer/src/utils/cityPlan.js';

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }
const has = (flag) => process.argv.includes('--' + flag);

const seed = arg('seed', 'thornwick');
const extent = Math.max(100, Number(arg('extent', '400')) || 400);
const outDir = path.resolve(process.cwd(), arg('out', 'build/street-field'));
const river = has('river') ? [{ kind: 'shore', points: [[-extent, 70], [-extent * 0.4, 20], [extent * 0.2, 95], [extent, 25]] }] : [];

const t0 = Date.now();
const C = generateCityBlocks({ seed, extent, lines: river });
const ms = Date.now() - t0;

const MIN = -extent - 20, SPAN = 2 * (extent + 20);
const yf = (y) => -y;
const pl = (poly) => poly.map((p) => `${p[0].toFixed(1)},${yf(p[1]).toFixed(1)}`).join(' ');
const sh = seedHashOf(seed);

const s = [];
s.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MIN} ${MIN} ${SPAN} ${SPAN}" width="100%" height="100%" role="img">`);
s.push(`<title>${seed} 城市街区</title>`);
s.push(`<rect x="${MIN}" y="${MIN}" width="${SPAN}" height="${SPAN}" fill="#efece2"/>`);
if (river.length) s.push(`<polyline points="${pl(river[0].points)}" fill="none" stroke="#a8d2e6" stroke-width="16" stroke-linecap="round"/>`);

// Voronoi 街区：确定性上色；每块内按面积画 1~4 栋建筑（沿质心缩一圈的多边形）
const COLORS = ['#ddd7c8', '#d6d9d0', '#e0d5c8', '#d2d7db', '#dbd3d9', '#d8dccf'];
for (const b of C.blocks) {
  const h = hashAt(sh, b.center, 'ward.color', 0, C.center);
  const isPark = h < 0.08;
  s.push(`<polygon points="${pl(b.polygon)}" fill="${isPark ? '#cfe0c4' : COLORS[Math.floor(h * 6) % 6]}" stroke="#c9c2b2" stroke-width="0.6"/>`);
  if (isPark) continue;
  const c = b.center;
  const n = Math.max(1, Math.min(4, Math.round(Math.sqrt(b.area) / 22)));
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + hashAt(sh, b.center, 'bld.ang', i, C.center) * 2;
    const r = Math.min(14, Math.sqrt(b.area) * 0.22);
    const bx = c[0] + Math.cos(ang) * r * 0.5;
    const by = c[1] + Math.sin(ang) * r * 0.5;
    const w = Math.min(16, Math.sqrt(b.area) * 0.3);
    const hh = w * (0.7 + hashAt(sh, b.center, 'bld.h', i, C.center) * 0.5);
    s.push(`<rect x="${(bx - w / 2).toFixed(1)}" y="${yf(by + hh / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${hh.toFixed(1)}" fill="#b9b3a4" stroke="#9c9688" stroke-width="0.4"/>`);
  }
}
// 街道压在建筑之上（casing 一次、fill 一次，交叉连通）
for (const l of C.minors) s.push(`<polyline points="${pl(l.pts)}" fill="none" stroke="#bdb6a5" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`);
for (const l of C.majors) s.push(`<polyline points="${pl(l.pts)}" fill="none" stroke="#b0a894" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round"/>`);
for (const l of C.minors) s.push(`<polyline points="${pl(l.pts)}" fill="none" stroke="#fdfaf0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`);
for (const l of C.majors) s.push(`<polyline points="${pl(l.pts)}" fill="none" stroke="#fffdf4" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`);
s.push(`<circle cx="0" cy="0" r="9" fill="#b98b6a" stroke="#8a5f42" stroke-width="0.8"/>`);
s.push(`</svg>`);
const svg = s.join('\n');

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${seed} 城市街区</title>
<style>body{margin:0;font-family:system-ui,sans-serif;background:#e9e6dc;color:#33302a}.wrap{max-width:1000px;margin:0 auto;padding:16px}h1{font-size:17px;font-weight:500;margin:0 0 4px}.sub{font-size:12px;color:#6b6456;margin-bottom:10px}.map{background:#efece2;border:1px solid #c9c2b2;border-radius:8px;overflow:hidden}</style></head><body><div class="wrap">
<h1>${seed} · 城市街区（Cartographer 源码移植）</h1>
<div class="sub">母题 ${C.traits.motif} · 主街 ${C.majors.length} / 次街 ${C.minors.length} · 街区 ${C.blocks.length} · 生成 ${ms}ms${river.length ? ' · 含岸线' : ''}</div>
<div class="map">${svg}</div>
</div></body></html>`;

fs.mkdirSync(outDir, { recursive: true });
const base = `${seed}${river.length ? '-river' : ''}-blocks`;
fs.writeFileSync(path.join(outDir, base + '.svg'), svg, 'utf8');
fs.writeFileSync(path.join(outDir, base + '.html'), html, 'utf8');
console.log(`${base}: ${C.blocks.length} blocks / ${C.majors.length + C.minors.length} streets / ${ms}ms`);
