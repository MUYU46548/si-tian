// utils/provinceGen/roads.js — cells 道路 / 航线生成（2026-12-23）
//
// 结构参照 **Cartographer**（Jannchie/cartographer，MIT，Copyright (c) 2026 Jianqi Pan）
// `src/gen/roads.ts`：陆路代价（坡度/海拔/群系/大河）+ 最近几城候选 + 最小生成树 + 绕路捷径 +
// 已有道路打折（后修的路并入干道）+ 陆块间海路（港口多源 Dijkstra + 陆块 MST）+
// 同陆块沿海航线（2026-12-23：海路比陆路短 ≥10% 才连；端点接岸格 + 港口短陆路）。
// 本文件为纯 JS 自写（非复制上游 TS），在司天 cells 的 Voronoi 邻接图上直接做 A*/Dijkstra：
//   · 不建规则粗网格：代价挂在每个 cell（不可通 = 海/湖）；邻接用 `cells.neighbors`；
//   · 输出 `baseMap.routes` 既有形状（azgaar-parser / features.drawRoutesLayer / routeDensity）：
//     { id, group: 'roads'|'trails'|'searoutes', name, points:[{x,y}], cells:[...] }；
//     major 边 = roads（实线干道），捷径/港口短陆路 = trails（虚线支线），海路 = searoutes。
//   · 纯函数、确定性（无 Math.random），points 已 RDP 简化 + Chaikin 平滑；
//     陆路端点锚在聚落上，海路端点接岸格（岸格→城市补港口短陆路）。
//
// 默认参数见 genDefaults.js：roadDensity（0 = 不生成陆路；候选最近城数 = round(4×density)）
// / seaLanes（1 = 生成跨陆块 + 同陆块沿海航线，0 = 关）。

import { MinHeap } from './heap.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const round2 = (v) => Math.round(v * 100) / 100;
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** 群系对陆路通行代价的加值（索引对齐 heightMath.BIOME_KEYS） */
function biomeRoadExtra(b) {
  if (b === 12) return 2;      // wetland
  if (b === 11) return 6;      // glacier
  if (b === 7 || b === 8) return 0.6; // tropical / temperate rainforest
  if (b === 1 || b === 2) return 0.4; // hot / cold desert
  return 0;
}

/** Ramer–Douglas–Peucker（{x,y} 点列） */
function simplify(pts, eps) {
  if (!Array.isArray(pts) || pts.length <= 2) return pts || [];
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const ax = pts[a].x, ay = pts[a].y, bx = pts[b].x, by = pts[b].y;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1, bestD = eps * eps;
    for (let i = a + 1; i < b; i++) {
      const p = pts[i];
      let d;
      if (len2 < 1e-12) d = (p.x - ax) * (p.x - ax) + (p.y - ay) * (p.y - ay);
      else {
        const t = clamp(((p.x - ax) * dx + (p.y - ay) * dy) / len2, 0, 1);
        const qx = ax + dx * t, qy = ay + dy * t;
        d = (p.x - qx) * (p.x - qx) + (p.y - qy) * (p.y - qy);
      }
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push({ x: pts[i].x, y: pts[i].y });
  return out;
}

/** Chaikin 细分（端点保持不动） */
function smooth(pts, iters) {
  let p = pts;
  for (let t = 0; t < iters; t++) {
    const n = p.length;
    if (n < 3) return p;
    const out = [p[0]];
    for (let k = 0; k < n - 1; k++) {
      const a = p[k], b = p[k + 1];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    out.push(p[n - 1]);
    p = out;
  }
  return p;
}

/** 简单的并查集（数值 id） */
function makeUnionFind(ids) {
  const parent = new Map();
  for (const i of ids) parent.set(i, i);
  const find = (x) => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(x) !== r) { const n = parent.get(x); parent.set(x, r); x = n; }
    return r;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) { parent.set(ra, rb); return true; } return false; };
  return { find, union };
}

/**
 * 生成道路 / 航线（纯函数）。
 *
 * @param {object} o
 * @param {object} o.cells `buildCells` 产物
 * @param {object} o.terrain `buildTerrain` 产物
 * @param {ArrayLike<number>} o.biome 逐格群系索引
 * @param {Array<{id:number,name:string,x:number,y:number,cell:number,capital?:number}>} o.burgs
 * @param {number} [o.density=1] 陆路密度（0 = 不生成陆路；候选最近城数 = round(4×density)）
 * @param {number} [o.seaLanes=1] 1 = 生成跨陆块海路；0 = 关
 * @returns {{routes:Array, stats:object}}
 */
export function generateRoads(o = {}) {
  const cells = o.cells;
  const terrain = o.terrain;
  const biome = o.biome;
  const burgs = Array.isArray(o.burgs) ? o.burgs : null;
  const empty = (reason) => ({ routes: [], stats: { total: 0, roads: 0, trails: 0, searoutes: 0, portRoads: 0, coastalSeaLinks: 0, bridges: 0, ferries: 0, reason } });
  if (!cells || !terrain || !biome || !burgs || !(cells.count > 0) || biome.length < cells.count) return empty('missing-input');
  const density = Math.max(0, num(o.density, 1));
  const seaLanes = num(o.seaLanes, 1) > 0;
  if (!(density > 0) && !seaLanes) return empty('disabled');
  const n = cells.count;
  const spacing = Number(cells.spacing) > 0 ? Number(cells.spacing) : 8.165;
  const px = (i) => cells.points[i * 2], py = (i) => cells.points[i * 2 + 1];
  // 输出的点坐标：有质心用质心（与陆路 cells 同口径），否则格心
  const pointOfCell = (c) => ({
    x: round2(Number.isFinite(cells.centroid && cells.centroid[c * 2]) ? cells.centroid[c * 2] : px(c)),
    y: round2(Number.isFinite(cells.centroid && cells.centroid[c * 2 + 1]) ? cells.centroid[c * 2 + 1] : py(c)),
  });

  // ── 可通行格（陆、非湖）连通分量 ─────────────────────────────────────────
  const comp = new Int32Array(n).fill(-1);
  const q = new Int32Array(n);
  let compCount = 0;
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    if (terrain.land[s] !== 1 || terrain.lake[s] === 1) continue;
    let qh = 0, qt = 0;
    q[qt++] = s; comp[s] = compCount;
    while (qh < qt) {
      const c = q[qh++];
      const nb = cells.neighbors[c];
      if (!nb) continue;
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        if (comp[j] >= 0 || terrain.land[j] !== 1 || terrain.lake[j] === 1) continue;
        comp[j] = compCount; q[qt++] = j;
      }
    }
    compCount++;
  }

  // ── 陆路代价（Cartographer costGrid 结构 → 每格一个数）────────────────────
  const cost = new Float64Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) {
    if (terrain.land[i] !== 1 || terrain.lake[i] === 1) continue;
    const slope = Number(terrain.slope ? terrain.slope[i] : 0) || 0;
    let c = 1 + Math.min(30, Math.pow(slope / 0.12, 2));
    const alt = clamp((Number(terrain.h[i]) - 20) / 80, 0, 1);
    c += Math.max(0, alt - 0.5) * 8;
    c += biomeRoadExtra(biome[i] | 0);
    if (terrain.river && terrain.river[i] === 1) c += 4;   // 过河要架桥
    cost[i] = c;
  }

  // ── 聚落节点：按陆块分组 ─────────────────────────────────────────────────
  const nodes = [];
  for (let b = 0; b < burgs.length; b++) {
    const g = burgs[b];
    if (!g) continue;
    const cell = Number.isInteger(g.cell) ? g.cell : -1;
    if (cell < 0 || cell >= n || !Number.isFinite(cost[cell])) continue;
    nodes.push({
      b: b, cell, x: num(g.x, px(cell)), y: num(g.y, py(cell)),
      name: String(g.name || ('聚落' + (b + 1))), capital: g.capital ? 1 : 0,
      comp: comp[cell],
    });
  }
  if (!nodes.length) return empty('no-settlements');
  const byComp = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const k = nodes[i].comp;
    if (!byComp.has(k)) byComp.set(k, []);
    byComp.get(k).push(i);
  }

  // ── A*（cells 图；已有道路打折）────────────────────────────────────────────
  const gCost = new Float64Array(n);
  const fromCell = new Int32Array(n);
  const seen = new Uint32Array(n);
  let stamp = 0;
  const heap = new MinHeap(Math.max(1024, Math.min(n, 1 << 16)));
  const roadCell = new Uint8Array(n);
  // 从海里某个端点格出发，≤maxSteps 步内找最近的陆格（非湖）→ 港口上岸点
  // （Cartographer roads.ts 177-185：`nearest(g.land, CW, CH, s, 3)`）
  const shoreQueue = new Int32Array(n);
  const shoreSeen = new Uint32Array(n);
  let shoreStamp = 0;
  const nearestShoreCell = (start, maxSteps = 3) => {
    if (!Number.isInteger(start) || start < 0 || start >= n) return -1;
    const st = ++shoreStamp;
    let qh = 0, qt = 0, depthEnd = 0;
    shoreQueue[qt++] = start; shoreSeen[start] = st;
    for (let depth = 0; depth <= maxSteps; depth++) {
      depthEnd = qt;
      while (qh < depthEnd) {
        const c = shoreQueue[qh++];
        if (c !== start && terrain.land[c] === 1 && terrain.lake[c] !== 1) return c;
        const nb = cells.neighbors[c];
        if (!nb) continue;
        for (let k = 0; k < nb.length; k++) {
          const j = nb[k];
          if (shoreSeen[j] === st) continue;
          shoreSeen[j] = st; shoreQueue[qt++] = j;
        }
      }
      if (qh >= qt) break;
    }
    return -1;
  };
  const aStar = (start, goal, roadMul) => {
    if (start === goal) return [start];
    if (!Number.isFinite(cost[start]) || !Number.isFinite(cost[goal])) return null;
    const st = ++stamp;
    heap.clear();
    const gx = px(goal), gy = py(goal);
    const hMul = roadMul < 1 ? roadMul : 1;
    const h = (i) => Math.hypot(px(i) - gx, py(i) - gy) / spacing * hMul;
    gCost[start] = 0; fromCell[start] = -1; seen[start] = st;
    heap.push(h(start), start);
    while (heap.pop()) {
      const f = heap.lastKey;
      const c = heap.lastValue;
      if (c === goal) {
        const out = [];
        let cur = goal, guard = 0;
        while (cur >= 0 && guard++ < n + 5) {
          out.push(cur);
          if (cur === start) break;
          cur = fromCell[cur];
        }
        out.reverse();
        return out[0] === start ? out : null;
      }
      if (f - h(c) > gCost[c] + 1e-9) continue;
      const nb = cells.neighbors[c];
      if (!nb) continue;
      const cc = cost[c] * (roadCell[c] ? roadMul : 1);
      const cx = px(c), cy = py(c);
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        if (!Number.isFinite(cost[j])) continue;
        const dist = Math.max(0.5, Math.hypot(px(j) - cx, py(j) - cy));
        const cj = cost[j] * (roadCell[j] ? roadMul : 1);
        const ng = gCost[c] + (dist / spacing) * 0.5 * (cc + cj);
        if (seen[j] !== st || ng < gCost[j]) {
          seen[j] = st; gCost[j] = ng; fromCell[j] = c;
          heap.push(ng + h(j), j);
        }
      }
    }
    return null;
  };

  const euclid = (a, b) => Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);

  // ── 选边：每城最近 K 城 → 欧氏 MST（Kruskal）→ 绕路 1.4× 以上的捷径 ───────
  const chosen = [];
  if (density > 0) {
    const K = clamp(Math.round(4 * density), 2, 8);
    for (const ids of byComp.values()) {
      if (ids.length < 2) continue;
      const cand = new Map();
      for (const i of ids) {
        const near = ids.filter((j) => j !== i)
          .sort((p, q2) => (euclid(i, p) - euclid(i, q2)) || (p - q2))
          .slice(0, K);
        for (const j of near) {
          const a = Math.min(i, j), b = Math.max(i, j);
          const key = a + ',' + b;
          if (!cand.has(key)) cand.set(key, { a, b, cost: euclid(a, b) });
        }
      }
      const edges = Array.from(cand.values()).sort((p, q2) => (p.cost - q2.cost) || (p.a - q2.a) || (p.b - q2.b));
      const uf = makeUnionFind(ids);
      const adj = new Map();
      for (const i of ids) adj.set(i, []);
      const link = (e, major) => {
        chosen.push({ ...e, major });
        adj.get(e.a).push({ to: e.b, w: e.cost });
        adj.get(e.b).push({ to: e.a, w: e.cost });
      };
      const rest = [];
      for (const e of edges) {
        if (uf.union(e.a, e.b)) link(e, true);
        else rest.push(e);
      }
      // 候选图不连通（两团互不在对方最近 K 里）→ 团间补最近一对
      for (;;) {
        const roots = new Set(ids.map((i) => uf.find(i)));
        if (roots.size < 2) break;
        let best = null, bestD = Infinity;
        for (const i of ids) for (const j of ids) {
          if (uf.find(i) === uf.find(j)) continue;
          const d = euclid(i, j);
          if (d < bestD) { bestD = d; best = { a: Math.min(i, j), b: Math.max(i, j), cost: d }; }
        }
        if (!best) break;
        uf.union(best.a, best.b);
        link(best, true);
      }
      // 捷径：MST 上绕行 > 1.4 × 直连的候选边补支线（Cartographer graphDist 判据）
      const graphDist = (a, b, limit) => {
        const d = new Map([[a, 0]]);
        const hp = new MinHeap(Math.max(64, ids.length * 4));
        hp.push(0, a);
        while (hp.pop()) {
          const du = hp.lastKey, u = hp.lastValue;
          if (u === b) return du;
          if (du > limit) break;
          if (du > (d.get(u) ?? Infinity)) continue;
          for (const e of adj.get(u)) {
            const nd = du + e.w;
            if (nd < (d.get(e.to) ?? Infinity)) {
              d.set(e.to, nd);
              hp.push(nd, e.to);
            }
          }
        }
        return Infinity;
      };
      for (const e of rest) {
        if (graphDist(e.a, e.b, e.cost * 1.4) > e.cost * 1.4) link(e, false);
      }
    }
  }
  chosen.sort((p, q2) => (Number(q2.major) - Number(p.major))
    || ((nodes[q2.a].capital + nodes[q2.b].capital) - (nodes[p.a].capital + nodes[p.b].capital))
    || (p.cost - q2.cost));

  // ── 布线：已有道路 0.4 折 → emit 只记新段（首尾各多带一格接到旧路上）───────
  const segs = [];
  const emit = (path, group) => {
    let start = -1;
    const flush = (end) => {
      const a = Math.max(0, start - 1);
      const b = Math.min(path.length - 1, end + 1);
      if (b - a >= 1) segs.push({ group, cells: path.slice(a, b + 1) });
      start = -1;
    };
    for (let k = 0; k < path.length; k++) {
      const isNew = !roadCell[path[k]];
      if (isNew && start < 0) start = k;
      if (!isNew && start >= 0) flush(k - 1);
    }
    if (start >= 0) flush(path.length - 1);
    for (const c of path) roadCell[c] = 1;
  };
  for (const e of chosen) {
    const path = aStar(nodes[e.a].cell, nodes[e.b].cell, 0.4);
    if (path && path.length > 1) emit(path, e.major ? 'roads' : 'trails');
  }

  // ── 陆块间海路（港口多源 Dijkstra + 陆块 MST）────────────────────────────
  const seaLinks = [];
  let portRoads = 0;
  let coastalSeaLinks = 0;
  if (seaLanes) {
    const seaLand = (i) => terrain.land[i] !== 1;   // 海格（湖格 land=1，不算）
    const seaCost = new Float64Array(n).fill(Infinity);
    const seaList = [];
    for (let i = 0; i < n; i++) {
      if (!seaLand(i)) continue;
      let nearLand = false;
      const nb = cells.neighbors[i];
      if (nb) for (let k = 0; k < nb.length; k++) if (terrain.land[nb[k]] === 1) { nearLand = true; break; }
      seaCost[i] = nearLand ? 3 : 1;
      seaList.push(i);
    }
    // 每座聚落最近的港格（BFS ≤ 8 步，穿过陆地/湖也行）
    const portOf = new Map();     // node idx → { sea, steps }
    const seenPort = new Int32Array(n).fill(0);
    let pStamp = 0;
    for (let i = 0; i < nodes.length; i++) {
      const start = nodes[i].cell;
      const st = ++pStamp;
      let qh2 = 0, qt2 = 0;
      q[qt2++] = start; seenPort[start] = st;
      let found = -1, steps = -1;
      for (let depth = 0; depth <= 8 && found < 0; depth++) {
        const end = qt2;
        while (qh2 < end) {
          const c = q[qh2++];
          if (c !== start && seaLand(c)) { found = c; steps = depth; break; }
          const nb = cells.neighbors[c];
          if (!nb) continue;
          for (let k = 0; k < nb.length; k++) {
            const j = nb[k];
            if (seenPort[j] === st) continue;
            seenPort[j] = st; q[qt2++] = j;
          }
        }
      }
      if (found >= 0) portOf.set(i, { sea: found, steps });
    }
    const portsByComp = new Map();
    for (const [k, ids] of byComp) {
      const good = ids.filter((i) => portOf.has(i) && portOf.get(i).steps <= 3);
      let use = good;
      if (!use.length) {
        const any = ids.filter((i) => portOf.has(i))
          .sort((p, q2) => portOf.get(p).steps - portOf.get(q2).steps);
        if (any.length) use = [any[0]];
      }
      if (use.length) portsByComp.set(k, use);
    }
    const seaFrom = new Int32Array(n);
    const seaSeen = new Uint32Array(n);
    let sStamp = 0;
    const seaDistRun = (sources) => {
      const st = ++sStamp;
      const dist = new Float64Array(n).fill(Infinity);
      const hp = new MinHeap(Math.max(1024, Math.min(n, 1 << 16)));
      for (const s of sources) { dist[s] = 0; seaFrom[s] = -1; seaSeen[s] = st; hp.push(0, s); }
      while (hp.pop()) {
        const d = hp.lastKey, c = hp.lastValue;
        if (d > dist[c]) continue;
        const nb = cells.neighbors[c];
        if (!nb) continue;
        const cx = px(c), cy = py(c);
        for (let k = 0; k < nb.length; k++) {
          const j = nb[k];
          if (!Number.isFinite(seaCost[j])) continue;
          const dd = Math.hypot(px(j) - cx, py(j) - cy) / spacing;
          const nd = d + dd * 0.5 * (seaCost[c] + seaCost[j]);
          if (nd < dist[j]) { dist[j] = nd; seaFrom[j] = c; hp.push(nd, j); }
        }
      }
      return dist;
    };
    // 共用出口（Cartographer roads.ts 177-188）：海路端点接**岸格**，港口到岸格补短陆路；
    // 跨陆块与同陆块沿海航线都走这一份，避免两套接线口径。
    const emitSeaRoute = (pa, pb, path) => {
      const A = nodes[pa], B = nodes[pb];
      if (!A || !B || !path || !path.length) return;
      const pathFirst = path[0], pathLast = path[path.length - 1];
      const nearA = nearestShoreCell(pathFirst, 3);
      const nearB = nearestShoreCell(pathLast, 3);
      const shoreA = nearA >= 0 ? nearA : A.cell;
      const shoreB = nearB >= 0 ? nearB : B.cell;
      // ⚠️ 港口短陆路属于“陆路”：roadDensity=0 时按参数语义不生成（海路仍从岸格起止）。
      if (density > 0) for (const [node, shore] of [[A, shoreA], [B, shoreB]]) {
        if (shore === node.cell) continue;
        const landPath = aStar(node.cell, shore, 0.4);
        if (landPath && landPath.length > 1) { emit(landPath, 'trails'); portRoads++; }
      }
      const pts = [pointOfCell(shoreA)];
      for (const c of path) pts.push(pointOfCell(c));
      pts.push(pointOfCell(shoreB));
      segs.push({
        group: 'searoutes', cells: path.slice(), fixedPts: pts, name: `${A.name}—${B.name} 海路`,
        ferryCells: [shoreA, shoreB],
      });
    };
    // ── (A) 跨陆块海路（各陆块港口多源 Dijkstra → 陆块 MST）────────────────
    if (portsByComp.size > 1) {
      for (const [k, srcNodes] of portsByComp) {
        const sources = srcNodes.map((i) => portOf.get(i).sea);
        const dist = seaDistRun(sources);
        // 源海格 → node 反查
        const seaToNode = new Map();
        for (const i of srcNodes) seaToNode.set(portOf.get(i).sea, i);
        for (const [k2, dstNodes] of portsByComp) {
          if (k2 <= k) continue;
          let best = null;
          for (const i of dstNodes) {
            const s = portOf.get(i).sea;
            const d = dist[s];
            if (Number.isFinite(d) && (!best || d < best.cost)) best = { cost: d, node: i, sea: s };
          }
          if (!best) continue;
          // 回溯：目标海格 → … → 源港格
          const path = [];
          let cur = best.sea, guard = 0;
          while (cur >= 0 && guard++ < n + 5) {
            path.push(cur);
            const f = seaFrom[cur];
            if (f < 0) break;
            cur = f;
          }
          path.reverse();
          const pa = seaToNode.has(path[0]) ? seaToNode.get(path[0]) : srcNodes[0];
          seaLinks.push({ a: k, b: k2, cost: best.cost, path, pa, pb: best.node });
        }
      }
      seaLinks.sort((p, q2) => (p.cost - q2.cost) || (p.a - q2.a) || (p.b - q2.b));
      const ufSea = makeUnionFind(Array.from(portsByComp.keys()));
      for (const l of seaLinks) {
        if (!ufSea.union(l.a, l.b)) continue;
        emitSeaRoute(l.pa, l.pb, l.path);
      }
    }
    // ── (B) 同陆块沿海航线（2026-12-23，补上轮“没有同陆块沿海航线”）───────────
    // 只在**海路明显更近**时连：每个港口按欧氏距离取最近 2 个同陆块港口当候选 →
    // 海面 A* 取海路、陆地 A* 取陆路；海路几何长 < 陆路几何长 × 0.9 才入选，
    // 再按节省长度从大到小用并查集去环。陆路走不通时也连（海路是唯一连接）。
    // 端点仍由 emitSeaRoute 接岸格 + 港口短陆路。
    const seaAStar = (start, goal) => {
      if (start === goal) return [start];
      if (!Number.isFinite(seaCost[start]) || !Number.isFinite(seaCost[goal])) return null;
      const st = ++stamp;
      heap.clear();
      const gx = px(goal), gy = py(goal);
      const h = (i) => Math.hypot(px(i) - gx, py(i) - gy) / spacing;
      gCost[start] = 0; fromCell[start] = -1; seen[start] = st;
      heap.push(h(start), start);
      while (heap.pop()) {
        const f = heap.lastKey, c = heap.lastValue;
        if (c === goal) {
          const out = [];
          let cur = goal, guard = 0;
          while (cur >= 0 && guard++ < n + 5) {
            out.push(cur);
            if (cur === start) break;
            cur = fromCell[cur];
          }
          out.reverse();
          return out[0] === start ? out : null;
        }
        if (f - h(c) > gCost[c] + 1e-9) continue;
        const nb = cells.neighbors[c];
        if (!nb) continue;
        const cx = px(c), cy = py(c);
        for (let k = 0; k < nb.length; k++) {
          const j = nb[k];
          if (!Number.isFinite(seaCost[j])) continue;
          const dd = Math.hypot(px(j) - cx, py(j) - cy) / spacing;
          const ng = gCost[c] + dd * 0.5 * (seaCost[c] + seaCost[j]);
          if (seen[j] !== st || ng < gCost[j]) {
            seen[j] = st; gCost[j] = ng; fromCell[j] = c;
            heap.push(ng + h(j), j);
          }
        }
      }
      return null;
    };
    const geomLen = (path) => {
      let s = 0;
      for (let t = 1; t < path.length; t++) {
        s += Math.hypot(px(path[t]) - px(path[t - 1]), py(path[t]) - py(path[t - 1])) / spacing;
      }
      return s;
    };
    const coastalLinks = [];
    for (const [, portNodes] of portsByComp) {
      // 多条聚落最近的港格可能重合 → 按港格去重，取代表聚落
      const seaToNode = new Map();
      for (const i of portNodes) {
        const s = portOf.get(i).sea;
        if (!seaToNode.has(s)) seaToNode.set(s, i);
      }
      const seaCells = Array.from(seaToNode.keys());
      if (seaCells.length < 2) continue;
      const pairs = new Map();
      for (const sa of seaCells) {
        const na = seaToNode.get(sa);
        const near = seaCells.filter((s) => s !== sa)
          .sort((s1, s2) => (Math.hypot(px(seaToNode.get(s1)) - px(na), py(seaToNode.get(s1)) - py(na))
            - Math.hypot(px(seaToNode.get(s2)) - px(na), py(seaToNode.get(s2)) - py(na))) || (s1 - s2))
          .slice(0, 2);
        for (const sb of near) {
          const key = sa < sb ? (sa + ',' + sb) : (sb + ',' + sa);
          if (!pairs.has(key)) pairs.set(key, sa < sb ? [sa, sb] : [sb, sa]);
        }
      }
      const cands = [];
      for (const [sa, sb] of pairs.values()) {
        const path = seaAStar(sa, sb);
        if (!path || path.length < 2) continue;
        const seaLen = geomLen(path);
        const pa = seaToNode.get(sa), pb = seaToNode.get(sb);
        const lp = aStar(nodes[pa].cell, nodes[pb].cell, 1);
        const landLen = lp && lp.length > 1 ? geomLen(lp) : Infinity;
        if (!Number.isFinite(landLen) || seaLen < landLen * 0.9) {
          cands.push({ saving: Number.isFinite(landLen) ? (landLen - seaLen) : 1e9, pa, pb, path });
        }
      }
      cands.sort((p, q2) => (q2.saving - p.saving) || (p.pa - q2.pa) || (p.pb - q2.pb));
      const ufCoast = makeUnionFind(portNodes.slice());
      for (const c of cands) {
        if (!ufCoast.union(c.pa, c.pb)) continue;
        coastalLinks.push(c);
      }
    }
    coastalSeaLinks = coastalLinks.length;
    for (const l of coastalLinks) emitSeaRoute(l.pa, l.pb, l.path);
  }

  // ── 输出：简化 + 平滑；cells 字段供校验/后续派生（渲染不用）─────────────────
  // 桥：道路 cells 里连续过河格（terrain.river=1）取中点坐标；渡口：海路两端岸格
  const bridgesOfCells = (list) => {
    const outB = [];
    if (!terrain.river || !list || !list.length) return outB;
    let i = 0;
    while (i < list.length) {
      if (terrain.river[list[i]] !== 1) { i++; continue; }
      let j = i;
      while (j + 1 < list.length && terrain.river[list[j + 1]] === 1) j++;
      const mid = list[(i + j) >> 1];
      const p = pointOfCell(mid);
      outB.push({ cell: mid, x: p.x, y: p.y });
      i = j + 1;
    }
    return outB;
  };
  const routes = [];
  for (const s of segs) {
    let pts;
    if (s.fixedPts) {
      pts = simplify(s.fixedPts, 0.5 * spacing);
      pts = smooth(pts, 1);
    } else {
      const raw = s.cells.map(pointOfCell);
      pts = simplify(raw, 0.45 * spacing);
      pts = smooth(pts, 2);
    }
    if (!pts || pts.length < 2) continue;
    const route = {
      id: routes.length + 1,
      group: s.group,
      name: s.name || `${s.group === 'trails' ? '小路' : '道路'} ${routes.length + 1}`,
      points: pts.map((p) => ({ x: round2(p.x), y: round2(p.y) })),
      cells: s.cells,
    };
    if (s.group === 'searoutes') {
      const ferries = [];
      const seenF = new Set();
      for (const c of (s.ferryCells || [])) {
        if (seenF.has(c)) continue;
        seenF.add(c);
        const p = pointOfCell(c);
        ferries.push({ cell: c, x: p.x, y: p.y });
      }
      if (ferries.length) route.ferries = ferries;
    } else {
      const bridges = bridgesOfCells(s.cells);
      if (bridges.length) route.bridges = bridges;
    }
    routes.push(route);
  }
  const stats = {
    total: routes.length,
    roads: routes.filter((r) => r.group === 'roads').length,
    trails: routes.filter((r) => r.group === 'trails').length,
    searoutes: routes.filter((r) => r.group === 'searoutes').length,
    portRoads,
    coastalSeaLinks,
    bridges: routes.reduce((n, r) => n + (r.bridges ? r.bridges.length : 0), 0),
    ferries: routes.reduce((n, r) => n + (r.ferries ? r.ferries.length : 0), 0),
    links: chosen.length,
    seaLinks: seaLinks.length,
    settlements: nodes.length,
    landmasses: byComp.size,
  };
  return { routes, stats };
}
