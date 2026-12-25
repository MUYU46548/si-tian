// scenario/p0Drag.js — P0 拖动性能的三个小件（2026-12-11）
//
// 起因（卡 `p0-拖动性能平移一次十几秒示例世界-3-803ddc2b`）：示例世界 360 省 / 140%，
// 一次拖动 200 次 mousemove 实测 28.9s。真身有三条，都在这里收口：
//   ① 每个 mousemove 同步整帧（`renderCoalesced` 在整帧 >15ms 时等于不复用）→ `createNextFrameRenderer`；
//   ② 相机一动就重建离屏基帧再贴回，本机 Electron 实测“刚画完的 1720×716 画布第一次贴回”要 3.9s
//      → 平移改成**位移贴图**（`paintShiftedStrokeBase`）；
//   ③ 默认“选择”工具下预览层空转 8~14ms/帧 → `previewActive`。
// 另：只平移不缩放时标签 plan 不该全量重排（缓存键含 cameraX/Y，一平移就整份重算；
// 实测 140% 下是一个 2.1s 长任务）→ `createCameraSettle` 在停稳时冻结 plan，缩放/数据变了再解冻。

/** 只排一帧 rAF：期间的事件只改相机，下一帧用最新相机画一次。 */
export function createNextFrameRenderer({ isPaused, render }) {
  let rafId = null;
  return function renderOnNextFrame() {
    if (isPaused()) return;
    if (rafId != null) return;
    rafId = requestAnimationFrame(() => { rafId = null; render(); });
  };
}

/** 基帧的数据键 + 相机（`ensureStrokeBaseFrame` 入口参数；`base` 每次取当前基帧）。 */
export function baseFrameArgsFrom(d) {
  return {
    base: d.base, build: d.build, end: d.end, blit: d.blit,
    camX: d.cameraX.value, camY: d.cameraY.value, camScale: d.cameraScale.value,
    baseMapKey: d.baseMapKey.value, baseMap: d.baseMap.value, terrain: d.rawTerrain(),
    scenario: d.selectedScenario.value, eraIndex: d.tlEra.value, date: d.tlDate.value,
    rasterLayer: d.rasterLayer.value, relief: d.reliefOn(), biomes: d.showBiomes.value,
    borders: d.showBorders.value, riverBase: d.showRiverBase.value, riverAuto: d.showRiverAuto.value,
    diffMode: d.tlDiffMode.value, colorMode: d.colorMode.value, showRoutes: d.showRoutes.value,
    showPlaceNames: d.showPlaceNames.value, autoRivers: d.autoRivers.value,
    riverSmooth: d.riverSmooth.value, riverSmoothRadius: d.riverSmoothRadius.value,
    riverSmoothPasses: d.riverSmoothPasses.value,
    selectedPolity: d.selectedPolity.value && d.selectedPolity.value.id,
    burgs: d.showBurgs.value,
    selectedBurg: d.selectedBurg.value && d.selectedBurg.value.id,
    capitalStars: d.capitalStars ? d.capitalStars.value : '',
    // selectedProvince 不进基帧：选中高亮已拆到 `drawProvinceSelectionLayer`，每帧画在材质之上。
    // 留在键里会让“点一下省”重建基帧（2× 材质 + 首贴），用户体感每次选中卡五秒。
  };
}

/** 本帧有没有“正在做、还没落库”的预览要画。没有就整层跳过（连 view 对象都不装）。 */
export function previewActive(tool, s) {
  if (tool !== 'select') return true;
  return !!(s.freeTraceActive || (s.freeTrace && s.freeTrace.length) || s.drawPoints.length ||
    s.polySplitPoints.length || s.snapMarker || s.brushPreview || s.roadPath.length ||
    s.splitPoints.length || s.riverEraseStroke.length ||
    (s.riverDraft && s.riverDraft.length > 1) || s.terrainLabelPick);
}

/**
 * 把位移后的基帧贴回主画布。返回 false = 这张基帧不能用（缩放/尺寸变了 / 位移超过 0.9 屏），
 * 调用方应弃帧并直接全量重画。平移不重建：基帧是 C0 的一张位图，平移后按 (dx,dy) 贴回即可。
 * 新露出的边缘铺海色（与 `background.js` 的 SEA_FLAT_CSS 同值），避免黑边。
 */
export function paintShiftedStrokeBase(c, b, camX, camY, camScale, dpr, w, h, seaColor, allowScale = false) {
  // 2026-12-17：工具栏/面板让画布变矮时，旧基帧比新画布大——直接按原样贴、让画布裁掉多出的部分；
  //   只有画布变大（旧基帧覆盖不到新视口）或缩放/DPR 变了才必须重建。否则选省份弹出工具行 →
  //   画布 526→486 → 整帧重画 + 重建基帧（本机首拖 121ms 长任务的真身）。
  if (!b || !c || b.w < w || b.h < h) return false;
  const scaleChanged = Math.abs(b.camScale - camScale) > 1e-9;
  const resized = b.w !== w || b.h !== h;
  if (resized && b.dpr != null && b.dpr !== dpr) return false;
  if (scaleChanged && (!allowScale || !(b.camScale > 0) || !(camScale > 0))) return false;
  // 2026-12-17（缩放卡顿）：滚轮/捏合运动期间先把旧基帧按相机比例缩放贴回（临时低清），
  //   停稳后正常重画并重建基帧。否则每一格滚轮都要全量矢量重绘（本机光栅 100~400ms）。
  if (scaleChanged) {
    const s = camScale / b.camScale;
    const tx = (camX - b.camX * s) * dpr;
    const ty = (camY - b.camY * s) * dpr;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = seaColor;
    c.fillRect(0, 0, b.w, b.h);
    c.drawImage(b.canvas, 0, 0, b.canvas.width, b.canvas.height,
      tx, ty, b.canvas.width * s, b.canvas.height * s);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }
  const dx = Math.round(camX - b.camX);
  const dy = Math.round(camY - b.camY);
  if (Math.abs(dx) > b.w * 0.9 || Math.abs(dy) > b.h * 0.9) return false;
  c.setTransform(1, 0, 0, 1, 0, 0);
  if (dx || dy) {
    c.fillStyle = seaColor;
    c.fillRect(0, 0, w, h);
    c.drawImage(b.canvas, dx * dpr, dy * dpr);
  } else {
    if (resized) c.drawImage(b.canvas, 0, 0, w, h, 0, 0, w, h);
    else c.drawImage(b.canvas, 0, 0, b.w, b.h);
  }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return true;
}

/**
 * 相机停稳 + 标签 plan 冻结。
 *   · 只平移（缩放没变）→ frozen=true：贴上一份 plan（世界坐标跟着相机走），
 *     避免停稳后整份重排（缓存键含 cameraX/Y）变成 2.1s 长任务；
 *   · 缩放过 → frozen=false，停稳帧重排；
 *   · 数据/图层变化由调用方 `unfreeze()`。
 */
export function createCameraSettle({ render, getScale }) {
  let motion = false, settleTimer = null, deferPlan = false, settleRaf = null;
  let frozen = false, startScale = 0;
  function settle() {
    motion = false;
    frozen = !!(startScale && Math.abs(getScale() - startScale) < 1e-9);
    startScale = 0;
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
    if (settleRaf != null) { cancelAnimationFrame(settleRaf); settleRaf = null; }
    deferPlan = true; render(); deferPlan = false;
    settleRaf = requestAnimationFrame(() => { settleRaf = null; if (!motion) render(); });
  }
  function mark() {
    motion = true;
    if (!startScale) startScale = getScale();
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { settleTimer = null; settle(); }, 140);
  }
  return {
    mark, settle,
    unfreeze() { frozen = false; },
    dispose() {
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
      if (settleRaf != null) { cancelAnimationFrame(settleRaf); settleRaf = null; }
    },
    get motion() { return motion; },
    get deferPlan() { return deferPlan; },
    get frozen() { return frozen; },
  };
}
