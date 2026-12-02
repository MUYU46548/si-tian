/**
 * heightMath.js — 高度图 / 温度 / 降水 / 生物群系 计算纯函数
 * 
 * 所有函数无副作用、无响应式依赖，可被 composable 和 Worker 复用。
 * 与 SITIAN_V2_BLUEPRINT.md §3.3 的派生规则一致。
 */

// 2026-12-02：二维气候模型（盛行风 / 水汽平流 / 地形雨 / Whittaker 群系）在文件末尾，
// 只在 `deriveLayers` 收到 lat+ocean 时启用；`deriveLayers(...,null,null)` 仍走下面的旧口径
// （逐字节不变，`test_terrain_params` c3 守着）。
// 🔴 本文件必须保持**零相对 import**：有单测用 data: URL 直接载入它（解析不了相对路径）。
export const SEA_LEVEL = 20;

// ── 温度 ──────────────────────────────────────────────
// 2026-11-08 重做（卡「气候模型没有干旱轴」）：旧口径 `30 - |lat|·0.6` 是线性，
//   27° 纬度只有 13.8℃ —— 现实里副热带年均 20–24℃，于是"又热又干"的格子在生成地形里
//   **一格都不存在**（hot_desert / savanna / 盐湖全部结构性不可达）。
//   现在改成**现实地球的纬向年均温表**（分段线性插值；抄的是实测曲线，不是拍脑袋的斜率）：
//     | 纬度   |  0  | 10  | 20  | 30   | 40 | 50  | 60  | 70  | 80   | 90   |
//     | 年均℃ |26.5 | 26  |24.5 |20.5  |14  | 8.5 | 1.5 | -8  | -17  | -25  |
//   高度惩罚不变（每升 1 个高度单位降 0.5℃；山高 55 单位 ≈ 降 27℃，与旧口径一致）。
export const LATITUDE_TEMP_TABLE = Object.freeze([
  [0, 26.5], [10, 26], [20, 24.5], [30, 20.5], [40, 14],
  [50, 8.5], [60, 1.5], [70, -8], [80, -17], [90, -25],
]);

/** 纬度 → 海平面处的年均温（℃）。表外按端点取值，不抛错。 */
export function baseTemperatureAtLatitude(latitude) {
  const l = Math.min(90, Math.abs(Number(latitude) || 0));
  const T = LATITUDE_TEMP_TABLE;
  for (let i = 0; i + 1 < T.length; i++) {
    const l0 = T[i][0], t0 = T[i][1], l1 = T[i + 1][0], t1 = T[i + 1][1];
    if (l <= l1) return t0 + (t1 - t0) * ((l - l0) / (l1 - l0));
  }
  return T[T.length - 1][1];
}

export function temperatureAtIndex(height, latitude) {
  // 基础温度：按纬度查表（赤道 26.5℃，两极 -25℃）
  const baseTemp = baseTemperatureAtLatitude(latitude);
  // 高度惩罚：海拔每升 1 个高度单位，降温 0.5℃
  const heightPenalty = Math.max(0, height - SEA_LEVEL) * 0.5;
  return baseTemp - heightPenalty;
}

// ── 降水 ──────────────────────────────────────────────
// 2026-11-08 重做（同一张卡）：旧口径只有"暖 60 / 冷 20 + 近海加分"，
//   暖区**最低也有 60** —— 判盐湖要 <40、热荒漠要 <25，暖区一个都够不着。
//   现在按现实的三圈环流补三条**纬度带**（其余部分保持原样，改动面最小）：
//     · 副热带高压带（≈20–35°）：下沉气流 → 沙漠带，最干；
//     · 赤道辐合带（≈0–13°）：上升气流 → 雨林带，最湿；
//     · 极地（≈75°）：冷 + 干（冷海水蒸发少），但冷区本来就由温度主导。
//   单位仍是 FMG 的 0…100 标尺，`lakes.js` 的门槛（<40）继续有效。
export const ARIDITY_BANDS = Object.freeze({
  subtropicalDrop: 0.66, subtropicalCenter: 27, subtropicalWidth: 10,
  polarDrop: 0.28, polarCenter: 75, polarWidth: 16,
  equatorialBoost: 0.12, equatorialWidth: 13,
  floor: 0.22, cap: 1.1,
});

/** 纬度 → 干湿因子（1 = 湿带、≈0.34 = 副热带沙漠带、极地下限 0.22） */
export function aridityFactorAtLatitude(latitude) {
  const l = Math.abs(Number(latitude) || 0);
  const B = ARIDITY_BANDS;
  const subtropical = Math.exp(-Math.pow((l - B.subtropicalCenter) / B.subtropicalWidth, 2));
  const polar = Math.exp(-Math.pow((l - B.polarCenter) / B.polarWidth, 2));
  const equatorial = Math.exp(-Math.pow(l / B.equatorialWidth, 2));
  const f = 1 - B.subtropicalDrop * subtropical - B.polarDrop * polar + B.equatorialBoost * equatorial;
  return Math.max(B.floor, Math.min(B.cap, f));
}

export function precipitationAtIndex(temperature, oceanDistance, latitude = 0) {
  const basePrecip = temperature > 0 ? 60 : 20;
  // 靠近海洋降水多（距离单位：网格步数）
  const oceanBonus = Math.max(0, 50 - oceanDistance * 2);
  // 纬度干旱轴：同一条海岸线上，27° 比赤道干一半以上（现实：撒哈拉 vs 亚马逊）
  const wet = (basePrecip + oceanBonus) * aridityFactorAtLatitude(latitude);
  return Math.max(0, Math.min(100, wet));
}

// ── 气候输入（P0-3，2026-10-25）─────────────────────────
// 🔴 为什么必须有它：`deriveLayers(h, pts, null, null)` 把纬度与离岸距离都当成 0/100 ——
//    温度只剩"赤道 30°C − 海拔惩罚"、降水只剩底噪，**群系于是只由高度决定**
//    （热带雨林与寒带针叶林会出现在同一个纬度上）。这不是参数不全，是气候层没有地理意义。
//    这里把两样补齐：纬度按网格行号线性给（北为上），离岸距离用**格数**的 BFS 距离。
//    两者都是网格的确定性函数 → 同高度图重复派生结果一致（P0-3 验收项）。
export const DEFAULT_LATITUDE_SPAN_DEG = 120;

/**
 * 网格 → 气候输入。
 * @param {number[]|Float32Array} heightmap
 * @param {{points:Array<[number,number]>, cellsX:number, cellsY:number}} grid
 * @param {{latitudeSpanDeg?:number}} [opts] 上下两端跨越的纬度（默认 120°，即 ±60°）
 * @returns {{lat:Float32Array|null, ocean:Float32Array|null, latitudeSpanDeg:number,
 *            maxOceanCells:number, reason?:string}}
 */
export function buildClimateInputs(heightmap, grid, opts = {}) {
  const n = heightmap ? heightmap.length : 0;
  const span = Number.isFinite(opts.latitudeSpanDeg) && opts.latitudeSpanDeg > 0
    ? Number(opts.latitudeSpanDeg)
    : DEFAULT_LATITUDE_SPAN_DEG;
  if (!n || !grid || !Array.isArray(grid.points) || grid.points.length !== n) {
    return { lat: null, ocean: null, latitudeSpanDeg: span, maxOceanCells: 0, reason: 'no-grid' };
  }
  const cols = grid.cellsX | 0;
  const rows = grid.cellsY | 0;
  if (!cols || !rows || cols * rows !== n) {
    return { lat: null, ocean: null, latitudeSpanDeg: span, maxOceanCells: 0, reason: 'grid-mismatch' };
  }
  // 纬度：第 0 行 = 北端（+span/2），最后一行 = 南端（−span/2）。与画布 y 向下一致。
  const lat = new Float32Array(n);
  for (let j = 0; j < rows; j++) {
    const t = rows === 1 ? 0.5 : j / (rows - 1);
    const v = (0.5 - t) * span;
    for (let i = 0; i < cols; i++) lat[j * cols + i] = v;
  }
  const oceanInfo = buildOceanDistanceCells(heightmap, cols, rows);
  return {
    lat,
    ocean: oceanInfo.dist,
    latitudeSpanDeg: span,
    maxOceanCells: oceanInfo.max,
    ...(oceanInfo.noOcean ? { reason: 'no-ocean' } : {}),
  };
}

/** 离岸距离（格数）：海格 = 0，陆格 = 到最近海格的 8 邻域 BFS 步数；全陆图给"很远" */
function buildOceanDistanceCells(heightmap, cols, rows) {
  const n = cols * rows;
  // ⚠️ 用 -1 当"未访问"：Float32/Int32 的默认 0 会和"海格距离 0"混为一谈 ——
  //    第一版就是因此把所有陆格当成海格跳过（距离全 0 → 降水处处吃满海洋奖励）。
  const dist = new Int32Array(n).fill(-1);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) {
    if (heightmap[i] < SEA_LEVEL) { dist[i] = 0; q[tail++] = i; }
  }
  if (!tail) {
    // 整张图都是陆地（没有海岸）：降水不该被"海边"奖励 —— 统一按很远处理
    const out = new Float32Array(n).fill(999);
    return { dist: out, max: 999, noOcean: true };
  }
  while (head < tail) {
    const cur = q[head++];
    const cj = Math.floor(cur / cols);
    const ci = cur - cj * cols;
    const nd = dist[cur] + 1;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const idx = nj * cols + ni;
        if (dist[idx] >= 0) continue;
        dist[idx] = nd;
        q[tail++] = idx;
      }
    }
  }
  let max = 0;
  for (let i = 0; i < n; i++) if (dist[i] > max) max = dist[i];
  return { dist: Float32Array.from(dist), max, noOcean: false };
}

// ── 生物群系分类 ───────────────────────────────────────
// 基于高度 + 温度 + 降水 → 13 种生物群系 key
export function classifyBiome(height, temperature, precipitation) {
  if (height < SEA_LEVEL) return 'ocean';
  // 2026-11-08：冰川改成真的够得着 —— 旧规则是 `height > 80`，而生成地形的高度上限只有
  // 70 出头（`height > 80` 永远不成立），于是 `glacier` 在生成地图里**一次都没出现过**。
  // 现在按温度判：低于 -15℃ = 冰盖（极地/高纬），-15…0℃ = 苔原（寒带），0℃ 以上才谈得上森林。
  if (height > 80 || temperature < -15) return 'glacier';
  if (temperature < 0) return 'tundra';
  if (temperature < 5 && precipitation < 30) return 'cold_desert';
  if (temperature > 20 && precipitation > 70) return 'tropical_rainforest';
  if (temperature > 20 && precipitation > 40) return 'tropical_seasonal';
  if (temperature > 20 && precipitation < 25) return 'hot_desert';
  // 温带雨林（2026-11-08）：旧规则里这一档**从来不会被返回**（13 种里第二个死档）——
  //   现实里它 = 凉 + 极湿（太平洋西北、智利南部、新西兰南岛），门槛按“温度 2–20℃ 且降水 >85”给。
  //   放在 `temperate_deciduous` 之前：同样 >50 的降水，更湿的那一头才是雨林。
  if (temperature > 2 && temperature <= 20 && precipitation > 85) return 'temperate_rainforest';
  if (temperature > 10 && precipitation > 50) return 'temperate_deciduous';
  if (temperature > 10 && precipitation < 30) return 'grassland';
  if (temperature > 10 && precipitation >= 30 && precipitation <= 50) return 'savanna';
  if (temperature > 5 && precipitation < 20) return 'cold_desert';
  if (height > 60) return 'taiga';
  return 'grassland';
}

// 生物群系 key → 显示色（与 ScenarioMap.vue BIOME_COLORS 一致）
export function biomeColor(biome) {
  const map = {
    ocean: '#2E86AB',
    hot_desert: '#E9C46A',
    cold_desert: '#B5B887',
    savanna: '#D2D082',
    grassland: '#C8D68F',
    tropical_seasonal: '#B6D95D',
    temperate_deciduous: '#29BC56',
    tropical_rainforest: '#7DCB35',
    temperate_rainforest: '#409C43',
    taiga: '#4B6B32',
    tundra: '#967847',
    glacier: '#D5E7EB',
    wetland: '#0B9131',
    // 2026-12-02（抄写清单 A4）：Whittaker 新增三档。**必须追加在末尾**，不能插队 ——
    // 前 13 个 key 的下标是 `heightmap.biome` 的落盘编码（`BIOME_KEYS` 顺序即编码）。
    mediterranean: '#B8AC60',
    alpine: '#9AA08C',
    beach: '#E3D3A3',
  };
  return map[biome] || '#bccda0';
}

// ── 笔刷衰减 ───────────────────────────────────────────
// 高斯软边缘：距笔刷中心 r 的相对距离 t = r/radius → 强度系数
export function brushFalloff(radius, dist) {
  if (dist >= radius) return 0;
  const t = dist / radius;
  // 高斯衰减（σ = 0.5 使边缘柔和）
  return Math.exp(-(t * t) / (2 * 0.5 * 0.5));
}

/**
 * 湖泊工具的**平底高度**（2026-10-27，SP-1025 语义）：真实湖面是平的。
 * 权重 1（盆心）→ 18（水下 2 档），权重 0（边缘）→ 19（浅缘）；统一低于海平面 20。
 * 单一实现：行星笔刷与剧本底图笔刷都调它（`unit/test_lake_height.js`）。
 */
export function lakeHeightForWeight(weight) {
  const w = Number.isFinite(weight) ? Math.max(0, Math.min(1, weight)) : 0;
  return 18 + Math.round(1 - w);
}

// ── 高度图重算 ─────────────────────────────────────────
// 给定全量高度图 + 纬度/海洋距离，返回派生图层
export function deriveLayers(heightmap, gridPoints, latitudeFn, oceanDistFn) {
  // 2026-12-02（抄写清单 A3/A4）：lat + ocean 都在时走二维气候模型
  // （盛行风 / 水汽平流 / 地形雨 / Whittaker 群系）。模型还原不出「按行恒定纬度」
  // 的网格时返回 null，下面照旧走旧口径 —— 不把一维输入硬当二维算。
  if (latitudeFn && oceanDistFn) {
    const modeled = deriveClimateLayers(heightmap, gridPoints, latitudeFn, oceanDistFn, {
      seaLevel: SEA_LEVEL,
      temperatureAtIndex,
      biomeKeyIndex,
    });
    if (modeled) return modeled;
  }

  const n = heightmap.length;
  const temp = new Float32Array(n);
  const prec = new Float32Array(n);
  const biome = new Uint8Array(n);
  const BIOME_OCEAN = 0;
  
  for (let i = 0; i < n; i++) {
    const h = heightmap[i];
    const lat = latitudeFn ? latitudeFn(gridPoints[i], i) : 0;
    const ocean = oceanDistFn ? oceanDistFn(gridPoints[i], i) : 100;
    const t = temperatureAtIndex(h, lat);
    const p = precipitationAtIndex(t, ocean, lat);
    temp[i] = t;
    prec[i] = p;
    biome[i] = h < SEA_LEVEL ? BIOME_OCEAN : biomeIndex(h, t, p);
  }
  
  return { temperature: temp, precipitation: prec, biome };
}

// 生物群系 key → Uint8 编码（用于 TypedArray）；与 BIOME_KEYS 顺序严格对应
// ⚠️ 这是**落盘编码**：新增档只能追加在末尾，0–12 的顺序一个字都不能动
//    （2026-12-02 追加 mediterranean / alpine / beach；wetland 仍是 12，test_21 的笔刷判据在用）。
export const BIOME_KEYS = [
  'ocean', 'hot_desert', 'cold_desert', 'savanna', 'grassland',
  'tropical_seasonal', 'temperate_deciduous', 'tropical_rainforest',
  'temperate_rainforest', 'taiga', 'tundra', 'glacier', 'wetland',
  'mediterranean', 'alpine', 'beach',
];

export function biomeIndex(height, temperature, precipitation) {
  const key = classifyBiome(height, temperature, precipitation);
  const idx = BIOME_KEYS.indexOf(key);
  return idx >= 0 ? idx : 0;
}

// 生物群系 key → 编码下标（笔刷写入用）
export function biomeKeyIndex(key) {
  const idx = BIOME_KEYS.indexOf(key);
  return idx >= 0 ? idx : 0;
}

export function biomeKeyFromIndex(idx) {
  return BIOME_KEYS[idx] || 'ocean';
}

// ── 平滑滤波 ───────────────────────────────────────────
// 3x3 均值平滑（用于"双击平滑"操作）
export function smoothHeightmap(heightmap, grid, radius = 1) {
  const pts = grid.points;
  const n = heightmap.length;
  const out = new Float32Array(n);
  const spacing = grid.spacing || 14.4;
  const cellR = Math.ceil(radius);
  
  for (let i = 0; i < n; i++) {
    const [cx, cy] = pts[i];
    let sum = 0, count = 0;
    for (let j = 0; j < n; j++) {
      const [px, py] = pts[j];
      const dx = px - cx, dy = py - cy;
      if (Math.abs(dx) < spacing * cellR && Math.abs(dy) < spacing * cellR) {
        sum += heightmap[j];
        count++;
      }
    }
    out[i] = count > 0 ? sum / count : heightmap[i];
  }
  return out;
}

// ── 河流生成 ───────────────────────────────────────────
// 沿高度梯度从高向低追踪（简化版：每个 >60 高度点找最低邻居流向海洋）
export function generateRivers(heightmap, grid) {
  const pts = grid.points;
  const n = heightmap.length;
  const rivers = [];
  const visited = new Set();
  
  // 找到所有高地起点（高度 > 60）
  const sources = [];
  for (let i = 0; i < n; i++) {
    if (heightmap[i] > 60) sources.push(i);
  }
  
  for (const src of sources) {
    if (visited.has(src)) continue;
    const river = [src];
    let current = src;
    let steps = 0;
    while (heightmap[current] >= SEA_LEVEL && steps < 200) {
      visited.add(current);
      const [cx, cy] = pts[current];
      let lowest = -1, lowestH = heightmap[current];
      for (let j = 0; j < n; j++) {
        if (j === current) continue;
        const [px, py] = pts[j];
        const d = Math.hypot(px - cx, py - cy);
        if (d < (grid.spacing || 14.4) * 1.5 && heightmap[j] < lowestH) {
          lowestH = heightmap[j];
          lowest = j;
        }
      }
      if (lowest < 0) break; // 局部最低点
      river.push(lowest);
      current = lowest;
      steps++;
    }
    if (river.length > 3) rivers.push(river);
  }
  
  return rivers;
}

// ══════════════════════════════════════════════════════════════════════════
// 二维气候模型（2026-12-02，抄写清单 A3/A4）
//
// 🔴 为什么并进本文件而不是单独 `climateModel.js`：`heightMath.js` 必须保持**零相对 import** ——
//    多个 Node 单测用 `data:text/javascript;base64,...` 直接载入它（`test_hand_edits` 等），
//    data: URL 解析不了相对路径（ERR_UNSUPPORTED_RESOLVE_REQUEST）。拆文件很干净，但会让
//    这些用例当场红；所以模型留在这里，`heightMath` 仍是“拷源码就能跑”的纯模块。
// ══════════════════════════════════════════════════════════════════════════
/** 海平面（与 heightMath.SEA_LEVEL 同口径；这里保留默认值避免循环 import） */
export const CLIMATE_SEA_LEVEL = 20;

/** 1 个高度单位 = 多少米（高度 20..70 → 0..5000m） */
export const METERS_PER_HEIGHT_UNIT = 100;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => clamp(v, 0, 1);

/**
 * 纬度 → 盛行风方向。
 * @returns {number} +1 = 风自西向东吹（西风带）；-1 = 风自东向西吹（信风 / 极地东风）
 *
 * 口径（与 OC 一致）：<30° 信风（向东岸吹）、30–60° 西风（向西岸吹）、>60° 极地东风。
 * 注意这里返回的是**风的去向**：-1 表示水汽从东往西输送，所以东岸是迎风岸。
 */
export function windDirectionAtLatitude(latitude) {
  const l = Math.abs(Number(latitude) || 0);
  if (l < 30) return -1;
  if (l < 60) return 1;
  return -1;
}

/**
 * 把「一维高度图 + 逐格纬度」切成行。
 *
 * `buildClimateInputs` 的纬度是**按行**给的（同一条纬线上所有格同值），这里据此还原
 * `{rows, width}`；还原不出来（行宽不齐 / 纬度不是按行恒定 / 只有 1 行）就返回 null，
 * 调用方回落旧口径 —— 宁可少一层模型，也不要把一维输入当成二维瞎算。
 *
 * @param {number} n
 * @param {Array<[number, number]>|object|null} gridPoints
 * @param {(pt:any, i:number)=>number} latitudeFn
 * @returns {{rows:Array<{start:number,end:number,lat:number}>, width:number}|null}
 */
export function groupRowsByLatitude(n, gridPoints, latitudeFn) {
  if (!n || typeof latitudeFn !== 'function') return null;
  const at = (i) => latitudeFn(gridPoints ? gridPoints[i] : undefined, i);
  const rows = [];
  let start = 0;
  let lat = at(0);
  if (!Number.isFinite(lat)) return null;
  for (let i = 1; i <= n; i++) {
    const next = i < n ? at(i) : NaN;
    if (i === n || next !== lat) {
      rows.push({ start, end: i, lat });
      start = i;
      lat = next;
    }
  }
  if (rows.length < 2) return null;
  const width = rows[0].end - rows[0].start;
  if (width < 2) return null;
  for (const row of rows) {
    if (row.end - row.start !== width) return null;
    if (!Number.isFinite(row.lat)) return null;
  }
  if (rows.length * width !== n) return null;
  return { rows, width };
}

/** 3×3 盒式模糊，可重复若干遍（OC 用两遍；这里只按行/列各扫一次实现） */
function boxBlurN(src, width, height, passes) {
  let current = src;
  for (let p = 0; p < passes; p++) {
    const tmp = new Float32Array(current.length);
    const out = new Float32Array(current.length);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let count = 0;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          sum += current[row + nx];
          count += 1;
        }
        tmp[row + x] = sum / count;
      }
    }
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          sum += tmp[ny * width + x];
          count += 1;
        }
        out[row + x] = sum / count;
      }
    }
    current = out;
  }
  return current;
}

/**
 * Whittaker 温×湿查表（外加海岸 / 湿地 / 高山修正）。
 *
 * @param {number} h 高度（0..100，海平面 20）
 * @param {number} temperature ℃
 * @param {number} moisture 0..1（由毫米降水归一，见 deriveClimateLayers）
 * @param {number} oceanDist 到海岸的格数（只有海洋；河湖不算，避免“黄色描边”）
 * @param {{seaLevel?:number}} [opts]
 * @returns {string} heightMath.BIOME_KEYS 里的 key
 */
export function classifyBiomeModel(h, temperature, moisture, oceanDist, opts = {}) {
  const seaLevel = Number.isFinite(opts.seaLevel) ? opts.seaLevel : CLIMATE_SEA_LEVEL;
  const elevM = (h - seaLevel) * METERS_PER_HEIGHT_UNIT;
  const moist = clamp01(Number(moisture) || 0);
  const coast = Number.isFinite(oceanDist) ? oceanDist : 999;
  let key;

  // 阈值按**司天自己的高度分布**校准（不是照搬 OC 的米数）：
  //   司天合成地形的陆格中位高度 ≈ 48（p10 34 / p90 64），若按 OC 的 3000m（h=50）判高山，
  //   近一半陆地会变 alpine，热荒漠/稀树草原全被它吃掉。这里把高山线抬到 4000m（h=60）、
  //   雪线 6000m；海岸沙滩放宽到 150m（h=21.5）—— 否则只剩「20.18 以下」那一条几乎不存在的边。
  // 只有真正的海岸才给沙色：河岸 / 湖岸不给（OC 作者注释：“避免黄色描边”）。
  if (elevM < 150 && coast < 3.2) {
    key = 'beach';
  } else if (temperature < -18 || (elevM > 7000 && temperature < -12)) {
    key = 'glacier';
  } else if (elevM > 6000 || temperature < -12) {
    key = 'glacier';
  } else if (elevM > 4000) {
    key = 'alpine';
  } else if (temperature < 1.5) {
    key = 'tundra';
  } else if (temperature < 8) {
    key = moist > 0.46 ? 'taiga' : 'tundra';
  } else if (temperature < 13) {
    if (moist > 0.68) key = 'temperate_rainforest';
    else if (moist > 0.4) key = 'temperate_deciduous';
    else if (moist > 0.22) key = 'grassland';
    else key = 'cold_desert';
  } else if (temperature < 20) {
    if (moist > 0.7) key = 'temperate_rainforest';
    else if (moist > 0.42) key = 'temperate_deciduous';
    else if (moist > 0.27) key = 'mediterranean';
    else if (moist > 0.16) key = 'grassland';
    else key = 'cold_desert';
  } else if (moist > 0.62) {
    key = 'tropical_rainforest';
  } else if (moist > 0.42) {
    key = 'tropical_seasonal';
  } else if (moist > 0.22) {
    key = 'savanna';
  } else {
    key = 'hot_desert';
  }

  // 低洼、湿润、靠水 = 湿地；不覆盖海滩与高山。
  if (key !== 'beach' && elevM < 300 && moist > 0.62 && coast < 7) {
    key = 'wetland';
  }
  if (key === 'beach' && (elevM > 220 || moist > 0.55)) {
    key = moist > 0.55 ? 'wetland' : 'grassland';
  }
  return key;
}

/**
 * 二维气候派生（温度 / 降水 0..100 / 湿度 0..1 / 群系 key）。
 *
 * @param {ArrayLike<number>} heightmap
 * @param {Array<[number,number]>|object|null} gridPoints
 * @param {(pt:any, i:number)=>number} latitudeFn
 * @param {(pt:any, i:number)=>number|null} oceanDistFn
 * @param {{seaLevel?:number, temperatureAtIndex:(h:number, lat:number)=>number,
 *          biomeKeyIndex?:(key:string)=>number}} opts
 * @returns {{temperature:Float32Array, precipitation:Float32Array,
 *            moisture:Float32Array, biome:Uint8Array}|null}
 */
export function deriveClimateLayers(heightmap, gridPoints, latitudeFn, oceanDistFn, opts = {}) {
  const n = heightmap ? heightmap.length : 0;
  if (!n) return null;
  const tempAt = opts.temperatureAtIndex;
  if (typeof tempAt !== 'function') return null;
  const grouped = groupRowsByLatitude(n, gridPoints, latitudeFn);
  if (!grouped) return null;
  const { rows, width } = grouped;
  const seaLevel = Number.isFinite(opts.seaLevel) ? opts.seaLevel : CLIMATE_SEA_LEVEL;
  const keyIndex = typeof opts.biomeKeyIndex === 'function' ? opts.biomeKeyIndex : () => 0;
  // 海洋水汽衰减尺度：OC 上游是 3072 格宽的世界图，用固定 85 格；司天的底图常见 40–300 格，
  // 固定 85 会让「离海 20 格」仍算海边（整块大陆都湿，荒漠造不出来）。这里按图宽缩放到
  // 约 12% 图宽（下限 8 格）—— 半张图宽的内陆一定干，海岸 1–3 格仍接近 1。
  const marineDecay = Math.max(8, width * 0.12);

  const temperature = new Float32Array(n);
  const precipitation = new Float32Array(n);
  const moisture = new Float32Array(n);
  const mm = new Float32Array(n);
  const carried = new Float32Array(n);
  let prevRow = new Float32Array(width);

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const lat = row.lat;
    const windX = windDirectionAtLatitude(lat);
    const startX = windX > 0 ? 0 : width - 1;
    const endX = windX > 0 ? width : -1;
    const rowCarried = new Float32Array(width);
    let m = 0.88;

    for (let x = startX; x !== endX; x += windX) {
      const i = row.start + x;
      const h = heightmap[i];
      const ocean = h < seaLevel;
      const dist = typeof oceanDistFn === 'function'
        ? Number(oceanDistFn(gridPoints ? gridPoints[i] : undefined, i))
        : 100;
      const safeDist = Number.isFinite(dist) ? Math.max(0, dist) : 100;
      const marine = Math.exp(-safeDist / marineDecay);

      // 温度：沿用司天已有的纬度表 + 高度惩罚；海洋热惯性 +1.1℃；>5200m 额外 −0.002/m。
      let t = tempAt(h, lat);
      if (!Number.isFinite(t)) t = 0;
      if (ocean) t += 1.1;
      else if (h > seaLevel + 52) t -= (h - seaLevel - 52) * 0.2;
      temperature[i] = t;

      const evap = clamp((t + 12) / 42, 0.1, 1);

      if (ocean) {
        m = Math.max(m * 0.995, 0.55 + evap * 0.45);
        mm[i] = 120 + evap * 900 + marine * 500;
        carried[i] = m;
        rowCarried[x] = m;
        continue;
      }

      // 地形雨 / 雨影：与上风 2 格比高度（跨 2 格才像“坡面”，1 格噪声太大）。
      const up2 = x - windX * 2;
      const up1 = x - windX;
      let upElev = h;
      if (up2 >= 0 && up2 < width) upElev = heightmap[row.start + up2];
      else if (up1 >= 0 && up1 < width) upElev = heightmap[row.start + up1];
      const rise = h - upElev;
      const orographic = clamp(rise / 6.2, 0, 1); // 620m / 100m 每单位
      const lee = clamp(-rise / 6.2, 0, 1);

      // 上风方向的水汽平流；跨行混合避免完全笔直的干湿带。
      const crossRow = prevRow[x] * 0.1;
      m = Math.max(m * 0.991, 0.38 + marine * 0.55 + crossRow);
      let rain = m * (0.018 + orographic * 0.43 + marine * 0.105);
      rain *= 0.56 + evap * 0.62;
      rain -= lee * m * 0.015;
      rain = clamp(rain, 0.003, 0.5);
      m = clamp(m - rain * 0.8 + 0.003, 0.08, 1);

      mm[i] = Math.max(45, 120 + rain * 4250 + marine * 500);
      carried[i] = m;
      rowCarried[x] = m;
    }
    prevRow = rowCarried;
  }

  // 两遍 3×3 平滑（与 OC 同口径；去掉单格锯齿，保留山脉走向）。
  const smoothed = boxBlurN(mm, width, rows.length, 2);
  for (let i = 0; i < n; i++) {
    precipitation[i] = clamp((smoothed[i] - 120) / 13.0, 0, 100);
    moisture[i] = clamp01((smoothed[i] - 110) / 2050);
  }

  const biome = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const h = heightmap[i];
    if (h < seaLevel) {
      biome[i] = keyIndex('ocean');
      continue;
    }
    const dist = typeof oceanDistFn === 'function'
      ? Number(oceanDistFn(gridPoints ? gridPoints[i] : undefined, i))
      : 100;
    const key = classifyBiomeModel(h, temperature[i], moisture[i], Number.isFinite(dist) ? dist : 999, { seaLevel });
    biome[i] = keyIndex(key);
  }

  return { temperature, precipitation, moisture, biome };
}
