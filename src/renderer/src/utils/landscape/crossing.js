/**
 * crossing.js —— 跨河桥与营地选址（纯函数，无 DOM / 无 three）
 *
 * 搜索规则移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain)：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/Structures/LandscapeCrossing.gd
 *     （_search 的两岸高差 ≤0.8、桥下净空、_approach 的坡度/平台代价、选最低分）
 *   ⚠️ 上游沿「混合地貌河道」（mixed.center/offset）搜索；司天没有 mixed 河道，
 *      这里把同一套判据搬到司天的 heightmap + hydrology：跨度放宽到 6..26（细化后河宽随之变），
 *      真河格 = `flow ≥ threshold` 且地面低于水面（surface 会抬到岸边，单看 surface 会误判）。
 *
 * 输出世界坐标（已按 verticalScale 换成 3D y），找不到返回 null。
 */

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

function smoothstep01(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

export function findCrossing(region, hydro, opts = {}) {
  if (!region || !region.h) return null;
  const { cols, rows, spacing, originX, originY, seaLevel } = region;
  const vs = num(opts.verticalScale, 1.8);
  const h = region.h;
  const surf = hydro && hydro.surface ? hydro.surface : null;
  const elev = hydro && hydro.elevation ? hydro.elevation : null;
  const biome = region.biome || null;
  const hAt = (c, r) => {
    const cc = Math.max(0, Math.min(cols - 1, c));
    const rr = Math.max(0, Math.min(rows - 1, r));
    return h[rr * cols + cc];
  };
  const flow = hydro && hydro.flow ? hydro.flow : null;
  const thr = hydro && Number.isFinite(hydro.threshold) ? hydro.threshold : NaN;
  const isWater = (c, r) => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return true;
    const k = r * cols + c;
    if (biome && biome[k] === 0) return true;
    // 真河格 = 汇流达到河道阈值且地面低于水面（surface 会被抬到岸边，不能单靠 surface 判）
    if (flow && Number.isFinite(thr) && elev) return flow[k] >= thr && surf[k] > elev[k] + 0.05;
    if (surf && elev) return surf[k] > elev[k] + 0.05 && surf[k] > seaLevel + 0.2;
    return false;
  };
  const waterAt = (c, r) => {
    const cc = Math.max(0, Math.min(cols - 1, c));
    const rr = Math.max(0, Math.min(rows - 1, r));
    const k = rr * cols + cc;
    return Math.max(seaLevel, surf ? surf[k] : seaLevel);
  };
  const toY = (hh) => (hh - seaLevel) * vs;

  // 桥下净空（上游：沿桥逐点检查地形不高于桥面 +0.33、桥面不低于水面 +0.12）
  const clearSpan = (c1, c2, r, h1, h2) => {
    const span = (c2 - c1) * spacing;
    let water = waterAt(c1, r);
    for (let cc = c1; cc <= c2; cc++) water = Math.max(water, waterAt(cc, r));
    // 只检查河道内部格（两岸格是桥头，落点本身就在岸上，不按净空拒）
    for (let cc = c1 + 1; cc <= c2 - 1; cc++) {
      const t = (cc - c1) / Math.max(1, c2 - c1);
      const deck = h1 + (h2 - h1) * t + 0.8 * Math.sin(Math.PI * t);
      if (hAt(cc, r) > deck + 0.33) return false;
      if (deck < water + 0.12) return false;
      for (const rr of [r - 1, r + 1]) {
        if (hAt(cc, rr) > deck + 0.33) return false;
      }
    }
    return span > 0;
  };

  // 营地选址（抄 _approach）：从岸点沿远离河方向走 12..32，检查坡度与 7×7 平台
  const findCamp = (cStart, r, side) => {
    let best = null;
    for (let dist = 12; dist <= 32; dist += 2) {
      let cost = Math.abs(dist - 24) * 0.05;
      let last = hAt(cStart, r);
      let ok = true;
      const steps = Math.max(1, Math.round(dist / spacing));
      for (let s = 1; s <= steps; s++) {
        const cc = cStart + side * s;
        const hh = hAt(cc, r);
        const grade = Math.abs(hh - last);
        if (grade > 2.24 || isWater(cc, r)) { ok = false; break; }
        cost += grade * grade;
        last = hh;
      }
      if (!ok) continue;
      const cc = cStart + side * steps;
      let low = Infinity, high = -Infinity, wet = false;
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const c2 = cc + dx, r2 = r + dz;
          const hh = hAt(c2, r2);
          if (isWater(c2, r2)) wet = true;
          if (hh < low) low = hh;
          if (hh > high) high = hh;
        }
      }
      if (wet) continue;
      cost += (high - low) * 2.0;
      if (high - low > 4.0) continue;
      if (!best || cost < best.cost) {
        best = {
          cost, col: cc, row: r,
          x: originX + cc * spacing,
          y: toY(high + 0.08),
          z: originY + r * spacing,
        };
      }
    }
    return best;
  };

  let best = null;
  for (let r = 3; r < rows - 3; r++) {
    for (let c = 3; c < cols - 3; c++) {
      if (!isWater(c, r)) continue;
      if (isWater(c - 1, r) && c > 3) continue; // 只扫水域边缘，跳过河道内部
      // 向右找对岸
      let c2 = -1;
      for (let s = 1; s <= 9; s++) {
        const cc = c + s;
        if (cc >= cols - 2) break;
        if (!isWater(cc, r) && hAt(cc, r) > waterAt(c, r) + 0.35) { c2 = cc; break; }
      }
      if (c2 < 0) continue;
      // 向左找近岸
      let c1 = -1;
      for (let s = 0; s <= 9; s++) {
        const cc = c - s;
        if (cc < 2) break;
        if (!isWater(cc, r) && hAt(cc, r) > waterAt(c, r) + 0.35) { c1 = cc; break; }
      }
      if (c1 < 0) continue;
      const span = (c2 - c1) * spacing;
      if (span < 6 || span > 26) continue;
      const h1 = hAt(c1, r), h2 = hAt(c2, r);
      if (Math.abs(h1 - h2) > 0.8) continue;
      if (!clearSpan(c1, c2, r, h1, h2)) continue;
      const campA = findCamp(c1, r, -1);
      const campB = findCamp(c2, r, 1);
      if (!campA || !campB) continue;
      const score = Math.abs(span - 10) * 0.2 + Math.abs(h1 - h2) + campA.cost + campB.cost;
      if (best && score >= best.score) continue;
      best = {
        score, span,
        ax: originX + c1 * spacing, ay: toY(h1), az: originY + r * spacing,
        bx: originX + c2 * spacing, by: toY(h2), bz: originY + r * spacing,
        campA, campB,
      };
    }
  }
  return best;
}

/**
 * 桥与营地的带符号净空（上游 LandscapeCrossing.clearance，供散布/植被过滤共用）。
 * 返回 ≤0 表示落在桥面、引道或营地平台内，应清除树木与地被。
 */
export function crossingClearance(cr, x, z) {
  if (!cr) return Infinity;
  const banks = [{ x: cr.ax, z: cr.az }, { x: cr.bx, z: cr.bz }];
  const camps = [cr.campA, cr.campB];
  if (!camps[0] || !camps[1]) return Infinity;
  if (Math.abs(z - banks[0].z) > 19) return Infinity;
  const i = x < (banks[0].x + banks[1].x) * 0.5 ? 0 : 1;
  const spanX = camps[i].x - banks[i].x;
  const t = spanX !== 0 ? (x - banks[i].x) / spanX : 0;
  const roadZ = banks[i].z;
  const road = Math.hypot(Math.max(0, t - 1) * Math.abs(spanX), z - roadZ) - 1.25;
  const pad = Math.max(Math.abs(x - camps[i].x), Math.abs(z - camps[i].z)) - 3.1;
  return Math.min(road, pad);
}
