// scenario/layerMode.js — 剧本视图“图层”清单与命名的**唯一来源**（2026-12-09）
//
// 为什么要有这一份：用户 2026-12-09 的三条裁决把“图层”定成了产品形态 ——
//   ① 按 EU4 铺 6~8 套（可以慢慢补，不耽误历史剧本上线）；
//   ② 高程分层设色 / 海岸浅滩 / 河流 / 湖泊“看起来都不错”（丑的是起伏明暗/山脊线）；
//   ③ 政治档与地形档“不能同时出现、不见彼此，但**随时可以切换**”。
//
// 也就是说：**切换成本**本身就是需求。此前这条切换藏在“更多 → 图层 · 着色”卡片的第三个下拉里，
// 下拉框自己的名字叫“底图图层”（工程视角），选项七个平铺、没有分组 —— 用户要“随时切换”，
// 却得先想到“更多”、再认出“底图图层”这个词。这一份把“有哪些图层、叫什么、归哪一组”变成数据，
// 界面只负责照它渲染（`LayerColorRow.vue`），状态栏只负责照它报名字（`ScenarioMap.vue`）。
//
// 口径（谁说了算）：
//   · 本文件 = 图层清单 / 人类可读名 / 分组 / 状态栏短名；
//   · `ScenarioMap.rasterLayer` = 当前选中的图层 id（取值必须在本清单里，见 `layerModeOf`）；
//   · `utils/heightmapRaster.js#buildHeightmapRaster` = 每档**怎么画**（本文件不碰画法）。
//
// ⚠️ 本文件只放纯数据 + 纯函数（不 import Vue / 不碰 store），Node 侧可直接单测
//    （`scripts/tests/unit/test_layer_mode.js`）。
// 唯一的例外是 `buildChannelPalette`（纯函数，取自 `utils/heightmapRaster.js`）——
// 通道图层的调色板只有那一份实现，这里只是“该取哪张列表”的路由。

import { buildChannelPalette, soilPalette, basinPalette, koppenPalette, biomePalette } from '../utils/heightmapRaster';
import { POP_THEME_IDS } from '../utils/popThemeDefs';

/**
 * 图层清单（顺序 = 下拉框里的顺序，也是“分组”的先后）。
 *
 * `group` 用意：EU4 的几十套图层是一竖排、按主题分段的。我们只有五套，
 * 但“政治 / 地形 / 专题（气候） / 影像”这四组已经把**它们能不能同时出现**这件事说清楚了
 * —— 同一时刻只画一组（`rasterLayer` 是单选，这是既有实现，本轮不改）。
 *
 * `short` 用于状态栏（那里宽度有限，只留最短可读名）。
 *
 * @type {ReadonlyArray<{id:string,name:string,short:string,group:string,title:string,needsHeight:boolean}>}
 */
export const LAYER_MODES = Object.freeze([
  {
    id: 'landsea',
    name: '政治',
    short: '政治',
    group: '归属',
    title: '政治 —— 省份与势力的色块（国色实色、省界与国界分层）；无主省份直接露出地形。'
      + '想看纯地形（不染势力色）请切到“地形”',
    needsHeight: false,
  },
  {
    id: 'height',
    name: '地形（分层设色）',
    short: '地形',
    group: '地形',
    title: '地形 —— 按高度分层设色：低地绿 → 高原褐 → 山地灰白，配很淡的起伏明暗与谷脊、'
      + '平色湖，海面按离岸远近由浅到深，另有海岸线。要加深起伏请勾“立体”',
    needsHeight: true,
  },
  {
    id: 'terrain',
    name: '地形色带',
    short: '色带',
    group: '地形',
    title: '地形色带 —— 另一套地形配色（偏地表色，不含等高线），与“地形”二选一',
    needsHeight: true,
  },
  {
    id: 'satellite',
    name: '卫星影像',
    short: '影像',
    group: '影像',
    title: '卫星影像 —— 按生物群系上色（森林/沙漠/苔原），高山偏岩灰、雪线更白',
    needsHeight: true,
  },
  {
    id: 'temp',
    name: '气温',
    short: '气温',
    group: '专题',
    title: '气温 —— 专题图：越冷越蓝、越热越红。省份只描边不填色（专题图不该被国色盖住）',
    needsHeight: true,
  },
  {
    id: 'prec',
    name: '降水',
    short: '降水',
    group: '专题',
    title: '降水 —— 专题图：越干越黄、越湿越绿。省份只描边不填色',
    needsHeight: true,
  },
  {
    id: 'soil',
    name: '土壤',
    short: '土壤',
    group: '专题',
    title: '土壤 —— 专题图：按土壤类型上色（冲积土 / 黑土最肥，荒漠土 / 冰川最瘦）',
    needsHeight: true,
  },
  {
    id: 'basin',
    name: '流域',
    short: '流域',
    group: '专题',
    title: '流域 —— 专题图：同色区域汇入同一入海河口、内陆湖或内流洼地；图例列主要流域面积与出口',
    needsHeight: true,
  },
  {
    id: 'agri',
    name: '农业潜力',
    short: '农业',
    group: '专题',
    title: '农业潜力 —— 专题图：综合土壤肥力、积温、降水与地形坡度；越绿越适合耕作',
    needsHeight: true,
  },
  {
    id: 'habitability',
    name: '宜居度',
    short: '宜居',
    group: '专题',
    title: '宜居度 —— 专题图：兼顾气候、水源、地形与土壤的长期定居舒适度',
    needsHeight: true,
  },
  {
    id: 'popcap',
    name: '人口承载',
    short: '承载',
    group: '专题',
    title: '人口承载 —— 专题图：农业潜力 × 宜居度算出的可承载人口潜力（0–100），越深色越能养人（即人口分布专题）',
    needsHeight: true,
  },
  {
    id: 'koppen',
    name: '柯本气候',
    short: '柯本',
    group: '专题',
    title: '柯本气候 —— 专题图：按热带 A / 干旱 B / 温带 C / 冷温带 D / 极地高山 E 五类细分气候带（年值简化），图例带陆地面积占比',
    needsHeight: true,
  },
  {
    id: 'biome',
    name: '生物群系',
    short: '群系',
    group: '专题',
    title: '生物群系 —— 专题图：雨林 / 季雨林 / 稀树草原 / 荒漠 / 落叶林 / 针叶林 / 苔原 / 冰盖等 15 类自然带',
    needsHeight: true,
  },
  {
    id: 'veg',
    name: '植被覆盖',
    short: '植被',
    group: '专题',
    title: '植被覆盖 —— 专题图：从荒漠裸岩到密林的植被浓密程度（0–100）',
    needsHeight: true,
  },
  {
    id: 'culture',
    name: '文化',
    short: '文化',
    group: '人文',
    title: '文化 —— 按文化区上色（生成世界时一起派生）。省份只描边不填色',
    needsHeight: true,
  },
  {
    id: 'religion',
    name: '宗教',
    short: '宗教',
    group: '人文',
    title: '宗教 —— 按宗教区上色（生成世界时一起派生）。省份只描边不填色',
    needsHeight: true,
  },
  {
    id: 'none',
    name: '不画底图',
    short: '无',
    group: '其他',
    title: '不画底图 —— 只在海面底色上画省份与线（排查“这层到底是哪个图层画的”时用）',
    needsHeight: false,
  },
]);

/** 图层 id 清单（给闸门与排障口用：`rasterLayer` 的取值集合就是它） */
export const LAYER_IDS = Object.freeze(LAYER_MODES.map((m) => m.id));

/** 分组顺序（下拉框里的 `<optgroup>` 顺序） */
export const LAYER_GROUPS = Object.freeze(
  LAYER_MODES.reduce((acc, m) => (acc.indexOf(m.group) >= 0 ? acc : acc.concat(m.group)), []),
);

/**
 * 按组取出图层（渲染下拉框用；保持 `LAYER_MODES` 的组内顺序）。
 *
 * @returns {Array<{group:string, items:Array<object>}>}
 */
export function layersByGroup() {
  return LAYER_GROUPS.map((group) => ({
    group,
    items: LAYER_MODES.filter((m) => m.group === group),
  }));
}

/**
 * `rasterLayer` 的取值 → 图层定义。**未知值一律回落到政治档**（`landsea`）。
 *
 * 为什么回落而不是返回 null：`rasterLayer` 是历史数据/排障口都能写的字段，
 * 一个拼错的值不该让整张地图变成空白（那是最难查的一种“没反应”）。
 *
 * @param {string} id
 * @returns {object} `LAYER_MODES` 里的一项
 */
export function layerModeOf(id) {
  const key = String(id || '');
  for (let i = 0; i < LAYER_MODES.length; i++) {
    if (LAYER_MODES[i].id === key) return LAYER_MODES[i];
  }
  return LAYER_MODES[0];
}

/** 状态栏短名（未知值跟 `layerModeOf` 同一条回落口径） */
export function layerShortName(id) {
  return layerModeOf(id).short;
}

/**
 * 这一档是不是“地形图层”（地形类两档 + 卫星影像）。
 *
 * `terrain` / `satellite` 与 `height` 一样是**整幅地形底图**：省份只描边不填色、
 * 海面该按离岸远近取色。分开列是因为画法不同（见 `heightmapRaster#cellColor`），
 * 但“是不是地形图”这个判断只该有一处 —— 调用方别再各自写 `=== 'height' || === 'terrain'`。
 */
export function isTerrainLayer(id) {
  const k = String(id || '');
  return k === 'height' || k === 'terrain' || k === 'satellite';
}

/** 政治档（国色实色、海岸浅滩带）—— 与 `reliefMode.js#reliefEnabled` 的 ② 同一口径 */
export function isPoliticalLayer(id) {
  const k = String(id || '');
  return k === 'landsea' || k === 'none';
}

/**
 * 逐格通道图层（文化 / 宗教，2026-12-09）。
 *
 * 这两档不是“地形底图”（不该有等深线/海岸线），也不是“政治档”（不该被国色盖住）：
 * 它们是**按通道下标上色**的专题图，取色要一份调色板（`utils/heightmapRaster#buildChannelPalette`）。
 * 单独一个判据是因为有三处要按它分流：省填色（只描边）、国界（不画）、海深（不画）。
 */
export function isChannelLayer(id) {
  const k = String(id || '');
  return k === 'culture' || k === 'religion';
}

/** 自然地理专题八档（土壤 / 流域 / 农业潜力 / 宜居度 / 人口承载 / 柯本气候 / 生物群系 / 植被覆盖）：不填省色、要画栅格，但不是地形底图 */
export function isPopThemeLayer(id) {
  return POP_THEME_IDS.indexOf(String(id || '')) >= 0;
}

/** 通道图层对应的元数据键（`hm.cultures` / `hm.religions`） */
export function channelListKeyOf(id) {
  return String(id || '') === 'religion' ? 'religions' : 'cultures';
}

/**
 * 通道图层的调色板（不是通道档 → null）。唯一实现仍在校验 `buildChannelPalette` 里，
 * 这里只负责“该取哪张列表”。⚠️ 不给调色板时 `cellColor` 会把每格画成“未分类”灰，且不报错。
 */
export function channelPaletteFor(hm, id) {
  if (!isChannelLayer(id)) return null;
  return buildChannelPalette(hm && hm[channelListKeyOf(id)]);
}

/**
 * 分类专题的调色板：文化/宗教（通道元数据）与土壤/流域/柯本气候/生物群系（固定/按数量生成）。
 * 连续专题（气温/降水/农业/宜居/人口承载/植被覆盖）不走这里，返回 null。
 */
export function layerPaletteFor(hm, id) {
  const k = String(id || '');
  if (k === 'soil') return soilPalette();
  if (k === 'koppen') return koppenPalette();
  if (k === 'biome') return biomePalette();
  if (k === 'basin') {
    const count = hm && (Number(hm.basinCount) || (Array.isArray(hm.basinInfo) ? hm.basinInfo.length : 0));
    return basinPalette(count || 0);
  }
  return channelPaletteFor(hm, id);
}

/**
 * 调色板指纹（进栅格缓存键）。为什么需要：改一条文化的颜色**不换高度图对象**，
 * 只按 `hm` 引用判会把旧颜色一直贴在画布上 —— 那是本项目反复踩的“改了没反应”。
 */
export function paletteCacheKey(pal) {
  if (!pal || !pal.length) return '';
  return '|pal' + pal.map((c) => (c ? c.join(',') : '')).join('|').length
    + ':' + pal.map((c) => (c ? c.join(',') : '')).join('|');
}

/**
 * 这一档是不是“栅格底图”（整幅底色由一张烘焙栅格决定）。
 *
 * ⚠️ 与 `isTerrainLayer` 不是一回事，别混用（2026-12-09 就是这么混出来一次回归）：
 *   · `isTerrainLayer` = “地形类”（要海深收敛、要等深线的那三档：height/terrain/satellite）；
 *   · 本条 = “栅格底图”全套（**含气温 / 降水**两个专题图）—— 省色不填、国界不画、栅格要画。
 *   混用的后果是：气温/降水档的栅格不画、省色照填 → 切到“气温”看到的还是政治图（实测截图就是这么来的）。
 */
export const RASTER_BASE_IDS = Object.freeze(['height', 'temp', 'prec', 'satellite', 'terrain']);

export function isRasterBaseLayer(id) {
  return RASTER_BASE_IDS.indexOf(String(id || '')) >= 0;
}

/** “整幅底色由栅格决定”的图层（栅格底图 + 通道图）—— 省色不填、国界不画的统一判据 */
export function isFilledBaseLayer(id) {
  return isRasterBaseLayer(id) || isChannelLayer(id) || isPopThemeLayer(id);
}

/** 这一档要不要画栅格底（政治档的平海纸也算） */
export function isAnyRasterLayer(id) {
  const k = String(id || '');
  return k === 'landsea' || isFilledBaseLayer(k);
}
