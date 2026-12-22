// interaction/helpers.js — 剧本视图（N1 第三阶段批处理，2026-10-31）
//
// 由 `build/_extract_batch.mjs` 从 ScenarioMap.vue 原样搬出：getSeaDetail / mapWorldSize / riverWidthSeries / applyReimportDialog / autoSeedBatch / onWheel / fitToView / handleResize。
// 依赖约定：`st` = 手势/工具期的普通 `let`（组件侧带 get/set，读写同一份）；
//   其余 ref / const / 函数走 `ctx`；纯函数工具直接 import。

import { RASTER_SEA_LEVEL } from '../../utils/heightmapRaster';
import { renderDpr } from '../../utils/renderDpr';
import { SEA_DEPTH_LEVELS, buildSeaDepth, buildSeaDepthFromRings, sampleGridAt } from '../../utils/seaDepth';
import { extractIsoLines } from '../../utils/contour';
import { pickRiverMouthEnd, riverWidthFactors } from '../../utils/riverRender';
import { provinceRings } from '../../utils/provinceShape';
import { smoothPolyline } from '../../utils/riverTrace';
import { hasSeaProvinces, buildLandSeaCoastLines, buildLandUnionCoastLines, mergeCoastLines } from '../coastFromProvinces';
// B3（2026-11-05）：并省冲突的裁决判据与 store 共用同一个纯函数（不各写一套）
import { unresolvedConflicts } from '../../utils/basemapIdentity';
import { toRaw } from 'vue';
import { mapWorldRect, clampCameraRect } from '../worldFrame.js';

/** 2026-12-22 首帧布局：等首帧 DOM（如时间轴）落定（每帧检查一次，上限 maxMs），避免先按未定稿画布开画、DOM 落定尺寸变化后又被签名变化取消重来 */
export function waitForLayoutSettled(stable, maxMs = 300) {
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
  return new Promise((resolve) => {
    const t0 = now();
    const step = () => {
      const ok = (() => { try { return !!stable(); } catch (_) { return true; } })();
      if (ok || now() - t0 >= maxMs) resolve();
      else raf(step);
    };
    raf(step);
  });
}

export function createHelperActions(ctx) {
  const { st, ...rest } = ctx;
  const {
    baseMap,
    baseMapKey,
    batchOpts,
    batchSeeds,
    batchStatus,
    brushRadius,
    brushStrength,
    cameraScale,
    cameraX,
    cameraY,
    canvas,
    canvasWrap,
    closeReimportDialog,
    endStrokeBase,
    getSeaDistanceField,
    markCameraMotion,
    provinceHint,
    px,
    rasterLayer,
    reimportDialog,
    render,
    renderOnNextFrame,
    riverWidthSeriesCache,
    screenToWorld,
    statusMsg,
    store,
    tool,
    viewMode,
  } = rest;

function getSeaDetail(wantIsobaths = true) {
  const hm = baseMapKey.value ? store.getHeightmapFor(baseMapKey.value) : null;
  if (!hm || !hm.grid || !hm.h || !hm.h.length) return null;
  const land = baseMap.value?.landFeatures || null;
  // 2026-12-10（P2）：海岸要跟省份几何同源 —— 缓存键必须带上 terrain 引用，
  // 否则改海岸省的顶点后 `hm` 没变，海岸仍返回旧几何（真机就是“改了不动”）。
  const terrain = toRaw(baseMap.value?.terrain || []) || [];
  const sameBase = st.seaDetailCache.hm === hm && st.seaDetailCache.land === land && st.seaDetailCache.terrain === terrain;
  // 2026-12-16（性能）：等深线只有 height 档画布 / 地形导出要（`drawPoliticalCoastLayer` 只用 coasts）。
  // 政治档首帧原来白算一遍 `buildSeaDepth` + 4 层等值线（`coastShallow` 首帧大头）。
  // `isobathsReady` 进缓存：先算过 coasts 的缓存，切到 height 档再补等深线，不会把空数组当已算。
  if (sameBase && (!wantIsobaths || st.seaDetailCache.isobathsReady)) return st.seaDetailCache;

  const cols = hm.grid.cellsX | 0;
  const rows = hm.grid.cellsY | 0;
  const pts = hm.grid.points;
  const gridOk = cols > 1 && rows > 1 && pts && pts.length >= cols * rows;
  const isobaths = sameBase && Array.isArray(st.seaDetailCache.isobaths) ? st.seaDetailCache.isobaths : [];
  const needIsobaths = wantIsobaths && !(sameBase && st.seaDetailCache.isobathsReady);
  // 高精度陆地环（导入 .map 的 `landFeatures`）：海岸线用它，粗格图上还用它重建海深场。
  const ringRings = (Array.isArray(land) ? land : [])
    .map((f) => (f && Array.isArray(f.points) ? f.points : null))
    .filter((r) => r && r.length >= 3);
  // 等深线的可读性下限：1 格 = 18 世界单位的老导入图（真实 415 省底图就是 97×45 / 18.3 格距），
  // 抽出来的等深线是一圈圈十来个像素一段的多边形；这种图只给**海深渐变**，不画线。
  // 阈值 14 覆盖造陆图（约 8~10 单位/格），也与"细网格才谈得上等深线"这个事实一致。
  const spacing = Number(hm.grid.spacing) || 0;
  const isobathOk = spacing > 0 && spacing <= 14;
  if (needIsobaths && gridOk && isobathOk) {
    const depth = buildSeaDepth(hm, { seaLevel: RASTER_SEA_LEVEL });
    if (depth) {
      for (const level of SEA_DEPTH_LEVELS) {
        for (const ln of extractIsoLines(depth.t, cols, rows, pts, level)) {
          // 等值线的折角来自格距（marching squares 每格一段）→ 先 Chaikin 再画，
          // 否则 1× 下是一圈"锯齿轮廓"（实测截图）。平滑只切角、不改变档位。
          const smooth = smoothPolyline(ln.points, 2);
          if (smooth.length >= 2) isobaths.push(smooth);
        }
      }
    }
  } else if (needIsobaths && ringRings.length) {
    // ── 粗格导入图的等深线（2026-10-27）────────────────────────────────────────
    // 97×45 / 格距 18.3 的高度场画不出可读的等深线，但这类图带着**高精度海岸线环**：
    // 把环栅格化成细掩膜 → 同一套 Chamfer + p70 + 指数映射 → 同一组档位抽线。
    // 数据源换成环，口径与 `buildSeaDepth` 逐字一致（不是第二套海深模型）。
    const fine = buildSeaDepthFromRings(ringRings, {
      step: Math.max(2, Math.min(5, (spacing || 18) / 4)),
    });
    if (fine) {
      for (const level of SEA_DEPTH_LEVELS) {
        for (const ln of extractIsoLines(fine.t, fine.cols, fine.rows, fine.points, level)) {
          const smooth = smoothPolyline(ln.points, 1);
          if (smooth.length >= 2) isobaths.push(smooth);
        }
      }
    }
  }
  if (sameBase) {
    // 只补等深线：coasts 等字段原样沿用（不重算海岸）
    st.seaDetailCache = { ...st.seaDetailCache, isobaths, isobathsReady: true };
    return st.seaDetailCache;
  }
  // 海岸线（2026-12-10 P2 → 2026-12-14 P2.1）：与省界同源优先，landFeatures 只当兜底。
  //  ① 有海省的图 → **陆地省 / 海省的共边**；
  //  ② 没有海省的生成图 → **陆地省并集边界**（只属于一个省的渲染环边；2026-12-14 新增：
  //    原来落到 landFeatures，那圈只 Chaikin 1~2 次，314% 下浅海带外缘是串珠波浪）；
  //  ③ landFeatures（导入 .map 的高精度环 / 并集拿不到时兜底）；
  //  ④ 高度场等值线（最后兜底）。
  const coasts = [];
  let coastsFromProvinces = false;
  let coastsSource = 'none';
  if (hasSeaProvinces(terrain)) {
    for (const ln of mergeCoastLines(buildLandSeaCoastLines(terrain))) coasts.push(ln);
    coastsFromProvinces = coasts.length > 0;
    if (coastsFromProvinces) coastsSource = 'land-sea';
  } else if (terrain.length >= 2) {
    for (const ln of mergeCoastLines(buildLandUnionCoastLines(terrain))) coasts.push(ln);
    coastsFromProvinces = coasts.length > 0;
    if (coastsFromProvinces) coastsSource = 'land-union';
  }
  if (!coasts.length && ringRings.length) {
    for (const ring of ringRings) coasts.push(ring);
    coastsSource = 'landFeatures';
  }
  if (!coasts.length && gridOk) {
    for (const ln of extractIsoLines(hm.h, cols, rows, pts, RASTER_SEA_LEVEL)) {
      const smooth = smoothPolyline(ln.points, 2);
      if (smooth.length >= 2) coasts.push(smooth);
    }
    if (coasts.length) coastsSource = 'heightfield';
  }
  // 省共边接出来的链**已经带闭合点**（闭合环首尾同点）；绘制方不要再 closePath，
  // 否则地图边缘的开口链会被强行连成一条横穿海湾的弦。
  st.seaDetailCache = {
    hm, land, terrain, isobaths, isobathsReady: !!wantIsobaths,
    coasts, coastsClosed: !coastsFromProvinces, coastsSource,
  };
  return st.seaDetailCache;
}

function mapWorldSize() {
  const terrain = baseMap.value?.terrain;
  if (!terrain || !terrain.length) return { w: 0, h: 0 };
  if (st._mapSizeCache.src === terrain) return st._mapSizeCache;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const prov of terrain) {
    for (const ring of provinceRings(toRaw(prov))) {
      for (const p of (ring.points || [])) {
        const x = Array.isArray(p) ? p[0] : p && p.x;
        const y = Array.isArray(p) ? p[1] : p && p.y;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  st._mapSizeCache = {
    src: terrain,
    w: isFinite(minX) ? Math.max(1, maxX - minX) : 0,
    h: isFinite(minY) ? Math.max(1, maxY - minY) : 0,
  };
  return st._mapSizeCache;
}

/** 逐点宽度（与 `river.width` 同量纲：0.02~0.26） */
function riverWidthSeries(river, pts) {
  const base = Number(river && river.width) > 0 ? Number(river.width) : 0.02;
  if (!pts || pts.length < 2) return [base];
  const hit = riverWidthSeriesCache.get(pts);
  if (hit) return hit;
  let series;
  if (Array.isArray(river.widths) && river.widths.length >= 2) {
    const n = river.widths.length;
    series = pts.map((_, k) => {
      const t = pts.length > 1 ? k / (pts.length - 1) : 1;
      return Number(river.widths[Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))))]) || base;
    });
  } else {
    const hm = baseMapKey.value ? store.getHeightmapFor(baseMapKey.value) : null;
    const field = getSeaDistanceField();
    let reversed = false;
    if (hm && field) {
      const end = pickRiverMouthEnd(pts, (x, y) => sampleGridAt(hm, field.dist, x, y), { fallback: 'last' });
      reversed = end === 'first';
    }
    // 🔴 2026-10-27（C2“粗细几乎完全平均”）：线性因子 0.35→1 落到像素口径只差 ~1.5 倍
    //    （被 1.2~4.6 的区间和归一化一起压平了）。平方后源头只剩 12%，河口仍是满宽 ——
    //    这样一条河自己能看出"越往下游越宽"，而不只是河与河之间不同。
    series = riverWidthFactors(pts, { reversed }).map((f) => base * f * f);
  }
  riverWidthSeriesCache.set(pts, series);
  return series;
}

function applyReimportDialog() {
  const d = reimportDialog.value;
  const bundle = st.pendingReimportBundle;
  if (!d || !bundle) return;
  // B3：冲突逐条裁决 —— 还有没选的就不许应用（与 store 共用同一个纯函数判据）
  const pending = unresolvedConflicts(d.preview, d.conflictChoices);
  if (pending.length) {
    statusMsg(`还有 ${pending.length} 处并省冲突没选归属 —— 每处都要选一次（或选“合并 / 都不要”），重导才会写`);
    return;
  }
  const r = store.reimportBasemapAsNew(d.oldKey, bundle, {
    copyReferenceImages: !!d.copyReferenceImages,
    conflictChoices: d.conflictChoices,
  });
  if (!r || !r.ok) {
    statusMsg(`重导失败：${(r && r.message) || '未知原因'}`);
    return;
  }
  closeReimportDialog();
  baseMapKey.value = r.newKey;
  if (window.sitianAPI?.setCurrentBaseMapKey) {
    window.sitianAPI.setCurrentBaseMapKey(r.newKey);
  }
  if (store.baseMaps?.[r.newKey]?.heightmap) rasterLayer.value = 'height';
  if (viewMode.value !== 'scenario') viewMode.value = 'scenario';
  setTimeout(fitToView, 50);
  statusMsg(`${r.message}`
    + (r.unmappedOld?.length ? `；⚠️ ${r.unmappedOld.length} 个旧省没映射上（归属会丢）` : '')
    + (r.droppedOldProvinces?.length ? `；丢弃归属 ${r.droppedOldProvinces.length} 条` : '')
    + '（Ctrl+Z 可整次撤回）');
}

/** B3：给某个并省冲突记一条裁决（对话框逐条选；空串 = 回到“没选”） */
function setReimportConflictChoice(newId, choice) {
  const d = reimportDialog.value;
  if (!d || !newId) return;
  const next = { ...(d.conflictChoices || {}) };
  if (choice) next[newId] = choice; else delete next[newId];
  d.conflictChoices = next;
}

function autoSeedBatch() {
  if (store.isReadOnly) { statusMsg(`批量铺底已停用：${store.readOnlyReason}`); return; }
  const o = batchOpts();
  if (o.provinceIds && !o.provinceIds.length) {
    batchStatus.value = '“选中的省份”是空的 —— 先在选择工具下 Ctrl+点击选几个省，或把范围改成“全部陆地”';
    statusMsg(batchStatus.value);
    return;
  }
  batchStatus.value = '正在算范围与播种…';
  // 让状态先刷出来（并集在真实底图上要一秒左右）
  setTimeout(() => {
    const r = store.planBatchSeeds(baseMapKey.value, o);
    if (!r || r.ok === false) {
      batchStatus.value = (r && r.message) || '播种失败';
      statusMsg(batchStatus.value);
      return;
    }
    batchSeeds.value = r.seeds;
    batchStatus.value = `已播 ${r.seeds.length} 个点（范围 ${r.targets} 省 / ${r.regionPoints} 点边界，第 ${r.attempt + 1} 轮凑够）`
      + '—— 满意就点“一键切分”';
    statusMsg(batchStatus.value);
    render();
  }, 0);
}

function onWheel(event) {
  st.initialFitPending = false;         // 用户开始操作 → 不再自动抢镜头
  // 2026-12-17：只解除手势态、保留基帧；运动期按 p0Drag 的缩放贴图近似，停稳后重画重建。
  endStrokeBase(false);
  // 笔刷工具下：滚轮调半径，Shift+滚轮调强度
  if (tool.value === 'height' || tool.value === 'biome' || tool.value === 'lake') {
    event.preventDefault();
    const delta = event.deltaY < 0 ? 1 : -1;
    if (event.shiftKey && tool.value === 'height') {
      brushStrength.value = Math.max(0.5, Math.min(10, brushStrength.value + delta * 0.5));
    } else {
      brushRadius.value = Math.max(20, Math.min(300, brushRadius.value + delta * 10));
    }
    return;
  }
  event.preventDefault();
  const rect = canvas.value.getBoundingClientRect();
  const mx = event.clientX - rect.left;
  const my = event.clientY - rect.top;
  const worldBefore = screenToWorld(mx, my);
  const zoomFactor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
  cameraScale.value = Math.max(0.1, Math.min(50, cameraScale.value * zoomFactor));
  const worldAfter = screenToWorld(mx, my);
  cameraX.value += (worldAfter.x - worldBefore.x) * cameraScale.value;
  cameraY.value += (worldAfter.y - worldBefore.y) * cameraScale.value;
  // 2026-12-19（问卷 M1=A）：滚轮缩放后同样 clamp 到正式图幅。
  {
    const frame = mapWorldRect(baseMap.value);
    const wrap = canvasWrap.value;
    if (frame && wrap && wrap.clientWidth > 0 && wrap.clientHeight > 0) {
      const cl = clampCameraRect(cameraX.value, cameraY.value, cameraScale.value, wrap.clientWidth, wrap.clientHeight, frame);
      cameraX.value = cl.x;
      cameraY.value = cl.y;
    }
  }
  markCameraMotion();   // 缩放期跳过标签/聚落/小地图，停稳后补全量
  // 2026-12-11（P0）：滚轮同样是高频输入，只排 rAF（旧实现每个 wheel 事件同步整帧）。
  renderOnNextFrame();
}

/**
 * 适屏要用的世界包围盒（2026-12-03）。
 *
 * 为什么缓存：开图那一段 `fitToView()` 至少被调 2~3 次（挂载 / 画布被时间轴压矮 /
 * 250ms 布局定稿），每次都要对**全部顶点**扫一遍 —— 360 省 / 3.6 万点实测 **53ms** 一次
 * （CPU 采样里 `fitToView` 占开图窗口 1.7%）。包围盒只与几何有关，与窗口大小无关。
 *
 * 键 = `terrain` 数组**引用**：本仓所有几何写入都是整体替换（见 ScenarioMap 里
 * `watch(baseMap)` 去掉 deep 的那条纪律），换数组就重算，不靠"记得手动清"。
 */
let _bboxCache = { src: null, box: null };

function terrainBBox(terrain) {
  if (_bboxCache.src === terrain && _bboxCache.box) return _bboxCache.box;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const prov of terrain) {
    if (!prov.points) continue;
    for (const p of prov.points) {
      const px = p.x || p[0] || 0;
      const py = p.y || p[1] || 0;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
  }
  const box = isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  _bboxCache = { src: terrain, box };
  return box;
}

function fitToView() {
  if (!baseMap.value?.terrain?.length) return;
  // 2026-12-01（test_19 的 null.clientWidth）：切底图/导入后有一个 50ms 的
  // `setTimeout(fitToView)`；如果这期间用户退出剧本模式，组件已卸载、`canvasWrap.value`
  // 变 null，定时器仍会跑 → `null.clientWidth` 抛进 window.onerror（间歇性，取决于 50ms 内是否切走）。
  // 没有画布就没什么可适屏的，直接返回；ScenarioMap 侧同时把这个定时器纳入卸载清理。
  const wrap = canvasWrap.value;
  if (!wrap) return;
  // 2026-12-19（问卷 M1=A）：正式图幅（有高度图格点阵取整幅范围）≤ 只框陆地包围盒 ——
  // 适屏就能看到完整地图与正式图框/南北极线；没有高度图的老图才回落地形外框。
  const box = mapWorldRect(baseMap.value) || terrainBBox(baseMap.value.terrain);
  if (!box) return;
  const { minX, minY, maxX, maxY } = box;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  const padding = 40;
  const bw = maxX - minX || 1;
  const bh = maxY - minY || 1;
  // 🔴 scale 必须夹到正数：窗口很小时 (w - padding*2) 或 (h - padding*2) 会是负数
  //    → 之前会算出**负 cameraScale**，而 `3 / cameraScale` 这类绘制半径立刻变成负数，
  //      Canvas 抛 IndexSizeError，整个 render 管线崩掉（2026-09-20 实测：历史剧本打开的
  //      小窗口下必崩，并且抛错在渲染路径里会把后续交互一起拖死）。
  //    下限取 0.02（约 1 世界单位 = 0.02px），宁可视口偏远也不允许 ≤0。
  const rawScale = Math.min((w - padding * 2) / bw, (h - padding * 2) / bh);
  cameraScale.value = Math.max(0.02, rawScale || 0.02);
  cameraX.value = padding + (w - padding * 2 - bw * cameraScale.value) / 2 - minX * cameraScale.value;
  cameraY.value = padding + (h - padding * 2 - bh * cameraScale.value) / 2 - minY * cameraScale.value;
  render();
}

/**
 * 画布尺寸 + 渲染倍率（**唯一实现**，2026-12-07 从 ScenarioMap.onMounted 收进来）：
 * 开图挂载与窗口 resize 走同一条，不再各写一份 devicePixelRatio 计算。
 * 倍率见 `utils/renderDpr.js`（默认原生，1× 屏可 `__SITIAN_CANVAS_DPR__` 打开 1.5× 超采样）。
 */
function applyCanvasSize() {
  if (!canvas.value || !canvasWrap.value) return null;
  const dpr = renderDpr();
  const w = canvasWrap.value.clientWidth;
  const h = canvasWrap.value.clientHeight;
  st.canvasDpr = dpr;
  // 2026-12-20：尺寸没变就不要重领 width/height —— 给 <canvas> 赋同值也会清空位图；
  // 首进分帧期间 ResizeObserver 的初始回调会走到这里，清了画布却同签名被吸收 → 只剩后半段。
  const tw = Math.round(w * dpr);
  const th = Math.round(h * dpr);
  if (canvas.value.width !== tw) canvas.value.width = tw;
  if (canvas.value.height !== th) canvas.value.height = th;
  canvas.value.style.width = w + 'px';
  canvas.value.style.height = h + 'px';
  return { w, h, dpr };
}

function handleResize() {
  const size = applyCanvasSize();
  if (!size) return;
  const { w, h } = size;
  // T10（S0 实测画布被面板压到 541×200）：小于 700×400 时给一次可读提示，
  // 不自动改布局（自动收面板会打断正在填的表单）；用户看到提示后自己收面板。
  if ((w < 700 || h < 400) && !st.smallCanvasWarned) {
    st.smallCanvasWarned = true;
    // 🔴 2026-10-20：布局提示**不许覆盖刚发生的操作回执**（实测：导入完成的回执被
    //    “画布只有 1065×200”顶掉 → 用户以为导入没发生 = 又一次"静默失败"）。
    //    3 秒内的操作回执优先；纯布局提示自己可以被下一条布局提示覆盖。
    const recentOp = Date.now() - st.lastStatusAt < 3000;
    const prev = provinceHint.value || '';
    if (!recentOp && (!prev || /^画布只有/.test(prev))) {
      statusMsg(`画布只有 ${Math.round(w)}×${Math.round(h)} —— 侧栏/时间轴占得太多，收起面板再画会顺手很多`);
    }
  } else if (w >= 700 && h >= 400) {
    st.smallCanvasWarned = false;
  }
  // 首次进入期间布局仍在定稿（时间轴面板占位会让画布变矮）→ 重新适屏，别留一个错的镜位；
  // 用户已经开始操作后就只重绘，不动镜头。
  if (st.initialFitPending) fitToView();
  else render();
}

  return { getSeaDetail, mapWorldSize, riverWidthSeries, applyReimportDialog, setReimportConflictChoice, autoSeedBatch, onWheel, fitToView, handleResize, applyCanvasSize };
}
