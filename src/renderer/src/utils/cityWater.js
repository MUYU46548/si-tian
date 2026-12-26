/**
 * cityWater.js —— 城市自带水系（穿城河）确定性生成
 *
 * 2026-12-25 口径修正（用户问：“行星底图如果根本没水怎么办？有人进酒吧点炒饭不是很正常吗？”）：
 *   之前 S3=B 打算“裁切行星底图的水当河”，但行星底图完全可能没水 —— 城市底稿应当**自带一条河**，
 *   不依赖行星底图有没有水（自带水系是底稿的本分）。行星底图有水以后只当加分项，不是前提。
 *
 * ⚠️ 纯函数：无 DOM / 无 store / 无 IPC。同 seed + extent + center → 同一条河（逐字节一致）。
 *
 * 口径（对照原型 `prototype/map-bing-style.html` 的 RIVER / riverWidth，按产品米制等比迁移）：
 *   - 河宽 w = extent × (0.085 + 0.035·h)（原型江面宽约城半径的 9%~16%）；
 *   - 河道 = 走向（东西/南北二选一 + 种子偏角）+ 离城心横向偏移（±0.18E）+ 两条正弦摆动；
 *   - 河道从城框一边穿到另一边：采样后把折线两端精确裁到 frame 方框 [-extent, extent] 边界；
 *   - 返回 `{ rivers: [{ id:'river-0', pts, w }], lakes: [] }`，可直接落 cityDoc.layers.water。
 */

import { seedHashOf, mix } from './cityPlan.js';

/** 河岸净空（米）：河面半宽之外再留这么多，街区/道路/屋顶都不进这条带 */
export const CITY_RIVER_BANK_PAD = 5;

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** 点到折线距离（米） */
export function riverDist(p, pts) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy;
    let t = L2 > 1e-12 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
    if (d < best) best = d;
  }
  return best;
}

/** 折线裁进方框（只保留框内连续段；两端在框边精确落点） */
function trimPolylineToBox(pts, minX, minY, maxX, maxY) {
  const inside = (p) => p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY;
  const hitEdge = (a, b) => {
    // 从框内点 a 走向框外点 b：逐边求交，取最近的交点
    let bestT = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const test = (den, numr) => {
      if (Math.abs(den) < 1e-12) return;
      const t = numr / den;
      if (t >= 0 && t < bestT) bestT = t;
    };
    if (dx > 1e-12) test(dx, maxX - a[0]); else if (dx < -1e-12) test(dx, minX - a[0]);
    if (dy > 1e-12) test(dy, maxY - a[1]); else if (dy < -1e-12) test(dy, minY - a[1]);
    return [a[0] + dx * bestT, a[1] + dy * bestT];
  };
  let s = -1, e = -1;
  for (let i = 0; i < pts.length; i++) {
    if (inside(pts[i])) { if (s < 0) s = i; e = i; }
    else if (s >= 0) break;
  }
  if (s < 0) return [];
  const out = pts.slice(s, e + 1);
  if (s > 0) out.unshift(hitEdge(pts[s], pts[s - 1]));
  if (e < pts.length - 1) out.push(hitEdge(pts[e], pts[e + 1]));
  return out;
}

/**
 * 滨河路（原型 drawRiverside：有江的城市必有这条路）：沿河两岸各偏移 河宽/2 + 7m 的一条路，
 * 只保留城区圆内的连续段（太短 <30m 的碎段不要）。
 * （原型写 12px；产品把街网拦在河岸带 5m 外，路内缘取 5.4m —— 街的端头正好搭上滨河路，不留断缝。）
 * @returns {Array<{id:string, grade:'river', pts:number[][]}>}
 */
export function buildRiversideRoads(river, extent, center = [0, 0], opts = {}) {
  const pts = river && river.pts;
  if (!Array.isArray(pts) || pts.length < 4) return [];
  const w = Number.isFinite(river.w) && river.w > 0 ? river.w : 24;
  const gap = Number.isFinite(opts.gap) ? opts.gap : 7;
  const rMax = Math.max(50, extent * 0.97);
  const out = [];
  for (const side of [1, -1]) {
    const run = [];
    const flush = () => {
      if (run.length >= 3) {
        let len = 0;
        for (let i = 1; i < run.length; i++) len += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]);
        if (len >= 30) {
          out.push({ id: `quay-${String(river.id || 'river-0').replace(/^river-/, '')}-${side > 0 ? 'a' : 'b'}`, grade: 'river', pts: run.slice() });
        }
      }
      run.length = 0;
    };
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const L = Math.hypot(dx, dy) || 1;
      const off = w / 2 + gap;
      const q = [pts[i][0] - (dy / L) * off * side, pts[i][1] + (dx / L) * off * side];
      if (Math.hypot(q[0] - center[0], q[1] - center[1]) <= rMax) run.push(q);
      else flush();
    }
    flush();
  }
  return out;
}

/**
 * 生成城市自带水系。
 * @param {{seed?:string, extent?:number, center?:[number,number]}} [input]
 * @returns {{seed:string, extent:number, center:[number,number], rivers:Array<{id:string,pts:number[][],w:number}>, lakes:Array}}
 */
export function generateCityWater(input = {}) {
  const seed = String(input.seed ?? 'city');
  const seedHash = seedHashOf(seed);
  const extent = Math.max(100, num(input.extent, 300));
  const center = Array.isArray(input.center) ? [num(input.center[0], 0), num(input.center[1], 0)] : [0, 0];
  const rnd = (k, i = 0) => mix(seedHash ^ 0x52a7e2, k, i);

  // 走向：东西 / 南北二选一 + 种子偏角（±0.62 rad 以内，保证河道穿城而不是擦角）
  const base = rnd(1) < 0.5 ? 0 : Math.PI / 2;
  const ang = base + (rnd(2) - 0.5) * 1.24;
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const nx = -uy, ny = ux;

  // 河宽（米）：随城大小等比
  const w = Math.round(extent * (0.085 + 0.035 * rnd(3)) * 10) / 10;
  // 河道中心离城心的横向偏移：±0.18E（多数穿城，少数贴一侧）
  const off = (rnd(4) - 0.5) * extent * 0.36;
  // 两条正弦摆动：低频大弯 + 高频小弯
  const a1 = extent * (0.055 + 0.065 * rnd(5));
  const k1 = 0.7 + 0.55 * rnd(6);
  const p1 = rnd(7) * Math.PI * 2;
  const a2 = extent * (0.022 + 0.028 * rnd(8));
  const k2 = 1.7 + 1.2 * rnd(9);
  const p2 = rnd(10) * Math.PI * 2;

  // 沿流向采样：t ∈ [-1.35, 1.35]·extent（两端伸出城框，再裁回方框内）
  const S = Math.max(30, Math.round(extent / 7));
  const raw = [];
  for (let i = 0; i <= S; i++) {
    const t = -1.35 + 2.7 * (i / S);
    const damp = 1 - 0.25 * Math.min(1, Math.abs(t) / 1.35) ** 2;
    const lat = (off + a1 * Math.sin(t * Math.PI * k1 + p1) + a2 * Math.sin(t * Math.PI * k2 + p2)) * damp;
    raw.push([center[0] + ux * t * extent + nx * lat, center[1] + uy * t * extent + ny * lat]);
  }
  const lim = extent - 0.5;
  const pts = trimPolylineToBox(raw, center[0] - lim, center[1] - lim, center[0] + lim, center[1] + lim);

  return {
    seed,
    extent,
    center,
    rivers: pts.length >= 2 ? [{ id: 'river-0', pts, w }] : [],
    lakes: [],
  };
}
