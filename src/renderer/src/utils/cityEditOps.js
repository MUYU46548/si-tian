/**
 * cityEditOps.js —— 城市编辑器 14 个几何操作（iD 词表去 extract/downgrade）
 *
 *   circularize 圆化 · continue 续接 · copy 复制 · delete 删除 · disconnect 断开 · merge 合并
 *   move 移动 · orthogonalize 正交化 · paste 粘贴 · reflect 镜像 · reverse 反向 · rotate 旋转
 *   split 拆分 · straighten 拉直
 *
 * 约定：每个操作 { id, label, hint, available(doc, sel, ctx), run(doc, sel, ctx) }
 *   - available 返回 true 或不可用原因（字符串；UI 禁用按钮并显示条件，“不可用给条件、不给按”）；
 *   - run 返回 { doc, select?, message?, clipboard? }（doc 可能是原引用 = 未改数据）；调用方一条 undo。
 *   - sel: [{ layer, id }]；ctx: { activeVertex, clipboard, mouse, angle, axis, delta }
 */
import { findObject, nextObjectId, deleteMany, copySelection, pasteObjects } from './cityEdit.js';
import { polyCentroid, pointInPoly } from './cityLock.js';
import { clipHalf } from './cityPlan.js';
import {
  translateSelectionInPlace, rotateSelectionInPlace, reflectSelectionInPlace, selectionBounds,
} from './cityTransform.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const r2 = (v) => Math.round(v * 100) / 100;
const LINE_LAYERS = ['road', 'river'];
const POLY_LAYERS = ['house', 'block'];
const isLine = (l) => LINE_LAYERS.includes(l);
const isPoly = (l) => POLY_LAYERS.includes(l);

function objOf(doc, layer, id) {
  const f = findObject(doc, layer, id);
  if (!f) return null;
  return f.obj && f.owner ? f.obj : f;
}
function ptsOf(layer, obj) {
  if (!obj) return null;
  if (isLine(layer)) return obj.pts;
  if (layer === 'block' || layer === 'house' || layer === 'lake' || layer === 'landmark') return obj.poly;
  if (layer === 'wall') return obj.loop;
  return null;
}
function closedOf(layer) { return layer === 'block' || layer === 'house' || layer === 'lake' || layer === 'landmark' || layer === 'wall'; }

/** 选中对象里唯一的那一个（多选时返回 null） */
function onlyOne(doc, sel) {
  if (!Array.isArray(sel) || sel.length !== 1) return null;
  const o = objOf(doc, sel[0].layer, sel[0].id);
  return o ? { layer: sel[0].layer, id: sel[0].id, obj: o } : null;
}

function segLen(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }
function distPointSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy || 1e-9;
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
  t = Math.max(0, Math.min(1, t));
  const px = a[0] + dx * t, py = a[1] + dy * t;
  return { d: Math.hypot(p[0] - px, p[1] - py), x: px, y: py };
}
function polyAreaAbs(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}
function syncBlockDerived(obj) {
  if (!obj || !Array.isArray(obj.poly)) return;
  const c = polyCentroid(obj.poly);
  obj.center = [r2(c[0]), r2(c[1])];
  obj.area = Math.round(polyAreaAbs(obj.poly));
}
function allVerticesOf(doc) {
  const out = [];
  const L = (doc && doc.layers) || {};
  for (const r of L.roads || []) if (r && Array.isArray(r.pts)) out.push({ layer: 'road', id: r.id, pts: r.pts });
  for (const r of (L.water && L.water.rivers) || []) if (r && Array.isArray(r.pts)) out.push({ layer: 'river', id: r.id, pts: r.pts });
  for (const w of L.walls || []) if (w && Array.isArray(w.loop)) out.push({ layer: 'wall', id: w.id, pts: w.loop });
  for (const b of L.blocks || []) if (b && Array.isArray(b.poly)) out.push({ layer: 'block', id: b.id, pts: b.poly });
  for (const p of L.parcels || []) if (p && Array.isArray(p.poly)) out.push({ layer: 'house', id: p.id, pts: p.poly });
  return out;
}

// ── 各操作 ────────────────────────────────────────────────────────────────

const circularize = {
  id: 'circularize', label: '圆化', hint: '把选中的多边形变成同面积的圆（正多边形近似）',
  available(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one) return '只选一个面（房屋 / 街区 / 湖）';
    if (!isPoly(one.layer) && one.layer !== 'lake') return '只对面生效（房屋 / 街区 / 湖）';
    const pts = ptsOf(one.layer, one.obj);
    if (!Array.isArray(pts) || pts.length < 3) return '需要至少 3 个顶点的面';
    if (polyAreaAbs(pts) < 1) return '面积太小，无法圆化';
    return true;
  },
  run(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one) return null;
    const next = clone(doc);
    const o = objOf(next, one.layer, one.id);
    const pts = ptsOf(one.layer, o);
    const c = polyCentroid(pts);
    const r = Math.sqrt(polyAreaAbs(pts) / Math.PI);
    const n = Math.max(8, Math.min(48, pts.length));
    const poly = [];
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2;
      poly.push([r2(c[0] + Math.cos(th) * r), r2(c[1] + Math.sin(th) * r)]);
    }
    o.poly = poly;
    if (one.layer === 'lake') { o.cx = r2(c[0]); o.cy = r2(c[1]); o.r = r2(r); }
    if (one.layer === 'block') syncBlockDerived(o);
    return { doc: next, select: sel, message: `已圆化（半径 ${r.toFixed(1)}m）` };
  },
};

const continueOp = {
  id: 'continue', label: '续接', hint: '把选中线的端点接到最近的另一条线端点 / 线上（≤60m）',
  available(doc, sel, ctx) {
    const one = onlyOne(doc, sel);
    if (!one || !isLine(one.layer)) return '只选一条道路或河流';
    if (!findContinueTarget(doc, one.layer, one.id, ctx).target) return '60m 内没有可续接的线端';
    return true;
  },
  run(doc, sel, ctx) {
    const one = onlyOne(doc, sel);
    if (!one) return null;
    const hit = findContinueTarget(doc, one.layer, one.id, ctx);
    if (!hit.target) return null;
    const next = clone(doc);
    const o = objOf(next, one.layer, one.id);
    const pts = o.pts;
    if (hit.atStart) pts.unshift([r2(hit.target[0]), r2(hit.target[1])]);
    else pts.push([r2(hit.target[0]), r2(hit.target[1])]);
    return { doc: next, select: sel, message: '已续接到最近的线' };
  },
};

function findContinueTarget(doc, layer, id, ctx) {
  const self = objOf(doc, layer, id);
  const maxGap = (ctx && Number(ctx.maxGap)) > 0 ? Number(ctx.maxGap) : 60;
  if (!self || !Array.isArray(self.pts) || self.pts.length < 2) return {};
  const a0 = self.pts[0], a1 = self.pts[self.pts.length - 1];
  let best = null;
  const consider = (p, atStart) => {
    if (!p) return;
    if (best && best.d <= 0.05) return;
    if (!best || p.d < best.d) best = { ...p, atStart };
  };
  const L = (doc && doc.layers) || {};
  const others = layer === 'road' ? (L.roads || []) : ((L.water && L.water.rivers) || []);
  for (const r of others) {
    if (!r || r.id === id || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const e0 = r.pts[0], e1 = r.pts[r.pts.length - 1];
    for (const [a, atStart] of [[a0, true], [a1, false]]) {
      for (const e of [e0, e1]) {
        const d = Math.hypot(e[0] - a[0], e[1] - a[1]);
        if (d > 0.05 && d <= maxGap) consider({ d, target: [e[0], e[1]] }, atStart);
      }
      for (let i = 0; i + 1 < r.pts.length; i++) {
        const q = distPointSeg(a, r.pts[i], r.pts[i + 1]);
        if (q.d > 0.05 && q.d <= maxGap) consider({ d: q.d, target: [q.x, q.y] }, atStart);
      }
    }
  }
  return best || {};
}

const copyOp = {
  id: 'copy', label: '复制', hint: '把选中对象复制到内存剪贴板（同城粘贴用）',
  available(doc, sel) { return sel && sel.length ? true : '先选中要复制的对象'; },
  run(doc, sel) {
    const clip = copySelection(doc, sel);
    return { doc, clipboard: clip, select: sel, message: `已复制 ${clip.length} 个对象（Ctrl+V 粘到鼠标处）` };
  },
};

const deleteOp = {
  id: 'delete', label: '删除', hint: '删除选中对象（一条撤销可回退）',
  available(doc, sel) { return sel && sel.length ? true : '先选中要删除的对象'; },
  run(doc, sel) {
    const n = sel.length;
    const next = deleteMany(doc, sel);
    return { doc: next, select: [], message: `已删除 ${n} 个对象` };
  },
};

const disconnectOp = {
  id: 'disconnect', label: '断开', hint: '把与其它对象重合的顶点挪开一点，断开粘连',
  available(doc, sel) {
    if (!sel || !sel.length) return '先选中对象';
    const hits = findSharedVertices(doc, sel);
    if (!hits.length) return '选中的对象没有与别的对象重合的顶点';
    return true;
  },
  run(doc, sel) {
    const hits = findSharedVertices(doc, sel);
    if (!hits.length) return null;
    const next = clone(doc);
    for (const h of hits) {
      const o = objOf(next, h.layer, h.id);
      const pts = ptsOf(h.layer, o);
      if (!pts || !pts[h.index]) continue;
      let dx = pts[h.index][0] - h.other[0], dy = pts[h.index][1] - h.other[1];
      const L = Math.hypot(dx, dy);
      if (L < 1e-6) { dx = 0.6; dy = 0.6; } else { dx /= L; dy /= L; }
      pts[h.index] = [r2(pts[h.index][0] + dx * 0.8), r2(pts[h.index][1] + dy * 0.8)];
    }
    return { doc: next, select: sel, message: `已断开 ${hits.length} 处粘连` };
  },
};

function findSharedVertices(doc, sel) {
  const selSet = new Set((sel || []).map((s) => s.layer + ':' + s.id));
  const mine = [];
  for (const s of sel || []) {
    const o = objOf(doc, s.layer, s.id);
    const pts = ptsOf(s.layer, o);
    if (Array.isArray(pts)) mine.push({ layer: s.layer, id: s.id, pts });
  }
  if (!mine.length) return [];
  const others = allVerticesOf(doc).filter((v) => !selSet.has(v.layer + ':' + v.id));
  const out = [];
  for (const m of mine) {
    for (let i = 0; i < m.pts.length; i++) {
      const p = m.pts[i];
      for (const o of others) {
        for (const q of o.pts) {
          if (Math.abs(p[0] - q[0]) <= 0.05 && Math.abs(p[1] - q[1]) <= 0.05) {
            out.push({ layer: m.layer, id: m.id, index: i, other: q });
          }
        }
        if (out.length > 40) return out;
      }
    }
  }
  return out;
}

const mergeOp = {
  id: 'merge', label: '合并', hint: '把首尾相接的几条同类线（道路 / 河流）并成一条',
  available(doc, sel) {
    if (!sel || sel.length < 2) return '至少选两条线';
    const layers = new Set(sel.map((s) => s.layer));
    if (layers.size !== 1 || !isLine([...layers][0])) return '只能合并同类的线（道路 / 河流）';
    const chain = buildMergeChain(doc, sel);
    if (chain.length < 2) return '选中的线没有首尾相接（端点相距 ≤0.4m）';
    return true;
  },
  run(doc, sel) {
    const chain = buildMergeChain(doc, sel);
    if (chain.length < 2) return null;
    const next = clone(doc);
    const layer = sel[0].layer;
    const first = objOf(next, layer, chain[0].id);
    let pts = chain[0].rev ? chain[0].pts.slice().reverse() : chain[0].pts.slice();
    for (let i = 1; i < chain.length; i++) {
      const seg = chain[i].rev ? chain[i].pts.slice().reverse() : chain[i].pts.slice();
      if (Math.hypot(pts[pts.length - 1][0] - seg[0][0], pts[pts.length - 1][1] - seg[0][1]) < 0.5) pts = pts.concat(seg.slice(1));
      else pts = seg.concat(pts.slice(1));
    }
    first.pts = pts.map((p) => [r2(p[0]), r2(p[1])]);
    delete first.handles; delete first.hkind;
    for (let i = 1; i < chain.length; i++) {
      const id = chain[i].id;
      if (layer === 'road') next.layers.roads = (next.layers.roads || []).filter((r) => r && r.id !== id);
      else next.layers.water.rivers = (next.layers.water.rivers || []).filter((r) => r && r.id !== id);
    }
    return { doc: next, select: [{ layer, id: chain[0].id }], message: `已合并 ${chain.length} 条线` };
  },
};

function buildMergeChain(doc, sel) {
  const layer = sel[0].layer;
  const pool = [];
  for (const s of sel) {
    if (s.layer !== layer) continue;
    const o = objOf(doc, layer, s.id);
    if (o && Array.isArray(o.pts) && o.pts.length >= 2) pool.push({ id: s.id, pts: o.pts.map((p) => [p[0], p[1]]), rev: false });
  }
  if (pool.length < 2) return [];
  const chain = [pool.shift()];
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.4;
  let grew = true;
  while (grew) {
    grew = false;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      const tail = chain[chain.length - 1];
      const tailP = tail.rev ? tail.pts[0] : tail.pts[tail.pts.length - 1];
      const headP = chain[0].rev ? chain[0].pts[chain[0].pts.length - 1] : chain[0].pts[0];
      if (near(tailP, c.pts[0])) { chain.push({ ...c, rev: false }); pool.splice(i, 1); grew = true; break; }
      if (near(tailP, c.pts[c.pts.length - 1])) { chain.push({ ...c, rev: true }); pool.splice(i, 1); grew = true; break; }
      if (near(headP, c.pts[c.pts.length - 1])) { chain.unshift({ ...c, rev: false }); pool.splice(i, 1); grew = true; break; }
      if (near(headP, c.pts[0])) { chain.unshift({ ...c, rev: true }); pool.splice(i, 1); grew = true; break; }
    }
  }
  return chain;
}

const moveOp = {
  id: 'move', label: '移动', hint: '按数值微移选中对象（方向键 1m / Shift 5m；拖拽也记这条撤销）',
  available(doc, sel) { return sel && sel.length ? true : '先选中要移动的对象'; },
  run(doc, sel, ctx) {
    const d = (ctx && Array.isArray(ctx.delta)) ? ctx.delta : [1, 0];
    if (!d[0] && !d[1]) return null;
    const next = clone(doc);
    const n = translateSelectionInPlace(next, sel, d[0], d[1]);
    if (!n) return null;
    return { doc: next, select: sel, message: `已移动 ${Math.abs(d[0]) + Math.abs(d[1])}m` };
  },
};

const orthogonalizeOp = {
  id: 'orthogonalize', label: '正交化', hint: '把线拉成横平竖直；把面方化成矩形',
  available(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one) return '只选一条线或一个面';
    const pts = ptsOf(one.layer, one.obj);
    if (!Array.isArray(pts)) return '这个对象不能正交化';
    if (isLine(one.layer)) return pts.length >= 3 ? true : '线至少要有 3 个点（1 段已是直的）';
    if (isPoly(one.layer)) return pts.length >= 3 ? true : '面至少 3 个点';
    return '只对线 / 面生效';
  },
  run(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one) return null;
    const next = clone(doc);
    const o = objOf(next, one.layer, one.id);
    const pts = ptsOf(one.layer, o);
    if (isLine(one.layer)) {
      const out = [[pts[0][0], pts[0][1]]];
      for (let i = 1; i < pts.length; i++) {
        const prev = out[i - 1];
        const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
        const len = Math.hypot(dx, dy);
        if (Math.abs(dx) >= Math.abs(dy)) out.push([r2(prev[0] + Math.sign(dx || 1) * len), prev[1]]);
        else out.push([prev[0], r2(prev[1] + Math.sign(dy || 1) * len)]);
      }
      o.pts = out;
      delete o.handles; delete o.hkind;
      return { doc: next, select: sel, message: '已正交化（横平竖直）' };
    }
    // 面：以最长边为朝向做外接矩形
    let bi = 0, bl = -1;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > bl) { bl = L; bi = i; }
    }
    const a = pts[bi], b = pts[(bi + 1) % pts.length];
    const th = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ca = Math.cos(-th), sa = Math.sin(-th);
    const c = polyCentroid(pts);
    let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
    for (const p of pts) {
      const dx = p[0] - c[0], dy = p[1] - c[1];
      const u = dx * ca - dy * sa, v = dx * sa + dy * ca;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    const cb = Math.cos(th), sb = Math.sin(th);
    const rect = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([u, v]) => [r2(c[0] + u * cb - v * sb), r2(c[1] + u * sb + v * cb)]);
    o.poly = rect;
    if (one.layer === 'block') syncBlockDerived(o);
    return { doc: next, select: sel, message: '已方化成矩形' };
  },
};

const pasteOp = {
  id: 'paste', label: '粘贴', hint: '把剪贴板粘到鼠标处（新 id、自动上锁）',
  available(doc, sel, ctx) { return ctx && Array.isArray(ctx.clipboard) && ctx.clipboard.length ? true : '剪贴板是空的（先 Ctrl+C 复制）'; },
  run(doc, sel, ctx) {
    const res = pasteObjects(doc, ctx.clipboard, Array.isArray(ctx.mouse) ? ctx.mouse : null, { offset: ctx.offset || [6, 6] });
    if (!res) return null;
    return { doc: res.doc, select: res.items, lock: res.ids, message: `已粘贴 ${res.ids.length} 个对象` };
  },
};

const reflectOp = {
  id: 'reflect', label: '镜像', hint: '沿选区包围框的长轴 / 短轴翻转（Shift 点 = 换轴）',
  available(doc, sel) { return sel && sel.length ? true : '先选中要镜像的对象'; },
  run(doc, sel, ctx) {
    const b = selectionBounds(doc, sel);
    if (!b) return null;
    const wantShort = ctx && ctx.axis === 'short';
    const longAxis = b.w >= b.h ? 'x' : 'y';           // 长轴方向
    // 沿长轴翻转 = 关于长轴所在直线对称：长轴水平 → 上下翻（y）；长轴竖直 → 左右翻（x）
    let flip;
    if (!wantShort) flip = longAxis === 'x' ? 'y' : 'x';
    else flip = longAxis === 'x' ? 'x' : 'y';
    const next = clone(doc);
    reflectSelectionInPlace(next, sel, flip);
    return { doc: next, select: sel, message: `已镜像（沿${wantShort ? '短' : '长'}轴）` };
  },
};

const reverseOp = {
  id: 'reverse', label: '反向', hint: '把道路 / 河流的顶点顺序倒过来',
  available(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one || !isLine(one.layer)) return '只选一条道路或河流';
    if (!Array.isArray(one.obj.pts) || one.obj.pts.length < 2) return '线至少 2 个点';
    return true;
  },
  run(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one) return null;
    const next = clone(doc);
    const o = objOf(next, one.layer, one.id);
    o.pts = o.pts.slice().reverse();
    if (Array.isArray(o.ws) && o.ws.length === o.pts.length) o.ws = o.ws.slice().reverse();
    if (Array.isArray(o.handles)) {
      o.handles = o.handles.slice().reverse().map((h) => (h ? { ix: h.ox, iy: h.oy, ox: h.ix, oy: h.iy } : null));
    }
    if (Array.isArray(o.hkind)) o.hkind = o.hkind.slice().reverse();
    return { doc: next, select: sel, message: '已反向' };
  },
};

const rotateOp = {
  id: 'rotate', label: '旋转', hint: '绕选区中心旋转 90°（Shift 点 = 反向 90°）',
  available(doc, sel) { return sel && sel.length ? true : '先选中要旋转的对象'; },
  run(doc, sel, ctx) {
    const ang = Number.isFinite(ctx && ctx.angle) ? ctx.angle : -Math.PI / 2;
    const next = clone(doc);
    const n = rotateSelectionInPlace(next, sel, ang);
    if (!n) return null;
    return { doc: next, select: sel, message: `已旋转 ${Math.round(Math.abs(ang) * 180 / Math.PI)}°` };
  },
};

const splitOp = {
  id: 'split', label: '拆分', hint: '线：在选中顶点（或中点）处拆成两条；面：沿长轴切成两块',
  available(doc, sel, ctx) {
    const one = onlyOne(doc, sel);
    if (!one) return '只选一条线或一个面';
    const pts = ptsOf(one.layer, one.obj);
    if (!Array.isArray(pts)) return '这个对象不能拆分';
    if (isLine(one.layer)) {
      if (pts.length < 3) return '线至少 3 个点才能拆（2 点的线拆不开）';
      return true;
    }
    if (isPoly(one.layer)) {
      if (pts.length < 4) return '面至少 4 个点才能拆';
      if (polyAreaAbs(pts) < 4) return '面积太小，无法拆分';
      return true;
    }
    return '只对线 / 面生效（街区 / 房屋）';
  },
  run(doc, sel, ctx) {
    const one = onlyOne(doc, sel);
    if (!one) return null;
    const next = clone(doc);
    const o = objOf(next, one.layer, one.id);
    if (isLine(one.layer)) {
      const pts = o.pts;
      let k = (ctx && Number.isInteger(ctx.activeVertex)) ? ctx.activeVertex : Math.floor(pts.length / 2);
      k = Math.max(1, Math.min(pts.length - 2, k));
      const pts2 = pts.slice(k).map((p) => [p[0], p[1]]);
      const nid = nextObjectId(next, one.layer === 'road' ? 'u-road' : 'u-river');
      const o2 = JSON.parse(JSON.stringify(o));
      o2.id = nid; o2.custom = true;
      o2.pts = pts2;
      if (Array.isArray(o2.ws) && o2.ws.length === o.pts.length) o2.ws = o2.ws.slice(k);
      if (Array.isArray(o.handles)) {
        const hs = o.handles.slice(k);
        o.handles = o.handles.slice(0, k + 1);
        o2.handles = hs;
      }
      o.pts = pts.slice(0, k + 1);
      if (one.layer === 'road') next.layers.roads.push(o2);
      else next.layers.water.rivers.push(o2);
      return { doc: next, select: [{ layer: one.layer, id: one.id }, { layer: one.layer, id: nid }], message: '已拆成两条' };
    }
    // 面：沿最长边方向、过质心切成两半
    const pts = o.poly;
    let bi = 0, bl = -1;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > bl) { bl = L; bi = i; }
    }
    const a = pts[bi], b = pts[(bi + 1) % pts.length];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
    const c = polyCentroid(pts);
    const p1 = clipHalf(pts, c, [nx, ny]);
    const p2 = clipHalf(pts, c, [-nx, -ny]);
    if (p1.length < 3 || p2.length < 3) return null;
    o.poly = p1.map((p) => [r2(p[0]), r2(p[1])]);
    const o2 = JSON.parse(JSON.stringify(o));
    o2.id = nextObjectId(next, 'u-block');
    o2.custom = true;
    o2.poly = p2.map((p) => [r2(p[0]), r2(p[1])]);
    delete o2.estatePlan; delete o2.yardPoly; delete o2.trees; delete o2.well;
    if (one.layer === 'block') { syncBlockDerived(o); syncBlockDerived(o2); next.layers.blocks.push(o2); }
    else {
      // 房屋拆两块：新块回同一个街区
      next.layers.parcels.push(o2);
    }
    return { doc: next, select: [{ layer: one.layer, id: one.id }, { layer: one.layer, id: o2.id }], message: '已拆成两块' };
  },
};

const straightenOp = {
  id: 'straighten', label: '拉直', hint: '把线拉直成首尾两点（去掉中间折点）',
  available(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one || !isLine(one.layer)) return '只选一条道路或河流';
    if (!Array.isArray(one.obj.pts) || one.obj.pts.length < 3) return '线至少 3 个点才需要拉直';
    return true;
  },
  run(doc, sel) {
    const one = onlyOne(doc, sel);
    if (!one) return null;
    const next = clone(doc);
    const o = objOf(next, one.layer, one.id);
    const a = o.pts[0], b = o.pts[o.pts.length - 1];
    o.pts = [[a[0], a[1]], [b[0], b[1]]];
    if (Array.isArray(o.ws)) o.ws = [o.ws[0], o.ws[o.ws.length - 1]];
    delete o.handles; delete o.hkind;
    return { doc: next, select: sel, message: '已拉直' };
  },
};

export const CITY_OPS = [
  circularize, continueOp, copyOp, deleteOp, disconnectOp, mergeOp, moveOp,
  orthogonalizeOp, pasteOp, reflectOp, reverseOp, rotateOp, splitOp, straightenOp,
];

export const CITY_OP_IDS = CITY_OPS.map((o) => o.id);

export function getOp(id) { return CITY_OPS.find((o) => o.id === id) || null; }

/** 可用性表：{ [opId]: true | '原因' }（操作条按选中动态启用） */
export function opsAvailability(doc, sel, ctx = {}) {
  const out = {};
  for (const op of CITY_OPS) {
    try { out[op.id] = op.available(doc, sel, ctx); } catch (e) { out[op.id] = `出错：${(e && e.message) || e}`; }
  }
  return out;
}

/** 执行一个操作；返回 null（不可用 / 没改）或结果对象 */
export function runOp(id, doc, sel, ctx = {}) {
  const op = getOp(id);
  if (!op) return null;
  const ok = op.available(doc, sel, ctx);
  if (ok !== true) return null;
  return op.run(doc, sel, ctx);
}

export { pointInPoly };
