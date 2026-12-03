// utils/ringFractal.js — 省界"有机化"：共享边细分 + 确定性噪声，长出来的边界不再是直边
//
// ── 为什么（2026-12-03，用户：**轮廓怪异/边界扭曲**）──────────────────────────
// 内置铺底把 Voronoi 凸块直接当省（`provinceEditing.js` 的 voronoiCells → multiToShape），
// 实测：真实项目 415 省顶点中位 **8** 个、示例世界 72 省中位 18 个；渲染端对非栅格环
// 又**不做平滑**（`provinceShape.js:498` 原样返回）→ 屏幕上就是多边形马赛克。
// 真实地图的省界是跟着山河走的**碎线**，不是 Voronoi 边。
//
// ── 口径 ───────────────────────────────────────────────────────────────────
// ① **只动共享边**：相邻两省共用的那段边界。海岸/外轮廓只有一个省用到，动了就会和海岸线/
//    陆地掩膜/河流裁岸对不上。
// ② **共享边两侧必须完全一致**：同一条边按"规范方向（端点字典序）+ 端点/层级/序号"生成
//    确定性噪声，两侧只是方向相反 → 位移相同，不会裂开成一条缝。
// ③ **共享边按"几何重合"认，而不是端点精确相等**（2026-12-03 第 2 轮）：
//    实测示例世界 72 省只有 123/1293 条边端点精确相等 —— 各省独立生成，同一条边界
//    两边顶点切分不一样。所以先把每条边按"落在它上面的别的顶点"切开，再按切开后的
//    小段配对（端点相同就算共享）。这样示例/老项目/手工改过的项目都能吃同一套。
// ④ 噪声走中点细分（每层振幅减半），幅度按边长比例并封顶 —— 长边长碎、短边只轻微抖。

/** 默认口径（唯一来源） */
export const RING_FRACTAL_DEFAULTS = Object.freeze({
  depth: 3,          // 细分层数：3 层 = 每段最多 8 段
  amplitude: 0.2,    // 首层振幅 = 边长 × 这个比例（0.06 太细看不出来、0.6 像撕纸）
  minLen: 6,         // 短于这个长度的边不细分（世界单位）
  maxAmp: 5,         // 首层振幅上限（世界单位）
  quantum: 0.01,     // 端点判定精度（与项目文件存盘精度一致）
  overlapEps: 0.08,  // "点在边上"的容差（世界单位；存盘量化 0.01 的两倍量级）
});

function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
const qkey = (v, q) => (Math.round(num(v, 0) / q) * q).toFixed(2);
const ptKey = (p, q) => qkey(p.x, q) + ',' + qkey(p.y, q);

/** 确定性伪随机：同样的字符串永远同一个数（-1…1） */
function hashUnit(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (((h >>> 8) & 0xffff) / 0xffff) * 2 - 1;
}

/** 细分 + 噪声后的折线（从 a 到 b，规范方向） */
function displaced(a, b, key, ampRatio, maxAmp, depth) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 1e-9)) return null;
  const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
  let pts = [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
  let amp = Math.min(maxAmp, len * ampRatio);
  for (let level = 0; level < depth; level++) {
    const next = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], r = pts[i + 1];
      const off = hashUnit(key + '|' + level + '|' + i) * amp;
      next.push({ x: (p.x + r.x) / 2 + nx * off, y: (p.y + r.y) / 2 + ny * off });
      next.push(r);
    }
    pts = next;
    amp /= 2;
  }
  return pts;
}

/**
 * 给一批**闭合环**做共享边有机化（几何重合版）。
 *
 * @param {Array<Array<{x:number,y:number}>>} rings 同一张底图上所有省的环
 * @param {{depth?:number, amplitude?:number, minLen?:number, maxAmp?:number, quantum?:number, overlapEps?:number}} [opts]
 * @returns {Array<Array<{x:number,y:number}>>} 等长的新环数组（输入不被修改）
 */
export function fractalizeRings(rings, opts = {}) {
  const list = Array.isArray(rings) ? rings : [];
  const depth = Math.max(0, Math.min(5, Math.floor(num(opts.depth, RING_FRACTAL_DEFAULTS.depth))));
  const ampRatio = Math.max(0, num(opts.amplitude, RING_FRACTAL_DEFAULTS.amplitude));
  const minLen = Math.max(0, num(opts.minLen, RING_FRACTAL_DEFAULTS.minLen));
  const maxAmp = Math.max(0, num(opts.maxAmp, RING_FRACTAL_DEFAULTS.maxAmp));
  const q = Math.max(1e-6, num(opts.quantum, RING_FRACTAL_DEFAULTS.quantum));
  const eps = Math.max(1e-6, num(opts.overlapEps, RING_FRACTAL_DEFAULTS.overlapEps));
  if (!list.length || depth === 0 || ampRatio === 0) return list.map((r) => r.map((p) => ({ x: p.x, y: p.y })));

  // ── ① 点索引（按格子分桶）：只用来"找出可能落在某条边上的别的顶点"──────────────
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let segCount = 0;
  for (const ring of list) {
    for (const p of ring) {
      if (!p) continue;
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    segCount += ring.length;
  }
  if (!(maxX > minX && maxY > minY)) return list.map((r) => r.map((p) => ({ x: p.x, y: p.y })));
  const cell = Math.max(1, Math.sqrt(((maxX - minX) * (maxY - minY)) / Math.max(1, segCount)) * 2);
  const cols = Math.ceil((maxX - minX) / cell) + 1;
  const rows = Math.ceil((maxY - minY) / cell) + 1;
  const buckets = new Map();
  const bkey = (cx, cy) => cy * cols + cx;
  for (let ri = 0; ri < list.length; ri++) {
    const ring = list[ri];
    for (let pi = 0; pi < ring.length; pi++) {
      const p = ring[pi];
      if (!p) continue;
      const cx = Math.floor((p.x - minX) / cell);
      const cy = Math.floor((p.y - minY) / cell);
      const k = bkey(cx, cy);
      let arr = buckets.get(k);
      if (!arr) { arr = []; buckets.set(k, arr); }
      arr.push({ p, ri, pi });
    }
  }
  const candidatesNear = (x0, y0, x1, y1) => {
    const out = [];
    const c0 = Math.floor((Math.min(x0, x1) - eps - minX) / cell);
    const c1 = Math.floor((Math.max(x0, x1) + eps - minX) / cell);
    const r0 = Math.floor((Math.min(y0, y1) - eps - minY) / cell);
    const r1 = Math.floor((Math.max(y0, y1) + eps - minY) / cell);
    for (let cy = r0; cy <= r1; cy++) {
      for (let cx = c0; cx <= c1; cx++) {
        const arr = buckets.get(bkey(cx, cy));
        if (arr) out.push(...arr);
      }
    }
    return out;
  };

  /**
   * ② 把每条边按"落在它上面的别的顶点"切开（几何重合）。
   *    返回每条边的子段：{ key, a, b, dir: +1|-1 }（a→b 为规范方向，dir 表示原边方向与规范方向是否一致）
   */
  const ringParts = list.map((ring, ri) => {
    const parts = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], n = ring[(i + 1) % ring.length];
      if (!p || !n) { parts.push([]); continue; }
      const dx = n.x - p.x, dy = n.y - p.y;
      const len2 = dx * dx + dy * dy;
      if (!(len2 > 1e-12)) { parts.push([]); continue; }
      const len = Math.sqrt(len2);
      const ux = dx / len, uy = dy / len;
      const cuts = [];
      for (const cand of candidatesNear(p.x, p.y, n.x, n.y)) {
        if (cand.ri === ri) continue;                 // 同一个环自己的顶点不切（相邻段共用端点）
        const t = ((cand.p.x - p.x) * ux + (cand.p.y - p.y) * uy);
        if (t <= eps || t >= len - eps) continue;     // 端点附近不算（那本来就是共享顶点）
        const perp = Math.abs(-(cand.p.y - p.y) * ux + (cand.p.x - p.x) * uy);
        if (perp > eps) continue;                     // 不在同一条线上
        cuts.push({ t, p: cand.p });
      }
      cuts.sort((m1, m2) => m1.t - m2.t);
      const seq = [p];
      for (const c of cuts) {
        const last = seq[seq.length - 1];
        if (Math.hypot(c.p.x - last.x, c.p.y - last.y) > eps * 0.5) seq.push(c.p);
      }
      seq.push(n);
      const segs = [];
      for (let k = 0; k + 1 < seq.length; k++) {
        const a = seq[k], b = seq[k + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) <= eps * 0.5) continue;
        const ka = ptKey(a, q), kb = ptKey(b, q);
        segs.push(ka < kb
          ? { key: ka + '|' + kb, a, b, dir: 1 }
          : { key: kb + '|' + ka, a: b, b: a, dir: -1 });
      }
      parts.push(segs);
    }
    return parts;
  });

  // ── ③ 统计每段被几个环用到（≥2 = 共享边）─────────────────────────────────
  const count = new Map();
  for (const parts of ringParts) {
    for (const segs of parts) for (const s of segs) count.set(s.key, (count.get(s.key) || 0) + 1);
  }
  const polylines = new Map();
  for (const parts of ringParts) {
    for (const segs of parts) {
      for (const s of segs) {
        if ((count.get(s.key) || 0) < 2 || polylines.has(s.key)) continue;
        const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
        if (len < minLen) continue;
        const poly = displaced(s.a, s.b, s.key, ampRatio, maxAmp, depth);
        if (poly) polylines.set(s.key, poly);
      }
    }
  }
  if (!polylines.size) return list.map((r) => r.map((p) => ({ x: p.x, y: p.y })));

  // ── ④ 重放：每条原边由若干子段组成，按子段的（可能是位移后的）折线拼回去────────
  return list.map((ring, ri) => {
    const parts = ringParts[ri];
    const out = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      if (!p) continue;
      const segs = parts[i] || [];
      if (!segs.length) { out.push({ x: p.x, y: p.y }); continue; }
      for (const s of segs) {
        const poly = polylines.get(s.key);
        // 非共享：按**环的方向**保留子段起点（s.a/s.b 是规范方向，dir=-1 时起点是 s.b）
        if (!poly) { const st = s.dir === 1 ? s.a : s.b; out.push({ x: st.x, y: st.y }); continue; }
        // dir=1 表示原边方向与规范方向一致（poly 从 s.a 出发）
        if (s.dir === 1) {
          for (let k = 0; k + 1 < poly.length; k++) out.push({ x: poly[k].x, y: poly[k].y });
        } else {
          for (let k = poly.length - 1; k > 0; k--) out.push({ x: poly[k].x, y: poly[k].y });
        }
      }
    }
    return out;
  });
}

// ── 海岸碎化（2026-12-03 第三轮）：整条陆地/区域轮廓的平滑 + 多尺度噪声 ──────────────
//
// 用户原话："面包虫啃过的海岸轮廓"。实测 4× 放大：海岸是 8 世界单位一格的**台阶**，
// 45°/90° 直边交替。只加 Chaikin 会把台阶磨成"光滑的波浪台阶"，放大仍是规则弧；
// 真实海岸是多尺度碎线，所以在平滑后再按段插两个法向位移点（两档振幅减半），
// 位移由端点坐标哈希决定 —— 同一条轮廓在**任何调用方**拿到同一份几何。
//
// 只给"整块区域/陆地"的轮廓用（省与省之间的共享边仍走高一段的 `fractalizeRings`）。

/** Chaikin 闭合环（就地不改入参） */
function chaikinClosedLoop(points, passes) {
  let pts = points.map((p) => ({ x: p.x, y: p.y }));
  for (let it = 0; it < passes; it++) {
    const n = pts.length;
    if (n < 3) break;
    const out = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      out.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
      out.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
    }
    pts = out;
  }
  return pts;
}

/**
 * 海岸轮廓碎化：Chaikin 平滑 + 确定性多尺度噪声。
 *
 * @param {Array<{x:number,y:number}>} points 闭合环（首尾不重复）
 * @param {{amplitude?:number, passes?:number}} [opts] amplitude 世界单位（默认 1.2）
 * @returns {Array<{x:number,y:number}>} 新闭合环
 */
export function polishCoastRing(points, opts = {}) {
  const src = Array.isArray(points) ? points.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)) : [];
  if (src.length < 3) return src.map((p) => ({ x: p.x, y: p.y }));
  const passes = Math.max(0, Math.min(4, Math.floor(num(opts.passes, 2))));
  const amp = Math.max(0, num(opts.amplitude, 3));
  // ① 先在**原始格点边**上做噪声（段长 ~1 格 ≈ 8 世界单位，振幅按段长给）——
  //    顺序很重要：先噪声后 Chaikin 得到"自然起伏"；反过来（先 Chaikin 再在碎段上加噪声）
  //    会在 1~2 单位的短段上放大抖动，海岸变成**毛刷**（2026-12-03 实测截图）。
  const base = [];
  const n0 = src.length;
  for (let i = 0; i < n0; i++) {
    const p = src[i], q = src[(i + 1) % n0];
    base.push(p);
    const dx = q.x - p.x, dy = q.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const nx = -dy / len, ny = dx / len;
    const a1 = Math.min(amp, len * 0.35);
    const k1 = hashUnit(ptKey(p, 0.01) + '|' + ptKey(q, 0.01) + '|c0') * a1;
    base.push({ x: p.x + dx * 0.5 + nx * k1, y: p.y + dy * 0.5 + ny * k1 });
  }
  // ② 再 Chaikin 收角
  return chaikinClosedLoop(base, passes);
}

/**
 * polygon-clipping 的 multi（数组的数组的 [x,y]）→ 每条环碎化。
 * @param {Array} multi
 * @param {{amplitude?:number, passes?:number}} [opts]
 */
export function polishCoastMulti(multi, opts = {}) {
  if (!Array.isArray(multi)) return multi;
  return multi.map((poly) => (Array.isArray(poly) ? poly.map((ring) => {
    if (!Array.isArray(ring) || ring.length < 4) return ring;
    const pts = ring.map((p) => ({ x: p[0], y: p[1] }));
    return polishCoastRing(pts, opts).map((p) => [p.x, p.y]);
  }) : poly));
}