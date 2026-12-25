// utils/popThemeDefs.js — 自然地理专题（土壤、流域、农业潜力、宜居度、人口承载、柯本气候、生物群系、植被覆盖）的**纯数据定义**
//
// 单一来源：土壤类型/颜色/肥力基准、农业潜力与宜居度的色带、流域出口类型文案、
// 柯本气候分类表、生物群系中文名、植被覆盖色带。
// `provinceGen/popThemes.js`（数据层）与 `utils/heightmapRaster.js`（渲染层）都从这里取，
// 避免“生成一套、画一套”的双源漂移。
//
// 口径来源：`build/round-1223-planetforge/manual-text.txt` A3–A9（2026-12-23 登记在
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

/** 人口承载色带（低 → 高；暖砂到深赭红，与农业绿 / 宜居青绿区分） */
export const POPCAP_RAMP = Object.freeze([
  '#fff2e0', '#fbd9b0', '#f6bd7c', '#ea9a55', '#d6773a', '#b05627', '#7d3218',
]);

/** 流域出口类型 → 人类可读文案（图例用） */
export const OUTLET_TYPE_LABELS = Object.freeze({
  sea: '入海',
  lake: '入湖',
  inland: '内流',
});

/**
 * 柯本气候分类（年值简化，2026-12-25）—— 下标 = `heightmap.koppen` 的落盘编码（0 = 水体/无）。
 * `group` 是五类：A 热带 / B 干旱 / C 温带 / D 冷温带 / E 极地高山（手册 A3 口径）。
 * 只有年温 + 湿度（缺月值）→ 未分 w/s 季节型，亚类按「温度带 × 湿度」细分
 * （判据在 `provinceGen/popThemes.js#classifyKoppenKey`）。
 *
 * 顺序改动会改变旧数据的含义 —— 只能追加，不能插队。
 */
export const KOPPEN_TYPES = Object.freeze([
  { key: 'none', group: '', name: '水体', color: '#24455f' },
  { key: 'Af', group: 'A', name: '热带雨林', color: '#0c7cba' },
  { key: 'Am', group: 'A', name: '热带季风', color: '#3aa1d4' },
  { key: 'Aw', group: 'A', name: '热带草原', color: '#6fc2de' },
  { key: 'BWh', group: 'B', name: '热带沙漠', color: '#d63a2f' },
  { key: 'BWk', group: 'B', name: '温带沙漠', color: '#e8a08c' },
  { key: 'BSh', group: 'B', name: '热带半干旱', color: '#ef9a3c' },
  { key: 'BSk', group: 'B', name: '冷温带半干旱', color: '#f3cf62' },
  { key: 'Csa', group: 'C', name: '地中海', color: '#d6d23c' },
  { key: 'Cfa', group: 'C', name: '温带湿润', color: '#7fc45c' },
  { key: 'Cfb', group: 'C', name: '温带海洋', color: '#2f9350' },
  { key: 'Cw', group: 'C', name: '温带半干旱', color: '#a8c96a' },
  { key: 'Df', group: 'D', name: '冷温带湿润', color: '#2a8f8f' },
  { key: 'Ds', group: 'D', name: '冷温带半干旱', color: '#7fb7a8' },
  { key: 'ET', group: 'E', name: '苔原', color: '#a9b4bd' },
  { key: 'EF', group: 'E', name: '冰原', color: '#eef3f7' },
  { key: 'H', group: 'E', name: '高山', color: '#8f949c' },
]);

/** 柯本气候分类 key 列表（下标即落盘编码） */
export const KOPPEN_KEYS = Object.freeze(KOPPEN_TYPES.map((t) => t.key));

/**
 * 生物群系中文名 —— **下标 = `heightMath.BIOME_KEYS` 顺序**（`heightmap.biome` 的落盘编码）。
 * 颜色不在这里另存一份：渲染层用 `heightmapRaster.BIOME_RGB`（同一序）。
 */
export const BIOME_THEME_NAMES = Object.freeze([
  '海洋', '热沙漠', '冷沙漠', '热带草原', '草原', '热带季雨林', '温带落叶林',
  '热带雨林', '温带雨林', '针叶林', '冻原', '冰川', '湿地', '地中海灌丛', '高山', '海滩',
]);

/** 植被覆盖色带（0 荒漠裸岩 → 100 密林；手册 A9 口径） */
export const VEG_RAMP = Object.freeze([
  '#e6d8b5', '#d9cf94', '#c3c877', '#9dc167', '#6faf5a', '#3f8f4f', '#1f6e3f',
]);

/** 自然地理专题的标题（状态栏与图例共用） */
export const POP_THEME_LABELS = Object.freeze({
  soil: '土壤',
  basin: '流域',
  agri: '农业潜力',
  habitability: '宜居度',
  popcap: '人口承载',
  koppen: '柯本气候',
  biome: '生物群系',
  veg: '植被覆盖',
});

/** 自然地理专题的八个图层 id（`layerMode.js` 与闸门共用） */
export const POP_THEME_IDS = Object.freeze(['soil', 'basin', 'agri', 'habitability', 'popcap', 'koppen', 'biome', 'veg']);
