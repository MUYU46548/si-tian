/**
 * cityDocRender.js —— cityDoc 的 Canvas2D 渲染（产品画布用，纯函数、无 DOM 依赖）
 *
 * 职责边界：
 *   - 只读城市文档（cityDoc）→ 调 ctx 画图；**不修改 doc**、不碰 store、不依赖 Vue。
 *   - 坐标：文档是米制、中心原点（y 向上）；屏幕 y 向下 → 这里统一做 y 翻转。
 *   - 这是「静态底稿」渲染层：编辑器后续按层重绘时也走这里（同一份 view/颜色表）。
 *
 * 用法：
 *   const view = fitCityDocView(doc, canvas.width, canvas.height, 16);
 *   drawCityDoc(ctx, doc, view);
 */

import { lotRoofRect, buildRoofCorridor, clipRoofOfRoads } from './cityParcels.js';

/** 屋顶色调哈希（确定性，仅用于选色档；不参与几何） */
function toneAt(x, y) {
  let h = (Math.imul(Math.round(x * 2) | 0, 0x9e3779b1) ^ Math.imul(Math.round(y * 2) | 0, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 路廊缓存：按 doc.layers.roads 数组引用复用（重生成/编辑换数组即失效） */
const corridorCache = new WeakMap();
function corridorOf(doc) {
  const roads = doc && doc.layers && doc.layers.roads;
  if (!Array.isArray(roads) || !roads.length) return null;
  let c = corridorCache.get(roads);
  if (!c) {
    c = buildRoofCorridor(roads, CITY_DOC_PALETTE.roadWidth);
    corridorCache.set(roads, c);
  }
  return c;
}

/** 底稿配色（与原型观感一致的低饱和底图语言） */
export const CITY_DOC_PALETTE = {
  bg: '#f2efe7',
  block: { built: '#e6e1d5', park: '#cfe3c8', garden: '#dbe8d1', green: '#cfe6c8' },
  blockEdge: '#cfc9ba',
  roof: ['#e0ded7', '#dddbd3', '#e2e0d9'],
  roofCourt: '#d6e1c7',
  roofEdge: '#bab8b0',
  road: { arterial: '#b78a52', main: '#8d7a5e', lane: '#c8bda8', outer: '#b9b0a0', highway: '#b78a52' },
  roadWidth: { arterial: 4.2, main: 2.6, lane: 1.1, outer: 1.2, highway: 3.2 },
  landmark: '#9a6b4a',
  water: '#b9d3e0',
};

/** 文档取景：整幅画布居中铺满（留 pad 像素边） */
export function fitCityDocView(doc, canvasW, canvasH, pad = 16) {
  const fw = (doc && doc.frame && doc.frame.w) || 800;
  const fh = (doc && doc.frame && doc.frame.h) || 800;
  const k = Math.max(1e-6, Math.min((canvasW - pad * 2) / fw, (canvasH - pad * 2) / fh));
  return { k, ox: canvasW / 2, oy: canvasH / 2 };
}

const sx = (view, p) => view.ox + p[0] * view.k;
const sy = (view, p) => view.oy - p[1] * view.k;

function pathPoly(ctx, view, pts, close) {
  if (!Array.isArray(pts) || pts.length < 2) return false;
  ctx.beginPath();
  ctx.moveTo(sx(view, pts[0]), sy(view, pts[0]));
  for (let i = 1; i < pts.length; i++) ctx.lineTo(sx(view, pts[i]), sy(view, pts[i]));
  if (close) ctx.closePath();
  return true;
}

/**
 * 画整份文档（背景 → 水系 → 街区 → 宗地屋顶 → 道路由细到粗 → 地标）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} doc cityDoc
 * @param {{k:number,ox:number,oy:number}} view fitCityDocView() 的返回
 * @param {{widths?: boolean}} [opts] widths=false 时全按 1px 画（极缩略视图）
 */
export function drawCityDoc(ctx, doc, view, opts = {}) {
  const P = CITY_DOC_PALETTE;
  const W = (g) => (opts.widths === false ? 1 : Math.max(0.8, P.roadWidth[g] * view.k));

  // 1. 背景 + 外框
  ctx.save();
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  const L = (doc && doc.layers) || {};

  // 2. 水系（画在街区之下）
  const water = L.water || {};
  if (Array.isArray(water.rivers) && water.rivers.length) {
    ctx.strokeStyle = P.water;
    ctx.lineCap = 'round';
    for (const r of water.rivers) {
      const pts = Array.isArray(r && r.pts) ? r.pts : r;
      if (!pathPoly(ctx, view, pts, false)) continue;
      ctx.lineWidth = Math.max(1, ((r && r.w) || 24) * view.k);
      ctx.stroke();
    }
  }
  if (Array.isArray(water.lakes) && water.lakes.length) {
    ctx.fillStyle = P.water;
    for (const lk of water.lakes) {
      const pts = Array.isArray(lk && lk.poly) ? lk.poly : lk;
      if (!pathPoly(ctx, view, pts, true)) continue;
      ctx.fill();
    }
  }

  // 3. 街区（面）
  ctx.lineWidth = 0.6;
  ctx.strokeStyle = P.blockEdge;
  for (const b of Array.isArray(L.blocks) ? L.blocks : []) {
    if (!pathPoly(ctx, view, b.poly, true)) continue;
    ctx.fillStyle = P.block[b.cover] || P.block.built;
    ctx.fill();
    ctx.stroke();
  }

  // 3b. 宗地屋顶（图纸上只在能看清时画：极小缩放整片屋顶糊成灰块，跳过）
  //     屋顶先按路廊裁（原型 clipRoofOfRoads 同式）：路穿过屋顶就裁掉越界半边，裁不干净的整栋不画
  const parcels = Array.isArray(L.parcels) ? L.parcels : [];
  if (parcels.length && opts.widths !== false && view.k >= 0.12) {
    const corridor = corridorOf(doc);
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = P.roofEdge;
    for (const p of parcels) {
      const roof0 = lotRoofRect(p && p.poly, 0.8);
      const roof = roof0 ? clipRoofOfRoads(roof0, corridor) : null;
      if (!roof || !pathPoly(ctx, view, roof, true)) continue;
      let cx = 0, cy = 0;
      for (const q of p.poly) { cx += q[0] / p.poly.length; cy += q[1] / p.poly.length; }
      ctx.fillStyle = p.court && toneAt(cx, cy) < 0.42
        ? P.roofCourt
        : P.roof[Math.min(P.roof.length - 1, (toneAt(cx, cy) * P.roof.length) | 0)];
      ctx.fill();
      ctx.stroke();
    }
  }

  // 4. 道路：由细到粗（巷 → 主街 → 主干/官道）
  const order = ['lane', 'outer', 'main', 'highway', 'arterial'];
  const roads = Array.isArray(L.roads) ? L.roads : [];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const g of order) {
    const list = roads.filter((r) => r && r.grade === g);
    if (!list.length) continue;
    ctx.strokeStyle = P.road[g] || P.road.lane;
    ctx.lineWidth = W(g);
    for (const r of list) {
      if (!pathPoly(ctx, view, r.pts, false)) continue;
      ctx.stroke();
    }
  }

  // 5. 地标（点：小圆 + 外圈）
  for (const m of Array.isArray(L.landmarks) ? L.landmarks : []) {
    if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
    const cx = view.ox + m.x * view.k;
    const cy = view.oy - m.y * view.k;
    const rr = Math.max(2.5, 6 * view.k);
    ctx.beginPath();
    ctx.arc(cx, cy, rr, 0, Math.PI * 2);
    ctx.fillStyle = P.landmark;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  ctx.restore();
}
