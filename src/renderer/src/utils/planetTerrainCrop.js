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
// ── 空间索引（2026-12-25 性能修复）──────────────────────────────────────────
// 旧版每帧扫描全部 grid.points（512×512 = 26 万点 / 1024×1024 = 100 万点），
// 平移缩放时哪怕视口只覆盖几百格也要全表扫一遍 → 帧时间被 O(N) 拖垮。
// 规律网格（司天 heightmap 全部是 cellsX×cellsY 行优先）用 O(1) 坐标反算行列；
// 非规律点集退回一次性空间哈希，仍把每帧开销压到 O(可见格)。
// 索引按 heightmap 弱引用缓存，grid / biome 换引用即自动重建（无失效风险）。

const _indexCache = new WeakMap();

/** 建一次空间索引；规律网格零桶分配 */
export function buildTerrainCellIndex(heightmap) {
  const g = (heightmap && heightmap.grid) || {};
  const points = Array.isArray(g.points) ? g.points : [];
  const biome = (heightmap && Array.isArray(heightmap.biome)) ? heightmap.biome : null;
  const spacing = num(g.spacing, 0);
  const cols = g.cellsX | 0, rows = g.cellsY | 0;
  let regular = false, originX = 0, originY = 0;
  if (spacing > 0 && cols > 0 && rows > 0 && cols * rows === points.length
      && points[0] && points[1] && points[cols]) {
    originX = points[0][0]; originY = points[0][1];
    const dx = points[1][0] - originX, dy = points[1][1] - originY;
    const rowDx = points[cols][0] - originX, rowDy = points[cols][1] - originY;
    regular = Math.abs(dx - spacing) < 1e-6 && Math.abs(dy) < 1e-6
      && Math.abs(rowDx) < 1e-6 && Math.abs(rowDy - spacing) < 1e-6;
  }
  if (regular) {
    return { kind: 'regular', grid: g, biome, spacing, cols, rows, originX, originY, count: points.length };
  }
  const cell = spacing > 0 ? spacing : 1;
  const hash = new Map();
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell);
    let a = hash.get(k);
    if (!a) hash.set(k, a = []);
    a.push(i);
  }
  return { kind: 'hash', grid: g, biome, spacing, cell, hash, count: points.length };
}

function indexFor(heightmap) {
  const g = (heightmap && heightmap.grid) || {};
  const biome = (heightmap && Array.isArray(heightmap.biome)) ? heightmap.biome : null;
  let idx = typeof WeakMap === 'function' ? _indexCache.get(heightmap) : null;
  if (!idx || idx.grid !== g || idx.biome !== biome || idx.spacing !== num(g.spacing, 0)) {
    idx = buildTerrainCellIndex(heightmap);
    if (typeof WeakMap === 'function' && heightmap && typeof heightmap === 'object') _indexCache.set(heightmap, idx);
  }
  return idx;
}

/** 用已有索引裁切（与 cropPlanetTerrain 输出完全同构；调用方高频复用索引时直接传） */
export function cropPlanetTerrainIndexed(index, bounds, opts = {}) {
  const empty = { cells: [], total: index ? index.count : 0, visible: 0, spacing: index ? index.spacing : 0 };
  if (!index || !bounds) return empty;
  const spacing = index.spacing;
  if (spacing <= 0 || !index.count) return empty;
  const fallback = typeof opts.fallback === 'string' ? opts.fallback : '#A3C4BC';
  const pad = Math.max(0, num(opts.padding, 0));
  const minX = num(bounds.minX, 0) - pad;
  const minY = num(bounds.minY, 0) - pad;
  const maxX = num(bounds.maxX, 0) + pad;
  const maxY = num(bounds.maxY, 0) + pad;
  const half = spacing / 2;
  const points = index.grid.points;
  const biome = index.biome;
  const cells = [];
  const emit = (i) => {
    const p = points[i];
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
    if (p[0] < minX || p[0] > maxX || p[1] < minY || p[1] > maxY) return;
    cells.push({
      x: p[0] - half,
      y: p[1] - half,
      size: spacing,
      color: biome ? cropCellColor(biome[i], fallback) : fallback,
    });
  };
  if (index.kind === 'regular') {
    const eps = 1e-6;
    const c0 = Math.max(0, Math.ceil((minX - index.originX) / spacing - eps));
    const c1 = Math.min(index.cols - 1, Math.floor((maxX - index.originX) / spacing + eps));
    const r0 = Math.max(0, Math.ceil((minY - index.originY) / spacing - eps));
    const r1 = Math.min(index.rows - 1, Math.floor((maxY - index.originY) / spacing + eps));
    for (let r = r0; r <= r1; r++) {
      const base = r * index.cols;
      for (let c = c0; c <= c1; c++) emit(base + c);
    }
  } else {
    const cell = index.cell;
    const gx0 = Math.floor(minX / cell), gx1 = Math.floor(maxX / cell);
    const gy0 = Math.floor(minY / cell), gy1 = Math.floor(maxY / cell);
    const hits = [];
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const a = index.hash.get(gx + ',' + gy);
        if (a) for (const i of a) hits.push(i);
      }
    }
    hits.sort((a, b) => a - b); // 与全表扫描同序，输出逐字段一致
    for (const i of hits) emit(i);
  }
  return { cells, total: index.count, visible: cells.length, spacing };
}

export function cropPlanetTerrain(heightmap, bounds, opts = {}) {
  const g = (heightmap && heightmap.grid) || {};
  const points = Array.isArray(g.points) ? g.points : [];
  const biome = (heightmap && Array.isArray(heightmap.biome)) ? heightmap.biome : null;
  const spacing = num(g.spacing, 0);
  const fallback = typeof opts.fallback === 'string' ? opts.fallback : '#A3C4BC';
  const pad = Math.max(0, num(opts.padding, 0));
  const empty = { cells: [], total: 0, visible: 0, spacing };
  if (!points.length || spacing <= 0 || !bounds) return empty;

  if (!opts.noIndex) return cropPlanetTerrainIndexed(opts.index || indexFor(heightmap), bounds, opts);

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
