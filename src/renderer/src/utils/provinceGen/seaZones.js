// utils/provinceGen/seaZones.js — 海洋分区（EU4 式海省，整块大多边形；2026-12-19 返工）
//
// 用户 2026-12-19 第一版被判“根本不对”：把海按离岸距离切成“近海带 + 远海带”两圈薄带，
// 不是 EU4。查本机离线 wiki（`E:\Games\EU4_WIKI_1.37\wiki\地图修改.html`，抽到
// `build/eu4-wiki/地图修改.txt`）：`provinces.bmp` 控制**所有省份（含海省）的形状**，
// 海省是整张省图里的完整多边形，`sea_starts` 只负责标记哪些省份是海。
//
// 用户 12-19 问卷 S1=B：陆省不动；海省单独长成完整大多边形，不按离岸距离分带；
// 每省只标属性：`coastal`（邻陆）/ `inland`（内水——所在海连通块不贴图幅边）/ `open`（不邻陆）。
//
// 几何复用 `borders.js` 的共边链 + 环组装（与陆地省界/海岸同一份点）；唯一新增的是
// 图幅边界段（cells.segments 只收两侧都是真实格的内部边，海区会贴图幅边，不补边界段环就闭不上）。
//
// 纯函数、不碰 DOM / canvas / store；rng 由调用方显式传入（同 seed 可复现）。

import { MinHeap } from './heap.js';
import { buildProvinceBorders, buildProvinceRings, withMapBoundarySegments } from './borders.js';

export const SEA_KIND_COASTAL = 'coastal';
export const SEA_KIND_INLAND = 'inland';
export const SEA_KIND_OPEN = 'open';

/** 默认值（与 genDefaults.js 的 `seaZoneArea` 保持一致口径） */
export const DEFAULT_SEA_ZONE_OPTIONS = Object.freeze({
  zoneArea: 6,
});

/** 稳定的 0..1 哈希（只影响生长前沿的抖动，必须同输入同输出） */
function hash01(i, salt) {
  let h = (Math.imul((i + 1) | 0, 0x9E3779B1) ^ Math.imul((salt | 0) + 1, 0x85EBCA6B)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297A2D39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** 这个格的裁切多边形有没有边贴在图幅边界上（用于判“内水”：整个海连通块不贴边 = inland） */
function cellTouchesMapBorder(cells, i, w, h, eps) {
  const poly = cells.polys && cells.polys[i];
  if (!poly || poly.length < 6) return false;
  const m = poly.length / 2;
  for (let k = 0; k < m; k++) {
    const x = poly[k * 2];
    const y = poly[k * 2 + 1];
    if (Math.abs(x) < eps || Math.abs(x - w) < eps || Math.abs(y) < eps || Math.abs(y - h) < eps) return true;
  }
  return false;
}

/**
 * 在 cells 上给海格分区（EU4 式完整海省：不按离岸距离分带）。
 *
 * @param {object} cells `buildCells` 产物
 * @param {object} terrain `buildTerrain` 产物
 * @param {object} o
 * @param {{next:()=>number}} o.rng 显式随机流（同 seed 同结果）
 * @param {number} [o.zoneArea] 每个海区约等于几个陆地省的面积（默认 18；<=0 = 关闭，返回 0 区）
 * @param {number} [o.provinceCount] 陆地省数（算平均陆地省面积用；缺省按 12 格/省估）
 * @returns {{count:number, labels:Int32Array, kinds:string[],
 *   sizes:Int32Array, areaSum:Float64Array, centroids:Float64Array, stats:object}}
 */
export function growSeaZones(cells, terrain, o = {}) {
  const t0 = Date.now();
  const n = cells.count;
  const labels = new Int32Array(n).fill(-1);
  const empty = {
    count: 0,
    labels,
    kinds: [],
    sizes: new Int32Array(0),
    areaSum: new Float64Array(0),
    centroids: new Float64Array(0),
    stats: {
      seaCells: 0,
      coastalZones: 0,
      inlandZones: 0,
      openZones: 0,
      zoneAreaAbs: 0,
      elapsedMs: Date.now() - t0,
    },
  };
  if (!cells || !terrain) return empty;
  const zoneArea = o.zoneArea === undefined || o.zoneArea === null
    ? DEFAULT_SEA_ZONE_OPTIONS.zoneArea
    : Number(o.zoneArea);
  if (!(zoneArea > 0)) return empty;
  const rng = o.rng;
  if (!rng || typeof rng.next !== 'function') throw new Error('growSeaZones: 需要显式 rng');

  // ── 1. 海格清单 ───────────────────────────────────────────────────────────
  const isSea = new Uint8Array(n);
  const seaIdx = [];
  for (let i = 0; i < n; i++) {
    if (terrain.land[i] !== 1) { isSea[i] = 1; seaIdx.push(i); }
  }
  empty.stats.seaCells = seaIdx.length;
  if (!seaIdx.length) return empty;

  // 海连通块 + 是否贴图幅边（判 inland：整块海不贴图幅边 = 内水）
  const w = Number(cells.width) || 0;
  const h = Number(cells.height) || 0;
  const sp = Number(cells.spacing) || 0;
  const near = sp > 0 ? sp * 2.5 : Infinity;
  const eps = 1e-3;
  const comp = new Int32Array(n).fill(-1);
  const compOnBorder = [];
  let compCount = 0;
  for (let k = 0; k < seaIdx.length; k++) {
    const start = seaIdx[k];
    if (comp[start] >= 0) continue;
    const id = compCount++;
    let onBorder = false;
    const stack = [start];
    comp[start] = id;
    while (stack.length) {
      const c = stack.pop();
      const cx = cells.centroid[c * 2];
      const cy = cells.centroid[c * 2 + 1];
      if (sp <= 0 || cx <= near || cx >= w - near || cy <= near || cy >= h - near) {
        if (cellTouchesMapBorder(cells, c, w, h, eps)) onBorder = true;
      }
      const nb = cells.neighbors[c];
      for (let q = 0; q < nb.length; q++) {
        const j = nb[q];
        if (!isSea[j] || comp[j] >= 0) continue;
        comp[j] = id;
        stack.push(j);
      }
    }
    compOnBorder.push(onBorder);
  }

  // ── 2. 目标区数（面积口径；与陆地省同一把尺）─────────────────────────────
  let seaArea = 0;
  for (let k = 0; k < seaIdx.length; k++) seaArea += cells.area[seaIdx[k]] || 1;
  let landArea = 0;
  let landCells = 0;
  for (let i = 0; i < n; i++) {
    if (terrain.land[i] === 1) { landArea += cells.area[i] || 1; landCells++; }
  }
  const provCount = Number(o.provinceCount) > 0 ? Number(o.provinceCount) : Math.max(1, Math.round(landCells / 12));
  const avgProvinceArea = landCells > 0 ? landArea / provCount : seaArea / Math.max(1, seaIdx.length);
  const zoneAreaAbs = Math.max(1e-6, avgProvinceArea * zoneArea);
  const want = Math.max(1, Math.min(seaIdx.length, Math.round(seaArea / zoneAreaAbs)));

  // ── 3. 播种（均匀分散）+ 面积加权多源 Dijkstra（只跨海格）─────────────────
  const minDist = Math.sqrt(Math.max(1e-9, seaArea / want)) * 0.42;
  const gridStep = Math.max(1e-6, minDist);
  const buckets = new Map();
  const picked = new Set();
  const seeds = [];
  const cellX = (i) => cells.centroid[i * 2] ?? cells.points[i * 2];
  const cellY = (i) => cells.centroid[i * 2 + 1] ?? cells.points[i * 2 + 1];
  const tooClose = (x, y, gx, gy) => {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const arr = buckets.get(`${gx + ox}|${gy + oy}`);
        if (!arr) continue;
        for (let s = 0; s < arr.length; s++) {
          const c = arr[s];
          const dx = cellX(c) - x;
          const dy = cellY(c) - y;
          if (dx * dx + dy * dy < minDist * minDist) return true;
        }
      }
    }
    return false;
  };
  let guard = 0;
  while (seeds.length < want && guard++ < want * 60) {
    const c = seaIdx[Math.floor(rng.next() * seaIdx.length)];
    if (picked.has(c)) continue;
    const x = cellX(c);
    const y = cellY(c);
    const gx = Math.floor(x / gridStep);
    const gy = Math.floor(y / gridStep);
    if (tooClose(x, y, gx, gy)) continue;
    picked.add(c);
    const key = `${gx}|${gy}`;
    const arr = buckets.get(key);
    if (arr) arr.push(c); else buckets.set(key, [c]);
    seeds.push(c);
  }
  let guard2 = 0;
  while (seeds.length < want && guard2++ < seaIdx.length * 4) {
    const c = seaIdx[Math.floor(rng.next() * seaIdx.length)];
    if (picked.has(c)) continue;
    picked.add(c);
    seeds.push(c);
  }

  const salt = Math.floor(rng.next() * 0x7fffffff) | 0;
  const heap = new MinHeap(Math.max(256, Math.min(n * 2, 1 << 20)));
  const cost = new Float64Array(n).fill(Infinity);
  const kinds = [];
  for (let s = 0; s < seeds.length; s++) {
    const c = seeds[s];
    const k = kinds.length;
    labels[c] = k;
    cost[c] = 0;
    heap.push(0, c);
    kinds.push(null);
  }
  while (heap.pop()) {
    const d = heap.lastKey;
    const c = heap.lastValue;
    if (d > cost[c] + 1e-9) continue;           // 过期条目
    const lab = labels[c];
    if (lab < 0) continue;
    const nb = cells.neighbors[c];
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      if (!isSea[j]) continue;
      const wgt = (cells.area[j] || 1) * (0.55 + 0.9 * hash01(j, salt));
      const nd = d + wgt;
      if (nd < cost[j] - 1e-9) {
        cost[j] = nd;
        labels[j] = lab;
        heap.push(nd, j);
      }
    }
  }

  // ── 4. 没被任何种子长到的海格（隔离的连通块）：连片补一个区 ────────────────
  for (let pass = 0; pass < 64; pass++) {
    let start = -1;
    for (let k = 0; k < seaIdx.length; k++) {
      if (labels[seaIdx[k]] < 0) { start = seaIdx[k]; break; }
    }
    if (start < 0) break;
    const lab = kinds.length;
    kinds.push(null);
    const stack = [start];
    labels[start] = lab;
    while (stack.length) {
      const c = stack.pop();
      const nb = cells.neighbors[c];
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        if (!isSea[j] || labels[j] >= 0) continue;
        labels[j] = lab;
        stack.push(j);
      }
    }
  }

  // ── 5. 统计 + 分类（属性，不是几何带）──────────────────────────────────────
  const zoneCount = kinds.length;
  const sizes = new Int32Array(zoneCount);
  const areaSum = new Float64Array(zoneCount);
  const sx = new Float64Array(zoneCount);
  const sy = new Float64Array(zoneCount);
  const zoneTouchesLand = new Uint8Array(zoneCount);
  const zoneComp = new Int32Array(zoneCount).fill(-1);
  for (let k = 0; k < seaIdx.length; k++) {
    const i = seaIdx[k];
    const lab = labels[i];
    if (lab < 0) continue;
    const a = cells.area[i] || 1;
    sizes[lab]++;
    areaSum[lab] += a;
    sx[lab] += (cells.centroid[i * 2] ?? cells.points[i * 2]) * a;
    sy[lab] += (cells.centroid[i * 2 + 1] ?? cells.points[i * 2 + 1]) * a;
    if (zoneComp[lab] < 0) zoneComp[lab] = comp[i];
    if (!zoneTouchesLand[lab]) {
      const nb = cells.neighbors[i];
      for (let q = 0; q < nb.length; q++) {
        const j = nb[q];
        if (terrain.land[j] === 1 && terrain.lake[j] !== 1) { zoneTouchesLand[lab] = 1; break; }
      }
    }
  }
  const centroids = new Float64Array(zoneCount * 2);
  let coastalZones = 0;
  let inlandZones = 0;
  let openZones = 0;
  for (let k = 0; k < zoneCount; k++) {
    const a = areaSum[k] || 1;
    centroids[k * 2] = sx[k] / a;
    centroids[k * 2 + 1] = sy[k] / a;
    // ① 所在海连通块不贴图幅边 → 内水；② 邻陆 → 近海；③ 其余 → 远海（开阔洋面）
    const onBorder = zoneComp[k] >= 0 ? compOnBorder[zoneComp[k]] : false;
    if (!onBorder) { kinds[k] = SEA_KIND_INLAND; inlandZones++; }
    else if (zoneTouchesLand[k]) { kinds[k] = SEA_KIND_COASTAL; coastalZones++; }
    else { kinds[k] = SEA_KIND_OPEN; openZones++; }
  }
  return {
    count: zoneCount,
    labels,
    kinds,
    sizes,
    areaSum,
    centroids,
    stats: {
      seaCells: seaIdx.length,
      coastalZones,
      inlandZones,
      openZones,
      zoneArea,
      zoneAreaAbs,
      elapsedMs: Date.now() - t0,
    },
  };
}

/**
 * 海区的省界/环：`borders.js` 同一套共边链 + 环组装。
 *
 * cells.segments 只收两侧都是真实格的内部边；海区贴图幅边 → 额外补一圈边界段
 * （b = -1，la = 海区，lb = -1），环才能闭合。只扫描靠近图幅边的格，
 * 不遍历全部多边形。
 *
 * @param {object} cells
 * @param {object} sea `growSeaZones` 产物
 * @param {{smoothIters?:number, noiseAmp?:number}} [o]
 */
export function buildSeaZoneGeometry(cells, sea, o = {}) {
  if (!cells || !sea || !(sea.count > 0)) {
    return { borders: null, rings: { rings: [], stats: { provinces: 0, rings: 0, points: 0, openRings: 0 } } };
  }
  const iters = Number.isFinite(o.smoothIters) ? o.smoothIters : 1;
  const amp = Number.isFinite(o.noiseAmp) ? o.noiseAmp : 0;
  const rdpEps = Number.isFinite(o.rdpEps) ? Math.max(0, o.rdpEps) : 0;
  // 2026-12-21（用户：“EU4 中是非常平直的多边形”）：海-海分界走“直线化”档 ——
  // 不平滑、不加噪、按 `innerRdpEps` 链级 RDP；海岸链仍用 smoothIters/noiseAmp（与陆地省环同源）。
  const innerRdpEps = Number.isFinite(o.innerRdpEps) ? Math.max(0, o.innerRdpEps) : 0;
  // 2026-12-19：`buildProvinceBorders` 内部会补图幅边界段（withMapBoundarySegments），
  // 这里不再自己补 —— 否则重复追加边界段。
  //
  // 2026-12-21：直线化不能把太小的海区压成 <3 点的退化环（甚至整区无环 → payload 直接丢区）。
  // 若出现退化，就整批降容差重来（1 → .7 → .45 → .25 → 0 = 关掉直线化）—— 整批同一容差
  // 才能保证相邻海区仍拿同一串共边点，不会只丢一个区的海界线。
  // 基准面积用「不简化、内部界也不平滑」的同一批链算：外环被压塌时最大环面积会骤降
  // （只剩岛洞或角点），拿它跟基准比才抓得住，又不依赖与 cell 面积相等的假设。
  const bestRingAreas = (r) => {
    const out = new Float64Array(sea.count);
    for (let k = 0; k < sea.count; k++) {
      const rs = r.rings[k] || [];
      let bestA = 0;
      for (let j = 0; j < rs.length; j++) {
        if (!Array.isArray(rs[j]) || rs[j].length < 3) continue;
        const a = ringAreaAbs(rs[j]);
        if (a > bestA) bestA = a;
      }
      out[k] = bestA;
    }
    return out;
  };
  let baseAreas = null;
  if (innerRdpEps > 0) {
    const bb = buildProvinceBorders(cells, sea.labels, {
      smoothIters: iters, noiseAmp: amp, rdpEps, innerSmoothIters: 0, innerNoiseAmp: 0, innerRdpEps: 0,
    });
    baseAreas = bestRingAreas(buildProvinceRings(cells, sea.labels, bb));
  }
  const scales = [1, 0.7, 0.45, 0.25, 0];
  let borders = null;
  let rings = null;
  for (let si = 0; si < scales.length; si++) {
    const eps = innerRdpEps * scales[si];
    const opts = {
      smoothIters: iters,
      noiseAmp: amp,
      rdpEps,
      ...(eps > 0 ? { innerSmoothIters: 0, innerNoiseAmp: 0, innerRdpEps: eps } : {}),
    };
    const b = buildProvinceBorders(cells, sea.labels, opts);
    const r = buildProvinceRings(cells, sea.labels, b);
    const areas = bestRingAreas(r);
    let ok = true;
    for (let k = 0; k < sea.count; k++) {
      if (!(areas[k] > 0)) { ok = false; break; }
      // 0.3 是「坍缩」阈值：正常 RDP 会把小海区面积改到 0.49× 左右（1600×1000 场景实测最紧一格 0.49），
      // 但外环塌掉只剩岛洞时会掉到 <0.1×。低于 0.3× 基准才判定为坍缩。
      if (baseAreas && baseAreas[k] > 0 && areas[k] < baseAreas[k] * 0.3) { ok = false; break; }
    }
    if (ok || si === scales.length - 1) { borders = b; rings = r; break; }
  }
  return { borders, rings };
}

/** 环面积（绝对值；只用来判退化环，不参与渲染） */
function ringAreaAbs(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    s += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return Math.abs(s / 2);
}

/**
 * 兼容别名：转到 `borders.js#withMapBoundarySegments`（唯一实现，2026-12-19 泛化）。
 */
export function seaBorderCells(cells, labels) {
  return withMapBoundarySegments(cells, labels);
}
