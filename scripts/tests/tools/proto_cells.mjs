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
const POLITIES = Number(arg('polities', 300)) || 300;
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

function colorGraph(n, adj) {
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => adj[b].size - adj[a].size);
  const color = new Int32Array(n).fill(-1);
  let maxColor = 0;
  for (const i of order) {
    const used = new Set();
    for (const j of adj[i]) if (color[j] >= 0) used.add(color[j]);
    let c = 0;
    while (used.has(c)) c++;
    color[i] = c;
    if (c > maxColor) maxColor = c;
  }
  return { color, colors: maxColor + 1 };
}

function colorProvinces(cells, labels, count) {
  const adj = Array.from({ length: count }, () => new Set());
  const seg = cells.segments;
  for (let s = 0; s < seg.length; s += 6) {
    const c0 = seg[s + 4];
    const c1 = seg[s + 5];
    if (c0 < 0 || c1 < 0) continue;
    const a = labels[c0];
    const b = labels[c1];
    if (a < 0 || b < 0 || a === b) continue;
    adj[a].add(b);
    adj[b].add(a);
  }
  return colorGraph(count, adj);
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

/**
 * 每个节点的候选锚点（最多 3 个）：从边界格向内 BFS，按"离边界最远"排序。
 * 步数×格距 ≈ 内切半径；BFS 是曼哈顿距离，调用方再乘 0.72 取保守值。
 */
function labelAnchors(cells, nodeOf, nodeCount, topK = 3) {
  const n = cells.count;
  const dist = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    if (nodeOf[i] < 0) continue;
    const nb = cells.neighbors[i];
    let boundary = false;
    for (let k = 0; k < nb.length; k++) {
      if (nodeOf[nb[k]] !== nodeOf[i]) { boundary = true; break; }
    }
    if (boundary) {
      dist[i] = 0;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const c = queue[head++];
    const nb = cells.neighbors[c];
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      if (nodeOf[j] !== nodeOf[c] || dist[j] >= 0) continue;
      dist[j] = dist[c] + 1;
      queue[tail++] = j;
    }
  }
  const buckets = Array.from({ length: nodeCount }, () => []);
  for (let i = 0; i < n; i++) {
    const k = nodeOf[i];
    if (k < 0 || dist[i] < 0) continue;
    buckets[k].push({ c: i, d: dist[i] });
  }
  const out = new Array(nodeCount);
  for (let k = 0; k < nodeCount; k++) {
    buckets[k].sort((a, b) => b.d - a.d);
    out[k] = buckets[k].slice(0, topK);
  }
  return out;
}

/** 造名字（原型用；产品里用用户自己起的名字）。省名与国名**用两套后缀**，避免撞名。 */
function makeNameGen(seed, suffixes) {
  const A = ['北', '南', '东', '西', '上', '下', '新', '大', '小', '高', '平', '安', '清', '长', '广', '宁'];
  const B = suffixes;
  const h = (i) => {
    let x = Math.imul(i + 1, 2654435761) ^ Math.imul(seed | 0, 40503);
    x ^= x >>> 15;
    x = Math.imul(x, 2246822507);
    x ^= x >>> 13;
    return (x >>> 0);
  };
  return (i) => {
    const a = A[h(i * 3 + 1) % A.length];
    const b = B[h(i * 5 + 7) % B.length];
    const c = B[h(i * 17 + 9) % B.length];
    return h(i * 11 + 3) % 3 === 0 && c !== b ? `${a}${b}${c}` : `${a}${b}`;
  };
}

/** 省名后缀：地理词 */
const PROVINCE_SUFFIX = ['原', '川', '山', '林', '泽', '丘', '谷', '港', '城', '关', '阳', '阴', '海', '野', '洲', '浦'];
/** 国名后缀：政体词（与省名不重叠，避免"同一个名字既是国又是省"） */
const POLITY_SUFFIX = ['邦', '国', '郡', '州', '府', '盟', '道', '邑', '畿', '镇', '部', '庭'];

/**
 * 把"每个像素属于哪个节点"光栅化出来（-1 = 海/无主）。
 * 标签框是否真的在领地内，用它逐像素判 —— 不再靠半径估算猜。
 */
function rasterizeNodes(rings, nodeOf, scale, ox, oy, outW, outH) {
  const raster = new Int32Array(outW * outH).fill(-1);
  const xs = [];
  for (let p = 0; p < rings.length; p++) {
    const rs = rings[p];
    if (!rs.length) continue;
    const node = nodeOf[p];
    if (node < 0) continue;
    const tr = rs.map((ring) => ring.map((q) => ({ x: (q.x - ox) * scale, y: (q.y - oy) * scale })));
    let minY = Infinity;
    let maxY = -Infinity;
    for (const ring of tr) {
      for (const q of ring) { if (q.y < minY) minY = q.y; if (q.y > maxY) maxY = q.y; }
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(outH - 1, Math.ceil(maxY));
    for (let y = y0; y <= y1; y++) {
      const yc = y + 0.5;
      xs.length = 0;
      for (const ring of tr) {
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
      const row = y * outW;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
        const xb = Math.min(outW - 1, Math.floor(xs[k + 1] - 0.5));
        for (let x = xa; x <= xb; x++) raster[row + x] = node;
      }
    }
  }
  return raster;
}

/** 统计每个节点在**当前视口**里占多少像素（字号按"看得见的地盘"给，而不是全局面积）。 */
function countVisible(raster, n) {
  const counts = new Int32Array(n);
  for (let i = 0; i < raster.length; i++) {
    const k = raster[i];
    if (k >= 0) counts[k]++;
  }
  return counts;
}

/** 标签框（外扩 margin px）是否逐像素落在自己领地里：margin 保证字不贴边界线。 */
function boxInsideNode(raster, w, h, box, node, margin = 0) {
  const x0 = Math.max(0, Math.round(box.x - margin));
  const y0 = Math.max(0, Math.round(box.y - margin));
  const x1 = Math.min(w - 1, Math.round(box.x + box.w + margin));
  const y1 = Math.min(h - 1, Math.round(box.y + box.h + margin));
  if (x0 > x1 || y0 > y1) return false;
  for (let x = x0; x <= x1; x++) {
    if (raster[y0 * w + x] !== node) return false;
    if (raster[y1 * w + x] !== node) return false;
  }
  for (let y = y0; y <= y1; y++) {
    if (raster[y * w + x0] !== node) return false;
    if (raster[y * w + x1] !== node) return false;
  }
  for (let y = y0; y <= y1; y += 4) {
    for (let x = x0; x <= x1; x += 4) {
      if (raster[y * w + x] !== node) return false;
    }
  }
  return true;
}

/**
 * 标签规划：按面积降序，逐个试最多 3 个锚点 × 从基准字号往下降，
 * 直到"整框在领地内 + 不与已放标签重叠"；降不到可读下限就不显示。
 * 字号是窄带（√面积只给温和基准），不再忽大忽小。
 */
function planLabels(entries, o) {
  const {
    raster, outW, outH, scale, ox, oy, minAreaPx, minSize, maxSize,
    factor = 0.08, nameOf, avoid = [], pad = 3, gap = 6,
    maxCount = Infinity, letterSpacing = 0, sizeFn = null,
  } = o;
  const pxOf = (e) => (e.areaPx != null ? e.areaPx : e.area * scale * scale);
  const sorted = entries.slice().sort((a, b) => pxOf(b) - pxOf(a));
  const placed = avoid.slice();
  const out = [];
  const charW = (size) => size * (1.02 + letterSpacing);
  for (const e of sorted) {
    if (out.length >= maxCount) break;
    const areaPx = pxOf(e);
    if (areaPx < minAreaPx) continue;
    const text = nameOf(e.key);
    // 字号：优先用连续函数 sizeFn（同一个国跨档平滑变化，不跳变）；否则退回窄带公式
    const base = Math.max(minSize, Math.min(maxSize,
      sizeFn ? sizeFn(areaPx) : Math.sqrt(areaPx) * factor + 10));
    const anchors = e.anchors && e.anchors.length ? e.anchors : [{ x: e.x, y: e.y }];
    let chosen = null;
    for (const a of anchors) {
      const cx = (a.x - ox) * scale;
      const cy = (a.y - oy) * scale;
      for (let size = Math.round(base); size >= minSize; size -= 1) {
        for (const layout of LABEL_LAYOUTS) {
          const lines = layout(text);
          if (!lines) continue;
          let maxLen = 0;
          for (const line of lines) if (line.length > maxLen) maxLen = line.length;
          const lineHeight = size * 1.15;
          const w = maxLen * charW(size);
          const h = lines.length * lineHeight;
          if (cx - w / 2 < pad || cy - h / 2 < pad || cx + w / 2 > outW - pad || cy + h / 2 > outH - pad) continue;
          const box = { x: cx - w / 2, y: cy - h / 2, w, h };
          // ★ 逐像素判据 + 2px 安全边：字不贴边界线（对比度最差的那例就是贴在线上）
          if (!boxInsideNode(raster, outW, outH, box, e.node, 2)) continue;
          const cbox = { x: box.x - gap, y: box.y - gap, w: box.w + gap * 2, h: box.h + gap * 2 };
          let hit = false;
          for (const p of placed) {
            if (!(cbox.x + cbox.w < p.x || p.x + p.w < cbox.x || cbox.y + cbox.h < p.y || p.y + p.h < cbox.y)) { hit = true; break; }
          }
          if (hit) continue;
          chosen = {
            text,
            x: Math.round(cx),
            y: Math.round(cy),
            size,
            lines: lines.length > 1 ? lines : undefined,
            lineHeight: Math.round(lineHeight),
            box: cbox,
          };
          break;
        }
        if (chosen) break;
      }
      if (chosen) break;
    }
    if (!chosen) continue;                      // 三个锚点都放不下 → 这一档不显示
    placed.push(chosen.box);
    out.push({
      text: chosen.text,
      x: chosen.x,
      y: chosen.y,
      size: chosen.size,
      ...(chosen.lines ? { lines: chosen.lines, lineHeight: chosen.lineHeight } : {}),
      ...(letterSpacing ? { letterSpacing } : {}),
    });
  }
  return out;
}

/** 单行 / 两行（均分）/ 竖排。放不下的布局不返回。 */
const LABEL_LAYOUTS = [
  (text) => [text],
  (text) => {
    const n = text.length;
    if (n < 2) return null;
    const cut = Math.ceil(n / 2);
    return [text.slice(0, cut), text.slice(cut)];
  },
  (text) => (text.length >= 2 ? text.split('') : null),
];

/** 由标签记录还原碰撞框（两行/竖排按 lines 算）。 */
function labelBox(l, gap = 6) {
  const lines = l.lines && l.lines.length ? l.lines : [l.text];
  let maxLen = 0;
  for (const line of lines) if (line.length > maxLen) maxLen = line.length;
  const lineHeight = l.lineHeight || l.size * 1.15;
  const w = maxLen * l.size * (1.02 + (l.letterSpacing || 0));
  const h = lines.length * lineHeight;
  return { x: l.x - w / 2 - gap, y: l.y - h / 2 - gap, w: w + gap * 2, h: h + gap * 2 };
}

function boxesOf(labels) {
  return labels.map((l) => labelBox(l, 6));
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
    // 精确取整（不向外扩）：填充严格落在环内，颜色不许越过边界线。
    // 岔口那 1px 的缝交给"2px 深色边界盖住"，而不是靠颜色外扩去补。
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

function drawLineWide(buf, w, h, a, b, rgb, width = 2) {
  const offs = width >= 2 ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]];
  for (const [ox, oy] of offs) {
    drawLine(buf, w, h, { x: a.x + ox, y: a.y + oy }, { x: b.x + ox, y: b.y + oy }, rgb);
  }
}

/**
 * 沿每条省界两侧各 3px 采样：必须是**这条边两侧那两个省**的颜色（或海色）。
 * 出现第三种颜色 = 颜色出界（这正是用户反复报的那个现象）。
 */
function checkBorderSides(buf, w, h, chains, scale, ox, oy, colorOf, seaRGB, borderRGB) {
  const eq = (c, d) => c[0] === d[0] && c[1] === d[1] && c[2] === d[2];
  let samples = 0;
  let bad = 0;
  let borderHit = 0;
  let fringe = 0;
  let fringeSamples = 0;
  for (const ch of chains) {
    const pts = ch.points;
    if (pts.length < 2) continue;
    const ca = ch.la >= 0 ? colorOf(ch.la) : seaRGB;
    const cb = ch.lb >= 0 ? colorOf(ch.lb) : seaRGB;
    const step = Math.max(1, Math.floor(pts.length / 20));
    // 跳过链两端（岔口）：那里本来就该出现第三省的颜色，不算出界
    for (let i = 2; i + 3 < pts.length; i += step) {
      const p = pts[i];
      const q = pts[i + 1];
      const mx = (p.x + q.x) / 2;
      const my = (p.y + q.y) / 2;
      let dx = q.x - p.x;
      let dy = q.y - p.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const nx = -dy;
      const ny = dx;
      for (const dist of [1, 3]) {
        for (const s of [1, -1]) {
          const wx = mx + nx * (dist / scale) * s;
          const wy = my + ny * (dist / scale) * s;
          const px = Math.round((wx - ox) * scale);
          const py = Math.round((wy - oy) * scale);
          if (px < 0 || py < 0 || px >= w || py >= h) continue;
          const k = (py * w + px) * 3;
          const got = [buf[k], buf[k + 1], buf[k + 2]];
          if (dist < 2) {
            // 1.5px 处必须是边界色（膨胀之后）；不是 = 填充色从边界缝里露出来了
            fringeSamples++;
            if (!eq(got, borderRGB)) fringe++;
            continue;
          }
          samples++;
          if (eq(got, borderRGB)) { borderHit++; continue; }
          if (!eq(got, ca) && !eq(got, cb)) bad++;
        }
      }
    }
  }
  return {
    samples,
    bad,
    borderHit,
    badPct: samples ? (bad / samples) * 100 : 0,
    fringe,
    fringeSamples,
    fringePct: fringeSamples ? (fringe / fringeSamples) * 100 : 0,
  };
}

/** 清针孔：把"被陆地完全包围的海色像素"填成邻域主色（1–2px 光栅化缝，不是真湖）。 */
function despeckleSea(buf, w, h, seaRGB) {
  const sea = (i) => buf[i * 3] === seaRGB[0] && buf[i * 3 + 1] === seaRGB[1] && buf[i * 3 + 2] === seaRGB[2];
  for (let pass = 0; pass < 3; pass++) {
    const vis = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let top = 0;
    const push = (i) => { if (!vis[i] && sea(i)) { vis[i] = 1; stack[top++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (top > 0) {
      const i = stack[--top];
      const x = i % w;
      const y = (i / w) | 0;
      if (x > 0) push(i - 1);
      if (x + 1 < w) push(i + 1);
      if (y > 0) push(i - w);
      if (y + 1 < h) push(i + w);
    }
    let changed = 0;
    for (let i = 0; i < w * h; i++) {
      if (vis[i] || !sea(i)) continue;
      // 8 邻域里出现最多的非海色
      const counts = new Map();
      const x = i % w;
      const y = (i / w) | 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (!ox && !oy) continue;
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (sea(j)) continue;
          const key = `${buf[j * 3]},${buf[j * 3 + 1]},${buf[j * 3 + 2]}`;
          counts.set(key, (counts.get(key) || 0) + 1);
        }
      }
      let best = null;
      let bestN = 0;
      for (const [k, n] of counts) if (n > bestN) { bestN = n; best = k; }
      if (!best) continue;
      const [r, g, b] = best.split(',').map(Number);
      buf[i * 3] = r;
      buf[i * 3 + 1] = g;
      buf[i * 3 + 2] = b;
      changed++;
    }
    if (!changed) break;
  }
}

/**
 * 边界膨胀 1px：整数 Bresenham 的 2px 笔有一侧只盖到 0..+1，另一侧填充色会露出 1px。
 * 向两侧各胀 1px（只覆盖非边界像素）→ 边界两侧各 1px 一定是边界色。
 * 产品侧用 Canvas 居中描边 + 抗锯齿，不需要这一手。
 */
function dilateBorder(buf, w, h, rgb) {
  const isB = (i) => buf[i * 3] === rgb[0] && buf[i * 3 + 1] === rgb[1] && buf[i * 3 + 2] === rgb[2];
  const src = [];
  for (let i = 0; i < w * h; i++) if (isB(i)) src.push(i);
  for (let k = 0; k < src.length; k++) {
    const i = src[k];
    const x = i % w;
    const y = (i / w) | 0;
    for (let oy = -1; oy <= 1; oy++) {
      const ny = y + oy;
      if (ny < 0 || ny >= h) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const nx = x + ox;
        if (nx < 0 || nx >= w) continue;
        const j = ny * w + nx;
        if (isB(j)) continue;
        buf[j * 3] = rgb[0];
        buf[j * 3 + 1] = rgb[1];
        buf[j * 3 + 2] = rgb[2];
      }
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
    ['provinceGen/polities.js', 'provinceGen/polities.js'],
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
  const { provinceAdjacency, growPolities, polityAdjacency } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'polities.js')).href);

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

  const t3b = Date.now();
  const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
  const pol = growPolities(padj, { count: POLITIES, rng: mulberry32(SEED + 2) });
  const polityColor = colorGraph(pol.count, polityAdjacency(padj, pol.polityOf));
  const tPolity = Date.now() - t3b;

  // 同色相邻 = 0（参考图最刺眼的一条：邻国撞色会读成同一个国家）
  let provSameColorAdj = 0;
  for (let p = 0; p < provinces.count; p++) {
    for (const q of padj[p]) if (q > p && coloring.color[p] === coloring.color[q]) provSameColorAdj++;
  }
  const pAdj = polityAdjacency(padj, pol.polityOf);
  let politySameColorAdj = 0;
  for (let a = 0; a < pol.count; a++) {
    for (const b of pAdj[a]) if (b > a && polityColor.color[a] === polityColor.color[b]) politySameColorAdj++;
  }

  // 势力面积/形心（标签落点与字号都用它；形心按省面积加权）
  const polityInfo = Array.from({ length: pol.count }, () => ({ area: 0, x: 0, y: 0 }));
  for (let p = 0; p < provinces.count; p++) {
    const k = pol.polityOf[p];
    if (k < 0) continue;
    const a = provinces.areaSum[p] || 0;
    const pi = polityInfo[k];
    pi.area += a;
    pi.x += provinces.centroids[p * 2] * a;
    pi.y += provinces.centroids[p * 2 + 1] * a;
  }
  for (const pi of polityInfo) {
    if (pi.area > 0) { pi.x /= pi.area; pi.y /= pi.area; }
  }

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
    polities: { ms: tPolity, stats: pol.stats, colors: polityColor.colors, sameColorAdj: politySameColorAdj },
    provinceSameColorAdj: provSameColorAdj,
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
      }
      const a = { x: 0, y: 0 };
      const b = { x: 0, y: 0 };
      for (const ch of borders.chains) {
        const pts = ch.points;
        for (let k = 0; k + 1 < pts.length; k++) {
          a.x = (pts[k].x - ox) * scale; a.y = (pts[k].y - oy) * scale;
          b.x = (pts[k + 1].x - ox) * scale; b.y = (pts[k + 1].y - oy) * scale;
          drawLineWide(buf, outW, outH, a, b, BORDER, 2);
        }
        if (ch.closed && pts.length > 2) {
          a.x = (pts[pts.length - 1].x - ox) * scale; a.y = (pts[pts.length - 1].y - oy) * scale;
          b.x = (pts[0].x - ox) * scale; b.y = (pts[0].y - oy) * scale;
          drawLineWide(buf, outW, outH, a, b, BORDER, 2);
        }
      }
      dilateBorder(buf, outW, outH, BORDER);
      despeckleSea(buf, outW, outH, SEA);
      writePpm(file, outW, outH, buf);
      return buf;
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
    const regionBuf = renderTo(regionFile, rScale, ox, oy, rw * rScale, rh * rScale);
    // 8× 局部：用来肉眼确认"颜色是否老实待在边界内"
    const zoomFile = PPM_OUT.replace(/\.ppm$/i, '') + '-zoom.ppm';
    const zScale = 8;
    const zw = 200;
    const zh = 125;
    const zx = ox + rw / 2 - zw / 2;
    const zy = oy + rh / 2 - zh / 2;
    renderTo(zoomFile, zScale, zx, zy, zw * zScale, zh * zScale);
    // 颜色出界直判：沿每条省界两侧 3px 采样，出现第三省颜色即计数
    const colorOfP = (p) => PALETTE[coloring.color[p] % PALETTE.length];
    const bleed = checkBorderSides(
      regionBuf, rw * rScale, rh * rScale, borders.chains, rScale, ox, oy, colorOfP, SEA, BORDER,
    );
    // 政治档：同国不画省界（HRE 参考图口径），只画国界；颜色按势力
    const polColorOf = (p) => PALETTE[polityColor.color[pol.polityOf[p]] % PALETTE.length];
    const renderPoliticalTo = (file, scale, ox, oy, outW, outH) => {
      const buf = new Uint8Array(outW * outH * 3);
      for (let i = 0; i < outW * outH; i++) {
        buf[i * 3] = SEA[0];
        buf[i * 3 + 1] = SEA[1];
        buf[i * 3 + 2] = SEA[2];
      }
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
        fillRings(buf, outW, outH, tr, polColorOf(p));
      }
      const a = { x: 0, y: 0 };
      const b = { x: 0, y: 0 };
      for (const ch of borders.chains) {
        const pa = ch.la >= 0 ? pol.polityOf[ch.la] : -1;
        const pb = ch.lb >= 0 ? pol.polityOf[ch.lb] : -1;
        if (pa === pb) continue;
        const pts = ch.points;
        for (let k = 0; k + 1 < pts.length; k++) {
          a.x = (pts[k].x - ox) * scale; a.y = (pts[k].y - oy) * scale;
          b.x = (pts[k + 1].x - ox) * scale; b.y = (pts[k + 1].y - oy) * scale;
          drawLineWide(buf, outW, outH, a, b, BORDER, 2);
        }
        if (ch.closed && pts.length > 2) {
          a.x = (pts[pts.length - 1].x - ox) * scale; a.y = (pts[pts.length - 1].y - oy) * scale;
          b.x = (pts[0].x - ox) * scale; b.y = (pts[0].y - oy) * scale;
          drawLineWide(buf, outW, outH, a, b, BORDER, 2);
        }
      }
      dilateBorder(buf, outW, outH, BORDER);
      despeckleSea(buf, outW, outH, SEA);
      writePpm(file, outW, outH, buf);
    };
    const polWorld = PPM_OUT.replace(/\.ppm$/i, '') + '-pol.ppm';
    const polRegion = PPM_OUT.replace(/\.ppm$/i, '') + '-pol-region.ppm';
    renderPoliticalTo(polWorld, 1, 0, 0, W, H);
    renderPoliticalTo(polRegion, rScale, ox, oy, rw * rScale, rh * rScale);

    // 标签规划（节点二）：区域档只放国名；放大档先放国名、再放省名（省名避开国名）
    const NAMES_POL = makeNameGen(SEED + 202, POLITY_SUFFIX);
    const NAMES_PROV = makeNameGen(SEED + 101, PROVINCE_SUFFIX);
    // 锚点 = 最大内切圆的圆心（离边界最远的格），不是形心；半径决定可用宽度
    const provNodeOf = new Int32Array(cells.count).fill(-1);
    const polNodeOf = new Int32Array(cells.count).fill(-1);
    for (let i = 0; i < cells.count; i++) {
      const lab = provinces.labels[i];
      if (lab < 0) continue;
      provNodeOf[i] = lab;
      polNodeOf[i] = pol.polityOf[lab];
    }
    const provAnchors = labelAnchors(cells, provNodeOf, provinces.count);
    const polAnchors = labelAnchors(cells, polNodeOf, pol.count);
    const anchorsOf = (anchors, k, fbX, fbY) => {
      const list = (anchors[k] || []).map((a) => ({
        x: cells.points[a.c * 2],
        y: cells.points[a.c * 2 + 1],
        d: a.d,
      }));
      return list.length ? list : [{ x: fbX, y: fbY, d: 0 }];
    };
    const polEntries = polityInfo.map((pi, k) => ({
      key: k,
      node: k,
      area: pi.area,
      anchors: anchorsOf(polAnchors, k, pi.x, pi.y),
    }));
    const provEntries = [];
    for (let p = 0; p < provinces.count; p++) {
      provEntries.push({
        key: p,
        node: p,
        area: provinces.areaSum[p] || 0,
        anchors: anchorsOf(provAnchors, p, provinces.centroids[p * 2], provinces.centroids[p * 2 + 1]),
      });
    }

    // 归属光栅（逐像素判据用）：省/势力各一张；世界/区域/放大三档各一套
    const provIdentity = Array.from({ length: provinces.count }, (_, i) => i);
    const worldProvRaster = rasterizeNodes(ringSet.rings, provIdentity, 1, 0, 0, W, H);
    const worldPolRaster = rasterizeNodes(ringSet.rings, pol.polityOf, 1, 0, 0, W, H);
    const regionProvRaster = rasterizeNodes(ringSet.rings, provIdentity, rScale, ox, oy, rw * rScale, rh * rScale);
    const regionPolRaster = rasterizeNodes(ringSet.rings, pol.polityOf, rScale, ox, oy, rw * rScale, rh * rScale);
    const zoomProvRaster = rasterizeNodes(ringSet.rings, provIdentity, zScale, zx, zy, zw * zScale, zh * zScale);
    const zoomPolRaster = rasterizeNodes(ringSet.rings, pol.polityOf, zScale, zx, zy, zw * zScale, zh * zScale);
    // 可见像素数 = 这个档位看得见的地盘；字号按它给（全局面积会给"只露一角的大国"过大字号）
    const withPx = (entries, px) => entries.map((e) => ({ ...e, areaPx: px[e.node] }));

    // ★ 一张 LOD 阶梯表（EU4 口径）：档位只决定**显示哪层/最多几个**，
    //   字号由连续函数给（同一个国跨档平滑变化）—— 不再有"20→30"那种跳变。
    const labelLodBand = (visible) => {
      if (visible > 800) return { name: 'world', showProvince: false, polityMaxCount: 32, provinceMaxCount: 0, provinceSize: 0 };
      if (visible > 250) return { name: 'region', showProvince: false, polityMaxCount: 60, provinceMaxCount: 0, provinceSize: 0 };
      if (visible > 60) return { name: 'province', showProvince: true, polityMaxCount: 40, provinceMaxCount: 120, provinceSize: 12 };
      return { name: 'local', showProvince: true, polityMaxCount: 30, provinceMaxCount: 200, provinceSize: 13 };
    };
    const politySizeFn = (px) => {
      const t = Math.max(0, Math.min(1, (Math.log10(Math.max(10, px)) - 2) / 2.2));
      return 12 + 18 * t;                       // 100px²→12；10 万px²→30（连续，无档位跳变）
    };
    const visibleProvinceCount = (px) => {
      let n = 0;
      for (let i = 0; i < px.length; i++) if (px[i] > 150) n++;
      return n;
    };
    const planView = (rProv, rPol, scale, ox2, oy2, outW, outH) => {
      const provPx = countVisible(rProv, provinces.count);
      const polPx = countVisible(rPol, pol.count);
      const visible = visibleProvinceCount(provPx);
      const band = labelLodBand(visible);
      const polities = planLabels(withPx(polEntries, polPx), {
        raster: rPol, scale, ox: ox2, oy: oy2, outW, outH,
        minAreaPx: band.name === 'world' ? 400 : 300,
        minSize: 12, maxSize: 30, sizeFn: politySizeFn,
        maxCount: band.polityMaxCount, letterSpacing: 0.08,
        nameOf: NAMES_POL,
      });
      const provincesOut = band.showProvince
        ? planLabels(withPx(provEntries, provPx), {
          raster: rProv, scale, ox: ox2, oy: oy2, outW, outH,
          minAreaPx: 1200, minSize: band.provinceSize, maxSize: band.provinceSize,
          sizeFn: () => band.provinceSize, maxCount: band.provinceMaxCount,
          nameOf: NAMES_PROV, avoid: boxesOf(polities),
        })
        : [];
      return { band: band.name, visible, polities, provinces: provincesOut };
    };

    const labelsWorld = planView(worldProvRaster, worldPolRaster, 1, 0, 0, W, H);
    const labelsRegion = planView(regionProvRaster, regionPolRaster, rScale, ox, oy, rw * rScale, rh * rScale);
    const labelsZoom = planView(zoomProvRaster, zoomPolRaster, zScale, zx, zy, zw * zScale, zh * zScale);

    const labelDir = path.dirname(PPM_OUT);
    const baseName = path.basename(PPM_OUT, '.ppm');
    const worldLabelFile = path.join(labelDir, `${baseName}-labels-world.json`);
    const regionLabelFile = path.join(labelDir, `${baseName}-labels-region.json`);
    const zoomLabelFile = path.join(labelDir, `${baseName}-labels-zoom.json`);
    fs.writeFileSync(worldLabelFile, JSON.stringify(labelsWorld, null, 1));
    fs.writeFileSync(regionLabelFile, JSON.stringify(labelsRegion, null, 1));
    fs.writeFileSync(zoomLabelFile, JSON.stringify(labelsZoom, null, 1));

    out.labels = {
      world: { band: labelsWorld.band, visible: labelsWorld.visible, polities: labelsWorld.polities.length },
      region: { band: labelsRegion.band, visible: labelsRegion.visible, polities: labelsRegion.polities.length },
      zoom: {
        band: labelsZoom.band,
        visible: labelsZoom.visible,
        polities: labelsZoom.polities.length,
        provinces: labelsZoom.provinces.length,
      },
      files: [worldLabelFile, regionLabelFile, zoomLabelFile],
    };

    out.image = {
      file: PPM_OUT,
      region: regionFile,
      zoom: zoomFile,
      political: polWorld,
      politicalRegion: polRegion,
      labelsWorld: worldLabelFile,
      labelsRegion: regionLabelFile,
      labelsZoom: zoomLabelFile,
      ms: Date.now() - t4,
      bleed,
    };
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
