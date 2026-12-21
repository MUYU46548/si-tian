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
export function* buildPolityBorderChainsSteps(edges, { eps = 0.01 } = {}) {
  const list = Array.isArray(edges) ? edges : [];
  if (!list.length) return [];
  const n = list.length;
  // 2026-12-16（性能）：链内顶点配对从“每次拼 `qx|qy` 字符串”改成量化坐标领整数 id。
  // 省界接链（300 省 / 13.1 万条边）Node 实测 ~96ms → 见 bench_borders；语义（同一 eps 量化格
  // 视为同一点）与旧 keyOf 逐条相同，输出 pts/edgeIdxs 不变。
  const rows = new Map();
  let nextId = 1;
  const vidOf = (p) => {
    const x = Number(p && p.x), y = Number(p && p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const qx = Math.round(x / eps), qy = Math.round(y / eps);
    let row = rows.get(qx);
    if (row === undefined) { row = new Map(); rows.set(qx, row); }
    let id = row.get(qy);
    if (id === undefined) { id = nextId++; row.set(qy, id); }
    return id;
  };
  const adj = new Map();
  const ka = new Array(n), kb = new Array(n);
  const add = (k, i) => {
    const arr = adj.get(k);
    if (arr) arr.push(i); else adj.set(k, [i]);
  };
  const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let last = clock();
  for (let i = 0; i < n; i++) {
    const e = list[i];
    if (!e || !e.a || !e.b) {
      ka[i] = null; kb[i] = null;
      if ((i & 63) === 63 || clock() - last >= 4) { yield 'borderChains.edges'; last = clock(); }
      continue;
    }
    // 2026-12-14：端点键只算一次（原来每步 extend 都重算，12 个势力 × 4.6 万条边实测 56ms）。
    ka[i] = vidOf(e.a); kb[i] = vidOf(e.b);
    if (ka[i] === null || kb[i] === null) {
      ka[i] = null; kb[i] = null;
      if ((i & 63) === 63 || clock() - last >= 4) { yield 'borderChains.edges'; last = clock(); }
      continue;
    }
    add(ka[i], i);
    add(kb[i], i);
    if ((i & 63) === 63 || clock() - last >= 4) { yield 'borderChains.edges'; last = clock(); }
  }
  const used = new Uint8Array(n);
  const out = [];
  const extend = (pts, edgeIdxs, atEnd) => {
    let guard = 0;
    while (guard++ < n) {
      const k = vidOf(atEnd ? pts[pts.length - 1] : pts[0]);
      if (k === null) break;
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
    if ((out.length & 7) === 0 || clock() - last >= 4) { yield 'borderChains.walk'; last = clock(); }
  }
  return out;
}

export function buildPolityBorderChains(edges, opts) {
  const it = buildPolityBorderChainsSteps(edges, opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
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
 * 单势力定向边 + 面遍历（2026-12-14，任意 N 叉交汇）。
 *
 * 旧 `buildPolityBorderChains` 只认“一个顶点两条未用边”，遇 3 叉以上就断链 ——
 * 3 叉缝、4 叉/5 叉空洞都是这么来的。这里换成正统做法：
 *   1) 每条边对**本势力**定向（本势力在左侧，用该侧省形心定，不靠 a→b 顺序）；
 *   2) 顶点按 `tol` 聚类（修 0.1~0.5 的坐标错位；2.8 那种真短边不并）；
 *   3) 在每个交汇点，按“从反向起顺时针最近的一条同势力出边”找下一条（面遍历）；
 *   4) 走到回起点 = 闭合环；没有下一条 = 海岸/断头开链。
 *
 * 这样 3/4/5/... 叉、同一势力占多个扇区（含对角两格）都按**面**自然配对，
 * 不会在交汇点断，也不会把两个扇区错连成一条。
 *
 * @param {Array<{a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>} edges 本势力参与的国界边
 * @param {string} owner
 * @param {{ownerOf:(idx:number)=>string, centroidOf:(idx:number)=>({x:number,y:number}|null), tol?:number}} ctx
 * @returns {Array<{pts:Array<{x:number,y:number}>, closed:boolean, edgeIdxs:number[]}>}
 */
export function buildPolityOwnerLoops(edges, owner, { ownerOf, centroidOf, sideOfEdge, tol = 0.75 } = {}) {
  const list = Array.isArray(edges) ? edges : [];
  if (!list.length || !owner) return [];
  const eps = Number.isFinite(tol) && tol > 0 ? tol : 0.75;
  const cenOf = (idx) => (typeof centroidOf === 'function' ? centroidOf(idx) : null);
  const ownOf = (idx) => (typeof ownerOf === 'function' ? String(ownerOf(idx) || '') : '');

  // ── 1) 定向边（本势力在左） ─────────────────────────────────────────────
  const verts = [];
  // 2026-12-16（性能）：顶点定权从拼 `x|y` 字符串改成量化坐标两级数字表（本函数占开图首帧 ~97ms）；
  // 判定口径不变：1e-3 量化格相同 = 同一个顶点。
  const vrows = new Map();
  const vidOf = (p) => {
    const qx = Math.round(p.x * 1000), qy = Math.round(p.y * 1000);
    let row = vrows.get(qx);
    if (row === undefined) { row = new Map(); vrows.set(qx, row); }
    let id = row.get(qy);
    if (id === undefined) { id = verts.length; verts.push({ x: p.x, y: p.y }); row.set(qy, id); }
    return id;
  };
  const addV = (p) => {
    return vidOf(p);
  };
  const dir = [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || !e.a || !e.b) continue;
    let idx = -1;
    for (const q of (e.provs || [])) if (ownOf(q) === owner) { idx = q; break; }
    if (idx < 0) continue;
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
    const len = Math.hypot(dx, dy);
    if (!(len > 0)) continue;
    let side = 0;
    if (typeof sideOfEdge === 'function') side = Number(sideOfEdge(e, idx)) || 0;
    if (!side) {
      const cen = cenOf(idx);
      if (!cen || !Number.isFinite(cen.x) || !Number.isFinite(cen.y)) continue;
      const nx = -dy / len, ny = dx / len;
      const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
      side = (cen.x - mx) * nx + (cen.y - my) * ny;
    }
    const fwd = side >= 0;
    const from = addV(fwd ? e.a : e.b);
    const to = addV(fwd ? e.b : e.a);
    if (from === to) continue;
    dir.push({ from, to, edgeIdx: i });
  }
  if (!dir.length) return [];

  // ── 2) 顶点聚类（tol 内并成一个交汇点） ───────────────────────────────
  const nv = verts.length;
  const parent = new Array(nv);
  for (let i = 0; i < nv; i++) parent[i] = i;
  const find = (x) => { let r = x; while (parent[r] !== r) r = parent[r]; while (parent[x] !== r) { const n = parent[x]; parent[x] = r; x = n; } return r; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
  // 相邻的**边界顶点**（一条边两端的两个顶点）绝不能用 tol 并掉：环上顶点间距只有 0.2 左右，
  // 纯按 0.75 距离聚类会把整条边界链并成一个点（实测每个势力只剩 1 个 2 点“环”）。
  const edgePair = new Set();
  const PAIR_BASE = 16777216;   // 2^24：顶点数远小于它，pair 落在安全整数内
  const pairKey = (a, b) => (a < b ? a * PAIR_BASE + b : b * PAIR_BASE + a);
  for (const d of dir) edgePair.add(pairKey(d.from, d.to));
  const deg = new Uint16Array(nv);
  for (const d of dir) { if (deg[d.from] < 65535) deg[d.from]++; if (deg[d.to] < 65535) deg[d.to]++; }
  const grid = new Map();       // gx -> Map<gy, 顶点下标数组>（字符串模板换成两级数字表）
  const cell = eps;
  for (let i = 0; i < nv; i++) {
    const p = verts[i];
    const gx = Math.floor(p.x / cell), gy = Math.floor(p.y / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const row = grid.get(gx + dx);
      const arr = row && row.get(gy + dy);
      if (arr === undefined) continue;
      for (const j of arr) {
        if (deg[i] !== 1 && deg[j] !== 1) continue;   // 环上的连续顶点 degree=2，不许并
        if (edgePair.has(pairKey(i, j))) continue;
        if (Math.hypot(verts[j].x - p.x, verts[j].y - p.y) <= eps) union(i, j);
      }
    }
    let row = grid.get(gx);
    if (row === undefined) { row = new Map(); grid.set(gx, row); }
    let a = row.get(gy);
    if (a) a.push(i); else row.set(gy, [i]);
  }
  const sum = new Map();
  for (let i = 0; i < nv; i++) {
    const r = find(i);
    let s = sum.get(r);
    if (!s) { s = { x: 0, y: 0, n: 0 }; sum.set(r, s); }
    s.x += verts[i].x; s.y += verts[i].y; s.n++;
  }
  const center = new Map();
  for (const [r, s] of sum) center.set(r, { x: s.x / s.n, y: s.y / s.n });
  const cid = (v) => find(v);
  const cpt = (v) => center.get(cid(v));

  // ── 3) 交汇点出边表 ────────────────────────────────────────────────────
  const outMap = new Map();
  for (let i = 0; i < dir.length; i++) {
    const d = dir[i];
    const k = cid(d.from);
    let a = outMap.get(k);
    if (a) a.push(i); else outMap.set(k, [i]);
  }
  const angleOf = (d) => {
    const a = cpt(d.from), b = cpt(d.to);
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const revAngle = (d) => {
    const a = cpt(d.from), b = cpt(d.to);
    return Math.atan2(a.y - b.y, a.x - b.x);
  };

  // ── 4) 面遍历（先走“没有前驱”的边 = 开放弧的起点；剩下的才是闭环） ──────
  const nextOf = new Int32Array(dir.length).fill(-1);
  for (let i = 0; i < dir.length; i++) {
    const d = dir[i];
    const cands = outMap.get(cid(d.to));
    if (!cands) continue;
    const r = revAngle(d);
    let best = -1, bestDelta = Infinity;
    for (const qi of cands) {
      if (qi === i) continue;
      let delta = r - angleOf(dir[qi]);
      delta = ((delta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (delta < bestDelta) { bestDelta = delta; best = qi; }
    }
    nextOf[i] = best;
  }
  const hasPred = new Uint8Array(dir.length);
  for (let i = 0; i < dir.length; i++) if (nextOf[i] >= 0) hasPred[nextOf[i]] = 1;
  const used = new Uint8Array(dir.length);
  const out = [];
  const walk = (s) => {
    const loop = [];
    let cur = s;
    let closed = false;
    while (!used[cur]) {
      used[cur] = 1;
      loop.push(cur);
      const nx = nextOf[cur];
      if (nx < 0) break;
      if (nx === s) { closed = true; break; }
      if (used[nx]) break;
      cur = nx;
    }
    const pts = [];
    const edgeIdxs = [];
    for (const di of loop) {
      const d = dir[di];
      const p = cpt(d.from);
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-6) pts.push({ x: p.x, y: p.y });
      edgeIdxs.push(d.edgeIdx);
    }
    const endEdge = dir[loop[loop.length - 1]];
    const endPt = closed ? cpt(dir[loop[0]].from) : cpt(endEdge.to);
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last.x - endPt.x, last.y - endPt.y) > 1e-6) pts.push({ x: endPt.x, y: endPt.y });
    if (pts.length >= 2) out.push({ pts, closed, edgeIdxs });
  };
  for (let i = 0; i < dir.length; i++) if (!hasPred[i] && !used[i]) walk(i);
  for (let i = 0; i < dir.length; i++) if (!used[i]) walk(i);
  return out;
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
