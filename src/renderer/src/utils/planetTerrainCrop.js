/**
 * planetTerrainCrop.js —— 从行星 heightmap 裁切出区域视口内的地形单元
 *
 * ⚠️ 纯函数模块：无 DOM / 无 store。只做数据裁切 + 配色，不画、不写盘。
 *
 * 定位（2026-12-22 暮雨拍板：区域地形 = 裁切行星 + 独立叠加）：
 *   - 区域层默认从行星 `mapData[planetId].heightmap` 按**世界坐标视口**裁切出地形底子；
 *     网格点与节点 coordinate 同坐标系 → 位置天然对齐、不飘。
 *   - 城市底稿 / 区域细化作为独立来源叠加（见 cityDocToArea.js），不写回行星地形。
 *
 * 数据结构（查自真实项目 + heightMath.js，非臆测）：
 *   heightmap = {
 *     h: number[count], biome: number[count],   // 行优先，下标 = row*cellsX + col
 *     grid: { points:[[x,y],...], spacing, cellsX, cellsY, count }
 *   }
 *   biome 数字是**落盘编码**，下标→key 用 heightMath.biomeKeyFromIndex，key→色用 BIOME_COLORS。
 *   配色唯一实现在 biomeColors.js（项目红线：不许复制第二份色表）。
 *
 * 裁切策略：只取落在视口内的网格单元（按点坐标判断），输出世界坐标矩形 + 颜色。
 *   调用方（AreaMap）用 ctx.fillRect 画，与现有 zone/route 同一坐标系。
 *   不复制全图、不重采样——放大只显示更少的格子，不伪造更高精度（Dreamulator 原则）。
 */

import { BIOME_COLORS } from './biomeColors.js';
import { BIOME_KEYS, biomeKeyFromIndex } from './heightMath.js';

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

/** 单个地形单元：世界坐标矩形左下角 + 边长 + 颜色 */
export function cropCellColor(biomeCode, fallback = '#A3C4BC') {
  if (!Number.isFinite(biomeCode) || biomeCode < 0 || biomeCode >= BIOME_KEYS.length || biomeCode !== Math.floor(biomeCode)) return fallback;
  const key = biomeKeyFromIndex(biomeCode);
  return BIOME_COLORS[key] || fallback;
}

/**
 * 从 heightmap 按世界坐标视口裁切出可见单元。
 * @param {object} heightmap {h, biome, grid:{points,spacing,cellsX,cellsY,count}}
 * @param {{minX:number,minY:number,maxX:number,maxY:number}} bounds 世界坐标视口
 * @param {{fallback?:string, padding?:number}} [opts]
 * @returns {{cells:Array<{x:number,y:number,size:number,color:string}>, total:number, visible:number, spacing:number}}
 *   x/y = 单元左下角世界坐标；size = 网格间距；total = 全图单元数；visible = 视口内数
 */
export function cropPlanetTerrain(heightmap, bounds, opts = {}) {
  const g = (heightmap && heightmap.grid) || {};
  const points = Array.isArray(g.points) ? g.points : [];
  const biome = (heightmap && Array.isArray(heightmap.biome)) ? heightmap.biome : null;
  const spacing = num(g.spacing, 0);
  const fallback = typeof opts.fallback === 'string' ? opts.fallback : '#A3C4BC';
  const pad = Math.max(0, num(opts.padding, 0));
  const empty = { cells: [], total: 0, visible: 0, spacing };
  if (!points.length || spacing <= 0 || !bounds) return empty;

  const minX = num(bounds.minX, 0) - pad;
  const minY = num(bounds.minY, 0) - pad;
  const maxX = num(bounds.maxX, 0) + pad;
  const maxY = num(bounds.maxY, 0) + pad;
  const half = spacing / 2;
  const cells = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (p[0] < minX || p[0] > maxX || p[1] < minY || p[1] > maxY) continue;
    cells.push({
      x: p[0] - half,
      y: p[1] - half,
      size: spacing,
      color: biome ? cropCellColor(biome[i], fallback) : fallback,
    });
  }
  return { cells, total: points.length, visible: cells.length, spacing };
}
