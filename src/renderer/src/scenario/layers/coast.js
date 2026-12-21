// scenario/layers/coast.js — 剧本视图“海岸浅滩”层（N1 刀 1，2026-10-30）
//
// 两档海岸，**互斥**（由 `when` 判，不在这里 if）：
//   · `landsea`（政治档）：外侧 3px 浅海光带 + 1.1px 深青海岸线 → 让陆地"浮"在水上；
//   · `height`（地形档）：细等深线（0.6px）+ 海岸线（1.7px）→ 海岸属地形，压在省界以下。
// 两档都吃 `view.getSeaDetail()`（高精度 `landFeatures` 环），不是另算一套海岸。
//
// `view` 字段：rasterLayer, getSeaDetail(), screenToWorld, w, h, px, polylineInView, strokeWorldPolyline

import { openFastSkipHeavy } from '../openFast.js';
import { prepareRenderEdgeIndexSteps } from '../../utils/vertexSharing.js';

function viewportBounds(view) {
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  const pad = view.px(24);
  return { minX: tl.x - pad, maxX: br.x + pad, minY: tl.y - pad, maxY: br.y + pad };
}

// ── 海岸线的 Path2D 缓存（2026-12-03）────────────────────────────────────────
// 为什么：政治档对**同一条**海岸折线描两遍（3px 浅海带 + 1.2px 海岸线），
// 走 `view.strokeWorldPolyline` 时每一遍都要 JS 逐点 `lineTo` —— 360 省实测
// **94ms**（开图首帧里最大的单层之一），而每重建一次基帧还要再付一次（31ms）。
// 海岸几何与相机无关：每条折线建一次 `Path2D`，之后两遍都只 `stroke(path)`，
// 点数循环从"每帧"变成"首次"。
//
// ⚠️ **坚持一条折线一个 Path2D、逐条 stroke**（不合成一个大 Path2D）：半透明的浅海带
// 在相邻折线交汇处是**多次描边叠加**出来的；合成一条路径后重叠区只画一次，
// 颜色会变浅 —— 那是像素基线上看得见的差异，不能顺手改。
//
// 键 = `getSeaDetail()` 返回的那个对象（按底图引用缓存），换图自动失效。
const _coastPaths = new WeakMap();

/**
 * `d[field]`（折线数组）→ `Path2D[]`（世界坐标）。
 * `closeAt`：逐条折线闭合（海岸线是闭合环；等深线是开口曲线）。
 */
function pathsForLines(d, field, closeAt, view) {
  const cacheKey = field + (closeAt ? ':c' : ':o');
  let byField = _coastPaths.get(d);
  if (byField && byField[cacheKey]) return byField[cacheKey];
  const lines = (d && d[field]) || [];
  // Node（单测）/ 老环境没有 Path2D：返回等长的 null，由 `strokePaths` 退回逐点描边。
  // 判据不许因此变红 —— 线宽/颜色/闭合口径都在 `strokePaths` 里，两条路画的是同一批折线。
  if (typeof Path2D === 'undefined') return lines.map(() => null);
  const paths = [];
  for (const ln of lines) {
    if (!ln || ln.length < 2) { paths.push(null); continue; }
    const path = new Path2D();
    path.moveTo(view.vx(ln[0]), view.vy(ln[0]));
    for (let i = 1; i < ln.length; i++) path.lineTo(view.vx(ln[i]), view.vy(ln[i]));
    if (closeAt) path.closePath();
    paths.push(path);
  }
  if (!byField) { byField = {}; _coastPaths.set(d, byField); }
  byField[cacheKey] = paths;
  return paths;
}

/** 逐条 stroke（缓存命中时没有逐点 JS；没有 Path2D 环境时退回旧路径） */
function strokePaths(c, paths, lines, closeAt, view) {
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    if (path) c.stroke(path);
    else if (lines[i]) view.strokeWorldPolyline(c, lines[i], closeAt);
  }
}

/** 地形档：等深线 + 海岸线（只在 `height` 档画；温度/降水/文化是专题图，加海深会被读成地形） */
export function drawSeaDetailLayer(c, view) {
  // 开图快路径（原型）：首帧不建海深/等深线（它们占开图 CPU 最大的一截）
  if (openFastSkipHeavy()) return;
  const d = view.getSeaDetail(true);   // 本层画等深线：要 isobaths
  if (!d || (!d.isobaths.length && !d.coasts.length)) return;
  const { minX, minY, maxX, maxY } = viewportBounds(view);

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.lineWidth = view.px(0.6);
  c.strokeStyle = 'rgba(48, 96, 128, 0.14)';
  for (const ln of d.isobaths) {
    if (!view.polylineInView(ln, minX, minY, maxX, maxY)) continue;
    view.strokeWorldPolyline(c, ln);
  }
  // 海岸线压在省界**下面**，只露一圈蓝边（省界会盖住中心 0.9px）——“蓝海岸 + 灰省界”的层叠
  // 2026-11-03（用户实测第 2 刀）：1.7px/0.45 在这张图上就是"地图糊成一团、线却无比清晰"里的那条线。
  // 地形档的陆地/海色差本身已经分了界，描边只该补一点点定义，不该抢戏 → 1.1px / 0.30。
  // 2026-12-10（P2）：省共边接出来的链已带闭合点，`coastsClosed === false` 时不要 closePath，
  // 否则地图边缘的开口链会被连成一条横穿海湾的弦。
  const coastClose = d.coastsClosed !== false;
  c.lineWidth = view.px(1.1);
  c.strokeStyle = 'rgba(44, 92, 122, 0.30)';
  for (const ln of d.coasts) {
    if (!view.polylineInView(ln, minX, minY, maxX, maxY)) continue;
    view.strokeWorldPolyline(c, ln, coastClose);
  }
  c.restore();
}

/**
 * 政治档：海侧浅海光带 + 海岸线。
 * 画在省份填色**之前** —— 陆地一侧会被省份盖住，只留下海侧的带和线。
 */
export function drawPoliticalCoastLayer(c, view) {
  // 开图快路径（原型）：首帧不建海深/海岸带，先让省色块出来；本模块安排一次全量重绘
  if (openFastSkipHeavy()) return;
  const d = view.getSeaDetail(false);  // 政治档只画浅海带 + 海岸线：不需要等深线（2026-12-16）
  if (!d || !d.coasts || !d.coasts.length) return;
  // 2026-12-10（P2）：省共边接出来的链已带闭合点 —— 不再 closePath（否则开口链会连成弦）
  const coastClose = d.coastsClosed !== false;
  const paths = pathsForLines(d, 'coasts', coastClose, view);
  if (!paths.length) return;

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // 浅海带（2026-12-07 按参考图实测重定口径）。
  // 🔴 2026-12-07 实测（`build/coast-1207/probe_coast.py`，只读取样）：
  //   · 参考图 `refs/src/20261202-01-eu4-西欧政治图.jpg`（2256 宽）的海岸剖面
  //     （不列颠南岸 x=300）：开阔海 `#587283`(76,102,123) → 近岸 **更亮** `#657b93`/`#668798`
  //     (102,135,152) → 陆地；近岸带比开阔海**亮约 +26/+33/+29**、宽约 10px（≈ 图宽 0.44%，
  //     折到我们 1080 宽的画布 ≈ 5px）。也就是说：EU4 的「浅滩」是**更亮的一圈**，不是更暗。
  //   · 我们的海岸剖面（同一脚本，整幅档截图 x=700 竖切 / y=600 横切）：从陆地到开阔海
  //     **一路都是 `#24455f`(36,69,95)，带宽 0** —— 旧口径 3px `rgba(26,54,76,0.34)` 只把海压暗 4 个
  //     色阶、再加一条几乎同色的 1.4px 线，屏幕上等于没有浅滩（用户说“海陆直接对撞像剪贴”就是这个）。
  // 新口径 = 照实测复现那一圈亮边：叠在海面上落到 (62,96,121)（+26/+27/+26，与参考图同量级），
  // 带宽 6px（居中在岸线上 → 海侧约 3px，与参考图 5px 同档，比原来的 1.5px 翻倍）。
  // 仍然是「不许发亮、不许成环」：alpha 0.30、颜色是灰青不是白，且没有 shadow。
  c.lineWidth = view.px(6);
  c.strokeStyle = 'rgba(122, 158, 182, 0.30)';
  strokePaths(c, paths, d.coasts, coastClose, view);
  // 2026-11-03 三级线宽：海岸 1.6 > 国界 1.2 > 省界 0.7 —— 海岸最重，因为它是"地形/海"的界，
  // 也是 EU4 里最粗的一级（原先 1.1 与省界 0.9 几乎一样粗，读不出层级）。
  // 2026-12-07：亮带负责“浅水”，这条细线只负责**定义海陆边**（参考图岸线上也有一条更深的细边），
  // 所以收细到 1.2px 并压深一点，避免和亮带一起糊成塑料边。
  c.lineWidth = view.px(1.2);
  c.strokeStyle = 'rgba(24, 52, 72, 0.55)';
  strokePaths(c, paths, d.coasts, coastClose, view);
  c.restore();
}

/**
 * 2026-12-20 首进分帧：`drawPoliticalCoastLayer` 的冷缓存大头是海岸共边用的
 * `renderEdgeIndexFor`（300 省实测 ~100ms，high-DPR 下更久）—— 按省分段建好再画。
 * 其余接链/合并只吃这份缓存，量级已小（见 `buildLandUnionCoastLines`）。
 */
export function* preparePoliticalCoastSteps(view) {
  if (!view || typeof view.rawTerrain !== 'function') return;
  const terrain = view.rawTerrain();
  if (!Array.isArray(terrain) || terrain.length < 2) return;
  yield* prepareRenderEdgeIndexSteps(terrain);
}
