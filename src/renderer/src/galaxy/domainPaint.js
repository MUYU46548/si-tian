// galaxy/domainPaint.js —— 星域领土的**唯一画法**（画布 / 导出 PNG 共用）
//
// 2026-11-02：边界从凸包换成所有权场软轮廓后，画布与导出**必须继续同源**
// （`test_117` 的源码闸门 + 像素判据守的就是“导出的图和屏幕上的不是一回事”）。
//
// 2026-12-26 按群星 `星域视图1/2/4` 重做观感：
//   · 形状：由 `galaxy/territory.js` 铺满银河盘、相邻共享边界、中心留亮核空洞（不再是独立气泡）；
//   · 填充：远景 = 饱和归属色的暗半透明块（不是发光的雾）；中/近景 = 近黑底（颜色只留给边界）；
//   · 边界：**远景细亮线**（1.6px + 4.5px 柔光）→ 中景厚软带（11/4.2px）→ 近景再收细（5/1.8px）；
//     （旧口径把远景也画成 11px 厚软带，远景四块领土像四个带光晕的气泡）
//   · 星域名：白色小字（14px、非斜体、字距 0.22em、深描边）+ 上方一枚白色几何徽标（帝国徽记）；
//     近景（lod ≥ 0.82）隐藏星域名/徽标，把画面让给恒星与图标；
//   · 所有线宽/字号一律“屏幕像素 ÷ scale”（导出态用 uiScale），缩放不变粗。
//
// 字距排字自己实现（逐字画、整体居中）：`ctx.letterSpacing` 在画布/导出两侧度量口径不一。

/** 任意 CSS 颜色 → rgb（`getFactionColor` 对表外势力返回 `hsl(...)`，不能只认 6 位 hex） */
export function toRgb(color) {
  const c = String(color || '#888888').trim();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map(ch => ch + ch).join('');
    if (hex.length === 8) hex = hex.slice(0, 6);
    const n = parseInt(hex, 16);
    if (!Number.isFinite(n)) return { r: 136, g: 136, b: 136 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  const rgb = c.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const parts = rgb[1].split(/[,/\s]+/).filter(Boolean).map(Number);
    return { r: parts[0] || 0, g: parts[1] || 0, b: parts[2] || 0 };
  }
  const hsl = c.match(/^hsla?\(([^)]+)\)$/i);
  if (hsl) {
    const parts = hsl[1].split(/[,/\s]+/).filter(Boolean);
    return hslToRgb(parseFloat(parts[0]) / 360, parseFloat(parts[1]) / 100, parseFloat(parts[2]) / 100);
  }
  return { r: 136, g: 136, b: 136 };
}

/** 任意 CSS 颜色 → rgba */
export function toRgba(color, alpha = 1) {
  const { r, g, b } = toRgb(color);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * 边界线宽分档（2026-12-26 重定）：**远景细亮线 → 中景厚软带 → 近景收细**。
 * 峰值在 lod=0.45（对应群星 `星域视图2` 的中景厚软带）；远景是 `星域视图1` 的 1.5~2px 细亮边。
 * `lod` 0 = 全图远景，1 = 近景；返回值是**屏幕像素**（调用方再 × unit）。
 */
export function domainBorderWidths(lod) {
  const x = Math.max(0, Math.min(1, Number(lod) || 0));
  const lerp = (a, b, t) => a + (b - a) * t;
  if (x <= 0.45) {
    const t = x / 0.45;
    return { glow: lerp(4.5, 11, t), band: lerp(1.2, 4.2, t), line: lerp(1.6, 1.3, t) };
  }
  const t = (x - 0.45) / 0.55;
  return { glow: lerp(11, 5, t), band: lerp(4.2, 1.8, t), line: lerp(1.3, 1.6, t) };
}

/** 远景“领土压暗块”的 lod 断点：低于它时领土不再径向渐亮，压成一块平涂暗块 */
export const FAR_DOMAIN_LOD = 0.3;

/** 近景隐藏星域名/徽标的 lod 断点（群星中/近景只留恒星/航道/图标，帝名是**远景**元素） */
export const DOMAIN_LABEL_MAX_LOD = 0.32;

/**
 * 星域名 + 徽标的屏幕像素口径（画布与导出共用；`domainLabelBox` 与 `paintDomainBorders` 吃同一份）。
 * 返回的 fontPx / emblemR 是**屏幕像素**（exportMode 下已乘 uiScale）；unit 是“1 屏幕像素 = 多少世界单位”。
 */
export function domainLabelMetrics(opts = {}) {
  const scale = opts.scale || 1;
  const exportMode = !!opts.exportMode;
  const uiScale = opts.uiScale || 1;
  const unit = exportMode ? 1 : 1 / Math.max(0.0001, scale);
  const fontPx = exportMode ? 17 * uiScale : 16;
  const emblemR = exportMode ? 18 * uiScale : 19;
  return { fontPx, emblemR, unit };
}

function charWidthEm(ch) {
  return /[\u2e80-\u9fff\uf900-\ufaff]/.test(ch) ? 1.0 : 0.62;
}

/** 字距排字的估算宽度（屏幕像素；hitTest 的框与绘制共用同一口径） */
function spacedWidth(text, fontPx, spacingEm) {
  const chars = Array.from(String(text || ''));
  if (!chars.length) return 0;
  let w = 0;
  for (const ch of chars) w += charWidthEm(ch) * fontPx;
  return w + fontPx * spacingEm * (chars.length - 1);
}

/**
 * 星域标签（徽标 + 名字）在世界坐标里的包围盒 —— 画布 `hitTest` 的 `domain-label` 命中用它，
 * 与 `paintDomainBorders` 同一份字号/徽标尺寸口径（不再出现“画得小、点得大”）。
 * @param {{name:string, labelPos?:{x:number,y:number}, center?:{x:number,y:number}}} border
 * @param {{scale?:number, exportMode?:boolean, uiScale?:number}} opts
 */
export function domainLabelBox(border, opts = {}) {
  const { fontPx, emblemR, unit } = domainLabelMetrics(opts);
  // 2026-12-31 晚：星域视图不画徽标（paintDomainBorders 的 emblem:false）→ 包围盒别再替徽标占位
  // （默认仍是“徽标 + 名字”整块，hitTest 的命中框口径不变）
  const withEmblem = opts.emblem !== false;
  const lp = border.labelPos || border.center || { x: 0, y: 0 };
  const nameW = spacedWidth(border.name || '', fontPx, 0.22);
  const halfW = Math.max(nameW, withEmblem ? emblemR * 2 : 0) / 2 + 10;
  const top = fontPx * 0.5 + 8 + (withEmblem ? emblemR * 2 + 6 : 0);
  const bottom = fontPx * 0.5 + 6;
  return {
    x: lp.x, y: lp.y,
    x1: lp.x - halfW * unit, x2: lp.x + halfW * unit,
    y1: lp.y - top * unit, y2: lp.y + bottom * unit,
  };
}

/** 字距排字（逐字画、整体居中） */
function paintSpacedText(ctx, text, cx, cy, spacing, draw) {
  const chars = Array.from(String(text || ''));
  if (!chars.length) return 0;
  const widths = chars.map(ch => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let x = cx - total / 2;
  for (let i = 0; i < chars.length; i++) {
    draw(chars[i], x + widths[i] / 2);
    x += widths[i] + spacing;
  }
  return total;
}

/** 向某个中性色去饱和（t = 0..1） */
function mixToward(color, target, t) {
  const { r, g, b } = toRgb(color);
  const m = (a, n) => Math.round(a * (1 - t) + n * t);
  return `rgb(${m(r, target[0])},${m(g, target[1])},${m(b, target[2])})`;
}

function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(hue(h + 1 / 3) * 255),
    g: Math.round(hue(h) * 255),
    b: Math.round(hue(h - 1 / 3) * 255),
  };
}

/** 一个 border 的全部环（软轮廓可能多环：飞地 / 洞） */
function loopsOf(border) {
  if (Array.isArray(border.loops) && border.loops.length) return border.loops;
  return border.points && border.points.length >= 3 ? [border.points] : [];
}

function traceLoops(ctx, loops) {
  ctx.beginPath();
  for (const loop of loops) {
    if (!loop || loop.length < 3) continue;
    ctx.moveTo(loop[0].x, loop[0].y);
    for (let i = 1; i < loop.length; i++) ctx.lineTo(loop[i].x, loop[i].y);
    ctx.closePath();
  }
}

/** 星域徽标变体（按 id + 名字确定性取 0..3；同星域恒定） */
export function domainEmblemVariant(border) {
  const s = `${border && border.domainId || ''}|${border && border.name || ''}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) % 4;
}

/**
 * 画一枚星域徽标（白色几何徽记，深色外描边；屏幕恒定尺寸由调用方按 unit 换算）。
 * 4 个变体：六边星 / 翼环 / 菱环 / 盾徽 —— 确定性取形，不随机。
 */
export function paintDomainEmblem(ctx, x, y, r, variant) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const path = () => {
    ctx.beginPath();
    if (variant === 0) {
      // 六边形环 + 四角星
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
        const px = Math.cos(a) * r, py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else if (variant === 1) {
      // 双翼：外圆 + 两道上挑翼
      ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
    } else if (variant === 2) {
      // 菱形环
      ctx.moveTo(0, -r); ctx.lineTo(r * 0.88, 0); ctx.lineTo(0, r); ctx.lineTo(-r * 0.88, 0);
      ctx.closePath();
    } else {
      // 盾徽：上宽下尖
      ctx.moveTo(-r * 0.86, -r * 0.78);
      ctx.lineTo(r * 0.86, -r * 0.78);
      ctx.lineTo(r * 0.78, r * 0.16);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.78, r * 0.16);
      ctx.closePath();
    }
  };
  // 深色外描边（压住底下的星点/领土色）
  ctx.strokeStyle = 'rgba(4,7,14,0.78)';
  ctx.lineWidth = Math.max(1.5, r * 0.26);
  path();
  ctx.stroke();
  // 白色徽标线
  ctx.strokeStyle = 'rgba(238,244,255,0.94)';
  ctx.lineWidth = Math.max(1.2, r * 0.15);
  path();
  ctx.stroke();

  // 内部符号
  ctx.fillStyle = 'rgba(238,244,255,0.94)';
  if (variant === 0) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i % 2 === 0 ? r * 0.46 : r * 0.18;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (variant === 1) {
    ctx.beginPath();
    ctx.moveTo(-r * 0.52, r * 0.16); ctx.lineTo(-r * 0.52, -r * 0.34); ctx.lineTo(0, r * 0.02);
    ctx.lineTo(r * 0.52, -r * 0.34); ctx.lineTo(r * 0.52, r * 0.16);
    ctx.closePath();
    ctx.fill();
  } else if (variant === 2) {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.30, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillRect(-r * 0.12, -r * 0.58, r * 0.24, r * 0.96);
    ctx.beginPath();
    ctx.arc(-r * 0.42, -r * 0.22, r * 0.12, 0, Math.PI * 2);
    ctx.arc(r * 0.42, -r * 0.22, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 画全部星域领土（填充 + 边界 + 徽标 + 名字）。
 * @param {CanvasRenderingContext2D} ctx 已带世界变换
 * @param {Array} borders `factionBorders()` 的返回
 * @param {{scale?:number, exportMode?:boolean, uiScale?:number, isDark?:boolean, lod?:number,
 *          editingId?:string|null, hoveredId?:string|null, labelAlpha?:number, drawLabels?:boolean}} opts
 */
export function paintDomainBorders(ctx, borders, opts = {}) {
  const {
    scale = 1,
    exportMode = false,
    uiScale = 1,
    isDark = true,
    lod = 1,
    editingId = null,
    hoveredId = null,
    labelAlpha = 1,
    drawLabels = true,
    // 2026-12-31：星域视图 = 只边界线 + 名字，不填色、不画徽标（默认值保持旧画法，导出/旧调用不受影响）
    fill = true,
    emblem = true,
    labelMaxLod = DOMAIN_LABEL_MAX_LOD,
  } = opts;
  if (!Array.isArray(borders) || !borders.length) return;

  // 1 屏幕像素 = 多少世界单位
  const unit = exportMode ? 1 : 1 / Math.max(0.0001, scale);
  // 边界线宽分档（2026-12-26）：画布按当前 lod；导出是整幅全图 → 远景细亮线档
  const bw = domainBorderWidths(exportMode ? 0 : lod);
  const farBlock = !exportMode && lod < FAR_DOMAIN_LOD;
  const showLabels = drawLabels && labelAlpha > 0.02 && (exportMode || lod < labelMaxLod);
  const lm = domainLabelMetrics({ scale, exportMode, uiScale });

  for (const border of borders) {
    const loops = loopsOf(border);
    if (!loops.length) continue;
    const key = border.domainId != null ? border.domainId : border.faction;
    const isEditing = editingId != null && key === editingId;
    const isHovered = hoveredId != null && key === hoveredId;
    const boost = isEditing ? 0.08 : isHovered ? 0.05 : 0;

    // ── 填充：远景 = 饱和归属色的暗半透明块；中/近景 = 近黑底（颜色只留给边界）──
    const cx = border.center ? border.center.x : loops[0][0].x;
    const cy = border.center ? border.center.y : loops[0][0].y;
    if (fill) {
    ctx.save();
    traceLoops(ctx, loops);
    const rOuter = border.fadeRadius || 360;
    const base = isDark ? 1 : 0.5;
    if (farBlock) {
      // 远景：饱和归属色的暗半透明块 —— 留出约 3/4 透明度让底下的旋臂密星透出来（群星星域视图1）
      // 2026-12-30 V6：0.27 → 0.23，再让一点深空透出来（领土更“薄”，边界线更靠白亮线读）
      const tint = mixToward(border.color, [8, 12, 24], 0.28);
      ctx.fillStyle = toRgba(tint, Math.min(1, (0.23 + boost) * base));
      ctx.fill();
    } else {
      // 中/近景：近黑底（颜色只留给边界）—— 向深空色去饱和 0.80、透明度 0.42，别把底下的银河染成色块
      const tint = mixToward(border.color, [6, 8, 14], 0.80);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rOuter);
      const a0 = Math.min(1, (0.42 + boost) * base);
      g.addColorStop(0, toRgba(tint, a0));
      g.addColorStop(0.82, toRgba(tint, a0));
      g.addColorStop(1, toRgba(tint, Math.min(1, (0.32 + boost) * base)));
      ctx.fillStyle = g;
      ctx.fill();
    }
    ctx.restore();
    }

    // ── 边界：内亮线 + 中软带 + 外柔光（宽度按 lod 分档：远景细 / 中景厚 / 近景收细）──
    const lineAlpha = isEditing ? 0.95 : isHovered ? 0.92 : (lod < 0.4 ? 0.86 : 0.80);
    const editK = isEditing ? 1.45 : 1;
    ctx.save();
    traceLoops(ctx, loops);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // 外柔光：宽、低透明
    ctx.strokeStyle = toRgba(border.color, Math.max(0.05, lineAlpha * 0.20));
    ctx.lineWidth = bw.glow * editK * unit;
    ctx.stroke();
    // 中软带：半宽（中景厚软带要读得出“厚”——0.58 而不是 0.42 的淡影）
    ctx.strokeStyle = toRgba(border.color, Math.max(0.10, lineAlpha * 0.58));
    ctx.lineWidth = bw.band * editK * unit;
    ctx.stroke();
    // 内亮线：屏幕恒定细线（向白提亮一档，远景也读得出边界）
    // 2026-12-30 V6：远景向白再提一档（0.32 → 0.42）—— 填充变薄后边界靠亮线站住
    ctx.strokeStyle = toRgba(mixToward(border.color, [255, 255, 255], lod < 0.4 ? 0.42 : 0.32), Math.max(0.15, lineAlpha));
    ctx.lineWidth = bw.line * editK * unit;
    ctx.stroke();
    ctx.restore();

    // ── 星域徽标 + 名字（白色小字 + 字距；近景隐藏）──
    if (!showLabels) continue;
    const pxRadius = (border.fadeRadius || 360) * (exportMode ? 1 : scale);
    if (!exportMode && pxRadius < 26) continue;
    const lp = border.labelPos || border.center || { x: cx, y: cy };
    // 8 星域 fixture 的领土更小 → 徽标/字号按领土屏幕半径收一档（最低 0.68×），别挤满盘面
    const sizeK = exportMode ? 1 : Math.max(0.82, Math.min(1, pxRadius / 220));
    const screenFont = lm.fontPx * sizeK;
    const screenEmblem = lm.emblemR * sizeK;
    const fontSize = screenFont * (exportMode ? 1 : unit);
    const emblemR = screenEmblem * (exportMode ? 1 : unit);
    const spacing = fontSize * 0.22;
    const emblemY = lp.y - (screenFont * 0.5 + 8 + screenEmblem) * (exportMode ? 1 : unit);

    ctx.save();
    ctx.globalAlpha = labelAlpha * (exportMode ? 1 : Math.min(1, Math.max(0.86, lod * 0.9 + 0.55)));
    if (emblem) paintDomainEmblem(ctx, lp.x, emblemY, emblemR, domainEmblemVariant(border));

    ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isDark ? 'rgba(4, 7, 14, 0.88)' : 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = (exportMode ? 3.4 * uiScale : 3.4 * unit);
    ctx.fillStyle = isDark ? 'rgba(238, 244, 255, 0.94)' : 'rgba(24, 30, 42, 0.92)';
    paintSpacedText(ctx, border.name || '', lp.x, lp.y, spacing, (ch, x) => {
      ctx.strokeText(ch, x, lp.y);
      ctx.fillText(ch, x, lp.y);
    });
    ctx.restore();
  }
}

// ===== 2026-12-31 星系地图整段重做：势力版图（按星系 faction 聚合）=====
// 与星域视图的区别：势力版图 = 半透明**亮块** + **粗边界带** + 势力名（无徽标）；
// 星域视图 = 只有细边界线 + 星域名（不填色，见 paintDomainBorders 的 fill/emblem 选项）。
// 画布 / 导出 PNG / 工坊预览共用这一份。

/** 势力版图边界带宽（屏幕像素）：保留“粗边界带”的宽度（窄了就不像版图），
 *  2026-12-31 晚按用户反馈压亮度：带宽不动，透明度 / 提白 / 柔光全收，别像霓虹灯带 */
export function factionBorderWidths(lod) {
  const x = Math.max(0, Math.min(1, Number(lod) || 0));
  const lerp = (a, b, t) => a + (b - a) * t;
  if (x <= 0.45) {
    const t = x / 0.45;
    return { glow: lerp(9, 13, t), band: lerp(6.0, 7.6, t), line: lerp(1.4, 1.5, t) };
  }
  const t = (x - 0.45) / 0.55;
  return { glow: lerp(13, 8, t), band: lerp(7.6, 5.0, t), line: lerp(1.5, 1.4, t) };
}

/** 势力版图名：可见到中近景（lod < 0.78），字号比星域名大一档 */
export const FACTION_LABEL_MAX_LOD = 0.78;

/**
 * 画全部势力版图（半透明亮块 + 粗边界带 + 势力名）。
 * @param {CanvasRenderingContext2D} ctx 已带世界变换
 * @param {Array} borders `factionBorders()` 的返回（{ faction, name, color, loops, labelPos, ... }）
 * @param {{scale?:number, exportMode?:boolean, uiScale?:number, isDark?:boolean, lod?:number,
 *          labelAlpha?:number, drawLabels?:boolean, labelMaxLod?:number}} opts
 */
export function paintFactionTerritories(ctx, borders, opts = {}) {
  const {
    scale = 1,
    exportMode = false,
    uiScale = 1,
    isDark = true,
    lod = 1,
    labelAlpha = 1,
    drawLabels = true,
    labelMaxLod = FACTION_LABEL_MAX_LOD,
  } = opts;
  if (!Array.isArray(borders) || !borders.length) return;
  const unit = exportMode ? 1 : 1 / Math.max(0.0001, scale);
  const bw = factionBorderWidths(exportMode ? 0 : lod);
  const far = exportMode || lod < 0.4;
  const showLabels = drawLabels && labelAlpha > 0.02 && (exportMode || lod < labelMaxLod);
  const base = isDark ? 1 : 0.55;
  // 2026-12-31 晚：字号放大后名字会互相压 → 摆位走同一份 planFactionLabels（与星名避让同源）
  const labelPlan = showLabels ? planFactionLabels(borders, { scale, exportMode, uiScale }) : null;

  for (let bi = 0; bi < borders.length; bi++) {
    const border = borders[bi];
    const loops = loopsOf(border);
    if (!loops.length) continue;
    const color = border.color;
    if (!color) continue;

    // ── 半透明亮块（比星域远景暗块亮：向深空只混 0.42，透明度 0.28）──
    ctx.save();
    traceLoops(ctx, loops);
    const tint = mixToward(color, [10, 14, 30], far ? 0.42 : 0.50);
    ctx.fillStyle = toRgba(tint, (far ? 0.28 : 0.22) * base);
    ctx.fill();
    ctx.restore();

    // ── 边界带：外柔光 + 软带 + 细亮线（2026-12-31 深夜二次压亮度：用户复检“还是太亮”）──
    //    带宽不动（粗带是版图的形），把三层的不透明度再砍一半：glow 0.08→0.035 / band 0.22→0.10 /
    //    亮线 0.55→0.36 且向白只提 0.08（原来是 0.15，白得刺眼）。
    ctx.save();
    traceLoops(ctx, loops);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = toRgba(color, 0.035 * base);
    ctx.lineWidth = bw.glow * unit;
    ctx.stroke();
    ctx.strokeStyle = toRgba(color, 0.10 * base);
    ctx.lineWidth = bw.band * unit;
    ctx.stroke();
    ctx.strokeStyle = toRgba(mixToward(color, [255, 255, 255], 0.08), 0.36);
    ctx.lineWidth = bw.line * unit;
    ctx.stroke();
    ctx.restore();

    // ── 势力名（群星式：名字上方一枚白色几何徽标 + 白色大字 + 字距 + 深色描边）──
    if (!labelPlan) continue;
    const pl = labelPlan[bi];
    if (!pl) continue;
    ctx.save();
    ctx.globalAlpha = labelAlpha * (exportMode ? 1 : Math.min(1, Math.max(0.84, lod * 0.85 + 0.6)));
    if (pl.emblemR > 0) paintDomainEmblem(ctx, pl.x, pl.emblemCY, pl.emblemR, domainEmblemVariant(border));
    ctx.font = `700 ${pl.fontSize}px "Segoe UI", system-ui, "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isDark ? 'rgba(4, 7, 14, 0.90)' : 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = (exportMode ? 5 * uiScale : 5 * unit);
    ctx.fillStyle = isDark ? 'rgba(244, 248, 255, 0.96)' : 'rgba(24, 30, 42, 0.94)';
    paintSpacedText(ctx, pl.name, pl.x, pl.y, pl.spacing, (ch, x) => {
      ctx.strokeText(ch, x, pl.y);
      ctx.fillText(ch, x, pl.y);
    });
    ctx.restore();
  }
}

/** 势力名的几何量（内部单源）：字号 / 字距 / 半宽 / 上下半高（含上方徽标）/ 徽标半径。返回 null = 这个势力此刻不画名。 */
function factionLabelMetrics(border, opts = {}) {
  if (!border) return null;
  const name = border.name || border.faction || '';
  if (!name) return null;
  const scale = opts.scale || 1;
  const exportMode = !!opts.exportMode;
  const uiScale = opts.uiScale || 1;
  const pxRadius = (border.fadeRadius || 360) * (exportMode ? 1 : scale);
  if (!exportMode && pxRadius < 22) return null;
  const lp = border.labelPos || border.center
    || (border.loops && border.loops[0] && border.loops[0][0])
    || (border.points && border.points[0]) || null;
  if (!lp) return null;
  // 2026-12-31 深夜（用户复检：字还是太小、改前的徽标+文字没了）——
  //   字号 22→28，sizeK 下限从 0.95 提到 1.0（小领土不再打 95 折）；名字上方加回群星式徽标（paintDomainEmblem）。
  const sizeK = exportMode ? 1 : Math.max(1.0, Math.min(1.3, pxRadius / 150));
  const fontPx = exportMode ? 28 * uiScale : 28;
  const shrink = opts.shrink || 1;     // 摆位放不下时的逐级缩小（1 → 0.85 → 0.72；见 planFactionLabels）
  const screenFont = fontPx * sizeK * shrink;
  const unit = exportMode ? 1 : 1 / Math.max(0.0001, scale);
  const fontSize = screenFont * (exportMode ? 1 : unit);
  const w = spacedWidth(name, fontSize, 0.26);
  const pad = fontSize * 0.3;
  // 最后手段（opts.noEmblem）：太小/太窄的领土只画名字、不画徽标，字也更小一档
  const emblemR = opts.noEmblem ? 0 : fontSize * 0.92;
  const emblemGap = fontSize * 0.30;
  const emblemCY = -(fontSize * 0.5 + emblemGap + emblemR);   // 相对字心：徽标中心在字上方
  const top = fontSize * 0.5 + (emblemR ? emblemGap + 2 * emblemR : 0) + pad * 0.4;
  const bottom = fontSize * 0.5 + pad;
  const halfW = Math.max(w / 2 + pad, emblemR + pad * 0.5);
  return { name, lp, fontSize, spacing: fontSize * 0.26, halfW, top, bottom, emblemR, emblemCY, unit };
}

function factionBoxesOverlap(a, b) {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

/** 点是否在环内（射线法）。只在势力名摆位时用 —— 环是 Chaikin 过的密点，判得够准。 */
function pointInLoop(loop, x, y) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = loop[i].x, yi = loop[i].y;
    const xj = loop[j].x, yj = loop[j].y;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/** 包围盒 9 个采样点（锚点 + 四角 + 四边中点）里有几个落在领土环外（0 = 整块在里头） */
function boxOutsidePoints(loop, box) {
  const cx = (box.x1 + box.x2) / 2, cy = (box.y1 + box.y2) / 2;
  let out = 0;
  if (!pointInLoop(loop, cx, cy)) out += 4;          // 中心都出界的直接当重度出界
  if (!pointInLoop(loop, box.x1, box.y1)) out++;
  if (!pointInLoop(loop, box.x2, box.y1)) out++;
  if (!pointInLoop(loop, box.x2, box.y2)) out++;
  if (!pointInLoop(loop, box.x1, box.y2)) out++;
  if (!pointInLoop(loop, cx, box.y1)) out++;
  if (!pointInLoop(loop, cx, box.y2)) out++;
  if (!pointInLoop(loop, box.x1, cy)) out++;
  if (!pointInLoop(loop, box.x2, cy)) out++;
  return Math.min(out, 8);
}

// 同一份 borders（同一 zoom）的摆位只算一次：画布每帧要算两遍（星名避让 + 绘制本身），
// 摆位搜索现在带环内判定，不能每帧白算两遍。（borders 数组换了引用 = 数据变了 → 自然失效）
const _factionPlanCache = new WeakMap();

/**
 * 势力名摆位（2026-12-31 晚首版；深夜按用户反馈重做：**整块必须落在自家版图内**）。
 * 与 paintFactionTerritories 同一份字号口径，返回与 borders 等长的数组（null = 不画 / 没地方放）。
 * 大势力（星系多）先占位；锚点（领土内离边界最远的点）放不下时，在**领土环内**找离锚点最近、
 * 还能整块放下的位置；环都没有（单测合成的假 border）才退回旧口径：上 / 下 / 左 / 右 挪一个身位。
 * `factionLabelBox` / `factionLabelBoxes`（星名避让）与画布 / 导出 / 工坊预览的绘制都吃这一份，位置永远一致。
 */
export function planFactionLabels(borders, opts = {}) {
  const list = Array.isArray(borders) ? borders : [];
  const ck = `${opts.scale || 1}|${opts.exportMode ? 1 : 0}|${opts.uiScale || 1}`;
  const hit = _factionPlanCache.get(list);
  if (hit && hit.key === ck) return hit.value;
  const out = new Array(list.length).fill(null);
  const placed = [];
  const order = list.map((border, i) => ({ border, i }))
    .sort((a, b) => ((b.border && b.border.galaxyCount) || 0) - ((a.border && a.border.galaxyCount) || 0) || a.i - b.i);
  for (const { border, i } of order) {
    const loop = (Array.isArray(border.loops) && border.loops[0] && border.loops[0].length >= 3)
      ? border.loops[0]
      : (Array.isArray(border.points) && border.points.length >= 3 ? border.points : null);
    // 放不下就逐级缩小（28 → 23.8 → 20.2 屏幕像素），绝不挪出自家版图
    const mkAt = (shrinkOrOpts) => (shrinkOrOpts && typeof shrinkOrOpts === 'object'
      ? factionLabelMetrics(border, { ...opts, ...shrinkOrOpts })
      : factionLabelMetrics(border, shrinkOrOpts === 1 ? opts : { ...opts, shrink: shrinkOrOpts }));
    const candFor = (mk) => {
      const list = [];
      if (loop) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of loop) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        const N = 7;
        for (let gi = 0; gi < N; gi++) {
          for (let gj = 0; gj < N; gj++) {
            const x = minX + ((gi + 0.5) / N) * (maxX - minX);
            const y = minY + ((gj + 0.5) / N) * (maxY - minY);
            if (!pointInLoop(loop, x, y)) continue;
            list.push({ x, y, d: Math.hypot(x - mk.lp.x, y - mk.lp.y) });
          }
        }
        list.sort((p, q) => p.d - q.d);
      } else {
        const gap = 3 * mk.unit;
        for (const [dx, dy] of [[0, -(mk.top + mk.bottom + gap)], [0, mk.top + mk.bottom + gap],
          [-(2 * mk.halfW + gap), 0], [2 * mk.halfW + gap, 0]]) {
          list.push({ x: mk.lp.x + dx, y: mk.lp.y + dy });
        }
      }
      return list;
    };
    const boxAt = (mk, x, y) => ({ x, y, x1: x - mk.halfW, x2: x + mk.halfW, y1: y - mk.top, y2: y + mk.bottom });
    const free = (box) => !placed.some((p) => factionBoxesOverlap(box, p));
    let m = null;
    let chosen = null;
    // ① 首选：整块在自家领土内（9 点全在）
    for (const shrink of [1, 0.85, 0.72, 0.6]) {
      const mk = mkAt(shrink);
      if (!mk) continue;
      const tries = [{ x: mk.lp.x, y: mk.lp.y }, ...candFor(mk)];
      for (const c of tries) {
        const box = boxAt(mk, c.x, c.y);
        if (loop && boxOutsidePoints(loop, box) > 0) continue;
        if (!free(box)) continue;
        chosen = box; m = mk; break;
      }
      if (chosen) break;
    }
    // ①b 还放不下 → 这类又小又窄的领土只画名字不画徽标（字号再降一档），至少别丢名字
    if (!chosen && loop) {
      for (const shrink of [0.72, 0.6, 0.5]) {
        const mk = mkAt({ shrink, noEmblem: true });
        if (!mk) continue;
        const tries = [{ x: mk.lp.x, y: mk.lp.y }, ...candFor(mk)];
        for (const c of tries) {
          const box = boxAt(mk, c.x, c.y);
          if (boxOutsidePoints(loop, box) > 0) continue;
          if (!free(box)) continue;
          chosen = box; m = mk; break;
        }
        if (chosen) break;
      }
    }
    // ② 兜底（小/窄领土实在放不下整块）：仍只挑**中心在自家领土内**的位置，取“出界点数最少”的，
    //    最多容忍 3 个采样点擦边 —— 宁可靠边，也不把名字甩到别人家去，也不丢名字。
    if (!chosen && loop) {
      const mk = mkAt(0.72);
      if (mk) {
        let best = null; let bestOut = 4;
        const tries = [{ x: mk.lp.x, y: mk.lp.y }, ...candFor(mk)];
        for (const c of tries) {
          const box = boxAt(mk, c.x, c.y);
          if (!pointInLoop(loop, (box.x1 + box.x2) / 2, (box.y1 + box.y2) / 2)) continue;
          if (!free(box)) continue;
          const out = boxOutsidePoints(loop, box);
          if (out < bestOut) { bestOut = out; best = box; }
        }
        if (best) { chosen = best; m = mk; }
      }
    }
    if (!chosen) continue;
    out[i] = { ...chosen, fontSize: m.fontSize, spacing: m.spacing, name: m.name,
      emblemR: m.emblemR, emblemCY: chosen.y + m.emblemCY };
    placed.push(chosen);
  }
  if (list.length) _factionPlanCache.set(list, { key: ck, value: out });
  return out;
}

/**
 * 势力名的包围盒（世界坐标；导出/预览时就是画布坐标）——
 * 与 `paintFactionTerritories` 同一份字号/字距/门控/摆位口径，给星名避让用（星名不得压势力名）。
 * 返回 null = 此刻这个势力不画名字（没名字 / 非导出模式且领土屏幕半径 < 22px）。
 */
export function factionLabelBox(border, opts = {}) {
  const pl = planFactionLabels([border], opts)[0];
  return pl ? { x: pl.x, y: pl.y, x1: pl.x1, x2: pl.x2, y1: pl.y1, y2: pl.y2 } : null;
}

/** 一组势力的名字包围盒（与绘制同一份摆位）—— 画布 / 导出 / 工坊预览给星名做 avoid 时用这个。 */
export function factionLabelBoxes(borders, opts = {}) {
  return planFactionLabels(borders, opts).filter(Boolean);
}
