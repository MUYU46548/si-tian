// utils/ringFractal.js — 省界"有机化"：把共享边细分 + 噪声位移，长出来的边界不再是 Voronoi 直边
//
// ── 为什么（2026-12-03，用户：**轮廓怪异/边界扭曲**）──────────────────────────
// 实测两份数据：
//   示例世界.sitian   72 省，顶点 4~92，中位 18
//   绒花计划.sitian   415 省，顶点 4~690，中位 **8**，219/415 ≤8 点（id 前缀 `prov_batch_`）
// 也就是这些省是内置"铺底"生成器的 **Voronoi 凸块**（`provinceEditing.js` 里
// `voronoiCells(...)` → 直接 `multiToShape`），每个省就是 5~6 个顶点的多边形；
// 渲染端对非栅格环又**不做平滑**（`provinceShape.js:498` 原样返回）→ 屏幕上全是直线。
// 真实地图的省界是跟着山河走的**碎线**，不是 Voronoi 边。
//
// ── 口径（为什么这么做，而不是渲染端随便磨圆）────────────────────────────────
// ① **只动共享边**（相邻两省共用的那条）。海岸/陆地外轮廓是"只有一个省用到"的边，
//    动了它就会和海岸线/陆地掩膜对不上（河流裁岸、浅滩带、导出全都按它算）。
// ② **共享边必须两侧一致**：同一条边按"规范方向（端点字典序）+ 端点/层级/序号"生成
//    确定性噪声，两侧只是方向相反 → 位移完全相同，不会裂开成一条缝。
// ③ 噪声走中点细分（每层振幅减半），幅度按边长比例给并封顶 —— 长边长碎、短边只轻微抖。
//
// 渲染端**不**做这件事：那是每秒几十次的开销，而且会把用户手绘的省界也搅乱。

/** 默认口径（唯一来源） */
export const RING_FRACTAL_DEFAULTS = Object.freeze({
  depth: 3,          // 细分层数：3 层 = 每条边最多 8 段
  amplitude: 0.2,    // 首层振幅 = 边长 × 这个比例（0.06 太细看不出来、0.6 像撕纸；0.2 是 3× 截图上肉眼刚好的量）
  minLen: 6,         // 短于这个长度的边不细分（世界单位）
  maxAmp: 5,         // 首层振幅上限（世界单位）
  quantum: 0.01,     // 端点判定精度（与项目文件存盘精度一致）
});

function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }

/** 端点量化键（存盘精度 0.01） */
function ptKey(p, q) {
  const r = (v) => Math.round(num(v, 0) / q) * q;
  return r(p.x).toFixed(2) + ',' + r(p.y).toFixed(2);
}

/** 确定性伪随机：同样的字符串永远同一个数（-1…1） */
function hashUnit(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // 取高位做符号与幅度
  const u = ((h >>> 8) & 0xffff) / 0xffff;   // 0…1
  return u * 2 - 1;
}

/**
 * 给一批**闭合环**做共享边有机化。
 *
 * @param {Array<Array<{x:number,y:number}>>} rings 同一张底图上所有省的环（共享边靠端点按键配对）
 * @param {{depth?:number, amplitude?:number, minLen?:number, maxAmp?:number, quantum?:number}} [opts]
 * @returns {Array<Array<{x:number,y:number}>>} 等长的新环数组（输入不被修改）
 */
export function fractalizeRings(rings, opts = {}) {
  const list = Array.isArray(rings) ? rings : [];
  const depth = Math.max(0, Math.min(5, Math.floor(num(opts.depth, RING_FRACTAL_DEFAULTS.depth))));
  const ampRatio = Math.max(0, num(opts.amplitude, RING_FRACTAL_DEFAULTS.amplitude));
  const minLen = Math.max(0, num(opts.minLen, RING_FRACTAL_DEFAULTS.minLen));
  const maxAmp = Math.max(0, num(opts.maxAmp, RING_FRACTAL_DEFAULTS.maxAmp));
  const q = Math.max(1e-6, num(opts.quantum, RING_FRACTAL_DEFAULTS.quantum));
  if (!list.length || depth === 0 || ampRatio === 0) return list.map((r) => r.map((p) => ({ x: p.x, y: p.y })));

  // ── ① 建边表：共享边只建一次（键 = 端点字典序）────────────────────────────
  const edges = new Map();     // key → { a, b, count, canon: 'ab'|'ba' }
  const ringKeys = list.map((ring) => {
    const keys = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], n = ring[(i + 1) % ring.length];
      if (!p || !n) { keys.push(null); continue; }
      const ka = ptKey(p, q), kb = ptKey(n, q);
      const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
      keys.push({ key, fromKey: ka });
      const e = edges.get(key);
      if (e) e.count += 1;
      else edges.set(key, { a: ka < kb ? p : n, b: ka < kb ? n : p, aKey: ka < kb ? ka : kb, count: 1 });
    }
    return keys;
  });

  // ── ② 共享边做中点细分 + 确定性位移 ──────────────────────────────────────
  const polylines = new Map();  // key → [p0 … pn]（按规范方向 a→b）
  for (const [key, e] of edges) {
    if (e.count < 2) continue;                    // 海岸/外轮廓：一个字不动
    const ax = num(e.a.x, 0), ay = num(e.a.y, 0), bx = num(e.b.x, 0), by = num(e.b.y, 0);
    const len = Math.hypot(bx - ax, by - ay);
    if (len < minLen) continue;
    const nx = -(by - ay) / len, ny = (bx - ax) / len;   // 单位法向
    let pts = [{ x: ax, y: ay }, { x: bx, y: by }];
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
    polylines.set(key, pts);
  }
  if (!polylines.size) return list.map((r) => r.map((p) => ({ x: p.x, y: p.y })));

  // ── ③ 按环重放：每段共享边用它的细分点（方向反转时倒序）──────────────────
  return list.map((ring, ri) => {
    const keys = ringKeys[ri];
    const out = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      if (!p) continue;
      const info = keys[i];
      const poly = info && polylines.get(info.key);
      if (!poly) { out.push({ x: p.x, y: p.y }); continue; }
      // 规范方向 a→b：poly 首点就是 a。当前点若等于 a → 正序；否则倒序
      const startIsA = info.fromKey === edges.get(info.key).aKey;
      if (startIsA) for (let k = 0; k + 1 < poly.length; k++) out.push({ x: poly[k].x, y: poly[k].y });
      else for (let k = poly.length - 1; k > 0; k--) out.push({ x: poly[k].x, y: poly[k].y });
    }
    return out;
  });
}
