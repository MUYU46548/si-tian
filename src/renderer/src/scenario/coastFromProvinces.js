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
