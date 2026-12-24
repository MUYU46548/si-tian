/**
 * terrainBrush.js —— 区域地形笔刷（抬升 / 降低 / 平滑 / 压平 + 笔画历史，纯函数、无 three）
 *
 * 逐函数移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain)：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/World/LandscapeMapEditor.gd
 *   （上游 paint / end_stroke / undo / redo；此处为纯函数版，就地改 Float32Array 高度数组）
 *
 * 口径：笔刷只改当前区域的高度数组（会话内），不写回行星、不写盘；历史上限 64 步（同上游）。
 * 工具：raise 抬升 / lower 降低 / smooth 3×3 邻域平滑 / flatten 压平到落笔点高度。
 */

export const BRUSH_TOOLS = Object.freeze(['raise', 'lower', 'smooth', 'flatten']);
export const HISTORY_LIMIT = 64;

const smoothstep = (e0, e1, x) => {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function heightAt(region, wx, wz) {
  const fx = (wx - region.originX) / region.spacing;
  const fy = (wz - region.originY) / region.spacing;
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

/** 起笔：返回一次笔画的状态（压平目标 = 落笔处高度） */
export function beginStroke(region, wx, wz) {
  return {
    before: new Map(),
    flatten: heightAt(region, wx, wz),
    changed: 0,
    changedSet: new Set(),
  };
}

/**
 * 一笔中的一个采样。就地改 heights（Float32Array，与 region 网格同形状）。
 * @param {Float32Array} heights 当前高度（直接改）
 * @param {object} region {cols,rows,spacing,originX,originY,seaLevel}
 * @param {object} stroke beginStroke 的返回值
 * @param {{wx:number,wz:number,tool:string,radius:number,strength:number,delta:number,
 *          minH?:number,maxH?:number}} opts
 * @returns {boolean} 是否有格发生变化
 */
export function paintStroke(heights, region, stroke, opts) {
  const tool = opts.tool;
  if (!stroke || !BRUSH_TOOLS.includes(tool)) return false;
  const radius = Number(opts.radius);
  const strength = Number(opts.strength);
  const delta = Number(opts.delta);
  if (!(radius > 0) || !(strength > 0) || !(delta > 0)) return false;
  if (!Number.isFinite(opts.wx) || !Number.isFinite(opts.wz)) return false;
  const { cols, rows, spacing, originX, originY } = region;
  const sea = Number.isFinite(region.seaLevel) ? region.seaLevel : 20;
  const minH = Number.isFinite(opts.minH) ? opts.minH : sea - 20;
  const maxH = Number.isFinite(opts.maxH) ? opts.maxH : sea + 120;
  const cx = (opts.wx - originX) / spacing;
  const cz = (opts.wz - originY) / spacing;
  const rc = radius / spacing;
  const left = Math.max(0, Math.ceil(cx - rc));
  const right = Math.min(cols - 1, Math.floor(cx + rc));
  const top = Math.max(0, Math.ceil(cz - rc));
  const bottom = Math.min(rows - 1, Math.floor(cz + rc));
  if (left > right || top > bottom) return false;

  const amount = strength * delta;
  // 平滑需要动手前的 3×3 快照（只拷带 1 格 halo 的局部窗口，抄上游做法）
  let source = null;
  const w = right - left + 3;
  if (tool === 'smooth') {
    source = new Float32Array(w * (bottom - top + 3));
    for (let z = top - 1; z <= bottom + 1; z++) {
      for (let x = left - 1; x <= right + 1; x++) {
        const xc = Math.max(0, Math.min(cols - 1, x));
        const zc = Math.max(0, Math.min(rows - 1, z));
        source[(z - top + 1) * w + (x - left + 1)] = heights[zc * cols + xc];
      }
    }
  }

  let any = false;
  for (let z = top; z <= bottom; z++) {
    for (let x = left; x <= right; x++) {
      const dist = Math.hypot(x - cx, z - cz) * spacing;
      if (dist >= radius) continue;
      const weight = 1 - smoothstep(0, radius, dist);
      const k = z * cols + x;
      const previous = heights[k];
      let value = previous;
      if (tool === 'raise') value += amount * weight;
      else if (tool === 'lower') value -= amount * weight;
      else {
        if (tool === 'smooth') {
          let sum = 0;
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              sum += source[(z - top + 1 + dz) * w + (x - left + 1 + dx)];
            }
          }
          value += (sum / 9 - value) * (1 - Math.exp(-amount * weight));
        } else {
          value += (stroke.flatten - value) * (1 - Math.exp(-amount * weight));
        }
      }
      value = Math.max(minH, Math.min(maxH, value));
      // 浮点写入精度（与上游同一处理：按 Float32 存储精度比较，防幽灵改动）
      value = Math.fround(value);
      if (value === Math.fround(previous)) continue;
      if (!stroke.before.has(k)) stroke.before.set(k, Math.fround(previous));
      heights[k] = value;
      stroke.changedSet.add(k);
      any = true;
    }
  }
  stroke.changed = stroke.changedSet.size;
  return any;
}

/**
 * 收笔：把本次笔画和原始值做 diff，返回 {before, after}（各为 Map<index, value>），无变化返回 null。
 */
export function endStroke(heights, stroke) {
  if (!stroke) return null;
  const before = new Map();
  const after = new Map();
  for (const [k, v] of stroke.before) {
    const now = heights[k];
    if (now !== v) {
      before.set(k, v);
      after.set(k, now);
    }
  }
  stroke.before.clear();
  stroke.changedSet.clear();
  stroke.changed = 0;
  if (!before.size) return null;
  return { before, after };
}

/** 把一段补丁写回 heights（undo 用 before，redo 用 after） */
export function applyPatch(heights, patch) {
  if (!patch) return;
  for (const [k, v] of patch) {
    if (k >= 0 && k < heights.length) heights[k] = v;
  }
}

/** 历史压栈（截断 redo 分支、上限 64、游标指向最新） */
export function pushHistory(hist, entry) {
  hist.entries.length = hist.cursor;
  hist.entries.push(entry);
  if (hist.entries.length > HISTORY_LIMIT) hist.entries.shift();
  hist.cursor = hist.entries.length;
  return hist.cursor;
}

export function canUndo(hist) { return hist && hist.cursor > 0; }
export function canRedo(hist) { return hist && hist.cursor < hist.entries.length; }

export function undo(hist, heights) {
  if (!canUndo(hist)) return false;
  hist.cursor -= 1;
  applyPatch(heights, hist.entries[hist.cursor].before);
  return true;
}

export function redo(hist, heights) {
  if (!canRedo(hist)) return false;
  applyPatch(heights, hist.entries[hist.cursor].after);
  hist.cursor += 1;
  return true;
}

export function resetHistory(hist) {
  hist.entries = [];
  hist.cursor = 0;
  return hist;
}
