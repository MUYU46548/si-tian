// utils/provinceGen/borders.js — 省界：cells 共边 → 链 → 只平滑一次 → 省环（P2，2026-11-28）
//
// 这条链是"颜色出界 / 缝 / 洞"的根治点（用户 2026-11-28：「依然有颜色不老老实实待在边界内」）：
//   旧管线每省一圈多边形，各自 Chaikin → 同一条共边被两侧**各切各的**：
//     · 填色用原始格边、描边用平滑曲线，两条曲线差 1–2px → 颜色"出界"；
//     · 相邻两省各平滑一次，曲线不重合 → 米色缝。
//   这里：共边 → 接成链 → **每条链只平滑一次** → 每个省的环由这些链**拼**出来。
//   于是填色、描边、导出、命中测试用的是**同一份点**。
//
// 结构参照 Azgaar FMG 的 province border（沿 cells 边取边界、接 polyline、每省由边界围成 ring）；
// **代码自写**：链的连通判定用端点量化键 + 度数，环的拼接用"每个岔口把本省的两条链配对"。

const QUANT = 1e-3;
const keyOf = (x, y) => `${Math.round(x / QUANT)}|${Math.round(y / QUANT)}`;

/**
 * 图幅边界段（2026-12-19：泛化自海区的 `seaBorderCells`）。
 *
 * `cells.segments` 只收两侧都是真实格的内部边；贴着图幅边的格（海区，或**局部地图**里顶满
 * 边界的陆地省）没有这一圈边 → 省环/海区环会缺一段、变成开链。这里给**所有有 label 的
 * 贴边格**补图幅边界段（b = -1），并补上 `cells.polys` 在退化格处沿图幅边的 0.3~3 单位小缺口
 * （按缺口相邻的已标注格归并）。只扫描靠近图幅边的格，不遍历全部多边形。
 *
 * 返回的是新对象（不修改原 cells），带 `__frameSegments = true` 防重复追加。
 * 图幅边界段在 `provinceBorderEdges` 里标 `frame: true`，海岸环会跳过它们（图幅边不是海岸）。
 *
 * @param {object} cells `buildCells` 产物
 * @param {Int32Array} labels 每格省号（-1 = 无）
 * @returns {object} 带边界段的 cells 视图
 */
export function withMapBoundarySegments(cells, labels) {
  if (!cells || cells.__frameSegments) return cells;
  const base = cells.segments || new Float64Array(0);
  const w = Number(cells.width) || 0;
  const h = Number(cells.height) || 0;
  const sp = Number(cells.spacing) || 0;
  const near = sp > 0 ? sp * 2.5 : 0;
  const extra = [];
  const eps = 1e-3;
  if (cells.polys) {
    for (let i = 0; i < cells.count; i++) {
      const cx = cells.centroid[i * 2];
      const cy = cells.centroid[i * 2 + 1];
      if (sp > 0 && cx > near && cx < w - near && cy > near && cy < h - near) continue;
      const poly = cells.polys[i];
      if (!poly || poly.length < 6) continue;
      const m = poly.length / 2;
      for (let k = 0; k < m; k++) {
        const j = (k + 1) % m;
        const x1 = poly[k * 2];
        const y1 = poly[k * 2 + 1];
        const x2 = poly[j * 2];
        const y2 = poly[j * 2 + 1];
        if (x1 === x2 && y1 === y2) continue;
        let side = '';
        if (Math.abs(y1) < eps && Math.abs(y2) < eps) side = 'T';
        else if (Math.abs(y1 - h) < eps && Math.abs(y2 - h) < eps) side = 'B';
        else if (Math.abs(x1) < eps && Math.abs(x2) < eps) side = 'L';
        else if (Math.abs(x1 - w) < eps && Math.abs(x2 - w) < eps) side = 'R';
        if (!side) continue;
        const c1 = side === 'T' || side === 'B' ? x1 : y1;
        const c2 = side === 'T' || side === 'B' ? x2 : y2;
        extra.push({ side, start: Math.min(c1, c2), end: Math.max(c1, c2), cell: i });
      }
    }
  }
  const bridged = [];
  const labelOf = (ci) => (labels && ci >= 0 && labels[ci] >= 0 ? labels[ci] : -1);
  const sides = [
    { key: 'T', len: w }, { key: 'B', len: w }, { key: 'L', len: h }, { key: 'R', len: h },
  ];
  for (const sd of sides) {
    const segs = extra.filter((e) => e.side === sd.key).sort((a, b) => a.start - b.start || a.end - b.end);
    if (!segs.length) continue;
    const pushSeg = (p, q, cell) => {
      if (!(q > p + 1e-6) || !(cell >= 0)) return;
      if (labelOf(cell) < 0) return;
      if (sd.key === 'T') bridged.push(p, 0, q, 0, cell, -1);
      else if (sd.key === 'B') bridged.push(p, h, q, h, cell, -1);
      else if (sd.key === 'L') bridged.push(0, p, 0, q, cell, -1);
      else bridged.push(w, p, w, q, cell, -1);
    };
    if (!segs[0].start || segs[0].start > 1e-6) pushSeg(0, segs[0].start, segs[0].cell);
    for (let k = 0; k < segs.length; k++) {
      const cur = segs[k];
      const next = segs[k + 1] || null;
      const gapEnd = next ? next.start : sd.len;
      if (gapEnd > cur.end + 1e-6) {
        const cell = labelOf(cur.cell) >= 0 ? cur.cell : (next ? next.cell : cur.cell);
        pushSeg(cur.end, gapEnd, cell);
      }
    }
  }
  const all = new Float64Array(extra.length * 6 + bridged.length);
  let p = 0;
  for (const e of extra) {
    const x1 = e.side === 'T' || e.side === 'B' ? e.start : (e.side === 'L' ? 0 : w);
    const y1 = e.side === 'T' || e.side === 'B' ? (e.side === 'T' ? 0 : h) : e.start;
    const x2 = e.side === 'T' || e.side === 'B' ? e.end : (e.side === 'L' ? 0 : w);
    const y2 = e.side === 'T' || e.side === 'B' ? (e.side === 'T' ? 0 : h) : e.end;
    all[p++] = x1; all[p++] = y1; all[p++] = x2; all[p++] = y2; all[p++] = e.cell; all[p++] = -1;
  }
  for (let k = 0; k < bridged.length; k++) all[p++] = bridged[k];
  if (!all.length && base.length) return { ...cells, __frameSegments: true };
  const segments = new Float64Array(base.length + all.length);
  segments.set(base, 0);
  segments.set(all, base.length);
  return { ...cells, segments, __frameSegments: true };
}

/**
 * 挑出省界共边。
 *
 * 一段共边算省界，当且仅当两侧"主人"不同，且至少一侧是省（label ≥ 0）：
 *   · 省 ↔ 省（不同省）→ 省界；
 *   · 省 ↔ 海/无主（-1）→ 海岸（同一份几何，保证海岸与省界对得上）。
 *
 * @returns {{edges:Array<{a:object,b:object,ca:number,cb:number,la:number,lb:number}>, coast:number, inner:number}}
 */
export function provinceBorderEdges(cells, labels) {
  const seg = cells.segments;
  const edges = [];
  let coast = 0;
  let inner = 0;
  for (let s = 0; s < seg.length; s += 6) {
    const ca = seg[s + 4];
    const cb = seg[s + 5];
    const la = ca >= 0 ? labels[ca] : -1;
    const lb = cb >= 0 ? labels[cb] : -1;
    if (la === lb) continue;                    // 同主：内部边
    if (la < 0 && lb < 0) continue;             // 海—海/图幅边界
    const frame = ca < 0 || cb < 0;             // 2026-12-19：图幅边界段（b = -1）不是海岸
    edges.push({
      a: { x: seg[s], y: seg[s + 1] },
      b: { x: seg[s + 2], y: seg[s + 3] },
      ca, cb, la, lb, frame,
    });
    if (la < 0 || lb < 0) { if (!frame) coast++; } else inner++;
  }
  return { edges, coast, inner };
}

/**
 * 边 → 链。端点量化后按度数接续：度数 2 继续走，≠2（岔口/断头）就断开。
 * 链上保留 `segs`（组成它的边下标），后面用来查"这条链两侧是谁"。
 */
export function chainEdges(edges) {
  const n = edges.length;
  if (!n) return [];
  const nodeEdges = new Map();
  const ids = new Array(n * 2);
  for (let i = 0; i < n; i++) {
    const ka = keyOf(edges[i].a.x, edges[i].a.y);
    const kb = keyOf(edges[i].b.x, edges[i].b.y);
    ids[i * 2] = ka;
    ids[i * 2 + 1] = kb;
    let arr = nodeEdges.get(ka);
    if (!arr) { arr = []; nodeEdges.set(ka, arr); }
    arr.push(i);
    arr = nodeEdges.get(kb);
    if (!arr) { arr = []; nodeEdges.set(kb, arr); }
    arr.push(i);
  }
  const used = new Uint8Array(n);
  const chains = [];

  const pointOf = (key) => {
    const [gx, gy] = key.split('|');
    return { x: Number(gx) * QUANT, y: Number(gy) * QUANT };
  };

  const extend = (keys, segs, atEnd) => {
    let guard = 0;
    while (guard++ < n + 4) {
      const curKey = atEnd ? keys[keys.length - 1] : keys[0];
      const inc = nodeEdges.get(curKey) || [];
      if (inc.length !== 2) break;
      const cand = inc.filter((e) => !used[e]);
      if (cand.length !== 1) break;
      const e = cand[0];
      used[e] = 1;
      segs.push(e);
      const otherKey = ids[e * 2] === curKey ? ids[e * 2 + 1] : ids[e * 2];
      if (atEnd) keys.push(otherKey); else keys.unshift(otherKey);
    }
  };

  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const keys = [ids[i * 2], ids[i * 2 + 1]];
    const segs = [i];
    extend(keys, segs, true);
    extend(keys, segs, false);
    chains.push({
      points: keys.map(pointOf),
      closed: keys[0] === keys[keys.length - 1],
      segs,
    });
  }
  return chains;
}

/** Chaikin 角切（开链端点不动；闭合链周期处理）。 */
/** 确定性噪声（从一段的端点取，两个调用方拿到的位移完全一致） */
function segNoise(p, q, k) {
  const a = (Math.round(p.x * 100) / 100).toFixed(2) + ',' + (Math.round(p.y * 100) / 100).toFixed(2);
  const b = (Math.round(q.x * 100) / 100).toFixed(2) + ',' + (Math.round(q.y * 100) / 100).toFixed(2);
  let h = 2166136261 >>> 0;
  const s = a + '|' + b + '|' + k;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return (((h >>> 8) & 0xffff) / 0xffff) * 2 - 1;
}

/**
 * 折线平滑（Chaikin）+ 可选的**海岸碎化**（2026-12-03，用户："面包虫啃过的海岸轮廓"）。
 *
 * 只加 Chaikin 只能把格点台阶磨圆：8 世界单位一格的锯齿会变成"光滑的波浪台阶"，
 * 放大看仍然是规则弧。真实海岸是**多尺度碎线**，所以在平滑后的每段再插两个带法向位移的点
 * （振幅按 `noiseAmp`、两档各自减半），位移由端点坐标哈希决定 —— 同一条链在
 * `buildProvinceBorders` 与 `buildCoastRings` 里拿到的是**同一份几何**（不会裂开）。
 *
 * @param {Array<{x:number,y:number}>} points
 * @param {boolean} [closed]
 * @param {number} [iters] Chaikin 次数
 * @param {{amplitude?:number}} [opts] 碎化振幅（世界单位；0 = 只平滑，旧行为）
 */
export function smoothChain(points, closed = false, iters = 2, opts = {}) {
  let pts = points;
  for (let it = 0; it < iters; it++) {
    const n = pts.length;
    if (n < 3) return pts;
    const out = [];
    if (closed) {
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % n];
        out.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
        out.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
      }
    } else {
      out.push(pts[0]);
      for (let i = 0; i < n - 1; i++) {
        const p = pts[i];
        const q = pts[i + 1];
        out.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
        out.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
      }
      out.push(pts[n - 1]);
    }
    pts = out;
  }
  const amp = Number(opts && opts.amplitude) || 0;
  if (!(amp > 0)) return pts;
  const n = pts.length;
  if (n < 3) return pts;
  const segs = closed ? n : n - 1;
  const rough = [];
  for (let i = 0; i < segs; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    rough.push(p);
    const dx = q.x - p.x, dy = q.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const nx = -dy / len, ny = dx / len;
    const k1 = segNoise(p, q, 0) * amp;
    const k2 = segNoise(p, q, 1) * amp * 0.5;
    rough.push({ x: p.x + dx / 3 + nx * k1, y: p.y + dy / 3 + ny * k1 });
    rough.push({ x: p.x + (dx * 2) / 3 + nx * k2, y: p.y + (dy * 2) / 3 + ny * k2 });
  }
  if (!closed) rough.push(pts[n - 1]);
  return rough;
}

/**
 * 链级 RDP 简化（2026-12-19）：一条共边链**只简化一次**，两侧省拿的是同一份点。
 *
 * 为什么不能在环上做：验收夹具 `make_cells_accept_scene.mjs` 原来对每个省环各自
 * `simplifyRing(rdp)` —— 两侧省锚点不同 → 共边被简化成两串不同的点 →
 * `buildEdgeIndex` 认不出是共边 → 海区线/省界突然断掉（实测 1600×1000 场景：
 * 1227 条海区共边里有 205 处悬空端；链级简化后为 0）。链级简化保留链端点（交点），
 * 所以两岸/三叉点仍与相邻链逐位相同。
 */
function rdpOpen(pts, eps) {
  const n = pts.length;
  if (n <= 2 || !(eps > 0)) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b <= a + 1) continue;
    const A = pts[a], B = pts[b];
    const dx = B.x - A.x, dy = B.y - A.y;
    const den = dx * dx + dy * dy;
    let maxD2 = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i];
      let d2;
      if (den < 1e-12) d2 = (P.x - A.x) ** 2 + (P.y - A.y) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / den));
        d2 = (P.x - (A.x + t * dx)) ** 2 + (P.y - (A.y + t * dy)) ** 2;
      }
      if (d2 > maxD2) { maxD2 = d2; idx = i; }
    }
    if (idx > 0 && maxD2 > eps * eps) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

/** 链级简化入口：开链保留两端；闭链首尾重合（简化后去重尾点、不足 3 点退回原环） */
export function simplifyChain(points, closed, eps) {
  if (!(eps > 0) || !Array.isArray(points) || points.length < 3) return points;
  if (!closed) return rdpOpen(points, eps);
  const loop = points.concat([points[0]]);
  const s = rdpOpen(loop, eps);
  s.pop();
  return s.length >= 3 ? s : points;
}

/**
 * 省界全链：取边 → 接链 → 每链平滑一次。链上带两侧的省号与格号（组装环要用）。
 */
export function buildProvinceBorders(cells, labels, o = {}) {
  const t0 = Date.now();
  // 2026-12-19：局部地图的陆地省顶满图幅边 → 必须补图幅边界段，否则省环开链。
  const tc = withMapBoundarySegments(cells, labels);
  const { edges, coast, inner } = provinceBorderEdges(tc, labels);
  const raw = chainEdges(edges);
  const iters = Number.isFinite(o.smoothIters) ? o.smoothIters : 1;
  const amp = Number.isFinite(o.noiseAmp) ? o.noiseAmp : 0;
  const rdpEps = Number.isFinite(o.rdpEps) ? Math.max(0, o.rdpEps) : 0;
  let pts = 0;
  const chains = raw.map((ch) => {
    const smoothed = smoothChain(ch.points, ch.closed, iters, { amplitude: amp });
    const points = rdpEps > 0 ? simplifyChain(smoothed, ch.closed, rdpEps) : smoothed;
    pts += points.length;
    const seg = edges[ch.segs[0]] || null;
    return {
      points,
      closed: ch.closed,
      ca: seg ? seg.ca : -1,
      cb: seg ? seg.cb : -1,
      la: seg ? seg.la : -1,
      lb: seg ? seg.lb : -1,
    };
  });
  return {
    edges,
    chains,
    stats: {
      borderSegments: edges.length,
      coastSegments: coast,
      innerSegments: inner,
      chains: chains.length,
      smoothedPoints: pts,
      elapsedMs: Date.now() - t0,
    },
  };
}

// ── 环的组装 ──────────────────────────────────────────────────────────────

/** 把一条链按"省 P 在左侧"定向；已定向返回 false。 */
function chainNeedsReverse(chain, cellCentroid) {
  const p0 = chain.points[0];
  const p1 = chain.points[1] || chain.points[0];
  const d = { x: p1.x - p0.x, y: p1.y - p0.y };
  const v = { x: cellCentroid.x - (p0.x + p1.x) / 2, y: cellCentroid.y - (p0.y + p1.y) / 2 };
  const cross = d.x * v.y - d.y * v.x;
  return cross < 0;                            // P 在右侧 → 要反向
}

const endKeyOf = (rec, side) => `${rec.ci}:${side}`;

/**
 * 由"每条链只平滑一次"的结果，组装每个省的多环（外环 + 洞）。
 *
 * 做法：
 *   1. 每条链按两侧省号，给每个省各定向一次（省在左）；
 *   2. 同一个省在某个岔口上通常正好有两个链端 → 配对；
 *      （四端重合这种罕见情况按"方向最相反"配对）
 *   3. 顺着配对走圈 → 一个环。
 *
 * @returns {{rings:Array<Array<Array<{x,y}>>>, stats:object}}
 */
export function buildProvinceRings(cells, labels, borders) {
  const t0 = Date.now();
  const chains = borders.chains;
  let maxLabel = -1;
  for (let i = 0; i < labels.length; i++) if (labels[i] > maxLabel) maxLabel = labels[i];
  const rings = Array.from({ length: maxLabel + 1 }, () => []);

  // 省 P 的链端集合。每项：{ci, side, pts, startKey, endKey, dirS, dirE}
  const byProv = new Map();
  const pushEnd = (p, rec) => {
    let arr = byProv.get(p);
    if (!arr) { arr = []; byProv.set(p, arr); }
    arr.push(rec);
  };

  for (let ci = 0; ci < chains.length; ci++) {
    const ch = chains[ci];
    const sides = [];
    if (ch.la >= 0) sides.push({ p: ch.la, cell: ch.ca });
    if (ch.lb >= 0) sides.push({ p: ch.lb, cell: ch.cb });
    for (const { p, cell } of sides) {
      let pts = ch.points;
      const cen = { x: cells.centroid[cell * 2], y: cells.centroid[cell * 2 + 1] };
      if (chainNeedsReverse(ch, cen)) pts = pts.slice().reverse();
      if (ch.closed) {
        rings[p].push(pts);
        continue;
      }
      const n = pts.length;
      pushEnd(p, {
        ci, side: 'S', pts,
        startKey: keyOf(pts[0].x, pts[0].y),
        endKey: keyOf(pts[n - 1].x, pts[n - 1].y),
        dirS: { x: pts[1].x - pts[0].x, y: pts[1].y - pts[0].y },
        dirE: { x: pts[n - 2].x - pts[n - 1].x, y: pts[n - 2].y - pts[n - 1].y },
      });
    }
  }

  let openRings = 0;
  for (const [p, list] of byProv) {
    // 1) 按节点分组，配对
    const byNode = new Map();
    for (const rec of list) {
      for (const side of ['S', 'E']) {
        const k = side === 'S' ? rec.startKey : rec.endKey;
        let arr = byNode.get(k);
        if (!arr) { arr = []; byNode.set(k, arr); }
        arr.push({ rec, side });
      }
    }
    const partner = new Map();                 // "ci:side" -> {rec, side}
    for (const arr of byNode.values()) {
      if (arr.length === 2) {
        partner.set(endKeyOf(arr[0].rec, arr[0].side), arr[1]);
        partner.set(endKeyOf(arr[1].rec, arr[1].side), arr[0]);
      } else if (arr.length > 2) {
        // 罕见：四端重合。按"方向最相反"贪心配对（保持沿边走，不回头）
        const pool = arr.slice();
        while (pool.length >= 2) {
          const a = pool.shift();
          const dirA = a.side === 'S' ? a.rec.dirS : a.rec.dirE;
          let best = 0;
          let bestDot = Infinity;
          for (let i = 0; i < pool.length; i++) {
            const b = pool[i];
            const dirB = b.side === 'S' ? b.rec.dirS : b.rec.dirE;
            const dot = dirA.x * dirB.x + dirA.y * dirB.y;
            if (dot < bestDot) { bestDot = dot; best = i; }
          }
          const b = pool.splice(best, 1)[0];
          partner.set(endKeyOf(a.rec, a.side), b);
          partner.set(endKeyOf(b.rec, b.side), a);
        }
      }
    }

    // 2) 顺着配对走圈
    const used = new Set();
    const walk = (startRec, startSide) => {
      const ring = [];
      let rec = startRec;
      let side = startSide;
      let guard = 0;
      const limit = list.length * 2 + 8;
      while (guard++ < limit) {
        const enter = endKeyOf(rec, side);
        const exitSide = side === 'S' ? 'E' : 'S';
        const exit = endKeyOf(rec, exitSide);
        if (used.has(enter) && ring.length) break;   // 回到起点
        used.add(enter);
        used.add(exit);
        const seq = side === 'S' ? rec.pts : rec.pts.slice().reverse();
        for (let i = 0; i < seq.length; i++) {
          if (ring.length && i === 0) continue;      // 共享端点不重复
          ring.push(seq[i]);
        }
        const nxt = partner.get(exit);
        if (!nxt) break;                             // 断头：开链（不该发生在成环的省上）
        if (nxt.rec === startRec && nxt.side === startSide) break;
        rec = nxt.rec;
        side = nxt.side;
      }
      return ring;
    };

    for (const rec of list) {
      if (used.has(endKeyOf(rec, 'S'))) continue;
      const ring = walk(rec, 'S');
      if (ring.length >= 3) rings[p].push(ring);
      else openRings++;
    }
  }

  let ringCount = 0;
  let pointCount = 0;
  for (const arr of rings) {
    ringCount += arr.length;
    for (const r of arr) pointCount += r.length;
  }
  return {
    rings,
    stats: {
      provinces: rings.length,
      rings: ringCount,
      points: pointCount,
      openRings,
      elapsedMs: Date.now() - t0,
    },
  };
}

/**
 * 海岸环：只取「陆地↔海」的双侧边，走同一套 degree-2 接链 + Chaikin 闭合。
 * 与省界**同源同几何** —— 产品里的海岸描边若用高度图等值线，就会和陆地轮廓各过各的。
 */
export function buildCoastRings(cells, labels, o = {}) {
  const smoothIters = o.smoothIters == null ? 1 : o.smoothIters;
  const amp = Number.isFinite(o.noiseAmp) ? o.noiseAmp : 0;
  const rdpEps = Number.isFinite(o.rdpEps) ? Math.max(0, o.rdpEps) : 0;
  const tc = withMapBoundarySegments(cells, labels);
  const { edges } = provinceBorderEdges(tc, labels);
  // 2026-12-19：跳过图幅边界段 —— 陆地顶到图幅边时那是地图边缘，不是海岸线。
  const coastal = edges.filter((e) => !e.frame && ((e.la < 0) !== (e.lb < 0)));
  const chains = chainEdges(coastal);
  const rings = [];
  for (const ch of chains) {
    if (!ch || !ch.points || ch.points.length < 4) continue;
    let pts = ch.closed ? smoothChain(ch.points, true, smoothIters, { amplitude: amp }) : ch.points.slice();
    if (rdpEps > 0) pts = simplifyChain(pts, ch.closed, rdpEps);
    rings.push(pts);
  }
  return rings;
}
