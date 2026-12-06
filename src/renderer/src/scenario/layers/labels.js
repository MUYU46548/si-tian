// scenario/layers/labels.js — 剧本视图“文字标注”层（N1 刀 1，2026-10-30）
//
// 从 `ScenarioMap.vue` 搬出来：**四档标签的统一避让排布**（势力名 / 省名 / 城镇名 / 河名）
// + **地形注记**（山系沿脊线、海域疏排、平原落点）+ **剧本浮动地名**。
//
// 这一层的三条老账（都写在原处注释里，搬过来一字未改）：
//   ① 四档各画各的 → 字压字；现在合成**一次排布**（`utils/labelLayout.js`），放不下就不标；
//   ② 沿路径排字在急弯/回环会折成一团 → 先量平直度与最大转角，不够直退回水平字；
//   ③ 势力名字号按**领土屏幕面积**给（EU4 参考图：大国名压得住图，小国名不喧宾夺主）。
//
// `view` 字段（由 `ScenarioMap.makeLayerView()` 提供；纯数据 + 几个组件内判据）：
//   w, h, px, screenToWorld(x,y), cameraX/Y/Scale
//   baseMap, terrain(原始省表), mode, selectedScenario, selectedPolity, timeline, eraIndex, date
//   showLabels/showPlaceNames/showPolityLabels/showProvinceNames/showBurgs/showNamedProvincesOnly/
//   showTerrainNames/showRiverBase
//   polityLabelSources(), polityLabelTier, mapWorldSize(), labelDetail(), labelScale()
//
// ⚠️ 缓存（排布结论）必须**按实例**：它是"相机 + 数据引用"的函数，跨实例共享会拿到别人的图。

import {
  PROVINCE_LABEL_STYLE, POLITY_LABEL_STYLE,
  ringAreaCentroid, labelFitsOnScreen, LABEL_MIN_AREA_PX, polityNameFloorFor,
} from '../../utils/polityLabels';
import { drawStyledLabel, fontString, drawTextAlongPath } from '../../utils/labelStyles';
import { layoutTextAlongPath, slicePathAroundPoint, pathLength } from '../../utils/textOnPath';
import { layoutLabels, labelRetryPasses, dropRiversCoveredBy } from '../../utils/labelLayout';
import { detailCaps } from '../../utils/labelZoom';
import {
  scenarioLabelTextStyle, burgLabelTextStyle, riverLabelTextStyle, terrainLabelTextStyle,
} from '../../utils/mapTextStyles';
import { collectBurgLabels, collectRiverLabels } from '../../utils/scenarioTextPlacement';
import { collectScenarioLabels, ringWorldInfo } from '../../utils/scenarioLabels';
import {
  planPolityShape, estimateTextWidth, spineStraightness, splitLabelLines,
  pointInRing, pointInRingFlat, distanceToRing, ringFlat, ringSignedDistanceFlat, PROVINCE_MAX_ROTATE,
} from '../../utils/labelOrient';
import { provinceRings, ringPointsForRender } from '../../utils/provinceShape';

// 河名抬离河道中线的屏幕像素数：字压在水线上，河本身就看不清了
const RIVER_NAME_NORMAL_OFFSET = 7;

// 文本盒的 9 个采样点（单位坐标，boxMargin 里只乘 hw/hh）。
// 2026-12-01（fit 提速）：旧实现每次 `boxMargin` 都 new 9 个 [dx,dy] 小数组 ——
// 一次 fit 里 boxMargin 会被调十万级，光分配就是可观的 GC 压力。
const BOX_UNIT_PTS = Object.freeze([
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [0, 0],
]);

/** 给标签样式套字号系数（样式常量是 freeze 的，只能返回新对象） */
function scaleStyle(style, k) {
  if (!style || !(k > 0) || Math.abs(k - 1) < 1e-6) return style;
  return { ...style, fontSize: (Number(style.fontSize) || 12) * k };
}

/**
 * 2026-11-30（EU4 式一次尝试）：省名碰撞失败后**默认只再试 1 轮**，仍放不下的直接走
 * 16~18px 强制兜底。旧 6 轮重试留开关做 A/B：`window.__SITIAN_LABEL_ONE_PASS__ = false`。
 * 排布结论是“相机 + 数据引用”的函数，这个开关也进缓存键（否则 A/B 会读到旧 plan）。
 */
function labelOnePassMode() {
  return !(typeof window !== 'undefined' && window.__SITIAN_LABEL_ONE_PASS__ === false);
}

/** 屏幕折线长度（省名脊线用；`textOnPath` 的 pathLength 在模块外） */
function screenPolylineLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return total;
}

/** 省名直排的旋转：细长才转、夹 ±45°（与 `planProvinceShape` 同口径） */
function provinceRotate(axis, elongation) {
  if (Number.isFinite(axis) && Number.isFinite(elongation)
    && elongation >= 1.5 && Math.abs(axis) <= Math.PI / 3) {
    return Math.max(-PROVINCE_MAX_ROTATE, Math.min(PROVINCE_MAX_ROTATE, axis));
  }
  return 0;
}

/**
 * 文本盒（宽 w × 高 h、绕中心转 angle）是否整个落在环内。
 * 2026-11-29（用户「文字出界，没呆在自己的色块里」）：挪位之前先验盒，不许挪到邻省色块上。
 */
/** 文本盒（9 点）到环的**最小有符号边距**：正=盒在省内，负=越界。
 *  `flatIn`：环的扁平数组（`ringFlat` 结果）。一次 fit 里同一环会被调几千次，
 *  调用方（`bestBoxAnchor`）已在外面算好 —— 不传时退回旧的自解码（与旧行为逐位一致）。 */
function boxMargin(cx, cy, w, h, angle, ring, flatIn = null) {
  if (!ring || ring.length < 3) return -Infinity;
  const ca = Math.cos(angle || 0), sa = Math.sin(angle || 0);
  const hw = w / 2, hh = h / 2;
  // 2026-11-29（提速）：环只解码一次；9 个点各扫一遍，不再每次 map/filter 分配新数组。
  // `__SITIAN_LABEL_LEGACY_BOX__` 保留旧路径（A/B 同图对比用，生产不设）。
  const legacy = typeof window !== 'undefined' && !!window.__SITIAN_LABEL_LEGACY_BOX__;
  const flat = legacy ? null : (flatIn || ringFlat(ring));
  let min = Infinity;
  for (let k = 0; k < BOX_UNIT_PTS.length; k++) {
    const dx = BOX_UNIT_PTS[k][0] * hw, dy = BOX_UNIT_PTS[k][1] * hh;
    const x = cx + dx * ca - dy * sa;
    const y = cy + dx * sa + dy * ca;
    let m;
    if (legacy) {
      const d = distanceToRing(x, y, ring);
      m = pointInRing(x, y, ring) ? d : -d;
    } else {
      m = ringSignedDistanceFlat(x, y, flat);
    }
    if (m < min) min = m;
  }
  return min;
}

/**
 * 给文本盒找**最靠内**的落点（省名专用，2026-11-29）：
 * 在环 bbox 里 7×7 采样 + 给定的锚点，取“9 点最小边距”最大的位置。
 * 边距 < -1.5px 视为放不下（不硬塞）。
 */
function bestBoxAnchor(ring, w, h, angle, fallback, grid = 5, flatIn = null) {
  if (!ring || ring.length < 3) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  // 2026-12-01（fit 提速）：本函数一次要采样 26 个点，旧实现对每个点都重新解码环
  // （`pointInRing` 一次、`boxMargin` 里 9 次）→ 62 候选 fitMs 29ms 的主项。
  // 现在环只解码一次，采样点复用同一份 flat；`pointInRingFlat` 与旧判据逐位同口径。
  const legacy = typeof window !== 'undefined' && !!window.__SITIAN_LABEL_LEGACY_BOX__;
  const flat = legacy ? null : (flatIn || ringFlat(ring));
  // 2026-12-01（fit 提速）：轴对齐盒都放不进包围盒时，旋转盒更放不进 ——
  // 直接跳过整轮 26 点采样（5000 省在省名档有 67 个“怎么缩都放不下”的省，
  // 旧实现每种排列都把 26×9 个点扫一遍才返回 null）。判据含 -1.5px 余量，结果与旧实现逐位一致。
  if (w > (maxX - minX) + 3 || h > (maxY - minY) + 3) return null;
  const n = Math.max(3, Math.min(11, grid));
  let bestFit = null;
  let bestCenter = null;
  const center = (fallback && Number.isFinite(fallback.x) && Number.isFinite(fallback.y))
    ? fallback : { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const consider = (x, y) => {
    if (legacy ? !pointInRing(x, y, ring) : !pointInRingFlat(x, y, flat)) return;
    const m = boxMargin(x, y, w, h, angle, ring, flat);
    if (!bestFit || m > bestFit.m) bestFit = { x, y, m };
    // 2026-11-29（用户「随机丢字/错位」）：放得下时**优先靠近省的视觉中心**（内切锚点），
    // 别为了多 1px 边距把字甩到省角上；放不下时才退到"边距最大"的位置。
    if (m >= 0) {
      const d = (x - center.x) * (x - center.x) + (y - center.y) * (y - center.y);
      if (!bestCenter || d < bestCenter.d) bestCenter = { x, y, m, d };
    }
  };
  if (fallback && Number.isFinite(fallback.x) && Number.isFinite(fallback.y)) {
    consider(fallback.x, fallback.y);
  }
  for (let i = 0; i < n; i++) {
    const x = minX + ((maxX - minX) * (i + 0.5)) / n;
    for (let j = 0; j < n; j++) {
      const y = minY + ((maxY - minY) * (j + 0.5)) / n;
      consider(x, y);
    }
  }
  if (bestCenter) return bestCenter;
  return bestFit && bestFit.m >= -1.5 ? bestFit : null;
}

/**
 * 沿路径排出来的字在**屏幕上**是否互相压住（2026-10-27）。
 *
 * 沿路径推进不重叠 ≠ 屏幕上不重叠：急弯/回环处两个不同弧长的字会落到同一块像素上，
 * 这正是“河名/山名诡异折叠”的形态。判据只看**非相邻**字对（相邻字本来就该挨着）。
 */
function placedCharsOverlap(placed, fontSize) {
  const list = Array.isArray(placed) ? placed : [];
  const minGap = Math.max(4, Number(fontSize || 12) * 0.5);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 2; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < minGap) return true;
    }
  }
  return false;
}

/**
 * 把标签落点夹回画布内（2026-11-27，HRE 参考图：贴边地名被裁半截）。
 *
 * 排布阶段只按世界坐标算，没算屏幕边缘；这里在**画之前**把落点夹进视口，
 * 并给贴边的旋转字一个回正（斜排最容易只露半截）。宁可轻微重叠，也别让名字缺一半。
 *
 * @returns {{x:number, y:number, rotate:number}} 世界坐标 + 实际旋转角
 */
function clampLabelToCanvas(view, lb, scale) {
  const s = Number(scale) || 1;
  const style = lb.style || {};
  const fs = Number(style.fontSize) || 12;
  const lines = String(lb.text || '').split('\n');
  const tw = Math.max(1, ...lines.map((t) => t.length)) * fs * 1.08;
  const fh = fs * Math.max(1, lines.length) * 1.12;
  const rot = Number(lb.rotate) || 0;
  const co = Math.abs(Math.cos(rot)), si = Math.abs(Math.sin(rot));
  const halfW = (tw / 2) * co + (fh / 2) * si;
  const halfH = (tw / 2) * si + (fh / 2) * co;
  const px = (Number(view.cameraX) || 0) + (Number(lb.wx) || 0) * s;
  const py = (Number(view.cameraY) || 0) + (Number(lb.wy) || 0) * s;
  // 实际字形比 `fontSize` 还高一截（行高 1.12 + 字距/描边）：留 0.9 字号的安全边。
  const pad = Math.max(6, fs * 0.9);
  // 🔴 只处理「被画布裁掉一截」的标签：整块都在画布外的（省在视口外）**不许**夹进来 ——
  //    那会把视口外的省名拖到边缘的海面上，地名落到没有这块地的地方（2026-12-05 真机抓到）。
  const left = px - halfW - pad, right = px + halfW + pad;
  const top = py - halfH - pad, bottom = py + halfH + pad;
  const intersects = right > 0 && left < view.w && bottom > 0 && top < view.h;
  if (!intersects) return { x: lb.wx, y: lb.wy, rotate: rot };
  const nearEdge = px < halfW + pad || px > view.w - halfW - pad
    || py < halfH + pad || py > view.h - halfH - pad;
  const cx = Math.min(Math.max(px, halfW + pad), Math.max(halfW + pad, view.w - halfW - pad));
  const cy = Math.min(Math.max(py, halfH + pad), Math.max(halfH + pad, view.h - halfH - pad));
  return {
    x: (cx - (Number(view.cameraX) || 0)) / s,
    y: (cy - (Number(view.cameraY) || 0)) / s,
    rotate: nearEdge ? 0 : rot,
  };
}

/**
 * 创建这一层的四个入口。**缓存按实例**（见文件头 ⚠️）。
 */
export function createLabelLayers() {
  let planCanvas = null;
  let planCache = { refs: null, nums: null, plan: [] };

  // 2026-11-29（提速）：量字结果按 (字体串, 字距, 文本) 缓存 —— CJK 24MB 字体的 measureText
  // 一次 ~0.5ms，95 个省名 × 横/竖/两行几档 × 6 轮重试能攒出几百次。
  const measureCache = new Map();

  function measureTextWithStyle(text, style) {
    if (!planCanvas) planCanvas = document.createElement('canvas');
    const size = Number(style && style.fontSize) || 12;
    const em = Number(style && style.letterSpacingEm);
    const key = `${fontString(style, 1)}|${em > 0 ? em : 0}|${String(text)}`;
    const hit = measureCache.get(key);
    if (hit) return hit;
    const mc = planCanvas.getContext('2d');
    mc.font = fontString(style, 1);          // 所有地图标签都是 lockScreenSize:true → 屏幕字号
    // 与 `drawStyledLabel` 同一口径：有字距就把字距算进宽度（否则排布会少留位置、字压字）
    if ('letterSpacing' in mc) {
      try { mc.letterSpacing = em > 0 ? `${Math.round(size * em * 100) / 100}px` : '0px'; } catch (e) { /* 忽略 */ }
    }
    // +6 / +2 是**留缝**：纯字宽会把两个标签贴成一行，看起来像一个词
    const out = { w: mc.measureText(String(text)).width + 6, h: size * 1.3 + 2 };
    if (measureCache.size > 6000) measureCache.clear();
    measureCache.set(key, out);
    return out;
  }

  /** C2：多行标签的排布盒子（最宽一行 × 行数；行高与 `drawStyledLabel` 同一系数 1.12） */
  function measureTextBlockWithStyle(lines, style) {
    const list = Array.isArray(lines) && lines.length ? lines : [''];
    const size = Number(style && style.fontSize) || 12;
    let w = 0;
    for (const l of list) w = Math.max(w, measureTextWithStyle(l, style).w);
    return { w, h: size * 1.3 + 2 + (list.length - 1) * size * 1.12 };
  }

  /**
   * 地形注记的**保留走廊**（2026-10-27，用户 gap #6）：山系/海域名沿脊线排，占的是一条线；
   * 别的标签压上去就白排了。这里把“名字实际会占的那一段”算成框交给 `layoutLabels` 当障碍物。
   */
  /**
   * 河身避让盒（2026-12-05，用户：省名压河）。
   *
   * 只给**省名**用：把当前视口内的河按 ~28px 一段采样成薄盒子（半宽 5px，比河身宽一点），
   * 省名排布时会绕开这些盒子落点。河名/城镇名不挂它 —— 河名本来就该贴着河。
   *
   * 代价：盒子数封顶（`CAP`），692 条河的全量线段不会全进格子。视口外按屏幕包围盒粗筛。
   */
  function riverReserveBoxes(view, toScreen) {
    const out = [];
    const list = (view.baseMap && view.baseMap.rivers) || [];
    if (!list.length) return out;
    const CAP = 600;
    const stepPx = 28;
    const half = 5;
    for (const r of list) {
      if (out.length >= CAP) break;
      const pts = (r && r.points) || [];
      if (pts.length < 2) continue;
      const scr = pts.map((p) => toScreen(p.x, p.y));
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of scr) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (maxX < -40 || minX > view.w + 40 || maxY < -40 || minY > view.h + 40) continue;
      for (let i = 1; i < scr.length; i++) {
        const a = scr[i - 1], b = scr[i];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (!(len > 0)) continue;
        for (let d = 0; d < len; d += stepPx) {
          const t = d / len;
          const x = a.x + (b.x - a.x) * t;
          const y = a.y + (b.y - a.y) * t;
          out.push({ x0: x - half, y0: y - half, x1: x + half, y1: y + half });
          if (out.length >= CAP) return out;
        }
      }
    }
    return out;
  }

  function terrainReserveBoxes(view, style, toScreen) {
    const out = [];
    const labels = (view.baseMap && view.baseMap.terrainLabels) || [];
    if (!labels.length) return out;
    const fs = Number(style && style.fontSize) || 14;
    const pad = fs * 0.7;
    for (const lb of labels) {
      const name = String((lb && lb.name) || '').trim();
      const pts = (lb && lb.points) || [];
      if (!name || !pts.length) continue;
      const scr = pts.map((p) => toScreen(p.x, p.y));
      if (lb.kind === 'plain' || scr.length < 2) {
        const sp = scr[0];
        const m = measureTextWithStyle(name, style);
        out.push({
          x0: sp.x - m.w / 2 - pad, y0: sp.y - m.h / 2 - pad,
          x1: sp.x + m.w / 2 + pad, y1: sp.y + m.h / 2 + pad,
        });
        continue;
      }
      const mid = scr[Math.floor(scr.length / 2)];
      const textW = Math.max(24, measureTextWithStyle(name, style).w - 6);
      const win = slicePathAroundPoint(scr, mid, textW * 1.4);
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

  /** 四档标签的候选与排布结论（世界坐标）。缓存键 = 相机数值 + 数据引用 */
  function buildPlanState(view) {
    if (view.mode !== 'scenario') return { cached: true, plan: [] };
    const planT0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    let tLabels = planT0;
    const baseMapRef = view.baseMap;
    const terrainRef = view.terrain;
    const burgsRef = baseMapRef?.burgs || null;
    const riversRef = baseMapRef?.rivers || null;
    const ownRef = view.selectedScenario?.ownership || null;
    // ⚠️ `timeline` 必须进缓存键：势力**改名**不改 ownership/terrain 的引用，
    //    漏了它就会出现“撤销后画布上还是旧名字”（test_73 f3 实测）。
    // ⚠️ `terrainLabels` 同理（2026-10-27）：它们现在是**排布的保留区**（会挪动别的字）。
    const terrainLabelsRef = baseMapRef?.terrainLabels || null;
    // 2026-11-30（排障口）：档位钉住 —— 回归/ drill 要测“某档位 → 该出哪几层”，
    // 而新档位按“省的平均屏幕宽度”判，旧夹具的巨型省在所有比例下都是 province。
    // 生产不设此口；档位选择本身由 `provinceLabelTierFor` + 真实 drill 守。
    const tierOverride = (typeof window !== 'undefined'
      && ['province', 'polity', 'abbr'].includes(window.__SITIAN_LABEL_TIER_OVERRIDE__))
      ? window.__SITIAN_LABEL_TIER_OVERRIDE__ : null;
    const tier = tierOverride || view.polityLabelTier;
    const refs = [terrainRef, burgsRef, riversRef, terrainLabelsRef, ownRef, view.selectedPolity,
      view.timeline, view.selectedScenario];
    const nums = [
      view.cameraX, view.cameraY, view.cameraScale, view.w, view.h,
      view.showLabels ? 1 : 0, view.showPlaceNames ? 1 : 0,
      view.showPolityLabels ? 1 : 0, view.showProvinceNames ? 1 : 0, view.showBurgs ? 1 : 0,
      // C3（2026-10-29）：只显示已命名省 —— 换个开关就换了一批候选，必须进缓存键
      view.showNamedProvincesOnly ? 1 : 0,
      view.eraIndex, view.date, view.diffMode,
      // 档位与字号必须进缓存键：滚轮跨档时“候选集/字号”都变，漏了就会画面不动（假"没反应"）
      view.labelDetail(), view.labelScale().toFixed(3), tier,
      (typeof window !== 'undefined' && window.__SITIAN_LABEL_LEGACY_BOX__) ? 1 : 0,
      // 2026-11-30：一次尝试开关也改变排布结论，必须进缓存键（A/B 切换后要真的重排）
      labelOnePassMode() ? 1 : 0,
      // 地形注记的保留区（显示开关 + 档位）也改变排布结论
      view.showTerrainNames ? 1 : 0,
    ];
    const sameRefs = planCache.refs && planCache.refs.length === refs.length
      && refs.every((r, i) => r === planCache.refs[i]);
    const sameNums = planCache.nums && planCache.nums.length === nums.length
      && nums.every((n, i) => n === planCache.nums[i]);
    if (sameRefs && sameNums) return { cached: true, plan: planCache.plan };

    const scale = view.cameraScale;
    const W = view.w;
    const H = view.h;
    const detail = view.labelDetail();
    const caps = detailCaps(detail);
    const fontScale = view.labelScale();
    const toScreen = (x, y) => ({ x: view.cameraX + x * scale, y: view.cameraY + y * scale });
    const tl0 = view.screenToWorld(0, 0);
    const br0 = view.screenToWorld(W, H);
    const worldRect = {
      minX: tl0.x - view.px(24), minY: tl0.y - view.px(24),
      maxX: br0.x + view.px(24), maxY: br0.y + view.px(24),
    };
    const cands = [];

    // ① 省名 / 势力名
    //    🔴 2026-10-27：旧代码在这里**跳过占位名**（真实 415 省全叫“新省份 N”）→ 放大到省名档时
    //    一个省名都画不出来；而约定是“画布 → 保留，导出 → 过滤”。现在画布照约定保留。
    // 状态：collect 结果留给 generator 逐帧 fit（2026-11-29 增量 plan）
    let collectedLabels = null;
    if ((view.showPolityLabels || view.showProvinceNames) && terrainRef && terrainRef.length) {
      const provinces = [];
      // 2026-11-29（5000 提速）：省名档先按**渲染环**的包围盒/面积预筛视口，只把可见省交给
      // collectScenarioLabels。必须用 ringPointsForRender（collect 里也是它），否则边缘省会因
      // 原始环与平滑环的差异被漏掉（之前丢过 3 个）。势力/简称档不做，国名要全图领土聚合。
      const provinceOnly = tier === 'province';
      for (const prov of terrainRef) {
        if (!prov) continue;
        const r0 = provinceRings(prov)[0];
        if (!r0 || r0.kind === 'sea' || !Array.isArray(r0.points) || r0.points.length < 3) continue;
        const pts = ringPointsForRender(r0);
        if (!pts || pts.length < 3) continue;
        if (provinceOnly) {
          const info = ringWorldInfo(pts);
          if (worldRect && (info.box.maxX < worldRect.minX || info.box.minX > worldRect.maxX
            || info.box.maxY < worldRect.minY || info.box.minY > worldRect.maxY)) continue;
          // 🔴 2026-12-03（用户："文字互相遮挡"）：概览档（视野 < 100%）把省名的面积门槛抬到 2.4 倍。
          // 原来 900px² 放行的一批小省，名字（如"新省份 53"）根本装不进省界，最后全走 forced
          // 压在一起。概览档应当是**地图概括**：只标大的，小的等放大再出现。
          const provMinAreaPx = LABEL_MIN_AREA_PX.province * (scale < 1 ? 2.4 : 1);
          if (!labelFitsOnScreen(info.area, scale, provMinAreaPx)) continue;
        }
        provinces.push({
          id: prov.id,
          name: prov.name,
          rings: [{ kind: r0.kind, points: pts }],
        });
      }
      const { ownerRefOf, polityOfEra } = view.polityLabelSources();
      // 2026-12-06：国名保底只在“地图铺满视口”的档位启用。
      // ratio = 视口世界宽 / 地图世界宽；1.0 ≈ 整幅。缩到 13% 那种 ratio≈4 的档位不保底，
      // 否则十几个国名会挤在指甲盖大的地图上（正是“修好的挤字又回来”）。
      let mapFillRatio = 1;
      if (typeof view.mapWorldSize === 'function') {
        const mw = Number(view.mapWorldSize().w) || 0;
        if (mw > 0 && scale > 0) mapFillRatio = (W / scale) / mw;
      }
      let labels = collectScenarioLabels({
        provinces,
        tier,
        scale,
        ownerRefOf,
        polityOfEra,
        highlightOwnerId: view.selectedPolity?.id || null,
        rect: worldRect,
        // C3：只显示已命名省（占位名整层不画；判据与导出链同一份）
        skipPlaceholderProvinces: view.showNamedProvincesOnly,
        polityNameFloor: polityNameFloorFor(mapFillRatio),
      });
      tLabels = (typeof performance !== 'undefined' ? performance.now() : 0);
      // 2026-11-29（P1 密度上限）：一屏最多标 N 个省名（按面积从大到小）。
      // 5000 省一屏几千个候选、每个都“装得下”时，排布会密密麻麻糊成一片；
      // 宁可按面积留 N 个大的，其余丢弃（用户：糊成一片比不显示更糟）。
      const provCands = labels.filter((l) => l.kind === 'province');
      const cap = Math.max(60, Math.min(400, Math.round((W * H) / 9000)));
      if (provCands.length > cap) {
        const keep = new Set(provCands.slice()
          .sort((a, b) => (Number(b.area) || 0) - (Number(a.area) || 0))
          .slice(0, cap));
        labels = labels.filter((l) => l.kind !== 'province' || keep.has(l));
      }
      collectedLabels = labels;
    }
    return {
      view, refs, nums, planT0, tLabels, scale, W, H, detail, caps, fontScale,
      toScreen, worldRect, cands, burgsRef, riversRef, collectedLabels,
    };
  }

  /**
   * 排布主体（generator）：省名/势力名逐条 fit，每 8 条让出一帧；
   * 城镇名/河名、一次尝试（默认）/6 轮收缩（A/B 开关）、强制兜底都在同一段里，
   * 保证与旧 getPlan 完全同序。
   */
  function* planWork(st) {
    const {
      view, scale, W, H, caps, fontScale, toScreen, worldRect, cands,
      burgsRef, riversRef, planT0, tLabels, refs, nums, collectedLabels,
    } = st;
    let yieldTick = 0;
    if (collectedLabels) {
      let provSeen = 0, provCurved = 0, provDropped = 0, fitForced = 0;
      for (const lb of collectedLabels) {
        if (lb.kind === 'polity' && !view.showPolityLabels) continue;
        if (lb.kind === 'province' && !view.showProvinceNames) continue;
        const sp = toScreen(lb.x, lb.y);
        if (lb.kind === 'province') provSeen += 1;
        const baseStyle = lb.kind === 'province' ? PROVINCE_LABEL_STYLE : POLITY_LABEL_STYLE;
        let style = scaleStyle(baseStyle, fontScale);
        // 2026-11-29（P1，用户 12:42）：字号 = 省的**屏幕厚度**（OBB 法向）× 0.6，硬界 16/38。
        // 细长/凹陷的省不再被 `sqrt(面积)` 高估，碎省也不再被硬顶压成 12px；放不下就丢弃（见下）。
        let provFs = 12, provL = 0, provT = 0;
        if (lb.kind === 'province') {
          const wPx = (Number(lb.bboxW) || 0) * scale;
          const hPx = (Number(lb.bboxH) || 0) * scale;
          provL = (Number(lb.obbLength) || 0) * scale || Math.max(wPx, hPx);
          // 2026-11-29：有效厚度用 min(OBB 厚度, 2×内切半径) —— 凹形省不再被 OBB 高估成大字
          provT = (Number(lb.effThickness) || Number(lb.obbThickness) || 0) * scale || Math.min(wPx, hPx);
          // 2026-11-29（用户「该大的不大，该小的不小」+ 新参考图 4/5）：字号只由省的屏幕厚度决定，
          // 上限 56（参考图最大档省名约占屏宽 4~5%，大省该有 50+），下限 16（用户：没字的省不能接受）。
          // 2026-12-03（用户：「先把地图做到能看」；`look-20261203-zoom.png` 实测）：
          //   原来「省名字号 = 屏幕厚度 × 0.62，上限 56」—— 158% 档下大省名是 **50px 大字**，
          //   横跨半块陆地、压住河与邻省名，整张图像水印。EU4 的**省名**是 13~18px 的小字；
          //   随领土变大的只有**国名**（见上面 polity 那段）。两处一起收：
          //   系数 0.62 → 0.45、上限 56 → 30、下限 16 → 13（仍是「字号随省」，只是不再失控）。
          provFs = Math.max(13, Math.min(30, provT * 0.45));
          style = { ...PROVINCE_LABEL_STYLE, fontSize: provFs };
        }
        // 势力名字号按**领土屏幕面积**给；sqrt 让面积翻 4 倍字号才翻倍，避免碎国名糊成一片
        if (lb.kind === 'polity' && Number.isFinite(lb.area) && lb.area > 0) {
          const areaPx = lb.area * scale * scale;
          // 🔴 2026-11-13（415 省实测截图）：原上限取**地图屏幕宽**的 6% 再叠 96px 硬顶 ——
          //   415 省在整幅档（scale 0.56）与放大档（1.4）算出来直接吃满 96px，
          //   四个字的势力名竖排占掉半屏高，把省界和省名全压住（用户："地名挤在一起看不清"）。
          //   EU4 那个"大国名约占图宽 6%"量的是**全图铺满视口**的档位；我们常看的是
          //   "整幅缩在视口里"，地图宽 ≫ 视口宽，按地图宽算 → 字号随地图规模失控。
          // 2026-12-03（用户：「先把地图做到能看」+ `look-20261203-zoom.png` 实测）：
          //   48px 硬顶在 158% 档把国名画成**满屏水印**（四个字横跨两块陆地、还压住省名），
          //   而 EU4 成图上大国名约占图宽 **2.8%**（1080 → 30px）。两处一起收：
          //   硬顶 48 → 30、面积系数 0.38 → 0.30、下限 20 → 16（碎国名仍要能读）。
          // 2026-12-06（用户：「只有中间那张勉强能看，而且差得远；参考图已经很多了」）：
          //   按 `refs/src/20261129-03-eu4-远档国名.png`（1259 宽）实测，大国名约占图宽
          //   **5~6%**（卡斯蒂利亚/匈牙利 60~75px），不是 12-03 记的 2.8%。30px 相当于
          //   参考图的一半，所以整幅档的国名读起来像注释、不像国土名。
          //   上限抬到 52（=1080 的 4.8%），仍受 `byArea`（领土厚度）与 `byFit`（宽 ≤ 领土 90%）约束。
          const cap = Math.max(18, Math.min(52, W * 0.048));
          const byArea = Math.max(16, Math.min(cap, Math.sqrt(Math.max(1, areaPx)) * 0.30));
          // 🔴 2026-11-28：还要**放得下** —— 字宽 ≤ 领土屏幕直径的 90%；
          //    否则面积给的大字号会撑出省界、压住邻国名（5000 省实测截图）
          const chars = Array.from(String(lb.text || '')).length;
          const byFit = Math.sqrt(Math.max(1, lb.area)) * scale * 0.9 / Math.max(1, chars);
          style = { ...style, fontSize: Math.min(60, Math.max(12, Math.min(byArea, byFit)) * fontScale) };
        }
        // C2：超大国名沿领土主轴排、超宽折两行
        // 2026-11-29（P1/P2）：省名先试**沿脊线弯排**（明显弯才用），再直排/竖排/两行；
        // 都装不下就 **丢弃** —— 用户拍板：宁可少标，不要糊成一片。
        let shape = null;
        let curved = false;
        let provPlacements;
        let anchorX = sp.x, anchorY = sp.y;
        if (lb.kind === 'polity' && Number.isFinite(lb.area) && lb.area > 0) {
          shape = planPolityShape({
            text: lb.text,
            fontSize: style.fontSize,
            maxWidthPx: Math.sqrt(lb.area) * scale * 0.92,
            axis: lb.axis,
            elongation: lb.elongation,
          });
        } else if (lb.kind === 'province') {
          const chars = Array.from(String(lb.text || ''));
          const textW = estimateTextWidth(lb.text, provFs);
          const ringScreen = Array.isArray(lb.ringPoints) && lb.ringPoints.length >= 3
            ? lb.ringPoints.map((p) => toScreen(p.x, p.y)) : null;
          // 2026-12-01（fit 提速）：屏幕环只解码一次，交给 bestBoxAnchor / boxMargin 复用
          const ringScreenFlat = ringScreen ? ringFlat(ringScreen) : null;
          const spineScreen = Array.isArray(lb.spine) && lb.spine.length >= 3
            ? lb.spine.map((p) => toScreen(p.x, p.y)) : null;
          // ① 弯排：脊线明显不直、够长、逐字都落在省内
          if (ringScreen && spineScreen && spineStraightness(spineScreen) < 0.96) {
            const spineLen = screenPolylineLength(spineScreen);
            if (spineLen >= textW * 1.08) {
              const lay = layoutTextAlongPath(lb.text, spineScreen, {
                fontSize: provFs,
                letterSpacing: 1.5,
                maxTiltDeg: 55,
                measure: (ch) => Math.max(2, measureTextWithStyle(ch, style).w - 6),
              });
              const inside = lay.placed.length === chars.length
                && lay.placed.every((p) => (ringScreenFlat
                  ? pointInRingFlat(p.x, p.y, ringScreenFlat)
                  : pointInRing(p.x, p.y, ringScreen)));
              if (lay.ok && inside) {
                shape = { lines: null, rotate: 0 };
                curved = true;
                provCurved += 1;
                const mid = spineScreen[Math.floor(spineScreen.length / 2)];
                anchorX = mid.x; anchorY = mid.y;
              }
            }
          }
          if (!shape) {
            // 2026-11-29（用户「该大的不大，该小的不小」「玉丘小一点再竖排」「文字出界」）：
            // 字号按省给；每种排列都找**文本盒最靠内**的落点（bestBoxAnchor），放不下就换下一种：
            // 直排 → 竖排（缩到省宽能放下，≥18px）→ 两行（同样缩）→ 丢弃。
            const place = (cand, fs) => {
              const lines = Array.isArray(cand.lines) && cand.lines.length ? cand.lines : [lb.text];
              const boxW = Math.max(...lines.map((l) => estimateTextWidth(l, fs)));
              const boxH = Math.max(1, lines.length) * fs * 1.12;
              return bestBoxAnchor(ringScreen, boxW, boxH, cand.rotate || 0,
                { x: anchorX, y: anchorY }, 5, ringScreenFlat);
            };
            let at = null;
            // ② 直排：从省给的字号往下试，**先保横排**（参考图里绝大多数省名是横/斜的），
            //    缩到 0.68× 或 24px 还放不下才转竖排。
            if (!shape) {
              let fsH = provFs;
              const fsMin = Math.max(16, provFs * 0.68);
              while (fsH >= fsMin && !shape) {
                const tw = estimateTextWidth(lb.text, fsH);
                if (tw <= provL * 0.95 && fsH * 1.15 <= provT) {
                  const cand = { lines: null, rotate: provinceRotate(lb.axis, lb.elongation) };
                  at = place(cand, fsH);
                  if (at) {
                    provFs = fsH;
                    style = { ...style, fontSize: provFs };
                    shape = cand;
                    anchorX = at.x; anchorY = at.y;
                  }
                }
                if (!shape) fsH *= 0.85;
              }
            }
            // ③ 竖排（窄省：缩小 + 竖排；按实际盒形**逐档缩到能放**，不是只试最大字号）
            if (!shape) {
              let fsV = Math.min(provFs, provT * 0.9, provL / (chars.length * 1.12));
              while (fsV >= 16 && !shape) {
                const cand = { lines: chars, rotate: 0 };
                at = place(cand, fsV);
                if (at) {
                  provFs = fsV;
                  style = { ...style, fontSize: provFs };
                  shape = cand;
                  anchorX = at.x; anchorY = at.y;
                } else {
                  fsV *= 0.8;
                }
              }
            }
            // ④ 两行（同样逐档缩）
            if (!shape) {
              let fsL = Math.min(provFs, provT);
              while (fsL >= 16 && !shape) {
                const two = splitLabelLines(lb.text, provL * 0.95, fsL, { maxLines: 2 });
                if (two.length > 1) {
                  const cand = { lines: two, rotate: 0 };
                  at = place(cand, fsL);
                  if (at) {
                    provFs = fsL;
                    style = { ...style, fontSize: provFs };
                    shape = cand;
                    anchorX = at.x; anchorY = at.y;
                  }
                }
                if (!shape) fsL *= 0.85;
              }
            }
            if (!shape) {
              // 2026-11-29（用户：没字的省不能接受；测试/杂图不出空省）：16px 也装不下的，
              // 按 16px 强行给一个落点（可能压出省界）；布局撞了由 getPlan 的 forced 兜底。
              provFs = 16;
              style = { ...style, fontSize: 16 };
              shape = { lines: null, rotate: 0 };
              fitForced += 1;
            }
          }
          // 2026-11-29（用户「随机丢字」）：在最佳落点周围给几个**验过在省内**的小步挪位，
          // 让 layoutLabels 在撞到别的标签时能微调，而不是整条丢掉。
          if (!curved && shape && ringScreen) {
            const lines = Array.isArray(shape.lines) && shape.lines.length ? shape.lines : [lb.text];
            const boxW = Math.max(...lines.map((l) => estimateTextWidth(l, provFs)));
            const boxH = Math.max(1, lines.length) * provFs * 1.12;
            const ang = shape.rotate || 0;
            const offs = [
              [0, 0],
              [0, -provFs * 0.6], [0, provFs * 0.6],
              [-provFs * 0.8, 0], [provFs * 0.8, 0],
            ];
            const valid = offs.filter(([dx, dy]) => boxMargin(
              anchorX + dx, anchorY + dy, boxW, boxH, ang, ringScreen, ringScreenFlat) >= -1.5);
            if (valid.length > 1) {
              provPlacements = valid.map(([dx, dy]) => ({ dx, dy }));
            }
          }
        }
        cands.push({
          id: lb.kind + ':' + lb.text,
          kind: lb.kind,          // 'province' | 'polity'
          text: lb.text,
          x: anchorX, y: anchorY,
          style,
          highlight: lb.highlight,
          lines: shape ? shape.lines : null,
          rotate: shape && shape.rotate ? shape.rotate : 0,
          spine: curved ? lb.spine : null,
          // 势力名/省名是**面状大字**：城市圆点不该把它挡掉（EU4 里国名直接压在城市上）
          ignoreSoftObstacles: true,
          // 2026-11-29：落点由 bestBoxAnchor 选；另给几个验过在省内的小步挪位（防撞丢）
          placements: provPlacements,
        });
        if ((++yieldTick & 7) === 0) yield;
      }
      // 排障口（只记摘要）：这一档看到几个省名、几个走弯排、几个被丢弃
      if (typeof window !== 'undefined') {
        window.__SITIAN_LABEL_STATS__ = {
          tier: view.polityLabelTier, provinces: provSeen, curved: provCurved,
          dropped: provDropped, fitForced,
          candidates: cands.filter((c) => c.kind === 'province').length,
        };
      }
    }
    // ② 城镇名（圆点右侧优先，放不下换左/上/下；圆点本身是障碍物）
    if (caps.burgs >= 0 && view.showPlaceNames && view.showBurgs && burgsRef && burgsRef.length) {
      for (const lb of collectBurgLabels(burgsRef, { tier: caps.burgs, rect: worldRect })) {
        const sp = toScreen(lb.x, lb.y);
        const r = (lb.capital ? 5.5 : 2.5) * 1.4;   // 屏幕像素：圆点/星标半径 + 余量
        cands.push({
          id: 'burg:' + lb.id,
          kind: lb.capital ? 'capital' : 'town',
          text: lb.name,
          x: sp.x, y: sp.y,
          style: scaleStyle(burgLabelTextStyle({ capital: lb.capital }), fontScale),
          placements: [
            { mode: 'right', gap: r }, { mode: 'left', gap: r },
            { mode: 'above', gap: r }, { mode: 'below', gap: r + 2 },
            { mode: 'right', gap: r, dy: -11 }, { mode: 'left', gap: r, dy: 11 },
          ],
          obstacles: [{ x0: sp.x - r, y0: sp.y - r, x1: sp.x + r, y1: sp.y + r }],
        });
      }
    }

    // ③ 河名（贴河上方，其次下方 —— 河名压河是最难读的一种）
    if (caps.rivers >= 0 && view.showPlaceNames && view.showRiverBase && riversRef && riversRef.length) {
      for (const lb of collectRiverLabels(riversRef, { tier: caps.rivers, rect: worldRect })) {
        const sp = toScreen(lb.x, lb.y);
        cands.push({
          id: 'river:' + lb.id,
          kind: 'river',
          text: lb.name,
          x: sp.x, y: sp.y,
          style: scaleStyle(riverLabelTextStyle(), fontScale),
          placements: [{ mode: 'above', gap: 5 }, { mode: 'below', gap: 5 }, { mode: 'right', gap: 7 }],
          // 河名沿河：排布只决定“放在哪一段河道附近”，实际落字沿折线排（drawRiverNameAlongPath）
          path: lb.path || null,
        });
      }
    }

    // C2：多行标签按**块**量（最宽一行 × 行数），否则排布会少留一行的高度、两行字互相压
    const measure = (text, cand) => (cand && Array.isArray(cand.lines) && cand.lines.length > 1
      ? measureTextBlockWithStyle(cand.lines, cand.style)
      : measureTextWithStyle(text, cand.style));
    const tFit = (typeof performance !== 'undefined' ? performance.now() : 0);
    // 2026-11-29（5.2× 丢字）：边缘省只露一半时标签中心可能落在 6px 内边距外 →
    // 旧 bounds 会把它整条丢；放宽 80px，允许画到屏幕外（canvas 自己裁）。
    const bounds = { minX: -80, minY: -80, maxX: W + 80, maxY: H + 80 };
    const reserve = (view.showTerrainNames && caps.terrainNames)
      ? terrainReserveBoxes(view, scaleStyle(terrainLabelTextStyle(), fontScale), toScreen)
      : [];
    // 2026-12-05（用户：省名压河）：把可见河身采样成薄盒子，挂到**省名候选**的 obstacles 上 ——
    // 只让省名绕开河，河名/城镇名/国名不受影响（河名本来就该贴着河）。
    const riverBoxes = riverReserveBoxes(view, toScreen);
    if (riverBoxes.length) {
      for (const c of cands) {
        if (c.kind !== 'province') continue;
        c.obstacles = c.obstacles ? c.obstacles.concat(riverBoxes) : riverBoxes;
      }
    }
    // 第一遍：按省给的字号排。装不下的省名（= 用户看到的“随机丢字”）进**缩小重试**：
    // 只缩被丢的那批、已放下的大字不动。
    // 2026-11-30（EU4 式一次尝试）：默认**只重试 1 轮**，仍放不下的直接走下面的强制兜底。
    // 5000 省实测 6 轮几乎不改放下率，只是把 plan CPU 摊到多帧；`__SITIAN_LABEL_ONE_PASS__=false`
    // 恢复旧 6 轮，供同图 A/B。
    const tLayout0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    const placed0 = layoutLabels(cands, { measure, bounds, pad: 1, reserve });
    const layout0Ms = (typeof performance !== 'undefined' ? performance.now() : 0) - tLayout0;
    let placedAll = placed0;
    let remaining = cands.filter((c) => c.kind === 'province' && !placed0.some((p) => p.id === c.id));
    const onePass = labelOnePassMode();
    const maxRetryPasses = labelRetryPasses(onePass);
    let retryPasses = 0;
    const tRetry0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    for (let pass = 0; pass < maxRetryPasses && remaining.length; pass++) {
      retryPasses += 1;
      for (const c of remaining) {
        const fs = Number(c.style && c.style.fontSize) || 20;
        // 2026-12-05（用户：小省名被挤没 / 错位）：原来缩到 18px 就停，放不下只能"强行压在落点"
        // → 一堆 16~18px 的字互相压着，读起来既像丢了字又像标错了省。现在缩到 **11px** 再停：
        // 小省宁可字小，也要各自站稳（EU4 的小邦也是小字，不是一坨）。
        c.style = { ...c.style, fontSize: Math.max(11, fs * 0.85) };
      }
      // 已放下的框是硬保留区；给缩小后的省名留 2px 重叠余量（框内缩 2px 再当障碍）
      const obstacles = placedAll.map((p) => p.box).filter(Boolean)
        .map((b) => ({ x0: b.x0 + 2, y0: b.y0 + 2, x1: b.x1 - 2, y1: b.y1 - 2 }))
        .filter((b) => b.x1 > b.x0 && b.y1 > b.y0);
      const extra = layoutLabels(remaining, {
        // 5.2× 丢字：缩小后仍撞的，允许 2px 重叠（参考图同尺度也是紧贴排；比整条消失好）
        measure, bounds, pad: -2, reserve: reserve.concat(obstacles),
      });
      if (!extra.length) break;
      const extraIds = new Set(extra.map((p) => p.id));
      placedAll = placedAll.concat(extra);
      remaining = remaining.filter((c) => !extraIds.has(c.id));
    }
    const retryMs = (typeof performance !== 'undefined' ? performance.now() : 0) - tRetry0;
    const placed = placedAll;
    // 2026-11-29（用户：没字的省不能接受）：缩到 18px 仍撞的省名**强制放在落点**（允许压字），
    // 不再整条丢。放在 plan 里、不进 layout 的碰撞表 —— 只影响这几条，不传染已排好的。
    // 2026-11-30（一次尝试）：只缩过 1 轮时字号还可能是 30~48px，直接强制会压住一片，
    // 统一压到 16~18px（旧 6 轮路径本来也会缩到这个区间）；关掉开关时保持旧口径。
    const forced = [];
    // 🔴 2026-12-03（用户："文字互相遮挡"）：概览档**不再**把装不下的省名强制塞回落点。
    // 原来 remaining 里的省名一律 forced 到 16~18px（"没字的省不能接受"，2026-11-29 定的），
    // 72 个省在 fit 档根本不可能都装下 → 屏幕上是一坨重叠字。现在是地图概括：
    // 概览档装不下就不标（放大到 100% 以上再按老口径强制，那时的密度是合理的）。
    const overviewDrop = scale < 1;
    for (const c of remaining) {
      if (overviewDrop && c.kind === 'province') continue;
      const curFs = Number(c.style && c.style.fontSize) || 18;
      // 2026-11-30 A/B 实测：弯排省名（spine）被压到 18px 后，脊线排不下会退回水平小字
      // （「川营」从沿脊线的大字变成 16px 横排）。弯排的几何本身已验证在省内，保留 0.85× 字号
      // 沿脊线画；只有直排/竖排/两行的失败者才压到 16~18px。
      const hasSpine = Array.isArray(c.spine) && c.spine.length >= 3;
      const forcedFs = onePass
        ? (hasSpine ? Math.max(18, curFs) : Math.max(13, Math.min(16, curFs)))
        : Math.max(13, Math.min(16, curFs));
      forced.push({
        kind: c.kind,
        text: c.text,
        style: { ...c.style, fontSize: forcedFs },
        highlight: !!c.highlight,
        wx: (c.x - view.cameraX) / scale,
        wy: (c.y - view.cameraY) / scale,
        lines: c.lines || null,
        rotate: c.rotate || 0,
        spine: c.spine || null,
        path: null,
        forced: true,
      });
    }
    // 2026-12-06（用户裁决 #5：“优先保省名，河名可以隐藏”）：强制兜底的省名不进碰撞表，
    // 所以它可能正压着一条已经放下的河名。这里把被它压住的河名剔掉 —— 不回推省名，也不动别的档。
    const forcedProvinceBoxes = [];
    for (const f of forced) {
      if (f.kind !== 'province') continue;
      const m = measure(String(f.text || ''), f) || {};
      const fw = Math.max(0, Number(m.w) || 0);
      const fh = Math.max(0, Number(m.h) || 0);
      if (!(fw > 0) || !(fh > 0)) continue;
      const cx = view.cameraX + f.wx * scale;
      const cy = view.cameraY + f.wy * scale;
      forcedProvinceBoxes.push({
        x0: cx - fw / 2, y0: cy - fh / 2, x1: cx + fw / 2, y1: cy + fh / 2,
      });
    }
    const placedFinal = dropRiversCoveredBy(placed, forcedProvinceBoxes);
    // 5.2× 丢字诊断：排布阶段到底丢了多少省名（cands → placed，含强制放入的）
    if (typeof window !== 'undefined' && window.__SITIAN_LABEL_STATS__) {
      const pc = cands.filter((c) => c.kind === 'province').length;
      const pp = placedFinal.filter((p) => p.kind === 'province').length;
      window.__SITIAN_LABEL_STATS__.placed = pp + forced.length;
      window.__SITIAN_LABEL_STATS__.layoutDropped = Math.max(0, pc - pp - forced.length);
      window.__SITIAN_LABEL_STATS__.forced = forced.length;
      window.__SITIAN_LABEL_STATS__.riversHiddenByProvince = placed.length - placedFinal.length;
      window.__SITIAN_LABEL_STATS__.onePass = onePass ? 1 : 0;
      window.__SITIAN_LABEL_STATS__.retryPasses = retryPasses;
      window.__SITIAN_LABEL_STATS__.layout0Ms = Math.round(layout0Ms * 10) / 10;
      window.__SITIAN_LABEL_STATS__.retryMs = Math.round(retryMs * 10) / 10;
    }
    const plan = placedFinal.map((p) => ({
      kind: p.kind,
      text: p.text,
      style: p.style,
      highlight: !!p.highlight,
      wx: (p.cx - view.cameraX) / scale,
      wy: (p.cy - view.cameraY) / scale,
      lines: p.lines || null,
      rotate: p.rotate || 0,
      spine: p.spine || null,
      path: p.kind === 'river' ? (p.path || null) : null,
    }));
    plan.push(...forced);
    planCache = { refs, nums, plan };
    if (typeof window !== 'undefined' && window.__SITIAN_LABEL_STATS__
      && typeof performance !== 'undefined') {
      const tEnd = performance.now();
      window.__SITIAN_LABEL_STATS__.planMs = Math.round((tEnd - planT0) * 10) / 10;
      window.__SITIAN_LABEL_STATS__.collectMs = Math.round((tLabels - planT0) * 10) / 10;
      window.__SITIAN_LABEL_STATS__.fitMs = Math.round((tFit - tLabels) * 10) / 10;
      window.__SITIAN_LABEL_STATS__.layoutMs = Math.round((tEnd - tFit) * 10) / 10;
    }
    return plan;
  }

  function samePlanKeys(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  let planPending = null;
  const PLAN_CHUNK_MS = 7;

  function cancelPlanPending() {
    if (planPending && planPending.timer != null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(planPending.timer);
      clearTimeout(planPending.timer);
    }
    planPending = null;
  }

  function schedulePlanChunk() {
    if (typeof requestAnimationFrame === 'function') {
      planPending.timer = requestAnimationFrame(runPlanChunk);
    } else {
      planPending.timer = setTimeout(runPlanChunk, 16);
    }
  }

  function nowMs() {
    return (typeof performance !== 'undefined' ? performance.now() : Date.now());
  }

  function runPlanChunk() {
    const p = planPending;
    if (!p) return;
    p.timer = null;
    const t0 = nowMs();
    let done = false;
    while (nowMs() - t0 < PLAN_CHUNK_MS) {
      if (p.gen.next().done) { done = true; break; }
    }
    // 排障读数（2026-12-03，开图 1.4 秒的判决书）：这些切片**跑在 render() 之外**，
    // 渲染计时里看不到它们。实测要回答的是“一刀 7ms 真的只砍 7ms 吗” ——
    // 某个 gen.next() 自己就能吃掉几百毫秒（一次 fit 里要量很多字宽）。
    // 累计口径（不参与渲染语义，页面加载起算）；单独一个键，避免被 planWork 里的
    // `__SITIAN_LABEL_STATS__ = {…}` 整对象覆盖掉。
    if (typeof window !== 'undefined' && typeof performance !== 'undefined') {
      const elapsed = nowMs() - t0;
      const c = window.__SITIAN_LABEL_CHUNKS__
        || (window.__SITIAN_LABEL_CHUNKS__ = { chunks: 0, maxMs: 0, overruns: 0, totalMs: 0 });
      c.chunks += 1;
      c.totalMs = Math.round((c.totalMs + elapsed) * 10) / 10;
      c.lastMs = Math.round(elapsed * 10) / 10;
      if (elapsed > c.maxMs) c.maxMs = Math.round(elapsed * 10) / 10;
      // 4× 预算 = 明显超时（7ms 的切片砍出 28ms+ 就是在拖帧）
      if (elapsed >= PLAN_CHUNK_MS * 4) c.overruns += 1;
    }
    if (!done) { schedulePlanChunk(); return; }
    planPending = null;
    if (typeof window !== 'undefined' && typeof window.__SITIAN_RENDER__ === 'function') {
      window.__SITIAN_RENDER__();
    }
  }

  function getPlan(view) {
    const st = buildPlanState(view);
    if (st.cached) return st.plan;
    const it = planWork(st);
    let r;
    do { r = it.next(); } while (!r.done);
    return r.value;
  }

  /**
   * 停稳后的增量 plan：先把**上一份完整 plan** 交给画布，fit 按 7ms 切片跑在后续帧，
   * 算完触发一帧重绘。相机/数据键一变就取消旧切片（不把半成品塞进画布）。
   */
  function getPlanIncremental(view) {
    if (view.mode !== 'scenario') return [];
    if (typeof window !== 'undefined' && window.__SITIAN_LABEL_PLAN_SYNC__) return getPlan(view);
    const st = buildPlanState(view);
    if (st.cached) return st.plan;
    if (planPending && samePlanKeys(planPending.refs, st.refs)
      && samePlanKeys(planPending.nums, st.nums)) {
      return planCache.plan || [];
    }
    cancelPlanPending();
    const gen = planWork(st);
    planPending = { gen, refs: st.refs, nums: st.nums, timer: null };
    schedulePlanChunk();
    return planCache.plan || [];
  }

  /**
   * 省名沿脊线逐字排（P2，2026-11-29）：与河名共用 `layoutTextAlongPath` / `drawTextAlongPath`。
   * 排布阶段已经验证过“脊线够长、逐字都在省内”，这里只负责画；画不出来返回 false，退回直排。
   */
  function drawProvinceNameAlongSpine(c, view, lb, scale) {
    const pts = lb.spine;
    if (!Array.isArray(pts) || pts.length < 3 || !(scale > 0)) return false;
    const style = lb.style;
    const chars = Array.from(String(lb.text || ''));
    if (!chars.length) return false;
    const measure = (ch) => Math.max(2, measureTextWithStyle(ch, style).w - 6);
    const scr = pts.map((p) => ({ x: view.cameraX + p.x * scale, y: view.cameraY + p.y * scale }));
    const layout = layoutTextAlongPath(lb.text, scr, {
      fontSize: style.fontSize,
      letterSpacing: 1.5,
      maxTiltDeg: 55,
      measure,
    });
    if (!layout.ok || layout.placed.length < chars.length) return false;
    const placedWorld = layout.placed.map((p) => ({
      ch: p.ch,
      x: (p.x - view.cameraX) / scale,
      y: (p.y - view.cameraY) / scale,
      angle: p.angle,
    }));
    drawTextAlongPath(c, placedWorld, style, { screenScale: scale });
    return true;
  }

  /**
   * 河名沿河排字。
   *
   * 为什么不把整条河喂给 `layoutTextAlongPath`：避让排布已经判定“这个名字放在此处放得下”，
   * 按整条河的中点排字会让字跑离判定过的位置（那个位置可能正压着省名）。所以先把落点**投到河道上**，
   * 只取它两侧一段，再喂给沿路径排字 —— 判定与落字看的是同一处。
   */
  function drawRiverNameAlongPath(c, view, lb, scale) {
    const pts = lb && lb.path;
    if (!Array.isArray(pts) || pts.length < 2) return false;
    if (!(scale > 0)) return false;
    const style = lb.style || riverLabelTextStyle();
    const chars = Array.from(String(lb.text || ''));
    if (!chars.length) return false;
    const measure = (ch) => Math.max(2, measureTextWithStyle(ch, style).w - 6);
    const letterSpacing = 2.5;
    const textWidth = chars.reduce((sum, ch) => sum + measure(ch), 0)
      + letterSpacing * Math.max(0, chars.length - 1);

    const scr = pts.map((p) => ({ x: view.cameraX + p.x * scale, y: view.cameraY + p.y * scale }));
    const anchor = { x: view.cameraX + lb.wx * scale, y: view.cameraY + lb.wy * scale };
    const window = slicePathAroundPoint(scr, anchor, textWidth * 1.6);
    if (!Array.isArray(window) || window.length < 2) return false;
    // 🔴 2026-10-27：只把一小段折线喂给沿路径排字、**不判这段有多弯** → S 弯会让同一串字折回来。
    //    这里先量平直度（净位移/弧长）与最大转角：不够直就退回水平字。
    const winLen = pathLength(window);
    if (!(winLen > 1)) return false;
    const net = Math.hypot(window[window.length - 1].x - window[0].x,
      window[window.length - 1].y - window[0].y);
    const straightness = net / winLen;
    let maxTurn = 0;
    let prevAngle = null;
    for (let i = 1; i < window.length; i++) {
      const a = Math.atan2(window[i].y - window[i - 1].y, window[i].x - window[i - 1].x);
      if (prevAngle != null) {
        let d = Math.abs(a - prevAngle);
        if (d > Math.PI) d = Math.PI * 2 - d;
        if (d > maxTurn) maxTurn = d;
      }
      prevAngle = a;
    }
    if (straightness < 0.72 || maxTurn > 1.05) return false;   // 1.05rad ≈ 60°
    const layout = layoutTextAlongPath(lb.text, window, {
      fontSize: style.fontSize,
      letterSpacing,
      // 50°：45° 的斜河必须还能沿河排（test_156 的判据就是这个角度）
      maxTiltDeg: 50,
      measure,
    });
    if (!layout.ok || layout.placed.length < chars.length) return false;
    if (placedCharsOverlap(layout.placed, style.fontSize)) return false;
    const placedWorld = layout.placed.map((p) => ({
      ch: p.ch,
      x: (p.x + Math.sin(p.angle) * RIVER_NAME_NORMAL_OFFSET - view.cameraX) / scale,
      y: (p.y - Math.cos(p.angle) * RIVER_NAME_NORMAL_OFFSET - view.cameraY) / scale,
      angle: p.angle,
    }));
    drawTextAlongPath(c, placedWorld, style, { screenScale: scale });
    return true;
  }

  /** 画出排布结论里的指定档位（世界坐标 → drawStyledLabel） */
  function drawPlanned(c, view, kinds, cachedPlan = null, incremental = false) {
    const plan = Array.isArray(cachedPlan) && cachedPlan.length ? cachedPlan
      : (incremental ? getPlanIncremental(view) : getPlan(view));
    if (!plan.length) return;
    const scale = view.cameraScale;
    for (const lb of plan) {
      if (kinds.indexOf(lb.kind) < 0) continue;
      // 河名沿河：能沿折线排就沿，排不下才退回水平字（宁可横着，也别丢名字）
      if (lb.kind === 'river' && drawRiverNameAlongPath(c, view, lb, scale)) continue;
      // 省名沿脊线（P2）：排布阶段已验过“逐字在省内”，这里只负责画；失败退回直排
      if (lb.kind === 'province' && Array.isArray(lb.spine) && lb.spine.length >= 3) {
        if (drawProvinceNameAlongSpine(c, view, lb, scale)) continue;
      }
      // 2026-11-27（HRE 参考图）：贴边地名被画布裁半截。排布阶段没算屏幕边缘；
      // 这里不丢标签，只把落点**夹回画布内**（夹完可能与邻标重叠，但至少读得全）。
      const placed = clampLabelToCanvas(view, lb, scale);
      drawStyledLabel(c, lb.text, placed.x, placed.y, lb.style, {
        align: 'center',
        baseline: 'middle',
        screenScale: scale,
        highlight: lb.highlight,
        lines: lb.lines || undefined,
        rotate: placed.rotate,
      });
    }
  }

  /** 省名 + 势力名（门控在层里：两个开关各自生效） */
  function drawPolity(c, view, useCachedPlan = false) {
    if (!view.showPolityLabels && !view.showProvinceNames) {
      // 旧实现只判 showPolityLabels；两个开关都在时也得“单开省名”能出字
      if (!view.showProvinceNames) return;
    }
    if (view.mode !== 'scenario') return;
    // 2026-11-29（高频平移/缩放）：相机移动期不重排，直接画**上一次完整 plan** ——
    // 世界坐标没变，跟着相机平移/缩放；省名不再整层消失。停稳后 140ms 的 settles 再重排。
    const cached = useCachedPlan && planCache.plan && planCache.plan.length ? planCache.plan : null;
    drawPlanned(c, view, ['province', 'polity'], cached, !useCachedPlan);
  }

  /**
   * 地形注记（山系沿脊线 / 海域疏排 / 平原落点）。
   * 路径不够长/太陡时**退化为水平字** —— 宁可横着，也别让名字凭空消失。
   */
  function drawTerrain(c, view) {
    if (!view.showTerrainNames) return;
    // 档位闸门：最粗的 far 档不画地形注记（与城镇/河名同一条“缩小只剩势力名”的纪律）
    if (!detailCaps(view.labelDetail()).terrainNames) return;
    const labels = (view.baseMap && view.baseMap.terrainLabels) || [];
    if (!labels.length) return;
    const scale = view.cameraScale;
    if (!(scale > 0)) return;
    const W = view.w;
    const H = view.h;
    const style = scaleStyle(terrainLabelTextStyle(), view.labelScale());
    const toScreen = (p) => ({ x: view.cameraX + p.x * scale, y: view.cameraY + p.y * scale });

    for (const lb of labels) {
      const name = String((lb && lb.name) || '').trim();
      const kind = lb && lb.kind === 'sea' ? 'sea' : (lb && lb.kind === 'plain' ? 'plain' : 'range');
      const pts = (lb && lb.points) || [];
      if (!name || pts.length < (kind === 'plain' ? 1 : 2)) continue;
      // 🔴 2026-12-03（用户："海洋标注根本看不清，白边过浓"）：海名不能沿用陆地的"深字 + 浅描边"。
      //    深棕字压在深蓝海面上对比只有 ~1.5:1，读出来的其实是那圈奶白描边 —— 远看就是一团白边。
      //    海名改成**浅青字 + 深色细描边**（与陆地注记相反），描边只补一点轮廓。
      const st = kind === 'sea'
        ? {
            ...style,
            color: '#d7e6f0',
            stroke: { enabled: true, color: 'rgba(11, 26, 40, 0.62)', width: 1.1 },
          }
        : style;

      // 平原：点注记 —— 不参与沿路径排字，落在取的点上（视口外跳过）
      if (kind === 'plain') {
        const sp = toScreen(pts[0]);
        if (sp.x < -60 || sp.x > W + 60 || sp.y < -30 || sp.y > H + 30) continue;
        drawStyledLabel(c, name, pts[0].x, pts[0].y, st, {
          align: 'center', baseline: 'middle', screenScale: scale,
        });
        continue;
      }

      // 视口裁剪（整条线都在屏外就跳过）
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) {
        const sp = toScreen(p);
        if (sp.x < minX) minX = sp.x;
        if (sp.x > maxX) maxX = sp.x;
        if (sp.y < minY) minY = sp.y;
        if (sp.y > maxY) maxY = sp.y;
      }
      if (maxX < -40 || minX > W + 40 || maxY < -40 || minY > H + 40) continue;

      const scr = pts.map(toScreen);
      const layout = layoutTextAlongPath(name, scr, {
        fontSize: st.fontSize,
        letterSpacing: kind === 'sea' ? 3 : 2,
        maxTiltDeg: 55,
        measure: (ch) => Math.max(2, measureTextWithStyle(ch, st).w - 6),
      });
      // 折叠退让：急弯处字叠字 → 退回水平字
      if (layout.ok && !placedCharsOverlap(layout.placed, st.fontSize)) {
        const placedWorld = layout.placed.map((p) => ({
          ch: p.ch,
          x: (p.x - view.cameraX) / scale,
          y: (p.y - view.cameraY) / scale,
          angle: p.angle,
        }));
        drawTextAlongPath(c, placedWorld, st, { screenScale: scale });
      } else {
        const mid = pts[Math.floor(pts.length / 2)] || pts[0];
        drawStyledLabel(c, name, mid.x, mid.y, st, {
          align: 'center', baseline: 'middle', screenScale: scale,
        });
      }
    }
  }

  /** 剧本浮动地名（`selectedScenario.labels`）—— 与 SVG 导出共用 `scenarioLabelTextStyle` */
  function drawScenarioLabels(c, view) {
    if (view.mode !== 'scenario' || !view.selectedScenario || !view.selectedScenario.labels) return;
    view.selectedScenario.labels.forEach(label => {
      // `align/baseline` 保持旧画布的“左上角锚点”，避免地名整体位移
      drawStyledLabel(c, label.text || '', label.x, label.y, scenarioLabelTextStyle(label), {
        align: 'left', baseline: 'alphabetic',
      });
    });
  }

  return { getPlan, drawPlanned, drawPolity, drawTerrain, drawScenarioLabels };
}
