// utils/mapFont.js — 剧本地图衬线字体的**懒加载**（2026-11-29）
//
// 字体文件是随包的 Noto Serif SC VF（24MB，OFL-1.1，见 assets/fonts/OFL.txt）。
// @font-face 只在 assets/fonts.css 里声明，不会在启动时下载；这里在剧本地图
// 真正挂载时才 await 一次，加载完再重绘一帧，避免首帧用回退字体（SimSun）定型。
//
// 实测（本机 SSD，Chromium/Edge）：24MB VF 的 FontFace.load() ≈ 9ms、首绘 ≈ 5ms，
// 不影响双击启动（splash/引导不调用本函数）。
let pending = null;

/** 确保地图衬线可用；重复调用共享同一个 Promise。失败时静默回退系统字体。 */
export function ensureMapFont() {
  if (pending) return pending;
  pending = (async () => {
    try {
      if (typeof document !== 'undefined' && document.fonts && document.fonts.load) {
        await document.fonts.load('700 16px "Noto Serif SC"');
      }
    } catch {
      /* 字体不可用：`MAP_SERIF_FAMILY` 还有 Source Han / STSong / SimSun 兜底 */
    }
  })();
  return pending;
}
