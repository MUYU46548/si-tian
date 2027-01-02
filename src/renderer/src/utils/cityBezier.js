/**
 * cityBezier.js —— 城市曲线：过点样条（Catmull-Rom）+ 顶点控制柄（平滑 / 尖角 / 对称）
 *
 * 数据（挂在 road / river 对象上，可选）：
 *   obj.handles = [ { ix, iy, ox, oy } | null, ... ]   与 pts 等长（文档米，相对该顶点的偏移）
 *     ix/iy = 入柄（指向前一个顶点）；ox/oy = 出柄（指向后一个顶点）
 *   obj.hkind   = [ 'smooth' | 'symmetric' | 'corner' ] 可选（缺省 smooth）
 *   obj.smooth  = true 时（无柄）仍走原 Catmull-Rom，行为与旧版逐点一致
 *
 * 单源采样：sampleCityPath(pts, handles, smooth, segsPer) —— 渲染（cityDocRender / cityAncientMap）
 * 与命中 / 导出共用；无柄时与旧 sampleSmooth 逐点一致。
 */

export function hasBezierHandles(obj) {
  return !!(obj && Array.isArray(obj.handles) && obj.handles.some((h) => h && (h.ox || h.oy || h.ix || h.iy)));
}

/** Catmull-Rom 过点细分（原 cityDocRender.sampleSmooth 同式；保留导出兼容） */
export function catmullRom(pts, segsPer = 10) {
  if (!Array.isArray(pts) || pts.length < 3) return Array.isArray(pts) ? pts.map((p) => [p[0], p[1]]) : [];
  const out = [];
  const n = pts.length;
  const sp = Math.max(2, Math.min(24, Math.round(segsPer) || 10));
  for (let i = 0; i + 1 < n; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
    for (let j = 0; j < sp; j++) {
      const t = j / sp, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  out.push([pts[n - 1][0], pts[n - 1][1]]);
  return out;
}

/**
 * 统一路径采样：有柄 → 三次贝塞尔（每段用两端控制柄）；无柄 + smooth → Catmull-Rom；否则原样。
 * @returns {number[][]} 采样后的点列（文档米）
 */
export function sampleCityPath(pts, handles, smooth, segsPer = 10) {
  if (!Array.isArray(pts) || pts.length < 2) return Array.isArray(pts) ? pts.map((p) => [p[0], p[1]]) : [];
  const anyHandle = Array.isArray(handles) && handles.some((h) => h && (h.ox || h.oy || h.ix || h.iy));
  if (!anyHandle) {
    if (smooth && pts.length >= 3) return catmullRom(pts, segsPer);
    return pts.map((p) => [p[0], p[1]]);
  }
  const n = pts.length;
  const sp = Math.max(2, Math.min(24, Math.round(segsPer) || 10));
  const out = [[pts[0][0], pts[0][1]]];
  for (let i = 0; i + 1 < n; i++) {
    const p1 = pts[i], p2 = pts[i + 1];
    const h1 = Array.isArray(handles) ? handles[i] : null;
    const h2 = Array.isArray(handles) ? handles[i + 1] : null;
    const curved = !!(h1 && (h1.ox || h1.oy)) || !!(h2 && (h2.ix || h2.iy));
    if (!curved) { out.push([p2[0], p2[1]]); continue; }
    const c1x = p1[0] + ((h1 && Number.isFinite(h1.ox)) ? h1.ox : 0);
    const c1y = p1[1] + ((h1 && Number.isFinite(h1.oy)) ? h1.oy : 0);
    const c2x = p2[0] + ((h2 && Number.isFinite(h2.ix)) ? h2.ix : 0);
    const c2y = p2[1] + ((h2 && Number.isFinite(h2.iy)) ? h2.iy : 0);
    for (let j = 1; j <= sp; j++) {
      const t = j / sp, u = 1 - t;
      const x = u * u * u * p1[0] + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p2[0];
      const y = u * u * u * p1[1] + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p2[1];
      out.push([x, y]);
    }
  }
  return out;
}

/** 控制点（供 Canvas2D bezierCurveTo 用）：第 i 段的 cp1 / cp2；无柄段返回 null */
export function segmentControls(pts, handles, i, smooth) {
  const n = pts.length;
  if (i < 0 || i + 1 >= n) return null;
  const p1 = pts[i], p2 = pts[i + 1];
  const h1 = Array.isArray(handles) ? handles[i] : null;
  const h2 = Array.isArray(handles) ? handles[i + 1] : null;
  if ((h1 && (h1.ox || h1.oy)) || (h2 && (h2.ix || h2.iy))) {
    return {
      cp1: [p1[0] + ((h1 && Number.isFinite(h1.ox)) ? h1.ox : 0), p1[1] + ((h1 && Number.isFinite(h1.oy)) ? h1.oy : 0)],
      cp2: [p2[0] + ((h2 && Number.isFinite(h2.ix)) ? h2.ix : 0), p2[1] + ((h2 && Number.isFinite(h2.iy)) ? h2.iy : 0)],
    };
  }
  if (smooth && n >= 3) {
    const p0 = pts[Math.max(0, i - 1)], p3 = pts[Math.min(n - 1, i + 2)];
    return {
      cp1: [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6],
      cp2: [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6],
    };
  }
  return null;
}

/** 取/补 handles 数组（长度与 pts 对齐） */
export function ensureHandles(obj) {
  if (!Array.isArray(obj.handles) || obj.handles.length !== obj.pts.length) {
    const old = Array.isArray(obj.handles) ? obj.handles : [];
    obj.handles = obj.pts.map((_, i) => old[i] || null);
  }
  return obj.handles;
}

/** 缺省出柄（沿 Catmull-Rom 切线方向，长度 = 邻点距 / 6） */
export function defaultOutHandle(pts, i) {
  const n = pts.length;
  const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(n - 1, i + 1)];
  return [(next[0] - prev[0]) / 6, (next[1] - prev[1]) / 6];
}

/**
 * 设一个顶点的控制柄（原地改 obj）。which: 'in' | 'out'；dx,dy 为相对顶点的偏移（文档米）。
 * mode: 'smooth'（共线反向、长度各自保留）| 'symmetric'（共线反向、等长）| 'corner'（互不约束）
 */
export function setVertexHandle(obj, index, which, dx, dy, mode = 'smooth') {
  if (!obj || !Array.isArray(obj.pts) || index < 0 || index >= obj.pts.length) return false;
  const hs = ensureHandles(obj);
  const cur = hs[index] || { ix: 0, iy: 0, ox: 0, oy: 0 };
  const next = { ix: cur.ix || 0, iy: cur.iy || 0, ox: cur.ox || 0, oy: cur.oy || 0 };
  if (which === 'in') { next.ix = dx; next.iy = dy; } else { next.ox = dx; next.oy = dy; }
  const m = mode || 'smooth';
  if (m === 'symmetric') {
    if (which === 'in') { next.ox = -dx; next.oy = -dy; } else { next.ix = -dx; next.iy = -dy; }
  } else if (m === 'smooth') {
    const L = Math.hypot(dx, dy);
    if (L > 1e-6) {
      const ux = -dx / L, uy = -dy / L;
      if (which === 'in') {
        const lo = Math.hypot(next.ox, next.oy) || L;
        next.ox = ux * lo; next.oy = uy * lo;
      } else {
        const li = Math.hypot(next.ix, next.iy) || L;
        next.ix = ux * li; next.iy = uy * li;
      }
    }
  }
  hs[index] = (Math.abs(next.ix) + Math.abs(next.iy) + Math.abs(next.ox) + Math.abs(next.oy)) > 1e-6 ? next : null;
  if (!Array.isArray(obj.hkind)) obj.hkind = obj.pts.map(() => null);
  obj.hkind[index] = m;
  return true;
}

/** 顶点类型循环：平滑 → 对称 → 尖角 → 平滑（尖角会清掉该点控制柄） */
export function cycleVertexKind(obj, index) {
  if (!obj || !Array.isArray(obj.pts) || index < 0 || index >= obj.pts.length) return null;
  if (!Array.isArray(obj.hkind)) obj.hkind = obj.pts.map(() => null);
  const cur = obj.hkind[index] || (hasBezierHandles(obj) ? 'smooth' : 'corner');
  const order = ['smooth', 'symmetric', 'corner'];
  const next = order[(order.indexOf(cur) + 1) % order.length];
  obj.hkind[index] = next;
  if (next === 'corner') {
    if (Array.isArray(obj.handles)) obj.handles[index] = null;
  } else {
    // 没柄时补一对默认柄（按 Catmull-Rom 切线）
    const hs = ensureHandles(obj);
    if (!hs[index]) {
      const t = defaultOutHandle(obj.pts, index);
      hs[index] = { ix: -t[0], iy: -t[1], ox: t[0], oy: t[1] };
    }
  }
  return next;
}

/** 采样一个 road/river 对象（渲染/命中/导出同源） */
export function sampleObjectPath(obj, segsPer = 10) {
  if (!obj || !Array.isArray(obj.pts)) return [];
  return sampleCityPath(obj.pts, obj.handles, !!obj.smooth, segsPer);
}
