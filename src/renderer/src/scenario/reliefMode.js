// scenario/reliefMode.js — 政治档要不要叠地形浮雕栅格的**唯一判据**（2026-12-07，P1 平涂化）
//
// 为什么需要这一份：浮雕底（`heightmapRaster` 的 `relief` 档）是**栅格当内容** —— 它决定你看见
// 什么颜色，而不是加速。用户 2026-12-06 的原话是“所有涉及栅格的东西全让地图变丑……扔掉栅格才
// 极大改善”，同机位 A/B 实测 18.5% 像素差异全在陆地：叠浮雕 → 国色被灰斑吃掉、发土发糊、
// 省界糊进纹理；不叠 → 国色饱和、块面干净。所以政治档**默认平涂**，浮雕改成用户显式选的图层。
//
// 判据顺序（任何一条不满足就是不叠）：
//   ① 排障口 `window.__SITIAN_SCENARIO_RELIEF__`：false = 强制关（drill 用它做对照）；
//      true = 强制开（同样的 drill 用它读回“开”的状态）。两者都不是产品默认。
//   ② 档位：只有政治档（`landsea` / `none`）才谈得上浮雕；height/temp/prec/satellite/terrain
//      自己就是地形图，再叠一层只会糊（沿 2026-11-03 的原口径）。
//   ③ 底图真有高度图（没有就没有浮雕可画）。
//   ④ 产品默认 = **关**；只有用户勾了图层里的“地形浮雕”才叠。
//
// ⚠️ 旧口径是 ①③ 两条就够了（`undefined` 也当开）—— 那正是“靠排障口当默认”，本条把它拆开：
//    排障口只负责**强制**，默认值归 ④。
//
// 纯函数、不碰 canvas / Vue / store：Node 单测直接喂参数（`scripts/tests/unit/test_scenario_relief.js`）。

/**
 * 政治档是否叠地形浮雕栅格。
 *
 * @param {string} rasterLayer  当前底图栅格层（none / landsea / satellite / terrain / height / temp / prec）
 * @param {boolean} hasHeightmap 当前底图有没有可用高度图
 * @param {boolean} userWants    用户在图层里勾了“地形浮雕”没有（产品默认 false）
 * @param {boolean|undefined} [override] 排障口的值（`window.__SITIAN_SCENARIO_RELIEF__`）
 * @returns {boolean}
 */
export function reliefEnabled(rasterLayer, hasHeightmap, userWants, override) {
  if (override === false) return false;              // ① 强制关（drill 对照口）
  if (rasterLayer !== 'landsea' && rasterLayer !== 'none') return false;   // ② 只跑政治档
  if (!hasHeightmap) return false;                   // ③ 没高度图 = 没浮雕
  if (override === true) return true;                 // ① 强制开（读回/对照组）
  return userWants === true;                          // ④ 产品默认平涂，用户勾了才叠
}
