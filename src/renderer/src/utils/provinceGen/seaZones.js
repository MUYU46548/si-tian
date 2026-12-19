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
import { buildProvinceBorders, buildProvinceRings } from './borders.js';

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
  const borderCells = seaBorderCells(cells, sea.labels);
  const iters = Number.isFinite(o.smoothIters) ? o.smoothIters : 1;
  const amp = Number.isFinite(o.noiseAmp) ? o.noiseAmp : 0;
  const borders = buildProvinceBorders(borderCells, sea.labels, { smoothIters: iters, noiseAmp: amp });
  const rings = buildProvinceRings(borderCells, sea.labels, borders);
  return { borders, rings };
}

/**
 * 造一份带图幅边界段的 cells 视图（不修改原 cells）。
 *
 * 除了扫描贴边格的边界边，还要补缝：cells.polys 在个别退化格处沿图幅边有
 * 0.3~3 单位的小缺口（`buildCells` 里退化格多边形为空），不补的话海区环会在
 * 图幅边断成开链/零面积碎片。按每条边的相邻格（谁在海里就归谁）把缺口并进
 * 那一侧的海区。
 */
export function seaBorderCells(cells, labels) {
  const base = cells.segments || new Float64Array(0);
  const w = Number(cells.width) || 0;
  const h = Number(cells.height) || 0;
  const sp = Number(cells.spacing) || 0;
  const near = sp > 0 ? sp * 2.5 : 0;
  const extra = [];
  const eps = 1e-3;
  if (cells.polys) {
    for (let i = 0; i < cells.count; i++) {
      const cx = cells.centroid[i * 2];
      const cy = cells.centroid[i * 2 + 1];
      if (sp > 0 && cx > near && cx < w - near && cy > near && cy < h - near) continue;
      const poly = cells.polys[i];
      if (!poly || poly.length < 6) continue;
      const m = poly.length / 2;
      for (let k = 0; k < m; k++) {
        const j = (k + 1) % m;
        const x1 = poly[k * 2];
        const y1 = poly[k * 2 + 1];
        const x2 = poly[j * 2];
        const y2 = poly[j * 2 + 1];
        if (x1 === x2 && y1 === y2) continue;
        let side = '';
        if (Math.abs(y1) < eps && Math.abs(y2) < eps) side = 'T';
        else if (Math.abs(y1 - h) < eps && Math.abs(y2 - h) < eps) side = 'B';
        else if (Math.abs(x1) < eps && Math.abs(x2) < eps) side = 'L';
        else if (Math.abs(x1 - w) < eps && Math.abs(x2 - w) < eps) side = 'R';
        if (!side) continue;
        const c1 = side === 'T' || side === 'B' ? x1 : y1;
        const c2 = side === 'T' || side === 'B' ? x2 : y2;
        extra.push({ side, start: Math.min(c1, c2), end: Math.max(c1, c2), cell: i });
      }
    }
  }
  const bridged = [];
  const seaLabelOf = (ci) => (labels && ci >= 0 && labels[ci] >= 0 ? labels[ci] : -1);
  const sides = [
    { key: 'T', len: w }, { key: 'B', len: w }, { key: 'L', len: h }, { key: 'R', len: h },
  ];
  for (const sd of sides) {
    const segs = extra.filter((e) => e.side === sd.key).sort((a, b) => a.start - b.start || a.end - b.end);
    if (!segs.length) continue;
    const pushSeg = (p, q, cell) => {
      if (!(q > p + 1e-6) || !(cell >= 0)) return;
      if (seaLabelOf(cell) < 0) return;
      if (sd.key === 'T') bridged.push(p, 0, q, 0, cell, -1);
      else if (sd.key === 'B') bridged.push(p, h, q, h, cell, -1);
      else if (sd.key === 'L') bridged.push(0, p, 0, q, cell, -1);
      else bridged.push(w, p, w, q, cell, -1);
    };
    if (!segs[0].start || segs[0].start > 1e-6) pushSeg(0, segs[0].start, segs[0].cell);
    for (let k = 0; k < segs.length; k++) {
      const cur = segs[k];
      const next = segs[k + 1] || null;
      const gapEnd = next ? next.start : sd.len;
      if (gapEnd > cur.end + 1e-6) {
        const cell = seaLabelOf(cur.cell) >= 0 ? cur.cell : (next ? next.cell : cur.cell);
        pushSeg(cur.end, gapEnd, cell);
      }
    }
  }
  const all = new Float64Array(extra.length * 6 + bridged.length);
  let p = 0;
  for (const e of extra) {
    const x1 = e.side === 'T' || e.side === 'B' ? e.start : (e.side === 'L' ? 0 : w);
    const y1 = e.side === 'T' || e.side === 'B' ? (e.side === 'T' ? 0 : h) : e.start;
    const x2 = e.side === 'T' || e.side === 'B' ? e.end : (e.side === 'L' ? 0 : w);
    const y2 = e.side === 'T' || e.side === 'B' ? (e.side === 'T' ? 0 : h) : e.end;
    all[p++] = x1; all[p++] = y1; all[p++] = x2; all[p++] = y2; all[p++] = e.cell; all[p++] = -1;
  }
  for (let k = 0; k < bridged.length; k++) all[p++] = bridged[k];
  if (!all.length) return cells;
  const segments = new Float64Array(base.length + all.length);
  segments.set(base, 0);
  segments.set(all, base.length);
  return { ...cells, segments };
}
