// utils/renderDpr.js — 剧本画布的**渲染倍率**（2026-12-07 从 wip/grid-pipeline-20261128 回收）
//
// 为什么不是直接用 `window.devicePixelRatio`：
//   1× 屏上画布就是 1080×526 个设备像素，0.9px 的省界、11px 的小地名**没有采样余量** ——
//   真机截图里就是一圈硬锯齿 + 子像素彩边。这里让画布按 **≥1.5×** 渲染，再由浏览器缩回 CSS 尺寸：
//   矢量边、文字、细线都多一层采样。
//
// 上限 2.5：3K/4K 屏（dpr≥3）不再无限翻倍，避免无谓的像素量。
// A/B 与像素基线可显式覆盖：`window.__SITIAN_CANVAS_DPR__ = 1`（逐像素复现时用）。
// ⚠️ 代价是画布像素量 ×(dpr²)：1.5× → 2.25 倍填充/描边开销。开图与热帧的账要一起量（见卡
//    `开图提速：高度图标 raw` 同族的性能卡）。
export function renderDpr() {
  if (typeof window === 'undefined') return 1;
  const native = Number(window.devicePixelRatio) || 1;
  const forced = Number(window.__SITIAN_CANVAS_DPR__) || 0;
  const quality = forced > 0 ? forced : 1;
  return Math.min(2.5, Math.max(native, quality));
}
