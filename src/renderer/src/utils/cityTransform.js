/**
 * cityTransform.js —— 选区包围框 / 变换（平移 / 旋转 / 缩放 / 镜像）
 *
 * 纯函数；原地改 doc（调用方负责 undo 快照）。
 * 覆盖全图层对象几何：road/river(pts+handles) · house(parcel) · block/green(poly/center/院地/树/井/estatePlan + 随街区宗地)
 * · landmark(poly/x/y/cx/cy) · wall(loop/gates/towers/moat/barbicans/waterGates) · lake(cx/cy/poly/ring/belt)
 * · bridge(pts/a/b) · label/poi/gate(x/y)
 */
import { findObject } from './cityEdit.js';

const r2 = (v) => Math.round(v * 100) / 100;

function eachPoint(arr, fn) {
  if (!Array.isArray(arr)) return;
  for (const p of arr) {
    if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
      const q = fn(p[0], p[1]);
      p[0] = r2(q[0]); p[1] = r2(q[1]);
    }
  }
}

/** 收集对象参与包围框/变换的几何点（引用，只读遍历） */
function collectPolys(kind, obj) {
  const out = [];
  if (!obj) return out;
  const push = (a) => { if (Array.isArray(a) && a.length) out.push(a); };
  if (kind === 'road' || kind === 'river') push(obj.pts);
  else if (kind === 'house' || kind === 'parcel') { push(obj.poly); push(obj.ring); }
  else if (kind === 'block' || kind === 'green') {
    push(obj.poly); push(obj.yardPoly);
    if (Array.isArray(obj.center)) out.push([obj.center]);
    if (obj.estatePlan) { push(obj.estatePlan.yard); for (const r of obj.estatePlan.roofs || []) push(r); push(obj.estatePlan.trees); }
    push(obj.trees); if (obj.well) out.push([obj.well]);
  } else if (kind === 'landmark') { push(obj.poly); if (Number.isFinite(obj.x)) out.push([[obj.x, obj.y]]); if (Number.isFinite(obj.cx)) out.push([[obj.cx, obj.cy]]); }
  else if (kind === 'wall') {
    push(obj.loop); push(obj.moat);
    for (const g of obj.gates || []) if (Number.isFinite(g.x)) out.push([[g.x, g.y]]);
    for (const t of obj.towers || []) if (Number.isFinite(t.x)) out.push([[t.x, t.y]]);
    for (const bc of obj.barbicans || []) { push(bc.loop); if (Array.isArray(bc.center)) out.push([bc.center]); }
  } else if (kind === 'lake') { push(obj.poly); push(obj.ring); push(obj.belt); if (Number.isFinite(obj.cx)) out.push([[obj.cx, obj.cy]]); }
  else if (kind === 'bridge') { push(obj.pts); if (Array.isArray(obj.a)) out.push([obj.a]); if (Array.isArray(obj.b)) out.push([obj.b]); }
  else if (kind === 'label' || kind === 'poi' || kind === 'gate') { if (Number.isFinite(obj.x)) out.push([[obj.x, obj.y]]); }
  return out;
}

/** 单对象包围框（文档米）；找不到返回 null */
export function objectBounds(doc, item) {
  if (!item || !item.id) return null;
  const f = findObject(doc, item.layer || item.kind, item.id);
  const obj = f && f.obj && f.owner ? f.obj : f;
  if (!obj) return null;
  let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
  for (const arr of collectPolys(item.layer || item.kind, obj)) {
    for (const p of arr) {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    }
  }
  if (x0 > x1) return null;
  return { x0, y0, x1, y1 };
}

/** 多选包围框：{ x0, y0, x1, y1, cx, cy, w, h } | null */
export function selectionBounds(doc, items) {
  if (!Array.isArray(items) || !items.length) return null;
  let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
  let n = 0;
  for (const it of items) {
    const b = objectBounds(doc, it);
    if (!b) continue;
    n++;
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
  }
  if (!n) return null;
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

function mapHandles(obj, fn) {
  if (!Array.isArray(obj.handles) || !Array.isArray(obj.pts)) return;
  for (let i = 0; i < obj.handles.length && i < obj.pts.length; i++) {
    const h = obj.handles[i];
    if (!h) continue;
    const p = obj.pts[i];
    for (const k of ['i', 'o']) {
      const dx = h[k + 'x'], dy = h[k + 'y'];
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
      if (!dx && !dy) continue;
      const a = fn(p[0], p[1]);
      const b = fn(p[0] + dx, p[1] + dy);
      h[k + 'x'] = r2(b[0] - a[0]);
      h[k + 'y'] = r2(b[1] - a[1]);
    }
  }
}

/**
 * 把对象全部几何按 fn(x,y)→[x,y]（仿射）变换。返回 true=改到了。
 * opts: { includeParcels=true（街区连同宗地）, angleDelta（旋转角，给 ang 字段用） }
 */
export function mapObjectGeometry(doc, kind, id, fn, opts = {}) {
  const f = findObject(doc, kind, id);
  const obj = f && f.obj && f.owner ? f.obj : f;
  if (!obj) return false;
  const L = doc.layers || {};
  if (kind === 'road' || kind === 'river') { eachPoint(obj.pts, fn); mapHandles(obj, fn); return true; }
  if (kind === 'house' || kind === 'parcel') { eachPoint(obj.poly, fn); eachPoint(obj.ring, fn); return true; }
  if (kind === 'label' || kind === 'poi' || kind === 'gate') {
    const q = fn(obj.x, obj.y);
    obj.x = r2(q[0]); obj.y = r2(q[1]);
    return true;
  }
  if (kind === 'block' || kind === 'green') {
    eachPoint(obj.poly, fn);
    if (Array.isArray(obj.center)) { const q = fn(obj.center[0], obj.center[1]); obj.center[0] = r2(q[0]); obj.center[1] = r2(q[1]); }
    eachPoint(obj.yardPoly, fn);
    eachPoint(obj.trees, fn);
    if (Array.isArray(obj.well)) { const q = fn(obj.well[0], obj.well[1]); obj.well[0] = r2(q[0]); obj.well[1] = r2(q[1]); }
    if (obj.estatePlan) {
      eachPoint(obj.estatePlan.yard, fn);
      for (const r of obj.estatePlan.roofs || []) eachPoint(r, fn);
      eachPoint(obj.estatePlan.trees, fn);
    }
    if (opts.includeParcels !== false) {
      for (const p of L.parcels || []) if (p && p.blockId === obj.id) eachPoint(p.poly, fn);
    }
    return true;
  }
  if (kind === 'landmark') {
    eachPoint(obj.poly, fn);
    const q = fn(obj.x, obj.y);
    obj.x = r2(q[0]); obj.y = r2(q[1]);
    if (Number.isFinite(obj.cx) && Number.isFinite(obj.cy)) { const c = fn(obj.cx, obj.cy); obj.cx = r2(c[0]); obj.cy = r2(c[1]); }
    if (Number.isFinite(obj.ang) && Number.isFinite(opts.angleDelta)) obj.ang = r2(obj.ang + opts.angleDelta);
    return true;
  }
  if (kind === 'wall') {
    eachPoint(obj.loop, fn);
    for (const g of obj.gates || []) { if (Number.isFinite(g.x)) { const q = fn(g.x, g.y); g.x = r2(q[0]); g.y = r2(q[1]); } }
    for (const t of obj.towers || []) { if (Number.isFinite(t.x)) { const q = fn(t.x, t.y); t.x = r2(q[0]); t.y = r2(q[1]); } }
    for (const wg of obj.waterGates || []) {
      for (const [kx, ky] of [['ax', 'ay'], ['bx', 'by'], ['mx', 'my']]) {
        if (Number.isFinite(wg[kx]) && Number.isFinite(wg[ky])) { const q = fn(wg[kx], wg[ky]); wg[kx] = r2(q[0]); wg[ky] = r2(q[1]); }
      }
    }
    for (const run of obj.moat || []) eachPoint(run, fn);
    for (const bc of obj.barbicans || []) {
      eachPoint(bc.loop, fn);
      if (Array.isArray(bc.center)) { const q = fn(bc.center[0], bc.center[1]); bc.center[0] = r2(q[0]); bc.center[1] = r2(q[1]); }
      if (bc.gate && Number.isFinite(bc.gate.x)) { const q = fn(bc.gate.x, bc.gate.y); bc.gate.x = r2(q[0]); bc.gate.y = r2(q[1]); }
    }
    return true;
  }
  if (kind === 'lake') {
    const q = fn(obj.cx, obj.cy);
    obj.cx = r2(q[0]); obj.cy = r2(q[1]);
    eachPoint(obj.poly, fn); eachPoint(obj.ring, fn); eachPoint(obj.belt, fn);
    return true;
  }
  if (kind === 'bridge') {
    eachPoint(obj.pts, fn);
    if (Array.isArray(obj.a)) { const q = fn(obj.a[0], obj.a[1]); obj.a = [r2(q[0]), r2(q[1])]; }
    if (Array.isArray(obj.b)) { const q = fn(obj.b[0], obj.b[1]); obj.b = [r2(q[0]), r2(q[1])]; }
    return true;
  }
  return false;
}

/** 对选区整体做仿射变换（fn 是仿射：平移/旋转/缩放/镜像都行） */
export function transformObjectsInPlace(doc, items, fn, opts = {}) {
  let n = 0;
  for (const it of items || []) {
    if (it && mapObjectGeometry(doc, it.layer || it.kind, it.id, fn, opts)) n++;
  }
  return n;
}

export function translateSelectionInPlace(doc, items, dx, dy) {
  return transformObjectsInPlace(doc, items, (x, y) => [x + dx, y + dy]);
}

/** 中心点两种写法都收：{cx,cy} 或 [cx,cy]（调用方有按数组传的） */
function centerOf(center, doc, items) {
  if (Array.isArray(center) && Number.isFinite(center[0]) && Number.isFinite(center[1])) return { cx: center[0], cy: center[1] };
  if (center && Number.isFinite(center.cx) && Number.isFinite(center.cy)) return center;
  return selectionBounds(doc, items) || { cx: 0, cy: 0 };
}

export function rotateSelectionInPlace(doc, items, angle, center) {
  const c = centerOf(center, doc, items);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  return transformObjectsInPlace(doc, items, (x, y) => {
    const dx = x - c.cx, dy = y - c.cy;
    return [c.cx + dx * ca - dy * sa, c.cy + dx * sa + dy * ca];
  }, { angleDelta: angle });
}

export function scaleSelectionInPlace(doc, items, sx, sy, center) {
  const c = centerOf(center, doc, items);
  return transformObjectsInPlace(doc, items, (x, y) => [c.cx + (x - c.cx) * sx, c.cy + (y - c.cy) * sy]);
}

/** 镜像：axis='x' 关于过中心竖线左右翻（x→2cx−x）；axis='y' 关于过中心横线上下翻（y→2cy−y） */
export function reflectSelectionInPlace(doc, items, axis, center) {
  const c = centerOf(center, doc, items);
  return transformObjectsInPlace(doc, items, axis === 'y'
    ? (x, y) => [x, 2 * c.cy - y]
    : (x, y) => [2 * c.cx - x, y]);
}
