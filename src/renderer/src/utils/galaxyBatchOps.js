// utils/galaxyBatchOps.js —— 星域图「批量变换」的纯函数（2026-12-26 P1 编辑器）
//
// 只算坐标，不碰 DOM / store / 随机数：输入一组 `{ id, x, y }` → 输出同形数组。
// 调用方（GalaxyMap 的批量操作区）拿着结果走 `store.applyNodePositionsBatch`（一条 undo）。
//
// 为什么单独一层：
//   · 旋转 / 镜像 / 间距松弛 是纯几何，能直接在 Node 里钉判据（`unit/test_galaxy_batch_ops.js`）；
//   · 放进组件里就又回到"改完靠眼睛看"的老路。
//
// 口径：
//   · 所有变换都绕**选中点的质心**做（整组不漂走）；
//   · 角度制（度），顺时针为正（屏幕坐标 y 向下，与 canvas 一致）；
//   · 坐标保留两位小数（与生成器坐标同一量级，避免浮点尾巴）；
//   · 少于 2 个点或坐标非有限值 → 原样返回（不抛错）。

function finitePoint(p) {
  return p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

/** 选中点质心（空数组 → {x:0,y:0}） */
export function batchCentroid(points) {
  const list = (points || []).filter(finitePoint);
  if (!list.length) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of list) { sx += p.x; sy += p.y; }
  return { x: sx / list.length, y: sy / list.length };
}

/** 绕质心旋转 angleDeg 度（顺时针为正） */
export function rotatePoints(points, angleDeg) {
  const list = (points || []).filter(finitePoint);
  if (list.length < 2) return list.map(p => ({ id: p.id, x: p.x, y: p.y }));
  const c = batchCentroid(list);
  const rad = ((Number(angleDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return list.map((p) => {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    return {
      id: p.id,
      x: round2(c.x + dx * cos - dy * sin),
      y: round2(c.y + dx * sin + dy * cos),
    };
  });
}

/**
 * 绕质心镜像。
 * @param {'x'|'y'} axis 'x' = 左右镜像（x → 2cx − x）；'y' = 上下镜像（y → 2cy − y）
 */
export function mirrorPoints(points, axis) {
  const list = (points || []).filter(finitePoint);
  if (list.length < 2) return list.map(p => ({ id: p.id, x: p.x, y: p.y }));
  const c = batchCentroid(list);
  return list.map((p) => ({
    id: p.id,
    x: round2(axis === 'y' ? p.x : 2 * c.x - p.x),
    y: round2(axis === 'x' ? p.y : 2 * c.y - p.y),
  }));
}

/**
 * 间距松弛：把彼此距离 < minDist 的点推开（两两斥力/2），迭代到不再有重叠或次数用尽。
 * 保持整组质心不变（最后平移回原质心）。
 * @param {Array} points
 * @param {{minDist?:number, iterations?:number}} [opts]
 */
export function relaxPoints(points, opts = {}) {
  const list = (points || []).filter(finitePoint).map(p => ({ id: p.id, x: p.x, y: p.y }));
  if (list.length < 2) return list;
  const minDist = Number.isFinite(opts.minDist) && opts.minDist > 0 ? opts.minDist : 90;
  const iterations = Number.isFinite(opts.iterations) && opts.iterations > 0 ? opts.iterations : 40;
  const c0 = batchCentroid(list);
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        let dx = list[j].x - list[i].x;
        let dy = list[j].y - list[i].y;
        let d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        moved = true;
        if (d < 1e-6) {
          // 完全重合：给一个确定性的方向（按 i/j 取角度），不引随机
          const a = ((i * 37 + j * 53) % 360) * Math.PI / 180;
          dx = Math.cos(a);
          dy = Math.sin(a);
          d = 1;
        }
        const push = (minDist - d) / 2;
        const ux = dx / d;
        const uy = dy / d;
        list[i].x -= ux * push;
        list[i].y -= uy * push;
        list[j].x += ux * push;
        list[j].y += uy * push;
      }
    }
    if (!moved) break;
  }
  const c1 = batchCentroid(list);
  const ox = c0.x - c1.x;
  const oy = c0.y - c1.y;
  return list.map(p => ({ id: p.id, x: round2(p.x + ox), y: round2(p.y + oy) }));
}

/** 任意两点之间的最小距离（判据/提示用） */
export function minPairDist(points) {
  const list = (points || []).filter(finitePoint);
  let m = Infinity;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const d = Math.hypot(list[j].x - list[i].x, list[j].y - list[i].y);
      if (d < m) m = d;
    }
  }
  return m === Infinity ? 0 : m;
}
