// utils/provinceHitIndex.js — 省份命中的**空间索引**（2026-10-23，第 1 件 1-a）
//
// ── 为什么要有这一层（实测，不是猜）────────────────────────────────────────
// `findProvinceAt` 原来是**全表线性扫描**：从数组末尾往前，逐个省 `pointInProvince`。
// 真实 200 省底图上实测 **20.4ms/次**；而“涂归属”每落一个采样点要查 **5 个偏移**，
// 于是一次 mousemove 固定付 **96.9ms**（帧统计里 p95 117ms、72/222 帧 >50ms）。
// 20ms 不是射线法慢（单省只要 0.10ms），是**每次都要把 200 个省的环重新分配 + 重新判嵌套**：
//   `pointInProvince` → `provinceRings`（新建包装对象）+ `ringSigns`（又要遍历环判嵌套）。
//
// 这一层做两件事，语义**逐字节不变**：
//   ① 建索引时把每个省的“环 + 嵌套符号 + 包围盒”算一次，热循环里直接复用；
//   ② 均匀网格按包围盒投放候选，查询只测落在同一格里的那 1~3 个省。
// 判定本身仍然只走 `pointInProvince`（同一个函数，见它的 cached 参数）——**没有第二套绕数规则**。
//
// ⚠️ 语义必须与 `findProvinceAt` 完全一致（回归里 `test_79` 的“命中自顶向下”守这条）：
//   · **数组靠后的省盖在上面** → 候选按原始下标**降序**逐个测，返回第一个命中的；
//   · 没有有效环的省**整省跳过**（`provinceRings` 为空）；
//   · 洞真的点不中、飞地真的点得中（绕数规则在 `pointInProvince` 里）。
//
// ⚠️ 索引按 `terrain` **数组引用**缓存（见 `createProvinceHitCache`）：本仓每次几何写入都会
//    换新数组（`setTerrain` / `updateProvincesBatch`），所以"引用没变 = 几何没变"成立，
//    不需要任何手工失效点。这与 `coincidentIndexFor` / 骨架索引是同一条纪律。
//
// 2026-12-21（卡 `1219-反馈0532` 续作）：300 省真实项目上首建索引实测 ~175ms（177,809 点 ×
//   `isValidRing` + `bbox` + 嵌套符号），而它是**第一次点击/拖动松手**时在 `onCanvasClick` →
//   `findProvinceAt` 里惰性同步建的 —— 用户看到的是“拖完手一松卡一下”（实机 DRAG 312ms 长任务）。
//   解法：新增**分块版** `buildProvinceHitIndexChunked` + 缓存 `warm/scheduleWarm`，在进图首帧
//   完成后用空闲片在后台把索引建好（每片 ≤ 6ms 让出事件循环）；交互路径的 `get()` 仍保留同步
//   兜底（语义不变）。分块结果与同步实现同一份 `entryOfProvince`/`makeHitGrid`/`placeEntryInGrid`。

import { pointInProvince, provinceRings, ringSigns } from './provinceShape';

/** 单省包围盒覆盖超过这么多格 → 进"巨型"表，每查都测（避免一次建索引把格子撑爆） */
const HUGE_CELLS = 1024;
/** 网格总格数上限（防御性：畸形数据下也不会建出百万格） */
const MAX_CELLS = 200000;
/** 后台预热每片预算（ms）：片与片之间让出事件循环，避免把 175ms 做成一个长任务 */
const WARM_BUDGET_MS = 6;

const nowMs = () => (typeof performance !== 'undefined' && performance && typeof performance.now === 'function'
  ? performance.now() : Date.now());
const defaultYield = () => new Promise((resolve) => setTimeout(resolve, 0));

const bboxOfPoints = (rings) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings) {
    for (const p of r.points) {
      const x = Number.isFinite(p && p.x) ? p.x : (Array.isArray(p) ? p[0] : NaN);
      const y = Number.isFinite(p && p.y) ? p.y : (Array.isArray(p) ? p[1] : NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
};

/** 单省 → 索引条目（环 + 嵌套符号 + 包围盒）；无有效环/无包围盒的省返回 null（与旧实现同口径） */
function entryOfProvince(list, i) {
  const prov = list[i];
  const rings = provinceRings(prov);
  if (!rings.length) return null;
  const signs = ringSigns(prov);
  const bbox = bboxOfPoints(rings);
  if (!bbox) return null;
  return { index: i, prov, rings, signs, bbox };
}

function growUnion(union, bbox) {
  return union
    ? {
      minX: Math.min(union.minX, bbox.minX), minY: Math.min(union.minY, bbox.minY),
      maxX: Math.max(union.maxX, bbox.maxX), maxY: Math.max(union.maxY, bbox.maxY),
    }
    : { ...bbox };
}

/** 建网格容器（entries 已按顺序算好；空表/无环都走这里拿到同样的 stats 形状） */
function makeHitGrid(list, entries, union, opts) {
  const stats = { provinces: list.length, indexed: entries.length, cells: 0, buildMs: 0 };
  if (!entries.length) return { grid: null, cells: new Map(), huge: [], stats };

  // ── ② 网格：目标每格 ~targetPerCell 个省（按面积摊）─────────────────────
  const targetPerCell = Math.max(1, opts.targetPerCell || 4);
  const spanX = Math.max(union.maxX - union.minX, 1e-6);
  const spanY = Math.max(union.maxY - union.minY, 1e-6);
  let cell = (Number.isFinite(opts.cell) && opts.cell > 0)
    ? opts.cell                                     // 用例/调参可显式指定格边
    : Math.sqrt((spanX * spanY) / Math.max(1, entries.length / targetPerCell));
  cell = Math.max(cell, Math.max(spanX, spanY) / 512, 1e-6);
  let cols = Math.max(1, Math.ceil(spanX / cell));
  let rows = Math.max(1, Math.ceil(spanY / cell));
  while (cols * rows > MAX_CELLS) {                   // 防御：格太密就整格放大
    cell *= 2;
    cols = Math.max(1, Math.ceil(spanX / cell));
    rows = Math.max(1, Math.ceil(spanY / cell));
  }
  return { grid: { minX: union.minX, minY: union.minY, cell, cols, rows }, cells: new Map(), huge: [], stats };
}

/** 把单个省的包围盒投放到网格格子里（太大就进"巨型"表）；同步/分块共用这一份 */
function placeEntryInGrid(e, entries, grid, cells, huge) {
  const { bbox } = entries[e];
  const c0 = Math.max(0, Math.floor((bbox.minX - grid.minX) / grid.cell));
  const c1 = Math.min(grid.cols - 1, Math.floor((bbox.maxX - grid.minX) / grid.cell));
  const r0 = Math.max(0, Math.floor((bbox.minY - grid.minY) / grid.cell));
  const r1 = Math.min(grid.rows - 1, Math.floor((bbox.maxY - grid.minY) / grid.cell));
  const covered = (c1 - c0 + 1) * (r1 - r0 + 1);
  if (!(covered > 0) || covered > HUGE_CELLS) { huge.push(e); return; }
  for (let ry = r0; ry <= r1; ry++) {
    for (let cx = c0; cx <= c1; cx++) {
      const key = ry * grid.cols + cx;
      const arr = cells.get(key);
      if (arr) arr.push(e); else cells.set(key, [e]);
    }
  }
}

/**
 * 给一张省份表建命中索引。
 *
 * @param {Array} terrain 省份数组（顺序 = 绘制顺序，靠后的盖在上面）
 * @param {{targetPerCell?:number}} [opts]
 * @returns {{
 *   terrain:Array, entries:Array, cells:Map<number, number[]>, huge:number[],
 *   grid: {minX:number,minY:number,cell:number,cols:number,rows:number}|null,
 *   stats: {provinces:number, indexed:number, cells:number, buildMs:number}
 * }}
 */
export function buildProvinceHitIndex(terrain, opts = {}) {
  const t0 = nowMs();
  const list = Array.isArray(terrain) ? terrain : [];
  const entries = [];
  let union = null;

  // ── ① 每个省算一次“环 + 嵌套符号 + 包围盒”────────────────────────────
  for (let i = 0; i < list.length; i++) {
    const e = entryOfProvince(list, i);
    if (!e) continue;
    entries.push(e);
    union = growUnion(union, e.bbox);
  }

  const { grid, cells, huge, stats } = makeHitGrid(list, entries, union, opts);
  if (!entries.length) {
    stats.buildMs = +(nowMs() - t0).toFixed(2);
    return { terrain: list, entries, cells, huge, grid, stats };
  }

  // ── ③ 按包围盒投放（覆盖到的每一格都放）；太大就进"巨型"表 ──────────────
  for (let e = 0; e < entries.length; e++) placeEntryInGrid(e, entries, grid, cells, huge);

  stats.cells = cells.size;
  stats.buildMs = +(nowMs() - t0).toFixed(2);
  return { terrain: list, entries, cells, huge, grid, stats };
}

/**
 * `buildProvinceHitIndex` 的**分块版**（2026-12-21）：同一份条目/网格/投放逻辑，
 * 只是每片预算（默认 6ms）到了就 `await yieldFn()` 让出事件循环。
 * 结果与同步版逐项一致（索引结构、命中语义全部同一份 `hitProvince`）。
 *
 * @param {Array} terrain
 * @param {{targetPerCell?:number, budgetMs?:number, yieldFn?:()=>Promise<void>|void, shouldStop?:()=>boolean}} [opts]
 * @returns {Promise<object|null>} shouldStop 触发时返回 null（不污染缓存）
 */
export async function buildProvinceHitIndexChunked(terrain, opts = {}) {
  const t0 = nowMs();
  const list = Array.isArray(terrain) ? terrain : [];
  const yieldFn = typeof opts.yieldFn === 'function' ? opts.yieldFn : defaultYield;
  const budget = Number.isFinite(opts.budgetMs) ? Math.max(0, opts.budgetMs) : WARM_BUDGET_MS;
  const shouldStop = typeof opts.shouldStop === 'function' ? opts.shouldStop : null;
  const stopped = () => !!(shouldStop && shouldStop());
  const entries = [];
  let union = null;
  let mark = nowMs();

  for (let i = 0; i < list.length; i++) {
    if (stopped()) return null;
    const e = entryOfProvince(list, i);
    if (e) { entries.push(e); union = growUnion(union, e.bbox); }
    if (nowMs() - mark >= budget) {
      await yieldFn();
      mark = nowMs();
      if (stopped()) return null;
    }
  }

  const { grid, cells, huge, stats } = makeHitGrid(list, entries, union, opts);
  if (!entries.length) {
    stats.buildMs = +(nowMs() - t0).toFixed(2);
    return { terrain: list, entries, cells, huge, grid, stats };
  }

  await yieldFn();
  mark = nowMs();
  for (let e = 0; e < entries.length; e++) {
    if (stopped()) return null;
    placeEntryInGrid(e, entries, grid, cells, huge);
    if (nowMs() - mark >= budget) {
      await yieldFn();
      mark = nowMs();
    }
  }

  stats.cells = cells.size;
  stats.buildMs = +(nowMs() - t0).toFixed(2);
  return { terrain: list, entries, cells, huge, grid, stats };
}

/**
 * 查一个点命中哪个省 —— **与 `findProvinceAt` 逐字节同义**。
 *
 * @returns {object|null} 命中的省份对象（terrain 里的原引用）；没命中返回 null
 */
export function hitProvince(index, x, y) {
  if (!index || !Number.isFinite(x) || Number.isFinite(y) === false) return null;
  const { entries, grid } = index;
  if (!entries.length) return null;
  if (!grid) return null;
  if (x < grid.minX || y < grid.minY) return null;
  const cx = Math.floor((x - grid.minX) / grid.cell);
  const cy = Math.floor((y - grid.minY) / grid.cell);
  if (cx < 0 || cy < 0 || cx >= grid.cols || cy >= grid.rows) return null;

  const inCell = index.cells.get(cy * grid.cols + cx);
  // 候选 = 本格 + 巨型表；按**原始下标降序**（靠后的盖在上面），第一个命中的赢
  const cand = [];
  if (inCell) for (const e of inCell) cand.push(e);
  if (index.huge.length) for (const e of index.huge) cand.push(e);
  // 去重（同一个省可能既在本格又在巨型表？不会；但巨型表可能与本格重叠，防御性去重）
  const picked = cand.length > 1 ? Array.from(new Set(cand)) : cand;
  picked.sort((a, b) => entries[b].index - entries[a].index);

  for (const e of picked) {
    const ent = entries[e];
    const { bbox } = ent;
    if (x < bbox.minX || x > bbox.maxX || y < bbox.minY || y > bbox.maxY) continue;
    if (pointInProvince(x, y, ent.prov, ent)) return ent.prov;
  }
  return null;
}

/**
 * 按 `terrain` **引用**缓存的索引句柄（组件侧用这一个，不要自己 new）。
 * 本仓每次几何写入都会换新数组引用 → 引用变 = 几何变 = 重建；
 * 引用没变就直接复用（零失效点）。
 *
 * 2026-12-21 增：`warm(terrain)` / `scheduleWarm(terrain)` / `cancelWarm()` —— 后台分块预热。
 * 交互路径的 `get()` 仍是同步实现（缓存命中秒回；没预热到就当场建，语义不变）。
 */
export function createProvinceHitCache() {
  let cached = { terrain: null, index: null };
  let warmToken = 0;
  let warmTimer = null;

  function clearWarmTimer() {
    if (warmTimer != null) {
      try { clearTimeout(warmTimer); } catch (_) { /* noop */ }
      warmTimer = null;
    }
  }

  async function warm(terrain, opts = {}) {
    if (!Array.isArray(terrain)) return null;
    if (cached.terrain === terrain && cached.index) return cached.index;
    const token = ++warmToken;
    const stop = opts.shouldStop;
    const index = await buildProvinceHitIndexChunked(terrain, {
      ...opts,
      shouldStop: () => token !== warmToken || (typeof stop === 'function' && !!stop()),
    });
    if (!index || token !== warmToken) return null;
    cached = { terrain, index };
    return index;
  }

  /** 下一拍（或 delayMs 后）在后台把 terrain 的索引建好；同缓存只保留一个待跑任务 */
  function scheduleWarm(terrain, opts = {}) {
    clearWarmTimer();
    warmToken += 1;                         // 让上一轮还在跑的分块预热作废
    if (!Array.isArray(terrain)) return;
    if (cached.terrain === terrain && cached.index) return;
    const delay = Math.max(0, Number(opts.delayMs) || 0);
    warmTimer = setTimeout(() => {
      warmTimer = null;
      warm(terrain, opts).catch(() => {});
    }, delay);
  }

  function cancelWarm() {
    warmToken += 1;
    clearWarmTimer();
  }

  return {
    /** 取当前 terrain 的索引（必要时重建） */
    get(terrain) {
      if (!Array.isArray(terrain)) return null;
      if (cached.terrain === terrain && cached.index) return cached.index;
      clearWarmTimer();                     // 旧地形的待跑定时预热也一起取消（别在同步建完后回写旧索引）
      warmToken += 1;                       // 同步建了新地形 → 旧地形还在跑的预热作废
      const index = buildProvinceHitIndex(terrain);
      cached = { terrain, index };
      return index;
    },
    warm,
    scheduleWarm,
    cancelWarm,
    /** 当前缓存状态（诊断/用例） */
    stats() {
      return cached.index ? { ...cached.index.stats, cached: true } : { cached: false };
    },
    /** 丢弃缓存（换底图等场景；正常路径靠引用失效，不需要它） */
    clear() { cancelWarm(); cached = { terrain: null, index: null }; },
  };
}
