/**
 * cityLock.js —— 城市锁定 + 重生成合并（硬锁）的纯函数模块
 *
 * 纪律（筹划 q9 B / q17 A）：
 *   - 锁住的对象 / 图层 / 街区，重生成时不挪、不删、不改；
 *   - 绕不开就“留空并在图上标出”（生成结果里冲突的位置不硬塞东西，写进 meta.regen.conflicts 给渲染层画标记）；
 *   - 不弹逐条冲突问答；解锁后可再生成。
 *
 * 无 DOM / store / IPC 依赖；不 import cityDoc（只吃文档对象），避免与 cityDoc → cityLock 循环。
 */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const uniqStr = (arr) => {
  const out = [];
  const seen = new Set();
  for (const v of Array.isArray(arr) ? arr : []) {
    if (typeof v !== 'string' || !v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
};

/** 锁定字段形状：{ layers: [层名], objects: [对象 id], blocks: [街区 id] } */
export function emptyLocks() {
  return { layers: [], objects: [], blocks: [] };
}

export function normalizeLocks(raw) {
  if (!isObj(raw)) return emptyLocks();
  return {
    layers: uniqStr(raw.layers),
    objects: uniqStr(raw.objects),
    blocks: uniqStr(raw.blocks),
  };
}

export function locksCount(locks) {
  const l = normalizeLocks(locks);
  return { layers: l.layers.length, objects: l.objects.length, blocks: l.blocks.length, total: l.layers.length + l.objects.length + l.blocks.length };
}

export function isLayerLocked(locks, layer) {
  return normalizeLocks(locks).layers.includes(layer);
}
export function isObjectLocked(locks, id) {
  return normalizeLocks(locks).objects.includes(id);
}
export function isBlockLocked(locks, id) {
  const l = normalizeLocks(locks);
  return l.blocks.includes(id) || l.objects.includes(id);
}

/** 不可变地加/解锁（kind: 'layers' | 'objects' | 'blocks'）→ 返回新 locks */
export function setLock(locks, kind, id, on) {
  const base = normalizeLocks(locks);
  if (!['layers', 'objects', 'blocks'].includes(kind) || typeof id !== 'string' || !id) return base;
  const cur = new Set(base[kind]);
  if (on) cur.add(id); else cur.delete(id);
  return { ...base, [kind]: Array.from(cur) };
}

/** 解锁全部（返回空 locks） */
export function clearLocks() { return emptyLocks(); }

// ── 几何小工具（只给锁定/合并/编辑用，避免再拉一份大依赖）────────────────

export function polyBBox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly || []) {
    if (!Array.isArray(p)) continue;
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1 };
}
export function polyCentroid(poly) {
  if (!Array.isArray(poly) || !poly.length) return [0, 0];
  if (poly.length === 2) return [(poly[0][0] + poly[1][0]) / 2, (poly[0][1] + poly[1][1]) / 2];
  let sx = 0, sy = 0;
  for (const p of poly) { sx += p[0]; sy += p[1]; }
  return [sx / poly.length, sy / poly.length];
}
export function pointInPoly(poly, x, y) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (((a[1] > y) !== (b[1] > y)) && (x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])) inside = !inside;
  }
  return inside;
}
function orient(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
export function segmentsIntersect(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  const on = (p, q, r) => Math.min(p[0], r[0]) - 1e-9 <= q[0] && q[0] <= Math.max(p[0], r[0]) + 1e-9
    && Math.min(p[1], r[1]) - 1e-9 <= q[1] && q[1] <= Math.max(p[1], r[1]) + 1e-9;
  if (Math.abs(o1) < 1e-9 && on(a, c, b)) return true;
  if (Math.abs(o2) < 1e-9 && on(a, d, b)) return true;
  if (Math.abs(o3) < 1e-9 && on(c, a, d)) return true;
  if (Math.abs(o4) < 1e-9 && on(c, b, d)) return true;
  return false;
}

/** 两个多边形是否重叠（bbox + 顶点落入 + 边相交；够编辑/锁定用） */
export function polysOverlap(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 3 || b.length < 3) return false;
  const ba = polyBBox(a), bb = polyBBox(b);
  if (ba.x1 < bb.x0 || bb.x1 < ba.x0 || ba.y1 < bb.y0 || bb.y1 < ba.y0) return false;
  const ca = polyCentroid(a), cb = polyCentroid(b);
  if (pointInPoly(b, ca[0], ca[1]) || pointInPoly(a, cb[0], cb[1])) return true;
  for (const p of a) if (pointInPoly(b, p[0], p[1])) return true;
  for (const p of b) if (pointInPoly(a, p[0], p[1])) return true;
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i], a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j], b2 = b[(j + 1) % b.length];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

/** 折线是否穿入多边形内部（采样 + 边相交；穿入即视为绕不开） */
export function polylineHitsPoly(pts, poly) {
  if (!Array.isArray(pts) || pts.length < 2 || !Array.isArray(poly) || poly.length < 3) return false;
  const bb = polyBBox(poly);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const segMaxX = Math.max(a[0], b[0]), segMinX = Math.min(a[0], b[0]);
    const segMaxY = Math.max(a[1], b[1]), segMinY = Math.min(a[1], b[1]);
    if (segMaxX < bb.x0 || segMinX > bb.x1 || segMaxY < bb.y0 || segMinY > bb.y1) continue;
    for (let t = 0; t <= 1.0001; t += 0.25) {
      const x = a[0] + (b[0] - a[0]) * Math.min(1, t), y = a[1] + (b[1] - a[1]) * Math.min(1, t);
      if (pointInPoly(poly, x, y)) return true;
    }
    for (let j = 0; j < poly.length; j++) {
      if (segmentsIntersect(a, b, poly[j], poly[(j + 1) % poly.length])) return true;
    }
  }
  return false;
}

// ── 硬锁合并 ──────────────────────────────────────────────────────────────

const LAYER_KEYS = ['roads', 'blocks', 'parcels', 'landmarks', 'pois', 'walls', 'labels', 'districts', 'bridges'];

/**
 * 按锁定把「新生成的城」合并进「旧城」：
 *   - locks.layers 里的层整层保留旧值；
 *   - locks.blocks（或 locks.objects 里的 block id）的街区 + 其宗地保留旧值；
 *     新结果里与锁定街区重叠的 block / 落在其内的 parcel / 穿入的 road 丢掉并记冲突标记（留空）；
 *   - locks.objects 里的对象保留旧值；parcel 级锁定也会挡住重叠的新宗地。
 * @param {object} oldDoc 生成前的城市（含手改/锁定对象）
 * @param {object} newDoc 新参数生成的城市
 * @param {object} locks { layers, objects, blocks }
 * @returns {{ doc: object, report: object }}
 */
export function mergeRegenerated(oldDoc, newDoc, locks) {
  const lk = normalizeLocks(locks);
  const out = clone(newDoc);
  const old = isObj(oldDoc) ? oldDoc : { layers: {} };
  const OL = old.layers || {};
  const L = out.layers || (out.layers = {});
  const conflicts = [];
  const removed = { blocks: 0, parcels: 0, roads: 0, pois: 0, labels: 0 };
  const preserved = { layers: [], objects: 0, blocks: 0, parcels: 0, roads: 0 };
  const lockedLayer = new Set(lk.layers);
  const lockedObj = new Set(lk.objects);

  // 1) 整层锁定
  for (const k of LAYER_KEYS) {
    if (lockedLayer.has(k) && Array.isArray(OL[k])) {
      L[k] = clone(OL[k]);
      preserved.layers.push(k);
    }
  }
  for (const k of ['water', 'country', 'street', 'palace', 'suburb']) {
    if (lockedLayer.has(k) && OL[k] !== undefined) {
      L[k] = clone(OL[k]);
      preserved.layers.push(k);
    }
  }
  // 街区层锁 → 宗地也一起保留（街区几何变了宗地对不上，直接整套保留）
  if (lockedLayer.has('blocks') && Array.isArray(OL.parcels) && !lockedLayer.has('parcels')) {
    L.parcels = clone(OL.parcels);
    preserved.layers.push('parcels');
  }

  // 2) 锁定街区：保留旧 block + 旧 parcels
  const lockedBlockIds = new Set(lk.blocks);
  for (const id of lk.objects) {
    if ((OL.blocks || []).some((b) => b && b.id === id)) lockedBlockIds.add(id);
    if ((OL.parcels || []).some((p) => p && p.id === id)) lockedBlockIds.add(id);
  }
  const oldBlocks = (OL.blocks || []).filter((b) => b && lockedBlockIds.has(b.id) && !lockedLayer.has('blocks'));
  const oldBlockPolys = [];
  const oldBlockIdSet = new Set();
  if (oldBlocks.length) {
    const keptBlocks = Array.isArray(L.blocks) ? L.blocks.slice() : [];
    for (const ob of oldBlocks) {
      if (!ob.poly || !Array.isArray(ob.poly)) continue;
      oldBlockPolys.push(ob);
      oldBlockIdSet.add(ob.id);
      // 移除新结果里与锁定街区重叠的其他 block
      const nextBlocks = [];
      for (const nb of keptBlocks) {
        if (!nb) continue;
        if (nb.id === ob.id) continue;
        if (Array.isArray(nb.poly) && polysOverlap(nb.poly, ob.poly)) {
          conflicts.push({ x: polyCentroid(nb.poly)[0], y: polyCentroid(nb.poly)[1], kind: 'block', r: Math.max(8, Math.min(26, Math.sqrt(nb.area || 200) * 0.5)), label: '锁定街区占位' });
          removed.blocks += 1;
          continue;
        }
        nextBlocks.push(nb);
      }
      keptBlocks.length = 0;
      for (const nb of nextBlocks) keptBlocks.push(nb);
      if (!keptBlocks.some((b) => b && b.id === ob.id)) keptBlocks.push(clone(ob));
      preserved.blocks += 1;
    }
    L.blocks = keptBlocks;
  }
  // 宗地：锁定街区的旧宗地全部恢复；新宗地里落在锁定街区内/重叠的丢掉
  if (oldBlockIdSet.size && Array.isArray(OL.parcels)) {
    const oldP = OL.parcels.filter((p) => p && oldBlockIdSet.has(p.blockId));
    const oldPIds = new Set(oldP.map((p) => p.id));
    let nextP = (Array.isArray(L.parcels) ? L.parcels : []).filter((p) => {
      if (!p) return false;
      if (oldPIds.has(p.id)) return false;
      if (oldBlockIdSet.has(p.blockId)) return false;
      const c = polyCentroid(p.poly);
      for (const ob of oldBlockPolys) {
        if (pointInPoly(ob.poly, c[0], c[1]) || (Array.isArray(p.poly) && polysOverlap(p.poly, ob.poly))) {
          removed.parcels += 1;
          return false;
        }
      }
      return true;
    });
    nextP = nextP.concat(clone(oldP));
    L.parcels = nextP;
    preserved.parcels += oldP.length;
    // POI / 标注：挂在被移除街区上的新条目一并丢掉（旧条目后面按锁定/归属恢复）
    if (Array.isArray(L.pois)) {
      L.pois = L.pois.filter((p) => {
        if (!p || !p.blockId) return true;
        if (oldBlockIdSet.has(p.blockId)) { removed.pois += 1; return false; }
        return true;
      });
    }
    // 道路：穿入锁定街区的整条丢掉并标出（硬锁：绕不开就留空）
    if (Array.isArray(L.roads)) {
      L.roads = L.roads.filter((r) => {
        if (!r || !Array.isArray(r.pts)) return false;
        for (const ob of oldBlockPolys) {
          if (polylineHitsPoly(r.pts, ob.poly)) {
            removed.roads += 1;
            const c = polyCentroid(r.pts);
            conflicts.push({ x: c[0], y: c[1], kind: 'road', r: 10, label: '道路改线绕不开锁定街区' });
            return false;
          }
        }
        return true;
      });
    }
  }

  // 2.5) 水系（rivers / lakes 不在 LAYER_KEYS 数组里）与城门（wall.gates[].gid）的锁定对象保留
  {
    const oldWater = OL.water || {};
    const oldR = (oldWater.rivers || []).filter((r) => r && lockedObj.has(r.id));
    const oldLk = (oldWater.lakes || []).filter((l) => l && lockedObj.has(l.id));
    if ((oldR.length || oldLk.length) && !lockedLayer.has('water')) {
      const Lw = L.water || (L.water = { rivers: [], lakes: [], tributaries: [] });
      const rIds = new Set(oldR.map((r) => r.id));
      const lIds = new Set(oldLk.map((l) => l.id));
      Lw.rivers = (Lw.rivers || []).filter((r) => r && !rIds.has(r.id)).concat(clone(oldR));
      Lw.lakes = (Lw.lakes || []).filter((l) => l && !lIds.has(l.id)).concat(clone(oldLk));
      preserved.objects += oldR.length + oldLk.length;
    }
    const oldWalls = Array.isArray(OL.walls) ? OL.walls : [];
    const oldGates = [];
    for (const w of oldWalls) for (const g of w && Array.isArray(w.gates) ? w.gates : []) {
      if (g && lockedObj.has(g.gid || `${w.id}:gate`)) oldGates.push({ g, wall: w });
    }
    if (oldGates.length && !lockedLayer.has('walls')) {
      let nw = (L.walls || [])[0];
      if (!nw) {
        // 新结果没有城墙（如切到现代城）→ 锁定的旧墙/城门整段保留，避免城门无处安放
        const w = oldGates[0].wall;
        L.walls = [clone(w)];
        nw = L.walls[0];
      }
      const gids = new Set(oldGates.map((x) => x.g.gid || `${x.wall.id}:gate`));
      nw.gates = (nw.gates || []).filter((g) => !g || !gids.has(g.gid || `${nw.id}:gate`)).concat(clone(oldGates.map((x) => x.g)));
      preserved.objects += oldGates.length;
    }
  }

  // 3) 锁定的单对象（逐层数组替换/追加；宗地锁定还挡重叠新宗地）
  for (const k of LAYER_KEYS) {
    if (!Array.isArray(OL[k])) continue;
    const oldItems = OL[k].filter((it) => it && lockedObj.has(it.id));
    if (!oldItems.length) continue;
    const oldIds = new Set(oldItems.map((it) => it.id));
    if (lockedLayer.has(k)) continue; // 整层已保留
    let next = Array.isArray(L[k]) ? L[k] : [];
    next = next.filter((it) => {
      if (!it) return false;
      if (oldIds.has(it.id)) return false;
      if (k === 'parcels' && Array.isArray(it.poly)) {
        for (const op of oldItems) {
          if (Array.isArray(op.poly) && polysOverlap(it.poly, op.poly)) {
            removed.parcels += 1;
            const c = polyCentroid(it.poly);
            conflicts.push({ x: c[0], y: c[1], kind: 'parcel', r: 6, label: '锁定房屋占位' });
            return false;
          }
        }
      }
      return true;
    });
    for (const it of oldItems) {
      next.push(clone(it));
      preserved.objects += 1;
      if (k === 'roads') preserved.roads += 1;
    }
    L[k] = next;
  }

  // 4) 时代/参数换了但锁定层是旧层时，保持数组不混；把合并结果写回文档
  out.locks = lk;
  out.meta = isObj(out.meta) ? out.meta : {};
  out.meta.regen = {
    conflicts: conflicts.slice(0, 200),
    removed,
    preserved,
    conflictCount: conflicts.length,
  };
  return { doc: out, report: out.meta.regen };
}
