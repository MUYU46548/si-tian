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
  const fontPx = exportMode ? 15 * uiScale : 14;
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
  const lp = border.labelPos || border.center || { x: 0, y: 0 };
  const nameW = spacedWidth(border.name || '', fontPx, 0.22);
  const halfW = Math.max(nameW, emblemR * 2) / 2 + 10;
  const top = fontPx * 0.5 + 8 + emblemR * 2 + 6;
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
  } = opts;
  if (!Array.isArray(borders) || !borders.length) return;

  // 1 屏幕像素 = 多少世界单位
  const unit = exportMode ? 1 : 1 / Math.max(0.0001, scale);
  // 边界线宽分档（2026-12-26）：画布按当前 lod；导出是整幅全图 → 远景细亮线档
  const bw = domainBorderWidths(exportMode ? 0 : lod);
  const farBlock = !exportMode && lod < FAR_DOMAIN_LOD;
  const showLabels = drawLabels && labelAlpha > 0.02 && (exportMode || lod < DOMAIN_LABEL_MAX_LOD);
  const lm = domainLabelMetrics({ scale, exportMode, uiScale });

  for (const border of borders) {
    const loops = loopsOf(border);
    if (!loops.length) continue;
    const isEditing = editingId != null && border.domainId === editingId;
    const isHovered = hoveredId != null && border.domainId === hoveredId;
    const boost = isEditing ? 0.08 : isHovered ? 0.05 : 0;

    // ── 填充：远景 = 饱和归属色的暗半透明块；中/近景 = 近黑底（颜色只留给边界）──
    ctx.save();
    traceLoops(ctx, loops);
    const cx = border.center ? border.center.x : loops[0][0].x;
    const cy = border.center ? border.center.y : loops[0][0].y;
    const rOuter = border.fadeRadius || 360;
    const base = isDark ? 1 : 0.5;
    if (farBlock) {
      // 远景：饱和归属色的暗半透明块 —— 留出约 3/4 透明度让底下的旋臂密星透出来（群星星域视图1）
      const tint = mixToward(border.color, [8, 12, 24], 0.28);
      ctx.fillStyle = toRgba(tint, Math.min(1, (0.27 + boost) * base));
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
    ctx.strokeStyle = toRgba(mixToward(border.color, [255, 255, 255], 0.32), Math.max(0.15, lineAlpha));
    ctx.lineWidth = bw.line * editK * unit;
    ctx.stroke();
    ctx.restore();

    // ── 星域徽标 + 名字（白色小字 + 字距；近景隐藏）──
    if (!showLabels) continue;
    const pxRadius = (border.fadeRadius || 360) * (exportMode ? 1 : scale);
    if (!exportMode && pxRadius < 26) continue;
    const lp = border.labelPos || border.center || { x: cx, y: cy };
    // 8 星域 fixture 的领土更小 → 徽标/字号按领土屏幕半径收一档（最低 0.68×），别挤满盘面
    const sizeK = exportMode ? 1 : Math.max(0.68, Math.min(1, pxRadius / 220));
    const screenFont = lm.fontPx * sizeK;
    const screenEmblem = lm.emblemR * sizeK;
    const fontSize = screenFont * (exportMode ? 1 : unit);
    const emblemR = screenEmblem * (exportMode ? 1 : unit);
    const spacing = fontSize * 0.22;
    const emblemY = lp.y - (screenFont * 0.5 + 8 + screenEmblem) * (exportMode ? 1 : unit);

    ctx.save();
    ctx.globalAlpha = labelAlpha * (exportMode ? 1 : Math.min(1, Math.max(0.86, lod * 0.9 + 0.55)));
    paintDomainEmblem(ctx, lp.x, emblemY, emblemR, domainEmblemVariant(border));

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
