// scenario/terrainLayerRaster.js — “地形”档（height）新渲染的接线层（2027-01-01）
//
// 为什么单独一个文件：`ScenarioMap.vue` 有 5,762 行棘轮（`unit/test_scenario_map_split.js` m1），
// 这里只做“哪一档走哪条渲染”这一件事，ScenarioMap 只改一行调用。
//
// 口径（卡 `1231-地形路线改判…fcd37028` + 筹划 `sh-20261231-g2a0td`）：
//   · 只有 `kind === 'height'`（地形）走新渲染 `utils/terrainRaster.js`（海拔分层设色 +
//     多尺度法线晕渲 + 平色湖 + 微纹理，克制版）；`terrain` / `satellite` / 专题档 / 政治档
//     一律照旧走 `buildHeightmapRaster`。
//   · 只接 ScenarioMap，**PlanetMap 不动**（它调 `buildHeightmapRaster`，没经过本文件）。
//   · 陆地掩膜 = 省并集环（`reliefLandRingsFor`，含 extraRings）→ 与矢量海岸/省界同一条线；
//     没有环时 `terrainRaster` 自动退回“平滑高度过海平面 + depression”（没省/导入图）。
//   · 掩膜来源变了（改省界 / 增减省 / 强制 features）→ 缓存键必须换（`terrainLayerMaskKey`）；
//     否则“改了省界，地形档海岸不动”，而且是静默的。
//   · 排障口 `window.__SITIAN_TERRAIN_RELIEF__ = false` 强制旧口径（同机位 A/B 对照用）。
//
// 纯函数 + 调两个渲染模块；不碰 Vue / store（缓存失效键由 ScenarioMap 拼）。

import { buildHeightmapRaster, RASTER_SEA_LEVEL } from '../utils/heightmapRaster';
import { buildTerrainRaster } from '../utils/terrainRaster';
import { reliefLandRings, reliefLandRingsKey, reliefMaskEnabled } from '../utils/reliefLandMask';

/** 排障口（同 `__SITIAN_RELIEF_MASK__` 口径）：`false` = 强制走旧 height 口径，供同机位 A/B 对照 */
export function terrainReliefEnabled() {
  return !(typeof window !== 'undefined' && window && window.__SITIAN_TERRAIN_RELIEF__ === false);
}

/** 地形档栅格缓存键里的“陆地掩膜指纹”（来源 + 环数组引用 id + 省数；写口整体换数组 → 失效） */
export function terrainLayerMaskKey(baseMap) {
  // 排障口也进键：新旧口径烘出来是两张图，不进键切了开关会命中旧图（“改了没反应”）
  return reliefLandRingsKey(baseMap) + (terrainReliefEnabled() ? ':new' : ':old');
}

/**
 * 地形档新渲染入口；任何一步拿不到（无高度图 / 无 DOM / 渲染失败）→ 退回旧口径。
 * @param {object} hm 高度图
 * @param {string} kind 只能是 'height'（调用方用三目保证；这里也再判一次）
 * @param {object} opts 与 `buildHeightmapRaster` 同口径；额外读 `opts.baseMap` 取陆地环
 */
export function buildScenarioBaseRaster(hm, kind, opts) {
  opts = opts || {};
  if (kind === 'height' && hm && opts.smooth !== false && terrainReliefEnabled()) {
    const baseMap = opts.baseMap || null;
    try {
      const built = buildTerrainRaster(hm, {
        ...opts,
        seaLevel: RASTER_SEA_LEVEL,
        landRings: reliefMaskEnabled() ? reliefLandRings(baseMap) : null,
        landKey: reliefLandRingsKey(baseMap),
      });
      if (built) return built;
    } catch (e) {
      // 新渲染出错不能把地形档变空白：退回旧口径并让调用方还能画出来
      try {
        if (typeof console !== 'undefined' && console && console.error) {
          console.error('[terrain] 新地形渲染失败，退回旧口径：', e && e.stack ? e.stack : e);
        }
      } catch (e2) { /* 日志也不能影响渲染 */ }
    }
  }
  return buildHeightmapRaster(hm, kind, opts);
}
