// scenario/reliefRasterSlot.js — 浮雕整幅栅格的「只长不缩」槽（2026-11-08）
//
// 背景（3000 省 / 15.4 万格压测，用户：“放大一下就卡两秒”）：浮雕栅格的缓存键里带
// `bakeWidthFor(hm, cameraScale)` —— 那是**按当前缩放算的烘焙宽度**，于是
//   ① 开图时相机变一次（适屏）就重烘整张（实测多付 1.1s）；
//   ② 滚轮放大跨过一档（1.6×）就重烘整张，实测 **2.76s 一帧**。
// 这两笔都不是“数据变了”，而是“同一个高度图换了个尺寸重画”。
//
// 口径：**只长不缩**。手里的画布宽度 ≥ 当前需要的宽度 → 直接复用（放大时 `drawImage`
// 双线性放大，清晰度由视口块 `viewBake.js` 补）；只有需要**更宽**（真的放大超过了已有精度）
// 或高度图换对象（涂抹 / 撤销 / 重采样 / 换图都会换对象）时才重烘。
// 观感只在“缩回去”时略有不同：原来是重烘一张更小的，现在用大图缩下来 —— 更清晰，不会更糊。
//
// 为什么单独一个模块：`ScenarioMap.vue` 有 6,120 行闸门（`unit/test_scenario_map_split.js` m1），
// 这段解释与状态放进去就要挤掉别的代码。

import { buildHeightmapRaster, reliefStyleKey } from '../utils/heightmapRaster';
import { heightmapStamp } from '../utils/heightmapStamp';

export { heightmapStamp };
import { reliefLandRings, reliefMaskEnabled } from '../utils/reliefLandMask';

/**
 * 浮雕烘焙的取色参数（**唯一一份**）：整幅栅格与视口块（`viewBake.js`）必须同口径，
 * 否则放大后的那一块会比底图更亮/更暗（2026-11-04 那圈"阴影"就是这么来的）。
 */
export const RELIEF_BAKE_OPTS = Object.freeze({ shade: 0.85, min: 0.9, max: 1.02 });

/** 当前底图要不要给浮雕陆地掩膜（cells 地图才给；排障口 `__SITIAN_RELIEF_MASK__ = false` 关） */
export function reliefLandRingsFor(baseMap) {
  return reliefMaskEnabled() ? reliefLandRings(baseMap) : null;
}

let slot = { hm: null, stamp: '', width: 0, styleKey: '', raster: null };

/**
 * 剧本视图浮雕栅格（`ScenarioMap` 的唯一入口，2026-11-29 从组件里搬出来）。
 *
 * 搬出来的原因：`ScenarioMap.vue` 有 6,120 行闸门（`unit/test_scenario_map_split.js` m1），
 * 而这一刀要加"陆地掩膜 + 色带候选"两个口径 —— 放在组件里就得挤掉别的代码。
 *
 * 口径：
 *   · 色带：`utils/landmassRelief.js`（`paper` 现状 / `cool` 候选；排障口 `__SITIAN_RELIEF_RAMP__`）；
 *   · 掩膜：有 `landFeatures` 的图（cells / 导入 .map）把浮雕的海陆分界对齐到**画出来的海岸线**
 *     （`utils/reliefLandMask.js`；排障口 `__SITIAN_RELIEF_MASK__ = false` 关）；
 *   · 阴影：2026-11-04（暮雨"这些奇怪的阴影，尤其是海岸边界"）把 `shade` 从 1.25 收到 0.85、
 *     明暗区间 0.90~1.02 —— 阴影只负责"坡向"，不再负责"脏"。
 */
export function reliefRasterForBaseMap(hm, need, baseMap) {
  return reliefRasterFor(hm, need, reliefStyleKey(), (width) => buildHeightmapRaster(hm, 'relief', {
    ...RELIEF_BAKE_OPTS, bakeWidth: width,
    landRings: reliefLandRingsFor(baseMap),
  }));
}

/**
 * 取（必要时烘）浮雕整幅栅格。
 * @param {object} hm 高度图（**对象引用**就是缓存键：换对象 = 内容变了）
 * @param {number} need 当前缩放需要的烘焙宽度（`bakeWidthFor` 算出来的）
 * @param {string} styleKey 色带/掩膜等**不影响几何但影响像素**的口径（2026-11-29）：
 *        改候选色带或关掉掩膜时必须重烘，否则"改了没反应"（同 2026-11-16 那条缓存键纪律）。
 * @param {(width:number)=>object} build 烘焙函数（返回 `{canvas,minX,minY,w,h}`）
 * @returns {object|null}
 */
export function reliefRasterFor(hm, need, styleKey, build) {
  if (!hm) return null;
  const key = String(styleKey || '');
  const stamp = heightmapStamp(hm);
  // 命中条件：**内容指纹**相同（不是对象引用） + 口径相同 + 已有宽度够用
  if (slot.raster && slot.stamp === stamp && slot.styleKey === key && slot.width >= need) return slot.raster;
  const built = build(need);
  if (built) slot = { hm, stamp, width: need, styleKey: key, raster: built };
  return built;
}

/** 排障口：当前槽里那张的宽度 / 是不是有货 / 烘到哪了（`window.__SITIAN_RELIEF_SLOT__`） */
export function reliefSlotInfo() {
  const cv = slot.raster && slot.raster.canvas;
  const bake = cv && cv.__sitianBake;      // 分块烘焙时挂的状态（同 heightmapRaster#buildSmoothRaster）
  return {
    hasRaster: !!cv,
    width: slot.width,
    styleKey: slot.styleKey,
    done: bake ? !!bake.done : !!cv,       // 同步烘 / 未烘：有画布即视为完成
    progress: bake ? bake.progress : (cv ? 1 : 0),
    hm: slot.hm ? 'obj' : null,
  };
}

// 排障口挂到 window（2026-11-16）：注释里一直写着 `window.__SITIAN_RELIEF_SLOT__`，但从没挂上过 ——
// 真机探针读到的永远是 null，看起来像“没烘过”，实际是“没人挂”。烘焙宽度/命中与否要靠它判。
if (typeof window !== 'undefined' && window) window.__SITIAN_RELIEF_SLOT__ = reliefSlotInfo;
