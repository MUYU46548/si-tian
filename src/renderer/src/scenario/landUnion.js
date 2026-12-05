// scenario/landUnion.js — **陆地并集**路径（省份渲染环的并集，世界坐标）
//
// 2026-12-05（用户：截图里的问题）。两处都要它，所以抽成一份：
//   · `layers/background.js`：世界坐标网格只画在陆地上、浮雕裁到陆地边缘 ——
//     否则网格铺到海面（像工程图纸），浮雕的 landFeatures 边缘又比省填色宽出一圈（土黄"沙滩"）。
//   · `layers/provinces.js`：同色缝描边（1.6px，居中）在海岸会往海里溢出半条线，
//     在深色海面上就是一整圈发亮的边。裁到并集里只剩陆侧那半条。
//
// 口径：只用**画布/导出实际描的**那批路径（`view.provincePathFor` → `ringPointsForRender`），
// 与填色/省界/国界同一份几何 —— 不再另算一套海岸。
//
// 缓存按 `terrain` 数组引用 + `altStraight`（本仓几何写口一律换数组）。
// 没有 Path2D / `addPath` / `rawProvOf` 的环境（部分单测 stub）返回 null → 调用方退回旧行为。

let _cache = { terrain: null, straight: false, path: null };

/**
 * @param {object} view 层视图（需要 `rawTerrain` / `rawProvOf` / `provincePathFor`）
 * @returns {Path2D|null} 陆地并集（世界坐标）；拿不到就 null
 */
export function landUnionFor(view) {
  const terrain = view && typeof view.rawTerrain === 'function' ? view.rawTerrain() : null;
  if (!Array.isArray(terrain) || !terrain.length) return null;
  if (typeof view.provincePathFor !== 'function' || typeof view.rawProvOf !== 'function') return null;
  const straight = !!view.altStraight;
  if (_cache.terrain === terrain && _cache.straight === straight) return _cache.path;
  if (typeof Path2D === 'undefined' || typeof Path2D.prototype.addPath !== 'function') {
    _cache = { terrain, straight, path: null };
    return null;
  }
  const path = new Path2D();
  let any = false;
  for (const prov of terrain) {
    const rp = view.rawProvOf(prov);
    if (!rp || rp.kind === 'sea') continue;
    const p = view.provincePathFor(rp, straight);
    if (!p) continue;
    path.addPath(p);
    any = true;
  }
  const out = any ? path : null;
  _cache = { terrain, straight, path: out };
  return out;
}
