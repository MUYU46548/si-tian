// utils/cellsDensity.js — cells 生成省的**默认规模**（2026-11-29）
//
// 用户 2026-11-29 原话：“这 5000 省放在了一张过小的地图里，导致看起来没什么实际价值
//（我们不做 EU5 那种超碎地块，EU4 的划分密度够看了）”。
// 旧面板不分地图大小一律写 5000 省 / 300 势力 —— 示例图（771×455）上每省只有十几像素，
// 看上去就是噪点。这里按**地图面积**给默认值：约 35×35 世界单位一省（示例图 ≈ 290 省），
// 势力约 16 省一个。纯函数，Node 可测。
//
// 不是硬上限：`generateCellsProvinces` 的 opts 仍然能传任意数（压测/特例直接传）。
// 只是**面板按钮的默认值**不再把 5000 塞进小地图。

/** 每省目标面积（世界单位²）：35×35 ≈ 1225 */
export const CELLS_AREA_PER_PROVINCE = 1200;
/** 每势力目标省数（EU4 观感：一个势力十几个省） */
export const CELLS_PROVINCES_PER_POLITY = 16;
export const CELLS_MIN_PROVINCES = 120;
export const CELLS_MAX_PROVINCES = 3000;
export const CELLS_MAX_POLITIES = 300;

/**
 * 地图尺寸 → 默认省/势力数。
 * @param {number} width 地图世界宽 @param {number} height 地图世界高
 * @returns {{provinces:number, polities:number}}
 */
export function cellsDefaultsForSize(width, height) {
  const w = Number(width) > 0 ? Number(width) : 1600;
  const h = Number(height) > 0 ? Number(height) : 1000;
  const raw = Math.round((w * h) / CELLS_AREA_PER_PROVINCE);
  const provinces = Math.max(CELLS_MIN_PROVINCES, Math.min(CELLS_MAX_PROVINCES, raw));
  const polities = Math.max(8, Math.min(CELLS_MAX_POLITIES,
    Math.round(provinces / CELLS_PROVINCES_PER_POLITY)));
  return { provinces, polities };
}
