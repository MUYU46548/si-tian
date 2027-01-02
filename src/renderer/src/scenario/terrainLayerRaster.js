// scenario/terrainLayerRaster.js — “地形”档（height）新渲染的接线层（2027-01-01）
//
// 为什么单独一个文件：`ScenarioMap.vue` 有 5,762 行棘轮（`unit/test_scenario_map_split.js` m1），
// 这里只做“哪一档走哪条渲染”这一件事，ScenarioMap 只改一行调用。
//
// 口径（卡 `1231-地形路线改判…fcd37028` + 筹划 `sh-20261231-g2a0td`）：
//   · `kind === 'height'`（地形）走新渲染 `utils/terrainRaster.js`（海拔分层设色 +
//     多尺度法线晕渲 + 平色湖 + 微纹理，克制版）；
//   · 2027-01-02 起（问卷 1232-sitian-terrain-landscape S1=A）：`landsea`（政治）在
//     “无主露真地形”开着时也走同一份新渲染（`flatSea`：海仍平涂），垫在国色块下面 ——
//     无主省份在 `layers/provinces.js` 里跳过填色 → 直接露出地形；
//   · `terrain` / `satellite` / 专题档 / 人文档一律照旧走 `buildHeightmapRaster`。
//   · 只接 ScenarioMap，**PlanetMap 不动**（它调 `buildHeightmapRaster`，没经过本文件）。
//   · 陆地掩膜 = 省并集环（`reliefLandRingsFor`，含 extraRings）→ 与矢量海岸/省界同一条线；
//     没有环时 `terrainRaster` 自动退回“平滑高度过海平面 + depression”（没省/导入图）。
//   · 掩膜来源变了（改省界 / 增减省 / 强制 features）→ 缓存键必须换（`terrainLayerMaskKey`）；
//     否则“改了省界，地形档海岸不动”，而且是静默的。
//   · 排障口 `window.__SITIAN_TERRAIN_RELIEF__ = false` 强制旧口径（同机位 A/B 对照用）。
//
// 纯函数 + 调两个渲染模块；不碰 Vue / store（缓存失效键由 ScenarioMap 拼）。

import { buildHeightmapRaster, RASTER_SEA_LEVEL } from '../utils/heightmapRaster';
import { buildTerrainRaster, lightSoftW } from '../utils/terrainRaster';
import { reliefLandRings, reliefLandRingsKey, reliefMaskEnabled } from '../utils/reliefLandMask';
import { drawTerrainGLPass, terrainWebGLEnabled } from './terrainGLRaster';

/** 排障口（同 `__SITIAN_RELIEF_MASK__` 口径）：`false` = 强制走旧 height 口径，供同机位 A/B 对照 */
export function terrainReliefEnabled() {
  return !(typeof window !== 'undefined' && window && window.__SITIAN_TERRAIN_RELIEF__ === false);
}

/**
 * 政治档“无主地块露真地形”（2027-01-02，问卷 `1232-sitian-terrain-landscape` S1=A，EU4 口径）：
 *   政治档（landsea）的底图不再只是平海纸，而是垫一层地形栅格（平海用 flatSea，陆地出地形）；
 *   无主省份在 `layers/provinces.js` 里跳过国色填充 → 直接露出这层地形；有主省份照旧国色。
 * 排障口 `window.__SITIAN_UNOWNED_TERRAIN__ = false` 强制旧口径（同机位 A/B 对照用）；默认 = 开。
 */
export function unownedTerrainEnabled() {
  return !(typeof window !== 'undefined' && window && window.__SITIAN_UNOWNED_TERRAIN__ === false);
}

/**
 * 这一档走不走 `buildScenarioBaseRaster`（新地形渲染）：
 *   · `height`（地形）—— 照旧走新渲染；
 *   · `landsea`（政治）—— 无主露真地形开着时也走新渲染（垫在国色下面；flatSea 平海）；
 *   · 其它档一律走 `buildHeightmapRaster`（`terrain` / `satellite` / 专题 / 人文 零变化）。
 */
export function useScenarioBaseRaster(kind) {
  return kind === 'height' || (kind === 'landsea' && unownedTerrainEnabled());
}

/** 地形档栅格缓存键里的“陆地掩膜指纹”（来源 + 环数组引用 id + 省数；写口整体换数组 → 失效） */
export function terrainLayerMaskKey(baseMap) {
  // 排障口也进键：新旧口径烘出来是两张图，不进键切了开关会命中旧图（“改了没反应”）
  return reliefLandRingsKey(baseMap) + (terrainReliefEnabled() ? ':new' : ':old')
    + (unownedTerrainEnabled() ? ':ut' : ':uo') + '|ls' + lightSoftW();
}

/**
 * 地形档新渲染入口；任何一步拿不到（无高度图 / 无 DOM / 渲染失败）→ 退回旧口径。
 * @param {object} hm 高度图
 * @param {string} kind 只能是 'height'（调用方用三目保证；这里也再判一次）
 * @param {object} opts 与 `buildHeightmapRaster` 同口径；额外读 `opts.baseMap` 取陆地环
 */
export function buildScenarioBaseRaster(hm, kind, opts) {
  opts = opts || {};
  if (useScenarioBaseRaster(kind) && hm && opts.smooth !== false && terrainReliefEnabled()) {
    const baseMap = opts.baseMap || null;
    try {
      const built = buildTerrainRaster(hm, {
        ...opts,
        flatSea: kind === 'landsea',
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

/**
 * 地形档 WebGL2 逐像素入口（2027-01-02，问卷 `1232-sitian-terrain-vector-render` S1=A）：
 *   · 只对 `useScenarioBaseRaster` 那两档（height / landsea 无主露地形）+ 新地形渲染开着时走 GL；
 *   · 掩膜/键与旧烘焙**同一份来源**（`reliefLandRings` / `terrainLayerMaskKey`）→ 改省界两边同时失效；
 *   · 拿不到 GL（无 DOM / 无 WebGL2 / 无浮点 RT / 排障口 `window.__SITIAN_TERRAIN_WEBGL__=false`）→ false，
 *     调用方照旧走 `buildScenarioBaseRaster` 的 Canvas2D 烘焙（糊但不断）。
 * 排障：`window.__SITIAN_TERRAIN_GL__`（见 utils/terrainGL.js）报 ok/原因/耗时。
 */
export function drawScenarioBaseGL(c, kind, o) {
  if (!(kind === 'height' || (kind === 'landsea' && unownedTerrainEnabled()))) return false;
  if (!useScenarioBaseRaster(kind) || !terrainReliefEnabled() || !terrainWebGLEnabled()) return false;
  o = o || {};
  return drawTerrainGLPass(c, {
    ...o,
    flatSea: kind === 'landsea',
    landRings: reliefMaskEnabled() ? reliefLandRings(o.baseMap) : null,
    landKey: terrainLayerMaskKey(o.baseMap),
  });
}
