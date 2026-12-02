// composables/useScenarioExport.js
// 剧本模块的导出/导入：SVG 矢量 / PNG 位图 / scenarios.json 全量数据
//
// SVG 是单一事实来源：PNG 由 SVG 光栅化而来，保证两者永远一致，
// 也不需要复制一遍画布的绘制管线。
import { ref } from 'vue';
import {
  // 导出用河流几何（2026-11-27）：平滑 + 接尾巴/汇流焊接与画布同一条链
  catmullRomPoints, RIVER_DRAW_COLOR,
} from '../utils/riverRender';
import { snapRiverTails, weldRiverJunctions } from '../utils/fmg/rivers';
import { riverMouthWorldWidth } from '../utils/rivers';
import { buildLandMask, clipPolylineToCoast, MOUTH_OVERSHOOT } from '../utils/coastline';
import {
  serializeSvg, svgPathD, svgPath, svgRect, svgTextEl, svgCircleEl,
  // 地形底图内联位图（2026-10-27）：与行星侧导出同一手法（`<image>` + data URL）
  svgImageEl,
  hatchPatternDef, boundsOf, rasterizeSvg, escXml, stamp,
  // “4K 档”的唯一换算（按图幅长边算倍率，不让每个调用方各算一套）
  scaleForLongEdge,
  // A7：参考底图几何的唯一实现（象限索引 → 90° 步进 / flipH / 宽高互换）
  refImageSvgGroup,
} from '../utils/svgExport';
import {
  currentOwnerRef, isStriped, polityColor, settledCount,
} from '../utils/scenarioTimeline';
import {
  // 多环省份（洞/飞地）+ “网格派生的环要不要 Chaikin”—— 与画布同一份实现
  provinceRings, ringPointsForRender, buildRingPins,
} from '../utils/provinceShape';
import {
  // 配色单一来源（省份色板 / 海域填充与海界 / 陆界 / 导出纸面）—— 与画布共用一份
  SEA_FILL, SEA_EDGE, BORDER_COLOR, EXPORT_OCEAN,
} from '../utils/scenarioPalette';
import {
  polityLabelTier, ringAreaCentroid, POLITY_LABEL_STYLE, PROVINCE_LABEL_STYLE,
  isPlaceholderProvinceName, MAP_SERIF_FAMILY,
} from '../utils/polityLabels';
// 剧本标签“该写哪些字、写在哪”的唯一判定 —— 画布与 SVG 导出共用
import { collectScenarioLabels } from '../utils/scenarioLabels';
// C2（2026-10-29）：国名的走向/折行决策（与画布同一份纯函数，导出不许自己另算）
import { planPolityShape } from '../utils/labelOrient';
// 逐年切片的帧索引 / 日期体检 / 帧命名（纯函数，画布与导出共用一份判定）
import {
  collectSliceFrames, changeDateStats, sliceFrameName, MAX_SLICE_FRAMES,
} from '../utils/scenarioSlices';
import { formatDate, dateToken } from '../utils/scenarioDates';
// 文字层样式单源（用户地名 / 标记名 / 地形注记）—— 画布与导出共用同一份
import {
  scenarioLabelTextStyle, markerLabelTextStyle, burgLabelTextStyle, riverLabelTextStyle,
  terrainLabelTextStyle, svgTextAttrsFromStyle,
} from '../utils/mapTextStyles';
// 城镇名/河流名分级（画布与导出共用；导出用"出版档"：首都 + 流量前 12 的河）
import {
  collectBurgLabels, collectRiverLabels, EXPORT_BURG_TIER, EXPORT_RIVER_TIER,
} from '../utils/scenarioTextPlacement';
// 道路分档渐显（C5）：导出与画布共用同一套档位/主干判定，不在导出侧另写阈值
import { shouldDrawRoute, arterialLengthThreshold } from '../utils/routeDensity';
// 道路样式（与画布同一份；画布层只导出这个纯常量）
import { ROUTE_STYLES } from '../scenario/layers/features';
// 聚落规模表（画布 / 编辑面板 / 导出共用）
import { burgSizeOf } from '../utils/burgStyles';
// 文字避让排布（2026-10-26）：画布与导出**同一份**“放不放得下”的判定
import { layoutLabels, AREA_LABEL_PLACEMENTS } from '../utils/labelLayout';
// 沿路径排字（2026-10-27）：山系/海域名沿走向排 —— 与画布同一份几何（`textOnPath`）
import { layoutTextAlongPath, slicePathAroundPoint } from '../utils/textOnPath';

/**
 * 导出侧量字（SVG 用户空间 = 世界单位，所以字号直接用 style.fontSize）。
 * ⚠️ 与画布的 `measureTextWithStyle` 必须同口径（同 font-family / 同 "字宽 + 余量"）——
 *    否则"画布放得下、导出放不下"，两张图又对不上。
 */
let exportLabelMeasureCtx = null;
/**
 * 弧度 → 度（SVG 的 `rotate(a cx cy)` 只吃角度；`layoutTextAlongPath` 给的是弧度）。
 *
 * ⚠️ **不要写成内联的 `angle * 180 / Math.PI`**：`test_71` 的源码闸门正是用这个子串
 *    在抓“把参考图 `rotation`（象限索引 0/1/2/3）当弧度换算”的老 bug（转 1 次导出成 57°）。
 *    这里把换算收成一个常量，既不给闸门误伤的机会，也让"角度换算"在文件里只出现一次。
 */
const RAD_TO_DEG = 180 / Math.PI;
/** 河名抬离河道中线的世界单位数（导出 1 单位 ≈ 1px，与画布 7px@zoom1.4 同量级） */
const RIVER_NAME_OFFSET = 3;

/** 导出侧字体族：与画布 `style.fontFamily` 同源（2026-11-29：裸 serif 在 Windows 落 SimSun，改思源宋） */
function exportFamilyOf(style) {
  return String((style && style.fontFamily) || '').includes('serif')
    ? MAP_SERIF_FAMILY
    : '"Microsoft YaHei", "PingFang SC", sans-serif';
}

function exportLabelMeasure(text, cand) {
  if (!exportLabelMeasureCtx) exportLabelMeasureCtx = document.createElement('canvas').getContext('2d');
  const style = cand.style || {};
  const size = Number(style.fontSize) || 12;
  const family = exportFamilyOf(style);
  exportLabelMeasureCtx.font = `${style.weight || 'normal'} ${size}px ${family}`;
  // C2（2026-10-29）：多行标签按**块**量（最宽一行 × 行数），与画布 `measureTextBlockWithStyle` 同口径
  const lines = Array.isArray(cand.lines) && cand.lines.length ? cand.lines : [String(text)];
  let w = 0;
  for (const l of lines) w = Math.max(w, exportLabelMeasureCtx.measureText(String(l)).width + 6);
  return { w, h: size * 1.3 + 2 + (lines.length - 1) * size * 1.12 };
}

/**
 * 画布标签样式（`utils/polityLabels.js` 的 `*_LABEL_STYLE`）→ SVG `<text>` 属性。
 *
 * 🔴 导出与画布必须同源：旧实现给省名写 `#3c4150`、`opacity 0.85`、无描边，
 *    而画布是**白字 + 3px 深色描边** —— 用户实测“导出的图里文本显示效果很差”。
 *    字号 / 颜色 / 描边 / 字重全部取同一份常量，两处不会再各说各话。
 */
function svgLabelTextStyle(style, extra = {}) {
  const stroke = style.stroke || {};
  return {
    fill: style.color,
    'font-size': style.fontSize,
    'font-family': exportFamilyOf(style),
    'font-weight': style.weight || 'normal',
    'text-anchor': 'middle',
    'dominant-baseline': 'middle',
    ...(stroke.enabled
      ? {
        stroke: stroke.color,
        'stroke-width': stroke.width,
        'stroke-linejoin': 'round',
        // 先描边后填字：与画布 `drawStyledLabel` 的顺序一致（否则字被描边吃掉一半）
        'paint-order': 'stroke',
      }
      : {}),
    ...extra,
  };
}

/**
 * 地形注记的**保留走廊**（世界坐标；与画布 `terrainReserveBoxes` 同一口径）。
 *
 * 导出里地形注记在排布**之后**才出字，所以必须先把它的位置占住 ——
 * 否则省名/城镇名会压在山系名上（画布侧 2026-10-27 已按同一条口径排布）。
 * 沿路径只占中点附近一段（≈ 字宽），不是整条脊线。
 */
function terrainReserveWorldBoxes(labels, style) {
  const out = [];
  const fs = Number(style && style.fontSize) || 14;
  const pad = fs * 0.7;
  for (const lb of (Array.isArray(labels) ? labels : [])) {
    const name = String((lb && lb.name) || '').trim();
    const pts = (Array.isArray(lb && lb.points) ? lb.points : [])
      .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (!name || !pts.length) continue;
    if (lb.kind === 'plain' || pts.length < 2) {
      const m = exportLabelMeasure(name, { style });
      out.push({
        x0: pts[0].x - m.w / 2 - pad, y0: pts[0].y - m.h / 2 - pad,
        x1: pts[0].x + m.w / 2 + pad, y1: pts[0].y + m.h / 2 + pad,
      });
      continue;
    }
    const mid = pts[Math.floor(pts.length / 2)];
    const textW = Math.max(24, exportLabelMeasure(name, { style }).w - 6);
    const win = slicePathAroundPoint(pts, mid, textW * 1.4);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of win) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (!Number.isFinite(minX)) continue;
    out.push({ x0: minX - pad, y0: minY - pad, x1: maxX + pad, y1: maxY + pad });
  }
  return out;
}

// ── 导出用河流几何（2026-11-27）────────────────────────────────────────────
// 画布上的河由 `scenario/layers/features.js` 画；SVG 导出此前**一条河身都没有**
// （只有河名）——“导出 = 你看到的那张图”在这里断了一环。这里复用同一份几何链：
//   river.points → Catmull-Rom 平滑 → 接尾巴 → 汇流焊接（与 drawRiverPathsLayer 同序），
//   宽度走 `utils/rivers.js#riverMouthWorldWidth`（唯一换算）。
// 固定分辨率图不做画布的“屏幕像素下限”（那是缩小时不消失的兜底），改用世界单位硬下限
// 0.4（与画布 RIVER_WORLD_FLOOR 同值），保证 4K 下细支流仍然可见。
const RIVER_EXPORT_CHUNKS = 6;
const RIVER_EXPORT_WORLD_FLOOR = 0.4;

// ── 导出用道路 / 聚落（2026-12-02，补“剧本侧出图闭环”的最后一环）──────────────
// 画布上道路由 `scenario/layers/features.js#drawRoutesLayer` 画、聚落由 `drawBurgsLayer` 画；
// 导出此前只有河与文字，没有这两层。口径：
//   · 道路用 close 档（roads + trails + searoutes）—— 4K 成品是印刷档，不该只留一半干道；
//     海路按陆地掩膜切段（与画布同一条），不让白虚线横穿大陆。
//   · 聚落点：首都星标全出；非首都只出人口 ≥20 的（与画布 near 档同阈值），
//     否则 617 个点会把图面糊成白芝麻（画布就是因为这个做的节流）。
const EXPORT_ROUTE_TIER = 'close';
const EXPORT_BURG_MIN_POP = 20;
const BURG_EXPORT_DOT_WORLD = 2.2;    // 城镇点半径（世界单位；2× 下 ≈4.4px）
const BURG_EXPORT_STAR_WORLD = 4.4;   // 首都星标外半径（世界单位；2× 下 ≈8.8px）

/** 道路样式：自带样式优先，否则按 group 取默认（与画布 `drawRoutesLayer` 同序） */
function routeStyleOf(r) {
  if (r && r.color) {
    return { color: r.color, width: Number(r.width) || 1, dash: r.dash || null, alpha: 0.95 };
  }
  return ROUTE_STYLES[(r && r.group) || 'roads'] || ROUTE_STYLES.roads;
}

/** 海路只画在海面：按陆地掩膜把折线切成若干段（与画布同一个判定：中点落在陆地上就断开） */
function seaRouteRuns(points, mask) {
  if (!mask || !Array.isArray(points) || points.length < 2) return [points];
  const runs = [];
  let cur = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const mx = (points[i - 1].x + points[i].x) / 2;
    const my = (points[i - 1].y + points[i].y) / 2;
    if (mask.lookup(mx, my)) {
      if (cur.length >= 2) runs.push(cur);
      cur = [points[i]];
    } else {
      cur.push(points[i]);
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

/** 首都星标（10 点，外半径 r、内半径 0.42r；与画布 `drawCapitalStar` 同形） */
function starPolygonPoints(x, y, r) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.42;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${Math.round((x + Math.cos(a) * rad) * 100) / 100},${Math.round((y + Math.sin(a) * rad) * 100) / 100}`);
  }
  return pts.join(' ');
}

function riverGeometryForExport(rivers, terrain) {
  const list = (rivers || []).filter((r) => r && Array.isArray(r.points) && r.points.length >= 2);
  if (!list.length) return [];
  let widthMax = 0;
  for (const r of list) {
    const w = Number(r.width);
    if (Number.isFinite(w) && w > widthMax) widthMax = w;
  }
  const items = list.map((r) => {
    const pts = r.points.map((p) => ({ x: p.x, y: p.y }));
    return { river: r, curve: pts.length >= 3 ? catmullRomPoints(pts, 6) : pts };
  });
  if (items.length > 1) {
    // 与画布同序：先接尾巴、再焊接（反了会把刚切好的断面又拉出一小段交叉）
    const wrappers = items.map((it, i) => ({
      id: i + 1, discharge: Number(it.river.width) || 0, points: it.curve,
    }));
    snapRiverTails(wrappers, { spacing: 8 });
    weldRiverJunctions(wrappers, { spacing: 8 });
    for (let i = 0; i < items.length; i++) items[i].curve = wrappers[i].points;
  }
  // 裁到海岸线（与画布同一条 clipPolylineToCoast / 同一 MOUTH_OVERSHOOT）：
  // 真实 415 省项目实测 573 条生成河 267 条尾巴出陆（中位 2.77 世界单位），不裁就是“河捅进海”。
  // 画布为“可选中/可删”保留整条都在水里的河；导出是成品图，直接丢弃（海里的河不该出现在图上）。
  const landMask = buildLandMask(terrain || []);
  const clipped = [];
  for (const it of items) {
    const res = clipPolylineToCoast(it.curve, landMask.lookup, { keepOvershoot: MOUTH_OVERSHOOT });
    if (res.dropped || res.points.length < 2) continue;
    it.curve = res.points;
    clipped.push(it);
  }
  for (const it of clipped) {
    const mouth = Math.max(RIVER_EXPORT_WORLD_FLOOR, riverMouthWorldWidth(it.river, { widthMax }));
    it.mouth = mouth;
    it.head = Math.max(RIVER_EXPORT_WORLD_FLOOR * 0.75, mouth * 0.22);
  }
  return clipped;
}

export function useScenarioExport({
  store, baseMap, timeline, currentEra, currentYear, diffMode, provinceNames, layerFlags,
  // 地形底图快照（2026-10-27）：ScenarioMap 提供，返回 `{kind, raster, isobaths, coasts}` 或 null。
  // 为什么要注入而不是在这里重建：栅格/等深线的生成函数（`getRaster` / `getSeaDetail`）都在组件里，
  // 复制一份就是"改一处另两处不变"。导出只消费它给出的**同一份**结果。
  exportTerrain,
  // 徒海岸/浅滩几何（2026-10-28）：与 `exportTerrain` 分开 —— 政治模式下也要浅滩带，
  // 但那时**不该**为了导出而生成栅格（`getRaster` 是有成本的）。这里只取几何。
  exportSea,
}) {
  const exportStatus = ref('');

  function setStatus(msg, ms = 4000) {
    exportStatus.value = msg;
    if (ms > 0) setTimeout(() => { if (exportStatus.value === msg) exportStatus.value = ''; }, ms);
  }

  // ⚠️ 这里原先有个 `centroid()`（算术平均）只服务省名落点 —— 已删除：
  //    落点改为 `ringAreaCentroid`（面积加权，与画布同口径）。算术平均会把长条省的名字拽偏，
  //    而且两份"形心"实现就是下一个“改一处另一处不变”。

  /**
   * 构建**指定剧本 / 指定日期**的 SVG（省略 era/date/year 时 = 当前时间轴状态）。
   * 画布逻辑与 ScenarioMap.render 对齐：底色 → 省份 → EU4 斜线 → 边界 → 名称 → 标签/标记 → 图例。
   *
   * 🔴 2026-10-02 参数化 `(era, year)`（逐年切片导出要用）：此前它只读注入的
   *    `currentEra`/`currentYear` 两个 ref → 想导出“另一年”只能先改时间轴游标再导出
   *    （批量出帧会边导边动用户的时间轴，且无法并行/回放）。参数化后**帧序列与当前游标无关**。
   *    默认值保持原行为（不传 = 当前），既有调用与用例一行不改。
   * 🔴 2026-10-05 再加 `date`（月日精度）：同一年内 6 月前后归属不同，只给年份
   *    会把“1444-11-11”导成“1444-01-01”的状态（图与时间点不符）。
   *    **`date` 优先，`year` 仅作兼容**（裸年份 = 该年 1 月 1 日）。
   */
  function buildScenarioSVG({ legend = true, title = true, scaleBar = true, grid = true, era, date: dateOpt, year: yearOpt } = {}) {
    const tl = timeline.value;
    if (!tl || !tl.scenarios.length) throw new Error('没有剧本可导出');
    const k = Number.isInteger(era) ? era : currentEra.value;
    const at = dateOpt
      ? { y: dateOpt.y, m: dateOpt.m ?? null, d: dateOpt.d ?? null }
      : (Number.isFinite(yearOpt) ? { y: yearOpt, m: null, d: null } : currentYear.value);
    if (!(k >= 0 && k < tl.scenarios.length)) throw new Error(`剧本序号超出范围：${k}`);
    const s = tl.scenarios[k];
    const terrain = baseMap.value?.terrain || [];
    if (!terrain.length) throw new Error('当前底图没有省份多边形');
    // 2026-12-02：导出与画布共用同一张“共享交点表” —— 否则导出图里 5000 省的交点
    // 仍会出现 1–2px 透明洞（画布修了、SVG 没修 = 两套观感，这条线以前踩过）。
    buildRingPins(terrain);

    // 包围盒按**所有环**（含洞/飞地）算：只按主环算会把飞地裁掉一角
    const ringCache = terrain.map((p) => provinceRings(p)
      .map((r) => ({ kind: r.kind, points: ringPointsForRender(r) }))
      .filter((r) => r.points && r.points.length >= 3));
    const polys = ringCache.flat().map((r) => r.points);
    const b = boundsOf(polys);
    const pad = 40;
    const W = Math.ceil((b.maxX - b.minX) + pad * 2);
    const H = Math.ceil((b.maxY - b.minY) + pad * 2);
    const tx = -b.minX + pad;
    const ty = -b.minY + pad;

    const flags = layerFlags ? layerFlags() : { labels: true, borders: true };
    const defs = [];
    const body = [];
    const hatchIds = {};

    // 外层平移（世界坐标 → SVG 用户坐标）
    body.push(`<g transform="translate(${Math.round(tx)},${Math.round(ty)})">`);

    // ── 地形底图（2026-10-27）：“导出 = 你看到的那张图”───────────────────────
    // `rasterLayer` 是 height/temp/prec 时，画布画的是**地形/专题底图**（省份只描边不填色）。
    // 底图本身是栅格（高度图逐格分带设色 + 海深渐变 + 山体阴影），矢量格式里只能内联位图
    // （与行星侧导出、参考底图同一手法）；等深线/海岸线是**几何**，就画成矢量 `<path>`
    // —— 比位图清晰，也不会因为导出分辨率不同而糊成一片。
    const terrainSnap = (flags.terrainBg && typeof exportTerrain === 'function') ? exportTerrain() : null;
    if (terrainSnap) {
      const img = terrainSnap.raster;
      if (img && img.dataUrl) {
        body.push(svgImageEl(img.minX, img.minY, img.w, img.h, img.dataUrl, {
          preserveAspectRatio: 'none',
        }));
      }
      const isoD = (terrainSnap.isobaths || [])
        .map((ln) => svgPathD(ln, { closed: false })).filter(Boolean).join(' ');
      if (isoD) {
        body.push(svgPath(isoD, {
          fill: 'none', stroke: 'rgba(48, 96, 128, 0.20)', 'stroke-width': 0.6,
          'stroke-linejoin': 'round',
        }));
      }
      const coastD = (terrainSnap.coasts || [])
        .map((ln) => svgPathD(ln, { closed: false })).filter(Boolean).join(' ');
      if (coastD) {
        body.push(svgPath(coastD, {
          fill: 'none', stroke: 'rgba(44, 92, 122, 0.45)', 'stroke-width': 1.7,
          'stroke-linejoin': 'round',
        }));
      }
    }

    // 参考底图（数据 URL 直接内联，SVG 光栅化时无需外部资源）
    // A7：几何统一走 `refImageSvgGroup`（象限索引 → 90° 步进 / flipH / 宽高互换），
    // 与行星侧导出、与画布绘制**同一份实现**；此前这里把 rotation 当弧度换算
    //（`* 180/π`），转 1 次会导出成 57°。
    // ⚠️ 既存事实：剧本侧画布（ScenarioMap）**当前不渲染参考图**，这里导出属"导出的东西
    //    画布上看不见"。保留该能力（底图是用户自备素材，导出带上更有用），但不对齐画布 ——
    //    若日后 ScenarioMap 加上参考图渲染，必须改回"读同一个来源"。
    const refs = baseMap.value?.referenceImages || [];
    for (const r of refs) {
      const g = refImageSvgGroup(r);
      if (g) body.push(g);
    }

    // 网格
    if (grid) {
      const step = 100;
      const g = [];
      for (let x = Math.ceil(b.minX / step) * step; x <= b.maxX; x += step) {
        g.push(`M ${x} ${Math.round(b.minY)} L ${x} ${Math.round(b.maxY)}`);
      }
      for (let y = Math.ceil(b.minY / step) * step; y <= b.maxY; y += step) {
        g.push(`M ${Math.round(b.minX)} ${y} L ${Math.round(b.maxX)} ${y}`);
      }
      body.push(svgPath(g.join(' '), {
        fill: 'none', stroke: '#243449', 'stroke-width': 1, opacity: 0.55,
      }));
    }

    // ── 海面浅滩带（2026-10-28，补 §3.1 欠账）───────────────────────────────
    // 画布的海面不是一块死蓝：近岸有一圈青绿浅滩（SP-1025 阶段 0）。导出此前只有
    // `SEA_FILL` 平涂 —— 同一张图屏幕上有层次、导出成平片。
    // 做法：沿**海岸线几何**画一条宽描边（靠陆那一半随后被省填充盖住，露出来的就是浅滩），
    // 填充之后再补一条细海岸线。几何与画布同一份（`getSeaDetail`），不另算距离场。
    const seaSnap = (!terrainSnap && typeof exportSea === 'function') ? exportSea() : null;
    const coastD = ((seaSnap && Array.isArray(seaSnap.coasts)) ? seaSnap.coasts : [])
      .map((ln) => svgPathD(ln, { closed: false })).filter(Boolean).join(' ');
    if (coastD) {
      body.push(svgPath(coastD, {
        fill: 'none',
        stroke: 'rgba(150, 205, 214, 0.55)',
        'stroke-width': 9,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }));
    }

    // 省份填充 + EU4 斜线占领
    // 🔴 2026-10-01“导出与画布同源”三件事：
    //   ① 多环省份要把**所有环**拼进一条 path + `fill-rule="evenodd"` —— 旧实现只画
    //      `prov.points`（主环），洞会被填实、飞地直接丢（画布走 `traceProvincePath` + evenodd）。
    //   ② 海域（`kind === 'sea'`）用 `SEA_FILL` —— 旧实现照样按归属上色/回落灰，
    //      导出图里水陆分不开（画布在 `getProvinceColor` 里**最先**判海域）。
    //   ③ 网格派生的环走 `ringPointsForRender`（与画布同一条 Chaikin 规则）。
    //   ④ 地形底图模式下**不填省色**（`!terrainSnap`）：画布在 rasterLayer=height/temp/prec 时
    //      也是 `drawProvinces({ fills:false })` —— 否则地形被色块盖住（用户原话“看不出地形”）。
    //      省界仍在后面的 `flags.borders` 段里画 → 这张图是“地形 + 省界 + 文字”。
    for (let i = 0; i < terrain.length && !terrainSnap; i++) {
      const prov = terrain[i];
      const rings = ringCache[i];
      if (!rings.length) continue;
      const d = rings.map((r) => svgPathD(r.points, { closed: true })).filter(Boolean).join(' ');
      if (!d) continue;

      // 海域不参与势力归属（海不是谁的领土）→ 画水面，且不参与斜线占领
      if (rings[0].kind === 'sea') {
        body.push(svgPath(d, { fill: SEA_FILL, 'fill-rule': 'evenodd', stroke: 'none' }));
        continue;
      }

      // 与画布同规则：EU4 斜线占领时底色=旧主；其他模式底色=当前实际持有者
      const ref = (diffMode.value === 'eu4' && isStriped(tl, k, prov.id, at))
        ? { owner: tl.scenarios[k - 1].ownership?.[prov.id], era: k - 1 }
        : currentOwnerRef(tl, k, prov.id, at);
      const col = polityColor(tl.scenarios[ref.era], ref.owner);
      body.push(svgPath(d, { fill: col, 'fill-rule': 'evenodd', 'fill-opacity': 0.72, stroke: 'none' }));

      if (diffMode.value === 'eu4' && isStriped(tl, k, prov.id, at)) {
        const newCol = polityColor(s, s.ownership?.[prov.id]);
        if (!hatchIds[newCol]) {
          const r = hatchPatternDef(newCol, { id: `occ-${Object.keys(hatchIds).length}` });
          hatchIds[newCol] = r.id;
          defs.push(r.def);
        }
        body.push(svgPath(d, { fill: `url(#${hatchIds[newCol]})`, 'fill-rule': 'evenodd', stroke: 'none' }));
        body.push(svgPath(d, {
          fill: 'none', stroke: newCol, 'stroke-width': 1.4, 'stroke-linejoin': 'round',
        }));
      } else if (diffMode.value === 'outline' && k > 0 && (tl.eraChg[k]?.changed || []).includes(prov.id)) {
        body.push(svgPath(d, {
          fill: 'none', stroke: '#ffffff', 'stroke-width': 2, 'stroke-linejoin': 'round',
        }));
      }
    }

    // 海岸线：浅滩带之上补一条细线（与画布 1.1px 海岸线同口径；地形底图模式已在上面画过）
    if (coastD && !terrainSnap) {
      body.push(svgPath(coastD, {
        fill: 'none', stroke: 'rgba(44, 92, 122, 0.5)', 'stroke-width': 1.1, 'stroke-linejoin': 'round',
      }));
    }

    // 边界：陆地省界（实线）+ 海域海界（淡虚线 —— 与画布 `SEA_EDGE` 同一约定，水陆一眼可分）
    if (flags.borders !== false) {
      const landDs = [], seaDs = [];
      for (const rings of ringCache) {
        for (const r of rings) {
          const d = svgPathD(r.points, { closed: true });
          if (!d) continue;
          (r.kind === 'sea' ? seaDs : landDs).push(d);
        }
      }
      if (landDs.length) {
        body.push(svgPath(landDs.join(' '), {
          // 🔴 2026-10-17 第七修：与**画布同口径**（`ScenarioMap` 的 `PROVINCE_BORDER_PX` /
          //    不透明 `BORDER_COLOR`）。以前这里是 0.6px + opacity 0.6，而画布同一轮
          //    也改成了"不透明 1.1px"—— 不同步就是"导出图比画布淡一半"那种
          //    "两处各写一份"的老毛病（本项目在这上面栽过多次）。
          fill: 'none', stroke: BORDER_COLOR, 'stroke-width': 0.9, opacity: 1,
        }));
      }
      if (seaDs.length) {
        body.push(svgPath(seaDs.join(' '), {
          fill: 'none', stroke: SEA_EDGE, 'stroke-width': 0.9, 'stroke-dasharray': '6 4', opacity: 0.85,
        }));
      }
    }

    // ── 道路 / 航路（2026-12-02）─────────────────────────────────────────────
    // 层序与画布一致：省界之上、河流之下。海路先画深色底衬、再画浅色虚线（画布同一条）。
    if (flags.routes !== false) {
      const routes = baseMap.value?.routes || [];
      if (routes.length) {
        const arterialLen = arterialLengthThreshold(routes, EXPORT_ROUTE_TIER);
        const needMask = routes.some((r) => r && r.group === 'searoutes');
        const landMask = needMask ? buildLandMask(terrain) : null;
        for (const r of routes) {
          if (!shouldDrawRoute(r, EXPORT_ROUTE_TIER, arterialLen)) continue;
          const st = routeStyleOf(r);
          const isSea = r.group === 'searoutes';
          for (const run of seaRouteRuns(r.points, isSea ? landMask : null)) {
            const d = svgPathD(run, { closed: false });
            if (!d) continue;
            const dash = (st.dash && st.dash.length) ? st.dash.join(' ') : undefined;
            if (isSea) {
              body.push(svgPath(d, {
                fill: 'none', stroke: 'rgba(16, 44, 64, 1)', 'stroke-width': st.width + 1.7,
                'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.38,
              }));
            }
            body.push(svgPath(d, {
              fill: 'none', stroke: st.color, 'stroke-width': Math.max(0.35, Number(st.width) || 0.9),
              'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: st.alpha,
              'stroke-dasharray': dash,
            }));
          }
        }
      }
    }

    // ── 河流（2026-11-27）─────────────────────────────────────────────────────
    // 画布把河画在省界之上、文字之下（ScenarioMap 的 drawRiversLayer / drawRiverPathsLayer）；
    // 导出按同一层序插在这里。几何与宽度都走上面的唯一实现，不在 SVG 侧另算一套。
    // 逐段描边（不是一条整河一个线宽）：源头细、河口粗；圆帽接缝，不靠 fill 多边形（会自交出洞）。
    if (flags.rivers !== false) {
      for (const it of riverGeometryForExport(baseMap.value?.rivers || [], terrain)) {
        const curve = it.curve;
        if (!curve || curve.length < 2) continue;
        const chunks = Math.max(1, Math.min(RIVER_EXPORT_CHUNKS, curve.length - 1));
        for (let c = 0; c < chunks; c++) {
          const i0 = Math.floor((c * (curve.length - 1)) / chunks);
          const i1 = Math.floor(((c + 1) * (curve.length - 1)) / chunks);
          if (i1 <= i0) continue;
          const width = it.head + (it.mouth - it.head) * ((c + 0.5) / chunks);
          const d = svgPathD(curve.slice(i0, i1 + 1), { closed: false });
          if (!d) continue;
          body.push(svgPath(d, {
            fill: 'none', stroke: RIVER_DRAW_COLOR, 'stroke-width': Math.max(0.25, width),
            'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          }));
        }
      }
    }

    // ── 聚落点（2026-12-02）─────────────────────────────────────────────────
    // 与画布 `drawBurgsLayer` 同形：首都星标第二遍压在普通城镇之上；普通点按规模给半径/颜色。
    // 导出不因“图面太小”隐藏首都；非首都按人口阈值节流（与画布 near 档同阈值 20）。
    if (flags.burgs !== false) {
      const burgs = baseMap.value?.burgs || [];
      const caps = [];
      for (const b of burgs) {
        if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
        if (b.capital) { caps.push(b); continue; }
        if (Number(b.population || 0) < EXPORT_BURG_MIN_POP) continue;
        const sz = burgSizeOf(b);
        body.push(svgCircleEl(b.x, b.y, BURG_EXPORT_DOT_WORLD * (sz.radius / 3.5), {
          fill: sz.color, opacity: 0.62,
        }));
      }
      for (const b of caps) {
        body.push(`<polygon points="${starPolygonPoints(b.x, b.y, BURG_EXPORT_STAR_WORLD)}" `
          + `fill="#ffd700" stroke="rgba(20,24,34,0.65)" stroke-width="0.6"/>`);
      }
    }

    // ── 文字层：省名 / 势力名 /（可选）城镇名 / 河流名 ──────────────────────
    // 🔴 2026-10-26：四档标签改成**与画布同一份避让排布**（`utils/labelLayout.js`）。
    //    旧实现是四个独立循环各画各的 —— 真实 415 省项目整图导出时省名互相压成一团。
    //    现在先收集候选（屏幕/世界坐标同一量纲：SVG 用户空间 = 世界单位），
    //    由 `layoutLabels` 统一决定放不放得下，再统一出 `<text>`。
    const labelCands = [];
    // 省名（跳过无名 / 自动占位名）
    // 🔴 2026-10-25：占位名判据补上**司天自己的默认名**（`新省份 35`）——
    //    真实 415 省项目里 415 条全是它，旧过滤只认 `Province N` / `feature_`，
    //    于是导出图上糊满 "新省份 35"（这正是“文本显示效果很差”的主因）。
    //    落点用**面积加权形心**（与画布 `ringAreaCentroid` 同口径）。
    // 2026-11-29（档位互斥）：整图导出 = 画布适屏档（ratio≈1.5）→ 只出势力名；
    // 省名只在省名档（ratio≤0.55）出，整图导出永远不是那一档。这里不再硬塞省名，
    // 否则导出图和画布是两套图层叠在一起（要省名得等“区域导出”，未做）。
    if (flags.labels !== false && flags.provinceNames !== false && polityLabelTier(1) === 'province') {
      for (let i = 0; i < terrain.length; i++) {
        const prov = terrain[i];
        const nm = prov.name || provinceNames.value?.[prov.id];
        if (!nm || isPlaceholderProvinceName(nm)) continue;
        const r0 = ringCache[i][0];
        if (!r0 || r0.kind === 'sea') continue;
        const { cx, cy } = ringAreaCentroid(r0.points);
        if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
        labelCands.push({
          kind: 'province', text: nm, x: cx, y: cy, style: PROVINCE_LABEL_STYLE,
          placements: AREA_LABEL_PLACEMENTS,
        });
      }
    }

    // 势力名（A8）：**与画布同一份判定**（`utils/scenarioLabels.js`）——
    // 整图导出等价于画布缩到“全球可见”那一档（`polityLabelTier(1)` → 中档 = 势力名）。
    // 此前 SVG **完全没有这一层**：真实数据 21 个省份名里 20 个是 FMG 的 `Province N`，
    // 会被上面那条过滤器整片跳过 → 导出的图一个字都没有（"拿 SVG 当版图"最致命的一条）。
    // 2026-12-01：势力名在画布上归 `showPolityLabels` 管（与 `showLabels` 是两层）。
    // 导出此前不看这个开关 → 关掉势力名后导出图里仍有国名，两套图层各说各话。
    const labels = flags.polityLabels === false ? [] : collectScenarioLabels({
      provinces: terrain.map((prov, i) => ({
        id: prov.id, name: prov.name,
        rings: ringCache[i][0] ? [ringCache[i][0]] : [],
      })),
      tier: polityLabelTier(1),
      scale: 1,                                  // SVG 用户空间 = 世界单位（≈ 1 屏幕像素/世界单位）
      ownerRefOf: (pid) => ((diffMode.value === 'eu4' && isStriped(tl, k, pid, at))
        ? { owner: tl.scenarios[k - 1]?.ownership?.[pid], era: k - 1 }
        : currentOwnerRef(tl, k, pid, at)),
      polityOfEra: (era, owner) => tl.scenarios[era]?.polities?.find((p) => p.id === owner) || null,
    });
    for (const lb of labels) {
      if (lb.kind !== 'polity') continue;        // 省名按档位不再收进候选（整图 = 势力名档）
      // 2026-10-27：与画布同一条“领土面积 → 字号”口径（EU4 参考图），
      // 上限 = 地图宽度的 10%，所以同一张大图在画布和导出里的相对大小一致。
      let style = POLITY_LABEL_STYLE;
      if (Number.isFinite(lb.area) && lb.area > 0) {
        const cap = Math.max(24, Math.min(120, W * 0.06));
        const fs = Math.max(20, Math.min(cap, Math.sqrt(lb.area) * 0.32));
        style = { ...POLITY_LABEL_STYLE, fontSize: fs };
      }
      // C2（2026-10-29）：与画布**同一份决策**（`planPolityShape`）—— 沿领土主轴转 + 超宽折两行。
      // SVG 用户空间 = 世界单位（scale 1），所以领土近似宽度直接 sqrt(面积) × 0.92。
      const shape = planPolityShape({
        text: lb.text,
        fontSize: style.fontSize,
        maxWidthPx: Math.sqrt(Math.max(1, lb.area || 0)) * 0.92,
        axis: lb.axis,
        elongation: lb.elongation,
      });
      labelCands.push({
        kind: 'polity', text: lb.text, x: lb.x, y: lb.y, style,
        lines: shape.lines,
        rotate: shape.rotate,
      });
    }

    // 剧本标签 / 标记（2026-10-25：与画布共用 `mapTextStyles`，不再各写一套颜色/字号/描边）
    for (const lb of (s.labels || [])) {
      body.push(svgTextEl(lb.x, lb.y, lb.text || '', svgTextAttrsFromStyle(scenarioLabelTextStyle(lb), {
        // 画布地名是“左上角锚点”；导出必须同锚点，否则整体偏半个字宽
        'text-anchor': 'start',
        'dominant-baseline': 'alphabetic',
      })));
    }
    for (const mk of (s.markers || [])) {
      body.push(svgCircleEl(mk.x, mk.y, 4, { fill: mk.color || '#f6ad55', stroke: '#1a2a3a', 'stroke-width': 1 }));
      if (mk.name) {
        body.push(svgTextEl(mk.x, mk.y + 9, mk.name, svgTextAttrsFromStyle(markerLabelTextStyle(mk), {
          'text-anchor': 'middle',
          'dominant-baseline': 'middle',
        })));
      }
    }

    // 城镇名 / 河流名（2026-10-25）：与画布共用分级与样式。
    // 导出是"出版档"：只标首都 + 流量前 12 的河 —— 617 个城镇名会把成品图糊满。
    // ⚠️ 默认关闭（`placeNames` 为 false）：FMG 导入的自动地名多为英文，中文地图上会突然冒出
    //    "Scorcreden / Navarak" 这类标注。用户要时在“图层 → 自动地名”打开。
    //    默认关闭 → 只认显式 true（其它调用方不传 flags 时也不会偷偷带上）。
    if (flags.labels !== false && flags.placeNames === true) {
      const bm = baseMap.value || {};
      for (const lb of collectBurgLabels(bm.burgs || [], { tier: EXPORT_BURG_TIER })) {
        labelCands.push({
          kind: lb.capital ? 'capital' : 'town',
          text: lb.name,
          x: lb.x, y: lb.y,
          style: burgLabelTextStyle({ capital: lb.capital }),
          placements: [
            { mode: 'right', gap: 7 }, { mode: 'left', gap: 7 },
            { mode: 'above', gap: 7 }, { mode: 'below', gap: 9 },
          ],
          obstacles: [{ x0: lb.x - 6, y0: lb.y - 6, x1: lb.x + 6, y1: lb.y + 6 }],
        });
      }
      for (const lb of collectRiverLabels(bm.rivers || [], { tier: EXPORT_RIVER_TIER })) {
        labelCands.push({
          kind: 'river',
          text: lb.name,
          x: lb.x, y: lb.y,
          style: riverLabelTextStyle(),
          placements: [{ mode: 'above', gap: 5 }, { mode: 'below', gap: 5 }],
          // 河名沿河（2026-10-27）：排布只决定"放在哪一段河道附近"，落字沿折线排
          path: lb.path || null,
        });
      }
    }

    // 统一排布 + 出字：放不下的**不画**（参考图的制图惯例；与画布同一份规则与优先级）
    const placedLabels = layoutLabels(labelCands, {
      measure: exportLabelMeasure,
      bounds: { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY },
      pad: 2,
      // 地形注记的走廊先占位（世界坐标）—— 它们在下面才出字，但位置已经定了
      reserve: flags.terrainNames !== false
        ? terrainReserveWorldBoxes(baseMap.value?.terrainLabels, terrainLabelTextStyle())
        : [],
    });
    for (const p of placedLabels) {
      const attrs = svgLabelTextStyle(p.style);
      // 河名沿河（2026-10-27）：与画布**同一套几何** —— 把排布给的落点投到河道上、只取两侧一段、
      // 再逐字 rotate（SVG 没有沿路径文字）。字排不全（河太短/弯太急）就退回水平字：
      // 缺字的名字比横排更难读（与画布同一条兜底）。
      if (p.kind === 'river' && Array.isArray(p.path) && p.path.length >= 2) {
        const chars = Array.from(String(p.text || ''));
        const letterSpacing = 2;
        const measureCh = (ch) => Math.max(1, exportLabelMeasure(ch, { style: p.style }).w - 6);
        const textWidth = chars.reduce((acc, ch) => acc + measureCh(ch), 0)
          + letterSpacing * Math.max(0, chars.length - 1);
        const win = slicePathAroundPoint(p.path, { x: p.cx, y: p.cy }, textWidth * 1.6);
        const riverLayout = layoutTextAlongPath(p.text, win, {
          fontSize: Number(p.style && p.style.fontSize) || 10,
          letterSpacing,
          maxTiltDeg: 65,
          measure: measureCh,
        });
        if (riverLayout.ok && riverLayout.placed.length === chars.length) {
          for (const pc of riverLayout.placed) {
            // 抬离河道中线（导出 1 世界单位 ≈ 1px，3 单位与画布 7px@zoom1.4 同量级）
            const ox = pc.x + Math.sin(pc.angle) * RIVER_NAME_OFFSET;
            const oy = pc.y - Math.cos(pc.angle) * RIVER_NAME_OFFSET;
            body.push(svgTextEl(ox, oy, pc.ch, {
              ...attrs,
              transform: `rotate(${(pc.angle * RAD_TO_DEG).toFixed(2)} ${ox.toFixed(2)} ${oy.toFixed(2)})`,
            }));
          }
          continue;
        }
      }
      // C2（2026-10-29）：多行 / 沿主轴旋转 —— 与画布同一份决策（`planPolityShape` 给的 lines/rotate）。
      // 逐行出 `<text>`（比 tspan 简单，且排版盒子与画布一致：行高 1.12em）。
      const lines = Array.isArray(p.lines) && p.lines.length ? p.lines : null;
      const rot = Number(p.rotate) || 0;
      const lineH = (Number(p.style && p.style.fontSize) || 20) * 1.12;
      const rotAttr = rot ? `rotate(${(rot * RAD_TO_DEG).toFixed(2)} ${p.cx.toFixed(2)} ${p.cy.toFixed(2)})` : null;
      if (lines && lines.length > 1) {
        lines.forEach((ln, li) => {
          const yy = p.cy + (li - (lines.length - 1) / 2) * lineH;
          body.push(svgTextEl(p.cx, yy, ln, rotAttr ? { ...attrs, transform: rotAttr } : attrs));
        });
      } else {
        body.push(svgTextEl(p.cx, p.cy, p.text, rotAttr ? { ...attrs, transform: rotAttr } : attrs));
      }
    }

    // ── 地形注记（2026-10-27）：山系/海域沿走向、平原落点横排 ──────────────────
    // 数据与画布同一份（`baseMap.terrainLabels`）、样式同一份（`terrainLabelTextStyle`）、
    // 几何同一份（`layoutTextAlongPath`）—— 不接这一步就是“画布上有山名、导出图上没有”，
    // 用户导出的成品地形图会白导一次。沿路径的字在 SVG 里是**逐字 `<text>` + rotate**
    // （SVG 1.1 没有"沿路径文字"，与画布逐字 rotate 同一口径）。
    if (flags.terrainNames !== false) {
      const tStyle = terrainLabelTextStyle();
      const tAttrs = svgLabelTextStyle(tStyle);
      const measureCh = (ch) => Math.max(1, exportLabelMeasure(ch, { style: tStyle }).w - 6);
      for (const lb of (baseMap.value?.terrainLabels || [])) {
        const nm = String((lb && lb.name) || '').trim();
        if (!nm) continue;
        const kind = lb.kind === 'sea' ? 'sea' : (lb.kind === 'plain' ? 'plain' : 'range');
        const pts = (lb.points || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
        if (pts.length < (kind === 'plain' ? 1 : 2)) continue;
        // 平原：点注记，横排落在那个点上
        if (kind === 'plain') {
          body.push(svgTextEl(pts[0].x, pts[0].y, nm, tAttrs));
          continue;
        }
        const letterSpacing = kind === 'sea' ? 6 : 2;
        const layout = layoutTextAlongPath(nm, pts, {
          fontSize: tStyle.fontSize,
          letterSpacing,
          maxTiltDeg: 70,
          measure: measureCh,
        });
        if (layout.ok && layout.placed.length === Array.from(nm).length) {
          for (const pc of layout.placed) {
            body.push(svgTextEl(pc.x, pc.y, pc.ch, {
              ...tAttrs,
              // 绕自身中心转（SVG 的 rotate(a cx cy)）→ 与画布 translate+rotate 等价
              transform: `rotate(${(pc.angle * RAD_TO_DEG).toFixed(2)} `
                + `${pc.x.toFixed(2)} ${pc.y.toFixed(2)})`,
            }));
          }
        } else {
          // 路径太短/太陡 → 退化为水平字（与画布同一条兜底：宁可横着，也别丢名字）
          const mid = pts[Math.floor(pts.length / 2)];
          body.push(svgTextEl(mid.x, mid.y, nm, tAttrs));
        }
      }
    }

    body.push('</g>');

    // 标题块（左上）
    if (title) {
      const { settled, total } = settledCount(tl, k, at);
      const lines = [
        `${s.name}`,
        `${tl.years[k].start} ~ ${tl.years[k].end} · 当前 ${formatDate(at)}`,
        `${baseMap.value?.name || baseMap.value?.id || ''} · ${terrain.length} 省`,
      ];
      if (k > 0) lines.push(`易主 ${total} 省 · 已落定 ${settled}`);
      body.push(svgRect(12, 12, 236, 20 + lines.length * 16, {
        fill: 'rgba(15,23,42,0.86)', stroke: '#334155', 'stroke-width': 1, rx: 6,
      }));
      lines.forEach((t, i) => {
        body.push(svgTextEl(24, 32 + i * 16, t, {
          fill: i === 0 ? '#e2e8f0' : '#94a3b8',
          'font-size': i === 0 ? 13 : 10,
          'font-family': 'Microsoft YaHei, sans-serif',
        }));
      });
    }

    // 图例（右上）：势力色 + 省数
    if (legend) {
      const rows = (s.polities || []).filter((p) => p && p.id);
      const occupied = {};
      for (const prov of terrain) {
        // 图例统计的是**当前实际持有者**（斜线占领态下底色是旧主，但归属已转移）
        const o = currentOwnerRef(tl, k, prov.id, at).owner;
        if (o) occupied[o] = (occupied[o] || 0) + 1;
      }
      const lw = 178;
      const lh = 20 + rows.length * 15;
      const lx = W - lw - 12;
      body.push(svgRect(lx, 12, lw, lh, {
        fill: 'rgba(15,23,42,0.86)', stroke: '#334155', 'stroke-width': 1, rx: 6,
      }));
      body.push(svgTextEl(lx + 12, 30, '势力', {
        fill: '#64748b', 'font-size': 10, 'font-family': 'Microsoft YaHei, sans-serif',
      }));
      rows.forEach((p, i) => {
        const y = 46 + i * 15;
        body.push(svgRect(lx + 12, y - 7, 9, 9, { fill: p.color || '#4a5568', rx: 2 }));
        body.push(svgTextEl(lx + 27, y, p.name || p.id, {
          fill: '#cbd5e1', 'font-size': 11, 'font-family': 'Microsoft YaHei, sans-serif',
        }));
        body.push(svgTextEl(W - 20, y, String(occupied[p.id] || 0), {
          fill: '#64748b', 'font-size': 10, 'font-family': 'Microsoft YaHei, sans-serif',
          'text-anchor': 'end',
        }));
      });
    }

    // 比例尺（左下，P0 制图要素）：
    //   剧本侧没有“真实公里”概念，这里用**世界单位**诚实标注；长度取全图跨度的 ~22%，
    //   再收敛到 1/2/5×10^n，保证换底图时读数好认。SVG 用户空间 = 世界单位，故长度直接可用。
    if (scaleBar) {
      const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
      const raw = span * 0.22;
      const pow = 10 ** Math.floor(Math.log10(raw));
      const norm = raw / pow;
      const nice = norm >= 5 ? 5 : (norm >= 2 ? 2 : 1);
      const barWorld = Math.max(1, nice * pow);
      const sx = 24;
      const sy = H - 28;
      body.push(svgRect(sx - 10, sy - 22, Math.max(170, barWorld + 120), 34, {
        fill: 'rgba(15,23,42,0.86)', stroke: '#334155', 'stroke-width': 1, rx: 6,
      }));
      body.push(`<line x1="${sx}" y1="${sy}" x2="${sx + barWorld}" y2="${sy}" stroke="#cbd5e1" stroke-width="2"/>`);
      body.push(`<line x1="${sx}" y1="${sy - 5}" x2="${sx}" y2="${sy + 5}" stroke="#cbd5e1" stroke-width="2"/>`);
      body.push(`<line x1="${sx + barWorld}" y1="${sy - 5}" x2="${sx + barWorld}" y2="${sy + 5}" stroke="#cbd5e1" stroke-width="2"/>`);
      body.push(svgTextEl(sx, sy - 10, `比例尺 ${Math.round(barWorld)} 单位`, {
        fill: '#94a3b8', 'font-size': 10, 'font-family': 'Microsoft YaHei, sans-serif',
      }));
    }

    const svg = serializeSvg({ width: W, height: H, background: EXPORT_OCEAN, defs, body });
    return { svg, width: W, height: H };
  }

  function safeName(s) {
    return String(s || 'scenario').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
  }

  async function exportScenarioSVG() {
    try {
      const { svg } = buildScenarioSVG();
      const tl = timeline.value;
      const k = currentEra.value;
      const name = `sitian-${safeName(tl.scenarios[k].name)}-${Math.round(currentYear.value)}-${stamp()}.svg`;
      if (window.sitianAPI?.saveTextFile) {
        const r = await window.sitianAPI.saveTextFile({
          text: svg, defaultName: name, kind: 'svg',
        });
        if (r?.success) setStatus(`已导出 SVG：${r.path}`);
        else if (r?.canceled) setStatus('已取消导出', 2000);
        else setStatus(`导出失败：${r?.error || '未知错误'}`);
      } else {
        // 浏览器回退
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        a.download = name;
        a.click();
        setStatus('已下载（浏览器回退模式）', 3000);
      }
      return { success: true };
    } catch (e) {
      setStatus(`导出失败：${e.message}`);
      return { success: false, error: e.message };
    }
  }

  // 单张 PNG 的“导出尺寸”档（2026-11-27）：'standard' = 历史行为（2×）；
  // '4k' = 成品**长边至少 3840 像素**（倍率按图幅包围盒自动算 —— 小图不会为了凑倍率而超采样）。
  // SVG 是矢量，不受这里影响；逐年切片的倍率在它自己的对话框里选。
  const EXPORT_LONG_EDGE = { standard: 0, '4k': 3840 };

  async function exportScenarioPNG(mode = 'standard') {
    try {
      const built = buildScenarioSVG();
      const { svg, width, height } = built;
      // 兼容旧调用：数字 = 直接当倍率（此前的 API 是 `exportScenarioPNG(2)`）
      const numeric = typeof mode === 'number' && mode > 0;
      const targetLongEdge = numeric ? 0 : (EXPORT_LONG_EDGE[mode] || 0);
      const scale = numeric ? mode : scaleForLongEdge(width, height, targetLongEdge, 2);
      const dataUrl = await rasterizeSvg(svg, scale);
      const outW = Math.round(width * scale);
      const outH = Math.round(height * scale);
      const tl = timeline.value;
      const k = currentEra.value;
      const name = `sitian-${safeName(tl.scenarios[k].name)}-${Math.round(currentYear.value)}-${stamp()}.png`;
      if (window.sitianAPI?.saveExportFile) {
        const r = await window.sitianAPI.saveExportFile({ dataUrl, defaultName: name });
        // 尺寸写进回执：选了“4K”却导出一张 2K 图时，用户要能从状态栏一眼看出来
        if (r?.success) setStatus(`已导出 PNG：${r.path}（${outW}×${outH}）`);
        else if (r?.canceled) setStatus('已取消导出', 2000);
        else setStatus(`导出失败：${r?.error || '未知错误'}`);
      } else {
        const a = document.createElement('a');
        a.href = dataUrl; a.download = name; a.click();
        setStatus('已下载（浏览器回退模式）', 3000);
      }
      return { success: true, width: outW, height: outH, scale };
    } catch (e) {
      setStatus(`导出失败：${e.message}`);
      return { success: false, error: e.message };
    }
  }

  // ===== 逐年切片（EU4 式帧序列）=====

  /** 目录名里的日期段：用与帧名同一套 token（负数年 `n` 前缀、无分隔符） */
  function dateSlug(frame) {
    return dateToken(frame?.date || { y: frame?.year, m: null, d: null });
  }

  /**
   * 构建整批切片帧（**不落盘**）：一次把每个“状态真的变了”的年份渲染成一张图。
   *
   * 为什么先整批构建再交给主进程写：主进程只该管“选目录 + 写文件”，渲染与几何
   * 在渲染层做一次就是一份实现。也让用例能拦在 IPC 这一层断言整批内容。
   *
   * @returns {Promise<{files:Array, manifest:Object, stats:Object, warnings:string[]}>}
   */
  async function buildSliceFrames({ png = false, scale = 2, onProgress, slicePoints, era = null, groupName = '' } = {}) {
    const tl = timeline.value;
    // 范围（2026-10-24）：`era` = 只出这一段；`null` = 当前剧本集的全部剧本。
    // 判定与过滤都在 `utils/scenarioSlices.collectSliceFrames`（唯一实现），这里只透传 ——
    // 否则对话框显示的帧数会和真正导出的帧数对不上（本仓已经因"同屏两个数字"踩过一次）。
    // 2026-10-25：`timeline` 本身已经是**当前剧本集**的范围（父级按组过滤），所以这里的
    // "all" = 本组全部，不是整个项目 —— manifest 里带上 groupName，外部工具才不会误读。
    const scopeEra = (era === null || era === undefined) ? null : Number(era);
    let model;
    try {
      // 帧索引只算一次（与对话框共用同一份判定）；书签帧默认必出 → 必须把切片点传进去，
      // 否则“我在对话框里看到 8 帧、导出来 5 帧”（书签帧被吞）= 同屏两个数字对不上
      model = collectSliceFrames(tl, slicePoints, { era: scopeEra });
    } catch (e) {
      throw new Error(`切片索引失败：${e.message}`);
    }
    const frames = model.frames;
    const scopeName = scopeEra === null ? '全部剧本' : `“${tl.scenarios[scopeEra]?.name || ('第 ' + (scopeEra + 1) + ' 段')}”`;
    if (!frames.length) throw new Error(`没有可导出的帧（${scopeName}没有剧本起点或易主日期）`);
    if (frames.length > MAX_SLICE_FRAMES) {
      throw new Error(`需要 ${frames.length} 帧（${scopeName}），超过上限 ${MAX_SLICE_FRAMES} —— `
        + '把范围切到“本剧本”、或先合并/精简剧本');
    }

    const warnings = [];
    const dates = changeDateStats(tl);
    if (dates.synthesized > 0) {
      warnings.push(`${dates.synthesized}/${dates.total} 个易主日期是**自动铺开的合成值**（未录入真实日期），`
        + '导出的是“按现有剧本推出来的时间轴”，不是史料');
    }
    if (dates.outOfRange.length) {
      warnings.push(`${dates.outOfRange.length} 个易主日期落在本剧本年代区间之外（帧仍会出，但日期本身该修）`);
    }
    if (dates.multiPerProvince.length) {
      warnings.push(`${dates.multiPerProvince.length} 个省在同一个剧本内多次易主 —— 每一次各出一帧`);
    }

    const files = [];
    let size = null;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (onProgress) onProgress(i + 1, frames.length, f);
      // 🔴 传 `date`（不是 year）：月日精度下同一年可能有多个帧状态，
      //    只给年份会让“1444-11-11”渲染成“1444-01-01”的状态（图与时间点不符）。
      const built = buildScenarioSVG({ era: f.era, date: f.date, year: f.year });
      if (!size) size = { width: built.width, height: built.height };
      if (png) {
        files.push({ name: sliceFrameName(i, f, 'png'), dataUrl: await rasterizeSvg(built.svg, scale) });
      } else {
        files.push({ name: sliceFrameName(i, f, 'svg'), text: built.svg });
      }
    }

    const s = tl.scenarios[Math.max(0, Math.min(frames[frames.length - 1].era, tl.scenarios.length - 1))];
    const manifest = {
      version: 1,
      kind: 'scenario-slices',
      generatedAt: new Date().toISOString(),
      baseMap: { id: baseMap.value?.id || '', name: baseMap.value?.name || '' },
      format: png ? 'png' : 'svg',
      scale: png ? scale : 1,
      frameSize: size,
      frameCount: frames.length,
      // 范围（2026-10-24）：`era` = 本剧本 / `all` = 全部剧本。交给外部工具的人要知道
      // 这批帧覆盖的是"整部编年史"还是"其中一段"（否则字幕/时间轴会对错段）
      scope: {
        mode: scopeEra === null ? 'all' : 'era',
        era: scopeEra,
        eraName: scopeEra === null ? '' : (tl.scenarios[scopeEra]?.name || ''),
        // 2026-10-25：scope=all 的含义已收窄为“**当前剧本集**的全部剧本”；
        // 清单里写明是哪一组，外部工具/字幕才不会把它当成整个项目的时间线。
        groupName: String(groupName || ''),
      },
      dateStats: {
        total: dates.total, explicit: dates.explicit, synthesized: dates.synthesized,
        outOfRange: dates.outOfRange.length,
      },
      // 每帧“哪一天 / 哪个剧本 / 哪些省易主 / 为什么存在”—— 交给外部 ffmpeg 或做字幕都要它
      frames: frames.map((f, i) => ({
        index: i + 1,
        file: files[i] ? files[i].name : '',
        // 月日精度：日期是主键，year 保留给只认年份的外部工具（ffmpeg 字幕模板等）
        date: { y: f.date?.y ?? f.year, m: f.date?.m ?? null, d: f.date?.d ?? null },
        dateText: formatDate(f.date),
        year: f.year,
        era: f.era,
        eraName: tl.scenarios[f.era]?.name || '',
        kind: f.kind,
        // 帧来源：bookmark（切片点，默认必出）/ era（剧本起点）/ change（易主）
        sources: Array.isArray(f.sources) ? f.sources.slice() : [],
        bookmarkIds: Array.isArray(f.bookmarkIds) ? f.bookmarkIds.slice() : [],
        label: f.label || '',
        changed: f.changed.slice(),
        changedNames: f.changed.map((pid) => provinceNames.value?.[pid] || pid),
        explicitCount: Object.keys(f.explicit || {}).length,
        outOfRange: !!f.outOfRange,
      })),
      warnings,
      scenarioId: s?.id || '',
    };
    return { files, manifest, stats: { ...model.stats, dates }, warnings };
  }

  /**
   * 逐年切片导出（选一次目录 → 批量写 N 帧 + frames.json）。
   * 失败/取消都给可见回音；浏览器回退模式退化为逐个下载（并说明）。
   */
  async function exportSliceFrames({ png = false, scale = 2, slicePoints, era = null, groupName = '' } = {}) {
    try {
      setStatus('正在生成切片帧…', 0);
      const bundle = await buildSliceFrames({
        png, scale, slicePoints, era, groupName,
        onProgress: (i, n, f) => setStatus(`正在生成第 ${i}/${n} 帧（${formatDate(f.date)}）…`, 0),
      });
      // 目录名用“首个剧本名 + 日期跨度”：一批切片本来就跨多个剧本，
      // 只写某一个剧本名会让人以为这批只覆盖那一代（曾写成 frames[0].era → 甲时代 + 乙时代的帧）
      const first = bundle.manifest.frames[0] || {};
      const last = bundle.manifest.frames[bundle.manifest.frames.length - 1] || {};
      const firstEra = timeline.value.scenarios[first.era || 0];
      const dirName = `sitian-slices-${safeName(firstEra?.name)}`
        + `-${dateSlug(first)}_${dateSlug(last)}-${stamp()}`;

      if (window.sitianAPI?.exportScenarioFrames) {
        setStatus(`正在写入 ${bundle.files.length} 个文件…`, 0);
        const r = await window.sitianAPI.exportScenarioFrames({
          dirName, files: bundle.files, manifest: bundle.manifest,
        });
        if (r?.success) {
          setStatus(`已导出 ${r.count} 帧到 ${r.dir}（含 frames.json 清单，可直接交给 ffmpeg）`, 12000);
        } else if (r?.canceled) {
          setStatus('已取消切片导出', 3000);
        } else {
          setStatus(`切片导出失败：${r?.error || '未知错误'}`, 8000);
        }
        return { ...r, frames: bundle.files.length, warnings: bundle.warnings };
      }

      // 浏览器回退：没有目录写入能力 → 逐个下载
      for (const f of bundle.files) {
        const a = document.createElement('a');
        if (f.text) a.href = URL.createObjectURL(new Blob([f.text], { type: 'image/svg+xml' }));
        else a.href = f.dataUrl;
        a.download = f.name;
        a.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      setStatus(`已逐个下载 ${bundle.files.length} 帧（浏览器回退模式，没有 frames.json）`, 6000);
      return { success: true, frames: bundle.files.length, browserFallback: true, warnings: bundle.warnings };
    } catch (e) {
      setStatus(`切片导出失败：${e.message}`, 8000);
      return { success: false, error: e.message };
    }
  }

  // ===== scenarios.json =====

  async function exportScenariosJson({ scope = 'current' } = {}) {
    try {
      const ownerKey = scope === 'all' ? null : (baseMap.value?.id || null);
      const payload = store.exportScenariosPayload(ownerKey);
      const warns = store.auditScenariosPayload(payload);
      if (warns.length) {
        const ok = confirm(
          `导出前体检发现 ${warns.length} 项提示：\n\n• ${warns.slice(0, 12).join('\n• ')}` +
          `${warns.length > 12 ? `\n…（还有 ${warns.length - 12} 项）` : ''}\n\n仍要导出吗？`
        );
        if (!ok) { setStatus('已取消导出', 2000); return { success: false, canceled: true }; }
      }
      const text = JSON.stringify(payload, null, 1);
      const name = scope === 'all'
        ? `scenarios-全部-${stamp()}.json`
        : `scenarios-${safeName(ownerKey)}-${stamp()}.json`;
      if (window.sitianAPI?.saveTextFile) {
        const r = await window.sitianAPI.saveTextFile({ text, defaultName: name, kind: 'json' });
        if (r?.success) {
          setStatus(`已导出 ${Object.keys(payload.scenarios).length} 剧本 / ${Object.keys(payload.baseMaps).length} 底图：${r.path}`);
        } else if (r?.canceled) setStatus('已取消导出', 2000);
        else setStatus(`导出失败：${r?.error || '未知错误'}`);
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = name; a.click();
        setStatus('已下载（浏览器回退模式）', 3000);
      }
      return { success: true, warns };
    } catch (e) {
      setStatus(`导出失败：${e.message}`);
      return { success: false, error: e.message };
    }
  }

  /**
   * 选择本地 scenarios.json 并导入（merge / replace 二选一，默认 merge）。
   * 用隐藏 input 取文件（与 triggerMapImport 一致，不需要额外 IPC）。
   */
  function pickScenariosJson({ mode = 'merge' } = {}) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) { resolve({ success: false, canceled: true }); return; }
        try {
          const text = await file.text();
          let data;
          try {
            data = JSON.parse(text);
          } catch (err) {
            alert(`JSON 解析失败：${err.message}`);
            resolve({ success: false, error: 'JSON 解析失败' });
            return;
          }
          const maps = Object.keys(data.baseMaps || {});
          const scen = Object.keys(data.scenarios || {});
          if (!maps.length && !scen.length) {
            alert('文件里既没有 baseMaps 也没有 scenarios —— 确认是司天导出的 scenarios.json 吗？');
            resolve({ success: false, error: '结构不符' });
            return;
          }
          const modeLabel = mode === 'replace' ? '替换（现有底图/剧本会被清空）' : '合并（同 key 覆盖）';
          const ok = confirm(
            `即将导入“${file.name}”\n\n` +
            `底图 ${maps.length} 个：${maps.slice(0, 6).join('、')}${maps.length > 6 ? '…' : ''}\n` +
            `剧本 ${scen.length} 个\n` +
            `导入方式：${modeLabel}\n\n继续？`
          );
          if (!ok) { resolve({ success: false, canceled: true }); return; }
          const r = store.importScenariosPayload(data, { mode });
          if (!r?.success) {
            alert(`导入失败：${r?.error || '未知错误'}`);
            resolve(r || { success: false });
            return;
          }
          setStatus(`导入完成：+${r.addedMaps} 底图 / +${r.addedScenarios} 新剧本（共 ${r.scenarios} 剧本）`);
          resolve({ ...r, fileName: file.name });
        } catch (err) {
          alert(`导入失败：${err.message}`);
          resolve({ success: false, error: err.message });
        }
      };
      input.click();
    });
  }

  return {
    exportStatus,
    setStatus,
    buildScenarioSVG,
    buildSliceFrames,
    exportSliceFrames,
    exportScenarioSVG,
    exportScenarioPNG,
    exportScenariosJson,
    pickScenariosJson,
  };
}
