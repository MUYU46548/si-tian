// utils/reliefLandMask.js — 浮雕栅格的**陆地区域**来源（2026-11-29；2026-12-15 改口径）
//
// ── 它解决什么（2026-11-29）────────────────────────────────────────────────────
// 剧本画布的浮雕底（`heightmapRaster` 的 `relief` 档）原来按**插值高度 ≥ 20** 分海陆。
// 高度场是**格点**上的，海岸线是**省界/海岸环**上的 —— 两条线最多差半格（cells 图上实测
// 一格 ≈ 3.8 世界单位 ≈ 8–12 屏幕像素）。于是陆色会从省色块外缘漏出去一条“浅黄沙滩”：
// 用户 2026-11-28 报的「诡异海滩」里，最显眼的那圈就是它，不是色带本身。
//
// ── 2026-12-15 改口径（用户：水域几何只许一份，不要两套甚至三套）───────────────
// 旧口径只认 `baseMap.landFeatures`（生成器 / .map 导入时另存的那圈海岸）。
// 但**画面上“哪里是陆”是省份填色决定的**（`provinces.fill` 盖在浮雕上），
// 海岸带（`buildLandSeaCoastLines` / `buildLandUnionCoastLines`）、省界（共边索引）、
// 河流裁剪（`getLandMask()`）也都已经是**省并集**。浮雕再用 landFeatures = 第二套几何：
// 在 `landFeatures` 比省并集大的地方（本项目实测：湾区点落在 landFeatures 环内、却没有省），
// 浮雕档会把海涂成陆色。
//
// 现在：**省份驱动的图（≥ `PROVINCE_MASK_MIN` 个省）一律用省并集的边界环**（`buildLandUnionCoastLines`
// —— 与填色/海岸带/省界同一条曲线），只有没省 / 省很少的图才退回 landFeatures。
// 排障口 `window.__SITIAN_RELIEF_MASK_SOURCE__ = 'features' | 'provinces'` 可以强制对照。
//
// 为什么闸门是“省的数量”而不是面积比：`landFeatures` 的环在本项目里连海也一起圈住（实测湾区点
// 落在 landFeatures 环内），拿面积比去判会把它当“陆地”，把省并集判成“没铺满”。省就是这张图的陆。
//
// 纯函数、不碰 canvas / Vue / store：栅格化在 heightmapRaster 里做，这里只决定“拿哪些环”。

/** 省数量达到多少才算“省份驱动的图”（低于它退回 landFeatures） */
export const PROVINCE_MASK_MIN = 8;

/**
 * 浮雕掩膜是否启用（排障/对照口：`window.__SITIAN_RELIEF_MASK__ = false` 关掉）。
 * 默认开 —— 没写这一句时与“产品口径”一致。
 */
export function reliefMaskEnabled() {
  if (typeof window === 'undefined' || !window) return true;
  return window.__SITIAN_RELIEF_MASK__ !== false;
}

/**
 * 省份驱动的图里，**省并集**的环（每个陆地省的填色环 + 额外环）。
 *
 * ⚠️ 2026-12-15 踩过的坑：不要拿 `buildLandUnionCoastLines(terrain)` 当掩膜 ——
 *    那返回的是**海岸折线链**（在省交界处断链，本项目实测 10,249 条开放折线），
 *    `buildLandMaskRaster` 对每条链 `closePath()` 会闭出一堆不存在的多边形。
 *    掩膜要的是“填得出来”的闭合省环 —— 与填色同一条几何。
 */
function provinceUnionRings(baseMap) {
  const terrain = baseMap && Array.isArray(baseMap.terrain) ? baseMap.terrain : null;
  if (!terrain || terrain.length < PROVINCE_MASK_MIN) return null;
  const rings = [];
  for (let i = 0; i < terrain.length; i++) {
    const p = terrain[i];
    if (!p || p.kind === 'sea') continue;
    if (Array.isArray(p.points) && p.points.length >= 3) rings.push(p.points);
    const extra = Array.isArray(p.extraRings) ? p.extraRings : null;
    if (extra) {
      for (let k = 0; k < extra.length; k++) {
        const r = extra[k];
        const pts = r && Array.isArray(r.points) ? r.points : r;
        if (Array.isArray(pts) && pts.length >= 3) rings.push(pts);
      }
    }
  }
  return rings.length ? rings : null;
}

/**
 * 掩膜来源（排障/样式键用）：'provinces' | 'features' | 'none'
 * @param {object} baseMap
 */
export function reliefMaskSource(baseMap) {
  if (typeof window !== 'undefined' && window) {
    const forced = window.__SITIAN_RELIEF_MASK_SOURCE__;
    if (forced === 'features' || forced === 'provinces') return forced;
  }
  const terrain = baseMap && Array.isArray(baseMap.terrain) ? baseMap.terrain : null;
  if (terrain && terrain.length >= PROVINCE_MASK_MIN) return 'provinces';
  const feats = baseMap && Array.isArray(baseMap.landFeatures) ? baseMap.landFeatures : [];
  for (const f of feats) {
    if (f && Array.isArray(f.points) && f.points.length >= 3) return 'features';
  }
  return 'none';
}

/**
 * 取浮雕掩膜要用的陆地环（世界坐标的闭合环数组）。
 *
 * @param {object} baseMap 当前底图
 * @returns {Array<Array<{x:number,y:number}|number[]>>|null}
 */
export function reliefLandRings(baseMap) {
  if (!baseMap) return null;
  const src = reliefMaskSource(baseMap);
  if (src === 'provinces') {
    const rings = provinceUnionRings(baseMap);
    if (rings && rings.length) return rings;
  }
  const feats = Array.isArray(baseMap.landFeatures) ? baseMap.landFeatures : [];
  const rings = [];
  for (let i = 0; i < feats.length; i++) {
    const f = feats[i];
    const pts = f && Array.isArray(f.points) ? f.points : null;
    if (pts && pts.length >= 3) rings.push(pts);
  }
  return rings.length ? rings : null;
}

// ── 掩膜指纹（2027-01-01；缓存键用，不是内容哈希）───────────────────────────────
// 为什么按“数组引用 id”而不是内容哈希：本仓写口一律整体替换数组（`{...m, terrain: next}`），
// 换数组即换内容 —— 与 `provinceEditing.js#terrainShape` 同一条纪律，且不扫全量点。
// 地形档的新渲染（`scenario/terrainLayerRaster.js`）海岸掩膜取自这些环；地形/省界一改
// 掩膜就变，缓存键必须跟着变（否则“改了省界，地形档海岸不动”，而且静默）。
const RING_REF_IDS = new WeakMap();
let ringRefSeq = 0;
function ringRefId(arr) {
  if (!arr || typeof arr !== 'object') return 0;
  let id = RING_REF_IDS.get(arr);
  if (!id) { id = ++ringRefSeq; RING_REF_IDS.set(arr, id); }
  return id;
}

/**
 * 陆地掩膜来源的**缓存指纹**：来源（provinces / features / none）+ 环数组引用 id + 省数。
 * 同一份底图（数组引用不变）恒等；写口替换数组后必变。
 * @param {object} baseMap
 * @returns {string}
 */
export function reliefLandRingsKey(baseMap) {
  const src = reliefMaskSource(baseMap);
  const terrain = baseMap && baseMap.terrain;
  const feats = baseMap && baseMap.landFeatures;
  const n = Array.isArray(terrain) ? terrain.length : 0;
  return `${src}:${ringRefId(terrain)}:${ringRefId(feats)}:${n}`;
}
