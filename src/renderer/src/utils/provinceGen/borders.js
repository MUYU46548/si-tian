// utils/provinceGen/borders.js — 省界：cells 共边 → 链 → 只平滑一次（P2，2026-11-28）
//
// 这条链是"缝/洞"的根治点：
//   旧管线每省一圈多边形，各自 Chaikin → 同一条共边被两侧**各切各的**，
//   切出来的曲线不重合，于是 1–2px 米色缝 / 米色楔形缝（用户 2026-11-26..28 反复报障）。
//   这里先把"两侧 label 不同"的共边挑出来，接成**链**（chain），每条链只平滑一次，
//   填色仍用逐格多边形（cells 本来就无缝铺满），描边用链 —— 几何只有一份。
//
// 结构参照 Azgaar FMG 的 province border（沿着 cells 边取边界、再接成 polyline）；
// **代码自写**：链的连通判定用端点量化键 + 度数（2 = 继续，≠2 = 岔口就断开）。

const QUANT = 1e-3;
const keyOf = (x, y) => `${Math.round(x / QUANT)}|${Math.round(y / QUANT)}`;

/**
 * 挑出省界共边。
 *
 * 一段共边算省界，当且仅当两侧"主人"不同，且至少一侧是省（label ≥ 0）：
 *   · 省 ↔ 省（不同省）→ 省界；
 *   · 省 ↔ 海/无主（-1）→ 海岸（也归这里，保证海岸与省界同一份几何）。
 *
 * @param {object} cells `buildCells` 产物
 * @param {Int32Array} labels 每格省号（-1 = 海/无主）
 * @returns {{edges:Array<{a:{x:number,y:number}, b:{x:number,y:number}}>,
 *   coast:number, inner:number}}
 */
export function provinceBorderEdges(cells, labels) {
  const seg = cells.segments;
  const edges = [];
  let coast = 0;
  let inner = 0;
  for (let s = 0; s < seg.length; s += 6) {
    const c0 = seg[s + 4];
    const c1 = seg[s + 5];
    const l0 = c0 >= 0 ? labels[c0] : -1;
    const l1 = c1 >= 0 ? labels[c1] : -1;
    if (l0 === l1) continue;                    // 同一条边两侧同主：内部边，不画
    if (l0 < 0 && l1 < 0) continue;             // 海—海/图幅边界：不算省界
    edges.push({
      a: { x: seg[s], y: seg[s + 1] },
      b: { x: seg[s + 2], y: seg[s + 3] },
    });
    if (l0 < 0 || l1 < 0) coast++; else inner++;
  }
  return { edges, coast, inner };
}

/**
 * 边 → 链。端点量化后按度数接续：度数 2 继续走，≠2（岔口/断头）就断开。
 *
 * @param {Array<{a:{x:number,y:number}, b:{x:number,y:number}}>} edges
 * @returns {Array<{points:Array<{x:number,y:number}>, closed:boolean}>}
 */
export function chainEdges(edges) {
  const n = edges.length;
  if (!n) return [];
  const nodeEdges = new Map();          // 端点键 → 边下标数组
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

  // 从一条边出发，向两端各走一步，直到岔口/断头/闭合
  const extend = (keys, atEnd) => {
    let guard = 0;
    while (guard++ < n + 4) {
      const curKey = atEnd ? keys[keys.length - 1] : keys[0];
      const inc = nodeEdges.get(curKey) || [];
      if (inc.length !== 2) break;                    // 岔口/断头：链在这里结束
      const cand = inc.filter((e) => !used[e]);
      if (cand.length !== 1) break;                   // 无未用边（闭合回来）或多于一条（异常）
      const e = cand[0];
      used[e] = 1;
      const otherKey = ids[e * 2] === curKey ? ids[e * 2 + 1] : ids[e * 2];
      if (atEnd) keys.push(otherKey); else keys.unshift(otherKey);
    }
  };

  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const keys = [ids[i * 2], ids[i * 2 + 1]];
    extend(keys, true);
    extend(keys, false);
    chains.push({
      points: keys.map(pointOf),
      closed: keys[0] === keys[keys.length - 1],
    });
  }
  return chains;
}

/** Chaikin 角切（开链端点不动；闭合链周期处理）。 */
export function smoothChain(points, closed = false, iters = 2) {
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
  return pts;
}

/**
 * 省界全链：取边 → 接链 → 每链平滑一次。
 *
 * @param {object} cells
 * @param {Int32Array} labels
 * @param {{smoothIters?:number}} [o]
 * @returns {{edges:Array, chains:Array<{points:Array, closed:boolean}>, stats:object}}
 */
export function buildProvinceBorders(cells, labels, o = {}) {
  const t0 = Date.now();
  const { edges, coast, inner } = provinceBorderEdges(cells, labels);
  const raw = chainEdges(edges);
  const iters = Number.isFinite(o.smoothIters) ? o.smoothIters : 2;
  let pts = 0;
  const chains = raw.map((ch) => {
    const points = smoothChain(ch.points, ch.closed, iters);
    pts += points.length;
    return { points, closed: ch.closed };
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
