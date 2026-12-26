// galaxy/labels.js —— 星域视图标签层（**吸收自 SP-1025 `src/render/labels.ts`，MIT，自研**）
//
// 2026-12-26 按群星 `星域视图2/4` 调密度：
//   ① **LOD 门控**：<0.5 不画名字；0.5~1.0 只留枢纽/首府/已殖民；≥1.0 全量 + 贪心避让；
//   ② **无底框**：字 + 深色描边（深色底）或亮描边（浅色底），星点不被遮；
//   ③ **贪心避让（右→左两面试探）**：右侧被占就试左侧，仍撞则丢弃 —— 丢弃是画法，不是丢数据；
//   ④ 星名灰度：已殖民/首府 = 白字，未殖民 = 灰字小一号（`星域视图2~4`）。
//
// 画布与导出共用本模块（导出传 `exportMode` + `uiScale`）。

/** 缩放 → 标签档位（2026-12-26：中景 0.5 起就出枢纽/首府名，对齐群星中景有星名；近景 1.0 全量） */
export function labelLodFor(scale) {
  if (scale < 0.5) return { band: 'none', fontPx: 12 };
  if (scale < 1.0) return { band: 'major', fontPx: 12 };
  return { band: 'all', fontPx: 12 };
}

/**
 * 收集候选标签（按优先级排序）。
 * @param {Array} stars [{ id, x, y, name, degree, matched, current, developed, capital }]
 * @param {{scale:number, toScreen?:Function}} opts
 */
export function collectStarLabels(stars, opts = {}) {
  const { band } = labelLodFor(opts.scale || 1);
  if (band === 'none') return [];
  const list = stars || [];
  // 中景“枢纽”= 首府/匹配项 + 度数最高的少量星（全局最多 10 颗 ≈ 6%）。
  // 不写死度数门槛：120 星示例里 degree>=4 有 27 颗（中景糊满名字），>=5 又只剩 1 颗；
  // 按数量取 top-H 在稀疏/密集世界都稳定（群星 `星域视图2` 中景只有十来条星名）。
  const degs = list.map(s => s.degree || 0);
  const hasDeg = degs.some(d => d >= 2);
  const H = Math.max(4, Math.min(10, Math.round(list.length * 0.06)));
  const hubSet = new Set();
  if (hasDeg) {
    list.filter(s => (s.degree || 0) >= 2)
      .slice()
      .sort((a, b) => (b.degree || 0) - (a.degree || 0) || String(a.id).localeCompare(String(b.id)))
      .slice(0, H)
      .forEach(s => hubSet.add(s.id));
  }
  const out = [];
  for (const s of list) {
    const text = s.displayName || s.name;
    if (!text) continue;
    const degree = s.degree || 0;
    const capital = !!s.capital;
    const major = !!s.matched || capital || hubSet.has(s.id) || degree >= 5;
    if (band === 'major' && !major) continue;
    out.push({
      id: s.id, text, x: s.x, y: s.y, degree, major, capital,
      matched: !!s.matched, current: !!s.current,
      // 星名灰度分级（群星）：已殖民 → 白字；未殖民 → 灰字小一号
      developed: !!s.developed,
      priority: (s.matched ? 100 : 0) + (capital ? 30 : 0) + (s.developed ? 20 : 0) + (major ? 10 : 0) + degree,
    });
  }
  out.sort((a, b) => b.priority - a.priority || String(a.text).localeCompare(String(b.text), 'zh'));
  return out;
}

/**
 * 贪心避让（屏幕空间矩形相交测试，换算到世界坐标比较）。被挡住的直接丢弃。
 * 每个标签先试星点右侧，撞了再试左侧（`side: 'left'`）；仍撞才丢。
 * @param {Array} labels collectStarLabels 的结果
 * @param {CanvasRenderingContext2D} ctx 用于 measureText（字体由本函数设置）
 * @param {{scale:number, fontPx:number}} opts
 */
export function cullStarLabels(labels, ctx, opts = {}) {
  const fontPx = opts.fontPx || 12;
  // 避让必须在**世界坐标**里做（标签的 x/y 是世界坐标，measureText 给的是屏幕像素）
  const scale = opts.scale || 1;
  const unit = 1 / Math.max(0.0001, scale);
  ctx.save();
  ctx.font = `${fontPx}px "Segoe UI", system-ui, "Microsoft YaHei", sans-serif`;
  const rects = [];
  const kept = [];
  for (const l of labels) {
    const w = ctx.measureText(l.text).width * unit;
    const h = (fontPx + 3) * unit;
    const gap = 6 * unit;
    const candidates = [
      { side: 'right', x1: l.x + gap, y1: l.y - h / 2 },
      { side: 'left', x1: l.x - gap - w - 2 * unit, y1: l.y - h / 2 },
    ];
    let chosen = null;
    for (const c of candidates) {
      const box = { x1: c.x1, y1: c.y1, x2: c.x1 + w + 2 * unit, y2: c.y1 + h };
      const clash = rects.some(r => box.x1 < r.x2 && box.x2 > r.x1 && box.y1 < r.y2 && box.y2 > r.y1);
      if (!clash) { chosen = { box, side: c.side }; break; }
    }
    if (!chosen) continue;
    rects.push(chosen.box);
    kept.push({ ...l, side: chosen.side });
  }
  ctx.restore();
  return kept;
}

/**
 * 画标签（无底框，字 + 描边）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array} labels
 * @param {{scale:number, fontPx:number, isDark?:boolean, exportMode?:boolean, uiScale?:number}} opts
 * @returns {number} 画了几条
 */
export function paintStarLabels(ctx, labels, opts = {}) {
  const scale = opts.scale || 1;
  const fontPx = opts.fontPx || 12;
  const isDark = opts.isDark !== false;
  const gap = 6 / scale;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const l of labels) {
    const rawName = l.text;
    const side = l.side === 'left' ? 'left' : 'right';
    const x = side === 'left' ? l.x - gap : l.x + gap;
    // 星名灰度分级（群星）：已殖民 → 白字；未殖民 → 灰色**小一号**（`星系视图2~4`）
    const lit = l.matched || l.developed || l.capital;
    const px = lit ? fontPx : Math.max(10, fontPx - 1);
    ctx.textAlign = side === 'left' ? 'right' : 'left';
    ctx.font = `${lit && l.capital ? '600 ' : ''}${px / scale}px "Segoe UI", system-ui, "Microsoft YaHei", sans-serif`;
    // 描边（深色底 → 深描边 + 亮字；浅色底反过来）
    ctx.strokeStyle = isDark ? 'rgba(4,7,14,0.88)' : 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3 / scale;
    ctx.strokeText(rawName, x, l.y);
    ctx.fillStyle = l.matched
      ? (l.current ? '#ffd766' : '#ffb648')
      : (lit
        ? (isDark ? 'rgba(255,255,255,0.96)' : 'rgba(28,32,38,0.92)')
        : (isDark ? 'rgba(146,158,176,0.78)' : 'rgba(96,106,118,0.8)'));
    ctx.fillText(rawName, x, l.y);
  }
  ctx.restore();
  return labels.length;
}
