// galaxy/territory.js —— 星域“所有权场 φ”软融合边界（**吸收自 SP-1025 `core/territory.ts` + `render/regions.ts`**）
//
// ── 为什么不再是凸包（用户 2026-11-01 的原话：“星域总览还是旧版，一坨狗屎”）──────────────
// 凸包是**折线**：它在两颗星之间拉一条直边，旁边留一个尖角，星域之间互不相让 ——
// 观感像“几个多边形贴纸”而不是“一片片领土”。原型那套不用多边形，用**场**：
//
//   effD_i(p) = (d_i(p) + wobble_i(p)·fade(d_i)) / weight_i
//   φ_i(p)    = min( claim_i − d_i(p),  min_{j≠i} effD_j(p) − effD_i(p) )
//
// 性质（`scripts/tests/unit/test_galaxy_territory.js` 固化）：
//   ① argmin 互斥 ⇒ 任意 p 至多属于一个星域，**色块零重叠**；
//   ② 相邻两个星域在“谁更近”翻转的那条线上**共享同一条零等值线** ⇒ 贴合、无缝；
//   ③ wobble 是低频正弦（波长 ~600 世界单位）并在成员附近归零 ⇒ 边界走大波浪，不抖成锯齿；
//   ④ claim 半径把领土截在自己的星星附近 ⇒ 不会顺着坐标系漫到天边。
//
// ⚠️ 与原型的两处差异（司天必须这样）：
//   · 司天的星系是**稀疏**的（一个星域几颗），原型是 120 颗铺满盘面。直接用“最近成员距离”当 d
//     会让边界变成一串小圆（花瓣状）→ 这里 d 取到**星域中心**的距离，成员数量只影响权重 claim。
//   · 边界必须**可编辑**：用户拖过的星域仍走覆盖点（`points` 逐点可拖）。
//     场派生的形状只给到“重采样后的 14 点”当手柄（`border.soft = true`），点一下才转成覆盖点。
//
// 本模块是**纯函数**（无 DOM、无 store），画布与“导出 PNG(全图)”都调它（同源红线）。

/** 场的默认参数（画布与导出同值；改这里 = 改两边） */
export const TERRITORY = {
  gridStep: 8,          // 世界单位/格；8 在 350 半径的星域上是 0.023 的相对精度
  wobbleAmp: 42,        // 边界波浪幅值（世界单位；实际按 claim 的比例自适应，见 buildFieldInputs）
  wobbleFadeDist: 150,  // d 小于它的地方波浪归零（保证色块包住自己的星）
  claimPad: 1.16,       // claim 半径 = 中心到最远恒星 × 该系数
  claimGapRatio: 1.0,   // claim 至少到最近邻居的中心（≥0.5 才有“两家共享同一条边”的融合感）；
                        // 2026-12-30 V1：不再用 discRadius×1.2 把整盘铺满 → 外缘留深空（群星）
  claimMin: 210,        // 没有恒星时的兜底半径（星域半径 350 的 0.6，比 12 边形好看）
  claimMax: 5200,       // 上限放宽（2026-12-26）：claim 现在按**银河盘**给，领土由 discRadius/coreRadius 截断
  chaikinIters: 2,
  minLoopArea: 900,     // 小于它的环当噪声丢掉（世界单位²）
  resampleN: 14,        // 可编辑手柄点数（软形状点一下转覆盖点时点数）
  discRatio: 0.86,      // 银河盘半径 = 画幅半径 × 该系数（背景银河 / 领土外缘 / 适屏共用）
  coreRatio: 0.13,      // 亮核空洞半径 = 画幅半径 × 该系数（且不超过最近星域中心的 55%）
  discWobble: 0.100,    // 银河盘外缘的有机起伏（相对 discRadius）——V1 加强：外缘不再像正圆
  coreWobble: 0.120,    // 亮核空洞边缘的起伏（相对 coreRadius）
};

/**
 * 势力版图的场参数（2026-12-31 · 星系地图整段重做）：
 * 星域是行政级别、势力归属只记在星系上；势力领土沿用同一套所有权场算法，
 * 输入换成“同一势力的星系”（可跨星域合并）——**无主星系不产生任何场输入**。
 * 数值都相对银河画幅给（claimMin/claimMax 按 radius 比例），不写死世界单位。
 */
export const FACTION_FIELD = {
  claimPad: 1.12,        // claim = 到最远成员 × 该系数 + claimPadExtra
  claimPadExtra: 55,
  claimGapRatio: 0.62,   // 至少覆盖到最近邻势力中心距离的 62%（相邻两家在中垂线相接，外缘可留深空）
  claimMinFrac: 0.13,    // 没有/很少成员时的兜底边界（相对画幅半径）
  claimMaxFrac: 0.72,
  wobbleAmpFrac: 0.12,   // 边界有机起伏幅值（相对画幅半径）
};

/**
 * 银河画幅（**唯一口径**：背景银河盘 / 领土外缘 / 画布适屏 / 导出图幅四处共用）。
 *
 * 2026-12-26：参考群星 `星域视图1` —— 银河是一个有边界的盘（外面是纯黑深空），
 * 帝国领土铺满盘面、在中心留出亮核。此前背景盘写死在世界原点 ±1088，而 8 星域的螺旋布局
 * 能铺到 ±1600，外圈星域直接掉到银河盘外面；这里按实际节点包围盒给出中心 + 半径，
 * 让「盘」跟着数据走，同一份口径画布与导出都吃。
 * @param {Array} domainNodes
 * @param {Array} galaxyNodes
 * @returns {{cx:number, cy:number, radius:number, discRadius:number, coreRadius:number}}
 */
export function galaxyFrame(domainNodes, galaxyNodes) {
  const gs = [];
  for (const n of galaxyNodes || []) if (n && Number.isFinite(n.x) && Number.isFinite(n.y)) gs.push(n);
  const ds = [];
  for (const n of domainNodes || []) if (n && Number.isFinite(n.x) && Number.isFinite(n.y)) ds.push(n);
  const pts = gs.concat(ds);
  if (!pts.length) return { cx: 0, cy: 0, radius: 620, discRadius: 620 * TERRITORY.discRatio, coreRadius: 0 };
  // 圆心取**星域中心的形心**（不是节点包围盒中心）：8 星域螺旋布局里包围盒中心会贴到某个星域上，
  // 盘心/L 空洞就会压进那家领土；取星域形心，亮核空洞正好落在各家之间的空档里。
  const ref = ds.length ? ds : gs;
  let cx = 0, cy = 0;
  for (const p of ref) { cx += p.x; cy += p.y; }
  cx /= ref.length; cy /= ref.length;
  let maxD = 0;
  for (const p of pts) maxD = Math.max(maxD, Math.hypot(p.x - cx, p.y - cy));
  const radius = Math.max(620, maxD * 1.18 + 200);
  const discRadius = radius * TERRITORY.discRatio;
  let minDomain = Infinity;
  for (const d of ds) minDomain = Math.min(minDomain, Math.hypot(d.x - cx, d.y - cy));
  // 亮核空洞：只多星域时挖；星域就在盘心（单星域落在原点）时不挖，否则领土会凭空缺一块。
  // 上限取最近星域中心的 80%（必须明显小于它，星域中心才仍在自己的领土里、d1 判据成立）。
  const coreRadius = Number.isFinite(minDomain) && minDomain > 1
    ? Math.min(radius * TERRITORY.coreRatio, minDomain * 0.80)
    : 0;
  return { cx, cy, radius, discRadius, coreRadius };
}

/** 银河盘外缘 / 亮核空洞的有机起伏（共用相位，保证各星域被同一条边界截断） */
function discBoundaryWobble(th, discRadius) {
  return (0.45 * Math.sin(2 * th + 0.9) + 0.35 * Math.sin(3 * th + 2.1) + 0.20 * Math.sin(5 * th + 4.0))
    * discRadius * TERRITORY.discWobble;
}
function coreBoundaryWobble(th, coreRadius) {
  return (0.55 * Math.sin(3 * th + 0.7) + 0.45 * Math.sin(2 * th + 2.4))
    * coreRadius * TERRITORY.coreWobble;
}

/** 射线法：点是否在闭合环内（边界按内处理） */
function pointInsideLoop(loop, x, y) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = loop[i].x, yi = loop[i].y;
    const xj = loop[j].x, yj = loop[j].y;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/**
 * 星域名字/徽标的落点（2026-12-26）：**领土内离边界最远的点**（近似 pole of inaccessibility）。
 * 旧做法直接取环的形心：像“回”字/环抱亮核的领土，形心会落进**亮核空洞**里（8 星域 fixture 实测
 * 归岚星域的名字压在亮核上）。这里在领土包围盒上撒 18×18 网格，只留环内且避开亮核空洞的点，
 * 取“离边界距离 + 离亮核余量”最大者 —— 名字/徽标总落在版图腹地。
 */
export function labelAnchor(loop, frame) {
  if (!loop || loop.length < 3) return { x: 0, y: 0 };
  // 2000+ 点的 Chaikin 轮廓先抽稀到 ~240 点做打分（拖动星域时每帧要重算，不能 300ms/次）；
  // 最终落点再用完整环验一次“确实在领土内”。
  const stride = Math.max(1, Math.ceil(loop.length / 240));
  const simp = stride > 1 ? loop.filter((_, i) => i % stride === 0) : loop;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of simp) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const hasCore = !!(frame && Number.isFinite(frame.coreRadius) && frame.coreRadius > 0);
  let best = null;
  let bestScore = -Infinity;
  const N = 18;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x = minX + ((i + 0.5) / N) * (maxX - minX);
      const y = minY + ((j + 0.5) / N) * (maxY - minY);
      if (!pointInsideLoop(simp, x, y)) continue;
      let coreClear = 9999;
      if (hasCore) {
        coreClear = Math.hypot(x - frame.cx, y - frame.cy) - frame.coreRadius;
        if (coreClear < 24) continue;
      }
      const dLoop = distanceToLoop(simp, x, y);
      const score = dLoop + Math.min(coreClear, 500) * 0.12;
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  if (best && pointInsideLoop(loop, best.x, best.y)) return best;
  return loopCentroid(loop);
}

/** 确定性浮点（场里不许有 Math.random，同输入必须同一边界） */
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/** FNV-1a → [0,1)：权重抖动等确定性小扰动（同 id 恒同，跨画布/导出一致） */
function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return (h % 100000) / 100000;
}

/**
 * 有机轮廓扰动：**按角度**的三组低频正弦叠加（相对星域中心）。
 * 旧实现用世界坐标上的平面正弦 —— 得到的是"稍微不圆的圆"，半径 400 的领土上看起来仍是正圆。
 * 按角度取 2/3/5 阶 lobes 才能得到参照图那种“两三个大瓣”的轮廓；
 * 幅值按半径归一（返回 [-amp, amp]），所以小星域不会抖成锯齿。
 */
export function wobbleAt(px, py, cx, cy, salt, amp) {
  const dx = px - cx;
  const dy = py - cy;
  const th = Math.atan2(dy, dx);
  const p1 = Math.sin(salt * 0.917) * 6.283;
  const p2 = Math.sin(salt * 1.331 + 2.1) * 6.283;
  const p3 = Math.sin(salt * 0.573 + 4.7) * 6.283;
  const v = 0.52 * Math.sin(3 * th + p1)
    + 0.28 * Math.sin(5 * th + p2)
    + 0.20 * Math.sin(2 * th + p3);
  return v * amp;
}

/** 扰动在恒星附近归零：d < fadeDist 时线性压到 0 */
export function wobbleFade(d, fadeDist) {
  return clamp(d / Math.max(1, fadeDist), 0, 1);
}

/**
 * 单个星域在 p 点的**原始**归属判定量（无 claim 截断）。
 * 拆出来是为了让 Node 单测能直接验“argmin 互斥”而不必跑整张网格。
 */
export function effectiveDistance(domain, p, salt) {
  const d = Math.hypot(p.x - domain.x, p.y - domain.y);
  const w = domain.weight || 1;
  const amp = domain.wobbleAmp || TERRITORY.wobbleAmp;
  const wob = wobbleAt(p.x, p.y, domain.x, domain.y, salt + domain.saltOffset, amp)
    * wobbleFade(d, TERRITORY.wobbleFadeDist);
  return (d + wob) / w;
}

/** 星域的“带波浪的距离”（不含权重）—— claim 截断与 bisector 必须吃同一个 wobble */
export function wobbleDistance(domain, p, salt) {
  const d = Math.hypot(p.x - domain.x, p.y - domain.y);
  const amp = domain.wobbleAmp || TERRITORY.wobbleAmp;
  return d + wobbleAt(p.x, p.y, domain.x, domain.y, salt + domain.saltOffset, amp)
    * wobbleFade(d, TERRITORY.wobbleFadeDist);
}

/**
 * φ_i(p)：星域 i 在 p 点的所有权裕度（>0 = i 的领土）。
 * 单星域文档退化为“以自己为中心、claim 为半径的圆盘”。
 */
export function ownershipGap(domains, i, p, salt) {
  const own = effectiveDistance(domains[i], p, salt);
  const claim = (domains[i].claim || TERRITORY.claimMin) - wobbleDistance(domains[i], p, salt);
  let nearestForeign = Infinity;
  for (let j = 0; j < domains.length; j++) {
    if (j === i) continue;
    const eff = effectiveDistance(domains[j], p, salt);
    if (eff < nearestForeign) nearestForeign = eff;
  }
  let gap = Math.min(claim, nearestForeign - own);
  const d0 = domains[i];
  if (Number.isFinite(d0.discRadius)) {
    const dx = p.x - d0.galaxyCx;
    const dy = p.y - d0.galaxyCy;
    const dc = Math.hypot(dx, dy);
    const th = Math.atan2(dy, dx);
    gap = Math.min(gap, d0.discRadius + discBoundaryWobble(th, d0.discRadius) - dc);
    if (d0.coreRadius > 0) {
      gap = Math.min(gap, dc - (d0.coreRadius + coreBoundaryWobble(th, d0.coreRadius)));
    }
  }
  return gap;
}

/**
 * 线段拼接：marching squares 产出的零散线段 → 闭合环。
 * 端点按 1e-3 量化做键（同一格边上的交点由两侧格各自算出，浮点只差末位）。
 */
function stitchSegments(segments) {
  const key = (p) => `${Math.round(p.x * 1000)}:${Math.round(p.y * 1000)}`;
  const byKey = new Map();
  segments.forEach((s, i) => {
    for (const end of [0, 1]) {
      const k = key(end === 0 ? s.a : s.b);
      let list = byKey.get(k);
      if (!list) { list = []; byKey.set(k, list); }
      list.push({ i, end });
    }
  });
  const used = new Uint8Array(segments.length);
  const loops = [];
  for (let start = 0; start < segments.length; start++) {
    if (used[start]) continue;
    used[start] = 1;
    const first = segments[start];
    const loop = [first.a, first.b];
    let guard = 0;
    while (guard++ < segments.length + 8) {
      const tail = loop[loop.length - 1];
      const cands = byKey.get(key(tail)) || [];
      let next = -1;
      for (const c of cands) {
        if (used[c.i]) continue;
        next = c.i;
        break;
      }
      if (next < 0) break;
      used[next] = 1;
      const sg = segments[next];
      const far = key(sg.a) === key(tail) ? sg.b : sg.a;
      loop.push(far);
      if (key(far) === key(loop[0])) { loop.pop(); break; }
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

/**
 * Marching squares（线性插值版）。返回**世界坐标**闭合环数组。
 * 鞍点（对角两角为正）把四个交点按顺序两两相连 —— 对平滑后的观感没有影响，但保证线段一定配平。
 */
export function marchingSquares(values, nx, ny, minX, minY, step, iso = 0) {
  const v = (i, j) => values[j * nx + i];
  const segments = [];
  const interp = (a, b, pa, pb) => {
    const t = Math.abs(b - a) < 1e-9 ? 0.5 : (iso - a) / (b - a);
    return { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
  };
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const v0 = v(i, j), v1 = v(i + 1, j), v2 = v(i + 1, j + 1), v3 = v(i, j + 1);
      const in0 = v0 > iso, in1 = v1 > iso, in2 = v2 > iso, in3 = v3 > iso;
      const mask = (in0 ? 1 : 0) | (in1 ? 2 : 0) | (in2 ? 4 : 0) | (in3 ? 8 : 0);
      if (mask === 0 || mask === 15) continue;
      const P0 = { x: minX + i * step, y: minY + j * step };
      const P1 = { x: minX + (i + 1) * step, y: minY + j * step };
      const P2 = { x: minX + (i + 1) * step, y: minY + (j + 1) * step };
      const P3 = { x: minX + i * step, y: minY + (j + 1) * step };
      const pts = [];
      if (in0 !== in1) pts.push(interp(v0, v1, P0, P1)); // 下边
      if (in1 !== in2) pts.push(interp(v1, v2, P1, P2)); // 右边
      if (in3 !== in2) pts.push(interp(v3, v2, P3, P2)); // 上边
      if (in0 !== in3) pts.push(interp(v0, v3, P0, P3)); // 左边
      for (let k = 0; k + 1 < pts.length; k += 2) {
        segments.push({ a: pts[k], b: pts[k + 1] });
      }
    }
  }
  return stitchSegments(segments);
}

/** Chaikin 圆角（闭合环；0.75/0.25），与 `utils/gridOutline.js#chaikinLoop` 同一规则但收点对象 */
export function chaikinClosed(loop, iters = 2) {
  let pts = loop.map((p) => ({ x: p.x, y: p.y }));
  if (pts.length < 3) return pts;
  for (let it = 0; it < iters; it++) {
    const out = new Array(pts.length * 2);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      out[i * 2] = { x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 };
      out[i * 2 + 1] = { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 };
    }
    pts = out;
  }
  return pts;
}

/** 鞋带公式面积（世界单位²，取绝对值） */
export function loopArea(loop) {
  let s = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** 环的面积质心（与 `hullCenter` 同口径：凸环与凹环都能用） */
export function loopCentroid(loop) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length];
    const cross = p.x * q.y - q.x * p.y;
    a += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sy = 0;
    for (const p of loop) { sx += p.x; sy += p.y; }
    return { x: sx / loop.length, y: sy / loop.length };
  }
  a *= 0.5;
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

/** 按弧长等距重采样成 n 个点（给“软形状 → 可拖手柄”用） */
export function resampleLoop(loop, n = TERRITORY.resampleN) {
  if (!loop || loop.length < 3) return [];
  const pts = loop.concat([loop[0]]);
  const seg = [];
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    seg.push(len);
    total += len;
  }
  if (total < 1e-6) return [];
  const out = [];
  let target = 0, segIdx = 0, acc = 0;
  for (let k = 0; k < n; k++) {
    target = (total * k) / n;
    while (segIdx < seg.length - 1 && acc + seg[segIdx] < target) {
      acc += seg[segIdx];
      segIdx++;
    }
    const t = seg[segIdx] < 1e-9 ? 0 : (target - acc) / seg[segIdx];
    out.push({
      x: pts[segIdx].x + (pts[segIdx + 1].x - pts[segIdx].x) * t,
      y: pts[segIdx].y + (pts[segIdx + 1].y - pts[segIdx].y) * t,
    });
  }
  return out;
}

/** 点到折线（闭合）的最近距离 —— 编辑态“点边界就开始改”的命中判定 */
export function distanceToLoop(loop, x, y) {
  let best = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 < 1e-9 ? 0 : ((x - a.x) * dx + (y - a.y) * dy) / len2;
    t = clamp(t, 0, 1);
    const d = Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
    if (d < best) best = d;
  }
  return best;
}

/**
 * 星域 → 场的输入。**唯一入口**：`factionBorders` 调它，单测也调它。
 * @param {Array} domainNodes 已经过 `layoutDomains` 的星域（有 x/y）
 * @param {Array} galaxyNodes 已经过 `layoutGalaxies` 的星系（有 x/y/domainId）
 * @param {{salt?:number}} [opts]
 */
export function buildFieldInputs(domainNodes, galaxyNodes, opts = {}) {
  const byDomain = new Map();
  for (const g of galaxyNodes || []) {
    if (!byDomain.has(g.domainId)) byDomain.set(g.domainId, []);
    byDomain.get(g.domainId).push(g);
  }
  const list = domainNodes || [];
  const frame = opts.frame || galaxyFrame(domainNodes, galaxyNodes);
  return list.map((d, idx) => {
    const galaxies = byDomain.get(d.id) || [];
    let maxDist = 0;
    for (const g of galaxies) {
      const dd = Math.hypot(g.x - d.x, g.y - d.y);
      if (dd > maxDist) maxDist = dd;
    }
    // 2026-12-30 V1（观感第一轮）：**不再把 claim 给到 discRadius×1.2 铺满整盘**。
    //   · claim = max(星撑开半径, 最近邻居距离 × claimGapRatio) —— 星域只包住自己的星群，
    //     相邻星域仍在中垂线处共享同一条边界（claimGapRatio=1.0 保证越过中点）；
    //   · 外圈 / 星少的地方留深空（群星星域视图1：暗色块 + 大片留白，不是一张饼）；
    //   · discRadius 仍作为最外层安全截断（边界有机起伏 discWobble 0.10）。
    let nearest = Infinity;
    for (const o of list) {
      if (o.id === d.id) continue;
      const dd = Math.hypot(o.x - d.x, o.y - d.y);
      if (dd < nearest) nearest = dd;
    }
    const starClaim = (maxDist || TERRITORY.claimMin / TERRITORY.claimPad) * TERRITORY.claimPad + 60;
    const gapClaim = Number.isFinite(nearest) ? nearest * TERRITORY.claimGapRatio : 0;
    const claim = clamp(
      Math.max(starClaim, gapClaim),
      TERRITORY.claimMin,
      TERRITORY.claimMax,
    );
    // 权重：星星多的星域略占优 + 按 id 确定性抖动 ±6%（打破四等分饼图的对称；同 id 恒定）
    const weight = clamp(1 + 0.03 * Math.sqrt(galaxies.length), 1, 1.22)
      * (0.94 + 0.12 * hash01(`${d.id}|weight`));
    return {
      id: d.id,
      name: d.name,
      x: d.x,
      y: d.y,
      color: d.factionColor,
      claim,
      // 波浪幅值按画幅给：边界要看出 2~3 个大瓣（群星 `星域视图1` 的帝国边界不是直线中垂线）
      // V1 复测（12-30）：0.10/130 → 0.12/150 —— 4 域外缘周长/等面积圆周长中位 1.131 → ≥1.15
      wobbleAmp: clamp(frame.radius * 0.12, 40, 150),
      weight,
      saltOffset: (idx * 17.17) + (opts.salt || 0),
      galaxyCount: galaxies.length,
      galaxyCx: frame.cx,
      galaxyCy: frame.cy,
      discRadius: frame.discRadius,
      coreRadius: frame.coreRadius,
    };
  });
}

/**
 * 势力 → 场的输入（2026-12-31）：按**星系节点上的 faction 字段**分组（同名合并、可跨星域）。
 * **空 faction / 空白字符串的星系不参与**（无主不染色）。返回与 buildFieldInputs 同形的输入，
 * 直接喂给 computeDomainShapes —— 画布、导出、工坊预览共用同一份算法与结果。
 * @param {Array} galaxyNodes 已经过 layoutGalaxies 的星系（有 x/y/faction）
 * @param {{frame?:object, domainNodes?:Array, salt?:number, colorOf?:Function}} [opts]
 */
export function buildFactionFieldInputs(galaxyNodes, opts = {}) {
  const groups = new Map();
  for (const g of galaxyNodes || []) {
    if (!g) continue;
    const name = typeof g.faction === 'string' ? g.faction.trim() : '';
    if (!name) continue;
    if (!Number.isFinite(g.x) || !Number.isFinite(g.y)) continue;
    let arr = groups.get(name);
    if (!arr) { arr = []; groups.set(name, arr); }
    arr.push(g);
  }
  if (!groups.size) return [];
  const frame = opts.frame || galaxyFrame(opts.domainNodes || [], galaxyNodes);
  const entries = [];
  for (const [name, members] of groups) {
    let cx = 0, cy = 0;
    for (const m of members) { cx += m.x; cy += m.y; }
    cx /= members.length; cy /= members.length;
    let maxDist = 0;
    for (const m of members) maxDist = Math.max(maxDist, Math.hypot(m.x - cx, m.y - cy));
    entries.push({ name, members, cx, cy, maxDist });
  }
  const claimMin = Math.max(120, frame.radius * FACTION_FIELD.claimMinFrac);
  const claimMax = Math.max(claimMin, frame.radius * FACTION_FIELD.claimMaxFrac);
  return entries.map((e, idx) => {
    let nearest = Infinity;
    for (let j = 0; j < entries.length; j++) {
      if (j === idx) continue;
      const d = Math.hypot(entries[j].cx - e.cx, entries[j].cy - e.cy);
      if (d < nearest) nearest = d;
    }
    const starClaim = e.maxDist * FACTION_FIELD.claimPad + FACTION_FIELD.claimPadExtra;
    const gapClaim = Number.isFinite(nearest) ? nearest * FACTION_FIELD.claimGapRatio : 0;
    return {
      id: e.name,
      name: e.name,
      x: e.cx,
      y: e.cy,
      color: opts.colorOf ? opts.colorOf(e.name) : '',
      claim: clamp(Math.max(starClaim, gapClaim), claimMin, claimMax),
      wobbleAmp: clamp(frame.radius * FACTION_FIELD.wobbleAmpFrac, 40, 150),
      weight: clamp(1 + 0.025 * Math.sqrt(e.members.length), 1, 1.18)
        * (0.95 + 0.10 * hash01(`${e.name}|weight`)),
      saltOffset: idx * 17.17 + (opts.salt || 0),
      galaxyCount: e.members.length,
      galaxyCx: frame.cx,
      galaxyCy: frame.cy,
      discRadius: frame.discRadius,
      coreRadius: frame.coreRadius,
    };
  });
}

/**
 * 所有权场 → 每个星域的闭合环（世界坐标）。
 * 网格只跑一遍（argmin 互斥 ⇒ 一个格点只有一个星域 φ>0），逐星域再抽那一条场。
 * @returns {Array<{domainId:string, loops:Array<Array<{x,y}>>, area:number, fadeRadius:number}>}
 */
export function computeDomainShapes(fieldInputs, opts = {}) {
  const domains = fieldInputs || [];
  if (!domains.length) return [];
  const salt = opts.salt || 0;
  const ref0 = domains[0];
  // 网格步长：盘面越大步长越粗（固定 8 在 8 星域 fixture 的 3800 宽盘上是 480×480×8 = 180 万次求值，
  // 拖星域时每帧重算会卡）；上限 ~140 格/半径，轮廓交给 Chaikin 平滑
  const step = opts.gridStep || Math.max(TERRITORY.gridStep,
    Number.isFinite(ref0.discRadius) ? ref0.discRadius / 140 : 0);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  if (Number.isFinite(ref0.discRadius)) {
    // 领土被银河盘截断 → 网格只需覆盖盘面（省掉盘外大片空网格）
    const pad = TERRITORY.wobbleAmp * 2 + step * 2 + ref0.discRadius * 0.06;
    minX = ref0.galaxyCx - ref0.discRadius - pad;
    maxX = ref0.galaxyCx + ref0.discRadius + pad;
    minY = ref0.galaxyCy - ref0.discRadius - pad;
    maxY = ref0.galaxyCy + ref0.discRadius + pad;
  } else {
    for (const d of domains) {
      const r = d.claim + TERRITORY.wobbleAmp * 2 + step * 2;
      if (d.x - r < minX) minX = d.x - r;
      if (d.y - r < minY) minY = d.y - r;
      if (d.x + r > maxX) maxX = d.x + r;
      if (d.y + r > maxY) maxY = d.y + r;
    }
  }
  const nx = Math.max(2, Math.ceil((maxX - minX) / step) + 1);
  const ny = Math.max(2, Math.ceil((maxY - minY) / step) + 1);

  const bestIdx = new Int16Array(nx * ny).fill(-1);
  const bestPhi = new Float32Array(nx * ny);

  for (let j = 0; j < ny; j++) {
    const y = minY + j * step;
    for (let i = 0; i < nx; i++) {
      const p = { x: minX + i * step, y };
      let bi = -1, bEff = Infinity, second = Infinity;
      const effs = new Array(domains.length);
      for (let f = 0; f < domains.length; f++) {
        const eff = effectiveDistance(domains[f], p, salt);
        effs[f] = eff;
        if (eff < bEff) { second = bEff; bEff = eff; bi = f; }
        else if (eff < second) second = eff;
      }
      if (bi < 0) continue;
      const claimGap = domains[bi].claim - wobbleDistance(domains[bi], p, salt);
      let phi = domains.length === 1 ? claimGap : Math.min(claimGap, second - bEff);
      if (Number.isFinite(ref0.discRadius)) {
        const dxc = p.x - ref0.galaxyCx;
        const dyc = p.y - ref0.galaxyCy;
        const dc = Math.hypot(dxc, dyc);
        const th = Math.atan2(dyc, dxc);
        phi = Math.min(phi, ref0.discRadius + discBoundaryWobble(th, ref0.discRadius) - dc);
        if (ref0.coreRadius > 0) {
          phi = Math.min(phi, dc - (ref0.coreRadius + coreBoundaryWobble(th, ref0.coreRadius)));
        }
      }
      bestIdx[j * nx + i] = bi;
      bestPhi[j * nx + i] = phi;
    }
  }

  const out = [];
  const grid = new Float32Array(nx * ny);
  for (let f = 0; f < domains.length; f++) {
    // 2026-12-26 P2：相邻两家的共用边界必须是**同一条**零等值线。
    // 旧写法是本方格 = φ、其余一律 -1 哨兵 → 边 (φA, -1) 的零点 = φA/(φA+1)，
    // 对侧 (φB, -1) 的零点 = φB/(φB+1) —— φ 是 ~5~13 世界单位（不是 1），
    // 两侧交点错开将近一格，8 星域 fixture 近景（线宽窄到 1.6px）就露成双线。
    // 改成**负的对方 φ**：A 侧 (φA, -φB) 与 B 侧 (-φA, φB) 的零点都是 φA/(φA+φB)，逐点重合。
    // φ ≤ 0 的格（盘外 / 亮核洞）原样保留负值：对谁都是“外面”，不制造假内区。
    for (let k = 0; k < grid.length; k++) {
      const ph = bestPhi[k];
      grid[k] = bestIdx[k] === f ? ph : (ph > 0 ? -ph : ph);
    }
    const raw = marchingSquares(grid, nx, ny, minX, minY, step, 0);
    const loops = [];
    for (const loop of raw) {
      if (loopArea(loop) < TERRITORY.minLoopArea) continue;
      // 2026-12-26：粗网格（8 星域 fixture 步长 ~13 世界单位）直出 + Chaikin 2 在中/近景会看到
      // 一格一格的锯齿；先按弧长等距重采样到 ~220 点（低通抹掉格点锯齿），再 Chaikin 圆角。
      const resampled = resampleLoop(loop, 220);
      loops.push(chaikinClosed(resampled.length >= 24 ? resampled : loop, TERRITORY.chaikinIters));
    }
    if (!loops.length) continue;
    loops.sort((a, b) => loopArea(b) - loopArea(a));
    let fadeRadius = 1;
    for (const p of loops[0]) {
      const d = Math.hypot(p.x - domains[f].x, p.y - domains[f].y);
      if (d > fadeRadius) fadeRadius = d;
    }
    const frame = Number.isFinite(domains[f].discRadius)
      ? { cx: domains[f].galaxyCx, cy: domains[f].galaxyCy, coreRadius: domains[f].coreRadius }
      : null;
    out.push({
      domainId: domains[f].id,
      name: domains[f].name || domains[f].id,
      color: domains[f].color || '',
      galaxyCount: domains[f].galaxyCount || 0,
      loops,
      area: loopArea(loops[0]),
      center: { x: domains[f].x, y: domains[f].y },
      labelPos: labelAnchor(loops[0], frame),
      fadeRadius,
    });
  }
  return out;
}
