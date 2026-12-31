// galaxy/starIcons.js —— 恒星图标层（2026-12-26 按群星 `星域视图2/4` 补）
//
// 病根：群星近景里每颗星旁都有“这颗星是什么”的图标（殖民地/首府/空间站/星门），
// 我们此前只有星点和名字，读不出哪颗是首府、哪颗有据点 —— 12-25 对照清单第 4 条。
//
// 口径（**只画数据里真有的**，不凭空造舰队/资源数字）：
//   · capital 标签 → 金色五角星（首府）；
//   · 已殖民（有行星子节点 / developed）→ 绿色殖民星球圆标；
//   · station 标签 → 银灰六边形（空间站）；
//   · gateway 标签 → 青色菱形（星门）。
// 图标画在星点正上方（屏幕恒定尺寸）；远景（lod < 0.42）不画，中/近景才出。
// 画布（GalaxyMap）与导出（App.vue）共用本模块（同源红线）。

import { starScreenRadius } from './starArt.js';

/** 这颗星该画哪种图标（优先级：特殊天体 > 首府 > 殖民地 > 空间站 > 星门）；没有就返回空串 */
export function starIconKind(star) {
  if (!star) return '';
  // 特殊天体（G4）：黑洞 / 中子星（starType 为 BH / NS，见 systemOrbit.STAR_COLORS）
  if (star.starType === 'BH') return 'blackhole';
  if (star.starType === 'NS') return 'neutron';
  const tags = Array.isArray(star.tags) ? star.tags : [];
  if (star.capital || tags.includes('capital')) return 'capital';
  // 2026-12-30 V3：殖民地圆标只认显式 colony 标记（生成器按 seed 只给 ~7% 的星，
  // 见 generator.js#colonyMarkFor）—— 旧口径 hasPlanets → 千星图 880/1000 颗星全挂绿点。
  if (star.colony || tags.includes('colony')) return 'colony';
  if (tags.includes('station')) return 'station';
  if (tags.includes('gateway')) return 'gateway';
  return '';
}

/** 图标出现的 lod 门槛（远景不画图标） */
export const STAR_ICON_MIN_LOD = 0.42;

function paintStarShape(ctx, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.44;
    const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function paintHexagon(ctx, r) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function paintDiamond(ctx, r) {
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(r * 0.82, 0);
  ctx.lineTo(0, r);
  ctx.lineTo(-r * 0.82, 0);
  ctx.closePath();
}

/** 画一颗星的图标（调用方已 translate 到图标中心；尺寸单位由调用方给成世界单位） */
export function paintOneStarIcon(ctx, kind, r) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (kind === 'capital') {
    paintStarShape(ctx, r);
    ctx.fillStyle = '#ffd766';
    ctx.fill();
    ctx.strokeStyle = 'rgba(6,9,16,0.9)';
    ctx.lineWidth = Math.max(1.2, r * 0.32);
    ctx.stroke();
  } else if (kind === 'colony') {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = '#63cf7a';
    ctx.fill();
    // 右下暗面（小圆盘有明暗）
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(12,46,26,0.42)';
    ctx.beginPath();
    ctx.arc(r * 0.42, r * 0.42, r * 0.95, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(6,12,10,0.92)';
    ctx.lineWidth = Math.max(1.1, r * 0.30);
    ctx.stroke();
  } else if (kind === 'station') {
    paintHexagon(ctx, r);
    ctx.fillStyle = 'rgba(8,12,20,0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(6,9,16,0.9)';
    ctx.lineWidth = Math.max(1.6, r * 0.42);
    ctx.stroke();
    paintHexagon(ctx, r);
    ctx.strokeStyle = 'rgba(222,232,246,0.92)';
    ctx.lineWidth = Math.max(1.0, r * 0.24);
    ctx.stroke();
  } else if (kind === 'gateway') {
    paintDiamond(ctx, r);
    ctx.fillStyle = 'rgba(8,16,24,0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(6,9,16,0.9)';
    ctx.lineWidth = Math.max(1.6, r * 0.42);
    ctx.stroke();
    paintDiamond(ctx, r);
    ctx.strokeStyle = 'rgba(150,220,255,0.95)';
    ctx.lineWidth = Math.max(1.0, r * 0.24);
    ctx.stroke();
  } else if (kind === 'blackhole') {
    // 黑洞：暗心 + 紫环（吸积盘）
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.60, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(5,4,10,0.96)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(179,136,255,0.95)';
    ctx.lineWidth = Math.max(1.2, r * 0.34);
    ctx.stroke();
  } else if (kind === 'neutron') {
    // 中子星：四芒星（极亮青白）
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const rr = i % 2 === 0 ? r : r * 0.30;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#dff8ff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(6,12,20,0.9)';
    ctx.lineWidth = Math.max(1.1, r * 0.28);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 批量画恒星图标（在星点之上、标签之下调用）。
 * @param {CanvasRenderingContext2D} ctx 世界坐标上下文
 * @param {Array} stars [{ id, x, y, tags, developed, capital, degree, matched, major }]
 * @param {{scale?:number, lod?:number, exportMode?:boolean, uiScale?:number}} opts
 * @returns {number} 画了几个图标
 */
export function paintStarIcons(ctx, stars, opts = {}) {
  const scale = opts.scale || 1;
  const lod = opts.lod == null ? 1 : opts.lod;
  const exportMode = !!opts.exportMode;
  const uiScale = opts.uiScale || 1;
  if (!exportMode && lod < STAR_ICON_MIN_LOD) return 0;
  const unit = exportMode ? uiScale : 1 / Math.max(0.0001, scale);
  const iconR = (exportMode ? 6.2 : 4.4) * unit;
  let count = 0;
  for (const star of stars || []) {
    const kind = starIconKind(star);
    const major = !!star.major || !!star.capital || (star.degree || 0) >= 4 || !!star.matched;
    const rPx = starScreenRadius(lod, { major, exportMode, uiScale });
    if (kind) {
      const lift = (rPx + (exportMode ? 10 : 7.5)) * unit;
      ctx.save();
      ctx.translate(star.x, star.y - lift);
      paintOneStarIcon(ctx, kind, iconR);
      ctx.restore();
      count++;
    }
    // 舰队图标（2026-12-26）：按 store.fleetCards 的 systemId 汇总（与 SystemView 同一份数据口径），
    // 画在星点右上角：小三角（fleet 绿 / army 琥珀，色值由调用方从 FLEET_KINDS 取）+ 数量数字。
    const fleetN = star.fleetCount || 0;
    if (fleetN > 0) {
      const u = exportMode ? uiScale : 1 / Math.max(0.0001, scale);
      const fx = star.x + (rPx + 13) * u;
      const fy = star.y - (rPx + 10) * u;
      ctx.save();
      ctx.translate(fx, fy);
      ctx.beginPath();
      ctx.moveTo(0, -4.4 * u);
      ctx.lineTo(4.0 * u, 3.4 * u);
      ctx.lineTo(-4.0 * u, 3.4 * u);
      ctx.closePath();
      ctx.fillStyle = star.fleetColor || 'rgba(120, 230, 150, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(6,9,16,0.9)';
      ctx.lineWidth = 1.2 * u;
      ctx.lineJoin = 'round';
      ctx.stroke();
      if (typeof ctx.fillText === 'function') {
        const label = String(fleetN);
        ctx.font = `600 ${8.5 * u}px "Segoe UI", system-ui, "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(4,7,14,0.92)';
        ctx.lineWidth = 2.6 * u;
        ctx.strokeText(label, 5.5 * u, 1.5 * u);
        ctx.fillStyle = 'rgba(236,242,252,0.95)';
        ctx.fillText(label, 5.5 * u, 1.5 * u);
      }
      ctx.restore();
      count++;
    }
  }
  return count;
}
