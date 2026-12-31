/**
 * cityDocRender.js —— cityDoc 的 Canvas2D 渲染（原型观感移植版；2026-12-25 续 2：按原型逐段补齐）
 *
 * 职责边界：只读 doc → 画；不改 doc、不碰 store/Vue。坐标：文档米制、中心原点、y 向上。
 * 调用方把 ctx 变换到“文档米制”坐标（x 右、y 上，1 单位 = 1 米），本模块内部按
 *   S = doc.meta.proto.scale（1 原型 px = S 米）把原型 px 线宽/半径换算成米；种子取 doc.meta.seedInt。
 *
 * 绘制顺序照抄原型 bakeStatic：
 *   底土 → 城底色（墙内）→ 郊野（田块/条田/田垄/林地/果园/草点/田埂/树篱/村舍）→ 街区（纸面/公园园圃/墙根绿带/大院/屋顶）
 *   → 道路（郊野路/巷/滨河路/主街/官道/主干）→ 地标院落 plan → 护城河/支流/湖岸绿带/湖/主江/等距岸线/江心亮带/江心洲/汊道/湿地/码头
 *   → 城墙（墙段/棱堡敌台/水门/门墩/门桥/城楼）→ 桥（跨江配对桥 + 过水桥）。
 */

import { lotRoofRect, buildRoofCorridor, clipRoofOfRoads, corridorOverlap } from './cityParcels.js';
import { drawCanvasIcon } from './canvasIcon.js';

export const CITY_DOC_PALETTE = {
  bg: '#e3e7e2',
  urbanTint: 'rgba(243,242,237,0.58)',
  block: ['#e9e9e4', '#eaeae5', '#e9e9e4', '#eaeae5'],
  blockCover: { built: '#e9e9e4', park: '#d5e6c3', garden: '#d7e5bd', green: '#d9e5c4', orchard: '#d7e5bd' },
  // 2026-12-29：屋顶比街区底再压深一档（#e0ded7→#d9d6cd 系）——屋顶/街区分层更清楚，仍保持中性浅灰的 Bing/OSM 纸面调
  roof: ['#d9d6cd', '#d5d2c8', '#dcd9d1'],
  roofCourt: '#d6e1c7',
  roofEdge: '#bab8b0',
  road: {
    arterial: { w: 4.0, case: 5.8, fill: '#fbf3dc', edge: '#b39a6a' },
    main: { w: 2.8, case: 4.0, fill: '#fdfbf5', edge: '#c7bfad' },
    lane: { w: 1.15, case: 0, fill: '#f8f5ec', edge: '#ddd7c8' },
    river: { w: 2.2, case: 3.2, fill: '#fbf8ee', edge: '#d6d0c0' },
    outer: { w: 1.7, case: 2.7, fill: '#fcf9f0', edge: '#d2c9b2' },
    highway: { w: 3.6, case: 5.3, fill: '#f1e1b8', edge: '#b1904f' },
  },
  roadWidth: { arterial: 5.8, main: 4.0, lane: 1.15, river: 3.2, outer: 2.7, highway: 5.3 },
  landmark: '#9a6b4a',
  water: '#9dc8de',
  waterEdge: '#83b4c9',
  waterInner: '#b8dce9',
  land: '#e3e7e2',
  field: {
    crop: ['#ecefd3', '#e6ead0', '#f2f2df', '#e2e8cd'],
    meadow: ['#d8e5c1', '#cfdfb7'],
    pasture: ['#e2ecc8', '#d9e5bc'],
    orchard: ['#d5e3b8', '#cbdcab'],
    garden: ['#e9eecb', '#dfe8bd'],
    paddy: ['#d3e3bd', '#c9dbaf'],
    forest: ['#bcd4a4', '#b0c997'],
    scrub: ['#e3e6d5', '#dbdfcd'],
  },
  wall: { case: '#7e7462', face: '#f2e9d4', tower: '#f4eddb', post: '#f5efdd', bridge: '#eae3d0', roof: '#a88f73' },
  moat: { edge: '#83b4c9', fill: '#9dc8de', inner: '#b8dce9' },
  lmRoof: {
    main: { fill: '#c8c9c6', ridge: '#9ea19e', stroke: '#8b8e8b' },
    mid: { fill: '#d5d6d3', ridge: '#adb0ad', stroke: '#999c99' },
    light: { fill: '#e0e1de', ridge: '#babdb9', stroke: '#a7aaa6' },
    dark: { fill: '#b3b5b2', ridge: '#8b8e8b', stroke: '#787b78' },
    stallA: { fill: '#d0d1ce', ridge: '#a9aca8', stroke: '#959894' },
    stallB: { fill: '#c6c8c4', ridge: '#a0a39f', stroke: '#8d908c' },
  },
};

const ROAD_ORDER = ['outer', 'lane', 'river', 'main', 'highway', 'arterial'];

// ── 时代档配色（原型 WALL_PAL / MOAT_PAL / LM_ROOF_* 整段移植，2026-12-26 续）──
const ERA_WALL_PAL = {
  stone: { case: '#7e7462', face: '#f2e9d4', tower: '#f4eddb', post: '#f5efdd', bridge: '#eae3d0', roof: '#a88f73', fence: '#9c855e' },
  earth: { case: '#b3a17c', face: '#dccfae', tower: '#cdbd9b', post: '#d3c3a0', bridge: '#cdbd9b', roof: '#9c855e', fence: '#9c855e' },
  ruin: { case: '#8b8271', face: '#e9e3d3', tower: '#ece7d8', post: '#ece7d8', bridge: '#e6e0d0', roof: '#b6afa1', fence: '#9c855e' },
  open: { case: '#cfcabc', face: '#fdfcf7', tower: '#f4eddb', post: '#f5efdd', bridge: '#eae3d0', roof: '#cfcabc', fence: '#9c855e' },
};
const ERA_MOAT_PAL = {
  water: { edge: '#83b4c9', fill: '#9dc8de', inner: '#b8dce9', a: 0.35 },
  dry: { edge: '#b9a97f', fill: '#c3b48e', inner: '#8f7f5c', a: 0.55 },
};
const LM_ROOF_ERAS = {
  stone: CITY_DOC_PALETTE.lmRoof,
  earth: {
    main: { fill: '#bfa478', ridge: '#93805c', stroke: '#7f6d4e' },
    mid: { fill: '#d0b992', ridge: '#a08a64', stroke: '#8c7857' },
    light: { fill: '#ddc9a5', ridge: '#b09c76', stroke: '#9c8866' },
    dark: { fill: '#a68d64', ridge: '#7e6c4c', stroke: '#6b5b40' },
    stallA: { fill: '#ccb68f', ridge: '#9d8762', stroke: '#897556' },
    stallB: { fill: '#c1a97f', ridge: '#947e59', stroke: '#806c4d' },
  },
  ruin: {
    main: { fill: '#c4bdad', ridge: '#9b9486', stroke: '#888174' },
    mid: { fill: '#d2ccbd', ridge: '#aaa496', stroke: '#969088' },
    light: { fill: '#ddd8cb', ridge: '#b7b1a4', stroke: '#a49e92' },
    dark: { fill: '#afa898', ridge: '#898273', stroke: '#776f62' },
    stallA: { fill: '#cec8b9', ridge: '#a69f92', stroke: '#928b7d' },
    stallB: { fill: '#c3bdad', ridge: '#9b9486', stroke: '#877f72' },
  },
  open: {
    main: { fill: '#e5e6eb', ridge: '#c2c5ca', stroke: '#afb2b8' },
    mid: { fill: '#eeeef1', ridge: '#ced1d6', stroke: '#bcc0c5' },
    light: { fill: '#f6f6f8', ridge: '#d9dce0', stroke: '#c9ccd1' },
    dark: { fill: '#d5d7dc', ridge: '#b5b8be', stroke: '#a2a5ab' },
    stallA: { fill: '#e8e9ec', ridge: '#c6c9ce', stroke: '#b3b6bb' },
    stallB: { fill: '#dfe1e5', ridge: '#bec1c6', stroke: '#abafb4' },
  },
};
const eraOfDoc = (doc) => {
  const e = (doc && doc.params && doc.params.era) || (doc && doc.meta && doc.meta.era) || 'stone';
  // modern 不在 LM_ROOF_ERAS 里（屋顶色板只列了四档古/近古城），但时代判定必须认它：
  // 否则 paintCity 的 modern=false → 现代城宽路/车道线/斑马线/公交站全不画（走了古城窄路）。
  return e === 'modern' || LM_ROOF_ERAS[e] ? e : 'stone';
};
const lmRoofPalOf = (doc) => LM_ROOF_ERAS[eraOfDoc(doc)] || CITY_DOC_PALETTE.lmRoof;

// ── 原型同款哈希（SEED 存 doc.meta.seedInt）──
function ihash(seed, x, y, t) {
  let h = (seed ^ Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(t | 0, 0x27d4eb2f)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ── 文档取景 ──────────────────────────────────────────────────────────────
export function fitCityDocView(doc, canvasW, canvasH, pad = 16) {
  const fw = (doc && doc.frame && doc.frame.w) || 800;
  const fh = (doc && doc.frame && doc.frame.h) || 800;
  const k = Math.max(1e-6, Math.min((canvasW - pad * 2) / fw, (canvasH - pad * 2) / fh));
  return { k, ox: canvasW / 2, oy: canvasH / 2 };
}

// ── 基础画笔（ctx 已在文档米制坐标）──
/** Catmull-Rom 平滑细分（道路/河流带 smooth:true 时用：落点是控制点，画出来是过点的平滑曲线） */
export function sampleSmooth(pts, segsPer = 10) {
  if (!Array.isArray(pts) || pts.length < 3) return Array.isArray(pts) ? pts.slice() : [];
  const out = [];
  const n = pts.length;
  const sp = Math.max(2, Math.min(24, Math.round(segsPer) || 10));
  for (let i = 0; i + 1 < n; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
    for (let j = 0; j < sp; j++) {
      const t = j / sp, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  out.push([pts[n - 1][0], pts[n - 1][1]]);
  return out;
}

function pathPoly(ctx, pts, close, smooth) {
  if (!Array.isArray(pts) || pts.length < 2) return false;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (smooth && !close && pts.length >= 3 && typeof ctx.bezierCurveTo === 'function') {
    const n = pts.length;
    for (let i = 0; i + 1 < n; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
      ctx.bezierCurveTo(
        p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
        p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6,
        p2[0], p2[1],
      );
    }
  } else for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  if (close) ctx.closePath();
  return true;
}
function fillPoly(ctx, pts, color) {
  if (!pathPoly(ctx, pts, true)) return;
  ctx.fillStyle = color;
  ctx.fill();
}
function strokePoly(ctx, pts, color, lw, close = false) {
  if (!pathPoly(ctx, pts, close)) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1e-5, lw);
  ctx.stroke();
}
function strokeOne(ctx, pts, color, lw) {
  if (!pts || pts.length < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1e-5, lw);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}
function rectAt(ctx, x, y, ang, w, h, fill, stroke, lw) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(-w / 2, -h / 2, w, h); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1e-5, lw); ctx.strokeRect(-w / 2, -h / 2, w, h); }
  ctx.restore();
}
function lmRect(ctx, u, v, w, h, fill, stroke, lw) {
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(u - w / 2, v - h / 2, w, h); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1e-5, lw || 0.8); ctx.strokeRect(u - w / 2, v - h / 2, w, h); }
}
function lmRoof(ctx, u, v, w, h, tone, ridge, S, palSet) {
  const set = palSet || CITY_DOC_PALETTE.lmRoof;
  const pal = set[tone] || set.mid;
  // 2026-12-29 观感：地标/殿宇屋顶加淡影（右下偏移），体量更“立”得住
  if (typeof ctx.fillRect === 'function') { ctx.fillStyle = 'rgba(86,78,62,0.16)'; ctx.fillRect(u - w / 2 + 0.55 * S, v - h / 2 - 0.7 * S, w, h); }
  ctx.fillStyle = pal.fill; ctx.fillRect(u - w / 2, v - h / 2, w, h);
  ctx.strokeStyle = pal.stroke; ctx.lineWidth = Math.max(1e-5, 0.9 * S); ctx.strokeRect(u - w / 2, v - h / 2, w, h);
  if (ridge !== false) {
    ctx.strokeStyle = pal.ridge; ctx.lineWidth = Math.max(1e-5, 0.8 * S);
    ctx.beginPath();
    if (w >= h) { ctx.moveTo(u - w / 2 + 1.3 * S, v); ctx.lineTo(u + w / 2 - 1.3 * S, v); }
    else { ctx.moveTo(u, v - h / 2 + 1.3 * S); ctx.lineTo(u, v + h / 2 - 1.3 * S); }
    ctx.stroke();
  }
}
/** 地标/宫城院落里的树：与街区树共用 drawTreeDisc（2026-12-30，冠形/阴影统一） */
function lmTree(ctx, u, v, r, S) {
  drawTreeDisc(ctx, u, v, r, S || 1, true);
}

/**
 * 俯视小树（行道树 / 院内树 / 园中树共用，2026-12-29）：软阴影 + 深一档树冠 + 细冠缘 + 左上受光小高光。
 * 之前是单颗半透明亮绿平涂圆点，全景里像“绿糖豆”；加冠缘和受光后小尺寸也读得出是树。
 */
function drawTreeDisc(ctx, x, y, r, S, darker) {
  if (!(r > 0)) return;
  const TAU = Math.PI * 2;
  ctx.beginPath(); ctx.arc(x + 0.42 * S, y - 0.55 * S, r * 0.95, 0, TAU);
  ctx.fillStyle = 'rgba(74,86,58,0.20)'; ctx.fill();
  // 三瓣错位圆合并成不规则冠形（不是标准正圆）；角度按位置散列，确定性
  const a = ((((x * 0.371) % 1) + ((y * 0.613) % 1) + 2) % 1) * TAU;
  const dx = Math.cos(a) * r * 0.34, dy = Math.sin(a) * r * 0.34;
  const L = [[dx, dy, r * 0.80], [-dx * 0.9, -dy * 0.9, r * 0.78], [0, 0, r * 0.86]];
  for (const [ox, oy, rr] of L) {
    ctx.beginPath(); ctx.arc(x + ox, y + oy, rr * 1.14, 0, TAU);
    ctx.fillStyle = 'rgba(76,100,58,0.92)'; ctx.fill();
  }
  for (const [ox, oy, rr] of L) {
    ctx.beginPath(); ctx.arc(x + ox, y + oy, rr, 0, TAU);
    ctx.fillStyle = darker ? 'rgba(104,132,76,0.95)' : 'rgba(112,140,82,0.95)'; ctx.fill();
  }
  ctx.beginPath(); ctx.arc(x - r * 0.26, y + r * 0.26, r * 0.46, 0, TAU);
  ctx.fillStyle = 'rgba(156,184,116,0.55)'; ctx.fill();
}

/** 地标院落 op 计划（局部坐标已是文档米） */
function runLandmarkPlan(ctx, plan, S, roofPal) {
  for (const op of plan) {
    if (op.t === 'rect') lmRect(ctx, op.u, op.v, op.w, op.h, op.fill || null, op.stroke || null, op.lw);
    else if (op.t === 'roof') lmRoof(ctx, op.u, op.v, op.w, op.h, op.tone, op.ridge !== false, S, roofPal);
    else if (op.t === 'tree') lmTree(ctx, op.u, op.v, op.r, S);
    else if (op.t === 'plaza') {
      const hw = op.w / 2, hd = op.h / 2, ch = Math.min(op.ch || 0, hw * 0.5, hd * 0.5);
      const poly = [[-hw + ch, -hd], [hw - ch, -hd], [hw, -hd + ch], [hw, hd - ch], [hw - ch, hd], [-hw + ch, hd], [-hw, hd - ch], [-hw, -hd + ch]];
      fillPoly(ctx, poly, op.fill);
      strokePoly(ctx, poly, op.stroke, op.lw || 1, true);
      // 广场铺石网格（原型 runLandmarkPlan：6px 格）
      ctx.save();
      pathPoly(ctx, poly, true);
      if (typeof ctx.clip === 'function') ctx.clip();
      ctx.strokeStyle = 'rgba(160,140,100,0.16)'; ctx.lineWidth = Math.max(1e-5, 0.7 * S);
      for (let x = -hw + 6 * S; x < hw; x += 6 * S) { ctx.beginPath(); ctx.moveTo(x, -hd); ctx.lineTo(x, hd); ctx.stroke(); }
      for (let y = -hd + 6 * S; y < hd; y += 6 * S) { ctx.beginPath(); ctx.moveTo(-hw, y); ctx.lineTo(hw, y); ctx.stroke(); }
      ctx.restore();
    } else if (op.t === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(op.u, op.v, Math.max(1e-5, op.rx), Math.max(1e-5, op.ry), 0, 0, Math.PI * 2);
      if (op.fill) { ctx.fillStyle = op.fill; ctx.fill(); }
      if (op.stroke) { ctx.strokeStyle = op.stroke; ctx.lineWidth = Math.max(1e-5, op.lw || 1); ctx.stroke(); }
    } else if (op.t === 'poly') {
      if (op.fill) fillPoly(ctx, op.pts, op.fill);
      if (op.stroke) strokePoly(ctx, op.pts, op.stroke, op.lw || 1, true);
    }
  }
}

// ── 路廊缓存（doc.layers.roads 引用）──
const corridorCache = new WeakMap();
function corridorOf(doc, S) {
  const roads = doc && doc.layers && doc.layers.roads;
  if (!Array.isArray(roads) || !roads.length) return null;
  let c = corridorCache.get(roads);
  if (!c) {
    const widths = {};
    for (const [g, r] of Object.entries(CITY_DOC_PALETTE.road)) widths[g] = { w: r.w * S, case: r.case * S };
    c = buildRoofCorridor(roads, widths, 24, 2.5 * S);
    corridorCache.set(roads, c);
  }
  return c;
}

// ═══ 郊野（原型 drawCountryside 逐段移植）═══════════════════════════════════
function drawCountry(ctx, doc, S, seed, origin) {
  const C = doc.layers && doc.layers.country;
  if (!C || !Array.isArray(C.blocks) || !C.blocks.length) return;
  const P = CITY_DOC_PALETTE;
  const ox = origin[0], oy = origin[1];
  const toPx = (p) => [ox + p[0] / S, oy - p[1] / S];
  const P2 = (x, y) => [(x - ox) * S, -(y - oy) * S];
  const inPoly = (poly, x, y) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) c = !c;
    }
    return c;
  };
  ctx.save();
  if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha = 0.95;
  for (const b of C.blocks) {
    const pal = P.field[b.kind] || P.field.pasture;
    const toneMix = Math.floor((Number.isFinite(b.tone) ? b.tone : 0) * pal.length) % pal.length;
    fillPoly(ctx, b.poly, b.strips && b.strips.length ? pal[1] : pal[toneMix]);
    const cpx = toPx([b.cx, b.cy]);
    const ang = -b.ang;   // 原型 px 角（y 向下）
    if (b.strips && b.strips.length) {
      // 2026-12-30 观感：水田垄线走灰蓝（+ 罩淡蓝水光）、菜园垄距更密，旱地保持浅褐绿
      const paddy = b.kind === 'paddy';
      const lineCol = paddy ? 'rgba(98,134,140,0.32)' : b.kind === 'garden' ? 'rgba(112,126,66,0.30)' : 'rgba(110,114,72,0.24)';
      const lineGap = b.kind === 'garden' ? 1.0 : 1.25;
      for (const s of b.strips) {
        // 原型：每条向条心内缩 0.94，缝里露出片底色（田埂）
        let scx = 0, scy = 0;
        for (const p of s.poly) { scx += p[0] / s.poly.length; scy += p[1] / s.poly.length; }
        const shrunk = s.poly.map((p) => [scx + (p[0] - scx) * 0.94, scy + (p[1] - scx * 0 - scy) * 0.94]);
        fillPoly(ctx, shrunk, pal[Math.floor(s.tone * 40) % pal.length] || pal[0]);
        // 条内顺垄细线（原型 3 道 ±1.25px）
        ctx.save();
        pathPoly(ctx, s.poly, true);
        if (typeof ctx.clip === 'function') ctx.clip();
        ctx.strokeStyle = lineCol; ctx.lineWidth = Math.max(1e-5, 0.62 * S);
        let sx = 0, sy = 0;
        for (const q of s.poly) { sx += q[0] / s.poly.length; sy += q[1] / s.poly.length; }
        const ux = Math.cos(b.ang), uy = Math.sin(b.ang), nx = -uy, ny = ux;
        for (const off of [-lineGap, 0, lineGap]) {
          ctx.beginPath();
          ctx.moveTo(sx + (nx * off - ux * 90) * S, sy + (ny * off - uy * 90) * S);
          ctx.lineTo(sx + (nx * off + ux * 90) * S, sy + (ny * off + uy * 90) * S);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (paddy) fillPoly(ctx, b.poly, 'rgba(176,208,214,0.20)');
    }
    // 林地树点 / 果园行 / 草地草点（原型 ihash 用 px 坐标 → 这里还原 px）
    ctx.save();
    pathPoly(ctx, b.poly, true);
    if (typeof ctx.clip === 'function') ctx.clip();
    if (b.kind === 'forest') {
      // 2026-12-30 观感：林地改 drawTreeDisc（冠形/淡影/受光，不再是同尺寸平涂圆点），大小两档
      for (let k = 0; k < 30; k++) {
        const x = cpx[0] + (ihash(seed, k, cpx[0] | 0, 851) - 0.5) * 230;
        const y = cpx[1] + (ihash(seed, k, cpx[1] | 0, 852) - 0.5) * 230;
        const big = ihash(seed, k, 5, 854) < 0.26;
        const r = (big ? 2.7 + ihash(seed, k, 3, 853) * 0.7 : 1.8 + ihash(seed, k, 3, 853) * 0.7) * S;
        const q = P2(x, y);
        drawTreeDisc(ctx, q[0], q[1], r, S, true);
      }
    } else if (b.kind === 'orchard') {
      // 2026-12-30 观感：果园保留株行线，并在行上点树（不再是只有几根线）
      ctx.strokeStyle = 'rgba(150,178,122,0.50)'; ctx.lineWidth = Math.max(1e-5, 1.0 * S);
      const nx = -Math.sin(ang), ny = Math.cos(ang);
      for (let t = -120; t <= 120; t += 8) {
        const a = P2(cpx[0] + nx * t - Math.cos(ang) * 130, cpx[1] + ny * t - Math.sin(ang) * 130);
        const bb = P2(cpx[0] + nx * t + Math.cos(ang) * 130, cpx[1] + ny * t + Math.sin(ang) * 130);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(bb[0], bb[1]); ctx.stroke();
      }
      for (let k = 0; k < 60; k++) {
        const row = -120 + Math.round(ihash(seed, k, (cpx[0] | 0) + 7, 1451) * 30) * 8;
        const pos = (ihash(seed, k, (cpx[1] | 0) + 3, 1452) - 0.5) * 236;
        const q = P2(cpx[0] + nx * row + Math.cos(ang) * pos, cpx[1] + ny * row + Math.sin(ang) * pos);
        if (!inPoly(b.poly, q[0], q[1])) continue;
        drawTreeDisc(ctx, q[0], q[1], (1.2 + ihash(seed, k, 17, 1453) * 0.55) * S, S, false);
      }
    } else if (!b.strips) {
      ctx.strokeStyle = 'rgba(112,128,82,0.10)'; ctx.lineWidth = Math.max(1e-5, 0.7 * S);
      const nx = -Math.sin(ang), ny = Math.cos(ang);
      for (let t = -110; t <= 110; t += 7) {
        const a = P2(cpx[0] + nx * t - Math.cos(ang) * 110, cpx[1] + ny * t - Math.sin(ang) * 110);
        const bb = P2(cpx[0] + nx * t + Math.cos(ang) * 110, cpx[1] + ny * t + Math.sin(ang) * 110);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(bb[0], bb[1]); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(120,136,88,0.26)';
      for (let t = -100; t <= 100; t += 9) for (let k = -14; k <= 14; k++) {
        const jx = (ihash(seed, k + 100, t + 300, 861) - 0.5) * 5, jy = (ihash(seed, k + 200, t + 400, 862) - 0.5) * 5;
        const x = cpx[0] + Math.cos(ang) * (k * 8 + jx) + nx * (t + jy);
        const y = cpx[1] + Math.sin(ang) * (k * 8 + jx) + ny * (t + jy);
        const q = P2(x, y);
        ctx.beginPath(); ctx.moveTo(q[0] - 1.5 * S, q[1]); ctx.lineTo(q[0] + 1.5 * S, q[1]); ctx.stroke();
      }
      // 2026-12-30 观感：牧场/草甸上零星孤树（不再只有草点）
      if (b.kind === 'pasture' || b.kind === 'meadow') {
        for (let k = 0; k < 5; k++) {
          const x = cpx[0] + (ihash(seed, k, (cpx[0] | 0) + 21, 1466) - 0.5) * 150;
          const y = cpx[1] + (ihash(seed, k, (cpx[1] | 0) + 23, 1467) - 0.5) * 150;
          const q = P2(x, y);
          if (!inPoly(b.poly, q[0], q[1])) continue;
          drawTreeDisc(ctx, q[0], q[1], (1.7 + ihash(seed, k, 29, 1468) * 0.9) * S, S, false);
        }
      }
    }
    ctx.restore();
  }
  // 田埂 + 树篱（2026-12-30 观感：树篱保留浅绿半透明小灌丛的旧画法——改深色小树冠会连成一条“绿点线”；
  // 约四成田块有一道树篱，其中四成再加第二道，边界不再每条都是光秃秃的线）
  C.blocks.forEach((b, bi) => {
    strokePoly(ctx, b.poly, 'rgba(116,128,84,0.5)', 0.85 * S, true);
    if (b.kind !== 'forest') {
      const h = ihash(seed, bi, 7, 1461), h2 = ihash(seed, bi, 9, 1462);
      const hedges = h < 0.58 ? (h < 0.24 ? 2 : 1) : 0;
      for (let hi = 0; hi < hedges; hi++) {
        const e = Math.floor(((h2 + hi * 0.37) % 1) * b.poly.length) % b.poly.length;
        const a = b.poly[e], c2 = b.poly[(e + 1) % b.poly.length];
        const L = Math.hypot(c2[0] - a[0], c2[1] - a[1]) / S;
        if (L > 24) {
          // 2026-12-30：树篱不再是一颗颗圆点（“绿点连线”）——改成一条轻微横向摆动的双色软绿篱带（深底 + 浅芯）
          const ex = c2[0] - a[0], ey = c2[1] - a[1], en = Math.hypot(ex, ey) || 1;
          const nxv = -ey / en, nyv = ex / en;
          const band = [];
          for (let s = 4; s <= L - 3; s += 3.2) {
            const t = s / L;
            const wob = (ihash(seed, bi * 13 + hi * 101 + ((s * 10) | 0), 11, 1463) - 0.5) * 2.4 * S;
            band.push([a[0] + ex * t + nxv * wob, a[1] + ey * t + nyv * wob]);
          }
          if (band.length >= 2) {
            strokeOne(ctx, band, 'rgba(112,142,84,0.50)', 2.3 * S);
            strokeOne(ctx, band, 'rgba(150,180,118,0.55)', 1.1 * S);
          }
        }
      }
    }
  });
  // 村舍（2026-12-30 观感：村口小池塘 + 村盘四周 2~4 棵树，不再只是几间孤房）
  for (const hm of C.hamlets || []) {
    const houses = hm.houses || [];
    const ha = houses.length ? (houses[0].ang || 0) : 0;
    const hnx = -Math.sin(ha), hny = Math.cos(ha);
    const hp = toPx([hm.x, hm.y]);
    const hx0 = hp[0] | 0, hy0 = hp[1] | 0;
    let pond = null;
    if (ihash(seed, hx0, hy0, 1601) < 0.55) {
      const sd = ihash(seed, hx0, hy0, 1602) < 0.5 ? 1 : -1;
      const pd = (21 + ihash(seed, hx0, hy0, 1603) * 5) * S;   // 放到屋后空地（离村心 21~26px，不压房）
      const px = hm.x + hnx * sd * pd, py = hm.y + hny * sd * pd;
      const prx = (4.8 + ihash(seed, hx0, hy0, 1604) * 1.5) * S;
      pond = { px, py, prx, pry: prx * 0.72 };
      ctx.beginPath(); ctx.ellipse(px, py, prx, pond.pry, 0, 0, Math.PI * 2);
      ctx.fillStyle = P.water; ctx.fill();
      ctx.strokeStyle = P.waterEdge; ctx.lineWidth = Math.max(1e-5, 0.6 * S); ctx.stroke();
    }
    for (const h of houses) {
      rectAt(ctx, h.x, h.y, h.ang || 0, h.w, h.h, '#efe9da', '#a89f8a', 1.0 * S);
    }
    const nt = 2 + Math.floor(ihash(seed, hx0, hy0, 1605) * 3);
    let placed = 0;
    for (let k = 0; k < nt * 3 && placed < nt; k++) {
      const th = ihash(seed, hx0 + k * 7, hy0 + k * 13, 1606) * Math.PI * 2;
      const td = (12 + ihash(seed, hx0 + k * 3, hy0 + k * 5, 1607) * 9) * S;
      const rr = (1.7 + ihash(seed, hx0 + k, hy0 + k, 1608) * 0.8) * S;
      const tx = hm.x + Math.cos(th) * td, ty = hm.y + Math.sin(th) * td;
      if (pond && ((tx - pond.px) / (pond.prx + rr)) ** 2 + ((ty - pond.py) / (pond.pry + rr)) ** 2 < 1) continue;
      let hit = false;   // 别栽到房子上（按房屋局部坐标判矩形 + 余量）
      for (const h of houses) {
        const dx = tx - h.x, dy = ty - h.y, ca = Math.cos(h.ang || 0), sa = Math.sin(h.ang || 0);
        const lu = dx * ca + dy * sa, lv = -dx * sa + dy * ca;
        if (Math.abs(lu) < h.w / 2 + rr + 1.5 * S && Math.abs(lv) < h.h / 2 + rr + 1.5 * S) { hit = true; break; }
      }
      if (hit) continue;
      drawTreeDisc(ctx, tx, ty, rr, S, false);
      placed++;
    }
  }
  ctx.restore();
}

function drawUrbanBase(ctx, doc) {
  const W = doc.layers && doc.layers.walls && doc.layers.walls[0];
  if (W && Array.isArray(W.loop) && W.loop.length > 3) fillPoly(ctx, W.loop, CITY_DOC_PALETTE.urbanTint);
}

// ═══ 地形 / 山体晕渲（原型 drawTerrain + drawRelief，2026-12-25 照搬）══════════
function hash2(seed, x, y, t) {
  let h = (seed ^ Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(t | 0, 0x27d4eb2f)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise2(seed, x, y, t) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const tx = x - ix, ty = y - iy;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const a = hash2(seed, ix, iy, t), b = hash2(seed, ix + 1, iy, t);
  const c = hash2(seed, ix, iy + 1, t), d = hash2(seed, ix + 1, iy + 1, t);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
function fbm2(seed, x, y, t, oct = 4) {
  let s = 0, a = 0.5, f = 1, sum = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(seed, x * f, y * f, t + i); sum += a; a *= 0.5; f *= 2; }
  return s / sum;
}
function mountainMask2(seed, x, y) {
  const n = fbm2(seed, x / 260, y / 260, 11, 3) - 0.5;
  const d1 = Math.hypot((x - 60) / 1.0, (y - 40) / 0.75);
  const d2 = Math.hypot((x - 980) / 1.2, (y + 220) / 0.5);
  return Math.max(1 - d1 / 760, 1 - d2 / 620) + n * 0.55;
}
function heightAt2(seed, x, y) {
  const m = Math.max(0, mountainMask2(seed, x, y));
  return m * (0.55 + 0.45 * fbm2(seed, x / 90, y / 90, 21, 5));
}
function reliefHeight2(seed, x, y) {
  const m = Math.max(0, mountainMask2(seed, x, y));
  return m * (0.62 + 0.38 * fbm2(seed, x / 190, y / 190, 21, 2));
}
function urbanAt2(seed, x, y) {
  const dx = (x - 820) / 1.18, dy = (y - 560) / 0.92;
  const r = Math.hypot(dx, dy);
  const edge = fbm2(seed, x / 260, y / 260, 41, 3) - 0.5;
  const lobe = fbm2(seed, x / 520, y / 520, 42, 2) - 0.5;
  const mountain = Math.max(0, mountainMask2(seed, x, y));
  const u = 1 - r / 520 + edge * 0.55 + lobe * 0.32 - mountain * 0.5;
  return Math.max(0, Math.min(1, u * 2.4));
}
function drawTerrain(ctx, S, seed, origin) {
  const ox = origin[0], oy = origin[1];
  const P2 = (x, y) => [(x - ox) * S, -(y - oy) * S];
  const step = 7;   // 2026-12-27：4→7（背景山体晕渲，格块大一点视觉差别小，烘焙耗时约省 2/3）
  for (let y = 0; y < 1100; y += step) for (let x = 0; x < 1600; x += step) {
    const h = heightAt2(seed, x, y);
    if (h < 0.03) continue;
    const gx = heightAt2(seed, x + 6, y) - heightAt2(seed, x - 6, y);
    const gy = heightAt2(seed, x, y + 6) - heightAt2(seed, x, y - 6);
    const shade = Math.max(-1, Math.min(1, (-gx * 0.7 - gy * 0.7) * 22));
    const r = Math.round(198 - h * 46 + shade * 34);
    const g = Math.round(204 - h * 50 + shade * 36);
    const b = Math.round(180 - h * 48 + shade * 26);
    const q = P2(x, y);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(q[0], q[1] - (step + 1) * S, (step + 1) * S, (step + 1) * S);
  }
}
function drawRelief(ctx, S, seed, origin) {
  const step = 7, W = Math.ceil(1600 / step), H = Math.ceil(1100 / step);
  const pixel = (x, y) => {
    const h = reliefHeight2(seed, x, y);
    if (urbanAt2(seed, x, y) > 0.16) return null;
    let r = 0, g = 0, b = 0, a = 0;
    const gx = reliefHeight2(seed, x + 9, y) - reliefHeight2(seed, x - 9, y);
    const gy = reliefHeight2(seed, x, y + 9) - reliefHeight2(seed, x, y - 9);
    const sh = (-gx * 0.66 - gy * 0.75) * 30;
    const shA = Math.min(0.40, Math.abs(sh));
    // 去掉背光面的深褐阴影（用户看到的“烧焦痕迹”）：只保留很淡的受光提亮，不再压暗地表
    if (sh >= 0 && shA > 0.025) { r = 255; g = 250; b = 235; a = Math.min(0.16, shA * 0.55); }
    const tint = Math.min(0.16, Math.max(0, h - 0.20) * 0.28);
    if (tint > 0.01) {
      const over = tint + a * (1 - tint);
      r = (r * a + 205 * tint * (1 - a)) / (over || 1);
      g = (g * a + 198 * tint * (1 - a)) / (over || 1);
      b = (b * a + 176 * tint * (1 - a)) / (over || 1);
      a = over;
    }
    if (a < 0.02) return null;
    return [r | 0, g | 0, b | 0, Math.round(a * 255)];
  };
  const ox = origin[0], oy = origin[1];
  const tx = (0 - ox) * S, ty = -(0 - oy) * S;
  try {
    if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') return;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    if (!img || !img.data) return;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const p = pixel(i * step + step / 2, j * step + step / 2);
      if (!p) continue;
      const o = (j * W + i) * 4;
      img.data[o] = p[0]; img.data[o + 1] = p[1]; img.data[o + 2] = p[2]; img.data[o + 3] = p[3];
    }
    g.putImageData(img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // y 向上坐标系：先平移到原型 (0,0) 对应的文档坐标，再翻转 y，把图顶行(proto y=0)放到文档上方
    ctx.translate(tx, ty);
    ctx.scale(1, -1);
    ctx.drawImage(c, 0, 0, W, H, 0, 0, 1600 * S, 1100 * S);
    ctx.restore();
  } catch (e) {
    // 探针/无 document 环境跳过（不影响门禁像素）
  }
}
/** 关厢（原型 drawSuburb 照搬）：关厢路暖灰底带 → 地块/铺面 → 遗址公园 → 关厢路描边 → 碑 */
function drawSuburb(ctx, doc, S, seed) {
  const B = doc.layers && doc.layers.suburb;
  if (!B) return;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const lane of B.lanes || []) {
    if (!Array.isArray(lane) || lane.length < 2) continue;
    strokeOne(ctx, lane, 'rgba(236,231,219,0.94)', 27 * S);
  }
  ctx.restore();
  // 2026-12-29 观感：关厢后排院落与沿街铺面不再画成“内缩一圈描边的规整小方格”（像现代封闭小区），
  // 改成院地 + 一两间带屋脊/淡影的小屋（+ 偶尔一棵树）；沿街铺面 85% 画成小屋顶、其余留作敞院。
  const STP = CITY_DOC_PALETTE;
  (B.blocks || []).forEach((b, bi) => {
    if (!b || !Array.isArray(b.poly) || b.poly.length < 4) return;
    fillPoly(ctx, b.poly, b.gap ? '#e9e9e4' : '#e5e1d4');
    let lx = 0, ly = 0;
    for (const p of b.poly) { lx += p[0] / b.poly.length; ly += p[1] / b.poly.length; }
    const inner = b.poly.map((p) => {
      const r = Math.hypot(p[0] - lx, p[1] - ly) || 1;
      const k2 = Math.max(0, 1 - (0.9 * S) / r);
      return [lx + (p[0] - lx) * k2, ly + (p[1] - ly) * k2];
    });
    fillPoly(ctx, inner, b.gap ? '#e2e2db' : '#ddd8c6');
    strokePoly(ctx, inner, 'rgba(156,146,124,0.42)', 0.5 * S, true);
    const r = lotRoofRect(inner, 1.1 * S);
    if (r) {
      const cx = (r[0][0] + r[1][0] + r[2][0] + r[3][0]) / 4, cy = (r[0][1] + r[1][1] + r[2][1] + r[3][1]) / 4;
      const mkRoof = (sc, ox, oy) => r.map((p) => [cx + (p[0] - cx) * sc + ox, cy + (p[1] - cy) * sc + oy]);
      const k = 0.5 + ihash(seed, bi, 7, 961) * 0.22;
      const roof1 = mkRoof(k, (ihash(seed, bi, 11, 962) - 0.5) * 1.8 * S, (ihash(seed, bi, 13, 963) - 0.5) * 1.8 * S);
      fillPoly(ctx, roof1.map((q) => [q[0] + 0.45 * S, q[1] - 0.55 * S]), 'rgba(96,86,68,0.12)');
      fillPoly(ctx, roof1, STP.roof[bi % 3]);
      strokePoly(ctx, roof1, STP.roofEdge, 0.55 * S, true);
      if (roof1.length === 4) drawRoofRidges(ctx, roof1, S);
      if (ihash(seed, bi, 19, 965) < 0.55) {
        const roof2 = mkRoof(k * 0.52, (ihash(seed, bi, 23, 966) - 0.5) * 4.2 * S, (ihash(seed, bi, 29, 967) - 0.5) * 3.2 * S);
        fillPoly(ctx, roof2, STP.roof[(bi + 1) % 3]);
        strokePoly(ctx, roof2, STP.roofEdge, 0.5 * S, true);
      }
      if (ihash(seed, bi, 31, 968) < 0.5) {
        drawTreeDisc(ctx, lx + (ihash(seed, bi, 37, 969) - 0.5) * 5.5 * S, ly + (ihash(seed, bi, 41, 970) - 0.5) * 5.5 * S,
          (1.25 + ihash(seed, bi, 43, 971) * 0.5) * S, S, true);
      }
    }
  });
  (B.lots || []).forEach((poly, li) => {
    if (!Array.isArray(poly) || poly.length < 3) return;
    const r = lotRoofRect(poly, 1.05 * S);
    if (!r || ihash(seed, li, 3, 977) < 0.13) {
      fillPoly(ctx, poly, '#dedac9');
      strokePoly(ctx, poly, 'rgba(156,146,124,0.42)', 0.5 * S, true);
      return;
    }
    fillPoly(ctx, r.map((q) => [q[0] + 0.42 * S, q[1] - 0.52 * S]), 'rgba(96,86,68,0.11)');
    fillPoly(ctx, r, STP.roof[(li + 1) % 3]);
    strokePoly(ctx, r, STP.roofEdge, 0.55 * S, true);
    if (r.length === 4) drawRoofRidges(ctx, r, S);
  });
  for (const pk of B.parks || []) {
    fillPoly(ctx, pk.poly, '#d5e6c3');
    strokePoly(ctx, pk.poly, '#b7cba2', 1.1 * S, true);
    const ox = 820, oy = 560;
    const cx = ox + pk.cx / S, cy = oy - pk.cy / S;
    const P2 = (x, y) => [(x - ox) * S, -(y - oy) * S];
    for (let k = 0; k < 6; k++) {
      const a = (ihash(seed, k, 31, 953) - 0.5) * 2, bb = (ihash(seed, k, 37, 954) - 0.5) * 1.2;
      const q = P2(cx + a * 14, cy + bb * 10);
      drawTreeDisc(ctx, q[0], q[1], (1.8 + ihash(seed, k, 41, 955) * 1.2) * S * 1.02, S, true);
    }
  }
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const lane of B.lanes || []) {
    if (!Array.isArray(lane) || lane.length < 2) continue;
    strokeOne(ctx, lane, '#d3ccba', 2.7 * S);
    strokeOne(ctx, lane, '#fdfcf6', 1.75 * S);
  }
  ctx.restore();
  for (const st of B.steles || []) {
    ctx.fillStyle = '#8a8272';
    ctx.fillRect(st.x - 2.4 * S, st.y - 2.4 * S, 4.8 * S, 4.8 * S);
    ctx.strokeStyle = '#f5f2e8'; ctx.lineWidth = Math.max(1e-5, 1 * S);
    ctx.strokeRect(st.x - 2.4 * S, st.y - 2.4 * S, 4.8 * S, 4.8 * S);
  }
}

/** 公园 / 园圃（原型 drawCellGreen 移植；用块的多边形在原型 px 里算树点，再换回文档米） */
function drawCellGreen(ctx, doc, b, S, seed, origin) {
  const ox = origin[0], oy = origin[1];
  const toPx = (p) => [ox + p[0] / S, oy - p[1] / S];
  const P2 = (x, y) => [(x - ox) * S, -(y - oy) * S];
  const cellPx = b.poly.map(toPx);
  const cx = ox + b.center[0] / S, cy = oy - b.center[1] / S;
  // 种子：id 是稳定空间散列（ward-<36进制>），按字符串混入哈希（不再 parseInt）
  let ci = 0;
  {
    let h0 = 0; const s0 = String(b.id || '');
    for (let i = 0; i < s0.length; i++) h0 = (Math.imul(h0, 31) + s0.charCodeAt(i)) | 0;
    ci = h0 >>> 0;
  }
  const kind = b.cover;
  fillPoly(ctx, b.poly, kind === 'orchard' ? '#d7e5bd' : '#d5e6c3');
  strokePoly(ctx, b.poly, '#bed1a6', 0.8 * S, true);
  ctx.save();
  pathPoly(ctx, b.poly, true);
  if (typeof ctx.clip === 'function') ctx.clip();
  let rMax = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of cellPx) {
    rMax = Math.max(rMax, Math.hypot(p[0] - cx, p[1] - cy));
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  const areaPx = Number.isFinite(b.area) ? b.area / (S * S) : 0;
  // 原型 px 空间点在多边形内（树点散布用）
  const inCell = (x, y) => {
    let ins = false;
    for (let i = 0, j = cellPx.length - 1; i < cellPx.length; j = i++) {
      const a = cellPx[i], q = cellPx[j];
      if (((a[1] > y) !== (q[1] > y)) && (x < ((q[0] - a[0]) * (y - a[1])) / (q[1] - a[1]) + a[0])) ins = !ins;
    }
    return ins;
  };
  if (kind === 'orchard') {
    // 原型 cellAngle：最长边方向；点阵加抖动 + 随机缺株 + 冠幅变化 → 不像人工方格苗圃
    let bi = 0, bl = 0;
    for (let i = 0; i < cellPx.length; i++) {
      const p = cellPx[i], q = cellPx[(i + 1) % cellPx.length];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d > bl) { bl = d; bi = i; }
    }
    const pa = cellPx[bi], pb = cellPx[(bi + 1) % cellPx.length];
    const ang = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]) * 0.55 + 0.65;
    const dx = Math.cos(ang), dy = Math.sin(ang), nx = -dy, ny = dx;
    const n = Math.ceil(rMax / 3.4);
    for (let t = -rMax, ti = 0; t <= rMax; t += 4.9, ti++) {
      for (let k = -n; k <= n; k++) {
        if (ihash(seed, k * 7 + 3, ci, ti * 5 + 1111) < 0.24) continue;   // 缺株/稀树
        const jx = (ihash(seed, k * 3 + 20, ci + ti, 1111) - 0.5) * 3.0;
        const jy = (ihash(seed, k * 5 + 40, ci + ti, 1112) - 0.5) * 3.0;
        const x = cx + dx * k * 4.2 + nx * t + jx;
        const y = cy + dy * k * 4.2 + ny * t + jy;
        if (!inCell(x, y)) continue;
        const q = P2(x, y);
        ctx.beginPath(); ctx.arc(q[0], q[1], (0.95 + ihash(seed, k + 7, ci + ti, 1113) * 0.95) * S, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(132,166,100,0.72)'; ctx.fill();
      }
    }
  } else {
    // 公园/园地：园路 + 池子（仅较大块）+ 成片树丛 + 全块散树（不再只挤在中心几簇）
    if (areaPx > 420) {
      // 一条穿过园子的弯曲小径
      const a0 = ihash(seed, ci, 5, 1120) * Math.PI * 2;
      const pts = [];
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        const px0 = cx + Math.cos(a0) * rMax * (t * 2 - 1) * 0.86 + (ihash(seed, ci, i + 30, 1121) - 0.5) * rMax * 0.10;
        const py0 = cy + Math.sin(a0 + 1.2) * rMax * (t * 2 - 1) * 0.78 + (ihash(seed, ci, i + 40, 1122) - 0.5) * rMax * 0.34 * Math.sin(t * 3.1 + ci);
        const q = P2(px0, py0);
        pts.push([q[0], q[1]]);
      }
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        if (typeof ctx.quadraticCurveTo === 'function') ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
        else ctx.lineTo(mx, my);
      }
      ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
      ctx.strokeStyle = 'rgba(243,238,224,0.92)';
      ctx.lineWidth = Math.max(1e-5, 1.5 * S);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.stroke();
    }
    if (areaPx > 560 && ihash(seed, ci, 7, 1130) < 0.55) {
      const pr = Math.max(4.5, Math.min(11, Math.sqrt(areaPx) * 0.13));
      const pcx = cx + (ihash(seed, ci, 8, 1131) - 0.5) * rMax * 0.5;
      const pcy = cy + (ihash(seed, ci, 9, 1132) - 0.5) * rMax * 0.5;
      if (inCell(pcx, pcy)) {
        ctx.beginPath();
        if (typeof ctx.ellipse === 'function') ctx.ellipse(pcx, pcy, pr, pr * (0.62 + ihash(seed, ci, 10, 1133) * 0.25), ihash(seed, ci, 11, 1134) * Math.PI, 0, Math.PI * 2);
        else ctx.arc(pcx, pcy, pr, 0, Math.PI * 2);
        ctx.fillStyle = '#b8dce9'; ctx.fill();
        ctx.strokeStyle = '#83b4c9'; ctx.lineWidth = Math.max(1e-5, 0.8 * S); ctx.stroke();
      }
    }
    const treeAt = (x, y, rr) => {
      if (!inCell(x, y)) return;
      const q = P2(x, y);
      drawTreeDisc(ctx, q[0], q[1], rr * S * 1.04, S, true);
    };
    const nCl = 1 + (ihash(seed, ci, 3, 1113) < 0.55 ? 1 : 0);
    for (let c = 0; c < nCl; c++) {
      const bx = cx + (ihash(seed, ci, c + 10, 1114) - 0.5) * Math.min(34, rMax * 1.2);
      const by = cy + (ihash(seed, ci, c + 20, 1114) - 0.5) * Math.min(38, rMax * 1.1);
      const nT = 7 + Math.round(ihash(seed, ci, c + 5, 1118) * 6);
      for (let k = 0; k < nT; k++) {
        const a = ihash(seed, ci, c * 7 + k, 1115) * Math.PI * 2, rr = Math.sqrt(ihash(seed, ci, c * 9 + k + 3, 1116)) * 11;
        treeAt(bx + Math.cos(a) * rr, by + Math.sin(a) * rr * 0.8, 1.2 + ihash(seed, ci, k + c, 1117) * 1.0);
      }
    }
    const nSpread = Math.max(3, Math.min(46, Math.round(areaPx / 85)));
    for (let k = 0; k < nSpread; k++) {
      const x = x0 + ihash(seed, ci, k + 70, 1141) * (x1 - x0);
      const y = y0 + ihash(seed, ci, k + 90, 1142) * (y1 - y0);
      treeAt(x, y, 0.9 + ihash(seed, ci, k + 110, 1143) * 0.9);
    }
  }
  ctx.restore();
}

/** 亭楼细纹（原型 pavDetail）：楼层腰线 + 檐下斗拱小齿（门楼/闸楼/月城门楼通用） */
function pavDetail(ctx, x, y, ang, w, h, S) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.strokeStyle = 'rgba(120,104,80,0.5)';
  ctx.lineWidth = Math.max(1e-5, 0.55 * S);
  ctx.beginPath();
  ctx.moveTo(-w / 2 + 1.4 * S, -1.2 * S);
  ctx.lineTo(w / 2 - 1.4 * S, -1.2 * S);
  ctx.stroke();
  const n = Math.max(3, Math.round(w / (2.3 * S)));
  ctx.fillStyle = 'rgba(120,104,80,0.55)';
  for (let i = 0; i < n; i++) {
    const u = -w / 2 + (i + 0.5) * (w / n);
    ctx.fillRect(u - 0.32 * S, -h * 0.42, 0.64 * S, 0.85 * S);
    ctx.fillRect(u - 0.32 * S, h * 0.30, 0.64 * S, 0.85 * S);
  }
  ctx.restore();
}
/** 四坡顶屋脊（原型 drawRoofRidges；矩形屋顶） */
function drawRoofRidges(ctx, rect, S) {
  if (!rect || rect.length !== 4) return;
  let bi = 0, bl = 0;
  for (let i = 0; i < 4; i++) { const a = rect[i], b = rect[(i + 1) % 4]; const d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d > bl) { bl = d; bi = i; } }
  const a = rect[bi], b = rect[(bi + 1) % 4];
  let ux = b[0] - a[0], uy = b[1] - a[1]; const L = Math.hypot(ux, uy) || 1; ux /= L; uy /= L;
  const nx = -uy, ny = ux;
  let wid = 0;
  const cx = rect.reduce((s, p) => s + p[0] / 4, 0), cy = rect.reduce((s, p) => s + p[1] / 4, 0);
  for (const p of rect) wid = Math.max(wid, Math.abs((p[0] - cx) * nx + (p[1] - cy) * ny));
  // 2026-12-29：近方形屋顶（L≈2·wid）时 L/2-wid→0，屋脊缩成一个点、4 条戗脊变成画叉“X”。
  // 给屋脊留最小长度（0.16L）→ 方形屋也是“短屋脊 + 4 戗脊”的正常四坡顶。
  const h = Math.max(L * 0.16, L / 2 - wid);
  const ridge = [[cx - ux * h, cy - uy * h], [cx + ux * h, cy + uy * h]];
  ctx.save();
  ctx.strokeStyle = 'rgba(96,82,62,0.5)'; ctx.lineWidth = Math.max(1e-5, 0.55 * S); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(ridge[0][0], ridge[0][1]); ctx.lineTo(ridge[1][0], ridge[1][1]); ctx.stroke();
  for (const end of ridge) {
    let i0 = 0, i1 = 1, d0 = Infinity, d1 = Infinity;
    for (let i = 0; i < 4; i++) {
      const p = rect[i], d = (p[0] - end[0]) ** 2 + (p[1] - end[1]) ** 2;
      if (d < d0) { d1 = d0; i1 = i0; d0 = d; i0 = i; }
      else if (d < d1) { d1 = d; i1 = i; }
    }
    for (const p of [rect[i0], rect[i1]]) { ctx.beginPath(); ctx.moveTo(end[0], end[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); }
  }
  ctx.restore();
}

// ═══ 现代城专用画风（2026-12-30 重做：现代矢量街区图 / OSM·高德城市档；古城分支不动）═══
const MODERN_BG = '#eef1ee';
const MODERN_PAL = {
  bg: MODERN_BG,
  block: {
    cbd: '#f8f2f0', civic: '#f1f4f6', res: '#faf7f1', industrial: '#f3f1f4', mixed: '#f8f6f1', default: '#f7f7f4',
  },
  blockStroke: 'rgba(146,156,152,0.34)',
  yardGreen: '#dce8d3',
  yardYard: '#e6e5e2',
  yardStroke: 'rgba(146,158,148,0.32)',
  park: { fill: '#cfe4c1', stroke: '#b2cda2', path: '#f6f3e7', pond: '#a9d4ea', pondEdge: '#7fb2cc' },
  water: { fill: '#a9d4ea', edge: '#7fb2cc', inner: '#c7e3f0' },
  road: {
    arterial: { w: 13, case: 16.4, fill: '#f8d477', edge: '#dbb45b' },
    main: { w: 8, case: 10.6, fill: '#ffffff', edge: '#c8c9c4' },
    lane: { w: 5.0, case: 6.4, fill: '#fcfcfa', edge: '#dadbd6' },
    river: { w: 4.4, case: 6.0, fill: '#ffffff', edge: '#cfd0ca' },
    outer: { w: 5, case: 6.6, fill: '#ffffff', edge: '#d2d2cc' },
    highway: { w: 15, case: 18.6, fill: '#f7c56a', edge: '#d29b48' },
  },
  bld: {
    china: ['#d7d2c9', '#d0cbc1', '#dfdad1'],
    'north-america': ['#d8d1c6', '#d1cabe', '#e0d9cf'],
    europe: ['#d5cfc7', '#cec8bf', '#dfd9d1'],
    japan: ['#d2cfc8', '#cbc8c0', '#dcd9d2'],
    'mixed-residential': ['#d4d1ca', '#cdcac2', '#dcd9d2'],
    office: ['#a9c0d3', '#99b2c7', '#b9ccdb'],
    commercial: ['#cec7d2', '#c0b9c5', '#dbd5de'],
    industrial: ['#bfc3c4', '#b2b6b8', '#cdd0d1'],
    auto: ['#d6d6d2', '#cdcdc8', '#e0e0dc'],
    stone: ['#c9ced3', '#bcc2c8', '#d5d9dc'],
    civicWarm: ['#e6e1d6', '#dcd6ca', '#eeeadf'],
  },
  edgeGlass: 'rgba(74,102,126,0.55)',
  edgeSoft: 'rgba(96,98,96,0.42)',
  shadow: 'rgba(52,64,82,0.16)',
  shadowStrong: 'rgba(46,58,78,0.20)',
};
const MODERN_GLASS_STYLES = new Set(['office', 'commercial']);
/** 现代城投影方向：屏幕右下（文档坐标 x+ / y-） */
const MODERN_SHADOW_DIR = [0.62, -0.72];

/** 确定性 0..1（按文档坐标取哈希：楼顶细节/色系变体用；不用 Math.random） */
function modernHash(x, y, t = 0) {
  const v = Math.sin(x * 12.9898 + y * 78.233 + t * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

/** 凸包（Andrew 单调链）：高楼投影 = 楼体与其偏移多边形的凸包，避免平移副本断成两块 */
function convexHull(points) {
  const pts = points.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  const up = [];
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  lo.pop(); up.pop();
  return lo.concat(up);
}

/** 高度投影长度（m）：按楼层×层高估，封顶 68m；低于 3 层不画（避免小房一圈灰边） */
function modernShadowLen(floors) {
  if (!(floors >= 3)) return 0;
  return Math.min(68, (floors - 1) * 3.2 * 0.60);
}
function drawModernShadow(ctx, p) {
  const poly = p && p.poly;
  if (!Array.isArray(poly) || poly.length < 3) return;
  const floors = Math.max(1, Number(p.floors) || 1);
  if (floors < 3) return;
  const len = modernShadowLen(floors);
  if (len < 2.2) return;
  const dx = MODERN_SHADOW_DIR[0] * len, dy = MODERN_SHADOW_DIR[1] * len;
  const pts = [];
  for (const q of poly) { pts.push(q); pts.push([q[0] + dx, q[1] + dy]); }
  const hull = convexHull(pts);
  if (hull.length >= 3) fillPoly(ctx, hull, floors >= 14 ? MODERN_PAL.shadowStrong : MODERN_PAL.shadow);
}

/** 现代楼本体：统一灰白/按用途浅色 + 细边；高楼加裙房/退台冠顶；厂房加采光带；窗格/叉线一律不画 */
function drawModernParcel(ctx, p, pxPerM) {
  const poly = p && p.poly;
  if (!Array.isArray(poly) || poly.length < 3) return;
  const style = p.style || 'auto';
  const floors = Math.max(1, Number(p.floors) || 1);
  const pal = MODERN_PAL.bld[style] || MODERN_PAL.bld.auto;
  const tone = Math.abs(Number(p.tone) || 0) % pal.length;
  const glass = floors >= 10 && MODERN_GLASS_STYLES.has(style);
  const hs = modernHash(poly[0][0] + poly[0][1] * 0.7, poly[0][0] * 0.3 + poly[0][1], 5);
  let fill, edge;
  if (glass) {
    if (style === 'office' && hs < 0.28) fill = MODERN_PAL.bld.stone[tone % MODERN_PAL.bld.stone.length];
    else fill = pal[tone];
    edge = MODERN_PAL.edgeGlass;
  } else if (p.kind === 'civic') {
    const cp = MODERN_PAL.bld.civicWarm;
    fill = cp[tone % cp.length];
    edge = MODERN_PAL.edgeSoft;
  } else {
    fill = pal[tone];
    edge = (style === 'office' || style === 'commercial') ? MODERN_PAL.edgeGlass : MODERN_PAL.edgeSoft;
  }
  let cx = 0, cy = 0;
  for (const q of poly) { cx += q[0] / poly.length; cy += q[1] / poly.length; }
  // 塔楼 / 高层：先画一圈浅色裙房底座（退台），再压塔楼本体
  if (p.kind === 'tower' || floors >= 12) {
    const pod = poly.map((q) => [cx + (q[0] - cx) * 1.2, cy + (q[1] - cy) * 1.2]);
    fillPoly(ctx, pod, glass ? '#e0e8ee' : '#e9e5dc');
    strokePoly(ctx, pod, 'rgba(98,108,118,0.32)', 0.25, true);
  }
  fillPoly(ctx, poly, fill);
  strokePoly(ctx, poly, edge, 0.30, true);
  // 屋顶细节只在“屏幕上真的看得见”时画（避免亚像素噪点）
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const q of poly) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
  const pxSize = Math.min(x1 - x0, y1 - y0) * (pxPerM > 0 ? pxPerM : 2);
  if (pxSize >= 9) {
    if (floors >= 12) {
      const ring = poly.map((q) => [cx + (q[0] - cx) * 0.56, cy + (q[1] - cy) * 0.56]);
      fillPoly(ctx, ring, glass ? '#c7d7e2' : '#d9d3c7');
      strokePoly(ctx, ring, 'rgba(70,86,100,0.32)', 0.22, true);
      if (floors >= 24 && pxSize >= 15) {
        const cap = poly.map((q) => [cx + (q[0] - cx) * 0.30, cy + (q[1] - cy) * 0.30]);
        fillPoly(ctx, cap, glass ? '#dbe6ee' : '#e9e3d7');
        strokePoly(ctx, cap, 'rgba(70,86,100,0.26)', 0.2, true);
      }
    } else if (style === 'industrial' && floors <= 2 && pxSize >= 8 && typeof ctx.clip === 'function') {
      ctx.save();
      pathPoly(ctx, poly, true);
      ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 0.55;
      const step = Math.max(3.2, (y1 - y0) / 4);
      for (let yy = y0 + step; yy < y1 - 0.5; yy += step) {
        ctx.beginPath(); ctx.moveTo(x0 - 1, yy); ctx.lineTo(x1 + 1, yy); ctx.stroke();
      }
      ctx.restore();
    }
  }
}
// 旧调用点兜底（现代城现在走 paintModernCity；drawBlocksAndRoofs 的 modern 分支不再被 paintCity 触发）
function drawModernBuilding(ctx, p, S) { drawModernParcel(ctx, p, 2); }

/** 非地标的小公园/绿带：草坪 + 一条园路 + 几棵树（地标公园由 drawModernLandmark 细画） */
function drawModernParkDecor(ctx, b, S, seed) {
  const poly = b && b.poly;
  if (!Array.isArray(poly) || poly.length < 3) return;
  const bb = (() => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const q of poly) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  })();
  const ci = strHash(b.id || '') % 9973;
  ctx.save();
  pathPoly(ctx, poly, true);
  if (typeof ctx.clip === 'function') ctx.clip();
  // 园路（一条缓弯的浅色带）
  if (typeof ctx.quadraticCurveTo === 'function') {
    ctx.strokeStyle = MODERN_PAL.park.path;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bb.x0 + bb.w * 0.08, bb.y0 + bb.h * 0.45);
    ctx.quadraticCurveTo(bb.cx, bb.cy + (ihash(seed, ci, 1, 1300) - 0.5) * bb.h * 0.30, bb.x0 + bb.w * 0.92, bb.y0 + bb.h * 0.55);
    ctx.stroke();
  }
  const n = Math.max(3, Math.min(12, Math.round((b.area || 1500) / 300)));
  for (let k = 0; k < n; k++) {
    const x = bb.x0 + ihash(seed, ci, k + 11, 1301) * bb.w;
    const y = bb.y0 + ihash(seed, ci, k + 31, 1302) * bb.h;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], c = poly[j];
      if (((a[1] > y) !== (c[1] > y)) && (x < ((c[0] - a[0]) * (y - a[1])) / (c[1] - a[1]) + a[0])) inside = !inside;
    }
    if (!inside) continue;
    drawTreeDisc(ctx, x, y, 1.6 + ihash(seed, ci, k + 51, 1303) * 1.0, S, false);
  }
  ctx.restore();
}

/** 现代城街区底色 + 内院（不用古城 #e9e9e4 纸面） */
function drawModernBlocks(ctx, doc, S, seed) {
  const L = doc.layers || {};
  for (const b of L.blocks || []) {
    if (!b || !Array.isArray(b.poly)) continue;
    const cover = b.cover || 'built';
    if (cover === 'built') {
      if (b.vacant) {
        fillPoly(ctx, b.poly, '#e9ebe8');
        strokePoly(ctx, b.poly, MODERN_PAL.blockStroke, 0.32, true);
        continue;
      }
      fillPoly(ctx, b.poly, MODERN_PAL.block[b.landuse] || MODERN_PAL.block.default);
      strokePoly(ctx, b.poly, MODERN_PAL.blockStroke, 0.32, true);
      if (Array.isArray(b.yardPoly) && b.yardPoly.length >= 3) {
        fillPoly(ctx, b.yardPoly, b.yardKind === 'yard' ? MODERN_PAL.yardYard : MODERN_PAL.yardGreen);
        strokePoly(ctx, b.yardPoly, MODERN_PAL.yardStroke, 0.26, true);
      }
    } else {
      fillPoly(ctx, b.poly, MODERN_PAL.park.fill);
      strokePoly(ctx, b.poly, MODERN_PAL.park.stroke, 0.32, true);
      if (!(b.site && b.site.kind === 'park')) drawModernParkDecor(ctx, b, S, seed);
    }
  }
}

/** 现代城：先全部投影，再全部楼体 + 院内树（避免邻楼把影子切碎/盖住） */
function drawModernBuildings(ctx, doc, S, pxPerM) {
  const L = doc.layers || {};
  const parcels = Array.isArray(L.parcels) ? L.parcels : [];
  for (const p of parcels) drawModernShadow(ctx, p);
  for (const p of parcels) drawModernParcel(ctx, p, pxPerM);
  for (const b of L.blocks || []) {
    if (!b || !Array.isArray(b.trees)) continue;
    for (const t of b.trees) if (Array.isArray(t) && t.length >= 3) drawTreeDisc(ctx, t[0], t[1], t[2], S, false);
  }
}

/** 现代城水面：浅蓝河带 + 岸线（不画古城护城河/等距线） */
function drawModernWater(ctx, doc, S) {
  const W = doc.layers && doc.layers.water;
  if (!W) return;
  const fill = MODERN_PAL.water.fill, edge = MODERN_PAL.water.edge;
  for (const rv of W.rivers || []) {
    const pts = rv && rv.pts;
    if (!Array.isArray(pts) || pts.length < 2) continue;
    const ws = Array.isArray(rv.ws) && rv.ws.length === pts.length ? rv.ws : pts.map(() => rv.w || 28);
    const left = [], right = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const L = Math.hypot(dx, dy) || 1e-6;
      const nx = -dy / L, ny = dx / L;
      const half = Math.max(2, (Number(ws[i]) || 28) / 2);
      left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
      right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
    }
    const poly = left.concat(right.slice().reverse());
    fillPoly(ctx, poly, fill);
    strokeOne(ctx, left, edge, 0.6);
    strokeOne(ctx, right, edge, 0.6);
    // 水面一条淡亮带（顺主河，别抢）
    strokeOne(ctx, pts, 'rgba(205,232,243,0.55)', 0.8);
  }
  for (const lk of W.lakes || []) {
    if (!lk || !Array.isArray(lk.poly)) continue;
    fillPoly(ctx, lk.poly, fill);
    strokePoly(ctx, lk.poly, edge, 0.6, true);
  }
}

/** 现代城桥：白色桥面 + 灰边（跨河处由 drawRoadsModern 之外单独补，保证在水面之上） */
function drawModernBridges(ctx, doc) {
  const L = doc.layers || {};
  for (const b of L.bridges || []) {
    if (!b || b.kind !== 'cross' || !Array.isArray(b.pts) || b.pts.length < 2) continue;
    const spec = MODERN_PAL.road[b.grade] || MODERN_PAL.road.main;
    const pts = b.pts.slice();
    if (pts.length >= 2) {
      // 桥两端各多铺 5m 搭到岸边路面上，避免桥面与引道断开
      const ext = (a, c) => {
        const dx = a[0] - c[0], dy = a[1] - c[1];
        const L = Math.hypot(dx, dy) || 1;
        return [a[0] + (dx / L) * 5, a[1] + (dy / L) * 5];
      };
      pts.unshift(ext(pts[0], pts[1]));
      pts.push(ext(pts[pts.length - 1], pts[pts.length - 2]));
    }
    strokeOne(ctx, pts, spec.edge, spec.case);
    strokeOne(ctx, pts, spec.fill, spec.w);
  }
}

function drawBlocksAndRoofs(ctx, doc, S, seed, origin, opts = {}) {
  const P = CITY_DOC_PALETTE;
  const L = doc.layers;
  const vis = opts.layers || {};
  const modern = eraOfDoc(doc) === 'modern';
  const corridor = corridorOf(doc, S);
  const wall = L.walls && L.walls[0];
  const byBlock = new Map();
  for (const p of L.parcels || []) {
    if (!p || !p.blockId) continue;
    let arr = byBlock.get(p.blockId);
    if (!arr) byBlock.set(p.blockId, arr = []);
    arr.push(p);
  }
  const belt = [];
  for (const b of L.blocks || []) {
    if (!b || !Array.isArray(b.poly)) continue;
    const cover = b.cover || 'built';
    if (cover === 'green') { belt.push(b); continue; }
    if (cover !== 'built') { drawCellGreen(ctx, doc, b, S, seed, origin); continue; }
    // 人口生长（P13 移植）：还没到入住人口的街区画成空园地（不是空街坊/空白纸）
    if (b.vacant) {
      fillPoly(ctx, b.poly, '#e3e8d4');
      strokePoly(ctx, b.poly, 'rgba(176,192,158,0.5)', 0.7 * S, true);
      continue;
    }
    if (b.palace) {
      // 宫城街区：只铺浅院底（原型 drawBlocks gongcheng 分支），殿宇由 palace plan 压上
      fillPoly(ctx, b.poly, '#f0e8d4');
      strokePoly(ctx, b.poly, 'rgba(176,150,110,0.45)', 0.7 * S, true);
      continue;
    }
    const tone = Number.isFinite(b.tone) ? b.tone : 0;
    fillPoly(ctx, b.poly, P.block[tone % 4]);
    // 2026-12-30 观感：围院内院铺浅绿院地（裁在街区内）——屋顶之间不再是纯灰底
    if (Array.isArray(b.yardPoly) && b.yardPoly.length >= 3) {
      ctx.save();
      pathPoly(ctx, b.poly, true);
      if (typeof ctx.clip === 'function') ctx.clip();
      fillPoly(ctx, b.yardPoly, '#dfe8d0');
      strokePoly(ctx, b.yardPoly, 'rgba(176,192,158,0.5)', 0.55 * S, true);
      ctx.restore();
    }
    // 大院街区（原型 drawEstate：院墙内大屋 + 院地 + 树）
    if (b.estate && b.estatePlan) {
      const ep = b.estatePlan;
      ctx.save();
      pathPoly(ctx, b.poly, true);
      if (typeof ctx.clip === 'function') ctx.clip();
      fillPoly(ctx, ep.yard, ep.yardFill || '#e9e3d2');
      const EPAL = lmRoofPalOf(doc);
      (ep.roofs || []).forEach((r0, ri) => {
        const r = clipRoofOfRoads(r0, corridor, 8 * S * S);
        if (!r || r.length < 3) return;
        // 2026-12-29 观感：院房屋顶加淡影 + 主屋（较大）用深一档，杂屋浅一档
        const ERt = EPAL[(ri + (ep.roofs.length > 2 ? 1 : 0)) % 3 === 0 ? 'dark' : ri % 3 === 1 ? 'light' : 'mid'] || EPAL.mid;
        fillPoly(ctx, r.map((q) => [q[0] + 0.5 * S, q[1] - 0.62 * S]), 'rgba(96,86,68,0.13)');
        fillPoly(ctx, r, ERt.fill);
        strokePoly(ctx, r, ERt.stroke, 0.6 * S, true);
        if (r.length === 4) drawRoofRidges(ctx, r, S);
      });
      for (const [x, y, rr] of ep.trees || []) drawTreeDisc(ctx, x, y, rr * 1.05, S, true);
      ctx.restore();
      continue;
    }
    if (vis.parcels !== false) {
      const dens = Number.isFinite(b.dens) ? b.dens : 0.6;
      const gap = (dens > 0.62 ? 0.7 : dens > 0.32 ? 0.8 : 0.9) * S;
      for (const p of byBlock.get(b.id) || []) {
        if (p.flat || (modern && p.floors)) { drawModernBuilding(ctx, p, S); continue; }
        const roof0 = lotRoofRect(p.poly, gap);
        if (!roof0) continue;
        const roof = clipRoofOfRoads(roof0, corridor, 8 * S * S);
        if (!roof || roof.length < 3) continue;
        let cx = 0, cy = 0;
        for (const q of p.poly) { cx += q[0] / p.poly.length; cy += q[1] / p.poly.length; }
        const toneP = Number.isFinite(p.tone) ? p.tone : (Math.round(cx * 2 + cy * 3) & 1);
        const isCourt = p.court && (p.courtGreen !== undefined ? p.courtGreen : false);
        // 2026-12-29 观感：屋顶加极淡投影 + 四坡屋脊线 —— 全景时屋顶从“浅灰小方块”读成成排房屋
        if (!isCourt) fillPoly(ctx, roof.map((q) => [q[0] + 0.5 * S, q[1] - 0.65 * S]), 'rgba(96,86,68,0.13)');
        fillPoly(ctx, roof, isCourt ? P.roofCourt : P.roof[((toneP % 3) + 3) % 3]);
        strokePoly(ctx, roof, P.roofEdge, 0.6 * S, true);
        if (roof.length === 4) drawRoofRidges(ctx, roof, S);
      }
    }
    // 2026-12-30 观感：院里的树 / 井台（生成时已避开屋顶盒、路廊与水面）
    if (Array.isArray(b.trees)) for (const t of b.trees) if (Array.isArray(t) && t.length >= 3) drawTreeDisc(ctx, t[0], t[1], t[2], S, false);
    if (Array.isArray(b.well) && b.well.length >= 3) {
      const [wx, wy, wr] = b.well;
      ctx.beginPath(); ctx.arc(wx, wy, wr * 1.55, 0, Math.PI * 2); ctx.fillStyle = '#d8d0ba'; ctx.fill();
      ctx.strokeStyle = 'rgba(150,140,116,0.72)'; ctx.lineWidth = Math.max(1e-5, 0.45 * S); ctx.stroke();
      ctx.beginPath(); ctx.arc(wx, wy, wr * 0.86, 0, Math.PI * 2); ctx.fillStyle = '#a6c5d0'; ctx.fill();
    }
  }
  // 墙根绿带（贴墙碎单元：裁在墙内 + 树点；原型 drawBlocks belt 段）
  if (belt.length && wall && Array.isArray(wall.loop) && wall.loop.length > 3) {
    ctx.save();
    pathPoly(ctx, wall.loop, true);
    if (typeof ctx.clip === 'function') ctx.clip();
    for (const b of belt) {
      fillPoly(ctx, b.poly, '#d9e5c4');
      strokePoly(ctx, b.poly, 'rgba(186,205,163,0.7)', 0.7 * S, true);
      ctx.save();
      pathPoly(ctx, b.poly, true);
      if (typeof ctx.clip === 'function') ctx.clip();
      const cpx = [origin[0] + b.center[0] / S, origin[1] - b.center[1] / S];
      const n = Math.max(3, Math.round((b.area || 0) / (85 * S * S)));
      for (let k = 0; k < n; k++) {
        const x = b.center[0] + (ihash(seed, k, Math.round(cpx[0]), 1121) - 0.5) * 34 * S;
        const y = b.center[1] - (ihash(seed, k, Math.round(cpx[1]), 1122) - 0.5) * 34 * S;
        ctx.beginPath(); ctx.arc(x, y, (1.4 + ihash(seed, k + 5, Math.round(cpx[0]), 1123) * 1.1) * S, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(130,164,100,0.7)'; ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

function drawRoads(ctx, doc, S) {
  const P = CITY_DOC_PALETTE;
  const roads = Array.isArray(doc.layers.roads) ? doc.layers.roads : [];
  // 路缘石 + 人行道带（原型 buildStreetDetail.drawCurbs → 只给有 case 的主干/主街，官道/巷不画）
  ctx.save();
  ctx.lineCap = 'butt';
  for (const r of roads) {
    if (!r || (r.grade !== 'main' && r.grade !== 'arterial')) continue;
    const R = P.road[r.grade];
    if (!R || !R.case || !Array.isArray(r.pts)) continue;
    const half = R.w / 2, band = Math.max(0.9, R.w * 0.55);
    const off = (half + band / 2) * S;
    ctx.strokeStyle = '#dcd6c6';
    ctx.lineWidth = Math.max(1e-5, band * S);
    if (r.smooth && r.pts.length >= 3) {
      // 曲线路：路缘石沿采样后的中心线两侧各画一条
      const sp = sampleSmooth(r.pts, 8);
      for (const side of [1, -1]) {
        let run = [];
        for (let i = 0; i < sp.length; i++) {
          const a = sp[Math.max(0, i - 1)], b = sp[Math.min(sp.length - 1, i + 1)];
          const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
          if (L < 1e-9) continue;
          run.push([sp[i][0] - (dy / L) * off * side, sp[i][1] + (dx / L) * off * side]);
        }
        if (run.length >= 2) strokeOne(ctx, run, '#dcd6c6', band * S);
      }
      continue;
    }
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      if (L < 1e-9) continue;
      const nx = -dy / L, ny = dx / L;
      for (const side of [1, -1]) {
        ctx.beginPath();
        ctx.moveTo(a[0] + nx * off * side, a[1] + ny * off * side);
        ctx.lineTo(b[0] + nx * off * side, b[1] + ny * off * side);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  for (const g of ROAD_ORDER) {
    const spec = P.road[g];
    if (!spec) continue;
    const list = roads.filter((r) => r && r.grade === g);
    if (!list.length) continue;
    if (spec.case) {
      ctx.strokeStyle = spec.edge;
      ctx.lineWidth = Math.max(1e-5, spec.case * S);
      for (const r of list) if (pathPoly(ctx, r.pts, false, !!r.smooth)) ctx.stroke();
    }
    ctx.strokeStyle = spec.fill;
    ctx.lineWidth = Math.max(1e-5, spec.w * S);
    for (const r of list) if (pathPoly(ctx, r.pts, false, !!r.smooth)) ctx.stroke();
  }
  // 街道细节（原型 drawStreets 渲染层）：斑马线 → 路口渠化（进口展宽 + 导流岛）
  // 2026-12-29：行道树圆点不再画在底图上 —— 1.2px/m 的全景里 613 颗直径 3~4px 的绿点只会读成“绿糖豆/图钉”
  // （用户反馈“绿色圆点很奇怪，是行道树吗？”）；`street.trees` 数据保留在 cityDoc 里，留给以后按放大层级单独叠加。
  const ST = doc.layers && doc.layers.street;
  if (!ST) return;
  ctx.save();
  for (const x of ST.crosswalks || []) {
    const nx = -Math.sin(x.ang || 0), ny = Math.cos(x.ang || 0);
    ctx.beginPath();
    ctx.moveTo(x.x - nx * x.half, x.y - ny * x.half);
    ctx.lineTo(x.x + nx * x.half, x.y + ny * x.half);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = Math.max(1e-5, 1.05 * S); ctx.stroke();
  }
  const CH = ST.channel || {};
  // 进口臂展宽：渐变喇叭口（先描边后路面两遍）
  ctx.lineCap = 'butt';
  for (const a of CH.flares || []) {
    const R = P.road[a.cls] || P.road.main;
    const L = a.flare * 1.4 * S, extra = R.w * 0.22 * S, seg = 1.5 * S;
    const ux = a.dx, uy = a.dy;
    for (const pass of [0, 1]) {
      for (let t = 0; t < L; t += seg) {
        const e = extra * Math.pow(1 - t / L, 1.15);
        ctx.strokeStyle = pass === 0 ? R.edge : R.fill;
        ctx.lineWidth = pass === 0 ? (R.w + 2 * e / S + (R.case - R.w) * 0.9) * S : R.w * S + 2 * e;
        ctx.beginPath();
        ctx.moveTo(a.x + ux * t, a.y + uy * t);
        ctx.lineTo(a.x + ux * Math.min(L, t + seg), a.y + uy * Math.min(L, t + seg));
        ctx.stroke();
      }
    }
  }
  // 导流岛：浅绿小三角
  for (const isl of CH.islands || []) {
    const hw = 1.35 * S, nx = -Math.sin(isl.ang || 0), ny = Math.cos(isl.ang || 0);
    ctx.beginPath();
    ctx.moveTo(isl.tip[0], isl.tip[1]);
    ctx.lineTo(isl.x - nx * hw, isl.y - ny * hw);
    ctx.lineTo(isl.x + nx * hw, isl.y + ny * hw);
    ctx.closePath();
    ctx.fillStyle = '#e6ecd9'; ctx.fill();
    ctx.strokeStyle = '#b9c3ae'; ctx.lineWidth = Math.max(1e-5, 0.6 * S); ctx.stroke();
  }
  ctx.restore();
}

/** 现代地标（2026-12-30 重做）：落在整块街坊场地（m.plot）里，按真实米数画校园/场馆/公园；不再用 18×12m 小图标叠在楼上 */
function drawModernLandmark(ctx, m, S) {
  if (!m) return;
  const plot = Array.isArray(m.plot) && m.plot.length >= 3 ? m.plot : null;
  if (!plot) return;
  const ang = Number.isFinite(m.ang) ? Number(m.ang) : 0;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const kind = m.kind || 'civic';
  const shade = 'rgba(52,64,82,0.14)';
  const edge = 'rgba(92,102,110,0.48)';
  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.rotate(ang);
  const lpts = plot.map((q) => {
    const dx = q[0] - m.x, dy = q[1] - m.y;
    return [dx * ca + dy * sa, -dx * sa + dy * ca];
  });
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const q of lpts) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
  const cxL = (x0 + x1) / 2, cyL = (y0 + y1) / 2;
  const w = Math.max(18, x1 - x0), h = Math.max(18, y1 - y0);
  ctx.translate(cxL, cyL);
  ctx.beginPath();
  for (let i = 0; i < lpts.length; i++) {
    const px = lpts[i][0] - cxL, py = lpts[i][1] - cyL;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  if (typeof ctx.clip === 'function') ctx.clip();
  if (kind !== 'park') { ctx.fillStyle = '#f0efea'; ctx.fillRect(-w, -h, 2 * w, 2 * h); }

  const R = (x, y, ww, hh, fill, stroke = edge, lw = 0.4, sh = 0) => {
    if (sh > 0) { ctx.fillStyle = shade; ctx.fillRect(x - ww / 2 + sh * 0.62, y - hh / 2 - sh * 0.72, ww, hh); }
    ctx.fillStyle = fill;
    ctx.fillRect(x - ww / 2, y - hh / 2, ww, hh);
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(x - ww / 2, y - hh / 2, ww, hh); }
  };
  const E = (x, y, rx, ry, fill, stroke = edge, lw = 0.4) => {
    ctx.beginPath();
    if (typeof ctx.ellipse === 'function') ctx.ellipse(x, y, Math.max(0.2, rx), Math.max(0.2, ry), 0, 0, Math.PI * 2);
    else ctx.arc(x, y, Math.max(0.2, Math.min(rx, ry)), 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  };
  const Ln = (pts, color, lw, dash) => {
    if (!Array.isArray(pts) || pts.length < 2) return;
    ctx.save();
    if (dash && typeof ctx.setLineDash === 'function') ctx.setLineDash(dash);
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke(); ctx.restore();
  };
  const tree = (x, y, r) => drawTreeDisc(ctx, x, y, r || 2.1, S || 1, false);
  const lawn = (x, y, ww, hh) => R(x, y, ww, hh, MODERN_PAL.park.fill, MODERN_PAL.park.stroke, 0.35);
  const pavement = (x, y, ww, hh, col = '#f0eee8') => R(x, y, ww, hh, col, 'rgba(160,160,152,0.30)', 0.3);

  if (kind === 'park') {
    // 公园：园路环线 + 十字小径 + 池塘 + 树丛 + 小广场（草地底色由街区层铺）
    const rx = w * 0.33, ry = h * 0.29;
    ctx.strokeStyle = MODERN_PAL.park.path;
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (typeof ctx.ellipse === 'function') ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    Ln([[-w * 0.40, -h * 0.05], [-w * 0.18, h * 0.03], [0, 0], [w * 0.18, -h * 0.03], [w * 0.40, -h * 0.08]], MODERN_PAL.park.path, 2.2);
    Ln([[0, 0], [w * 0.04, h * 0.30]], MODERN_PAL.park.path, 2.0);
    Ln([[0, 0], [-w * 0.02, -h * 0.30]], MODERN_PAL.park.path, 2.0);
    const pondCx = -w * 0.10, pondCy = h * 0.055, prx = w * 0.145, pry = h * 0.115;
    const pond = [];
    for (let k = 0; k < 14; k++) {
      const th = (k / 14) * Math.PI * 2;
      const kk = 0.84 + 0.24 * modernHash(pondCx + k * 3.1, pondCy - k * 1.7, 61);
      pond.push([pondCx + Math.cos(th) * prx * kk, pondCy + Math.sin(th) * pry * kk]);
    }
    fillPoly(ctx, pond, MODERN_PAL.park.pond);
    strokePoly(ctx, pond, MODERN_PAL.park.pondEdge, 0.55, true);
    E(pondCx + prx * 0.2, pondCy + pry * 0.05, prx * 0.36, pry * 0.30, '#c3e0f0', null);
    pavement(w * 0.26, -h * 0.22, Math.min(13, w * 0.2), Math.min(9, h * 0.14), '#f2efe6');
    let planted = 0;
    for (let k = 0; k < 46 && planted < 22; k++) {
      const tx = (modernHash(k * 1.37 + 3, 11.2, 71) - 0.5) * w * 0.82;
      const ty = (modernHash(k * 2.11 - 5, 7.9, 73) - 0.5) * h * 0.80;
      if (Math.hypot((tx - pondCx) / (prx * 1.15), (ty - pondCy) / (pry * 1.15)) < 1) continue;
      const onLoop = Math.abs(Math.hypot(tx / (rx * 1.06), ty / (ry * 1.06)) - 1) < 0.08;
      if (onLoop) continue;
      tree(tx, ty, 1.7 + modernHash(k, 11, 75) * 1.1);
      planted++;
    }
    ctx.restore();
    return;
  }

  if (kind === 'stadium') {
    const rx = w * 0.40, ry = h * 0.37;
    E(0.9, -1.1, rx, ry, shade, null);
    E(0, 0, rx, ry, '#e2ddd1', edge, 0.5);
    E(0, 0, rx * 0.80, ry * 0.76, '#d7c4a7', 'rgba(150,130,100,0.45)', 0.35);
    for (let k = 0; k < 24; k++) {
      const th = (k / 24) * Math.PI * 2;
      Ln([[Math.cos(th) * rx * 0.81, Math.sin(th) * ry * 0.77], [Math.cos(th) * rx * 0.985, Math.sin(th) * ry * 0.985]], 'rgba(255,255,255,0.35)', 0.35);
    }
    E(0, 0, rx * 0.62, ry * 0.55, '#c4dcb2', 'rgba(120,140,100,0.45)', 0.35);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 0.42;
    ctx.strokeRect(-w * 0.23, -h * 0.16, w * 0.46, h * 0.32);
    ctx.beginPath(); ctx.moveTo(0, -h * 0.16); ctx.lineTo(0, h * 0.16); ctx.stroke();
    ctx.beginPath(); if (typeof ctx.ellipse === 'function') ctx.ellipse(0, 0, Math.min(w * 0.07, h * 0.07), Math.min(w * 0.07, h * 0.07), 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    ctx.restore();
    return;
  }

  if (kind === 'station') {
    R(0, 0, w, h, '#edece7', null);
    pavement(0, -h * 0.24, w * 0.84, h * 0.44, '#f1efe9');
    ctx.strokeStyle = 'rgba(150,150,140,0.18)'; ctx.lineWidth = 0.28;
    for (let xx = -w * 0.38; xx < w * 0.42; xx += 5.5) { ctx.beginPath(); ctx.moveTo(xx, -h * 0.44); ctx.lineTo(xx, -h * 0.04); ctx.stroke(); }
    for (let yy = -h * 0.42; yy < -h * 0.04; yy += 5.5) { ctx.beginPath(); ctx.moveTo(-w * 0.42, yy); ctx.lineTo(w * 0.42, yy); ctx.stroke(); }
    R(0, h * 0.25, w * 0.94, h * 0.30, '#dcd8cf', 'rgba(150,150,140,0.35)', 0.35);
    for (let i = 0; i < 5; i++) {
      const yy = h * 0.115 + i * (h * 0.066);
      Ln([[-w * 0.45, yy], [w * 0.45, yy]], '#8f9297', 0.45);
    }
    R(0, h * 0.148, w * 0.80, 2.7, '#f4f1e8', 'rgba(150,145,135,0.45)', 0.3);
    R(0, h * 0.280, w * 0.80, 2.7, '#f4f1e8', 'rgba(150,145,135,0.45)', 0.3);
    R(0, -h * 0.10, w * 0.56, h * 0.16, '#e3ded3', edge, 0.45, 2.4);
    R(0, -h * 0.172, w * 0.50, h * 0.032, '#b7cddb', 'rgba(80,100,120,0.45)', 0.3);
    for (let xx = -w * 0.25; xx <= w * 0.25; xx += 4.2) Ln([[xx, -h * 0.03], [xx, -h * 0.17]], 'rgba(120,126,128,0.25)', 0.3);
    R(0, -h * 0.205, w * 0.22, h * 0.035, '#cbd7e0', 'rgba(80,100,120,0.4)', 0.3);
    for (let k = 0; k < 5; k++) { tree(-w * 0.35, -h * 0.36 + k * h * 0.075, 1.8); tree(w * 0.35, -h * 0.36 + k * h * 0.075, 1.8); }
    ctx.restore();
    return;
  }

  if (kind === 'hospital') {
    R(w * 0.20, -h * 0.24, w * 0.38, h * 0.26, '#e6e5e1', 'rgba(160,160,152,0.35)', 0.3);
    for (let xx = w * 0.04; xx <= w * 0.38; xx += 3.4) Ln([[xx, -h * 0.35], [xx, -h * 0.13]], 'rgba(255,255,255,0.75)', 0.35);
    Ln([[-w * 0.36, -h * 0.32], [-w * 0.04, -h * 0.24], [w * 0.10, -h * 0.10]], '#f6f4ee', 4.2);
    R(-w * 0.03, h * 0.12, w * 0.50, h * 0.14, '#e9e4d9', edge, 0.45, 2.6);
    R(-w * 0.06, h * 0.05, w * 0.15, h * 0.38, '#e9e4d9', edge, 0.45, 2.6);
    R(-w * 0.03, h * 0.12, w * 0.46, h * 0.035, '#b6cddb', 'rgba(80,100,120,0.4)', 0.25);
    R(-w * 0.02, h * 0.185, Math.min(6.4, w * 0.10), 1.9, '#c95852', null);
    R(-w * 0.02, h * 0.185, 1.9, Math.min(6.4, w * 0.10), '#c95852', null);
    R(-w * 0.06, -h * 0.155, w * 0.22, h * 0.035, '#cfdae2', 'rgba(80,100,120,0.4)', 0.3);
    for (let k = 0; k < 4; k++) { tree(-w * 0.34 + k * 4.2, h * 0.27, 1.8); tree(w * 0.33 + k * 3.2, -k * 5.2, 1.8); }
    ctx.restore();
    return;
  }

  if (kind === 'university') {
    R(0, 0, w * 0.90, 3.2, '#f4f1e8', 'rgba(160,160,150,0.25)', 0.25);
    R(0, 0, 3.2, h * 0.86, '#f4f1e8', 'rgba(160,160,150,0.25)', 0.25);
    R(-w * 0.25, h * 0.24, w * 0.28, h * 0.12, '#ddd7ca', edge, 0.45, 2.2);
    R(w * 0.18, h * 0.25, w * 0.26, h * 0.13, '#ddd7ca', edge, 0.45, 2.2);
    R(-w * 0.30, -h * 0.08, w * 0.14, h * 0.24, '#e2dccf', edge, 0.45, 2.2);
    R(w * 0.13, -h * 0.24, w * 0.34, h * 0.26, '#d8c5a8', 'rgba(150,130,100,0.45)', 0.35);
    R(w * 0.13, -h * 0.24, w * 0.25, h * 0.17, MODERN_PAL.park.fill, 'rgba(255,255,255,0.75)', 0.35);
    Ln([[w * 0.13, -h * 0.325], [w * 0.13, -h * 0.155]], 'rgba(255,255,255,0.8)', 0.35);
    lawn(-w * 0.04, h * 0.05, w * 0.16, h * 0.14);
    for (let k = 0; k < 7; k++) { tree(-w * 0.40 + k * 2.6, h * 0.08 + (k % 2) * 4.5, 1.8); tree(w * 0.36, h * 0.16 - k * 6.0, 1.8); }
    ctx.restore();
    return;
  }

  if (kind === 'mall') {
    R(-w * 0.22, -h * 0.26, w * 0.44, h * 0.28, '#e6e5e1', 'rgba(160,160,152,0.35)', 0.3);
    for (let yy = -h * 0.37; yy <= -h * 0.15; yy += 3.4) Ln([[-w * 0.43, yy], [-w * 0.01, yy]], 'rgba(255,255,255,0.7)', 0.35);
    R(w * 0.12, h * 0.08, w * 0.60, h * 0.44, '#e6e1e7', edge, 0.45, 2.8);
    R(w * 0.12, h * 0.16, w * 0.44, h * 0.055, '#b9cddb', 'rgba(80,100,120,0.35)', 0.25);
    R(w * 0.12, h * 0.02, w * 0.44, h * 0.055, '#b9cddb', 'rgba(80,100,120,0.35)', 0.25);
    R(w * 0.12, -h * 0.165, w * 0.22, h * 0.045, '#cbd7e0', 'rgba(80,100,120,0.4)', 0.3);
    R(w * 0.34, -h * 0.30, w * 0.22, h * 0.16, '#eae8e2', 'rgba(160,160,152,0.25)', 0.25);
    for (let k = 0; k < 5; k++) tree(-w * 0.42 + k * 3.4, h * 0.08 + (k % 3) * 6.0, 1.8);
    ctx.restore();
    return;
  }

  if (kind === 'library') {
    pavement(0, -h * 0.22, w * 0.72, h * 0.36, '#f1efe9');
    Ln([[0, -h * 0.38], [0, -h * 0.10]], 'rgba(160,160,150,0.35)', 2.4);
    R(0, h * 0.10, w * 0.48, h * 0.30, '#e8e3d8', edge, 0.45, 2.6);
    E(0, h * 0.10, Math.min(w, h) * 0.105, Math.min(w, h) * 0.105, '#c6d7e2', 'rgba(80,100,120,0.45)', 0.35);
    E(0, h * 0.10, Math.min(w, h) * 0.052, Math.min(w, h) * 0.052, '#dce9f1', 'rgba(80,100,120,0.35)', 0.25);
    R(0, -h * 0.055, w * 0.24, h * 0.05, '#b9cddb', 'rgba(80,100,120,0.4)', 0.3);
    for (let k = 0; k < 6; k++) { tree(-w * 0.30, -h * 0.30 + k * h * 0.075, 1.8); tree(w * 0.30, -h * 0.30 + k * h * 0.075, 1.8); }
    ctx.restore();
    return;
  }

  if (kind === 'tower') {
    const r = Math.min(w, h) * 0.40;
    E(0, 0, r, r, '#eeede8', 'rgba(150,155,150,0.45)', 0.4);
    E(0, 0, r * 0.72, r * 0.72, null, 'rgba(165,168,160,0.45)', 0.35);
    for (let k = 0; k < 6; k++) { const th = k * 1.05 + 0.4; tree(Math.cos(th) * r * 0.80, Math.sin(th) * r * 0.80, 1.9); }
    const ts = Math.min(w, h) * 0.19;
    ctx.fillStyle = shade; ctx.fillRect(-ts * 0.72 + ts * 1.5, -ts * 0.72 - ts * 1.75, ts * 1.44, ts * 1.44);
    R(0, 0, ts * 1.44, ts * 1.44, '#e4e1d9', edge, 0.4);
    R(0, 0, ts, ts, '#b9cbd9', MODERN_PAL.edgeGlass, 0.45, 0);
    R(0, 0, ts * 0.58, ts * 0.58, '#d4e1ea', 'rgba(70,90,110,0.35)', 0.3);
    E(0, 0, ts * 0.14, ts * 0.14, '#eef4f8', 'rgba(70,90,110,0.4)', 0.25);
    E(0, 0, 0.8, 0.8, '#c95852', null);
    ctx.restore();
    return;
  }

  // 市政厅 / 未知：中轴主楼 + 两翼 + 玻璃中庭 + 前广场喷泉
  pavement(0, -h * 0.25, w * 0.76, h * 0.34, '#f1efe9');
  E(0, -h * 0.18, Math.min(w, h) * 0.055, Math.min(w, h) * 0.055, MODERN_PAL.park.pond, MODERN_PAL.park.pondEdge, 0.4);
  E(0, -h * 0.18, Math.min(w, h) * 0.022, Math.min(w, h) * 0.022, '#e3f0f7', null);
  R(0, h * 0.14, w * 0.52, h * 0.13, '#e9e4d8', edge, 0.45, 2.6);
  R(-w * 0.22, h * 0.02, w * 0.10, h * 0.30, '#e9e4d8', edge, 0.45, 2.6);
  R(w * 0.22, h * 0.02, w * 0.10, h * 0.30, '#e9e4d8', edge, 0.45, 2.6);
  R(0, h * 0.11, w * 0.15, h * 0.10, '#b6cddb', 'rgba(80,100,120,0.45)', 0.3);
  R(0, h * 0.045, w * 0.18, h * 0.04, '#cfdae2', 'rgba(80,100,120,0.4)', 0.3);
  for (let k = 0; k < 5; k++) { tree(-w * 0.33, -h * 0.34 + k * h * 0.065, 1.8); tree(w * 0.33, -h * 0.34 + k * h * 0.065, 1.8); }
  ctx.restore();
}

function drawLandmarks(ctx, doc, S) {
  const roofPal = lmRoofPalOf(doc);
  for (const m of doc.layers.landmarks || []) {
    if (m && m.modern && !m.compound) {
      drawModernLandmark(ctx, m, S);
      continue;
    }
    if (!m || !m.compound || !Array.isArray(m.plan)) continue;
    ctx.save();
    ctx.translate(m.cx, m.cy);
    ctx.rotate(m.ang || 0);
    runLandmarkPlan(ctx, m.plan, S, roofPal);
    ctx.restore();
  }
  // 东方中轴宫城（原型 drawLandmarks 末尾：与地标同变换、同 op 词汇）
  const P = doc.layers.palace;
  if (P && Array.isArray(P.plan) && P.plan.length) {
    ctx.save();
    ctx.translate(P.cx, P.cy);
    ctx.rotate(P.ang || 0);
    runLandmarkPlan(ctx, P.plan, S, roofPal);
    ctx.restore();
  }
}

// ═══ 水：护城河 + 支流 + 湖（绿带/步道/水面）+ 主江（变宽带/岸线/等距线/亮带）+ 水系形态 ═══
function makeWaterGeo(doc, S) {
  const W = doc.layers && doc.layers.water;
  const rv = W && Array.isArray(W.rivers) && W.rivers[0];
  if (!rv) return null;
  const pts = rv.pts, ws = Array.isArray(rv.ws) && rv.ws.length === pts.length ? rv.ws : pts.map(() => rv.w || 24);
  const nearRiver = (x, y) => {
    let best = 1e9, bi = 0;
    for (let i = 0; i < pts.length; i++) {
      const d = (pts[i][0] - x) ** 2 + (pts[i][1] - y) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return { d: Math.sqrt(best), i: bi, half: ws[bi] / 2 };
  };
  const tribs = W.tributaries || [];
  const inTrib = (x, y) => {
    for (const t of tribs) {
      const tp = t.pts || [];
      for (let i = 0; i + 1 < tp.length; i++) {
        const tt = (i + 0.5) / Math.max(1, tp.length - 1);
        const half = (t.w0 + (t.w1 - t.w0) * tt) / 2 + 0.6 * S;
        if (segDistM([x, y], tp[i], tp[i + 1]) < half) return true;
      }
    }
    return false;
  };
  const inLake = (x, y) => {
    for (const l of W.lakes || []) {
      const dx = (x - l.cx) / l.r, dy = (y - l.cy) / (l.r * 0.8);
      if (dx * dx + dy * dy < 0.86 * 0.86) return true;
    }
    return false;
  };
  const waterDist = (x, y) => {
    const nr = nearRiver(x, y);
    let d = nr.d - nr.half;
    for (const l of W.lakes || []) d = Math.min(d, Math.hypot(x - l.cx, y - l.cy) - l.r * 0.85);
    return d;
  };
  return { rv, pts, ws, nearRiver, inTrib, inLake, waterDist };
}
function segDistM(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}
function riverPolygon(r) {
  let pts = r.pts, ws = Array.isArray(r.ws) && r.ws.length === pts.length ? r.ws : pts.map(() => r.w || 24);
  if (r.smooth && pts.length >= 3) {
    // 曲线河：中心线 Catmull-Rom 细分，河宽按段线性插值
    const sp = 8, sPts = sampleSmooth(pts, sp), sWs = [];
    for (let i = 0; i + 1 < pts.length; i++) for (let j = 0; j < sp; j++) sWs.push(ws[i] + (ws[i + 1] - ws[i]) * (j / sp));
    sWs.push(ws[ws.length - 1]);
    pts = sPts; ws = sWs;
  }
  const left = [], right = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    const nx = (-dy / L) * ws[i] / 2, ny = (dx / L) * ws[i] / 2;
    left.push([pts[i][0] + nx, pts[i][1] + ny]);
    right.push([pts[i][0] - nx, pts[i][1] - ny]);
  }
  return left.concat(right.reverse());
}

function drawMoat(ctx, doc, S) {
  const W = doc.layers && doc.layers.walls && doc.layers.walls[0];
  if (!W || !Array.isArray(W.moat) || !W.moat.length) return;
  // 水壕 / 干壕（土城）配色按时代（原型 MOAT_PAL）
  const M = ERA_MOAT_PAL[W.moatKind || 'water'] || CITY_DOC_PALETTE.moat;
  const alpha = Number.isFinite(M.a) ? M.a : 0.35;
  ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
  for (const run of W.moat) {
    strokeOne(ctx, run, M.edge, W.moatW + 2.6 * S);
    strokeOne(ctx, run, M.fill, W.moatW);
    ctx.save();
    if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha = alpha;
    strokeOne(ctx, run, M.inner, W.moatW * 0.4);
    ctx.restore();
  }
}

function drawWater(ctx, doc, S, seed, opts) {
  const P = CITY_DOC_PALETTE;
  const W = doc.layers && doc.layers.water;
  if (!W) return;
  const geo = makeWaterGeo(doc, S);
  drawMoat(ctx, doc, S);
  // 支流：原型 strokeTapered(2.2→7.5 edge, 1.2→6.0 water)
  for (const t of W.tributaries || []) {
    const tp = t.pts || [];
    if (tp.length < 2) continue;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const n = tp.length - 1;
    for (let i = 0; i < n; i++) {
      const k = i / n;
      strokeOne(ctx, [tp[i], tp[i + 1]], P.waterEdge, (t.e0 || 2.2 * S) + ((t.e1 || 7.5 * S) - (t.e0 || 2.2 * S)) * k);
    }
    for (let i = 0; i < n; i++) {
      const k = i / n;
      strokeOne(ctx, [tp[i], tp[i + 1]], P.water, (t.w0 || 1.2 * S) + ((t.w1 || 6.0 * S) - (t.w0 || 1.2 * S)) * k);
    }
  }
  // 湖岸绿带（原型 drawLakeBelts）
  const protoMeta = (doc.meta && doc.meta.proto) || {};
  const ox = (protoMeta.origin || [820, 560])[0], oy = (protoMeta.origin || [820, 560])[1];
  for (const lk of W.lakes || []) {
    if (!lk.belt) continue;
    fillPoly(ctx, lk.belt, '#d4e5c0');
    strokePoly(ctx, lk.belt, '#b6ca9e', 0.9 * S, true);
    if (Array.isArray(lk.ring)) {
      strokePoly(ctx, lk.ring, '#ece5d0', 1.9 * S, true);
      strokePoly(ctx, lk.ring, '#c7bb9c', 0.6 * S, true);
    }
    const ring = lk.ring || lk.belt, belt = lk.belt;
    const rN = Array.isArray(ring) && ring.length ? ring.length : 0;
    const bN = Array.isArray(belt) && belt.length ? belt.length : 0;
    if (!rN || !bN) continue;
    const n = Math.max(8, Math.round(lk.r / S * 0.5));
    const cpx = [Math.round(ox + lk.cx / S), Math.round(oy - lk.cy / S)];
    for (let k = 0; k < n; k++) {
      const i = Math.floor((k / n) * rN) % rN, bi = Math.floor((k / n) * bN) % bN;
      const x = ring[i][0] * 0.45 + belt[bi][0] * 0.55, y = ring[i][1] * 0.45 + belt[bi][1] * 0.55;
      ctx.beginPath(); ctx.arc(x, y, (1.3 + ihash(seed, k, cpx[0], 1132) * 0.9) * S, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(130,164,100,0.72)'; ctx.fill();
    }
  }
  // 湖面
  for (const lk of W.lakes || []) {
    if (!Array.isArray(lk.poly)) continue;
    fillPoly(ctx, lk.poly, P.water);
    strokePoly(ctx, lk.poly, P.waterEdge, 1.2 * S, true);
  }
  // 主江（变宽带 + 岸线）
  for (const r of W.rivers || []) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const poly = riverPolygon(r);
    fillPoly(ctx, poly, P.water);
    strokePoly(ctx, poly, P.waterEdge, 2.4 * S, true);
  }
  // 等距岸线（原型：岸外 4.2 / 9.0 px 两条浅线，只画陆地上）
  if (geo) {
    const { pts, ws, nearRiver, inTrib, inLake, waterDist } = geo;
    for (const offPx of [4.2, 9.0]) {
      for (const side of [1, -1]) {
        let run = [];
        const flush = () => {
          if (run.length > 6) {
            strokePoly(ctx, run, offPx < 6 ? 'rgba(122,170,196,0.48)' : 'rgba(150,190,208,0.32)', (offPx < 6 ? 1.15 : 0.8) * S);
          }
          run = [];
        };
        for (let i = 2; i < pts.length - 2; i += 3) {
          const p = pts[i];
          const a = pts[i - 2], b = pts[i + 2];
          const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
          const d = ws[i] / 2 + offPx * S;
          const x = p[0] - (dy / L) * d * side, y = p[1] + (dx / L) * d * side;
          const nr = nearRiver(x, y);
          if (nr.d < nr.half + S || waterDist(x, y) < 2 * S) { flush(); continue; }
          if (inTrib(x, y) || inLake(x, y)) { flush(); continue; }
          run.push([x, y]);
        }
        flush();
      }
    }
    // 江心亮带（原型：clip 到江面 + alpha 0.22 画中线）
    const rv = W.rivers[0];
    ctx.save();
    pathPoly(ctx, riverPolygon(rv), true);
    if (typeof ctx.clip === 'function') ctx.clip();
    if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha = 0.22;
    ctx.strokeStyle = P.waterInner; ctx.lineWidth = 30 * S; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 6) {
      if (i) ctx.lineTo(pts[i][0], pts[i][1]); else ctx.moveTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
    ctx.restore();
  }
  // 水系形态（原型 drawWaterMorph：汊道 → 江心洲 → 湿地 → 码头）
  const M = W.morph;
  if (M) {
    for (const b of M.braids || []) {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const [col, add] of [[P.waterEdge, 1.8 * S], [P.water, 0]]) {
        ctx.strokeStyle = col;
        for (let i = 0; i + 1 < b.pts.length; i++) {
          ctx.lineWidth = Math.max(1e-5, Math.max(b.ws[i], b.ws[i + 1]) + add);
          ctx.beginPath(); ctx.moveTo(b.pts[i][0], b.pts[i][1]); ctx.lineTo(b.pts[i + 1][0], b.pts[i + 1][1]); ctx.stroke();
        }
      }
    }
    for (const s of M.islands || []) {
      fillPoly(ctx, s.poly, '#e7e5cf');
      const inner = s.poly.map((p) => [s.cx + (p[0] - s.cx) * 0.72, s.cy + (p[1] - s.cy) * 0.72]);
      fillPoly(ctx, inner, '#d6e1bd');
      strokePoly(ctx, s.poly, P.waterEdge, 1.3 * S, true);
      ctx.fillStyle = 'rgba(150,182,124,0.75)';
      const ca = Math.cos(s.ang || 0), sa = Math.sin(s.ang || 0);
      for (let k = 0; k < 7; k++) {
        const u = (ihash(seed, k, 31, 991) - 0.5) * 0.9, v = (ihash(seed, k, 37, 992) - 0.5) * 0.9;
        const lx = s.cx + (u * ca - v * sa) * 22 * S, ly = s.cy + (u * sa + v * ca) * 8 * S;
        ctx.beginPath(); ctx.arc(lx, ly, (1.2 + ihash(seed, k, 41, 993) * 0.9) * S, 0, Math.PI * 2); ctx.fill();
      }
    }
    for (const w of M.wetlands || []) {
      fillPoly(ctx, w.poly, 'rgba(205,224,193,0.62)');
      strokePoly(ctx, w.poly, 'rgba(140,175,150,0.55)', 0.9 * S, true);
      ctx.strokeStyle = 'rgba(90,130,120,0.55)'; ctx.lineWidth = Math.max(1e-5, 0.9 * S); ctx.lineCap = 'round';
      const wpx = [Math.round(ox + w.cx / S), Math.round(oy - w.cy / S)];
      for (let k = 0; k < 7; k++) {
        const u = (ihash(seed, wpx[0], k + 40, 989) - 0.5) * 1.2, v = (ihash(seed, wpx[1], k + 50, 990) - 0.5) * 1.0;
        const x = w.cx + u * w.rx * 0.62, y = w.cy + v * w.ry * 0.62;
        ctx.beginPath(); ctx.moveTo(x - 1.6 * S, y); ctx.lineTo(x + 1.6 * S, y); ctx.stroke();
      }
    }
    for (const pr of M.piers || []) {
      const dx = pr.head[0] - pr.bank[0], dy = pr.head[1] - pr.bank[1], L = Math.hypot(dx, dy) || 1;
      const ux = dx / L, uy = dy / L, px = -uy, py = ux;
      ctx.lineCap = 'round';
      strokeOne(ctx, [pr.bank, pr.head], '#8f8064', 3.0 * S);
      strokeOne(ctx, [pr.bank, pr.head], '#c9b593', 1.9 * S);
      if (pr.kind === 'wharf') {
        const a0 = [pr.head[0] - px * 4.8 * S, pr.head[1] - py * 4.8 * S], a1 = [pr.head[0] + px * 4.8 * S, pr.head[1] + py * 4.8 * S];
        strokeOne(ctx, [a0, a1], '#8f8064', 3.4 * S);
        strokeOne(ctx, [a0, a1], '#c9b593', 2.3 * S);
      } else {
        rectAt(ctx, pr.head[0], pr.head[1], Math.atan2(uy, ux), 4.4 * S, 4.4 * S, '#c9b593', '#8f8064', 0.8 * S);
        if (pr.route) {
          ctx.save();
          // 底稿烘焙层（AreaMap）约定不画虚线；常规完整渲染按原型画渡口虚线航线
          if (!opts.noDash && typeof ctx.setLineDash === 'function') ctx.setLineDash([4 * S, 4 * S]);
          ctx.lineCap = 'butt';
          strokeOne(ctx, pr.route, '#5b8dab', 1.2 * S);
          ctx.restore();
          const bx = pr.route[0][0] + (pr.route[1][0] - pr.route[0][0]) * 0.42;
          const by = pr.route[0][1] + (pr.route[1][1] - pr.route[0][1]) * 0.42;
          rectAt(ctx, bx, by, Math.atan2(pr.route[1][1] - pr.route[0][1], pr.route[1][0] - pr.route[0][0]), 4.8 * S, 2.0 * S, '#d9c7a6', '#7d6f57', 0.7 * S);
        }
      }
    }
  }
}

function drawWall(ctx, doc, S) {
  const W = doc.layers && doc.layers.walls && doc.layers.walls[0];
  if (!W || !Array.isArray(W.loop) || W.loop.length < 3) return;
  const P = CITY_DOC_PALETTE;
  const era = W.era || 'stone';
  const pal = ERA_WALL_PAL[era] || ERA_WALL_PAL.stone;
  const loop = W.loop, solid = W.solid || [], n = loop.length;
  const thick = W.thick;
  const gap = 7 * S;
  const gates = W.gates || [];
  const seed = (doc.meta && doc.meta.seedInt) || 1;
  // 开城（近代拆城，原型 drawWall open 分支）：城墙没了 → 沿旧墙线一条环城林荫道（环路 + 两侧行道树）
  if (era === 'open') {
    const ring = [...loop, loop[0]];
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    strokeOne(ctx, ring, P.road.arterial.edge, 5.6 * S);
    strokeOne(ctx, ring, P.road.arterial.fill, 3.9 * S);
    const geo = makeWaterGeo(doc, S);
    for (let i = 0; i < n; i += 2) {
      const p = loop[i], a = loop[(i - 2 + n) % n], b = loop[(i + 2) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const nx = -dy / L, ny = dx / L;
      for (const side of [1, -1]) {
        const x = p[0] + nx * 5.4 * S * side, y = p[1] + ny * 5.4 * S * side;
        if (geo) { const nr = geo.nearRiver(x, y); if (nr.d < nr.half + 2.5 * S) continue; }
        ctx.beginPath(); ctx.arc(x, y, 1.7 * S, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(150,182,124,0.8)'; ctx.fill();
      }
    }
    return;
  }
  const gateNear = (p) => gates.some((g) => Math.hypot(g.x - p[0], g.y - p[1]) < gap * 0.5);
  const runs = [];
  let cur = [];
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    if (!solid[i]) { if (cur.length > 1) runs.push(cur); cur = []; continue; }
    if (!cur.length) cur.push(a);
    if (gateNear(b)) { cur.push(b); runs.push(cur); cur = []; continue; }
    cur.push(b);
  }
  if (cur.length > 1) runs.push(cur);
  // 残城：拆掉的墙段留环城路 + 浅虚线旧址（原型 drawWall ruin 分支）
  if (era === 'ruin') {
    const geoR = makeWaterGeo(doc, S);
    const gone = [];
    let cur2 = [];
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      if (solid[i] || (geoR && geoR.waterDist(a[0], a[1]) < 4 * S)) { if (cur2.length > 1) gone.push(cur2); cur2 = []; continue; }
      if (!cur2.length) cur2.push(a);
      cur2.push(b);
    }
    if (cur2.length > 1) gone.push(cur2);
    for (const run of gone) strokeOne(ctx, run, '#e8e3d5', 3.4 * S);
    for (const run of gone) strokeOne(ctx, run, '#fdfcf7', 2.2 * S);
    ctx.save();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([5 * S, 5 * S]);
    for (const run of gone) strokeOne(ctx, run, '#c6bda6', 1.3 * S);
    ctx.restore();
  }
  ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
  for (const run of runs) {
    strokeOne(ctx, run, pal.case, thick + 1.3 * S);
    strokeOne(ctx, run, pal.face, Math.max(1e-5, thick - 1.0 * S));
  }
  // 土城：夯土层理（虚线两道）+ 木栅桩（桩位来自 wall.detail，与生成同一份数据）
  if (era === 'earth' && W.detail) {
    ctx.save();
    if (typeof ctx.setLineDash === 'function') { ctx.setLineDash([9 * S, 7 * S]); ctx.lineDashOffset = 0; }
    ctx.lineCap = 'butt';
    for (const run of runs) strokeOne(ctx, run, 'rgba(150,128,92,0.45)', 0.9 * S);
    if ((W.detail.layers || 0) > 1) {
      if (typeof ctx.setLineDash === 'function') ctx.lineDashOffset = 9 * S;
      for (const run of runs) strokeOne(ctx, run, 'rgba(240,230,202,0.6)', 0.8 * S);
      if (typeof ctx.setLineDash === 'function') ctx.lineDashOffset = 0;
    }
    ctx.restore();
    ctx.lineCap = 'round';
    ctx.strokeStyle = pal.fence; ctx.lineWidth = Math.max(1e-5, 1.5 * S);
    for (const pt of W.detail.posts || []) {
      ctx.beginPath();
      ctx.moveTo(pt.x - pt.nx * 1.1 * S, pt.y - pt.ny * 1.1 * S);
      ctx.lineTo(pt.x + pt.nx * 1.4 * S, pt.y + pt.ny * 1.4 * S);
      ctx.stroke();
    }
  }
  for (const t of W.towers || []) {
    const nx = t.nx || 0, ny = t.ny || 0, ang = t.ang || 0;
    if (era === 'earth') {   // 土城：顺墙方木楼（原型 drawWall earth 塔）
      rectAt(ctx, t.x, t.y, ang, thick * 0.82, thick * 0.82, pal.tower, pal.case, 1 * S);
      continue;
    }
    if (t.protrude) {
      const ux = Math.cos(ang), uy = Math.sin(ang);
      const T_D = 6.2 * S, T_W = 8.6 * S, off = thick / 2 - 0.6 * S;
      const Q = (u, v) => [t.x + ux * u + nx * (off + v), t.y + uy * u + ny * (off + v)];
      const poly = [Q(-T_W / 2, 0), Q(-T_W * 0.38, T_D * 0.52), Q(0, T_D), Q(T_W * 0.38, T_D * 0.52), Q(T_W / 2, 0)];
      fillPoly(ctx, poly, pal.tower);
      strokePoly(ctx, poly, pal.case, 1.1 * S, true);
    } else {
      ctx.beginPath(); ctx.arc(t.x, t.y, thick * 1.15, 0, Math.PI * 2);
      ctx.fillStyle = pal.tower; ctx.fill();
      ctx.strokeStyle = pal.case; ctx.lineWidth = Math.max(1e-5, 1.1 * S); ctx.stroke();
    }
  }
  for (const wg of W.waterGates || []) {
    const a = [wg.ax, wg.ay], b = [wg.bx, wg.by], mid = [wg.mx, wg.my];
    strokeOne(ctx, [a, b], pal.case, thick * 0.9 + 1.3 * S);
    strokeOne(ctx, [a, b], pal.face, Math.max(1e-5, thick * 0.9 - 0.4 * S));
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const hw = Math.min(wg.span * 0.28, 7 * S);
    strokeOne(ctx, [[mid[0] - (dx / L) * hw, mid[1] - (dy / L) * hw], [mid[0] + (dx / L) * hw, mid[1] + (dy / L) * hw]], P.waterEdge, thick * 0.52 + 1.4 * S);
    strokeOne(ctx, [[mid[0] - (dx / L) * hw, mid[1] - (dy / L) * hw], [mid[0] + (dx / L) * hw, mid[1] + (dy / L) * hw]], P.water, thick * 0.52);
    if (wg.pav) {
      const ang = Math.atan2(dy, dx), pw = wg.pav.w, ph = wg.pav.h;
      rectAt(ctx, mid[0], mid[1], ang, pw, ph, pal.tower, pal.case, 1 * S);
      rectAt(ctx, mid[0], mid[1], ang, pw - 2.6 * S, ph * 0.6, pal.roof, pal.case, 0.8 * S);
      pavDetail(ctx, mid[0], mid[1], ang, pw, ph, S);
    }
  }
  // 瓮城（月城）：门外跨壕背水的 D 形/方形小城 + 错位外门（闭合边 B→A 贴壕岸不画；原型 drawWall P3）
  for (const bc of W.barbicans || []) {
    const o = bc.loop || [], m = o.length;
    const gb = bc.gate && [bc.gate.x, bc.gate.y];
    if (!gb || m < 2) continue;
    const wt = thick * 0.85;
    const kCut = Math.max(0, Math.min(m - 2, bc.gate.k || 0));
    const gapH = Math.min(5.2 * S, Math.hypot(o[kCut + 1][0] - o[kCut][0], o[kCut + 1][1] - o[kCut][1]) * 0.5);
    const dAng = bc.gate.ang || 0;
    const dir = Array.isArray(bc.gate.dir) ? bc.gate.dir : [Math.cos(dAng), Math.sin(dAng)];
    const pa = [gb[0] - dir[0] * gapH, gb[1] - dir[1] * gapH];
    const pb = [gb[0] + dir[0] * gapH, gb[1] + dir[1] * gapH];
    const runA = [], runB = [];
    for (let k = 0; k <= kCut; k++) runA.push(o[k]);
    runA.push(pa);
    for (let k = kCut + 1; k < m; k++) runB.push(o[k]);
    runB.unshift(pb);
    for (const run of [runA, runB]) {
      if (run.length < 2) continue;
      strokeOne(ctx, run, pal.case, wt + 1.3 * S);
      strokeOne(ctx, run, pal.face, Math.max(1e-5, wt - 0.4 * S));
    }
    const gtx = -dir[1], gty = dir[0];
    for (const s of [-1, 1]) {
      rectAt(ctx, gb[0] + gtx * (gapH + 2.6 * S) * s, gb[1] + gty * (gapH + 2.6 * S) * s, dAng, 5.4 * S, 4.6 * S, pal.post, pal.case, 1 * S);
    }
    const pA = [gb[0] - dir[0] * 30 * S, gb[1] - dir[1] * 30 * S];
    const pB = [gb[0] + dir[0] * 10 * S, gb[1] + dir[1] * 10 * S];
    strokeOne(ctx, [pA, pB], P.road.arterial.edge, 3.9 * S);
    strokeOne(ctx, [pA, pB], P.road.arterial.fill, 2.7 * S);
    if (bc.gate.pav) {
      const pw = bc.gate.pav.w, ph = bc.gate.pav.h, ang2 = dAng + Math.PI / 2;
      rectAt(ctx, gb[0], gb[1], ang2, pw, ph, pal.tower, pal.case, 1 * S);
      rectAt(ctx, gb[0], gb[1], ang2, Math.max(1e-5, pw - 2.8 * S), ph * 0.6, pal.roof, pal.case, 0.8 * S);
      const ptx = -dir[1], pty = dir[0];
      strokeOne(ctx, [[gb[0] - ptx * (pw / 2 - 2.6 * S), gb[1] - pty * (pw / 2 - 2.6 * S)], [gb[0] + ptx * (pw / 2 - 2.6 * S), gb[1] + pty * (pw / 2 - 2.6 * S)]], pal.case, 0.8 * S);
      pavDetail(ctx, gb[0], gb[1], ang2, pw, ph, S);
    }
  }
  ctx.lineCap = 'round';
  for (const g of gates) {
    const ux = Math.cos(g.ang), uy = Math.sin(g.ang);
    const tx = -g.ny, ty = g.nx;
    for (const side of [-1, 1]) {
      const pw = 6.6 * S;
      rectAt(ctx, g.x + tx * (gap + 3.4 * S) * side, g.y + ty * (gap + 3.4 * S) * side, g.ang, pw, pw * 0.82, pal.post, pal.case, 1 * S);
    }
    strokeOne(ctx, [[g.x - ux * 9 * S, g.y - uy * 9 * S], [g.x + ux * 9 * S, g.y + uy * 9 * S]], P.road.arterial.edge, 3.9 * S);
    strokeOne(ctx, [[g.x - ux * 9 * S, g.y - uy * 9 * S], [g.x + ux * 9 * S, g.y + uy * 9 * S]], P.road.arterial.fill, 2.7 * S);
    if (g.bridge) {
      const d0 = thick / 2 + 1.5 * S, d1 = W.moatD + W.moatW / 2 + 2.5 * S;
      const A = [g.x + g.nx * d0, g.y + g.ny * d0];
      const B = [g.x + g.nx * d1, g.y + g.ny * d1];
      strokeOne(ctx, [A, B], pal.case, 8.4 * S);
      strokeOne(ctx, [A, B], pal.bridge, 6.6 * S);
    }
    if (g.pav) {
      const ga = Math.atan2(-ty, tx);
      const pw = g.pav.w, ph = g.pav.h;
      rectAt(ctx, g.x, g.y, ga, pw, ph, pal.tower, pal.case, 1 * S);
      rectAt(ctx, g.x, g.y, ga, pw * 0.82, ph * 0.62, pal.roof, pal.case, 0.8 * S);
      pavDetail(ctx, g.x, g.y, ga, pw, ph, S);
    }
  }
}

function drawBridges(ctx, doc, S) {
  const list = Array.isArray(doc.layers.bridges) ? doc.layers.bridges : [];
  ctx.lineCap = 'butt';
  // 跨江配对桥（原型 drawBridges 第一段 + 2026-12-29 加落影 / 桥墩横档 / 桥头石墩，让桥一眼是桥）
  for (const b of list) {
    if (!b || b.kind !== 'pair' || !Array.isArray(b.a) || !Array.isArray(b.b)) continue;
    const dx = b.b[0] - b.a[0], dy = b.b[1] - b.a[1], L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L, px = -dy / L, py = dx / L;
    // 桥下水面落影（往右下偏一点）
    strokeOne(ctx, [[b.a[0] + 0.85 * S, b.a[1] - 1.05 * S], [b.b[0] + 0.85 * S, b.b[1] - 1.05 * S]], 'rgba(46,74,92,0.22)', 6.2 * S);
    strokeOne(ctx, [b.a, b.b], '#cbc6b8', 6.2 * S);
    strokeOne(ctx, [b.a, b.b], '#fdfcf7', 4.0 * S);
    const a0 = [b.a[0] + ux * 4 * S, b.a[1] + uy * 4 * S];
    const a1 = [b.b[0] - ux * 4 * S, b.b[1] - uy * 4 * S];
    for (const s of [1, -1]) {
      strokeOne(ctx, [[a0[0] + px * 2.3 * S * s, a0[1] + py * 2.3 * S * s], [a1[0] + px * 2.3 * S * s, a1[1] + py * 2.3 * S * s]], '#a89f8c', 0.8 * S);
    }
    // 桥墩横档（3 道短横）
    for (const t of [0.28, 0.5, 0.72]) {
      const qx = b.a[0] + dx * t, qy = b.a[1] + dy * t;
      strokeOne(ctx, [[qx - px * 2.4 * S, qy - py * 2.4 * S], [qx + px * 2.4 * S, qy + py * 2.4 * S]], 'rgba(140,130,110,0.75)', 1.0 * S);
    }
    // 桥头石墩（两端各一对小圆石）
    for (const e of [b.a, b.b]) {
      for (const s of [1, -1]) {
        const qx = e[0] + px * 3.1 * S * s, qy = e[1] + py * 3.1 * S * s;
        ctx.beginPath(); ctx.arc(qx, qy, 1.5 * S, 0, Math.PI * 2); ctx.fillStyle = '#8f8876'; ctx.fill();
      }
    }
  }
  // 过水桥（原型 findWaterCrossings 的桥：按路等级同款线宽 + 两侧栏杆）
  const P = CITY_DOC_PALETTE;
  for (const b of list) {
    if (!b || b.kind !== 'cross' || !Array.isArray(b.pts) || b.pts.length < 2) continue;
    const R = P.road[b.grade] || P.road.lane;
    const wFill = R.w + 0.3, wCase = R.case ? R.case + 0.7 : R.w + 1.0;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    strokeOne(ctx, b.pts, R.edge, wCase * S);
    strokeOne(ctx, b.pts, R.fill, wFill * S);
    ctx.strokeStyle = '#948b78'; ctx.lineWidth = Math.max(1e-5, 0.85 * S); ctx.lineCap = 'butt';
    for (const side of [1, -1]) {
      ctx.beginPath();
      for (let i = 0; i < b.pts.length; i++) {
        const a = b.pts[Math.max(0, i - 1)], c = b.pts[Math.min(b.pts.length - 1, i + 1)];
        const dx = c[0] - a[0], dy = c[1] - a[1], L = Math.hypot(dx, dy) || 1;
        const off = (wFill / 2 + 0.4) * S * side;
        const x = b.pts[i][0] - (dy / L) * off, y = b.pts[i][1] + (dx / L) * off;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    // 桥头端柱（首尾各画一对小石墩，桥与陆上路段的接缝就有了“桥头”）
    for (const e of [b.pts[0], b.pts[b.pts.length - 1]]) {
      const nx = -(b.pts[1][1] - e[1]) || 0, ny = (b.pts[1][0] - e[0]) || 0;
      const nl = Math.hypot(nx, ny) || 1;
      for (const s of [1, -1]) {
        ctx.beginPath(); ctx.arc(e[0] + (nx / nl) * (wFill / 2 + 0.6) * S * s, e[1] + (ny / nl) * (wFill / 2 + 0.6) * S * s, 1.15 * S, 0, Math.PI * 2);
        ctx.fillStyle = '#8f8876'; ctx.fill();
      }
    }
  }
}

// ═══ 现代城道路（宽路 + 机动车道标线 + 人行道带；宽度单位 = 米）═══
function strokeLineList(ctx, list, color, lw, dash) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1e-4, lw);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (dash && typeof ctx.setLineDash === 'function') ctx.setLineDash(dash);
  for (const r of list) {
    const raw = r.pts || r;
    if (!Array.isArray(raw) || raw.length < 2) continue;
    const pts = r.smooth && raw.length >= 3 ? sampleSmooth(raw, 8) : raw;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }
  ctx.restore();
}

/** 现代城道路（2026-12-30 重写）：白街 + 灰路缘、主干/高速黄橙、靠颜色和宽度表达等级；不再满屏画车道线/斑马线/公交站 */
function drawRoadsModern(ctx, doc) {
  const roads = (doc.layers && Array.isArray(doc.layers.roads)) ? doc.layers.roads : [];
  const byG = new Map();
  for (const r of roads) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const g = MODERN_PAL.road[r.grade] ? r.grade : 'lane';
    if (!byG.has(g)) byG.set(g, []);
    byG.get(g).push(r);
  }
  const order = ['outer', 'lane', 'river', 'main', 'highway', 'arterial'];
  for (const g of order) {
    const list = byG.get(g);
    if (!list) continue;
    const spec = MODERN_PAL.road[g];
    strokeLineList(ctx, list, spec.edge, spec.case);
  }
  for (const g of order) {
    const list = byG.get(g);
    if (!list) continue;
    const spec = MODERN_PAL.road[g];
    strokeLineList(ctx, list, spec.fill, spec.w);
  }
}

// ═══ 装饰层：彩色 POI 圆标 + 图标、沿路路名、地名/地标标注、选中框、锁定/冲突标记 ═══
const POI_COLOR_BY_KIND = {
  shop: '#d08a3e', inn: '#7d6dc0', tavern: '#c65a44', tea: '#4f9a6a', apothecary: '#3c8d8a',
  smith: '#6f7076', books: '#4b6cb7', grain: '#b18c3c', cloth: '#b25a87', shrine: '#9b6b3f',
  well: '#3f86b0', house: '#8f8b7b', stable: '#8c7452', warehouse: '#7d6b58', bridge: '#5f7f95',
  garden: '#4f8f5a', cafe: '#8b5e3c', restaurant: '#e07a5f', bakery: '#d9a441', market: '#3fa38a',
  bank: '#3d6fb4', hotel: '#7b61c9', hospital: '#d9534f', pharmacy: '#2e9e6b', school: '#5b8def',
  bookstore: '#a06cd5', metro: '#2c7be5', bus: '#1f9d9d', parking: '#6b7280', police: '#3454d1',
  post: '#e0a100', cinema: '#c2185b', gym: '#ef6c00', park: '#4e9a51', dock: '#2a8fb8',
  office: '#4a6fa5', factory: '#8a6d3b', temple: '#b5651d',
};
const CAN_TEXT = (ctx) => typeof ctx.fillText === 'function' && typeof ctx.measureText === 'function';

function uprightAt(ctx, x, y, fn) {
  if (typeof ctx.translate !== 'function' || typeof ctx.scale !== 'function') return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, -1);
  fn();
  ctx.restore();
}

function drawHaloText(ctx, text, sizeM, color, weight = '600', family = '"Noto Sans SC", "Microsoft YaHei", sans-serif', halo = 'rgba(252,249,240,0.92)') {
  if (!text) return;
  ctx.font = `${weight} ${Math.max(0.5, sizeM)}px ${family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (typeof ctx.strokeText === 'function') {
    ctx.strokeStyle = halo;
    ctx.lineWidth = Math.max(0.35, sizeM * 0.34);
    ctx.strokeText(text, 0, 0);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
}

// ── 装饰层屏幕空间避让（2026-12-27 续）────────────────────────────────────────
// 真实地图的标注不会互相压盖：按“优先级 → 确定性哈希序”把每个 POI 圆标（圆）/ 文字（矩形）/
// 路名逐字（小方框）投到屏幕像素格子；后放置的与已放置的相撞就跳过 —— 放大后空间够了会自己露出来。
// 纯函数、不碰 ctx，可在 Node 里单测；确定性只依赖 doc + pxPerM + opts。

const DECOR_CELL = 32;
/** 稀有/有辨识度的 POI 类别优先占位（同屏只放得下一部分时先保住它们） */
const POI_FAMOUS = new Set(['temple', 'shrine', 'bridge', 'garden', 'park', 'metro', 'hospital', 'police',
  'school', 'dock', 'hotel', 'market', 'station', 'civic']);
const POI_LABEL_MIN_PPM = 2.0;

function strHash(s) {
  let h = 2166136261 >>> 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

function makeDecorGrid(cell = DECOR_CELL) {
  const grid = new Map();
  const key = (cx, cy) => cx * 100003 + cy;
  const walk = (s, fn) => {
    const c0 = Math.floor(s.x0 / cell), c1 = Math.floor(s.x1 / cell);
    const r0 = Math.floor(s.y0 / cell), r1 = Math.floor(s.y1 / cell);
    for (let cx = c0; cx <= c1; cx++) for (let cy = r0; cy <= r1; cy++) fn(key(cx, cy));
  };
  const circleHitsRect = (c, r) => {
    const qx = Math.max(r.x0, Math.min(c.cx, r.x1));
    const qy = Math.max(r.y0, Math.min(c.cy, r.y1));
    const dx = c.cx - qx, dy = c.cy - qy;
    return dx * dx + dy * dy < c.r * c.r;
  };
  return {
    hit(s) {
      let hit = false;
      walk(s, (k) => {
        if (hit) return;
        const arr = grid.get(k);
        if (!arr) return;
        for (const q of arr) {
          if (q.x1 <= s.x0 || q.x0 >= s.x1 || q.y1 <= s.y0 || q.y0 >= s.y1) continue;
          if (s.t === 'c' && q.t === 'c') { if (Math.hypot(s.cx - q.cx, s.cy - q.cy) < s.r + q.r) hit = true; }
          else if (s.t === 'c') { if (circleHitsRect(s, q)) hit = true; }
          else if (q.t === 'c') { if (circleHitsRect(q, s)) hit = true; }
          else hit = true;
          if (hit) return;
        }
      });
      return hit;
    },
    add(s) {
      walk(s, (k) => {
        let arr = grid.get(k);
        if (!arr) grid.set(k, (arr = []));
        arr.push(s);
      });
    },
  };
}

/** 路名沿线排字：在折线上按弧长铺字（支持多段弯路），逐字返回屏幕像素坐标 + 角度 */
function layoutStreetText(text, pts, k, sizePx, grid) {
  const chars = Array.from(String(text || ''));
  if (!chars.length || !Array.isArray(pts) || pts.length < 2) return null;
  const step = sizePx * 1.08;
  const build = (raw) => {
    const c = [0];
    for (let i = 0; i + 1 < raw.length; i++) c.push(c[i] + Math.hypot(raw[i + 1][0] - raw[i][0], raw[i + 1][1] - raw[i][1]) * k);
    return c;
  };
  let P = pts, C = build(pts);
  // 整条路若从右往左，反过来走（字要左→右正着读）
  if (pts[pts.length - 1][0] < pts[0][0]) { P = pts.slice().reverse(); C = build(P); }
  const total = C[C.length - 1];
  const need = (chars.length - 1) * step + sizePx;
  if (!(total > 0) || total < need * 0.96) return null;
  const cands = [];
  for (let i = 0; i + 1 < P.length; i++) {
    const segLen = C[i + 1] - C[i];
    if (segLen >= need) cands.push({ s: (C[i] + C[i + 1]) / 2, len: segLen });
  }
  cands.sort((a, b) => b.len - a.len);
  cands.push({ s: total / 2, len: 0 });
  const maxTry = Math.min(cands.length, 5);
  const at = (s) => {
    const ss = Math.max(0, Math.min(total, s));
    for (let i = 0; i + 1 < P.length; i++) {
      if (ss <= C[i + 1] || i + 2 === P.length) {
        const seg = C[i + 1] - C[i] || 1e-6;
        const t = Math.max(0, Math.min(1, (ss - C[i]) / seg));
        const x = (P[i][0] + (P[i + 1][0] - P[i][0]) * t) * k;
        const y = (P[i][1] + (P[i + 1][1] - P[i][1]) * t) * k;
        let ang = Math.atan2(P[i + 1][1] - P[i][1], P[i + 1][0] - P[i][0]);
        if (Math.cos(ang) < -1e-6) ang += Math.PI;   // 不画倒字
        return { x, y, ang };
      }
    }
    return null;
  };
  const half = sizePx * 0.62;
  for (let ci = 0; ci < maxTry; ci++) {
    const s0 = cands[ci].s;
    const cells = [];
    let ok = true, prevAng = null;
    for (let i = 0; i < chars.length; i++) {
      const s = s0 + (i - (chars.length - 1) / 2) * step;
      if (s < sizePx * 0.5 || s > total - sizePx * 0.5) { ok = false; break; }
      const q = at(s);
      if (!q) { ok = false; break; }
      if (prevAng !== null) {
        let da = Math.abs(q.ang - prevAng);
        if (da > Math.PI) da = Math.PI * 2 - da;
        if (da > 0.62) { ok = false; break; }   // 急弯处不硬排
      }
      prevAng = q.ang;
      cells.push({ ch: chars[i], x: q.x, y: q.y, ang: q.ang });
    }
    if (!ok) continue;
    const boxes = cells.map((c) => ({ t: 'r', x0: c.x - half, y0: c.y - half, x1: c.x + half, y1: c.y + half }));
    if (boxes.some((b) => grid.hit(b))) continue;
    for (const b of boxes) grid.add(b);
    return cells;
  }
  return null;
}

/**
 * 计算装饰层（POI 圆标 / 地名 / 路名）的屏幕像素布局（避让后）。
 * 返回 { badges:[{p}], labels:[{l,sizePx,weight,color,x,y}], streets:[{l,cells}] }，x/y 为文档米制。
 */
export function layoutCityDecor(doc, pxPerM, opts = {}) {
  const k = Number(pxPerM);
  const modern = eraOfDoc(doc) === 'modern';
  const out = { badges: [], labels: [], streets: [], modern };
  if (!(k > 0) || !doc || !doc.layers) return out;
  const L = doc.layers;
  const vis = opts.layers || {};
  const grid = makeDecorGrid();
  // 2026-12-29：全景（<1.6 px/m）用较小圆标（6.4px，不画图标）—— 别让 200 个彩色圆点盖住屋顶肌理；放大后恢复 8.2px + 图标
  // 2026-12-30 现代城 LOD：<2.8 px/m（整城档）只出 5.4px 小圆点、最多 60 个、不画 POI 名；放大后才出 7.6px + 图标 + 名字
  const rPx = Number(opts.poiPx) > 0 ? Number(opts.poiPx) : (modern ? (k < 2.8 ? 5.4 : 7.6) : (k < 1.6 ? 6.4 : 8.2));
  out.rPx = rPx;
  // 配色：现代城统一冷灰字（不是古城的暖褐描边字）
  const colCity = modern ? '#1f2937' : '#3a2e20';
  const colCustom = modern ? '#334155' : '#5d564a';
  const colLandmark = modern ? '#1e293b' : '#4a3626';
  const colWard = modern ? '#7c8796' : '#6d5f4a';
  const colStreet = modern ? '#4b5563' : '#4c5a6b';
  const colPoi = modern ? '#475569' : '#5d564a';
  const sel = opts.selection || null;
  const selId = sel && sel.id ? String(sel.id) : '';
  const selLayer = sel && sel.layer ? String(sel.layer) : '';

  const labelShape = (text, sizePx, sx, sy) => {
    const w = Math.max(sizePx, Array.from(String(text || '')).length * sizePx * 1.02) + 4;
    const h = sizePx * 1.24 + 2;
    return { t: 'r', x0: sx - w / 2, y0: sy - h / 2, x1: sx + w / 2, y1: sy + h / 2 };
  };
  const addLabel = (l, sizePx, weight, color, sx, sy) => out.labels.push({ l, sizePx, weight, color, x: sx / k, y: sy / k });
  const placePointLabel = (l, sizePx, weight, color, offsets, force = false) => {
    const sx = l.x * k, sy = l.y * k;
    for (const [ox, oy] of offsets) {
      const sh = labelShape(l.text, sizePx, sx + ox, sy + oy);
      if (force || !grid.hit(sh)) {
        grid.add(sh);
        addLabel(l, sizePx, weight, color, sx + ox, sy + oy);
        return true;
      }
    }
    return false;
  };

  const labels = Array.isArray(L.labels) ? L.labels : [];
  const pois = Array.isArray(L.pois) ? L.pois : [];
  const roads = new Map((Array.isArray(L.roads) ? L.roads : []).map((r) => [r && r.id, r]));
  const used = new Set();

  // 1) 选中的标注强制占位
  if (selId && (selLayer === 'label' || selLayer === 'labels')) {
    for (const l of labels) {
      if (!l || !l.text || l.id !== selId) continue;
      used.add(l);
      placePointLabel(l, l.kind === 'city' ? 22 : 11, '700', colCity, [[0, 0]], true);
    }
  }
  // 2) 城名
  for (const l of labels) {
    if (!l || !l.text || used.has(l) || l.kind !== 'city') continue;
    used.add(l);
    placePointLabel(l, 22, '800', colCity, [[0, 0]]);
  }
  // 3) 自建标注（用户手加的最优先；放不下就试着挪到上/下/左右）
  for (const l of labels) {
    if (!l || !l.text || used.has(l) || l.kind !== 'custom') continue;
    used.add(l);
    placePointLabel(l, 11, '600', colCustom, [[0, 0], [0, -13], [0, 13], [26, 0], [-26, 0]]);
  }
  // 4) 地标名
  for (const l of labels) {
    if (!l || !l.text || used.has(l) || l.kind !== 'landmark') continue;
    used.add(l);
    placePointLabel(l, modern ? 11.5 : 12, '700', colLandmark, [[0, 0], [0, -13], [0, 13], [26, 0], [-26, 0]]);
  }
  // 5) 坊名 / 片区名
  for (const l of labels) {
    if (!l || !l.text || used.has(l) || l.kind !== 'ward') continue;
    used.add(l);
    placePointLabel(l, modern ? 12.5 : 13, modern ? '600' : '700', colWard, [[0, 0], [0, -14], [0, 14]]);
  }
  // 6) 路名沿线（逐字避让）；放不下退回点标注
  if (vis.labels !== false) {
    for (const l of labels) {
      if (!l || !l.text || used.has(l) || l.kind !== 'street') continue;
      used.add(l);
      const road = l.roadId ? roads.get(l.roadId) : null;
      const stSize = modern ? 9.5 : 10.5;
      const cells = (road && Array.isArray(road.pts)) ? layoutStreetText(l.text, road.pts, k, stSize, grid) : null;
      if (cells) { out.streets.push({ l, sizePx: stSize, weight: '600', color: colStreet, cells }); continue; }
      placePointLabel(l, stSize, '600', colStreet, [[0, 0]]);
    }
  }
  // 7) POI 圆标（选中的第一个；其次自建；稀有类别优先；同类按确定性哈希）
  const visiblePoi = new Set();
  if (vis.pois !== false) {
    const list = [];
    for (const p of pois) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const isSel = !!selId && p.id === selId && (selLayer === 'poi' || selLayer === 'pois');
      const rank = isSel ? -1 : (p.custom ? 0 : (POI_FAMOUS.has(p.kind) ? 1 : 2));
      list.push({ p, rank, h: strHash(p.id || `${p.name || ''}:${p.x},${p.y}`) });
    }
    list.sort((a, b) => (a.rank - b.rank) || (a.h - b.h));
    for (const it of list) {
      const p = it.p;
      const sx = p.x * k, sy = p.y * k;
      const rr = rPx + 1.4;
      const sh = { t: 'c', cx: sx, cy: sy, r: rPx + 1.4, x0: sx - rr, y0: sy - rr, x1: sx + rr, y1: sy + rr };
      if (it.rank !== -1 && grid.hit(sh)) continue;
      // 现代城整城档最多 60 个圆点（放大档全开）；古城不变
      if (modern && k < 2.8 && out.badges.length >= 60 && it.rank !== -1) continue;
      grid.add(sh);
      out.badges.push({ p, sx, sy });
      visiblePoi.add(Math.round(p.x * 10) + '|' + Math.round(p.y * 10));
    }
  }
  // 8) POI 小字（放大到 2.0 px/m 才出）：贴圆标右侧，放不下换左/下/上；圆标被避让掉就不画字
  for (const l of labels) {
    if (!l || !l.text || used.has(l) || l.kind !== 'poi') continue;
    used.add(l);
    if (vis.pois === false || vis.labels === false || k < (modern ? 3.0 : POI_LABEL_MIN_PPM)) continue;
    if (!visiblePoi.has(Math.round(l.x * 10) + '|' + Math.round(l.y * 10))) continue;
    const sx = l.x * k, sy = l.y * k;
    const w = Math.max(9.5, Array.from(String(l.text)).length * 9.5 * 1.02) + 4;
    const h = 9.5 * 1.24 + 2;
    const tries = [
      [rPx + 4 + w / 2, 0], [-(rPx + 4 + w / 2), 0],
      [0, rPx + 4 + h / 2], [0, -(rPx + 4 + h / 2)],
    ];
    for (const [ox, oy] of tries) {
      const sh = { t: 'r', x0: sx + ox - w / 2, y0: sy + oy - h / 2, x1: sx + ox + w / 2, y1: sy + oy + h / 2 };
      if (grid.hit(sh)) continue;
      grid.add(sh);
      addLabel(l, modern ? 9 : 9.5, '500', colPoi, sx + ox, sy + oy);
      break;
    }
  }
  // 9) 其余标注（旧文档里没归类的 kind）
  for (const l of labels) {
    if (!l || !l.text || used.has(l)) continue;
    used.add(l);
    placePointLabel(l, 11, '600', colCustom, [[0, 0], [0, -13], [0, 13]]);
  }
  return out;
}

function drawPoiBadges(ctx, layout, opts) {
  const pxPerM = Number(opts.pxPerM) > 0 ? Number(opts.pxPerM) : 0;
  if (!pxPerM || typeof ctx.arc !== 'function') return;
  const rPx = layout.rPx || opts.poiPx || 8.2;
  const r = rPx / pxPerM;
  if (r <= 0 || r > 500) return;
  const iconOk = typeof Path2D !== 'undefined' && rPx >= 6.5;
  for (const it of layout.badges) {
    const p = it.p;
    const col = p.color || POI_COLOR_BY_KIND[p.kind] || '#c9704a';
    ctx.save();
    ctx.translate(p.x, p.y);
    if (typeof ctx.scale === 'function') ctx.scale(1, -1);
    if (layout.modern) {
      // 现代城：扁平白圈小圆点，无深色投影（整城档 5.4px 只当低饱和点，放大档 7.6px 才画图标）
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.94)'; ctx.fill();
      ctx.strokeStyle = 'rgba(120,130,140,0.32)'; ctx.lineWidth = Math.max(0.2, r * 0.08); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.74, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill();
      if (iconOk) { try { drawCanvasIcon(ctx, p.icon || 'map-pin', 0, 0, r * 0.9, '#ffffff'); } catch (e) { /* Path2D 不可用 */ } }
      ctx.restore();
      continue;
    }
    // 阴影
    ctx.beginPath(); ctx.arc(r * 0.14, r * 0.2, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(40,36,28,0.22)'; ctx.fill();
    // 白边圆标
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = '#fdfbf5'; ctx.fill();
    ctx.strokeStyle = 'rgba(70,62,48,0.35)'; ctx.lineWidth = Math.max(0.25, r * 0.12); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
    ctx.fillStyle = col; ctx.fill();
    if (iconOk) {
      try { drawCanvasIcon(ctx, p.icon || 'map-pin', 0, 0, r * 1.02, '#ffffff'); } catch (e) { /* Path2D 不可用 */ }
    }
    ctx.restore();
  }
}

function drawCityLabels(ctx, layout, opts) {
  const pxPerM = Number(opts.pxPerM) > 0 ? Number(opts.pxPerM) : 0;
  if (!pxPerM || !CAN_TEXT(ctx)) return;
  const halo = layout.modern ? 'rgba(250,251,252,0.93)' : undefined;
  for (const it of layout.labels) {
    const sizeM = Math.max(0.6, it.sizePx / pxPerM);
    uprightAt(ctx, it.x, it.y, () => drawHaloText(ctx, it.l.text, sizeM, it.color, it.weight, undefined, halo));
  }
  for (const st of layout.streets) {
    const sizeM = Math.max(0.6, st.sizePx / pxPerM);
    for (const c of st.cells) {
      if (typeof ctx.translate !== 'function' || typeof ctx.scale !== 'function') continue;
      ctx.save();
      ctx.translate(c.x / pxPerM, c.y / pxPerM);
      ctx.scale(1, -1);
      ctx.rotate(-c.ang);
      drawHaloText(ctx, c.ch, sizeM, st.color, st.weight, undefined, halo);
      ctx.restore();
    }
  }
}

function layerItemPoly(it) {
  if (!it) return null;
  if (Array.isArray(it.poly) && it.poly.length >= 3) return it.poly;
  return null;
}

function drawSelectionOutline(ctx, doc, selection, pxPerM, activeVertex) {
  if (!selection || !selection.id) return;
  const L = doc.layers || {};
  const findIn = (arr) => (Array.isArray(arr) ? arr.find((it) => it && it.id === selection.id) : null);
  const lw = 2.4 / Math.max(0.2, pxPerM);
  ctx.save();
  ctx.strokeStyle = '#1e88ff';
  ctx.lineWidth = lw;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6 / Math.max(0.2, pxPerM), 4 / Math.max(0.2, pxPerM)]);
  const strokePts = (pts, close) => {
    if (!Array.isArray(pts) || pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (close) ctx.closePath();
    ctx.stroke();
  };
  const layer = selection.layer;
  let obj = null;
  if (layer === 'road' || layer === 'roads') { obj = findIn(L.roads); if (obj) strokePts(obj.pts, false); }
  else if (layer === 'house' || layer === 'parcel' || layer === 'parcels') { obj = findIn(L.parcels); const p = layerItemPoly(obj); if (p) strokePts(p, true); }
  else if (layer === 'block' || layer === 'blocks' || layer === 'green') { obj = findIn(L.blocks); const p = layerItemPoly(obj); if (p) strokePts(p, true); }
  else if (layer === 'label' || layer === 'labels') {
    obj = findIn(L.labels);
    if (obj) { ctx.beginPath(); ctx.arc(obj.x, obj.y, 10 / Math.max(0.2, pxPerM), 0, Math.PI * 2); ctx.stroke(); }
  } else if (layer === 'poi' || layer === 'pois') {
    obj = findIn(L.pois);
    if (obj) { ctx.beginPath(); ctx.arc(obj.x, obj.y, 12 / Math.max(0.2, pxPerM), 0, Math.PI * 2); ctx.stroke(); }
  } else if (layer === 'landmark' || layer === 'landmarks') {
    obj = findIn(L.landmarks);
    if (obj) { const p = layerItemPoly(obj); if (p) strokePts(p, true); else { ctx.beginPath(); ctx.arc(obj.x, obj.y, 13 / Math.max(0.2, pxPerM), 0, Math.PI * 2); ctx.stroke(); } }
  } else if (layer === 'wall' || layer === 'walls') {
    obj = findIn(L.walls);
    if (obj && Array.isArray(obj.loop)) strokePts(obj.loop, true);
  } else if (layer === 'river') {
    const rv = ((L.water && L.water.rivers) || []).find((r) => r && r.id === selection.id);
    if (rv) strokePts(rv.pts, false);
  } else if (layer === 'lake') {
    const lk = ((L.water && L.water.lakes) || []).find((r) => r && r.id === selection.id);
    if (lk && Array.isArray(lk.poly)) strokePts(lk.poly, true);
  } else if (layer === 'gate') {
    for (const w of L.walls || []) {
      const g = (w.gates || []).find((q) => q && q.gid === selection.id);
      if (g) { ctx.beginPath(); ctx.arc(g.x, g.y, 9 / Math.max(0.2, pxPerM), 0, Math.PI * 2); ctx.stroke(); obj = g; break; }
    }
  }
  // 顶点手柄（路 / 河 / 房屋）：拖白点改形状；双击边加点；选中顶点高亮
  if (obj && (layer === 'road' || layer === 'roads' || layer === 'house' || layer === 'parcel' || layer === 'parcels' || layer === 'river')) {
    const pts = (layer === 'road' || layer === 'roads' || layer === 'river') ? obj.pts : obj.poly;
    if (Array.isArray(pts)) {
      const hr = 4.2 / Math.max(0.2, pxPerM);
      ctx.setLineDash?.([]);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (!Array.isArray(p)) continue;
        const on = Number.isInteger(activeVertex) && activeVertex === i;
        ctx.beginPath(); ctx.arc(p[0], p[1], on ? hr * 1.35 : hr, 0, Math.PI * 2);
        ctx.fillStyle = on ? '#1e88ff' : '#ffffff'; ctx.fill();
        ctx.strokeStyle = on ? '#0b4ea8' : '#1e88ff'; ctx.lineWidth = lw * 0.7; ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawRegenMarks(ctx, doc, pxPerM) {
  const marks = doc && doc.meta && doc.meta.regen && Array.isArray(doc.meta.regen.conflicts) ? doc.meta.regen.conflicts : [];
  if (!marks.length || !(pxPerM > 0)) return;
  for (const m of marks) {
    if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
    const r = Math.max(4, Number(m.r) || 8);
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(247,151,30,0.16)'; ctx.fill();
    ctx.strokeStyle = '#e07b10'; ctx.lineWidth = Math.max(0.5, 2 / Math.max(0.4, pxPerM));
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([Math.max(1, 5 / pxPerM), Math.max(1, 4 / pxPerM)]);
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.55, -r * 0.55); ctx.lineTo(r * 0.55, r * 0.55);
    ctx.moveTo(r * 0.55, -r * 0.55); ctx.lineTo(-r * 0.55, r * 0.55); ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    if (CAN_TEXT(ctx) && pxPerM > 1.0) {
      const sizeM = Math.max(0.8, 10 / pxPerM);
      ctx.save(); ctx.scale(1, -1);
      drawHaloText(ctx, '留空', sizeM, '#c2620a', '700');
      ctx.restore();
    }
    ctx.restore();
  }
}

function drawLockMarks(ctx, doc, pxPerM) {
  const locks = doc && doc.locks;
  if (!locks || !(pxPerM > 0)) return;
  const L = doc.layers || {};
  const lw = Math.max(0.5, 2.2 / Math.max(0.4, pxPerM));
  const dash = [Math.max(1, 6 / pxPerM), Math.max(1, 4 / pxPerM)];
  const drawLockRing = (x, y) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath(); ctx.arc(0, 0, 9 / Math.max(0.4, pxPerM), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(246,196,63,0.9)'; ctx.fill();
    ctx.strokeStyle = '#8a6410'; ctx.lineWidth = lw; ctx.stroke();
    ctx.fillStyle = '#4a3608';
    if (typeof ctx.fillRect === 'function') ctx.fillRect(-2.2 / pxPerM, -0.4 / pxPerM, 4.4 / pxPerM, 3.4 / pxPerM);
    ctx.beginPath(); ctx.arc(0, -0.8 / pxPerM, 1.8 / pxPerM, Math.PI, 0); ctx.strokeStyle = '#4a3608'; ctx.lineWidth = lw; ctx.stroke();
    ctx.restore();
  };
  const lockBlocks = new Set([...(locks.blocks || []), ...(locks.objects || [])]);
  for (const b of L.blocks || []) {
    if (!b || !lockBlocks.has(b.id) || !Array.isArray(b.poly)) continue;
    ctx.save();
    ctx.strokeStyle = '#d99a1f'; ctx.lineWidth = lw;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(b.poly[0][0], b.poly[0][1]);
    for (let i = 1; i < b.poly.length; i++) ctx.lineTo(b.poly[i][0], b.poly[i][1]);
    ctx.closePath(); ctx.stroke(); ctx.restore();
    drawLockRing(b.center ? b.center[0] : b.poly[0][0], b.center ? b.center[1] : b.poly[0][1]);
  }
  const objIds = new Set(locks.objects || []);
  for (const p of L.parcels || []) {
    if (!p || !objIds.has(p.id) || !Array.isArray(p.poly)) continue;
    ctx.save();
    ctx.strokeStyle = '#d99a1f'; ctx.lineWidth = lw;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(p.poly[0][0], p.poly[0][1]);
    for (let i = 1; i < p.poly.length; i++) ctx.lineTo(p.poly[i][0], p.poly[i][1]);
    ctx.closePath(); ctx.stroke(); ctx.restore();
    let cx = 0, cy = 0; for (const q of p.poly) { cx += q[0]; cy += q[1]; }
    drawLockRing(cx / p.poly.length, cy / p.poly.length);
  }
  for (const pt of L.pois || []) {
    if (pt && objIds.has(pt.id)) drawLockRing(pt.x, pt.y);
  }
  for (const lb of L.labels || []) {
    if (lb && objIds.has(lb.id)) drawLockRing(lb.x, lb.y);
  }
}

/** 画布底色（古城纸面灰绿 / 现代城浅灰白） */
export function cityDocBg(doc) {
  return eraOfDoc(doc) === 'modern' ? MODERN_BG : CITY_DOC_PALETTE.bg;
}

/** 现代城整城绘制（与古城绘制链彻底分开：街坊底色 → 路网 → 楼群投影/楼体 → 水面 → 桥 → 地标场地） */
function paintModernCity(ctx, doc, opts = {}) {
  const S = (doc && doc.meta && doc.meta.proto && doc.meta.proto.scale > 0) ? doc.meta.proto.scale : 1;
  const seed = (doc && doc.meta && Number.isFinite(doc.meta.seedInt)) ? doc.meta.seedInt >>> 0 : 0;
  const vis = opts.layers || {};
  const pxPerM = Number(opts.pxPerM) > 0 ? Number(opts.pxPerM) : 2;
  const fw = (doc && doc.frame && doc.frame.w) || 600;
  const F = fw * 0.4925;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-F, -F, 2 * F, 2 * F);
  if (typeof ctx.clip === 'function') ctx.clip();
  if (vis.blocks !== false) drawModernBlocks(ctx, doc, S, seed);
  if (vis.roads !== false) drawRoadsModern(ctx, doc);
  if (vis.parcels !== false) drawModernBuildings(ctx, doc, S, pxPerM);
  if (vis.water !== false) drawModernWater(ctx, doc, S);
  if (vis.bridges !== false) drawModernBridges(ctx, doc);
  if (vis.landmarks !== false) {
    for (const m of doc.layers.landmarks || []) if (m) drawModernLandmark(ctx, m, S);
  }
  ctx.restore();
}

/**
 * 在“文档米制”坐标里画整座城市（ctx 由调用方变换好）。
 * opts: { layers:{water,roads,blocks,parcels,walls,landmarks,bridges,pois,labels,country}, pxPerM,
 *         selection:{layer,id}, showConflicts, showLocks, poiPx }
 */
export function paintCity(ctx, doc, opts = {}) {
  const S = (doc && doc.meta && doc.meta.proto && doc.meta.proto.scale > 0) ? doc.meta.proto.scale : 1;
  const origin = (doc && doc.meta && doc.meta.proto && Array.isArray(doc.meta.proto.origin)) ? doc.meta.proto.origin : [820, 560];
  const seed = (doc && doc.meta && Number.isFinite(doc.meta.seedInt)) ? doc.meta.seedInt >>> 0 : 0;
  const vis = opts.layers || {};
  const modern = eraOfDoc(doc) === 'modern';
  if (modern) {
    paintModernCity(ctx, doc, opts);
    if (opts.pxPerM > 0 && opts.decorate !== false) paintCityDecor(ctx, doc, opts);
    return;
  }
  const blank = !!(doc && doc.meta && doc.meta.generator === 'blank');   // 空白手绘城：不画地形/郊野噪点
  ctx.save();
  // 原型 bakeStatic 顺序：底土+城区底 → 地形 → 郊野 → 关厢 → 山体晕渲 → 街区/屋顶 → 道路 → 地标 → 水 → 墙 → 桥
  drawUrbanBase(ctx, doc);
  if (!blank) {
    if (!opts.skipTerrain) {
      drawTerrain(ctx, S, seed, origin);
      drawRelief(ctx, S, seed, origin);
    }
    if (vis.country !== false) {
      drawCountry(ctx, doc, S, seed, origin);
      drawSuburb(ctx, doc, S, seed);
    }
  }
  if (vis.blocks !== false) drawBlocksAndRoofs(ctx, doc, S, seed, origin, opts);
  if (vis.roads !== false) { if (modern) drawRoadsModern(ctx, doc); else drawRoads(ctx, doc, S); }
  if (vis.landmarks !== false) drawLandmarks(ctx, doc, S);
  if (vis.water !== false) drawWater(ctx, doc, S, seed, opts || {});
  if (vis.walls !== false) drawWall(ctx, doc, S);
  if (vis.bridges !== false) drawBridges(ctx, doc, S);
  // 装饰层（需要 pxPerM；单测假 ctx 没有 fillText 时自动跳过；decorate:false → 只烘底图）
  if (opts.pxPerM > 0 && opts.decorate !== false) paintCityDecor(ctx, doc, opts);
  ctx.restore();
}

/**
 * 只画地形/山体晕渲（背景层；按 seed 固定，画布侧缓存成一张位图，编辑/重烘底图时不再重算）。
 * ctx 需已变换到文档米制。
 */
export function paintCityTerrain(ctx, doc) {
  if (eraOfDoc(doc) === 'modern') return;   // 现代城是平画幅，不画古城乡野山体晕渲
  const S = (doc && doc.meta && doc.meta.proto && doc.meta.proto.scale > 0) ? doc.meta.proto.scale : 1;
  const origin = (doc && doc.meta && doc.meta.proto && Array.isArray(doc.meta.proto.origin)) ? doc.meta.proto.origin : [820, 560];
  const seed = (doc && doc.meta && Number.isFinite(doc.meta.seedInt)) ? doc.meta.seedInt >>> 0 : 0;
  const blank = !!(doc && doc.meta && doc.meta.generator === 'blank');
  if (blank) return;
  ctx.save();
  drawTerrain(ctx, S, seed, origin);
  drawRelief(ctx, S, seed, origin);
  ctx.restore();
}

/**
 * 只画装饰层（POI 圆标/地名路名/锁定/冲突/选中框）—— 画布交互时底图走缓存位图，本函数叠在上面。
 * ctx 需已变换到文档米制；opts: { pxPerM, layers, selection, showLocks, showConflicts, poiPx }
 */
export function paintCityDecor(ctx, doc, opts = {}) {
  const vis = opts.layers || {};
  if (!(opts.pxPerM > 0)) return;
  // mapBase：现代城底图由 MapLibre（Bright 样式）画，POI 图标与路名/地名也由它出，这里只留编辑叠加层
  if (!opts.mapBase) {
    const layout = layoutCityDecor(doc, opts.pxPerM, opts);
    if (vis.pois !== false) drawPoiBadges(ctx, layout, opts);
    if (vis.labels !== false) drawCityLabels(ctx, layout, opts);
  }
  if (opts.showLocks) drawLockMarks(ctx, doc, opts.pxPerM);
  if (opts.showConflicts !== false) drawRegenMarks(ctx, doc, opts.pxPerM);
  if (opts.selection) drawSelectionOutline(ctx, doc, opts.selection, opts.pxPerM, opts.activeVertex);
}

export function drawCityDoc(ctx, doc, view, opts = {}) {
  if (!opts.skipBg) {
    ctx.save();
    ctx.fillStyle = cityDocBg(doc);
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }
  ctx.save();
  ctx.setTransform(view.k, 0, 0, -view.k, view.ox, view.oy);
  paintCity(ctx, doc, { ...opts, pxPerM: opts.pxPerM > 0 ? opts.pxPerM : view.k });
  ctx.restore();
}

export function drawCityBaseLayer(ctx, doc, opts = {}) {
  ctx.save();
  paintCity(ctx, doc, { ...opts, noDash: true });
  ctx.restore();
}

export function bakeCityBaseLayer(doc, opts = {}) {
  const pxPerM = Number.isFinite(opts.pxPerM) && opts.pxPerM > 0 ? opts.pxPerM : 2;
  const fw = Number(doc && doc.frame && doc.frame.w) || 0;
  const fh = Number(doc && doc.frame && doc.frame.h) || 0;
  if (!(fw > 0) || !(fh > 0)) return null;
  const create = typeof opts.createCanvas === 'function'
    ? opts.createCanvas
    : (typeof document !== 'undefined' && document && typeof document.createElement === 'function'
      ? () => document.createElement('canvas') : null);
  if (!create) return null;
  const cw = Math.max(1, Math.ceil(fw * pxPerM));
  const ch = Math.max(1, Math.ceil(fh * pxPerM));
  const cv = create();
  cv.width = cw;
  cv.height = ch;
  const ctx = cv && typeof cv.getContext === 'function' ? cv.getContext('2d') : null;
  if (!ctx) return null;
  ctx.save();
  ctx.setTransform(cw / fw, 0, 0, -ch / fh, cw / 2, ch / 2);
  paintCity(ctx, doc, { ...opts, pxPerM, noDash: true });
  ctx.restore();
  return { canvas: cv, frame: { w: fw, h: fh } };
}

export { corridorOverlap };
