/**
 * floraSites.js —— 从司天 heightmap 生成林地站点（纯函数，无 DOM / 无 three）
 *
 * 移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain) 的群系→树种、最小间距、
 * 簇大小与空间分块思想：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/Vegetation/RandomLandscapeFlora.gd
 *             vendor/lowpoly-terrain/Scripts/Vegetation/TreeForms.gd
 *   （上游为 Godot GDScript；此处重写为纯 JS，输入只吃司天自造 heightmap 形状）
 *
 * 输出只是站点数组（世界坐标 + 树种 + 尺寸 + 色），渲染由 3D 组件负责，
 * 这样同类算法可以在 2D 林地层复用而不绑定 three。
 */

import { BIOME_KEYS, biomeKeyFromIndex } from '../heightMath.js';
import { biomeAtRegion, heightAtRegion } from './terrainGrid.js';

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

/** 群系 → 树种权重表（抄 Terrace Lab SPECIES 的组织方式，键改为司天 BIOME_KEYS） */
export const BIOME_TREES = Object.freeze({
  ocean: null,
  beach: ['palm', 'palm', 'young'],
  hot_desert: ['cactus', 'cactus', 'dead'],
  cold_desert: ['dead', 'pine'],
  savanna: ['acacia', 'acacia', 'dead'],
  grassland: ['broadleaf', 'young', 'oak', 'oak'],
  tropical_seasonal: ['jungle', 'jungle', 'palm', 'broadleaf'],
  temperate_deciduous: ['oak', 'broadleaf', 'oak', 'birch', 'young'],
  tropical_rainforest: ['jungle', 'jungle', 'palm', 'broadleaf', 'elder'],
  temperate_rainforest: ['oak', 'broadleaf', 'birch', 'elder', 'young'],
  taiga: ['pine', 'pine', 'pine', 'birch', 'dead'],
  tundra: ['dead', 'pine'],
  glacier: null,
  wetland: ['willow', 'willow', 'dead', 'broadleaf', 'elder'],
  mediterranean: ['oak', 'olive', 'dead', 'broadleaf'],
  alpine: ['pine', 'dead', 'pine'],
  land: ['broadleaf', 'oak', 'pine'],
});

/** 群系 → 目标树密度（每格候选数；抄 Terrace Lab 的 coverage/patch 思想按司天群系分档） */
export const BIOME_DENSITY = Object.freeze({
  ocean: 0, glacier: 0, hot_desert: 0.12, cold_desert: 0.08, tundra: 0.1,
  beach: 0.25, savanna: 0.3, mediterranean: 0.55, grassland: 0.6,
  alpine: 0.45, tropical_seasonal: 0.8, temperate_deciduous: 0.9,
  temperate_rainforest: 1.0, tropical_rainforest: 1.0, taiga: 0.95,
  wetland: 0.7, land: 0.6,
});

/** 树种 → 树冠色（抄 Terrace Lab TreeForms.COLORS，MIT 署名见文件头） */
export const TREE_COLORS = Object.freeze({
  oak: '#819843', broadleaf: '#589052', pine: '#345e4b', birch: '#e4ba44',
  willow: '#9bb546', maple: '#dc4929', gold: '#ffa914', dead: '#867169',
  elder: '#70803a', young: '#c2cb54', palm: '#397532', cactus: '#6f8a4b',
  acacia: '#8ba257', jungle: '#2e7d3a', olive: '#8fa06a',
});

/** 树种 → 相对高度/冠幅（米级比例，司天世界单位按 region.spacing 缩放） */
export const TREE_SIZE = Object.freeze({
  oak: [9, 3.15], broadleaf: [7, 1.98], pine: [11, 2.3], birch: [9, 1.43],
  willow: [8, 2.84], maple: [7, 2.36], gold: [8, 1.91], dead: [6, 1.78],
  elder: [10, 4.25], young: [2.5, 0.6], palm: [6.5, 2.6], cactus: [5, 1.1],
  acacia: [7, 3.2], jungle: [12, 3.8], olive: [6, 2.2],
});

function hash01(seed, a, b, c) {
  let x = (Math.imul(seed | 0, 374761393) + Math.imul(a | 0, 668265263)
    + Math.imul(b | 0, 2147483647) + Math.imul(c | 0, 1274126177)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x = x ^ (x >>> 16);
  return (x >>> 0) / 4294967296;
}

/** 低频 value noise（林斑掩膜；抄 Terrace Lab cluster/patch_size 的成片思路） */
function patchNoise2(seed, x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash01(seed + 91, ix, iz, 0), b = hash01(seed + 91, ix + 1, iz, 0);
  const c = hash01(seed + 91, ix, iz + 1, 0), d = hash01(seed + 91, ix + 1, iz + 1, 0);
  return (a * (1 - ux) + b * ux) * (1 - uz) + (c * (1 - ux) + d * ux) * uz;
}

/**
 * 生成林地站点。
 * @param {object} region sampleHeightmapRegion 的结果
 * @param {{seed?:number, density?:number, minSpacing?:number, elevationScale?:number,
 *          maxSlope?:number, perCell?:number}} [opts]
 * @returns {Array<{x:number,z:number,y:number,species:string,scale:number,tint:string}>}
 */
export function generateFloraSites(region, opts = {}) {
  if (!region || !region.h) return [];
  const { cols, rows, spacing, originX, originY, h, biome, seaLevel } = region;
  const seed = Math.floor(num(opts.seed, 1743)) || 1743;
  const densityMul = Math.max(0, Math.min(3, num(opts.density, 1)));
  const minSpacing = Math.max(spacing * 0.25, num(opts.minSpacing, spacing * 0.62));
  const elevationScale = Math.max(0.05, num(opts.elevationScale, 1));
  const maxSlope = Math.max(0.1, num(opts.maxSlope, 2.4));
  const perCell = Math.max(1, Math.min(4, Math.floor(num(opts.perCell, 2))));
  const patchSize = Math.max(spacing * 2, num(opts.patchSize, 34)); // 林斑尺度（世界单位）

  const sites = [];
  // 空间哈希（抄 Terrace Lab 48m 分块思想）：只查周围 3×3 桶，O(n)
  const buckets = new Map();
  const keyOf = (bx, bz) => bx + ',' + bz;
  const tooClose = (x, z) => {
    const bx = Math.floor(x / minSpacing);
    const bz = Math.floor(z / minSpacing);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const arr = buckets.get(keyOf(bx + dx, bz + dz));
        if (!arr) continue;
        for (const s of arr) {
          if (Math.hypot(s.x - x, s.z - z) < minSpacing) return true;
        }
      }
    }
    return false;
  };

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const idx = r * cols + c;
      const bCode = biome ? biome[idx] : -1;
      const key = Number.isInteger(bCode) && bCode >= 0 && bCode < BIOME_KEYS.length
        ? biomeKeyFromIndex(bCode) : 'land';
      const speciesPool = BIOME_TREES[key];
      const density = (BIOME_DENSITY[key] || 0) * densityMul;
      if (!speciesPool || density <= 0) continue;

      // 坡度 = 当前格与右/下格的最大高度差；陡坡不长树（抄 Terrace Lab 坡度筛选）
      const h0 = num(h[idx], seaLevel);
      const slope = Math.max(
        Math.abs(num(h[idx + 1], seaLevel) - h0),
        Math.abs(num(h[idx + cols], seaLevel) - h0),
      );
      // 司天海陆以 biome 编码为准（biome=0 才是 ocean，h=20 仍可能是陆地）——
      // 与 2D cropPlanetTerrain 同源；不能拿 h<=SEA_LEVEL 当水面，否则大片低地不长树
      if (key === 'ocean' || key === 'glacier' || h0 < 0 || slope > maxSlope) continue;

      // 林斑掩膜（抄 Terrace Lab cluster/patch_size）：低频噪声调制局部密度 → 成片森林与林间空地
      const patch = patchNoise2(seed, (originX + (c + 0.5) * spacing) / patchSize, (originY + (r + 0.5) * spacing) / patchSize);
      const localDensity = Math.min(1.6, density * (0.35 + 1.15 * patch));

      for (let j = 0; j < perCell; j++) {
        if (hash01(seed, r, c, j * 7 + 1) > localDensity / perCell) continue;
        const jitterX = hash01(seed, r, c, j * 7 + 2);
        const jitterZ = hash01(seed, r, c, j * 7 + 3);
        const x = originX + (c + jitterX) * spacing;
        const z = originY + (r + jitterZ) * spacing;
        if (tooClose(x, z)) continue;
        const species = speciesPool[Math.floor(hash01(seed, r, c, j * 7 + 4) * speciesPool.length) % speciesPool.length];
        const scale = 0.72 + 0.56 * hash01(seed, r, c, j * 7 + 5);
        const hh = heightAtRegion(region, x, z);
        const y = (hh - seaLevel) * elevationScale;
        const site = { x, z, y, species, scale, tint: TREE_COLORS[species] || '#589052' };
        sites.push(site);
        const bx = Math.floor(x / minSpacing);
        const bz = Math.floor(z / minSpacing);
        const k = keyOf(bx, bz);
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(site);
      }
    }
  }
  return sites;
}

/** 按空间分块聚合站点（抄 Terrace Lab TreeChunk 48m 分块，供 LOD 与实例化渲染） */
export function chunkSites(sites, chunkSize) {
  const size = Math.max(1, num(chunkSize, 48));
  const map = new Map();
  for (const s of sites || []) {
    const k = Math.floor(s.x / size) + ',' + Math.floor(s.z / size);
    if (!map.has(k)) {
      map.set(k, { key: k, cx: 0, cz: 0, sites: [] });
    }
    const ch = map.get(k);
    ch.cx += s.x;
    ch.cz += s.z;
    ch.sites.push(s);
  }
  const out = [];
  for (const ch of map.values()) {
    out.push({ key: ch.key, cx: ch.cx / ch.sites.length, cz: ch.cz / ch.sites.length, sites: ch.sites });
  }
  return out;
}

/** 按高度推算 3D 树干/树冠尺寸（米级比例 × 区域网格步长） */
export function treeDimensions(species, scale, spacing) {
  const [height, reach] = TREE_SIZE[species] || TREE_SIZE.broadleaf;
  const unit = Math.max(1, spacing / 14.4); // 司天默认网格 ≈14.4 世界单位 ≈ 1 米的展示比例
  return { height: height * scale * unit, reach: reach * scale * unit };
}
