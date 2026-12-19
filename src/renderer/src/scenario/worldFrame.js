// scenario/worldFrame.js — 正式地图图幅边界 + 相机 clamp（2026-12-19，问卷 M1=A / P1=A）
//
// 用户 2026-12-19：“地图好像从来没有一个可见的正式的边界……南北极总不能无限制顶上去吧？”
// 现状（只读）：background.js 全屏铺海色 #24455f、没有世界图幅框；move.js 平移无 clamp，
// 可以把地图推到视口外只剩平涂海；fitToView 只按 terrainBBox（陆地包围盒）取景。
//
// 这里把“这张地图的正式范围”定成**一个矩形**（heightmap 格点阵的整幅范围；没有高度图就回落
// 地形外框），四边就是正式边界，上下边 = 南北极线（P1=A 本轮不改投影，仍用平面图幅）。
// 纯函数，不碰 Vue/Canvas/store；画框在 background.js，相机 clamp 在 move.js / helpers.js。
//
// 边界值只在这里写一次：背景层、平移、滚轮缩放、适屏必须用同一份（两份实现会漂移）。

/** 图幅外（画布上不属于这张地图的地方）的“桌面”底色：比海面深一档，图框才一眼可见 */
export const OUTSIDE_MAP_CSS = '#141f29';
/** 正式图框线（四边） */
export const FRAME_STROKE = 'rgba(226, 236, 244, 0.62)';
/** 上下边 = 南北极线（亮一档，与左右边区分） */
export const POLE_STROKE = 'rgba(150, 205, 245, 0.9)';

/**
 * 地图的正式世界矩形。
 *
 * 有 heightmap 格点阵 → 用格点阵的范围（按 spacing 向外取整，图幅边落在格边而不是格心上）；
 * 没有 heightmap → 回落所有省份环（含 extraRings）的包围盒。
 *
 * @param {object|null} baseMap
 * @returns {{minX:number,minY:number,maxX:number,maxY:number}|null}
 */
export function mapWorldRect(baseMap) {
  if (!baseMap) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const feed = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  const hm = baseMap.heightmap;
  const grid = hm && hm.grid;
  if (grid && Array.isArray(grid.points) && grid.points.length) {
    for (let i = 0; i < grid.points.length; i++) {
      const p = grid.points[i];
      const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
      feed(x, y);
    }
    if (Number.isFinite(minX)) {
      const sp = Number(grid.spacing);
      if (sp > 0) {
        return {
          minX: Math.floor(minX / sp) * sp,
          minY: Math.floor(minY / sp) * sp,
          maxX: Math.ceil(maxX / sp) * sp,
          maxY: Math.ceil(maxY / sp) * sp,
        };
      }
      return { minX, minY, maxX, maxY };
    }
  }
  const terrain = baseMap.terrain;
  if (Array.isArray(terrain)) {
    for (const prov of terrain) {
      if (!prov) continue;
      const rings = [];
      if (Array.isArray(prov.points)) rings.push(prov.points);
      if (Array.isArray(prov.extraRings)) {
        for (const r of prov.extraRings) rings.push(r && r.points ? r.points : r);
      }
      if (Array.isArray(prov.rings)) {
        for (const r of prov.rings) rings.push(r && r.points ? r.points : r);
      }
      for (const pts of rings) {
        if (!Array.isArray(pts)) continue;
        for (let k = 0; k < pts.length; k++) {
          const p = pts[k];
          const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
          const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
          feed(x, y);
        }
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * 相机 clamp：地图不能被拖出视口，也不能把视口拖出图幅。
 *
 *  · 图幅在屏幕上的像素尺寸 ≤ 视口：地图**整块保持在视口内**（可在留白里小幅平移，不能拖走）；
 *  · 图幅 > 视口：视口**整块保持在图幅内**（边缘到边、看不到图外海面）。
 *
 * @param {number} camX
 * @param {number} camY
 * @param {number} scale 世界单位 → 屏幕像素
 * @param {number} viewW 视口宽（CSS px）
 * @param {number} viewH 视口高（CSS px）
 * @param {{minX:number,minY:number,maxX:number,maxY:number}} rect
 * @returns {{x:number,y:number}}
 */
export function clampCameraRect(camX, camY, scale, viewW, viewH, rect) {
  if (!rect || !(scale > 0) || !(viewW > 0 && viewH > 0)) return { x: camX, y: camY };
  const axis = (cam, a, b, view) => {
    const mapPx = (b - a) * scale;
    if (mapPx <= view) {
      // 地图整块留在视口里：左边缘 ≥0、右边缘 ≤view
      const lo = -a * scale;
      const hi = view - b * scale;
      return Math.min(hi, Math.max(lo, cam));
    }
    // 视口整块留在地图里：左边缘在地图内、右边缘在地图内
    const lo = view - b * scale;
    const hi = -a * scale;
    return Math.min(hi, Math.max(lo, cam));
  };
  return {
    x: axis(camX, rect.minX, rect.maxX, viewW),
    y: axis(camY, rect.minY, rect.maxY, viewH),
  };
}
