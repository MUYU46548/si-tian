// scenario/layers/provinces.js — 剧本视图“省界”层（N1 刀 1，2026-10-30）
//
// 从 `ScenarioMap.vue` 搬出来：**省份填色/描边（含 EU4 斜线、选中描边）** 与 **省界两遍法**。
// 口径原样保留（改观感的事不在这一刀里）：
//   · 地形/温度/降水这类**栅格图层**打开时，省份只描边不填色（`fills:false`）；
//   · 海域省由 `landsea` 栅格的深度色带负责，不再盖 SEA_FILL，只留虚线海界；
//   · 同色 1.6px 描边抹掉相邻两省在共享弧上的亚像素缝；不填色时省界必须自己画出来；
//   · EU4 斜线底色用**旧主**色、斜线用**新主**色（不引入新色相）；
//   · 省界**两遍**：先全部普通界（不透明统一线宽），再叠选中/多选/合并目标。
//
// `view` 字段（由 `ScenarioMap.makeLayerView()` 提供）：
//   baseMap, rasterLayer, altStraight, px, SEA_EDGE, BORDER_COLOR,
//   PROVINCE_BORDER_COLOR, PROVINCE_BORDER_PX,
//   rawTerrain(), rawProvOf(prov), provincePathFor(rp, altStraight), getProvinceColor(rp),
//   timeline, eraIndex, date, diffMode, mode, isStriped(tl, k, id, at), polityColor(sc, owner),
//   provinceBBox(rp), selectedProvince, multiSelect, mergeProvId

import { buildPolityOwnerLoops, buildPolityBorderChains, buildPolityBorderChainsSteps } from '../polityBorders.js';
import { landUnionFor } from '../landUnion.js';
import { ringAreaCentroid } from '../../utils/polityLabels.js';
import { mixCssColor } from '../../utils/colorMix';
import { renderEdgeIndexFor, edgeIndexFor, prepareRenderEdgeIndexSteps, prepareEdgeIndexSteps } from '../../utils/vertexSharing.js';
import { provinceRings, ringPointsForRender } from '../../utils/provinceShape.js';
import { pickProvinceBorderEdges } from '../../utils/provinceBorderEdges.js';
import { extendChainEndsToCoast, extendChainEndsToCoastSteps } from '../../utils/borderChainToCoast.js';
import { SEA_ZONE_BORDER_COLOR } from '../../utils/scenarioPalette.js';
import { drawLakeSurfaces } from './lakes.js';

/** 政治档“无主露真地形”（2027-01-02，问卷 1232-sitian-terrain-landscape S1=A）：
 *  landsea 档 + 非导出 + 开关开 → 无主省份跳过国色填充/同色描边，露出底下垫的地形栅格（EU4 口径）。
 *  开关由 ScenarioMap 的 view.unownedReveal 注入（层里不新增渲染模块 import，单测临时拷贝不用加文件）。 */
function unownedTerrainPass(view) {
  return !!(view && view.unownedReveal && !view.forExport);
}
/** 省份当前有主？ownerKeyOf 缺失（旧桩）按“有主”处理，绝不误删填色 */
function provinceOwned(view, prov) {
  if (!view || typeof view.ownerKeyOf !== 'function') return true;
  try { return !!view.ownerKeyOf(prov); } catch (e) { return true; }
}

// 2026-12-22：首帧同色描边的离屏蒙版缓存（原因见 paintProvinceBodies 第二遍注释）
// 复用同一张画布，尺寸跟主画布一致；只存“同色描边 + 陆地并集蒙版”的中间结果。
let _provStrokeScratch = null;
function provScratchUsable(c) {
  return typeof document !== 'undefined' && c && c.canvas
    && typeof c.getTransform === 'function' && typeof c.drawImage === 'function';
}
function drawProvinceStrokesMasked(c, view, terrain, union, wash, pxSame) {
  const cw = c.canvas.width, ch = c.canvas.height;
  if (!_provStrokeScratch) _provStrokeScratch = document.createElement('canvas');
  const sc = _provStrokeScratch;
  if (sc.width !== cw || sc.height !== ch) { sc.width = cw; sc.height = ch; }
  const sg = sc.getContext('2d');
  if (!sg) return false;
  const unownedReveal = unownedTerrainPass(view);
  sg.setTransform(1, 0, 0, 1, 0, 0);
  sg.clearRect(0, 0, cw, ch);
  const m = c.getTransform();
  sg.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
  sg.lineJoin = 'round';
  sg.lineCap = 'round';
  for (let i = 0; i < terrain.length; i++) {
    const rp = view.rawProvOf(terrain[i]);
    if (rp.kind === 'sea') continue;
    if (unownedReveal && !provinceOwned(view, terrain[i])) continue;
    const fillCol = view.getProvinceColor(rp);
    if (!isOpaqueColor(fillCol)) continue;
    const path = view.provincePathFor(rp, view.altStraight);
    if (!path) continue;
    sg.globalAlpha = wash;
    sg.strokeStyle = fillCol;
    sg.lineWidth = pxSame;
    sg.stroke(path);
  }
  sg.globalAlpha = 1;
  sg.globalCompositeOperation = 'destination-in';
  sg.fillStyle = '#000';
  sg.fill(union);
  sg.globalCompositeOperation = 'source-over';
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.drawImage(sc, 0, 0);
  c.restore();
  return true;
}

/** 颜色是否不透明（半透明色描边会变成可见的深色轮廓线） */
export function isOpaqueColor(col) {
  if (typeof col !== 'string') return false;
  const m = col.match(/^rgba?\(([^)]+)\)$/i);
  if (!m) return true;                       // #rrggbb / 命名色 / hsl() → 当作不透明
  const parts = m[1].split(',').map((s) => s.trim());
  return parts.length < 4 || Number(parts[3]) >= 1;
}

// 2026-11-16（1 万/2 万省压测）：**每省的固定开销**是这一层的大头，但不是全部。
//   压测读数（`probe_scale_frames`，Vite+Edge headless，1080×634）：
//     3,000 省 暖帧 24.1ms ／ 10,000 省 292ms ／ 20,000 省 646ms
//   CPU 采样（2 万省，15 帧 6472ms）：restore 34.3% + save 13.6% + stroke 13.1%，
//   而真正的 `fill` 只有 4.6% —— 61% 花在“每个省两对 save/restore 加一次同色描边”上。
//
//   这一刀做了（**逐像素一致**：`drill_scenario_pixels --tag p20261116c` 主帧 hash 9910bd4 /
//   hashNoLabels 80b07d44 / riverHash 7be13ef5，与基线 v20261108l 三项全等）：
//     ① 整层一对 save/restore（原来每省 2 对 = 2 万省 4 万次状态栈进出）；
//     ② `politicalWash` / `px()` 提到循环外（一帧里是常量，原来每省现取 3~5 次）；
//     ③ `diffMode === 'outline'` 的 `changed.includes(id)` 改成按帧建一次 Set —— 原来是
//        每省一次 O(M) 线性查找（O(N·M)），语义不变只是换了查法。
//       （EU4 斜线 / 变化描边这两档仍然逐省：装饰必须压在**本省**的同色描边之上。）
//
//   实测结果（同一台机器，前后各跑一遍）：
//     · JS 侧 CPU：15 帧 6472ms → 4300ms（-33%）；
//     · **放大档帧时间 291~295ms → 28~69ms**（放大后大部分省在裁剪区外，省下的状态栈直接见效）；
//     · 适屏档帧时间基本没动（292 → 293~306ms）—— 因为瓶颈是**原生光栅化**（1 万次
//       stroke 相加 ≈ 180ms/帧），不是 JS。要动它必须换画法（省色块位图化），见
//       方寸卡 task-20261116-001，不在这一刀里。
//
//   🔴 试过并**否决**的写法（别再来一遍）：把同色描边按颜色合成 4 条 Path2D 一次描。
//      像素几乎一样（28px/最大差 1），但**性能是负的**：1 万省实测 stroke 从 45ms/帧
//      抬到 250ms/帧，整帧 301.6 → 575.6ms —— 一条 Path2D 里塞 2500 个闭合子路径，
//      Skia 的描边开销比“逐省小笔画”高约 5 倍。合批只对**一次性**的几何（省界第一遍）有效，
//      对“每帧都要描一遍”的路径反而更贵。
//
// 2026-11-16 第二刀（规模刀 2）：**省身改为可整幅烘焙的位图**（`scenario/provinceFillBake.js`）。
//   省数 ≥ 2000 且相机在适屏档时，整幅只烘一次、每帧 `drawImage` 一次；
//   位图失效键取对象引用（地形 / 剧本 / ownership / polities / 日期 / 档位），写口一换对象就重烘。
//   绘制实现仍然只有下面这一份 `paintProvinceBodies`（烘焙时 `px()` 换成烘焙分辨率）。
/**
 * 省身绘制：填色 + 同色描边 / 虚线海界 / 不填色时的省界。**唯一实现**。
 * 直接画（小项目、放大档、过渡期）与位图烘焙都走这里 —— 两份实现必然漂移。
 * 不在里面 save/restore：调用方负责外层状态。
 */
export function paintProvinceBodies(c, view, terrain, fills = true, opts = {}) {
  const alpha0 = c.globalAlpha;
  // 政治水洗（2026-11-03）：默认 1（= 旧口径，不透明）；浮雕底打开时 ~0.35
  // 2026-12-06：`countryShade` 模式（国色近不透明 + 灰度浮雕 multiply）会显式传 wash:1。
  const wash = opts.wash != null
    ? opts.wash
    : (view.politicalWash == null ? 1 : view.politicalWash);
  // 线宽都是“相机 → 像素”的函数，一帧里不变：提到循环外
  // 2.4px 是 WIP 在 5000 省上量出来的（RDP/Chaikin 后共边残留 1~2px 米色缝）。
  // ⚠️ 水洗 <1 时这条同色描边**不是隐形的**（fill 0.35 再叠 stroke 0.35 ≈ 0.58），
  //    宽度直接等于“边界变粗发黑”的量。HEAD 的 12-02 交点表已经把缝压到亚像素，
  //    所以这里保留 1.6（相邻两省各 0.8px），只靠“第二遍”保证它不被后画的填色切掉。
  const pxSame = view.px(1.6), pxNoFill = view.px(0.9);
  // 政治档无主露真地形（问卷 1232 S1=A）：无主省份跳过填色/同色描边 → 底下的地形栅格露出来
  const unownedReveal = unownedTerrainPass(view);
  // 2026-12-03（「省份边界像针扎」）：同色缝描边也走 miter → 每个尖角往外扎 1.6px 的刺。
  // 圆角接头后缝照样盖住、尖刺消失（`build/regen-terrain/crop-saw.png` 6× 对照）。
  c.lineJoin = 'round';
  c.lineCap = 'round';
  for (let i = 0; i < terrain.length; i++) {
    const rp = view.rawProvOf(terrain[i]);
    // 路径按省缓存（Path2D）：几何不变时每帧只做 fill/stroke，不再重描 2.4 万个顶点
    const path = view.provincePathFor(rp, view.altStraight);
    if (!path) continue;
    const fillCol = view.getProvinceColor(rp);
    // 政治档的海面由 `landsea` 栅格画**深度色带**；海域省再盖 SEA_FILL 会把青绿浅滩压成深蓝。
    // 2026-12-19：海省一律由栅格/高度/海深负责，`paintProvinceBodies` 不填不描海省（见下）。
    const seaFromRaster = rp.kind === 'sea';
    if (fills && !seaFromRaster && (!unownedReveal || provinceOwned(view, terrain[i]))) {
      // 地形浮雕底打开时用 politicalWash 让山体阴影/地形色从政治色下面透出来 ——
      // 这是“像 EU4”的构图比例（一屏 65% 地形 + 25% 政治 + 10% 线字）里最关键的一层。
      c.globalAlpha = wash;
      c.fillStyle = fillCol;
      // 多环实体：一条路径覆盖所有环；evenodd 与命中口径一致 → 洞真空、飞地真画
      c.fill(path, 'evenodd');
    }
    // 同色描边（~1px）：抹掉相邻省份之间的**亚像素缝**（共享弧两端 Chaikin 邻域不同）
    // 同色描边不在这一遍画 —— 挪到**第二遍**（见下）：这一遍只填色，
    // 省得后画的邻省把先描的边切掉（三省交点处就剩一个米黄针孔）。
    if (rp.kind === 'sea') {
      // 2026-12-19（用户 12-19 问：“奇怪的穿插虚线又是什么？”）：海省不再画任何省界/虚线。
      // 海面由高度/海深栅格负责；政治档的海区线由 `sharedSeaZoneBorderPath` 单独画（只在 landsea 档）。
      // 旧口径的非 landsea 虚线海界在 cells 世界的 66 个海区上就是满屏斜穿虚线。
    } else if (!fills && !provinceBordersHiddenForView(view)) {
      // 不填色时，省界**必须**自己画出来（否则“没有省份”和“有省份”看起来一样）
      c.globalAlpha = alpha0;
      c.strokeStyle = view.BORDER_COLOR;
      c.lineWidth = pxNoFill;
      c.stroke(path);
    }
  }
  // 第二遍：所有填色画完，再统一描一次同色边（2026-11-27）。
  // 第一遍是“填完立刻描”，后画的邻省填色会把先描的边切掉 —— 三省交点处就剩一个米黄针孔；
  // 第二遍把同色边压在**全部填色**之上，针孔/白缝才真的被盖住。
  // 同色描边也走同一个水洗值：否则浮雕底上会浮出一圈“实色描边”（比省身还重）。
  if (fills) {
    // 2026-12-05：裁到陆地并集 —— 1.6px 同色边居中描在海岸上，往海里溢出 0.8px，
    // 在深色海面上就是一整圈发亮的陆地色描边（用户截图里的“沙滩”）。
    // 裁进并集后只剩陆侧那半条；内陆共边两侧都在并集里，一个字不变。
    const union = landUnionFor(view);
    // 2026-12-22：clip(union) + 逐省 300 次 stroke 在首进历史剧本时会触发 GPU 进程
    // 700–1300ms 长任务（rAF 空洞 1.3s；见方寸卡 1222，trace 与消融在 build/round-1222-gpu）。
    // 改为离屏画布上先画同色描边、再用 destination-in 蒙版一次裁到并集，主画布只贴
    // 蒙版后的图：同色、顺序、线宽、wash 与原先一致；与旧 clip 路径逐像素差仅 0.8%
    // （最大通道差 ~11/255，边界抗锯齿），同机位肉眼无差。无 Path2D/画布的测试桩走旧路。
    if (union && provScratchUsable(c)) {
      drawProvinceStrokesMasked(c, view, terrain, union, wash, pxSame);
    } else {
      if (union) { c.save(); c.clip(union); }
      for (let i = 0; i < terrain.length; i++) {
        const rp = view.rawProvOf(terrain[i]);
        if (rp.kind === 'sea') continue;
        if (unownedReveal && !provinceOwned(view, terrain[i])) continue;
        const fillCol = view.getProvinceColor(rp);
        if (!isOpaqueColor(fillCol)) continue;
        const path = view.provincePathFor(rp, view.altStraight);
        if (!path) continue;
        c.globalAlpha = wash;
        c.strokeStyle = fillCol;
        c.lineWidth = pxSame;
        c.stroke(path);
      }
      if (union) c.restore();
    }
  }
}

/**
 * 2026-12-11：政治档**默认**把高度图的山体阴影乘到国色块上（用户 2026-12-10：
 * 「现在政治图是完全平的是因为技术太弱做不到，如果能做到必然要透出地形起伏」）。
 * 判据的唯一实现在 `scenario/reliefMode.js#countryShadeEnabled`，这里只管“这一帧画不画”；
 * 乘子图本身由 `scenario/reliefRasterSlot.js#countryShadeRasterFor` 的 `'shade'` 档烘。
 *
 * 三处踩过的坑（别再来一遍）：
 *   ① **位图烘焙路径也要乘**：旧版 `shade` 被 `!bmp` 挡着，5000 省的项目走整幅位图 →
 *      一个像素都不变，这正是“开了开关却没效果”的真正原因；
 *   ② **不许拿彩色浮雕的灰度当乘子**：那里**海拔**占主导，整块地方会被均匀压暗
 *      （实测粉国 p50 97.6→73.8，-24%，正是“发土”），同一海拔带的地方又一点纹理都没有
 *      （蓝国 MAD 0.00→3.52）。要的是 `'shade'` 档的 **hillshade**（只认坡向），不是设色图的亮度；
 *   ③ **不能整体压暗**：乘子白=不变、只在背光面压下去。
 *   乘性调制**只改 V**：三通道同比例缩放，HSV 的 S=(max-min)/max 不变 → 国色不会被灰吃掉。
 */
function countryShadeOn(view) {
  return !!(view && view.countryShade === true);
}

/**
 * 地形**亮度板**（2026-12-11 第三版，换模型）。
 *
 * 🔴 前两轮为什么必然丑（这是架构错，不是参数错）：
 *   我一直在「在国色上叠明暗」——`multiply` 只能压暗（做不出亮的高原）；
 *   `overlay` 硬调出来的亮面会把饱和色顶成荧光（`1-2(1-Cb)(1-Cs)` 对深色底是**提饱和**）。
 *   EU4 的成图公式是另一件事：**地形给亮度，国色只给色相/饱和度** ——
 *   即 `SetLum(国色 HS, 地形 L)`。它天然满足两件用户说的事：
 *   「不管省份染成什么色块，底下的山地隆起都非常直观」「地形甚至是亮的，有山脉和高原的地方很亮」
 *   —— 因为亮度**整个**来自地形，国色不再参与明暗。
 *
 * canvas 里就是 `globalCompositeOperation = 'color'`（拿源的 H/S + 底的 L）。
 * 所以这里只负责把浮雕栅格转成**灰度亮度板**，国色由省份填色以 `'color'` 混合叠上去。
 * 浮雕栅格已经含等高设色 + 山体阴影，所以亮度里有“沙漠亮 / 森林暗 / 雪线最亮 / 坡向阴影”。
 */
const _lumCache = new WeakMap();
function luminancePlateOf(src, exposure) {
  const hit = _lumCache.get(src);
  if (hit && hit.exposure === exposure) return hit.canvas;
  const w = Math.max(1, Math.min(1536, src.width));
  const h = Math.max(1, Math.round(src.height * (w / src.width)));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.drawImage(src, 0, 0, w, h);
  let img = null;
  try { img = g.getImageData(0, 0, w, h); } catch (_) { img = null; }
  if (!img) {                             // 读不到像素（极少见）：退回整幅去色
    g.clearRect(0, 0, w, h);
    g.filter = `grayscale(1) brightness(${exposure})`;
    g.drawImage(src, 0, 0, w, h);
    g.filter = 'none';
    _lumCache.set(src, { canvas: cv, exposure });
    return cv;
  }
  const d = img.data;
  const n = (d.length / 4) | 0;
  // 🔴 2026-12-11（用户：「图很丑很怪，**像陆地边缘泡水变湿**」）：
  //   浮雕栅格里的**海**是平涂深蓝、**近岸**还有一圈浅水青 —— 亮度板和陆地差了 60~90 级。
  //   把板缩小画到屏幕时，这些水像素沿每条海岸被插值洇进陆地，就是那圈“湿边”；
  //   更糟的是浅水带落在**陆地并集之内**（浮雕海岸线比省份海岸宽一圈），直接被当成地面染上国色。
  //   修法：先把**所有水像素**（浮雕里只有水是蓝色主导 —— 陆地是绿/棕/砂/雪）记下来，
  //   用**陆地亮度中位**填平。于是海岸两侧都是“地面亮度”，既不亮也不暗，也没有可洇的边。
  const landL = new Float32Array(n);
  const isWater = new Uint8Array(n);
  const hist = new Uint32Array(256);
  let landN = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p], gg = d[p + 1], b = d[p + 2];
    if (b > r + 12) { isWater[i] = 1; landL[i] = -1; continue; }   // 蓝色主导 = 水
    const L = 0.299 * r + 0.587 * gg + 0.114 * b;
    landL[i] = L;
    hist[L < 0 ? 0 : L > 255 ? 255 : (L | 0)]++;
    landN++;
  }
  let median = 150;
  if (landN) {
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= landN / 2) { median = v; break; } }
  }
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const L = isWater[i] ? median : landL[i];
    const v = Math.max(0, Math.min(255, L * exposure)) | 0;
    d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  _lumCache.set(src, { canvas: cv, exposure });
  return cv;
}

/** 把亮度板铺在陆地上（省份填色之前调用一次） */
function drawTerrainPlate(c, view) {
  let r = null;
  try { r = view.reliefRaster(); } catch (_) { r = null; }
  if (!r || !r.canvas) return false;
  const exp = Number.isFinite(view.terrainPlateExposure) ? view.terrainPlateExposure : 0.78;
  const plate = luminancePlateOf(r.canvas, exp);
  const union = landUnionFor(view);
  c.save();
  if (union) c.clip(union);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(plate, r.minX, r.minY, r.w, r.h);
  c.restore();
  return true;
}

export function drawProvincesLayer(c, view, opts = {}) {
  if (!view.baseMap || !view.baseMap.terrain) return;
  const fills = opts.fills !== false;
  const tl = view.timeline;
  const k = view.eraIndex;
  // 归属查询必须吃**日期**（月日精度）：同一年内 6 月前后归主不同
  const at = view.date;
  const scenarioMode = view.mode === 'scenario' && tl.scenarios.length > 0;
  const eu4 = scenarioMode && view.diffMode === 'eu4';
  const outline = scenarioMode && view.diffMode === 'outline';
  // ③ 变化省集合：原来每省一次 `changed.includes(id)` = O(N·M)
  const changedSet = (outline && k > 0) ? new Set(tl.eraChg[k]?.changed || []) : null;

  const terrain = view.rawTerrain();
  // 2026-12-11：地形给**亮度**、国色给**色相/饱和度**（EU4 模型，`SetLum(国色HS, 地形L)`）。
  //   位图与直画两条路都要走（旧版只在直画路径乘，5000 省正好走位图 → 等于没改）。
  const shade = fills && countryShadeOn(view);
  const fillOpts = shade ? { wash: 1 } : undefined;
  // 刀 2：省数够多且相机在适屏档 → 整幅位图（一帧一次 drawImage）；否则直接画（唯一实现同一份）
  // 依赖一律从 view 取（层的纪律）：位图由 `ScenarioMap` 注入，层自己不 import 渲染模块
  const bmp = (fills && typeof view.provinceFillBitmap === 'function')
    ? view.provinceFillBitmap(terrain, (bc, bv, bt) => paintProvinceBodies(bc, bv, bt, true, fillOpts))
    : null;
  c.save();                                   // 整层一对（原来每省 2 对）
  const plated = shade ? drawTerrainPlate(c, view) : false;
  if (plated) {
    c.globalCompositeOperation = 'color';   // 底=地形亮度，源=国色 → 只借 H/S
    // 🔴 2026-12-11 第四修（量出来的，不是感觉）：实测参考图陆地饱和度中位 **0.29~0.32**，
    //   我们 **0.465~0.62** —— 高出 1.5~2 倍，这就是“又艳又吵、极丑”的直接来源。
    //   纹理密度（高频能量）我们 3.47 vs 参考 3.13，**并不差**；差的是饱和度。
    //   降饱和只能作用在**源**上（`color` 混合取源的 S），所以画填色时挂 `saturate()` 滤镜。
    const sat = Number.isFinite(view.terrainSaturate) ? view.terrainSaturate : 0.62;
    if (sat !== 1) c.filter = `saturate(${sat})`;
  }
  if (bmp) {
    c.globalAlpha = 1;
    c.imageSmoothingEnabled = true;
    c.drawImage(bmp.canvas, bmp.minX, bmp.minY, bmp.w, bmp.h);
  } else {
    paintProvinceBodies(c, view, terrain, fills, fillOpts);
  }
  if (plated) {
    c.filter = 'none';
    c.globalCompositeOperation = 'source-over';
  }

  // 装饰（EU4 斜线 / 变化描边）必须逐省：它们叠在**本省**省身之上
  // ⚠️ 第 0 代一律没有“上一代”→ `isStriped` 恒 false、`eraChg[0]` 也没有变化集，整段可以跳过
  //    （2 万省时这一跳省掉 2 万次 `isStriped`，是位图化之后剩下的最大一笔逐省开销）
  if (k > 0 && (eu4 || changedSet)) {
    for (let i = 0; i < terrain.length; i++) {
      const rp = view.rawProvOf(terrain[i]);
      const striped = eu4 && view.isStriped(tl, k, rp.id, at);
      const outlined = !striped && changedSet && changedSet.has(rp.id);
      if (!striped && !outlined) continue;
      const path = view.provincePathFor(rp, view.altStraight);
      if (!path) continue;
      // EU4 式斜线占领：底色是**旧主**色（上面刚填的），斜线用**新主**色
      if (striped) {
        const newCol = view.polityColor(tl.scenarios[k], tl.scenarios[k].ownership?.[rp.id]);
        const b = view.provinceBBox(rp);
        const dy = b.maxY - b.minY;
        const step = view.px(8.5);
        c.save();
        c.clip(path);                   // 复用缓存路径做裁剪
        c.globalAlpha = 0.92;
        c.strokeStyle = newCol;
        c.lineWidth = view.px(3.2);
        for (let t = b.minX - dy - 20; t < b.maxX + 20; t += step) {
          c.beginPath();
          c.moveTo(t, b.minY - 20);
          c.lineTo(t + dy + 40, b.maxY + 20);
          c.stroke();
        }
        c.restore();
        c.save();
        c.lineWidth = view.px(1.4);
        c.strokeStyle = newCol;
        c.stroke(path);
        c.restore();
      } else {
        c.save();
        c.lineWidth = view.px(2);
        c.strokeStyle = '#ffffff';
        c.stroke(path);
        c.restore();
      }
    }
  }
  // 2026-12-31（用户：“湖面是湖面”）：在省填色之后画矢量湖面 + 湖岸线（新生成带
  // heightmap.lakes[].rings；旧项目无 rings 则跳过，仍走高度图旧渲染）。
  if (fills) drawLakeSurfaces(c, view);
  c.restore();
}

/**
 * 国界层（2026-11-03）：三级线宽里缺的中间一级。
 *
 * 只画**共边两侧归属不同**的那些边（`view.polityBorderEdges()` 在共边索引上分拣，纯函数、不写数据）。
 * 一次 `beginPath` 收全体、只 `stroke` 一次 —— 415 省底图上国界边可能上千条，逐条 stroke 会掉帧。
 * 画在省界**之前**（order 55 < 省界两遍法）：0.7px 的细省界盖住 1.2px 国界的中线，
 * 读起来才是"国界线外面还有一圈省界"的 EU4 层级，而不是两条线抢同一条边。
 *
 * 2026-11-27（HRE 参考图）：直接把共边线段连起来画，国家边是格子锯齿；改成
 * 「边接链 → 每条链一条路径」。只改画法，不改几何/归属。
 * 边端点已经由 `buildPolityBorderEdges` 取**渲染环**顶点（`renderEdgeIndexFor`），
 * 所以接出来的链与省份填色/省界是同一条曲线 —— 不再有“国界和色块差半格”。
 */
/**
 * 国界层（2026-11-03）：三级线宽里缺的中间一级。
 *
 * 只画**共边两侧归属不同**的那些边（`view.polityBorderEdges()` 在共边索引上分拣，纯函数、不写数据）。
 * 一次 `beginPath` 收全体、只 `stroke` 一次 —— 415 省底图上国界边可能上千条，逐条 stroke 会掉帧。
 * 画在省界**之前**（order 55 < 省界两遍法）：0.7px 的细省界盖住 1.2px 国界的中线，
 * 读起来才是"国界线外面还有一圈省界"的 EU4 层级，而不是两条线抢同一条边。
 *
 * 2026-11-27（HRE 参考图）：直接把共边线段连起来画，国家边是格子锯齿；改成
 * 「边接链 → 每条链一条路径」。只改画法，不改几何/归属。
 * 边端点已经由 `buildPolityBorderEdges` 取**渲染环**顶点（`renderEdgeIndexFor`），
 * 所以接出来的链与省份填色/省界是同一条曲线 —— 不再有“国界和色块差半格”。
 */
// 省形心缓存：键是 terrain 数组引用（与 `renderEdgeIndexFor` 同一纪律：写口一律换数组）。
// 国界定侧要用“这个省在哪一边”，每帧对上千条边现算形心会白烧 CPU。
let _centroidCache = { terrain: null, map: null };

/** 省下标 → 主环形心（世界坐标）；取不到返回 null（退化环，调用方按“补另一侧”兜底） */
function provinceCentroidOf(terrain, idx) {
  if (!Array.isArray(terrain)) return null;
  if (_centroidCache.terrain !== terrain) _centroidCache = { terrain, map: new Map() };
  const map = _centroidCache.map;
  const hit = map.get(idx);
  if (hit !== undefined) return hit;
  const p = terrain[idx];
  let out = null;
  if (p && Array.isArray(p.points) && p.points.length >= 3) {
    const ca = ringAreaCentroid(p.points);   // 内部按顶点数组引用缓存，重复调用不重算
    if (ca && Number.isFinite(ca.cx) && Number.isFinite(ca.cy)) out = { x: ca.cx, y: ca.cy };
  }
  map.set(idx, out);
  return out;
}

/**
 * 国界六线（2026-12-14，proto4 落产品）。
 *
 * 用户 2026-12-13 / 12-14 两次认定的“最接近想要效果”的图 =
 * `build/vector-band-proto/proto4-6.png`（配方：Laplacian 40 + Chaikin + **每侧两条线**：
 * 外侧深色细线、内侧浅色宽带，中间一条缝）。原型的偏移符号把 A 侧颜色画到了 B 侧 ——
 * 用户原话“只是国界颜色反了”。这里**按省形心定侧**：哪一侧的省在哪边，就用那一侧自己的色
 * （浅色 = 填色向白 40%，深色 = 填色向黑 55%），不再依赖 a→b 方向。
 *
 * 几何口径：**先接链、再按整条链偏移**（不是逐边挪）—— 逐边偏移在放大下相邻短笔画叠不齐，
 * 就是当年“蚂蚁排队 / 波浪带”。链两端各延 `ext`，让三叉口处三条链接上。
 *
 * 世界档按省屏幕尺寸收窄（proto4 的 11px 带在 fit 档会糊成粗环）。
 */
const POLITY_SEAM_COLOR = 'rgb(30, 41, 34)';
const POLITY_LIGHT_MIX = 0.4;     // fill → white
const POLITY_DARK_MIX = 0.55;     // fill → black
const POLITY_BAND_REF_PX = 180;   // avgPx ≥ 180 → 全宽（区域档）；以下按比例收
// 接链与定色只跟“地形 + 归属 + 时段”有关，跟相机无关 → 缓存；每帧只重算偏移路径。
let _bandOwnerCache = { edges: null, terrain: null, key: '', owners: null };
// 2026-12-16：给国界 owner loop 用的「省界收口补线」缓存（按 terrain/归属/查看口径）。
let _bandEdgeAugCache = { edges: null, ext: null, terrain: null, key: '', list: null };

/**
 * 开链逐顶点法向偏移（**斜接/miter**，2026-12-14）。
 *
 * proto4 的 offset 用的是“前后邻点连线转 90°”（chord normal）——在那张原型里圆环的转角很小，
 * 误差看不见；产品里国界在省交界处是 60~90° 的硬拐弯，chord 偏移的转角距离只有 `d`，
 * 而斜接需要 `d/cos(半角)`（90° 时差 41%）→ 外角短缺、内角重叠，正是用户看到的“条带断裂”。
 * 这里改成斜接：顶点沿两段法向的角平分线偏移 `d/cos(半角)`；接近回折时封顶 4d，避免长刺。
 */
function offsetOpenPolyline(pts, d) {
  const n = pts.length;
  if (!(Math.abs(d) > 1e-9) || n < 2) return pts;
  const segN = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y;
    const l = Math.hypot(dx, dy) || 1;
    segN[i] = { x: -dy / l, y: dx / l };
  }
  const out = new Array(n);
  out[0] = { x: pts[0].x + segN[0].x * d, y: pts[0].y + segN[0].y * d };
  out[n - 1] = { x: pts[n - 1].x + segN[n - 2].x * d, y: pts[n - 1].y + segN[n - 2].y * d };
  for (let i = 1; i < n - 1; i++) {
    const a = segN[i - 1], b = segN[i];
    let mx = a.x + b.x, my = a.y + b.y;
    const ml = Math.hypot(mx, my);
    if (!(ml > 1e-6)) {
      out[i] = { x: pts[i].x + a.x * d, y: pts[i].y + a.y * d };
      continue;
    }
    mx /= ml; my /= ml;
    const cos = Math.max(-1, Math.min(1, a.x * mx + a.y * my));
    const scale = Math.min(4, 1 / Math.max(0.25, Math.abs(cos)));
    out[i] = { x: pts[i].x + mx * d * scale, y: pts[i].y + my * d * scale };
  }
  return out;
}

/** 链两端各延长 ext（沿端点切线），让相邻链在三叉口接上、不留缺口 */
function extendOpenChain(pts, ext) {
  const n = pts.length;
  if (!(ext > 0) || n < 2) return pts;
  const d0x = pts[0].x - pts[1].x, d0y = pts[0].y - pts[1].y;
  const l0 = Math.hypot(d0x, d0y) || 1;
  const d1x = pts[n - 1].x - pts[n - 2].x, d1y = pts[n - 1].y - pts[n - 2].y;
  const l1 = Math.hypot(d1x, d1y) || 1;
  return [
    { x: pts[0].x + (d0x / l0) * ext, y: pts[0].y + (d0y / l0) * ext },
    ...pts,
    { x: pts[n - 1].x + (d1x / l1) * ext, y: pts[n - 1].y + (d1y / l1) * ext },
  ];
}

/** 往按颜色分组的 Path2D 里加一条折线（同色链合成一次 stroke） */
function addChainToPath(path, pts, close = false) {
  if (!pts || pts.length < 2) return;
  path.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y);
  if (close) path.closePath();
}

/** 等弧长重采样（开链；端点保留）—— 平滑前把 0.2 单位/点的密点压到 0.4，转角尺度才够 */
function resampleOpenChain(pts, step) {
  const n = pts.length;
  if (n < 2 || !(step > 0)) return pts;
  const cum = new Array(n);
  cum[0] = 0;
  for (let i = 1; i < n; i++) {
    cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  const total = cum[n - 1];
  if (!(total > 0)) return pts;
  const count = Math.max(1, Math.ceil(total / step));
  const out = [];
  let j = 1;
  for (let k = 0; k <= count; k++) {
    const s = Math.min(total, k * step);
    while (j < n - 1 && cum[j] < s) j++;
    const a = pts[j - 1], b = pts[j];
    const seg = cum[j] - cum[j - 1] || 1;
    const t = (s - cum[j - 1]) / seg;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/** 开链平滑（拉普拉斯 + 1 轮 Chaikin；端点钉死）—— 把国界带在省交界的直角拐弯磨圆 */
function smoothOpenChain(pts) {
  let cur = resampleOpenChain(pts, 0.4);
  const n0 = cur.length;
  if (n0 < 3) return cur;
  for (let pass = 0; pass < 6; pass++) {
    const n = cur.length;
    if (n < 3) break;
    const out = new Array(n);
    out[0] = cur[0]; out[n - 1] = cur[n - 1];
    for (let i = 1; i < n - 1; i++) {
      out[i] = {
        x: cur[i].x * 0.5 + (cur[i - 1].x + cur[i + 1].x) * 0.25,
        y: cur[i].y * 0.5 + (cur[i - 1].y + cur[i + 1].y) * 0.25,
      };
    }
    cur = out;
  }
  // Chaikin 1（开链，端点不动）
  const n = cur.length;
  const out = [cur[0]];
  for (let i = 0; i < n - 1; i++) {
    const a = cur[i], b = cur[i + 1];
    out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
    out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }
  out.push(cur[n - 1]);
  return out;
}

/** 闭合环重采样（不含重复的收尾点；最后一段回到起点） */
function resampleClosedChain(pts, step) {
  const n = pts.length;
  if (n < 3 || !(step > 0)) return pts;
  const segs = new Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    segs[i] = Math.hypot(b.x - a.x, b.y - a.y);
    total += segs[i];
  }
  if (!(total > 0)) return pts;
  const count = Math.max(3, Math.round(total / step));
  const out = [];
  let seg = 0, acc = 0;
  for (let k = 0; k < count; k++) {
    const s = (k * total) / count;
    while (seg < n - 1 && acc + segs[seg] < s) { acc += segs[seg]; seg++; }
    const a = pts[seg], b = pts[(seg + 1) % n];
    const l = segs[seg] || 1;
    const t = (s - acc) / l;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/** 闭合环平滑（拉普拉斯 + Chaikin 都按环回绕；首尾不再钉死） */
function smoothClosedChain(pts) {
  let cur = resampleClosedChain(pts, 0.4);
  if (cur.length < 3) return cur;
  for (let pass = 0; pass < 6; pass++) {
    const n = cur.length;
    if (n < 3) break;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = cur[(i - 1 + n) % n], b = cur[i], c = cur[(i + 1) % n];
      out[i] = { x: b.x * 0.5 + (a.x + c.x) * 0.25, y: b.y * 0.5 + (a.y + c.y) * 0.25 };
    }
    cur = out;
  }
  const n = cur.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = cur[i], b = cur[(i + 1) % n];
    out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
    out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }
  return out;
}

/** 闭合环逐顶点法向偏移（斜接；环回绕） */
function offsetClosedPolyline(pts, d) {
  const n = pts.length;
  if (!(Math.abs(d) > 1e-9) || n < 3) return pts;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], p = pts[i], next = pts[(i + 1) % n];
    const d1x = p.x - prev.x, d1y = p.y - prev.y;
    const d2x = next.x - p.x, d2y = next.y - p.y;
    const l1 = Math.hypot(d1x, d1y) || 1, l2 = Math.hypot(d2x, d2y) || 1;
    const a = { x: -d1y / l1, y: d1x / l1 }, b = { x: -d2y / l2, y: d2x / l2 };
    let mx = a.x + b.x, my = a.y + b.y;
    const ml = Math.hypot(mx, my);
    if (!(ml > 1e-6)) { out[i] = { x: p.x + a.x * d, y: p.y + a.y * d }; continue; }
    mx /= ml; my /= ml;
    const cos = Math.max(-1, Math.min(1, a.x * mx + a.y * my));
    const scale = Math.min(4, 1 / Math.max(0.25, Math.abs(cos)));
    out[i] = { x: p.x + mx * d * scale, y: p.y + my * d * scale };
  }
  return out;
}

/** 2026-12-20 首进分帧：把“建缓存”与“逐势力组描边”拆开（prepare 一次 + 生成器可按组让帧） */
export function* preparePolityBordersSteps(view) {
  if (!view.baseMap || !view.baseMap.terrain) return null;
  if (typeof view.polityBorderEdges !== 'function') return null;
  const edges = view.polityBorderEdges();
  if (!edges || !edges.length) return null;
  // 必须与 `polityBorderEdges()` 建边时**同一个数组**：`e.provs` 是它的下标
  const terrain = typeof view.rawTerrain === 'function' ? view.rawTerrain() : view.baseMap.terrain;
  // 归属只查一次（原来每个边端点都调 ownerKeyOf → 9 万次 time-line 查询，实测 62ms）。
  const ownerByIdx = new Array(terrain.length);
  // 2026-12-16：国界带的颜色必须取**该侧省自己的填色**（同 `getProvinceColor` 唯一取色口）——
  // EU4 斜线占领时同一当前势力下不同旧主的省会显示不同底色，按当前势力只取一次色会把
  // “绿国”画成蓝带（用户 12-13 原话）。逐省只算一次，避免每条边重复算 timeline。
  const fillByIdx = new Array(terrain.length);
  for (let i = 0; i < terrain.length; i++) {
    ownerByIdx[i] = (typeof view.ownerKeyOf === 'function' ? String(view.ownerKeyOf(terrain[i]) || '') : '');
    if (typeof view.getProvinceColor === 'function') {
      const rp = typeof view.rawProvOf === 'function' ? view.rawProvOf(terrain[i]) : terrain[i];
      fillByIdx[i] = String(view.getProvinceColor(rp) || '');
    } else {
      fillByIdx[i] = '';
    }
  }
  const ownerOf = (i) => ownerByIdx[i] || '';
  yield;
  const cacheKey = `${view.colorMode || ''}|${view.diffMode || ''}|${view.eraIndex == null ? '' : view.eraIndex}|${view.date || ''}|${view.altStraight ? '1' : '0'}`;
  // 2026-12-16：国界六线也会在「省界到岸收口」修的那类漂移缺口处断开（用户截图 9 处缺口）。
  // 省界补线（同一串渲染环）里跨势力那些补段直接并进 owner loop 的边表 —— 只并补段，
  // 不重复原边；顶点/端点与省界同一条几何，带子才能跟着填色边走。
  let bandEdges = edges;
  {
    const shared = sharedProvinceBorderPath(terrain, view.rasterLayer === 'landsea');
    if (shared && shared.extendedChains && shared.peEdges) {
      if (!(_bandEdgeAugCache.edges === edges && _bandEdgeAugCache.ext === shared.extendedChains
        && _bandEdgeAugCache.terrain === terrain && _bandEdgeAugCache.key === cacheKey)) {
        const pkey = (p) => `${Math.round(p.x * 1000)}|${Math.round(p.y * 1000)}`;
        const skey = (a, b) => {
          const ka = pkey(a), kb = pkey(b);
          return ka < kb ? ka + '~' + kb : kb + '~' + ka;
        };
        const seen = new Set();
        for (const e of edges) if (e && e.a && e.b) seen.add(skey(e.a, e.b));
        const differOwner = (e) => {
          if (!e || !Array.isArray(e.provs) || e.provs.length < 2) return false;
          const o0 = ownerOf(e.provs[0]);
          for (let k = 1; k < e.provs.length; k++) if (ownerOf(e.provs[k]) !== o0) return true;
          return false;
        };
        const same = (p, q) => !!p && !!q && Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
        const aug = [];
        const addSeg = (a, b, provs) => {
          if (!a || !b || !provs || !provs.length) return;
          if (Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9) return;
          const k = skey(a, b);
          if (seen.has(k)) return;
          seen.add(k);
          aug.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, provs });
        };
        for (const ch of shared.extendedChains) {
          const pts = ch && ch.pts;
          const eis = ch && ch.edgeIdxs;
          const es = Number(ch && ch.extStart) || 0;
          const ee = Number(ch && ch.extEnd) || 0;
          if (!pts || !eis || !eis.length || (!es && !ee)) continue;
          const n = pts.length;
          const firstEdge = shared.peEdges[eis[0]];
          const lastEdge = shared.peEdges[eis[eis.length - 1]];
          if (es > 0 && firstEdge && differOwner(firstEdge)) {
            const fwd = same(pts[es], firstEdge.a) && same(pts[es + 1], firstEdge.b);
            // 前缀是沿原链的反方向接上去的：a→b 对应另一侧省的环方向 → provs 反过来。
            const provs = fwd ? firstEdge.provs.slice().reverse() : firstEdge.provs;
            for (let i = 0; i < es; i++) addSeg(pts[i], pts[i + 1], provs);
          }
          if (ee > 0 && lastEdge && differOwner(lastEdge)) {
            const fwd = same(pts[n - ee - 2], lastEdge.a) && same(pts[n - ee - 1], lastEdge.b);
            const provs = fwd ? lastEdge.provs : lastEdge.provs.slice().reverse();
            for (let i = n - ee - 1; i < n - 1; i++) addSeg(pts[i], pts[i + 1], provs);
          }
        }
        bandEdges = aug.length ? edges.concat(aug) : edges;
        _bandEdgeAugCache = { edges, ext: shared.extendedChains, terrain, key: cacheKey, list: bandEdges };
      } else {
        bandEdges = _bandEdgeAugCache.list;
      }
    }
  }
  let owners = _bandOwnerCache.owners;
  yield;
  if (!(_bandOwnerCache.edges === bandEdges && _bandOwnerCache.terrain === terrain && _bandOwnerCache.key === cacheKey)) {
    // 2026-12-14：按**势力**分组（不是按无序边链）—— 三国交界的同一点上，某个势力只有两条边
    // 经过它（X-Y、X-Z），按势力切断时它是 degree 2，链**连续穿过三叉口**；按无序边是 degree 3，
    // 链会在三叉口断开，六线带就出现用户说的“断点/缺口”。
    // 2026-12-16：按“当前势力 + 该侧填色”分组 —— 斜线占领/文化/宗教着色下同势力的省可以
    // 底色不同，带子必须跟各自那一侧的填色同源；普通政治档同势力同色 → 分组与旧版一致。
    const byOwner = new Map();
    for (const e of bandEdges) {
      const seen = new Set();
      for (const idx of (e.provs || [])) {
        const o = ownerOf(idx);
        if (!o || seen.has(o)) continue;
        seen.add(o);
        const cc = fillByIdx[idx] || '';
        if (!cc) continue;
        const key = o + '\u0000' + cc;
        let group = byOwner.get(key);
        if (!group) { group = { owner: o, color: cc, list: [] }; byOwner.set(key, group); }
        group.list.push(e);
      }
    }
    yield;
    owners = [];
    // 边的 a→b 是 `buildEdgeIndex` 里**第一个省**的环方向（第一个写入者），不是左右含义；
    // 但“第一省的内侧”由它自己的环朝向决定：CCW → 左侧，CW → 右侧；另一侧省相反。
    // 这比“省形心”稳：凹省/细长省的形心可能落在边界另一侧，逐边定侧会翻，链就断了。
    const ringSide = new Map();
    const orientationOf = (idx) => {
      let v = ringSide.get(idx);
      if (v !== undefined) return v;
      const p = terrain[idx];
      const pts = p && Array.isArray(p.points) ? p.points : null;
      let area = 0;
      if (pts && pts.length >= 3) {
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          area += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
        }
      }
      v = area > 0 ? 1 : area < 0 ? -1 : 0;
      ringSide.set(idx, v);
      return v;
    };
    const sideOfEdge = (e, ownerIdx) => {
      const first = (e.provs || [])[0];
      if (first == null) return 0;
      const fs = orientationOf(first);
      if (!fs) return 0;
      return ownerIdx === first ? fs : -fs;
    };
    for (const group of byOwner.values()) {
      const owner = group.owner;
      const list = group.list;
      const loops = buildPolityOwnerLoops(list, owner, {
        ownerOf,
        centroidOf: (i) => provinceCentroidOf(terrain, i),
        sideOfEdge,
      });
      if (!loops.length) continue;
      // 平滑与相机无关：在缓存里做一次；每帧只做偏移/描边（2026-12-14 实测：不缓存时 19.3ms）。
      for (const lp of loops) {
        lp.smooth = lp.closed ? smoothClosedChain(lp.pts.slice(0, -1)) : smoothOpenChain(lp.pts);
      }
      const col = group.color;
      // 2026-12-19：带子改成「沿国界中线画宽线 + 裁到本势力这一侧」——
      // 旧画法是给中线做偏移后逐条描：海岸端点（偏移+圆头）会卷出小钩，三叉交汇处
      // 偏移曲线在内侧收紧出缺口。裁到本势力（当前填色）的省并集后，带子由中线描边的
      // 半幅自然截出：海岸按海岸线切平、交汇点连续，没有偏移曲线自交。
      let clip = null;
      if (typeof Path2D === 'function' && typeof Path2D.prototype.addPath === 'function'
        && typeof view.provincePathFor === 'function' && typeof view.rawProvOf === 'function') {
        const cp = new Path2D();
        let any = false;
        for (let i = 0; i < terrain.length; i++) {
          if (ownerOf(i) !== owner || (fillByIdx[i] || '') !== col) continue;
          const rp = view.rawProvOf(terrain[i]);
          const one = rp ? view.provincePathFor(rp, !!view.altStraight) : null;
          if (one) { cp.addPath(one); any = true; }
        }
        if (any) clip = cp;
      }
      owners.push({
        owner, list, loops, clip,
        light: mixCssColor(col, '#ffffff', POLITY_LIGHT_MIX),
        dark: mixCssColor(col, '#000000', POLITY_DARK_MIX),
      });
      yield;
    }
    _bandOwnerCache = { edges: bandEdges, terrain, key: cacheKey, owners };
    yield;
  }
  if (!owners || !owners.length) return null;
  const weight = provinceBorderWeightFor(terrain, view.cameraScale);
  const avgPx = Number(weight && weight.avgPx) || 0;
  const bandScale = Math.max(0.28, Math.min(1, avgPx / POLITY_BAND_REF_PX));
  const lightOff = view.px(2.6 * bandScale);
  const lightW = view.px(3.2 * bandScale);
  const darkOff = view.px(4.7 * bandScale);
  const darkW = view.px(1.4 * bandScale);
  const seamW = view.px(1.4 * bandScale);
  const ext = view.px(0.9 * bandScale);
  // 沿中线描宽线的两档宽度：旧版 = 偏移中心 ± 线宽/2。
  // 浅带外缘 2.6+1.6=4.2px → 半宽 4.2 → 整宽 8.4px；深线外缘 4.7+0.7=5.4px → 半宽 5.4 → 整宽 10.8px。
  const lightBand = view.px(8.4 * bandScale);
  const darkBand = view.px(10.8 * bandScale);
  // 偏移/缝路径只跟**世界宽度**有关（平移不变）→ 按宽度签名缓存；平移时只做 stroke。
  const offsetKey = `${lightOff.toFixed(4)}|${darkOff.toFixed(4)}|${lightW.toFixed(4)}|${darkW.toFixed(4)}|${seamW.toFixed(4)}|${ext.toFixed(4)}|${lightBand.toFixed(4)}|${darkBand.toFixed(4)}`;
  let bandPaths = _bandOwnerCache.offsetKey === offsetKey ? _bandOwnerCache.offsetData : null;
  if (!bandPaths) {
    const lights = new Map(), darks = new Map();
    const seam = new Path2D();
    const seamByOwner = [];
    const hasClip = owners.every((o) => !!o.clip);
    const bucket = (map, color) => {
      let p = map.get(color);
      if (!p) { p = new Path2D(); map.set(color, p); }
      return p;
    };
    for (const o of owners) {
      const lp = bucket(lights, o.light);
      const dp = bucket(darks, o.dark);
      const sp = new Path2D();
      // `buildPolityOwnerLoops` 已按“本势力在左”定向并做面遍历；+法向就是本势力内侧。
      for (const loop of o.loops) {
        const smooth = loop.smooth;
        if (!smooth || smooth.length < 2) continue;
        if (loop.closed) {
          addChainToPath(sp, smooth, true);
        } else {
          addChainToPath(sp, extendOpenChain(smooth, ext));
        }
        if (!hasClip) {
          if (loop.closed) {
            addChainToPath(lp, offsetClosedPolyline(smooth, lightOff), true);
            addChainToPath(dp, offsetClosedPolyline(smooth, darkOff), true);
          } else {
            const pts = extendOpenChain(smooth, ext);
            addChainToPath(lp, offsetOpenPolyline(pts, lightOff));
            addChainToPath(dp, offsetOpenPolyline(pts, darkOff));
          }
        }
        addChainToPath(seam, smooth, !!loop.closed);
      }
      seamByOwner.push({ seam: sp, light: o.light, dark: o.dark, clip: o.clip || null,
        w: o.loops.reduce((a, lp) => a + ((lp.smooth && lp.smooth.length) || 0), 0) || 1 });
      yield;
    }
    bandPaths = { lights: hasClip ? null : lights, darks: hasClip ? null : darks, seam, seamByOwner, hasClip };
    _bandOwnerCache.offsetKey = offsetKey;
    _bandOwnerCache.offsetData = bandPaths;
  }
  return { bandPaths, lightW, darkW, seamW, lightBand, darkBand };
}

/** 同步入口：一次抽干 prepare 生成器（旧调用方/测试不变） */
export function preparePolityBordersLayer(view) {
  const it = preparePolityBordersSteps(view);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/**
 * 逐势力组描边（每个 yield 是一次可让帧的边界；不在 yield 间持有 canvas save 栈）。
 * 2026-12-14：0 度断头用圆头（butt 时两条链在省交界会留一个楔形缺口 —— 用户看到的“条带断裂”）。
 * 2026-12-19：有本势力裁剪时，圆头多出的部分会裁到本势力一侧/海岸线上，不再卷成钩。
 */
export function* drawPolityBordersPrepared(c, data) {
  const { bandPaths, lightW, darkW, seamW, lightBand, darkBand } = data;
  if (bandPaths.hasClip) {
    // 每个势力色组：沿中线描「深外缘 → 浅带」，裁到本势力这一侧；半幅带子即成形。
    const clipped = (bandPaths.seamByOwner || []).filter((b) => b && b.clip);
    let totalW = 0;
    for (const b of clipped) totalW += b.w || 1;
    // 2026-12-20 首进分帧：按几何量分成 12 段，每段结束强制让一帧（整层一次画完的栅格化 ~0.5s）。
    const targetW = Math.max(1, totalW / 12);
    let accW = 0;
    for (const b of clipped) {
      c.save();
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.clip(b.clip);
      c.strokeStyle = b.dark;
      c.lineWidth = darkBand;
      c.stroke(b.seam);
      c.strokeStyle = b.light;
      c.lineWidth = lightBand;
      c.stroke(b.seam);
      c.restore();
      accW += b.w || 1;
      if (accW >= targetW) { accW = 0; yield 'frame'; } else yield;
    }
    if (accW > 0) yield 'frame';
  } else {
    // 没有省路径（单测/旧环境 stub）：沿用旧偏移画法
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const [color, path] of bandPaths.lights || []) { c.strokeStyle = color; c.lineWidth = lightW; c.stroke(path); }
    for (const [color, path] of bandPaths.darks || []) { c.strokeStyle = color; c.lineWidth = darkW; c.stroke(path); }
    c.restore();
    yield 'frame';
  }
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = POLITY_SEAM_COLOR;
  c.lineWidth = seamW;
  c.stroke(bandPaths.seam);
  c.restore();
  yield 'frame';
}

export function drawPolityBordersLayer(c, view) {
  const data = preparePolityBordersLayer(view);
  if (!data) return;
  for (const _ of drawPolityBordersPrepared(c, data)) { void _; }
}

/**
 * 省份边界（**两遍**：先全部、再高亮）。
 * 逐省一遍 + 半透明会让**共边被描两次**（颜色更深，观感发灰）；0.6px 在 1080 宽画布上几乎看不见。
 */
/**
 * 省界 LOD（2026-12-02）：**可见省数 > 800 就不画省界**。
 *
 * 为什么不是按 `detail` 档：档位只看“地图占视口几成”，与数据量无关；
 * 3 省的样图和 2715 省的验收图在 fit 档都是 `mid`，按档关会把小图也关掉。
 * 按**可见省数**关：小图（3/200 省）照常显示省界；5228/2715 省的世界档只留国界，
 * 读的才是“大国 / 小国 / 无主”三层，而不是一地碎块（EU4 也是放大才出省界）。
 */
export const PROVINCE_BORDER_MAX_VISIBLE = 800;

/** 可见省数 → 是否画省界（纯函数，用例直接验） */
export function provinceBordersVisibleAt(visibleProvinces) {
  const n = Number(visibleProvinces);
  return !(Number.isFinite(n) && n > PROVINCE_BORDER_MAX_VISIBLE);
}

/** 从层视图估可见省数（底图未到 / 尺寸缺失时按“画”处理，绝不因 LOD 抛异常） */
export function provinceBordersVisible(view) {
  const terrain = view && typeof view.rawTerrain === 'function' ? view.rawTerrain() : null;
  const n = Array.isArray(terrain) ? terrain.length : 0;
  if (!(n > 0)) return true;
  const size = view && typeof view.mapWorldSize === 'function' ? view.mapWorldSize() : (view && view.mapWorldSize);
  const worldW = size && Number(size.w) > 0 ? Number(size.w) : 1;
  const scale = Number(view && view.cameraScale) || 0;
  const ratio = Math.min(1, (Number(view && view.w) / Math.max(1e-6, scale)) / worldW);
  return provinceBordersVisibleAt(n * ratio * ratio);
}

/**
 * 省界**强度档**（2026-12-05，用户：截图里「省界在整幅档太密太黑」）。
 *
 * 旧口径只有一个开关：可见省数 > 800 才压淡（`provinceBordersVisible`）。于是 300 省的世界档
 * 每条省界都是满强度 —— 屏幕上是一地碎格，读不出大国/小国/无主。
 * 真正该看的是**省在屏幕上有多大**：EU4 的世界档省界"始终在、但很弱"，放大到省有拇指大就实线。
 *
 * 判据用**省包围盒边长的平均值**（格点环用 shoelace 太贵，包围盒足够分档），按 terrain 引用缓存。
 * 返回 `{ faint, alpha, widthScale, avgPx }`；`faint: 0` = 满强度。
 *
 * ⚠️ 与 `polityLabels.provinceLabelTierFor` 的 40px 阈值**故意不共用**：那边判"要不要出省名"，
 *    这边判"线该多粗"；两者要调的时机不同（名字可以说停就停，边界不能消失）。
 */
let _provSizeCache = null;
export function provinceBorderWeightFor(terrain, scale) {
  const list = Array.isArray(terrain) ? terrain : [];
  const s = Number(scale);
  if (!list.length || !(s > 0)) return { faint: 0, alpha: 1, widthScale: 1, avgPx: Infinity };
  let hit = _provSizeCache && _provSizeCache.terrain === list ? _provSizeCache : null;
  if (!hit) {
    let sum = 0, n = 0;
    for (const p of list) {
      if (!p || p.kind === 'sea') continue;
      const pts = Array.isArray(p.points) ? p.points : null;
      if (!pts || pts.length < 3) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const x = Number(pts[i].x), y = Number(pts[i].y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const w = maxX - minX, h = maxY - minY;
      if (!(w > 0 && h > 0)) continue;
      sum += (w + h) / 2;                      // 平均边长（世界单位）
      n += 1;
    }
    hit = { terrain: list, avg: n ? sum / n : 0 };
    _provSizeCache = hit;
  }
  const avgPx = hit.avg * s;
  if (avgPx >= 70) return { faint: 0, alpha: 1, widthScale: 1, avgPx };
  if (avgPx >= 34) return { faint: 1, alpha: 0.55, widthScale: 0.85, avgPx };
  if (avgPx >= 18) return { faint: 2, alpha: 0.34, widthScale: 0.72, avgPx };
  return { faint: 3, alpha: 0.22, widthScale: 0.62, avgPx };
}

/**
 * 2027-01-01（用户 21:25：“加上这些黑线丑爆了，如果没用省份界线还能勉强看下去”）：
 * **地形档（height）不画省界** —— 省界是政治档的层级；地形图要读地形，两遍描边都跳过。
 * 只动 `height`：政治档 / 其它栅格档（专题、色带、影像）照旧，不顺手一起关。
 * 选中 / 编辑高亮走 `drawProvinceSelectionLayer`、海岸与湖岸走 coast / lakes 层，都不受影响。
 */
export function provinceBordersHiddenForView(view) {
  return !!(view && view.rasterLayer === 'height');
}

export function drawProvinceBordersLayer(c, view) {
  if (!view.baseMap || !view.baseMap.terrain) return;
  // 2027-01-01：地形档不画省界（见 provinceBordersHiddenForView）
  if (provinceBordersHiddenForView(view)) return;
  const terrain = view.rawTerrain();
  // 2026-12-19：**所有档**都不画海省边界。政治档的海区线由 `sharedSeaZoneBorderPath` 单独画；
  // 高度/气候/群系/CULTURE 等栅格档的海面由栅格与海深负责。旧口径只在 landsea 档跳过，
  // cells 世界的海区在非 landsea 档会描出一堆“穿插虚线/海区实线”（用户 12-19 问）。
  const skipSea = true;
  // 2026-12-05：世界档 LOD 从"省数 > 800 才压淡"改成**按省的屏幕尺寸分档**。
  // 旧判据在 300 省的世界档完全不触发 → 每条省界满强度，屏幕上一地碎格（用户截图）。
  // `provinceBordersVisible` 仍然保留（用例与其它调用方读它），这里只取它做"上限"。
  const weight = provinceBorderWeightFor(terrain, view.cameraScale);
  const faint = weight.faint > 0;
  // 🔴 2026-11-08 晚（3000 省压测）：原来逐省 `stroke(path)` —— 3000 次原生描边调用，
  //    CPU 采样里 `stroke` 占整帧 32%，其中这一层与河流是大头。第一遍是**一个颜色、一个线宽**，
  //    本来就可以合成一条路径一次描（`Path2D.addPath`）→ 3000 次 → 1 次。
  //    ⚠️ 唯一的差别在**共边处的抗锯齿**：同色笔画叠两次的覆盖度比合并后略高 → 共边淡一点点。
  //    主帧实测 **83 px / 480,600（0.017%）**、最大通道差 21，且只落在省界的抗锯齿带上
  //    （热图 `build/pixel-baseline/diff-v20261108k-v20261108l.png`）。不是线宽/颜色/位置的改变。
  //    浏览器没有 `addPath` 时退回逐省描边（行为与以前一字不差）。
  const canBatch = typeof Path2D === 'function'
    && typeof Path2D.prototype.addPath === 'function';
  // 2026-12-02：世界档 LOD —— 旧口径是整层不画，于是世界档只剩国界；用户拿 EU4 截图对照后指出：
  // 「省界在世界档也有的，只是不明显」。EU4 的口径确实是“省界始终在、只是弱”，不是“消失”。
  // 现在：按 `provinceBorderWeightFor` 的档位给 alpha/线宽（省越小题越细）。
  if (true) {
  c.save();
  if (faint) c.globalAlpha = weight.alpha;
  c.strokeStyle = view.PROVINCE_BORDER_COLOR;
  c.lineWidth = view.px(view.PROVINCE_BORDER_PX * weight.widthScale);
  // 🔴 2026-12-03（用户：「省份边界像针扎」；`build/regen-terrain/crop-saw.png` 6× 实测）：
  //    0.9px 的细线在**尖角**上走的是 canvas 默认 `miter` 接头 —— 每个锐角都往外扎一根
  //    1~3px 的尖刺，放大 6 倍就是一圈"针"。改成 `round` 后尖刺消失、转角变圆（EU4 也是圆角）。
  c.lineJoin = 'round';
  c.lineCap = 'round';
  // 🔴 2026-12-14（用户：「省份和海岸（湖泊）交接的边是不是还有些奇怪？」）：
  //    旧实现把**每个省多边形的整圈**描一遍 —— 海岸线/湖岸于是也被当成“省界”描了一条
  //    （EU4 里海陆边是海岸层的事，省界只出现在省与省之间；那条深线还会一半压在水里）。
  //    现在只用**省-省共边**：`renderEdgeIndexFor` 是国界用的同一份共边索引（端点取
  //    `ringPointsForRender`，与填色同一条几何），出现一次就是海岸/湖岸，直接跳过。
  //    Alt 直线是临时对照（共边索引走平滑环），那条路保留旧的整圈描法。
  const useShared = canBatch && !view.altStraight;
  if (useShared) {
    const shared = sharedProvinceBorderPath(terrain, skipSea);
    // 一条省-省共边都没有（只有海省 / 只有海岸）时**不要空描一次** —— 空 Path2D 的 stroke
    // 也是一次原生调用，用例与像素都可能因此变（`test_sea_border_gate` e）。
    if (shared.path && shared.edges > 0) c.stroke(shared.path);
  } else if (canBatch) {
    const all = new Path2D();
    let any = false;
    for (const prov of terrain) {
      const rp = view.rawProvOf(prov);
      if (skipSea && rp.kind === 'sea') continue;
      // 边界与填充共用同一份 Path2D 缓存：每帧不再重描 2.4 万顶点
      const path = view.provincePathFor(rp, view.altStraight);
      if (!path) continue;
      all.addPath(path);
      any = true;
    }
    if (any) c.stroke(all);
  } else {
    for (const prov of terrain) {
      const rp = view.rawProvOf(prov);
      if (skipSea && rp.kind === 'sea') continue;
      // 边界与填充共用同一份 Path2D 缓存：每帧不再重描 2.4 万顶点
      const path = view.provincePathFor(rp, view.altStraight);
      if (!path) continue;
      c.stroke(path);
    }
  }
  // 2026-12-19：政治档的 **EU4 式海区线**（用户：“EU4 式的海洋省份（近海和远海等）”）。
  // 只描海-海共边（`seaOnly`），海岸边仍归海岸层、陆-海不描；海区填色仍由 landsea 栅格负责。
  // 与陆省界分开一套线宽/颜色：淡、细、无虚线，不是 12-02 那种六边形虚线格纸。
  // 2026-12-25（用户：海区分界线要有显示开关；势力名缩放档默认关闭，只留 XX洋/XX海 文本）：
  //   开关关掉 = 整层不画；开关开着也只在省名档（province）画，势力名/简称档自动隐去。
  //   `view.polityLabelTier` 缺失（旧夹具/导出）按“可见”处理，不改既有单测与导出。
  if (view.rasterLayer === 'landsea' && canBatch && !view.altStraight
    && view.showSeaBorders !== false
    && (!view.polityLabelTier || view.polityLabelTier === 'province')) {
    const seaShared = sharedSeaZoneBorderPath(terrain);
    if (seaShared.path && seaShared.edges > 0) {
      c.save();
      c.globalAlpha = faint ? 0.7 : 0.85;
      c.strokeStyle = SEA_ZONE_BORDER_COLOR;
      c.lineWidth = view.px(0.85 * (faint ? 0.85 : 1));
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.stroke(seaShared.path);
      c.restore();
    }
  }
  c.restore();
  }
}

let _seaBorderSharedCache = { terrain: null, noSmooth: null, path: null, edges: 0 };
function sharedSeaZoneBorderPath(terrain) {
  const noSmooth = (typeof window !== 'undefined' && !!window.__RING_NO_SMOOTH__) ? 1 : 0;
  const hit = _seaBorderSharedCache;
  if (hit.terrain === terrain && hit.noSmooth === noSmooth) return hit;
  const index = renderEdgeIndexFor(terrain);
  const edges = pickProvinceBorderEdges(index, terrain, { seaOnly: true });
  const path = (typeof Path2D === 'function') ? new Path2D() : null;
  if (path) {
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      path.moveTo(e.a.x, e.a.y);
      path.lineTo(e.b.x, e.b.y);
    }
  }
  _seaBorderSharedCache = { terrain, noSmooth, path, edges: edges.length };
  return _seaBorderSharedCache;
}

/**
 * **省-省共边**的合并路径（世界坐标，与相机无关，按 terrain 引用缓存）。
 *
 * 判据：`renderEdgeIndexFor` 里 `provs.length >= 2` 的边 = 两个省共享 → 省界；
 * 只出现一次 = 海岸线/湖岸 → 不描（留给 `coast.js` 的海岸层）。
 * 海域省（`kind:'sea'`）的边照旧按 `skipSea` 处理：landsea 档整层不画海省边。
 *
 * 2026-12-15（用户：「省份和海岸交接的边还有些奇怪」的续作：**省界到岸处是断头**）：
 * 渲染环是逐环独立平滑的，相邻两省在共享边末端会漂 0.01~0.5 世界单位 → 按 1e-3 量化的
 * 共边索引在末端「认不出是共边」，那一段被当成海岸跳过 → 省界线在内陆就断了。
 * 现在把每条链的**开链端点**沿所属省的渲染环补到「原始索引里的海岸边 / 另一条链」为止
 * （`utils/borderChainToCoast.js`，只补画、不动几何与填充）。
 */
let _provBorderSharedCache = { terrain: null, skipSea: null, noSmooth: null, path: null, edges: 0, chains: 0, ext: 0, peEdges: null, extendedChains: null };
const _borderClock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
/**
 * 2026-12-20 首进分帧：`sharedProvinceBorderPath` 的分段版 —— 共边索引（渲染 + 原始）先分段建好，
 * 再按省/按链分批拼 Path2D（每 8 省 / 16 链 / 4ms 让一次）。输出的缓存对象与同步路径逐字段相同；
 * 同步 `sharedProvinceBorderPath` 把同一生成器抽干（只有一份实现）。
 */
export function* sharedProvinceBorderPathSteps(terrain, skipSea) {
  const noSmooth = (typeof window !== 'undefined' && !!window.__RING_NO_SMOOTH__) ? 1 : 0;
  const hit = _provBorderSharedCache;
  if (hit.terrain === terrain && hit.skipSea === skipSea && hit.noSmooth === noSmooth) return hit;
  yield* prepareRenderEdgeIndexSteps(terrain);
  const index = renderEdgeIndexFor(terrain);
  const edges = pickProvinceBorderEdges(index, terrain, { skipSea });
  yield 'provinceBorders.edges';
  const path = (typeof Path2D === 'function') ? new Path2D() : null;
  let chains = 0;
  let ext = 0;
  if (path) {
    // 补到岸 / 接到邻链：走的是**填色同一串渲染环顶点**（`ringPointsForRender`），
    // 判「到岸」用**原始共边索引**（原始格点逐位相同，拓扑准，不受平滑漂移影响）。
    const rings = [];
    const rawRings = [];
    let last = _borderClock();
    for (let pi = 0; pi < terrain.length; pi++) {
      const p = terrain[pi];
      const rs = [], rr = [];
      for (const r of provinceRings(p)) {
        rs.push(ringPointsForRender(r) || []);
        rr.push((r && r.points) || []);
      }
      rings.push(rs);
      rawRings.push(rr);
      if ((pi & 7) === 7 || _borderClock() - last >= 4) { yield 'provinceBorders.rings'; last = _borderClock(); }
    }
    yield* prepareEdgeIndexSteps(terrain);
    const chainsList = yield* buildPolityBorderChainsSteps(edges);
    // 2026-12-31（卡 656f0a73 #10-13）：到岸判据要按“陆地省”算（陆↔海共边也算岸），
    // 否则省界链越过接岸点继续沿环走进海里 → 海上半截边界线。逐省一个字节，只传引用。
    const isLand = new Uint8Array(terrain.length);
    for (let pi = 0; pi < terrain.length; pi++) isLand[pi] = terrain[pi] && terrain[pi].kind !== 'sea' ? 1 : 0;
    const extended = yield* extendChainEndsToCoastSteps(chainsList, {
      rings, rawRings, rawIndex: edgeIndexFor(terrain), isLand,
    });
    ext = extended.extendedEnds;
    yield 'provinceBorders.extend';
    // 2026-12-16：同一条补线可能被缺口两端各补一次。逐段按量化端点去重 ——
    // 重叠段在一条 path 里会叠两次 66% 透明度，变成用户截图里「粗黑线」。
    const segSeen = new Set();
    const segKeyOf = (a, b) => {
      const ka = `${Math.round(a.x * 1000)}|${Math.round(a.y * 1000)}`;
      const kb = `${Math.round(b.x * 1000)}|${Math.round(b.y * 1000)}`;
      return ka < kb ? ka + '~' + kb : kb + '~' + ka;
    };
    let lastPath = _borderClock();
    let ci = 0;
    for (const ch of extended.chains) {
      const pts = ch && ch.pts;
      if (pts && pts.length >= 2) {
        let pen = false;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i];
          if (a.x === b.x && a.y === b.y) continue;
          const sk = segKeyOf(a, b);
          if (segSeen.has(sk)) { pen = false; continue; }
          segSeen.add(sk);
          if (!pen) { path.moveTo(a.x, a.y); pen = true; }
          path.lineTo(b.x, b.y);
        }
        chains += 1;
      }
      ci += 1;
      if ((ci & 15) === 0 || _borderClock() - lastPath >= 4) { yield 'provinceBorders.path'; lastPath = _borderClock(); }
    }
    _provBorderSharedCache = { terrain, skipSea, noSmooth, path, edges: edges.length, chains, ext, peEdges: edges, extendedChains: extended.chains };
    return _provBorderSharedCache;
  }
  _provBorderSharedCache = { terrain, skipSea, noSmooth, path, edges: edges.length, chains, ext, peEdges: edges, extendedChains: null };
  return _provBorderSharedCache;
}
function sharedProvinceBorderPath(terrain, skipSea) {
  const it = sharedProvinceBorderPathSteps(terrain, skipSea);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/**
 * 2026-12-20 首进分帧：`drawProvinceBordersLayer` 之前先把共边路径缓存分段建好。
 * 同步绘制（`altStraight` 直线回退）不走这里 —— 那条路用的是 `provincePathFor`（landUnion 预热已覆盖）。
 */
export function* prepareProvinceBorderSteps(view) {
  if (!view || !view.baseMap || !view.baseMap.terrain) return;
  if (provinceBordersHiddenForView(view)) return;      // 地形档不画省界，预热也免了
  const terrain = typeof view.rawTerrain === 'function' ? view.rawTerrain() : view.baseMap.terrain;
  if (!Array.isArray(terrain) || !terrain.length) return;
  if (view.altStraight) return;
  if (typeof Path2D !== 'function' || typeof Path2D.prototype.addPath !== 'function') return;
  const it = sharedProvinceBorderPathSteps(terrain, true);
  let r = it.next();
  while (!r.done) { yield r.value; r = it.next(); }
  if (view.rasterLayer === 'landsea') {
    const seaShared = sharedSeaZoneBorderPath(terrain);
    if (seaShared && seaShared.path && seaShared.edges > 0) yield 'provinceBorders.sea';
  }
}

/**
 * 选中 / 多选 / 合并目标描边。
 *
 * 2026-12-13 用户实测两个问题：
 *   ① 「选中省份的高亮在国界线的位置会被隐藏，高亮轮廓是断开的」——
 *      它原来在 `drawProvinceBordersLayer` 里，画在国界材质**之前**，被材质盖住；
 *   ② 白线在锐角扎出尖刺，看起来像“三省共占”—— 原来在 `c.restore()` 之后用默认
 *      `miter` 接头，锐角会往外扎；这里必须 `round`。
 *
 * 因此：**从省界层拆出来，画在 `drawPolityBordersLayer` 之后**；同时不进基帧
 * （否则每次选中都重建基帧，连带 2× 材质/首贴重算，用户体感“点一下就卡五秒”）。
 */
export function drawProvinceSelectionLayer(c, view) {
  if (!view || !view.baseMap || !view.baseMap.terrain) return;
  const terrain = view.rawTerrain();
  const multi = view.multiSelect;
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  for (const prov of terrain) {
    const isSelected = view.selectedProvince && view.selectedProvince.id === prov.id;
    const isMulti = multi && multi.has(prov.id);
    const isMergeTarget = view.mergeProvId === prov.id;
    if (!isSelected && !isMulti && !isMergeTarget) continue;
    const rp = view.rawProvOf(prov);
    const path = view.provincePathFor(rp, view.altStraight);
    if (!path) continue;
    // 多选描边用**青色 + 更粗**：单选白色 1.5px，两者叠在一起也看得出“这些是批量对象”
    c.strokeStyle = isMergeTarget ? '#ffd700' : (isMulti ? '#22d3ee' : '#ffffff');
    c.lineWidth = isMulti ? view.px(2.5) : view.px(1.5);
    c.stroke(path);
  }
  c.restore();
}
