// scenario/polityBorders.js — 国界边 → 连续折线（纯函数）
//
// 2026-11-27（HRE 参考图 / 用户报障）：一开始在这里又做了一次 Chaikin，结果国界线
// 和省份填色/省界用了两套曲线 —— 颜色出界、没涂满、形状对不上。
// 现在**不在这里平滑**：边端点已由 `renderEdgeIndexFor` 取 `ringPointsForRender`
// （和填色/省界同一份渲染环），这里只负责把边接成链、一次描完。
//
// 口径：
//   · 端点按 `eps` 量化后配对；同一顶点上的边按链走；
//   · 遇到岔口（>2 条未用边）就断链 —— 岔口本身是三国交界，保留交点；
//   · 闭合环会得到首尾同点的开链，端点在同一点，画出来仍是闭合的。

function keyOf(p, eps) {
  return `${Math.round(Number(p.x) / eps)}|${Math.round(Number(p.y) / eps)}`;
}

/**
 * @param {Array<{a:{x:number,y:number}, b:{x:number,y:number}}>} edges
 * @param {{eps?:number}} [opts]
 * @returns {Array<Array<{x:number,y:number}>>}
 */
export function buildPolityBorderPolylines(edges, { eps = 0.01 } = {}) {
  const list = Array.isArray(edges) ? edges : [];
  if (!list.length) return [];
  const adj = new Map();
  const add = (k, i) => {
    const arr = adj.get(k);
    if (arr) arr.push(i); else adj.set(k, [i]);
  };
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || !e.a || !e.b) continue;
    add(keyOf(e.a, eps), i);
    add(keyOf(e.b, eps), i);
  }
  const used = new Uint8Array(list.length);
  const out = [];
  const extend = (pts, atEnd) => {
    let guard = 0;
    while (guard++ < list.length) {
      const k = keyOf(atEnd ? pts[pts.length - 1] : pts[0], eps);
      const cand = (adj.get(k) || []).filter((j) => !used[j]);
      if (cand.length !== 1) break;          // 断头 / 岔口都停
      const j = cand[0];
      used[j] = 1;
      const e = list[j];
      const other = keyOf(e.a, eps) === k ? e.b : e.a;
      if (atEnd) pts.push({ x: other.x, y: other.y });
      else pts.unshift({ x: other.x, y: other.y });
    }
  };
  for (let i = 0; i < list.length; i++) {
    if (used[i]) continue;
    const e = list[i];
    if (!e || !e.a || !e.b) continue;
    used[i] = 1;
    const pts = [{ x: e.a.x, y: e.a.y }, { x: e.b.x, y: e.b.y }];
    extend(pts, true);
    extend(pts, false);
    out.push(pts);
  }
  return out;
}
