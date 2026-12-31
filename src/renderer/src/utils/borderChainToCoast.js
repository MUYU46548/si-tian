// utils/borderChainToCoast.js — 省界链「收口」（2026-12-15，纯几何、Node 可测）
//
// ── 病根（2026-12-15 量出来的，别凭印象改）──────────────────────────────────
// 省界现在只描「省-省共边」（`utils/provinceBorderEdges.js`），共边来自
// `renderEdgeIndexFor` —— 它按 **1e-3 量化** 把两条边的端点认成同一条边。
// 但渲染环是**逐环独立平滑**的（`provinceShape.ringPointsForRender`：拔针 → 拉普拉斯 40
// → Chaikin 1）：相邻两省在同一条共享边上，末端附近的顶点会漂 0.01~0.5 世界单位
// （一侧要拐进自己的海岸、另一侧的上下文不同）。量化键对不上 → 那一段被判成
// 「只属于一个省」的边（= 海岸）→ **省界线在内陆就断了**。
//
// `验收-20261205.sitian / sample_land / 300 省` 实测：
//   · 省界开链端点 **2448** 个，**没有一个**落在原始海岸线上（p10 6.1 世界单位）；
//     2341 个离岸 > 4 世界单位（314% 下 ≈60px 的断头）。
//   · 渲染索引里 130,141 条「单省边」中，58,567 条（45%）能在 0.25 内配上
//     另一个省的近邻平行边 —— 它们本来是省界。
//
// ── 处置（只补画，不动几何 / 不动平滑 / 不动填充）───────────────────────────
// 对每条共边链的**开链端点**：沿它所属省的**渲染环**往前走，遇到下面任一条件就收：
//   ① 走到“原始共边索引里的海岸边”= 到岸收口；
//   ② 走到另一条省界链已有的顶点（`networkKeys`）= 接到现有网络，不再重复描。
// 走的是**填色用的同一串渲染顶点** → 补出来的线必然贴在填色边上；判到岸用的是
// **原始共边索引**（原始格点逐位相同，拓扑准）→ 不受平滑漂移影响。
//
// 2026-12-31（卡 `656f0a73` #10-13）：判岸口径改“共边里**恰好一个陆地省**”——
// 旧口径 `provs.length === 1` 在有海区的图里会把“陆地省 ↔ 海区”共边（provs 2 家）当成
// 不是岸，省界链于是越过接岸点继续沿环走进海里，画成海上半截边界线（旧图 638 个延伸端里
// 59 个这样）。`ctx.isLand` 由省界层传入（按 terrain 的 kind 算）；不传时退回旧口径（无海区
// 的图/旧调用方/单测语义不变）。
//
// ⚠️ 不在这里做「按距离焊接」：实测那样只能盖住 45% 的断头，而且会把窄省
//    （<0.5 世界单位）的边界误并。这一层的判据只有一条：**走到岸 / 接到网就停**。
// ⚠️ 内陆地界的链端没有海岸可到 → 由条件② 保证它接到下一条链，不会绕整圈。
//
// 纯函数：不 import 任何模块、不碰 DOM / canvas / store，入参都是普通数组与 Map。

function keyOf(p, q) {
  return `${Math.round(p.x / q)}|${Math.round(p.y / q)}`;
}
function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 一个环的**原始弧**空间索引（按弧中点分格）——渲染点找最近的原始弧，不看方向、不靠顺序 */
function makeArcGrid(rawPts) {
  const CELL = 1.5;
  const cells = new Map();
  const n = rawPts.length;
  for (let i = 0; i < n; i++) {
    const a = rawPts[i], b = rawPts[(i + 1) % n];
    const k = `${Math.floor((a.x + b.x) / 2 / CELL)}|${Math.floor((a.y + b.y) / 2 / CELL)}`;
    let arr = cells.get(k);
    if (!arr) { arr = []; cells.set(k, arr); }
    arr.push(i);
  }
  return {
    at(p) {
      const gx = Math.floor(p.x / CELL), gy = Math.floor(p.y / CELL);
      let best = -1, bd = Infinity;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const arr = cells.get(`${gx + dx}|${gy + dy}`);
        if (!arr) continue;
        for (const i of arr) {
          const a = rawPts[i], b = rawPts[(i + 1) % n];
          const vx = b.x - a.x, vy = b.y - a.y;
          const L2 = vx * vx + vy * vy;
          let t = L2 > 0 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / L2 : 0;
          t = Math.max(0, Math.min(1, t));
          const d = Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
          if (d < bd) { bd = d; best = i; }
        }
      }
      return best >= 0 ? { a: rawPts[best], b: rawPts[(best + 1) % n] } : null;
    },
  };
}

/**
 * 省界链「到岸 / 接到网络」收口。
 *
 * @param {Array<{pts:Array<{x:number,y:number}>}>} chains `buildPolityBorderChains()` 的结果（只读）
 * @param {{
 *   rings: Array<Array<Array<{x:number,y:number}>>>,    // 每省 → 每环 → **渲染**顶点（填色同一串）
 *   rawRings: Array<Array<Array<{x:number,y:number}>>>, // 每省 → 每环 → **原始**顶点
 *   rawIndex: Map<string,{a:object,b:object,provs:number[]}>, // `buildEdgeIndex(terrain,{render:false})`
 *   maxWorld?: number,        // 单端最多补多长（世界单位，默认 120）
 *   maxFraction?: number,     // 单端最多走环长的几成（默认 0.34，防绕整圈）
 *   quint?: number,           // 端点/网络顶点量化（默认 1e-2，与接链口径一致）
 * }} ctx
 * @returns {{ chains: Array<{pts:Array, extStart:number, extEnd:number}>,
 *             extendedEnds:number, addedPoints:number, coastStops:number, weldStops:number }}
 */
export function* extendChainEndsToCoastSteps(chains, ctx) {
  const list = Array.isArray(chains) ? chains : [];
  const rings = (ctx && ctx.rings) || [];
  const rawRings = (ctx && ctx.rawRings) || [];
  const rawIndex = (ctx && ctx.rawIndex) || new Map();
  const q = Number(ctx && ctx.quint) > 0 ? Number(ctx.quint) : 1e-2;
  const maxWorld = Number(ctx && ctx.maxWorld) > 0 ? Number(ctx.maxWorld) : 120;
  const maxFraction = Number(ctx && ctx.maxFraction) > 0 ? Number(ctx.maxFraction) : 0.34;
  // 2026-12-31：到岸判据。有 isLand（每省是否陆地）时 = 共边里恰好一个陆地省（陆↔海 或 单陆省边）；
  // 不传时沿用旧口径 provs.length === 1（无海区图 / 旧调用方 / 单测）。
  const isLand = ctx && ctx.isLand;
  const isCoastMeta = (meta) => {
    if (!meta || !Array.isArray(meta.provs) || !meta.provs.length) return false;
    if (isLand && typeof isLand.length === 'number') {
      let lands = 0;
      for (let k = 0; k < meta.provs.length; k++) if (isLand[meta.provs[k]]) lands++;
      return lands === 1;
    }
    return meta.provs.length === 1;
  };
  const empty = { chains: list.map((c) => ({ pts: (c && c.pts) || [], extStart: 0, extEnd: 0 })),
    extendedEnds: 0, addedPoints: 0, coastStops: 0, weldStops: 0 };
  if (!list.length || !rawIndex.size) return empty;
  const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let last = clock();

  // 2026-12-16（性能）：`network` / `endCount` / `wanted` 改用两级数字表（qx -> qy），
  //   不再给 300 省 13 万链点 + 33 万渲染环点逐个拼 `qx|qy` 字符串（开图 CPU 采样里
  //   extendChainEndsToCoast 白色 ~69ms，其中大头就是这里）。量化口径仍是 `Math.round(x / q)`。
  const network = new Map();        // qx -> Set<qy>
  const netAdd = (p) => {
    const qx = Math.round(p.x / q), qy = Math.round(p.y / q);
    let set = network.get(qx);
    if (set === undefined) { set = new Set(); network.set(qx, set); }
    set.add(qy);
  };
  const netHas = (qx, qy) => {
    const set = network.get(qx);
    return set !== undefined && set.has(qy);
  };
  // ① 网络顶点：所有链上出现过的点（= 已经画了的省界网络）
  for (let ci = 0; ci < list.length; ci++) {
    const ch = list[ci];
    const pts = ch && ch.pts;
    if (!pts) continue;
    for (const p of pts) netAdd(p);
    if ((ci & 63) === 63 || clock() - last >= 4) { yield 'extend.network'; last = clock(); }
  }
  // ② 开链端点：只出现一次（交叉口被两条链共用的点不补）
  const endCount = new Map();       // qx -> Map<qy, 次数>
  const addEnd = (p) => {
    const qx = Math.round(p.x / q), qy = Math.round(p.y / q);
    let row = endCount.get(qx);
    if (row === undefined) { row = new Map(); endCount.set(qx, row); }
    row.set(qy, (row.get(qy) || 0) + 1);
  };
  for (let ci = 0; ci < list.length; ci++) {
    const ch = list[ci];
    const pts = ch && ch.pts;
    if (!pts || pts.length < 2) continue;
    addEnd(pts[0]);
    addEnd(pts[pts.length - 1]);
    if ((ci & 63) === 63 || clock() - last >= 4) { yield 'extend.ends'; last = clock(); }
  }
  // ③ 端点 → (省, 环, 下标)；只建被用到的那些
  const wanted = new Map();         // qx -> Set<qy>
  const wantedAdd = (qx, qy) => {
    let set = wanted.get(qx);
    if (set === undefined) { set = new Set(); wanted.set(qx, set); }
    set.add(qy);
  };
  for (const [qx, row] of endCount) {
    for (const [qy, n] of row) if (n === 1) wantedAdd(qx, qy);
  }
  const vindex = new Map();
  for (let pi = 0; pi < rings.length && wanted.size; pi++) {
    const provRings = rings[pi];
    if (!provRings) continue;
    for (let ri = 0; ri < provRings.length; ri++) {
      const pts = provRings[ri];
      if (!pts) continue;
      for (let i = 0; i < pts.length; i++) {
        const qx = Math.round(pts[i].x / q), qy = Math.round(pts[i].y / q);
        const wantRow = wanted.get(qx);
        if (wantRow === undefined || !wantRow.has(qy)) continue;
        const k = qx + '|' + qy;
        let arr = vindex.get(k);
        if (!arr) { arr = []; vindex.set(k, arr); }
        arr.push({ pi, ri, i });
      }
    }
    if ((pi & 7) === 7 || clock() - last >= 4) { yield 'extend.vindex'; last = clock(); }
  }
  const arcGrids = new Map();       // `${pi}|${ri}` → makeArcGrid 结果（懒建）
  const arcGridFor = (pi, ri) => {
    const kk = pi + '|' + ri;
    let g = arcGrids.get(kk);
    if (!g) {
      const raw = (rawRings[pi] || [])[ri];
      if (!raw || raw.length < 3) { g = null; } else { g = makeArcGrid(raw); }
      arcGrids.set(kk, g);
    }
    return g;
  };

  let extendedEnds = 0, addedPoints = 0, coastStops = 0, weldStops = 0;

  const extendOne = (pts, atStart) => {
    const end = atStart ? pts[0] : pts[pts.length - 1];
    const near = atStart ? pts[1] : pts[pts.length - 2];
    // 链自己的几个端部顶点不算“网络”（否则一动就撞到自己身上，永远补不出去）
    const own = new Set([
      keyOf(pts[0], q), keyOf(pts[1], q),
      keyOf(pts[pts.length - 1], q), keyOf(pts[pts.length - 2], q),
    ]);
    const hits = vindex.get(keyOf(end, q)) || [];
    for (const hit of hits) {
      const ring = (rings[hit.pi] || [])[hit.ri];
      if (!ring || ring.length < 4) continue;
      const grid = arcGridFor(hit.pi, hit.ri);
      if (!grid) continue;
      const n = ring.length;
      // 方向：沿着环走，第一步不能是链上的邻点（那是在往回描）
      const fwd = ring[(hit.i + 1) % n];
      const back = ring[(hit.i - 1 + n) % n];
      const dir = dist(fwd, near) <= dist(back, near) ? -1 : 1;
      const capSteps = Math.min(n - 1, Math.max(8, Math.floor(n * maxFraction)));
      const add = [];
      let walked = 0, stopKind = 0;
      const metaOfArc = (arc) => (typeof rawIndex.lookupEdge === 'function'
        ? rawIndex.lookupEdge(arc.a, arc.b)
        : (rawIndex.get(`${keyOf(arc.a, 1e-3)}~${keyOf(arc.b, 1e-3)}`) ||
           rawIndex.get(`${keyOf(arc.b, 1e-3)}~${keyOf(arc.a, 1e-3)}`)));
      let cur = ring[hit.i] || end;
      for (let step = 1; step <= capSteps; step++) {
        const idx = ((hit.i + dir * step) % n + n) % n;
        const p = ring[idx];
        // 2026-12-31：先看“这一步要走的边”是不是海岸 —— 用边中点找最近的原始弧。
        // 原先拿顶点 p 查：顶点上两条相邻弧距离都是 0，常挑到上一条内陆边 → 判不出岸，
        // 省界链就沿着海岸一直画下去（海上半截边界线）。是岸就停在当前顶点、不走进海里。
        const mid = { x: (cur.x + p.x) / 2, y: (cur.y + p.y) / 2 };
        const arc = grid.at(mid);
        if (arc && isCoastMeta(metaOfArc(arc))) { stopKind = 1; break; }
        walked += dist(p, cur);
        if (walked > maxWorld) break;
        add.push(p);
        cur = p;
        const pk = keyOf(p, q);
        const pxq = Math.round(p.x / q), pyq = Math.round(p.y / q);
        // ① 接到已有省界网络（另一条链的顶点）= 收口，不再重复描
        if (netHas(pxq, pyq) && !own.has(pk)) { stopKind = 2; break; }
      }
      if (!stopKind || !add.length) continue;
      if (dist(add[add.length - 1], end) < 1e-3) continue;   // 原地打转，宁可不补
      if (stopKind === 1) coastStops += 1; else weldStops += 1;
      // 2026-12-16：补出来的点立刻进 network —— 缺口另一端沿同一条环也会补，
      // 不登记就会两段补线整段重叠（重叠处 66% 透明度叠两次 → 粗黑线，用户截图「线条粗」）。
      for (const p of add) netAdd(p);
      return add;
    }
    return null;
  };

  const out = [];
  let ci = 0;
  for (const ch of list) {
    const pts = ch && ch.pts;
    if (!pts || pts.length < 2) {
      out.push({ pts: pts || [], extStart: 0, extEnd: 0 });
      ci += 1;
      if ((ci & 7) === 0 || clock() - last >= 4) { yield 'extend.chain'; last = clock(); }
      continue;
    }
    const head = extendOne(pts, true);
    const tail = extendOne(pts, false);
    let merged = pts;
    if (head && head.length) {
      merged = head.slice().reverse().concat(merged);
      addedPoints += head.length; extendedEnds += 1;
    }
    if (tail && tail.length) {
      merged = merged.concat(tail);
      addedPoints += tail.length; extendedEnds += 1;
    }
    // 保留调用方链上的附加字段（如边下标 edgeIdxs）：2026-12-16 国界带要用补出来的
    // 链段补 owner loop 的缺口，不能只拿回点。
    out.push({ ...ch, pts: merged, extStart: head ? head.length : 0, extEnd: tail ? tail.length : 0 });
    ci += 1;
    if ((ci & 7) === 0 || clock() - last >= 4) { yield 'extend.chain'; last = clock(); }
  }
  return { chains: out, extendedEnds, addedPoints, coastStops, weldStops };
}

export function extendChainEndsToCoast(chains, ctx) {
  const it = extendChainEndsToCoastSteps(chains, ctx);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}
