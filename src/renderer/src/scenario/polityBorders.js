// scenario/polityBorders.js — 国界几何：边 → 连续折线 / 边 → 两侧双色带（纯函数）
//
// 2026-11-27（HRE 参考图 / 用户报障）：一开始在这里又做了一次 Chaikin，结果国界线
// 和省份填色/省界用了两套曲线 —— 颜色出界、没涂满、形状对不上。
// 现在**不在这里平滑**：边端点已由 `renderEdgeIndexFor` 取 `ringPointsForRender`
// （和填色/省界同一份渲染环），这里只负责几何。
//
// 口径：
//   · 折线：端点按 `eps` 量化后配对；同一顶点上的边按链走；遇岔口（>2 条未用边）就断链
//     （岔口本身是三国交界，保留交点）；闭合环会得到首尾同点的开链；
//   · 双色带：每条共边两侧各一条，**各偏到自己那一侧**（依据=该侧省的形心，不是 a→b 方向）。

function keyOf(p, eps) {
  return `${Math.round(Number(p.x) / eps)}|${Math.round(Number(p.y) / eps)}`;
}

/**
 * 边 → 连续折线 + **边下标序列**（2026-12-14，六线带要用“链两侧是谁的颜色”）。
 *
 * 与 `buildPolityBorderPolylines` 同一份接链逻辑；这里多记一份 `edgeIdxs`，供调用方
 * 取链中段某条边、按两侧省形心定“哪一侧是哪个势力”（不靠 a→b 方向，那没有左右含义）。
 *
 * @param {Array<{a:{x:number,y:number}, b:{x:number,y:number}}>} edges
 * @param {{eps?:number}} [opts]
 * @returns {Array<{pts:Array<{x:number,y:number}>, edgeIdxs:number[]}>}
 */
export function buildPolityBorderChains(edges, { eps = 0.01 } = {}) {
  const list = Array.isArray(edges) ? edges : [];
  if (!list.length) return [];
  const n = list.length;
  const adj = new Map();
  const ka = new Array(n), kb = new Array(n);
  const add = (k, i) => {
    const arr = adj.get(k);
    if (arr) arr.push(i); else adj.set(k, [i]);
  };
  for (let i = 0; i < n; i++) {
    const e = list[i];
    if (!e || !e.a || !e.b) { ka[i] = null; kb[i] = null; continue; }
    // 2026-12-14：端点键只算一次（原来每步 extend 都重算，12 个势力 × 4.6 万条边实测 56ms）。
    ka[i] = keyOf(e.a, eps); kb[i] = keyOf(e.b, eps);
    add(ka[i], i);
    add(kb[i], i);
  }
  const used = new Uint8Array(n);
  const out = [];
  const extend = (pts, edgeIdxs, atEnd) => {
    let guard = 0;
    while (guard++ < n) {
      const k = keyOf(atEnd ? pts[pts.length - 1] : pts[0], eps);
      const arr = adj.get(k);
      let j = -1, cnt = 0;
      if (arr) {
        // 不建新数组（原来 `.filter` 每步分配一个数组，热点就在这里）
        for (let q = 0; q < arr.length; q++) {
          if (used[arr[q]]) continue;
          j = arr[q]; cnt++;
          if (cnt > 1) break;
        }
      }
      if (cnt !== 1) break;                  // 断头 / 岔口都停
      used[j] = 1;
      const e = list[j];
      const other = ka[j] === k ? e.b : e.a;
      if (atEnd) { pts.push({ x: other.x, y: other.y }); edgeIdxs.push(j); }
      else { pts.unshift({ x: other.x, y: other.y }); edgeIdxs.unshift(j); }
    }
  };
  for (let i = 0; i < n; i++) {
    if (used[i] || !ka[i]) continue;
    const e = list[i];
    used[i] = 1;
    const pts = [{ x: e.a.x, y: e.a.y }, { x: e.b.x, y: e.b.y }];
    const edgeIdxs = [i];
    extend(pts, edgeIdxs, true);
    extend(pts, edgeIdxs, false);
    out.push({ pts, edgeIdxs });
  }
  return out;
}

/**
 * 边 → 连续折线（只要点）。
 *
 * @param {Array<{a:{x:number,y:number}, b:{x:number,y:number}}>} edges
 * @param {{eps?:number}} [opts]
 * @returns {Array<Array<{x:number,y:number}>>}
 */
export function buildPolityBorderPolylines(edges, opts) {
  return buildPolityBorderChains(edges, opts).map((ch) => ch.pts);
}

/**
 * 国界双色带（2026-12-10）：每条共边两侧**各一条带**，各自偏到**自己那一侧**。
 *
 * 🔴 为什么不能按「边的 a→b 方向取法向、再按 provs 下标选正负」（旧写法）：
 *   `buildEdgeIndex` 里 a/b 的顺序取决于**哪个省的环先被扫到**，不带任何“左侧”含义。
 *   于是两条带有一半会落进对方国土（两条并到同一侧）—— 用户看到的就是
 *   “绿色和红色偶尔并排、偶尔叠在一起还断断续续”。
 *   定侧的唯一可靠依据是**该侧省份自己在哪里**：形心相对边的法向投影符号。
 *
 * 同一侧出现多个省（sliver / 同位重复环）时只取第一条：两条同侧的带会互相盖掉，
 * 只会把线画粗，不是另一侧。
 *
 * @param {Array<{a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>} edges
 * @param {(idx:number)=>({x:number,y:number}|null|undefined)} centroidOf 省下标 → 形心（世界坐标）
 * @param {{offset?:number, ext?:number}} [opts] offset = 带中心离边线的距离；ext = 两端各延长多少
 *   （都是**世界单位**，调用方先过 `view.px()`；圆头 + 延长让相邻边首尾相接，不留断口）
 * @returns {Array<{prov:number, side:number, a:{x:number,y:number}, b:{x:number,y:number}}>}
 */
export function buildPolityBandSegments(edges, centroidOf, { offset = 1.5, ext = 0.9 } = {}) {
  const list = Array.isArray(edges) ? edges : [];
  const out = [];
  if (!list.length) return out;
  const off = Number.isFinite(offset) ? offset : 0;
  const grow = Number.isFinite(ext) ? ext : 0;
  for (const e of list) {
    if (!e || !e.a || !e.b) continue;
    const dx = e.b.x - e.a.x;
    const dy = e.b.y - e.a.y;
    const len = Math.hypot(dx, dy);
    if (!(len > 0)) continue;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const mx = (e.a.x + e.b.x) / 2;
    const my = (e.a.y + e.b.y) / 2;
    const provs = Array.isArray(e.provs) ? e.provs : [];
    const taken = [];
    for (const idx of provs) {
      const cen = centroidOf ? centroidOf(idx) : null;
      let side = 0;
      if (cen && Number.isFinite(cen.x) && Number.isFinite(cen.y)) {
        const d = (cen.x - mx) * nx + (cen.y - my) * ny;
        if (Math.abs(d) > 1e-9) side = d > 0 ? 1 : -1;
      }
      if (!side) side = taken.includes(1) ? -1 : 1;   // 退化形心：补另一侧，绝不与已画的一侧重叠
      if (taken.includes(side)) continue;
      taken.push(side);
      const d = side * off;
      out.push({
        prov: idx,
        side,
        a: { x: e.a.x + nx * d - ux * grow, y: e.a.y + ny * d - uy * grow },
        b: { x: e.b.x + nx * d + ux * grow, y: e.b.y + ny * d + uy * grow },
      });
    }
  }
  return out;
}
