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
import { lotRoofRect } from './cityParcels.js';
import { CITY_DOC_PALETTE } from './cityDocRender.js';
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

// 2026-12-31 观感重定调（用户口径：手绘底稿不重要，只要观感成果，对齐现代城 Bright 那档“干净矢量地图”）：
// 干净的浅底 + 低饱和暖灰屋顶 + 白/米色道路 + 清晰蓝水，不做做旧纹理（瓦垄 hatch / 屋顶投影会显得像发霉孔洞）
const ANC = {
  // 直接对齐 modernBrightStyle.json 的 Bright 配色（隔壁现代城已签收的那套观感）
  bg: '#f8f4f0',
  block: ['#f4efe8', '#f2ede6', '#f5f0e9', '#f3eee7'],
  cover: { built: '#f6f1eb', park: '#d8e8c8', garden: '#dbe9cc', green: '#ddeacf', orchard: '#d6e6c4' },
  palace: '#f3e9d8',
  vacant: '#f3efe9',
  roof: ['#dfdbd7', '#dfdbd7', '#dfdbd7'],   // Bright building 同色：统一暖灰，不再 3 色棋盘格
  roofCourt: '#dfe9d5',
  roofEdge: '#d6d1ca',
  water: '#AECFE2',                           // Bright water 同色
  waterEdge: '#93b9d1',
  islandOuter: '#e9e5d8',
  islandInner: '#d8e8c8',
  wetland: '#d6e6c8',
  moat: {
    water: { edge: '#93b9d1', fill: '#AECFE2', inner: '#c5deed' },
    dry: { edge: '#c8b992', fill: '#e3d7bb', inner: '#d2c3a1' },
  },
  road: {
    // Bright 道路语言：primary/secondary 淡黄 (#fea) + 橙边 (#e9ac77)，minor 白 + 灰边 (#cfcdca)
    arterial: { w: 4.0, case: 5.8, fill: '#fea', edge: '#e9ac77' },
    main: { w: 2.8, case: 4.0, fill: '#fea', edge: '#e9ac77' },
    lane: { w: 1.15, case: 0, fill: '#ffffff', edge: '#cfcdca' },
    river: { w: 2.2, case: 3.2, fill: '#ffffff', edge: '#cfcdca' },
    outer: { w: 1.7, case: 2.7, fill: '#ffffff', edge: '#cfcdca' },
    highway: { w: 3.6, case: 5.3, fill: '#fea', edge: '#e9ac77' },
  },
};
// 郊野田块：压成 Bright 那档低饱和浅绿/米色（旧 12 色田块彩虹会被读成花斑）
const FIELD_SOFT = {
  crop: ['#f3efde', '#efeadd', '#f5f1e4', '#eee9d8'],
  meadow: ['#e3efd7', '#dbeacb'],
  pasture: ['#e6f0da', '#dceaca'],
  orchard: ['#d9e8c6', '#d1e2bb'],
  garden: ['#ecefd8', '#e4ead0'],
  paddy: ['#ddebd0', '#d4e4c4'],
  forest: ['#cfe2c0', '#c6dcb5'],
  scrub: ['#ecefe0', '#e4e8d6'],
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
// 2026-12-31 隔离原型加固 A（黑裂缝根因二）：生成器偶发输出连续重复顶点（aurelia·520 实测 road 7 / wall 4 /
// 路名线 2 处；lanxi·520 实测 14 处）。零长度段在部分 WebGL 通道会三角化出 NaN 顶点。统一去重 + 剔除非有限坐标。
const fc = (features = []) => ({ type: 'FeatureCollection', features });
const feat = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
const toLL = (p) => docToLngLat(p[0], p[1]);
function dedupeLL(coords) {
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    const c = coords[i];
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const n = out.length;
    if (n && out[n - 1][0] === c[0] && out[n - 1][1] === c[1]) continue;
    out.push(c);
  }
  return out;
}
function ringOf(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  const out = dedupeLL(poly.map(toLL));
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  if (out.length < 3) return null;
  out.push(out[0]);
  return out;
}
function lineOf(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const out = dedupeLL(pts.map(toLL));
  return out.length >= 2 ? out : null;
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
    const arr = FIELD_SOFT[kind] || FIELD_SOFT.crop;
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
    const f = polyFeat(lot, { c: ANC.roof[0] });
    if (f) q['anc-suburb'].push(f);
  }

  // ── 街坊底（含 cover / palace / vacant / 园圃 / 绿地 / 院地）──
  for (const b of L.blocks || []) {
    if (!b || !Array.isArray(b.poly)) continue;
    let c = null;
    const cover = b.cover || 'built';
    if (b.vacant) c = ANC.vacant;
    else if (b.palace) c = ANC.palace;
    else if (cover !== 'built') c = ANC.cover[cover] || ANC.cover.green;
    else c = ANC.block[(Number.isFinite(b.tone) ? b.tone : 0) % 4];
    const f = polyFeat(b.poly, { c, cover });
    if (f) q['anc-blocks'].push(f);
    // 古城 cityDoc 的 yardPoly 是旧字段（常为空/残缺坐标），只收坐标齐全的多边形
    const yp = b.yardPoly;
    if (Array.isArray(yp) && yp.length >= 3 && yp.every((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]))) {
      const fy = polyFeat(yp, { c: ANC.roofCourt });
      if (fy) q['anc-yards'].push(fy);
    }
  }

  // ── 屋顶：parcel → lotRoofRect（直接出完整屋顶，不裁剪）──
  // 2026-12-31 修“房子被啃成残缺框”：屋顶不再做路廊布尔裁剪（裁一次就少 9 栋/把边角削成多边形缺口），
  // 生成时 lotRoofRect 已按 0.8–0.9 退距留缝，直接出完整屋顶；道路只小幅加宽，不会再啃进楼体。
  const estateBlockIds = new Set();
  for (const b of L.blocks || []) {
    if (!b || !b.estate || !b.estatePlan) continue;
    estateBlockIds.add(b.id);
    const roofs = (b.estatePlan && b.estatePlan.roofs) || [];
    for (let ri = 0; ri < roofs.length; ri++) {
      const r = roofs[ri];
      const f = polyFeat(r, { c: ANC.roof[0] });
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
    const roof = lotRoofRect(p.poly, gap);
    if (!roof || roof.length < 3) continue;
    const isCourt = p.court && (p.courtGreen !== undefined ? p.courtGreen : false);
    const c = isCourt ? ANC.roofCourt : ANC.roof[0];
    const f = polyFeat(roof, { c });
    if (f) q['anc-parcels'].push(f);
  }

  // ── 水系：湖 / 江 / 支流 / 护城河 ──
  const W = (L.water && L.water.rivers) || [];
  for (const rv of W) {
    if (!rv || !Array.isArray(rv.pts) || rv.pts.length < 2) continue;
    const ws = Array.isArray(rv.ws) && rv.ws.length === rv.pts.length ? rv.ws : rv.pts.map(() => rv.w || 24);
    const ring = bandPolygon(rv.pts, ws);
    const f = ring ? polyFeat(ring, { c: ANC.water }) : null;
    if (f) q['anc-water'].push(f);
  }
  // 支流（0.6→2.8m 的细溪）：不再做成带宽边线的多边形（188 个折点会把细流画成一条蓝色蠕虫趴在主江/护城河上），
  // 改成 Bright waterway 同款细线（同水色、无描边、圆头圆角）
  for (const t of (L.water && L.water.tributaries) || []) {
    if (!t || !Array.isArray(t.pts) || t.pts.length < 2) continue;
    const lf = lineFeat(t.pts, { kind: 'stream' });
    if (lf) q['anc-water'].push(lf);
  }
  for (const lk of (L.water && L.water.lakes) || []) {
    if (!lk || !Array.isArray(lk.poly)) continue;
    const f = polyFeat(lk.poly, { c: ANC.water });
    if (f) q['anc-water'].push(f);
  }
  // 水系形态：汊道（水面）、江心洲（陆地，压在水面上）、湿地（浅绿）
  const morph = (L.water && L.water.morph) || {};
  for (const b of morph.braids || []) {
    if (!b || !Array.isArray(b.pts) || b.pts.length < 2) continue;
    const ws = Array.isArray(b.ws) && b.ws.length === b.pts.length ? b.ws : b.pts.map(() => 18);
    const ring = bandPolygon(b.pts, ws);
    const f = ring ? polyFeat(ring, { c: ANC.water }) : null;
    if (f) q['anc-water'].push(f);
  }
  for (const s of morph.islands || []) {
    if (!s || !Array.isArray(s.poly) || s.poly.length < 3) continue;
    const fo = polyFeat(s.poly, { c: ANC.islandOuter });
    if (fo) q['anc-water-land'].push(fo);
    if (Number.isFinite(s.cx) && Number.isFinite(s.cy)) {
      const inner = s.poly.map((p) => [s.cx + (p[0] - s.cx) * 0.72, s.cy + (p[1] - s.cy) * 0.72]);
      const fi = polyFeat(inner, { c: ANC.islandInner });
      if (fi) q['anc-water-land'].push(fi);
    }
  }
  for (const w of morph.wetlands || []) {
    if (!w || !Array.isArray(w.poly) || w.poly.length < 3) continue;
    const f = polyFeat(w.poly, { c: ANC.wetland });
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
      // 2026-12-31 修“桥是蛇行”：过水桥一律取首尾两点拉直（原 pts 是沿路密采样，弯路上会画成波浪线）
      const lf = lineFeat([b.pts[0], b.pts[b.pts.length - 1]], { kind: 'cross', grade: b.grade || 'lane' });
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

  // ── 地标：院落主屋（只画“整块都是它自己”的院落；像市集这种院里还有 114 间摊位房屋的，不能再盖大矩形把房子全抹掉）+ 地标点 ──
  const parcelBlockIds = new Set((L.parcels || []).map((p) => p && p.blockId).filter(Boolean));
  const inPoly = (p, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (((a[1] > p[1]) !== (b[1] > p[1])) && (p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0])) c = !c;
    }
    return c;
  };
  for (const lm of L.landmarks || []) {
    if (!lm || !Number.isFinite(lm.x)) continue;
    if (lm.compound && Number(lm.w) > 0 && Number(lm.d) > 0) {
      const blk = (L.blocks || []).find((b) => b && b.poly && inPoly([lm.x, lm.y], b.poly));
      if (!(blk && parcelBlockIds.has(blk.id))) {
        const f = polyFeat(rotRect(lm.x, lm.y, lm.w, lm.d, lm.ang || 0), { c: '#d5d0c9', kind: lm.kind || 'other' });
        if (f) q['anc-landmark-compounds'].push(f);
      }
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

// 2026-12-31：完全不再加宽（任何加宽都会盖掉紧邻道路、按原路宽退距生成的屋顶边角 —— 用户判“房子全毁”）
// 层级靠 Bright 的配色与原有宽度差（arterial 4/5.8 > main 2.8/4 > lane 1.15/0）区分
const ROAD_BOOST = { outer: 1.0, lane: 1.0, river: 1.0, main: 1.0, highway: 1.0, arterial: 1.0 };
function roadWidthsM(S) {
  const out = {};
  for (const [g, spec] of Object.entries(ANC.road)) {
    const b = ROAD_BOOST[g] || 1;
    out[g] = { w: spec.w * S * b, case: spec.case * S * b };
  }
  return out;
}

/** 古城 MapLibre 样式（含全部 anc-* 源；空源先建好，load 后 updateAncientSources 灌数据） */
export function buildAncientStyle(doc, loc) {
  const S = protoScaleOf(doc);
  const era = eraOfDoc(doc);
  const wallPal = ERA_WALL_PAL[era];
  const base = fontBase(loc);
  const sources = {};
  for (const id of ANCIENT_SOURCE_IDS) sources[id] = { type: 'geojson', data: fc() };
  const layers = [];
  const push = (l) => layers.push(l);

  push({ id: 'anc-bg', type: 'background', paint: { 'background-color': ANC.bg } });
  push({ id: 'anc-country', type: 'fill', source: 'anc-country', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.9 } });
  push({ id: 'anc-suburb', type: 'fill', source: 'anc-suburb', paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': ANC.roofEdge } });
  push({ id: 'anc-blocks', type: 'fill', source: 'anc-blocks', paint: { 'fill-color': ['get', 'c'] } });
  push({ id: 'anc-yards', type: 'fill', source: 'anc-yards', paint: { 'fill-color': ['get', 'c'] } });
  // 屋顶：Uniform Bright 暖灰楼块 + 极细浅边（给建筑一点边界感，不做投影/hatch）
  push({ id: 'anc-parcels', type: 'fill', source: 'anc-parcels', paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': '#cfc9c2' } });
  push({ id: 'anc-parcels-outline', type: 'line', source: 'anc-parcels', layout: { 'line-join': 'round' }, paint: { 'line-color': '#cfc9c2', 'line-width': metersToPxExpr(0.3 * S), 'line-opacity': 0.85 } });

  // 道路：郊野路 → 巷 → 滨河路 → 主街 → 官道 → 主干
  const order = ['outer', 'lane', 'river', 'main', 'highway', 'arterial'];
  const rw = roadWidthsM(S);
  for (const g of order) {
    const spec = ANC.road[g];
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
    paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': ANC.roofEdge },
  });
  push({
    id: 'anc-landmark-compounds-line', type: 'line', source: 'anc-landmark-compounds',
    paint: { 'line-color': ANC.roofEdge, 'line-width': metersToPxExpr(0.55 * S) },
  });

  // 水系（压在路上：水 → 墙 → 桥）
  // 2026-12-31 黑裂缝根因一修复：anc-water 源同时装水面 Polygon 与支流 LineString（cityAncientMap.js:232-235
  // 把细溪改成了单线），fill 层不做 geometry 过滤时 MapLibre 会把折线链当多边形环三角化，
  // 生成横跨全图的纯黑楔形（aurelia·520 视口 8728 黑像素；literal 色或剔线后即消失）。只收 Polygon。
  push({ id: 'anc-water', type: 'fill', source: 'anc-water', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': ANC.waterEdge } });
  push({ id: 'anc-water-outline', type: 'line', source: 'anc-water', filter: ['==', ['geometry-type'], 'Polygon'], layout: { 'line-join': 'round' }, paint: { 'line-color': ANC.waterEdge, 'line-width': metersToPxExpr(0.95 * S) } });
  push({ id: 'anc-water-stream', type: 'line', source: 'anc-water', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ANC.water, 'line-width': metersToPxExpr(2.0 * S) } });
  push({ id: 'anc-water-land', type: 'fill', source: 'anc-water-land', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'c'], 'fill-outline-color': ANC.waterEdge } });
  const wallObj = doc && doc.layers && doc.layers.walls && doc.layers.walls[0];
  if (wallObj && Array.isArray(wallObj.moat) && wallObj.moat.length) {
    const mp = ANC.moat[wallObj.moatKind || 'water'] || ANC.moat.water;
    const mw = Number(wallObj.moatW) || 7.5 * S;
    push({ id: 'anc-moat-case', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.edge, 'line-width': metersToPxExpr(mw + 2.6 * S) } });
    push({ id: 'anc-moat-fill', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.fill, 'line-width': metersToPxExpr(mw) } });
    push({ id: 'anc-moat-inner', type: 'line', source: 'anc-moat', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': mp.inner, 'line-width': metersToPxExpr(mw * 0.4), 'line-opacity': 0.55 } });
  }

  // 城墙（含开城环道 / 残城虚线 / 水门 / 瓮城 / 门桥）
  if (era === 'open') {
    const b = ROAD_BOOST.arterial;
    push({ id: 'anc-wall-ring-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'ring'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ANC.road.arterial.edge, 'line-width': metersToPxExpr(5.6 * S * b * 0.7) } });
    push({ id: 'anc-wall-ring-fill', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'ring'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ANC.road.arterial.fill, 'line-width': metersToPxExpr(3.9 * S * b * 0.7) } });
  } else {
    const thick = Number(wallObj && wallObj.thick) || 2.2 * S;
    push({ id: 'anc-wall-gone', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gone'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#c6bda6', 'line-width': metersToPxExpr(1.3 * S), 'line-dasharray': [3, 2.4] } });
    push({ id: 'anc-wall-case', type: 'line', source: 'anc-walls', filter: ['in', ['get', 'kind'], ['literal', ['wall', 'barbican']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(thick + 1.4 * S) } });
    push({ id: 'anc-wall-face', type: 'line', source: 'anc-walls', filter: ['in', ['get', 'kind'], ['literal', ['wall', 'barbican']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': wallPal.face, 'line-width': metersToPxExpr(Math.max(0.3, thick - 0.6 * S)) } });
    push({ id: 'anc-wall-watergate-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'watergate'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(thick * 0.9 + 1.3 * S) } });
    push({ id: 'anc-wall-watergate-face', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'watergate'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.face, 'line-width': metersToPxExpr(Math.max(0.3, thick * 0.9 - 0.4 * S)) } });
    push({ id: 'anc-wall-gatebridge-case', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gatebridge'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.case, 'line-width': metersToPxExpr(6.6 * S) } });
    push({ id: 'anc-wall-gatebridge-fill', type: 'line', source: 'anc-walls', filter: ['==', ['get', 'kind'], 'gatebridge'], layout: { 'line-cap': 'round' }, paint: { 'line-color': wallPal.bridge, 'line-width': metersToPxExpr(4.8 * S) } });
    push({ id: 'anc-wall-towers', type: 'circle', source: 'anc-wall-points', filter: ['==', ['get', 'kind'], 'tower'], paint: { 'circle-color': wallPal.tower, 'circle-stroke-color': wallPal.case, 'circle-stroke-width': 1.1, 'circle-radius': metersToPxExpr(thick * 1.15) } });
    push({ id: 'anc-wall-gates', type: 'circle', source: 'anc-wall-points', filter: ['==', ['get', 'kind'], 'gate'], paint: { 'circle-color': wallPal.tower, 'circle-stroke-color': wallPal.case, 'circle-stroke-width': 1.2, 'circle-radius': metersToPxExpr(Math.min(4.0 * S, 4.4)) } });
  }

  // 桥：干净的路面 + 路缘（不再有多余描线/墩子，“桥就是一条跨水的路”）
  push({ id: 'anc-bridge-pair-case', type: 'line', source: 'anc-bridges', filter: ['==', ['get', 'kind'], 'pair'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#cfcdca', 'line-width': metersToPxExpr(5.0 * S) } });
  push({ id: 'anc-bridge-pair-fill', type: 'line', source: 'anc-bridges', filter: ['==', ['get', 'kind'], 'pair'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#ffffff', 'line-width': metersToPxExpr(3.4 * S) } });
  for (const g of order) {
    const spec = ANC.road[g];
    if (!spec) continue;
    const b = ROAD_BOOST[g] || 1;
    const flt = ['all', ['==', ['get', 'kind'], 'cross'], ['==', ['get', 'grade'], g]];
    // 2026-12-31 修“桥是蛇行”：过水桥原先用圆头 + 加宽，短桥（中位 6m）被画成一条条鼓起的圆虫；
    // 现在桥面宽度/路缘和它接的那条路完全同宽、端头用平口（butt），视觉上就是“路直接跨过水”。
    if (spec.case) {
      push({ id: 'anc-bridge-cross-' + g + '-case', type: 'line', source: 'anc-bridges', filter: flt, layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': spec.edge, 'line-width': metersToPxExpr(spec.case * S * b) } });
    }
    push({ id: 'anc-bridge-cross-' + g, type: 'line', source: 'anc-bridges', filter: flt, layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': spec.fill, 'line-width': metersToPxExpr(spec.w * S * b) } });
  }

  // POI 圆标：白边彩圆 + 白色小图标，用 symbol 层出（自带避让）
  push({
    id: 'anc-pois', type: 'symbol', source: 'anc-pois',
    layout: {
      'icon-image': ['get', 'badge'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.4, 16.5, 0.5, 17.4, 0.68, 20, 0.9],
      'icon-padding': 5,
    },
  });

  // 文字标注（对齐 Bright 的深灰字 + 白描边；MapLibre 自带避让，层层留 padding）
  const halo = 'rgba(255,255,255,0.92)';
  push({
    id: 'anc-label-poi', type: 'symbol', source: 'anc-poi-labels', minzoom: 17.9,
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Regular'], 'text-size': 9, 'text-offset': [0.8, 0], 'text-anchor': 'left', 'text-padding': 10, 'text-optional': true },
    paint: { 'text-color': '#5b564b', 'text-halo-color': halo, 'text-halo-width': 1.2 },
  });
  push({
    id: 'anc-label-street', type: 'symbol', source: 'anc-street-labels',
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'symbol-placement': 'line', 'text-size': 9.5, 'text-letter-spacing': 0.05, 'text-padding': 14, 'text-optional': true, 'symbol-spacing': 360 },
    paint: { 'text-color': '#4a5a6b', 'text-halo-color': halo, 'text-halo-width': 1.5 },
  });
  push({
    id: 'anc-label-ward', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'ward'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-padding': 16 },
    paint: { 'text-color': '#6b6252', 'text-halo-color': halo, 'text-halo-width': 1.8 },
  });
  push({
    id: 'anc-label-landmark', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'landmark'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-padding': 16 },
    paint: { 'text-color': '#4d3a2a', 'text-halo-color': halo, 'text-halo-width': 1.8 },
  });
  push({
    id: 'anc-label-custom', type: 'symbol', source: 'anc-labels', filter: ['in', ['get', 'kind'], ['literal', ['custom', 'other']]],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Regular'], 'text-size': 10.5, 'text-padding': 12 },
    paint: { 'text-color': '#55504a', 'text-halo-color': halo, 'text-halo-width': 1.4 },
  });
  push({
    id: 'anc-label-city', type: 'symbol', source: 'anc-labels', filter: ['==', ['get', 'kind'], 'city'],
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': 21, 'text-letter-spacing': 0.12, 'text-padding': 20 },
    paint: { 'text-color': '#2b2b2b', 'text-halo-color': halo, 'text-halo-width': 2.4 },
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
      else if (id === 'anc-water' || id === 'anc-water-outline' || id === 'anc-water-stream' || id === 'anc-water-land' || id.startsWith('anc-moat')) show = vis.water !== false;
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
