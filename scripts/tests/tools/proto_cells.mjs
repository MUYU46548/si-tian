#!/usr/bin/env node
/**
 * proto_cells.mjs — cells 生成链的离线原型（P1/P2，2026-11-28）
 *
 * 目的：在**不接 UI、不改 store**的前提下，把 `cells → 地形 → 省生长` 跑通并量出规模/耗时，
 * 为节点一（形状签证）准备可复现的参数与读数。
 *
 * 口径：
 *   · 只用 `src/renderer/src/utils/provinceGen/*` 与 `fmg/{lattice,rng}.js`（Vite 里同一份源码）；
 *   · 源码一个字符不改：复制到 build/_unit-tmp 下（补 `{"type":"module"}`）再 import，
 *     这样 node 能解析 `delaunator` 与相对路径 —— 与 `test_cells.js` 同一套加载法；
 *   · 产物只落 `build/cellgen/`（仓库内，已被 build 目录惯例收纳；不写产品数据）。
 *
 * 用法：
 *   node scripts/tests/tools/proto_cells.mjs [--w 1600] [--h 1000] [--spacing 3.2]
 *        [--land 0.4] [--provinces 5000] [--seed 7] [--json build/cellgen/stats.json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return v == null || v.startsWith('--') ? true : v;
}

const W = Number(arg('w', 1600)) || 1600;
const H = Number(arg('h', 1000)) || 1000;
const SPACING = Number(arg('spacing', 3.2)) || 3.2;
const LAND = Number(arg('land', 0.4)) || 0.4;
const PROVINCES = Number(arg('provinces', 5000)) || 5000;
const SEED = Number(arg('seed', 7)) || 7;
const JSON_OUT = String(arg('json', path.join(ROOT, 'build', 'cellgen', 'stats.json')));
const PPM_OUT = typeof arg('ppm', '') === 'string' ? String(arg('ppm', '')) : '';
const SMOOTH = Number(arg('smooth', 2)) || 2;

const TMP = path.join(ROOT, 'build', '_unit-tmp', `cellgen-${process.pid}-${Date.now()}`);

// ── 离线出图（只为节点一看形状；产品渲染在 P5/P6 接）────────────────────
const PALETTE = [
  [201, 79, 79], [217, 139, 63], [217, 192, 74], [127, 176, 105], [79, 157, 143],
  [79, 127, 201], [122, 107, 201], [180, 95, 160], [201, 127, 159], [140, 123, 90],
  [90, 160, 201], [159, 191, 79], [201, 111, 79], [107, 140, 191],
];
const SEA = [124, 140, 145];
const BORDER = [40, 32, 24];

function colorProvinces(cells, labels, count) {
  const sets = Array.from({ length: count }, () => new Set());
  const seg = cells.segments;
  for (let s = 0; s < seg.length; s += 6) {
    const c0 = seg[s + 4];
    const c1 = seg[s + 5];
    if (c0 < 0 || c1 < 0) continue;
    const a = labels[c0];
    const b = labels[c1];
    if (a < 0 || b < 0 || a === b) continue;
    sets[a].add(b);
    sets[b].add(a);
  }
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => sets[b].size - sets[a].size);
  const color = new Int32Array(count).fill(-1);
  let maxColor = 0;
  for (const i of order) {
    const used = new Set();
    for (const j of sets[i]) if (color[j] >= 0) used.add(color[j]);
    let c = 0;
    while (used.has(c)) c++;
    color[i] = c;
    if (c > maxColor) maxColor = c;
  }
  return { color, colors: maxColor + 1 };
}

function fillPoly(buf, w, h, poly, rgb) {
  const n = poly.length / 2;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const y = poly[i * 2 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  const xs = [];
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yA = poly[j * 2 + 1];
      const yB = poly[i * 2 + 1];
      if ((yA <= yc && yB > yc) || (yB <= yc && yA > yc)) {
        const t = (yc - yA) / (yB - yA);
        xs.push(poly[j * 2] + t * (poly[i * 2] - poly[j * 2]));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
      const xb = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = xa; x <= xb; x++) {
        const idx = (y * w + x) * 3;
        buf[idx] = rgb[0];
        buf[idx + 1] = rgb[1];
        buf[idx + 2] = rgb[2];
      }
    }
  }
}

function drawLine(buf, w, h, a, b, rgb) {
  let x0 = Math.round(a.x);
  let y0 = Math.round(a.y);
  const x1 = Math.round(b.x);
  const y1 = Math.round(b.y);
  const dx = Math.abs(x1 - x0);
  const sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0);
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 20000; guard++) {
    if (x0 >= 0 && x0 < w && y0 >= 0 && y0 < h) {
      const k = (y0 * w + x0) * 3;
      buf[k] = rgb[0];
      buf[k + 1] = rgb[1];
      buf[k + 2] = rgb[2];
    }
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

function fillRings(buf, w, h, rings, rgb) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const y = ring[i].y;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  const xs = [];
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    xs.length = 0;
    for (const ring of rings) {
      const n = ring.length;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yA = ring[j].y;
        const yB = ring[i].y;
        if ((yA <= yc && yB > yc) || (yB <= yc && yA > yc)) {
          const t = (yc - yA) / (yB - yA);
          xs.push(ring[j].x + t * (ring[i].x - ring[j].x));
        }
      }
    }
    xs.sort((a, b) => a - b);
    // even-odd：外环 + 洞一起数交点，配对填。
    // 跨度向外取整（floor/ceil）而不是向内（ceil/floor）：相邻省共用同一条边时，
    // 向内取整会在岔口漏掉 1px 的像素（实测 176 个"海色针孔"）；向外取整只会重叠，
    // 重叠由后画的省和描边覆盖 —— 宁可重叠，不可漏缝。
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.floor(xs[k]));
      const xb = Math.min(w - 1, Math.ceil(xs[k + 1]));
      for (let x = xa; x <= xb; x++) {
        const idx = (y * w + x) * 3;
        buf[idx] = rgb[0];
        buf[idx + 1] = rgb[1];
        buf[idx + 2] = rgb[2];
      }
    }
  }
}

function strokeRings(buf, w, h, rings, rgb) {
  for (const ring of rings) {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      drawLine(buf, w, h, a, b, rgb);
    }
  }
}

function writePpm(file, w, h, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
  fs.writeFileSync(file, Buffer.concat([header, Buffer.from(buf)]));
}

/** 与 fmg/rng 同族的明确随机流（mulberry32）：脚本自己带一个，避免拖入 voronoiBatch 依赖链 */
function mulberry32(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return {
    next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

function stageSources() {
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  const pairs = [
    ['provinceGen/cells.js', 'provinceGen/cells.js'],
    ['provinceGen/heap.js', 'provinceGen/heap.js'],
    ['provinceGen/terrain.js', 'provinceGen/terrain.js'],
    ['provinceGen/provinces.js', 'provinceGen/provinces.js'],
    ['provinceGen/borders.js', 'provinceGen/borders.js'],
    ['fmg/lattice.js', 'fmg/lattice.js'],
  ];
  for (const [from, to] of pairs) {
    fs.copyFileSync(path.join(SRC, from), path.join(TMP, to));
  }
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
}

async function main() {
  stageSources();
  const { buildCells } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'cells.js')).href);
  const { buildTerrain } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'terrain.js')).href);
  const { growProvinces } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'provinces.js')).href);
  const { buildProvinceBorders, buildProvinceRings } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'borders.js')).href);

  const t0 = Date.now();
  const cells = buildCells({
    width: W, height: H, spacing: SPACING, jitter: 0.9, rng: mulberry32(SEED),
  });
  const tCells = Date.now() - t0;

  const t1 = Date.now();
  const terrain = buildTerrain(cells, { seed: SEED, landRatio: LAND });
  const tTerrain = Date.now() - t1;

  const t2 = Date.now();
  const provinces = growProvinces(cells, terrain, { count: PROVINCES, rng: mulberry32(SEED + 1) });
  const tProv = Date.now() - t2;

  const t3 = Date.now();
  const borders = buildProvinceBorders(cells, provinces.labels, { smoothIters: SMOOTH });
  const ringSet = buildProvinceRings(cells, provinces.labels, borders);
  const coloring = colorProvinces(cells, provinces.labels, provinces.count);
  const tBorder = Date.now() - t3;

  // 环面积 vs 格面积：环必须把本省的地完整圈住（这是"填色与描边同源"的数值判据）
  const cellAreaByProv = new Float64Array(ringSet.rings.length);
  for (let i = 0; i < cells.count; i++) {
    const p = provinces.labels[i];
    if (p >= 0) cellAreaByProv[p] += cells.area[i];
  }
  let areaErrMax = 0;
  let areaErrCount = 0;
  for (let p = 0; p < ringSet.rings.length; p++) {
    const rs = ringSet.rings[p];
    if (!rs.length) continue;
    let ringArea = 0;
    for (const ring of rs) {
      let s = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        s += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
      }
      ringArea += s / 2;
    }
    const cellArea = cellAreaByProv[p];
    // 环的整体朝向不参与 even-odd 填充，但面积的绝对值必须等于本省格面积
    const err = Math.abs(Math.abs(ringArea) - cellArea) / Math.max(1e-6, cellArea);
    if (err > areaErrMax) areaErrMax = err;
    if (err > 0.02) areaErrCount++;
  }

  const out = {
    params: { w: W, h: H, spacing: SPACING, land: LAND, provinces: PROVINCES, seed: SEED },
    cells: {
      count: cells.count,
      cellsX: cells.cellsX,
      cellsY: cells.cellsY,
      ms: tCells,
      stats: cells.stats,
    },
    terrain: { ms: tTerrain, stats: terrain.stats },
    provinces: { ms: tProv, stats: provinces.stats },
    borders: { ms: tBorder, stats: borders.stats, colors: coloring.colors },
    rings: { stats: ringSet.stats, areaErrMax, areaErrCount },
    totalMs: Date.now() - t0,
  };

  if (PPM_OUT) {
    const t4 = Date.now();
    const tr = [];
    const renderTo = (file, scale, ox, oy, outW, outH) => {
      const buf = new Uint8Array(outW * outH * 3);
      for (let i = 0; i < outW * outH; i++) {
        buf[i * 3] = SEA[0];
        buf[i * 3 + 1] = SEA[1];
        buf[i * 3 + 2] = SEA[2];
      }
      // 填色走**省环**（与描边同一份平滑链）；不再按格填 —— 那正是"颜色出界"的来源
      for (let p = 0; p < ringSet.rings.length; p++) {
        const rs = ringSet.rings[p];
        if (!rs.length) continue;
        tr.length = 0;
        for (const ring of rs) {
          const out = new Array(ring.length);
          for (let i = 0; i < ring.length; i++) {
            out[i] = { x: (ring[i].x - ox) * scale, y: (ring[i].y - oy) * scale };
          }
          tr.push(out);
        }
        fillRings(buf, outW, outH, tr, PALETTE[coloring.color[p] % PALETTE.length]);
        // 同色描一圈：光栅化在岔口会留下 1–2px 针孔（194 个），同色边盖掉（画布层同法）
        strokeRings(buf, outW, outH, tr, PALETTE[coloring.color[p] % PALETTE.length]);
      }
      const a = { x: 0, y: 0 };
      const b = { x: 0, y: 0 };
      for (const ch of borders.chains) {
        const pts = ch.points;
        for (let k = 0; k + 1 < pts.length; k++) {
          a.x = (pts[k].x - ox) * scale; a.y = (pts[k].y - oy) * scale;
          b.x = (pts[k + 1].x - ox) * scale; b.y = (pts[k + 1].y - oy) * scale;
          drawLine(buf, outW, outH, a, b, BORDER);
        }
        if (ch.closed && pts.length > 2) {
          a.x = (pts[pts.length - 1].x - ox) * scale; a.y = (pts[pts.length - 1].y - oy) * scale;
          b.x = (pts[0].x - ox) * scale; b.y = (pts[0].y - oy) * scale;
          drawLine(buf, outW, outH, a, b, BORDER);
        }
      }
      writePpm(file, outW, outH, buf);
    };

    renderTo(PPM_OUT, 1, 0, 0, W, H);
    // 区域档：以陆地面积重心为中心，400×250 世界单位放大 4 倍（与验收图的 4× 区域档同口径）
    let lx = 0;
    let ly = 0;
    let ln = 0;
    for (let i = 0; i < cells.count; i++) {
      if (provinces.labels[i] < 0) continue;
      lx += cells.points[i * 2];
      ly += cells.points[i * 2 + 1];
      ln++;
    }
    const rScale = 4;
    const rw = 400;
    const rh = 250;
    const ox = (ln ? lx / ln : W / 2) - rw / 2;
    const oy = (ln ? ly / ln : H / 2) - rh / 2;
    const regionFile = PPM_OUT.replace(/\.ppm$/i, '') + '-region.ppm';
    renderTo(regionFile, rScale, ox, oy, rw * rScale, rh * rScale);
    // 8× 局部：用来肉眼确认"颜色是否老实待在边界内"
    const zoomFile = PPM_OUT.replace(/\.ppm$/i, '') + '-zoom.ppm';
    const zw = 200;
    const zh = 125;
    renderTo(zoomFile, 8, ox + rw / 2 - zw / 2, oy + rh / 2 - zh / 2, zw * 8, zh * 8);
    out.image = { file: PPM_OUT, region: regionFile, zoom: zoomFile, ms: Date.now() - t4 };
  }

  fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  fs.writeFileSync(JSON_OUT, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  console.log(`\n产物：${JSON_OUT}${PPM_OUT ? ` / ${PPM_OUT}` : ''}`);
}

main().catch((err) => {
  console.error('原型崩溃：', (err && err.stack) || err);
  process.exitCode = 1;
}).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 不影响结论 */ }
});
