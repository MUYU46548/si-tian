/**
 * 生成器几何修补三件（2027-01-02，编辑器前置卷）：断头路 / 桥衔接 / POI 厚度（样式侧在 cityAncientMap）。
 *
 * 只对**生成器直出**的文档做确定性后处理（无随机、无时间），同 seed 同输入逐字节一致。
 * 放在 cityDoc.generateCityDoc 返回前调用；手画/编辑后的文档不再走这里。
 *
 * ① fixWaterCrossings(doc)：桥衔接 ——
 *    · 桥头落水（半截桥头）→ 沿桥向外推到干岸；
 *    · 一条路被水面切出的湿段：有整跨桥盖住就过；只有别处桥在交点“点盖”（桥压桥被去重丢掉的那座）
 *      → 路在水边收口（湿段裁掉，岸上那截留着，之后由断头路修补接回岸边路网）；完全没桥 → 补一座跨湿段的 cross 桥。
 * ② fixRoadDeadEnds(doc)：断头路 —— 悬空端头沿切向延长接上最近的路；接不上就回缩到最后一个“有着落”的顶点；
 *    两头都悬空且找不到着落的孤路删掉。全程避开水面。
 * ③ POI 厚度：数据侧不在这里（POI 数量由 cityPlaces 出），样式侧在 cityAncientMap 的 anc-pois 图标/标注。
 */

const isPt = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return { d: Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t)), x: a[0] + dx * t, y: a[1] + dy * t };
}

function pip(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function widthAt(pts, ws, fallback) {
  const n = pts.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const w = Array.isArray(ws) && ws.length === n ? Number(ws[i]) : NaN;
    out[i] = Number.isFinite(w) && w > 0 ? w : fallback;
  }
  return out;
}

/** 与渲染同口径的河带多边形（cityAncientMap.bandPolygon） */
function bandPoly(pts, ws) {
  const n = pts.length;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const nx = -dy / L, ny = dx / L;
    const half = Math.max(0.3, (Number(ws[i]) || 12) / 2);
    left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
    right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
  }
  return left.concat(right.reverse());
}

/** 水面判定：江/辫状河按渲染同款河带多边形（再叠一层中心线距离兜底），湖按面 */
export function makeWaterTest(doc) {
  const W = (doc && doc.layers && doc.layers.water) || {};
  const rivers = [];
  const pushBand = (r) => {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) return;
    const pts = r.pts;
    const w = widthAt(pts, r.ws, Number(r.w) || 16);
    const poly = bandPoly(pts, w);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of poly) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    rivers.push({ pts, ws: w, poly, bb: [x0, y0, x1, y1] });
  };
  for (const r of W.rivers || []) pushBand(r);
  for (const b of (W.morph && W.morph.braids) || []) pushBand(b);
  const lakes = [];
  for (const l of W.lakes || []) {
    if (!l) continue;
    if (Array.isArray(l.poly) && l.poly.length >= 3) lakes.push({ poly: l.poly });
    else if (Array.isArray(l.ring) && l.ring.length >= 3) lakes.push({ poly: l.ring });
    else if (Number.isFinite(l.cx) && Number.isFinite(l.r)) lakes.push({ circle: [l.cx, l.cy, l.r] });
  }
  return function inWater(x, y) {
    for (const l of lakes) {
      if (l.circle) {
        if (Math.hypot(x - l.circle[0], y - l.circle[1]) <= l.circle[2] + 0.4) return true;
      } else if (pip(l.poly, x, y)) return true;
    }
    for (const r of rivers) {
      const bb = r.bb;
      if (x < bb[0] - 0.3 || x > bb[2] + 0.3 || y < bb[1] - 0.3 || y > bb[3] + 0.3) continue;
      if (pip(r.poly, x, y)) return true;
      const pts = r.pts, ws = r.ws;
      for (let i = 0; i + 1 < pts.length; i++) {
        const sd = segDist([x, y], pts[i], pts[i + 1]);
        if (sd.d <= (ws[i] + ws[i + 1]) / 4 + 0.2) return true;
      }
    }
    return false;
  };
}

function segCrossesWater(inWater, a, b, step = 2) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(L / step));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (inWater(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return true;
  }
  return false;
}

function dedupePts(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.15) continue;
    out.push(p);
  }
  return out;
}

const bridgePtsOf = (b) => {
  if (!b) return null;
  if (b.kind === 'pair') return isPt(b.a) && isPt(b.b) ? [b.a, b.b] : null;
  if (Array.isArray(b.pts) && b.pts.length >= 2 && isPt(b.pts[0])) return b.pts;
  return null;
};

function distToPolyline(pts, p) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const d = segDist(p, pts[i], pts[i + 1]).d;
    if (d < best) best = d;
  }
  return best;
}

function bridgeId(doc, base) {
  const used = new Set();
  for (const b of (doc.layers && doc.layers.bridges) || []) if (b && b.id) used.add(b.id);
  if (!used.has(base)) return base;
  let k = 2;
  while (used.has(`${base}-${k}`)) k++;
  return `${base}-${k}`;
}

/** 线段相交（严格内点相交；与 test_city_bridges 的判据同口径） */
function segInt(p1, p2, p3, p4) {
  const rx = p2[0] - p1[0], ry = p2[1] - p1[1], sx = p4[0] - p3[0], sy = p4[1] - p3[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((p3[0] - p1[0]) * sy - (p3[1] - p1[1]) * sx) / den;
  const u = ((p3[0] - p1[0]) * ry - (p3[1] - p1[1]) * rx) / den;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}

function polylineHitsPolyline(A, B) {
  for (let a = 0; a + 1 < A.length; a++) for (let c = 0; c + 1 < B.length; c++) {
    if (segInt(A[a], A[a + 1], B[c], B[c + 1])) return true;
  }
  return false;
}

/** 桥头落水 → 沿桥的走向往两端外推，直到踩到干地（最多推 80m） */
function fixBridgeEnds(doc, inWater) {
  let fixed = 0;
  const hw = (doc.frame.w || 800) / 2, hh = (doc.frame.h || 800) / 2;
  const all = (doc.layers && doc.layers.bridges) || [];
  for (const b of all) {
    const bp = bridgePtsOf(b);
    if (!bp || bp.length < 2) continue;
    const n = bp.length;
    const ends = [[0, 1], [n - 1, n - 2]];
    for (const [ei, ni] of ends) {
      let e = bp[ei];
      if (!inWater(e[0], e[1])) continue;
      // 桥头已经顶到画框边（路出画幅）：不算落水，别往外推
      if (Math.abs(e[0]) >= hw - 0.8 || Math.abs(e[1]) >= hh - 0.8) continue;
      let dx = e[0] - bp[ni][0], dy = e[1] - bp[ni][1];
      const L = Math.hypot(dx, dy);
      if (L < 1e-6) continue;
      dx /= L; dy /= L;
      let ok = false;
      for (let s = 1; s <= 80; s += 1) {
        const q = [Math.max(-hw, Math.min(hw, e[0] + dx * s)), Math.max(-hh, Math.min(hh, e[1] + dy * s))];
        if (Math.abs(q[0]) >= hw || Math.abs(q[1]) >= hh) break;
        if (!inWater(q[0], q[1])) {
          // 外推出来的那截不许压到别的桥（桥-桥相交 = 0）
          const seg = [bp[ni], q];
          let clash = false;
          for (const o of all) {
            if (o === b) continue;
            const op = bridgePtsOf(o);
            if (op && polylineHitsPolyline(seg, op)) { clash = true; break; }
          }
          if (!clash) { bp[ei] = q; ok = true; }
          break;
        }
      }
      if (ok) fixed++;
    }
    if (b.kind === 'cross' && Array.isArray(b.pts)) b.pts = dedupePts(b.pts);
  }
  return fixed;
}

/**
 * ① 桥衔接：桥头落水修到岸上；湿段没桥就补桥；只被“点盖”的湿段把路在水边收口。
 * opts: { spanTol = 3.2, coverTol = 3.2 }
 */
export function fixWaterCrossings(doc, opts = {}) {
  const inWater = opts.inWater || makeWaterTest(doc);
  const spanTol = Number.isFinite(opts.spanTol) ? opts.spanTol : 3.2;
  const coverTol = Number.isFinite(opts.coverTol) ? opts.coverTol : 3.2;
  const roads = (doc.layers && doc.layers.roads) || [];
  if (!Array.isArray(doc.layers.bridges)) doc.layers.bridges = [];
  const bridges = doc.layers.bridges;
  const report = { added: 0, fixedEnds: 0, cut: 0, runs: 0 };
  report.fixedEnds = fixBridgeEnds(doc, inWater);
  if (!roads.length) return report;
  // 0) 端点落在水里的路先退回最后一个干顶点（路不能伸进水里当断头）
  for (let k = roads.length - 1; k >= 0; k--) {
    const r = roads[k];
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2 || r.custom) continue;
    let pts = r.pts;
    let cutA = 0, cutB = 0;
    while (pts.length - cutB > 2 && inWater(pts[pts.length - 1 - cutB][0], pts[pts.length - 1 - cutB][1])) cutB++;
    while (pts.length - cutB - cutA > 2 && inWater(pts[cutA][0], pts[cutA][1])) cutA++;
    if (cutA || cutB) {
      r.pts = pts.slice(cutA, pts.length - cutB);
      report.cut++;
    }
    if (r.pts.length < 2) roads.splice(k, 1);
  }

  const crossBridges = () => bridges.filter((b) => b && b.kind === 'cross' && Array.isArray(b.pts) && b.pts.length >= 2);
  // 新补的桥不能和已有桥（跨江配对桥 / 过水桥）相交 —— 桥-桥相交不是立交桥（2026-12-31 口径）
  const hitsAnyBridge = (pts) => {
    for (const b of bridges) {
      const bp = bridgePtsOf(b);
      if (!bp) continue;
      if (polylineHitsPolyline(pts, bp)) return true;
    }
    return false;
  };

  let ri = 0;
  let cutSeq = 0;
  while (ri < roads.length) {
    const r = roads[ri];
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2 || r.custom) { ri++; continue; }
    const pts = r.pts;
    const wet = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      wet.push(inWater(mx, my));
    }
    // 找第一段湿段
    let i0 = -1;
    for (let i = 0; i < wet.length; i++) if (wet[i]) { i0 = i; break; }
    if (i0 < 0) { ri++; continue; }
    let j0 = i0;
    while (j0 + 1 < wet.length && wet[j0 + 1]) j0++;
    report.runs++;
    // 湿段两端各找干顶点（顶点 i0..j0+1；若端点在水里就往两边找）
    let a = i0, b = j0 + 1;
    while (a > 0 && inWater(pts[a][0], pts[a][1])) a--;
    while (b < pts.length - 1 && inWater(pts[b][0], pts[b][1])) b++;
    const runPts = pts.slice(a, b + 1);
    const first = runPts[0], last = runPts[runPts.length - 1];
    const mid = pts[Math.floor((i0 + j0 + 1) / 2)];
    const cbs = crossBridges();
    const spanning = cbs.find((br) => distToPolyline(br.pts, first) <= spanTol && distToPolyline(br.pts, last) <= spanTol);
    if (spanning) { ri++; continue; }
    const pointCover = cbs.find((br) => distToPolyline(br.pts, mid) <= coverTol);
    if (pointCover || hitsAnyBridge(runPts)) {
      // 桥压桥去重丢掉的那座：路在水边收口 —— 湿段裁掉，干的两截各自留着
      const pre = pts.slice(0, a + 1), suf = pts.slice(b);
      report.cut++;
      if (pre.length >= 2 && suf.length >= 2) {
        r.pts = dedupePts(pre);
        const copy = { ...r, id: `${r.id}-c${cutSeq++}`, pts: dedupePts(suf) };
        roads.splice(ri + 1, 0, copy);
        ri++; // 先处理前缀（它已无湿段），下一轮循环会看后缀
        continue;
      } else if (pre.length >= 2) {
        r.pts = dedupePts(pre);
        ri++;
        continue;
      } else if (suf.length >= 2) {
        r.pts = dedupePts(suf);
        ri++;
        continue;
      } else {
        roads.splice(ri, 1);
        continue;
      }
    }
    // 完全没桥 → 补一座跨湿段的 cross 桥
    const base = 'cross-' + String(r.id || 'road').replace(/^(road|lane|main|arterial|highway|river|outer)-/, '') + '-w0';
    const nb = { id: bridgeId(doc, base), kind: 'cross', grade: r.grade || 'lane', water: 'water', pts: runPts.map((p) => [p[0], p[1]]) };
    bridges.push(nb);
    report.added++;
    ri++;
  }
  return report;
}

/** 其它几何的“已接上”判定源：路折线（网格）+ 城墙环 + 城门 + 桥头 */
function buildLinkIndex(doc) {
  const L = (doc && doc.layers) || {};
  const hw = (doc.frame.w || 800) / 2, hh = (doc.frame.h || 800) / 2;
  const wall = (L.walls || [])[0];
  const wallLoop = wall && Array.isArray(wall.loop) && wall.loop.length >= 3 ? wall.loop : null;
  const wallThick = wall ? Number(wall.thick) || 2 : 0;
  const gates = [];
  for (const w of L.walls || []) for (const g of w.gates || []) if (Number.isFinite(g.x)) gates.push([g.x, g.y]);
  const bridgeEnds = [];
  for (const b of L.bridges || []) {
    const bp = bridgePtsOf(b);
    if (!bp) continue;
    bridgeEnds.push(bp[0], bp[bp.length - 1]);
  }
  // 路网线段进网格（24m 格）：查询半径小（≤0.5m 或 ~27m 兜底），只扫附近格子
  const CELL = 24;
  let grid = new Map();
  const cellKey = (cx, cy) => cx * 100003 + cy;
  const addSeg = (s) => {
    const x0 = Math.floor(Math.min(s.a[0], s.b[0]) / CELL), x1 = Math.floor(Math.max(s.a[0], s.b[0]) / CELL);
    const y0 = Math.floor(Math.min(s.a[1], s.b[1]) / CELL), y1 = Math.floor(Math.max(s.a[1], s.b[1]) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const k = cellKey(cx, cy);
      let arr = grid.get(k);
      if (!arr) { arr = []; grid.set(k, arr); }
      arr.push(s);
    }
  };
  const rebuild = () => {
    grid = new Map();
    for (const r of L.roads || []) {
      if (!r || !Array.isArray(r.pts)) continue;
      for (let i = 0; i + 1 < r.pts.length; i++) addSeg({ a: r.pts[i], b: r.pts[i + 1], id: r.id });
    }
  };
  rebuild();
  const distToLoop = (p) => {
    let best = Infinity;
    for (let i = 0; i < wallLoop.length; i++) {
      const a = wallLoop[i], b = wallLoop[(i + 1) % wallLoop.length];
      const d = segDist(p, a, b).d;
      if (d < best) best = d;
    }
    return best;
  };
  /** 半径 r 内最近的路段（只扫覆盖 [x-r,x+r]×[y-r,y+r] 的格子）；r 外一律当作无穷远 */
  const nearRoads = (p, selfId, r) => {
    const best = new Map();
    const x0 = Math.floor((p[0] - r) / CELL), x1 = Math.floor((p[0] + r) / CELL);
    const y0 = Math.floor((p[1] - r) / CELL), y1 = Math.floor((p[1] + r) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const arr = grid.get(cellKey(cx, cy));
      if (!arr) continue;
      for (const s of arr) {
        if (selfId && s.id === selfId) continue;
        const sd = segDist(p, s.a, s.b);
        const cur = best.get(s.id);
        if (!cur || sd.d < cur.d) best.set(s.id, { d: sd.d, x: sd.x, y: sd.y, id: s.id });
      }
    }
    return [...best.values()].sort((a, b) => a.d - b.d);
  };
  const distToRoads = (p, selfId, r) => {
    const list = nearRoads(p, selfId, r);
    return list.length ? list[0] : { d: Infinity, x: 0, y: 0, id: null };
  };
  return {
    hw, hh, wallLoop, wallThick, gates, bridgeEnds, distToLoop, distToRoads, nearRoads, rebuild,
    /** 这个点是否已经“有着落”：出框 / 贴城墙 / 城门 / 桥头 / 挨着别的路 */
    linked(p, selfId, tol) {
      if (Math.abs(p[0]) >= hw - 1.5 || Math.abs(p[1]) >= hh - 1.5) return true;
      if (wallLoop && distToLoop(p) <= wallThick / 2 + 1.2) return true;
      for (const g of gates) if (Math.hypot(p[0] - g[0], p[1] - g[1]) <= 5) return true;
      for (const b of bridgeEnds) if (Math.hypot(p[0] - b[0], p[1] - b[1]) <= 1.2) return true;
      return distToRoads(p, selfId, tol).d <= tol;
    },
  };
}

/**
 * ② 断头路：把悬空的路端头接上（延长 / 回缩 / 删孤路），返回修补统计。
 * opts: { maxGap = 34, tol = 0.5 }
 */
export function fixRoadDeadEnds(doc, opts = {}) {
  const maxGap = Number.isFinite(opts.maxGap) ? opts.maxGap : 34;
  const tol = Number.isFinite(opts.tol) ? opts.tol : 0.5;
  const fallback = maxGap;
  const inWater = opts.inWater || makeWaterTest(doc);
  const roads = (doc.layers && doc.layers.roads) || [];
  const report = { extended: 0, trimmed: 0, dropped: 0, left: 0 };
  if (!roads.length) return report;
  const idx = buildLinkIndex(doc);
  // 宗地（房子）让路：延长线不许穿过已落好的宗地、也不许贴着宗地走（路廊净空 2.5*S + 最大路半宽）
  // 否则屋顶会压到路廊（test_city_parcels / test_city_base_layer 守 0 跨路）
  const S = Number(doc.meta && doc.meta.proto && doc.meta.proto.scale) || 0.47;
  const clear = 5.6 * S;
  const parcels = [];
  for (const pc of (doc.layers && doc.layers.parcels) || []) {
    if (!pc || !Array.isArray(pc.poly) || !pc.poly.length) continue;
    const rings = Array.isArray(pc.poly[0][0]) ? pc.poly : [pc.poly];
    if (!Array.isArray(rings[0]) || rings[0].length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of rings[0]) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    parcels.push({ rings, bb: [x0, y0, x1, y1] });
  }
  const hitsParcel = (a, b) => {
    if (!parcels.length) return false;
    const sx0 = Math.min(a[0], b[0]) - clear, sx1 = Math.max(a[0], b[0]) + clear, sy0 = Math.min(a[1], b[1]) - clear, sy1 = Math.max(a[1], b[1]) + clear;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / 1));
    for (const pc of parcels) {
      const bb = pc.bb;
      if (bb[2] < sx0 || bb[0] > sx1 || bb[3] < sy0 || bb[1] > sy1) continue;
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        if (t * L < 0.8) continue;
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        if (x < bb[0] - clear || x > bb[2] + clear || y < bb[1] - clear || y > bb[3] + clear) continue;
        if (pip(pc.rings[0], x, y)) {
          let inHole = false;
          for (let k = 1; k < pc.rings.length; k++) if (pip(pc.rings[k], x, y)) { inHole = true; break; }
          if (!inHole) return true;
        }
        // 贴边：到宗地外环的最近距离 ≤ clear
        const ring = pc.rings[0];
        for (let k = 0; k < ring.length; k++) {
          if (segDist([x, y], ring[k], ring[(k + 1) % ring.length]).d <= clear) return true;
        }
      }
    }
    return false;
  };

  const fixEnd = (r, end) => {
    const pts = r.pts;
    if (pts.length < 2) return;
    const p = end === 1 ? pts[pts.length - 1] : pts[0];
    const prev = end === 1 ? pts[pts.length - 2] : pts[1];
    // 已经挨着别的路 / 城墙 / 城门 / 桥头 / 出框 → 算接上了（哪怕顶点压在水边）
    if (idx.linked(p, r.id, tol)) return;
    // 端点落水 → 先退回最后一个干顶点
    if (inWater(p[0], p[1])) {
      if (end === 1) {
        for (let i = pts.length - 2; i >= 1; i--) if (!inWater(pts[i][0], pts[i][1])) { r.pts = pts.slice(0, i + 1); report.trimmed++; idx.rebuild(); return; }
      } else {
        for (let i = 1; i < pts.length - 1; i++) if (!inWater(pts[i][0], pts[i][1])) { r.pts = pts.slice(i); report.trimmed++; idx.rebuild(); return; }
      }
      report.left++;
      return;
    }
    const dx = p[0] - prev[0], dy = p[1] - prev[1];
    const L = Math.hypot(dx, dy);
    const dir = L > 1e-6 ? [dx / L, dy / L] : null;
    // 沿切向找第一条别的路（顶到画框边就延长到画框）
    let hit = null;
    if (dir) {
      for (let s = 1; s <= maxGap; s += 1) {
        const q = [p[0] + dir[0] * s, p[1] + dir[1] * s];
        if (Math.abs(q[0]) > idx.hw || Math.abs(q[1]) > idx.hh) {
          const tEdge = Math.min(
            Math.abs(dir[0]) > 1e-9 ? (idx.hw - Math.abs(p[0])) / Math.abs(dir[0]) : Infinity,
            Math.abs(dir[1]) > 1e-9 ? (idx.hh - Math.abs(p[1])) / Math.abs(dir[1]) : Infinity,
          );
          if (Number.isFinite(tEdge) && tEdge <= maxGap) {
            const bx = p[0] + dir[0] * tEdge, by = p[1] + dir[1] * tEdge;
            if (!segCrossesWater(inWater, p, [bx, by])) hit = { x: bx, y: by, d: tEdge };
          }
          break;
        }
        if (inWater(q[0], q[1])) break;
        const nr = idx.distToRoads(q, r.id, tol);
        if (nr.d <= tol) { hit = nr; break; }
      }
    }
    // 切向命中的那条路若隔着水面（横穿河面）→ 不算，改用兜底
    if (hit && Math.hypot(hit.x - p[0], hit.y - p[1]) > 2.5 && segCrossesWater(inWater, p, [hit.x, hit.y])) hit = null;
    if (hit && hitsParcel(p, [hit.x, hit.y])) hit = null;
    // 兜底：半径 fallback 内最近的路（按路逐条取最近点；跨水的候选跳过，换下一条）
    if (!hit) {
      const cands = idx.nearRoads(p, r.id, fallback).slice(0, 8);
      for (const c of cands) {
        if (c.d > fallback) break;
        if (c.d > 2.5 && segCrossesWater(inWater, p, [c.x, c.y])) continue;
        if (hitsParcel(p, [c.x, c.y])) continue;
        hit = c;
        break;
      }
    }
    if (hit) {
      const c = [hit.x, hit.y];
      if (Math.hypot(c[0] - p[0], c[1] - p[1]) > 2.5 && segCrossesWater(inWater, p, c)) { report.left++; return; }
      if (hitsParcel(p, c)) { report.left++; return; }
      r.pts = end === 1 ? dedupePts([...pts, c]) : dedupePts([c, ...pts]);
      if (r.pts.length >= 2) {
        report.extended++;
        idx.rebuild();
        return;
      }
    }
    // 接不上 → 回缩到最后一个“有着落”的顶点
    if (end === 1) {
      for (let i = pts.length - 2; i >= 1; i--) {
        if (idx.linked(pts[i], r.id, tol)) {
          r.pts = pts.slice(0, i + 1);
          report.trimmed++;
          idx.rebuild();
          return;
        }
      }
    } else {
      for (let i = 1; i <= pts.length - 2; i++) {
        if (idx.linked(pts[i], r.id, tol)) {
          r.pts = pts.slice(i);
          report.trimmed++;
          idx.rebuild();
          return;
        }
      }
    }
    report.left++;
  };

  // 两轮：第一轮延长/回缩后，有些端头因为别人的延长而变得“已接上”
  for (let pass = 0; pass < 2; pass++) {
    for (const r of roads) {
      if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
      if (r.custom) continue;
      fixEnd(r, 1);
      if (r.pts && r.pts.length >= 2) fixEnd(r, 0);
    }
  }
  // 孤路 / 短须：整条线没有任何一个“有着落”的顶点（且不长）→ 删掉；
  // 或者只有一头接着、另一头悬空且中段无着落、全长 ≤ 60m 的死胡同小须 → 也删掉
  for (let k = roads.length - 1; k >= 0; k--) {
    const r = roads[k];
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2 || r.custom) continue;
    let anyLink = false;
    for (let i = 0; i < r.pts.length; i++) {
      if (idx.linked(r.pts[i], r.id, tol)) { anyLink = true; break; }
    }
    let len = 0;
    for (let i = 0; i + 1 < r.pts.length; i++) len += Math.hypot(r.pts[i + 1][0] - r.pts[i][0], r.pts[i + 1][1] - r.pts[i][1]);
    const n = r.pts.length;
    const e0 = idx.linked(r.pts[0], r.id, tol), e1 = idx.linked(r.pts[n - 1], r.id, tol);
    let innerLink = false;
    for (let i = 1; i < n - 1; i++) if (idx.linked(r.pts[i], r.id, tol)) { innerLink = true; break; }
    if (!anyLink) {
      if (len <= 90) {
        roads.splice(k, 1);
        report.dropped++;
        idx.rebuild();
      }
    } else if (!innerLink && (e0 !== e1) && len <= 60) {
      {
        roads.splice(k, 1);
        report.dropped++;
        idx.rebuild();
      }
    }
  }
  return report;
}

/** 生成后处理总入口（cityDoc.generateCityDoc 末尾调用；就地改 doc.layers 并返回统计） */
export function fixGeneratedGeometry(doc, opts = {}) {
  const inWater = makeWaterTest(doc);
  const bridge = fixWaterCrossings(doc, { ...opts, inWater });
  const dead = fixRoadDeadEnds(doc, { ...opts, inWater });
  return { dead, bridge };
}
