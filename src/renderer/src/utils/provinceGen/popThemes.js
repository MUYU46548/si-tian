// utils/provinceGen/popThemes.js — 自然地理专题的数据层（2026-12-24；12-25 补柯本气候 / 群系 / 植被）
//
// 产出七张专题图的逐格数据 + 人口承载：
//   · soil          土壤类型（下标 = `utils/popThemeDefs.js#SOIL_TYPES`）
//   · soilFertility 肥力 0..100
//   · basin         流域编号（0 = 海；1..basinCount = 汇入同一出口的陆格）
//   · agri          农业潜力 0..100
//   · habitability  宜居度 0..100
//   · popCapacity   人口承载 0..100
//   · koppen        柯本气候带（下标 = `utils/popThemeDefs.js#KOPPEN_TYPES`；0 = 水/湖）
//   · veg           植被覆盖 0..100
//
// 口径来源：`build/round-1223-planetforge/manual-text.txt` A3–A9（竞品手册，只抄口径，
// 不复制源码 —— 竞品仓库是 PolyForm Noncommercial 1.0.0）。
//
// 两种入口：
//   · 生成时（`provinceGen/scenario.js`）：传 cells/terrain，拿最完整的坡度、河流、湖、流向；
//   · 重算派生（`store/geodataModules/scenarioEditing.js`）：只传 heightmap（h/grid/temp/prec/
//     biome/lakes），坡度与流向按网格现算。**同一份实现**，不另写第二套。
//
// 纯函数、确定性、无 DOM；输出 TypedArray（落盘由调用方 `plain()` 成普通数组）。

import { SOIL_KEYS, SOIL_FERTILITY, KOPPEN_KEYS } from '../popThemeDefs.js';
import { BIOME_KEYS } from '../heightMath.js';

const BIOME = Object.freeze({
  ocean: 0, hot_desert: 1, cold_desert: 2, savanna: 3, grassland: 4,
  tropical_seasonal: 5, temperate_deciduous: 6, tropical_rainforest: 7,
  temperate_rainforest: 8, taiga: 9, tundra: 10, glacier: 11, wetland: 12,
  mediterranean: 13, alpine: 14, beach: 15,
});

const SOIL = Object.freeze(
  SOIL_KEYS.reduce((acc, key, i) => { acc[key] = i; return acc; }, {}),
);

const KOPPEN = Object.freeze(
  KOPPEN_KEYS.reduce((acc, key, i) => { acc[key] = i; return acc; }, {}),
);

/** 各生物群系的植被覆盖基准（0..100；手册 A9「森林 / 草原 / 灌丛 / 荒漠裸岩」） */
const VEG_BASE = Object.freeze({
  ocean: 0, hot_desert: 4, cold_desert: 8, savanna: 36, grassland: 55,
  tropical_seasonal: 72, temperate_deciduous: 80, tropical_rainforest: 96,
  temperate_rainforest: 90, taiga: 70, tundra: 24, glacier: 0, wetland: 85,
  mediterranean: 46, alpine: 15, beach: 3,
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round1 = (v) => Math.round(v * 10) / 10;

/**
 * 柯本气候带 key（年值简化；2026-12-25）。
 *
 * 输入：年均温 `t`（°C）、湿度 `m`（0..1，与群系模型同一口径）、群系 key。
 * 判据与 `heightMath.classifyBiomeModel` 的阈值同源（A/B/C/D 的界线就是「温 × 湿」那几条），
 * 所以同一格在「柯本气候」与「生物群系」两张图上不会一个说沙漠一个说雨林。
 *
 * ⚠ 只有年值、没有月值：**未分 w/s 季节型**（柯本的夏干/冬干亚型判不了），
 *   只按温度带 × 湿度细分 —— 图例与图名都写「年值简化」。
 */
export function classifyKoppenKey(t, m, biomeKey) {
  if (biomeKey === 'glacier') return 'EF';
  if (biomeKey === 'alpine') return 'H';
  if (t < -10) return 'EF';
  if (t < 1.5) return 'ET';
  // B 干旱：湿度低于群系模型的「草原」线（0.22）/「荒漠」线（0.16）
  if (m < 0.16) return t >= 20 ? 'BWh' : 'BWk';
  if (m < 0.22) return t >= 20 ? 'BSh' : 'BSk';
  if (t >= 20) {
    if (m >= 0.62) return 'Af';
    if (m >= 0.42) return 'Am';
    return 'Aw';
  }
  if (t >= 13) {
    if (m < 0.27) return 'Cw';
    if (m < 0.42) return 'Csa';
    if (m < 0.68) return 'Cfa';
    return 'Cfb';
  }
  // 1.5 ≤ t < 13 → D 冷温带
  return m >= 0.46 ? 'Df' : 'Ds';
}

/** 取格心坐标（优先 cells.centroid，其次 grid.points） */
function makePointOf(cells, grid) {
  if (cells && cells.centroid && cells.points) {
    return (i) => {
      const x = Number(cells.centroid[i * 2]);
      const y = Number(cells.centroid[i * 2 + 1]);
      if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
      return { x: Number(cells.points[i * 2]) || 0, y: Number(cells.points[i * 2 + 1]) || 0 };
    };
  }
  const pts = grid && Array.isArray(grid.points) ? grid.points : [];
  return (i) => {
    const p = pts[i];
    if (Array.isArray(p)) return { x: Number(p[0]) || 0, y: Number(p[1]) || 0 };
    if (p && typeof p === 'object') return { x: Number(p.x) || 0, y: Number(p.y) || 0 };
    return { x: 0, y: 0 };
  };
}

/** 网格 8 邻接（只给“没有 cells”的重算路径用） */
function buildGridNeighbors(cols, rows) {
  const n = cols * rows;
  const out = new Array(n);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const list = [];
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
          list.push(nj * cols + ni);
        }
      }
      out[j * cols + i] = Int32Array.from(list);
    }
  }
  return out;
}

/** 坡度（0..1；与 `provinceGen/terrain.js` 同一公式：最陡下降 / 距离 / 2.2） */
function computeSlope(h, neighbors, pointOf, n) {
  const slope = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const nb = neighbors[i];
    if (!nb) continue;
    const p = pointOf(i);
    let best = 0;
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      const q = pointOf(j);
      const dist = Math.max(0.5, Math.hypot(q.x - p.x, q.y - p.y));
      const drop = (Number(h[i]) - Number(h[j])) / dist;
      if (drop > best) best = drop;
    }
    slope[i] = clamp(best / 2.2, 0, 1);
  }
  return slope;
}

/** 最陡下降流向（与 `provinceGen/terrain.js` 的汇流累加同一判据） */
function computeFlowTo(h, land, neighbors, n) {
  const flowTo = new Int32Array(n).fill(-1);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => (h[b] - h[a]) || (a - b));
  for (let k = 0; k < order.length; k++) {
    const c = order[k];
    if (land[c] !== 1) continue;
    const nb = neighbors[c];
    if (!nb) continue;
    let best = -1, bestDrop = 1e-6;
    for (let m = 0; m < nb.length; m++) {
      const j = nb[m];
      const drop = Number(h[c]) - Number(h[j]);
      if (drop > bestDrop) { bestDrop = drop; best = j; }
    }
    if (best >= 0) flowTo[c] = best;
  }
  return flowTo;
}

/** 连通块根（湖 / 平地；用于把同一出口的格子归成同一个流域） */
function componentRoots(mask, neighbors, n, sameHeight, height) {
  const root = new Int32Array(n).fill(-1);
  const seen = new Uint8Array(n);
  const stack = [];
  for (let s = 0; s < n; s++) {
    if (!mask[s] || seen[s]) continue;
    let min = s;
    stack.length = 0;
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const cur = stack.pop();
      if (cur < min) min = cur;
      const nb = neighbors[cur];
      if (!nb) continue;
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        if (!mask[j] || seen[j]) continue;
        if (sameHeight && Math.abs(Number(height[j]) - Number(height[cur])) > 1e-4) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    // 第二遍把整块写成同一个根（块小，代价可忽略）
    stack.length = 0;
    stack.push(s);
    seen[s] = 2;
    while (stack.length) {
      const cur = stack.pop();
      root[cur] = min;
      const nb = neighbors[cur];
      if (!nb) continue;
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        if (!mask[j] || seen[j] !== 1) continue;
        if (sameHeight && Math.abs(Number(height[j]) - Number(height[cur])) > 1e-4) continue;
        seen[j] = 2;
        stack.push(j);
      }
    }
  }
  return root;
}

/** 土壤分类（规则全部来自手册 A5 的口径；数据不足时按气候回退） */
function classifySoil(biome, temp, prec, slope, river, lake, h, seaLevel) {
  if (lake) return SOIL.none;
  const b = biome | 0;
  if (b === BIOME.glacier) return SOIL.ice;
  if (b === BIOME.alpine) return SOIL.mountain;
  if (b === BIOME.tundra) return SOIL.tundra;
  if (b === BIOME.wetland) return SOIL.peat;
  if (b === BIOME.hot_desert) return SOIL.desert;
  if (b === BIOME.cold_desert) return prec < 15 ? SOIL.desert : SOIL.chestnut;
  if (b === BIOME.savanna) return temp > 22 && prec > 45 ? SOIL.laterite : SOIL.chestnut;
  if (b === BIOME.tropical_seasonal) return prec > 55 ? SOIL.laterite : SOIL.chestnut;
  if (b === BIOME.tropical_rainforest) return SOIL.laterite;
  if (b === BIOME.taiga) return SOIL.podzol;
  if (b === BIOME.temperate_rainforest) return SOIL.brown;
  if (b === BIOME.temperate_deciduous) {
    return (temp > 4 && prec >= 35 && prec <= 70 && slope < 0.35) ? SOIL.chernozem : SOIL.brown;
  }
  if (b === BIOME.grassland) return temp > 5 && prec >= 30 ? SOIL.chernozem : SOIL.chestnut;
  if (b === BIOME.mediterranean) return prec < 35 ? SOIL.chestnut : SOIL.brown;
  if (b === BIOME.beach) return SOIL.alluvial;
  if (temp < 0) return SOIL.tundra;
  if (prec < 20) return SOIL.desert;
  if (temp > 20 && prec > 60) return SOIL.laterite;
  if (temp > 5 && prec > 35) return SOIL.brown;
  return SOIL.chestnut;
}

/**
 * 小流域合并：把面积最小的流域并入相邻最大流域，直到数量 ≤ maxBasins。
 *
 * 为什么需要：最陡下降把“每一条直接入海的小沟”都算成一个流域（实测 3840 陆格 →
 * 415 个流域），直接上色会是一地碎色块、调色板循环后相邻流域同色。手册 A6 要的是
 * “各大流域”的可读图面，所以小流域并入相邻大流域；出口类型/坐标保留主导流域的。
 * 合并只发生在**陆上相邻**的流域之间，岛屿/孤块不会被并到别处。
 */
function mergeBasins(basin, infoList, neighbors, n, maxBasins, areaOf) {
  const K = infoList.length;
  if (K <= 1 || K <= maxBasins) return { basin, basinInfo: infoList.slice().sort((a, b) => (b.area - a.area) || (a.id - b.id)) };
  const adj = Array.from({ length: K + 1 }, () => new Set());
  for (let i = 0; i < n; i++) {
    const a = basin[i] | 0;
    if (!a) continue;
    const nb = neighbors[i];
    if (!nb) continue;
    for (let k = 0; k < nb.length; k++) {
      const b = basin[nb[k]] | 0;
      if (b && b !== a) { adj[a].add(b); adj[b].add(a); }
    }
  }
  const parent = new Int32Array(K + 1);
  for (let i = 1; i <= K; i++) parent[i] = i;
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== x) { const p = parent[x]; parent[x] = r; x = p; }
    return r;
  };
  const alive = new Uint8Array(K + 1).fill(1);
  const area = new Float64Array(K + 1);
  const cells = new Int32Array(K + 1);
  const outletType = new Array(K + 1);
  const outletCell = new Int32Array(K + 1);
  const ox = new Float64Array(K + 1), oy = new Float64Array(K + 1);
  for (const info of infoList) {
    area[info.id] = info.area;
    cells[info.id] = info.cells;
    outletType[info.id] = info.outletType;
    outletCell[info.id] = info.outletCell;
    ox[info.id] = info.x;
    oy[info.id] = info.y;
  }
  let count = K;
  let guard = 0;
  const stuck = new Set();
  while (count > maxBasins && guard++ < K * 3) {
    let small = -1, smallArea = Infinity;
    for (let i = 1; i <= K; i++) {
      if (!alive[i] || find(i) !== i || stuck.has(i)) continue;
      if (area[i] < smallArea) { smallArea = area[i]; small = i; }
    }
    if (small < 0) break;
    let big = -1, bigArea = -1;
    for (const nb of adj[small]) {
      const r = find(nb);
      if (r === small || !alive[r]) continue;
      if (area[r] > bigArea) { bigArea = area[r]; big = r; }
    }
    if (big < 0) { stuck.add(small); continue; }
    parent[small] = big;
    alive[small] = 0;
    area[big] += area[small];
    cells[big] += cells[small];
    for (const nb of adj[small]) {
      const r = find(nb);
      if (r === big || r === small) continue;
      adj[r].delete(small);
      adj[r].add(big);
      adj[big].add(r);
    }
    adj[small].clear();
    adj[big].delete(small);
    count--;
  }

  const rootToNew = new Map();
  const newBasin = new Uint32Array(n);
  const newInfo = [];
  for (let i = 0; i < n; i++) {
    const b = basin[i] | 0;
    if (!b) continue;
    const root = find(b);
    let nid = rootToNew.get(root);
    if (!nid) {
      nid = newInfo.length + 1;
      rootToNew.set(root, nid);
      newInfo.push({
        id: nid, area: 0, cells: 0,
        outletType: outletType[root], outletCell: outletCell[root],
        x: ox[root], y: oy[root],
      });
    }
    newBasin[i] = nid;
    const info = newInfo[nid - 1];
    info.area += areaOf(i);
    info.cells += 1;
  }
  for (const info of newInfo) info.area = Math.round(info.area * 100) / 100;
  const basinInfo = newInfo.slice().sort((a, b) => (b.area - a.area) || (a.id - b.id));
  return { basin: newBasin, basinInfo };
}

/**
 * 生成 Pop/专题数据层。
 *
 * @param {object} o
 * @param {object} [o.cells] `buildCells` 产物（生成路径）
 * @param {object} [o.terrain] `buildTerrain` 产物（生成路径）
 * @param {ArrayLike<number>} [o.h] 高度（重算路径；缺省读 terrain.h）
 * @param {object} [o.grid] 高度图网格（重算路径；`{cellsX,cellsY,points,spacing}`）
 * @param {ArrayLike<number>} o.temp 逐格年均温（℃）
 * @param {ArrayLike<number>} o.prec 逐格年降水（0..100）
 * @param {ArrayLike<number>} o.biome 逐格群系下标
 * @param {Array<{cells:number[]}>} [o.lakes] 湖列表（重算路径用来还原湖格）
 * @param {ArrayLike<number>} [o.river] 逐格河流掩膜（重算路径可选）
 * @param {number} [o.seaLevel=20]
 * @param {number} [o.latitudeSpanDeg=120]
 * @param {number} [o.seed=7]
 * @returns {{soil:Uint8Array, soilFertility:Uint8Array, basin:Uint32Array,
 *   basinCount:number, basinInfo:Array<object>, agri:Uint8Array,
 *   habitability:Uint8Array, popCapacity:Uint8Array, stats:object}}
 */
export function buildPopThemes(o = {}) {
  const cells = o.cells || null;
  const terrain = o.terrain || null;
  const h = o.h || (terrain && terrain.h);
  const temp = o.temp;
  const prec = o.prec;
  const biome = o.biome;
  const empty = (reason) => {
    const n = h && h.length ? h.length : 0;
    return {
      soil: new Uint8Array(n), soilFertility: new Uint8Array(n),
      basin: new Uint32Array(n), basinCount: 0, basinInfo: [],
      agri: new Uint8Array(n), habitability: new Uint8Array(n), popCapacity: new Uint8Array(n),
      koppen: new Uint8Array(n), veg: new Uint8Array(n),
      stats: { reason, cells: n },
    };
  };
  if (!h || !h.length || !temp || !prec || !biome) return empty('missing-input');
  const n = h.length;
  if (temp.length < n || prec.length < n || biome.length < n) return empty('length-mismatch');
  // 湿度（0..1）：二维气候模型给的连续量；老数据/回退路径没有 → 由降水标尺反推（prec 100 ≈ 0.63）
  const moisture = o.moisture && o.moisture.length >= n ? o.moisture : null;

  const seaLevel = num(o.seaLevel, terrain && terrain.seaLevel != null ? terrain.seaLevel : 20);
  const span = Number.isFinite(Number(o.latitudeSpanDeg)) && Number(o.latitudeSpanDeg) > 0
    ? Number(o.latitudeSpanDeg) : 120;

  const grid = o.grid || (cells ? {
    cellsX: cells.cellsX, cellsY: cells.cellsY, spacing: cells.spacing,
    points: Array.from({ length: n }, (_, i) => [cells.points[i * 2], cells.points[i * 2 + 1]]),
  } : null);
  const cols = grid ? (grid.cellsX | 0) : 0;
  const rows = grid ? (grid.cellsY | 0) : 0;
  const pointOf = makePointOf(cells, grid);
  const neighbors = cells && cells.neighbors ? cells.neighbors
    : (cols > 1 && rows > 1 && cols * rows === n ? buildGridNeighbors(cols, rows) : null);
  if (!neighbors) return empty('no-neighbors');

  let width = cells && Number(cells.width) > 0 ? Number(cells.width) : 0;
  let height = cells && Number(cells.height) > 0 ? Number(cells.height) : 0;
  if (!(width > 0 && height > 0)) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const p = pointOf(i);
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    width = Number.isFinite(minX) ? Math.max(1, maxX - minX) : 1;
    height = Number.isFinite(minY) ? Math.max(1, maxY - minY) : 1;
  }
  const spacing = Number(cells && cells.spacing) > 0 ? Number(cells.spacing)
    : (grid && Number(grid.spacing) > 0 ? Number(grid.spacing) : 8);
  const fallbackArea = spacing * spacing;
  const areaOf = (i) => (cells && cells.area ? (Number(cells.area[i]) || fallbackArea) : fallbackArea);
  const maxBasins = Math.max(1, Math.min(255, Math.floor(Number(o.maxBasins) || 48)));

  const land = (terrain && terrain.land && terrain.land.length === n)
    ? terrain.land : (() => {
      const a = new Uint8Array(n);
      for (let i = 0; i < n; i++) a[i] = Number(h[i]) >= seaLevel ? 1 : 0;
      return a;
    })();
  const filled = (terrain && terrain.filled && terrain.filled.length === n) ? terrain.filled : h;
  const slope = (terrain && terrain.slope && terrain.slope.length === n)
    ? terrain.slope : computeSlope(h, neighbors, pointOf, n);
  const river = (terrain && terrain.river && terrain.river.length === n)
    ? terrain.river : (o.river && o.river.length === n ? o.river : new Uint8Array(n));
  const lake = (terrain && terrain.lake && terrain.lake.length === n)
    ? terrain.lake : (() => {
      const a = new Uint8Array(n);
      const lakes = Array.isArray(o.lakes) ? o.lakes : [];
      for (const lk of lakes) {
        if (!lk || !Array.isArray(lk.cells)) continue;
        for (const c of lk.cells) if (c >= 0 && c < n) a[c] = 1;
      }
      return a;
    })();

  // ── 离海格数（水源/海港用；海格 = 0）──────────────────────────────────────
  const coast = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) if (land[i] !== 1) { coast[i] = 0; queue[qt++] = i; }
  while (qh < qt) {
    const cur = queue[qh++];
    const nb = neighbors[cur];
    if (!nb) continue;
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      if (coast[j] >= 0) continue;
      coast[j] = coast[cur] + 1;
      queue[qt++] = j;
    }
  }

  // ── 流域：与汇流同一趟流向；湖/平地按连通块归到同一出口 ──────────────────
  const flowTo = (terrain && terrain.flowTo && terrain.flowTo.length === n)
    ? terrain.flowTo : computeFlowTo(filled, land, neighbors, n);
  const lakeRoot = componentRoots(lake, neighbors, n, false, filled);
  const flatMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (land[i] === 1 && lake[i] !== 1 && flowTo[i] < 0) flatMask[i] = 1;
  }
  const flatRoot = componentRoots(flatMask, neighbors, n, true, filled);

  const basin = new Uint32Array(n);
  const keyToId = new Map();
  const infoList = [];
  const outletKeyOf = (i) => {
    let cur = i;
    let guard = 0;
    while (flowTo[cur] >= 0 && guard++ < n) {
      const nxt = flowTo[cur];
      if (land[nxt] !== 1) { cur = nxt; return { key: cur, type: 'sea', cell: cur }; }
      cur = nxt;
      if (lake[cur] === 1) break;
    }
    if (land[cur] !== 1) return { key: cur, type: 'sea', cell: cur };
    if (lake[cur] === 1) {
      const root = lakeRoot[cur] >= 0 ? lakeRoot[cur] : cur;
      return { key: root, type: 'lake', cell: root };
    }
    if (flowTo[cur] < 0) {
      const root = flatRoot[cur] >= 0 ? flatRoot[cur] : cur;
      return { key: root, type: 'inland', cell: root };
    }
    return { key: cur, type: 'inland', cell: cur };
  };

  const soil = new Uint8Array(n);
  const soilFertility = new Uint8Array(n);
  const agri = new Uint8Array(n);
  const habitability = new Uint8Array(n);
  const popCapacity = new Uint8Array(n);
  const koppen = new Uint8Array(n);
  const veg = new Uint8Array(n);
  const soilCounts = new Array(SOIL_KEYS.length).fill(0);
  const koppenCounts = new Array(KOPPEN_KEYS.length).fill(0);
  let landCells = 0, lakeCells = 0, riverCells = 0;
  let sumFert = 0, sumAgri = 0, sumHab = 0, sumCap = 0, sumVeg = 0;

  for (let i = 0; i < n; i++) {
    if (land[i] !== 1) continue;
    landCells++;
    const p = pointOf(i);
    const lat = (0.5 - clamp(p.y / height, 0, 1)) * span;
    const t = num(temp[i], 0);
    const pr = num(prec[i], 0);
    const hh = num(h[i], seaLevel);
    const alt = clamp((hh - seaLevel) / Math.max(1, 100 - seaLevel), 0, 1);
    const sl = clamp(num(slope[i], 0), 0, 1);
    const isRiver = river[i] === 1;
    const isLake = lake[i] === 1;
    if (isRiver) riverCells++;
    if (isLake) {
      lakeCells++;
      continue;
    }
    // 湖泊邻格（水源加分）
    let lakeNear = false;
    const nb = neighbors[i];
    if (nb) {
      for (let k = 0; k < nb.length; k++) {
        if (lake[nb[k]] === 1) { lakeNear = true; break; }
      }
    }

    // ── 土壤 ──────────────────────────────────────────────────────────────
    let st = classifySoil(biome[i], t, pr, sl, isRiver, isLake, hh, seaLevel);
    if (isRiver && st !== SOIL.ice && st !== SOIL.tundra && sl < 0.75) st = SOIL.alluvial;
    if (alt < 0.08 && t > 0 && pr > 20 && st !== SOIL.ice) st = SOIL.alluvial;
    if (sl > 0.65 || alt > 0.85) {
      if (st !== SOIL.ice && st !== SOIL.mountain) st = SOIL.mountain;
    }
    soil[i] = st;
    soilCounts[st]++;

    // ── 肥力 ──────────────────────────────────────────────────────────────
    let fert = SOIL_FERTILITY[st] || 0;
    if (isRiver && st !== SOIL.ice && st !== SOIL.mountain) fert += 0.05;
    if (sl > 0.5) fert *= 1 - (sl - 0.5) * 0.8;
    if (t < -5 || t > 32) fert *= 0.8;
    fert = clamp(fert, 0, 1);
    soilFertility[i] = Math.round(fert * 100);

    // ── 柯本气候带（A3）：年温 + 湿度 + 群系 ──────────────────────────────
    const bKey = BIOME_KEYS[biome[i] | 0] || '';
    const moist = moisture ? clamp(num(moisture[i], 0), 0, 1) : clamp(pr / 158, 0, 1);
    const kIdx = KOPPEN[classifyKoppenKey(t, moist, bKey)] || 0;
    koppen[i] = kIdx;
    koppenCounts[kIdx]++;

    // ── 植被覆盖（A9）：群系基准 × 肥力 + 水源 − 坡度 ─────────────────────
    const vegBase = VEG_BASE[bKey] != null ? VEG_BASE[bKey] : 40;
    const vegVal = clamp(
      vegBase * (0.55 + 0.45 * fert) + (isRiver ? 6 : 0) + (lakeNear ? 3 : 0) - sl * 12,
      0, 100,
    );
    veg[i] = Math.round(vegVal);

    // ── 农业潜力（土壤肥力 + 积温 + 降水 + 坡度 + 海拔 + 水源）──────────────
    const tempSuit = Math.exp(-Math.pow((t - 15) / 14, 2));
    const precSuit = clamp((pr - 5) / 70, 0, 1);
    const slopeSuit = 1 - clamp(sl * 0.9, 0, 0.8);
    const altSuit = 1 - clamp(alt * 0.6, 0, 0.6);
    const waterBonus = (isRiver ? 0.08 : 0) + (lakeNear ? 0.04 : 0)
      + ((coast[i] >= 1 && coast[i] <= 2) ? 0.05 : 0);
    const agriVal = clamp(
      fert * (0.35 + 0.65 * tempSuit) * (0.35 + 0.65 * precSuit) * slopeSuit * altSuit * 1.25 + waterBonus,
      0, 1,
    );
    agri[i] = Math.round(agriVal * 100);

    // ── 宜居度（气候舒适 + 水源 + 地形 + 土壤；比农业更看舒适度）──────────
    const tempComfort = Math.exp(-Math.pow((t - 15) / 11, 2));
    const precComfort = clamp(1 - Math.abs(pr - 55) / 55, 0, 1);
    const climate = 0.55 * tempComfort + 0.45 * precComfort;
    const base = 0.1 + 0.55 * climate + 0.2 * fert;
    const habBonus = (isRiver ? 0.08 : 0) + (lakeNear ? 0.04 : 0)
      + ((coast[i] >= 1 && coast[i] <= 2) ? 0.06 : 0);
    const habVal = clamp(base * slopeSuit * altSuit + habBonus, 0, 1);
    habitability[i] = Math.round(habVal * 100);
    popCapacity[i] = Math.round(clamp(agriVal * 0.6 + habVal * 0.4, 0, 1) * 100);

    // ── 流域归属（同一出口 = 同一编号）────────────────────────────────────
    const outlet = outletKeyOf(i);
    let id = keyToId.get(outlet.key);
    if (!id) {
      id = infoList.length + 1;
      keyToId.set(outlet.key, id);
      const op = pointOf(outlet.cell);
      infoList.push({
        id, area: 0, cells: 0, outletType: outlet.type,
        outletCell: outlet.cell, x: round1(op.x), y: round1(op.y),
      });
    }
    basin[i] = id;
    const info = infoList[id - 1];
    info.area += areaOf(i);
    info.cells += 1;

    sumFert += fert; sumAgri += agriVal; sumHab += habVal; sumCap += popCapacity[i] / 100;
    sumVeg += vegVal / 100;
  }

  for (const info of infoList) info.area = Math.round(info.area * 100) / 100;
  const merged = mergeBasins(basin, infoList, neighbors, n, maxBasins, areaOf);
  const basinInfo = merged.basinInfo;
  const basinOut = merged.basin;
  const outletCounts = { sea: 0, lake: 0, inland: 0 };
  for (const info of basinInfo) {
    if (outletCounts[info.outletType] != null) outletCounts[info.outletType]++;
  }
  const denom = Math.max(1, landCells - lakeCells);
  return {
    soil, soilFertility, basin: basinOut, basinCount: basinInfo.length, basinInfo,
    agri, habitability, popCapacity,
    koppen, veg,
    stats: {
      cells: n, landCells, lakeCells, riverCells,
      basinCount: basinInfo.length, outletCounts,
      soilCounts,
      koppenCounts,
      // 各气候带占陆地面积比（%，按格数；图例与测试共用）
      koppenShare: koppenCounts.map((c) => Math.round((c / denom) * 1000) / 10),
      meanFertility: Math.round((sumFert / denom) * 1000) / 10,
      meanAgri: Math.round((sumAgri / denom) * 1000) / 10,
      meanHabitability: Math.round((sumHab / denom) * 1000) / 10,
      meanPopCapacity: Math.round((sumCap / denom) * 1000) / 10,
      meanVeg: Math.round((sumVeg / denom) * 1000) / 10,
    },
  };
}
