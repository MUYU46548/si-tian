// scenario/coastFromProvinces.js — 海岸线取「陆地省 / 海省的共边」（P2，2026-12-10）
//
// 为什么要有这一份：`getSeaDetail()` 对**生成图**一直用「高度场海平面等值线」推海岸，
// 而省界 / 国界走 `renderEdgeIndexFor` 的渲染环 —— 两套几何。放大后海岸带与省界不是
// 同一条曲线；更关键的是：**改海岸省的顶点，海岸不会跟着动**（编辑态与渲染态脱钩）。
//
// 口径（2026-12-10，卡 `96478fc8` 的 P2；**2026-12-31 卡 `656f0a73` 重定海岸边选择**）：
//   · 海岸 = 共边索引里“**恰好一个陆地省**参与”的边（陆地并集边界）；未与海区环精确匹配上的
//     候选只在距海区环 ≤ 0.4×中位海岸边长的漂移容差内才算海岸（详见 `buildLandSeaCoastEdges`）；
//   · 端点来自 `ringPointsForRender`（与填色 / 省界 / 国界同一份渲染环），不在这里二次平滑；
//   · 接链复用 `buildPolityBorderPolylines`（国界同一条接链口径；闭合环会得到首尾同点的链）。
//   · 没有海省 / 没有陆地 → 返回空数组，调用方回落到原口径（landFeatures → 高度场等值线）。
//
// 纯函数：不碰 DOM / store / 响应式，Node 单测
// `scripts/tests/unit/test_coast_from_provinces.js`。

import { renderEdgeIndexFor } from '../utils/vertexSharing';
import { buildPolityBorderPolylines } from './polityBorders';

/** 底图里有没有「海省」（`kind === 'sea'`）——没有就说明这张图的海岸不归省份管 */
export function hasSeaProvinces(provinces) {
  const list = Array.isArray(provinces) ? provinces : [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].kind === 'sea') return true;
  }
  return false;
}

/**
 * 海岸边（2026-12-31 重定口径，卡 `656f0a73` 用户批注 #10-13）。
 *
 * 旧口径只认“陆↔海共边”：两侧顶点必须落在同一个 1e-3 量化格。但陆地省与海区在生成时是
 * **两次独立建环**（`scenarioEditing.js` 陆地省用 `provinces.labels` 一笔、`buildSeaZoneGeometry`
 * 海区用 `sea` 另一笔），同一条接岸链在两次平滑里端点不同 → 接岸处顶点漂 0.004~4 世界单位
 * （旧图实测 1160 条陆地边界边配不上海区）→ 只认出上一半海岸（549/1709 条，334 个断头）→
 * 浅海带 + 海岸线半截（用户 #13“沿海淡色描边不连续”）。
 *
 * 新口径 = **陆地单源**：`provs` 里恰好一个陆地省的边 = 陆地并集边界（陆地省环本身是单源，
 * 与海区环配不配得上都成立）。未与海区共边匹配上的候选再分两种：
 *   ① 漂移的海岸（海区环就在旁边，只差平滑端点）→ 距海区环 ≤ 0.4×中位海岸边长，算海岸；
 *   ② 湖岸 / 图幅边 / 未覆盖格的边（邻的不是海区）→ 实测距海区 ≥48 单位，不算海岸。
 * 旧图（`测试地图-20261222`）读数：恰好一个陆地省的边 1709 条（其中 1335 条真海岸入选、374 条
 * 湖岸/图幅/未覆盖格被容差剔除），入选边全部顶点度 2（旧口径 549 条 / d1=334）；玉台小岛 21/21。
 *
 * @param {Array} provinces `baseMap.terrain`（**原始数组**，不是响应式代理）
 * @returns {Array<{a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>}
 */
export function buildLandSeaCoastEdges(provinces) {
  const list = Array.isArray(provinces) ? provinces : [];
  if (list.length < 2) return [];
  if (!hasSeaProvinces(list)) return [];
  const index = renderEdgeIndexFor(list);
  const sea = new Uint8Array(list.length);
  for (let i = 0; i < list.length; i++) sea[i] = list[i] && list[i].kind === 'sea' ? 1 : 0;

  const out = [];
  const unmatched = [];
  const matchedLens = [];
  const allLens = [];
  for (const e of index.values()) {
    if (!e || !e.a || !e.b) continue;
    const provs = Array.isArray(e.provs) ? e.provs : [];
    let landCount = 0;
    let seaCount = 0;
    for (let k = 0; k < provs.length; k++) {
      if (sea[provs[k]]) seaCount++; else landCount++;
    }
    if (landCount !== 1) continue;                 // 陆↔陆 / 纯海 / 多陆地省共边：不是海岸
    allLens.push(Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y));
    if (seaCount > 0) {
      out.push(e);                                 // 与海区共边精确匹配上了
      matchedLens.push(Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y));
    } else {
      unmatched.push(e);
    }
  }
  if (!unmatched.length) return out;
  // 容差按边长定：实测漂移 ≤0.28×中位边长（旧图 1.5/8.3、验收图 4/14.5），取 0.4 倍；
  // 全部候选都没配上海区时（少数夹具）退回全部陆地边界边长的中位。
  const med = medianNumber(matchedLens.length ? matchedLens : allLens);
  const tol = Math.max(0.5, 0.4 * (med > 0 ? med : 1));
  const grid = buildSeaSegmentGrid(list, sea, tol);
  for (const e of unmatched) {
    const mx = (e.a.x + e.b.x) / 2;
    const my = (e.a.y + e.b.y) / 2;
    if (nearestSeaDistance(grid, mx, my, tol) <= tol) out.push(e);
  }
  return out;
}

function medianNumber(arr) {
  if (!arr || !arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** 海区环线段的空间网格（只给“陆地单源”海岸的漂移容差匹配用）。
 *  格距取 4×tol：线段按 supercover 只撒进它真正穿过的格子（大图海区边界常是 2000+ 单位的长直线，
 *  按 bbox 扩 tol 铺格会把几千格一次撒满 —— 12-31 实测验收场景 scene-cells 4s 级变 1s 内）。 */
function buildSeaSegmentGrid(list, sea, tol) {
  const cell = Math.max(4 * tol, 1e-6);
  const grid = new Map();
  const segs = [];
  const put = (gx, gy, idx) => {
    const k = gx + '|' + gy;
    let arr = grid.get(k);
    if (!arr) { arr = []; grid.set(k, arr); }
    if (arr[arr.length - 1] !== idx) arr.push(idx);
  };
  // supercover：线段穿过的每个格子都收（过角时两邻格都收）
  const cover = (ax, ay, bx, by, idx) => {
    let gx = Math.floor(ax / cell), gy = Math.floor(ay / cell);
    const ex = Math.floor(bx / cell), ey = Math.floor(by / cell);
    put(gx, gy, idx);
    if (gx === ex && gy === ey) return;
    const dx = bx - ax, dy = by - ay;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const sx = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    const sy = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
    const tDeltaX = adx > 0 ? cell / adx : Infinity;
    const tDeltaY = ady > 0 ? cell / ady : Infinity;
    let tMaxX = adx > 0 ? ((sx > 0 ? (gx + 1) * cell - ax : ax - gx * cell) / adx) : Infinity;
    let tMaxY = ady > 0 ? ((sy > 0 ? (gy + 1) * cell - ay : ay - gy * cell) / ady) : Infinity;
    const maxSteps = Math.abs(ex - gx) + Math.abs(ey - gy) + 4;
    for (let s = 0; s < maxSteps && (gx !== ex || gy !== ey); s++) {
      if (tMaxX < tMaxY - 1e-12) { gx += sx; tMaxX += tDeltaX; put(gx, gy, idx); }
      else if (tMaxY < tMaxX - 1e-12) { gy += sy; tMaxY += tDeltaY; put(gx, gy, idx); }
      else {
        if (sx !== 0) put(gx + sx, gy, idx);
        if (sy !== 0) put(gx, gy + sy, idx);
        gx += sx; gy += sy;
        tMaxX += tDeltaX; tMaxY += tDeltaY;
        put(gx, gy, idx);
      }
    }
    put(ex, ey, idx);
  };
  // 环点可能是 {x,y}（生成器产品形态）或 [x,y]（旧导入/单测夹具）：两种都认
  const xOf = (p) => Number(Array.isArray(p) ? p[0] : (p && p.x));
  const yOf = (p) => Number(Array.isArray(p) ? p[1] : (p && p.y));
  for (let i = 0; i < list.length; i++) {
    if (!sea[i]) continue;
    const prov = list[i];
    const rings = [prov.points, ...((prov.extraRings || []).map((r) => r && r.points))];
    for (const ring of rings) {
      if (!ring || ring.length < 2) continue;
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k], b = ring[(k + 1) % ring.length];
        const ax = xOf(a), ay = yOf(a), bx = xOf(b), by = yOf(b);
        if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) continue;
        const idx = segs.length;
        segs.push(ax, ay, bx, by);
        cover(ax, ay, bx, by, idx);
      }
    }
  }
  return { grid, segs, cell, tol };
}

/** 点 → 海区环线段的最近距离（> tol 时提前收手，返回 Infinity） */
function nearestSeaDistance(gridInfo, x, y, tol) {
  const { grid, segs, cell } = gridInfo;
  let best = Infinity;
  const x0 = Math.floor((x - tol) / cell), x1 = Math.floor((x + tol) / cell);
  const y0 = Math.floor((y - tol) / cell), y1 = Math.floor((y + tol) / cell);
  for (let gx = x0; gx <= x1; gx++) {
    for (let gy = y0; gy <= y1; gy++) {
      const arr = grid.get(gx + '|' + gy);
      if (!arr) continue;
      for (let q = 0; q < arr.length; q++) {
        const o = arr[q];                     // put() 存的是 segs 里的起点偏移（= 段号 × 4）
        const ax = segs[o], ay = segs[o + 1], bx = segs[o + 2], by = segs[o + 3];
        const dx = bx - ax, dy = by - ay;
        const l2 = dx * dx + dy * dy;
        let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
        if (d < best) best = d;
        if (best <= tol) return best;
      }
    }
  }
  return best;
}

/**
 * 海岸折线（世界坐标；闭合环首尾同点）。
 *
 * ⚠️ 返回的链**已经带闭合点**（首尾同点），绘制方不要再 `closePath` ——
 * 地图边缘的开口链若被强行闭合，会拉出一条横穿海湾的弦。
 *
 * @param {Array} provinces `baseMap.terrain`
 * @returns {Array<Array<{x:number,y:number}>>}
 */
export function buildLandSeaCoastLines(provinces) {
  const edges = buildLandSeaCoastEdges(provinces);
  if (!edges.length) return [];
  return buildPolityBorderPolylines(edges);
}

/**
 * 陆地并集边界（2026-12-14，P2.1）：**没有海省**的生成图，海岸 = 只属于一个陆地省的边。
 *
 * 为什么需要它：`getSeaDetail()` 对这类图原来回落到 `landFeatures` 环（生成器另存的一圈海岸）。
 * 两圈几何不是同一条曲线：省填色边是 `ringPointsForRender`（拔针 + 拉普拉斯 40 + Chaikin 3），
 * landFeatures 是生成时只 Chaikin 1~2 次的格边链 → 314% 下 6px 浅海带的外缘是一串珠状波浪。
 * 这里取**渲染环的并集边界**，与填色 / 省界 / 国界同源：带子必然贴住填色边。
 *
 * 口径：
 *   · 边来自 `renderEdgeIndexFor`（与国界同一份渲染环索引）；
 *   · 只留 `provs.length === 1` 的边（两侧都有省 = 省界，不是海岸）；海省不参与；
 *   · 接链复用 `buildPolityBorderPolylines`（闭合环得到首尾同点的链）。
 *
 * @param {Array} provinces `baseMap.terrain`（原始数组）
 * @returns {Array<{a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>}
 */
export function buildLandUnionCoastEdges(provinces) {
  const list = Array.isArray(provinces) ? provinces : [];
  if (list.length < 2) return [];
  const index = renderEdgeIndexFor(list);
  const sea = new Uint8Array(list.length);
  for (let i = 0; i < list.length; i++) sea[i] = list[i] && list[i].kind === 'sea' ? 1 : 0;
  const out = [];
  for (const e of index.values()) {
    if (!e || !e.a || !e.b) continue;
    const provs = Array.isArray(e.provs) ? e.provs : [];
    if (provs.length !== 1) continue;
    if (sea[provs[0]]) continue;
    out.push(e);
  }
  return out;
}

/**
 * 陆地并集海岸线（世界坐标；闭合环首尾同点）。
 *
 * ⚠️ 返回的闭合链**已经带闭合点**，绘制方不要再 `closePath`；开口链（图幅边上的断头）更不能闭合。
 *
 * @param {Array} provinces `baseMap.terrain`
 * @returns {Array<Array<{x:number,y:number}>>}
 */
export function buildLandUnionCoastLines(provinces) {
  const edges = buildLandUnionCoastEdges(provinces);
  if (!edges.length) return [];
  return buildPolityBorderPolylines(edges);
}

const _pt = (p) => (Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: Number(p.x), y: Number(p.y) });
const _unit = (x, y) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };

/**
 * 海岸链在断头处合并（2026-12-14）：`buildLandUnionCoastLines` 按 degree-2 接链，
 * 陆地并集在**省交界**处是 degree 3/4 → 链断开；6px 浅海带逐链描边时各自收圆头，
 * 放大后就是用户说的“条带断裂 / 直角拐弯”。这里按端点 + **最小转角**（>110° 不回折）
 * 把同一条海岸的链接回去；闭合环/小岛（首尾同点）原样保留。
 *
 * 纯函数；`unit/test_coast_from_provinces.js` c10 守。
 */
export function mergeCoastLines(lines) {
  const list = (Array.isArray(lines) ? lines : [])
    .filter((l) => Array.isArray(l) && l.length >= 2)
    .map((l) => l.map(_pt));
  const EPS = 0.05;
  const closedOf = (l) => l.length >= 3 && Math.hypot(l[0].x - l[l.length - 1].x, l[0].y - l[l.length - 1].y) <= EPS;
  const done = [];
  let open = [];
  for (const l of list) { if (closedOf(l)) done.push(l); else open.push(l); }
  // 🔴 2026-12-15（性能）：旧实现是 O(n³)—— `while(changed)` 每轮只合并**一对**，内层对 n 条链
  //    两两试 4 个端点组合；本项目（300 省 / 无海省，走 buildLandUnionCoastLines）实测 **10,249 条
  //    海岸链** → CPU 采样 29.6 s 里有 **21.3 s** 在 `mergeCoastLines`/`closed`（coastFromProvinces.js:133/137），
  //    开图要卡半分钟。改成**端点哈希索引 + 一轮并行合并**（每轮 O(n)，轮数 ≈ log n）：
  //    端点按 0.05 量化成群 → 只在同点候选里算转角（≤110°）→ 按转角升序贪心配对（与原实现
  //    “全局最小转角优先”同一取向）→ 合并；闭环进 done，其余进下一轮。
  for (let round = 0; round < 64 && open.length > 1; round++) {
    const idx = new Map();
    for (let ci = 0; ci < open.length; ci++) {
      const l = open[ci];
      for (const side of [0, 1]) {
        const p = side ? l[l.length - 1] : l[0];
        const k = Math.round(p.x / EPS) + '|' + Math.round(p.y / EPS);
        let a = idx.get(k);
        if (!a) { a = []; idx.set(k, a); }
        a.push({ ci, side });
      }
    }
    const turnAt = (a, sa, b, sb) => {
      const pa = sa ? a[a.length - 1] : a[0];
      const pb = sb ? b[b.length - 1] : b[0];
      if (Math.hypot(pa.x - pb.x, pa.y - pb.y) > EPS) return -1;
      const aPrev = sa ? a[a.length - 2] : a[1];
      const bNext = sb ? b[b.length - 2] : b[1];
      const u = _unit(pa.x - aPrev.x, pa.y - aPrev.y);
      const v = _unit(bNext.x - pb.x, bNext.y - pb.y);
      const turn = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y))) * 180 / Math.PI;
      return turn <= 110 ? turn : -1;
    };
    const pairs = [];
    for (const arr of idx.values()) {
      if (arr.length < 2) continue;
      for (let x = 0; x < arr.length; x++) {
        for (let y = x + 1; y < arr.length; y++) {
          const e = arr[x], f = arr[y];
          if (e.ci === f.ci) continue;
          const turn = turnAt(open[e.ci], e.side, open[f.ci], f.side);
          if (turn < 0) continue;
          pairs.push({ i: e.ci, sa: e.side, j: f.ci, sb: f.side, turn });
        }
      }
    }
    if (!pairs.length) break;
    pairs.sort((a, b) => a.turn - b.turn);
    const used = new Uint8Array(open.length);
    const next = [];
    for (const p of pairs) {
      if (used[p.i] || used[p.j]) continue;
      used[p.i] = 1; used[p.j] = 1;
      const a = open[p.i], b = open[p.j];
      const apts = p.sa ? a : a.slice().reverse();
      const bpts = p.sb ? b.slice().reverse() : b;
      const merged = apts.concat(bpts.slice(1));
      if (closedOf(merged)) done.push(merged); else next.push(merged);
    }
    for (let i = 0; i < open.length; i++) if (!used[i]) next.push(open[i]);
    if (next.length === open.length) break;      // 保险：没进展就停
    open = next;
  }
  return done.concat(open);
}
