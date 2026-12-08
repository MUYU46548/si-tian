// utils/riverPolish.js — 河线控制点的**低通去抖**（纯函数，Node 可测；2026-12-03 第一步渲染）
//
// ── 为什么要有这一层（用户 2026-12-02 口径 + 2026-12-03 实测）────────────────────
// 用户原话："不是水文不合理，是形状碎、抖、没有主次"；"每 10°~30° 抖一下的弹簧感"。
//
// 实测（`sample/示例世界.sitian`，656 条河 / 9322 点 / 8010 个转角）：
//   · 原始折线转角 中位 9.8° / p90 33.3° / p99 60° —— 几乎没有直角（>90° 只有 4 个）；
//   · 当前画法（Catmull-Rom 每段再加密 6 份）画出来的曲线转角 中位 1.1° / p90 5.9°
//     —— 曲线本身很顺，难看的是**位置**：曲线仍然穿过每一个抖动的格心，
//     于是整条河是"小幅 S 形蛇行"（弹簧感），而不是"大尺度弯"；
//   · 每条河的总转角中位只有 **102°**（十来公里长的一条河）—— 这批河整体接近直线，
//     抖的就是噪声。
//
// 所以低通要做在**控制点**上（换曲线类型 —— Catmull-Rom / Chaikin / 中点二次曲线 —— 都白搭）。
//
// ── 为什么是二项式（1,2,1）而不是"只抹小转角的 Laplacian"（2026-12-03 第一轮踩到的）──────
// 第一版写的是"转角 ≤35° 的顶点才向两邻居中点挪一半"（限曲率）。读数很漂亮：
// 转角 p90 33.3° → 20.6°。但真机截图（`build/river-rework/`）一看就否了：
// 被"保住"的那些 >35° 顶点成了**硬拐角**，两侧又被拉直 —— 整条河从"波浪"变成"折线铁轨"，
// 正是用户以前骂过的那种假。原因：抬手保角=制造角。
// 改成二项式低通（每个内部点向 (上一点 + 2×本点 + 下一点)/4 靠，两遍，端点钉死）：
//   · 转角 p90 33.3° → 26.5°，总转角只掉 18%（102° → 83°，大弯还在）；
//   · 偏离原折线 中位 0.29 / p95 0.53 世界单位（一格 14.4 的 2%~4%，肉眼看不出位移）；
//   · 没有硬拐角：曲率是**连续**变化的，这正是"河"和"折线"的区别。
// ⚠️ 别把 passes 开大（×4 时总转角掉到 ~65°，河开始被拉直）—— 单测里有单调性探针守着。
//
// 端点（源头 / 河口）逐字钉死：385/656 条支流的河口就落在别的河身上，
// `snapRiverTails` / `weldRiverJunctions` 靠端点位置接头，端点一漂接头就裂。

/** 版本标记（探针可读）：改了判据就 +1 */
export const RIVER_POLISH_VERSION = 2;

/** 默认口径（唯一来源；调用方不要各写一份） */
export const RIVER_POLISH_DEFAULTS = Object.freeze({
  passes: 2,
  strength: 0.5,
});

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 顶点 i 处的转角（度，0…180；A-B-C 的方向变化量）—— 只用于判据/探针，不参与滤波 */
export function turnAngleDeg(a, b, c) {
  const v1 = Math.atan2(b.y - a.y, b.x - a.x);
  const v2 = Math.atan2(c.y - b.y, c.x - b.x);
  let d = Math.abs(v2 - v1) * (180 / Math.PI);
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * 控制点低通（二项式 1-2-1，端点不动）。
 * 每一遍：`p' = p + (binomial(p) - p) × strength`，`binomial(p) = (p₋₁ + 2p + p₊₁) / 4`。
 * 这是一条**低通**：波长 ≲2 个点的抖动被压掉，波长 ≳6 个点的大弯基本不变。
 *
 * @param {Array<{x:number,y:number}>} points 折线（可带其它字段，原样带过去）
 * @param {{passes?:number, strength?:number}} [opts]
 * @returns {Array<{x:number,y:number}>} 新数组（输入不被修改；端点逐字保留）
 */
export function smoothControlPoints(points, opts = {}) {
  const src = Array.isArray(points) ? points : [];
  if (src.length < 3) return src.map((p) => ({ ...p }));
  const passes = Math.max(0, Math.min(4, Math.floor(num(opts.passes, RIVER_POLISH_DEFAULTS.passes))));
  const strength = Math.max(0, Math.min(1, num(opts.strength, RIVER_POLISH_DEFAULTS.strength)));
  if (passes === 0 || strength === 0) return src.map((p) => ({ ...p }));

  let cur = src.map((p) => ({ ...p }));
  for (let pass = 0; pass < passes; pass++) {
    const next = cur.map((p) => ({ ...p }));
    for (let i = 1; i + 1 < cur.length; i++) {
      const a = cur[i - 1], b = cur[i], c = cur[i + 1];
      if (!Number.isFinite(a.x) || !Number.isFinite(b.x) || !Number.isFinite(c.x)) continue;
      if (!Number.isFinite(a.y) || !Number.isFinite(b.y) || !Number.isFinite(c.y)) continue;
      const mx = (a.x + 2 * b.x + c.x) / 4;
      const my = (a.y + 2 * b.y + c.y) / 4;
      next[i].x = b.x + (mx - b.x) * strength;
      next[i].y = b.y + (my - b.y) * strength;
    }
    cur = next;
  }
  // 端点逐字钉死（源头 / 河口）——哪怕浮点也不许差一个 ulp
  cur[0] = { ...cur[0], x: src[0].x, y: src[0].y };
  cur[cur.length - 1] = { ...cur[cur.length - 1], x: src[src.length - 1].x, y: src[src.length - 1].y };
  return cur;
}

// ── 河网分级（LOD）：远档只画主河，拉近才长出支流 ────────────────────────────────
//
// 为什么必须有（2026-12-03，用户："远看像一堆碎毛边，不像地图上的几条主河"）：
//   sample 656 条河的 `width` 分布**极端长尾**：≥0.46 只有 9 条、≥0.2 只有 32 条、
//   中位数 0.056。可是在适屏档（0.487×）它们全被屏幕下限抬成同样的细线 ——
//   656 根 1px 发丝铺满整块陆地，任何平滑都救不了"碎"。
//   真实地图（EU4 也是）在这一档只画**主河**，支流是拉近才出现的 —— 这不是藏数据，
//   是制图的分级（generalization）；数据一条没动，拉近就全回来。
// 口径：`frac = 本档保留的最小 width/最宽 width`
//   · scale ≤ minScale（默认 0.55，即适屏档）→ frac = minFrac（默认 0.10 → sample 留 88 条）
//   · scale ≥ fullScale（默认 1.9）→ frac = 0（全画）
//   · 中间线性过渡（不会有"忽然一半河没了"的跳变感，因为过渡是连续的）
// 覆盖口（排障/对照用）：
//   `window.__SITIAN_RIVER_LOD__ = false` → 关掉分级（全画）；`__SITIAN_RIVER_LOD_MIN_FRAC__ = 0.3` 可改阈值
export const RIVER_LOD_DEFAULTS = Object.freeze({
  minScale: 0.55,
  fullScale: 1.9,
  minFrac: 0.10,
});

function lodOverrideFrac() {
  try {
    if (typeof window !== 'undefined') {
      const v = Number(window.__SITIAN_RIVER_LOD_MIN_FRAC__);
      if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
    }
  } catch (e) { /* 非浏览器环境忽略 */ }
  return null;
}

/** 本缩放下"保留的最小宽度占比"（0 = 全画） */
export function riverLodMinFrac(scale, opts = {}) {
  try {
    if (typeof window !== 'undefined' && window.__SITIAN_RIVER_LOD__ === false) return 0;
  } catch (e) { /* ignore */ }
  const minScale = num(opts.minScale, RIVER_LOD_DEFAULTS.minScale);
  const fullScale = Math.max(minScale + 1e-6, num(opts.fullScale, RIVER_LOD_DEFAULTS.fullScale));
  const baseFrac = Math.min(1, Math.max(0, num(opts.minFrac, RIVER_LOD_DEFAULTS.minFrac)));
  const over = lodOverrideFrac();
  const frac = over == null ? baseFrac : over;
  const s = num(scale, 1);
  if (s >= fullScale) return 0;
  if (s <= minScale) return frac;
  return frac * (1 - (s - minScale) / (fullScale - minScale));
}

/** 这条河在本缩放该不该画（`width`/`maxWidth` 是数据宽度，不是屏幕像素） */
export function riverPassesLod(width, maxWidth, scale, opts = {}) {
  const maxW = Math.max(0, num(maxWidth, 0));
  if (!(maxW > 0)) return true;         // 没有参照（只有一条河 / 导入河没宽度）→ 不裁
  const frac = riverLodMinFrac(scale, opts);
  if (frac <= 0) return true;
  return Math.max(0, num(width, 0)) >= maxW * frac;
}

// ── 最短屏幕长度：概览档的「3~4 格短棍」（2026-12-08，卡 `066a58db`）──────────────
//
// 为什么单靠宽度分级不够（实测，不是推测）：
//   自建 193×144 图 1,264 条河里 **608 条（48%）只有 3–4 格** —— 观感上的"梳齿/毛线团"
//   就是这批。12-03 立的宽度分级（上面那个 `riverPassesLod`）在适屏档只留 91 条，
//   但**留下的里面仍有 19 条是 ≤4 格**（占 21%）—— 宽度与长度相关但不等价。
//
// 为什么必须用**屏幕**长度而不是格数：
//   `minCells` 一类按格数的闸门换了格距就漂（格距 10 时 4 格 = 41 世界单位，
//   格距 36 时 = 144）—— 同一句"至少 4 格"在两张图上说的是两件事（与卡 `352e9684` 同一个病）。
//   屏幕像素才是"用户这一档到底看不看得见"的度量，也是 `RIVER_MIN_SCREEN_PX` 已经用的口径。
//
// 阈值怎么定（实测标定，见 `tests/tools/_audit_river_minlen.mjs`）：
//   适屏档（实际 scale ≈ 0.523）两张数据集的屏幕长度分位：
//     自建 193×144 → p05 9.8 / p10 13.8 / p25 23.7 px
//     真实 692 条   → p05 7.0 / p10 8.4 / p25 11.0 px
//   取 28px 才让自建图的短棍**归零**（19 → 0 条）—— 这是卡 `066a58db` 的原始要求；
//   代价是真实项目在适屏档 92 → 75 条（−18%，其中最短的一批正是"梳齿"）。
//   20px 只到 19 → 1 条，达不到卡的判据，所以默认取 28。
//   ⚠️ 真阈值仍要以真机同机位 A/B 为准；`window.__SITIAN_RIVER_MINLEN_PX__` 是覆盖口
//      （与上面两个覆盖口同族，置 0 = 关掉整道闸门）。
export const RIVER_MINLEN_DEFAULTS = Object.freeze({
  minScreenPx: 28,
});

function minlenOverridePx() {
  try {
    if (typeof window !== 'undefined') {
      const v = Number(window.__SITIAN_RIVER_MINLEN_PX__);
      if (Number.isFinite(v) && v >= 0) return v;
    }
  } catch (e) { /* 非浏览器环境忽略 */ }
  return null;
}

/** 折线总长（世界单位）—— 河在屏幕上的长度 = 这个 × scale */
export function polylineWorldLength(pts) {
  const list = Array.isArray(pts) ? pts : [];
  let L = 0;
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i], b = list[i + 1];
    L += Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0));
  }
  return L;
}

/**
 * 这条河在本缩放下"够不够长到值得画"。
 *
 * @param {number} worldLen     世界单位长度（`polylineWorldLength` 的结果）
 * @param {number} scale        当前 cameraScale
 * @param {{minScreenPx?:number}} [opts]
 * @returns {boolean} true = 画
 */
export function riverLongEnough(worldLen, scale, opts = {}) {
  const over = minlenOverridePx();
  const minPx = over == null
    ? Math.max(0, num(opts.minScreenPx, RIVER_MINLEN_DEFAULTS.minScreenPx))
    : over;
  if (minPx <= 0) return true;                 // 覆盖口置 0 = 关掉（对照/排障）
  const L = Math.max(0, num(worldLen, 0));
  if (!(L > 0)) return true;                   // 没有几何（不该发生）→ 不裁，别静默吞掉
  return L * Math.max(1e-9, num(scale, 1)) >= minPx;
}
