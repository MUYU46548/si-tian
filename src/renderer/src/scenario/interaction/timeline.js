// interaction/timeline.js — 剧本视图（N1.5 拆分，2026-11-02）
//
// 由 `build/_n15.cjs` 从 ScenarioMap.vue **逐字搬出**（只搬函数，ref/computed/watch 仍留在 SFC）：
//   onPanelReject / onSaveSlicePoint / onTimelineSelectScenario / scenarioMeta / selectScenarioAt /
//   onTimelineSetYear / onDiplomacySetDate / daysInMonthOf / resetTimelineToStart。
// 依赖约定：`ctx` = 组件侧传入的 ref / 函数（搬出后仍读写同名同一份）；
//   纯函数工具直接 import。**不许在这里另立第二份状态**（tlDate 仍是唯一真源）。
//
// ⚠️ 归属边界：`tlDate`/`tlEra`/`tlPlaying`/`viewMode`/`timeline` 都是 SFC 的 ref，
//   本模块只读/写它们；watch（`tlPlaying` 续播、`tlDate.y` → era、`tlEra` → 选中）留 SFC ——
//   注册顺序是行为的一部分（见 SFC 里 onMounted 的注释），搬进来就会改顺序。

import { formatDate } from '../../utils/scenarioTimeline';
import { parseDateText } from '../../utils/scenarioDates';
import { scenarioGroupIdOf, scenarioMetaText } from '../../utils/scenarioGroups';
import { mapWorldRect, clampCameraRect } from '../worldFrame';
import { ringAreaCentroid } from '../../utils/polityLabels';

export function createTimelineActions(ctx) {
  const {
    askText,
    render,
    selectedPolity,
    selectedScenario,
    sortedScenarios,
    statusMsg,
    store,
    timeline,
    tlDate,
    tlEra,
    tlPlaying,
    viewMode,
    baseMapKey,
    activeGroupId,
    baseMap,
    selectedProvince,
    cameraX,
    cameraY,
    cameraScale,
    cw,
    ch,
    markUserCamera,
  } = ctx;

/** 面板里的输入被拒（越界年份等）：拒绝必须有回音 —— 静默吞掉等于用户以为改成功了 */
function onPanelReject({ what = '输入', reason = '' } = {}) {
  statusMsg(`${what}未写入：${reason || '不合法'}`);
}

/** 把当前游标存为切片点（带默认名 = 日期文本），走 store 的一条 undo */
async function onSaveSlicePoint() {
  if (store.isReadOnly) {
    statusMsg(`只读：${store.readOnlyReason || '未打开项目'} —— 切片点未保存`);
    return;
  }
  if (!timeline.value.years.length) { statusMsg('还没有剧本，无法存切片点'); return; }
  const d = tlDate.value;
  const label = await askText({ title: '切片点名称（留空则显示日期）', defaultValue: formatDate(d) });
  if (label === null) return;                       // 取消
  const r = store.addSlicePoint({ y: d.y, m: d.m, d: d.d }, label || '');
  if (!r || r.success === false) { statusMsg(`切片点未保存：${r?.reason || '未知原因'}`); return; }
  statusMsg(`已存切片点“${label || formatDate(d)}”（${formatDate(d)}）—— 切片导出会默认带上它（可 Ctrl+Z 撤回）`);
  render();
}

/**
 * 时间轴书签菜单的写口（2026-12-24）：改名 / 改日期 / 删除。
 * 全部走 store 既有四个写口（一条 undo）；UI 不直接碰 slicePoints。
 * @param {{id:string, action:'rename'|'date'|'delete'}} payload
 */
async function onEditSlicePoint(payload = {}) {
  const key = String(payload.id || '');
  const action = String(payload.action || '');
  if (!key || !action) return;
  const p = (store.slicePoints || []).find((x) => x && String(x.id) === key);
  if (!p) { statusMsg('这个切片点已经不在了'); return; }
  if (store.isReadOnly) {
    statusMsg(`只读：${store.readOnlyReason || '未打开项目'} —— 切片点未改动`);
    return;
  }
  if (action === 'rename') {
    const label = await askText({
      title: '切片点名称（留空则显示日期）',
      defaultValue: p.label || formatDate(p),
    });
    if (label === null) return;
    const r = store.renameSlicePoint(key, label || '');
    if (!r || r.success === false) { statusMsg(`切片点没改名：${r?.reason || '未知原因'}`); return; }
    statusMsg(`已把切片点改名为“${label || formatDate(p)}”（Ctrl+Z 可撤回）`);
    render();
    return;
  }
  if (action === 'date') {
    const text = await askText({
      title: '切片点日期（例：1350 / 1350-06 / 1350-06-01）',
      defaultValue: formatDate(p),
    });
    if (text === null) return;
    const d = parseDateText(text);
    if (!d) {
      statusMsg(`日期没改成：看不懂“${text}”（例：1350 / 1350-06 / 1350-06-01）`);
      return;
    }
    const r = store.updateSlicePoint(key, d);
    if (!r || r.success === false) { statusMsg(`切片点日期没改成：${r?.reason || '未知原因'}`); return; }
    const cur = tlDate.value;
    const old = { y: p.y, m: p.m ?? null, d: p.d ?? null };
    if (cur && cur.y === old.y && (cur.m ?? null) === old.m && (cur.d ?? null) === old.d) {
      tlDate.value = { y: d.y, m: d.m, d: d.d };
    }
    statusMsg(`已把切片点“${p.label || '（未命名）'}”改到 ${formatDate(d)}（Ctrl+Z 可撤回）`);
    render();
    return;
  }
  if (action === 'delete') {
    const r = store.removeSlicePoint(key);
    if (!r || r.success === false) { statusMsg(`切片点没删掉：${r?.reason || '未知原因'}`); return; }
    statusMsg(`已删除切片点“${p.label || formatDate(p)}”（Ctrl+Z 可撤回）`);
    render();
  }
}

/** 时间轴切剧本时同步选中态（编辑目标跟着走） */
function onTimelineSelectScenario(s) {
  if (s && selectedScenario.value?.id !== s.id) {
    selectedScenario.value = s;
    selectedPolity.value = null;   // 跨剧本 polity id 全新，留着必然落空
  }
  render();
}

/**
 * 剧本列表条目的一句话摘要（EU4 那张“选择历史时期”列表里的第二行）。
 * 口径单源在 `utils/scenarioGroups.js#scenarioMetaText`（A3 的总览也用同一份，2026-11-05）。
 */
function scenarioMeta(s) {
  return scenarioMetaText(s);
}

/**
 * “选择历史时期”：点列表一条 = **切剧本 + 地图跳到该时期起始年 + 时间轴游标同步**。
 *
 * 🔴 为什么必须三件事一起做（而不是只改 selectedScenario）：
 *    ① 只改 selectedScenario → 地图着色不动（游标还在旧年份）→ 看着像"设置项"不是"时期选择器"；
 *    ② 只改游标 → 编辑目标（势力色板 / 归属写入落到哪个剧本）还停在旧剧本 → **写错地方**。
 *    三件一起才是 EU4 里“点一条，地图变成那一年的世界”这个动作的完整语义。
 * 年份取 `timeline.years[idx].start`（而非 `s.era.startYear`）：与轨道、播放同一口径，
 * 避免"列表说 2044、游标落到 2043"这种只有对齐时才发现的不一致。
 */
function selectScenarioAt(s, opts) {
  const idx = sortedScenarios.value.findIndex((x) => x && s && x.id === s.id);
  if (idx < 0) return false;
  tlPlaying.value = false;
  tlEra.value = idx;
  const start = timeline.value?.years?.[idx]?.start;
  if (Number.isFinite(start)) tlDate.value = { y: start, m: null, d: null };
  if (selectedScenario.value?.id !== s.id) {
    selectedScenario.value = s;
    selectedPolity.value = null;
  }
  // 从底图编辑里点列表 = 想去看/改政治版图 → 顺带切到剧本模式（否则改了看不见）
  if (viewMode.value !== 'scenario') viewMode.value = 'scenario';
  if (!(opts && opts.silent)) render();
  return true;
}

/** 2026-12-18：卡片墙带来的初始剧本在**首帧之前**落定（切底图/组 + 静默选中）。
 *  返回 true = 已选中（首帧直接就是该剧本）；false = 数据没到，延用旧定时器兜底。 */
function applyInitialScenario(id) {
  if (!id) return false;
  const s = store.scenarios?.[id];
  if (s?.ownerKey && store.baseMaps?.[s.ownerKey] && s.ownerKey !== baseMapKey.value) baseMapKey.value = s.ownerKey;
  if (s) activeGroupId.value = scenarioGroupIdOf(s);
  const target = sortedScenarios.value.find((x) => x && x.id === id);
  return target ? selectScenarioAt(target, { silent: true }) : false;
}

/**
 * 轨道拖拽/点击/键盘给了“年”→ 写回 tlDate。
 * 🔴 月日**归 null**（= 该年 1 月 1 日）而不是保留旧月日：轨道表达的是“到某一年”，
 *    保留 6 月 1 日会让“拖到 1045 年”实际停在 1045-06-01 —— 用户看不见、却影响归属判定。
 *    要精确到日请走“存为切片点”或谱系面板的日期录入。
 */
function onTimelineSetYear(y) {
  const n = Number(y);
  if (!Number.isFinite(n)) return;
  const yy = Math.round(n);
  if (tlDate.value.y === yy && tlDate.value.m === null && tlDate.value.d === null) return;
  tlDate.value = { y: yy, m: null, d: null };
  render();
}

/**
 * 外交面板步进/输入年份 → 移动**同一个**时间轴游标（tlDate 仍是唯一真源）。
 * 与 `onTimelineSetYear` 的差别：面板会带回月日（它只改年时保留用户拖到的月日），
 * 所以这里不把 m/d 归 null —— 归 null 会让“面板里点一下年份”把精确到日的游标悄悄抹掉。
 */
function onDiplomacySetDate(next) {
  if (!next) return;
  const n = Number(next.y);
  if (!Number.isFinite(n)) return;
  const yy = Math.trunc(n);
  const m = next.m === undefined ? null : next.m;
  const d = next.d === undefined ? null : next.d;
  if (tlDate.value.y === yy && tlDate.value.m === m && tlDate.value.d === d) return;
  tlDate.value = { y: yy, m, d };
  render();
}

/** 把相机移到省形心：省太小时拉近到可读（≤4×），当前已经更近则不拉远；越出正式图幅时按 worldFrame 同一份 clamp 收回 */
function centerOnProvince(prov) {
  const pts = prov && Array.isArray(prov.points) ? prov.points : null;
  if (!pts || pts.length < 3) return false;
  const c = ringAreaCentroid(pts);
  if (!c || !Number.isFinite(c.cx) || !Number.isFinite(c.cy)) return false;
  const viewW = typeof cw === 'function' ? Number(cw()) || 0 : Number(cw) || 0;
  const viewH = typeof ch === 'function' ? Number(ch()) || 0 : Number(ch) || 0;
  if (!(viewW > 0 && viewH > 0)) return false;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    const x = p && p.x !== undefined ? Number(p.x) : Number(Array.isArray(p) ? p[0] : NaN);
    const y = p && p.y !== undefined ? Number(p.y) : Number(Array.isArray(p) ? p[1] : NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(maxX - minX, maxY - minY);
  const curScale = Math.max(0.1, Math.min(50, Number(cameraScale.value) || 1));
  const want = Number.isFinite(span) && span > 0 ? Math.min(4, Math.max(1, 140 / span)) : 1;
  const scale = Math.max(0.1, Math.min(50, Math.max(curScale, want)));
  let x = viewW / 2 - c.cx * scale;
  let y = viewH / 2 - c.cy * scale;
  const frame = mapWorldRect(baseMap && baseMap.value);
  if (frame) {
    const cl = clampCameraRect(x, y, scale, viewW, viewH, frame);
    x = cl.x;
    y = cl.y;
  }
  cameraX.value = x;
  cameraY.value = y;
  cameraScale.value = scale;
  return true;
}

/**
 * 账本年表联动（2026-12-25）：把时间轴移到该行日期；易主行另选中并居中到该省。
 * 只移动视图与选中态（tlDate 仍是唯一真源，selectScenarioAt 负责切剧本/时代），
 * 不写任何数据、不产生 undo。返回 false = 没跳（调用方/测试可判）。
 */
function onChronicleJump(payload = {}) {
  const row = payload && payload.row;
  if (!row) return false;
  const list = sortedScenarios.value || [];
  if (!list.length) { statusMsg('还没有剧本，无法跳转账本年表'); return false; }
  const d = row.date || {};
  const yy = Number(d.y);
  if (!Number.isFinite(yy)) { statusMsg('账本年表：这一行没有可跳转的日期'); return false; }
  const k = Math.max(0, Math.min(list.length - 1, Math.trunc(Number(payload.eraIndex) || 0)));
  const target = list[k];
  if (target) selectScenarioAt(target, { silent: true });
  else if (tlEra.value !== k) tlEra.value = k;
  // 用户点了跳转 = 已经接管镜头：不许布局定稿后的“自动适屏”再把镜位抢回去（否则状态栏一换行、
  // 画布变矮触发 ResizeObserver → fitToView 会把刚定位到的省打回适屏原点）。
  if (typeof markUserCamera === 'function') markUserCamera();
  const m = d.m == null ? null : Number(d.m);
  const dd = d.d == null ? null : Number(d.d);
  const cur = tlDate.value;
  if (!(cur && cur.y === yy && (cur.m ?? null) === m && (cur.d ?? null) === dd)) {
    tlDate.value = { y: yy, m, d: dd };
  }
  let located = false;
  let pname = '';
  if (row.kind === 'owner' && row.provinceId && baseMap && selectedProvince) {
    const p = (baseMap.value?.terrain || []).find((q) => q && String(q.id) === String(row.provinceId));
    if (p) {
      selectedProvince.value = p;
      pname = p.name || p.id;
      located = centerOnProvince(p);
    }
  }
  render();
  const when = row.dateText || formatDate({ y: yy, m, d: dd });
  if (row.kind === 'owner') {
    statusMsg(located
      ? `账本年表：已跳到 ${when}，定位到省“${pname}”`
      : `账本年表：已跳到 ${when}${pname ? '，已选中省“' + pname + '”' : '（该省不在当前底图，未定位）'}`);
  } else {
    statusMsg(`账本年表：已跳到 ${when}（${row.title || '事件'}）`);
  }
  return true;
}

/** 该年在该月的天数（播放插值用；与 scenarioDates 同口径，闰年照算） */
function daysInMonthOf(y, m) {
  const v = Math.abs(y);
  const feb = (v % 4 === 0 && v % 100 !== 0) || v % 400 === 0 ? 29 : 28;
  return [31, feb, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/** 初始化/切换底图后把游标落到第一个剧本 */
function resetTimelineToStart() {
  const tl = timeline.value;
  if (!tl.years.length) {
    if (tlEra.value !== 0) tlEra.value = 0;
    const cur0 = tlDate.value;
    if (!(cur0 && cur0.y === 0 && cur0.m === null && cur0.d === null)) tlDate.value = { y: 0, m: null, d: null };
    return;
  }
  const start = tl.years[0].start;
  if (tlEra.value !== 0) tlEra.value = 0;
  const cur = tlDate.value;
  // 2026-12-20（首进重复全量帧）：同值重写 tlDate = 新对象也会触发 m/d watcher → 整帧重画。
  // 只有真的变了才写。
  if (!(cur && cur.y === start && cur.m === null && cur.d === null)) {
    tlDate.value = { y: start, m: null, d: null };
  }
  // 进入剧本模块时默认就是“政治视图”——否则省份按生物群系着色，时间轴等于白拖
  if (viewMode.value !== 'scenario') viewMode.value = 'scenario';
}

  return {
    onPanelReject,
    onSaveSlicePoint,
    onEditSlicePoint,
    onTimelineSelectScenario,
    scenarioMeta,
    selectScenarioAt,
    onTimelineSetYear,
    onDiplomacySetDate,
    onChronicleJump,
    daysInMonthOf,
    resetTimelineToStart,
    applyInitialScenario,
  };
}
