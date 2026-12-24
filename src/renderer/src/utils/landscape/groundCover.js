/**
 * groundCover.js —— 地被植物几何（纯函数，产出 triangle soup，无 DOM / 无 three）
 *
 * 逐函数移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain)：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/Vegetation/GroundCover.gd
 *   （上游为 Godot GDScript；此处重写为纯 JS；保留原始数值 ID 参与种子，与上游一致）
 *
 * 9 种：BUSH(4) / GRASS(5) / TALL(6) / GOLD(7) / WHITE(8) / FUNGI(9) / LITTER(10) / REEDS(11) / PADS(12)
 * 输出：{ positions, normals, colors, tris }（米级尺寸，调用方按站点 scale 缩放）
 */

import { buildTreeGeometry } from './treeForms.js';

// LandscapePlants.gd 的 4 种花草（fern/blossoms/dry_grass/agave）在 treeForms.js 的 buildExtra 里，
// 这里按同一套群系组合表统一调度（外部仍只调 buildGroundCoverGeometry）
const EXTRA_PLANTS = new Set(['fern', 'blossoms', 'dry_grass', 'agave']);

const UP = { x: 0, y: 1, z: 0 };
const X = { x: 1, y: 0, z: 0 };
const V = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a, s) => V(a.x * s, a.y * s, a.z * s);
const lerpV = (a, b, t) => V(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
const cross = (a, b) => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const normV = (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return V(a.x / l, a.y / l, a.z / l); };
function rotAxis(v, axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const k = (axis.x * v.x + axis.y * v.y + axis.z * v.z) * (1 - c);
  const cr = cross(axis, v);
  return V(v.x * c + cr.x * s + axis.x * k, v.y * c + cr.y * s + axis.y * k, v.z * c + cr.z * s + axis.z * k);
}
const rotU = (v, angle) => rotAxis(v, UP, angle);

function hexColor(hex) {
  const h = hex.replace('#', '');
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  };
}
const darken = (c, t) => ({ r: c.r * (1 - t), g: c.g * (1 - t), b: c.b * (1 - t) });
const lighten = (c, t) => ({ r: c.r + (1 - c.r) * t, g: c.g + (1 - c.g) * t, b: c.b + (1 - c.b) * t });

function makeRng(seed) {
  let s = (seed | 0) || 1;
  const next = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { range: (a, b) => a + (b - a) * next() };
}

/** 上游 Plant 枚举（keep original numeric IDs） */
export const PLANT = Object.freeze({
  BUSH: 4, GRASS: 5, TALL: 6, GOLD: 7, WHITE: 8, FUNGI: 9, LITTER: 10, REEDS: 11, PADS: 12,
});
const KIND_BY_NAME = Object.freeze(Object.fromEntries(Object.entries(PLANT).map(([k, v]) => [k.toLowerCase(), v])));

/**
 * 生成一簇地被几何。
 * @param {string|number} kind 名字（'grass'|'bush'|...）或上游数值 4..12
 * @returns {{positions:Float32Array, normals:Float32Array, colors:Float32Array, tris:number}}
 */
export function buildGroundCoverGeometry(kind) {
  if (typeof kind === 'string' && EXTRA_PLANTS.has(kind)) {
    return buildTreeGeometry(kind, { seed: 3427, lod: 0 });
  }
  const id = typeof kind === 'string' ? KIND_BY_NAME[kind.toLowerCase()] : kind;
  const k = Number.isFinite(id) ? Math.floor(id) : PLANT.GRASS;
  const rng = makeRng(3427 + k);
  const rand = (a, b) => rng.range(a, b);
  const pos = [], nor = [], col = [];
  const tri = (a, b, c, color) => {
    const n = normV(cross(sub(c, a), sub(b, a)));
    for (const p of [a, b, c]) {
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      col.push(color.r, color.g, color.b);
    }
  };
  const stem = (a, b, r, endR, color) => {
    const axis = normV(sub(b, a));
    let arm = normV(cross(axis, Math.abs(axis.x) < 0.9 ? X : UP));
    for (let i = 0; i < 5; i++) {
      const u = rotAxis(arm, axis, (i * Math.PI * 2) / 5);
      const v = rotAxis(arm, axis, ((i + 1) * Math.PI * 2) / 5);
      tri(add(a, mul(u, r)), add(b, mul(u, endR)), add(b, mul(v, endR)), color);
      tri(add(a, mul(u, r)), add(b, mul(v, endR)), add(a, mul(v, r)), color);
    }
  };
  const crown = (p, r, h, color) => {
    const lo = [], hi = [];
    for (let i = 0; i < 7; i++) {
      const ray = mul(rotU(X, (-Math.PI * 2 * i) / 7), r);
      lo.push(sub(add(p, mul(ray, rand(0.79, 1.12))), mul(UP, h * 0.26)));
      hi.push(add(add(p, mul(rotU(ray, 0.28), rand(0.48, 0.84))), mul(UP, h * rand(0.3, 0.66))));
    }
    for (let i = 0; i < 7; i++) {
      const j = (i + 1) % 7;
      tri(lo[i], lo[j], hi[j], color);
      tri(lo[i], hi[j], hi[i], lighten(color, 0.045));
      tri(hi[i], hi[j], add(p, mul(UP, h)), lighten(color, 0.08));
      tri(lo[j], lo[i], sub(p, mul(UP, h * 0.72)), darken(color, 0.21));
    }
  };

  if (k === PLANT.BUSH) {
    // 上游：crown(X.rotated(UP,1.7*i)*0.39+UP*0.31, 0.55, rand(0.45,0.93), #547131)
    for (let i = 0; i < 4; i++) {
      const p = add(mul(rotU(X, 1.7 * i), 0.39), mul(UP, 0.31));
      crown(p, 0.55, rand(0.45, 0.93), hexColor('#547131'));
    }
  } else {
    const reeds = k === PLANT.REEDS;
    const n = (k === PLANT.PADS || k === PLANT.FUNGI) ? 3 : 11;
    for (let i = 0; i < n; i++) {
      const ray = rotU(X, i * 2.4);
      let p = mul(ray, rand(0.04, 0.34));
      if (k === PLANT.PADS) {
        const r = rand(0.13, 0.25);
        p.y = i * 0.004;
        for (let j = 0; j < 7; j++) {
          tri(p, add(p, mul(rotU(ray, -j * 0.8), r)), add(p, mul(rotU(ray, -(j + 1) * 0.8), r)), hexColor('#679346'));
        }
        if (i === 1) crown(add(p, mul(UP, 0.06)), 0.085, 0.092, hexColor('#ffcaad'));
      } else if (k === PLANT.FUNGI) {
        stem(sub(p, mul(UP, 0.07)), add(p, mul(UP, 0.14)), 0.039, 0.032, hexColor('#dbc49a'));
        crown(add(p, mul(UP, 0.16)), 0.129, 0.094, hexColor('#bc4929'));
      } else if (k === PLANT.LITTER) {
        tri(add(p, mul(UP, 0.02)), add(p, mul(ray, 0.21)),
          add(add(p, mul(UP, 0.04)), mul(rotU(ray, 0.85), 0.12)), hexColor('#c48633'));
      } else {
        const h = rand(0.2, 0.44) * (reeds ? 2.8 : (k === PLANT.TALL ? 1.53 : 1.0));
        const tip = add(add(p, mul(UP, h)), mul(ray, 0.145));
        const across = mul(cross(ray, UP), 0.074);
        tri(sub(sub(p, across), mul(UP, 0.15)), sub(add(p, across), mul(UP, 0.15)), tip,
          hexColor(reeds ? '#748136' : '#889e41'));
        if (reeds && i % 4 === 0) stem(sub(tip, mul(UP, 0.15)), add(tip, mul(UP, 0.14)), 0.037, 0.042, hexColor('#74492c'));
        if ((k === PLANT.GOLD || k === PLANT.WHITE) && i % 2 === 0) {
          crown(tip, 0.094, 0.067, hexColor(k === PLANT.GOLD ? '#f6b12e' : '#fff2d2'));
        }
      }
    }
  }
  return {
    positions: Float32Array.from(pos),
    normals: Float32Array.from(nor),
    colors: Float32Array.from(col),
    tris: pos.length / 9,
  };
}

/** 群系 → 地被组合（与 BIOME_TREES 同源思路；空数组 = 不长地被） */
export const BIOME_GROUNDCOVER = Object.freeze({
  ocean: [], glacier: [], hot_desert: ['litter', 'agave'], cold_desert: ['litter', 'dry_grass'], tundra: ['grass', 'dry_grass'],
  beach: ['grass', 'litter'],
  grassland: ['grass', 'grass', 'tall', 'gold', 'white', 'dry_grass'],
  savanna: ['grass', 'tall', 'gold', 'dry_grass'],
  temperate_deciduous: ['grass', 'tall', 'gold', 'white', 'fungi', 'litter', 'fern'],
  temperate_rainforest: ['grass', 'tall', 'fungi', 'bush', 'litter', 'fern'],
  tropical_seasonal: ['grass', 'tall', 'bush', 'white', 'blossoms'],
  tropical_rainforest: ['tall', 'bush', 'pads', 'fungi', 'fern', 'blossoms'],
  taiga: ['grass', 'bush', 'fungi', 'fern'],
  wetland: ['reeds', 'tall', 'pads', 'grass', 'fern'],
  mediterranean: ['grass', 'gold', 'white', 'litter', 'blossoms'],
  alpine: ['grass', 'fungi', 'dry_grass'],
  land: ['grass', 'tall', 'gold', 'dry_grass', 'fern'],
});
