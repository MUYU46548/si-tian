/**
 * terrainGrid.js —— 从司天行星 heightmap 裁出 3D 地表网格（纯函数，无 DOM / 无 three）
 *
 * 移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain) 的「地形网格 + 顶点色」思路：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/World/RandomLandscapeGround.gd
 *   （上游是 Godot GDScript；此处按司天自有数据形状重写为纯 JS）
 *
 * 输入只吃司天自造的 heightmap 形状：
 *   { h: number[count], biome: number[count], grid: { points, spacing, cellsX, cellsY, count } }
 * 输出为 three 可直接消费的 typed arrays，不引入 second color table：
 *   颜色只从 utils/biomeColors.js + utils/heightMath.js 的 BIOME_KEYS 取。
 */

import { BIOME_COLORS } from '../biomeColors.js';
import { BIOME_KEYS, biomeKeyFromIndex, SEA_LEVEL } from '../heightMath.js';

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

function hexToRgb(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return [0.65, 0.75, 0.6];
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ];
}

/** 群系编码 → 顶面色（唯一色表 = biomeColors.js） */
export function biomeRgb(biomeCode) {
  const key = Number.isInteger(biomeCode) && biomeCode >= 0 && biomeCode < BIOME_KEYS.length
    ? biomeKeyFromIndex(biomeCode) : 'land';
  return hexToRgb(BIOME_COLORS[key] || BIOME_COLORS.land);
}

/**
 * 以世界坐标 center 为中心，从行星 heightmap 取 cols×rows 个连续格点。
 * 行优先下标 = row*cols + col；世界坐标 x = originX + col*spacing, z = originY + row*spacing。
 * @param {object} heightmap 司天 heightmap
 * @param {{x:number,y:number}} center 区域节点世界坐标（司天 y 即 3D 的 z）
 * @param {{cols?:number, rows?:number}} [opts]
 * @returns {{cols:number, rows:number, spacing:number, originX:number, originY:number,
 *             h:Float32Array, biome:Int16Array, seaLevel:number}|null}
 */
export function sampleHeightmapRegion(heightmap, center, opts = {}) {
  const g = heightmap && heightmap.grid;
  const h = heightmap && Array.isArray(heightmap.h) ? heightmap.h : null;
  const biome = heightmap && Array.isArray(heightmap.biome) ? heightmap.biome : null;
  const points = g && Array.isArray(g.points) ? g.points : null;
  if (!h || !points || !g) return null;
  const spacing = num(g.spacing, 0);
  const cellsX = Math.max(0, Math.floor(num(g.cellsX, 0)));
  const cellsY = Math.max(0, Math.floor(num(g.cellsY, 0)));
  if (spacing <= 0 || cellsX < 2 || cellsY < 2 || points.length < cellsX * cellsY) return null;

  const originX = num(points[0] && points[0][0], 0);
  const originY = num(points[0] && points[0][1], 0);
  const cx = num(center && center.x, originX);
  const cy = num(center && center.y, originY);
  const cols = Math.max(2, Math.min(cellsX, Math.floor(num(opts.cols, 32))));
  const rows = Math.max(2, Math.min(cellsY, Math.floor(num(opts.rows, 32))));
  const centerCol = Math.max(0, Math.min(cellsX - 1, Math.round((cx - originX) / spacing)));
  const centerRow = Math.max(0, Math.min(cellsY - 1, Math.round((cy - originY) / spacing)));
  const col0 = Math.max(0, Math.min(cellsX - cols, centerCol - Math.floor(cols / 2)));
  const row0 = Math.max(0, Math.min(cellsY - rows, centerRow - Math.floor(rows / 2)));

  const outH = new Float32Array(cols * rows);
  const outB = new Int16Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const src = (row0 + r) * cellsX + (col0 + c);
      const idx = r * cols + c;
      outH[idx] = num(h[src], SEA_LEVEL);
      outB[idx] = biome && Number.isFinite(biome[src]) ? Math.round(biome[src]) : -1;
    }
  }
  return {
    cols, rows, spacing,
    originX: originX + col0 * spacing,
    originY: originY + row0 * spacing,
    h: outH, biome: outB, seaLevel: SEA_LEVEL,
  };
}

/**
 * region → 三角网格（positions / colors / normals / indices），纯函数、不碰 three。
 * 3D 坐标映射：司天 (x, y, h) → three (x, (h - seaLevel) * elevationScale, y)。
 * @param {object} region sampleHeightmapRegion 的结果
 * @param {{elevationScale?:number, shade?:boolean}} [opts] shade=true 时按坡向乘明暗
 */
export function buildTerrainGeometry(region, opts = {}) {
  if (!region || !region.h) return null;
  const { cols, rows, spacing, originX, originY, h, biome, seaLevel } = region;
  const scale = Math.max(0.05, num(opts.elevationScale, 1.0));
  const n = cols * rows;
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = originX + c * spacing;
      const z = originY + r * spacing;
      const y = (num(h[i], seaLevel) - seaLevel) * scale;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      const rgb = biomeRgb(biome ? biome[i] : -1);
      colors[i * 3] = rgb[0];
      colors[i * 3 + 1] = rgb[1];
      colors[i * 3 + 2] = rgb[2];
    }
  }

  // 索引：每格两个三角形（逆时针，法线朝 +Y）
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let k = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      indices[k++] = a; indices[k++] = d; indices[k++] = b;
      indices[k++] = b; indices[k++] = d; indices[k++] = e;
    }
  }

  // 中心差分法线（Terrace Lab 的低多边形地形用平滑法线，保证起伏明暗可读）
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const l = r * cols + Math.max(0, c - 1);
      const rt = r * cols + Math.min(cols - 1, c + 1);
      const u = Math.max(0, r - 1) * cols + c;
      const d = Math.min(rows - 1, r + 1) * cols + c;
      const dx = (positions[rt * 3 + 1] - positions[l * 3 + 1]) / (2 * spacing);
      const dz = (positions[d * 3 + 1] - positions[u * 3 + 1]) / (2 * spacing);
      const nx = -dx, ny = 1, nz = -dz;
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    }
  }

  // 坡向明暗（opts.shade）：抄 2D 晕渲的光向（左上，-0.66/-0.75）把法线点乘结果乘进顶点色，
  // 让山脊与谷地从同一片群系底色里立出来（默认关，纯函数单测按原色断言）
  if (opts.shade) {
    const L = { x: -0.48, y: 0.72, z: -0.5 };
    const ll = Math.hypot(L.x, L.y, L.z) || 1;
    L.x /= ll; L.y /= ll; L.z /= ll;
    for (let i = 0; i < n; i++) {
      const ndl = normals[i * 3] * L.x + normals[i * 3 + 1] * L.y + normals[i * 3 + 2] * L.z;
      const s = Math.max(0.62, Math.min(1.22, 0.82 + 0.42 * ndl));
      colors[i * 3] = Math.min(1, colors[i * 3] * s);
      colors[i * 3 + 1] = Math.min(1, colors[i * 3 + 1] * s);
      colors[i * 3 + 2] = Math.min(1, colors[i * 3 + 2] * s);
    }
  }

  return { positions, colors, normals, indices, cols, rows };
}

/** 双线性插值取 region 任意世界坐标的高度（用于把树/标记贴地） */
export function heightAtRegion(region, wx, wy) {
  if (!region || !region.h) return 0;
  const fx = (wx - region.originX) / region.spacing;
  const fy = (wy - region.originY) / region.spacing;
  const c0 = Math.max(0, Math.min(region.cols - 1, Math.floor(fx)));
  const r0 = Math.max(0, Math.min(region.rows - 1, Math.floor(fy)));
  const c1 = Math.min(region.cols - 1, c0 + 1);
  const r1 = Math.min(region.rows - 1, r0 + 1);
  const tx = Math.max(0, Math.min(1, fx - c0));
  const ty = Math.max(0, Math.min(1, fy - r0));
  const a = region.h[r0 * region.cols + c0];
  const b = region.h[r0 * region.cols + c1];
  const c = region.h[r1 * region.cols + c0];
  const d = region.h[r1 * region.cols + c1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** 双线性插值取群系编码（取最近格） */
export function biomeAtRegion(region, wx, wy) {
  if (!region || !region.biome) return -1;
  const c = Math.max(0, Math.min(region.cols - 1, Math.round((wx - region.originX) / region.spacing)));
  const r = Math.max(0, Math.min(region.rows - 1, Math.round((wy - region.originY) / region.spacing)));
  return region.biome[r * region.cols + c];
}
