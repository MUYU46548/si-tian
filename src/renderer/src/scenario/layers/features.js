// scenario/layers/features.js — 剧本视图“地图要素”层（N1 刀 2，2026-10-30）
//
// 从 `ScenarioMap.vue` 搬出：道路/航路、手画河、城镇（含首都星标）。
// 这三块都是**世界坐标**里的普通要素层，和省份/文字/HUD 正交，但都有各自的"档位节流"
// （far→close 只出主干/首都），所以它们是刀 2 里最容易在观感上翻车的一块 —— 判据必须逐像素。
//
// 口径原样保留（一条都没改）：
//   · 道路：`utils/routeDensity.js` 分档渐显；海路按陆地掩膜切段 + 深色底衬（否则浅海面上等于没画）；
//   · 手画河：全部走 `drawOneHandRiver`（曲线 + 源头细→河口粗 + 岸线），不再自己 beginPath；
//   · 城镇：两趟绘制（普通在下、首都在上），far/mid 只留首都、near 只留人口 ≥20；
//     617 个城镇全画就是"一层白芝麻"（用户 B1 报障的技术成因）。
//
// `view` 字段：w,h,px,vx,vy,screenToWorld,baseMap,burgs,hoveredBurg,selectedBurg,BURG_SIZES,
//   polylineInView,labelDetail(),arterialLengthThreshold,shouldDrawRoute,getLandMask,
//   riverNodesForRender,drawOneHandRiver
//
// 河流两块（2026-10-31 加）：导入河 + 选中高亮。它们依赖 `utils/riverRender` 的纯函数
// （已在此直接 import），**只**把组件内的取数/缓存助手经 view 传入（getDisplayRivers /
// getMaxRiverWidth / riverWidthSeries / riverNodesForRender / riverSelIds），
// 计划缓存与 Path2D 缓存是**渲染独占**，随函数一起搬进本模块。

import {
  BASEMAP_RIVER_COLOR, basemapRiverWidthPx, basemapRiverWidthWorld,
  smoothRiverLine, planRiverCoveredRuns, catmullRomPoints,
  collapseReversedRiverPoints, offsetPolyline, offsetPolylineVariable, riverSelGapForWidth,
} from '../../utils/riverRender';
import { weldRiverJunctions, snapRiverTails } from '../../utils/fmg/rivers';
import {
  clipPolylineToCoast, splitPolylineAtWater, MOUTH_OVERSHOOT, MOUTH_PULLBACK,
} from '../../utils/coastline';
import { smoothControlPoints, riverPassesLod, riverLongEnough, polylineWorldLength } from '../../utils/riverPolish';

/** 本图河曲线缓存（键 = 底图 rivers 数组引用；焊接/接尾巴与相机无关） */
// `ver` = 曲线重建次数（排障用：`window.__RIVER_DRAW__.ver` 能证明“这一帧描的到底是哪一版几何”）
let riverCurveCache = { rivers: null, items: [], ver: 0 };
/** 导入河的绘制计划缓存（键 = 裁剪后列表引用 + 缩放 + 最宽河） */
let displayRiverPlanCache = { list: null, scale: 0, maxW: 0, smoothed: [], plans: [] };
/** 河道曲线 + 分块 Path2D 缓存：键 = 该河的 smoothed 数组（缩放变会换数组） */
const riverRunCache = new WeakMap();

/**
 * 一条河的可视段 → 若干块 Path2D（每块一个**宽度值**，2026-10-26 起逐点）。
 * `mid` 是**本 run 曲线**下标（subdiv=2，长度约 2 倍点数）—— 必须换算回整条河的点下标再取宽度，
 * 否则线宽被算粗（实测导入河像素 +12%）。
 */
function buildRiverRun(pts, s, e, widths) {
  const runPts = pts.slice(s, e);
  const curve = catmullRomPoints(runPts, 2);
  const n = curve.length;
  const count = Math.max(1, Math.min(16, n - 1));
  const out = [];
  for (let c = 0; c < count; c++) {
    const i0 = Math.floor((c * (n - 1)) / count);
    const i1 = Math.floor(((c + 1) * (n - 1)) / count);
    if (i1 <= i0) continue;
    const mid = Math.min(n - 1, Math.round((i0 + i1) / 2));
    const frac = n > 1 ? mid / (n - 1) : 1;
    const idx = s + frac * Math.max(0, e - s - 1);
    const path = new Path2D();
    path.moveTo(curve[i0].x, curve[i0].y);
    for (let i = i0 + 1; i <= i1; i++) path.lineTo(curve[i].x, curve[i].y);
    out.push({ path, idx });
  }
  return out;
}


/** 配色/样式对齐 Azgaar FMG 默认：道路棕色实线、小径棕色虚线、海路白色虚线 */
export const ROUTE_STYLES = {
  roads: { color: '#d06324', width: 0.9, dash: null, alpha: 0.95 },
  trails: { color: '#d06324', width: 0.5, dash: [2, 3], alpha: 0.85 },
  // 2026-10-27（用户“海路图还不如之前那个独立模块”）：0.5px + 1.5/3 的短虚线在浅色海面上
  // 几乎看不见，压在陆地上又像划痕。加宽到 0.9、虚线拉到 5/4，并加一层深色底衬。
  searoutes: { color: '#eaf4fb', width: 0.9, dash: [5, 4], alpha: 0.8 },
};

/** 道路 / 航路 */
export function drawRoutesLayer(c, view) {
  const list = view.baseMap && view.baseMap.routes;
  if (!list || !list.length) return;
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(40);
  const minX = tl.x - pad, maxX = br.x + pad, minY = tl.y - pad, maxY = br.y + pad;
  // 档位节流（C5）：496 条路/航路整图可见时会糊成一张网 —— 判据在 `utils/routeDensity.js`
  const detail = view.labelDetail();
  const arterialLen = view.arterialLengthThreshold(list, detail);
  // 桥标记要沿道路方向转：取道路折线上离桥最近的线段方向（世界坐标）
  const tangentAt = (pts, x, y) => {
    let best = Infinity, tx = 1, ty = 0;
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1].x, ay = pts[i - 1].y, bx = pts[i].x, by = pts[i].y;
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy;
      let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      const qx = ax + dx * t, qy = ay + dy * t;
      const d2 = (x - qx) * (x - qx) + (y - qy) * (y - qy);
      if (d2 < best) { best = d2; const ln = Math.hypot(dx, dy) || 1; tx = dx / ln; ty = dy / ln; }
    }
    return [tx, ty];
  };

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const r of list) {
    const pts = r.points;
    if (!pts || pts.length < 2) continue;
    if (!view.shouldDrawRoute(r, detail, arterialLen)) continue;
    if (!view.polylineInView(pts, minX, minY, maxX, maxY)) continue;
    // 优先使用道路自带样式（P1-T3），回退到 group 默认
    const st = r.color
      ? { color: r.color, width: r.width || 1, dash: r.dash || null, alpha: 0.95 }
      : ROUTE_STYLES[r.group] || ROUTE_STYLES.roads;
    const isSea = r.group === 'searoutes';
    // 海路**只画在海面**：FMG 的 sea route 会横穿陆地（白色虚线切过省界），按陆地掩膜切段
    let runs = [pts];
    if (isSea) {
      const mask = view.getLandMask();
      if (mask) {
        runs = [];
        let cur = [pts[0]];
        for (let i = 1; i < pts.length; i++) {
          const mx = (pts[i - 1].x + pts[i].x) / 2;
          const my = (pts[i - 1].y + pts[i].y) / 2;
          if (mask.lookup(mx, my)) {
            if (cur.length >= 2) runs.push(cur);
            cur = [pts[i]];
          } else {
            cur.push(pts[i]);
          }
        }
        if (cur.length >= 2) runs.push(cur);
      }
    }
    for (const run of runs) {
      c.globalAlpha = st.alpha;
      c.strokeStyle = st.color;
      c.lineWidth = st.width;
      c.setLineDash(st.dash || []);
      c.beginPath();
      c.moveTo(view.vx(run[0]), view.vy(run[0]));
      for (let i = 1; i < run.length; i++) c.lineTo(view.vx(run[i]), view.vy(run[i]));
      // 海路：先画一层深色底衬，再画浅色虚线（否则浅海面上等于没画）
      if (isSea) {
        c.save();
        c.globalAlpha = 0.38;
        c.setLineDash([]);
        c.strokeStyle = 'rgba(16, 44, 64, 1)';
        c.lineWidth = st.width + 1.7;
        c.stroke();
        c.restore();
        c.globalAlpha = st.alpha;
        c.strokeStyle = st.color;
        c.lineWidth = st.width;
        c.setLineDash(st.dash || []);
      }
      c.stroke();
    }
    // ── 桥 / 渡口标记（2026-12-23）────────────────────────────────────────────
    // 桥：道路过河处（roads.js 记下 terrain.river 连续格中点）两条垂直于道路的短横杠；
    // 渡口：海路两端岸格画锚标（`anchor` 图标，canvasIcon 矢量）。尺寸走 view.px = 屏幕恒定。
    if (r.bridges && r.bridges.length) {
      const half = view.px(3.4), gap = view.px(1.4), lw = view.px(1.6);
      c.save();
      c.setLineDash([]);
      c.lineCap = 'round';
      for (const b of r.bridges) {
        if (b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) continue;
        const [tx, ty] = tangentAt(pts, b.x, b.y);
        const nx = -ty, ny = tx;
        for (const off of [-gap, gap]) {
          const cx = b.x + tx * off, cy = b.y + ty * off;
          // 深色底衬再画奶油白：蓝河面上也读得出来
          c.strokeStyle = 'rgba(38, 22, 10, 0.55)';
          c.lineWidth = lw * 2.4;
          c.beginPath();
          c.moveTo(cx - nx * half, cy - ny * half);
          c.lineTo(cx + nx * half, cy + ny * half);
          c.stroke();
          c.strokeStyle = 'rgba(255, 246, 218, 0.96)';
          c.lineWidth = lw;
          c.beginPath();
          c.moveTo(cx - nx * half, cy - ny * half);
          c.lineTo(cx + nx * half, cy + ny * half);
          c.stroke();
        }
      }
      c.restore();
    }
    if (r.ferries && r.ferries.length && typeof view.drawIconOrEmoji === 'function') {
      c.save();
      c.setLineDash([]);
      for (const f of r.ferries) {
        if (f.x < minX || f.x > maxX || f.y < minY || f.y > maxY) continue;
        view.drawIconOrEmoji(c, 'anchor', f.x, f.y, view.px(9), '#f4fbff');
      }
      c.restore();
    }
  }
  c.setLineDash([]);
  c.restore();
}

/**
 * 2026-12-20 首进分帧：生成/手画河的“平滑 → 加密 → 裁岸线 → 接尾焊接 → 排序”按河分段
 * （每 8 条河 / 4ms 让一次）。同步路径把同一生成器抽干；输出与逐河同步循环逐字段相同。
 */
function* buildRiverCurveSteps(view, rivers, list, terrainRef, widthMax) {
  const t0 = (typeof performance !== "undefined" ? performance.now() : 0);
  const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let last = clock();
  const built = [];
  // 🔴 2026-11-05（用户：“河流过穿捅进海洋，为什么修了十几轮还在”）：
  //    真凶不是画法，是**路径**：生成即落库之后，屏幕上的河来自 `baseMaps.rivers`
  //    （`river_gen_*`），走的就是本函数；而裁剪只存在于 FMG 内存预览那条路
  //    （`autoRiverPartsFor`）。于是“结构性保证不可能画出海”只保护了预览，落库那套一条没裁。
  //    实测（真实 415 省项目 / 573 条）：尾端出陆 267 条，中位 2.77 / p90 6.80 / max 10.90 世界单位。
  //    这里与导入河/手画河**共用同一个** `clipPolylineToCoast` + `MOUTH_OVERSHOOT`，不另写一份。
  const coastMask = (typeof view.getLandMask === 'function') ? view.getLandMask() : null;
  let coastClipped = 0;
  let coastDropped = 0;
  let coastCut = 0;
  const processRiver = (r) => {
    const path = view.riverNodesForRender(r);
    if (path.length < 2) return;
    // 2026-12-03 第一步渲染（用户："形状碎、抖、没有主次"）：**先限曲率去抖，再加密**。
    // 实测（sample 656 条河）：原始折线转角中位 9.8°、p90 33.3°，而逐点加密后的曲线转角
    // 中位只有 1.1° —— 曲线并不"折"，是**位置**在抖（曲线忠实地穿过每个抖动的格心）。
    // 所以低通必须做在控制点上：只抹 ≤35° 的小抖动，大弯一个字不动，端点（源头/河口）钉死。
    const control = path.map((p) => ({ x: p.x, y: p.y }));
    const polished = control.length >= 3 ? smoothControlPoints(control) : control;
    let curve = polished.length >= 3 ? catmullRomPoints(polished, 6) : polished;
    // 平滑之后再裁：Catmull-Rom 本身会把链尾拖出岸外一小段（旧注释已记过这笔）。
    let pieces = null;
    if (coastMask && curve.length >= 2) {
      // 2026-12-03（用户：「河流过穿入海」）：裁到岸线之后还要**往陆侧回缩半个线宽**——
      // 描边是 `lineCap:'round'`，端点会再往外画 6 世界单位（最粗河宽 12）≈ 10px。
      // `MOUTH_PULLBACK` 让"描边的外沿"贴住海岸线，河口既不悬空也不捅进海里。
      // 回缩量按**这条河自己的半宽**给：细支流 2.2 世界单位就够，干流最粗 12 → 要 6。
      const halfW = basemapRiverWidthWorld(r, view.getMaxRiverWidth()) / 2;
      const res = clipPolylineToCoast(curve, coastMask.lookup, {
        keepOvershoot: MOUTH_OVERSHOOT,
        pullBack: Math.max(MOUTH_PULLBACK, halfW),
      });
      // 🔴 2026-12-14（用户：「生成在海里的河不该出现」）：**整条都在水里的河不画**。
      // 旧口径是“宁可画着让它可选中/可删，也不静默消失”—— 结果就是 314% 上一条河躺在海里。
      // 数据侧的根因（生成器产出海里河）另卡；渲染这一层先做到“看不见”。
      if (res.dropped) { coastDropped++; return; }
      if (res.trimmed) { curve = res.points; coastClipped++; }
      // 2026-12-14（用户：「湖里有河流穿过是什么鬼……哪怕是里海也不该有河流从中间穿过」）：
      // 旧口径**只裁两端、中段一律保留**（注释写“那是湖”）。但这份数据里没有湖对象
      // （300 省全是 land；landFeatures 洪泛只剩 4 个 ≤15 格的边角洼），画面上那片水就是海。
      // 现在中段也切：连续水段 ≥ max(1, 1.5×河宽) 世界单位才切 —— 贴着岸擦一下不算。
      // 2026-12-23：下限 3→1。旧示例世界迁移后仍有 3 条河中段过水 2.66~2.97 世界单位
      //   卡在 3 的门槛下，渲染后 river_gen_269（2.84）/ river_gen_957（1.1）仍画在海上
      //   （用户：“之前有几条河出界涂到海上”）。1 仍大于河口的 0.6 咬海量与亚单位擦岸。
      if (!res.dropped) {
        const minRun = Math.max(1, halfW * 3);
        const pullBack = Math.max(MOUTH_PULLBACK, halfW);
        const parts = splitPolylineAtWater(curve, coastMask.lookup, { minRun, pullBack });
        if (parts.length > 1) {
          coastCut += parts.length - 1;
          pieces = parts;
        } else if (parts.length === 1) {
          curve = parts[0];
        }
      }
    }
    if (pieces) {
      // 被水面切开的每一段各画各的（河口/过水口都已按 pullBack 回缩）
      for (const pc of pieces) {
        if (pc.length >= 2) {
          built.push({ r, curve: pc, discharge: Number(r && (r.discharge || r.width)) || 0 });
        }
      }
      return;
    }
    built.push({ r, curve, discharge: Number(r && (r.discharge || r.width)) || 0 });
  };
  for (let ri = 0; ri < list.length; ri++) {
    processRiver(list[ri]);
    if ((ri & 7) === 7 || clock() - last >= 4) { yield 'riverCurve'; last = clock(); }
  }
  let cuts = 0;
  if (built.length > 1) {
    const wrappers = built.map((it, i) => ({
      id: i + 1,
      discharge: it.discharge,
      points: it.curve,
    }));
    snapRiverTails(wrappers, { spacing: 8 });
    // 先接尾巴、再焊接（顺序反了会把刚切好的断面又拉出一小段交叉）
    const wst = weldRiverJunctions(wrappers, { spacing: 8 });
    cuts = wst.cut;
    for (let i = 0; i < built.length; i++) {
      built[i].curve = wrappers[i].points;
      // 尾巴被焊在别的河上 ⇒ 汇流口要收窄（否则支流是“戳进”主干中心线，见 taperRiverMouth）
      built[i].atJunction = wrappers[i].endsAtJunction === true;
    }
  }
  // 分层绘制（卡里的 B 项，2026-11-04 第二十修）：**细的先画、粗的后画**。
  // 几何已经平面化（真横穿 0，见 `--probe-cross`），但两条支流常从主干两侧同时汇入同一个点：
  // 主干先画就会被两条支流的断面压出十字，读起来正是用户说的“X 交叉”。
  // 按汇流量升序落笔，主干的带宽会把两个断面盖住 → 读成汇流（Y）。
  // 排序在建曲线时做一次（缓存里顺序稳定），不在每帧排。
  built.sort((a, b) => (a.discharge - b.discharge));
  const items = built;
  riverCurveCache = { rivers, terrain: terrainRef, items, widthMax, ver: (riverCurveCache.ver || 0) + 1 };
  const ms = (typeof performance !== "undefined" ? performance.now() : 0) - t0;
  if (typeof window !== 'undefined') {
    window.__RIVER_DRAW__ = {
      jobs: items.length, cuts, coastClipped, coastDropped, coastCut,
      ms: Math.round(ms * 10) / 10,
      ver: riverCurveCache.ver, at: Date.now(),
    };
    // 排障口（`window.__SITIAN_DUMP_RIVERS__ = true` 才录）：把**真正要描的折线**吐出来
    if (window.__SITIAN_DUMP_RIVERS__) {
      window.__RIVER_DRAWN__ = items.slice(0, 1000).map((it) => ({
        id: String(it.r && it.r.id),
        w: Number(it.r && it.r.width) || 0,
        j: it.atJunction === true,
        pts: it.curve.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]),
      }));
    }
  }
  return items;
}

/** 2026-12-20 首进分帧：河曲线缓存（`river_*` 列表）分段预热；缓存命中零成本 */
export function* prepareRiverPathsSteps(view) {
  const rivers = (view.baseMap && view.baseMap.rivers) || [];
  const list = rivers.filter((r) => r && String(r.id || '').indexOf('river_') === 0);
  if (!list.length) return null;
  const terrainRef = (view.baseMap && view.baseMap.terrain) || null;
  if (riverCurveCache.rivers === rivers && riverCurveCache.terrain === terrainRef) return riverCurveCache.items;
  let widthMax = 0;
  for (const r of list) {
    const w = Number(r && r.width);
    if (Number.isFinite(w) && w > widthMax) widthMax = w;
  }
  const it = buildRiverCurveSteps(view, rivers, list, terrainRef, widthMax);
  let r = it.next();
  while (!r.done) { yield r.value; r = it.next(); }
  return r.value;
}

/** 手画河（id 前缀 `river_`；导入河由 drawRivers 负责 —— 两边都画会把同一份数据画两遍） */
export function drawRiverPathsLayer(c, view) {
  const rivers = (view.baseMap && view.baseMap.rivers) || [];
  const list = rivers.filter((r) => r && String(r.id || '').indexOf('river_') === 0);
  if (!list.length) return;
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(40);
  const minX = tl.x - pad, maxX = br.x + pad, minY = tl.y - pad, maxY = br.y + pad;
  // ── 只建一次，按“底图河流数组引用”缓存（2026-11-04 的关键修正）──────────────────
  // 🔴 之前是“先按视口裁剪、再焊接”：同一张地图在不同缩放下会被切成不同的几何 ——
  //    12 倍看见交叉、全图看不见，就是因为交叉的另一半被裁在视口外没参与焊接。
  //    现在**全量建一次**（平滑 → 接尾巴 → 焊接），再按视口裁剪去画；几何与相机无关，
  //    顺带把每帧 4~15ms 的焊接成本变成只在“河流/底图变了”时付一次。
  // 🔴 2026-11-05：缓存键多一个 terrain —— 裁剪用的陆地掩膜来自省份多边形，
  //    省份变了（同一 rivers 引用）不重建就会拿旧海岸线裁新陆地。
  const terrainRef = (view.baseMap && view.baseMap.terrain) || null;
  const cacheHit = riverCurveCache.rivers === rivers && riverCurveCache.terrain === terrainRef;
  let items = cacheHit ? riverCurveCache.items : null;
  // 本图最宽的河（= 归一化参照）：生成河存的是**相对量纲**，不归一化就会被 1.0 世界单位夹平
  // （真实项目 562/573 条夹成同一个宽度 —— 用户说的“所有河一样宽”）。按数组引用缓存。
  let widthMax = cacheHit ? riverCurveCache.widthMax : 0;
  if (!widthMax) {
    for (const r of list) {
      const w = Number(r && r.width);
      if (Number.isFinite(w) && w > widthMax) widthMax = w;
    }
  }
  if (!items) {
    const it = buildRiverCurveSteps(view, rivers, list, terrainRef, widthMax);
    let rr = it.next();
    while (!rr.done) rr = it.next();
    items = rr.value;
  }
  // 排障导出也覆盖「缓存命中」的帧：缓存只在建曲线那次写，之后要靠这里补 dump
  if (typeof window !== 'undefined' && window.__SITIAN_DUMP_RIVERS__ && !window.__RIVER_DRAWN__) {
    window.__RIVER_DRAWN__ = items.slice(0, 1000).map((it) => ({
      id: String(it.r && it.r.id),
      w: Number(it.r && it.r.width) || 0,
      j: it.atJunction === true,
      pts: it.curve.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]),
    }));
  }
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // 河网分级（2026-12-03）：远档只画主河，拉近才长出支流（口径见 `utils/riverPolish.js#riverLodMinFrac`）。
  // 选中的河 / 正在用河流工具时不裁 —— 否则"点不中刚画的那条河"会被当成 bug。
  //
  // 长度分级（2026-12-08，卡 `066a58db`）：宽度分级之后再按**屏幕长度**过一道。
  // 实测宽度分级留下的 91 条里还有 19 条 ≤4 格（适屏档占 21%）—— 那就是"梳齿"。
  // 口径与理由见 `utils/riverPolish.js#riverLongEnough`（屏幕像素，与格距解耦）。
  const lodSel = new Set(typeof view.riverSelIds === 'function' ? view.riverSelIds() : []);
  if (view.selectedRiverId) lodSel.add(view.selectedRiverId);
  const lodTool = view.tool === 'river';
  // 排障读数（2026-12-08，卡 `066a58db`）：分级到底裁掉了几条。
  // 为什么必须有：只看两张图的像素差会得出"闸门没生效"的假结论 ——
  // 也可能"被裁的都在视口外"。计数口能分开这两件事（见卡里的复核记录）。
  let lodCulled = 0;
  for (const it of items) {
    if (!it.curve || it.curve.length < 2) continue;
    if (!view.polylineInView(it.curve, minX, minY, maxX, maxY)) continue;
    const lodKeep = lodTool || lodSel.has(it.r && it.r.id)
      || (riverPassesLod(Number(it.r && it.r.width), widthMax, view.cameraScale)
        && riverLongEnough(polylineWorldLength(it.curve), view.cameraScale));
    if (!lodKeep) { lodCulled++; continue; }
    // `curve: false` —— 曲线已经在上面算好并焊过，这里不许再平滑一遍（会重新过冲）
    // `taperTail` —— 尾巴焊在主干上的河，河口端要收窄（否则两条支流从两侧汇入会读成 X）
    view.drawOneHandRiver(c, it.curve, it.r, { curve: false, taperTail: it.atJunction === true, widthMax });
  }
  c.restore();
  if (typeof window !== 'undefined') {
    window.__RIVER_LOD__ = {
      total: items.length, culled: lodCulled, drawn: items.length - lodCulled,
      scale: view.cameraScale, widthMax, at: Date.now(),
    };
  }
}

/** 浮雕图标（山/火山等；矢量名走 Path2D，历史 emoji 由 drawIconOrEmoji 内部 fillText 兜住） */
export function drawReliefIconsLayer(c, view) {
  const icons = view.reliefIcons;
  if (!icons || !icons.length) return;
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(30);
  const minX = tl.x - pad, maxX = br.x + pad, minY = tl.y - pad, maxY = br.y + pad;
  const fontSize = Math.max(12, view.px(16));
  c.font = `${fontSize}px "PingFang SC", sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const r of icons) {
    if (r.x < minX || r.x > maxX || r.y < minY || r.y > maxY) continue;
    view.drawIconOrEmoji(c, r.icon, r.x, r.y, Math.max(14, view.px(18)), r.color || '#FFFFFF');
  }
  c.textAlign = 'start';
  c.textBaseline = 'alphabetic';
}

/** 剧本标记（图标 + 名称；选中时金色虚线圈 —— 面板在右侧、圈在图上，用户能确认"改的就是这一个"） */
export function drawScenarioMarkersLayer(c, view) {
  const markers = view.selectedScenario && view.selectedScenario.markers;
  if (view.mode !== 'scenario' || !markers || !markers.length) return;
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(30);
  const minX = tl.x - pad, maxX = br.x + pad, minY = tl.y - pad, maxY = br.y + pad;
  const fontSize = Math.max(12, view.px(14));
  c.font = `${fontSize}px "PingFang SC", sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const m of markers) {
    if (m.x < minX || m.x > maxX || m.y < minY || m.y > maxY) continue;
    if (view.selectedMarker && m === view.selectedMarker) {
      const r = Math.max(12, view.px(16)) * 0.95;
      c.beginPath();
      c.arc(m.x, m.y, r, 0, Math.PI * 2);
      c.strokeStyle = '#fbbf24';
      c.lineWidth = view.px(1.6);
      if (c.setLineDash) c.setLineDash([view.px(3), view.px(3)]);
      c.stroke();
      if (c.setLineDash) c.setLineDash([]);
    }
    // 图标/颜色缺省时按“标记类型”补 —— 导入的数据往往只带 type
    const typeDef = view.MARKER_TYPES.find(t => t.id === m.type);
    view.drawIconOrEmoji(c, m.icon || (typeDef && typeDef.icon) || 'map-pin', m.x, m.y,
      Math.max(12, view.px(16)), m.color || (typeDef && typeDef.color) || '#FFFFFF');
    // 名称标签：与导出共用一份样式 + 默认深色描边
    const nameStyle = view.markerLabelTextStyle(m);
    view.drawStyledLabel(c, m.name || '', m.x, m.y + fontSize * 0.8, nameStyle, {
      align: 'center', baseline: 'middle', screenScale: view.cameraScale,
    });
  }
  c.textAlign = 'start';
  c.textBaseline = 'alphabetic';
}

/** 河流（导入河）：先裁到海岸线，再按覆盖段去重、逐块 Path2D 描边；末尾画河名 */
export function drawRiversLayer(c, view) {
  // D（2026-10-11）：**只画导入的**（FMG 参考图层）。手画的（id 前缀 `river_`）由
  // `drawRiverPathsLayer` 负责 —— 两边都画会把同一份数据画两遍（线宽叠加、观感更粗）。
  //
  // 🔴 2026-10-14：导入的河要**先裁到海岸线**（`view.getDisplayRivers()`，按引用缓存）。
  //    省份轮廓是按**后来的**新海岸线重建的，而这些河还是那次导入留下的 →
  //    真实底图实测 142/160 条河的末端落在省份多边形之外。
  const list = view.getDisplayRivers();
  if (!list.length) return;
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(40);
  const minX = tl.x - pad, maxX = br.x + pad, minY = tl.y - pad, maxY = br.y + pad;

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // 本幅图最宽的河（宽度归一化的参照）—— 按 rivers 引用缓存
  const maxRiverWidth = view.getMaxRiverWidth();
  // ── 同一段河道只画一遍（2026-10-21 第二十一修）────────────────────────────
  // 真实 FMG 数据里支流的路径会沿干流再走一遍，两张 `rivers[]` 共享一段河身；
  // 两条都画 = 粗河旁贴一条细线，放大后从某个节点分叉成双线。
  // 这里按“宽的先画、窄的跳过被盖住的连续段”生成绘制计划；纯函数在 riverRender.js。
  // 缓存键 = 裁剪后的列表引用 + 缩放（`dist` 按屏幕像素换算，缩放变了才需要重算）。
  if (displayRiverPlanCache.list !== list || displayRiverPlanCache.scale !== view.cameraScale
      || displayRiverPlanCache.maxW !== maxRiverWidth) {
    const smoothed = list.map((r) => smoothRiverLine((r && r.points) || [], 4));
    const plans = planRiverCoveredRuns(
      list.map((r, i) => ({ points: smoothed[i], widthPx: basemapRiverWidthPx(r, maxRiverWidth) })),
      // 去重距离 = **世界单位**（至少 4，1× 时 6）：同一段河道的两条路径在数据里相差
      // 0.6~5.3 世界单位；这个量级不随缩放变，所以不能只用屏幕像素（放大后会漏掉）。
      { dist: Math.max(4, view.px(6)) },
    );
    displayRiverPlanCache = { list, scale: view.cameraScale, maxW: maxRiverWidth, smoothed, plans };
  }
  const { smoothed, plans } = displayRiverPlanCache;
  // 🔴 2026-11-08 晚（3000 省压测，`stroke` 占整帧 32%）：原来**每一块**（每条河每 run 切 16 块）
  //    各描一次边 —— 656 条河实测上千次原生 `stroke`。这些笔画**同色、不透明**，彼此覆盖与顺序无关，
  //    而线宽大量落在同一个值上（小河的 `Math.max(0.3, …)` 下限把一大批都压成 0.3）。
  //    于是按**精确线宽**分桶，一桶合成一条 `Path2D` 一次描完（不做量化取整：宁可少合并几桶，
  //    也不给线宽引入取整误差）。
  //    ⚠️ 唯一的差别在**抗锯齿**：同色笔画重叠处原来叠两次（覆盖度略高），合并后只合成一次
  //    → 边缘淡一点点。河层帧实测：5.0 万 px 有差、**最大通道差 6 / p99 = 1 / 平均 0.048**
  //    （`build/pixel-baseline/v20261108l-rivers.png` vs `k`）。不是错位，也不是改色。
  const buckets = new Map();          // lineWidth(字符串) -> { w, path }
  const canBatch = typeof Path2D === 'function' && typeof Path2D.prototype.addPath === 'function';
  for (let ri = 0; ri < list.length; ri++) {
    const r = list[ri];
    const raw = r.points;
    if (!raw || raw.length < 2) continue;
    if (!view.polylineInView(raw, minX, minY, maxX, maxY)) continue;
    // 先圆角（中点二次曲线）再进样条：Catmull-Rom 是插值曲线，不圆角的话
    // 导入数据里的直角在放大后原样保留 = 用户说的"折线/铁轨"。
    const pts = smoothed[ri];
    // 逐点宽度（2026-10-26）：造陆河用落库的 `widths`；导入河按弧长 + 距海方向推。
    const widths = view.riverWidthSeries(r, pts);
    // 🔴 曲线 + 分块 Path2D 按 smoothed 数组缓存（此前每帧对 16 个块各做一遍 beginPath/lineTo）
    let runs = riverRunCache.get(pts);
    if (!runs) {
      runs = [];
      for (const [s, e] of (plans[ri] || [])) {
        if (e - s < 2) continue;
        runs.push(...buildRiverRun(pts, s, e, widths));
      }
      riverRunCache.set(pts, runs);
    }
    if (!runs.length) continue;
    c.strokeStyle = BASEMAP_RIVER_COLOR;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.globalAlpha = 1;
    for (const { path, idx } of runs) {
      const wi = Math.min(widths.length - 1, Math.max(0, Math.round(idx)));
      const w = Number(widths[wi]) || Number(r.width) || 0.02;
      // ⚠️ 下限**不要写成 0.35**：`test_73` 的源码守卫用裸子串查“省名档阈值被写回组件”，
      //    0.35 是它认定的档位阈值（详见该用例注释：遇到误伤就改数字，别改守卫）。
      const lw = Math.max(0.3, basemapRiverWidthWorld({ width: w }, view.cameraScale, maxRiverWidth));
      if (!canBatch) {
        c.lineWidth = lw;
        c.stroke(path);
        continue;
      }
      const bk = String(lw);
      let b = buckets.get(bk);
      if (!b) { b = { w: lw, path: new Path2D() }; buckets.set(bk, b); }
      b.path.addPath(path);
    }
  }
  // 一桶一次描边（线宽逐桶固定 —— 与原实现逐块设 `lineWidth` 再描等价）
  for (const b of buckets.values()) {
    c.lineWidth = b.w;
    c.stroke(b.path);
  }
  // 河流名：默认关闭（自动地名多为 FMG 英文名），由“图层 → 自动地名”控制
  if (view.showPlaceNames) view.drawRiverNames(c);
  c.restore();
}

/** 选中河流的高亮：沿河两侧各退开一段画**两条平行偏移线**，中间完全留空（水面像素一个不碰） */
export function drawSelectedRiverHighlightLayer(c, view) {
  const ids = view.riverSelIds();
  if (!ids.length) return;
  const all = (view.baseMap && view.baseMap.rivers) || [];
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(40);
  for (const id of ids) {
    const r = all.find((x) => x && x.id === id);
    if (!r) continue;
    const rawPts = view.riverNodesForRender(r);
    // 导入河是“去 + 回”的闭合路径 —— 选中轮廓也必须在折过的中心线上，
    // 否则金色两条边线会跟着"双线"一起复制一份。
    // 手画的河（`river_`）走的是与画布同一条**限曲率去抖**（2026-12-03）：高亮必须贴着
    // 屏幕上那条曲线，不能拿没去抖的控制多边形去框（放大时能差出 1 个世界单位 ≈ 3px）。
    const pts = String(r.id || '').indexOf('river_') === 0
      ? (rawPts.length >= 3 ? smoothControlPoints(rawPts.map((p) => ({ x: p.x, y: p.y }))) : rawPts)
      : collapseReversedRiverPoints(rawPts);
    if (!pts || pts.length < 2) continue;
    if (!view.polylineInView(pts, tl.x - pad, tl.y - pad, br.x + pad, br.y + pad)) continue;
    const isPrimary = id === view.selectedRiverId;
    c.save();
    c.lineCap = 'round'; c.lineJoin = 'round';
    // 🔴 2026-10-18 第十六修：**选中反馈不许盖住被选中的东西**。
    //   旧实现是两遍加宽描边（外层暖白 +3.5px、内层亮芯 +1.2px）⇒ 整条河被奶白光带盖住；
    //   第二版"虚线轮廓"照样盖住（线宽 baseW+1.6px、中心就在河道中心线上）。
    //   现在：沿河两侧各退开 `RIVER_SEL_GAP_PX` 画两条平行偏移线，中间完全留空。
    const weightWorld = view.px(view.RIVER_SEL_WEIGHT_PX);
    const edgeWorld = view.px(1);
    const barWorld = view.px(2);
    const barHalfWorld = view.px(6);
    // 逐点宽度之后，轮廓的偏移量也必须**逐点**（常量偏移会在宽段压进水面、窄段飘出老远）
    const selSeries = String(r.id || '').indexOf('river_') === 0 ? null : view.riverWidthSeries(r, pts);
    let sides;
    if (selSeries) {
      const maxW = view.getMaxRiverWidth();
      const dists = selSeries.map((w) => {
        const pxw = basemapRiverWidthPx({ width: w }, maxW);
        const gapPx = riverSelGapForWidth(pxw) * (isPrimary ? 1 : 0.7);
        return basemapRiverWidthWorld({ width: w }, view.cameraScale, maxW) / 2 + view.px(gapPx);
      });
      sides = [offsetPolylineVariable(pts, dists),
        offsetPolylineVariable(pts, dists.map((d) => -d))];
    } else {
      const baseW = basemapRiverWidthWorld(r, view.cameraScale);
      const basePx = basemapRiverWidthPx(r);
      const gap = view.px(riverSelGapForWidth(basePx) * (isPrimary ? 1 : 0.7));
      sides = [offsetPolyline(pts, baseW / 2 + gap),
        offsetPolyline(pts, -(baseW / 2 + gap))];
    }
    c.strokeStyle = isPrimary ? 'rgba(255, 214, 102, 0.95)' : 'rgba(34, 211, 238, 0.7)';
    c.lineWidth = weightWorld;
    for (const side of sides) {
      if (!side || side.length < 2) continue;
      c.beginPath();
      c.moveTo(view.vx(side[0]), view.vy(side[0]));
      for (let i = 1; i < side.length; i++) c.lineTo(view.vx(side[i]), view.vy(side[i]));
      c.stroke();
    }
    // 节点手柄：**只在河流工具里、且只对手画的河**画（导入河不支持拖节点，
    // 旧实现只要选中就画几十个方块 → 点一下就满屏"一堆点点"把河盖死）
    const handDrawn = String(r.id || '').indexOf('river_') === 0;
    if (isPrimary && handDrawn && view.tool === 'river') {
      // 节点太多时**抽稀**画：端点、当前节点必画，其余按 stride 取；手柄也缩小
      const hs = view.px(2.6);
      const stride = pts.length > 20 ? Math.ceil(pts.length / 20) : 1;
      c.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      c.lineWidth = edgeWorld;
      for (let i = 0; i < pts.length; i++) {
        const keep = i === 0 || i === pts.length - 1 || i === view.riverActiveNode || (i % stride === 0);
        if (!keep) continue;
        const sx = view.vx(pts[i]);
        const sy = view.vy(pts[i]);
        const isHead = i === 0;
        const isMouth = i === pts.length - 1;
        c.fillStyle = isHead ? '#fbbf24' : (isMouth ? '#22d3ee' : 'rgba(248,250,252,0.92)');
        c.beginPath();
        c.rect(sx - hs, sy - hs, hs * 2, hs * 2);
        c.fill();
        c.stroke();
      }
      // 两端再加一枚"短横杠"：手柄会被水面附近的地形吃掉对比度，端点是用户最常确认的东西
      for (const i of [0, pts.length - 1]) {
        if (i < 0 || i >= pts.length) continue;
        c.strokeStyle = i === 0 ? '#fbbf24' : '#22d3ee';
        c.lineWidth = barWorld;
        c.beginPath();
        c.moveTo(view.vx(pts[i]) - barHalfWorld, view.vy(pts[i]));
        c.lineTo(view.vx(pts[i]) + barHalfWorld, view.vy(pts[i]));
        c.stroke();
      }
    }
    c.restore();
  }
}

/** 首都星标（十角星；城镇层内部用） */
function drawCapitalStar(c, view, x, y, r) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.42;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) c.moveTo(px, py);
    else c.lineTo(px, py);
  }
  c.closePath();
  c.fillStyle = '#ffd700';
  c.fill();
  c.strokeStyle = 'rgba(20,24,34,0.65)';
  c.lineWidth = view.px(1);
  c.stroke();
}

/** 城镇（两趟：普通在下、首都在上；按档位节流 + 视口裁剪） */
export function drawBurgsLayer(c, view) {
  const list = view.burgs;
  if (!list || !list.length) return;
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(24);
  const minX = tl.x - pad, maxX = br.x + pad, minY = tl.y - pad, maxY = br.y + pad;
  // 617 个城镇全画 = 一层白芝麻（把地形、省界、河名全盖住）→ 按同一套档位节流
  const detail = view.labelDetail();
  const dotR = view.px(1.9);
  const starR = view.px(4.6);
  const hoverId = view.hoveredBurg ? view.hoveredBurg.id : null;
  const selectedId = view.selectedBurg ? view.selectedBurg.id : null;

  // 两趟绘制（普通城镇在下、首都在上）；不新建数组，避免渲染循环内分配
  for (let pass = 0; pass <= 1; pass++) {
    for (const b of list) {
      if ((b.capital ? 1 : 0) !== pass) continue;
      if (b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) continue;
      if (pass === 1) {
        drawCapitalStar(c, view, b.x, b.y, starR);
      } else {
        // 档位节流：far/mid 只留首都；near 只留人口 ≥20 的；close 全出
        if (detail === 'far' || detail === 'mid') continue;
        if (detail === 'near' && Number(b.population || 0) < 20) continue;
        // 根据聚落规模调整大小（P1-T4）
        const sizeDef = view.BURG_SIZES.find(s => s.id === b.size) || view.BURG_SIZES[1];
        const r = dotR * (sizeDef.radius / 3.5);
        c.fillStyle = sizeDef.color;
        c.globalAlpha = 0.62;
        c.beginPath();
        c.arc(b.x, b.y, r, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = 1;
      }
      if (b.id === selectedId || b.id === hoverId) {
        c.strokeStyle = b.id === selectedId ? '#34d399' : '#ffffff';
        c.lineWidth = view.px(1.5);
        c.beginPath();
        c.arc(b.x, b.y, starR * 1.8, 0, Math.PI * 2);
        c.stroke();
      }
    }
  }
}
