import { mixCssColor } from './colorMix';

/**
 * 剧本地图的**配色单一来源**（2026-10-01）。
 *
 * 为什么单独一个模块：这些常量原先散在三个文件里 —— 省份色板与海域色在 `ScenarioMap.vue`，
 * 边界色在 `composables/useScenarioExport.js`，兜底色板在 `composables/useProvinceBrush.js`。
 * 导出链与画布一旦各持一份，就会出现“画布上是水域蓝、导出图里是灰”这类**不报错的**不一致
 * （本项目已在高度图 / 参考图 / 势力名三处各付过一次代价）。
 *
 * ⚠️ 只放“颜色常量”，不放算法 —— 海域判据（`kind === 'sea'`）在 `provinceRings` /
 *    `resolveProvinceKind` 那一层，别在这里再判一次。
 */

/** 新建省份的色板轮转（确定性 —— 颜色不随机，测试可断言、用户可预期） */
export const PROVINCE_PALETTE = Object.freeze([
  '#9ec9a8', '#c9b48a', '#a99ac9', '#c99a9a', '#8fb8c9',
  '#c9c48a', '#b8a4c9', '#8ac9bb', '#c9a88f', '#a4b8c9',
]);

/** 下一个省份色（按已存在省份数轮转） */
export function nextProvinceColor(count) {
  return PROVINCE_PALETTE[count % PROVINCE_PALETTE.length];
}

/**
 * P4：海域（`kind === 'sea'`）有自己的视觉 —— 淡色水面 + **淡虚线海界**
 * （虚线是“这是水域”的约定），且**不参与势力归属着色**（海不是谁的领土）。
 * 导出链必须用同一对颜色，否则水面与陆地分不开。
 */
export const SEA_FILL = 'rgba(74, 118, 158, 0.42)';
export const SEA_EDGE = 'rgba(206, 228, 244, 0.75)';

/**
 * 政治档（landsea）的 **EU4 式海区线**（2026-12-19，用户：“EU4 式的海洋省份
 * （对海洋进行分区，分为近海和远海等）”）：海-海共边一条淡线，比陆地省界弱得多；
 * 色相跟海面（#24455f）同族、只提亮——不是 12-02 那种六边形虚线格纸。
 * 画布用这一份；导出链不动（导出仍按 SEA_EDGE 虚线口径）。
 */
export const SEA_ZONE_BORDER_COLOR = 'rgba(156, 196, 222, 0.34)';

/**
 * 陆地省界色（画布与 SVG 导出共用；海界用 SEA_EDGE + 虚线区分）。
 *
 * 2026-10-27：中性灰 `#8d8a82` → **细棕** `#7b5b3f`（用户参照的意大利地形图里省界是
 * 细棕线，不是灰线；灰线压在地形分带与势力色上发脏，棕线读起来像墨线）。
 * 必须**不透明**：共边会被相邻两省各描一次，半透明叠加后共边比独边深（旧坑，见 ScenarioMap）。
 */
export const BORDER_COLOR = 'rgba(24, 20, 18, 0.66)';

/**
 * 导出图（SVG / PNG）的“纸面”底色（2026-10-25）。
 *
 * 为什么与画布底色分开：画布是**编辑界面**，`#1a2a3a` 的深色不刺眼；导出是**成品图**，
 * 同一块近黑的海面在纸/屏幕上像一块洞（用户原话“海洋黑底很影响观感”）。
 * 这里只改"没有海域省时露出的纸面"，**不动** `SEA_FILL` / 海域判据 —— 那些仍然一份。
 */
export const EXPORT_OCEAN = '#24455f';

/**
 * 政治水洗比例（2026-11-03 的 `POLITICAL_WASH`，2026-11-29 搬到 `utils/scenarioPalette.js` 并定为 0.50）。
 *
 * 含义：**浮雕底打开时**省份填色的 alpha（1 = 旧口径不透明；0.50 = EU4 式"地形从政治色下面透出来"，
 * 同时让省色比旧值 0.42 更"实"一点）。2026-11-29 用户选 D 组时一并定的。
 * 对照口：`window.__SITIAN_POLITICAL_WASH__`（非法值回落 0.50，默认 undefined = 产品口径）。
 * 搬出 `ScenarioMap.vue` 的原因之一：那个文件有 6,120 行闸门（`unit/test_scenario_map_split.js` m1）。
 */
// 2026-12-03（用户「整个地图都烂死了 / 还差得很远」）：0.50 在屏幕上把浮雕压成一张平色纸，
// 实测 wash 0.32 时山脊/谷地读得出来、省色仍分得开。取 0.35（0.50 的一半多一点）。
export const POLITICAL_WASH = 0.35;

/** 当前政治水洗比例（读对照口；非法值回落产品默认） */
export function politicalWashNow() {
  const o = (typeof window !== 'undefined' && window) ? window.__SITIAN_POLITICAL_WASH__ : undefined;
  if (o === undefined || o === null || o === '') return POLITICAL_WASH;
  const n = Number(o);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : POLITICAL_WASH;
}

/**
 * 无主省份的底色（2026-10-27，用户 B1“黑一块白一块”）：纸面底色 + 群系淡淡一调。
 * EU4 的读法是“无主 = 露出地形本色，只有有主的地方才上势力色”。
 * 2026-12-03 从 ScenarioMap.vue 搬来（SFC 体量闸门）；混合走 eraTransition.mixCssColor（唯一实现）。
 */
const UNOWNED_LAND_HEX = '#d8d2c2';
export function unownedProvinceColor(prov, biomeColor) {
  return biomeColor ? mixCssColor(UNOWNED_LAND_HEX, biomeColor, 0.28) : UNOWNED_LAND_HEX;
}
