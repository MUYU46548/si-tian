// interaction/misc.js — 剧本视图（N1 第三阶段批处理，2026-10-31）
//
// 由 `build/_extract_batch.mjs` 从 ScenarioMap.vue 原样搬出：ctxDeleteProvince / clearAllScenarios / getAutoRiverNetwork / getDisplayRivers / finishDraw / removeSelectedRiverNode / riversInBox / traceShapePath / findBurgAt / polityLabelSources / switchGroup / onDeletePolity / applyLandmassResult / synthesizeBaseMapTerrainFromShape。
// 依赖约定：`st` = 手势/工具期的普通 `let`（组件侧带 get/set，读写同一份）；
//   其余 ref / const / 函数走 `ctx`；纯函数工具直接 import。

import { DEFAULT_SCENARIO_GROUP } from '../../utils/scenarioGroups';
import { buildSkeleton, conformToSkeleton } from '../../utils/provinceShape';
import { clipPolylinesToCoast, clipSegmentToLand, splitPolylineAtWater, MOUTH_OVERSHOOT, MOUTH_PULLBACK } from '../../utils/coastline';
import { collapseReversedRiverPoints } from '../../utils/riverRender';
import { politicalOwnerRef } from '../../utils/scenarioTimeline';
import { nextProvinceColor } from '../../utils/scenarioPalette';

export function createMiscActions(ctx) {
  const { st, ...rest } = ctx;
  const {
    BURG_HIT_RADIUS,
    SNAP_EDGE_THRESHOLD,
    activeGroupId,
    addProvinceWithOverlapGate,
    allSortedScenarios,
    autoRiverSegments,
    autoRivers,
    baseMap,
    baseMapHasHeightmap,
    baseMapKey,
    burgs,
    cameraScale,
    cameraX,
    cameraY,
    contextMenu,
    drawPoints,
    focusNewProvince,
    getLandMask,
    groupNameOf,
    landmassOpen,
    makeRiverLandCheck,
    rasterCache,
    rasterLayer,
    render,
    riverActiveNode,
    riverWidthSeries,
    riverNodesForRender,
    scenarios,
    segmentHitsBox,
    selectScenarioAt,
    selectedPolity,
    selectedProvince,
    selectedRiver,
    selectedScenario,
    showProps,
    sortedScenarios,
    statusMsg,
    store,
    terrainShade,
    timeline,
    tlDate,
    tlDiffMode,
    tlEra,
    tlPlaying,
    vx,
    vy,
  } = rest;

function ctxDeleteProvince() {
  const prov = selectedProvince.value;
  if (!prov) { contextMenu.value.show = false; return; }
  if (!confirm(`确定删除省份“${prov.name}”？\n\n该省在各剧本里的势力归属与易主年份会一并清空（可用 Ctrl+Z 整体撤回）。`)) {
    contextMenu.value.show = false;
    return;
  }
  if (store.isReadOnly) {
    statusMsg(`删除省份已停用：${store.readOnlyReason || '只读：未打开项目'}`);
    contextMenu.value.show = false;
    return;
  }
  const r = store.removeBaseProvince(baseMapKey.value, prov.id);
  statusMsg(r && r.cascadedScenarios
    ? `已删除省份“${prov.name}”（连带清理 ${r.cascadedScenarios} 个剧本里的归属键，可 Ctrl+Z 撤回）`
    : `已删除省份“${prov.name}”`);
  selectedProvince.value = null;
  showProps.value = false;
  render();
  contextMenu.value.show = false;
}

/**
 * 清空全部剧本（2026-10-11 接活 `removeAllScenarios` 这个零调用死入口）。
 *
 * 语义边界（**必须说清**，否则用户不敢点）：只删“剧本”这一层 ——
 *   名称 / 罗马数字 / 起止年 / 势力 / `ownership` / `changeEvents` / 标注 / 标记。
 *   **底图（`baseMaps`）与省份多边形（`terrain`）一个字都不动** ——
 *   清完还能直接把省份批量铺底重切，或用“导入剧本数据”灌一份干净的进来。
 * 一条 undo：`removeAllScenarios` 里是整份 `scenarios` 的快照替换。
 */
function clearAllScenarios() {
  if (store.isReadOnly) {
    statusMsg(`清空剧本已停用：${store.readOnlyReason || '只读：未打开项目'}`);
    return;
  }
  const n = allSortedScenarios.value.length;
  if (!n) return;
  const okGo = window.confirm(
    `清空全部 ${n} 条剧本（所有剧本集）？\n\n`
    + '只删剧本本身（名称 / 年份 / 势力归属 / 易主记录 / 标注与标记）。\n'
    + '**底图与省份边界一个都不动** —— 省份还在，可以直接用“批量铺底 (A)”重切。\n'
    + '剧本集本身保留（只是会变成空组）。\n\n'
    + '这一步可以用 Ctrl+Z 撤销。'
  );
  if (!okGo) { statusMsg(`已取消清空（仍有 ${n} 条剧本）`); return; }
  store.removeAllScenarios();
  // 选中引用必须重指向：清空后所有剧本都没了，留着旧对象会让属性区读一个已不存在的剧本
  selectedScenario.value = sortedScenarios.value[0] || null;
  render();
  statusMsg(`已清空 ${n} 条剧本（底图、省份与剧本集保留）—— Ctrl+Z 可撤销`);
}

function getAutoRiverNetwork() {
  const rivers = autoRivers.value || [];
  const terrain = baseMap.value?.terrain || null;
  if (st.autoRiverNetCache.rivers === rivers && st.autoRiverNetCache.terrain === terrain) return st.autoRiverNetCache.out;
  const raw = autoRiverSegments.value || [];
  const mask = getLandMask();
  let out = raw;
  const isLand = makeRiverLandCheck(mask);
  if (isLand && raw.length) {
    // 只对"末端在海里"的段做裁剪（绝大多数段两端都在陆地 = 一次判定就放过）
    const kept = [];
    for (const seg of raw) {
      if (!seg.endInSea) { kept.push(seg); continue; }
      const clipped = clipSegmentToLand(seg, isLand);
      if (clipped) kept.push(clipped);
    }
    out = kept;
  }
  st.autoRiverNetCache = { terrain, rivers, out };
  return out;
}

/** 导入的河流（已裁到海岸线）。手画的（`river_` 前缀）不走这里 */
function getDisplayRivers() {
  const rivers = baseMap.value?.rivers || [];
  const terrain = baseMap.value?.terrain || null;
  // 🔴 2026-10-21：`.map` 导入的河是“去 + 原路回”的闭合往返（160/160 实测），
  //    不折成中心线就会画成两条平行线（用户截图里的"从某个节点开始分支"）。
  //    在**显示列表**里折，不改用户数据；手画河（river_ 前缀）原样。
  // 🔴 缓存检查必须在**折叠/裁剪之前**：160 条河的全点折叠是每帧 20~25ms（CPU 采样实测），
  //    之前放在命中判断前 = 缓存白做。
  if (st.displayRiverCache.rivers === rivers && st.displayRiverCache.terrain === terrain) return st.displayRiverCache.out;
  const imported = rivers
    .filter((r) => r && String(r.id || '').indexOf('river_') !== 0)
    .map((r) => ({ ...r, points: collapseReversedRiverPoints(r.points) }));
  let out = imported;
  const mask = getLandMask();
  if (mask && imported.length) {
    // 2026-12-03（用户：「河流过穿入海」）：这里原来写死 `keepOvershoot: 8`（世界单位），
    // 158% 档 ≈ 12.6 屏幕像素 —— 每条入海河都拖出去一截。改成与导入河/手画河**同一个**
    // `MOUTH_OVERSHOOT`（0.6 ≈ 1px），河口仍然咬住海面，但不再捅进海里。
    const clipped = clipPolylinesToCoast(imported, mask.lookup, { keepOvershoot: MOUTH_OVERSHOOT }).list;
    // 🔴 2026-12-23（用户 12-14：「湖里有河流穿过是什么鬼……哪怕是里海也不该有河流从中间穿过」）：
    //    `.map` 导入河（id 非 `river_` 前缀）此前只裁两端，中段过水照样横穿湖/海。
    //    与 `river_*` / 生成河通路同一份 `splitPolylineAtWater` 口径（minRun 1、回缩 MOUTH_PULLBACK）。
    //    实测 415 省旧 `desite` 底图：160 条导入河 → 折中心线+裁两端后 3 条 4 个水点
    //    （river 190 中段过水 6.79 世界单位）；切开后 156 条、水点 0。
    out = [];
    for (const r of clipped) {
      const src = r.points || [];
      const parts = splitPolylineAtWater(src, mask.lookup, { minRun: 1, pullBack: MOUTH_PULLBACK });
      if (!parts.length) continue;
      if (parts.length === 1) { out.push({ ...r, points: parts[0] }); continue; }
      // 🔴 河宽语义：拆段后不能各自当“新河”重算（下游段会在切口处又从源头细起）。
      //   先按整条原河算逐点宽度，再按每段在原河弧长上的区间取 33 个样点存成 `widths`
      //   （drawRiversLayer 的 riverWidthSeries 会按 widths 沿曲线重建）。
      let fullW = null;
      if (typeof riverWidthSeries === 'function') {
        try { fullW = riverWidthSeries(r, src); } catch (_) { fullW = null; }
      }
      const cum = new Float64Array(src.length);
      for (let i = 1; i < src.length; i++) {
        cum[i] = cum[i - 1] + Math.hypot(src[i].x - src[i - 1].x, src[i].y - src[i - 1].y);
      }
      const total = cum[src.length - 1] || 1;
      // 点 p 在原河折线上的弧长比例（投影到最近线段）
      const fracOf = (p) => {
        let best = Infinity, bestF = 0;
        for (let i = 1; i < src.length; i++) {
          const ax = src[i - 1].x, ay = src[i - 1].y, bx = src[i].x, by = src[i].y;
          const dx = bx - ax, dy = by - ay;
          const l2 = dx * dx + dy * dy;
          let t = l2 > 0 ? ((p.x - ax) * dx + (p.y - ay) * dy) / l2 : 0;
          t = t < 0 ? 0 : (t > 1 ? 1 : t);
          const qx = ax + dx * t, qy = ay + dy * t;
          const d2 = (p.x - qx) * (p.x - qx) + (p.y - qy) * (p.y - qy);
          if (d2 < best) { best = d2; bestF = (cum[i - 1] + Math.sqrt(l2) * t) / total; }
        }
        return bestF;
      };
      const fullAt = (u) => {
        if (!fullW || fullW.length < 2) return null;
        const target = u * total;
        let lo = 0, hi = src.length - 1;
        while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (cum[mid] <= target) lo = mid; else hi = mid; }
        const span = cum[hi] - cum[lo] || 1;
        const t = Math.max(0, Math.min(1, (target - cum[lo]) / span));
        const a = Number(fullW[lo]) || 0, b = Number(fullW[hi]) || 0;
        return a + (b - a) * t;
      };
      for (let k = 0; k < parts.length; k++) {
        const piece = parts[k];
        const pieceObj = { ...r, id: `${r.id}_p${k + 1}`, points: piece };
        if (fullW) {
          const u0 = fracOf(piece[0]), u1 = fracOf(piece[piece.length - 1]);
          const ws = [];
          for (let j = 0; j < 33; j++) {
            const w = fullAt(u0 + (u1 - u0) * (j / 32));
            if (w != null) ws.push(w);
          }
          if (ws.length >= 2) pieceObj.widths = ws;
        }
        out.push(pieceObj);
      }
    }
  }
  st.displayRiverCache = { terrain, rivers, out };
  return out;
}

function finishDraw() {
  const id = `prov_${Date.now()}`;
  // ① 先贴**共享边界骨架**（P0 第二块）：相邻省份的轮廓走同一条线 → 零缝。
  //    只吸端点会在两省之间斜切一条缝，`conformToSkeleton` 是“整段插中间顶点”。
  const rawPts = drawPoints.value.map(p => ({ x: p.x, y: p.y }));
  const skeleton = buildSkeleton(baseMap.value?.terrain || []);
  const conformed = skeleton.length ? conformToSkeleton(rawPts, skeleton, SNAP_EDGE_THRESHOLD) : rawPts;
  // ② T8：不再自动写贝塞尔控制点 —— 数据多边形 = 渲染边界 = 布尔/命中几何。
  //    想要平滑轮廓时，用户点顶点（withBezierControls，/6 夹紧）显式加手柄。
  const points = conformed;
  const count = baseMap.value?.terrain?.length || 0;
  const name = `新省份 ${count + 1}`;
  const prov = { id, name, kind: 'land', color: nextProvinceColor(count), points };
  // 描点路径同样走压叠闸门（两条建省路径必须同一套判定 —— 只守一条 = 另一条照样压上去）
  const created = addProvinceWithOverlapGate(prov);
  drawPoints.value = [];
  if (!created) { render(); return; }
  focusNewProvince(id, prov);
  render();
}

/**
 * 删掉选中河流的一个节点（`Del` / `Backspace`；只剩 2 点时明确拒绝，不静默）。
 * 删完重新平滑一次 —— 少了拐点之后原来的弧线要跟着收（与"画完一次就平滑"同一口径）。
 */
function removeSelectedRiverNode(index = -1) {
  const r = selectedRiver.value;
  if (!r) return false;
  const nodes = r.points || [];
  const i = index >= 0 ? index : (riverActiveNode.value >= 0 ? riverActiveNode.value : -1);
  if (i < 0 || i >= nodes.length) {
    statusMsg('删节点：先用鼠标点一下要删的那个节点（或把光标移到它上面），再按 Delete');
    return false;
  }
  const res = store.updateBaseMapRiver(baseMapKey.value, r.id, {}, { removeNodeAt: i });
  if (res && res.ok && res.changed) {
    riverActiveNode.value = -1;
    statusMsg(`已删掉第 ${i + 1} 个节点（剩 ${res.nodeCount} 个，已重新平滑）—— Ctrl+Z 可撤回，Delete 空手再按一次=删整条河`);
    render();
    return true;
  }
  statusMsg(`节点没删掉：${(res && res.message) || '未知原因'}`);
  render();
  return false;
}

/**
 * 框住了哪些河。
 * 🔴 判据必须包含"**线段穿过框**"，不能只看"顶点在框内"：河的点很稀疏
 *    （一段可能跨几百世界单位），只判顶点会让"框住河身中部"完全选不中，
 *    用户会以为框选坏了（本项目已多次踩"判据与视觉效果不一致"）。
 */
function riversInBox(box) {
  const out = [];
  for (const r of (baseMap.value?.rivers) || []) {
    const pts = riverNodesForRender(r);
    if (!pts || pts.length < 2) continue;
    let hit = false;
    for (let i = 0; i < pts.length && !hit; i++) {
      const p = pts[i];
      const inBox = p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY;
      if (inBox) { hit = true; break; }
      if (i + 1 < pts.length) {
        const q = pts[i + 1];
        if (segmentHitsBox(p.x, p.y, q.x, q.y, box)) hit = true;
      }
    }
    if (hit) out.push(r.id);
  }
  return out;
}

/**
 * 描绘闭合/开口路径：有控制点且未按 Alt 时走 bezierCurveTo，否则退化直线段。
 * 红线：渲染循环内不创建新数组——本函数只读不分配。
 */
function traceShapePath(c, points, close = true) {
  const n = points.length;
  if (n < 2) return;
  c.moveTo(vx(points[0]), vy(points[0]));
  const last = close ? n : n - 1;
  for (let i = 1; i <= last; i++) {
    const prev = points[(i - 1) % n];
    const cur = points[i % n];
    const o = prev.controlOut;
    const k = cur.controlIn;
    if (!st.altStraight && o && k) {
      c.bezierCurveTo(vx(prev) + o.x, vy(prev) + o.y, vx(cur) + k.x, vy(cur) + k.y, vx(cur), vy(cur));
    } else {
      c.lineTo(vx(cur), vy(cur));
    }
  }
}

/** 屏幕坐标命中城镇；首都优先（避免小城镇遮住首都） */
function findBurgAt(sx, sy) {
  const list = burgs.value;
  if (!list.length) return null;
  const r2 = BURG_HIT_RADIUS * BURG_HIT_RADIUS;
  let best = null;
  let bestD = Infinity;
  for (let pass = 1; pass >= 0; pass--) {
    for (const b of list) {
      if ((b.capital ? 1 : 0) !== pass) continue;
      const dx = cameraX.value + b.x * cameraScale.value - sx;
      const dy = cameraY.value + b.y * cameraScale.value - sy;
      const d = dx * dx + dy * dy;
      if (d <= r2 && d < bestD) { bestD = d; best = b; }
    }
    if (best) return best;
  }
  return null;
}

/**
 * 势力标注的**归属查询**：必须与 `getProvinceColor` 走同一口径
 * （含“演变铺开”与 EU4 斜线占领的旧主底色），否则会出现“颜色是甲、名字写乙”。
 * 势力对象还必须在 **owner 所属的那个剧本**里查 —— 真实数据每个剧本的 polity id 全新
 * （`pol_ou → pol_li`），跨剧本查会落空 → 标签整片消失（颜色那条路径已因此踩过一次）。
 */
function polityLabelSources() {
  const tl = timeline.value;
  const k = tlEra.value;
  const at = tlDate.value;
  if (tl.scenarios.length) {
    const ownerRefOf = (pid) => politicalOwnerRef(tl, k, pid, at, tlDiffMode.value);
    return { ownerRefOf, polityOfEra: (era, owner) => tl.scenarios[era]?.polities?.find(p => p.id === owner) || null };
  }
  const sc = selectedScenario.value;
  return {
    ownerRefOf: (pid) => ({ owner: sc?.ownership?.[pid], era: -1 }),
    polityOfEra: (_era, owner) => sc?.polities?.find(p => p.id === owner) || null,
  };
}

/**
 * 切剧本集：选择第一段并同步游标；空组则清空选中（时间轴无帧）。
 * 不走 `selectScenarioAt` 的“找不到就 return”—— 空组是合法状态。
 */
function switchGroup(gid) {
  const id = String(gid || DEFAULT_SCENARIO_GROUP);
  if (id === activeGroupId.value) return;
  activeGroupId.value = id;
  const list = sortedScenarios.value;
  if (list.length) {
    selectScenarioAt(list[0]);
  } else {
    selectedScenario.value = null;
    selectedPolity.value = null;
    tlEra.value = 0;
    tlPlaying.value = false;
    tlDate.value = { y: 0, m: null, d: null };
    render();
  }
  statusMsg(`已切到剧本集“${groupNameOf(id)}”${list.length ? `（${list.length} 条剧本）` : '（空）'}`);
}

function onDeletePolity() {
  const polity = selectedPolity.value;
  const sc = selectedScenario.value;
  if (!polity || !sc) return;
  // 二次确认必须**点名影响面**：删势力会连带清掉它占着的省份归属（一条 undo 可整体还原）
  const owned = Object.values(sc.ownership || {}).filter(pid => pid === polity.id).length;
  const msg = owned
    ? `删除势力“${polity.name}”？\n\n它当前占着 ${owned} 个省份 —— 这些省的归属会一并清空（画布上变灰）。\n可用 Ctrl+Z 整体撤回。`
    : `删除势力“${polity.name}”？\n\n它当前没有占任何省份。可用 Ctrl+Z 撤回。`;
  if (!confirm(msg)) return;
  const r = store.removePolity(sc.id, polity.id);
  if (!r || !r.success) { statusMsg('删除势力失败'); return; }
  selectedPolity.value = null;
  statusMsg(`已删除势力“${r.name}”（连带清空 ${r.affected} 个省的归属，可 Ctrl+Z 撤回）`);
  render();
}

function applyLandmassResult(r) {
  rasterCache.clear();  // v4.3（2026-10-26）：造陆现在会顺手落一张**地形高度图**（合成地形），所以画布可以直接
  // 切到"高度"着色 —— 用户点完就能看见山，而不是一张纯色扁平图。
  // 高度图不在（旧数据 / 被拒写）时退回"陆海"底色，行为与以前一致。
  const hm = baseMapKey.value ? store.getHeightmapFor(baseMapKey.value) : null;
  const hasHm = !!(hm && hm.grid && (hm.grid.points || []).length);
  rasterLayer.value = hasHm ? 'height' : 'landsea';
  // 同时打开“立体”（山体阴影）：高度图只有分层设色时，山地与平地同样是"一片色"，
  // 用户原话“看不出地形”。⚠️ 全局默认仍是**关**（既有底图不擅自改观感，
  // 见 `terrainShade` 的注释）；这里只是在"刚造完陆、正在看地形"的这一刻替用户打开。
  if (hasHm) terrainShade.value = true;
  landmassOpen.value = false;
  statusMsg(hasHm
    ? `${(r && r.message) || '已造陆'}（已切到“高度”着色 + 开启“立体”）`
    : ((r && r.message) || '已造陆'));
  render();
}

/** “按轮廓生成地形”—— 见按钮注释：给自建底图一个能长出河流的本地地形起点 */
function synthesizeBaseMapTerrainFromShape() {
  const had = !!baseMapHasHeightmap.value;
  if (had && !confirm(
    '这张底图已经有地形高度图了。\n\n'
    + '“按轮廓生成地形”会用**推演结果替换**现有地形（可 Ctrl+Z 撤回）。\n'
    + '已有的手工涂改会一并被替换。\n\n'
    + '继续吗？',
  )) return;
  const r = store.synthesizeBaseMapTerrain(baseMapKey.value, { force: had });
  if (!r || r.ok === false) {
    statusMsg((r && r.message) || '生成地形失败');
    return;
  }
  rasterCache.clear();          // 地形换了 → 栅格缓存必须失效（否则画布还是旧图）
  rasterLayer.value = 'height'; // 生成完直接切到"地形高度"，让用户看见结果
  statusMsg(r.message);
  render();
}

  return { ctxDeleteProvince, clearAllScenarios, getAutoRiverNetwork, getDisplayRivers, finishDraw, removeSelectedRiverNode, riversInBox, traceShapePath, findBurgAt, polityLabelSources, switchGroup, onDeletePolity, applyLandmassResult, synthesizeBaseMapTerrainFromShape };
}
