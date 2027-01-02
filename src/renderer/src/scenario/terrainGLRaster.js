// scenario/terrainGLRaster.js — 地形档 WebGL2 逐像素的接线层（2027-01-02）
//
// 问卷 `1232-sitian-terrain-vector-render` S1=A（已批准）：地形档（height）+ 政治档无主露地形
// （landsea）的底图不再靠“固定宽烘焙位图 + 拉伸”（`scenario/rasterRefine.js#bakeWidthFor` 视口块开时
// 封顶 1152 → 110% 拉伸 1.54×、314% 拉伸 4.4×，越放大越糊）；改 `utils/terrainGL.js` 的 WebGL2
// 逐像素：数据纹理 + 片元着色器按**屏幕设备像素**算设色/法线明暗 → 分辨率无关。
//
// 只做接线（纯参数，不碰 Vue/store）；哪一档走 GL、拿不到 GL 怎么回退 由
// `scenario/terrainLayerRaster.js#drawScenarioBaseGL` 判（它拿得到 `terrainLayerMaskKey` 等纯函数）。
// 无 DOM / 无 WebGL2 / 无浮点 RT / 报错 → 返回 false，`ScenarioMap.drawRasterLayer` 照旧烘焙位图。

import { RASTER_SEA_LEVEL } from '../utils/heightmapRaster';
import { drawTerrainGL, terrainWebGLEnabled } from '../utils/terrainGL';

export { terrainWebGLEnabled };

/**
 * 画一帧 GL 地形到 2D 主画布（1 源像素 = 1 设备像素）。true = 已画；false = 用不了 GL（回退旧路）。
 * @param {CanvasRenderingContext2D} c
 * @param {object} st { hm, landRings, landKey, flatSea, shade, camX, camY, camScale, dpr, bw, bh }
 */
export function drawTerrainGLPass(c, st) {
  if (!terrainWebGLEnabled()) return false;
  if (!st || !st.hm) return false;
  return drawTerrainGL(c, {
    hm: st.hm,
    glOpts: { seaLevel: RASTER_SEA_LEVEL, landRings: st.landRings || null, landKey: st.landKey || '' },
    flatSea: !!st.flatSea,
    shade: Number(st.shade) || 0,
    camX: st.camX, camY: st.camY, camScale: st.camScale, dpr: st.dpr,
    bw: st.bw | 0, bh: st.bh | 0,
  });
}
