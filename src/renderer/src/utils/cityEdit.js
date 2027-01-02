/**
 * cityEdit.js —— cityDoc 原生编辑操作（纯函数 / 不碰 Vue/store）
 *
 * 覆盖（终态全图层；首段路/房/标注/POI 四层 + 墙门/河湖/绿地/地标抽样）：
 *   kind: 'road' | 'house'(parcel) | 'label' | 'poi' | 'block' | 'landmark' | 'wall' | 'gate' | 'river' | 'lake' | 'bridge'
 *
 * 约定：
 *   - 手建对象 id 前缀 `u-`，带 `custom:true`（UI 侧新建时自动锁定，重生成不丢）；
 *   - 增/删/改属性返回新文档（克隆），拖拽热路径用 `translateObjectInPlace` 原地改（组件负责 undo 快照）；
 *   - 坐标一律文档米制（中心原点、y 向上）。
 */
import { emptyCityDoc } from './cityDoc.js';
import { polyBBox, polyCentroid, pointInPoly, segmentsIntersect } from './cityLock.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

const GRADES = ['arterial', 'main', 'lane', 'river', 'outer', 'highway'];
const COVERS = ['built', 'park', 'orchard', 'green'];
const OBJ_ERAS = ['ancient', 'modern'];
const eraProp = (v) => (OBJ_ERAS.includes(v) ? { era: v } : {});

export const EDIT_LAYERS = [
  { key: 'roads', label: '道路', kinds: ['road'] },
  { key: 'parcels', label: '房屋', kinds: ['house'] },
  { key: 'labels', label: '标注', kinds: ['label'] },
  { key: 'pois', label: 'POI 地点', kinds: ['poi'] },
  { key: 'blocks', label: '街区/绿地', kinds: ['block'] },
  { key: 'landmarks', label: '地标', kinds: ['landmark'] },
  { key: 'walls', label: '城墙与门', kinds: ['wall', 'gate'] },
  { key: 'water', label: '河湖桥', kinds: ['river', 'lake', 'bridge'] },
];

export function layerKeyOf(kind) {
  switch (kind) {
    case 'road': return 'roads';
    case 'house': case 'parcel': return 'parcels';
    case 'label': return 'labels';
    case 'poi': return 'pois';
    case 'block': case 'green': return 'blocks';
    case 'landmark': return 'landmarks';
    case 'wall': case 'gate': return 'walls';
    case 'river': case 'lake': return 'water';
    case 'bridge': return 'bridges';
    default: return kind;
  }
}

function allIds(doc) {
  const set = new Set();
  const L = (doc && doc.layers) || {};
  for (const k of ['roads', 'blocks', 'parcels', 'landmarks', 'pois', 'walls', 'labels', 'districts', 'bridges']) {
    for (const it of L[k] || []) if (it && it.id) set.add(it.id);
  }
  for (const w of L.walls || []) for (const g of w.gates || []) if (g && g.gid) set.add(g.gid);
  for (const r of (L.water && L.water.rivers) || []) if (r && r.id) set.add(r.id);
  for (const lk of (L.water && L.water.lakes) || []) if (lk && lk.id) set.add(lk.id);
  return set;
}

function nextId(doc, prefix) {
  const used = allIds(doc);
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n += 1;
  return `${prefix}-${n}`;
}

/** 给外部模块（几何操作 / 粘贴）用的下一个 `u-` id */
export function nextObjectId(doc, prefix) {
  return nextId(doc, prefix);
}

/** 对象级时代：'ancient' 古 | 'modern' 现；缺省跟随整城（params.era==='modern' → 现，其余 → 古） */
export function eraOfObject(doc, obj) {
  const e = obj && obj.era;
  if (e === 'modern' || e === 'ancient') return e;
  return doc && doc.params && doc.params.era === 'modern' ? 'modern' : 'ancient';
}

/** 整城默认对象时代 */
export function docObjectEra(doc) {
  return doc && doc.params && doc.params.era === 'modern' ? 'modern' : 'ancient';
}

/** 点/线/面与矩形框（x0,y0,x1,y1）相交判定（框选：相交即选） */
function segHitsBox(a, b, x0, y0, x1, y1) {
  const ax = a[0], ay = a[1], bx = b[0], by = b[1];
  if ((ax >= x0 && ax <= x1 && ay >= y0 && ay <= y1) || (bx >= x0 && bx <= x1 && by >= y0 && by <= y1)) return true;
  const cross = (cx, cy, dx, dy) => (cx - ax) * (dy - ay) - (cy - ay) * (dx - ax);
  const d1 = cross(bx, by, x0, y0), d2 = cross(bx, by, x1, y0), d3 = cross(bx, by, x1, y1), d4 = cross(bx, by, x0, y1);
  const e1 = cross(x0, y0, x1, y0), e2 = cross(x1, y0, x1, y1), e3 = cross(x1, y1, x0, y1), e4 = cross(x0, y1, x0, y0);
  const s1 = Math.min(d1, d2, d3, d4), s2 = Math.max(d1, d2, d3, d4);
  const s3 = Math.min(e1, e2, e3, e4), s4 = Math.max(e1, e2, e3, e4);
  return s1 <= 0 && s2 >= 0 && s3 <= 0 && s4 >= 0;
}
function lineHitsBox(pts, closed, x0, y0, x1, y1) {
  if (!Array.isArray(pts) || pts.length < 2) return false;
  const n = pts.length;
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    if (Array.isArray(a) && Array.isArray(b) && segHitsBox(a, b, x0, y0, x1, y1)) return true;
  }
  return false;
}
function polyHitsBox(poly, x0, y0, x1, y1) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  if (lineHitsBox(poly, true, x0, y0, x1, y1)) return true;
  // 框完全落在多边形内
  return pointInPoly(poly, x0, y0) || pointInPoly(poly, (x0 + x1) / 2, (y0 + y1) / 2);
}

/**
 * 框选：返回与矩形框相交的可见层对象 [{ layer, id, kind }]（与点选同一套 visible 过滤）。
 * opts.hidden: 隐藏层 key 数组（pois/labels/parcels/roads/blocks/walls/water/landmarks/bridges）。
 */
export function pickInBox(doc, box, opts = {}) {
  if (!doc || !doc.layers || !box) return [];
  const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1);
  const y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
  const hidden = new Set(opts.hidden || []);
  const L = doc.layers;
  const out = [];
  const inBox = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  if (!hidden.has('pois')) for (const p of L.pois || []) if (p && inBox(p.x, p.y)) out.push({ layer: 'poi', id: p.id, kind: 'poi' });
  if (!hidden.has('labels')) for (const l of L.labels || []) if (l && inBox(l.x, l.y)) out.push({ layer: 'label', id: l.id, kind: 'label' });
  if (!hidden.has('walls')) for (const w of L.walls || []) for (const g of w.gates || []) if (g && inBox(g.x, g.y)) out.push({ layer: 'gate', id: g.gid || `${w.id}:gate`, kind: 'gate' });
  if (!hidden.has('parcels')) for (const p of L.parcels || []) if (p && polyHitsBox(p.poly, x0, y0, x1, y1)) out.push({ layer: 'house', id: p.id, kind: 'house' });
  if (!hidden.has('landmarks')) for (const m of L.landmarks || []) if (m && (polyHitsBox(m.poly, x0, y0, x1, y1) || inBox(m.x, m.y))) out.push({ layer: 'landmark', id: m.id, kind: 'landmark' });
  if (!hidden.has('walls')) for (const w of L.walls || []) if (w && lineHitsBox(w.loop, true, x0, y0, x1, y1)) out.push({ layer: 'wall', id: w.id, kind: 'wall' });
  if (!hidden.has('roads')) for (const r of L.roads || []) if (r && lineHitsBox(r.pts, false, x0, y0, x1, y1)) out.push({ layer: 'road', id: r.id, kind: 'road' });
  if (!hidden.has('water')) {
    const W = L.water || {};
    for (const rv of W.rivers || []) if (rv && lineHitsBox(rv.pts, false, x0, y0, x1, y1)) out.push({ layer: 'river', id: rv.id, kind: 'river' });
    for (const lk of W.lakes || []) if (lk && polyHitsBox(lk.poly, x0, y0, x1, y1)) out.push({ layer: 'lake', id: lk.id, kind: 'lake' });
    if (!hidden.has('bridges')) for (const b of L.bridges || []) {
      if (!b) continue;
      const pts = Array.isArray(b.pts) ? b.pts : (Array.isArray(b.a) && Array.isArray(b.b) ? [b.a, b.b] : null);
      if (pts && lineHitsBox(pts, false, x0, y0, x1, y1)) out.push({ layer: 'bridge', id: b.id, kind: 'bridge' });
    }
  }
  if (!hidden.has('blocks')) for (const b of L.blocks || []) if (b && polyHitsBox(b.poly, x0, y0, x1, y1)) out.push({ layer: 'block', id: b.id, kind: 'block' });
  return out;
}

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy || 1;
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}
function distToPolyline(pts, x, y) {
  let best = 1e9;
  for (let i = 0; i + 1 < (pts || []).length; i++) {
    const d = segDist([x, y], pts[i], pts[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

/** 找对象（按 kind + id）；kind='gate' 搜 wall.gates[].gid */
export function findObject(doc, kind, id) {
  if (!doc || !doc.layers) return null;
  const L = doc.layers;
  if (kind === 'gate') {
    for (const w of L.walls || []) {
      const g = (w.gates || []).find((q) => q && q.gid === id);
      if (g) return { obj: g, owner: w };
    }
    return null;
  }
  const arr = kind === 'road' ? L.roads
    : (kind === 'house' || kind === 'parcel') ? L.parcels
      : kind === 'label' ? L.labels
        : kind === 'poi' ? L.pois
          : (kind === 'block' || kind === 'green') ? L.blocks
            : kind === 'landmark' ? L.landmarks
              : kind === 'wall' ? L.walls
                : kind === 'bridge' ? L.bridges
                  : kind === 'river' ? ((L.water && L.water.rivers) || [])
                    : kind === 'lake' ? ((L.water && L.water.lakes) || [])
                      : null;
  if (!Array.isArray(arr)) return null;
  return arr.find((it) => it && it.id === id) || null;
}

/** 命中测试：返回最上面的可编辑对象（{kind,id,x,y,obj}）或 null。tol 为文档米制容差。 */
export function hitTestCity(doc, x, y, tol = 4, opts = {}) {
  if (!doc || !doc.layers) return null;
  const L = doc.layers;
  const hidden = new Set(opts.hidden || []);
  const inFrame = (px, py, pad = tol * 3) => Math.abs(px - x) <= pad && Math.abs(py - y) <= pad;
  // 1) POI / 标注：点半径（屏幕尺度容差放大一点）
  if (!hidden.has('pois')) {
    for (let i = (L.pois || []).length - 1; i >= 0; i--) {
      const p = L.pois[i];
      if (p && Math.hypot(p.x - x, p.y - y) <= tol * 1.9) return { kind: 'poi', id: p.id, x: p.x, y: p.y, obj: p };
    }
  }
  if (!hidden.has('labels')) {
    for (let i = (L.labels || []).length - 1; i >= 0; i--) {
      const l = L.labels[i];
      if (l && Math.hypot(l.x - x, l.y - y) <= tol * 1.7) return { kind: 'label', id: l.id, x: l.x, y: l.y, obj: l };
    }
  }
  // 2) 房屋（parcel poly）
  if (!hidden.has('parcels')) {
    for (let i = (L.parcels || []).length - 1; i >= 0; i--) {
      const p = L.parcels[i];
      if (p && Array.isArray(p.poly) && pointInPoly(p.poly, x, y)) return { kind: 'house', id: p.id, x, y, obj: p };
    }
  }
  // 3) 城门
  if (!hidden.has('walls')) {
    for (const w of L.walls || []) {
      for (const g of w.gates || []) {
        if (g && Math.hypot(g.x - x, g.y - y) <= tol * 2.2) return { kind: 'gate', id: g.gid || `${w.id}:gate`, x: g.x, y: g.y, obj: g };
      }
    }
  }
  // 4) 地标（poly 或落点）
  if (!hidden.has('landmarks')) {
    for (let i = (L.landmarks || []).length - 1; i >= 0; i--) {
      const m = L.landmarks[i];
      if (!m) continue;
      if (Array.isArray(m.poly) && m.poly.length >= 3 && pointInPoly(m.poly, x, y)) return { kind: 'landmark', id: m.id, x: m.x, y: m.y, obj: m };
      if (Math.hypot(m.x - x, m.y - y) <= tol * 2.4) return { kind: 'landmark', id: m.id, x: m.x, y: m.y, obj: m };
    }
  }
  // 5) 城墙（loop 距离）
  if (!hidden.has('walls')) {
    for (const w of L.walls || []) {
      if (w && Array.isArray(w.loop) && w.loop.length > 2) {
        const closed = w.loop.concat([w.loop[0]]);
        if (distToPolyline(closed, x, y) <= Math.max(tol, (w.thick || 0) / 2 + tol * 0.5)) {
          return { kind: 'wall', id: w.id, x, y, obj: w };
        }
      }
    }
  }
  // 6) 道路 / 河 / 桥（线）
  if (!hidden.has('roads')) {
    for (let i = (L.roads || []).length - 1; i >= 0; i--) {
      const r = L.roads[i];
      if (r && Array.isArray(r.pts) && distToPolyline(r.pts, x, y) <= tol * 0.9) return { kind: 'road', id: r.id, x, y, obj: r };
    }
  }
  if (!hidden.has('water')) {
    const W = L.water || {};
    for (const rv of W.rivers || []) {
      if (rv && Array.isArray(rv.pts) && distToPolyline(rv.pts, x, y) <= Math.max(tol, (rv.w || 10) / 2)) return { kind: 'river', id: rv.id, x, y, obj: rv };
    }
    for (const lk of W.lakes || []) {
      if (lk && Array.isArray(lk.poly) && pointInPoly(lk.poly, x, y)) return { kind: 'lake', id: lk.id, x, y, obj: lk };
    }
    for (let i = (L.bridges || []).length - 1; i >= 0; i--) {
      const b = L.bridges[i];
      if (!b) continue;
      if (Array.isArray(b.pts) && distToPolyline(b.pts, x, y) <= tol) return { kind: 'bridge', id: b.id, x, y, obj: b };
      if (Array.isArray(b.a) && Array.isArray(b.b) && distToPolyline([b.a, b.b], x, y) <= tol) return { kind: 'bridge', id: b.id, x, y, obj: b };
    }
  }
  // 7) 街区（绿地等）
  if (!hidden.has('blocks')) {
    for (let i = (L.blocks || []).length - 1; i >= 0; i--) {
      const b = L.blocks[i];
      if (b && Array.isArray(b.poly) && pointInPoly(b.poly, x, y)) return { kind: 'block', id: b.id, x, y, obj: b };
    }
  }
  return null;
}

// ── 添加 ──────────────────────────────────────────────────────────────────
function withDoc(doc, fn) {
  const next = clone(doc);
  next.layers = next.layers || {};
  fn(next);
  return next;
}

export function addRoad(doc, pts, grade = 'main', extra = {}) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const g = GRADES.includes(grade) ? grade : 'main';
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-road');
    const ex = { ...extra };
    if (ex.era !== undefined && !OBJ_ERAS.includes(ex.era)) delete ex.era;
    const road = { id, grade: g, pts: pts.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]), custom: true, ...ex };
    if (d.params && d.params.era === 'modern') road.w = ({ arterial: 16, main: 10, lane: 5.5, river: 4.5, outer: 6, highway: 20 }[g] || 10);
    d.layers.roads = Array.isArray(d.layers.roads) ? d.layers.roads : [];
    d.layers.roads.push(road);
  });
  const added = next.layers.roads[next.layers.roads.length - 1];
  return { doc: next, kind: 'road', id: added.id, obj: added };
}

export function addHouse(doc, poly, props = {}) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  const modern = doc && doc.params && doc.params.era === 'modern';
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-house');
    const polyR = poly.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]);
    const c = polyCentroid(polyR);
    let blockId = props.blockId || '';
    if (!blockId) {
      for (const b of d.layers.blocks || []) {
        if (b && Array.isArray(b.poly) && pointInPoly(b.poly, c[0], c[1])) { blockId = b.id; break; }
      }
    }
    const parcel = {
      id, blockId, poly: polyR, tone: num(props.tone, 0), custom: true,
      ...(modern || props.flat ? { flat: true, floors: Math.max(1, Math.round(num(props.floors, modern ? 4 : 1))) } : {}),
      ...(modern || props.style ? { style: props.style || 'auto' } : {}),
      ...eraProp(props.era),
      ...(props.name ? { name: String(props.name) } : {}),
      ...(props.description ? { description: String(props.description) } : {}),
    };
    d.layers.parcels = Array.isArray(d.layers.parcels) ? d.layers.parcels : [];
    d.layers.parcels.push(parcel);
    out = parcel;
  });
  return { doc: next, kind: 'house', id: out.id, obj: out };
}

export function addLabel(doc, x, y, text, kind = 'custom', extra = {}) {
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-label');
    const label = {
      id, text: String(text || '新标注'), kind: kind || 'custom', presetKey: extra.presetKey || 'town',
      x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, custom: true, ...extra,
    };
    if (label.era !== undefined && !OBJ_ERAS.includes(label.era)) delete label.era;
    d.layers.labels = Array.isArray(d.layers.labels) ? d.layers.labels : [];
    d.layers.labels.push(label);
    out = label;
  });
  return { doc: next, kind: 'label', id: out.id, obj: out };
}

export function addPoi(doc, x, y, props = {}) {
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-poi');
    const p = {
      id, kind: props.kind || 'shop', name: String(props.name || '新地点'),
      icon: props.icon || 'map-pin', color: props.color || '#c9704a',
      x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, custom: true,
      ...eraProp(props.era),
      ...(props.description ? { description: String(props.description) } : {}),
    };
    if (!props.blockId) {
      for (const b of d.layers.blocks || []) {
        if (b && Array.isArray(b.poly) && pointInPoly(b.poly, x, y)) { p.blockId = b.id; break; }
      }
    } else p.blockId = props.blockId;
    d.layers.pois = Array.isArray(d.layers.pois) ? d.layers.pois : [];
    d.layers.pois.push(p);
    out = p;
  });
  return { doc: next, kind: 'poi', id: out.id, obj: out };
}

export function addLandmark(doc, x, y, props = {}) {
  const modern = doc && doc.params && doc.params.era === 'modern';
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-lm');
    const m = {
      id, kind: props.kind || 'other', name: String(props.name || '新地标'),
      icon: props.icon || 'building', x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
      custom: true, ...(modern ? { modern: true } : {}),
      ...eraProp(props.era),
      ...(props.description ? { description: String(props.description) } : {}),
    };
    d.layers.landmarks = Array.isArray(d.layers.landmarks) ? d.layers.landmarks : [];
    d.layers.landmarks.push(m);
    out = m;
  });
  return { doc: next, kind: 'landmark', id: out.id, obj: out };
}

/** 在离 (x,y) 最近的城墙段上开门（找不到城墙返回 null） */
export function addGate(doc, x, y) {
  const walls = (doc && doc.layers && doc.layers.walls) || [];
  const wall = walls.find((w) => w && Array.isArray(w.loop) && w.loop.length > 2);
  if (!wall) return null;
  // 找最近点
  let best = null, bd = 1e18;
  const loop = wall.loop, n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
    const px = a[0] + dx * t, py = a[1] + dy * t;
    const d = Math.hypot(px - x, py - y);
    if (d < bd) { bd = d; best = { px, py, dx, dy, a, b }; }
  }
  if (!best) return null;
  let out = null;
  const next = withDoc(doc, (d) => {
    const w = (d.layers.walls || []).find((q) => q && q.id === wall.id);
    if (!w) return;
    const id = nextId(d, 'u-gate');
    const tx = best.dx, ty = best.dy, L = Math.hypot(tx, ty) || 1;
    // 法线朝外（loop 为逆时针时外法线 = (ty,-tx)；这里只要方向一致即可）
    const cx = polyCentroid(w.loop);
    let nx = ty / L, ny = -tx / L;
    if ((best.px - cx[0]) * nx + (best.py - cx[1]) * ny < 0) { nx = -nx; ny = -ny; }
    const g = {
      gid: id, x: Math.round(best.px * 100) / 100, y: Math.round(best.py * 100) / 100,
      ang: Math.atan2(ty, tx), nx, ny, bridge: w.moatKind === 'water', pav: null, custom: true,
    };
    w.gates = Array.isArray(w.gates) ? w.gates : [];
    w.gates.push(g);
    out = g;
  });
  return out ? { doc: next, kind: 'gate', id: out.gid, obj: out } : null;
}

export function addRiver(doc, pts, width = 10, extra = {}) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const w = Math.max(2, num(width, 10));
  let out = null;
  const next = withDoc(doc, (d) => {
    d.layers.water = d.layers.water || { rivers: [], lakes: [], tributaries: [] };
    d.layers.water.rivers = Array.isArray(d.layers.water.rivers) ? d.layers.water.rivers : [];
    const id = nextId(d, 'u-river');
    out = {
      id, pts: pts.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]),
      ws: pts.map(() => w), w, custom: true, ...eraProp(extra.era),
    };
    d.layers.water.rivers.push(out);
  });
  return { doc: next, kind: 'river', id: out.id, obj: out };
}

export function addLake(doc, cx, cy, r = 14, extra = {}) {
  const rr = Math.max(4, num(r, 14));
  let out = null;
  const next = withDoc(doc, (d) => {
    d.layers.water = d.layers.water || { rivers: [], lakes: [], tributaries: [] };
    d.layers.water.lakes = Array.isArray(d.layers.water.lakes) ? d.layers.water.lakes : [];
    const id = nextId(d, 'u-lake');
    const poly = [];
    for (let i = 0; i < 20; i++) {
      const th = (i / 20) * Math.PI * 2;
      poly.push([Math.round((cx + Math.cos(th) * rr) * 100) / 100, Math.round((cy + Math.sin(th) * rr * 0.82) * 100) / 100]);
    }
    out = { id, cx: Math.round(cx * 100) / 100, cy: Math.round(cy * 100) / 100, r: rr, poly, custom: true, ...eraProp(extra.era) };
    d.layers.water.lakes.push(out);
  });
  return { doc: next, kind: 'lake', id: out.id, obj: out };
}

export function addGreen(doc, poly, cover = 'park', extra = {}) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  const cv = COVERS.includes(cover) ? cover : 'park';
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-green');
    const polyR = poly.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]);
    const c = polyCentroid(polyR);
    let area = 0;
    for (let i = 0; i < polyR.length; i++) {
      const a = polyR[i], b = polyR[(i + 1) % polyR.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    out = {
      id, poly: polyR, center: [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100],
      area: Math.round(Math.abs(area) / 2), tone: 1, dens: 0.3, cover: cv, use: 'garden', custom: true, ...eraProp(extra.era),
    };
    d.layers.blocks = Array.isArray(d.layers.blocks) ? d.layers.blocks : [];
    d.layers.blocks.push(out);
  });
  return { doc: next, kind: 'block', id: out.id, obj: out };
}

// ── 平移（原地）────────────────────────────────────────────────────────────

function translatePts(pts, dx, dy, closed = false) {
  if (!Array.isArray(pts)) return;
  for (const p of pts) {
    if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) { p[0] = Math.round((p[0] + dx) * 100) / 100; p[1] = Math.round((p[1] + dy) * 100) / 100; }
  }
  void closed;
}

/** 原地平移对象（拖拽热路径用；doc 直接被改） */
export function translateObjectInPlace(doc, kind, id, dx, dy) {
  const found = findObject(doc, kind, id);
  if (!found) return false;
  const obj = (found.obj && found.owner) ? found.obj : found;
  const L = doc.layers || {};
  if (kind === 'road' || kind === 'river') { translatePts(obj.pts, dx, dy); return true; }
  if (kind === 'house' || kind === 'parcel') {
    translatePts(obj.poly, dx, dy);
    if (Array.isArray(obj.ring)) translatePts(obj.ring, dx, dy);
    return true;
  }
  if (kind === 'label' || kind === 'poi') {
    obj.x = Math.round((obj.x + dx) * 100) / 100;
    obj.y = Math.round((obj.y + dy) * 100) / 100;
    return true;
  }
  if (kind === 'block' || kind === 'green') {
    translatePts(obj.poly, dx, dy);
    if (Array.isArray(obj.center)) { obj.center[0] = Math.round((obj.center[0] + dx) * 100) / 100; obj.center[1] = Math.round((obj.center[1] + dy) * 100) / 100; }
    if (obj.estatePlan) {
      translatePts(obj.estatePlan.yard, dx, dy);
      for (const r of obj.estatePlan.roofs || []) translatePts(r, dx, dy);
      for (const t of obj.estatePlan.trees || []) { t[0] += dx; t[1] += dy; }
    }
    if (Array.isArray(obj.yardPoly)) translatePts(obj.yardPoly, dx, dy);
    if (Array.isArray(obj.trees)) translatePts(obj.trees, dx, dy);
    if (Array.isArray(obj.well)) translatePts(obj.well, dx, dy);
    // 随街区一起挪宗地
    for (const p of L.parcels || []) if (p && p.blockId === obj.id) translatePts(p.poly, dx, dy);
    return true;
  }
  if (kind === 'landmark') {
    translatePts(obj.poly, dx, dy);
    obj.x = Math.round((obj.x + dx) * 100) / 100;
    obj.y = Math.round((obj.y + dy) * 100) / 100;
    if (Number.isFinite(obj.cx)) obj.cx = Math.round((obj.cx + dx) * 100) / 100;
    if (Number.isFinite(obj.cy)) obj.cy = Math.round((obj.cy + dy) * 100) / 100;
    return true;
  }
  if (kind === 'gate') {
    obj.x = Math.round((obj.x + dx) * 100) / 100;
    obj.y = Math.round((obj.y + dy) * 100) / 100;
    return true;
  }
  if (kind === 'wall') {
    translatePts(obj.loop, dx, dy);
    for (const g of obj.gates || []) { g.x = Math.round((g.x + dx) * 100) / 100; g.y = Math.round((g.y + dy) * 100) / 100; }
    for (const t of obj.towers || []) { t.x = Math.round((t.x + dx) * 100) / 100; t.y = Math.round((t.y + dy) * 100) / 100; }
    for (const wg of obj.waterGates || []) {
      for (const k of ['ax', 'ay', 'bx', 'by', 'mx', 'my']) if (Number.isFinite(wg[k])) wg[k] = Math.round((wg[k] + dx) * 100) / 100;
    }
    for (const run of obj.moat || []) translatePts(run, dx, dy);
    for (const bc of obj.barbicans || []) {
      translatePts(bc.loop, dx, dy);
      if (Array.isArray(bc.center)) { bc.center[0] = Math.round((bc.center[0] + dx) * 100) / 100; bc.center[1] = Math.round((bc.center[1] + dy) * 100) / 100; }
      if (bc.gate) { bc.gate.x = Math.round((bc.gate.x + dx) * 100) / 100; bc.gate.y = Math.round((bc.gate.y + dy) * 100) / 100; }
    }
    return true;
  }
  if (kind === 'lake') {
    obj.cx = Math.round((obj.cx + dx) * 100) / 100;
    obj.cy = Math.round((obj.cy + dy) * 100) / 100;
    translatePts(obj.poly, dx, dy);
    translatePts(obj.ring, dx, dy);
    translatePts(obj.belt, dx, dy);
    return true;
  }
  if (kind === 'bridge') {
    translatePts(obj.pts, dx, dy);
    if (Array.isArray(obj.a)) obj.a = [obj.a[0] + dx, obj.a[1] + dy];
    if (Array.isArray(obj.b)) obj.b = [obj.b[0] + dx, obj.b[1] + dy];
    return true;
  }
  return false;
}

/** 返回新文档（拖拽落定 / 单测用） */
export function moveObject(doc, kind, id, dx, dy) {
  const next = clone(doc);
  const ok = translateObjectInPlace(next, kind, id, dx, dy);
  return ok ? next : doc;
}

// ── 顶点级编辑（2026-12-27 续：路 / 河 / 房屋 / 绿地 / 地标 拖点、加点、删点）──────

/** 取对象的可编辑顶点数组（引用）：road/river=pts；house/block/green/landmark=poly；wall=loop */
export function editableVertices(doc, kind, id) {
  const found = findObject(doc, kind, id);
  if (!found) return null;
  const obj = (found.obj && found.owner) ? found.obj : found;
  let pts = null, closed = false;
  if (kind === 'road' || kind === 'river') { pts = obj.pts; closed = false; }
  else if (kind === 'house' || kind === 'parcel' || kind === 'block' || kind === 'green' || kind === 'landmark') { pts = obj.poly; closed = true; }
  else if (kind === 'wall') { pts = obj.loop; closed = true; }
  if (!Array.isArray(pts) || pts.length < 2) return null;
  return { pts, closed, obj };
}

/** 原地改一个顶点（拖拽热路径；落定由组件负责 undo 快照） */
export function setVertexInPlace(doc, kind, id, index, x, y) {
  const v = editableVertices(doc, kind, id);
  if (!v || !Number.isInteger(index) || index < 0 || index >= v.pts.length) return false;
  v.pts[index] = [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
  return true;
}

/** 找折线/多边形上离 (x,y) 最近的一条边（返回 seg 下标 + 投影点 + 距离） */
export function nearestEdge(pts, x, y, closed = false) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  let best = null;
  const n = pts.length;
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1e-9;
    let t = ((x - a[0]) * dx + (y - a[1]) * dy) / L2;
    t = Math.max(0, Math.min(1, t));
    const px = a[0] + dx * t, py = a[1] + dy * t;
    const dist = Math.hypot(x - px, y - py);
    if (!best || dist < best.dist) best = { seg: i, t, px, py, dist };
  }
  return best;
}

/** 在边 segIndex 上插一个顶点（返回新顶点下标；失败 -1） */
export function insertVertexInPlace(doc, kind, id, segIndex, x, y) {
  const v = editableVertices(doc, kind, id);
  if (!v) return -1;
  const n = v.pts.length;
  if (!Number.isInteger(segIndex) || segIndex < 0 || segIndex >= n) return -1;
  if (!v.closed && segIndex >= n - 1) return -1;
  v.pts.splice(segIndex + 1, 0, [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  return segIndex + 1;
}

/** 删一个顶点（路/河至少留 2 点；闭合多边形至少留 3 点；失败 false） */
export function removeVertexInPlace(doc, kind, id, index) {
  const v = editableVertices(doc, kind, id);
  if (!v) return false;
  const min = v.closed ? 3 : 2;
  if (!Number.isInteger(index) || index < 0 || index >= v.pts.length || v.pts.length <= min) return false;
  v.pts.splice(index, 1);
  return true;
}

/** 手画一座跨河/跨湖的桥（kind:'pair'，两端点 a → b） */
export function addBridge(doc, a, b, props = {}) {
  if (!Array.isArray(a) || !Array.isArray(b)) return null;
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 2) return null;
  const g = ['arterial', 'main', 'lane', 'highway', 'outer', 'river'].includes(props.grade) ? props.grade : 'main';
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-bridge');
    out = {
      id, kind: 'pair', grade: g, custom: true,
      a: [Math.round(a[0] * 100) / 100, Math.round(a[1] * 100) / 100],
      b: [Math.round(b[0] * 100) / 100, Math.round(b[1] * 100) / 100],
      ...eraProp(props.era),
      ...(props.name ? { name: String(props.name) } : {}),
    };
    d.layers.bridges = Array.isArray(d.layers.bridges) ? d.layers.bridges : [];
    d.layers.bridges.push(out);
  });
  return { doc: next, kind: 'bridge', id: out.id, obj: out };
}

/** 手画过水桥（road×water 的 cross 型：沿折线 pts 跨水；与生成器 bridges[].kind:'cross' 同形） */
export function addCrossBridge(doc, pts, props = {}) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  let len = 0;
  for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  if (len < 2) return null;
  const g = ['arterial', 'main', 'lane', 'highway', 'outer', 'river'].includes(props.grade) ? props.grade : 'main';
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-bridge');
    out = {
      id, kind: 'cross', grade: g, custom: true, water: 'water',
      pts: pts.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]),
      ...eraProp(props.era),
      ...(props.name ? { name: String(props.name) } : {}),
    };
    d.layers.bridges = Array.isArray(d.layers.bridges) ? d.layers.bridges : [];
    d.layers.bridges.push(out);
  });
  return { doc: next, kind: 'bridge', id: out.id, obj: out };
}

/**
 * 城墙新画：拖一个闭合 loop（≥3 点，文档米）→ walls[] 新墙。
 * 已有生成城墙（非 custom）时拒绝（返回 null）；已有手画城墙时替换。
 */
export function addWall(doc, loop, props = {}) {
  if (!Array.isArray(loop) || loop.length < 3) return null;
  const walls = (doc && doc.layers && doc.layers.walls) || [];
  if (walls.length && walls.some((w) => w && !w.custom)) return null;
  const era = ['stone', 'earth', 'ruin', 'open', 'modern'].includes(props.era) ? props.era : ((doc && doc.params && doc.params.era) || 'stone');
  const loopR = loop.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]);
  const thick = Math.max(1.2, num(props.thick, 2.4));
  let out = null;
  const next = withDoc(doc, (d) => {
    const id = nextId(d, 'u-wall');
    out = {
      id, kind: 'wall', era, thick, moatW: 0, moatD: 0, moatKind: 'none',
      loop: loopR, solid: loopR.map(() => true), gates: [], towers: [], moat: [], barbicans: [], waterGates: [],
      custom: true, ...(props.name ? { name: String(props.name) } : {}),
    };
    d.layers.walls = (d.layers.walls || []).filter((w) => w && !w.custom);
    d.layers.walls.push(out);
  });
  return { doc: next, kind: 'wall', id: out.id, obj: out };
}

// ── 改属性 / 删对象 ────────────────────────────────────────────────────────

const PATCH_KEYS = {
  label: ['text', 'kind', 'presetKey', 'size', 'color', 'era', 'look'],
  poi: ['name', 'kind', 'icon', 'color', 'description', 'era', 'look'],
  landmark: ['name', 'kind', 'icon', 'description', 'era', 'look'],
  road: ['grade', 'name', 'description', 'smooth', 'era', 'look'],
  house: ['floors', 'style', 'tone', 'court', 'name', 'description', 'flat', 'era', 'look'],
  parcel: ['floors', 'style', 'tone', 'court', 'name', 'description', 'flat', 'era', 'look'],
  block: ['cover', 'use', 'dens', 'era', 'look'],
  green: ['cover', 'use', 'dens', 'era', 'look'],
  gate: ['name', 'era', 'look'],
  river: ['w', 'name', 'smooth', 'era', 'look'],
  lake: ['r', 'name', 'era', 'look'],
  bridge: ['grade', 'name', 'era', 'look'],
  wall: ['era', 'name', 'thick', 'look'],
};

export function updateObject(doc, kind, id, patch = {}) {
  const found = findObject(doc, kind, id);
  if (!found) return doc;
  const keys = PATCH_KEYS[kind] || [];
  const next = clone(doc);
  const target = findObject(next, kind, id);
  if (!target) return doc;
  const o = target.obj || target;
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(patch, k) && patch[k] !== undefined) o[k] = patch[k];
  }
  // 对象级 era：只收 ancient / modern；空串 = 跟随整城（删掉字段）
  if (Object.prototype.hasOwnProperty.call(patch, 'era') && keys.includes('era')) {
    if (patch.era === '' || patch.era === null || patch.era === 'auto') delete o.era;
    else if (!OBJ_ERAS.includes(patch.era)) delete o.era;
  }
  if (kind === 'road' && patch.grade && !GRADES.includes(patch.grade)) delete o.grade;
  // 对象级外观覆盖 look：{ color, width(线宽倍率 0.2–6), opacity(0.05–1), size(图标/字号倍率 0.4–4) }；空 = 跟随图层
  if (Object.prototype.hasOwnProperty.call(patch, 'look') && keys.includes('look')) {
    const lk = patch.look;
    if (!lk || typeof lk !== 'object') delete o.look;
    else {
      const out = {};
      if (typeof lk.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(lk.color)) out.color = lk.color;
      if (Number.isFinite(Number(lk.width)) && Number(lk.width) > 0) out.width = Math.max(0.2, Math.min(6, Number(lk.width)));
      if (Number.isFinite(Number(lk.opacity))) out.opacity = Math.max(0.05, Math.min(1, Number(lk.opacity)));
      if (Number.isFinite(Number(lk.size)) && Number(lk.size) > 0) out.size = Math.max(0.4, Math.min(4, Number(lk.size)));
      if (Object.keys(out).length) o.look = out; else delete o.look;
    }
  }
  return next;
}

/** 批量删除（一条 undo 由调用方负责）；返回新文档 */
export function deleteMany(doc, items) {
  let next = doc;
  for (const it of items || []) {
    if (!it || !it.id) continue;
    next = deleteObject(next, it.layer || it.kind, it.id);
  }
  return next;
}

/** 复制选区 → 内存剪贴板（深拷贝；同城）。不做依赖联带（复制街区不带宗地）。 */
export function copySelection(doc, items) {
  const out = [];
  for (const it of items || []) {
    if (!it || !it.id) continue;
    const layer = it.layer || it.kind;
    const f = findObject(doc, layer, it.id);
    if (!f) continue;
    const obj = f.obj && f.owner ? f.obj : f;
    out.push({ layer, id: it.id, obj: JSON.parse(JSON.stringify(obj)) });
  }
  return out;
}

/**
 * 粘贴剪贴板到 at（文档米；缺省落回原位置偏移一小步）：新 id（u-*）、custom:true、自动上锁。
 * 返回 { doc, items:[{layer,id}], ids, label }
 */
export function pasteObjects(doc, clip, at = null, opts = {}) {
  if (!Array.isArray(clip) || !clip.length) return null;
  let next = clone(doc);
  next.layers = next.layers || {};
  // 剪贴板包围框中心 → at
  let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
  const acc = (pts) => { for (const p of pts || []) if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } };
  for (const c of clip) {
    const o = c.obj;
    if (c.layer === 'poi' || c.layer === 'label' || c.layer === 'landmark') acc([[o.x, o.y]]);
    else if (c.layer === 'road' || c.layer === 'river') acc(o.pts);
    else if (c.layer === 'house' || c.layer === 'block' || c.layer === 'green') acc(o.poly);
    else if (c.layer === 'bridge') acc(o.pts || [o.a, o.b]);
    else if (c.layer === 'lake') acc(o.poly);
  }
  if (x0 > x1) { x0 = x1 = 0; y0 = y1 = 0; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const dx = at ? at[0] - cx : (opts.offset ? opts.offset[0] : 4);
  const dy = at ? at[1] - cy : (opts.offset ? opts.offset[1] : 4);
  const items = [];
  const prefixOf = { road: 'u-road', river: 'u-river', house: 'u-house', label: 'u-label', poi: 'u-poi', landmark: 'u-lm', block: 'u-block', green: 'u-green', bridge: 'u-bridge', lake: 'u-lake', wall: 'u-wall' };
  const shiftPts = (pts) => { if (Array.isArray(pts)) for (const p of pts) if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) { p[0] = Math.round((p[0] + dx) * 100) / 100; p[1] = Math.round((p[1] + dy) * 100) / 100; } };
  for (const c of clip) {
    const o = JSON.parse(JSON.stringify(c.obj));
    const layer = c.layer;
    const prefix = prefixOf[layer] || 'u-obj';
    o.id = nextId(next, prefix);
    o.custom = true;
    if (layer === 'poi' || layer === 'label' || layer === 'landmark') { o.x = Math.round((o.x + dx) * 100) / 100; o.y = Math.round((o.y + dy) * 100) / 100; }
    else if (layer === 'road' || layer === 'river') shiftPts(o.pts);
    else if (layer === 'house') shiftPts(o.poly);
    else if (layer === 'block' || layer === 'green') {
      shiftPts(o.poly); if (Array.isArray(o.center)) { o.center[0] = Math.round((o.center[0] + dx) * 100) / 100; o.center[1] = Math.round((o.center[1] + dy) * 100) / 100; }
      shiftPts(o.yardPoly); shiftPts(o.trees); shiftPts(o.well);
      if (o.estatePlan) { shiftPts(o.estatePlan.yard); for (const r of o.estatePlan.roofs || []) shiftPts(r); shiftPts(o.estatePlan.trees); }
    } else if (layer === 'bridge') {
      shiftPts(o.pts);
      if (Array.isArray(o.a)) o.a = [Math.round((o.a[0] + dx) * 100) / 100, Math.round((o.a[1] + dy) * 100) / 100];
      if (Array.isArray(o.b)) o.b = [Math.round((o.b[0] + dx) * 100) / 100, Math.round((o.b[1] + dy) * 100) / 100];
    } else if (layer === 'lake') { o.cx = Math.round((o.cx + dx) * 100) / 100; o.cy = Math.round((o.cy + dy) * 100) / 100; shiftPts(o.poly); shiftPts(o.ring); shiftPts(o.belt); }
    else if (layer === 'wall') { shiftPts(o.loop); for (const g of o.gates || []) { g.x = Math.round((g.x + dx) * 100) / 100; g.y = Math.round((g.y + dy) * 100) / 100; } }
    if (layer === 'river') { next.layers.water = next.layers.water || { rivers: [], lakes: [], tributaries: [] }; (next.layers.water.rivers = next.layers.water.rivers || []).push(o); }
    else if (layer === 'lake') { next.layers.water = next.layers.water || { rivers: [], lakes: [], tributaries: [] }; (next.layers.water.lakes = next.layers.water.lakes || []).push(o); }
    else {
      const key = layer === 'house' ? 'parcels' : layer + 's';
      next.layers[key] = Array.isArray(next.layers[key]) ? next.layers[key] : [];
      next.layers[key].push(o);
    }
    items.push({ layer: layer === 'green' ? 'block' : layer, id: o.id });
  }
  return { doc: next, items, ids: items.map((x) => x.id) };
}

export function deleteObject(doc, kind, id) {
  const next = clone(doc);
  const L = next.layers || {};
  const drop = (arr) => (Array.isArray(arr) ? arr.filter((it) => !(it && it.id === id)) : arr);
  if (kind === 'road') { L.roads = drop(L.roads); }
  else if (kind === 'house' || kind === 'parcel') { L.parcels = drop(L.parcels); }
  else if (kind === 'label') { L.labels = drop(L.labels); }
  else if (kind === 'poi') { L.pois = drop(L.pois); }
  else if (kind === 'landmark') { L.landmarks = drop(L.landmarks); }
  else if (kind === 'block' || kind === 'green') {
    L.blocks = drop(L.blocks);
    L.parcels = (L.parcels || []).filter((p) => !(p && p.blockId === id));
    for (const p of L.pois || []) if (p && p.blockId === id) p.blockId = '';
  } else if (kind === 'wall') {
    L.walls = drop(L.walls);
  } else if (kind === 'gate') {
    for (const w of L.walls || []) if (w && Array.isArray(w.gates)) w.gates = w.gates.filter((g) => g && g.gid !== id);
  } else if (kind === 'river') {
    if (L.water) L.water.rivers = drop(L.water.rivers);
  } else if (kind === 'lake') {
    if (L.water) L.water.lakes = drop(L.water.lakes);
  } else if (kind === 'bridge') {
    L.bridges = drop(L.bridges);
  } else return doc;
  // 清理锁定里的该对象 id
  if (next.locks && Array.isArray(next.locks.objects)) next.locks.objects = next.locks.objects.filter((x) => x !== id);
  return next;
}

/** 空白起手文档（可编辑全图层；有 frame 与 proto scale 供渲染/标注换算） */
export function emptyEditableCityDoc({ id = 'city', name = '', extent = 300, era = 'stone', seed = '' } = {}) {
  const ext = Math.max(100, num(extent, 300));
  const e = ['stone', 'earth', 'ruin', 'open', 'modern'].includes(era) ? era : 'stone';
  const eraNames = { stone: '砖石城', earth: '土城', ruin: '残城', open: '开城', modern: '现代城' };
  let seedInt = 0;
  for (let i = 0; i < String(seed || id || 'city').length; i++) seedInt = (Math.imul(seedInt, 31) + String(seed || id || 'city').charCodeAt(i)) >>> 0;
  return emptyCityDoc({
    id: String(id || 'city'), name: String(name || ''), seed: String(seed || id || 'city'),
    frame: { w: ext * 2, h: ext * 2, origin: 'center' },
    params: { seed: String(seed || id || 'city'), extent: ext, roadSep: 60, pop: 1, era: e, motif: e === 'modern' ? 'modern' : 'proto' },
    layers: {
      water: { rivers: [], lakes: [], tributaries: [] },
      roads: [], blocks: [], parcels: [], districts: [], country: { blocks: [], hamlets: [] },
      walls: [], landmarks: [], bridges: [], pois: [], labels: [],
    },
    meta: {
      proto: { halfPx: 640, origin: [820, 560], scale: ext / 640 }, seedInt,
      generator: 'blank', generatorVersion: 5, era: e, eraName: eraNames[e], rectified: true, pop: 1,
    },
  });
}

/** 给 UI 的对象摘要 */
export function describeObject(kind, obj) {
  if (!obj) return '';
  const label = kind === 'gate' ? (obj.name || '城门')
    : obj.name || obj.text || '';
  const kindLabel = {
    road: '道路', house: '房屋', parcel: '房屋', label: '标注', poi: 'POI', block: '街区', green: '绿地',
    landmark: '地标', wall: '城墙', gate: '城门', river: '河流', lake: '湖泊', bridge: '桥',
  }[kind] || kind;
  return { kindLabel, name: label || kindLabel, sub: obj.description || '' };
}

export { polyBBox, polyCentroid, pointInPoly, segmentsIntersect };
