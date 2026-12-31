// utils/provinceGen/lakeRings.js — 湖面环形几何（2026-12-31；用户：“湖面是湖面”）
//
// `heightmap.lakes` 原来只存 `{level, cells}`；渲染层拿格心色块当湖面，用户看不到
// 任何能称为“湖面”的东西。这里按 `cells.polys`（Voronoi 格多边形，共边逐位相同）
// 取湖格的外边界，接成闭合环，供新生成的湖画矢量湖面 + 湖岸线。
//
// 只做纯函数：不改 cells / 不改数据；旧项目没有 `rings` 字段，仍走旧渲染（不迁移）。

const Q = 1000;

function q(v) { return Math.round(Number(v) * Q); }
function vkey(x, y) { return q(x) + ',' + q(y); }

/**
 * 取一个湖的边界环（世界坐标点列）。
 * 内部格边会出现两次（两侧湖格），只留出现一次的边 → 湖边界；随后接成闭环。
 * @param {object} cells `buildCells` 产物（需 `polys` / `neighbors`）
 * @param {{cells:number[]}} lake
 * @returns {Array<Array<{x:number,y:number}>>} 一个或多个闭合环（洞/飞地也返回环）
 */
export function lakeBoundaryRings(cells, lake) {
  const rings = [];
  if (!cells || !Array.isArray(cells.polys) || !lake || !Array.isArray(lake.cells) || !lake.cells.length) return rings;
  const edgeMap = new Map();
  const addEdge = (a, b) => {
    const ka = vkey(a.x, a.y);
    const kb = vkey(b.x, b.y);
    const ek = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    const rec = edgeMap.get(ek);
    if (rec) { rec.count++; return; }
    edgeMap.set(ek, { count: 1, ax: a.x, ay: a.y, bx: b.x, by: b.y, ka, kb });
  };
  for (const c of lake.cells) {
    const poly = cells.polys[c];
    if (!poly || poly.length < 6) continue;
    const n = poly.length >> 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      addEdge({ x: poly[i * 2], y: poly[i * 2 + 1] }, { x: poly[j * 2], y: poly[j * 2 + 1] });
    }
  }
  const boundary = [];
  for (const rec of edgeMap.values()) if (rec.count === 1) boundary.push(rec);
  if (!boundary.length) return rings;

  const adj = new Map();
  for (let i = 0; i < boundary.length; i++) {
    for (const k of [boundary[i].ka, boundary[i].kb]) {
      let arr = adj.get(k);
      if (!arr) { arr = []; adj.set(k, arr); }
      arr.push(i);
    }
  }
  const used = new Uint8Array(boundary.length);
  for (let start = 0; start < boundary.length; start++) {
    if (used[start]) continue;
    const e0 = boundary[start];
    used[start] = 1;
    const ring = [{ x: e0.ax, y: e0.ay }, { x: e0.bx, y: e0.by }];
    const startKey = e0.ka;
    let curKey = e0.kb;
    let prevKey = e0.ka;
    let guard = 0;
    while (guard++ <= boundary.length + 2) {
      if (curKey === startKey) break;
      const list = adj.get(curKey) || [];
      let next = -1;
      // 优先走不立刻回头、且未用过的边（碰到 4 度顶点时不跑回头路）
      for (const ei of list) {
        if (used[ei]) continue;
        const e = boundary[ei];
        const other = e.ka === curKey ? e.kb : e.ka;
        if (other === prevKey && list.length > 1) continue;
        next = ei;
        break;
      }
      if (next < 0) for (const ei of list) if (!used[ei]) { next = ei; break; }
      if (next < 0) break;
      const e = boundary[next];
      used[next] = 1;
      const otherKey = e.ka === curKey ? e.kb : e.ka;
      const otherPt = e.ka === curKey ? { x: e.bx, y: e.by } : { x: e.ax, y: e.ay };
      prevKey = curKey;
      curKey = otherKey;
      if (curKey === startKey) break;
      ring.push(otherPt);
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}
