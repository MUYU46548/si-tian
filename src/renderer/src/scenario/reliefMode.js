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

/**
 * 国色块要不要乘一层地形明暗（政治档“透出地形”的**唯一判据**）。2026-12-11。
 *
 * 🔴 **默认改回「关」**，而且这不是退步 —— 是量出来的结论：
 *   用户 2026-12-10 要求「政治图完全平是权宜之计，能做到就该透出地形」；
 *   2026-12-11 看到成品后判「**这张图依然很丑，完全不如不管地形**」。
 *   实测也支持这个判断：我们的高度场只有 ~6 万格程序化噪声，把它当亮度场铺到国色上，
 *   出来的是“脏斑块”，不是地理；EU4 之所以能透，是因为它有 5632×2048 级别的
 *   手绘 `terrain.bmp` + `world_normal.bmp` 法线光照（见 `refs/SOURCES.md §三`）。
 *
 *   所以：**平涂 = 当前资产水平下更好看的那一版**，地形改成**显式开关**，
 *   等高度场分辨率 + 法线光照做完再翻回默认。
 *   排障口 `window.__SITIAN_COUNTRY_SHADE__ = true` 可强制开（做 A/B 与将来验收用）。
 *
 * @param {string} rasterLayer 当前底图栅格层
 * @param {boolean} hasHeightmap 有没有可用高度图
 * @param {boolean|undefined} [override] 排障口 `window.__SITIAN_COUNTRY_SHADE__`
 *        （true = 强制开 / false = 强制关 / undefined = 产品默认，即**关**）
 * @returns {boolean}
 */
export function countryShadeEnabled(rasterLayer, hasHeightmap, override) {
  if (rasterLayer !== 'landsea' && rasterLayer !== 'none') return false;   // 只跑政治档
  if (!hasHeightmap) return false;                   // 没高度图 = 没有起伏可透
  return override === true;                           // 产品默认平涂；显式开才透地形
}

/**
 * 政治档地形调制图的**默认系数**（2026-12-11）。**不许在别处再写第二份**。
 *
 * 两点口径（都是用户当天的话逼出来的）：
 *   · `altGain` —— **海拔**项：高原/山体本身发亮。“EU4 的地形甚至是亮的，有山脉和高原的地方很亮。”
 *   · `lightGain` —— **坡向**项：脊亮谷暗，负责“立体”。
 *   · `norm` —— 陡峭度除数，越小越陡（坡向项更敏感）。
 *
 * 为什么放在这里而不是直接写在画法里：这三个数是**观感参数**，用户要能调。
 * 现在先做成单一常量 + 排障口覆盖（`window.__SITIAN_COUNTRY_SHADE_GAINS__`），
 * 等「地图风格」设置落地时直接接到 UI —— 别再散落在各层里写死。
 */
export const COUNTRY_SHADE_GAINS = Object.freeze({
  altGain: 0.44,
  lightGain: 0.34,
  norm: 0.42,
});

/** 当前生效的系数（读排障口；非法值回落默认，逐项校验） */
export function countryShadeGainsNow() {
  const o = (typeof window !== 'undefined' && window) ? window.__SITIAN_COUNTRY_SHADE_GAINS__ : undefined;
  const src = o && typeof o === 'object' ? o : {};
  const pick = (k) => (Number.isFinite(Number(src[k])) ? Number(src[k]) : COUNTRY_SHADE_GAINS[k]);
  return { altGain: pick('altGain'), lightGain: pick('lightGain'), norm: pick('norm') };
}
