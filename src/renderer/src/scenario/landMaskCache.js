// scenario/landMaskCache.js — 陆地掩膜的**跨调用方引用缓存 + 分帧预热**（2026-12-20）
//
// 为什么要有它：`getLandMask()` 原来只挂在 `ScenarioMap` 组件里，首进分帧调度器
// （`firstFrameProgress`）没法在层之外把它按块建好。缓存键 = `baseMap.terrain` 引用
// （与 `buildLandMask` 的老口径一致：写口一律换数组 → 引用变即失效）。

import { buildLandMaskSteps, buildLandMask } from '../utils/coastline.js';

let _cache = { terrain: null, mask: null };

/** 取当前地形的陆地掩膜（按 terrain 引用缓存）—— 同步路径（层 / 导出）用 */
export function landMaskFor(terrain) {
  if (!Array.isArray(terrain) || !terrain.length) return null;
  if (_cache.terrain === terrain && _cache.mask) return _cache.mask;
  const mask = buildLandMask(terrain);
  _cache = { terrain, mask };
  return mask;
}

/** 首进分帧：按省分段建好同一份掩膜并写入同一个缓存（缓存命中零成本） */
export function* prepareLandMaskSteps(terrain) {
  if (!Array.isArray(terrain) || !terrain.length) return landMaskFor(terrain);
  if (_cache.terrain === terrain && _cache.mask) return _cache.mask;
  const it = buildLandMaskSteps(terrain);
  let r = it.next();
  while (!r.done) { yield r.value; r = it.next(); }
  _cache = { terrain, mask: r.value };
  return r.value;
}
