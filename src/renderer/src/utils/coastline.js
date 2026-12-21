// utils/coastline.js — “这条折线是不是在陆地上”+ 把折线裁到海岸线（纯函数，Node 可测；2026-10-14）
//
// ── 它解决什么（用户 2026-10-14 报的第 2 条）────────────────────────────────
// “河流的界限似乎有问题，有好几条过度延伸到海洋中。”
//
// 真实底图实测（`示例项目.sitian` 的 desite 底图，415 省 / 160 条导入河）：
//   · 每条河**最长连续出陆段**（对省份多边形判定）：中位 **3 个顶点**，90 分位 4，最大 **37**；
//   · **142 / 160 条河的末端落在省份多边形之外** —— 也就是河"咬着"海面画出去一截。
//   · 同一批数据里道路更糟：496 条里 2068/5617 个顶点（36.8%）在陆外，最长一段 184 个点。
//
// 为什么会这样（不是画错了，是**两个来源**拼在一起）：省份轮廓是**后来**按新底图重建的
// （见 AGENTS“按新 .map 的海岸线重建省份外环”），而河流/道路还是**当时那次导入**留下的。
// 新海岸线比旧的更"收"（湾区、河口被切成陆地），于是旧几何的尾段就暴露在海面上了。
//
// ── 判据用哪一份“陆地”─────────────────────────────────────────────────────
// 用**省份多边形**（= 画布上真正画出来的那块陆地）。
// 实测两份掩膜高度一致：随机 3000 点里“只在省份”6 点 / “只在 landFeatures”41 点 —— 
// 所以不存在"用错了掩膜"的风险；而省份多边形是**用户看得见的那份**，
// 用别的判据去裁，就会出现"看着还在海里"（这正是本模块要消灭的观感）。
//
// ⚠️ 本模块**只做几何**：不写盘、不改数据、不走 undo。调用方拿到裁剪后的折线要放哪
//    （渲染缓存 / 落库 / 导出）由调用方决定。

/**
 * 河口允许越过岸线的长度（**世界单位**）—— 「咬住海面」与「捅进海里」的分界。
 *
 * 为什么不是 0：河口贴死在岸线上，再叠上海岸带那层描边，读起来像“河没入海”。
 * 为什么不是 6（2026-10-14 ~ 11-04 一直用的值）：真实 415 省项目实测，
 *   573 条生成河里 **267 条尾巴出陆**，出陆长度 中位 2.77 / p75 4.87 / p90 6.80 / max 10.90
 *   —— **6 个单位本身就放行了 p90 的“捅进海”**。0.6 与海岸带宽度同量级：
 *   够“咬住”，不会“捅穿”，也不会把河口切到离岸一格看着像断头。
 */
export const MOUTH_OVERSHOOT = 0.6;

/** 河口回缩量（世界单位）：描边端点是圆的，会再多画半个线宽 —— 裁到岸线后往回退这么多 */
export const MOUTH_PULLBACK = 2.2;

/**
 * 建“陆地掩膜”索引。
 *
 * 只做两件便宜的事：① 每个环的包围盒；② 把环按包围盒**盖到的桶**登记一次。
 * 不做逐格栅格化 —— 栅格化会把"桶的判定"变成最终判定（窄峡湾会被填死），
 * 而这里桶只是**候选筛选**，真正的判定仍是精确的射线法。
 *
 * @param {Array<{points:Array, kind?:string}>} provinces 省份多边形（`baseMap.terrain`）
 * @param {{bucketSize?:number}} [opts]
 * @returns {{ringCount:number, bucketCount:number, bucketSize:number,
 *            lookup(x:number,y:number):boolean}}
 */
export function* buildLandMaskSteps(provinces, opts = {}) {
  const bucketSize = Number.isFinite(opts.bucketSize) && opts.bucketSize > 0 ? opts.bucketSize : 24;
  const rings = [];
  const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let last = clock();
  const list = Array.isArray(provinces) ? provinces : [];
  for (let pi = 0; pi < list.length; pi++) {
    const poly = list[pi];
    // 海域（`kind: 'sea'`）是水，不是陆地 —— 判成陆地会让河流照旧画到海上去
    if (poly && poly.kind === 'sea') {
      if ((pi & 7) === 7 || clock() - last >= 4) { yield 'landMask.ring'; last = clock(); }
      continue;
    }
    const raw = (poly && poly.points) || [];
    if (raw.length < 3) {
      if ((pi & 7) === 7 || clock() - last >= 4) { yield 'landMask.ring'; last = clock(); }
      continue;
    }
    // 2026-12-16（性能）：环坐标拍平进两个 Float64Array —— lookup 的射线法不再每步
    // `pts[i][0]` 二级数组取值（300 省项目 Node 微基准 3 万次 lookup：47.7→23.2ms）。
    const n = raw.length;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const p = raw[i];
      const x = Array.isArray(p) ? p[0] : p.x;
      const y = Array.isArray(p) ? p[1] : p.y;
      xs[i] = x;
      ys[i] = y;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    // 2026-12-16（性能）：按 y 把环的边分条带（每环最多 64 条，条内平均 ~n/8 条边）——
    // lookup 的射线法只扫当前 y 那一条带里的边，不再遍历整圈（300 省 5 万次 lookup
    // 微基准 39.4→~11ms，判定结果逐点一致）。条带判定与原 `pointInRing` 的
    // `(yi>y)!==(yj>y)` 同口径，跨带边会进多条带、由该条件过滤，不会漏边。
    const nStrips = Math.min(64, Math.max(1, Math.ceil(n / 8)));
    const stripH = maxY > minY ? (maxY - minY) / nStrips : 1;
    const strips = new Array(nStrips);
    for (let s = 0; s < nStrips; s++) strips[s] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ya = ys[i], yb = ys[j];
      if (ya === yb) continue;
      const lo = ya < yb ? ya : yb;
      const hi = ya < yb ? yb : ya;
      let s0 = Math.floor((lo - minY) / stripH);
      let s1 = Math.floor((hi - minY) / stripH);
      if (s0 < 0) s0 = 0;
      if (s1 >= nStrips) s1 = nStrips - 1;
      for (let s = s0; s <= s1; s++) strips[s].push(i);
    }
    rings.push({ xs, ys, n, minX, minY, maxX, maxY, strips, nStrips, stripH });
    if ((pi & 7) === 7 || clock() - last >= 4) { yield 'landMask.ring'; last = clock(); }
  }

  const grid = new Map();       // cx -> Map<cy, 环下标数组>（两级数字表：lookup 不再拼 "cx,cy" 字符串）
  let bucketCount = 0;
  for (let r = 0; r < rings.length; r++) {
    const g = rings[r];
    const c0 = Math.floor(g.minX / bucketSize), c1 = Math.floor(g.maxX / bucketSize);
    const r0 = Math.floor(g.minY / bucketSize), r1 = Math.floor(g.maxY / bucketSize);
    for (let ci = c0; ci <= c1; ci++) {
      let row = grid.get(ci);
      if (row === undefined) { row = new Map(); grid.set(ci, row); }
      for (let cj = r0; cj <= r1; cj++) {
        const b = row.get(cj);
        if (b) b.push(r); else { row.set(cj, [r]); bucketCount++; }
      }
    }
    if ((r & 7) === 7 || clock() - last >= 4) { yield 'landMask.grid'; last = clock(); }
  }

  function lookup(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const row = grid.get(Math.floor(x / bucketSize));
    if (row === undefined) return false;
    const b = row.get(Math.floor(y / bucketSize));
    if (!b) return false;
    for (let k = 0; k < b.length; k++) {
      const g = rings[b[k]];
      if (x < g.minX || x > g.maxX || y < g.minY || y > g.maxY) continue;
      // 与 `pointInRing` 逐字同口径的射线法（奇偶规则；环不闭合也能算），只扫 y 条带
      const xs = g.xs, ys = g.ys, n = g.n;
      let inside = false;
      let s = Math.floor((y - g.minY) / g.stripH);
      if (s < 0) s = 0; else if (s >= g.nStrips) s = g.nStrips - 1;
      const strip = g.strips[s];
      for (let e = 0; e < strip.length; e++) {
        const i = strip[e];
        const j = i + 1 === n ? 0 : i + 1;
        const xi = xs[i], yi = ys[i], xj = xs[j], yj = ys[j];
        if ((yi > y) !== (yj > y)) {
          const xc = (xj - xi) * (y - yi) / (yj - yi) + xi;
          if (x < xc) inside = !inside;
        }
      }
      if (inside) return true;
    }
    return false;
  }

  return { ringCount: rings.length, bucketCount, bucketSize, lookup };
}

export function buildLandMask(provinces, opts = {}) {
  const it = buildLandMaskSteps(provinces, opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/**
 * 把**一条线段**（河网段）裁到陆地上 —— 只保留陆地那一截。
 *
 * 🔴 为什么需要它（2026-10-14 第四修，用户实测截图：“依然过度延伸到海洋部分”）：
 *    自动河流的河网段有一端是**海格中心**（水追到海就停），而画出来的海岸线在格与格
 *    之间 —— 照原样画，每一段入海都是"越过岸线插进海里"。用 `clipPolylineToCoast`
 *    （它按折线设计、要 `points` 数组、还会回插交点）去处理 1717 条两点的段，
 *    既绕又要构造大量临时对象。这里给出**段**版本，**共用同一个 `crossingPoint`** ——
 *    与导入河/手画河的裁剪是同一份几何口径（两处各写一套二分就会出现
 *    "进口河不出界、自动河出界"这种最难查的不一致）。
 *
 * 返回 `null` 表示这一段整段都在水里（应当丢弃）。
 * ⚠️ 判定抛错时**保守当陆地**（与 `clipPolylineToCoast` 同口径）：宁可不裁，
 *    也不要把整条河删掉 —— 删掉是不报错的数据缺失。
 *
 * @param {{x0:number,y0:number,x1:number,y1:number,flow:number,endInSea?:boolean}} seg
 * @param {(x:number,y:number)=>boolean} isLand
 * @param {{keepOvershoot?:number}} [opts] `keepOvershoot` = 允许保留的入海长度（世界单位）
 * @returns {{x0:number,y0:number,x1:number,y1:number,flow:number,endInSea:boolean}|null}
 */
export function clipSegmentToLand(seg, isLand, opts = {}) {
  if (!seg) return null;
  const keep = Number.isFinite(opts.keepOvershoot) ? Math.max(0, opts.keepOvershoot) : 0;
  const land = (x, y) => {
    try { return !!isLand(x, y); } catch (_) { return true; }
  };
  const a = { x: seg.x0, y: seg.y0 };
  const b = { x: seg.x1, y: seg.y1 };
  const aLand = land(a.x, a.y);
  const bLand = land(b.x, b.y);
  if (aLand && bLand) return { ...seg, endInSea: false };
  if (!aLand && !bLand) return null;              // 整段在水里 → 丢弃
  // 一端陆、一端水：求岸线交点，保留陆地那一侧（+ 可选咬进海面一点点）
  const from = aLand ? b : a;                     // 水端
  const to = aLand ? a : b;                       // 陆端
  const cross = crossingPoint(to, from, (p) => land(p.x, p.y));
  let end = cross;
  if (keep > 0) {
    const d = Math.hypot(from.x - cross.x, from.y - cross.y);
    const k = d > 1e-9 ? Math.min(1, keep / d) : 0;
    end = { x: cross.x + (from.x - cross.x) * k, y: cross.y + (from.y - cross.y) * k };
  }
  return aLand
    ? { ...seg, x1: end.x, y1: end.y, endInSea: true }
    : { ...seg, x0: end.x, y0: end.y, endInSea: false };
}

/** 射线法（奇偶规则）。环不闭合也能算（最后一点与第一点之间视为一条边）。 */
export function pointInRing(pts, x, y) {
  let inside = false;
  const n = pts.length;
  if (n < 3) return false;
  let j = n - 1;
  for (let i = 0; i < n; i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    if ((yi > y) !== (yj > y)) {
      const xc = (xj - xi) * (y - yi) / (yj - yi) + xi;
      if (x < xc) inside = !inside;
    }
    j = i;
  }
  return inside;
}

/**
 * 把一条折线裁到“陆地上”。
 *
 * 规则（**只裁两端，不动中间**）：
 *   · 尾部连续的水段砍掉，再补一个**入海交点**（二分 12 次）→ 河正好停在岸线上；
 *   · 头部同理（源头落在水里）；
 *   · **中间**的水段一律保留 —— 那是**湖**。把湖也挖掉会把一条过湖的河切成两截，
 *     看起来是"河流凭空断了一节"，比原来的毛病更难解释、也更难查。
 *   · `keepOvershoot`（世界单位，默认 0）允许越过岸线一小段，让河口"咬"住海面 ——
 *     河口贴死在岸线上会显得河没入海（观感问题，不是数据问题，所以做成参数）。
 *
 * @param {Array<{x:number,y:number}>} points
 * @param {(x:number,y:number)=>boolean} isLand
 * @param {{keepOvershoot?:number}} [opts]
 * @returns {{points:Array<{x:number,y:number}>, trimmed:boolean, dropped:boolean}}
 */
export function clipPolylineToCoast(points, isLand, opts = {}) {
  const src = Array.isArray(points) ? points : [];
  const keep = Number.isFinite(opts.keepOvershoot) ? Math.max(0, opts.keepOvershoot) : 0;
  if (src.length < 2) return { points: src.slice(), trimmed: false, dropped: false };

  const landAt = (p) => {
    try { return !!isLand(p.x, p.y); } catch (_) { return true; }   // 判定抛错 → 当陆地（宁可不裁）
  };

  // 2026-12-03（用户：「河流过穿入海」）：河是**带线宽的描边**，`lineCap:'round'` 会在端点
  // 再往外画半个线宽（最粗 12 世界单位 → 6 单位 ≈ 10px）。所以裁到岸线之后还要**往陆侧回缩**
  // `pullBack`（世界单位），让"描边的外沿"刚好贴住海岸线。默认 0 = 旧行为。
  const pullBack = Number.isFinite(opts.pullBack) ? Math.max(0, opts.pullBack) : 0;
  const backOff = (from, to) => {
    if (!(pullBack > 0)) return to;
    const dx = to.x - from.x, dy = to.y - from.y;
    const d = Math.hypot(dx, dy);
    if (!(d > 1e-9)) return to;
    const k = Math.min(1, pullBack / d);
    return { x: to.x - dx * k, y: to.y - dy * k };
  };

  let cut = src;
  let trimmed = false;

  // ── 尾部：src[end] 是最后一个陆点，其后全是水
  let end = src.length - 1;
  while (end >= 0 && !landAt(src[end])) end--;
  if (end < 0) return { points: [], trimmed: false, dropped: true };
  if (end < src.length - 1) {
    const a = src[end], b = src[end + 1];
    const cross = crossingPoint(a, b, landAt);
    cut = src.slice(0, end + 1);
    let mouth = cross;
    if (keep > 0) {
      const d = Math.hypot(b.x - cross.x, b.y - cross.y);
      const k = d > 1e-9 ? Math.min(1, keep / d) : 0;
      mouth = { x: cross.x + (b.x - cross.x) * k, y: cross.y + (b.y - cross.y) * k };
    }
    cut.push(backOff(a, mouth));
    trimmed = true;
  }

  // ── 头部：cut[0] 之前全是水
  let start = 0;
  while (start < cut.length && !landAt(cut[start])) start++;
  if (start >= cut.length) return { points: [], trimmed: false, dropped: true };
  if (start > 0) {
    const a = cut[start - 1], b = cut[start];
    const cross = crossingPoint({ x: b.x, y: b.y }, { x: a.x, y: a.y }, landAt);
    cut = [cross, ...cut.slice(start)];
    trimmed = true;
  }

  return { points: cut, trimmed, dropped: false };
}

/**
 * 把折线在**水面上**切开（中段也算）—— 河不能横穿海/湖。
 *
 * 🔴 2026-12-14（用户：「湖里有河流穿过是什么鬼……哪怕是里海也不该有河流从中间穿过」）：
 *    旧口径 `clipPolylineToCoast` **只裁两端、中段一律保留**（当时的注释写“那是湖”）。
 *    但真实数据里根本没有湖对象：`terrain` 300 个省全是 `kind:'land'`；`landFeatures` 洪泛后
 *    封闭水洼只剩 4 处、最大 15 格（≈32×12 世界单位）。画面上那片水就是**海**——
 *    河横穿海面是错的，所以中段也要切。
 *
 * 口径：
 *   · **只切“真过水”**：连续水段的世界长度 ≥ `minRun` 才切；贴着岸线擦一下（掩膜边界抖动、
 *     河口那一两格）不切 —— 否则会出现“河凭空断一节”的另一种毛病；
 *   · 切点两侧都按 `pullBack` 往陆侧回缩（与河口同一口径：描边是 round cap，端点会再多画半个线宽）；
 *   · 返回**多段**折线（空数组 = 整条都在水里）；调用方逐段描。
 *
 * @param {Array<{x:number,y:number}>} points
 * @param {(x:number,y:number)=>boolean} isLand
 * @param {{minRun?:number, pullBack?:number}} [opts] 世界单位
 * @returns {Array<Array<{x:number,y:number}>>}
 */
export function splitPolylineAtWater(points, isLand, opts = {}) {
  const src = Array.isArray(points) ? points : [];
  const minRun = Number.isFinite(opts.minRun) ? Math.max(0, Number(opts.minRun)) : 0;
  const pullBack = Number.isFinite(opts.pullBack) ? Math.max(0, Number(opts.pullBack)) : 0;
  if (!src.length) return [];
  const landAt = (p) => {
    try { return !!isLand(p.x, p.y); } catch (_) { return true; }   // 判定抛错 → 当陆地（与上面同口径）
  };
  const backOff = (from, to) => {
    if (!(pullBack > 0)) return to;
    const dx = to.x - from.x, dy = to.y - from.y;
    const d = Math.hypot(dx, dy);
    if (!(d > 1e-9)) return to;
    const k = Math.min(1, pullBack / d);
    return { x: to.x - dx * k, y: to.y - dy * k };
  };
  const out = [];
  let piece = [];
  let i = 0;
  while (i < src.length) {
    const p = src[i];
    if (landAt(p)) { piece.push(p); i++; continue; }
    // 连续水段 [i..j]
    let j = i;
    while (j + 1 < src.length && !landAt(src[j + 1])) j++;
    let runLen = 0;
    for (let k = i; k <= j; k++) {
      const a = k > 0 ? src[k - 1] : src[k];
      runLen += Math.hypot(src[k].x - a.x, src[k].y - a.y);
    }
    if (runLen < minRun) {
      // 只是擦了一下（掩膜抖动/河口一格）：按原样接着走，不切
      for (let k = i; k <= j; k++) piece.push(src[k]);
      i = j + 1;
      continue;
    }
    const prev = i > 0 ? src[i - 1] : null;
    const next = j + 1 < src.length ? src[j + 1] : null;
    if (piece.length) {
      if (prev) piece.push(backOff(prev, crossingPoint(prev, src[i], landAt)));
      if (piece.length >= 2) out.push(piece);
      piece = [];
    }
    // `crossingPoint(a, b, landAt)` 约定 **a=陆、b=水**（lo 端必须是陆），出口要把参数倒过来传
    if (next) piece.push(backOff(next, crossingPoint(next, src[j], landAt)));
    i = j + 1;
  }
  if (piece.length >= 2) out.push(piece);
  return out;
}

/**
 * 求出 a（陆）→ b（水）之间**岸线上那一点**。
 *
 * 🔴 两个容易踩的细节（都是实测出来的）：
 *   ① 二分 12 次后 t 会落在"水那一侧"一个极小的 ε 上（例如 x=100.0036）——
 *      把它直接当端点，这个点按判定标准**还是水**，于是"裁剪后的折线全都落在陆地上"
 *      这条不变量就不成立（后续任何"再裁一次"的调用都会把它当水继续啃）。
 *      所以交点要**沿线段往陆侧回一点点**（`1e-6` 的线段长，视觉上不可见）。
 *   ② 头部调用时把参数**倒过来传**（水点当 a、陆点当 b），判定顺序才与尾部一致。
 */
function crossingPoint(a, b, landAt) {
  let lo = 0, hi = 1;                       // lo 端是陆，hi 端是水
  for (let it = 0; it < 12; it++) {
    const mid = (lo + hi) / 2;
    if (landAt({ x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid })) lo = mid; else hi = mid;
  }
  const t = Math.max(0, lo - 1e-6);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * 一次性裁一批折线（河流 / 道路）。
 *
 * @param {Array<{points:Array}>} list 折线列表（原对象不会被改）
 * @param {(x:number,y:number)=>boolean} isLand
 * @param {{keepOvershoot?:number}} [opts]
 * @returns {{list:Array, trimmed:number, dropped:number, unchanged:number}}
 */
export function clipPolylinesToCoast(list, isLand, opts = {}) {
  const out = [];
  let trimmed = 0, dropped = 0, unchanged = 0;
  for (const item of (list || [])) {
    const pts = (item && item.points) || [];
    if (pts.length < 2) { unchanged++; continue; }
    const r = clipPolylineToCoast(pts, isLand, opts);
    if (r.dropped) { dropped++; continue; }
    if (r.trimmed) {
      trimmed++;
      out.push({ ...item, points: r.points });
    } else {
      unchanged++;
      out.push(item);
    }
  }
  return { list: out, trimmed, dropped, unchanged };
}
