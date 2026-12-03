// utils/ringFractal.js — 省界"有机化"：共享边界整条重做成碎线（两侧逐点相同）
//
// ── 为什么（2026-12-03，用户：**轮廓太直太平** / 轮廓怪异 / 边界扭曲）──────────────
// 内置铺底把 Voronoi 凸块直接当省（`provinceEditing.js` 的 voronoiCells → multiToShape），
// Voronoi 的边是**直线**；真实地图的省界是跟着山河走的**碎线**。
//
// ── 前三轮为什么没做成（别重复踩）────────────────────────────────────────────
// ① 第一轮按"端点精确相等"认共享边：实测 72 省只有 123/1293 条端点相等 → 几乎什么都没动。
// ② 第二轮改成"几何重合"（按别的环落在这条边上的顶点切开再配对），但**容差 0.08 太紧**：
//    实测示例世界 360 省里，所有 >20 单位的长边两端交汇点在两侧差 **0.10~0.23 单位**
//    （省 63 的长边 68.34 vs 省 275 的 68.12，端点最大偏差 0.2277）→ 一条都认不出 →
//    最直的恰恰是最长的那些边，它们全程不动。所以本轮先**焊接交汇点**（容差 snapTol）。
// ③ 第三轮把振幅一路调大也没用：能动的边本来就只是短边，长直边仍是原样。
//
// ── 现在的口径 ─────────────────────────────────────────────────────────────
// ① **只动相邻两省共用的边界**：海岸/外轮廓只有一个省用到，动了就会和海岸线/陆地掩膜/
//    河流裁岸对不上。
// ② **先焊接交汇点**（`snapTol`，默认 0.3 世界单位）：把"同一个交汇点的两份坐标"合成一份，
//    两侧从此逐位相同 —— 既是识别前置条件，也顺手补掉 0.1~0.2 单位的发丝缝。
// ③ **按"同一条链"重建**：把连续、且搭档是同一个省的那串共用小段串成一条**链**，
//    整条链一起粗化 + 重新位移。链两端是不动点（三省交点 / 海岸端点），链中间的
//    旧形状被换掉 —— 所以老项目（已经碎过一次但太直）重跑也能真的变，不是幂等空转。
// ④ **两侧的链完全同一份几何**：链键 = 搭档对 + 两端点键 + 链内最小段键，两侧算出来一致；
//    位移噪声由链键 + 层号 + 段序号决定 → 两侧逐点相同（方向相反）。
// ⑤ **多尺度 + 防折叠**：每层中点细分，振幅按链长比例、封顶（`maxAmp`，默认自动 = 省尺度×0.3），
//    每层衰减 `decay`；单段上的实际振幅再封到段长 45% 以内 —— 保证不会翻折成钩子。
//    收尾两步兜底：转得太急的顶点做松弛（`relaxSharp`，只挪中段顶点、端点不动）；
//    折线自己打结（自交会让填色漏）就把振幅砍半重来。
//
// 判据在 `scripts/tests/unit/test_ring_fractal.js`（12 条，含"交汇点差 0.2 也要认出来"与
// "68 单位长边必须碎"两条）；量化口径见 `build/borders-metric.mjs`
// （共享边界近直段占周长 < 8%）。

/** 默认口径（唯一来源） */
export const RING_FRACTAL_DEFAULTS = Object.freeze({
  depth: 3,          // 细分层数：3 层 = 每条链最多 8 段（4 层更碎但点数 ×2，示例世界实测收益很小）
  amplitude: 0.28,   // 首层振幅 = 链长 × 这个比例（0.06 太细看不出来、0.6 像撕纸）
  minLen: 3,         // 短于这个长度的链不动（世界单位）
  maxAmp: 0,         // 首层振幅上限；0 = 自动（省尺度中位 × 0.3）
  decay: 0.62,       // 每层振幅衰减（0.5 偏光滑、0.75 偏毛刷；配合"段长 45% 封顶"防折叠）
  quantum: 0.01,     // 端点判定精度（与项目文件存盘精度一致）
  overlapEps: 0.08,  // "点在边上"的容差（世界单位）
  snapTol: 0.3,      // 交汇点焊接容差（实测两侧差 0.10~0.23）
  coarsenTol: 1.2,   // 重建前把链粗化到多直（世界单位）：抹掉旧碎点再重建 —— 也让"重跑"不越跑越密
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

function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

function polylineLength(pts) {
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) s += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  return s;
}

function distToSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** 开口折线 RDP 简化（闭合环用不到；链两端是钉死的） */
function rdpOpen(pts, tol) {
  const n = pts.length;
  if (n < 3 || !(tol > 0)) return pts.map((p) => ({ x: p.x, y: p.y }));
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[i], pts[a], pts[b]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push({ x: pts[i].x, y: pts[i].y });
  return out;
}

/**
 * 顶点焊接：把互相在 `tol` 以内的顶点合成一份（取组内第一个顶点的坐标当规范值）。
 * 只做"就近合并"，不做网格吸附 —— 所以不会把形状推到格点上。
 * @returns {{rings:Array<Array<{x:number,y:number}>>, moved:number, maxShift:number, groups:number}}
 */
export function weldRingVertices(rings, tol = RING_FRACTAL_DEFAULTS.snapTol) {
  const list = Array.isArray(rings) ? rings : [];
  const t = Math.max(0, num(tol, 0));
  if (!list.length) return { rings: [], moved: 0, maxShift: 0, groups: 0 };
  const copy = list.map((r) => (r || []).map((p) => ({ x: num(p && p.x, 0), y: num(p && p.y, 0) })));
  if (!(t > 0)) return { rings: copy, moved: 0, maxShift: 0, groups: 0 };
  const cell = t;
  const grid = new Map();
  const ck = (cx, cy) => cx + ',' + cy;
  const reps = [];
  const slot = copy.map((r) => new Int32Array(r.length));
  for (let ri = 0; ri < copy.length; ri++) {
    const ring = copy[ri];
    for (let pi = 0; pi < ring.length; pi++) {
      const p = ring[pi];
      const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
      let found = -1;
      for (let dy = -1; dy <= 1 && found < 0; dy++) {
        for (let dx = -1; dx <= 1 && found < 0; dx++) {
          const arr = grid.get(ck(cx + dx, cy + dy));
          if (!arr) continue;
          for (const r of arr) {
            const rep = reps[r];
            if (Math.hypot(rep.x - p.x, rep.y - p.y) <= t) { found = r; break; }
          }
        }
      }
      if (found < 0) {
        found = reps.length;
        reps.push({ x: p.x, y: p.y });
        const k = ck(cx, cy);
        const arr = grid.get(k);
        if (arr) arr.push(found); else grid.set(k, [found]);
      }
      slot[ri][pi] = found;
    }
  }
  let moved = 0, maxShift = 0;
  const out = copy.map((ring, ri) => ring.map((p, pi) => {
    const rep = reps[slot[ri][pi]];
    const d = Math.hypot(rep.x - p.x, rep.y - p.y);
    if (d > 1e-9) { moved++; if (d > maxShift) maxShift = d; }
    return { x: rep.x, y: rep.y };
  }));
  return { rings: out, moved, maxShift, groups: reps.length };
}

/**
 * 多尺度中点细分位移（一条链 → 碎线）。
 * 每层在每个子段中点加法向位移；单段上的实际振幅封到段长 45% 以内 → 不会翻折成钩子。
 */
function displacePolyline(pts, key, amp0, depth, decay) {
  let out = pts.map((p) => ({ x: p.x, y: p.y }));
  let amp = amp0;
  for (let level = 0; level < depth; level++) {
    const next = [out[0]];
    for (let i = 0; i + 1 < out.length; i++) {
      const a = out[i], b = out[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-9)) { next.push({ x: b.x, y: b.y }); continue; }
      const nx = -dy / len, ny = dx / len;
      const use = Math.min(amp, len * 0.45);
      const off = hashUnit(key + '|' + level + '|' + i) * use;
      next.push({ x: (a.x + b.x) / 2 + nx * off, y: (a.y + b.y) / 2 + ny * off });
      next.push({ x: b.x, y: b.y });
    }
    out = next;
    amp *= decay;
  }
  return out;
}

/** 折线里最尖锐的那个转向（相邻两段的 cos；-1 = 完全回勾） */
function worstTurnCos(pts) {
  let worst = 1;
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const v1x = b.x - a.x, v1y = b.y - a.y;
    const v2x = c.x - b.x, v2y = c.y - b.y;
    const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-9 || l2 < 1e-9) continue;
    const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
    if (cos < worst) worst = cos;
  }
  return worst;
}

/** 折线自己有没有真交叉（非相邻段相交）—— 有就成了"打结"，填色会漏 */
function polylineSelfCrosses(pts) {
  const n = pts.length;
  if (n < 4) return false;
  for (let i = 0; i + 1 < n; i++) {
    const a = pts[i], b = pts[i + 1];
    const bx0 = Math.min(a.x, b.x), bx1 = Math.max(a.x, b.x);
    const by0 = Math.min(a.y, b.y), by1 = Math.max(a.y, b.y);
    for (let j = i + 2; j + 1 < n; j++) {
      const c = pts[j], d = pts[j + 1];
      if (Math.max(c.x, d.x) < bx0 || Math.min(c.x, d.x) > bx1) continue;
      if (Math.max(c.y, d.y) < by0 || Math.min(c.y, d.y) > by1) continue;
      const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
      if (Math.abs(den) < 1e-12) continue;
      const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
      const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
      if (t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6) return true;
    }
  }
  return false;
}

/**
 * 收尖刺：位移会把原有夹角再拧 ±40°，尖锐拐角会变成"回勾/毛刺"。
 * 这里只对**转得太急**的中段顶点做"往邻点中点挪一点"的松弛（端点永远不动），
 * 比"整条链丢掉重来"温和得多 —— 实测按"折就丢链"会扔掉 40% 的链（那些恰恰是最碎的边）。
 */
function relaxSharp(pts, passes = 2, limitCos = -0.55, pull = 0.4) {
  let cur = pts.map((p) => ({ x: p.x, y: p.y }));
  for (let pass = 0; pass < passes; pass++) {
    const next = cur.map((p) => ({ x: p.x, y: p.y }));
    for (let i = 1; i + 1 < cur.length; i++) {
      const a = cur[i - 1], b = cur[i], c = cur[i + 1];
      const v1x = b.x - a.x, v1y = b.y - a.y;
      const v2x = c.x - b.x, v2y = c.y - b.y;
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      if (l1 < 1e-9 || l2 < 1e-9) continue;
      const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cos >= limitCos) continue;
      const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2;
      next[i] = { x: b.x + (mx - b.x) * pull, y: b.y + (my - b.y) * pull };
    }
    cur = next;
  }
  return cur;
}

/** 去掉相邻重复点（链端点与下一块起点重合是正常的） */
function dedupeRing(ring, eps = 1e-7) {
  const out = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < eps && Math.abs(last.y - p.y) < eps) continue;
    out.push(p);
  }
  while (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps) out.pop(); else break;
  }
  return out;
}

/**
 * 给一批**闭合环**做共享边界有机化。
 *
 * @param {Array<Array<{x:number,y:number}>>} rings 同一张底图上所有省的环
 * @param {object} [opts] 见 `RING_FRACTAL_DEFAULTS`；`opts.stats`（对象）会填统计供脚本回报
 * @returns {Array<Array<{x:number,y:number}>>} 新的环数组（输入不被修改）
 */
export function fractalizeRings(rings, opts = {}) {
  const list = Array.isArray(rings) ? rings : [];
  const depth = Math.max(0, Math.min(6, Math.floor(num(opts.depth, RING_FRACTAL_DEFAULTS.depth))));
  const ampRatio = Math.max(0, num(opts.amplitude, RING_FRACTAL_DEFAULTS.amplitude));
  const minLen = Math.max(0, num(opts.minLen, RING_FRACTAL_DEFAULTS.minLen));
  const maxAmpOpt = Math.max(0, num(opts.maxAmp, RING_FRACTAL_DEFAULTS.maxAmp));
  const decay = Math.max(0.1, Math.min(0.95, num(opts.decay, RING_FRACTAL_DEFAULTS.decay)));
  const q = Math.max(1e-6, num(opts.quantum, RING_FRACTAL_DEFAULTS.quantum));
  const eps = Math.max(1e-6, num(opts.overlapEps, RING_FRACTAL_DEFAULTS.overlapEps));
  const snapTol = Math.max(0, num(opts.snapTol, RING_FRACTAL_DEFAULTS.snapTol));
  const coarsenTol = Math.max(0, num(opts.coarsenTol, RING_FRACTAL_DEFAULTS.coarsenTol));
  const copyRing = (r) => (r || []).map((p) => ({ x: num(p && p.x, 0), y: num(p && p.y, 0) }));
  const origin = list.map(copyRing);
  if (!list.length) return [];
  if (depth === 0 || ampRatio === 0) return origin;

  // ── ① 焊接交汇点（两侧的"同一个点"合成一份）────────────────────────────────
  const welded = weldRingVertices(origin, snapTol);
  const base = welded.rings;
  const stats = opts.stats && typeof opts.stats === 'object' ? opts.stats : null;
  if (stats) {
    stats.weldedMoved = welded.moved;
    stats.weldedMaxShift = +welded.maxShift.toFixed(4);
    stats.chains = 0; stats.rebuilt = 0; stats.folded = 0; stats.tooShort = 0; stats.dropLen = 0;
  }

  // 省尺度（面积中位的平方根）→ 自动振幅上限
  let autoAmp = 0;
  if (!(maxAmpOpt > 0)) {
    const areas = base.map((r) => Math.abs(ringArea(r))).filter((a) => a > 0).sort((a, b) => a - b);
    const med = areas.length ? areas[Math.floor(areas.length / 2)] : 0;
    autoAmp = med > 0 ? Math.sqrt(med) * 0.3 : 8;
  }
  const maxAmp = maxAmpOpt > 0 ? maxAmpOpt : Math.max(4, autoAmp);

  // ── ② 每条边按"落在它上面的别的顶点"切开（几何重合）────────────────────────
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let segCount = 0;
  for (const ring of base) {
    for (const p of ring) {
      if (!p) continue;
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    segCount += ring.length;
  }
  if (!(maxX > minX && maxY > minY)) return origin;
  const cell = Math.max(1, Math.sqrt(((maxX - minX) * (maxY - minY)) / Math.max(1, segCount)) * 2);
  const cols = Math.ceil((maxX - minX) / cell) + 1;
  const bkey = (cx, cy) => cy * cols + cx;
  const buckets = new Map();
  for (let ri = 0; ri < base.length; ri++) {
    const ring = base[ri];
    for (let pi = 0; pi < ring.length; pi++) {
      const p = ring[pi];
      if (!p) continue;
      const k = bkey(Math.floor((p.x - minX) / cell), Math.floor((p.y - minY) / cell));
      const arr = buckets.get(k);
      if (arr) arr.push({ p, ri }); else buckets.set(k, [{ p, ri }]);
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
        if (arr) for (const it of arr) out.push(it);
      }
    }
    return out;
  };

  const ringParts = base.map((ring, ri) => {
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

  // ── ③ 每段被哪些环用到（≥2 才是共用边）────────────────────────────────────
  const users = new Map();
  for (let ri = 0; ri < base.length; ri++) {
    for (const segs of ringParts[ri]) {
      for (const s of segs) {
        let arr = users.get(s.key);
        if (!arr) { arr = []; users.set(s.key, arr); }
        if (arr.indexOf(ri) < 0) arr.push(ri);
      }
    }
  }
  const partnerOf = (s, ri) => {
    const u = users.get(s.key);
    if (!u || u.length !== 2) return -1;
    return u[0] === ri ? u[1] : u[0];
  };

  // ── ④ 串链：连续、搭档相同、首尾相接的共用小段 → 一条链 ─────────────────────
  const chainSeeds = new Map();       // 链键 → 规范方向顶点
  const blocksList = [];
  for (let ri = 0; ri < base.length; ri++) {
    const flat = [];
    for (let i = 0; i < base[ri].length; i++) for (const s of (ringParts[ri][i] || [])) flat.push(s);
    const n = flat.length;
    if (!n) { blocksList.push([]); continue; }
    const contiguous = (s1, s2) => {
      const e = s1.dir === 1 ? s1.b : s1.a;
      const st = s2.dir === 1 ? s2.a : s2.b;
      return Math.hypot(e.x - st.x, e.y - st.y) <= Math.max(eps, 1e-6);
    };
    const sameLink = (s1, s2) => {
      const p1 = partnerOf(s1, ri);
      return p1 >= 0 && p1 === partnerOf(s2, ri) && contiguous(s1, s2);
    };
    // 从"断点"开始走，保证一条链不会被环的首尾拆成两半
    let start = 0;
    for (let k = 0; k < n; k++) {
      if (!sameLink(flat[(k - 1 + n) % n], flat[k])) { start = k; break; }
    }
    const rot = flat.slice(start).concat(flat.slice(0, start));
    const blocks = [];
    let k = 0;
    while (k < n) {
      const partner = partnerOf(rot[k], ri);
      if (partner < 0) { blocks.push({ kind: 'seg', seg: rot[k] }); k++; continue; }
      let j = k + 1;
      while (j < n && partnerOf(rot[j], ri) === partner && contiguous(rot[j - 1], rot[j])) j++;
      const verts = [];
      for (let m = k; m < j; m++) {
        const s = rot[m];
        verts.push(s.dir === 1 ? { x: s.a.x, y: s.a.y } : { x: s.b.x, y: s.b.y });
      }
      const lastSeg = rot[j - 1];
      const endPt = lastSeg.dir === 1 ? lastSeg.b : lastSeg.a;
      verts.push({ x: endPt.x, y: endPt.y });
      const first = verts[0], last = verts[verts.length - 1];
      const forward = ptKey(first, q) <= ptKey(last, q);
      const canon = forward ? verts : verts.slice().reverse();
      let midKey = rot[k].key;
      for (let m = k; m < j; m++) if (rot[m].key < midKey) midKey = rot[m].key;
      const pair = ri < partner ? ri + ':' + partner : partner + ':' + ri;
      const ck = pair + '|' + ptKey(canon[0], q) + '|' + ptKey(canon[canon.length - 1], q) + '|' + midKey;
      if (!chainSeeds.has(ck)) chainSeeds.set(ck, canon);
      blocks.push({ kind: 'chain', ck, forward });
      k = j;
    }
    blocksList.push(blocks);
  }

  // ── ⑤ 每条链：粗化 → 多尺度位移 → 收尖刺 / 防打结 ──────────────────────────
  const polys = new Map();
  for (const [ck, seed] of chainSeeds) {
    if (stats) stats.chains++;
    const len = polylineLength(seed);
    if (!(len >= minLen)) { if (stats) stats.tooShort++; continue; }
    const amp0 = Math.min(maxAmp, len * ampRatio);
    if (!(amp0 > 0)) continue;
    const coarse = rdpOpen(seed, coarsenTol);
    let poly = relaxSharp(displacePolyline(coarse, ck, amp0, depth, decay), 2);
    // 兜底两步：① 还有回勾 → 振幅砍半；② 折线自己打结（自交会让填色漏）→ 再砍半
    if (worstTurnCos(poly) < -0.93) {
      poly = relaxSharp(displacePolyline(coarse, ck, amp0 * 0.5, depth, decay), 2);
    }
    if (polylineSelfCrosses(poly)) {
      const softer = relaxSharp(displacePolyline(coarse, ck, amp0 * 0.5, depth, decay), 2);
      if (!polylineSelfCrosses(softer)) poly = softer;
    }
    if (poly && worstTurnCos(poly) >= -0.98) {
      polys.set(ck, poly);
      if (stats) stats.rebuilt++;
    } else if (stats) { stats.folded++; stats.dropLen += len; }
  }
  if (!polys.size) return origin;

  // ── ⑥ 重放：链用新折线，其余段按原样 ───────────────────────────────────────
  return base.map((ring, ri) => {
    const blocks = blocksList[ri] || [];
    if (!blocks.length) return ring.map((p) => ({ x: p.x, y: p.y }));
    const out = [];
    for (const b of blocks) {
      if (b.kind === 'seg') {
        const s = b.seg;
        const st = s.dir === 1 ? s.a : s.b;
        out.push({ x: st.x, y: st.y });
        continue;
      }
      const poly = polys.get(b.ck);
      if (!poly) {
        // 没位移（链太短或放弃）→ 退回这条链原本的每一小段起点
        const seed = chainSeeds.get(b.ck) || [];
        const seq = b.forward ? seed.slice(0, -1) : seed.slice(1).reverse();
        for (const p of seq) out.push({ x: p.x, y: p.y });
        continue;
      }
      if (b.forward) {
        for (let m = 0; m + 1 < poly.length; m++) out.push({ x: poly[m].x, y: poly[m].y });
      } else {
        for (let m = poly.length - 1; m > 0; m--) out.push({ x: poly[m].x, y: poly[m].y });
      }
    }
    const clean = dedupeRing(out);
    return clean.length >= 3 ? clean : ring.map((p) => ({ x: p.x, y: p.y }));
  });
}

// ── 海岸碎化（2026-12-03 第三轮）：整条陆地/区域轮廓的平滑 + 多尺度噪声 ──────────────
//
// 用户原话："面包虫啃过的海岸轮廓"。实测 4× 放大：海岸是 8 世界单位一格的**台阶**，
// 45°/90° 直边交替。只加 Chaikin 会把台阶磨成"光滑的波浪台阶"，放大仍是规则弧；
// 真实海岸是多尺度碎线，所以在平滑后再按段插两个法向位移点（两档振幅减半），
// 位移由端点坐标哈希决定 —— 同一条轮廓在**任何调用方**拿到同一份几何。
//
// 只给"整块区域/陆地"的轮廓用（省与省之间的共享边走 `fractalizeRings`）。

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
