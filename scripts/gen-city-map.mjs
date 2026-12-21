#!/usr/bin/env node
/**
 * 静态城市地图渲染（导航软件风格）—— scripts/gen-city-map.mjs
 *
 * 做什么：拿 cityPlan.js 的确定性城市平面，渲染成一张能看的 SVG 城市地图 +
 *         一个带 hover 信息的外壳 HTML。纯本地、无 AI、无网络、不改产品代码与数据格式。
 *
 * 为什么是静态的：世界观数据大多是静止的，"人口滑块生长"是自我嗨；
 *         这里只回答一件事 —— 一座城长什么样、路怎么走、地块怎么分。
 *
 * 用法：
 *   node scripts/gen-city-map.mjs [--seed thornwick] [--population 3800] [--out build/city-map]
 *   --with-river  额外放一条穿城河（同时作为街道弯曲的地形约束）
 *
 * hover 信息（海拔 / 用途 / 层数）是**确定性的演示数据**，由地块 id 派生，不是真实地理数据。
 */

import fs from 'fs';
import path from 'path';
import { generateCityPlan, makeRng, seedToInt, distToSegment } from '../src/renderer/src/utils/cityPlan.js';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const has = (flag) => process.argv.includes('--' + flag);

const seed = arg('seed', 'thornwick');
const population = Math.max(1, Number(arg('population', '3800')) || 3800);
const outDir = path.resolve(process.cwd(), arg('out', 'build/city-map'));

const R = (() => {
  const plan = generateCityPlan({ seed, population });
  return plan.radius;
})();
const PAD = 40;
const SPAN = 2 * (R + PAD);
const MIN = -R - PAD;

const yflip = (y) => -y;
const pt = (p) => `${p.x.toFixed(2)},${yflip(p.y).toFixed(2)}`;
const poly = (pts) => pts.map(pt).join(' ');

function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p.x; y += p.y; }
  return { x: x / pts.length, y: y / pts.length };
}
function shrink(pts, k = 0.78) {
  const c = centroid(pts);
  return pts.map((p) => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k }));
}

const rng = makeRng(seedToInt(seed) ^ 0x1b873593);
const pick = (arr) => arr[Math.floor(rng() * arr.length) % arr.length];

const NAME_A = ['金', '玉', '青', '白', '望', '安', '长', '永', '清', '宁', '太', '景', '文', '武', '德', '仁', '义', '礼', '智', '信', '春', '夏', '秋', '冬', '东', '西', '南', '北', '中', '新', '古'];
const NAME_B = ['安', '宁', '和', '平', '兴', '隆', '泰', '丰', '乐', '寿', '昌', '盛', '华', '锦', '瑞', '祥'];
const RD_SUF = ['大道', '大街', '路', '街', '巷'];
const USE = ['宅院', '铺面', '作坊', '仓廪', '医馆', '书院'];
const BLD_COLORS = ['#c8d3dd', '#d9d2c4', '#d4c8c8', '#cad8cf', '#d8d0dc', '#cfd6c2', '#d5d0c8'];

function placeName(prefix) {
  const s = pick(NAME_A) + pick(NAME_B);
  return prefix ? s + prefix : s;
}

function makeRiver() {
  const pts = [];
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push({
      x: -R * 1.1 + t * R * 2.2,
      y: R * (0.28 * Math.sin(t * Math.PI * 1.6) - 0.12 + 0.08 * Math.cos(t * 7)),
    });
  }
  return pts;
}

const river = has('with-river') ? makeRiver() : null;
const constraints = river ? [{ points: river, weight: 3.2 }] : [];
const plan = generateCityPlan({ seed, population, constraints });

const parts = [];
parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MIN} ${MIN} ${SPAN} ${SPAN}" width="100%" height="100%" role="img" aria-label="城市地图">`);
parts.push(`<title>${seed} 城市地图</title>`);
parts.push(`<desc>确定性生成的静态城市平面：环路、主干道、街区与地块</desc>`);

parts.push(`<rect x="${MIN}" y="${MIN}" width="${SPAN}" height="${SPAN}" fill="#f4f2ea"/>`);

// 街区底：少量公园用淡绿，其余淡米色
const parkRng = makeRng(seedToInt(seed) ^ 0x2545f491);
for (const b of plan.blocks) {
  const isPark = parkRng() < 0.09;
  parts.push(`<polygon points="${poly(b.polygon)}" fill="${isPark ? '#dce9cf' : '#eae6d9'}" stroke="#ded9c9" stroke-width="0.5"/>`);
}

// 河流（先于道路，让道路压在河上，交叉处像桥）
if (river) {
  parts.push(`<polyline points="${poly(river)}" fill="none" stroke="#b9d9e8" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>`);
  parts.push(`<polyline points="${poly(river)}" fill="none" stroke="#a8d2e6" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>`);
}

// 道路 casing（深边）一次画完，再画 fill，保证交叉处连通不叠边
// 流线网：major/minor 两族都是街道，主干略粗、次干略细
const roads = [
  ...plan.streets.filter((s) => s.kind === 'major').map((s) => ({ ...s, w: 8, c: '#fffdf4', casing: '#c4bcab' })),
  ...plan.streets.filter((s) => s.kind === 'minor').map((s) => ({ ...s, w: 6, c: '#fdfaf0', casing: '#ccc5b5' })),
];
for (const r of roads) {
  parts.push(`<polyline points="${poly(r.points)}" fill="none" stroke="${r.casing}" stroke-width="${r.w + 3}" stroke-linecap="round" stroke-linejoin="round"/>`);
}
for (const r of roads) {
  parts.push(`<polyline points="${poly(r.points)}" fill="none" stroke="${r.c}" stroke-width="${r.w}" stroke-linecap="round" stroke-linejoin="round"/>`);
}

// 建筑地块：沿街条带缩一圈，确定性上色 + hover 演示信息
for (const plot of plan.plots) {
  const c = centroid(plot.polygon);
  const h = Math.floor(18 + (seedToInt(plot.id) % 62));
  const use = USE[seedToInt(plot.id + 'u') % USE.length];
  const floors = 1 + (seedToInt(plot.id + 'f') % 4);
  const info = `${use} · ${floors}层 · 约${Math.round(plot.area)}㎡ · 海拔${h}m`;
  parts.push(`<polygon class="bld" points="${poly(shrink(plot.polygon, 0.8))}" fill="${BLD_COLORS[seedToInt(plot.id) % BLD_COLORS.length]}" stroke="#b6b1a4" stroke-width="0.35" data-info="${info}"><title>${info}</title></polygon>`);
}

// 中心广场 + 地标
parts.push(`<circle cx="0" cy="0" r="${Math.max(10, R * 0.028)}" fill="#e8dfc4" stroke="#b9ad86" stroke-width="0.8"/>`);
parts.push(`<rect x="${-R * 0.012}" y="${-R * 0.012}" width="${R * 0.024}" height="${R * 0.024}" fill="#b98b6a" stroke="#8a5f42" stroke-width="0.6"/>`);

// 路名：挑部分流线，在靠城边的一段上标名（不再有"径向末端")
const labelRng = makeRng(seedToInt(seed) ^ 0x3c6ef372);
const mainRoads = plan.streets.filter((s) => s.kind === 'major');
for (let i = 0; i < mainRoads.length; i++) {
  if (labelRng() > 0.45) continue;
  const s = mainRoads[i];
  const end = s.points[s.points.length - 1];
  if (!end) continue;
  const d = Math.hypot(end.x - plan.center.x, end.y - plan.center.y);
  if (d < R * 0.55) continue;
  const name = placeName(pick(RD_SUF));
  parts.push(`<text x="${(end.x * 0.92).toFixed(1)}" y="${yflip(end.y * 0.92).toFixed(1)}" font-size="8" fill="#7a7466" text-anchor="middle" font-family="sans-serif">${name}</text>`);
}

// 区名
const distRng = makeRng(seedToInt(seed) ^ 0x45d9f3b);
const distCount = Math.min(6, Math.max(3, Math.floor(plan.blocks.length / 12)));
for (let i = 0; i < distCount; i++) {
  const b = plan.blocks[Math.floor(distRng() * plan.blocks.length)];
  if (!b) continue;
  const c = centroid(b.polygon);
  parts.push(`<text x="${c.x.toFixed(1)}" y="${yflip(c.y).toFixed(1)}" font-size="9" fill="#6b6456" text-anchor="middle" font-family="sans-serif">${placeName(pick(['区', '坊', '厢']))}</text>`);
}

if (river) {
  parts.push(`<text x="${(-R * 0.55).toFixed(1)}" y="${yflip(R * 0.05).toFixed(1)}" font-size="8" fill="#5f8fa8" text-anchor="middle" font-family="sans-serif">${placeName('河')}</text>`);
}

// 指北针（右上角）
const nx = R * 0.82;
const ny = -R * 0.82;
parts.push(`<g transform="translate(${nx},${ny})">`);
parts.push(`<circle r="${R * 0.055}" fill="#ffffff" fill-opacity="0.82" stroke="#c9c2b2" stroke-width="0.6"/>`);
parts.push(`<path d="M0,${-R * 0.04} L${R * 0.012},${R * 0.012} L0,${R * 0.005} L${-R * 0.012},${R * 0.012} Z" fill="#b45c4a"/>`);
parts.push(`<path d="M0,${R * 0.04} L${R * 0.012},${-R * 0.012} L0,${-R * 0.005} L${-R * 0.012},${-R * 0.012} Z" fill="#b9b3a6"/>`);
parts.push(`<text x="0" y="${-R * 0.045}" font-size="7" fill="#6b6456" text-anchor="middle" font-family="sans-serif">N</text>`);
parts.push(`</g>`);

// 比例尺（左下角，100 米）
const sx = -R * 0.82;
const sy = R * 0.86;
parts.push(`<g transform="translate(${sx},${sy})">`);
parts.push(`<rect x="-6" y="-9" width="112" height="18" rx="3" fill="#ffffff" fill-opacity="0.82" stroke="#c9c2b2" stroke-width="0.5"/>`);
parts.push(`<line x1="0" y1="2" x2="100" y2="2" stroke="#5f5a50" stroke-width="1.2"/>`);
parts.push(`<line x1="0" y1="-1" x2="0" y2="5" stroke="#5f5a50" stroke-width="1"/>`);
parts.push(`<line x1="100" y1="-1" x2="100" y2="5" stroke="#5f5a50" stroke-width="1"/>`);
parts.push(`<text x="50" y="-3" font-size="7" fill="#5f5a50" text-anchor="middle" font-family="sans-serif">100 m</text>`);
parts.push(`</g>`);

parts.push(`</svg>`);
const svg = parts.join('\n');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${seed} · 城市地图</title>
<style>
  body { margin:0; font-family: system-ui, sans-serif; background:#e9e6dc; color:#33302a; }
  .wrap { max-width:1100px; margin:0 auto; padding:18px; }
  h1 { font-size:18px; font-weight:500; margin:0 0 4px; }
  .sub { font-size:12px; color:#6b6456; margin-bottom:12px; }
  .map { position:relative; background:#f4f2ea; border:1px solid #c9c2b2; border-radius:8px; overflow:hidden; aspect-ratio:1/1; }
  .legend { display:flex; gap:18px; flex-wrap:wrap; font-size:12px; margin-top:10px; }
  .legend i { display:inline-block; width:14px; height:8px; vertical-align:middle; margin-right:5px; border:1px solid #b6b1a4; }
  .tip { position:absolute; pointer-events:none; background:#fff; border:1px solid #b6b1a4; border-radius:4px;
         padding:4px 8px; font-size:12px; box-shadow:0 2px 6px #0002; display:none; white-space:nowrap; }
  .note { font-size:11px; color:#7a7466; margin-top:10px; line-height:1.6; }
</style>
</head>
<body>
<div class="wrap">
  <h1>${seed} · 城市地图</h1>
  <div class="sub">种子 ${seed} · 规模 ${population} · 流线街道 ${plan.streets.length}（主 ${plan.stats.major}/次 ${plan.stats.minor}）· 街区 ${plan.stats.blocks} · 地块 ${plan.stats.plots}${river ? ' · 含穿城河' : ''}</div>
  <div class="map" id="map">
    ${svg}
    <div class="tip" id="tip"></div>
  </div>
  <div class="legend">
    <span><i style="background:#fffdf4"></i>主街道</span>
    <span><i style="background:#fdfaf0"></i>次街道</span>
    <span><i style="background:#dce9cf"></i>公园</span>
    <span><i style="background:#a8d2e6"></i>水系</span>
    <span><i style="background:#c8d3dd"></i>建筑地块（悬停看信息）</span>
  </div>
  <div class="note">确定性生成：同一 seed 与规模永远得到同一张图。悬停信息中的海拔 / 用途 / 层数为演示数据，由地块 id 派生，不代表真实地理。</div>
</div>
<script>
  var map=document.getElementById('map'), tip=document.getElementById('tip');
  map.addEventListener('mousemove', function(e){
    var el=e.target.closest ? e.target.closest('.bld') : null;
    if(!el){ tip.style.display='none'; return; }
    var r=map.getBoundingClientRect();
    tip.textContent=el.getAttribute('data-info')||'';
    tip.style.left=(e.clientX-r.left+12)+'px';
    tip.style.top=(e.clientY-r.top+12)+'px';
    tip.style.display='block';
  });
  map.addEventListener('mouseleave', function(){ tip.style.display='none'; });
</script>
</body>
</html>
`;

fs.mkdirSync(outDir, { recursive: true });
const base = `${seed}-${population}${river ? '-river' : ''}`;
const svgPath = path.join(outDir, base + '.svg');
const htmlPath = path.join(outDir, base + '.html');
fs.writeFileSync(svgPath, svg, 'utf8');
fs.writeFileSync(htmlPath, html, 'utf8');
console.log('SVG :', svgPath);
console.log('HTML:', htmlPath);
console.log(`街区 ${plan.stats.blocks} · 地块 ${plan.stats.plots} · 道路长 ${plan.stats.streetLength.toFixed(0)} m`);
