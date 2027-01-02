/**
 * citySnap.js —— 城市编辑器吸附（纯函数 / 无 DOM）
 *
 * 口径（筹划 q10 B / QGIS #22）：
 *   - 对象吸附（顶点 / 线段 / 交点）默认开；Alt 暂关（调用方传 enabled:false）；
 *   - 角度参考线（45°）与网格默认关（底栏可开）；
 *   - 吸附目标：道路 / 河流 / 城墙环 / 水岸（湖）/ 街区边 / 地标外框 / 桥 —— 不含宗地（太多）。
 *
 * 用法：
 *   const idx = buildSnapIndex(collectSnapTargets(doc, { hidden }));
 *   const r = snapPoint(idx, p, tol, { angle: true, angleAnchor: [ax, ay], grid: false, gridStep: 5 });
 *   const m = snapMoveDelta(idx, movedVerts, dx, dy, tol);
 */

const CELL = 16;

function key(gx, gy) { return gx * 100003 + gy; }

/** 收集吸附目标（顶点 + 线段） */
export function collectSnapTargets(doc, opts = {}) {
  const hidden = new Set(opts.hidden || []);
  const L = (doc && doc.layers) || {};
  const verts = [];
  const segs = [];
  const addLine = (pts, closed, layer, id) => {
    if (!Array.isArray(pts) || pts.length < 2) return;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      verts.push({ x: p[0], y: p[1], layer, id });
      const q = pts[closed ? (i + 1) % n : i + 1];
      if (!q || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) continue;
      if (closed && i === n - 1 && n < 3) continue;
      segs.push({ ax: p[0], ay: p[1], bx: q[0], by: q[1], layer, id });
    }
  };
  if (!hidden.has('roads')) for (const r of L.roads || []) if (r) addLine(r.pts, false, 'roads', r.id);
  if (!hidden.has('water')) {
    for (const rv of (L.water && L.water.rivers) || []) if (rv) addLine(rv.pts, false, 'water', rv.id);
    for (const lk of (L.water && L.water.lakes) || []) if (lk) addLine(lk.poly, true, 'water', lk.id);
  }
  if (!hidden.has('walls')) for (const w of L.walls || []) if (w) addLine(w.loop, true, 'walls', w.id);
  if (!hidden.has('blocks')) for (const b of L.blocks || []) if (b) addLine(b.poly, true, 'blocks', b.id);
  if (!hidden.has('landmarks')) for (const m of L.landmarks || []) if (m) addLine(m.poly, true, 'landmarks', m.id);
  if (!hidden.has('bridges')) {
    for (const b of L.bridges || []) {
      if (!b) continue;
      if (Array.isArray(b.pts)) addLine(b.pts, false, 'bridges', b.id);
      else if (Array.isArray(b.a) && Array.isArray(b.b)) addLine([b.a, b.b], false, 'bridges', b.id);
    }
  }
  return { verts, segs };
}

/** 给目标建网格索引（拖动开始时建一次，之后每帧 O(1) 查询） */
export function buildSnapIndex(targets) {
  const grid = new Map();
  const verts = (targets && targets.verts) || [];
  const segs = (targets && targets.segs) || [];
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    const k = key(Math.floor(v.x / CELL), Math.floor(v.y / CELL));
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push(i);
  }
  const segGrid = new Map();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const x0 = Math.floor(Math.min(s.ax, s.bx) / CELL), x1 = Math.floor(Math.max(s.ax, s.bx) / CELL);
    const y0 = Math.floor(Math.min(s.ay, s.by) / CELL), y1 = Math.floor(Math.max(s.ay, s.by) / CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const k = key(gx, gy);
      let arr = segGrid.get(k);
      if (!arr) segGrid.set(k, (arr = []));
      arr.push(i);
    }
  }
  return { verts, segs, grid, segGrid };
}

function nearVerts(idx, x, y, r, out) {
  const gx0 = Math.floor((x - r) / CELL), gx1 = Math.floor((x + r) / CELL);
  const gy0 = Math.floor((y - r) / CELL), gy1 = Math.floor((y + r) / CELL);
  for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
    const arr = idx.grid.get(key(gx, gy));
    if (!arr) continue;
    for (let k = 0; k < arr.length; k++) if (!out.includes(arr[k])) out.push(arr[k]);
  }
  return out;
}

function nearSegs(idx, x, y, r, out) {
  const gx0 = Math.floor((x - r) / CELL), gx1 = Math.floor((x + r) / CELL);
  const gy0 = Math.floor((y - r) / CELL), gy1 = Math.floor((y + r) / CELL);
  for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
    const arr = idx.segGrid.get(key(gx, gy));
    if (!arr) continue;
    for (let k = 0; k < arr.length; k++) if (!out.includes(arr[k])) out.push(arr[k]);
  }
  return out;
}

function segProjection(s, x, y) {
  const dx = s.bx - s.ax, dy = s.by - s.ay;
  const L2 = dx * dx + dy * dy || 1e-9;
  let t = ((x - s.ax) * dx + (y - s.ay) * dy) / L2;
  t = Math.max(0, Math.min(1, t));
  const px = s.ax + dx * t, py = s.ay + dy * t;
  return { px, py, t, d: Math.hypot(x - px, y - py) };
}

function segIntersection(a, b) {
  const rx = a.bx - a.ax, ry = a.by - a.ay;
  const sx = b.bx - b.ax, sy = b.by - b.ay;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = b.ax - a.ax, qy = b.ay - a.ay;
  const u = (qx * sy - qy * sx) / den;
  const v = (qx * ry - qy * rx) / den;
  if (u < -1e-6 || u > 1 + 1e-6 || v < -1e-6 || v > 1 + 1e-6) return null;
  return { x: a.ax + rx * u, y: a.ay + ry * u };
}

/**
 * 点吸附。
 * opts: { vertex=true, segment=true, intersection=true, angle=false, angleAnchor=null, angleStep=Math.PI/4,
 *         grid=false, gridStep=5, enabled=true, excludeId=null }
 * @returns {{x:number,y:number,hit:null|{type:string,x:number,y:number,layer?:string,id?:string},guide:null|{type:string,ang?:number}}}
 */
export function snapPoint(idx, p, tol, opts = {}) {
  const out = { x: p[0], y: p[1], hit: null, guide: null };
  if (!idx || opts.enabled === false || !(tol > 0)) return out;
  const [x, y] = p;
  const vids = nearVerts(idx, x, y, tol, []);
  let best = null, bd = tol;
  if (opts.vertex !== false) {
    for (const vi of vids) {
      const v = idx.verts[vi];
      if (opts.excludeId && v.id === opts.excludeId) continue;
      const d = Math.hypot(v.x - x, v.y - y);
      if (d <= bd) { bd = d; best = { type: 'vertex', x: v.x, y: v.y, layer: v.layer, id: v.id, d }; }
    }
  }
  if (best) { out.x = best.x; out.y = best.y; out.hit = best; return out; }
  const sids = nearSegs(idx, x, y, tol + 1, []);
  if (opts.intersection !== false && sids.length >= 2) {
    let bi = null, bid = tol;
    const lim = Math.min(sids.length, 24);
    for (let i = 0; i < lim; i++) {
      const a = idx.segs[sids[i]];
      if (opts.excludeId && a.id === opts.excludeId) continue;
      for (let j = i + 1; j < lim; j++) {
        const b = idx.segs[sids[j]];
        if (opts.excludeId && b.id === opts.excludeId) continue;
        if (a.id === b.id) continue;
        const q = segIntersection(a, b);
        if (!q) continue;
        const d = Math.hypot(q.x - x, q.y - y);
        if (d <= bid) { bid = d; bi = { type: 'intersection', x: q.x, y: q.y, layer: a.layer, id: a.id, d }; }
      }
    }
    if (bi) { out.x = bi.x; out.y = bi.y; out.hit = bi; return out; }
  }
  if (opts.segment !== false) {
    let bs = null, bsd = tol;
    for (const si of sids) {
      const s = idx.segs[si];
      if (opts.excludeId && s.id === opts.excludeId) continue;
      const q = segProjection(s, x, y);
      if (q.d <= bsd) { bsd = q.d; bs = { type: 'segment', x: q.px, y: q.py, layer: s.layer, id: s.id, d: q.d }; }
    }
    if (bs) { out.x = bs.x; out.y = bs.y; out.hit = bs; return out; }
  }
  // 角度参考线（45° 等分；从锚点出发的射线）
  if (opts.angle && Array.isArray(opts.angleAnchor)) {
    const ax = opts.angleAnchor[0], ay = opts.angleAnchor[1];
    const dx = x - ax, dy = y - ay;
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      const step = Number(opts.angleStep) > 0 ? Number(opts.angleStep) : Math.PI / 4;
      const ang = Math.atan2(dy, dx);
      const snapped = Math.round(ang / step) * step;
      let diff = Math.abs(ang - snapped);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff <= (Number(opts.angleTol) || 0.09)) {
        out.x = ax + Math.cos(snapped) * len;
        out.y = ay + Math.sin(snapped) * len;
        out.guide = { type: 'angle', ang: snapped };
        return out;
      }
    }
  }
  if (opts.grid) {
    const g = Number(opts.gridStep) > 0 ? Number(opts.gridStep) : 5;
    out.x = Math.round(x / g) * g;
    out.y = Math.round(y / g) * g;
    out.guide = { type: 'grid' };
  }
  return out;
}

/**
 * 拖动吸附：把被拖对象的一组顶点（原始坐标）按当前位移 dx,dy 试吸附到目标顶点/线段。
 * @returns {{dx:number, dy:number, hit:null|{type:string,x:number,y:number}}}
 */
export function snapMoveDelta(idx, verts, dx, dy, tol, opts = {}) {
  const out = { dx, dy, hit: null };
  if (!idx || opts.enabled === false || !(tol > 0) || !Array.isArray(verts) || !verts.length) return out;
  let best = null, bd = tol;
  // 顶点→顶点
  for (const v of verts) {
    const x = v[0] + dx, y = v[1] + dy;
    const vids = nearVerts(idx, x, y, tol, []);
    for (const vi of vids) {
      const t = idx.verts[vi];
      const d = Math.hypot(t.x - x, t.y - y);
      if (d <= bd) {
        bd = d;
        best = { dx: dx + (t.x - x), dy: dy + (t.y - y), hit: { type: 'vertex', x: t.x, y: t.y, layer: t.layer, id: t.id } };
      }
    }
  }
  if (best) return best;
  // 顶点→线段
  if (opts.segment !== false) {
    for (const v of verts) {
      const x = v[0] + dx, y = v[1] + dy;
      const sids = nearSegs(idx, x, y, tol, []);
      for (const si of sids) {
        const s = idx.segs[si];
        const q = segProjection(s, x, y);
        if (q.d <= bd) {
          bd = q.d;
          best = { dx: dx + (q.px - x), dy: dy + (q.py - y), hit: { type: 'segment', x: q.px, y: q.py, layer: s.layer, id: s.id } };
        }
      }
    }
  }
  return best || out;
}
