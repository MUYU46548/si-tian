// scenario/reliefRasterSlot.js — 浮雕整幅栅格的「只长不缩」槽（2026-11-08）
//
// 背景（3000 省 / 15.4 万格压测，用户：“放大一下就卡两秒”）：浮雕栅格的缓存键里带
// `bakeWidthFor(hm, cameraScale)` —— 那是**按当前缩放算的烘焙宽度**，于是
//   ① 开图时相机变一次（适屏）就重烘整张（实测多付 1.1s）；
//   ② 滚轮放大跨过一档（1.6×）就重烘整张，实测 **2.76s 一帧**。
// 这两笔都不是“数据变了”，而是“同一个高度图换了个尺寸重画”。
//
// 口径：**只长不缩**。手里的画布宽度 ≥ 当前需要的宽度 → 直接复用（放大时 `drawImage`
// 双线性放大，清晰度由视口块 `viewBake.js` 补）；只有需要**更宽**（真的放大超过了已有精度）
// 或高度图换对象（涂抹 / 撤销 / 重采样 / 换图都会换对象）时才重烘。
// 观感只在“缩回去”时略有不同：原来是重烘一张更小的，现在用大图缩下来 —— 更清晰，不会更糊。
//
// 为什么单独一个模块：`ScenarioMap.vue` 有 6,120 行闸门（`unit/test_scenario_map_split.js` m1），
// 这段解释与状态放进去就要挤掉别的代码。
//
// ── 落盘缓存（2026-12-03，用户："一次烘焙好的地形底图非常有潜力"）────────────────────
// 内存槽只管"这一次运行"；关掉应用再开，整幅还是要重烘（实测 549ms / 1152×722）。
// 所以烘完顺手写一份 PNG 到 IndexedDB（`scenario/reliefCacheIdb.js`，键 = 内容指纹 + 口径），
// 下次开图**先查盘**：命中就直接贴、不烘。任何异常（隐私模式 / 配额满）都静默降级成"没缓存"。

import { buildHeightmapRaster, reliefStyleKey } from '../utils/heightmapRaster';
import { heightmapStamp } from '../utils/heightmapStamp';

export { heightmapStamp };
import { reliefLandRings, reliefMaskEnabled, reliefMaskSource } from '../utils/reliefLandMask';
import { idbGetRelief, idbPutRelief } from './reliefCacheIdb';
import { notifyRerender } from './rasterRefine';

/**
 * 浮雕烘焙的取色参数（**唯一一份**）：整幅栅格与视口块（`viewBake.js`）必须同口径，
 * 否则放大后的那一块会比底图更亮/更暗（2026-11-04 那圈"阴影"就是这么来的）。
 */
export const RELIEF_BAKE_OPTS = Object.freeze({ shade: 0.85, min: 0.9, max: 1.02 });

/** 当前底图要不要给浮雕陆地掩膜（cells 地图才给；排障口 `__SITIAN_RELIEF_MASK__ = false` 关） */
export function reliefLandRingsFor(baseMap) {
  return reliefMaskEnabled() ? reliefLandRings(baseMap) : null;
}

let slot = { hm: null, stamp: '', width: 0, styleKey: '', raster: null };

// ── 项目里的浮雕图（`baseMap.reliefCache`，"画完就存"）────────────────────────────
// 解码是异步的（data URL → Image），但项目里那张是**同步可得**的，所以只要解码快，
// 首帧就让路几毫秒（返回 null），下一秒重画就能贴上；解不出来就标记失败，绝不死等。
const projDecoded = new Map();     // dk → raster
const projPending = new Map();     // dk → 开始解码的时间
const projFailed = new Set();      // dk → 解不出来（别再等）
let reliefCacheSink = () => {};    // 视图登记：把新烘的图写回项目
let lastWrittenKey = '';

/** 视图挂载时登记"把烘好的浮雕图写回项目"（唯一写口 = store.setBaseMapReliefCache） */
export function setReliefCacheSink(fn) {
  reliefCacheSink = typeof fn === 'function' ? fn : () => {};
}

async function decodeDataUrl(rec) {
  if (!rec || !rec.dataUrl || typeof document === 'undefined') return null;
  try {
    // 2026-12-03：先用 `createImageBitmap(blob)` —— 解码在浏览器线程里做，比 `new Image()`
    // 快得多（实测 Image 路径 1362ms，而现烘只要 531ms，等于白存）。失败再退回 Image。
    const cv = document.createElement('canvas');
    if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
      const blob = await (await fetch(rec.dataUrl)).blob();
      const bmp = await createImageBitmap(blob);
      cv.width = bmp.width;
      cv.height = bmp.height;
      cv.getContext('2d').drawImage(bmp, 0, 0);
      if (typeof bmp.close === 'function') bmp.close();
      return { canvas: cv, minX: rec.minX, minY: rec.minY, w: rec.w, h: rec.h };
    }
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('decode-failed'));
      i.src = rec.dataUrl;
    });
    cv.width = img.naturalWidth || img.width;
    cv.height = img.naturalHeight || img.height;
    cv.getContext('2d').drawImage(img, 0, 0);
    return { canvas: cv, minX: rec.minX, minY: rec.minY, w: rec.w, h: rec.h };
  } catch (e) {
    return null;
  }
}

/**
 * **装载期预热**（2026-12-03）：项目一读进来就按 `reliefCache` 开始解小档/清晰版。
 * 为什么必须在这儿：实测画布第一帧才发起解码时，回调被排在"画省界/标签"之后（39KB 的图
 * 也要 1568ms 才回来）—— 不是解码慢，是主线程没空。装载期发起，第一帧前就能拿到。
 */
export function warmReliefFromProject(baseMap) {
  try {
    const rec = baseMap && baseMap.reliefCache;
    const hm = baseMap && baseMap.heightmap;
    if (!rec || !rec.key || !hm) return;
    const dk = `${heightmapStamp(hm)}|${reliefStyleKey(reliefMaskSource(baseMap))}`;
    if (rec.key !== dk) return;                     // 过期（换了色带 / 高度图 / 掩膜口径）
    if (rec.thumb && rec.thumb.dataUrl && !thumbDecoded.has(dk) && !thumbPending.has(dk)) {
      startThumbDecode(rec.thumb, dk);
    }
    startFullDecode(rec, dk);
  } catch (e) { /* 预热失败不影响装载 */ }
}

/**
 * 项目里存的那张浮雕图命中就直接用；正在解码时返回 `null`（这一帧先不画浮雕）。
 *
 * 两档（2026-12-03 用户选"小档先顶一帧"）：
 *   · `rec.thumb`（288 宽，几十 KB）→ **先贴**：解码几十毫秒，屏幕上不出现空地形；
 *   · `rec.dataUrl`（1152 宽）→ 视觉够清晰的那张，解好之后**替换**掉小档并重画一帧。
 * 语义：undefined = 项目里没有（或过期）→ 调用方照常现烘；null = 有、正在解小档 → 这一帧先不烘。
 */
function useProjectCache(baseMap, dk, need, hm, stamp, styleKey) {
  const rec = baseMap && baseMap.reliefCache;
  const dbg = (...a) => {
    try {
      if (typeof window !== 'undefined' && window && window.__SITIAN_RELIEF_CACHE_DEBUG__) console.error('[relief-proj]', ...a);
    } catch (e) { /* 日志 */ }
  };
  if (!rec || rec.key !== dk || projFailed.has(dk)) return undefined;
  dbg('cache', 'need=', need, 'fullW=', rec.width, 'thumb=', !!(rec.thumb && rec.thumb.dataUrl));

  // ① 清晰版已经解好 → 直接用
  const full = projDecoded.get(dk);
  if (full && Number(rec.width) >= need) {
    slot = { hm, stamp, width: Number(rec.width) || need, styleKey, raster: full };
    return full;
  }

  // ② 小档已经解好 → 先贴它（同时后台解清晰版）
  const thumb = thumbDecoded.get(dk);
  if (thumb) {
    slot = { hm, stamp, width: Math.max(need, Number(rec.width) || need), styleKey, raster: thumb };
    startFullDecode(rec, dk);
    return thumb;
  }

  // ③ 小档没解 → 立刻开始解；这一帧让路（解码通常几十毫秒，比现烘 0.5s 划算）
  const thumbRec = rec.thumb && rec.thumb.dataUrl ? rec.thumb : null;
  if (thumbRec) {
    if (!thumbPending.has(dk) && !thumbFailed.has(dk)) startThumbDecode(thumbRec, dk);
    const deferOn = typeof window === 'undefined' || !window || window.__SITIAN_RELIEF_DEFER__ !== false;
    if (deferOn && thumbPending.has(dk) && Date.now() - thumbPending.get(dk) < 2000) return null;
  }
  // ④ 没有小档（老项目）→ 后台解清晰版，这一帧照常现烘
  startFullDecode(rec, dk);
  return undefined;
}

const thumbDecoded = new Map();
const thumbPending = new Map();
const thumbFailed = new Set();

function startThumbDecode(rec, dk) {
  const t0 = Date.now();
  thumbPending.set(dk, t0);
  decodeDataUrl(rec).then((raster) => {
    thumbPending.delete(dk);
    const ms = Date.now() - t0;
    try {
      if (typeof window !== 'undefined' && window && window.__SITIAN_RELIEF_CACHE_DEBUG__) {
        console.error('[relief-proj] thumb decode', ms + 'ms', raster ? 'ok' : 'fail');
      }
    } catch (e) { /* 日志 */ }
    if (!raster) { thumbFailed.add(dk); notifyRerender(); return; }
    thumbDecoded.set(dk, raster);
    notifyRerender();
  }).catch(() => { thumbPending.delete(dk); thumbFailed.add(dk); notifyRerender(); });
}

function startFullDecode(rec, dk) {
  if (projDecoded.has(dk) || projPending.has(dk) || projFailed.has(dk)) return;
  const t0 = Date.now();
  projPending.set(dk, t0);
  decodeDataUrl(rec).then((raster) => {
    projPending.delete(dk);
    const ms = Date.now() - t0;
    try {
      if (typeof window !== 'undefined' && window && window.__SITIAN_RELIEF_CACHE_DEBUG__) {
        console.error('[relief-proj] full decode', ms + 'ms', raster ? 'ok' : 'fail');
      }
    } catch (e) { /* 日志 */ }
    if (!raster) { projFailed.add(dk); notifyRerender(); return; }
    projDecoded.set(dk, raster);
    notifyRerender();
  }).catch(() => { projPending.delete(dk); projFailed.add(dk); notifyRerender(); });
}

// 落盘缓存：`disk` = 已经读进内存的那几张（key → {width, raster}）；`diskPending` = 正在读的 key
const disk = new Map();
const diskPending = new Map();   // dk → 开始读的时间（读盘期间先别烘，最多等 400ms）
const diskKey = (stamp, styleKey) => `${stamp}|${styleKey}`;

/** Blob(PNG) → 画布；解不出来就返回 null（当作没缓存） */
async function decodeRaster(rec) {
  if (!rec || !rec.blob || typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  // Blob 直接交给 createImageBitmap（线程外解码，比 new Image() 快）
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(rec.blob);
      cv.width = bmp.width;
      cv.height = bmp.height;
      cv.getContext('2d').drawImage(bmp, 0, 0);
      if (typeof bmp.close === 'function') bmp.close();
      return { canvas: cv, minX: rec.minX, minY: rec.minY, w: rec.w, h: rec.h };
    } catch (e) { /* 退回 Image 路径 */ }
  }
  const url = URL.createObjectURL(rec.blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('decode-failed'));
      i.src = url;
    });
    cv.width = img.naturalWidth || img.width;
    cv.height = img.naturalHeight || img.height;
    cv.getContext('2d').drawImage(img, 0, 0);
    return { canvas: cv, minX: rec.minX, minY: rec.minY, w: rec.w, h: rec.h };
  } catch (e) {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 剧本视图浮雕栅格（`ScenarioMap` 的唯一入口，2026-11-29 从组件里搬出来）。
 *
 * 搬出来的原因：`ScenarioMap.vue` 有 6,120 行闸门（`unit/test_scenario_map_split.js` m1），
 * 而这一刀要加"陆地掩膜 + 色带候选"两个口径 —— 放在组件里就得挤掉别的代码。
 *
 * 口径：
 *   · 色带：`utils/landmassRelief.js`（`paper` 现状 / `cool` 候选；排障口 `__SITIAN_RELIEF_RAMP__`）；
 *   · 掩膜：有 `landFeatures` 的图（cells / 导入 .map）把浮雕的海陆分界对齐到**画出来的海岸线**
 *     （`utils/reliefLandMask.js`；排障口 `__SITIAN_RELIEF_MASK__ = false` 关）；
 *   · 阴影：2026-11-04（暮雨"这些奇怪的阴影，尤其是海岸边界"）把 `shade` 从 1.25 收到 0.85、
 *     明暗区间 0.90~1.02 —— 阴影只负责"坡向"，不再负责"脏"。
 */
export function reliefRasterForBaseMap(hm, need, baseMap) {
  const styleKey = reliefStyleKey(reliefMaskSource(baseMap));
  const stamp = heightmapStamp(hm);
  const dk = `${stamp}|${styleKey}`;
  // ① 项目里存着的那张（"画完就存"，2026-12-03）：命中就直接贴，**一次都不烘**
  const fromProject = useProjectCache(baseMap, dk, need, hm, stamp, styleKey);
  if (fromProject === null) return null;          // 正在解码：这一帧先不画浮雕（通常 <15ms）
  if (fromProject) return fromProject;
  const raster = reliefRasterFor(hm, need, styleKey, (width) => buildHeightmapRaster(hm, 'relief', {
    ...RELIEF_BAKE_OPTS, bakeWidth: width,
    landRings: reliefLandRingsFor(baseMap),
  }));
  // ② 现烘出来的这张：写回项目（同一份 dk 只写一次），下次开图就不用再烘
  const stored = baseMap && baseMap.reliefCache;
  const storedW = stored && stored.key === dk ? Number(stored.width) || 0 : 0;
  if (raster && raster.canvas && lastWrittenKey !== dk && !(storedW > (Number(slot.width) || 0))) {
    lastWrittenKey = dk;
    try {
      if (typeof raster.canvas.toDataURL === 'function') {
        const dataUrl = raster.canvas.toDataURL('image/png');
        if (dataUrl && dataUrl.length > 1024 && dataUrl.length <= 1_500_000) {
          reliefCacheSink({
            key: dk,
            width: Number(slot.width) || 0,
            minX: raster.minX, minY: raster.minY, w: raster.w, h: raster.h,
            dataUrl,
          });
        }
      }
    } catch (e) { /* 写回失败不影响这一帧 */ }
  }
  return raster;
}

/**
 * 预热落盘缓存（**在高度图一到就调，别等第一次绘制** —— 读盘是异步的，
 * 等绘制时才发起，第一次绘制注定还是要现烘，缓存等于白存）。
 * 命中后 `reliefRasterFor` 会直接贴、不烘。
 */
export function warmReliefDiskCache(hm, styleKey) {
  if (!hm || typeof indexedDB === 'undefined') return;
  const dk = diskKey(heightmapStamp(hm), String(styleKey || ''));
  if (disk.has(dk) || diskPending.has(dk)) return;
  diskPending.set(dk, Date.now());
  idbGetRelief(dk).then(async (rec) => {
    diskPending.delete(dk);
    if (!rec) return;
    const raster = await decodeRaster(rec);
    if (!raster) return;
    disk.set(dk, { width: Number(rec.width) || 0, raster });
    notifyRerender();
  }).catch(() => { diskPending.delete(dk); });
}

/**
 * 取（必要时烘）浮雕整幅栅格。
 * @param {object} hm 高度图（**对象引用**就是缓存键：换对象 = 内容变了）
 * @param {number} need 当前缩放需要的烘焙宽度（`bakeWidthFor` 算出来的）
 * @param {string} styleKey 色带/掩膜等**不影响几何但影响像素**的口径（2026-11-29）：
 *        改候选色带或关掉掩膜时必须重烘，否则"改了没反应"（同 2026-11-16 那条缓存键纪律）。
 * @param {(width:number)=>object} build 烘焙函数（返回 `{canvas,minX,minY,w,h}`）
 * @returns {object|null}
 */
/** 视图用的一行封装：口径（色带+掩膜）由本模块自己算，调用方只给高度图 */
export function warmReliefForBaseMap(hm, baseMap) {
  warmReliefDiskCache(hm, reliefStyleKey(reliefMaskSource(baseMap)));
}

export function reliefRasterFor(hm, need, styleKey, build) {
  if (!hm) return null;
  const key = String(styleKey || '');
  const stamp = heightmapStamp(hm);
  // ① 内存槽命中：内容指纹相同 + 口径相同 + 已有宽度够用
  if (slot.raster && slot.stamp === stamp && slot.styleKey === key && slot.width >= need) return slot.raster;
  const dk = diskKey(stamp, key);
  const dbg = (...a) => { try { if (typeof window !== 'undefined' && window && window.__SITIAN_RELIEF_CACHE_DEBUG__) console.error('[relief-slot]', ...a); } catch (e) { /* 日志 */ } };
  dbg('call', Math.round(performance.now()), 'slotHit=', !!(slot.raster && slot.stamp === stamp && slot.styleKey === key && slot.width >= need), 'cached=', !!disk.get(dk), 'pending=', diskPending.has(dk));
  // ② 落盘缓存命中（上次运行烘的那张）→ 直接提升进内存槽，**不烘**
  const cached = disk.get(dk);
  if (cached && cached.width >= need) {
    slot = { hm, stamp, width: cached.width, styleKey: key, raster: cached.raster };
    return cached.raster;
  }
  // ③ 盘上还没读进来：异步读一次（读完重画一帧，这一帧先用现烘的）
  if (!cached && !diskPending.has(dk)) {
    diskPending.set(dk, Date.now());
    idbGetRelief(dk).then(async (rec) => {
      diskPending.delete(dk);
      if (!rec) { notifyRerender(); return; }
      const raster = await decodeRaster(rec);
      if (!raster) { notifyRerender(); return; }
      disk.set(dk, { width: Number(rec.width) || 0, raster });
      notifyRerender();
    }).catch(() => { diskPending.delete(dk); notifyRerender(); });
  }
  // ③.5 **不要再做"读盘期间先不烘"**（2026-12-03 实测两次，都失败）：
  //   首次绘制发生在适屏还没停稳的时候（need 会从 1024 跳到 1152），让路只会把烘焙推到
  //   一个更小的宽度，然后又因为宽度不够再烘一次 —— 实测从 2 张变成 3 张，还丢了一帧浮雕。
  //   正解在装载链路：**定稿时烘一张、开图前就拿到**（方寸卡「地形底图一次烘焙」的下一步）。
  // ④ 现烘，并顺手落盘（下一次开图就不用烘了）
  const built = build(need);
  if (built) {
    slot = { hm, stamp, width: need, styleKey: key, raster: built };
    try {
      if (built.canvas && typeof built.canvas.toBlob === 'function') {
        built.canvas.toBlob((blob) => {
          if (!blob) return;
          idbPutRelief(dk, {
            width: need, blob, minX: built.minX, minY: built.minY, w: built.w, h: built.h,
          }).then((ok) => { if (ok) disk.set(dk, { width: need, raster: built }); }).catch(() => {});
        }, 'image/png');
      }
    } catch (e) { /* 落盘失败不影响这一帧 */ }
  }
  return built;
}

/** 排障口：当前槽里那张的宽度 / 是不是有货 / 烘到哪了（`window.__SITIAN_RELIEF_SLOT__`） */
export function reliefSlotInfo() {
  const cv = slot.raster && slot.raster.canvas;
  const bake = cv && cv.__sitianBake;      // 分块烘焙时挂的状态（同 heightmapRaster#buildSmoothRaster）
  return {
    hasRaster: !!cv,
    width: slot.width,
    styleKey: slot.styleKey,
    done: bake ? !!bake.done : !!cv,       // 同步烘 / 未烘：有画布即视为完成
    progress: bake ? bake.progress : (cv ? 1 : 0),
    hm: slot.hm ? 'obj' : null,
  };
}

// 排障口挂到 window（2026-11-16）：注释里一直写着 `window.__SITIAN_RELIEF_SLOT__`，但从没挂上过 ——
// 真机探针读到的永远是 null，看起来像“没烘过”，实际是“没人挂”。烘焙宽度/命中与否要靠它判。
if (typeof window !== 'undefined' && window) window.__SITIAN_RELIEF_SLOT__ = reliefSlotInfo;

// ── 国色块山体阴影乘子图（2026-12-11）─────────────────────────────────────────
//
// 为什么**另开一个槽**，不复用 `reliefRasterFor` 的：那个槽按口径整张换（`slot.styleKey` 一变
// 就重烘），两份图交替取用会每帧互相踢掉 → 每帧重烘几百毫秒。两份图的生命周期也不同：
// 浮雕跟“用户勾没勾图层”走，乘子图跟“政治档要不要透地形”走。
//
// 宽度取 1024：明暗虽然是低频信息，但**网格粒度的坡向**在 512 下会被平均掉 ——
// 实测 512 时起伏是“40~80px 的大色斑”（像脏了），放大到屏幕要直接拿格间高差，
// 1024 才留得住山脊线。分块烘（默认 progressive）是为了不在开图首帧冻 0.6 秒。
const COUNTRY_SHADE_STYLE = 'country-shade-v1';
let shadeSlot = null;

/**
 * 取（必要时烘）政治档用的山体阴影乘子图（白 = 不变、灰 = 压暗）。
 *
 * @param {object} hm 高度图（**对象引用**即缓存键：换对象 = 内容变了）
 * @param {number} [width] 烘焙宽度（默认 1024）
 * @returns {{canvas:HTMLCanvasElement,minX:number,minY:number,w:number,h:number}|null}
 */
export function countryShadeRasterFor(hm, width, gains) {
  if (!hm) return null;
  const need = Math.max(128, Math.round(Number(width) || 1024));
  const g = gains || {};
  // 口径进缓存键：改了系数必须重烘，否则“改了没反应”（同 reliefSlot 的 styleKey 纪律）
  const gk = [g.altGain, g.lightGain, g.norm].map((v) => (Number.isFinite(v) ? v.toFixed(3) : '-')).join(',');
  const stamp = heightmapStamp(hm);
  if (shadeSlot && shadeSlot.stamp === stamp
      && shadeSlot.styleKey === COUNTRY_SHADE_STYLE + gk && shadeSlot.width >= need) {
    return shadeSlot.raster;
  }
  // 2026-12-11：试过这里烘 `'satellite'`（生物群系色）当亮度板，实测**没有收益**，
  //   已撤回：HF 3.19 → 3.29（+3%，噪声级）、S 0.342 → 0.340。而且它多付一次海深取色。
  //   结论：亮度板的“地理身份”补不上来不是因为取哪张色带，而是高度场分辨率（见 FAQ 口径）。
  const built = buildHeightmapRaster(hm, 'shade', {
    bakeWidth: need, shade: 1,
    altGain: g.altGain, lightGain: g.lightGain, norm: g.norm,
  });
  if (built) shadeSlot = { stamp, width: need, styleKey: COUNTRY_SHADE_STYLE + gk, raster: built };
  return built;
}
