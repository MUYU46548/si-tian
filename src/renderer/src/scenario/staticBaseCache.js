// scenario/staticBaseCache.js — 静态底图层缓存（2026-12-23，问卷 sitian-perf-staticbase S1=A）
//
// 静态层 = 不进底图编辑就不变的层。按问卷 A 把底图（背景 / 栅格 / 海岸 / 等深线 / 群系，层序 10–40）
// 从“含剧本的基帧”里拆出来单独缓存：换剧本 / 纪元 / 时间轴不再重画底图；缩放停稳仍按新倍率重画
// （这一条不在本模块改）。
//
// 为什么只缓存底图（S0），不把省界 / 河流 / 城镇点也存成位图：
//   实测（`build/round-1223-staticbase/probe_canvas_alpha.py`）：把抗锯齿描边画进透明中间 canvas 再
//   drawImage 回来，8-bit 预乘 alpha 会带来每像素 1–16 色阶漂移；真实项目换剧本后 28,634 px 不一致
//   （`base-B.png` vs `new-B.png`），与问卷“像素 0 差”冲突。不透明位图（本 S0：背景铺满整幅、alpha=255）
//   经 drawImage 复制实测 0 px 差，所以只缓存它；省界 / 河流 / 城镇点改由已缓存的几何（Path2D / 共边索引）
//   直接重放到基帧画布上（像素 0 差）。
//
// 键 = `strokeStaticKeyOf`（不含 scenario / eraIndex / date / diffMode / colorMode / selectedPolity）
// + 相机 / DPR / 画布尺寸；相机或尺寸变了不硬贴（缩放停稳要按新倍率清晰重画）。
import { sameStrokeBaseKey, strokeStaticKeyOf } from './strokeBaseFrame.js';

/**
 * @param {object} o
 *   getCanvas/getDpr/getCam/getCtx/setCtx/isBuilding/setBuilding/renderSteps/getStaticKey
 */
export function createStaticBaseCache(o) {
  let canvas = null;      // S0：底图 10–40 层（不透明）
  let ctx = null;
  let segKey = null;
  let segMeta = null;     // { x, y, s, dpr, w, h }

  function sizeOf() {
    const cv = o.getCanvas();
    return cv ? { w: cv.width | 0, h: cv.height | 0 } : null;
  }

  function ensureCanvas(w, h) {
    if (canvas && canvas.width === w && canvas.height === h) return;
    canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    ctx = canvas.getContext('2d');
    segKey = null; segMeta = null;
  }

  function camNow() {
    const c = o.getCam();
    return { x: c.x, y: c.y, s: c.s };
  }

  function clearCanvas() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  /** 当前静态键 / 相机 / DPR / 尺寸是否命中已建好的 S0 */
  function valid() {
    if (!canvas || !segKey) return false;
    const cv = o.getCanvas();
    if (!cv) return false;
    const cam = camNow();
    const dpr = o.getDpr();
    return sameStrokeBaseKey(segKey, o.getStaticKey())
      && segMeta && segMeta.dpr === dpr
      && segMeta.w === cv.width && segMeta.h === cv.height
      && segMeta.x === cam.x && segMeta.y === cam.y && segMeta.s === cam.s;
  }

  /** 按当前相机重建 S0（驱动组件的 renderFrameSteps，层序/绘制实现单一来源） */
  function build() {
    const sz = sizeOf();
    if (!sz || !sz.w || !sz.h || typeof document === 'undefined') return false;
    ensureCanvas(sz.w, sz.h);
    clearCanvas();
    const cam = camNow();
    const dpr = o.getDpr();
    const prevCtx = o.getCtx();
    const prevBuilding = o.isBuilding();
    o.setBuilding(true);
    o.setCtx(ctx);
    const gen = o.renderSteps(true, null);
    try {
      let r = gen.next();
      while (!r.done) {
        // 底图 10–40 画完、省填色（剧本相关）之前停：后面不再属于 S0
        if (r.value === 'before:provinces.fill') break;
        r = gen.next();
      }
    } finally {
      // 生成器开头在 S0 上 save 过一次（外层 camera save），这里 pop 掉并回到单位变换
      try { ctx.restore(); } catch (_) { /* 空栈就是 no-op */ }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      o.setCtx(prevCtx);
      o.setBuilding(prevBuilding);
    }
    segKey = o.getStaticKey().slice();
    segMeta = { x: cam.x, y: cam.y, s: cam.s, dpr, w: sz.w, h: sz.h };
    if (o.stats) o.stats.staticBuilds = (o.stats.staticBuilds || 0) + 1;
    return true;
  }

  /** 把 S0 贴到目标 ctx（当前相机/尺寸与 S0 一致时由 valid() 保证；S0 不透明，复制 0 像素差） */
  function blit(target) {
    if (!canvas) return false;
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.drawImage(canvas, 0, 0);
    target.restore();
    return true;
  }

  function dispose() {
    canvas = null; ctx = null; segKey = null; segMeta = null;
  }

  return { valid, build, blit, dispose, staticKeyOf: strokeStaticKeyOf };
}
