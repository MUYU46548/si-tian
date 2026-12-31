// galaxy/generator.js —— 星图生成器（正式产品路径，2026-12-27 起；前身是 2026-11-02 的示例星系原型；
// 整包移植自原型 SP-1025 `core/generator.ts` + `topology.ts` + `metrics.ts`）
// 2026-12-27：命名风格 cn / translit / prefix（独立 nameRng，不动几何与航道）、星域名按风格生成、
// 产物带正式来源标记 GENERATED_TAG / GENERATED_BY（toSiTianEntities）。
//
// 为什么要有它：司天一直只在“用户已有数据”上套美术（4 个星域 / 10 颗星），而原型的银河观感来自
// `generateGalaxy()` —— 盘/螺旋采样 × 120 节点 × kNN 航道 × 量化自验。没有这一步，密度差一个数量级，
// 怎么调颜色都不像（2026-11-02 对照群星截图后确认）。
//
// 本模块是**纯函数**（无 DOM、无 store、无 Vue），Node 可直接测：
//   generateGalaxy(params) → { nodes, edges, regions, metrics, report, params }
//   toSiTianEntities(gen, opts) → { domains, galaxies, lanes }（司天的 star_domain / galaxy / 航道形状）
//
// 移植纪律：**公式与常量一字不改**（`sampleShape` 的 u^1.4 / 对数螺线、kNN 的 k 随 cap 缩放、
// 环边预算 n/6、切分圆内才阻挡的 Gabriel 判据…）。改了就等于又抄成自己的版本。
// 例外（2026-12-26，观感返工）：① `growRegions` 改加权 Voronoi（旧 Prim 会滚雪球成 49/19/5/3）；
// ② `toSiTianEntities` 改成把整片银河归一化到银河盘内（不再按 760 间距放大到 ±3300）。
// 两条都是为了让示例星系读起来像群星 `星域视图1` 的连续版图，生成器的自验指标（重叠/度/连通）未动。
//
// 种子只走注入的 mulberry32；生成是原子的（调用方一条 undo 收掉）。

import { sampleDomainShape, FACTION_PALETTE } from '../utils/galaxyLayout.js';
import { TRANSLIT_NAMES } from './translitLexicon.js';

// ────────────────────────────────────────────────────────────────────────────
// 一、确定性随机（原型 core/prng.ts 逐行移植）
// ────────────────────────────────────────────────────────────────────────────

/**
 * 生成器版本（2026-12-29 · G1）：写进 genParams.genVersion，防日后升级导致“同 seed 同参”重生成出不同图。
 *   1 = 2026-12-27 首版（3 形态 disc/spiral/ring · 自建音译音节池）
 *   2 = 2026-12-29 G1（形态 6 种 + OFMP 音译词库，见 translitLexicon.js；`genVersion` 进 genParams）
 *   3 = 2026-12-30 G4（形态 8 基础 / 群星 10 种口径 + 航道密度 edgeDensity；旧参数同 seed 仍同图）
 *   4 = 2026-12-31 势力版图：新增 `factionCount`（默认 8）—— 生成时把星系按权重分给若干势力
 *       （可跨星域，独立随机流不消费主 rng → 星位 / 星名 / 星域 / 航道与 v3 同 seed 逐字节不变），
 *       星域仍是行政区（clusterCount 不改）。
 * 改了几何 / 命名算法就 +1；旧世界回显 genParams 时能看出当年是哪个版本。
 */
export const GEN_VERSION = 4;

/** 银河形态（2026-12-29 G1 起 6 种；2026-12-30 G4 加 wheel / spokes → 8 种基础形态；`arms` 只对 spiral 有意义） */
export const GEN_SHAPES = ['disc', 'spiral', 'ring', 'elliptical', 'barred', 'starburst', 'wheel', 'spokes'];

/**
 * 群星口径的 10 种银河形态（G4）：椭圆 / 2·3·4·6 臂旋涡 / 环 / 棒旋 / 星爆 / 车轮 / 轮辐。
 * 旋涡按臂数算 4 种（`shape: 'spiral'` + `arms: 2/3/4/6`）——工坊下拉直接列这 10 项；
 * `disc`（盘状）是司天自带形态，不进这 10 项（下拉里另列一项）。
 */
export const GEN_SHAPE_CHOICES = [
  { key: 'elliptical', shape: 'elliptical', arms: 0, label: '椭圆' },
  { key: 'spiral2', shape: 'spiral', arms: 2, label: '2 臂旋涡' },
  { key: 'spiral3', shape: 'spiral', arms: 3, label: '3 臂旋涡' },
  { key: 'spiral4', shape: 'spiral', arms: 4, label: '4 臂旋涡' },
  { key: 'spiral6', shape: 'spiral', arms: 6, label: '6 臂旋涡' },
  { key: 'ring', shape: 'ring', arms: 0, label: '环带' },
  { key: 'barred', shape: 'barred', arms: 0, label: '棒旋' },
  { key: 'starburst', shape: 'starburst', arms: 0, label: '星爆' },
  { key: 'wheel', shape: 'wheel', arms: 0, label: '车轮' },
  { key: 'spokes', shape: 'spokes', arms: 0, label: '轮辐' },
];

/** (shape, arms) → 上面 10 项里的 key；不在 10 项里（disc / 1·5 臂旋涡）返回 ''（工坊显示“自定义”） */
export function shapeChoiceKey(shape, arms) {
  const s = shape || 'disc';
  if (s === 'spiral') {
    const hit = GEN_SHAPE_CHOICES.find((c) => c.shape === 'spiral' && c.arms === Number(arms));
    return hit ? hit.key : '';
  }
  const hit = GEN_SHAPE_CHOICES.find((c) => c.key === s);
  return hit ? hit.key : '';
}

/** mulberry32：32 位种子 → [0,1) 均匀分布 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 原型 Rng 的最小等价物（next / range / int / pick / gauss / shuffle） */
export class Rng {
  constructor(seed) { this.next01 = mulberry32(seed); }
  next() { return this.next01(); }
  range(min, max) { return min + (max - min) * this.next01(); }
  int(n) { return Math.floor(this.next01() * n); }
  pick(arr) { return arr[this.int(arr.length)]; }
  /** Box–Muller 近似：四枚均匀数叠加中心化（原型就是这么写的，别改成真高斯） */
  gauss(mu, sigma) {
    const u = this.next01() + this.next01() + this.next01() + this.next01() - 2;
    return mu + sigma * u * 1.732;
  }
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }
}

// ────────────────────────────────────────────────────────────────────────────
// 二、参数与常量（原型 presetParams / INTERIOR_RHO / ROOT_RHO_MAX）
// ────────────────────────────────────────────────────────────────────────────

/** 生成盘的世界尺寸（司天画布以 (0,0) 为心；原型是 1600×1000 的正坐标世界） */
export const GEN_WORLD = { width: 1800, height: 1400 };

/** 势力腹地占椭圆盘的比例；超过它的是“未探索边域”（不属于任何势力） */
export const INTERIOR_RHO = 0.7;
/** 形态模板的根候选上限（根铺在腹地内圈，保证势力质心不越判据线） */
export const ROOT_RHO_MAX = 0.45;

/**
 * 四组预设（与原型同参数；A=群星观感默认档；D=千星档，参数同 `probe_galaxy_scale.mjs` 的 1000 星档）。
 * `edgeDensity`（G4 航道密度）：1 = 按 edgeDegreeCap 原样；0.5×–2.75× 按倍率缩放度上限；'full' = 满载。
 */
export function presetParams(group = 'A') {
  const base = { clusterSpread: 150, minDistance: 30, margin: 80, shape: 'spiral', arms: 3, edgeDensity: 1, factionCount: 8 };
  if (group === 'B') return { ...base, seed: 20261024, nodeCount: 30, clusterCount: 1, edgeRule: 'knn', edgeDegreeCap: 3 };
  if (group === 'C') return { ...base, seed: 20261024, nodeCount: 300, clusterCount: 8, edgeRule: 'degree', edgeDegreeCap: 8 };
  if (group === 'D') return { ...base, seed: 20261024, nodeCount: 1000, clusterCount: 12, edgeRule: 'knn', edgeDegreeCap: 6, minDistance: 10, clusterSpread: 80 };
  return { ...base, seed: 20261024, nodeCount: 120, clusterCount: 4, edgeRule: 'knn', edgeDegreeCap: 5 };
}

/**
 * 航道密度的**唯一**换算口（G4 · 群星 0.5×–2.75×–Full）：把度上限按倍率缩放。
 *   · 缺省 / 1×：原样（同 seed 同参数与旧版逐字节一致）；
 *   · 0.5–2.75：round(edgeDegreeCap × 倍率)，夹在 1~32；
 *   · 'full'：上限拉到 32（所有候选里按长度贪心，满载）。
 */
export function effectiveDegreeCap(p) {
  const base = Math.max(1, Math.floor(p.edgeDegreeCap));
  const d = p.edgeDensity;
  if (d === 'full' || d === 'Full' || d === 'FULL') return 32;
  const x = Number(d);
  if (!Number.isFinite(x) || x <= 0) return base;
  return Math.min(32, Math.max(1, Math.round(base * x)));
}

/** 参数校验（原型 validateParams 的同口径，只改报错前缀） */
export function validateParams(p) {
  const shape = p.shape || 'disc';
  const checks = [
    [Number.isInteger(p.seed), 'seed 必须是整数'],
    [Number.isInteger(p.nodeCount) && p.nodeCount >= 1 && p.nodeCount <= 2000, 'nodeCount 必须是 1~2000 的整数'],
    [Number.isInteger(p.clusterCount) && p.clusterCount >= 1 && p.clusterCount <= p.nodeCount, 'clusterCount 必须是 1~nodeCount 的整数'],
    [p.clusterSpread > 0, 'clusterSpread 必须 > 0'],
    [p.minDistance > 0, 'minDistance 必须 > 0'],
    [p.edgeRule === 'knn' || p.edgeRule === 'degree', 'edgeRule 必须是 knn 或 degree'],
    [Number.isInteger(p.edgeDegreeCap) && p.edgeDegreeCap >= 1 && p.edgeDegreeCap <= 32, 'edgeDegreeCap 必须是 1~32 的整数'],
    [p.edgeDensity == null || p.edgeDensity === 'full' || (typeof p.edgeDensity === 'number' && Number.isFinite(p.edgeDensity) && p.edgeDensity >= 0.5 && p.edgeDensity <= 2.75),
      'edgeDensity 必须是 0.5~2.75 的倍率或 full'],
    [p.factionCount == null || (Number.isInteger(p.factionCount) && p.factionCount >= 1 && p.factionCount <= p.nodeCount),
      'factionCount 必须是 1~nodeCount 的整数'],
    [p.margin >= 0 && p.margin * 2 < GEN_WORLD.width && p.margin * 2 < GEN_WORLD.height, 'margin 过大，生成区域为空'],
    [GEN_SHAPES.includes(shape), `shape 必须是 ${GEN_SHAPES.join(' / ')}`],
    [p.namingStyle == null || NAMING_STYLES.includes(p.namingStyle), 'namingStyle 必须是 cn / translit / prefix'],
  ];
  for (const [ok, msg] of checks) if (!ok) throw new Error(`生成参数非法：${msg}`);
}

// ────────────────────────────────────────────────────────────────────────────
// 三、区域生长（原型 core/territory.ts 的 growRegions / factionWeights）
// ────────────────────────────────────────────────────────────────────────────

/** 每势力权重：[0.8, 1.35]，种子确定 —— 大树 claim 更远，版图不对称 */
export function factionWeights(count, rng) {
  return Array.from({ length: count }, () => 0.8 + rng.next() * 0.55);
}

/** 贪心 max-min 选根：第一根取最靠盘心的，之后每次取离已选根最远的 */
function pickRoots(nodes, count, rng, rootRhoMax) {
  const pool = nodes.filter((n) => n.rho <= rootRhoMax);
  if (!pool.length) return [];
  pool.sort((a, b) => a.rho - b.rho || String(a.id).localeCompare(String(b.id)));
  const roots = [pool[0]];
  while (roots.length < count && roots.length < pool.length) {
    let best = null;
    let bestD = -1;
    for (const n of pool) {
      if (roots.includes(n)) continue;
      const d = Math.min(...roots.map((r) => Math.hypot(r.x - n.x, r.y - n.y))) * (1 + (rng.next() - 0.5) * 0.05);
      if (d > bestD) { bestD = d; best = n; }
    }
    if (!best) break;
    roots.push(best);
  }
  return roots;
}

/** 加权 Voronoi 分区（2026-12-26）：每个节点归给“离它最近的势力根（按权重微调）”。
 *
 * 旧实现是加权 Prim 生长（每个腹地节点归给离它最近的**已归属节点**所属势力）：
 * 一旦某家多占一颗星，它对剩余节点的距离就更近 → 滚雪球。seed 20261024 实测 49 / 19 / 5 / 3，
 * 第三星域独吞半个盘面，示例星系完全不像群星 `星域视图1` 的“几家连续版图拼满银河”。
 * 改成到根的加权距离后，四家各占 26~33 颗、版图相邻共享边界（权重只做轻微不对称）。
 */
export function growRegions(nodes, factionCount, weights, rng, interiorRho, rootRhoMax = ROOT_RHO_MAX) {
  const roots = pickRoots(nodes, factionCount, rng, rootRhoMax);
  const rootFaction = [];
  roots.forEach((r, idx) => {
    const faction = idx < factionCount ? idx : 0;
    rootFaction.push({ id: r.id, faction, x: r.x, y: r.y, w: weights[faction] });
  });
  const factionOf = new Map();
  for (const n of nodes) {
    let bestFaction = 0;
    let bestCost = Infinity;
    for (const a of rootFaction) {
      const cost = Math.hypot(a.x - n.x, a.y - n.y) / Math.pow(a.w || 1, 0.35);
      if (cost < bestCost) { bestCost = cost; bestFaction = a.faction; }
    }
    if (rootFaction.length) factionOf.set(n.id, bestFaction);
  }
  void interiorRho;
  return { factionOf, roots: rootFaction.map(({ id, faction }) => ({ id, faction })) };
}

// ────────────────────────────────────────────────────────────────────────────
// 四、航道网络（原型 core/topology.ts 逐段移植）
// ────────────────────────────────────────────────────────────────────────────

class UnionFind {
  constructor() { this.parent = new Map(); }
  find(a) {
    let root = this.parent.get(a) ?? a;
    if (root !== a) { root = this.find(root); this.parent.set(a, root); }
    return root;
  }
  add(a) { if (!this.parent.has(a)) this.parent.set(a, a); }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

const pairKey = (a, b) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

function candidatesKnn(nodes, k) {
  const pairs = new Map();
  for (const a of nodes) {
    const order = nodes
      .filter((b) => b !== a)
      .map((b) => ({ b, d: Math.hypot(a.x - b.x, a.y - b.y) }))
      .sort((p, q) => p.d - q.d)
      .slice(0, k);
    for (const { b, d } of order) {
      const key = pairKey(a.id, b.id);
      if (!pairs.has(key)) pairs.set(key, [a.id < b.id ? a.id : b.id, a.id < b.id ? b.id : a.id, d]);
    }
  }
  return [...pairs.values()];
}

function candidatesGabriel(nodes) {
  const out = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const r = d / 2;
      let blocked = false;
      for (const c of nodes) {
        if (c === a || c === b) continue;
        if (Math.hypot(c.x - mx, c.y - my) < r - 1e-9) { blocked = true; break; }
      }
      if (!blocked) out.push([a.id, b.id, d]);
    }
  }
  return out;
}

/** Tarjan 割点（迭代式）：拿掉后图会碎裂的节点 = 航道咽喉 */
export function articulationNodeIds(ids, pairs) {
  const adj = new Map();
  for (const id of ids) adj.set(id, []);
  for (const [a, b] of pairs) { adj.get(a)?.push(b); adj.get(b)?.push(a); }
  const disc = new Map();
  const low = new Map();
  const result = new Set();
  let timer = 0;
  for (const start of ids) {
    if (disc.has(start)) continue;
    const stack = [{ node: start, parent: null, iter: 0 }];
    disc.set(start, timer); low.set(start, timer); timer += 1;
    let rootChildren = 0;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const neighbors = adj.get(frame.node) ?? [];
      if (frame.iter < neighbors.length) {
        const next = neighbors[frame.iter];
        frame.iter += 1;
        if (next === frame.parent) continue;
        if (disc.has(next)) {
          low.set(frame.node, Math.min(low.get(frame.node), disc.get(next)));
        } else {
          if (frame.parent === null) rootChildren += 1;
          disc.set(next, timer); low.set(next, timer); timer += 1;
          stack.push({ node: next, parent: frame.node, iter: 0 });
        }
      } else {
        stack.pop();
        const parent = frame.parent;
        if (parent !== null) {
          low.set(parent, Math.min(low.get(parent), low.get(frame.node)));
          if (low.get(frame.node) >= disc.get(parent) && disc.get(parent) > 0) result.add(parent);
        }
      }
    }
    if (rootChildren >= 2) result.add(start);
  }
  return result;
}

/** 建航道：knn/Gabriel 候选 → 按长度贪心（守度上限）→ 2 跳补环（禁交叉）→ 分量桥接 */
export function buildLanes(input, params, rng) {
  const nodes = input.map((n) => ({ ...n, deg: 0 }));
  const capBase = Math.max(1, Math.floor(params.edgeDegreeCap));
  const cap = Math.max(1, Math.floor(effectiveDegreeCap(params)));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const accepted = new Set();
  const pairs = [];
  const addPair = (aId, bId) => {
    const a = byId.get(aId);
    const b = byId.get(bId);
    if (!a || !b || a === b) return false;
    if (a.deg >= cap || b.deg >= cap) return false;
    const key = pairKey(aId, bId);
    if (accepted.has(key)) return false;
    accepted.add(key);
    a.deg += 1;
    b.deg += 1;
    pairs.push(aId < bId ? [aId, bId] : [bId, aId]);
    return true;
  };

  let candidates;
  const dens = params.edgeDensity;
  const isFull = dens === 'full' || dens === 'Full' || dens === 'FULL';
  const mult = isFull ? 32 / capBase : (Number(dens) > 0 ? Number(dens) : 1);
  const kBase = Math.min(capBase, Math.max(2, Math.round(capBase / 2) - 1));
  if (params.edgeRule === 'knn') {
    // 航道密度（G4）：k 与度上限一起按倍率缩放；缺省/1× 时与旧版逐字节同一条公式（同 seed 同图）
    const k = isFull ? Math.min(cap, 32) : Math.max(1, Math.min(cap, Math.round(kBase * mult)));
    candidates = candidatesKnn(nodes, k);
  } else {
    candidates = candidatesGabriel(nodes);
    if (mult > 1) {
      // 密度 > 1：Gabriel 平面图封顶（平均度 ~4.5），补 kNN 候选 → 度上限（cap）才真正起作用
      const k2 = isFull ? Math.min(cap, 32) : Math.min(cap, Math.max(2, Math.round(kBase * mult)));
      const seen = new Set(candidates.map(([a, b]) => pairKey(a, b)));
      for (const c of candidatesKnn(nodes, k2)) {
        const key = pairKey(c[0], c[1]);
        if (!seen.has(key)) { seen.add(key); candidates.push(c); }
      }
    }
  }
  candidates.sort((p, q) => p[2] - q[2]);
  for (const [a, b] of candidates) addPair(a, b);

  const posById = new Map(nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const segList = [];
  const refreshSeg = (aId, bId) => {
    const a = posById.get(aId);
    const b = posById.get(bId);
    segList.push([a.x, a.y, b.x, b.y]);
  };
  for (const [a, b] of pairs) refreshSeg(a, b);
  const ccw = (ax, ay, bx, by, cx, cy) => (by - ay) * (cx - ax) - (bx - ax) * (cy - ay) > 0;
  const crossesExisting = (aId, bId) => {
    const a = posById.get(aId);
    const b = posById.get(bId);
    for (const [x1, y1, x2, y2] of segList) {
      if (ccw(a.x, a.y, b.x, b.y, x1, y1) !== ccw(a.x, a.y, b.x, b.y, x2, y2)
        && ccw(x1, y1, x2, y2, a.x, a.y) !== ccw(x1, y1, x2, y2, b.x, b.y)) return true;
    }
    return false;
  };

  const adjacency = new Map();
  for (const [a, b] of pairs) {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a).add(b);
    adjacency.get(b).add(a);
  }
  let loopEdgeCount = 0;
  const loopBudget = Math.floor(nodes.length / 6);
  const order = rng.shuffle(nodes.map((n) => n.id));
  for (const uId of order) {
    if (loopEdgeCount >= loopBudget) break;
    const u = byId.get(uId);
    if (u.deg >= cap) continue;
    const twoHop = new Set();
    for (const mid of adjacency.get(uId) ?? []) {
      for (const v of adjacency.get(mid) ?? []) {
        if (v !== uId && !(adjacency.get(uId) ?? new Set()).has(v)) twoHop.add(v);
      }
    }
    if (!twoHop.size) continue;
    const cand = [...twoHop]
      .map((v) => ({ v, d: Math.hypot(u.x - byId.get(v).x, u.y - byId.get(v).y) }))
      .sort((p, q) => p.d - q.d);
    for (const { v } of cand) {
      if (crossesExisting(uId, v)) continue;
      if (addPair(uId, v)) {
        loopEdgeCount += 1;
        refreshSeg(uId, v);
        adjacency.get(uId).add(v);
        adjacency.get(v).add(uId);
        break;
      }
    }
  }

  const uf = new UnionFind();
  nodes.forEach((n) => uf.add(n.id));
  for (const [a, b] of pairs) uf.union(a, b);
  let bridgeCount = 0;
  // 2026-12-29 千星探针：桥接循环是 2000 星的主耗时（O(分量数 × N²)，实测 22s）。
  // 只做不改语义的两处提速：① 每轮先把分量号算进 Int32Array（原来内层每对都 uf.find 两次）；
  // ② 距离比平方（原 Math.hypot 在 V8 里慢一个量级），选中后不再需要开方。
  const compIdx = new Int32Array(nodes.length);
  for (let guard = 0; guard < nodes.length; guard++) {
    const rootToIdx = new Map();
    for (let i = 0; i < nodes.length; i++) {
      const r = uf.find(nodes[i].id);
      let idx = rootToIdx.get(r);
      if (idx === undefined) { idx = rootToIdx.size; rootToIdx.set(r, idx); }
      compIdx[i] = idx;
    }
    if (rootToIdx.size <= 1) break;
    let best = null;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (a.deg >= cap) continue;
      const ci = compIdx[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (b.deg >= cap || compIdx[j] === ci) continue;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (!best || d2 < best.d2) best = { a: a.id, b: b.id, d2 };
      }
    }
    if (!best || !addPair(best.a, best.b)) break;
    uf.union(best.a, best.b);
    bridgeCount += 1;
  }

  const isolatedIds = nodes.filter((n) => n.deg === 0).map((n) => n.id);
  const roots = new Set(nodes.map((n) => uf.find(n.id)));
  return {
    pairs,
    report: {
      candidateCount: candidates.length,
      loopEdgeCount,
      bridgeCount,
      components: Math.max(1, roots.size),
      isolatedIds,
    },
  };
}

// ────────────────────────────────────────────────────────────────────────────
// 五、量化指标（原型 core/metrics.ts 的 computeMetrics，输入改成 {nodes, edges, params}）
// ────────────────────────────────────────────────────────────────────────────

export function computeMetrics({ nodes, edges, minDistance }) {
  const nodeCount = nodes.length;
  let overlapPairs = 0;
  const minDist = Math.max(minDistance || 0, 1e-9);
  if (minDist > 0 && nodeCount > 1) {
    const cell = Math.max(minDist, 8);
    const buckets = new Map();
    const keyOf = (x, y) => `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
    for (const n of nodes) {
      const k = keyOf(n.x, n.y);
      const list = buckets.get(k);
      if (list) list.push(n); else buckets.set(k, [n]);
    }
    const checked = new Set();
    for (const n of nodes) {
      const bx = Math.floor(n.x / cell);
      const by = Math.floor(n.y / cell);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const list = buckets.get(`${bx + dx}:${by + dy}`);
          if (!list) continue;
          for (const m of list) {
            if (m === n) continue;
            const pk = pairKey(n.id, m.id);
            if (checked.has(pk)) continue;
            checked.add(pk);
            if (Math.hypot(n.x - m.x, n.y - m.y) < minDist) overlapPairs += 1;
          }
        }
      }
    }
  }
  const deg = new Map();
  for (const n of nodes) deg.set(n.id, 0);
  for (const e of edges) {
    const a = e[0] ?? e.from;
    const b = e[1] ?? e.to;
    deg.set(a, (deg.get(a) ?? 0) + 1);
    deg.set(b, (deg.get(b) ?? 0) + 1);
  }
  let maxDegree = 0;
  let degreeSum = 0;
  for (const v of deg.values()) { if (v > maxDegree) maxDegree = v; degreeSum += v; }
  const avgDegree = nodeCount ? degreeSum / nodeCount : 0;

  const parent = new Map();
  for (const n of nodes) parent.set(n.id, n.id);
  const find = (a) => {
    let r = parent.get(a);
    while (r !== parent.get(r)) r = parent.get(r);
    let c = a;
    while (parent.get(c) !== r) { const nx = parent.get(c); parent.set(c, r); c = nx; }
    return r;
  };
  for (const e of edges) {
    const a = e[0] ?? e.from;
    const b = e[1] ?? e.to;
    if (!parent.has(a) || !parent.has(b)) continue;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const components = nodeCount === 0 ? 0 : new Set(nodes.map((n) => find(n.id))).size;

  const clusterCounts = new Map();
  for (const n of nodes) {
    const c = n.cluster;
    if (typeof c === 'number' && Number.isFinite(c)) clusterCounts.set(c, (clusterCounts.get(c) ?? 0) + 1);
  }
  const clusterShare = clusterCounts.size
    ? [...clusterCounts.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v / Math.max(1, nodeCount))
    : [];
  return { nodeCount, overlapPairs, avgDegree, maxDegree, clusterShare, components, edgeCount: edges.length };
}

// ────────────────────────────────────────────────────────────────────────────
// 六、生成主流程（原型 attemptGenerate + generateGalaxy 的自验/重试）
// ────────────────────────────────────────────────────────────────────────────

const NAME_PREFIX = ['苍', '霜', '瀚', '汐', '岚', '曜', '珀', '璃', '烬', '澜', '岑', '湮', '霄', '璇', '岫', '溟', '昭', '翳', '昀', '皎'];
const NAME_SUFFIX_BY_TYPE = {
  default: ['川', '屿', '湾', '壤', '汀'],
  capital: ['域', '都', '川'],
  station: ['岬', '环', '碕'],
  gateway: ['门', '枢'],
};
const CN_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
/**
 * 序数后缀（2026-12-29 · 千星探针抓到的死循环）：旧实现 `CN_NUM[Math.min(n, 10)] ?? n`
 * 在 n ≥ 10 时**永远**返回“十” → 名字池（20 前缀 × 5 后缀 = 100 个）用完后
 * `while (usedStar.has(name))` 再也不可能跳出（n 怎么加都是“十”）。
 * 现在 1–99 都有唯一中文序数（十一 / 二十 / 二十一 …），100 起用数字串（保证唯一即可）。
 */
export function cnOrdinal(n) {
  if (n <= 10) return CN_NUM[n];
  if (n < 20) return `十${CN_NUM[n - 10]}`;
  if (n < 100) {
    const t = Math.floor(n / 10);
    const o = n % 10;
    return `${CN_NUM[t]}十${o ? CN_NUM[o] : ''}`;
  }
  return String(n);
}

// ── 星系内部（2026-12-26，对齐远行星号口径）─────────────────────────────────
// ① 星色 ← 主恒星光谱型（O/B/A/F/G/K/M，越热越少）；② 行星类别 ← 轨道相对宜居带的偏移
// （宜居带内 → 熔岩/荒芜/沙漠/剧毒；宜居带 → 可能宜居；宜居带外 → 气巨/冰巨/冰封/极地/苔原）。
// 只决定“这里有什么”，不生成经营数值（司天不做经营玩法）。
const SPECTRAL_POOL = [['M', 34], ['K', 22], ['G', 18], ['F', 11], ['A', 8], ['B', 5], ['O', 2]];
/** 宜居带所在的轨道序号（0 起）：越热的星越靠外，M 矮星最靠内 */
const HABITABLE_ZONE = { O: 3, B: 3, A: 2, F: 2, G: 2, K: 1, M: 0 };
/** 宜居带那颗行星长成宜居行星的概率（首府星系无条件至少一颗） */
const TERRA_CHANCE = { O: 0.06, B: 0.10, A: 0.16, F: 0.24, G: 0.30, K: 0.28, M: 0.22 };
const PLANET_COUNT_POOL = [[0, 2], [1, 3], [2, 4], [3, 3], [4, 2], [5, 1], [6, 1]];
const PLANET_CLASS_POOLS = {
  hot: [['molten', 3], ['barren', 3], ['desert', 2], ['toxic', 1]],
  habitable: [['continental', 24], ['ocean', 10], ['tropical', 8], ['savanna', 10], ['arid', 10], ['desert', 8], ['tundra', 8], ['arctic', 5], ['alpine', 5], ['gaia', 2]],
  temperate: [['barren', 30], ['desert', 20], ['arid', 20], ['tundra', 15], ['savanna', 15]],
  cold: [['gasGiant', 26], ['iceGiant', 18], ['frozen', 18], ['arctic', 12], ['tundra', 10], ['barren', 10]],
};
const PLANET_ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ'];

// ── 命名风格（2026-12-27）：中文古风（默认）/ 西式音译 / 自填前缀 ──────────────
// 星域与恒星系按风格起名；行星名保持“主星 / 罗马数字”格式（见 planetBodies 的拼名）。
// ⚠️ 命名走**独立的 nameRng**（不消费主 rng）：只改命名风格 / 前缀 → 名字变，几何、航道、
//    光谱型与行星全部不变；同 seed + 同参数仍逐字节同图。
export const NAMING_STYLES = ['cn', 'translit', 'prefix'];
const DOMAIN_SUFFIX = ['岚', '野', '原', '海', '陆', '洲', '泽', '霄', '垣', '墟'];
// 2026-12-31：势力名（与星域/恒星名同一套命名风格；势力是星系归属、不是行政级别，后缀用政体词）
const FACTION_SUFFIX = ['帝国', '联邦', '共和国', '王朝', '同盟', '商会', '公国', '议会', '联盟', '领'];
// 西式音译 = 中文音译串。2026-12-29 起词源改接 `vendor/ofmp/name-generator` 的拉丁地名
// （规则音译后的词库 = translitLexicon.js，由 scripts/extract-ofmp-translit.mjs 生成）——
// 不再是自建的 20×14 音节池（那个池子只有 280 种组合，星一多就撞名补序数）。

/** 有效命名设置：未知风格回落 cn；前缀为空时 prefix 风格回落 cn（留空 = 默认中文古风） */
export function resolveNaming(p = {}) {
  const want = NAMING_STYLES.includes(p.namingStyle) ? p.namingStyle : 'cn';
  const prefix = typeof p.namePrefix === 'string' ? p.namePrefix.trim() : '';
  const style = want === 'prefix' && !prefix ? 'cn' : want;
  // 前缀只属于 prefix 风格：cn / translit 下归一成空串（持久化的 genParams 也不带残留前缀）
  return { style, prefix: style === 'prefix' ? prefix : '' };
}

function makeNamer(naming, seed) {
  const rng = new Rng(((seed >>> 0) ^ 0x9e3779b9) >>> 0);
  const usedStar = new Set();
  const usedDomain = new Set();
  const usedFaction = new Set();
  const ordinal = cnOrdinal;
  const pickTranslit = () => TRANSLIT_NAMES[rng.int(TRANSLIT_NAMES.length)];
  const cnStar = (suffixPool) => `${naming.prefix}${rng.pick(NAME_PREFIX)}${rng.pick(suffixPool)}`;
  const cnDomain = () => `${naming.prefix}${rng.pick(NAME_PREFIX)}${rng.pick(DOMAIN_SUFFIX)}星域`;
  function makeStar(type) {
    const suffixPool = NAME_SUFFIX_BY_TYPE[type] ?? NAME_SUFFIX_BY_TYPE.default;
    let name = naming.style === 'translit' ? pickTranslit() : cnStar(suffixPool);
    let n = 0;
    while (usedStar.has(name)) {
      n += 1;
      name = `${naming.style === 'translit' ? pickTranslit() : cnStar(suffixPool)}${ordinal(n)}`;
    }
    usedStar.add(name);
    return name;
  }
  const freshDomain = () => (naming.style === 'translit' ? `${pickTranslit()}星域` : cnDomain());
  function makeDomain() {
    let name = freshDomain();
    // 撞名先重抽（池子够大），抽满还在撞就在“星域”前补序数 —— 星域名始终以“星域”结尾
    for (let attempt = 0; attempt < 12 && usedDomain.has(name); attempt++) name = freshDomain();
    if (usedDomain.has(name)) {
      const stem = name.replace(/星域$/, '');
      let n = 1;
      while (usedDomain.has(`${stem}${ordinal(n)}星域`)) n += 1;
      name = `${stem}${ordinal(n)}星域`;
    }
    usedDomain.add(name);
    return name;
  }
  const freshFaction = () => (naming.style === 'translit'
    ? `${pickTranslit()}${rng.pick(FACTION_SUFFIX)}`
    : `${naming.prefix}${rng.pick(NAME_PREFIX)}${rng.pick(FACTION_SUFFIX)}`);
  /** 势力名（2026-12-31）：与星域名同样去重（撞名补序数），后缀是政体词、不以“星域”结尾 */
  function makeFaction() {
    let name = freshFaction();
    for (let attempt = 0; attempt < 12 && usedFaction.has(name); attempt++) name = freshFaction();
    if (usedFaction.has(name)) {
      let n = 1;
      let candidate = name;
      while (usedFaction.has(candidate)) {
        n += 1;
        candidate = `${name}${ordinal(n)}`;
      }
      name = candidate;
    }
    usedFaction.add(name);
    return name;
  }
  return { makeStar, makeDomain, makeFaction };
}

function pickWeighted(rng, pool) {
  let total = 0;
  for (const [, w] of pool) total += w;
  let roll = rng.next() * total;
  for (const [value, w] of pool) {
    roll -= w;
    if (roll < 0) return value;
  }
  return pool[pool.length - 1][0];
}

// ── 特殊天体（G4）：黑洞 BH / 中子星 NS ──────────────────────────────────────
// 从 seed + 星系 id 做哈希派生（**不消费 rng 流** → 同 seed 同参的几何 / 星名 / 行星逐字节不变）。
// 稀有度：黑洞 ≈ 1.2% / 中子星 ≈ 1.2%（千星图各约 12 颗）；写进主恒星的 starType，
// 星图取色走 STAR_COLORS（systemOrbit.js），单系 2D/3D 同一张表。
export const SPECIAL_STAR_TYPES = ['BH', 'NS'];
export const SPECIAL_STAR_CHANCE = 0.024;
function specialStarTypeFor(seed, id) {
  const s = `${seed}|${id}|special`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const x = h / 4294967296;
  if (x < 0.012) return 'BH';
  if (x < 0.024) return 'NS';
  return '';
}

// ── 殖民地标记（2026-12-30 V3）：只给一小撮星（~7%）──
// 旧口径 starIcons 把“有行星”一律当殖民地 → 千星图 880/1000 颗星挂绿点（94% 的星都有图标）。
// 现在按 seed + 节点 id 哈希派生（不消费 rng 流 → 几何/星名/行星逐字节不变），
// 只标在 default 星上（首府 / 站 / 星门各自已有图标），~7% 的星是殖民地。
export const COLONY_CHANCE = 0.065;
function colonyMarkFor(seed, id) {
  const s = `${seed}|${id}|colony`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h / 4294967296) < COLONY_CHANCE;
}

/** 区域配色：金角旋转取色（原型 regionColor 同公式） */
function regionColor(index) {
  const hue = (index * 137.508 + 210) % 360;
  return hslToHex(hue / 360, 0.55, 0.6);
}
function hslToHex(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * c).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

function placeNodes(p, rng) {
  const cx = 0;
  const cy = 0;
  const rx = GEN_WORLD.width / 2 - p.margin - 20;
  const ry = GEN_WORLD.height / 2 - p.margin - 20;
  const shape = p.shape || 'disc';
  const arms = p.arms || 2 + rng.int(2);
  const weights = factionWeights(p.clusterCount, rng);
  const pts = [];
  const cell = Math.max(p.minDistance, 8);
  const buckets = new Map();
  const addToBucket = (pt) => {
    const k = `${Math.floor(pt.x / cell)}:${Math.floor(pt.y / cell)}`;
    const list = buckets.get(k);
    if (list) list.push(pt); else buckets.set(k, [pt]);
  };
  const tooClose = (x, y) => {
    const bx = Math.floor(x / cell);
    const by = Math.floor(y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets.get(`${bx + dx}:${by + dy}`);
        if (!list) continue;
        for (const m of list) if (Math.hypot(m.x - x, m.y - y) < p.minDistance) return true;
      }
    }
    return false;
  };
  const lo = -rx - 20;
  const hiX = rx + 20;
  const loY = -ry - 20;
  const hiY = ry + 20;
  for (let i = 0; i < p.nodeCount; i++) {
    let ok = false;
    for (let attempt = 0; attempt < 200 && !ok; attempt++) {
      const s = sampleDomainShape(shape, rx, ry, () => rng.next(), arms);
      const x = cx + s.x + rng.gauss(0, p.clusterSpread / 10);
      const y = cy + s.y + rng.gauss(0, p.clusterSpread / 10);
      if (x < lo || x > hiX || y < loY || y > hiY) continue;
      if (tooClose(x, y)) continue;
      const rawRho = Math.hypot(x / rx, y / ry);
      const inner = shape === 'ring' ? 0.52 : shape === 'spiral' ? 0.16 : shape === 'barred' ? 0.12 : 0;
      const rho = Math.max(0, Math.min(1, (rawRho - inner) / (1 - inner)));
      const pt = { id: `n${i + 1}`, x, y, rho };
      pts.push(pt);
      addToBucket(pt);
      ok = true;
    }
    if (!ok) throw new Error(`第 ${i + 1} 个节点在 200 次拒绝采样内未能满足 minDistance=${p.minDistance}`);
  }
  return { pts, weights };
}

function attemptGenerate(p) {
  const rng = new Rng(p.seed >>> 0);
  const { pts, weights } = placeNodes(p, rng);
  const grown = growRegions(pts, p.clusterCount, weights, rng, INTERIOR_RHO, ROOT_RHO_MAX);
  // 每个势力都必须有成员（否则这个势力在图上是个空色块）
  for (let f = 0; f < p.clusterCount; f++) {
    if (![...grown.factionOf.values()].includes(f)) {
      throw new Error(`势力 ${f} 在腹地内没有成员（腹地过小或簇数过多）`);
    }
  }
  const rawNodes = pts.map((pt) => ({ id: pt.id, x: Math.round(pt.x * 100) / 100, y: Math.round(pt.y * 100) / 100 }));
  const lanes = buildLanes(rawNodes, { edgeRule: p.edgeRule, edgeDegreeCap: p.edgeDegreeCap, edgeDensity: p.edgeDensity }, rng);

  const degree = new Map(rawNodes.map((n) => [n.id, 0]));
  for (const [a, b] of lanes.pairs) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  const posById = new Map(rawNodes.map((n) => [n.id, n]));
  const primaryRoot = new Map();
  for (const r of grown.roots) {
    if (!primaryRoot.has(r.faction)) {
      const rp = posById.get(r.id);
      primaryRoot.set(r.faction, { x: rp.x, y: rp.y });
    }
  }
  const capitalIds = new Set();
  for (let f = 0; f < p.clusterCount; f++) {
    const anchor = primaryRoot.get(f);
    let best = null;
    let bestScore = -Infinity;
    for (const n of rawNodes) {
      if (grown.factionOf.get(n.id) !== f) continue;
      const distRoot = anchor ? Math.hypot(anchor.x - n.x, anchor.y - n.y) : 0;
      const score = (degree.get(n.id) ?? 0) * 100 - distRoot * 0.5;
      if (score > bestScore) { bestScore = score; best = n.id; }
    }
    if (best) capitalIds.add(best);
  }
  const articulation = articulationNodeIds(rawNodes.map((n) => n.id), lanes.pairs);
  // 命名：独立 nameRng（见 makeNamer 注释），撞名补序数一直补到不撞为止
  const naming = resolveNaming(p);
  const namer = makeNamer(naming, p.seed);
  const nodes = pts.map((pt, i) => {
    const id = pt.id;
    let type;
    if (capitalIds.has(id)) type = 'capital';
    else if (articulation.has(id) && (degree.get(id) ?? 0) >= 5) type = 'station';
    else {
      const r = rng.next();
      type = r < 0.02 ? 'station' : r < 0.035 ? 'gateway' : 'default';
    }
    const colony = type === 'default' && colonyMarkFor(p.seed, id);
    const name = namer.makeStar(type);
    const cluster = grown.factionOf.get(id);
    return {
      id,
      x: rawNodes[i].x,
      y: rawNodes[i].y,
      name,
      type,
      colony,
      cluster: cluster === undefined ? null : cluster,
      rho: pt.rho,
    };
  });
  const regions = [];
  for (let c = 0; c < p.clusterCount; c++) {
    regions.push({
      id: `r${c + 1}`,
      name: namer.makeDomain(),
      nodeIds: nodes.filter((n) => n.cluster === c).map((n) => n.id),
      color: regionColor(c),
    });
  }
  // ── 势力（2026-12-31 星系地图整段重做）：与星域（行政区）**分开生成** ──────────
  // 独立随机流（不消费主 rng / nameRng 之外任何既有序列）→ 同 seed 同参的星位 / 航道 /
  // 星名 / 星域名与 v3 逐字节一致；势力可跨星域（按加权 Voronoi 分给若干势力）。
  const fRng = new Rng(((p.seed >>> 0) ^ 0x51ed270b) >>> 0);
  const fWeights = factionWeights(p.factionCount, fRng);
  const fGrown = growRegions(pts, p.factionCount, fWeights, fRng, INTERIOR_RHO, ROOT_RHO_MAX);
  const fCounts = new Array(p.factionCount).fill(0);
  for (const v of fGrown.factionOf.values()) if (v >= 0 && v < p.factionCount) fCounts[v] += 1;
  for (let f = 0; f < p.factionCount; f++) {
    if (!fCounts[f]) throw new Error(`势力 ${f} 在腹地内没有成员（腹地过小或势力数过多）`);
  }
  const factions = [];
  for (let f = 0; f < p.factionCount; f++) {
    factions.push({
      id: `f${f + 1}`,
      name: namer.makeFaction(),
      color: FACTION_PALETTE[f % FACTION_PALETTE.length],
    });
  }
  for (const n of nodes) {
    const fi = fGrown.factionOf.get(n.id);
    n.faction = fi === undefined || fi === null ? null : factions[fi].name;
  }
  for (const fa of factions) {
    fa.nodeIds = nodes.filter((n) => n.faction === fa.name).map((n) => n.id);
  }
  // ── 星系内部：主恒星（光谱型）+ 行星（轨道分带）────────────────────────────
  const starBodies = [];
  const planetBodies = [];
  for (const n of nodes) {
    const spectral = pickWeighted(rng, SPECTRAL_POOL);
    const hz = HABITABLE_ZONE[spectral] ?? 2;
    const isCapital = n.type === 'capital';
    let count = pickWeighted(rng, PLANET_COUNT_POOL);
    // 首府星系保证能落到宜居带（至少 2 颗行星）
    if (isCapital) count = Math.max(count, hz + 1, 2);
    const special = specialStarTypeFor(p.seed, n.id);
    starBodies.push({ systemId: n.id, name: `${n.name}主星`, starType: special || spectral });
    for (let k = 0; k < count; k++) {
      let planetClass;
      if (k < hz) planetClass = pickWeighted(rng, PLANET_CLASS_POOLS.hot);
      else if (k === hz) {
        if (isCapital || rng.next() < (TERRA_CHANCE[spectral] ?? 0.2)) planetClass = pickWeighted(rng, PLANET_CLASS_POOLS.habitable);
        else planetClass = pickWeighted(rng, PLANET_CLASS_POOLS.temperate);
      } else planetClass = pickWeighted(rng, PLANET_CLASS_POOLS.cold);
      planetBodies.push({ systemId: n.id, name: `${n.name}${PLANET_ROMAN[k] || k + 1}`, planetClass });
    }
  }
  return {
    nodes, edges: lanes.pairs, regions, factions,
    params: { ...p, namingStyle: naming.style, namePrefix: naming.prefix, genVersion: GEN_VERSION },
    starBodies, planetBodies,
  };
}

/**
 * 执行生成：内部自验（nodeCount 精确 / overlapPairs=0 / maxDegree ≤ cap / 连通），
 * 不达标换种子偏移重试 ≤3 次，仍不行就报“参数无解”（与原型同口径）。
 */
export function generateGalaxy(pIn) {
  const p = { ...presetParams('A'), ...(pIn || {}) };
  // 旧调用方只改 nodeCount 不带 factionCount 时：默认势力数收敛到 nodeCount 以内（不因合并预设默认 8 报错）
  if ((!pIn || pIn.factionCount == null) && p.factionCount > p.nodeCount) p.factionCount = Math.max(1, p.nodeCount);
  validateParams(p);
  const reasons = [];
  for (let offset = 0; offset < 3; offset++) {
    const withOffset = { ...p, seed: (p.seed + offset * 7919) >>> 0 };
    let content;
    try {
      content = attemptGenerate(withOffset);
    } catch (err) {
      reasons.push(`种子偏移 ${offset}: ${err.message}`);
      continue;
    }
    const m = computeMetrics({ nodes: content.nodes, edges: content.edges, minDistance: p.minDistance });
    const capEff = effectiveDegreeCap(p);
    if (m.nodeCount === p.nodeCount && m.overlapPairs === 0 && m.maxDegree <= capEff) {
      const wantConnected = capEff >= 3 && p.nodeCount >= 12;
      if (!wantConnected || m.components === 1) {
        return { ...content, metrics: m, report: { seedOffset: offset, reasons } };
      }
      reasons.push(`种子偏移 ${offset}: 分量数 ${m.components} > 1`);
      continue;
    }
    if (m.overlapPairs > 0) reasons.push(`种子偏移 ${offset}: 重叠对 ${m.overlapPairs}`);
    if (m.maxDegree > capEff) reasons.push(`种子偏移 ${offset}: 最大度 ${m.maxDegree} > 上限 ${capEff}`);
  }
  throw new Error(`参数无解：三次种子偏移均未达标。原因：${reasons.join('；') || '未知'}`);
}

// ────────────────────────────────────────────────────────────────────────────
// 七、转成司天的实体形状（star_domain / galaxy / hyperlane）
// ────────────────────────────────────────────────────────────────────────────

// 正式来源标记（2026-12-27）：生成器是正式产品路径，不再是“示例星系（测试）”。
// 生成出来的节点带 `tags: ['generated', …]` 与 `generatedBy: 'galaxy-workshop'`；
// 重生成只替换带这个标记的节点，手建 / 手改 / 锁定的一律不动（见 store.generateWorldGalaxy）。
export const GENERATED_TAG = 'generated';
export const GENERATED_BY = 'galaxy-workshop';

/**
 * @param {object} gen `generateGalaxy()` 的返回
 * @param {{worldId?:string, idPrefix?:string, targetRadius?:number}} [opts]
 * @returns {{domains:Array, galaxies:Array, lanes:Array, summary:object}}
 */
export function toSiTianEntities(gen, opts = {}) {
  const prefix = opts.idPrefix || `gen_${gen.params.seed}`;
  const worldId = opts.worldId || null;
  const domainIdOf = new Map();

  // ── 银河归一化（2026-12-26 重做）────────────────────────────────────────────
  // 旧做法：按“星域簇心最小间距 760”把整团等比放大 2.2~4 倍 → 星散到 ±3300 世界单位、
  // 远超背景银河盘（±1088）；同时 layoutGalaxies 又把离星域中心 >350 的星打回环形簇，
  // 结果 120 颗星的旋臂盘被拆成四团圆点。
  // 现在：整片银河以质心为原点、等比缩到半径 ~880（落在银河盘内），星域中心取各自成员形心；
  // 领土由所有权场铺满盘面、相邻共享边界（`galaxy/territory.js`），不再靠“把中心拉开”防叠。
  const TARGET_R = opts.targetRadius || 880;
  const rawCx = gen.nodes.reduce((a, n) => a + n.x, 0) / Math.max(1, gen.nodes.length);
  const rawCy = gen.nodes.reduce((a, n) => a + n.y, 0) / Math.max(1, gen.nodes.length);
  let rawMaxR = 0;
  for (const n of gen.nodes) rawMaxR = Math.max(rawMaxR, Math.hypot(n.x - rawCx, n.y - rawCy));
  const scaleK = rawMaxR > 0 ? TARGET_R / rawMaxR : 1;
  const posOf = (n) => ({ x: (n.x - rawCx) * scaleK, y: (n.y - rawCy) * scaleK });

  const domains = gen.regions.map((r, i) => {
    const members = gen.nodes.filter((n) => r.nodeIds.includes(n.id));
    const cx = members.reduce((a, n) => a + posOf(n).x, 0) / Math.max(1, members.length);
    const cy = members.reduce((a, n) => a + posOf(n).y, 0) / Math.max(1, members.length);
    const id = `${prefix}_d${i + 1}`;
    domainIdOf.set(r.id, id);
    return {
      id,
      name: r.name,
      layer: 'star_domain',
      parentId: worldId,
      coordinate: { x: Math.round(cx * 100) / 100, y: Math.round(cy * 100) / 100 },
      userMoved: true,
      tags: [GENERATED_TAG],
      generatedBy: GENERATED_BY,
      sourcePath: '',
      draft: true,
    };
  });
  const clusterToDomain = new Map(gen.regions.map((r, i) => [i, domains[i].id]));
  // 未探索边域（ρ>INTERIOR_RHO）的星在原型里不属于任何势力；司天的星域视图按 parentId 聚簇，
  // 挂到世界上的星**不会被画出来**（layoutGalaxies 里 `if (!parentDomain) continue`）。
  // 所以这里给它们兜底：归到**最近的星域**（视觉上落在领土边上，符合"边域属最近势力"的直觉）。
  const centroidOf = new Map();
  gen.regions.forEach((r, i) => {
    const members = gen.nodes.filter((n) => r.nodeIds.includes(n.id));
    const cx = members.reduce((a, n) => a + posOf(n).x, 0) / Math.max(1, members.length);
    const cy = members.reduce((a, n) => a + posOf(n).y, 0) / Math.max(1, members.length);
    centroidOf.set(i, { x: cx, y: cy });
  });
  const nearestRegion = (x, y) => {
    let best = 0;
    let bestD = Infinity;
    for (const [i, c] of centroidOf) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  };
  const galaxies = gen.nodes.map((n, i) => {
    const p = posOf(n);
    const cluster = n.cluster === null ? nearestRegion(p.x, p.y) : n.cluster;
    const g = {
      id: `${prefix}_g${i + 1}`,
      name: n.name,
      layer: 'galaxy',
      parentId: clusterToDomain.get(cluster) ?? worldId,
      coordinate: { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 },
      userMoved: true,
      tags: n.colony ? [GENERATED_TAG, n.type, 'colony'] : [GENERATED_TAG, n.type],
      generatedBy: GENERATED_BY,
      sourcePath: '',
      draft: true,
    };
    // 2026-12-31：势力归属记在星系节点上（可空 = 无主不染色）；空 faction 不落字段
    if (n.faction) g.faction = n.faction;
    return g;
  });
  const galaxyIdOf = new Map(gen.nodes.map((n, i) => [n.id, galaxies[i].id]));
  const galaxyIndex = new Map(gen.nodes.map((n, i) => [n.id, i]));
  // 主恒星 / 行星（2026-12-26）：让生成出来的星系能被 ③ 单系 2D / ④ 单系 3D 直接打开，
  // 同时让 ① 的星色（starArt 查 star 子节点）和殖民图标（hasPlanets）有数据依据。
  const stars = (gen.starBodies || []).map((s) => {
    const gi = galaxyIndex.get(s.systemId);
    return {
      id: `${prefix}_st${(gi ?? 0) + 1}`,
      name: s.name,
      layer: 'star',
      parentId: galaxyIdOf.get(s.systemId),
      starType: s.starType,
      tags: [GENERATED_TAG],
      generatedBy: GENERATED_BY,
      sourcePath: '',
      draft: true,
    };
  });
  const planetSeq = new Map();
  const planets = (gen.planetBodies || []).map((pb) => {
    const gi = galaxyIndex.get(pb.systemId);
    const seq = (planetSeq.get(pb.systemId) || 0) + 1;
    planetSeq.set(pb.systemId, seq);
    return {
      id: `${prefix}_p${(gi ?? 0) + 1}_${seq}`,
      name: pb.name,
      layer: 'planet',
      parentId: galaxyIdOf.get(pb.systemId),
      planetClass: pb.planetClass,
      tags: [GENERATED_TAG, 'planet'],
      generatedBy: GENERATED_BY,
      sourcePath: '',
      draft: true,
    };
  });
  const clusterOf = new Map(gen.nodes.map((n) => [n.id, n.cluster]));
  const lanes = gen.edges.map(([a, b], i) => {
    const ca = clusterOf.get(a);
    const cb = clusterOf.get(b);
    return {
      id: `auto_${prefix}_l${i + 1}`,
      fromId: galaxyIdOf.get(a),
      toId: galaxyIdOf.get(b),
      type: ca !== null && ca === cb ? 'local' : 'cross_domain',
    };
  });
  const factionPalette = {};
  for (const fa of factionsOf(gen)) factionPalette[fa.name] = fa.color;
  return {
    domains,
    galaxies,
    stars,
    planets,
    lanes,
    factions: factionsOf(gen).map((fa) => ({ id: fa.id, name: fa.name, color: fa.color, galaxyCount: (fa.nodeIds || []).length })),
    factionPalette,
    summary: {
      seed: gen.params.seed,
      shape: gen.params.shape,
      domains: domains.length,
      factions: factionsOf(gen).length,
      stars: galaxies.length,
      starBodies: stars.length,
      planets: planets.length,
      lanes: lanes.length,
      crossDomainLanes: lanes.filter((l) => l.type === 'cross_domain').length,
      metrics: gen.metrics,
    },
  };
}

/** 生成结果里的势力表（老结果对象没有 factions 字段时回退为空表） */
function factionsOf(gen) {
  return Array.isArray(gen && gen.factions) ? gen.factions : [];
}

/**
 * 生成物节点的“生成槽位”键（2026-12-26 · 问卷 sitian-星系编辑器P1-20261226 · S1 选 B）：
 *   …_d3 → 'd3'　…_g12 → 'g12'　…_st12 → 'st12'　…_p12_1 → 'p12_1'
 * 重生成（replace）时新旧节点按这个键配对：同一个槽位 = 同一个生成位，手改字段搬过去。
 * 不是生成物形状的 id 返回 null（普通节点不参与配对）。
 */
export function generatedSlotOfId(id) {
  const m = /_(d|g|st|p)(\d+)(?:_(\d+))?$/.exec(String(id || ''));
  if (!m) return null;
  return m[1] + m[2] + (m[3] ? '_' + m[3] : '');
}
