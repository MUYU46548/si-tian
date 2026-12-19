// scenario/layers/background.js — 剧本视图“底图”层（N1 刀 1，2026-10-30）
//
// 从 `ScenarioMap.vue` 搬出来的第一批：**画布底色 + 网格** 与 **生物群系图例**。
// 依赖一律从 `view` 取（不 import Vue、不碰组件状态）—— 这是 N1 的全部意义：
// 每层的输入写得出来，才能在"层之上再叠一层质感"时不返工。
//
// `view` 里本层用到的字段（由 `ScenarioMap.makeLayerView()` 提供）：
//   w, h               画布 CSS 尺寸（未乘 DPR）
//   px(v)              屏幕像素 → 世界单位的换算
//   screenToWorld(x,y) 屏幕 → 世界
//   baseMap            当前底图（含 heightmap.biomes）
//   GRID_STEP          网格步长（世界单位）
//   showRelief         是否画地形浮雕底（政治档 + 底图有高度图时才为真）
//   reliefRaster()     高度图浮雕栅格 `{canvas,minX,minY,w,h}`（与导出共用同一份缓存）
//   reliefPatch(c,v)   视口块（可选）：整幅底图只铺底，清晰度由这块补。层的纪律是
//                      **依赖一律从 view 取**，所以这里不 import 渲染模块，只调这个回调。

import { openFastSkipHeavy } from '../openFast.js';
import { landUnionFor } from '../landUnion.js';
import { mapWorldRect, OUTSIDE_MAP_CSS, FRAME_STROKE, POLE_STROKE } from '../worldFrame.js';

/**
 * 海面平涂色（2026-12-02）：与 `scenarioPalette.EXPORT_OCEAN` / `heightmapRaster` 的平海色
 * **同一份取值**（#24455f）。三处必须一致，否则又会露出“框”或“两套海”。
 */
export const SEA_FLAT_CSS = '#24455f';

/** 底色 + 地形浮雕底 + 世界坐标网格（空底图时也画，用户据此判断"这块地是没有数据还是没加载"） */
export function drawBackgroundLayer(c, view) {
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  // 2026-12-02（观感：EU4 式成图）：底色 = 海面**同一个平涂色**。
  // 旧底色是 #1a2a3a（深navy），而浮雕/底图栅格只铺到高度图包围盒里、海色是另一套
  // （oceanDepthColor 的深端）→ 画布上出现一个**矩形地形框**，框外一圈更深的蓝。
  // 用户的原话是“一张图套好几种渲染”。现在海面统一成一个色，框自然消失。
  c.fillStyle = SEA_FLAT_CSS;
  c.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

  // 陆地并集：网格与浮雕都裁到它里面（2026-12-05，见 `scenario/landUnion.js`）
  const land = landUnionFor(view);

  // ── 地形浮雕底（2026-11-03，EU4 构图比例）────────────────────────────────
  // 用户对照 EU4 的原话：一屏约 65% 地形纹理 + 25% 政治水洗；我们原先 90% 是平涂色块，
  // 所以"参数怎么调都不像"。这里把高度图的山体阴影 + 地形色铺在**政治色之下**，
  // 省份填色由 `provinces.js` 按 view.politicalWash（~0.50）水洗上去。
  // 只在政治档画：height/temp/prec 等栅格档自己就是地形图，再叠一层会糊。
  drawRelief(c, view, land);

  // ── 世界坐标网格（2026-12-05：只画在陆地上，海面保持干净）────────────────
  // 屏上步长太小（<10px）就不画：缩到 0.1× 的大图上那是一层雾。
  const stepPx = view.GRID_STEP * (Number(view.cameraScale) || 1);
  if (stepPx >= 10) {
    c.save();
    if (land) c.clip(land);
    c.strokeStyle = 'rgba(255,255,255,0.03)';
    c.lineWidth = view.px(1);
    const step = view.GRID_STEP;
    const startX = Math.floor(tl.x / step) * step;
    const startY = Math.floor(tl.y / step) * step;
    const endX = br.x + step;
    const endY = br.y + step;
    for (let x = startX; x <= endX; x += step) {
      c.beginPath();
      c.moveTo(x, startY);
      c.lineTo(x, endY);
      c.stroke();
    }
    for (let y = startY; y <= endY; y += step) {
      c.beginPath();
      c.moveTo(startX, y);
      c.lineTo(endX, y);
      c.stroke();
    }
    c.restore();
  }
  drawMapFrame(c, view);
}

/**
 * 正式地图图框 + 南北极线（2026-12-19，问卷 M1=A / P1=A）。
 * 图幅矩形与相机 clamp 的唯一来源是 `worldFrame.js#mapWorldRect`；这里只管画：
 *   · 图幅外（画布上不属于这张地图的地方）铺深一档桌面色，框才看得见；
 *   · 四边正式图框；
 *   · 只有**全球图**（heightmap.mapScope === 1）才把上下边画成南北极线（亮一档）+ “北极 / 南极”小字；
 *     局部地图（mapScope=0）与未知范围的旧图只有图框 —— 局部图的上边不是北极。
 * 没有底图/没有几何时什么都不画（空态由其它层负责）。
 */
function drawMapFrame(c, view) {
  const rect = mapWorldRect(view.baseMap);
  if (!rect || !(rect.maxX > rect.minX) || !(rect.maxY > rect.minY)) return;
  const px = (v) => (typeof view.px === 'function' ? view.px(v) : v);
  const tl = view.screenToWorld(0, 0);
  const br = view.screenToWorld(view.w, view.h);
  c.save();
  c.fillStyle = OUTSIDE_MAP_CSS;
  if (tl.y < rect.minY) c.fillRect(tl.x, tl.y, br.x - tl.x, rect.minY - tl.y);
  if (br.y > rect.maxY) c.fillRect(tl.x, rect.maxY, br.x - tl.x, br.y - rect.maxY);
  if (tl.x < rect.minX) c.fillRect(tl.x, tl.y, rect.minX - tl.x, br.y - tl.y);
  if (br.x > rect.maxX) c.fillRect(rect.maxX, tl.y, br.x - rect.maxX, br.y - tl.y);
  c.strokeStyle = FRAME_STROKE;
  c.lineWidth = px(1.4);
  c.lineJoin = 'miter';
  c.strokeRect(rect.minX, rect.minY, rect.maxX - rect.minX, rect.maxY - rect.minY);
  const hm = view.baseMap && view.baseMap.heightmap;
  const isGlobal = !!hm && Number(hm.mapScope) === 1;
  if (!isGlobal) { c.restore(); return; }
  c.strokeStyle = POLE_STROKE;
  c.lineWidth = px(2);
  c.beginPath();
  c.moveTo(rect.minX, rect.minY);
  c.lineTo(rect.maxX, rect.minY);
  c.moveTo(rect.minX, rect.maxY);
  c.lineTo(rect.maxX, rect.maxY);
  c.stroke();
  const cx = (rect.minX + rect.maxX) / 2;
  c.fillStyle = POLE_STROKE;
  c.textAlign = 'center';
  c.font = `${px(11)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  c.textBaseline = 'bottom';
  c.fillText('北极', cx, rect.minY - px(5));
  c.textBaseline = 'top';
  c.fillText('南极', cx, rect.maxY + px(5));
  c.restore();
}

/** 浮雕底（一张预渲染栅格，drawImage 直接贴；不逐格重绘，见 heightmapRaster 的缓存口径） */
export function drawRelief(c, view, landClip = null) {
  if (!view.showRelief || typeof view.reliefRaster !== 'function') return;
  // 开图快路径（原型）：首帧不烘浮雕，先让省色块/边界出来；本模块会安排一次全量重绘
  if (openFastSkipHeavy()) return;
  let r = null;
  try { r = view.reliefRaster(); } catch (_) { r = null; }
  if (!r || !r.canvas) return;
  c.save();
  // 2026-12-05：裁到省份并集 —— 浮雕的 landFeatures 边缘比省填色宽出一圈，
  // 不裁就是海岸那圈土黄"沙滩"（用户截图里南岸最明显）。
  if (landClip) c.clip(landClip);
  c.globalAlpha = view.reliefAlpha == null ? 1 : view.reliefAlpha;
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(r.canvas, r.minX, r.minY, r.w, r.h);
  if (typeof view.reliefPatch === 'function') view.reliefPatch(c, view);
  c.restore();
}

/** 生物群系图例（只有底图带 biomes 时才画；最多列 10 条） */
export function drawBiomeLegendLayer(c, view) {
  const biomes = view.baseMap && view.baseMap.heightmap && view.baseMap.heightmap.biomes;
  if (!biomes || !biomes.length) return;

  const legendX = view.screenToWorld(view.w - 150, view.h - 300).x;
  const legendY = view.screenToWorld(view.w - 150, view.h - 300).y;
  c.font = `${11}px "PingFang SC", sans-serif`;
  c.fillStyle = 'rgba(0,0,0,0.7)';
  c.fillRect(legendX - 5, legendY - 15, 140, biomes.length * 18 + 20);
  c.fillStyle = '#fff';
  c.fillText('生物群系', legendX, legendY);
  biomes.forEach((b, i) => {
    if (i < 10) {
      c.fillStyle = b.color || '#888';
      c.fillRect(legendX, legendY + 5 + i * 18, 12, 12);
      c.fillStyle = '#ccc';
      c.fillText(b.name || `Biome ${i}`, legendX + 16, legendY + 15 + i * 18);
    }
  });
}
