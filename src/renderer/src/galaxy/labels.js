// galaxy/labels.js —— 星域视图标签层（**吸收自 SP-1025 `src/render/labels.ts`，MIT，自研**）
//
// 2026-12-26 按群星 `星域视图2/4` 调密度；2026-12-31 按签字 q28-A 三档 LOD 重排：
//   ① **LOD 三档**：全图（<0.5）只留首府 + 枢纽（“全图也要看到星系名”）；中档（0.5~1.0）
//      首府 + 枢纽 + 度数高的星（名字避让更松）；近景（≥1.0）全量 + 贪心避让（top 90）；
//   ② **无底框**：字 + 深色描边（深色底）或亮描边（浅色底），星点不被遮；
//   ③ **贪心避让（右→左两面试探）**：右侧被占就试左侧，仍撞则丢弃 —— 丢弃是画法，不是丢数据；
//   ④ 星名灰度：已殖民/首府 = 白字，未殖民 = 灰字小一号（`星域视图2~4`）。
//
// 画布与导出共用本模块（导出传 `exportMode` + `uiScale`）。

/** 缩放 → 标签档位（2026-12-31：全图也出首府/枢纽名；中景更松；近景全量） */
export function labelLodFor(scale) {
  if (scale < 0.5) return { band: 'far', fontPx: 12 };
  if (scale < 1.0) return { band: 'major', fontPx: 12 };
  // 2026-12-30 V4：近景字号收一档（12 → 11）；候选数量在 collectStarLabels 里封顶
  return { band: 'all', fontPx: 11 };
}

/**
 * 2026-12-30 V4：近景（band 'all'）候选标签上限 —— 千星图原来 1000 颗全进候选，
 * 避让后仍留 ~395 条 12px 白字（文字墙）。按优先级取 top-N（60~120 区间取 90）。
 */
export const MAX_STAR_LABELS = 90;

/**
 * 2026-12-31：中景候选上限 —— 300 星预设 C 的度 >=5 有 153 颗（153 个候选糊满屏）；
 * 按优先级取 top-48（≈ 1080×699 画布上 12px 名字不互相压的密度），再交给避让。
 */
export const MAX_MAJOR_LABELS = 48;

// G4 千星帧预算（2026-12-30）：`localeCompare(x, 'zh')` 每次调用都新建 Collator —— 1000 条标签排序
// 实测 3ms 级（cull 的大头其实在这）。换模块级一个 Intl.Collator：同一份中文排序语义，快 ~10×。
const _zhCollator = (typeof Intl !== 'undefined' && Intl.Collator) ? new Intl.Collator('zh') : null;
function zhCompare(a, b) {
  return _zhCollator ? _zhCollator.compare(a, b) : String(a).localeCompare(String(b), 'zh');
}

/**
 * 收集候选标签（按优先级排序）。
 * @param {Array} stars [{ id, x, y, name, degree, matched, current, developed, capital }]
 * @param {{scale:number, toScreen?:Function}} opts
 */
export function collectStarLabels(stars, opts = {}) {
  const { band } = labelLodFor(opts.scale || 1);
  if (!band) return [];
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
      .sort((a, b) => (b.degree || 0) - (a.degree || 0)
        || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
      .slice(0, H)
      .forEach(s => hubSet.add(s.id));
  }
  const out = [];
  for (const s of list) {
    const text = s.displayName || s.name;
    if (!text) continue;
    const degree = s.degree || 0;
    const capital = !!s.capital;
    // 全图档：首府 + 枢纽（+ 搜索命中）—— 稀疏但“两级名字”一眼可见；
    // 中景档：再放开度数 ≥ 5 的高连通星（“名字避让更松”）；近景档：全量。
    const major = !!s.matched || capital || hubSet.has(s.id);
    if (band === 'far' && !major) continue;
    if (band === 'major' && !major && degree < 5) continue;
    out.push({
      id: s.id, text, x: s.x, y: s.y, degree, major, capital,
      matched: !!s.matched, current: !!s.current,
      // 星名灰度分级（群星）：已殖民 → 白字；未殖民 → 灰字小一号
      developed: !!s.developed,
      priority: (s.matched ? 100 : 0) + (capital ? 30 : 0) + (s.developed ? 20 : 0) + (major ? 10 : 0) + degree,
    });
  }
  out.sort((a, b) => b.priority - a.priority || zhCompare(a.text, b.text));
  if (band === 'all' && out.length > MAX_STAR_LABELS) out.length = MAX_STAR_LABELS;
  if (band === 'major' && out.length > MAX_MAJOR_LABELS) out.length = MAX_MAJOR_LABELS;
  return out;
}

// G4（2026-12-30）千星帧预算：同一字体下 measureText 是纯函数 —— 1000 星每帧量 1000 次没必要。
// key = 字号 + 文本；超上限整表清空（防无限涨）。
const _measureCache = new Map();
function measureWidth(ctx, text, fontPx) {
  const k = fontPx + '|' + text;
  let w = _measureCache.get(k);
  if (w === undefined) {
    if (_measureCache.size > 4000) _measureCache.clear();
    w = ctx.measureText(text).width;
    _measureCache.set(k, w);
  }
  return w;
}

/**
 * 贪心避让（屏幕空间矩形相交测试，换算到世界坐标比较）。被挡住的直接丢弃。
 * 每个标签先试星点右侧，撞了再试左侧（`side: 'left'`）；仍撞才丢。
 * @param {Array} labels collectStarLabels 的结果
 * @param {CanvasRenderingContext2D} ctx 用于 measureText（字体由本函数设置）
 * @param {{scale:number, fontPx:number, avoid?:Array<{x1:number,y1:number,x2:number,y2:number}>}} opts
 *   avoid：预占位矩形（世界坐标）—— 例如势力名的包围盒；星名不得压在上面。
 */
export function cullStarLabels(labels, ctx, opts = {}) {
  const fontPx = opts.fontPx || 12;
  // 避让必须在**世界坐标**里做（标签的 x/y 是世界坐标，measureText 给的是屏幕像素）
  const scale = opts.scale || 1;
  const unit = 1 / Math.max(0.0001, scale);
  ctx.save();
  ctx.font = `${fontPx}px "Segoe UI", system-ui, "Microsoft YaHei", sans-serif`;
  const kept = [];
  const h = (fontPx + 3) * unit;
  const gap = 6 * unit;
  // G4 千星帧预算（2026-12-30）：碰撞检测从 `rects.some`（O(标签数 × 已留数)，1000 星留 395 条时
  // 实测 cull 3.0ms）换成**网格桶**（桶边长 = 标签高）。语义不变：右侧撞了试左侧，仍撞才丢。
  const cell = Math.max(h, 1);
  const grid = new Map();
  const clash = (box) => {
    const x0 = Math.floor(box.x1 / cell), x1 = Math.floor(box.x2 / cell);
    const y0 = Math.floor(box.y1 / cell), y1 = Math.floor(box.y2 / cell);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const bucket = grid.get(gx + ':' + gy);
        if (!bucket) continue;
        for (const r of bucket) {
          if (box.x1 < r.x2 && box.x2 > r.x1 && box.y1 < r.y2 && box.y2 > r.y1) return true;
        }
      }
    }
    return false;
  };
  const put = (box) => {
    const x0 = Math.floor(box.x1 / cell), x1 = Math.floor(box.x2 / cell);
    const y0 = Math.floor(box.y1 / cell), y1 = Math.floor(box.y2 / cell);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const k = gx + ':' + gy;
        let bucket = grid.get(k);
        if (!bucket) grid.set(k, bucket = []);
        bucket.push(box);
      }
    }
  };
  // 2026-12-31：先把“主角标签”（势力名）的包围盒塞进网格 —— 星名遇它就换边或丢弃。
  const avoid = Array.isArray(opts.avoid) ? opts.avoid : [];
  for (const b of avoid) {
    if (!b || !Number.isFinite(b.x1) || !Number.isFinite(b.y1) || !Number.isFinite(b.x2) || !Number.isFinite(b.y2)) continue;
    put({ x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 });
  }
  for (const l of labels) {
    const w = measureWidth(ctx, l.text, fontPx) * unit;
    const bw = w + 2 * unit;
    const y1 = l.y - h / 2;
    const right = { x1: l.x + gap, y1, x2: l.x + gap + bw, y2: y1 + h };
    let box = clash(right) ? null : right;
    let side = 'right';
    if (!box) {
      const left = { x1: l.x - gap - bw, y1, x2: l.x - gap, y2: y1 + h };
      if (!clash(left)) { box = left; side = 'left'; }
    }
    if (!box) continue;
    put(box);
    kept.push({ ...l, side });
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
        : (isDark ? 'rgba(112,124,142,0.72)' : 'rgba(96,106,118,0.8)'));
    ctx.fillText(rawName, x, l.y);
  }
  ctx.restore();
  return labels.length;
}
