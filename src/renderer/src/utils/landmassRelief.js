// utils/landmassRelief.js — **浮雕色带的唯一实现**（2026-11-29 收口）
//
// 本文件同时拥有**两份**陆色带，消费者不同、口径不同，别再各写一份：
//   · `LANDMASS_LAND_STOPS`  —— 造陆面板缩略图 / 出图工具（`LandmassPanel.vue`、
//     `render_landmass_preview.mjs`）：绿系、饱和度高一点，看的是"造出来的陆地长什么样"；
//   · `SCENARIO_RELIEF_STOPS` / `SCENARIO_RELIEF_STOPS_COOL` —— **剧本视图浮雕底**（政治色下面那张"纸"）：
//     低饱和，饱和度全留给政治色（EU4 构图：65% 地形 + 25% 政治 + 10% 线字）。
//
// 🔴 为什么合到一个文件（2026-11-28 踩到的）：这两个色带原来分别定义在两个文件里，**同名**
//    `RELIEF_LAND_STOPS`。上一刀改了 `landmassRelief.js` 里那份，以为"去沙黄"生效了 ——
//    实际剧本画布读的是 `heightmapRaster.js` 里那份，改了等于没改（也不会报错）。
//    现在 `heightmapRaster.js` 只**引用**这里的色带，改浮雕颜色只改这一个文件。
//
// 口径：
//   · 水面按**深度**分两档（深海 / 近岸浅水），海平面处偏青；
//   · `LANDMASS_LAND_STOPS` 的 t 是**相对高度**（0 = 海平面，100 = 最高点）；
//   · `SCENARIO_RELIEF_STOPS` 的 t 是**绝对高度**（与 `heightmapRaster#cellColor` 的 `hm.h` 同口径）；
//   · 全部是 [r,g,b] 整数，调用方自己决定要不要再叠山体阴影。

/** 海平面（与 `heightMath.SEA_LEVEL` / `landmassField.SEA_LEVEL` 同口径） */
export const RELIEF_SEA_LEVEL = 20;

/** 造陆面板 / 出图工具的陆色带（位置 0..1 = 从海岸到最高点） */
export const LANDMASS_LAND_STOPS = Object.freeze([
  [0.00, '#7f9a5e'],   // 海岸滩涂（偏绿）
  [0.18, '#93a06c'],   // 低地
  [0.42, '#b3b095'],   // 丘陵（黄褐）
  [0.68, '#9d9179'],   // 山地（棕）
  [0.86, '#c9bfae'],   // 高山（灰）
  [1.00, '#efeeea'],   // 雪线
]);

/**
 * 剧本浮雕底的陆色带（**现状 / 默认**）：暖砂灰。
 *
 * 2026-11-04 第二十四修把最低带从灰橄榄改成暖砂（`rgb(148,137,112)` → `rgb(176,158,122)`），
 * 当时是为了让海岸读成"滩涂"而不是"脏影"；但落在 cells 图上，低海拔整片偏黄 ——
 * 用户 2026-11-28 报的「浅黄海滩」有一半来自这里（另一半是栅格比海岸线外溢，见 `reliefLandMask.js`）。
 * 默认值先保持现状（不抢在用户选色板之前改观感）；候选见 `SCENARIO_RELIEF_STOPS_COOL`。
 *
 * t = **绝对高度**（与 `hm.h` 同口径：海平面 20、最高 100）。
 */
export const SCENARIO_RELIEF_STOPS = Object.freeze([
  [0, 176, 158, 122],   // 海岸（暖砂/湿地）
  [25, 182, 166, 130],
  [50, 172, 158, 124],
  [70, 173, 166, 135],
  [84, 180, 170, 149],
  [93, 199, 193, 183],
  [100, 238, 239, 240], // 雪线
]);

/**
 * 剧本浮雕底的**冷灰绿**候选色带（2026-11-29，对照图用）。
 *
 * 目标：低海拔不再读成"沙滩"，但明度与现状接近（政治水洗压上去不会整体变暗），
 * 高海拔仍走中性灰 → 雪线。用户挑中后才把它设为默认。
 */
export const SCENARIO_RELIEF_STOPS_COOL = Object.freeze([
  [0, 151, 158, 140],   // 海岸（冷灰绿）
  [25, 158, 165, 147],
  [50, 151, 160, 142],
  [70, 160, 168, 152],
  [84, 178, 182, 170],
  [93, 202, 203, 196],
  [100, 238, 239, 240],
]);

const hex2rgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
const LAND = LANDMASS_LAND_STOPS.map(([t, hex]) => [t, hex2rgb(hex)]);
const SEA_DEEP = [21, 33, 54];
const SEA_SHALLOW = [44, 74, 104];

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * 高度 → 颜色。
 * @param {number} h 高度（0..100）
 * @param {number} [seaLevel] 海平面（默认 20；造陆的动态海平面是分位数，别写死）
 * @returns {[number,number,number]}
 */
export function reliefRgb(h, seaLevel = RELIEF_SEA_LEVEL) {
  const sea = Number.isFinite(seaLevel) ? seaLevel : RELIEF_SEA_LEVEL;
  const v = Number.isFinite(h) ? h : sea;
  if (v < sea) {
    // 深度：海平面以下每 8 个高度点从浅水过渡到深水
    const t = Math.max(0, Math.min(1, (sea - v) / 8));
    return [
      Math.round(lerp(SEA_SHALLOW[0], SEA_DEEP[0], t)),
      Math.round(lerp(SEA_SHALLOW[1], SEA_DEEP[1], t)),
      Math.round(lerp(SEA_SHALLOW[2], SEA_DEEP[2], t)),
    ];
  }
  const t = Math.max(0, Math.min(1, (v - sea) / Math.max(1, 100 - sea)));
  for (let i = 1; i < LAND.length; i++) {
    const [t1, c1] = LAND[i];
    if (t <= t1) {
      const [t0, c0] = LAND[i - 1];
      const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      return [
        Math.round(lerp(c0[0], c1[0], u)),
        Math.round(lerp(c0[1], c1[1], u)),
        Math.round(lerp(c0[2], c1[2], u)),
      ];
    }
  }
  return LAND[LAND.length - 1][1].slice();
}

/**
 * 当前剧本浮雕色带的名字（排障/对照口：`window.__SITIAN_RELIEF_RAMP__ = 'cool'`）。
 * 默认 `'paper'` = 现状暖砂灰；`'cool'` = 冷灰绿候选。别的值一律回落默认（不静默变黑）。
 */
export function reliefRampName() {
  if (typeof window === 'undefined' || !window) return 'paper';
  return window.__SITIAN_RELIEF_RAMP__ === 'cool' ? 'cool' : 'paper';
}

/** 当前剧本浮雕色带（绝对高度 0..100 的分段表） */
export function scenarioReliefStops() {
  return reliefRampName() === 'cool' ? SCENARIO_RELIEF_STOPS_COOL : SCENARIO_RELIEF_STOPS;
}
