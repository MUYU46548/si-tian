// scenario/layerPrep.js — 首进分帧的“层级冷缓存预热”接线（2026-12-20）
//
// 为什么要有它：首进大场景单段最长心跳空洞来自几层**一次性的冷缓存构建**——
// 陆地并集（省路径平滑）、海岸共边索引、省界共边路径。这里把它们接到
// `renderFrameSteps(true, job)` 的生成器链上：`runLayerSteps` 先按块让帧预热，
// 再计时调用 `layer.draw`；`provinceBorderSteps` 同法处理不在注册表里的省界层。
//
// 纪律：层自己的 draw 一行不改 —— 预热只把“本来就会在 draw 里一次性建好的同一份缓存”
// 分批建好，最终像素与同步路径完全相同（同步路径不调用本模块，逐字不变）。
// 计时只包 draw：段间等待不能混进 `__SITIAN_RENDER_STAGES__` 的层耗时。

import { profRun } from './renderProfile.js';
import { landUnionPrepareSteps } from './landUnion.js';
import { prepareLandMaskSteps } from './landMaskCache.js';
import { preparePoliticalCoastSteps } from './layers/coast.js';
import { prepareProvinceBorderSteps, drawProvinceBordersLayer } from './layers/provinces.js';
import { drawRoutesLayer, drawRiversLayer, drawRiverPathsLayer, prepareRiverPathsSteps } from './layers/features.js';
import { buildRingPinsSteps } from '../utils/provinceShape.js';

function* prepSteps(layerId, view) {
  if (layerId === 'basemap.background') yield* landUnionPrepareSteps(view);
  else if (layerId === 'basemap.coastShallow') yield* preparePoliticalCoastSteps(view);
}

/** 2026-12-22 首帧分帧：交点表（buildRingPins，300 省实测 ~65ms）按省分段预热，view 的 buildRingPins 直接命中缓存 */
export function* ringPinsSteps(terrain) {
  const it = buildRingPinsSteps(terrain);
  let r = it.next();
  while (!r.done) { yield 'prep.ringPins'; r = it.next(); }
}

/** 首进分帧的注册表层循环：`yield* runLayerSteps(layer, ctx, view, prof)` */
export function* runLayerSteps(layer, c, view, prof) {
  let hasPrep = layer.id === 'basemap.background' || layer.id === 'basemap.coastShallow';
  if (hasPrep) {
    const it = prepSteps(layer.id, view);
    let r = it.next();
    while (!r.done) { yield 'prep.' + layer.id; r = it.next(); }
  }
  profRun(prof, layer.id, () => layer.draw(c, view, {}));
}

/** 省界层画在河流之后（不在注册表里）：分帧时先预热共边路径缓存，再一次性 stroke */
export function* provinceBorderSteps(c, view, prof, progressive) {
  if (progressive) {
    const it = prepareProvinceBorderSteps(view);
    let r = it.next();
    while (!r.done) { yield 'prep.provinceBorders'; r = it.next(); }
  }
  profRun(prof, 'draw.provinceBorders', () => drawProvinceBordersLayer(c, view));
}

/** 道路 / 导入河层：分帧时先把陆地掩膜分段建好（`getDisplayRivers` / 海路都吃这一份） */
export function* riverBaseSteps(c, view, prof, showRoutes, showRiverBase, progressive) {
  if (progressive && (showRiverBase || showRoutes)) {
    const terrain = typeof view.rawTerrain === 'function' ? view.rawTerrain() : (view.baseMap && view.baseMap.terrain);
    const it = prepareLandMaskSteps(terrain);
    let r = it.next();
    while (!r.done) { yield 'prep.landMask'; r = it.next(); }
  }
  if (showRoutes) profRun(prof, 'draw.routes', () => drawRoutesLayer(c, view));
  if (showRiverBase) profRun(prof, 'draw.rivers', () => drawRiversLayer(c, view));
}

/** 生成/手画河曲线层：分帧时先按河分段预热曲线缓存（`river_*` 700 条实测 ~150ms） */
export function* riverPathSteps(c, view, prof, progressive) {
  if (progressive) {
    const it = prepareRiverPathsSteps(view);
    let r = it.next();
    while (!r.done) { yield 'prep.riverPaths'; r = it.next(); }
  }
  profRun(prof, 'draw.riverPaths', () => drawRiverPathsLayer(c, view));
}
