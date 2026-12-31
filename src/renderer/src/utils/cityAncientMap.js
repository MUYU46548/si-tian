/**
 * cityAncientMap.js —— 古城 MapLibre 渲染（2026-12-31：古城四档（砖石/土城/残城/开城）从 Canvas2D 烘焙迁到新渲染栈）
 *
 * 口径：data（cityDoc）→ OpenMapTiles 语义风格的自建 GeoJSON 源 → MapLibre 样式出图；
 *       色彩/线宽/字号沿用 cityDocRender 的纸面制图色板（CITY_DOC_PALETTE / ERA_WALL_PAL / ERA_MOAT_PAL），
 *       保证古城“制图观感”不丢。交互与编辑叠加层仍走上层 Canvas2D（CityCanvas）。
 *
 * 数据源（anc-*）：
 *   anc-country（郊野田块/林地/村舍）· anc-suburb（关厢房）· anc-blocks（街坊底/园圃/宫城/空园）
 *   anc-parcels（屋顶）· anc-water（湖/江/支流）· anc-moat（护城河/干壕）
 *   anc-roads（各等级道路 + 关厢巷）· anc-bridges（跨江桥 pair + 过水桥 cross）
 *   anc-walls / anc-wall-points（城墙、城门、敌台、水门、瓮城、林荫环、残墙虚线）
 *   anc-landmark-compounds（地标院落主屋）· anc-landmarks / anc-labels / anc-street-labels / anc-poi-labels / anc-pois
 */
import { lotRoofRect, buildRoofCorridor, clipRoofOfRoads } from './cityParcels.js';
import { CITY_DOC_PALETTE, cityDocBg } from './cityDocRender.js';
import { fontBase, docToLngLat } from './cityModernMap.js';
import { drawCanvasIcon } from './canvasIcon.js';

const P = CITY_DOC_PALETTE;

// 时代档城墙色板（与 cityDocRender.js 的 ERA_WALL_PAL 同值；那边没导出，这里复制一份）
const ERA_WALL_PAL = {
  stone: { case: '#7e7462', face: '#f2e9d4', tower: '#f4eddb', post: '#f5efdd', bridge: '#eae3d0', roof: '#a88f73', fence: '#9c855e' },
  earth: { case: '#b3a17c', face: '#dccfae', tower: '#cdbd9b', post: '#d3c3a0', bridge: '#cdbd9b', roof: '#9c855e', fence: '#9c855e' },
  ruin: { case: '#8b8271', face: '#e9e3d3', tower: '#ece7d8', post: '#ece7d8', bridge: '#e6e0d0', roof: '#b6afa1', fence: '#9c855e' },
  open: { case: '#cfcabc', face: '#fdfcf7', tower: '#f4eddb', post: '#f5efdd', bridge: '#eae3d0', roof: '#cfcabc', fence: '#9c855e' },
};
const ERA_MOAT_PAL = {
  water: { edge: '#83b4c9', fill: '#9dc8de', inner: '#b8dce9' },
  dry: { edge: '#b9a97f', fill: '#c3b48e', inner: '#8f7f5c' },
};
const LM_ROOF_ERAS = {
  stone: { main: '#c8c9c6', mid: '#d5d6d3', light: '#e0e1de', dark: '#b3b5b2', stroke: '#8b8e8b' },
  earth: { main: '#bfa478', mid: '#d0b992', light: '#ddc9a5', dark: '#a68d64', stroke: '#7f6d4e' },
  ruin: { main: '#c4bdad', mid: '#d2ccbd', light: '#ddd8cb', dark: '#afa898', stroke: '#888174' },
  open: { main: '#e5e6eb', mid: '#eeeef1', light: '#f6f6f8', dark: '#d5d7dc', stroke: '#afb2b8' },
};

export const ANCIENT_SOURCE_IDS = [
  'anc-country', 'anc-suburb', 'anc-blocks', 'anc-yards', 'anc-parcels',
  'anc-water', 'anc-water-land', 'anc-moat', 'anc-roads', 'anc-bridges', 'anc-walls', 'anc-wall-points',
  'anc-landmarks', 'anc-landmark-compounds', 'anc-labels', 'anc-street-labels', 'anc-poi-labels', 'anc-pois',
];

const eraOfDoc = (doc) => {
  const e = (doc && doc.params && doc.params.era) || (doc && doc.meta && doc.meta.era) || 'stone';
  return ERA_WALL_PAL[e] ? e : 'stone';
};
const protoScaleOf = (doc) => {
  const s = doc && doc.meta && doc.meta.proto && Number(doc.meta.proto.scale);
  return s > 0 ? s : 1;
};

// ── GeoJSON 小工具 ──
const fc = (features = []) => ({ type: 'FeatureCollection', features });
const feat = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
const toLL = (p) => docToLngLat(p[0], p[1]);
function ringOf(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  const out = poly.map(toLL);
  out.push(out[0]);
  return out;
}
function lineOf(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  return pts.map(toLL);
}
function polyFeat(poly, props = {}) {
  const r = ringOf(poly);
  return r ? feat({ type: 'Polygon', coordinates: [r] }, props) : null;
}
function lineFeat(pts, props = {}) {
  const l = lineOf(pts);
  return l ? feat({ type: 'LineString', coordinates: l }, props) : null;
}
function bandPolygon(pts, widths) {
  const n = pts.length;
  if (n < 2) return null;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const nx = -dy / L, ny = dx / L;
    const half = Math.max(0.3, (Number(widths[i]) || 12) / 2);
    left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
    right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
  }
  return left.concat(right.reverse());
}
function rotRect(cx, cy, w, h, ang) {
  const ca = Math.cos(ang || 0), sa = Math.sin(ang || 0);
  const hw = w / 2, hh = h / 2;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [cx + u * ca - v * sa, cy + u * sa + v * ca]);
}

/** 由 cityDoc（古城）构建全部 MapLibre GeoJSON 源 */
export function ancientSourcesFromDoc(doc) {
  const L = (doc && doc.layers) || {};
  const S = protoScaleOf(doc);
  const era = eraOfDoc(doc);
  const wallPal = ERA_WALL_PAL[era];
  const roofPal = LM_ROOF_ERAS[era] || LM_ROOF_ERAS.stone;
  const q = {};
  for (const id of ANCIENT_SOURCE_IDS) q[id] = [];

  // ── 郊野：田块/林地/村舍 ──
  const fieldPal = P.field || {};
  for (const b of (L.country && L.country.blocks) || []) {
    if (!b || !Array.isArray(b.poly)) continue;
    const kind = b.kind || 'crop';
    const arr = fieldPal[kind] || fieldPal.crop || ['#ecefd3'];
    const idx = Math.abs(Math.floor((Number(b.tone) || 0) * 97)) % arr.length;
    const f = polyFeat(b.poly, { c: arr[idx], kind });
    if (f) q['anc-country'].push(f);
  }
  for (const h of (L.country && L.country.hamlets) || []) {
    for (const hh of (h && h.houses) || []) {
      const f = polyFeat(rotRect(hh.x, hh.y, hh.w, hh.h, hh.ang), { c: P.roof[0], kind: 'house' });
      if (f) q['anc-country'].push(f);
    }
  }
  // ── 关厢（城郊小房）──
  for (const lot of (L.suburb && L.suburb.lots) || []) {
    const f = polyFeat(lot, { c: P.roof[1] });
    if (f) q['anc-suburb'].push(f);
  }

  // ── 街坊底（含 cover / palace / vacant / 园圃 / 绿地 / 院地）──
  for (const b of L.blocks || []) {
    if (!b || !Array.isArray(b.poly)) continue;
    let c = null;
    const cover = b.cover || 'built';
    if (b.vacant) c = '#e3e8d4';
    else if (b.palace) c = '#f0e8d4';
    else if (cover !== 'built') c = (P.blockCover && P.blockCover[cover]) || P.blockCover.green;
    else c = P.block[(Number.isFinite(b.tone) ? b.tone : 0) % 4];
    const f = polyFeat(b.poly, { c, cover });
    if (f) q['anc-blocks'].push(f);
    // 古城 cityDoc 的 yardPoly 是旧字段（常为空/残缺坐标），只收坐标齐全的多边形
    const yp = b.yardPoly;
    if (Array.isArray(yp) && yp.length >= 3 && yp.every((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]))) {
      const fy = polyFeat(yp, { c: '#dfe8d0' });
      if (fy) q['anc-yards'].push(fy);
    }
  }

  // ── 屋顶：parcel → lotRoofRect → 路廊裁剪 ──
  let corridor = null;
  if (Array.isArray(L.roads) && L.roads.length) {
    const widths = {};
    for (const [g, spec] of Object.entries(P.road)) widths[g] = { w: spec.w * S, case: spec.case * S };
    try { corridor = buildRoofCorridor(L.roads, widths, 24, 2.5 * S); } catch (e) { corridor = null; }
  }
  const estateBlockIds = new Set();
  for (const b of L.blocks || []) {
    if (!b || !b.estate || !b.estatePlan) continue;
    estateBlockIds.add(b.id);
    const roofs = (b.estatePlan && b.estatePlan.roofs) || [];
    for (let ri = 0; ri < roofs.length; ri++) {
      const r = roofs[ri];
      const tone = (ri + (roofs.length > 2 ? 1 : 0)) % 3 === 0 ? 'dark' : (ri % 3 === 1 ? 'light' : 'mid');
      const f = polyFeat(r, { c: roofPal[tone] || roofPal.mid });
      if (f) q['anc-parcels'].push(f);
    }
  }
  const blockById = new Map((L.blocks || []).map((b) => [b && b.id, b]));
  for (const p of L.parcels || []) {
    if (!p || !Array.isArray(p.poly) || p.poly.length < 3) continue;
    const blk = blockById.get(p.blockId);
    if (blk && estateBlockIds.has(blk.id)) continue;   // 大院街区屋顶已由 estatePlan 出
    const dens = blk && Number.isFinite(blk.dens) ? blk.dens : 0.6;
    const gap = (dens > 0.62 ? 0.7 : dens > 0.32 ? 0.8 : 0.9) * S;
    let roof = lotRoofRect(p.poly, gap);
    if (!roof || roof.length < 3) continue;
    if (corridor) {
      try { roof = clipRoofOfRoads(roof, corridor, 8 * S * S); } catch (e) { /* ignore */ }
    }
    if (!roof || roof.length < 3) continue;
    const isCourt = p.court && (p.courtGreen !== undefined ? p.courtGreen : false);
    const tone = Number.isFinite(p.tone) ? p.tone : 0;
    const c = isCourt ? P.roofCourt : P.roof[((tone % 3) + 3) % 3];
    const f = polyFeat(roof, { c });
    if (f) q['anc-parcels'].push(f);
  }

  // ── 水系：湖 / 江 / 支流 / 护城河 ──
  const W = (L.water && L.water.rivers) || [];
  for (const rv of W) {
    if (!rv || !Array.isArray(rv.pts) || rv.pts.length < 2) continue;
    const ws = Array.isArray(rv.ws) && rv.ws.length === rv.pts.length ? rv.ws : rv.pts.map(() => rv.w || 24);
    const ring = bandPolygon(rv.pts, ws);
    const f = ring ? polyFeat(ring, { c: P.water }) : null;
    if (f) q['anc-water'].push(f);
    const lf = lineFeat(rv.pts, { c: P.waterEdge });
    if (lf) q['anc-water'].push(lf);
  }
  for (const t of (L.water && L.water.tributaries) || []) {
    if (!t || !Array.isArray(t.pts) || t.pts.length < 2) continue;
    const n = t.pts.length;
    const ws = t.pts.map((_, i) => {
      const k = i / Math.max(1, n - 1);
      return (Number(t.w0) || 1.2 * S) + ((Number(t.w1) || 6 * S) - (Number(t.w0) || 1.2 * S)) * k;
    });
    const ring = bandPolygon(t.pts, ws);
    const f = ring ? polyFeat(ring, { c: P.water }) : null;
    if (f) q['anc-water'].push(f);
  }
  for (const lk of (L.water && L.water.lakes) || []) {
    if (!lk || !Array.isArray(lk.poly)) continue;
    const f = polyFeat(lk.poly, { c: P.water });
    if (f) q['anc-water'].push(f);
  }
  // 水系形态：汊道（水面）、江心洲（陆地，压在水面上）、湿地（浅绿）
  const morph = (L.water && L.water.morph) || {};
  for (const b of morph.braids || []) {
    if (!b || !Array.isArray(b.pts) || b.pts.length < 2) continue;
    const ws = Array.isArray(b.ws) && b.ws.length === b.pts.length ? b.ws : b.pts.map(() => 18);
    const ring = bandPolygon(b.pts, ws);
    const f = ring ? polyFeat(ring, { c: P.water }) : null;
    if (f) q['anc-water'].push(f);
  }
  for (const s of morph.islands || []) {
    if (!s || !Array.isArray(s.poly) || s.poly.length < 3) continue;
    const fo = polyFeat(s.poly, { c: '#e7e5cf' });
    if (fo) q['anc-water-land'].push(fo);
    if (Number.isFinite(s.cx) && Number.isFinite(s.cy)) {
      const inner = s.poly.map((p) => [s.cx + (p[0] - s.cx) * 0.72, s.cy + (p[1] - s.cy) * 0.72]);
      const fi = polyFeat(inner, { c: '#d6e1bd' });
      if (fi) q['anc-water-land'].push(fi);
    }
  }
  for (const w of morph.wetlands || []) {
    if (!w || !Array.isArray(w.poly) || w.poly.length < 3) continue;
    const f = polyFeat(w.poly, { c: '#cfe0c3' });
    if (f) q['anc-water-land'].push(f);
  }
  const wall = L.walls && L.walls[0];
  if (wall && Array.isArray(wall.moat) && wall.moat.length) {
    for (const run of wall.moat) {
      const lf = lineFeat(run, { c: 'moat' });
      if (lf) q['anc-moat'].push(lf);
    }
  }

  // ── 道路（含关厢巷）──
  for (const r of L.roads || []) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const lf = lineFeat(r.pts, { grade: r.grade || 'lane' });
    if (lf) q['anc-roads'].push(lf);
  }
  for (const lane of (L.suburb && L.suburb.lanes) || []) {
    const lf = lineFeat(lane, { grade: 'lane' });
    if (lf) q['anc-roads'].push(lf);
  }

  // ── 桥：pair 跨江桥 / cross 过水桥 ──
  for (const b of L.bridges || []) {
    if (!b) continue;
    if (b.kind === 'pair' && Array.isArray(b.a) && Array.isArray(b.b)) {
      const lf = lineFeat([b.a, b.b], { kind: 'pair' });
      if (lf) q['anc-bridges'].push(lf);
    } else if (b.kind === 'cross' && Array.isArray(b.pts) && b.pts.length >= 2) {
      const lf = lineFeat(b.pts, { kind: 'cross', grade: b.grade || 'lane' });
      if (lf) q['anc-bridges'].push(lf);
    }
  }

  // ── 城墙 / 城门 / 敌台 / 水门 / 瓮城 / 残墙 / 开城环道 ──
  if (wall && Array.isArray(wall.loop) && wall.loop.length >= 3) {
    const loop = wall.loop, solid = wall.solid || [], n = loop.length;
    if (era === 'open') {
      const ring = loop.concat([loop[0]]);
      const lf = lineFeat(ring, { kind: 'ring' });
      if (lf) q['anc-walls'].push(lf);
    } else {
      // 实墙段（按 solid 断开；城门处不切，门亭随后压上）
      let cur = [];
      const flush = () => { if (cur.length >= 2) { const lf = lineFeat(cur, { kind: 'wall' }); if (lf) q['anc-walls'].push(lf); } cur = []; };
      for (let i = 0; i < n; i++) {
        const a = loop[i], b = loop[(i + 1) % n];
        if (!solid[i]) { flush(); continue; }
        if (!cur.length) cur.push(a);
        cur.push(b);
      }
      flush();
      // 残城：拆掉的墙段留浅虚线旧址
      if (era === 'ruin') {
        let g = [];
        const flushG = () => { if (g.length >= 2) { const lf = lineFeat(g, { kind: 'gone' }); if (lf) q['anc-walls'].push(lf); } g = []; };
        for (let i = 0; i < n; i++) {
          const a = loop[i], b = loop[(i + 1) % n];
          if (solid[i]) { flushG(); continue; }
          if (!g.length) g.push(a);
          g.push(b);
        }
        flushG();
      }
      const thick = Number(wall.thick) || 2.2 * S;
      for (const wg of wall.waterGates || []) {
        const lf = lineFeat([[wg.ax, wg.ay], [wg.bx, wg.by]], { kind: 'watergate' });
        if (lf) q['anc-walls'].push(lf);
      }
      for (const bc of wall.barbicans || []) {
        if (!bc || !Array.isArray(bc.loop) || bc.loop.length < 3) continue;
        const lf = lineFeat(bc.loop.concat([bc.loop[0]]), { kind: 'barbican' });
        if (lf) q['anc-walls'].push(lf);
      }
      for (const t of wall.towers || []) {
        if (!t || !Number.isFinite(t.x)) continue;
        q['anc-wall-points'].push(feat({ type: 'Point', coordinates: toLL([t.x, t.y]) }, { kind: 'tower', r: thick * 1.15 }));
      }
      for (const g of wall.gates || []) {
        if (!g || !Number.isFinite(g.x)) continue;
        q['anc-wall-points'].push(feat({ type: 'Point', coordinates: toLL([g.x, g.y]) }, { kind: 'gate' }));
        if (g.bridge) {
          const d0 = thick / 2 + 1.5 * S, d1 = (Number(wall.moatD) || 0) + (Number(wall.moatW) || 0) / 2 + 2.5 * S;
          const A = [g.x + (g.nx || 0) * d0, g.y + (g.ny || 0) * d0];
          const B = [g.x + (g.nx || 0) * d1, g.y + (g.ny || 0) * d1];
          const lf = lineFeat([A, B], { kind: 'gatebridge' });
          if (lf) q['anc-walls'].push(lf);
        }
      }
    }
  }

  // ── 地标：院落主屋 + 地标点 ──
  for (const lm of L.landmarks || []) {
    if (!lm || !Number.isFinite(lm.x)) continue;
    if (lm.compound && Number(lm.w) > 0 && Number(lm.d) > 0) {
      const f = polyFeat(rotRect(lm.x, lm.y, lm.w, lm.d, lm.ang || 0), { c: roofPal.main, kind: lm.kind || 'other' });
      if (f) q['anc-landmark-compounds'].push(f);
    }
    q['anc-landmarks'].push(feat({ type: 'Point', coordinates: toLL([lm.x, lm.y]) }, {
      kind: lm.kind || 'other', name: lm.name || '', landmark: true,
    }));
  }

  // ── 标注：城名 / 坊名 / 地标名 / 路名 / POI 名 ──
  const roadById = new Map((L.roads || []).map((r) => [r && r.id, r]));
  for (const l of L.labels || []) {
    if (!l || !l.text || !Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
    const kind = l.kind || 'custom';
    if (kind === 'street') {
      const rd = l.roadId ? roadById.get(l.roadId) : null;
      if (rd && Array.isArray(rd.pts) && rd.pts.length >= 2) {
        const lf = lineFeat(rd.pts, { text: String(l.text), kind: 'street' });
        if (lf) q['anc-street-labels'].push(lf);
        continue;
      }
    }
    if (kind === 'poi') {
      q['anc-poi-labels'].push(feat({ type: 'Point', coordinates: toLL([l.x, l.y]) }, { text: String(l.text), kind: 'poi' }));
      continue;
    }
    q['anc-labels'].push(feat({ type: 'Point', coordinates: toLL([l.x, l.y]) }, { text: String(l.text), kind }));
  }

  // ── POI 圆标（symbol 图层自带避让：重叠的圆标自动让位，不会像直画圆点那样糊成一锅粥）──
  for (const p of L.pois || []) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const icon = p.icon || 'map-pin';
    const color = p.color || '#c9704a';
    q['anc-pois'].push(feat({ type: 'Point', coordinates: toLL([p.x, p.y]) }, {
      id: p.id || '', kind: p.kind || 'shop', icon, color, name: p.name || '',
      badge: 'anc-badge-' + icon + '-' + String(color).replace('#', ''),
    }));
  }

  const out = {};
  for (const id of ANCIENT_SOURCE_IDS) out[id] = fc(q[id]);
  return out;
}

// ── 米 → 当前 zoom 下的像素（MapLibre 相机口径与 cityModernMap.cameraForView 同一把尺）──
const WORLD_M_PER_PX_Z0 = 40075016.686 / 512;
const LAT_COS = Math.cos((31.2324 * Math.PI) / 180);
const PX_PER_M_Z0 = 1 / (WORLD_M_PER_PX_Z0 * LAT_COS);
export function metersToPxExpr(meters) {
  const m = Number(meters) || 0;
  return ['interpolate', ['exponential', 2], ['zoom'], 0, m * PX_PER_M_Z0, 24, m * PX_PER_M_Z0 * 16777216];
}

// 2026-12-31 观感：MapLibre 里纯矢量线比 Canvas2D 细，旧口径线宽（4px 原型 ≈1.9m）读不出主次；
// 按等级整体放大一档（仍是原来的配色/层级，只让主干、主街、官道分得开）
const ROAD_BOOST = { outer: 1.15, lane: 1.0, river: 1.25, main: 1.32, highway: 1.4, arterial: 1.5 };
function roadWidthsM(S) {
  const out = {};
  for (const [g, spec] of Object.entries(P.road)) {
    const b = ROAD_BOOST[g] || 1;
    out[g] = { w: spec.w * S * b, case: spec.case * S * b };
  }
  return out;
}

/** 古城底图（旧 Canvas2D 手绘观感）作为 MapLibre 图片源的地理四角：[左上, 右上, 右下, 左下] */
export function ancientBaseCorners(doc) {
  const fw = (doc && doc.frame && doc.frame.w) || 600;
  const fh = (doc && doc.frame && doc.frame.h) || 600;
  return [docToLngLat(-fw / 2, fh / 2), docToLngLat(fw / 2, fh / 2), docToLngLat(fw / 2, -fh / 2), docToLngLat(-fw / 2, -fh / 2)];
}

/**
 * 古城“保观感”渲染栈（2026-12-31 修）：
 * 试过纯矢量重画 → 屋脊/树点/田垄/晕渲/院落细节全丢，用户判“极大倒退”。
 * 现在古城底图改走 MapLibre 图片源（image source）：底图位图由原 cityDocRender 手绘画法烘焙（观感 100% 保留），
 * 相机缩放/平移/导出全由 MapLibre 统一接管（和现代城同一套栈）；POI/文字/编辑叠加仍在 Canvas2D 上层。
 */
export function buildAncientImageStyle(doc, loc, imageUrl) {
  return {
    version: 8,
    sources: {
      'anc-base': { type: 'image', url: imageUrl, coordinates: ancientBaseCorners(doc) },
    },
    layers: [
      { id: 'anc-bg', type: 'background', paint: { 'background-color': cityDocBg(doc) } },
      { id: 'anc-base', type: 'raster', source: 'anc-base', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': 1 } },
    ],
  };
}

/** 古城 MapLibre 样式（含全部 anc-* 源；空源先建好，load 后 updateAncientSources 灌数据） */
export function buildAncientStyle(doc, loc) {
  const S = protoScaleOf(doc);
  const era = eraOfDoc(doc);
  const wallPal = ERA_WALL_PAL[era];
  const roofPal = LM_ROOF_ERAS[era] || LM_ROOF_ERAS.stone;
  const base = fontBase(loc);
  const sources = {};
  for (const id of ANCIENT_SOURCE_IDS) sources[id] = { type: 'geojson', data: fc() };
  const layers = [];
  const push = (l) => layers.push(l);

  push({ id: 'anc-bg', type: 'background', paint: { 'background-color': P.bg } });
  push({ id: 'anc-country', type: 'fill', source: 'anc-country', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.94 } });
  push({ id: 'anc-suburb', type: 'fill', source: 'anc-suburb', paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': P.roofEdge } });
  push({ id: 'anc-blocks', type: 'fill', source: 'anc-blocks', paint: { 'fill-color': ['get', 'c'] } });
  push({ id: 'anc-yards', type: 'fill', source: 'anc-yards', paint: { 'fill-color': ['get', 'c'] } });
  // 屋顶：淡投影（右下偏 1px）→ 屋面底色 → 瓦垄纹理（pattern）→ 屋脊边线（2026-12-31 观感：别让成片屋顶糊成一个灰块）
  push({ id: 'anc-parcels-shadow', type: 'fill', source: 'anc-parcels', paint: { 'fill-color': 'rgba(72,62,46,0.16)', 'fill-translate': [1.1, 1.4] } });
  push({ id: 'anc-parcels', type: 'fill', source: 'anc-parcels', paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': P.roofEdge } });
  push({ id: 'anc-parcels-pattern', type: 'fill', source: 'anc-parcels', paint: { 'fill-pattern': 'anc-roof-pattern' } });
  push({ id: 'anc-parcels-outline', type: 'line', source: 'anc-parcels', layout: { 'line-join': 'round' }, paint: { 'line-color': '#a9a59b', 'line-width': metersToPxExpr(0.34 * S) } });

  // 道路：郊野路 → 巷 → 滨河路 → 主街 → 官道 → 主干（同 cityDocRender ROAD_ORDER）
  const order = ['outer', 'lane', 'river', 'main', 'highway', 'arterial'];
  const rw = roadWidthsM(S);
  for (const g of order) {
    const spec = P.road[g];
    if (!spec) continue;
    const flt = ['==', ['get', 'grade'], g];
    if (spec.case) {
      push({
        id: 'anc-road-' + g + '-case', type: 'line', source: 'anc-roads', filter: flt,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': spec.edge, 'line-width': metersToPxExpr(rw[g].case) },
      });
    }
    push({
      id: 'anc-road-' + g, type: 'line', source: 'anc-roads', filter: flt,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': spec.fill, 'line-width': metersToPxExpr(rw[g].w) },
    });
  }

  // 地标院落主屋
  push({
    id: 'anc-landmark-compounds', type: 'fill', source: 'anc-landmark-compounds',
    paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': roofPal.stroke },
  });
  push({
    id: 'anc-landmark-compounds-line', type: 'line', source: 'anc-landmark-compounds',
    paint: { 'line-color': roofPal.stroke, 'line-width': metersToPxExpr(0.5 * S) },
  });

  // 水系（压在路上，和 Canvas2D 旧顺序一致：水 → 墙 → 桥）
  push({ id: 'anc-water', type: 'fill', source: 'anc-water', paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': P.waterEdge } });
  push({ id: 'anc-water-outline', type: 'line', source: 'anc-water', filter: ['==', ['geometry-type'], 'Polygon'], layout: { 'line-join': 'round' }, paint: { 'line-color': '#6fa5bf', 'line-width': metersToPxExpr(0.9 * S) } });
  push({ id: 'anc-water-land', type: 'fill', source: 'anc-water-land', paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': P.waterEdge } });
  const wallObj = doc && doc.layers && doc.layers.walls && doc.layers.walls[0];
  if (wallObj && Array.isArray(wallObj.moat) && wallObj.moat.length) {
    const mp = ERA_MOAT_PAL[wallObj.moatKind || 'water'] || ERA_MOAT_PAL.water;
    const mw = Number(wallObj.moatW) || 7.5 * S;
    push({ id: 'anc-moat-case', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.edge, 'line-width': metersToPxExpr(mw + 2.6 * S) } });
    push({ id: 'anc-moat-fill', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.fill, 'line-width': metersToPxExpr(mw) } });
    push({ id: 'anc-moat-inner', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.inner, 'line-width': metersToPxExpr(mw * 0.4), 'line-opacity': 0.6 } });
  }

  // 城墙（含开城环道 / 残城虚线 / 水门 / 瓮城 / 门桥）
  if (era === 'open') {
    push({ id: 'anc-wall-ring-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'ring'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': P.road.arterial.edge, 'line-width': metersToPxExpr(5.6 * S) } });
    push({ id: 'anc-wall-ring-fill', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'ring'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': P.road.arterial.fill, 'line-width': metersToPxExpr(3.9 * S) } });
  } else {
    const thick = Number(wallObj && wallObj.thick) || 2.2 * S;
    push({ id: 'anc-wall-gone', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gone'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#c6bda6', 'line-width': metersToPxExpr(1.3 * S), 'line-dasharray': [3, 2.4] } });
    push({ id: 'anc-wall-case', type: 'line', source: 'anc-walls', filter: ['in', ['get', 'kind'], ['literal', ['wall', 'barbican']]], layout: { 'line-cap': 'butt', 'line-join': 'miter' }, paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(thick + 1.3 * S) } });
    push({ id: 'anc-wall-face', type: 'line', source: 'anc-walls', filter: ['in', ['get', 'kind'], ['literal', ['wall', 'barbican']]], layout: { 'line-cap': 'butt', 'line-join': 'miter' }, paint: { 'line-color': wallPal.face, 'line-width': metersToPxExpr(Math.max(0.3, thick - 1.0 * S)) } });
    push({ id: 'anc-wall-watergate-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'watergate'], paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(thick * 0.9 + 1.3 * S) } });
    push({ id: 'anc-wall-watergate-face', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'watergate'], paint: { 'line-color': wallPal.face, 'line-width': metersToPxExpr(Math.max(0.3, thick * 0.9 - 0.4 * S)) } });
    push({ id: 'anc-wall-gatebridge-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gatebridge'], paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(8.4 * S) } });
    push({ id: 'anc-wall-gatebridge-fill', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gatebridge'], paint: { 'line-color': wallPal.bridge, 'line-width': metersToPxExpr(6.6 * S) } });
    push({ id: 'anc-wall-towers', type: 'circle', source: 'anc-wall-points', filter: ['==', ['get', 'kind'], 'tower'], paint: { 'circle-color': wallPal.tower, 'circle-stroke-color': wallPal.case, 'circle-stroke-width': 1.1, 'circle-radius': metersToPxExpr(thick * 1.15) } });
    push({ id: 'anc-wall-gates', type: 'circle', source: 'anc-wall-points', filter: ['==', ['get', 'kind'], 'gate'], paint: { 'circle-color': wallPal.tower, 'circle-stroke-color': wallPal.case, 'circle-stroke-width': 1.2, 'circle-radius': metersToPxExpr(Math.min(4.2 * S, 4.6)) } });
  }

  // 桥：pair 跨江桥 + cross 过水桥
  push({ id: 'anc-bridge-pair-case', type: 'line', source: 'anc-bridges', filter: ['==', ['get', 'kind'], 'pair'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#cbc6b8', 'line-width': metersToPxExpr(6.2 * S) } });
  push({ id: 'anc-bridge-pair-fill', type: 'line', source: 'anc-bridges', filter: ['==', ['get', 'kind'], 'pair'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#fdfcf7', 'line-width': metersToPxExpr(4.0 * S) } });
  for (const g of order) {
    const spec = P.road[g];
    if (!spec) continue;
    const b = ROAD_BOOST[g] || 1;
    const flt = ['all', ['==', ['get', 'kind'], 'cross'], ['==', ['get', 'grade'], g]];
    if (spec.case) {
      push({ id: 'anc-bridge-cross-' + g + '-case', type: 'line', source: 'anc-bridges', filter: flt, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': spec.edge, 'line-width': metersToPxExpr((spec.case + 0.7) * S * b) } });
    }
    push({ id: 'anc-bridge-cross-' + g, type: 'line', source: 'anc-bridges', filter: flt, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': spec.fill, 'line-width': metersToPxExpr((spec.w + 0.3) * S * b) } });
  }

  // POI 圆标：白边彩圆 + 白色小图标按 color×icon 预生成成图片，用 symbol 层出（自带避让：重叠的圆标自动让位）
  push({
    id: 'anc-pois', type: 'symbol', source: 'anc-pois',
    layout: {
      'icon-image': ['get', 'badge'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 16.5, 0.62, 17.4, 0.82, 20, 1.05],
      'icon-padding': 2,
    },
  });

  // 文字标注（MapLibre 自带避让；尺寸/配色照 layoutCityDecor 的古城档）
  push({
    id: 'anc-label-poi', type: 'symbol', source: 'anc-poi-labels', minzoom: 17.3,
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Regular'], 'text-size': 9.5, 'text-offset': [0.9, 0], 'text-anchor': 'left', 'text-padding': 5, 'text-optional': true },
    paint: { 'text-color': '#5d564a', 'text-halo-color': 'rgba(252,249,240,0.92)', 'text-halo-width': 1.2 },
  });
  push({
    id: 'anc-label-street', type: 'symbol', source: 'anc-street-labels',
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'symbol-placement': 'line', 'text-size': 10.5, 'text-letter-spacing': 0.08, 'text-padding': 6, 'text-optional': true, 'symbol-spacing': 260 },
    paint: { 'text-color': '#42566b', 'text-halo-color': 'rgba(250,247,236,0.95)', 'text-halo-width': 1.5 },
  });
  push({
    id: 'anc-label-ward', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'ward'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-padding': 8 },
    paint: { 'text-color': '#6d5f4a', 'text-halo-color': 'rgba(250,247,236,0.95)', 'text-halo-width': 1.8 },
  });
  push({
    id: 'anc-label-landmark', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'landmark'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-padding': 9 },
    paint: { 'text-color': '#4a3626', 'text-halo-color': 'rgba(250,247,236,0.95)', 'text-halo-width': 1.8 },
  });
  push({
    id: 'anc-label-custom', type: 'symbol', source: 'anc-labels', filter: ['in', ['get', 'kind'], ['literal', ['custom', 'other']]],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-padding': 6 },
    paint: { 'text-color': '#5d564a', 'text-halo-color': 'rgba(250,247,236,0.95)', 'text-halo-width': 1.4 },
  });
  push({
    id: 'anc-label-city', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'city'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': 22, 'text-letter-spacing': 0.12, 'text-padding': 14 },
    paint: { 'text-color': '#3a2e20', 'text-halo-color': 'rgba(250,247,236,0.95)', 'text-halo-width': 2.4 },
  });

  return { version: 8, glyphs: base + 'maplibre-fonts/{fontstack}/{range}.pbf', sources, layers };
}

/** 编辑/重生成后同步全部古城源 */
export function updateAncientSources(map, doc) {
  if (!map || !doc) return;
  const data = ancientSourcesFromDoc(doc);
  for (const id of ANCIENT_SOURCE_IDS) {
    const src = map.getSource && map.getSource(id);
    if (src && typeof src.setData === 'function') {
      try { src.setData(data[id] || fc()); } catch (e) { /* 未就绪源忽略 */ }
    }
  }
}

/** 按当前文档里的 POI（color × icon）预生成白边彩圆小徽章（不请求外网 sprite；symbol 层自带避让） */
export function addAncientMapIcons(map, doc) {
  if (!map || typeof document === 'undefined') return;
  // 屋面瓦垄纹理（fill-pattern 平铺）：很淡的横向瓦线与错位短竖缝，只为让成片屋顶有肌理，不抢底色
  try {
    if (!(map.hasImage && map.hasImage('anc-roof-pattern'))) {
      const pcv = document.createElement('canvas');
      pcv.width = 72; pcv.height = 72;
      const pctx = pcv.getContext('2d');
      pctx.strokeStyle = 'rgba(110,100,84,0.20)';
      pctx.lineWidth = 1.4;
      for (let y = 6; y < 72; y += 12) {
        pctx.beginPath(); pctx.moveTo(0, y); pctx.lineTo(72, y); pctx.stroke();
      }
      pctx.strokeStyle = 'rgba(110,100,84,0.13)';
      pctx.lineWidth = 1.1;
      for (let row = 0, y = 12; y < 72; y += 12, row++) {
        const off = (row % 2) * 12;
        for (let x = off; x < 72; x += 24) {
          pctx.beginPath(); pctx.moveTo(x, y - 6); pctx.lineTo(x, y); pctx.stroke();
        }
      }
      map.addImage('anc-roof-pattern', pctx.getImageData(0, 0, 72, 72), { pixelRatio: 2 });
    }
  } catch (e) { /* 纹理失败不影响出图 */ }
  const pois = (doc && doc.layers && doc.layers.pois) || [];
  const seen = new Set();
  for (const p of pois) {
    const icon = (p && p.icon) || 'map-pin';
    const color = (p && p.color) || '#c9704a';
    const id = 'anc-badge-' + icon + '-' + String(color).replace('#', '');
    if (seen.has(id)) continue;
    seen.add(id);
    try {
      if (map.hasImage && map.hasImage(id)) continue;
      const cv = document.createElement('canvas');
      cv.width = 48; cv.height = 48;
      const ctx = cv.getContext('2d');
      const circle = (r, fill, stroke, lw) => {
        ctx.beginPath(); ctx.arc(24, 24, r, 0, Math.PI * 2);
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
      };
      circle(22, '#fdfbf5', 'rgba(70,62,48,0.38)', 2);
      circle(18.2, color, null, 0);
      try { drawCanvasIcon(ctx, icon, 24, 24, 22, '#ffffff'); } catch (e) { /* 图标缺失只少个图标 */ }
      map.addImage(id, ctx.getImageData(0, 0, 48, 48), { pixelRatio: 2 });
    } catch (e) { /* 图标缺失不阻塞地图 */ }
  }
}

/** 图层开关 → 古城 MapLibre 层显隐 */
export function applyAncientVisibility(map, vis) {
  if (!map || !map.getStyle) return;
  try {
    const layers = map.getStyle().layers || [];
    for (const l of layers) {
      if (!l || !l.id) continue;
      const id = String(l.id);
      let show = true;
      if (id === 'anc-bg') show = true;
      else if (id.startsWith('anc-country') || id.startsWith('anc-suburb')) show = vis.country !== false;
      else if (id === 'anc-blocks' || id === 'anc-yards') show = vis.blocks !== false;
      else if (id.startsWith('anc-parcels')) show = vis.parcels !== false;
      else if (id === 'anc-water' || id === 'anc-water-outline' || id === 'anc-water-land' || id.startsWith('anc-moat')) show = vis.water !== false;
      else if (id.startsWith('anc-road')) show = vis.roads !== false;
      else if (id.startsWith('anc-bridge')) show = vis.bridges !== false;
      else if (id.startsWith('anc-wall')) show = vis.walls !== false;
      else if (id.startsWith('anc-landmark')) show = vis.landmarks !== false;
      else if (id === 'anc-label-poi') show = vis.labels !== false && vis.pois !== false;
      else if (id.startsWith('anc-label')) show = vis.labels !== false;
      else if (id.startsWith('anc-poi')) show = vis.pois !== false;
      if (typeof map.setLayoutProperty === 'function') {
        try { map.setLayoutProperty(l.id, 'visibility', show ? 'visible' : 'none'); } catch (e) { /* 背景层无布局可见性 */ }
      }
    }
  } catch (e) { /* ignore */ }
}

export { eraOfDoc };
