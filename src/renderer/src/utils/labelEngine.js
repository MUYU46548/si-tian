// utils/labelEngine.js — 标签排布引擎（2026-12-10，用户：“帮我做”）
//
// 背景：省名/国名/海名/城市名各自在 `labels.js` 里写一套“字号、落点、碰撞、丢弃”的启发式，
// 每修一条就加一个特例（错位 / 无名 / 字太大反复出现）。这里把“排布”抽成唯一实现：
//
//   spec（文字 / 优先级 / 候选落点 / 字号范围 / 样式）
//     → layout：优先级排序 → 字号从大到小试 → 候选落点逐个试 → 碰撞/视口检查 → 放得下才落
//     → 调用方只负责 draw
//
// 这是 **fit-before-drop** 的唯一实现：放不下先缩字号、再换落点，最后才丢；
// 不再让调用方各写一套“先丢再说”。
//
// 纯函数、不碰 canvas / DOM：measure 与 collide 由调用方注入，Node 可测。

/** 两个屏幕矩形是否相交（含 pad 的容差）。 */
export function rectsOverlap(a, b, pad = 0) {
  return !(a.x1 + pad <= b.x0 || b.x1 + pad <= a.x0 || a.y1 + pad <= b.y0 || b.y1 + pad <= a.y0);
}

/**
 * @typedef {object} LabelSpec
 * @property {string} id
 * @property {string} text
 * @property {number} [priority]     越大越先排（大国/大省在前）
 * @property {Array<{x:number,y:number}>} [anchors] 候选落点（内切点 / 质心 / 最大块内切点）
 * @property {number} [x]
 * @property {number} [y]
 * @property {[number, number]} [fontRange] [最小, 最大] 字号
 * @property {object} [style]
 */

/**
 * 排布一组标签。返回 { ...spec, x, y, fontSize, rect } 的数组（按优先级降序）。
 *
 * @param {LabelSpec[]} specs
 * @param {{
 *   measure: (text:string, fontSize:number, style?:object) => {w:number,h:number}|null,
 *   collide?: (rect:object) => boolean,
 *   viewport?: {x0:number,y0:number,x1:number,y1:number},
 *   pad?: number,
 *   maxSteps?: number,
 * }} opts
 */
export function layoutLabelSpecs(specs, opts = {}) {
  const measure = opts.measure;
  if (typeof measure !== 'function') return [];
  const collide = typeof opts.collide === 'function' ? opts.collide : null;
  const viewport = opts.viewport || null;
  const pad = Number.isFinite(opts.pad) ? Number(opts.pad) : 2;
  const placed = [];
  const placedRects = [];
  const order = [...(specs || [])].sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
  for (const s of order) {
    const text = String(s.text || '');
    if (!text) continue;
    const fr = Array.isArray(s.fontRange) ? s.fontRange : [12, 30];
    const fmin = Math.max(1, Number(fr[0]) || 12);
    const fmax = Math.max(fmin, Number(fr[1]) || 30);
    const steps = Math.max(1, Number(opts.maxSteps) || 8);
    const step = Math.max(1, Math.round((fmax - fmin) / steps));
    const anchors = (Array.isArray(s.anchors) && s.anchors.length)
      ? s.anchors
      : [{ x: Number(s.x) || 0, y: Number(s.y) || 0 }];
    let hit = null;
    for (let fs = fmax; fs >= fmin; fs -= step) {
      const size = measure(text, fs, s.style);
      if (!size || !(size.w > 0) || !(size.h > 0)) continue;
      for (const a of anchors) {
        const ax = Number(a && a.x);
        const ay = Number(a && a.y);
        if (!Number.isFinite(ax) || !Number.isFinite(ay)) continue;
        const rect = {
          x0: ax - size.w / 2, y0: ay - size.h / 2,
          x1: ax + size.w / 2, y1: ay + size.h / 2,
        };
        if (viewport && (rect.x0 < viewport.x0 || rect.x1 > viewport.x1
          || rect.y0 < viewport.y0 || rect.y1 > viewport.y1)) continue;
        if (collide && collide(rect)) continue;
        if (placedRects.some((r) => rectsOverlap(rect, r, pad))) continue;
        hit = { ...s, x: ax, y: ay, fontSize: fs, rect };
        break;
      }
      if (hit) break;
    }
    if (hit) {
      placed.push(hit);
      placedRects.push(hit.rect);
    }
  }
  return placed;
}
