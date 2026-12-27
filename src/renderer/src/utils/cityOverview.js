/**
 * cityOverview.js —— 区域图上的「多城简版」（2026-12-27）
 *
 * 区域图（AreaMap）只画每座城的简版：城墙轮廓（或现代环路）+ 主干路骨架 + 城名 + 城际路。
 * 简版从城市节点 id/name + project.cities[id].params（seed/extent/era）确定性抽取，**不生成整份 cityDoc**、
 * 不落盘、不进存档；按 (id|seed|era|extent) 缓存几何，平移缩放不重算 → 100 城首屏也轻。
 *
 * 坐标：glyph 的几何是相对城市中心的局部坐标（单位 = 区域图世界单位，半径 22/15/10），
 * 与 AreaMap 的 world 坐标系一致（ctx 已由 renderer 变换到 world）。
 */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const LAYER_R = { city: 22, town: 15, village: 10 };
export const CITY_OVERVIEW_LAYERS = ['city', 'town', 'village'];

function hashStr(s) {
  let h = 2166136261 >>> 0;
  const str = String(s || 'city');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function ih(seed, x, y, t) {
  let h = (seed ^ Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(t | 0, 0x27d4eb2f)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const glyphCache = new Map();
const interCityCache = new Map();
let computeCount = 0;

/** 生成（或取缓存的）城市简版几何 */
export function cityOverviewGlyph(node, params) {
  const id = String((node && node.id) || (node && node.name) || 'city');
  const layer = (node && node.layer) || 'city';
  const p = isObj(params) ? params : {};
  const era = ['stone', 'earth', 'ruin', 'open', 'modern'].includes(p.era) ? p.era : 'stone';
  const extent = Math.min(600, Math.max(120, Math.round(Number(p.extent) || 260)));
  const seedStr = (typeof p.seed === 'string' && p.seed) || id;
  const key = `${id}|${layer}|${seedStr}|${era}|${extent}`;
  const hit = glyphCache.get(key);
  if (hit) return hit;
  computeCount += 1;
  const seed = hashStr(seedStr);
  const r = (LAYER_R[layer] || 22) * (0.9 + 0.2 * (extent / 600));   // 大小随半径微调
  const rx = r * (1.05 + 0.12 * (ih(seed, 1, 2, 3) - 0.5));
  const ry = r * (0.82 + 0.14 * (ih(seed, 4, 5, 6) - 0.5));
  // 城墙/外环轮廓（18 点带噪声）
  const n = 18;
  const loop = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * Math.PI * 2;
    const k = 0.88 + 0.20 * ih(seed, i, 11, 7) + 0.06 * Math.sin(th * 3 + seed % 7);
    loop.push([Math.round(Math.cos(th) * rx * k * 100) / 100, Math.round(Math.sin(th) * ry * k * 100) / 100]);
  }
  // 主干路骨架：2 条穿城 + 1~2 条斜向/环线（现代多一条环路）
  const roads = [];
  const mainAngles = [ih(seed, 21, 22, 9) * 0.5 + 0.15, ih(seed, 23, 24, 10) * 0.5 + 1.45];
  for (const a of mainAngles) {
    const pts = [];
    const ca = Math.cos(a), sa = Math.sin(a);
    const bend = (ih(seed, 31, 32, 11) - 0.5) * r * 0.35;
    for (let k = 0; k <= 4; k++) {
      const t = (k / 4) * 2 - 1;   // -1..1
      const along = t * r * 1.02;
      const side = Math.sin(t * Math.PI) * bend;
      pts.push([Math.round((ca * along - sa * side) * 100) / 100, Math.round((sa * along + ca * side) * 100) / 100]);
    }
    roads.push({ pts, grade: 'arterial' });
  }
  if (era === 'modern' || era === 'open') {
    const ring = [];
    for (let i = 0; i <= 16; i++) {
      const th = (i / 16) * Math.PI * 2;
      ring.push([Math.round(Math.cos(th) * rx * 0.62 * 100) / 100, Math.round(Math.sin(th) * ry * 0.62 * 100) / 100]);
    }
    roads.push({ pts: ring, grade: era === 'modern' ? 'main' : 'ring' });
  }
  if (ih(seed, 41, 42, 12) < 0.6) {
    const a = ih(seed, 43, 44, 13) * Math.PI;
    const L = r * 0.8;
    roads.push({ pts: [[Math.round(-Math.cos(a) * L * 100) / 100, Math.round(-Math.sin(a) * L * 100) / 100], [Math.round(Math.cos(a) * L * 100) / 100, Math.round(Math.sin(a) * L * 100) / 100]], grade: 'lane' });
  }
  const glyph = { id, layer, era, r, loop, roads, key };
  glyphCache.set(key, glyph);
  if (glyphCache.size > 600) { const k0 = glyphCache.keys().next().value; glyphCache.delete(k0); }
  return glyph;
}

/** 城际路：每座城连到最近的 1~2 座（按节点坐标算；按输入签名缓存） */
export function intercityRoads(cities) {
  if (!Array.isArray(cities) || cities.length < 2) return [];
  const sig = cities.map((c) => `${c.id}:${(c.x | 0)},${(c.y | 0)}:${c.glyph.key}`).join('|');
  const hit = interCityCache.get(sig);
  if (hit) return hit;
  const pairs = [];
  const seen = new Set();
  for (let i = 0; i < cities.length; i++) {
    const dists = [];
    for (let j = 0; j < cities.length; j++) {
      if (i === j) continue;
      const d = Math.hypot(cities[j].x - cities[i].x, cities[j].y - cities[i].y);
      dists.push([d, j]);
    }
    dists.sort((a, b) => a[0] - b[0]);
    const want = Math.min(2, dists.length);
    for (let k = 0; k < want; k++) {
      const [d, j] = dists[k];
      if (d > 900) continue;   // 太远不连（避免横跨整图）
      const a = Math.min(i, j), b = Math.max(i, j);
      const key = a + ',' + b;
      if (seen.has(key)) continue;
      seen.add(key);
      const A = cities[i], B = cities[j];
      const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
      const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1;
      const bend = (ih(hashStr(key), 1, 2, 14) - 0.5) * Math.min(60, L * 0.12);
      const cx = mx - (dy / L) * bend, cy = my + (dx / L) * bend;
      pairs.push({ ax: A.x, ay: A.y, bx: B.x, by: B.y, cx, cy });
    }
  }
  interCityCache.set(sig, pairs);
  if (interCityCache.size > 80) { const k0 = interCityCache.keys().next().value; interCityCache.delete(k0); }
  return pairs;
}

/**
 * 在区域图世界坐标里画一座城的简版（ctx 已变换到 world）。
 * opts: { scale, selected, fast }
 */
export function drawCityOverviewGlyph(ctx, glyph, x, y, opts = {}) {
  const scale = Number(opts.scale) > 0 ? Number(opts.scale) : 1;
  const px = (v) => v / scale;   // 屏幕恒定像素 → 世界单位
  const selected = !!opts.selected;
  if (opts.fast) {
    ctx.beginPath(); ctx.arc(x, y, Math.max(4, glyph.r * 0.35), 0, Math.PI * 2);
    ctx.fillStyle = glyph.era === 'modern' ? '#8fb4c9' : '#d8c8a8';
    ctx.fill();
    return;
  }
  const col = glyph.era === 'earth' ? '#b3a17c'
    : glyph.era === 'ruin' ? '#8b8271'
      : glyph.era === 'open' ? '#cfcabc'
        : glyph.era === 'modern' ? '#9fb4c7' : '#8d7a5c';
  // 城底（纸色）
  ctx.save();
  ctx.beginPath();
  glyph.loop.forEach((p, i) => { if (i) ctx.lineTo(x + p[0], y + p[1]); else ctx.moveTo(x + p[0], y + p[1]); });
  ctx.closePath();
  ctx.fillStyle = glyph.era === 'modern' ? 'rgba(238,241,243,0.92)' : 'rgba(244,240,229,0.92)';
  ctx.fill();
  // 城墙/外环：残城/开城用虚线，现代不画墙只画环路（环路在 roads 里）
  if (glyph.era !== 'modern') {
    ctx.strokeStyle = col;
    ctx.lineWidth = px(glyph.era === 'earth' ? 3.2 : 2.2);
    if (glyph.era === 'ruin' || glyph.era === 'open') {
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([px(5), px(3)]);
    }
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  }
  // 主干路骨架
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const rd of glyph.roads) {
    if (!rd || !rd.pts || rd.pts.length < 2) continue;
    const wCase = rd.grade === 'arterial' ? 3.4 : 2.4;
    ctx.beginPath();
    rd.pts.forEach((p, i) => { if (i) ctx.lineTo(x + p[0], y + p[1]); else ctx.moveTo(x + p[0], y + p[1]); });
    ctx.strokeStyle = rd.grade === 'arterial' ? '#c9a45e' : '#c7bfad';
    ctx.lineWidth = px(wCase);
    ctx.stroke();
    ctx.strokeStyle = rd.grade === 'arterial' ? '#fbf3dc' : (glyph.era === 'modern' ? '#ffffff' : '#fdfbf5');
    ctx.lineWidth = px(wCase - 1.3);
    ctx.stroke();
  }
  if (selected) {
    ctx.beginPath();
    ctx.arc(x, y, glyph.r * 1.12 + px(4), 0, Math.PI * 2);
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = px(2.2);
    ctx.stroke();
  }
  ctx.restore();
}

/** 画城际路（在城简版之前调用；同一 ctx 世界坐标） */
export function drawIntercityRoad(ctx, pair, opts = {}) {
  const scale = Number(opts.scale) > 0 ? Number(opts.scale) : 1;
  const px = (v) => v / scale;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pair.ax, pair.ay);
  if (typeof ctx.quadraticCurveTo === 'function') ctx.quadraticCurveTo(pair.cx, pair.cy, pair.bx, pair.by);
  else ctx.lineTo(pair.bx, pair.by);
  ctx.strokeStyle = '#b39a6a'; ctx.lineWidth = px(3.0); ctx.stroke();
  ctx.strokeStyle = '#f3e6c4'; ctx.lineWidth = px(1.7); ctx.stroke();
  if (typeof ctx.setLineDash === 'function') {
    ctx.setLineDash([px(4), px(4)]);
    ctx.strokeStyle = 'rgba(140,112,64,0.55)'; ctx.lineWidth = px(0.9); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

export function cityOverviewStats() {
  return { glyphs: glyphCache.size, intercity: interCityCache.size, computed: computeCount };
}
export function clearCityOverviewCache() {
  glyphCache.clear(); interCityCache.clear(); computeCount = 0;
}
