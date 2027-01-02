/**
 * cityBlocks.js —— 街区围合面局部重算 + 街区内部重抽
 *
 * 口径（筹划 q12 A / q13 A）：
 *   - 街区 = 路网围合面；改路（画 / 删 / 拖 / 改顶点）后只在受影响范围重算 poly / center / area 与 blockId 归属；
 *   - 不做全城重算；锁住的街区不动（冲突写进 meta.regen.conflicts → 图上标橙，备份由调用方负责）；
 *   - 局部重抽只动选中街区内部（parcelsOf / parcelSeedOf），路网 / 街区边 / 水系 / 城墙不动；锁住的宗地保留。
 */
import { parcelsOf, parcelSeedOf } from './cityParcels.js';
import { polyArea } from './cityPlan.js';
import { polyCentroid, pointInPoly, polysOverlap, isBlockLocked, isObjectLocked } from './cityLock.js';
import { nextObjectId } from './cityEdit.js';

const r2 = (v) => Math.round(v * 100) / 100;
const clone = (v) => JSON.parse(JSON.stringify(v));

function bboxOf(pts) {
  let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
  for (const p of pts || []) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  return x0 <= x1 ? { x0, y0, x1, y1 } : null;
}
function boxesIntersect(a, b) { return !(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0); }
function segsIntersectBox(a, b, box) {
  // 端点在框内或线段穿过框（bbox 粗判 + 端点/中点采样）
  if ((a[0] >= box.x0 && a[0] <= box.x1 && a[1] >= box.y0 && a[1] <= box.y1)) return true;
  if ((b[0] >= box.x0 && b[0] <= box.x1 && b[1] >= box.y0 && b[1] <= box.y1)) return true;
  const sb = bboxOf([a, b]);
  if (!boxesIntersect(sb, box)) return false;
  // 采样 5 点足够（局部窗口是矩形、道路密采样）
  for (let k = 1; k < 5; k++) {
    const t = k / 5;
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    if (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) return true;
  }
  return false;
}
function lineTouchesBox(pts, box) {
  for (let i = 0; i + 1 < (pts || []).length; i++) if (segsIntersectBox(pts[i], pts[i + 1], box)) return true;
  return false;
}

/** 平面图求面：lines = [[ [x,y], ... ], ...]（文档米）→ [{poly, center, area}]（只留有界面） */
export function buildFacesFromLines(lines, opts = {}) {
  const eps = Number(opts.eps) > 0 ? Number(opts.eps) : 0.06;
  const minArea = Number(opts.minArea) > 0 ? Number(opts.minArea) : 2;
  const segs = [];
  for (const ln of lines || []) {
    if (!Array.isArray(ln) || ln.length < 2) continue;
    for (let i = 0; i + 1 < ln.length; i++) {
      const a = ln[i], b = ln[i + 1];
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4) continue;
      segs.push({ a: [a[0], a[1]], b: [b[0], b[1]], ts: null });
    }
  }
  const N = segs.length;
  if (N < 3) return [];
  const CELL = 8;
  const gkey = (gx, gy) => gx * 100003 + gy;
  const grid = new Map();
  const addToGrid = (s, i) => {
    const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - 0.2) / CELL), x1 = Math.floor((Math.max(s.a[0], s.b[0]) + 0.2) / CELL);
    const y0 = Math.floor((Math.min(s.a[1], s.b[1]) - 0.2) / CELL), y1 = Math.floor((Math.max(s.a[1], s.b[1]) + 0.2) / CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const k = gkey(gx, gy);
      let arr = grid.get(k);
      if (!arr) grid.set(k, (arr = []));
      arr.push(i);
    }
  };
  segs.forEach((s, i) => addToGrid(s, i));
  // 两两求交（只处理真正相交/贴靠的：容差 eps）
  for (let i = 0; i < N; i++) {
    const s = segs[i];
    const rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1];
    const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - eps) / CELL), x1 = Math.floor((Math.max(s.a[0], s.b[0]) + eps) / CELL);
    const y0 = Math.floor((Math.min(s.a[1], s.b[1]) - eps) / CELL), y1 = Math.floor((Math.max(s.a[1], s.b[1]) + eps) / CELL);
    const seen = new Set();
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const arr = grid.get(gkey(gx, gy));
      if (!arr) continue;
      for (const j of arr) {
        if (j <= i || seen.has(j)) continue;
        seen.add(j);
        const t = segs[j];
        const sx = t.b[0] - t.a[0], sy = t.b[1] - t.a[1];
        const den = rx * sy - ry * sx;
        const qx = t.a[0] - s.a[0], qy = t.a[1] - s.a[1];
        if (Math.abs(den) < 1e-12) {
          // 平行：端点贴靠也算（把对方端点参数记进来）
          for (const p of [t.a, t.b]) {
            const L2 = rx * rx + ry * ry || 1;
            const u = ((p[0] - s.a[0]) * rx + (p[1] - s.a[1]) * ry) / L2;
            if (u > 0 && u < 1 && Math.abs((p[0] - s.a[0]) * ry - (p[1] - s.a[1]) * rx) / Math.sqrt(L2) <= eps) {
              if (!s.ts) s.ts = [0, 1];
              s.ts.push(Math.max(0, Math.min(1, u)));
            }
          }
          continue;
        }
        const u = (qx * sy - qy * sx) / den;
        const v = (qx * ry - qy * rx) / den;
        const tu = eps / Math.max(1e-9, Math.hypot(rx, ry));
        const tv = eps / Math.max(1e-9, Math.hypot(sx, sy));
        if (u >= -tu && u <= 1 + tu && v >= -tv && v <= 1 + tv) {
          if (!s.ts) s.ts = [0, 1];
          if (!t.ts) t.ts = [0, 1];
          s.ts.push(Math.max(0, Math.min(1, u)));
          t.ts.push(Math.max(0, Math.min(1, v)));
        }
      }
    }
  }
  // 节点（eps 合并）
  const nodes = [];
  const nodeGrid = new Map();
  const NG = 2;
  const getNode = (x, y) => {
    const gx = Math.floor(x / NG), gy = Math.floor(y / NG);
    let best = -1, bd = eps * eps;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const arr = nodeGrid.get(gkey(gx + dx, gy + dy));
      if (!arr) continue;
      for (const i of arr) {
        const q = nodes[i];
        const d = (q[0] - x) * (q[0] - x) + (q[1] - y) * (q[1] - y);
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best >= 0) return best;
    const id = nodes.length;
    nodes.push([x, y]);
    const k = gkey(gx, gy);
    let arr = nodeGrid.get(k);
    if (!arr) nodeGrid.set(k, (arr = []));
    arr.push(id);
    return id;
  };
  const edges = [];
  const edgeSeen = new Set();
  const EKEY = (a, b) => (a < b ? a * 1048576 + b : b * 1048576 + a);
  const addEdge = (a, b) => {
    if (a === b) return;
    const k = EKEY(a, b);
    if (edgeSeen.has(k)) return;
    edgeSeen.add(k);
    edges.push([a, b]);
  };
  for (const s of segs) {
    const ts = s.ts || [0, 1];
    ts.sort((a, b) => a - b);
    let prev = -1;
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k];
      if (k > 0 && t - ts[k - 1] < 1e-7) continue;
      const id = getNode(s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t);
      if (prev >= 0) addEdge(prev, id);
      prev = id;
    }
  }
  // 邻接 + 按角度排序 → 半边走面
  const adj = nodes.map(() => []);
  for (const [u, v] of edges) { adj[u].push(v); adj[v].push(u); }
  const pos = adj.map((list, u) => {
    const ang = new Map();
    for (const v of list) ang.set(v, Math.atan2(nodes[v][1] - nodes[u][1], nodes[v][0] - nodes[u][0]));
    list.sort((a, b) => ang.get(a) - ang.get(b));
    const m = new Map();
    list.forEach((v, i) => m.set(v, i));
    return m;
  });
  const visited = new Set();
  const faces = [];
  for (let u0 = 0; u0 < nodes.length; u0++) {
    for (const v0 of adj[u0]) {
      if (visited.has(u0 * 1048576 + v0)) continue;
      const poly = [];
      let a = u0, b = v0, ok = true, guard = 0;
      while (true) {
        const key = a * 1048576 + b;
        if (visited.has(key)) { if (a === u0 && b === v0) break; ok = false; break; }
        visited.add(key);
        poly.push(nodes[a]);
        const list = adj[b];
        const idx = pos[b].get(a);
        if (idx === undefined || !list.length) { ok = false; break; }
        const nxt = list[(idx - 1 + list.length) % list.length];
        a = b; b = nxt;
        if (++guard > 200000) { ok = false; break; }
        if (a === u0 && b === v0) break;
      }
      if (!ok || poly.length < 3) continue;
      let sa = 0;
      for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; sa += p[0] * q[1] - q[0] * p[1]; }
      if (sa <= 0) continue;
      const simp = simplifyFace(poly, 0.05);
      if (simp.length < 3) continue;
      const area = polyArea(simp);
      if (area < minArea) continue;
      const c = polyCentroid(simp);
      faces.push({ poly: simp.map((p) => [r2(p[0]), r2(p[1])]), center: [r2(c[0]), r2(c[1])], area: Math.round(area) });
    }
  }
  return faces;
}

function simplifyFace(poly, tol) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[(i - 1 + n) % n], b = poly[i], c = poly[(i + 1) % n];
    const abx = b[0] - a[0], aby = b[1] - a[1];
    const bcx = c[0] - b[0], bcy = c[1] - b[1];
    const cross = Math.abs(abx * bcy - aby * bcx);
    const L = Math.hypot(abx, aby) || 1;
    if (cross / L <= tol && (abx * bcx + aby * bcy) >= 0) continue;   // 共线中间点
    out.push([b[0], b[1]]);
  }
  return out.length >= 3 ? out : poly.slice();
}

function conflictsOf(doc) {
  const r = doc && doc.meta && doc.meta.regen && Array.isArray(doc.meta.regen.conflicts) ? doc.meta.regen.conflicts : [];
  return r.slice();
}
function setConflicts(doc, list) {
  doc.meta = doc.meta || {};
  doc.meta.regen = { ...(doc.meta.regen || {}), conflicts: list.slice(0, 200) };
}

/**
 * 改路后局部重算围合面：只处理 changedRoads 的包围盒外扩 margin 的区域。
 * @param {object} doc
 * @param {string[]|string} roadIds 改过的道路 id（新画 / 删 / 拖 / 改顶点后都调这里）
 * @returns {{doc, report:{updated,created,removed,conflicts,parcelsReassigned}}}
 */
export function recomputeBlocksNearRoads(doc, roadIds, opts = {}) {
  const margin = Number(opts.margin) > 0 ? Number(opts.margin) : 42;
  const locks = (doc && doc.locks) || {};
  let cur = doc;
  let report = { updated: 0, created: 0, removed: 0, conflicts: 0, parcelsReassigned: 0 };
  const ids = Array.isArray(roadIds) ? roadIds : [roadIds];
  for (const rid of ids) {
    const road = ((cur.layers && cur.layers.roads) || []).find((r) => r && r.id === rid);
    if (!road || !Array.isArray(road.pts) || road.pts.length < 2) continue;
    const rb = bboxOf(road.pts);
    if (!rb) continue;
    const res = recomputeRegion(cur, rb, road.pts, locks, margin, opts);
    cur = res.doc;
    report = {
      updated: report.updated + res.report.updated,
      created: report.created + res.report.created,
      removed: report.removed + res.report.removed,
      conflicts: report.conflicts + res.report.conflicts,
      parcelsReassigned: report.parcelsReassigned + res.report.parcelsReassigned,
    };
  }
  return { doc: cur, report };
}

function segHitsPoly(a, b, poly) {
  if (pointInPoly(poly, a[0], a[1]) || pointInPoly(poly, b[0], b[1])) return true;
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i], d = poly[(i + 1) % poly.length];
    const r1 = b[0] - a[0], r2 = b[1] - a[1], s1 = d[0] - c[0], s2 = d[1] - c[1];
    const den = r1 * s2 - r2 * s1;
    if (Math.abs(den) < 1e-12) continue;
    const qx = c[0] - a[0], qy = c[1] - a[1];
    const u = (qx * s2 - qy * s1) / den, v = (qx * r2 - qy * r1) / den;
    if (u >= -1e-9 && u <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9) return true;
  }
  return false;
}
function lineHitsPoly(pts, poly) {
  for (let i = 0; i + 1 < (pts || []).length; i++) if (segHitsPoly(pts[i], pts[i + 1], poly)) return true;
  return false;
}

function recomputeRegion(doc, rb, roadPts, locks, margin, opts) {
  const next = clone(doc);
  const report = { updated: 0, created: 0, removed: 0, conflicts: 0, parcelsReassigned: 0 };
  const L = next.layers || {};
  const box = { x0: rb.x0 - margin, y0: rb.y0 - margin, x1: rb.x1 + margin, y1: rb.y1 + margin };
  const lines = [];
  for (const r of L.roads || []) {
    if (r && Array.isArray(r.pts) && lineTouchesBox(r.pts, box)) lines.push(r.pts);
  }
  if (lines.length < 3) return { doc, report };
  const faces = buildFacesFromLines(lines, { minArea: 2 });
  if (!faces.length) return { doc, report };
  // 受影响面：新路穿过 / 落在面内的面
  const affFaces = faces.filter((f) => lineHitsPoly(roadPts, f.poly));
  if (!affFaces.length) return { doc, report };
  const roadBox = { x0: rb.x0 - 1.5, y0: rb.y0 - 1.5, x1: rb.x1 + 1.5, y1: rb.y1 + 1.5 };
  const blocks = L.blocks || [];
  const regionBlocks = blocks.filter((b) => b && Array.isArray(b.poly) && (
    lineHitsPoly(roadPts, b.poly) || polysOverlap(b.poly, roadBox) || affFaces.some((f) => pointInPoly(f.poly, polyCentroid(b.poly)[0], polyCentroid(b.poly)[1]))
  ));
  const used = new Set();
  const faceToBlock = new Map();
  for (const b of regionBlocks) {
    if (isBlockLocked(locks, b.id)) continue;
    const bc = polyCentroid(b.poly);
    const fi = affFaces.findIndex((f) => pointInPoly(f.poly, bc[0], bc[1]));
    if (fi >= 0 && !used.has(fi)) {
      used.add(fi);
      faceToBlock.set(fi, b.id);
      const f = affFaces[fi];
      b.poly = f.poly; b.center = f.center; b.area = f.area;
      if (Array.isArray(b.yardPoly) && !b.yardPoly.every((p) => pointInPoly(f.poly, p[0], p[1]))) delete b.yardPoly;
      if (Array.isArray(b.trees)) b.trees = b.trees.filter((t) => pointInPoly(f.poly, t[0], t[1]));
      report.updated++;
    }
  }
  // 新面 → 新街区；锁定街区与新面重叠 → 冲突标记（橙色斜线）
  const conflicts = conflictsOf(next).filter((c) => !(c && c.x >= box.x0 && c.x <= box.x1 && c.y >= box.y0 && c.y <= box.y1));
  for (let fi = 0; fi < affFaces.length; fi++) {
    if (used.has(fi)) continue;
    const f = affFaces[fi];
    const lockedHit = regionBlocks.find((b) => isBlockLocked(locks, b.id) && (polysOverlap(b.poly, f.poly) || pointInPoly(f.poly, polyCentroid(b.poly)[0], polyCentroid(b.poly)[1])));
    if (lockedHit) {
      conflicts.push({ x: f.center[0], y: f.center[1], kind: 'block', r: Math.max(8, Math.min(26, Math.sqrt(f.area) * 0.5)), label: '锁定街区与新路网冲突（留空）' });
      report.conflicts++;
      continue;
    }
    const nid = nextObjectId(next, 'u-block');
    // 改路重算出来的街区是派生面（不是手画对象）：不标 custom（总览里算“生成”，重生成照常重算）
    const nb = { id: nid, poly: f.poly, center: f.center, area: f.area, tone: 0, dens: 0.5, cover: 'built', use: 'res' };
    blocks.push(nb);
    faceToBlock.set(fi, nid);
    report.created++;
  }
  // 受影响的旧街区（没匹配上新面的）→ 删（锁定街区除外）
  const keptIds = new Set([...faceToBlock.values()]);
  for (const b of regionBlocks) {
    if (keptIds.has(b.id)) continue;
    if (isBlockLocked(locks, b.id)) {
      const c = polyCentroid(b.poly);
      conflicts.push({ x: c[0], y: c[1], kind: 'block', r: 12, label: '锁定街区占位' });
      report.conflicts++;
      continue;
    }
    L.blocks = (L.blocks || []).filter((x) => x && x.id !== b.id);
    report.removed++;
  }
  // 宗地 / POI 归属重算（只动受影响街区名下的）
  const blockIds = new Set([...regionBlocks.map((b) => b.id), ...keptIds]);
  const reassign = (x, y) => {
    for (let fi = 0; fi < faces.length; fi++) if (pointInPoly(faces[fi].poly, x, y)) {
      if (faceToBlock.has(fi)) return faceToBlock.get(fi);
      const old = (L.blocks || []).find((b) => b && Array.isArray(b.poly) && pointInPoly(b.poly, x, y));
      if (old) return old.id;
    }
    return '';
  };
  for (const p of L.parcels || []) {
    if (!p || !Array.isArray(p.poly)) continue;
    if (!blockIds.has(p.blockId)) continue;
    const c = polyCentroid(p.poly);
    const nid = reassign(c[0], c[1]);
    if (nid && nid !== p.blockId) { p.blockId = nid; report.parcelsReassigned++; }
  }
  for (const pt of L.pois || []) {
    if (!pt || !Number.isFinite(pt.x) || !blockIds.has(pt.blockId)) continue;
    const nid = reassign(pt.x, pt.y);
    if (nid) pt.blockId = nid;
  }
  setConflicts(next, conflicts);
  return { doc: next, report };
}

/**
 * 街区内部重抽：只重抽选中街区内部的宗地（房屋），路网 / 街区边 / 水系 / 城墙不动。
 * @param {object} doc
 * @param {string} blockId
 * @param {{seed?:number, keepLocked?:boolean}} opts
 * @returns {{doc, count:number, seed:number}|null}
 */
export function rerollBlock(doc, blockId, opts = {}) {
  const locks = (doc && doc.locks) || {};
  const b = ((doc.layers && doc.layers.blocks) || []).find((x) => x && x.id === blockId);
  if (!b || !Array.isArray(b.poly) || b.poly.length < 3) return null;
  if (isBlockLocked(locks, blockId)) return null;
  const next = clone(doc);
  const blk = (next.layers.blocks || []).find((x) => x && x.id === blockId);
  const proto = (next.meta && next.meta.proto) || {};
  const S = Number(proto.scale) > 0 ? Number(proto.scale) : 1;
  const origin = Array.isArray(proto.origin) ? proto.origin : [820, 560];
  // 文档米 ↔ 原型 px（与 cityProto 的 T 互逆：x_px = x/S + ox，y_px = oy − y/S）
  const toPx = (p) => [p[0] / S + origin[0], origin[1] - p[1] / S];
  const toM = (p) => [r2((p[0] - origin[0]) * S), r2(-(p[1] - origin[1]) * S)];
  const polyPx = blk.poly.map(toPx);
  const c = Array.isArray(blk.center) && blk.center.length === 2 ? blk.center : polyCentroid(blk.poly);
  const cPx = toPx(c);
  const prevSeed = Number.isFinite(blk.rerollSeed) ? blk.rerollSeed : parcelSeedOf(c[0], c[1]);
  const seed = Number.isFinite(opts.seed) ? opts.seed : prevSeed + 1;
  const dens = Number.isFinite(blk.dens) ? blk.dens : 0.6;
  const oldParcels = (next.layers.parcels || []).filter((p) => p && p.blockId === blockId);
  const keepLocked = opts.keepLocked !== false;
  const lockedParcels = keepLocked ? oldParcels.filter((p) => isObjectLocked(locks, p.id)) : [];
  // 现代（平顶楼）街区：宗地大、栋数少 —— 用小地块重排会把 5 栋抽成上百栋。
  // 这类街区改成“重抽每栋的层数 / 色调”（栋数不变、锁定宗地不动），仍是一条撤销。
  const flatN = oldParcels.filter((p) => p.flat).length;
  if (oldParcels.length && flatN * 2 > oldParcels.length) {
    const h01 = (a, b, c) => {
      let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x165667b1, 0xc2b2ae35) ^ Math.imul(c + 0x27d4eb2f, 0x27d4eb2f);
      x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12;
      return (x >>> 0) / 4294967296;
    };
    let count = 0;
    for (let i = 0; i < oldParcels.length; i++) {
      const p = oldParcels[i];
      if (keepLocked && isObjectLocked(locks, p.id)) continue;
      const h = h01(seed, i, 1203);
      const f0 = Number(p.floors) > 0 ? Number(p.floors) : 6;
      p.floors = Math.max(2, Math.min(64, Math.round(f0 * (0.55 + h * 1.1))));
      p.tone = ((Number(p.tone) || 0) + 1 + (seed % 3)) % 3;
      count++;
    }
    blk.rerollSeed = seed;
    delete blk.vacant; delete blk.grow;
    blk.seed = seed;
    return { doc: next, count, seed, mode: 'restyle' };
  }
  // 老城：按原宗地数挑一个临街面宽倍率（lotW），重抽后的栋数与原街区相近（不把大街区抽空、不把小街区塞爆）
  let lotW = 1;
  if (oldParcels.length) {
    let best = null;
    for (const lw of [0.12, 0.2, 0.3, 0.45, 0.65, 0.9, 1.2, 1.6, 2.2, 3, 4.2, 6, 8.5, 12]) {
      const n = parcelsOf(polyPx, cPx[0], cPx[1], seed, dens, lw).length;
      const err = Math.abs(Math.log((n + 0.5) / (oldParcels.length + 0.5)));
      if (!best || err < best.err) best = { lw, err };
    }
    if (best) lotW = best.lw;
  }
  const lots = parcelsOf(polyPx, cPx[0], cPx[1], seed, dens, lotW);
  next.layers.parcels = (next.layers.parcels || []).filter((p) => !(p && p.blockId === blockId && !(keepLocked && isObjectLocked(locks, p.id))));
  let count = 0;
  for (const lot of lots) {
    const polyM = lot.poly.map(toM);
    const pc = polyCentroid(polyM);
    let clash = false;
    for (const lp of lockedParcels) if (pointInPoly(lp.poly, pc[0], pc[1])) { clash = true; break; }
    if (clash) continue;
    const id = nextObjectId(next, 'u-parcel');
    const tone = (count + seed) % 3;
    const p = { id, blockId, poly: polyM, tone, ...(lot.court ? { court: true } : {}), custom: true };
    next.layers.parcels.push(p);
    count++;
  }
  blk.rerollSeed = seed;
  delete blk.vacant; delete blk.grow;
  blk.seed = seed;
  return { doc: next, count, seed };
}

export { bboxOf, boxesIntersect };
