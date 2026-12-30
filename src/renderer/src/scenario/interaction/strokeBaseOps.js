// scenario/interaction/strokeBaseOps.js — 手势期/稳态基帧的构建与贴图实现（2026-12-20 从 ScenarioMap.vue 搬出）
//
// 行为与搬家前逐字一致；搬出是为了给 ScenarioMap.vue 的行数棘轮腾空间（2026-12-20 首进分帧）。
// 口径见 scenario/strokeBaseFrame.js 文件头：
//   · `layer()`：取/建离屏画布（尺寸跟随主画布，变尺寸即清空）；
//   · `build(key)`：把草稿之下的静态层渲染进离屏画布（临时把组件 ctx ref 指向离屏，见内部注释）；
//   · `blit()`：有可用基帧就贴回来（平移按位移贴、缩放弃帧）；
//   · 几何/数据键与相机匹配交给 `ensureStrokeBaseFrame`（本模块只做构建/贴图）。
import { paintShiftedStrokeBase } from '../p0Drag';

/**
 * @param {object} o 依赖注入（都读组件当前值，不缓存）：
 *   getCanvas/getCtx/setCtx/renderFrame/getCam/getDpr/isArmed/isMotion/isLargeBase/render/
 *   getBase/setBase/getBuilding/setBuilding/getPool/setPool/stats/seaColor/end/
 *   getBaseArgs/ensureFrame/setQuiet/clearProf
 */
export function createStrokeBaseOps(o) {
  let rebuildTimer = null;
  function layer() {
    const cvs = o.getCanvas();
    const w = (cvs && cvs.width) | 0;
    const h = (cvs && cvs.height) | 0;
    if (!w || !h) return null;
    let cv = o.getPool();
    if (!cv) { cv = document.createElement('canvas'); o.setPool(cv); }
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }   // 改尺寸会顺带清空
    const c = cv.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, w, h);
    return { canvas: cv, ctx: c, w, h };
  }

  /** 把“草稿之下的静态层”渲染进离屏画布（**临时把 `ctx` 换到离屏**） */
  function build(key) {
    const lay = layer();
    if (!lay) return;
    // ⚠️ `ctx` 是 `<script setup>` 的 ref，`renderFrame` 通篇走 `ctx.value`（也就 `drawPreviewOverlay`）。
    //    这里临时改指向再改回来，是**同步**的、且 `strokeBaseBuilding` 期间正好把那唯一的
    //    外部读者（`drawPreviewOverlay`）挡掉，所以不存在"画到别人画布上"。
    const saved = o.getCtx();
    o.setBuilding(true);
    o.setCtx(lay.ctx);
    try {
      o.renderFrame();
    } finally {
      o.setCtx(saved);
      o.setBuilding(false);
    }
    const cam = o.getCam();
    o.setBase({
      canvas: lay.canvas, w: lay.w, h: lay.h,
      camX: cam.x, camY: cam.y, camScale: cam.s,
      key, warmed: false, dpr: o.getDpr(),
    });
    o.stats.builds += 1;
    // 2026-12-17：每个新基帧的首次贴图都会同步栅格化 ~117ms；在下一帧空闲时先贴一次，
    //   停稳后先消化掉，不让用户下一次拖动/缩放来吃。若用户已先动手，blit 会置 warmed=true。
    const built = o.getBase();
    const warm = () => {
      if (o.getBase() === built && !built.warmed && !o.isArmed() && !o.isMotion()) o.render();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(warm); else setTimeout(warm, 0);
  }

  /** 有可用基帧就贴回来（平移按位移贴、缩放弃帧）；实现见 `scenario/p0Drag.js` */
  function blit() {
    const cv = o.getCanvas();
    if (!cv) return false;
    // 2026-12-18：相机/缩放不匹配时**保留旧基帧**（运动期按比例贴；11× 全量重绘 ~900ms/帧），
    //   只有装不下新画布/DPR 变了才作废。
    if (o.getBase()) {
      const b = o.getBase();
      const unusable = b.w < cv.width || b.h < cv.height
        || (b.dpr != null && b.dpr !== o.getDpr() && (b.w !== cv.width || b.h !== cv.height));
      if (unusable) o.end();
    }
    const cam = o.getCam();
    const allowSettleScale = o.isMotion() || o.isLargeBase();
    if (!paintShiftedStrokeBase(o.getCtx(), o.getBase(), cam.x, cam.y,
      cam.s, o.getDpr(), cv.width, cv.height, o.seaColor, allowSettleScale)) {
      return false;
    }
    if (o.getBase()) o.getBase().warmed = true;
    o.stats.blits += 1;
    return true;
  }

  /**
   * 2026-12-30（用户看图纠偏：大图缩放停稳后地图糊成一片 + 旧省界被放大成粗黑带）：
   *   运动期保留按比例拉伸的旧基帧（保帧率），但**停稳后**必须按新倍率重建基帧。
   *   否则 ≥2000 省的大图会一直贴拉伸旧基帧：省色块糊、旧省界/海岸变粗黑带，
   *   且 crispOverlay 又重描一遍省界 → 新旧两套描边叠成双线。重建放到下一拍（setTimeout 0），
   *   不占本帧耗时。2026-12-30 97a6e38 被 revert（686922c）后缺陷回到基线，本卡按第 3 项重做，
   *   重新跑视觉回归闸/像素基线/性能闸并 read_image 看 A/B 才提交。
   */
  function scheduleRebuild() {
    if (rebuildTimer) return;
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null;
      if (o.getBuilding() || o.isMotion() || !o.getCanvas()) return;
      const b = o.getBase();
      const cam = o.getCam();
      if (!b || Math.abs(cam.s - b.camScale) <= 1e-9) return;
      o.end();
      o.setQuiet(true);
      try {
        o.ensureFrame({ ...o.getBaseArgs(), buildOnly: true });
      } catch (err) {
        console.error('[ScenarioMap] 缩放停稳后重建基帧失败：', err);
      } finally {
        o.setQuiet(false);
        o.clearProf();
      }
      o.render();
    }, 0);
  }

  function clearRebuild() {
    if (rebuildTimer) { clearTimeout(rebuildTimer); rebuildTimer = null; }
  }

  return { layer, build, blit, scheduleRebuild, clearRebuild };
}
