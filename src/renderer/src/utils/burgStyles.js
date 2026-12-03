// utils/burgStyles.js — 聚落规模表（画布 / SVG 导出 / 编辑面板**同一份**）
//
// 2026-12-02：从 `ScenarioMap.vue` 抽出来。导出要画聚落点，不能在导出侧再抄一份
// 颜色/半径 —— 两份必然漂移（本项目“两处各写一份”踩过多次）。
export const BURG_SIZES = Object.freeze([
  { id: 'capital', name: '首都', radius: 5.5, color: '#ffd700', basePop: 100 },
  { id: 'city', name: '城市', radius: 4.5, color: '#e2e8f0', basePop: 50 },
  { id: 'town', name: '城镇', radius: 3.5, color: '#94a3b8', basePop: 20 },
  { id: 'village', name: '村庄', radius: 2.5, color: '#64748b', basePop: 5 },
]);

/** 聚落的规模定义（未知 size 回退到“城市”，与画布 `|| BURG_SIZES[1]` 同口径） */
export function burgSizeOf(burg) {
  const id = burg && burg.size;
  return BURG_SIZES.find((s) => s.id === id) || BURG_SIZES[1];
}

/**
 * 人口显示（— / 整数 / 一位小数）—— 画布、SVG 导出、属性面板共用一份。
 * 2026-12-03 从 ScenarioMap.vue 搬来（SFC 体量闸门）。
 */
export function formatPopulation(pop) {
  if (!pop) return '—';
  return pop >= 100 ? String(Math.round(pop)) : pop.toFixed(1);
}