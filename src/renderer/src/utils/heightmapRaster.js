// utils/heightmapRaster.js — 高度图 → 离屏栅格（跨视图共享的**渲染层**；M2/A2，2026-09-25）
//
// ── 为什么抽出这一层 ────────────────────────────────────────────────────────
// “三套表示并存”的渲染侧成因就在这里：同一份高度图，两个视图各有一套渲染算法与配色 ——
//   · ScenarioMap：逐格上色 → **离屏 canvas**（预渲染，一次 drawImage 贴上去）
//   · PlanetMap：`buildLabelOutlines` → **矢量平滑轮廓**（另一套代码、另一套观感）
// 结果是同一颗行星在剧本里和在行星地图里看起来是两个世界，而且改一处配色不影响另一处。
// M2 的目标是两边读**同一份**高度图、用**同一套**配色渲染 —— 本模块就是那个“同一套”。
//
// ── 边界（保持纯）────────────────────────────────────────────────────────────
// 只做“高度图 + 配色方案 → 离屏 canvas”这一件事：不含缓存、不碰 Vue、不读 store。
// 缓存由调用方按自己的 key 管理（ScenarioMap 用 `baseMapKey|kind`，PlanetMap 用 `planetId|kind`），
// 因为“什么时候算过期”是各视图自己的事（切底图 / 切行星 / 涂抹后）。
//
// ⚠️ 颜色与阈值**逐字**取自 ScenarioMap 的既有实现（2026-09-25 抽取时刻），
//    抽取初衷是零行为变更 —— 要改配色请改这里，两个视图会同时变（这正是抽出的目的）。
//
// 2026-10-08：新增 `culture` / `religion` 两档（行星侧文化/宗教笔刷的"看得见"环节）。
//    这两档与上面几档不同：颜色**不是**色带采样，而是来自每颗行星自己的
//    `cultures` / `religions` 元数据（下标 → 颜色），所以要由调用方传 `palette`。
//    颜色定义与“无主”底色的口径在 `utils/heightmapChannels.js`（单一实现）。

import { CHANNEL_KEYS, CHANNEL_UNASSIGNED_HEX } from './heightmapChannels';
import { buildSeaDepth } from './seaDepth';
import {
  SOIL_TYPES, AGRI_RAMP, HABITABILITY_RAMP, POPCAP_RAMP, OUTLET_TYPE_LABELS, POP_THEME_LABELS,
  KOPPEN_TYPES, BIOME_THEME_NAMES, VEG_RAMP,
} from './popThemeDefs';
// 🔴 2026-11-29：浮雕色带**唯一定义**搬到 `landmassRelief.js`（那里同时拥有造陆面板那份）。
//    本文件不再自带一份同名常量 —— 11-28 就是因为两份同名 `RELIEF_LAND_STOPS`，
//    "去沙黄"改在了面板那份上，剧本画布一个像素都没变。
import {
  SCENARIO_RELIEF_STOPS,
} from './landmassRelief';

// ── 陆海底色（无主省份本色 / 海洋底）───────────────────────────────────────
export const LAND_BASE_COLOR = [220, 216, 207];   // #dcd8cf
export const SEA_BASE_COLOR = [201, 214, 228];    // #c9d6e4
/**
 * 政治/浮雕档的**平海色**（2026-12-02，EU4 式成图）：#24455f。
 *
 * 为什么不再用海深场：`relief` 档的海是“按离岸距离连续取色”，而它只铺到高度图包围盒里 ——
 * 框内/框外两种蓝，就是用户说的“一张图套好几种渲染”。现在海面统一平涂，
 * 层次交给海岸浅滩带（`layers/coast.js`）与海岸线。
 * ⚠️ 与 `scenarioPalette.EXPORT_OCEAN`、`elements/background.SEA_FLAT_CSS` 必须同值。
 */
export const FLAT_SEA_RGB = [36, 69, 95];

// ── 色带（hex）──────────────────────────────────────────────────────────────
export const HYPSO_WATER = ['#e4f1f9', '#d2e9f6', '#bcdff0', '#a4d2e9', '#8cc4df'];
// 🔴 2026-10-27（SP-1025 集成 · 阶段 0）：新增两套“卫星影像 / 地形色”色带。
//    数据来源：SP-1025 `planet-map/src/render/palettes.ts`（抄码主源 FMG，MIT；
//    只取色带数值，不引入其 Voronoi 数据模型）。海面从“近岸青绿 → 海蓝 → 深海”，
//    陆地按海拔从草绿到岩灰/雪线 —— 这是用户说的“独立模块的海陆图”的关键。
export const OCEAN_DEPTH_STOPS = Object.freeze([
  [0, 168, 214, 218],
  [0.15, 122, 190, 200],
  [0.35, 70, 130, 168],
  [0.62, 30, 76, 128],
  [1, 14, 38, 80],
]);
export const TERRAIN_LAND_STOPS = Object.freeze([
  [20, 96, 128, 84],
  [32, 130, 152, 92],
  [46, 172, 168, 106],
  [60, 172, 148, 104],
  [74, 156, 128, 106],
  [86, 148, 132, 126],
  [94, 214, 214, 214],
  [100, 244, 246, 248],
]);
/**
 * 剧本视图「浮雕底」专用色带（2026-11-03；2026-11-29 定义搬到 `landmassRelief.js`）。
 *
 * 这里保留同名导出只为兼容既有引用（`scripts/tests/tools/_audit_erosion.mjs` 读 `HR.RELIEF_LAND_STOPS`）——
 * **定义只有一份**，改颜色请去 `utils/landmassRelief.js`（`SCENARIO_RELIEF_STOPS`）。
 *
 * 为什么不直接用 `TERRAIN_LAND_STOPS`：那条是给**地形图**自己看的（绿得比较足），
 * 铺在政治色下面当"纸"时会把省份颜色带偏（一片红省看起来发橄榄）。EU4 的地形底是
 * **低饱和的灰绿→灰褐**，饱和度全留给政治色 —— 所以这条色带的绿/棕都往灰里压了一档。
 */
export const RELIEF_LAND_STOPS = SCENARIO_RELIEF_STOPS;
/** FMG 13 群系色（顺序 = `heightMath.BIOME_KEYS`，与 SP-1025 `BIOME_COLORS` 同表）
 *  2026-12-02：末尾补 mediterranean / alpine / beach（同 BIOME_KEYS 追加顺序）。 */
export const BIOME_RGB = Object.freeze([
  [70, 110, 171], [251, 231, 159], [181, 184, 135], [210, 208, 130],
  [200, 214, 143], [182, 217, 93], [41, 188, 86], [125, 203, 53],
  [64, 156, 67], [75, 107, 50], [150, 120, 75], [213, 231, 235], [11, 145, 49],
  [184, 172, 96], [154, 160, 140], [227, 211, 163],
]);

// 🔴 2026-10-27（用户附 EU4 截图 + B1“黑一块白一块”）：旧陆地色带的高端是
//    `#c3853d`/`#a9742f`（橙/深棕），在粗格高度图上会糊成一块块"锈斑"；
//    低端 `#e9e6b4` 乘 1.08 又顶到近白。改成**低饱和的绿→麦→灰褐**，且不再有近白/深黑，
//    山体只靠阴影表达（EU4 的地形色几乎是同一族色，明暗才是立体感来源）。
export const HYPSO_LAND = ['#a9c489', '#bfd09a', '#d5d9aa', '#ddd2a3', '#d0bd92', '#c0a780', '#b09478'];

/**
 * 陆地分带的**高度分割线**（t 的升序下界，7 档 6 条线）—— 与 `HYPSO_LAND` 逐项对应。
 *
 * 为什么不是等分：等分时"中位高度"正好落在第 4 档（沙色），整幅地图像被烤过一遍
 * （实测截图：陆地大面积橙黄、只有海岸是绿的）。参考图的绿占绝大多数面积，
 * 橙/棕只属于真正的高山 —— 所以低档要宽、高档要窄。
 * 这套比例是**对着意大利地形图量的**（平原绿 ≈ 一半陆地，高山 ≈ 顶 10%）。
 */
export const HYPSO_LAND_BANDS = Object.freeze([0, 0.45, 0.63, 0.76, 0.86, 0.93, 0.975]);
export const TEMP_RAMP = ['#313695', '#4575b4', '#74add1', '#abd9e9', '#e0f3f8', '#fee090', '#fdae61', '#f46d43', '#d73027'];
export const PREC_RAMP = ['#fff7bc', '#fee391', '#fec44f', '#c7e9b4', '#7fcdbb', '#41b6c4', '#1d91c0', '#225ea8'];

// Pop/专题（2026-12-24）：土壤 / 流域 / 农业潜力 / 宜居度。
// 色带与土壤类型名都在 `utils/popThemeDefs.js`（数据层与渲染层同一份）。
const SOIL_RGB = SOIL_TYPES.map((t) => hexToRgb(t.color));
const AGRI_RGB = AGRI_RAMP.map(hexToRgb);
const HABITABILITY_RGB = HABITABILITY_RAMP.map(hexToRgb);
const POPCAP_RGB = POPCAP_RAMP.map(hexToRgb);
// 自然地理专题（2026-12-25）：柯本气候 / 生物群系（分类，颜色同表）/ 植被覆盖（色带）
const KOPPEN_RGB = KOPPEN_TYPES.map((t) => hexToRgb(t.color));
const VEG_RGB = VEG_RAMP.map(hexToRgb);

/**
 * 气温专题图的**取值域**（2026-12-09，用户：“第三张红红的是什么鬼图？掉岩浆了？”）。
 *
 * 病根不是配色，是**归一化区间写错了**：旧口径 `(T + 40) / 60` 把 -40…+20 °C 铺满整条色带，
 * 而实测数据是 -26.5…**+29.6 °C**（`验收-202605` 生成世界 / 真实 415 省项目 desite 两份都对得上）——
 * 于是 20 °C 以上全被夹到最红的 `#d73027`，0 °C 就已经落在 0.67（橙红），
 * 温带陆地整片读成“岩浆”（实测中位 3~13 °C → 橙/红）。
 *
 * 现在按**真实物理区间** -30…+30 °C 铺色带：0 °C 落在正中间（淡青白），
 * 温带（0~15 °C）是黄绿→黄，只有 >25 °C 才进橙红。同类产品（Azgaar/FMG 的气温图）也是这个口径：
 * 颜色对应**绝对温度**，跨世界可比，而不是按每张图自己拉伸。
 */
export const TEMP_MIN = -30;
export const TEMP_MAX = 30;

/**
 * 气温色带（**按绝对温度给色**，不是等分色带）——2026-12-09 第二版。
 *
 * 第一版把色带等分到 -30…+30：温带 10~15 °C 落在 0.67~0.75，取到的是**琥珀/橙**
 * （`#fdae61`），用户看到的仍然是“一片岩浆”。等分色带错在：真实气候图的色相边界**不在等距温度上**，
 * 雪线/冰点/温带/热带的转折都挤在暖端的一小段温度里。
 * 所以这里按实测数据（生成世界陆地 p50 = 13 °C、p98 = 25 °C；真实 415 省项目 p50 = 3 °C、p98 = 26 °C）
 * 把“温带黄绿”铺到 5~16 °C，橙只留给 20 °C 以上的热区，红只给 26 °C 以上。
 */
export const TEMP_STOPS = Object.freeze([
  [-30, '#2c3e8f'],   // 极寒：深靛
  [-20, '#3f6fb0'],
  [-10, '#6fa8d6'],
  [-4, '#a9cbe4'],
  [0, '#d7e6ef'],     // 冰点：近白（气候图的“零点”是白的）
  [6, '#e8eec4'],     // 凉爽：淡黄绿
  [12, '#f2e08a'],    // 温带：淡黄
  [18, '#f0c078'],    // 暖：琥珀
  [23, '#e0864a'],    // 热：橙
  [27, '#cf5236'],    // 很热：橙红
  [30, '#a8241a'],    // 酷热：深红
]);

/** 把「绝对温度色标」转成 `sampleStops` 要的 `[t, r, g, b]`（t 由 `tempT` 归一） */
const TEMP_STOP_RGB = TEMP_STOPS.map(([c, hex]) => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [tempT(c), (n >> 16) & 255, (n >> 8) & 255, n & 255];
});

/** 气温 → 色带位置（0 = 最冷，1 = 最热；超出区间夹住） */
export function tempT(celsius) {
  const t = Number(celsius);
  if (!Number.isFinite(t)) return 0.5;
  return clamp01((t - TEMP_MIN) / (TEMP_MAX - TEMP_MIN));
}

/**
 * 专题图（气温 / 降水）的**图例信息**：色带原样 + 首尾/中间的含义。
 *
 * 为什么图例要跟取色同源：没有刻度的一条色带，用户只能猜“红=热还是红=错”。
 * 同类产品（Azgaar 的气温/降水图、EU4 的宗教/文化图）都带刻度。
 * 这里返回的 `stops` 就是 `cellColor` 用的那条色带，**改配色时图例自动跟着变**。
 *
 * @param {'temp'|'prec'} kind
 * @param {object} hm 高度图（降水要读本幅图的分位区间）
 * @param {string} [hexOf] 可选：把 [r,g,b] 转成 css 的函数（默认内置）
 * @returns {{kind:string, title:string, unit:string, stops:string[],
 *            ticks:Array<{t:number,label:string}>}|null}
 */
export function layerLegendInfo(kind, hm) {
  if (kind === 'temp') {
    // 色带直接用整条 `TEMP_STOPS` 的色序（图例与取色同源：改色标图例自动跟）
    return {
      kind, title: '气温', unit: '°C',
      stops: TEMP_STOPS.map(([, hex]) => hex),
      ticks: [
        { t: 0, label: `${TEMP_MIN}°` },
        { t: 0.25, label: '-15°' },
        { t: 0.5, label: '0°' },
        { t: 0.75, label: '15°' },
        { t: 1, label: `+${TEMP_MAX}°` },
      ],
    };
  }
  if (kind === 'prec') {
    const span = valueSpan(hm && hm.prec, 0.02, 0.98);
    const lo = span.lo, hi = span.hi, mid = (lo + hi) / 2;
    const r = (v) => Math.round(v);
    return {
      kind, title: '降水', unit: '', stops: PREC_RAMP.slice(),
      ticks: [
        { t: 0, label: r(lo) },
        { t: 0.5, label: r(mid) },
        { t: 1, label: r(hi) },
      ],
    };
  }
  if (kind === 'soil') {
    const arr = hm && hm.soil;
    const counts = new Array(SOIL_TYPES.length).fill(0);
    if (arr && arr.length) {
      const h = hm && hm.h;
      for (let i = 0; i < arr.length; i++) {
        if (h && h.length > i && Number(h[i]) < RASTER_SEA_LEVEL) continue;
        const v = arr[i] | 0;
        if (v > 0 && v < SOIL_TYPES.length) counts[v]++;
      }
    }
    const swatches = [];
    for (let i = 1; i < SOIL_TYPES.length; i++) {
      if (counts[i] > 0) swatches.push({ color: SOIL_TYPES[i].color, label: SOIL_TYPES[i].name });
    }
    if (!swatches.length) return null;
    return { kind, title: POP_THEME_LABELS.soil, unit: '', swatches };
  }
  if (kind === 'basin') {
    const info = hm && Array.isArray(hm.basinInfo) ? hm.basinInfo : [];
    if (!info.length) return null;
    const pal = basinPalette(hm.basinCount || info.length);
    const top = info.slice().sort((a, b) => ((Number(b.area) || 0) - (Number(a.area) || 0)) || ((a.id | 0) - (b.id | 0))).slice(0, 8);
    const swatches = top.map((b) => {
      const id = b.id | 0;
      const rgb = pal[id] || (pal.length > 1 ? pal[1 + ((id - 1) % (pal.length - 1))] : FLAT_SEA_RGB);
      const outlet = OUTLET_TYPE_LABELS[b.outletType] || b.outletType || '';
      return {
        color: rgbToHex(rgb),
        label: `${POP_THEME_LABELS.basin} ${id} · 面积 ${Math.round(Number(b.area) || 0)} · ${outlet}`,
      };
    });
    return { kind, title: POP_THEME_LABELS.basin, unit: '', swatches };
  }
  if (kind === 'agri') {
    return {
      kind, title: POP_THEME_LABELS.agri, unit: '',
      stops: AGRI_RAMP.slice(),
      ticks: [{ t: 0, label: '低' }, { t: 0.5, label: '中' }, { t: 1, label: '高' }],
    };
  }
  if (kind === 'habitability') {
    return {
      kind, title: POP_THEME_LABELS.habitability, unit: '',
      stops: HABITABILITY_RAMP.slice(),
      ticks: [{ t: 0, label: '低' }, { t: 0.5, label: '中' }, { t: 1, label: '高' }],
    };
  }
  if (kind === 'popcap') {
    return {
      kind, title: POP_THEME_LABELS.popcap, unit: '',
      stops: POPCAP_RAMP.slice(),
      ticks: [{ t: 0, label: '低' }, { t: 0.5, label: '中' }, { t: 1, label: '高' }],
    };
  }
  if (kind === 'koppen') {
    // 柯本气候（A3）：图例列各气候带 + 陆地面积占比（手册要求「统计陆地面积占比」）
    const arr = hm && hm.koppen;
    if (!arr || !arr.length) return null;
    const h = hm && hm.h;
    const counts = new Array(KOPPEN_TYPES.length).fill(0);
    let total = 0;
    for (let i = 0; i < arr.length; i++) {
      if (h && h.length > i && Number(h[i]) < RASTER_SEA_LEVEL) continue;
      const v = arr[i] | 0;
      if (v > 0 && v < KOPPEN_TYPES.length) { counts[v]++; total++; }
    }
    if (!total) return null;
    const rows = [];
    for (let i = 1; i < KOPPEN_TYPES.length; i++) {
      if (!counts[i]) continue;
      rows.push({
        color: KOPPEN_TYPES[i].color,
        label: `${KOPPEN_TYPES[i].name} ${Math.round((counts[i] / total) * 100)}%`,
        count: counts[i],
      });
    }
    rows.sort((a, b) => b.count - a.count);
    return { kind, title: POP_THEME_LABELS.koppen, unit: '', swatches: rows.map((r) => ({ color: r.color, label: r.label })) };
  }
  if (kind === 'biome') {
    // 生物群系（A4）：颜色取 `BIOME_RGB`（与卫星影像同表），名字取 `BIOME_THEME_NAMES`
    const arr = hm && hm.biome;
    if (!arr || !arr.length) return null;
    const counts = new Array(BIOME_THEME_NAMES.length).fill(0);
    let total = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i] | 0;
      if (v > 0 && v < BIOME_THEME_NAMES.length) { counts[v]++; total++; }
    }
    if (!total) return null;
    const rows = [];
    for (let i = 1; i < BIOME_THEME_NAMES.length; i++) {
      if (!counts[i]) continue;
      rows.push({
        color: rgbToHex(BIOME_RGB[i] || FLAT_SEA_RGB),
        label: `${BIOME_THEME_NAMES[i]} ${Math.round((counts[i] / total) * 100)}%`,
        count: counts[i],
      });
    }
    rows.sort((a, b) => b.count - a.count);
    return { kind, title: POP_THEME_LABELS.biome, unit: '', swatches: rows.map((r) => ({ color: r.color, label: r.label })) };
  }
  if (kind === 'veg') {
    return {
      kind, title: POP_THEME_LABELS.veg, unit: '',
      stops: VEG_RAMP.slice(),
      ticks: [{ t: 0, label: '裸岩' }, { t: 0.5, label: '草原' }, { t: 1, label: '密林' }],
    };
  }
  return null;
}

/** 海平面阈值（与 heightMath.SEA_LEVEL 同口径；此处用字面量以保持抽取时的一致性） */
export const RASTER_SEA_LEVEL = 20;

/**
 * 地形图层海面**向平海收敛**的两道闸（2026-12-09）。
 *
 * 为什么需要：地形档的栅格只铺到高度图包围盒，海面按“离岸多远”取色 —— 框内近岸是近白浅海，
 * 框外是画布底色平海 `#24455f`。两条不同的海在包围盒边缘直接对撞，画布上就是一个**矩形海色框**
 * （实测同一条扫描线：框内 (140,196,223) → 框外 (36,69,95)）。用户说的“一张图套好几种渲染”同源。
 *
 * 口径：`t`（0 靠岸 → 1 最深）在 `NEAR` 之前保持原样（浅滩留着 —— 那是用户说“看起来不错”的一样），
 * 到 `FAR` 处完全等于平海色，之后整片远海与框外同色，框自然消失。
 * 数值依据（`验收-20261205` 实测）：贴岸海格 t 中位 0.064、远海 0.853、高度图**边框**海格
 * t 最小 0.420 —— 所以 FAR 取 0.78 时，边框上即使是“最近的角”也已经落在收敛段里，
 * 不会在包围盒边界留一条可见的色差。
 */
export const SEA_CONVERGE_NEAR = 0.02;
export const SEA_CONVERGE_FAR = 0.5;

/**
 * 地形图层的海面色带（2026-12-09，**收敛之后的唯一出口**）。
 *
 * 为什么不复用旧的两条：`HYPSO_WATER` 的近端是**近白**（#e4f1f9），`OCEAN_DEPTH_STOPS` 的近端是青绿 ——
 * 两条都不是“离岸浅水应有的蓝”。收敛之后近岸只剩窄窄一圈，若还取近白，屏幕上就是
 * 岛屿外面套一圈**白晕**（第一版截图就是这样，比原来的矩形框好不了多少）。
 * 所以这里给地形图层一条自己的实测口径：近岸是**浅青蓝**，一路压到画布底色 `#24455f`，
 * 中间不出现白色、也不出现第三种蓝。
 *
 * 形态依据：用户说“海岸浅滩看起来不错”（浅滩要留着），而“起伏明暗/山脊线”是丑的（与海无关）。
 */
export const TERRAIN_SEA_STOPS = Object.freeze([
  [0.00, 132, 186, 214],   // 贴岸浅水（浅青蓝，不是白）
  [0.10, 112, 170, 202],
  [0.25, 88, 146, 180],
  [0.45, 62, 112, 146],
  [0.65, 46, 88, 118],
  [1.00, 36, 69, 95],      // = FLAT_SEA_RGB，与画布底色同值
]);

/**
 * 地形图层的海面取色。
 *
 * 为什么要抽出来：地形档的海原先是**两条互不相干**的色带 ——
 *   · `height`（分层设色）走 `HYPSO_WATER`（近白 → 浅蓝）；
 *   · `terrain`/`satellite` 走 `OCEAN_DEPTH_STOPS`（青绿 → 深蓝）。
 * 而“栅格包围盒边缘与画布底色对撞成一道矩形框”是**同一个病**，两条色带一起犯。
 * 现在统一成一条：`u`（0 靠岸 → 1 最深）在 `SEA_CONVERGE_NEAR` 之前原样走 `TERRAIN_SEA_STOPS`，
 * 到 `SEA_CONVERGE_FAR` 完全等于画布底色 —— 于是边框那一圈与框外同色，框消失。
 *
 * @param {number} u 海深（0 靠岸 → 1 最深）
 * @returns {[number,number,number]}
 */
export function terrainSeaColor(u) {
  const t = clamp01(u);
  const deep = clamp01((t - SEA_CONVERGE_NEAR) / (SEA_CONVERGE_FAR - SEA_CONVERGE_NEAR));
  return blendRgb(sampleStops(TERRAIN_SEA_STOPS, t), FLAT_SEA_RGB, deep);
}

/**
 * 平滑档（反“拼豆”，2026-10-09）—— 每格再细分成 SS×SS 个子像素做**双线性上采样**。
 *
 * 为什么需要它：旧实现每格画一个实心 `spacing×spacing` 方块（1 世界单位 = 1 像素），
 * 放大后就是马赛克。⚠️ 只在绘制端开 `imageSmoothingEnabled` **救不了** —— 旧画布是
 * 1 px/世界单位、按 1:1 贴回世界坐标，浏览器根本不触发插值。
 *
 * 做法：① 先在**格分辨率**上算好每格的 RGB；② 再按 SS 倍细分输出，
 * 每个子像素对“格 RGB”做双线性采样。连续场（h/temp/prec）与分类场
 * （biome/culture/religion/landsea）共用这一条路 —— 分类场混色即得渐变边界。
 *
 * ⚠️ 必须插值**格 RGB**，不能插值通道值再取色：分类场的值是下标，
 *    插值下标会得到"不存在的类别"，而且不报错（比缺色难查得多）。
 * ⚠️ 顺带更省内存：输出边长 ≈ `w·SS/spacing`，面积只有旧实现的 `(SS/spacing)²` ≈ 1/13。
 */
export const RASTER_SUBSAMPLE = 4;

/**
 * **底档烘焙宽度**（2026-11-08 用户拍板：4096）。
 *
 * 为什么改成固定宽度：老口径的输出画布宽 = `世界宽 × RASTER_SUBSAMPLE / 格距`——
 * 格距越细画布越大，于是“提网格精度”会同时放大像素量与逐格工作（首帧 1.1s → 5.7s → 12.7s）。
 * 固定宽度之后首帧只跟这个数有关。实测（`shot_real_project.py --probe-bake`）：
 * 4096 宽 ≈ 9.9 百万像素 ≈ **8–9 秒 CPU**（0.86–1.02 ms/百万像素），
 * 所以**必须配 `progressive` 分块**，否则每次打开/改地形都冻 9 秒。
 */
export const BAKE_BASE_WIDTH = 4096;
/** 平滑档默认开关（false = 回到旧的逐格方块观感；同时影响两视图与导出全图） */
export const RASTER_SMOOTH = true;

/**
 * 等高线（2026-11-03 第 5 刀，用户：“地图糊、线却无比清晰，像好几张图叠在一起”）。
 *
 * 为什么是一刀**表现**而不是改数据：糊的根因是格点数（默认 96 格跨全图 ≈ 25 世界单位/格），
 * 要变清必须加格子，而 `cellsAcross` 的默认值被 0.4.0 黄金哈希钉着（`test_terrain_params.js`）。
 * 等高线让**地形自己长出与矢量同一套语言的边缘**：线来自高度场、和色块严丝合缝，
 * 观感上"地形有结构"，而不是"一块糊色 + 一根钢丝"。
 *
 * 口径：只对 `height` 档生效；按 **6 个高度单位一条**（陆地落差 ~80 → 十几条）；
 * 只压暗 12%（更重会变成格子布，那是另一种脏）。
 */
export const CONTOUR_STEP = 6;
export const CONTOUR_DARKEN = 0.88;

export function hexToRgb(hex) {
  const h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** [r,g,b] → `#rrggbb`（图例色块用） */
function rgbToHex(rgb) {
  return '#' + (rgb || [0, 0, 0]).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

/** HSL（h 0..360 / s,l 0..1）→ [r,g,b] 0..255 */
function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; }
  else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = l - c / 2;
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** 土壤分类调色板（下标 0 = 水体/无土） */
export function soilPalette() {
  return SOIL_RGB;
}

/** 柯本气候分类调色板（下标 0 = 水体；1.. = `KOPPEN_TYPES` 顺序） */
export function koppenPalette() {
  return KOPPEN_RGB;
}

/** 生物群系调色板（下标 = `heightMath.BIOME_KEYS` 顺序；0 = 海洋） */
export function biomePalette() {
  return BIOME_RGB;
}

/**
 * 流域调色板：index 0 = 海，1..count = 各流域（黄金角取色，相邻编号色相错开）。
 * 上限 255 色；超过时 `cellColor` 会按编号循环取色（不会变空白）。
 */
export function basinPalette(count) {
  const n = Math.max(1, Math.min(255, Math.floor(Number(count) || 0)));
  const out = [FLAT_SEA_RGB];
  for (let i = 1; i <= n; i++) {
    out.push(hslToRgb((i * 137.508) % 360, 0.42, 0.72));
  }
  return out;
}

const HYPSO_WATER_RGB = HYPSO_WATER.map(hexToRgb);
const HYPSO_LAND_RGB = HYPSO_LAND.map(hexToRgb);
const TEMP_RGB = TEMP_RAMP.map(hexToRgb);
const PREC_RGB = PREC_RAMP.map(hexToRgb);

/** 通道（文化/宗教）“无主”的底色 */
const CHANNEL_UNASSIGNED_RGB = hexToRgb(CHANNEL_UNASSIGNED_HEX);

/**
 * 把“下标 → 颜色”的列表编成调色板（`palette[v]` = `[r,g,b]`）。
 *
 * 🔴 下标是**位置**（1 起），不是条目的 `id` —— 行星侧 `mapData[pid].cultures` 的 `id` 是
 *    `Date.now()`（见 `utils/heightmapChannels.js#nextChannelIndex` 的说明）。
 *
 * ⚠️ 缺色/坏色**不跳过条目**、只有真解析不出来才回落底色 —— 跳过会让下标整体错位，
 *    于是"第 3 号文化"画成"第 4 号文化的颜色"，且不报错（比缺色难查得多）。
 *
 * @param {Array<{id:number,color:string}>} list 元数据列表（`mapData[pid].cultures` 等）
 */
export function buildChannelPalette(list) {
  const pal = [CHANNEL_UNASSIGNED_RGB];
  const items = Array.isArray(list) ? list : [];
  for (let i = 0; i < items.length && i + 1 <= 255; i++) {
    const hex = String((items[i] && items[i].color) || '');
    pal[i + 1] = /^#?[0-9a-fA-F]{6}$/.test(hex) ? hexToRgb(hex) : CHANNEL_UNASSIGNED_RGB;
  }
  return pal;
}

function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }

/** 色带采样（线性插值，返回 [r,g,b]） */
export function sampleRamp(rgbList, t) {
  const u = clamp01(t);
  if (u <= 0) return rgbList[0];
  if (u >= 1) return rgbList[rgbList.length - 1];
  const f = u * (rgbList.length - 1);
  const i = Math.floor(f);
  const k = f - i;
  const a = rgbList[i];
  const b = rgbList[i + 1] || a;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** 分段色带（stops = `[t, r, g, b]`）—— SP-1025 palettes 的等价实现 */
export function sampleStops(stops, t) {
  const list = Array.isArray(stops) && stops.length ? stops : [[0, 0, 0, 0]];
  const v = Math.max(list[0][0], Math.min(list[list.length - 1][0], Number(t) || 0));
  for (let i = 0; i < list.length - 1; i++) {
    const [t0, r0, g0, b0] = list[i];
    const [t1, r1, g1, b1] = list[i + 1];
    if (v <= t1) {
      const k = t1 === t0 ? 0 : (v - t0) / (t1 - t0);
      return [r0 + (r1 - r0) * k, g0 + (g1 - g0) * k, b0 + (b1 - b0) * k];
    }
  }
  const last = list[list.length - 1];
  return [last[1], last[2], last[3]];
}

/** 两色线性混合（`t` = 0 → a，1 → b）。给“向平海收敛”用，纯函数、无副作用。 */
export function blendRgb(a, b, t) {
  const k = clamp01(t);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

/** 海色：`t` 0（近岸）→ 1（深海）；SP-1025 的五档青绿→深蓝 */
export function oceanDepthColor(t) {
  return sampleStops(OCEAN_DEPTH_STOPS, clamp01(t));
}

/**
 * 盐湖 / playa 的水面色（2026-11-08）。
 *
 * 为什么不是“淡水湖调浅一点”：干旱区的水面本来就偏**灰白**（盐壳、浅滩），
 * 调浅仍然读成“好好的一湖水”；而调成沙色又会被读成“这不是水”。
 * 取一个低饱和的咸青：比淡水湖（`oceanDepthColor(0.30)` 的蓝绿）明显偏灰，但在暖色陆地上仍读成水面。
 */
export const SALT_LAKE_COLOR = Object.freeze([150, 176, 174]);   // #96b0ae

/** 卫星陆色：群系色 × 海拔（高山岩灰、雪线偏白） */
export function satelliteLandColor(h, biome) {
  const base = BIOME_RGB[biome | 0] || BIOME_RGB[4];
  const altitude = clamp01((Number(h) - 20) / 70);
  const rock = [148, 138, 126];
  const snow = [235, 237, 240];
  const target = altitude > 0.75 ? snow : rock;
  const k = altitude > 0.75 ? (altitude - 0.75) * 4 : altitude / 0.75;
  return [
    base[0] + (target[0] - base[0]) * k * 0.8,
    base[1] + (target[1] - base[1]) * k * 0.8,
    base[2] + (target[2] - base[2]) * k * 0.8,
  ];
}

/** 网格单元 → 颜色（kind: landsea | height | temp | prec | culture | religion）
 *
 * `ctx`（可选，2026-10-26）：
 *   · `span: {lo,hi}` —— 陆地高度的**本幅图**分位区间（p2~p98）。不给则按旧的 `(h-20)/80`。
 *   · `sea: {t}`      —— 海深场（`seaDepth.buildSeaDepth` 的产物）。不给则按旧口径用 h 采样。
 * 两处都必须**由 `buildHeightmapRaster` 一次算好**再传进来：逐格去算分位数/距岸就是每帧 O(n log n)。
 */
export function cellColor(kind, i, hm, palette, ctx) {
  // ── 湖面（B④，2026-10-29）：`hm.lakes` 是**渲染层水面标记**，不是高度场里的洞 ──────────
  // 为什么不在高度里挖：挖成 18/19 会造出**没有出水口**的盆地 → 河流在湖边断头（本项目明令禁止）。
  // 只有"读地形的档"才带 ctx.lakes（见 `buildHeightmapRaster`），所以这里不用再判 kind。
  if (ctx && ctx.lakes && ctx.lakes.size) {
    const lakeLevel = ctx.lakes.get(i);
    if (lakeLevel !== undefined) {
      // 盐湖 / playa（2026-11-08）：气候判成干旱的那批，用咸青（同上，只影响着色）
      if (ctx.salineLakes && ctx.salineLakes.has(i)) return SALT_LAKE_COLOR;
      // 湖不深：取海深色带的浅端（比海面略深一点，仍与海区分得开）
      // 2026-11-04：0.10 → 0.30 —— 政治档的陆地是"海面纸"（近白），0.10 的湖几乎
      // 和纸一个色，实测截图里读成"一团雾"。0.30 落在近岸青与浅海蓝之间，像水。
      return oceanDepthColor(0.30);
    }
  }
  if (kind === 'landsea') {
    // 2026-10-27：剧本画布把“陆海底色”当**海面纸**用（陆地由省份多边形负责）。
    // 旧实现把陆地也刷成浅米色 → 省界平滑后海岸会漏出一圈块状"白斑"
    // （用户 B1“黑一块白一块”）。`landAsSea` 时整张底图统一海色，漏出的部分看起来就是海。
    if (ctx && ctx.landAsSea) {
      // 阶段 0：海面也吃 SP-1025 的深度色带（近岸青绿→深蓝），陆地交给省份盖住。
      // 2026-12-02：政治档改**平涂**（与画布底色同值）—— 深度噪声只该出现在地形档，
      // 政治图上是“一张图套好几种渲染”的来源之一。
      //
      // 🔴 2026-12-07 修（用户：“A 的北面海岸线总是发白”）：这里两档都必须是**平海色**。
      //   陆地格原来返回 `SEA_BASE_COLOR` = rgb(201,214,228) —— 那是**近白**，不是海色。
      //   注释写的意图是“漏出的部分看起来就是海”，但填错了常量：真正的海色是 `FLAT_SEA_RGB`
      //   = rgb(36,69,95)。省填色多边形是**平滑后**的路径（`ringPointsForRender` 的 Chaikin 会在
      //   凸角内缩 1~2px），海岸原始环与平滑环之间那条缝就露出了这层近白底 ——
      //   实测白边像素 rgb(174,194,211)（= 近白底再叠一层浅滩带后的值，差 3 个色阶）。
      //   叠浮雕/半透明水洗时它被压暗所以看不出来；**P1 平涂（省色不透明）把它暴露了**。
      //   改成平海色之后：缝里露出的就是海，视觉上等于"海岸线更干净"。
      return FLAT_SEA_RGB;
    }
    return hm.h[i] >= RASTER_SEA_LEVEL ? LAND_BASE_COLOR : SEA_BASE_COLOR;
  }
  // ── Pop/专题（2026-12-24）：土壤 / 流域 / 农业潜力 / 宜居度 ────────────────────
  // 与气温/降水同一条口径：只给陆地上色，海面平海色（`FLAT_SEA_RGB`）。
  if (kind === 'soil' || kind === 'basin' || kind === 'agri' || kind === 'habitability' || kind === 'popcap'
    || kind === 'koppen' || kind === 'biome' || kind === 'veg') {
    if (hm.h && hm.h[i] < RASTER_SEA_LEVEL) return FLAT_SEA_RGB;
    // 柯本气候 / 生物群系（2026-12-25）：分类档，0 = 水/无 → 平海色
    if (kind === 'koppen' || kind === 'biome') {
      const arr = kind === 'koppen' ? hm.koppen : hm.biome;
      const v = arr ? (arr[i] | 0) : 0;
      if (!v) return FLAT_SEA_RGB;
      const fixed = kind === 'koppen' ? KOPPEN_RGB : BIOME_RGB;
      return (palette && palette[v]) || fixed[v] || FLAT_SEA_RGB;
    }
    // 植被覆盖：0..100 连续量 → 色带
    if (kind === 'veg') {
      const v = hm.veg ? (Number(hm.veg[i]) || 0) : 0;
      return sampleRamp(VEG_RGB, clamp01(v / 100));
    }
    if (kind === 'soil') {
      const arr = hm.soil;
      const v = arr ? (arr[i] | 0) : 0;
      // 0 = 无土（海/湖/冰水混合面）→ 与海同色，不要把湖涂成一种土壤
      if (!v) return FLAT_SEA_RGB;
      return (palette && palette[v]) || SOIL_RGB[v] || FLAT_SEA_RGB;
    }
    if (kind === 'basin') {
      const arr = hm.basin;
      const v = arr ? (arr[i] | 0) : 0;
      if (!v) return FLAT_SEA_RGB;
      const pal = palette && palette.length ? palette : basinPalette(hm.basinCount || 0);
      if (pal[v]) return pal[v];
      if (pal.length > 1) return pal[1 + ((v - 1) % (pal.length - 1))];
      return FLAT_SEA_RGB;
    }
    const arr = kind === 'agri' ? hm.agri : kind === 'habitability' ? hm.habitability : hm.popCapacity;
    const v = arr ? (Number(arr[i]) || 0) : 0;
    const ramp = kind === 'agri' ? AGRI_RGB : kind === 'habitability' ? HABITABILITY_RGB : POPCAP_RGB;
    return sampleRamp(ramp, clamp01(v / 100));
  }
  // ── 专题图（气温 / 降水）**只给陆地上色**，海面铺平海色 ────────────────────────
  // 2026-12-09 用户：“只给陆地上色、海面铺平海色”。理由两条：
  //   ① 专题图要回答的是“陆地上哪里冷哪里热”，赤道洋面的暖色会抢走注意力；
  //   ② 海面按气温上色时，极地洋面是深蓝、赤道洋面是橙红，整幅图**一半的观感**由海决定，
  //      而海温是模型给的副产物，不该反过来定义这张图在讲什么。
  // 用画布底色（`FLAT_SEA_RGB`）而不是浅蓝：切换图层时海面不跳色，与地形/政治档一致。
  if ((kind === 'temp' || kind === 'prec') && hm.h && hm.h[i] < RASTER_SEA_LEVEL) return FLAT_SEA_RGB;
  if (kind === 'temp') {
    // 绝对温度 → 色标（见 `TEMP_STOPS`：温带是淡黄绿，橙红只留给 25 °C 以上）
    return sampleStops(TEMP_STOP_RGB, tempT(hm.temp[i]));
  }
  if (kind === 'prec') {
    // 降水（FMG 0…100 标尺）按**本幅图的 p2~p98** 归一化。
    // 为什么不能写 `prec/100`：实测两份真实数据的 p50 就已经 86~100（模型在湿润区饱和），
    // 直接除 100 会让大半个地图同色 —— 与“气温全红”是同一类病（归一化区间选错）。
    const span = (ctx && ctx.precSpan) || null;
    const lo = span && Number.isFinite(span.lo) ? span.lo : 0;
    const hi = span && Number.isFinite(span.hi) ? span.hi : 100;
    const v = hi - lo > 1e-6 ? (Number(hm.prec[i]) - lo) / (hi - lo) : 0.5;
    return sampleRamp(PREC_RGB, clamp01(v));
  }
  if (CHANNEL_KEYS.indexOf(kind) >= 0) {
    // 文化/宗教：颜色来自行星自己的元数据调色板；无主（0）或调色板缺失 → 底色
    // 2026-12-09：**海格是海，不是“无主陆地”** —— 通道数组在海格上恒为 0，若照 0 取
    // `CHANNEL_UNASSIGNED` 整片海会变成米白纸（实拍 `build/gen-layers/gen-culture.png`），
    // 地图读起来像“大陆被挖掉了”。海一律走与画布同一个平海色。
    if (hm.h && hm.h[i] < RASTER_SEA_LEVEL) return FLAT_SEA_RGB;
    const arr = hm[kind];
    const v = arr ? (arr[i] | 0) : 0;
    return (palette && palette[v]) || CHANNEL_UNASSIGNED_RGB;
  }
  // ── 卫星影像 / 地形色（阶段 0，来自 SP-1025 的 palettes）──────────────
  // 海：近岸两圈用距离场（turquoise 浅滩），远海用 h 的坡面渐变；不再是一块淡蓝。
  // ── 2026-12-11：山体阴影**乘子图**（`shade` 档，政治档“国色块透出地形”专用）──
  // 底色恒白：出口像素 = 255 × 乘子（见 fillRows 的通用口径），乘子本身由 `buildShadeMap`
  // 的 `center` 模式按 p10/p90 铺到 `[low, high]`（默认 0.66~1.0），所以这张图直接就是
  // “白=不变、灰=压暗”的乘子，供 `scenario/layers/provinces.js` 用 multiply 叠到国色块上。
  // 这里**不许**混海拔设色 —— 混进来就变成“高处亮、低处暗”（那是设色，不是起伏）。
  if (kind === 'shade') return [255, 255, 255];
  if (kind === 'satellite' || kind === 'terrain' || kind === 'relief') {
    const hs = hm.h[i];
    if (hs < RASTER_SEA_LEVEL) {
      // 政治/浮雕档：平海（见 FLAT_SEA_RGB 注释）；卫星/地形档保留距离场浅深
      if (kind === 'relief') return FLAT_SEA_RGB;
      const sea = ctx && ctx.sea;
      const tt = sea && sea.t ? (sea.t[i] || 0) : (RASTER_SEA_LEVEL - hs) / RASTER_SEA_LEVEL;
      // 地形图层（2026-12-09）：海面与画布底色（`SEA_FLAT_CSS` = 同一个 FLAT_SEA_RGB）**同深**。
      // 否则栅格只铺到高度图包围盒，框外是平海、框内是近白浅海 → 画布上有一个矩形海色框
      // （实测同一条扫描线：框内 (140,196,223) → 框外 (36,69,95)，一格都没渐变）。
      // 旧口径 0.06 + 0.64t 的上限 0.70 取到的是"深蓝"，本来就不是平海色。
      if (ctx && ctx.seaConverge) return terrainSeaColor(tt);
      // 0.06 起步（最靠岸也保留青绿）；上限压到 0.70 —— 司天的海格 h 几乎恒定 12，
      // 若按 t=1 取到色带末端就是近黑（用户截图里的"黑海"）。0.7 落在海蓝/深蓝之间。
      return oceanDepthColor(0.06 + 0.64 * clamp01(tt));
    }
    if (kind === 'relief') return sampleStops(SCENARIO_RELIEF_STOPS, hs);
    if (kind === 'terrain') return sampleStops(TERRAIN_LAND_STOPS, hs);
    return satelliteLandColor(hs, hm.biome ? hm.biome[i] : 4);
  }
  const h = hm.h[i];
  // ── 海：有海深场就按"离岸多远"**连续**采样（5 色渐变）──
  // ⚠️ 海面**不分带**：分带后每条带边都锁在格边界上，1× 下是一圈圈方块梯田
  //    （实测截图）；层次交给等深线去表达，色带只负责"越远越深"。
  if (h < RASTER_SEA_LEVEL) {
    const sea = ctx && ctx.sea;
    const t = sea && sea.t ? (sea.t[i] || 0) : h / (RASTER_SEA_LEVEL - 1);
    // 地形图层（2026-12-09）：height 档的海走的是**另一条色带**（`HYPSO_WATER`，近白到浅蓝），
    // 与上面 satellite/terrain 的 `OCEAN_DEPTH_STOPS` 不是同一套 —— 但“包围盒边缘对撞”是同一个病，
    // 所以收敛只能抽成一份（`terrainSeaColor`），两条色带共用同一条吸收曲线。
    if (ctx && ctx.seaConverge) return terrainSeaColor(t);
    return sampleRamp(HYPSO_WATER_RGB, t);
  }
  // ── 陆：按**本幅图自己的陆地高度分位**归一化，再按非等宽分带取色 ──────────
  // 🔴 2026-10-26（用户附意大利地形图）：旧口径 `(h-20)/80` 在这份真实数据上
  //    只用到色带的 0.02~0.63（陆地 p98 = 63.5）—— 棕/灰/雪永远不出现，整幅偏黄绿。
  //    现在换成 p2~p98 映射到 0..1（"按本分布归一化"，与河宽/流量同一条纪律），
  //    并按 `HYPSO_LAND_BANDS` 取档（参考图是分层设色，不是连续渐变）。
  const span = ctx && ctx.span;
  const lo = span ? span.lo : RASTER_SEA_LEVEL;
  const hi = span ? span.hi : RASTER_SEA_LEVEL + 80;
  const t = clamp01((h - lo) / (hi - lo > 1e-6 ? hi - lo : 1));
  return HYPSO_LAND_RGB[landBandIndex(t)];
}

/**
 * 取一份数值场的**分位区间**（默认 p2~p98）——专题图的归一化基准。
 *
 * 与 `landHeightSpan` 同一条纪律（“按本幅图自己的分布归一化，绝对量程换个数据就失效”），
 * 但这条不认海平面、也不要求 ≥8 个样本之外的东西：给降水这类**会饱和**的标尺用
 * （FMG 降水在湿润区顶到 100，直接除 100 会让大半个地图同色）。
 *
 * @param {ArrayLike<number>} values
 * @param {number} [qLo] @param {number} [qHi]
 * @returns {{lo:number, hi:number, count:number, fallback:boolean}}
 */
export function valueSpan(values, qLo = 0.02, qHi = 0.98) {
  const vals = [];
  if (values) {
    for (let i = 0; i < values.length; i++) {
      const v = Number(values[i]);
      if (Number.isFinite(v)) vals.push(v);
    }
  }
  if (vals.length < 8) return { lo: 0, hi: 100, count: vals.length, fallback: true };
  vals.sort((a, b) => a - b);
  const q = (p) => vals[Math.min(vals.length - 1, Math.max(0, Math.floor(p * (vals.length - 1))))];
  const lo = q(qLo);
  const hi = q(qHi);
  if (!(hi - lo > 1e-6)) return { lo: 0, hi: 100, count: vals.length, fallback: true };
  return { lo, hi, count: vals.length, fallback: false };
}

/** t（0..1 的相对高度）→ 陆地色带下标（按 `HYPSO_LAND_BANDS` 的非等宽分档） */export function landBandIndex(t) {
  const v = clamp01(Number.isFinite(t) ? t : 0);
  let idx = 0;
  for (let i = 0; i < HYPSO_LAND_BANDS.length; i++) {
    if (v >= HYPSO_LAND_BANDS[i]) idx = i;
  }
  return Math.min(HYPSO_LAND_RGB.length - 1, idx);
}

/**
 * 陆地高度的**本幅图分位区间**（p2 / p98）—— 分带配色的归一化基准。
 *
 * 为什么不用绝对量程：高度点没有物理单位（导入图 20~70、造陆图 20~100 都合法），
 * 写死除 80 的表现是"这份数据只用得到半条色带"，而且不报错。
 *
 * @param {ArrayLike<number>} h
 * @param {number} [seaLevel]
 * @returns {{lo:number, hi:number, count:number, fallback:boolean}}
 */
export function landHeightSpan(h, seaLevel = RASTER_SEA_LEVEL) {
  const vals = [];
  if (h) {
    for (let i = 0; i < h.length; i++) {
      const v = h[i];
      if (Number.isFinite(v) && v >= seaLevel) vals.push(v);
    }
  }
  if (vals.length < 8) return { lo: seaLevel, hi: seaLevel + 80, count: vals.length, fallback: true };
  vals.sort((a, b) => a - b);
  const q = (p) => vals[Math.min(vals.length - 1, Math.max(0, Math.floor(p * (vals.length - 1))))];
  const lo = q(0.02);
  const hi = q(0.98);
  // 几乎全平的地形：分位区间会退化成 0 → 回落到旧量程，避免整幅一个颜色
  if (!(hi - lo > 2)) return { lo: seaLevel, hi: seaLevel + 80, count: vals.length, fallback: true };
  return { lo, hi, count: vals.length, fallback: false };
}

/**
 * **山体阴影（hillshade）系数** —— 逐格的明暗乘子（1 = 不变，<1 阴面，>1 阳面）。
 *
 * 🔴 为什么加这个（2026-10-17 第七修，用户附了张真实世界地图：“地形怎么3D表现”）：
 *    我们此前只有**分层设色**（hypsometric tint）—— 高度靠**颜色**表达。
 *    真实地图让地形"立起来"靠的是**阴影**：同一颜色带上，朝光的坡亮、背光的坡暗。
 *    只有设色时，一块高原和一片缓坡看上去是同一张平面纸（这正是"没有 3D 感"的成因）。
 *
 * 口径（一次算好、逐格一个乘子，渲染时按子像素双线性插值）：
 *   · 坡向由**相邻格高差**求（中心差分 = 最省事且不引入方向偏差）；
 *   · 光照方向 NW（`lx=-0.7, ly=-0.7`，屏幕 y 向下）—— 制图惯例：光从左上来，
 *     山体的东南坡为阴面，读者对"凸起/凹陷"的判断不会反转（光从右下会整体反转，像挖的坑）；
 *   · **除以本幅图的高度标准差**得到"陡峭度"：起伏大的地形自然出更多明暗，
 *     平缓地形也不会被放大成噪声（第五次强调：按本分布归一化，绝对数字换个数据就失效）；
 *   · **海格不参与**（水面是平的，给海面加阴影会像结了冰）。
 *
 * @param {ArrayLike<number>} h @param {number} cols @param {number} rows
 * @param {{shade?:number}} [opts] `shade` = 强度（0 = 关闭，1 = 默认）
 * @returns {Float32Array|null} 长度 cols*rows 的乘子表
 */
export function buildShadeMap(h, cols, rows, opts) {
  const strength = opts && Number.isFinite(opts.shade) ? opts.shade : 1;
  if (!h || !(cols > 1) || !(rows > 1) || h.length < cols * rows) return null;
  // 🔴 2026-12-11 第三版（用户：“大图上看丑爆了，我只看到阴影，没看到地形。
  //    EU4 的地形甚至是**亮**的，有山脉和高原的地方很亮”）：
  //    `multiply` 数学上**只能压暗** —— 不管怎么调，屏幕上都不会出现“亮的高原”。
  //    所以政治档改走 `overlay` + 一张**双向**调制图：中性 0.5、亮处 >0.5、暗处 <0.5。
  //    这张图由两部分合成：**海拔**（高原/山体本身发亮）+ **坡向**（脊亮谷暗）。
  //    走 overlay 时返回的是 0..1 的**直接灰度值**（不再是“乘子”），默认 false 不影响任何旧档。
  if (opts && opts.overlay) return buildOverlayMap(h, cols, rows, opts);
  if (!(strength > 0)) return null;
  // 2026-10-27：卫星/地形色的阴影要更柔（0.90~1.02），否则整片陆地被压暗 20%，
  // 看起来像"脏"而不是"立体"。高度/陆海底色保持原来的 0.80~1.03。
  const shadeMin = opts && Number.isFinite(opts.min) ? opts.min : 0.8;
  const shadeMax = opts && Number.isFinite(opts.max) ? opts.max : 1.03;
  const norm = opts && Number.isFinite(opts.norm) ? opts.norm : 1.15;
  // 2026-12-11：**百分位拉伸**（`opts.center`）。默认 false = 旧行为一字不动。
  //   为什么需要：`dzdx/dzdy` 是**全图**归一化后的坡向，一块“从海岸向内陆逐渐抬升”的大陆，
  //   两个分量都有系统性符号 → 光照项整体偏一边 → 撞 `max` 钳位后一半陆地没有明暗。
  //   按本幅图自己的 p10/p90 线性铺到 [low, high]，既不撞钳位也不需要按数据调常数。
  const center = !!(opts && opts.center);

  const stat = heightStdOf(h, cols * rows);
  if (!stat) return null;                       // 完全平坦：没有坡可投影
  const { std } = stat;

  const out = new Float32Array(cols * rows);
  const light = center ? lightFieldOf(h, cols, rows, norm, std) : null;
  if (center) {
    for (let i = 0; i < out.length; i++) out[i] = light.isLand[i] ? light.v[i] : 1;
    const lo = opts && Number.isFinite(opts.low) ? opts.low : 0.70;
    const hi = opts && Number.isFinite(opts.high) ? opts.high : 1.0;
    const vals = [];
    for (let i = 0; i < out.length; i++) if (light.isLand[i]) vals.push(out[i]);
    if (vals.length) {
      vals.sort((a, b) => a - b);
      const p10 = quantileOf(vals, 0.10), p90 = quantileOf(vals, 0.90);
      const spread = p90 - p10;
      // 平坦地形守卫：百分位拉伸会把**任何**输入都铺满 [lo, hi]（包括根本没起伏）。
      const minSpread = opts && Number.isFinite(opts.minSpread) ? opts.minSpread : 0.05;
      if (spread < minSpread) {
        for (let i = 0; i < out.length; i++) if (light.isLand[i]) out[i] = 1;
        return out;
      }
      for (let i = 0; i < out.length; i++) {
        if (!light.isLand[i]) continue;
        let t = (out[i] - p10) / Math.max(1e-6, spread);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        out[i] = lo + t * (hi - lo);
      }
      return out;
    }
  }
  // 旧口径（逐格换算，不拉伸）
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if ((h[i] || 0) < RASTER_SEA_LEVEL) { out[i] = 1; continue; }
      const xl = x > 0 ? i - 1 : i, xr = x < cols - 1 ? i + 1 : i;
      const yu = y > 0 ? i - cols : i, yd = y < rows - 1 ? i + cols : i;
      const hv = (k) => ((h[k] || 0) < RASTER_SEA_LEVEL ? (h[i] || 0) : (h[k] || 0));
      const dzdx = (hv(xr) - hv(xl)) / (2 * norm * std);
      const dzdy = (hv(yd) - hv(yu)) / (2 * norm * std);
      const shade = 1 + (dzdx * 0.7 + dzdy * 0.7) * strength;
      out[i] = Math.max(shadeMin, Math.min(shadeMax, shade));
    }
  }
  return out;
}

/** 全幅高度统计（np = cols*rows）；完全平坦返回 null */
function heightStdOf(h, np) {
  let sum = 0, sum2 = 0;
  for (let i = 0; i < np; i++) { const v = h[i] || 0; sum += v; sum2 += v * v; }
  const mean = sum / np;
  const std = Math.sqrt(Math.max(0, sum2 / np - mean * mean));
  return std > 1e-6 ? { mean, std } : null;
}

/** 已排序数组的分位数 */
function quantileOf(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))];
}

/**
 * 坡向光照项（NW 光，屏幕 y 向下）：脊朝向光 → 正，背光坡 → 负。
 * 海格不参与（返回 0 且 `isLand=0`）。两种调制图共用**这一份**实现。
 */
function lightFieldOf(h, cols, rows, norm, std) {
  const n = cols * rows;
  const v = new Float32Array(n);
  const isLand = new Uint8Array(n);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if ((h[i] || 0) < RASTER_SEA_LEVEL) continue;
      const xl = x > 0 ? i - 1 : i, xr = x < cols - 1 ? i + 1 : i;
      const yu = y > 0 ? i - cols : i, yd = y < rows - 1 ? i + cols : i;
      // 相邻格若有海格，按"高度 0"处理会让海岸出现一圈黑边 → 用自身高度代替
      const hv = (k) => ((h[k] || 0) < RASTER_SEA_LEVEL ? (h[i] || 0) : (h[k] || 0));
      const dzdx = (hv(xr) - hv(xl)) / (2 * norm * std);
      const dzdy = (hv(yd) - hv(yu)) / (2 * norm * std);
      v[i] = dzdx * 0.7 + dzdy * 0.7;
      isLand[i] = 1;
    }
  }
  return { v, isLand };
}

/**
 * **双向调制图**（`overlay` 用，2026-12-11）：中性 0.5、亮处 >0.5、暗处 <0.5。
 *
 * 为什么必须是双向的：用户 2026-12-11 的原话 ——「我只看到阴影，没看到地形。
 * EU4 的地形甚至是亮的，有山脉和高原的地方很亮」。`multiply` 只能压暗，永远做不出“亮的高原”。
 * 这里合成两项：
 *   · **海拔**（`altGain`）：高原/山体本身发亮 —— 这是“山脉很高”的读法，与朝向无关；
 *   · **坡向**（`lightGain`）：脊亮谷暗 —— 这是“立体”。
 * 两项都按**本幅图自己的分位数**归一化，换一份高度图不需要重调常数。
 *
 * 全部系数走 `opts`（生成器/观感都要能调，别再写死）。
 *
 * @returns {Float32Array} 0..1 的直接灰度（**不是**乘子）
 */
function buildOverlayMap(h, cols, rows, opts) {
  const n = cols * rows;
  const altGain = Number.isFinite(opts.altGain) ? opts.altGain : 0.34;
  const lightGain = Number.isFinite(opts.lightGain) ? opts.lightGain : 0.26;
  const norm = Number.isFinite(opts.norm) ? opts.norm : 0.42;
  const loV = Number.isFinite(opts.min) ? opts.min : 0.06;
  const hiV = Number.isFinite(opts.max) ? opts.max : 0.94;
  const minSpread = Number.isFinite(opts.minSpread) ? opts.minSpread : 0.05;

  const out = new Float32Array(n).fill(0.5);
  const stat = heightStdOf(h, n);
  if (!stat) return out;                         // 完全平坦 → 中性，不许拉出假起伏

  const light = lightFieldOf(h, cols, rows, norm, stat.std);
  // 海拔分位（只在陆地）
  const hs = [];
  const lights = [];
  for (let i = 0; i < n; i++) if (light.isLand[i]) { hs.push(h[i] || 0); lights.push(light.v[i]); }
  if (!hs.length) return out;
  hs.sort((a, b) => a - b);
  lights.sort((a, b) => a - b);
  // 🔴 以**中位数**为中性、以 p10..p90 的半宽为标尺 —— 不是 0..1 拉伸。
  //   实测教训：按 p05..p95 拉成 0..1 时，沿海低地整片落在 alt≈0 → 每个低地省都被
  //   固定压暗一档（粉国 p50 70 → 57），整幅图变暗而不是“有高有低”。
  //   以中位数为 0 之后，一半地形在 0.5 之上（发亮）、一半在之下（压暗），整体亮度不变。
  const h10 = quantileOf(hs, 0.10), h50 = quantileOf(hs, 0.50), h90 = quantileOf(hs, 0.90);
  const l10 = quantileOf(lights, 0.10), l50 = quantileOf(lights, 0.50), l90 = quantileOf(lights, 0.90);
  const hHalf = Math.max(1e-6, (h90 - h10) / 2);
  const lHalf = Math.max(1e-6, (l90 - l10) / 2);
  // 平坦守卫：海拔与坡向都没有可读跨度 → 中性（0.5），别把噪声放大成假地形
  if ((l90 - l10) < minSpread && (h90 - h10) <= 1e-6) return out;

  for (let i = 0; i < n; i++) {
    if (!light.isLand[i]) continue;
    let altC = ((h[i] || 0) - h50) / hHalf;                 // 0 = 中位海拔
    if (altC < -1) altC = -1; else if (altC > 1) altC = 1;
    let litC = (light.v[i] - l50) / lHalf;
    if (litC < -1) litC = -1; else if (litC > 1) litC = 1;
    let v = 0.5 + altGain * 0.5 * altC + lightGain * 0.5 * litC;
    out[i] = v < loV ? loV : v > hiV ? hiV : v;
  }
  return out;
}

/** 在 ImageData 上填一个矩形色块（逐像素，避免 canvas 抗锯齿在网格缝隙留下亮线） */
export function fillPixelBlock(data, w, h, x0, y0, x1, y1, rgb) {
  let ix0 = Math.floor(x0), iy0 = Math.floor(y0);
  let ix1 = Math.ceil(x1), iy1 = Math.ceil(y1);
  if (ix0 < 0) ix0 = 0;
  if (iy0 < 0) iy0 = 0;
  if (ix1 > w) ix1 = w;
  if (iy1 > h) iy1 = h;
  const r = rgb[0] | 0, g = rgb[1] | 0, b = rgb[2] | 0;
  for (let y = iy0; y < iy1; y++) {
    let p = (y * w + ix0) * 4;
    for (let x = ix0; x < ix1; x++) {
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
      p += 4;
    }
  }
}

/**
 * 湖格索引（B④，2026-10-29）：`hm.lakes = [{ level, cells }]` → `Map<格下标, 水位>`。
 *
 * 上限保护：湖是"每格都记"的元数据，极端图上会很大；绘制只查表，
 * 超过 `limit` 的格直接不画（宁可少画，也不让一帧多几万次 Map 查找）。
 * @param {object} hm @param {number} [limit]
 * @returns {Map<number, number>}
 */
export function buildLakeCellMap(hm, limit = 20000) {
  const map = new Map();
  const lakes = hm && Array.isArray(hm.lakes) ? hm.lakes : null;
  if (!lakes || !lakes.length) return map;
  for (const lake of lakes) {
    if (!lake || !Array.isArray(lake.cells)) continue;
    for (const i of lake.cells) {
      if (map.size >= limit) return map;
      if (Number.isInteger(i)) map.set(i, Number(lake.level) || 0);
    }
  }
  return map;
}

/**
 * 盐湖 / playa 的格集合（2026-11-08）：`hm.lakes` 里 `saline === true` 的那些湖格的并集。
 *
 * 为什么单独一张表而不是把 `buildLakeCellMap` 的返回值改成对象：那张表有多个调用方
 * （画布、导出、卫星档），改返回类型等于同时改三个消费者，而“咸水”只是**着色**的差别。
 *
 * @param {object} hm @param {number} [limit]
 * @returns {Set<number>}
 */
export function buildSalineLakeCellSet(hm, limit = 20000) {
  const set = new Set();
  const lakes = hm && Array.isArray(hm.lakes) ? hm.lakes : null;
  if (!lakes || !lakes.length) return set;
  for (const lake of lakes) {
    if (!lake || lake.saline !== true || !Array.isArray(lake.cells)) continue;
    for (const i of lake.cells) {
      if (set.size >= limit) return set;
      if (Number.isInteger(i)) set.add(i);
    }
  }
  return set;
}

/**
 * 把高度图预渲染成一张离屏图层。
 *
 * 红线：大数据量必须预渲染，不逐帧重绘（几万格逐格画 = 每帧几十毫秒）。
 * 两条输出档（`RASTER_SMOOTH` 决定默认走哪条；调用方可显式覆盖）：
 *   · **平滑档**（默认）：格 RGB → 子格双线性上采样，画布为格级分辨率，绘制端插值放大 → 渐变海岸。
 *   · **方块档**：每格一个实心 `spacing×spacing` 方块，1 世界单位 = 1 像素（旧观感，放大即马赛克）。
 *
 * ⚠️ 两种档的 `canvas.width/height` 不同，但 `w/h`（世界单位）一致 →
 *    调用端统一用 `ctx.drawImage(r.canvas, r.minX, r.minY, r.w, r.h)`，无需分支。
 *
 * @param {object} hm 高度图（`{ h, temp, prec, grid:{cellsX,cellsY,points,spacing} }`）
 * @param {'landsea'|'height'|'temp'|'prec'|'culture'|'religion'} kind 配色方案
 * @param {{palette?: Array<[number,number,number]>, smooth?: boolean}} [opts]
 *        `culture`/`religion` 档必须给调色板；`smooth:false` 取回方块档（用例对照用）
 * @returns {{canvas: HTMLCanvasElement, minX: number, minY: number, w: number, h: number}|null}
 *   调用方用 `ctx.drawImage(r.canvas, r.minX, r.minY, r.w, r.h)` 贴到**世界坐标**上。
 */
export function buildHeightmapRaster(hm, kind, opts) {
  // 默认按**固定宽度**烘焙（见 `BAKE_BASE_WIDTH`）；调用方可用 `bakeWidth` 覆盖（粗档/瓦片）。
  opts = opts || {};
  if (!Number.isFinite(opts.bakeWidth)) opts = { ...opts, bakeWidth: BAKE_BASE_WIDTH };
  // 默认**分块**烘焙：4096 宽 ≈ 7–9 秒，同步烘会把界面冻住（2026-11-08 实测 14 秒空洞）。
  // 想要“一定烘完”的调用方（用例 / 导出要确定性）显式传 `progressive: null`，
  // 或者设 `window.__SITIAN_RASTER_SYNC__ = true`（见下）。
  if (!Object.prototype.hasOwnProperty.call(opts, 'progressive')) {
    opts = { ...opts, progressive: { budgetMs: 24 } };
  }
  const palette = (opts && opts.palette) || null;
  // 平滑档：默认取 RASTER_SMOOTH；调用方可显式传 {smooth:false} 取回旧观感（用例对照）。
  const smooth = opts && opts.smooth !== undefined ? !!opts.smooth : RASTER_SMOOTH;
  // 🔴 山体阴影（2026-10-17 第七修）：`{shade:1}` 打开，默认**关**（零行为变更）。
  //    只对"读地形的档"（高度 / 陆海底色）有意义 —— 温度/降水/文化那些是**专题图**，
  //    给它们加阴影会把数值读成地形（那是错的口径）。
  const shadeOn = !!(opts && opts.shade > 0)
    && (kind === 'height' || kind === 'landsea' || kind === 'satellite' || kind === 'terrain' || kind === 'relief' || kind === 'shade');
  const pts = hm?.grid?.points;
  if (!hm || !pts || !pts.length) return null;
  const values = kind === 'temp' ? hm.temp
    : kind === 'prec' ? hm.prec
      : kind === 'soil' ? hm.soil
        : kind === 'basin' ? hm.basin
          : kind === 'agri' ? hm.agri
            : kind === 'habitability' ? hm.habitability
              : kind === 'popcap' ? hm.popCapacity
                : kind === 'koppen' ? hm.koppen
                : kind === 'biome' ? hm.biome
                  : kind === 'veg' ? hm.veg
      : (CHANNEL_KEYS.indexOf(kind) >= 0) ? hm[kind]
        : hm.h;
  if (!values || !values.length) return null;

  const spacing = hm.grid.spacing || 14.4;
  // ── 2026-12-07：`landAsSea`（政治档）在这一档已经**只出两样东西**，都不需要时就别烘 ──────
  //
  // 背景：P1 平涂化之后，`landAsSea` 分支的海格与陆地格**返回同一个颜色**（`FLAT_SEA_RGB`
  // = rgb(36,69,95)），而画布底色 `SEA_FLAT_CSS = '#24455f'` 是**同一个色值**
  // （`scenario/layers/background.js` 已用 `fillRect` 铺满整个视口）。
  // 于是这一层在没有"湖"、也没勾"立体"时，输出就是一块纯色 —— 与底色完全重复。
  //
  // 代价（实测，`build/relief-1207` 的 `__SITIAN_BAKE_LOG__`）：
  //   23912 格 / 1152×722 输出 ≈ 27ms；`bakeWidthFor` 在放大档到 4096 宽 ≈ 341ms。
  //   这段是**每次开图 / 每次改缩放**都要付的。
  //
  // 判据：只在**这一档真的会画出东西**时才烘 —— 有湖（`buildLakeCellMap` 非空）
  // 或开了立体阴影（`opts.shade > 0`）。两者都没有 → 返回 null，由底色兜住。
  // 出参形状不变（调用方本来就要处理 null），所以不是新语义、只是不再白烧。
  if (kind === 'landsea' && opts && opts.landAsSea) {
    const hasShade = !!(opts.shade > 0);
    // 湖：`buildLakeCellMap(hm)` 的产物非空才算（它读 `hm.lakes`；没有这个字段 = 没湖）
    const hasLakes = !!(Array.isArray(hm.lakes) && hm.lakes.length);
    if (!hasShade && !hasLakes) return null;
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0], y = pts[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const pad = spacing;
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  let w = Math.max(1, Math.ceil(maxX - minX));
  let h = Math.max(1, Math.ceil(maxY - minY));
  // **子区域烘焙**（2026-11-08，视口瓦片的底座）：只渲染给定的世界矩形，
  // 输出像素由 `bakeWidth` 定 —— 于是“放大时只烘看得见的那一块”不需要另一套实现。
  const vw = opts && opts.view;
  if (vw && Number.isFinite(vw.minX) && Number.isFinite(vw.minY) && vw.w > 0 && vw.h > 0) {
    minX = vw.minX; minY = vw.minY; w = vw.w; h = vw.h;
  }
  // 只对"读地形的档"（高度）做分带归一化与海深；别的档是专题图，换量纲会把数值读成地形。
  // ⚠️ 两样都是**一次性**算好再逐格用：逐格算分位数 = 每帧 O(n log n)，逐格 BFS = 每帧几十毫秒。
  const ctx = {
    span: kind === 'height' ? landHeightSpan(hm.h, RASTER_SEA_LEVEL) : null,
    // 降水专题图按**本幅图的 p2~p98** 归一化（FMG 标尺在湿润区会饱和到 100，直接除 100 = 半张图同色）
    precSpan: kind === 'prec' ? valueSpan(hm.prec, 0.02, 0.98) : null,
    // 海深场：height / satellite / terrain / 剧本政治底图（landAsSea）都要
    sea: (kind === 'height' || kind === 'satellite' || kind === 'terrain' || kind === 'relief'
      || (kind === 'landsea' && opts && opts.landAsSea))
      && !(opts && opts.sea === false)
      ? buildSeaDepth(hm, { seaLevel: RASTER_SEA_LEVEL, forceDistance: kind === 'landsea' })
      : null,
    // 剧本画布专用：landsea 只当海面纸（陆地由省份画）
    landAsSea: !!(opts && opts.landAsSea),
    // 地形图层的海面**向平海收敛**（2026-12-09）：见 `SEA_CONVERGE_NEAR/FAR` 的说明。
    // 只在调用方显式要求时开 —— 行星视图 / 专题图的行为一个像素都不变。
    seaConverge: !!(opts && opts.seaConverge),
    // 湖（B④）：只在"读地形的档"上叠；专题图（温度/降水/文化/宗教）不叠 —— 那会把湖读成气候
    lakes: (kind === 'height' || kind === 'landsea' || kind === 'satellite' || kind === 'terrain' || kind === 'relief')
      ? buildLakeCellMap(hm)
      : null,
    // 盐湖 / playa（2026-11-08）：同一批湖格里被气候判成干旱的那些，用**比淡水浅一号的咸水色**
    // 单独一组。没标 `saline` 的湖（老项目、或降水没参与判定）一个像素都不受影响 —— 这也是本条
    // 能“加而不改”的前提：新字段缺席 = 旧观感。
    salineLakes: (kind === 'height' || kind === 'landsea' || kind === 'satellite' || kind === 'terrain' || kind === 'relief')
      ? buildSalineLakeCellSet(hm)
      : null,
  };

  // 平滑档只在“网格维度与数据长度严格自洽”时启用；不自洽（历史数据）自动退回方块档，
  // 宁可方块也不要画错（下标一旦错位，颜色会整体偏移且不报错）。
  const cols = hm.grid.cellsX | 0, rows = hm.grid.cellsY | 0;
  if (smooth && cols > 0 && rows > 0 && cols * rows === values.length && pts.length === values.length) {
    const soft = kind === 'satellite' || kind === 'terrain' || kind === 'relief';
    // 2026-12-11：`shade` 档走**双向**调制（overlay）：高原/山体本身发亮 + 脊亮谷暗。
    // 不再返回“乘子”（那只能压暗，屏幕上永远看不到亮的高原）。系数全部走 opts，不写死。
    const strong = kind === 'shade';
    const shade = shadeOn
      ? (strong
        ? buildShadeMap(hm.h, cols, rows, {
          overlay: true,
          altGain: Number.isFinite(opts.altGain) ? opts.altGain : 0.44,
          lightGain: Number.isFinite(opts.lightGain) ? opts.lightGain : 0.34,
          norm: Number.isFinite(opts.norm) ? opts.norm : 0.42,
          min: 0.06,
          max: 0.94,
          minSpread: 0.05,
        })
        : buildShadeMap(hm.h, cols, rows, {
          shade: opts.shade,
          min: soft ? 0.9 : undefined,
          max: soft ? 1.02 : undefined,
          norm: soft ? 1.35 : undefined,
        }))
      : null;
    const contourOn = !!(opts && opts.contour) && (kind === 'height' || kind === 'relief');
    return buildSmoothRaster(kind, hm, values, palette, spacing, pts[0], cols, rows, minX, minY, w, h, shade, ctx, contourOn, opts);
  }
  return buildBlockRaster(kind, hm, values, palette, spacing, pts, minX, minY, w, h, ctx);
}

/**
 * 逐格颜色缓存（按**高度图对象** + 取色口径）。写口一律换对象 → 引用一变自然失效。
 * 为什么需要：视口块 + 整幅底图 + 粗档，一次开图要烘 3–4 张；每张都重算同一份逐格颜色
 * （154k 格实测 105ms/次）—— 三张就是 300ms 白烧，而且全都算在同一颗核上。
 */
const CELL_RGB_CACHE = new WeakMap();
function cellRgbFor(hm, key, build) {
  let per = CELL_RGB_CACHE.get(hm);
  if (!per) { per = new Map(); CELL_RGB_CACHE.set(hm, per); }
  const hit = per.get(key);
  if (hit) return hit;
  const made = build();
  if (per.size > 6) per.clear();      // 有界：同一张底图最多缓存几档口径
  per.set(key, made);
  return made;
}

/**
 * 把陆地环栅格化成**逐输出像素**的 0/1 掩膜（2026-11-29）。
 *
 * 为什么是栅格化而不是逐像素点判定：`cw×ch` 在 4096 宽时约 1,000 万像素，
 * 逐像素做多边形判定是秒级；而"一次 Path2D 填充 + 分块读回"是几十毫秒。
 *
 * @param {Array<Array<{x:number,y:number}|number[]>>} rings 世界坐标闭合环
 * @param {number} minX @param {number} minY 输出画布左上角的世界坐标
 * @param {number} ppu 每世界单位像素数
 * @param {number} cw @param {number} ch 输出尺寸
 * @returns {Uint8Array|null} 长度 cw*ch，1 = 陆（环内）；失败返回 null（调用方退回旧口径）
 */
function buildLandMaskRaster(rings, minX, minY, ppu, cw, ch) {
  if (typeof document === 'undefined' || !document) return null;
  try {
    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const rc = cv.getContext('2d', { willReadFrequently: true });
    if (!rc) return null;
    // 世界坐标 → 画布像素：px = (x - minX) * ppu
    rc.setTransform(ppu, 0, 0, ppu, -minX * ppu, -minY * ppu);
    const xy = (p) => (Array.isArray(p)
      ? [Number(p[0]), Number(p[1])]
      : [Number(p && p.x), Number(p && p.y)]);
    rc.beginPath();
    let any = false;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      if (!ring || ring.length < 3) continue;
      const p0 = xy(ring[0]);
      if (!Number.isFinite(p0[0]) || !Number.isFinite(p0[1])) continue;
      rc.moveTo(p0[0], p0[1]);
      for (let i = 1; i < ring.length; i++) {
        const p = xy(ring[i]);
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
        rc.lineTo(p[0], p[1]);
      }
      rc.closePath();
      any = true;
    }
    if (!any) return null;
    rc.fillStyle = '#fff';
    rc.fill();
    // 分块读回：整张 getImageData 在 4096 宽时是 40 MB 的一次性分配，分块只要 1/8 左右。
    const mask = new Uint8Array(cw * ch);
    const CHUNK = 256;
    for (let y0 = 0; y0 < ch; y0 += CHUNK) {
      const rows = Math.min(CHUNK, ch - y0);
      const d = rc.getImageData(0, y0, cw, rows).data;
      const base = y0 * cw;
      for (let i = 0; i < cw * rows; i++) mask[base + i] = d[i * 4 + 3] >= 128 ? 1 : 0;
    }
    return mask;
  } catch (_) {
    return null;      // 超大画布 / 安全限制：宁可退回旧口径，也不要整张浮雕画不出来
  }
}

/**
 * 浮雕栅格的**样式键**（缓存失效用，2026-11-29）：
 * 只有掩膜开关一个口径（色带已固定为 `SCENARIO_RELIEF_STOPS`）。
 * 改排障口必须让缓存重烘，否则"改了没反应"（本项目反复踩的那条坑）。
 */
export function reliefStyleKey(maskSource) {
  const maskOff = typeof window !== 'undefined' && window && window.__SITIAN_RELIEF_MASK__ === false;
  // 2026-12-15：掩膜来源也进键 —— landFeatures（'f'）与省并集（'u'）烘出来是两张不同的图，
  // 不进键的话项目里存的旧 reliefCache 会被当成“命中”，改了掩膜等于没改。
  const src = maskSource === 'provinces' ? 'u' : (maskSource === 'features' ? 'f' : '');
  return 'm' + (maskOff ? 0 : 1) + src;
}

/**
 * 平滑档：格分辨率 RGB → 子格双线性上采样。
 *
 * **分辨率口径（2026-11-08 用户拍板）**：底档按**固定宽度**烘焙（`opts.bakeWidth`，
 * 默认 `BAKE_BASE_WIDTH = 4096`），不再用 `RASTER_SUBSAMPLE / spacing`。
 *   为什么改：老口径的画布宽度 = 世界宽 × 4 / 格距 —— **格距越细画布越大**，
 *   于是“提网格精度”会同时放大像素量与逐格工作（首帧 1.1s → 5.7s → 12.7s 就是这么来的）。
 *   固定宽度后，首帧只跟烘焙宽度有关，与格数脱钩。
 *   代价：4096 宽 ≈ 9.9 百万像素、≈ 8–9 秒 CPU（实测 0.86–1.02 ms/百万像素），
 *   所以**必须分块**（`opts.progressive`）—— 否则每次打开/改地形都冻 9 秒。
 *
 * 分块口径：先烘一张 1/6 宽的粗档铺上去（几百毫秒内能看到地图），
 * 再按时间预算逐带精修到目标分辨率，**完成时才 `putImageData`**（避免每带全图上传）。
 */
function buildSmoothRaster(kind, hm, values, palette, spacing, p0, cols, rows, minX, minY, w, h, shade, ctx, contour, opts) {
  const __t0 = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const __log = (phase, extra) => {
    if (typeof window === 'undefined' || !window) return;
    const log = (window.__SITIAN_BAKE_LOG__ = window.__SITIAN_BAKE_LOG__ || []);
    const now = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    log.push({ phase, kind, ms: Math.round((now - __t0) * 10) / 10, ...(extra || {}) });
    if (log.length > 40) log.splice(0, log.length - 40);
  };
  const ox = p0[0] - spacing / 2, oy = p0[1] - spacing / 2;   // 格 (0,0) 的左上角
  const n = cols * rows;

  // ① 格分辨率 RGB（每个格子一次 cellColor）
  // 🔴 2026-11-08 晚：**按高度图对象缓存**。视口块 + 整幅底图 + 粗档一次开图要烘 3–4 张，
  //    每张都在这里花 100ms 重算同一份逐格颜色（154k 格实测 105ms/次）—— 三张就是 300ms 白烧。
  //    同一个 hm 对象（写口一律换对象 → 引用变即失效）+ 同一档/同一阴影参数 = 同一份颜色。
  const cellRgb = cellRgbFor(hm, `${kind}|${cols}x${rows}|sh${shade ? 1 : 0}|${ctx && ctx.landAsSea ? 1 : 0}|${ctx && ctx.seaConverge ? 1 : 0}`, () => {
    const arr = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) {
      const c = cellColor(kind, i, hm, palette, ctx);
      arr[i * 3] = c[0] | 0;
      arr[i * 3 + 1] = c[1] | 0;
      arr[i * 3 + 2] = c[2] | 0;
    }
    return arr;
  });

  // ② 输出分辨率：固定宽度优先（见函数头），否则退回老口径
  const bakeW = opts && Number.isFinite(opts.bakeWidth) && opts.bakeWidth > 0 ? opts.bakeWidth : 0;
  const ppu = bakeW > 0 ? bakeW / Math.max(1, w) : RASTER_SUBSAMPLE / spacing;
  const cw = Math.max(1, Math.ceil(w * ppu));
  const ch = Math.max(1, Math.ceil(h * ppu));
  // 排障：这一步之前的活（逐格取色 / 海深场 / 阴影场 / 湖集）是**同步**的，
  // 大图上是“首帧里第二笔堵”，所以要把读数摊开看（`__SITIAN_BAKE_LOG__`）。
  __log('prep-done', { cw, ch, cells: n });
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const rc = canvas.getContext('2d');
  const img = rc.createImageData(cw, ch);
  const data = img.data;
  // 等高线（2026-11-03 第 5 刀）：插值后的高度另存一份，第二遍按“整档跳变”压暗一条线。
  const vv = contour ? new Float32Array(cw * ch) : null;

  const cMax = cols - 1, rMax = rows - 1;

  // ── 陆地掩膜（2026-11-29，cells 地图）──────────────────────────────────────
  // 把海岸环栅格化成逐像素 0/1：浮雕的海陆分界**照画出来的海岸线**，不再照
  // "插值高度 ≥ 20"（后者最多外溢半格，在省色块外露一条沙滩带 —— 用户 11-28 报的那个）。
  // 掩膜只在调用方显式给 `landRings` 时启用（`utils/reliefLandMask.js` 决定给不给）。
  const landMask = (opts && Array.isArray(opts.landRings) && opts.landRings.length)
    ? buildLandMaskRaster(opts.landRings, minX, minY, ppu, cw, ch)
    : null;

  /** 逐行填充（同步与分块共用这一段 —— 两份实现必然漂移） */
  function fillRows(sy0, sy1) {
  for (let sy = sy0; sy < sy1; sy++) {
    const wy = minY + (sy + 0.5) / ppu;
    let fr = (wy - oy) / spacing - 0.5;
    if (fr < 0) fr = 0; else if (fr > rMax) fr = rMax;
    const r0 = Math.floor(fr);
    const r1 = r0 < rMax ? r0 + 1 : r0;
    const tr = fr - r0;
    const rowA = r0 * cols * 3, rowB = r1 * cols * 3;
    const rowAi = r0 * cols, rowBi = r1 * cols;
    let p = sy * cw * 4;
    for (let sx = 0; sx < cw; sx++) {
      const wx = minX + (sx + 0.5) / ppu;
      let fc = (wx - ox) / spacing - 0.5;
      if (fc < 0) fc = 0; else if (fc > cMax) fc = cMax;
      const c0 = Math.floor(fc);
      const c1 = c0 < cMax ? c0 + 1 : c0;
      const tc = fc - c0;
      const i00 = rowA + c0 * 3, i01 = rowA + c1 * 3;
      const i10 = rowB + c0 * 3, i11 = rowB + c1 * 3;
      // ⚠️ 2026-11-04 试过“海陆不混色”（把少数派权重清零后归一化）：海岸**变硬了**，
      //    但高度图的陆格边界与矢量海岸线不是同一条（相差可达一格）→ 陆地内侧露出一圈
      //    海色的白边，比原来的灰影更显眼。这里退回双线性混合；海陆错位要在**绘制端**
      //    用矢量海岸线裁切浮雕栅格来解决（见 2026-11-04 新卡“海岸浮雕裁切”）。
      let sh = 1;
      if (shade) {
        const s00 = shade[r0 * cols + c0], s01 = shade[r0 * cols + c1];
        const s10 = shade[r1 * cols + c0], s11 = shade[r1 * cols + c1];
        const stop = s00 + (s01 - s00) * tc;
        const sbot = s10 + (s11 - s10) * tc;
        sh = stop + (sbot - stop) * tr;
      }
      // 插值高度（等高线要用；浮雕的海陆分界也要用同一份，保证与矢量海岸线同一条边）
      const a00 = values[rowAi + c0], a01 = values[rowAi + c1];
      const a10 = values[rowBi + c0], a11 = values[rowBi + c1];
      const hTopPx = a00 + (a01 - a00) * tc;
      const hBotPx = a10 + (a11 - a10) * tc;
      const hh = hTopPx + (hBotPx - hTopPx) * tr;
      if (vv) vv[sy * cw + sx] = hh;

      // ── 浮雕档：**不在海陆之间混色**（2026-11-04 第二十四修）───────────────────
      // 🔴 现象：海岸一圈灰蓝“脏影”。原因是四邻双线性把**陆格（暖褐）**与**海格（青）**
      //    混成一种中间色，而混色带的宽度 = 一格（真实项目 9.16 世界单位 ≈ 30px @336%）。
      //    早先试过“少数派权重清零再归一化”，因为**格边界**与**矢量海岸线**不是同一条而露出白边。
      //    那次改成按**插值高度**分界；2026-11-29 起，cells 地图进一步用**矢量海岸线掩膜**
      //    （`landMask`）分界 —— 因为插值高度仍会比省色块外溢最多半格（用户 11-28 的"沙滩带"）。
      //    陆侧只从陆格取色，海侧只从海深场取色。
      if (kind === 'relief') {
        // 2026-11-29：海陆分界优先用**矢量海岸线掩膜**（`landMask`），没有掩膜时退回
        // "插值高度 ≥ 海平面"（老口径，导入图/造陆图保持原样）。
        const onLand = landMask ? (landMask[sy * cw + sx] === 1) : (hh >= RASTER_SEA_LEVEL);
        if (!onLand) {
          // 2026-12-02（观感）：政治/浮雕档的海**平涂**，不再按海深场连续取色。
          // 这里是浮雕栅格的**逐像素**出口（`cellColor` 只管粗档），两处必须同一个色，
          // 否则框内是云状海、框外是平海 —— 用户说的“一张图套好几种渲染”。
          data[p] = FLAT_SEA_RGB[0];
          data[p + 1] = FLAT_SEA_RGB[1];
          data[p + 2] = FLAT_SEA_RGB[2];
          data[p + 3] = 255;
          p += 4;
          continue;
        }
        // 陆侧：只在**陆格**上重新归一化权重（海格不许参与混色）
        let wSum = 0, rr = 0, gg = 0, bb = 0;
        const one = (idx, colOff, wgt) => {
          if (wgt <= 0) return;
          if (values[idx] < RASTER_SEA_LEVEL) return;
          wSum += wgt;
          rr += cellRgb[colOff] * wgt;
          gg += cellRgb[colOff + 1] * wgt;
          bb += cellRgb[colOff + 2] * wgt;
        };
        one(rowAi + c0, i00, (1 - tc) * (1 - tr));
        one(rowAi + c1, i01, tc * (1 - tr));
        one(rowBi + c0, i10, (1 - tc) * tr);
        one(rowBi + c1, i11, tc * tr);
        if (wSum > 1e-3) {
          data[p] = Math.min(255, (rr / wSum) * sh);
          data[p + 1] = Math.min(255, (gg / wSum) * sh);
          data[p + 2] = Math.min(255, (bb / wSum) * sh);
        } else {
          // 四个邻居全是海（只会发生在海侧的亚像素上）：退回最近陆格或海色
          data[p] = cellRgb[i00];
          data[p + 1] = cellRgb[i00 + 1];
          data[p + 2] = cellRgb[i00 + 2];
        }
        data[p + 3] = 255;
        p += 4;
        continue;
      }
      for (let k = 0; k < 3; k++) {
        const top = cellRgb[i00 + k] + (cellRgb[i01 + k] - cellRgb[i00 + k]) * tc;
        const bot = cellRgb[i10 + k] + (cellRgb[i11 + k] - cellRgb[i10 + k]) * tc;
        // 乘完**显式夹**到 0..255（在亮度域里夹比让 Uint8ClampedArray 事后夹更可控）
        const v = (top + (bot - top) * tr) * sh;
        data[p + k] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      data[p + 3] = 255;
      p += 4;
    }
  }
  }

  /**
   * 等高线：只在“读地形”的档、且插值高度跨过整档时压暗 12%。
   * ⚠️ 它要看**上一行**（`sy - 1`）的 vv，所以必须在像素全部填完之后再跑。
   */
  function contourRows(sy0, sy1) {
    if (vv) {
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = 0; sx < cw; sx++) {
          const i = sy * cw + sx;
          const band = Math.floor(vv[i] / CONTOUR_STEP);
          let edge = false;
          if (sx > 0 && Math.floor(vv[i - 1] / CONTOUR_STEP) !== band) edge = true;
          if (!edge && sy > 0 && Math.floor(vv[i - cw] / CONTOUR_STEP) !== band) edge = true;
          if (!edge) continue;
          const q = i * 4;
          data[q] *= CONTOUR_DARKEN;
          data[q + 1] *= CONTOUR_DARKEN;
          data[q + 2] *= CONTOUR_DARKEN;
        }
      }
    }
  }

  // ── 同步 或 分块 ──────────────────────────────────────────────────────────
  // `window.__SITIAN_RASTER_SYNC__` = 用例/导出的确定性开关：一律同步烘到底，
  // 免得截图拍到“半精修”的粗档（那会让像素基线随机翻红）。
  const syncOnly = typeof window !== 'undefined' && window && window.__SITIAN_RASTER_SYNC__;
  const progressive = syncOnly ? null : (opts && opts.progressive);
  if (!progressive) {
    fillRows(0, ch);
    if (vv) contourRows(0, ch);
    rc.putImageData(img, 0, 0);
    __log('sync-done', { cw, ch });
    return { canvas, minX, minY, w, h };
  }

  // 分块：先铺一张 1/6 宽的粗档（几百毫秒内就有地图可看，不是黑屏），再按时间预算精修。
  const budgetMs = Math.max(8, Number(progressive.budgetMs) || 24);
  try {
    const coarse = buildHeightmapRaster(hm, kind, {
      ...opts, progressive: null, bakeWidth: Math.max(160, Math.round(cw / 10)),
    });
    if (coarse && coarse.canvas) {
      rc.imageSmoothingEnabled = true;
      rc.drawImage(coarse.canvas, 0, 0, cw, ch);
    }
  } catch (e) { /* 粗档失败就留白，精修会补上（不吞掉精修） */ }

  const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const state = { done: false, progress: 0 };
  canvas.__sitianBake = state;                 // 排障口：`canvas.__sitianBake.progress`（0…1）
  let phase = 'fill';
  let cursor = 0;
  // 每片按**像素预算**取行数（实测 0.7–1.0 µs/像素）：
  //   固定行数在 4096 宽时一片 ≈250ms，实测心跳空洞 700–880ms（rAF 连发、定时器拿不到槽）。
  const msPerPx = 0.0009;
  const rowsForBudget = (budget) => Math.max(2, Math.min(ch, Math.floor(budget / Math.max(1e-6, cw * msPerPx))));
  // ⚠️ 让出用的是 **24ms 延迟**，不是 `setTimeout(0)`：0 延迟会让分片首尾相接连成一片
  // （每片 16ms、100 片 = 1.6 秒连续占用，心跳照样被饿死 —— 实测就是这么读到 1.3–1.6 秒空洞的）。
  // 24ms 工作 / 24ms 让出 ≈ 一半占空比：墙钟时间变长约一倍，但**机器不会一直满载**
  // （用户原话：“我风扇转得很快”）。要更快就把它调小，但别调回 0。
  const schedule = typeof setTimeout === 'function'
    ? (fn) => setTimeout(fn, 24)
    : (typeof requestAnimationFrame === 'function' ? (fn) => requestAnimationFrame(fn) : null);
  const finish = () => {
    rc.putImageData(img, 0, 0);
    state.done = true;
    state.progress = 1;
    __log('progressive-done', { cw, ch, budgetMs });
    if (typeof progressive.onDone === 'function') {
      try { progressive.onDone(canvas); } catch (e) { /* 回调出错不影响烘焙结果 */ }
    }
  };
  const step = () => {
    const t0 = clock();
    do {
      const to = Math.min(ch, cursor + rowsForBudget(budgetMs));
      if (phase === 'fill') fillRows(cursor, to); else contourRows(cursor, to);
      cursor = to;
      state.progress = phase === 'fill' ? 0.85 * cursor / ch : 0.85 + 0.15 * cursor / ch;
      if (cursor >= ch) {
        if (phase === 'fill' && vv) { phase = 'contour'; cursor = 0; continue; }
        finish();
        return;
      }
    } while (clock() - t0 < budgetMs);
    if (schedule) schedule(step);
  };
  if (schedule) schedule(step);
  return { canvas, minX, minY, w, h };
}

/** 方块档（旧观感）：每格画一个实心 spacing×spacing 方块，1 世界单位 = 1 像素 */
function buildBlockRaster(kind, hm, values, palette, spacing, pts, minX, minY, w, h, ctx) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const rc = canvas.getContext('2d');
  const img = rc.createImageData(w, h);
  const data = img.data;
  const half = spacing / 2;

  for (let i = 0; i < pts.length && i < values.length; i++) {
    const rgb = cellColor(kind, i, hm, palette, ctx);
    const cx = pts[i][0] - minX;
    const cy = pts[i][1] - minY;
    fillPixelBlock(data, w, h, cx - half, cy - half, cx + half, cy + half, rgb);
  }
  rc.putImageData(img, 0, 0);
  return { canvas, minX, minY, w, h };
}

/**
 * 按 key 缓存的栅格工厂（各视图各持一个实例）。
 *
 * 为什么做成工厂而不是模块级单例：缓存失效的**时机**是视图自己的知识
 * （切底图 / 切行星 / 涂抹之后），共用一个全局 Map 会互相误伤 ——
 * 而且两个视图的 key 口径本就不同（`baseMapKey|kind` vs `planetId|kind`）。
 */
export function createRasterCache() {
  const store = new Map();
  return {
    /** 取（未命中则构建并缓存）。`hm` 由调用方提供，保证“哪一份高度图”由调用方决定 */
    get(key, hm, kind, opts) {
      const hit = store.get(key);
      if (hit) return hit;
      const built = buildHeightmapRaster(hm, kind, opts);
      if (built) store.set(key, built);
      return built;
    },
    clear() { store.clear(); },
    size() { return store.size; },
  };
}
