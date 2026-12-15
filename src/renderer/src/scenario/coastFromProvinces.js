// scenario/coastFromProvinces.js — 海岸线取「陆地省 / 海省的共边」（P2，2026-12-10）
//
// 为什么要有这一份：`getSeaDetail()` 对**生成图**一直用「高度场海平面等值线」推海岸，
// 而省界 / 国界走 `renderEdgeIndexFor` 的渲染环 —— 两套几何。放大后海岸带与省界不是
// 同一条曲线；更关键的是：**改海岸省的顶点，海岸不会跟着动**（编辑态与渲染态脱钩）。
//
// 口径（2026-12-10，卡 `96478fc8` 的 P2）：
//   · 海岸 = 共边索引里「至少一侧是陆地省、至少一侧是海省」的那些边；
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
 * 陆地省 ↔ 海省的共边（与省界同一份 `renderEdgeIndexFor` / 渲染环）。
 *
 * 为什么只认「两侧都有主」的边：只属于一个省的边是底图外框，不是海岸线；
 * 陆地 ↔ 陆地是省界，海 ↔ 海是海界，都不是海岸。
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
  for (const e of index.values()) {
    if (!e || !Array.isArray(e.provs) || e.provs.length < 2) continue;
    let land = false;
    let water = false;
    for (const i of e.provs) {
      if (sea[i]) water = true;
      else land = true;
      if (land && water) break;
    }
    if (!land || !water) continue;
    out.push(e);
  }
  return out;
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
