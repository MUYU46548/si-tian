// scenario/strokeBaseFrame.js — 基帧的数据键与构建/贴图编排（2026-11-29）
//
// 基帧 = “草稿之下的静态层”（底图 / 栅格 / 海岸 / 等深线 / 群系 / 省填 / 省界 / 河 / 城镇点），
// 画一次进离屏画布，后续帧只贴图。之前只在手势期用；现在**稳态也复用**：
// 海岸那条 8.5ms 的矢量描边只在“相机或数据变了”时付一次，稳态帧只剩一张 drawImage。
//
// 为什么需要数据键：基帧只按相机比对是不安全的 —— 同机位下改归属/地形/日期/图层开关，
// 基帧会变成旧图（海岸/省色块不动，看着像没保存）。键 = 所有会影响基帧内容的引用/值。

export function sameStrokeBaseKey(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// 2026-12-26（8000 省规模）：基帧把静态层离屏重画一遍，再首贴回主画布 —— 在这张规模上
// 实测要 15~25s；而几何缓存暖机后的全量帧只要 ~150ms。大图稳态直接全画更便宜，
// 不付这笔基帧首付。超过 7000 个 terrain 条目（含海区）就不启用基帧缓存；5000 省档保持原路。
export const STROKE_BASE_MAX_TERRAIN = 7000;
export function strokeBaseTooLarge(terrain) {
  return Array.isArray(terrain) && terrain.length > STROKE_BASE_MAX_TERRAIN;
}

export function strokeBaseKeyOf(s) {
  const d = s.date || {};
  return [
    s.baseMapKey, s.baseMap, s.baseMap && s.baseMap.rivers, s.baseMap && s.baseMap.routes,
    s.terrain, s.scenario, s.eraIndex,
    `${d.y || ''}-${d.m || ''}-${d.d || ''}`,
    s.rasterLayer, s.relief ? 1 : 0, s.biomes ? 1 : 0, s.borders ? 1 : 0,
    s.riverBase ? 1 : 0, s.riverAuto ? 1 : 0, s.burgs ? 1 : 0,
    s.selectedBurg || '', s.selectedProvince || '',
    // 2026-11-30（全量回归）：基帧里还画了 EU4 斜线/道路/河名/自动河/平滑河，这些开关与数据
    // 以前没进键 → 关图层/点“自动河流”后画布 0 变化（test_44/103/156）。
    s.diffMode || '', s.colorMode || '', s.showRoutes ? 1 : 0, s.showPlaceNames ? 1 : 0,
    s.autoRivers, s.riverSmooth ? 1 : 0, s.riverSmoothRadius, s.riverSmoothPasses,
    s.selectedPolity || '',
  ];
}

/**
 * 静态层键（2026-12-23，问卷 sitian-perf-staticbase S1=A）：不进底图编辑就永远不变的层 ——
 * 底图（背景/栅格/海岸/等深线/群系）、省界、河流、城镇点。
 * 与 `strokeBaseKeyOf` 的差别 = **去掉** `scenario` / `eraIndex` / `date` / `diffMode` /
 * `colorMode` / `selectedPolity`：它们只影响省填色与国界（动态层），不该让底图/省界作废。
 * 静态层键仍含底图引用、地形、栅格档、图层开关、自动河/平滑河参数、选中城镇（城镇点高亮在层里）。
 */
export function strokeStaticKeyOf(s) {
  return [
    s.baseMapKey, s.baseMap, s.baseMap && s.baseMap.rivers, s.baseMap && s.baseMap.routes,
    s.terrain, s.rasterLayer, s.relief ? 1 : 0, s.biomes ? 1 : 0, s.borders ? 1 : 0,
    s.riverBase ? 1 : 0, s.riverAuto ? 1 : 0, s.burgs ? 1 : 0,
    s.selectedBurg || '', s.showRoutes ? 1 : 0, s.showPlaceNames ? 1 : 0,
    s.autoRivers, s.riverSmooth ? 1 : 0, s.riverSmoothRadius, s.riverSmoothPasses,
  ];
}

/**
 * 有基帧且键/相机一致 → 贴图；否则按需重建再贴。返回 true = 这一帧的静态层已画好。
 * `o.build(key)` 负责把键一起存进基帧记录。
 *
 * 2026-12-11（P0 拖动性能）：相机在动时**不建基帧**。旧实现相机一动就先 `build()`
 * 再 `blit()` —— 离屏画完立刻贴回来，实测这一步在 1080×526 上要 140~450ms
 * （刚画过的 canvas 当 drawImage 源会强制同步），比直接画主画布（~15~26ms）还贵一个数量级。
 *   · `noBuild: true` —— 只贴已有的帧，没有就返回 false（调用方直接画主画布）；
 *   · `buildOnly: true` —— 只补基帧、不贴（这一帧已经直接画好了）。
 */
export function ensureStrokeBaseFrame(o) {
  if (strokeBaseTooLarge(o.terrain)) return false;
  const key = strokeBaseKeyOf(o);
  const b = o.base;
  if (b && sameStrokeBaseKey(b.key, key)) {
    // 键一致就交给 `blit`：平移由它按相机位移贴图，缩放/尺寸不符由它弃帧。
    return o.buildOnly ? false : o.blit();
  }
  if (b) o.end();
  if (o.noBuild) return false;
  o.build(key);
  // 2026-12-17（拖动/缩放卡顿）：刚用 Canvas 2D 画出的离屏基帧立刻 `drawImage` 到自己
  //   会强制同步栅格化（本机 1080×526 实测 140~450ms，见文件头）。这里只建不贴，本帧
  //   让调用方按全量帧画（~15ms），下一帧起再贴已稳定的基帧（~1ms）。buildOnly 同样不贴。
  return false;
}
