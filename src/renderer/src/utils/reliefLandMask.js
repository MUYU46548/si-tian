// utils/reliefLandMask.js — 浮雕栅格的**陆地区域**来源（2026-11-29；同日按 D-300 S1 放开到导入图）
//
// ── 它解决什么 ──────────────────────────────────────────────────────────────
// 剧本画布的浮雕底（`heightmapRaster` 的 `relief` 档）原来按**插值高度 ≥ 20** 分海陆。
// 高度场是**格点**上的，海岸线是**省界/海岸环**上的 —— 两条线最多差半格（cells 图上实测
// 一格 ≈ 3.8 世界单位 ≈ 8–12 屏幕像素）。于是陆色会从省色块外缘漏出去一条"浅黄沙滩"：
// 用户 2026-11-28 报的「诡异海滩」里，最显眼的那圈就是它，不是色带本身。
//
// 修法：把**海岸环**交给栅格当掩膜——陆侧只画在环内、海侧只画在环外，与画出来的海岸线
// 同一条边（`heightmapRaster#buildLandMaskRaster` 把它栅格化成逐像素 0/1）。
//
// ── 哪些图启用（2026-11-29 方寸问卷 D-300 S1：A. 也开，先按海岸环）────────────
// 只认 `baseMap.landFeatures`（导入 .map 的高精度海岸环 / cells 生成时写入的海岸环）。
// 没有 landFeatures 的图（造陆出来的底图、老存档）**不启用**，保持旧口径 ——
// 不用省份多边形兜底：省不一定铺满整块陆地（示例 fixture 就是 3 个省铺一块大陆），
// 拿省界当"陆地"会把没省的海岸陆地整片刷成海色。
//
// 真实 415 省 desite 底图同机位 A/B（`build/imported-mask/20261129-105853/`）：
// 掩膜修掉海岸外溢（含一个"一格方角"），内侧无成片海色；diff>60 仅 254 px（0.02%）。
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
 * 取浮雕掩膜要用的陆地环（世界坐标的闭合环数组）。
 *
 * 只认 `baseMap.landFeatures`；没有就返回 null（本图不启用掩膜，旧口径）。
 *
 * @param {object} baseMap 当前底图
 * @returns {Array<Array<{x:number,y:number}|number[]>>|null}
 */
export function reliefLandRings(baseMap) {
  if (!baseMap) return null;
  const feats = Array.isArray(baseMap.landFeatures) ? baseMap.landFeatures : [];
  const rings = [];
  for (let i = 0; i < feats.length; i++) {
    const f = feats[i];
    const pts = f && Array.isArray(f.points) ? f.points : null;
    if (pts && pts.length >= 3) rings.push(pts);
  }
  return rings.length ? rings : null;
}
