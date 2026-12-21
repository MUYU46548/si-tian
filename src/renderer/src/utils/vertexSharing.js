/**
 * utils/vertexSharing.js — “共边顶点”的配对与联动移动（P1，2026-10-13）
 *
 * ## 为什么需要这一层
 *
 * 司天里**省份是各自独立的多边形**，"共边"只是两端坐标**恰好相同**：
 *   · 网格派生的省份（`ringsFromLabels`）共用同一批格边 → 坐标逐位相同；
 *   · FMG `.map` 导入的相邻州来自同一段 SVG 路径 → 同样重合；
 *   · 手绘/描点走 `conformToSkeleton` 吸附骨架 → 重合顶点由骨架保证。
 * 于是"拖动 A 的一个共边顶点"时，B 那边**留在原地** → 地图上出现缝（或反过来压叠）。
 *
 * ## 方案甲（暮雨 2026-10-13 定）
 *
 * 在"共边顶点坐标相同"这个前提下，**让邻省的同位顶点跟着一起平移**就是他要的效果：
 * 边界线整体移动 —— A 缩多少 B 就涨多少，**无缝、无压叠**，而且**不碰任何别的省**。
 * 关键好处是**不需要任何布尔运算**：几十万点的底图上，一次拖动只是改几个坐标，
 * 不存在“先并后挖”跨边界压叠那一类问题（本仓在布尔路径上踩过的坑都在 AGENTS 里）。
 *
 * 三条纪律：
 *   ① **只认坐标，不认"谁是邻居"**：配对判据是“坐标落在同一个量化格里”，
 *      不做拓扑推断（拓扑推断要有洞/飞地的正确归属，代价高且容易静默出错）。
 *   ② **差量平移**：邻省同位顶点按"与参考顶点的偏差"一起移动，而不是直接写同一个坐标 ——
 *      两侧本来就相差 1e-9 级的浮点误差时，各自动各自的分量，重合关系不会被磨掉。
 *   ③ **不做静默兜底**：配不到同位顶点的（海岸线、与邻省顶点数不匹配的段）**就是不动**，
 *      由调用方如实告诉用户"这次只改了一个省的形状"，而不是偷偷做布尔补洞。
 *
 * 纯函数、无 DOM、无 store 依赖 → 可直接 Node 单测（`scripts/tests/unit/test_vertex_sharing.js`）。
 */

import { provinceRings, ringPointsForRender } from './provinceShape';

/** 顶点坐标的量化格边长（世界单位）。1e-3 远小于任何真实底图的顶点间距（米级），
 *  又足以吸收 JSON 往返的浮点尾差；`desite` 实测相邻省共边顶点是**逐位相同**的。 */
export const VERTEX_QUANTUM = 1e-3;

/** 一次联动最多带多少个同位顶点（防病态数据：某些生成器会在同一点堆几十个省角） */
export const MAX_LINKED_VERTICES = 24;

function px(p) {
  if (!p) return NaN;
  return Array.isArray(p) ? p[0] : p.x;
}

function py(p) {
  if (!p) return NaN;
  return Array.isArray(p) ? p[1] : p.y;
}

/** 量化键：把坐标压成一个整数格，共边顶点（含 1e-9 级尾差）落进同一格 */
export function vertexKey(x, y, quantum = VERTEX_QUANTUM) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return `${Math.round(x / quantum)}|${Math.round(y / quantum)}`;
}

/**
 * 全底图的“坐标 → 顶点”索引。
 * @param {Array} provinces `baseMap.terrain`
 * @returns {{ index: Map<string, Array<{provIdx:number, ringIdx:number, vertexIdx:number, x:number, y:number}>>, total: number, shared: number }}
 *   `shared` = 落在"不止一个顶点"的格里的顶点数（= 参与共边的顶点数，诊断用）
 */
export function buildCoincidentIndex(provinces, { quantum = VERTEX_QUANTUM } = {}) {
  const index = new Map();
  let total = 0;
  (provinces || []).forEach((prov, provIdx) => {
    const rings = provinceRings(prov);
    rings.forEach((ring, ringIdx) => {
      const pts = (ring && ring.points) || [];
      for (let vertexIdx = 0; vertexIdx < pts.length; vertexIdx++) {
        const x = px(pts[vertexIdx]);
        const y = py(pts[vertexIdx]);
        const key = vertexKey(x, y, quantum);
        if (!key) continue;
        let arr = index.get(key);
        if (!arr) { arr = []; index.set(key, arr); }
        arr.push({ provIdx, ringIdx, vertexIdx, x, y });
        total++;
      }
    });
  });
  let shared = 0;
  for (const arr of index.values()) if (arr.length > 1) shared += arr.length;
  return { index, total, shared };
}

/**
 * 共边索引（2026-11-03）：每条省边按"两端顶点量化键（排序后）"记一份，值 = 共享这条边的省下标。
 *
 * 用途只有一个：**画国界**（同一条边两侧归属不同 → 那条边是国界）。纯计算，不写数据。
 * 为什么不用布尔运算：共边顶点是**严格重合**的（顶点吸附保证），量化键就能把两侧认成同一条边；
 * 几十万点的底图上一次遍历就够，而且可以按"地形 + 归属对象引用"缓存（见 `ScenarioMap`）。
 *
 * 键有两种形态（2026-12-16）：
 *   · `numericKeys:false`（默认）= 旧字符串键 `qx|qy~qx|qy` —— 对外 `buildEdgeIndex` 与测试保持原口径；
 *   · `numericKeys:true` = 顶点先按量化坐标领**整数 id**，边键 = `min(id)*2^26 + max(id)`（安全整数内）。
 *     开图段 CPU 采样：`buildEdgeIndex` 的字符串拼接占大头（300 省 render 索引 ~150ms），
 *     数字键在 Node 微基准 render 186→124ms / raw 88→55ms；只给内部缓存用，键不对外暴露。
 *     需要按端点查边的调用方走 Map 上挂的 `lookupEdge(a, b)`（非枚举属性），不自己拼键。
 *
 * @param {Array} provinces `baseMap.terrain`
 * @param {{quantum?:number, render?:boolean, numericKeys?:boolean}} [opts]
 * @returns {Map<string, {a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>}
 */
export function buildEdgeIndex(provinces, { quantum = VERTEX_QUANTUM, render = false, numericKeys = false } = {}) {
  if (numericKeys) return buildEdgeIndexNumeric(provinces, { quantum, render });
  const index = new Map();
  (provinces || []).forEach((prov, provIdx) => {
    for (const ring of provinceRings(prov)) {
      // `render=true`：用**画布/导出实际描的**平滑环（`ringPointsForRender`），
      // 否则国界边会落在原始格点上，和填色/省界差半格 —— 用户看到的“好几套渲染”。
      const pts = (render ? (ringPointsForRender(ring) || (ring && ring.points)) : (ring && ring.points)) || [];
      const n = pts.length;
      if (n < 3) continue;
      // 2026-12-15（性能）：每点只算一次坐标与量化键（旧实现每条边重算两端 → 2n 次模板串）；
      // 开图段 CPU 里 `vertexSharing.js:97` 的匿名循环实测 150ms（232k 边 / 300 省）。
      const xs = new Float64Array(n), ys = new Float64Array(n);
      const ks = new Array(n);
      for (let i = 0; i < n; i++) {
        const x = px(pts[i]);
        const y = py(pts[i]);
        xs[i] = x;
        ys[i] = y;
        ks[i] = vertexKey(x, y, quantum);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = xs[i], ay = ys[i];
        const bx = xs[j], by = ys[j];
        const ka = ks[i];
        const kb = ks[j];
        if (!ka || !kb || ka === kb) continue;
        const key = ka < kb ? ka + '~' + kb : kb + '~' + ka;
        let e = index.get(key);
        if (!e) { e = { a: { x: ax, y: ay }, b: { x: bx, y: by }, provs: [] }; index.set(key, e); }
        if (!e.provs.includes(provIdx)) e.provs.push(provIdx);
      }
    }
  });
  return index;
}

// 数字键：顶点 id 上限 2^26（6700 万顶点，远超单张底图），pair 键最大 2^52 < 2^53 安全整数
const EDGE_ID_BASE = 67108864;

/**
 * 数字键共边索引（2026-12-16，性能）：语义与上面的字符串键版本逐边一致。
 * 额外在返回的 Map 上挂 `lookupEdge(a, b)` —— 用内部顶点 id 表查边，供 `borderChainToCoast`
 * 按原始端点判海岸（它以前自己拼字符串键，正好是热点）。
 */
/**
 * 数字键共边索引的**分段构建器**（2026-12-20 首进分帧）：与同步版本逐条同一套遍历/同一套 id 表，
 * 只是每 16 省或 4ms 让一次（`yield`）。同步 `buildEdgeIndexNumeric` 把同一个生成器抽干 →
 * 只有一份实现，不会出现“同步一套、分帧一套”。
 */
function* buildEdgeIndexNumericSteps(provinces, { quantum = VERTEX_QUANTUM, render = false } = {}) {
  const index = new Map();
  const rows = new Map();          // qx -> Map<qy, 顶点 id>
  let nextId = 1;
  const idOf = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const qx = Math.round(x / quantum);
    const qy = Math.round(y / quantum);
    let row = rows.get(qx);
    if (row === undefined) { row = new Map(); rows.set(qx, row); }
    let id = row.get(qy);
    if (id === undefined) { id = nextId++; row.set(qy, id); }
    return id;
  };
  const lookupId = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    const row = rows.get(Math.round(x / quantum));
    return row === undefined ? undefined : row.get(Math.round(y / quantum));
  };
  const list = Array.isArray(provinces) ? provinces : [];
  const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let last = clock();
  for (let provIdx = 0; provIdx < list.length; provIdx++) {
    const prov = list[provIdx];
    for (const ring of provinceRings(prov)) {
      // 与字符串键版同一口径：render=true 用画布实际描的平滑环
      const pts = (render ? (ringPointsForRender(ring) || (ring && ring.points)) : (ring && ring.points)) || [];
      const n = pts.length;
      if (n < 3) continue;
      const xs = new Float64Array(n), ys = new Float64Array(n);
      const ids = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const x = px(p);
        const y = py(p);
        xs[i] = x;
        ys[i] = y;
        ids[i] = idOf(x, y);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ia = ids[i], ib = ids[j];
        if (ia < 0 || ib < 0 || ia === ib) continue;
        const key = ia < ib ? ia * EDGE_ID_BASE + ib : ib * EDGE_ID_BASE + ia;
        let e = index.get(key);
        if (!e) { e = { a: { x: xs[i], y: ys[i] }, b: { x: xs[j], y: ys[j] }, provs: [] }; index.set(key, e); }
        if (!e.provs.includes(provIdx)) e.provs.push(provIdx);
      }
    }
    if ((provIdx & 15) === 15 || clock() - last >= 4) { yield 'edgeIndex'; last = clock(); }
  }
  Object.defineProperty(index, 'lookupEdge', {
    enumerable: false,
    value: (a, b) => {
      if (!a || !b) return undefined;
      const ia = lookupId(px(a), py(a));
      const ib = lookupId(px(b), py(b));
      if (ia === undefined || ib === undefined || ia === ib) return undefined;
      return index.get(ia < ib ? ia * EDGE_ID_BASE + ib : ib * EDGE_ID_BASE + ia);
    },
  });
  return index;
}

function buildEdgeIndexNumeric(provinces, opts = {}) {
  const it = buildEdgeIndexNumericSteps(provinces, opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/**
 * 共边索引的**引用缓存**（2026-11-05，撤销卡顿的根因之一）。
 *
 * 为什么按引用缓存是安全的：本仓的地形写入**一律换数组引用**（`province.js` 的注释、
 * `mapGeometry.skeletonForTerrain` / `coincidentIndexFor` 同一口径）——顶点真的改了就是新数组。
 * 于是"只改归属、不动几何"的那些动作（涂归属、撤销一笔归属、换时间轴年份）都能直接复用几何索引。
 *
 * 为什么必须有它（真机实测，415 省 / 8.2MB 项目）：撤销一笔归属只改 `ownership`，
 * 旧实现却把 **41.5 万个顶点的量化重做一遍**（`buildEdgeIndex` 70~160ms），
 * 正好压在 Ctrl+Z 之后的那一帧上 —— 用户看到的就是"按了撤销，画面卡一下才变"。
 * 同一份几何只需要算一次；之后每次归属变化只做"按归属分拣"（几千条边，个位数毫秒）。
 *
 * @param {Array} terrain `baseMap.terrain`（**原始数组**，不是响应式代理）
 * @returns {Map<string, {a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>}
 */
let _edgeIndexCache = null;
export function edgeIndexFor(terrain, { quantum = VERTEX_QUANTUM } = {}) {
  if (quantum === VERTEX_QUANTUM && _edgeIndexCache && _edgeIndexCache.terrain === terrain) {
    return _edgeIndexCache.index;
  }
  const index = buildEdgeIndex(terrain, { quantum, numericKeys: true });
  if (quantum === VERTEX_QUANTUM) _edgeIndexCache = { terrain, index };
  return index;
}

let _renderEdgeIndexCache = null;
/**
 * 带渲染平滑的共边索引（2026-11-27）：边端点取 `ringPointsForRender`，与填色/省界**同一份几何**。
 * 只给“画国界/海岸”用；编辑用的同位顶点索引仍是原始格点（`buildCoincidentIndex`）。
 *
 * 缓存按 terrain 数组引用（与 `edgeIndexFor` 同一纪律：写口一律换数组）。
 */
export function renderEdgeIndexFor(terrain, { quantum = VERTEX_QUANTUM } = {}) {
  if (quantum === VERTEX_QUANTUM && _renderEdgeIndexCache && _renderEdgeIndexCache.terrain === terrain) {
    return _renderEdgeIndexCache.index;
  }
  const index = buildEdgeIndex(terrain, { quantum, render: true, numericKeys: true });
  if (quantum === VERTEX_QUANTUM) _renderEdgeIndexCache = { terrain, index };
  return index;
}

/**
 * 2026-12-20 首进分帧：把带渲染平滑的共边索引分段建好（缓存命中零成本）。
 * 建完写入同一个引用缓存，之后 `renderEdgeIndexFor` 与同步路径拿到的是**同一个**对象。
 */
export function* prepareRenderEdgeIndexSteps(terrain, { quantum = VERTEX_QUANTUM } = {}) {
  if (quantum === VERTEX_QUANTUM && _renderEdgeIndexCache && _renderEdgeIndexCache.terrain === terrain) {
    return _renderEdgeIndexCache.index;
  }
  const it = buildEdgeIndexNumericSteps(terrain, { quantum, render: true });
  let r = it.next();
  while (!r.done) { yield r.value; r = it.next(); }
  if (quantum === VERTEX_QUANTUM) _renderEdgeIndexCache = { terrain, index: r.value };
  return r.value;
}

/**
 * 2026-12-20 首进分帧：原始（未平滑）共边索引的分段构建（`extendChainEndsToCoast` 判海岸用）。
 * 与 `edgeIndexFor` 共用同一份引用缓存。
 */
export function* prepareEdgeIndexSteps(terrain, { quantum = VERTEX_QUANTUM } = {}) {
  if (quantum === VERTEX_QUANTUM && _edgeIndexCache && _edgeIndexCache.terrain === terrain) {
    return _edgeIndexCache.index;
  }
  const it = buildEdgeIndexNumericSteps(terrain, { quantum, render: false });
  let r = it.next();
  while (!r.done) { yield r.value; r = it.next(); }
  if (quantum === VERTEX_QUANTUM) _edgeIndexCache = { terrain, index: r.value };
  return r.value;
}

/**
 * 按归属把共边索引分拣成国界边（纯函数，**不碰几何** —— 可以接引用缓存的索引）。
 * 口径与 `buildPolityBorderEdges` 逐条相同：两侧都无主 → 不算国界。
 * @param {Map} index `buildEdgeIndex` / `edgeIndexFor` 的产物
 * @param {string[]} owners 每个省下标的势力 id（空串 = 无主）
 */
export function buildPolityBordersFromEdges(index, owners) {
  const out = [];
  const own = owners || [];
  for (const e of (index || new Map()).values()) {
    if (e.provs.length < 2) continue;
    const first = own[e.provs[0]] || '';
    let differs = false;
    for (let k = 1; k < e.provs.length; k++) {
      if ((own[e.provs[k]] || '') !== first) { differs = true; break; }
    }
    if (!differs) continue;
    if (e.provs.every(i => !(own[i] || ''))) continue;   // 两侧都无主 → 不是国界
    out.push(e);
  }
  return out;
}

/**
 * 国界边（2026-11-03）：共边索引里**两侧归属不同**的那些边。
 * 口径：两侧都无主 → 不算国界（无主地之间没有国界；否则整张图会被画满）。
 *
 * ⚠️ 几何走引用缓存、归属每次现算：撤销一笔归属（ownership 换新对象）不会再重建索引。
 * @param {Array} provinces
 * @param {(prov:object, idx:number)=>string} ownerOf 势力 id（空串 = 无主）
 * @returns {Array<{a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>}
 */
export function buildPolityBorderEdges(provinces, ownerOf, { quantum = VERTEX_QUANTUM } = {}) {
  // 2026-11-27：国界边必须取**渲染环**的顶点，否则和省份填色/海岸不是同一条线。
  const index = renderEdgeIndexFor(provinces, { quantum });
  const owners = (provinces || []).map((p, i) => String((ownerOf ? ownerOf(p, i) : '') || ''));
  return buildPolityBordersFromEdges(index, owners);
}

/**
 * 找出“这些顶点在别的省份里的同位顶点”。
 *
 * @param {Array} provinces
 * @param {{provIdx:number, ringIdx:number}} ref 参考顶点所在的省与环
 * @param {Array<number>} vertexIdxs 参考环上被拖动的顶点下标
 * @param {object} built `buildCoincidentIndex` 的返回值
 * @returns {{links: Array, truncated: boolean, sharedCount: number, provinces: number[]}}
 *   `links[i]` = `{ provIdx, ringIdx, vertexIdx, srcVertexIdx, dx, dy }`：
 *   把 `provIdx` 那个省的 `vertexIdx` 顶点按 `(dx, dy)` 平移，就与参考顶点严格重合。
 */
export function findLinkedVertices(provinces, ref, vertexIdxs, built, { quantum = VERTEX_QUANTUM } = {}) {
  const empty = { links: [], truncated: false, sharedCount: 0, provinces: [] };
  if (!built || !built.index || !Array.isArray(vertexIdxs) || !vertexIdxs.length) return empty;
  const prov = (provinces || [])[ref?.provIdx];
  if (!prov) return empty;
  const rings = provinceRings(prov);
  const ring = rings[ref.ringIdx] || rings[0];
  if (!ring) return empty;

  const links = [];
  const seen = new Set();
  const provSet = new Set();
  let truncated = false;
  for (const vi of vertexIdxs) {
    const p = ring.points[vi];
    if (!p) continue;
    const x = px(p);
    const y = py(p);
    const key = vertexKey(x, y, quantum);
    if (!key) continue;
    for (const hit of (built.index.get(key) || [])) {
      if (hit.provIdx === ref.provIdx && hit.ringIdx === ref.ringIdx) continue;   // 自己
      const sig = `${hit.provIdx}|${hit.ringIdx}|${hit.vertexIdx}`;
      if (seen.has(sig)) continue;
      if (links.length >= MAX_LINKED_VERTICES) { truncated = true; break; }
      seen.add(sig);
      provSet.add(hit.provIdx);
      links.push({
        provIdx: hit.provIdx,
        ringIdx: hit.ringIdx,
        vertexIdx: hit.vertexIdx,
        srcVertexIdx: vi,
        dx: x - hit.x,
        dy: y - hit.y,
      });
    }
    if (truncated) break;
  }
  return { links, truncated, sharedCount: links.length, provinces: [...provSet] };
}

/**
 * 把一组位移应用到一份顶点数组上（**返回新数组**，不就地改）。
 * Bezier 控制点 `controlIn/controlOut` 是**相对偏移**，跟着顶点走即可（原样带上）。
 */
export function shiftPoints(points, moves) {
  const out = (points || []).map((p) => {
    const q = { x: px(p), y: py(p) };
    if (p && p.controlIn) q.controlIn = { ...p.controlIn };
    if (p && p.controlOut) q.controlOut = { ...p.controlOut };
    return q;
  });
  for (const m of (moves || [])) {
    const p = out[m.idx];
    if (!p) continue;
    p.x += m.dx;
    p.y += m.dy;
  }
  return out;
}

/**
 * 框选命中：返回落在世界坐标矩形内的顶点下标。
 * 判据是**顶点的当前位置**（`points` 而非原始 JSON）—— 拖拽预览期间框选也该按看到的走。
 */
export function verticesInBox(points, box) {
  if (!Array.isArray(points) || !box) return [];
  const x0 = Math.min(box.x0, box.x1);
  const x1 = Math.max(box.x0, box.x1);
  const y0 = Math.min(box.y0, box.y1);
  const y1 = Math.max(box.y0, box.y1);
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const x = px(points[i]);
    const y = py(points[i]);
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push(i);
  }
  return out;
}
