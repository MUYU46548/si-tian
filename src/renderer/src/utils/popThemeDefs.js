// utils/popThemeDefs.js — Pop/专题（土壤、流域、农业潜力、宜居度）的**纯数据定义**
//
// 单一来源：土壤类型/颜色/肥力基准、农业潜力与宜居度的色带、流域出口类型文案。
// `provinceGen/popThemes.js`（数据层）与 `utils/heightmapRaster.js`（渲染层）都从这里取，
// 避免“生成一套、画一套”的双源漂移。
//
// 口径来源：`build/round-1223-planetforge/manual-text.txt` A5–A8（2026-12-23 登记在
// `refs/SOURCES.md` #15）。竞品源码 PolyForm Noncommercial 1.0.0 不可复制，本表为自写。

/**
 * 土壤类型表。下标 = `heightmap.soil` 的落盘编码（0 = 水体/无土）。
 * `fertility` 是肥力基准（0..1），农业潜力/宜居度会再叠气候、坡度与水源。
 *
 * 顺序改动会改变旧数据的含义 —— 只能追加，不能插队。
 */
export const SOIL_TYPES = Object.freeze([
  { key: 'none', name: '水体 / 无土', color: '#24455f', fertility: 0 },
  { key: 'alluvial', name: '冲积土', color: '#c9b27a', fertility: 0.95 },
  { key: 'chernozem', name: '黑土', color: '#4a3f33', fertility: 0.9 },
  { key: 'brown', name: '棕壤 / 褐土', color: '#9a6b45', fertility: 0.75 },
  { key: 'laterite', name: '红壤 / 砖红壤', color: '#b5533c', fertility: 0.55 },
  { key: 'chestnut', name: '栗钙土 / 草原土', color: '#b89a5e', fertility: 0.55 },
  { key: 'desert', name: '荒漠土', color: '#e0d2a8', fertility: 0.15 },
  { key: 'podzol', name: '灰化土 / 针叶林土', color: '#8f9a8a', fertility: 0.35 },
  { key: 'tundra', name: '苔原土 / 冻土', color: '#9aa9b0', fertility: 0.1 },
  { key: 'mountain', name: '山地薄土', color: '#a8a29a', fertility: 0.2 },
  { key: 'peat', name: '沼泽土', color: '#4f6f52', fertility: 0.45 },
  { key: 'ice', name: '冰川 / 裸岩', color: '#d7e2e8', fertility: 0.05 },
]);

/** 土壤类型 key 列表（下标即落盘编码） */
export const SOIL_KEYS = Object.freeze(SOIL_TYPES.map((t) => t.key));

/** 土壤类型 → 肥力基准（0..1） */
export const SOIL_FERTILITY = Object.freeze(SOIL_TYPES.map((t) => t.fertility));

/** 农业潜力色带（低 → 高；偏黄褐到深绿） */
export const AGRI_RAMP = Object.freeze([
  '#f2e6c9', '#e8d79a', '#d5d78d', '#c2d47a', '#9ccb6e', '#6fb35a', '#3f8f4a',
]);

/** 宜居度色带（低 → 高；偏灰蓝到青绿） */
export const HABITABILITY_RAMP = Object.freeze([
  '#e6eef0', '#d3e4e0', '#b9d9d0', '#97c8bc', '#75b5a6', '#52a08e', '#2f8c77',
]);

/** 流域出口类型 → 人类可读文案（图例用） */
export const OUTLET_TYPE_LABELS = Object.freeze({
  sea: '入海',
  lake: '入湖',
  inland: '内流',
});

/** 土壤/农业/宜居专题的标题（状态栏与图例共用） */
export const POP_THEME_LABELS = Object.freeze({
  soil: '土壤',
  basin: '流域',
  agri: '农业潜力',
  habitability: '宜居度',
});

/** Pop/专题的四个图层 id（`layerMode.js` 与闸门共用） */
export const POP_THEME_IDS = Object.freeze(['soil', 'basin', 'agri', 'habitability']);
