/**
 * refineRegion.js —— 区域高度场局部细化（纯函数，无 DOM / 无 three）
 *
 * 口径（2026-12-23 暮雨拍板“区域地形 = 裁切行星 + 独立叠加”）：
 *   ① 重采样**复用司天唯一实现** `utils/heightmapResample.js:resampleHeightmap`
 *      （双三次 h / 最近邻 biome，不另写第二份插值）；
 *   ② 细节叠加移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain) 的
 *      域扭曲 + ridged fBm 形态（MIT License, Copyright (c) 2026 BugMaker；
 *      上游出处：vendor/lowpoly-terrain/Scripts/World/NaturalWorld.gd）；
 *   ③ 只在陆地叠加细节、不越过海平面 → 海岸线与行星位置对齐不被破坏；
 *   ④ 输出是区域独立结果，**不写回行星 heightmap、不写盘**。
 */

import { resampleHeightmap } from '../heightmapResample.js';
import { BIOME_KEYS } from '../heightMath.js';

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

function hash2(ix, iy, seed) {
  let x = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x = x ^ (x >>> 16);
  return (x >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

/** 域扭曲 + ridged fBm（Terrace Lab NaturalWorld.elevation 的局部细节版，输出 [-1,1]） */
function ridgeDetail(wx, wy, seed, freq) {
  const warpX = (valueNoise(wx * freq * 0.42 + 17.3, wy * freq * 0.42 - 9.1, seed + 1) - 0.5) * 1.6;
  const warpY = (valueNoise(wx * freq * 0.42 - 24.7, wy * freq * 0.42 + 5.9, seed + 2) - 0.5) * 1.6;
  const qx = wx + warpX, qy = wy + warpY;
  let sum = 0, amp = 0.55, norm = 0;
  for (let o = 0; o < 3; o++) {
    const n = valueNoise(qx * freq * (1 << o), qy * freq * (1 << o), seed + 10 + o);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    norm += amp;
    amp *= 0.5;
  }
  return (sum / norm) * 2 - 1;
}

/**
 * 把 sampleHeightmapRegion 的 region 包装成司天 heightmap 形状，调唯一重采样口。
 * @param {object} region
 * @param {{factor?:number, detail?:number, seed?:number, maxCells?:number}} [opts]
 *   factor 重采样倍数 1..4（默认 3）；detail 山脊细节幅度（默认 3.5 高度点，0 = 纯插值）
 * @returns {{region:object, ok:boolean, factor:number, reason?:string}}
 */
export function refineRegion(region, opts = {}) {
  if (!region || !region.h) return { region, ok: false, factor: 1, reason: 'no-region' };
  const f = Math.max(1, Math.min(4, Math.round(num(opts.factor, 3))));
  const detail = Math.max(0, Math.min(12, num(opts.detail, 3.5)));
  const seed = Math.floor(num(opts.seed, 1743)) || 1743;
  if (f === 1) return { region, ok: true, factor: 1, refined: false };

  const { cols, rows, spacing, originX, originY, h, biome, seaLevel } = region;
  const points = new Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      points[r * cols + c] = [originX + c * spacing, originY + r * spacing];
    }
  }
  const hm = {
    h: Array.from(h),
    biome: biome ? Array.from(biome, (v) => (Number.isFinite(v) && v >= 0 ? v : 0)) : undefined,
    grid: { points, spacing, cellsX: cols, cellsY: rows, count: cols * rows },
  };
  const res = resampleHeightmap(hm, f, { maxCells: num(opts.maxCells, 200000) });
  if (!res.ok) return { region, ok: false, factor: f, reason: res.reason };

  const out = res.heightmap;
  const g = out.grid;
  const outH = Float32Array.from(out.h);
  const n = outH.length;
  const outB = new Int16Array(n);
  const srcB = out.biome;
  for (let i = 0; i < n; i++) {
    const v = srcB ? srcB[i] : -1;
    outB[i] = Number.isInteger(v) && v >= 0 && v < BIOME_KEYS.length ? v : -1;
  }
  // 只在陆地叠加山脊细节：海平面以下原样保留，且陆地结果不低于 seaLevel+0.2
  if (detail > 0) {
    const freq = 1 / Math.max(12, spacing * 2.4);
    for (let r = 0; r < g.cellsY; r++) {
      for (let c = 0; c < g.cellsX; c++) {
        const i = r * g.cellsX + c;
        const h0 = outH[i];
        if (h0 <= seaLevel + 0.5) continue;
        const wx = g.points[i][0], wy = g.points[i][1];
        const coastFade = Math.min(1, (h0 - seaLevel) / 12);
        const delta = ridgeDetail(wx, wy, seed, freq) * detail * coastFade;
        outH[i] = Math.max(seaLevel + 0.2, h0 + delta);
      }
    }
  }
  return {
    region: {
      cols: g.cellsX, rows: g.cellsY, spacing: g.spacing,
      originX: g.points[0][0], originY: g.points[0][1],
      h: outH, biome: outB, seaLevel,
    },
    ok: true, factor: f, refined: true,
  };
}
