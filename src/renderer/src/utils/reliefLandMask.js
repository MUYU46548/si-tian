// utils/reliefLandMask.js — 浮雕栅格的**陆地区域**来源（2026-11-29）
//
// ── 它解决什么 ──────────────────────────────────────────────────────────────
// 剧本画布的浮雕底（`heightmapRaster` 的 `relief` 档）原来按**插值高度 ≥ 20** 分海陆。
// 高度场是**格点**上的，海岸线是**省界/海岸环**上的 —— 两条线最多差半格（cells 图上实测
// 一格 ≈ 3.8 世界单位 ≈ 8–12 屏幕像素）。于是陆色会从省色块外缘漏出去一条"浅黄沙滩"：
// 用户 2026-11-28 报的「诡异海滩」里，最显眼的那圈就是它，不是色带本身。
//
// 修法：把海岸环交给栅格当**掩膜**——陆侧只画在环内、海侧只画在环外，与画出来的海岸线
// 同一条边（`heightmapRaster#buildLandMaskRaster` 把它栅格化成逐像素 0/1）。
//
// ── 为什么只对 cells 地图启用 ───────────────────────────────────────────────
// 导入 .map / 造陆老图的**高度格与矢量海岸线**可能差整一格（见 2026-11-04 诊断卡：
// 「海岸阴影真凶：浮雕栅格跨海陆插值 + 高度格与矢量海岸线错位」）。那种图上直接套掩膜会把
// 陆地内侧一格画成海色 —— 比现在的软晕更显眼。所以先只覆盖 cells 生成的地图
// （`terrain[].id` 以 `cellprov_` 开头，且生成时写入了 `landFeatures`），老图保持旧口径。
//
// 纯函数、不碰 canvas / Vue / store：栅格化在 heightmapRaster 里做，这里只决定"拿哪些环"。

/**
 * 浮雕掩膜是否启用（排障/对照口：`window.__SITIAN_RELIEF_MASK__ = false` 关掉）。
 * 默认开 —— 没写这一句时与"产品口径"一致。
 */
export function reliefMaskEnabled() {
  if (typeof window === 'undefined' || !window) return true;
  return window.__SITIAN_RELIEF_MASK__ !== false;
}

/**
 * **是否把掩膜也套到非 cells 地图**（2026-11-29 导入图验证用的临时口子）。
 *
 * 默认关：导入 .map / 造陆图的高度格与矢量海岸线可能差一整格，直接上掩膜有"陆侧一格变海"的风险。
 * 设 `window.__SITIAN_RELIEF_MASK_ALL__ = true` 可强制启用，用来出 A/B 证据；
 * 验证结论出来后再决定是删掉这个口子还是把它变成默认。
 */
export function reliefMaskAllEnabled() {
  if (typeof window === 'undefined' || !window) return false;
  return window.__SITIAN_RELIEF_MASK_ALL__ === true;
}

/** cells 生成的地图：省份 id 是 `cellprov_<n>`（生成器 `provinceGen/scenario.js` 写死的） */
function isCellsMap(terrain) {
  if (!Array.isArray(terrain)) return false;
  for (let i = 0; i < terrain.length; i++) {
    const id = String((terrain[i] && terrain[i].id) || '');
    if (id.indexOf('cellprov_') === 0) return true;
  }
  return false;
}

/**
 * 取浮雕掩膜要用的陆地环（世界坐标的闭合环数组）。
 *
 * 顺序：① `baseMap.landFeatures`（cells 生成时与省界同源的海岸环；导入 .map 也有）；
 *       ② 退路：省份多边形（只取 `kind !== 'sea'`）。
 *
 * @param {object} baseMap 当前底图
 * @returns {Array<Array<{x:number,y:number}|number[]>>|null} null = 本图不启用掩膜
 */
export function reliefLandRings(baseMap) {
  if (!baseMap) return null;
  const terrain = Array.isArray(baseMap.terrain) ? baseMap.terrain : [];
  if (!terrain.length) return null;
  if (!isCellsMap(terrain) && !reliefMaskAllEnabled()) return null;

  const feats = Array.isArray(baseMap.landFeatures) ? baseMap.landFeatures : [];
  const rings = [];
  for (let i = 0; i < feats.length; i++) {
    const f = feats[i];
    const pts = f && Array.isArray(f.points) ? f.points : null;
    if (pts && pts.length >= 3) rings.push(pts);
  }
  if (rings.length) return rings;

  // landFeatures 还没写进来（老存档 / 生成中断）→ 用省份外环，几何同源，效果一样
  const provRings = [];
  for (let i = 0; i < terrain.length; i++) {
    const p = terrain[i];
    if (!p || p.kind === 'sea') continue;
    const pts = Array.isArray(p.points) ? p.points : null;
    if (pts && pts.length >= 3) provRings.push(pts);
  }
  return provRings.length ? provRings : null;
}
