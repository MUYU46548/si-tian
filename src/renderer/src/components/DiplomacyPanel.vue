<script setup>
// components/DiplomacyPanel.vue
// 外交表 UI（N3a-2，2026-11-02；A1 补录关系 2026-11-05）—— 回答“某年 A 与 B 什么关系”，
// 并允许**补录**一条关系事件（战争 / 同盟 / 臣属…），录入 = 一条撤销。
//
// 数据来源（**只有一份真值**，不新建第二份）：
//   · 剧本对象 / 势力表：`store.getScenario(id)` —— 剧本只有 store 一份，势力就是 `scenario.polities`；
//   · 事件表：`scenario.timelineEvents`，经 `timelineEventsOf()` 取（没录过 = 空数组，不返回 undefined）；
//   · 单个配对的关系：`store.queryRelationAt()`（内部就是 `relationBetween` + `describeRelation`，
//     全仓唯一实现；本组件不自己比较日期窗口）；
//   · 矩阵：`relationsAt()`（矩阵查询的唯一实现，与单个配对同一条语义）；
//   · **写入**：`store.addTimelineEvent()`（唯一写口：校验/规整/id/中文回执全在
//     `utils/scenarioEventLedger`，本组件不自己造事件对象），走 `execute()` → 一条 undo。
//   · 年份：父级 `ScenarioMap` 的 `tlDate`（时间轴游标 = 唯一真源）经 `date` prop 传入、
//     `update:date` 回写，本组件**不持有第二个年份状态**。
//
// 🔴 读写纪律：本组件不直接改 `scenario.timelineEvents`、不自己存数组 —— 只调 store 写口；
//    落盘由 store 的防抖调度（撤销也会落盘，见 `applyTimelineEvents`）。
//    年份步进仍然只移动时间轴游标（改的是 UI 游标，不是世界观数据）。
//
// 样式：只用 Tailwind utilities + 内联色值。刻意**不依赖 `.theme-*` 的 CSS 变量** ——
//   父级把它 Teleport 到 body（与既有生成类浮层同一做法），出了主题作用域变量会断，
//   所以关系色写死成字面色值（深色面板，与既有 `.gen-float` 同族）。
import { computed, ref, watch } from 'vue';
import { useGeodataStore } from '../store/geodata';
import Icon from './Icon.vue';
import {
  RELATIONS, RELATION_LABELS, typeLabel, formatEventSpan, timelineEventsOf,
  activeEventsAt, relationsAt, EVENT_TYPE_LIST, opinionBetween, opinionsAt,
  OPINION_MIN, OPINION_MAX,
} from '../utils/scenarioEventLedger';
import { polityName, polityColor, formatDate } from '../utils/scenarioTimeline';
import {
  getDiploActions, buildDiploActionDraft, buildWarScoreDraft, diploState, diploRelationPartners,
  DIPLO_ACTION_GROUPS,
} from '../utils/diplomacyActions';

/** 矩阵上限：超过这个数就不画（表格可滚动；2026-12-19 从 12 提到 40 —— 用户的验收项目有 14 个势力，
    旧上限让关系矩阵整个消失，用户以为“根本没有外交视图”） */
const MATRIX_MAX = 40;
const NEUTRAL_LABEL = RELATION_LABELS[RELATIONS.NEUTRAL];

const props = defineProps({
  /** 当前剧本 id（`scenario.id` = store 字典键）；空 = 没有剧本 */
  scenarioId: { type: String, default: '' },
  /** 时间轴游标 `{ y, m, d }`（月日可缺省）—— 唯一真源在父级 */
  date: { type: Object, default: null },
});
const emit = defineEmits(['update:date', 'close']);

const store = useGeodataStore();

// ── 数据（查询只读；写入只经 store 写口，见下方“补录一条关系”）──────────────
const scenario = computed(() => (props.scenarioId ? store.getScenario(props.scenarioId) : null));
const events = computed(() => timelineEventsOf(scenario.value));
/** 势力清单：与 store 内部所有枚举点同源（`scenario.polities`），不做第二份派生 */
const polities = computed(() => (scenario.value?.polities || []).filter((p) => p && p.id !== undefined && p.id !== null));

// ── 年份：父级游标为真源，缺省时回落到剧本起年（只用于显示/查询，不回写）──
function firstYear(...cands) {
  for (const c of cands) {
    const n = Number(c);
    if (Number.isFinite(n) && n !== 0) return Math.trunc(n);
  }
  return 0;
}
const year = computed(() => firstYear(
  props.date && props.date.y,
  scenario.value?.era?.startYear,
  events.value[0] && events.value[0].from && events.value[0].from.y,
));
const queryDate = computed(() => {
  const raw = props.date || {};
  const rawY = Number(raw.y);
  const same = Number.isFinite(rawY) && Math.trunc(rawY) === year.value;
  return {
    y: year.value,
    m: same ? (raw.m === undefined ? null : raw.m) : null,
    d: same ? (raw.d === undefined ? null : raw.d) : null,
  };
});
const dateText = computed(() => formatDate(queryDate.value) || String(year.value));
const eraText = computed(() => {
  const era = scenario.value?.era || {};
  const s = Number(era.startYear);
  const e = Number(era.endYear);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return '';
  return `本剧本 ${Math.trunc(s)} ~ ${Math.trunc(e)}`;
});

function setYear(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return;
  // 只改年 → 月日原样带回（否则“在面板里点一下年份”会把用户精确到日的游标悄悄抹成 1-1）
  emit('update:date', {
    y: Math.trunc(n),
    m: queryDate.value.m ?? null,
    d: queryDate.value.d ?? null,
  });
}
function onYearChange(e) {
  const v = e && e.target ? e.target.value : '';
  if (v === '') { if (e && e.target) e.target.value = String(year.value); return; }
  setYear(v);
}
function stepYear(delta) {
  setYear(year.value + delta);
}

// ── 甲 / 乙 选择 ────────────────────────────────────────────────────────────
const aId = ref('');
const bId = ref('');
function idsOf(list) { return (list || []).map((p) => p.id); }
function sameId(x, y) { return String(x) === String(y); }
function otherThan(id) {
  return idsOf(polities.value).find((x) => !sameId(x, id));
}
function ensurePair() {
  const ids = idsOf(polities.value);
  if (!ids.some((id) => sameId(id, aId.value))) aId.value = ids.length ? ids[0] : '';
  if (!ids.some((id) => sameId(id, bId.value)) || sameId(bId.value, aId.value)) {
    bId.value = otherThan(aId.value) ?? '';
  }
}
watch(() => idsOf(polities.value).map(String).join('|'), ensurePair, { immediate: true });
watch(aId, (v) => {
  if (v === '' || !sameId(v, bId.value)) return;
  const alt = otherThan(v);
  bId.value = alt === undefined ? '' : alt;
});
watch(bId, (v) => {
  if (v === '' || !sameId(v, aId.value)) return;
  const alt = otherThan(v);
  if (alt === undefined) bId.value = '';   // 只有一个势力：留空，别把甲也清掉
  else aId.value = alt;                    // 甲/乙撞了 → 换一位（选择的仍是这两方）
});

/** 点矩阵格子 = 把这一对设为甲 / 乙（"两次点击答一个问题"的另一条路；只改本地选择，不写数据） */
function pickPair(rowId, colId) {
  if (sameId(rowId, colId)) return;
  aId.value = rowId;
  bId.value = colId;
}

// ── 单个配对：关系 + 生效事件 + “为什么” ──────────────────────────────────
const pair = computed(() => {
  if (!scenario.value || !props.scenarioId) return null;
  if (aId.value === '' || bId.value === '' || sameId(aId.value, bId.value)) return null;
  const r = store.queryRelationAt(props.scenarioId, aId.value, bId.value, queryDate.value);
  return r && r.ok ? r : null;
});
const nameA = computed(() => polityName(scenario.value, aId.value));
const nameB = computed(() => polityName(scenario.value, bId.value));
const colorA = computed(() => polityColor(scenario.value, aId.value));
const colorB = computed(() => polityColor(scenario.value, bId.value));

/** 该年**同时涉及这两方**的全部生效事件（含记事：它不改关系，但用户要看得见） */
const pairEvents = computed(() => {
  if (!pair.value) return [];
  return activeEventsAt(events.value, queryDate.value).filter((ev) => {
    const actors = (Array.isArray(ev.actors) ? ev.actors : []).map(String);
    return actors.includes(String(aId.value)) && actors.includes(String(bId.value));
  });
});

const spanText = computed(() => {
  const p = pair.value;
  if (!p || !p.since) return '';
  return formatEventSpan({ from: p.since, to: p.until });
});

/** “为什么”：点名是哪条事件把关系写成现在的样子（没记录就直说没记录） */
const why = computed(() => {
  const p = pair.value;
  if (!p) return '';
  if (!p.known) {
    return `账本里没有针对“${nameA.value} × ${nameB.value}”、在 ${dateText.value} 生效的关系事件`
      + '（中立 ≠ 确定和平：也可能只是还没录）';
  }
  const what = `${typeLabel(p.type)}${p.title ? `“${p.title}”` : ''}`;
  const tail = p.eventId ? ` · ${p.eventId}` : '';
  return `由 ${what} 确立（${spanText.value || dateText.value}${tail}）`;
});

// ── 关系配色（字面色值，不依赖主题变量；未知关系回落到中立）──────────────────
const RELATION_STYLE = {
  [RELATIONS.NEUTRAL]: { dot: '#94a3b8', bg: 'rgba(148, 163, 184, 0.18)', fg: '#cbd5e1' },
  [RELATIONS.ALLY]: { dot: '#34d399', bg: 'rgba(52, 211, 153, 0.18)', fg: '#6ee7b7' },
  [RELATIONS.FRIENDLY]: { dot: '#60a5fa', bg: 'rgba(96, 165, 250, 0.18)', fg: '#93c5fd' },
  [RELATIONS.SUSPICIOUS]: { dot: '#fbbf24', bg: 'rgba(251, 191, 36, 0.18)', fg: '#fcd34d' },
  [RELATIONS.ENEMY]: { dot: '#f87171', bg: 'rgba(248, 113, 113, 0.22)', fg: '#fca5a5' },
  [RELATIONS.RIVAL]: { dot: '#fb923c', bg: 'rgba(251, 146, 60, 0.22)', fg: '#fdba74' },
  [RELATIONS.VASSAL]: { dot: '#a78bfa', bg: 'rgba(196, 181, 253, 0.18)', fg: '#c4b5fd' },
  [RELATIONS.SUZERAIN]: { dot: '#818cf8', bg: 'rgba(129, 140, 248, 0.22)', fg: '#a5b4fc' },
};
function styleOf(relation) {
  return RELATION_STYLE[relation] || RELATION_STYLE[RELATIONS.NEUTRAL];
}
const chipStyle = computed(() => {
  const s = styleOf(pair.value ? pair.value.relation : RELATIONS.NEUTRAL);
  return { background: s.bg, color: s.fg };
});
const dotStyle = computed(() => ({ background: styleOf(pair.value ? pair.value.relation : RELATIONS.NEUTRAL).dot }));

// ── 矩阵 ────────────────────────────────────────────────────────────────────
const matrix = computed(() => relationsAt(events.value, queryDate.value, {
  polityIds: polities.value.map((p) => p.id),
}));

function cellFor(rowId, colId) {
  const row = matrix.value.byPolity[String(rowId)];
  return (row && row[String(colId)]) || null;
}
function cellLabel(rowId, colId) {
  const cell = cellFor(rowId, colId);
  return cell ? cell.label : NEUTRAL_LABEL;
}
function cellStyle(rowId, colId) {
  const cell = cellFor(rowId, colId);
  if (!cell) return { color: '#64748b', background: 'transparent' };
  const s = styleOf(cell.relation);
  return { color: s.fg, background: s.bg };
}
function cellTitle(row, col) {
  const cell = cellFor(row.id, col.id);
  const rel = cell ? `${cell.label}（${typeLabel(cell.type)}${cell.title ? `“${cell.title}”` : ''} ${formatEventSpan({ from: cell.since, to: cell.until })}）` : NEUTRAL_LABEL;
  return `${row.name || row.id} × ${col.name || col.id}：${rel}\n点这里把这一对设为甲 / 乙`;
}
function shortName(p) {
  return String(p.abbr || p.name || p.id).slice(0, 4);
}

// ── 补录一条关系（A1，2026-11-05）───────────────────────────────────────────
// 只做“把面板里选好的东西递给 store 的唯一写口”，校验/规整/中文回执都不在这里重复。
// 类型清单从 EVENT_TYPE_LIST 取（不含“独立”：它是有方向的一次性事件，语义容易录反，
// 真要录可以在后续把“甲/乙谁从谁独立”单独做成一句白话，而不是塞进同一排下拉）。
const COMPOSE_TYPES = EVENT_TYPE_LIST
  .filter((id) => !['independence', 'opinion', 'royal_marriage', 'royal_marriage_end', 'truce', 'break_alliance', 'casus_belli',
    'war_score', 'stability', 'war_exhaustion', 'aggressive_expansion', 'prestige', 'war_reparations', 'indemnity', 'humiliation', 'recognize_defeat'].includes(id))
  .map((id) => ({ id, label: typeLabel(id) }));

const draftType = ref('alliance');
const draftFrom = ref('');      // 空 = 跟时间轴游标那一年
const draftTo = ref('');        // 空 = 至今
const draftTitle = ref('');
const draftMsg = ref('');
const draftOk = ref(true);

const fromYear = computed(() => {
  const n = Number(draftFrom.value);
  return Number.isFinite(n) && n !== 0 ? Math.trunc(n) : year.value;
});
const toYear = computed(() => {
  const n = Number(draftTo.value);
  return Number.isFinite(n) && n !== 0 ? Math.trunc(n) : null;
});
const draftHint = computed(() => {
  if (draftType.value === 'vassalage') return '臣属是有方向的：甲 = 宗主，乙 = 藩属（要反过来就把甲 / 乙对调）';
  if (draftType.value === 'custom') return '记事只记“谁和谁、什么事、起止”，不改关系';
  if (draftType.value === 'peace') return '和约是一次性事件：只按起始年份算，止年不生效';
  return '';
});

function submitDraft() {
  if (!props.scenarioId || aId.value === '' || bId.value === '') return;
  const r = store.addTimelineEvent(props.scenarioId, {
    type: draftType.value,
    actors: [aId.value, bId.value],
    from: fromYear.value,
    to: toYear.value,
    title: String(draftTitle.value || '').trim(),
  });
  if (r && r.ok) {
    draftOk.value = true;
    const span = formatEventSpan(r.event) || String(fromYear.value);
    const warn = (r.warnings || []).length ? ` · 提醒：${(r.warnings || []).join('；')}` : '';
    draftMsg.value = `已记下：${r.event.title}（${span}）${warn} · 按 Ctrl+Z 可撤回`;
    draftTitle.value = '';
  } else {
    draftOk.value = false;
    const why = (r && (r.errors || []).length)
      ? (r.errors || []).join('；')
      : ((r && r.reason) || '未知原因');
    draftMsg.value = `没有记下：${why}`;
  }
}

// ── 好感度视图（2026-12-19 用户要求：要看好感度视图）────────────────────────
// 好感 = 账本里的 `opinion` 事件（有方向、数值放 data.value，-100 ~ 100）；查询走 ledger 的
// opinionBetween / opinionsAt（唯一实现，与关系查询同一套日期窗口）。
const opinionPair = computed(() => {
  const none = { value: 0, known: false, since: null, until: null, eventId: null, title: '', type: null };
  if (!scenario.value || aId.value === '' || bId.value === '' || sameId(aId.value, bId.value)) return { a2b: none, b2a: none };
  return {
    a2b: opinionBetween(events.value, aId.value, bId.value, queryDate.value),
    b2a: opinionBetween(events.value, bId.value, aId.value, queryDate.value),
  };
});
const opinionMatrix = computed(() => opinionsAt(events.value, queryDate.value, { polityIds: polities.value.map((p) => p.id) }));
function opinionCell(rowId, colId) {
  const row = opinionMatrix.value.byPolity[String(rowId)];
  return (row && row[String(colId)]) || null;
}
function opinionCellValue(rowId, colId) {
  const c = opinionCell(rowId, colId);
  return c ? c.value : null;
}
function opinionCellStyle(rowId, colId) {
  const v = opinionCellValue(rowId, colId);
  if (v === null || v === 0) return { color: '#64748b', background: 'transparent' };
  return v > 0
    ? { color: '#86efac', background: 'rgba(22,101,52,.28)' }
    : { color: '#fca5a5', background: 'rgba(127,29,29,.30)' };
}
function opinionCellTitle(row, col) {
  const c = opinionCell(row.id, col.id);
  const val = c ? c.value : 0;
  const tail = c
    ? `（${typeLabel(c.type)}${c.title ? `“${c.title}”` : ''} ${formatEventSpan({ from: c.since, to: c.until })}）`
    : '（没有好感记录 = 0）';
  return `${row.name || row.id} 对 ${col.name || col.id} 的好感 ${val}${tail}\n点这里把这一对设为甲 / 乙`;
}
const opinionValue = ref(0);
const opinionDir = ref('a2b');
const opinionMsg = ref('');
const opinionOk = ref(true);
function submitOpinion() {
  if (!props.scenarioId || aId.value === '' || bId.value === '' || sameId(aId.value, bId.value)) return;
  const value = Number(opinionValue.value);
  if (!Number.isFinite(value) || value < OPINION_MIN || value > OPINION_MAX) {
    opinionOk.value = false;
    opinionMsg.value = `好感数值要在 ${OPINION_MIN} ~ ${OPINION_MAX} 之间`;
    return;
  }
  const drafts = [];
  const base = { type: 'opinion', from: fromYear.value, to: toYear.value, data: { value } };
  if (opinionDir.value === 'a2b' || opinionDir.value === 'both') drafts.push({ ...base, actors: [aId.value, bId.value] });
  if (opinionDir.value === 'b2a' || opinionDir.value === 'both') drafts.push({ ...base, actors: [bId.value, aId.value] });
  const r = store.addTimelineEvents(props.scenarioId, drafts);
  if (r && r.ok) {
    opinionOk.value = true;
    opinionMsg.value = `已记下 ${r.added.length} 条好感（${nameA.value} ↔ ${nameB.value} = ${value}，沿用上方起/止年份）· 按 Ctrl+Z 可撤回`;
  } else {
    opinionOk.value = false;
    opinionMsg.value = `没有记下：${((r && r.errors) || []).join('；') || '未知原因'}`;
  }
}

// ── 批量编辑外交关系（2026-12-19 用户要求）──────────────────────────────────
// 固定甲、勾选多位乙 → 每位各记一条同类型/同起止的事件；整批一次写入 = 一条撤销。
const BATCH_TYPES = EVENT_TYPE_LIST
  .filter((id) => !['independence', 'royal_marriage', 'royal_marriage_end', 'truce', 'break_alliance', 'casus_belli',
    'war_score', 'stability', 'war_exhaustion', 'aggressive_expansion', 'prestige', 'war_reparations', 'indemnity', 'humiliation', 'recognize_defeat'].includes(id))
  .map((id) => ({ id, label: typeLabel(id) }));
const batchType = ref('alliance');
const batchA = ref('');
const batchB = ref([]);
const batchValue = ref(0);
const batchFrom = ref('');
const batchTo = ref('');
const batchMsg = ref('');
const batchOk = ref(true);
const batchTargets = computed(() => polities.value.filter((p) => !sameId(p.id, batchA.value)));
const batchFromYear = computed(() => {
  const n = Number(batchFrom.value);
  return Number.isFinite(n) && n !== 0 ? Math.trunc(n) : year.value;
});
const batchToYear = computed(() => {
  const n = Number(batchTo.value);
  return Number.isFinite(n) && n !== 0 ? Math.trunc(n) : null;
});
const batchHint = computed(() => {
  if (batchType.value === 'vassalage') return '臣属有方向：甲 = 宗主，勾选的每一位都是甲的下属（藩属）';
  if (batchType.value === 'opinion') return '好感有方向：甲对勾选的每一位写入同一个数值（-100 ~ 100）';
  if (batchType.value === 'peace') return '和约是一次性事件：只按起始年生效，止年不生效';
  if (batchType.value === 'independence') return '独立有方向：甲 = 原主，勾选的每一位从甲独立出去';
  return '甲与勾选的每一位各记一条；类型与起止相同，一次性写入（一条撤销）';
});
watch([() => idsOf(polities.value).map(String).join('|'), () => batchA.value], () => {
  const ids = idsOf(polities.value);
  if (!ids.some((id) => sameId(id, batchA.value))) {
    batchA.value = aId.value !== '' && ids.some((id) => sameId(id, aId.value)) ? aId.value : (ids[0] ?? '');
  }
  batchB.value = (batchB.value || []).filter((id) => ids.some((x) => sameId(x, id)) && !sameId(id, batchA.value));
}, { immediate: true });
function batchSelectAll() { batchB.value = batchTargets.value.map((p) => p.id); }
function batchClear() { batchB.value = []; }
function submitBatch() {
  if (!props.scenarioId || batchA.value === '') return;
  const targets = (batchB.value || []).filter((id) => !sameId(id, batchA.value) && polities.value.some((p) => sameId(p.id, id)));
  if (!targets.length) {
    batchOk.value = false;
    batchMsg.value = '先勾选至少一位“另一方”势力';
    return;
  }
  const value = Number(batchValue.value);
  if (batchType.value === 'opinion' && (!Number.isFinite(value) || value < OPINION_MIN || value > OPINION_MAX)) {
    batchOk.value = false;
    batchMsg.value = `好感数值要在 ${OPINION_MIN} ~ ${OPINION_MAX} 之间`;
    return;
  }
  const drafts = targets.map((b) => ({
    type: batchType.value,
    actors: [batchA.value, b],
    from: batchFromYear.value,
    to: batchToYear.value,
    data: batchType.value === 'opinion' ? { value } : undefined,
  }));
  const r = store.addTimelineEvents(props.scenarioId, drafts);
  if (r && r.ok) {
    batchOk.value = true;
    batchMsg.value = `已批量记下 ${r.added.length} 条（${typeLabel(batchType.value)}）· 一条撤销可整批撤回`;
  } else {
    batchOk.value = false;
    batchMsg.value = `没有写入：${((r && r.errors) || []).join('；') || '未知原因'}`;
  }
}

// ── EU4 式外交动作（2026-12-19；数值/规则抄自本机离线 EU4 wiki，见 utils/diplomacyActions.js 文件头）──
// 状态全部由账本推导（diploState：观点 / 战争 / 同盟 / 联姻 / 附庸 / 宿敌 / 停战 / 宣战理由）。
// 每个动作产出 0..N 条事件草稿 → store.addTimelineEvents（一条撤销）。
const diploCtx = computed(() => ({
  events: events.value, aId: aId.value, bId: bId.value, atDate: queryDate.value,
  polities: polities.value, relationLimit: 4, nameOf: (id) => polityName(scenario.value, id),
}));
const diploNow = computed(() => diploState(events.value, aId.value, bId.value, queryDate.value));
const diploActions = computed(() => getDiploActions(diploCtx.value));
const diploActionGroups = DIPLO_ACTION_GROUPS;
const relationLimitNow = computed(() => ({
  used: diploRelationPartners(events.value, aId.value, queryDate.value, polities.value).length,
  limit: 4,
}));
const actionMsg = ref('');
const actionOk = ref(true);
const warScoreInput = ref(0);
function submitWarScore() {
  if (!props.scenarioId) return;
  const r = buildWarScoreDraft(diploCtx.value, warScoreInput.value);
  if (!r.ok) { actionOk.value = false; actionMsg.value = r.message; return; }
  const wr = store.addTimelineEvents(props.scenarioId, r.drafts);
  if (wr && wr.ok) {
    actionOk.value = true;
    actionMsg.value = `${r.message} · 已写入（一条撤销，Ctrl+Z 可撤回）`;
  } else {
    actionOk.value = false;
    actionMsg.value = `没有写入：${((wr && wr.errors) || []).join('；') || '未知原因'}`;
  }
}
function runDiploAction(act) {
  if (!props.scenarioId || !act || !act.enabled) return;
  const r = buildDiploActionDraft(act.id, diploCtx.value);
  if (!r.ok) { actionOk.value = false; actionMsg.value = r.message; return; }
  const wr = store.addTimelineEvents(props.scenarioId, r.drafts);
  if (wr && wr.ok) {
    actionOk.value = true;
    actionMsg.value = `${r.message} · 已写入（一条撤销，Ctrl+Z 可撤回）`;
  } else {
    actionOk.value = false;
    actionMsg.value = `没有写入：${((wr && wr.errors) || []).join('；') || '未知原因'}`;
  }
}
</script>

<template>
  <div
    class="w-[min(1040px,calc(100vw-3rem))] max-h-[calc(100vh-8rem)] overflow-auto rounded-xl border border-slate-600 bg-slate-900/95 p-4 text-[13px] text-slate-200 shadow-2xl"
    data-testid="diplomacy-panel"
  >
    <!-- 头部：标题 + 能力徽标 + 当前剧本 -->
    <div class="mb-3 flex items-start gap-2">
      <span class="mt-0.5 text-sky-300"><Icon name="flag" :size="16" /></span>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-sm font-semibold text-slate-100">外交 · 某年谁与谁</span>
          <span class="rounded border border-emerald-700/60 bg-emerald-900/30 px-1.5 py-0.5 text-[10px] text-emerald-300">可录入</span>
          <span v-if="scenario" class="truncate text-[11px] text-slate-400">{{ scenario.name }}</span>
        </div>
        <div class="mt-1 text-[11px] leading-relaxed text-slate-400">
          数据来自当前剧本的事件账本（谁和谁 · 什么事 · 起止）。这里可以查关系，也可以在下面补录一条 ——
          一次录入 = 一条撤销，写进项目文件。
        </div>
      </div>
      <button
        type="button"
        class="shrink-0 cursor-pointer rounded border border-slate-600 bg-slate-800 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-700"
        data-testid="diplomacy-close"
        title="关闭外交面板（不影响任何数据）"
        @click="emit('close')"
      >✕ 关闭</button>
    </div>

    <!-- 空状态 1：没有剧本 -->
    <div
      v-if="!scenario"
      class="rounded-lg border border-dashed border-slate-600 bg-slate-800/40 px-4 py-6 text-center text-[12px] leading-relaxed text-slate-400"
      data-testid="diplomacy-empty-scenario"
    >
      没有剧本 —— 先在左侧“历史剧本”里选一个时期（或用“新建 / 管理剧本…”建一个），
      外交关系表才有事件可查。
    </div>

    <template v-else>
      <!-- 甲 / 乙 + 年份 -->
      <div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <label class="flex items-center gap-1 text-slate-400">
          <span class="inline-block h-2.5 w-2.5 rounded-full" :style="{ background: colorA }"></span>甲
          <select
            v-model="aId"
            class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
            data-testid="diplomacy-a"
            :disabled="!polities.length"
            title="甲方势力（来自当前剧本的势力表）"
          >
            <option v-if="!polities.length" value="">（该剧本没有势力）</option>
            <option v-for="p in polities" :key="'a-' + p.id" :value="p.id">{{ p.name || p.id }}</option>
          </select>
        </label>

        <span class="text-slate-500">×</span>

        <label class="flex items-center gap-1 text-slate-400">
          <span class="inline-block h-2.5 w-2.5 rounded-full" :style="{ background: colorB }"></span>乙
          <select
            v-model="bId"
            class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
            data-testid="diplomacy-b"
            :disabled="polities.length < 2"
            title="乙方势力（来自当前剧本的势力表）"
          >
            <option v-if="!polities.length" value="">（该剧本没有势力）</option>
            <option v-for="p in polities" :key="'b-' + p.id" :value="p.id">{{ p.name || p.id }}</option>
          </select>
        </label>

        <span class="mx-1 h-4 w-px bg-slate-600"></span>

        <label class="flex items-center gap-1 text-slate-400" title="改年份 = 移动时间轴游标（画布年份一起变）；这里查的就是游标那一天">
          年份
          <button
            type="button"
            class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            data-testid="diplomacy-year-prev"
            title="上一年"
            @click="stepYear(-1)"
          >−</button>
          <input
            type="number"
            class="w-20 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
            data-testid="diplomacy-year"
            :value="year"
            title="年份（回车或失焦生效）"
            @change="onYearChange"
          />
          <button
            type="button"
            class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            data-testid="diplomacy-year-next"
            title="下一年"
            @click="stepYear(1)"
          >＋</button>
        </label>

        <span v-if="eraText" class="text-[11px] text-slate-500">{{ eraText }}</span>
        <span v-if="scenario && !events.length" class="text-[11px] text-amber-200">该剧本没有时间线事件</span>
      </div>

      <!-- EU4 式外交（2026-12-19 用户要求）：状态徽标 + 分组动作。数值/规则抄自本机离线 EU4 WIKI
           （build/eu4-wiki/）；状态全部由账本推导；动作经 store.addTimelineEvents 一次写入（一条撤销）。 -->
      <div v-if="polities.length >= 2" class="mb-3 rounded-lg border border-slate-700 bg-slate-800/60 p-3" data-testid="diplomacy-actions">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <span class="text-[12px] font-semibold text-slate-200">EU4 式外交</span>
          <span class="text-[11px] text-slate-400">{{ nameA }} × {{ nameB }} · {{ dateText }}</span>
          <span class="text-[10px] text-slate-500">数值取自本机离线 EU4 WIKI（粗模型；未建模项见悬停/卡片说明）</span>
        </div>
        <div class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300" data-testid="diplomacy-status">
          <span>观点：{{ nameA }} 对 {{ nameB }} <b data-testid="diplo-op-ab">{{ diploNow.opAB.known ? diploNow.opAB.value : 0 }}</b>
            · {{ nameB }} 对 {{ nameA }} <b data-testid="diplo-op-ba">{{ diploNow.opBA.known ? diploNow.opBA.value : 0 }}</b></span>
          <span v-if="diploNow.atWar" class="rounded bg-rose-900/60 px-1.5 py-0.5 text-rose-200" data-testid="diplo-flag-war">战争中</span>
          <span v-if="diploNow.allied" class="rounded bg-emerald-900/60 px-1.5 py-0.5 text-emerald-200" data-testid="diplo-flag-alliance">同盟</span>
          <span v-if="diploNow.married" class="rounded bg-fuchsia-900/60 px-1.5 py-0.5 text-fuchsia-200" data-testid="diplo-flag-marriage">王室联姻</span>
          <span v-if="diploNow.aIsSuzerainOfB" class="rounded bg-amber-900/60 px-1.5 py-0.5 text-amber-200">甲是乙的宗主</span>
          <span v-if="diploNow.aIsVassalOfB" class="rounded bg-amber-900/60 px-1.5 py-0.5 text-amber-200">甲是乙的藩属</span>
          <span v-if="diploNow.rivals" class="rounded bg-orange-900/60 px-1.5 py-0.5 text-orange-200" data-testid="diplo-flag-rival">宿敌</span>
          <span v-if="diploNow.truce" class="rounded bg-slate-700 px-1.5 py-0.5 text-slate-200" data-testid="diplo-flag-truce">停战至 {{ diploNow.truce.until ? diploNow.truce.until.y : '' }}</span>
          <span v-if="diploNow.cbAB" class="rounded bg-sky-900/60 px-1.5 py-0.5 text-sky-200" data-testid="diplo-flag-cb">甲有对乙的宣战理由（至 {{ diploNow.cbAB.until ? diploNow.cbAB.until.y : '' }}）</span>
          <span v-if="diploNow.cbBA" class="rounded bg-sky-900/60 px-1.5 py-0.5 text-sky-200">乙有对甲的宣战理由（至 {{ diploNow.cbBA.until ? diploNow.cbBA.until.y : '' }}）</span>
          <span class="text-slate-500" data-testid="diplo-relation-limit">外交关系 {{ relationLimitNow.used }} / {{ relationLimitNow.limit }}</span>
          <span class="text-slate-400" data-testid="diplo-stats">国势（{{ nameA }}）：稳定度 <b data-testid="diplo-stat-stability">{{ diploNow.statsA.stability }}</b>
            · 厌战度 <b data-testid="diplo-stat-we">{{ diploNow.statsA.warExhaustion }}</b>
            · 侵略扩张 <b data-testid="diplo-stat-ae">{{ diploNow.statsA.aggressiveExpansion }}</b>
            · 威望 <b data-testid="diplo-stat-prestige">{{ diploNow.statsA.prestige }}</b></span>
        </div>
        <div v-if="diploNow.atWar" class="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-300" data-testid="diplo-war-score">
          <span>战争分数（{{ nameA }} 对 {{ nameB }}）：<b data-testid="diplo-war-score-now">{{ diploNow.warScoreAB }}</b>%</span>
          <input
            type="number" min="-100" max="100" step="1" v-model.number="warScoreInput"
            class="w-16 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
            data-testid="diplo-war-score-input" title="-100 ~ 100（甲对乙的战争分数）"
          />
          <button
            type="button" class="cursor-pointer rounded border border-sky-700 bg-sky-900/40 px-2 py-0.5 text-[11px] text-sky-200 hover:bg-sky-900/70"
            data-testid="diplo-war-score-set" @click="submitWarScore"
          >记下战争分数</button>
          <span class="text-slate-500">乙对甲 = 相反数；和约条款（支付赔款/战争赔款/承认战败/羞辱）按它判定</span>
        </div>
        <div class="space-y-1.5" data-testid="diplo-action-list">
          <div v-for="g in diploActionGroups" :key="'dg-' + g" class="flex flex-wrap items-center gap-1.5">
            <span class="w-8 shrink-0 text-[10px] text-slate-500">{{ g }}</span>
            <button v-for="act in diploActions.filter((x) => x.group === g)" :key="'da-' + act.id" type="button"
                    class="cursor-pointer rounded border px-2 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-35"
                    :class="act.id === 'declare_war' ? 'border-rose-700 bg-rose-900/40 text-rose-200 hover:bg-rose-900/70' : 'border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700'"
                    :disabled="!act.enabled" :title="act.enabled ? act.desc : (act.reason || act.desc)"
                    :data-testid="'diplo-act-' + act.id" @click="runDiploAction(act)">{{ act.label }}</button>
          </div>
        </div>
        <div class="mt-1 text-[10px] leading-relaxed text-slate-500" data-testid="diplo-action-hint">
          {{ (diploActions.find((x) => x.enabled) || {}).desc || '当前没有可执行的动作 —— 看按钮悬停里的原因' }}
        </div>
        <div v-if="actionMsg" class="mt-1 text-[11px] leading-relaxed" :class="actionOk ? 'text-emerald-300' : 'text-rose-300'" data-testid="diplo-action-msg">{{ actionMsg }}</div>
      </div>

      <!-- 补录一条关系（A1，2026-11-05）：读与写在同一块面板里 —— 看的是事件账本，
           递进去的也是同一条账本（store.addTimelineEvent = 唯一写口，一条 undo） -->
      <div
        v-if="polities.length >= 2"
        class="mb-3 rounded-lg border border-slate-700 bg-slate-800/60 p-3"
        data-testid="diplomacy-compose"
      >
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <span class="text-[12px] font-semibold text-slate-200">补录一条关系</span>
          <span class="text-[11px] text-slate-400">{{ nameA }} × {{ nameB }}</span>
          <span class="text-[11px] text-slate-500">· 一次录入 = 一条撤销（Ctrl+Z 可撤回）</span>
        </div>
        <div class="flex flex-wrap items-end gap-x-3 gap-y-2">
          <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">
            类型
            <select
              v-model="draftType"
              class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
              data-testid="diplomacy-type"
              title="关系类型（战争 / 同盟 / 臣属…；记事不改关系）"
            >
              <option v-for="t in COMPOSE_TYPES" :key="'ct-' + t.id" :value="t.id">{{ t.label }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">
            起（年）
            <input
              v-model="draftFrom"
              type="number"
              class="w-20 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
              data-testid="diplomacy-from-year"
              :placeholder="String(year)"
              title="起始年份；留空 = 用上面时间轴那一年"
            />
          </label>
          <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">
            止（年，可留空）
            <input
              v-model="draftTo"
              type="number"
              class="w-20 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
              data-testid="diplomacy-to-year"
              placeholder="至今"
              title="终止年份；留空 = 至今"
            />
          </label>
          <label class="flex min-w-[9rem] flex-1 flex-col gap-0.5 text-[11px] text-slate-400">
            标题（可留空）
            <input
              v-model="draftTitle"
              type="text"
              class="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
              data-testid="diplomacy-title"
              placeholder="留空 = 自动取“甲 × 乙：类型”"
              title="这条事件的名字（留空会自动生成）"
            />
          </label>
          <button
            type="button"
            class="cursor-pointer rounded border border-sky-600 bg-sky-700/60 px-3 py-1 text-xs font-semibold text-sky-50 hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-40"
            data-testid="diplomacy-add"
            title="把这条事件记进当前剧本的事件账本（一条撤销）"
            @click="submitDraft"
          >记下这条</button>
        </div>
        <div v-if="draftHint" class="mt-1 text-[11px] leading-relaxed text-slate-400">{{ draftHint }}</div>
        <div
          v-if="draftMsg"
          class="mt-1 text-[11px] leading-relaxed"
          :class="draftOk ? 'text-emerald-300' : 'text-rose-300'"
          data-testid="diplomacy-add-msg"
        >{{ draftMsg }}</div>
      </div>

      <!-- 好感度视图（2026-12-19 用户要求）：有方向数值好感 + 全势力好感矩阵（查询走 ledger 的
           opinionBetween / opinionsAt；写入仍只经 store.addTimelineEvents = 一条撤销） -->
      <div class="mb-3 rounded-lg border border-slate-700 bg-slate-800/40 p-3" data-testid="diplomacy-opinion">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <span class="text-[12px] font-semibold text-slate-200">好感度视图 · {{ dateText }}</span>
          <span class="text-[11px] text-slate-400">行 = 谁看，列 = 看谁；没记 = 0（范围 {{ OPINION_MIN }} ~ {{ OPINION_MAX }}）</span>
        </div>
        <div v-if="polities.length < 2" class="text-[11px] text-slate-400" data-testid="diplomacy-opinion-hint">
          这个剧本还不到两个势力，没有可看的好感配对。
        </div>
        <template v-else>
          <div class="mb-2 flex flex-wrap items-end gap-x-3 gap-y-2" data-testid="diplomacy-opinion-form">
            <span class="text-[11px] text-slate-300">
              {{ nameA }} 对 {{ nameB }}：<b data-testid="diplomacy-opinion-a2b">{{ opinionPair.a2b.known ? opinionPair.a2b.value : 0 }}</b>
              · {{ nameB }} 对 {{ nameA }}：<b data-testid="diplomacy-opinion-b2a">{{ opinionPair.b2a.known ? opinionPair.b2a.value : 0 }}</b>
            </span>
            <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">
              好感数值
              <input v-model="opinionValue" type="number" :min="OPINION_MIN" :max="OPINION_MAX" step="5"
                     class="w-20 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
                     data-testid="diplomacy-opinion-input" title="好感数值 -200 ~ 200" />
            </label>
            <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">
              方向
              <select v-model="opinionDir" class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
                      data-testid="diplomacy-opinion-dir" title="好感是有方向的：谁对谁">
                <option value="a2b">甲 → 乙</option>
                <option value="b2a">乙 → 甲</option>
                <option value="both">双向都记</option>
              </select>
            </label>
            <button type="button" class="cursor-pointer rounded border border-sky-600 bg-sky-700/60 px-3 py-1 text-xs font-semibold text-sky-50 hover:bg-sky-700"
                    data-testid="diplomacy-opinion-add" title="写进当前事件账本（沿用上方补录区的起 / 止年份；一条撤销）"
                    @click="submitOpinion">记下好感</button>
          </div>
          <div v-if="opinionMsg" class="mb-1 text-[11px] leading-relaxed" :class="opinionOk ? 'text-emerald-300' : 'text-rose-300'" data-testid="diplomacy-opinion-msg">{{ opinionMsg }}</div>
          <div v-if="polities.length > MATRIX_MAX" class="text-[11px] leading-relaxed text-amber-200" data-testid="diplomacy-opinion-matrix-hint">
            势力共 {{ polities.length }} 个（超过 {{ MATRIX_MAX }} 个）—— 好感矩阵太宽，已收起；请用上方甲 / 乙查询单个方向。
          </div>
          <div v-else class="max-h-72 overflow-auto">
            <table class="border-collapse text-[10px]" data-testid="diplomacy-opinion-matrix">
              <thead>
                <tr>
                  <th class="px-1 py-0.5"></th>
                  <th v-for="p in polities" :key="'oh-' + p.id" class="px-1 py-0.5 text-center font-normal text-slate-400" :title="p.name || p.id">{{ shortName(p) }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in polities" :key="'or-' + row.id">
                  <th class="px-1 py-0.5 text-right font-normal text-slate-400" :title="row.name || row.id">{{ shortName(row) }}</th>
                  <td v-for="col in polities" :key="'oc-' + row.id + '-' + col.id" class="border border-slate-700/70 p-0 text-center">
                    <button v-if="!sameId(row.id, col.id)" type="button"
                            class="block w-full min-w-[3.25rem] cursor-pointer px-1 py-0.5 text-center hover:brightness-125"
                            :style="opinionCellStyle(row.id, col.id)" :title="opinionCellTitle(row, col)"
                            @click="pickPair(row.id, col.id)">{{ opinionCellValue(row.id, col.id) === null ? '0' : opinionCellValue(row.id, col.id) }}</button>
                    <span v-else class="block w-full min-w-[3.25rem] px-1 py-0.5 text-slate-600">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="mt-1 text-[10px] leading-relaxed text-slate-500">好感 = 事件账本里的“好感”事件（有方向 · 数值 · 起止）；点格子把这一对设为甲 / 乙；查询年份来自上方时间轴游标。</div>
        </template>
      </div>

      <!-- 批量编辑外交关系（2026-12-19 用户要求）：甲固定、勾选多位乙 → 每位各记一条（一条撤销） -->
      <div class="mb-3 rounded-lg border border-slate-700 bg-slate-800/40 p-3" data-testid="diplomacy-batch">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <span class="text-[12px] font-semibold text-slate-200">批量编辑外交关系</span>
          <span class="text-[11px] text-slate-400">甲固定，勾选多位“另一方” → 每位各记一条（同类型 / 同起止）· 一条撤销</span>
        </div>
        <div class="flex flex-wrap items-end gap-x-3 gap-y-2">
          <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">类型
            <select v-model="batchType" class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
                    data-testid="diplomacy-batch-type" title="批量写入的事件类型（关系或好感）">
              <option v-for="t in BATCH_TYPES" :key="'bt-' + t.id" :value="t.id">{{ t.label }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">甲（固定）
            <select v-model="batchA" class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-200"
                    data-testid="diplomacy-batch-a" title="固定的一方（有方向的类型里 = 第一方）">
              <option v-for="p in polities" :key="'ba-' + p.id" :value="p.id">{{ p.name || p.id }}</option>
            </select>
          </label>
          <label v-if="batchType === 'opinion'" class="flex flex-col gap-0.5 text-[11px] text-slate-400">好感数值
            <input v-model="batchValue" type="number" :min="OPINION_MIN" :max="OPINION_MAX" step="5"
                   class="w-20 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
                   data-testid="diplomacy-batch-value" title="-200 ~ 200" />
          </label>
          <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">起（年）
            <input v-model="batchFrom" type="number"
                   class="w-20 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
                   data-testid="diplomacy-batch-from" :placeholder="String(year)" title="留空 = 用上方时间轴那一年" />
          </label>
          <label class="flex flex-col gap-0.5 text-[11px] text-slate-400">止（年，可留空）
            <input v-model="batchTo" type="number"
                   class="w-20 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100"
                   data-testid="diplomacy-batch-to" placeholder="至今" title="留空 = 至今" />
          </label>
        </div>
        <div class="mt-2">
          <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <span>另一方（可多选）：</span>
            <button type="button" class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
                    data-testid="diplomacy-batch-all" @click="batchSelectAll">全选</button>
            <button type="button" class="cursor-pointer rounded border border-slate-600 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
                    data-testid="diplomacy-batch-clear" @click="batchClear">清空</button>
          </div>
          <div class="mt-1 flex flex-wrap gap-x-3 gap-y-1" data-testid="diplomacy-batch-b">
            <label v-for="p in batchTargets" :key="'bb-' + p.id" class="flex cursor-pointer items-center gap-1 text-[11px] text-slate-300">
              <input type="checkbox" :value="p.id" v-model="batchB" />{{ p.name || p.id }}
            </label>
            <span v-if="!batchTargets.length" class="text-[11px] text-slate-500">这个剧本还没有第二方势力</span>
          </div>
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" class="cursor-pointer rounded border border-sky-600 bg-sky-700/60 px-3 py-1 text-xs font-semibold text-sky-50 hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-40"
                  data-testid="diplomacy-batch-apply" :disabled="!batchA || !batchB.length"
                  title="把甲与勾选的每一位各记一条（一条撤销）" @click="submitBatch">批量应用（{{ batchB.length }} 条，一条撤销）</button>
          <span class="text-[11px] text-slate-400">{{ batchHint }}</span>
        </div>
        <div v-if="batchMsg" class="mt-1 text-[11px] leading-relaxed" :class="batchOk ? 'text-emerald-300' : 'text-rose-300'" data-testid="diplomacy-batch-msg">{{ batchMsg }}</div>
      </div>

      <!-- 空状态 2：没有时间线事件 -->
      <div
        v-if="!events.length"
        class="rounded-lg border border-dashed border-slate-600 bg-slate-800/40 px-4 py-5 text-[12px] leading-relaxed text-slate-400"
        data-testid="diplomacy-empty-events"
      >
        没有时间线事件 —— 这个剧本的 <code class="text-slate-300">timelineEvents</code> 还是空的。
        用上面“补录一条关系”记一条（战争 / 同盟 / 臣属 / 和约…），关系就会出现在这里。
      </div>

      <template>
        <!-- 结果 -->
        <div class="mb-3 rounded-lg border border-slate-700 bg-slate-800/60 p-3" data-testid="diplomacy-result">
          <div v-if="!pair" class="text-[12px] leading-relaxed text-slate-400">
            选择两个<b>不同</b>的势力（甲 / 乙），就能查出“这一年的它们是什么关系”。
          </div>
          <template v-else>
            <div class="flex flex-wrap items-center gap-2">
              <span class="inline-block h-3 w-3 rounded-full" :style="dotStyle"></span>
              <span class="rounded px-2 py-0.5 text-sm font-semibold" :style="chipStyle">{{ pair.label }}</span>
              <span class="text-slate-300">{{ nameA }} × {{ nameB }}</span>
              <span class="text-[11px] text-slate-500">@ {{ dateText }}</span>
              <span v-if="spanText" class="text-[11px] text-slate-400">生效窗口 {{ spanText }}</span>
            </div>

            <!-- store 的同一句话答案（describeRelation；与命令行同源） -->
            <div class="mt-2 text-[12px] leading-relaxed text-slate-300">{{ pair.text }}</div>

            <!-- 为什么 = 哪条事件把关系写成现在这样 -->
            <div class="mt-1 text-[12px] leading-relaxed" :class="pair.known ? 'text-amber-200' : 'text-slate-400'">
              <span class="font-semibold">为什么：</span>{{ why }}
            </div>

            <!-- 该年生效的双方事件 -->
            <div class="mt-2 border-t border-slate-700/70 pt-2">
              <div class="text-[11px] text-slate-400">
                该年生效的双方事件（{{ pairEvents.length }}）
                <span class="text-slate-500">· 记事类不改关系，但同样列出来</span>
              </div>
              <div v-if="!pairEvents.length" class="mt-1 text-[11px] leading-relaxed text-slate-500" data-testid="diplomacy-no-relation">
                该年两方无关系：账本里没有任何在这两方之间生效的事件（中立）。
              </div>
              <ul v-else class="mt-1 space-y-1">
                <li
                  v-for="(ev, i) in pairEvents"
                  :key="ev.id || ('ev-' + i)"
                  class="flex flex-wrap items-center gap-2 text-[11px] text-slate-300"
                >
                  <span class="rounded bg-slate-700/70 px-1.5 py-0.5 text-slate-200">{{ typeLabel(ev.type) }}</span>
                  <span class="min-w-0 truncate">{{ ev.title || ev.id || '（无标题）' }}</span>
                  <span class="text-slate-400">{{ formatEventSpan(ev) }}</span>
                </li>
              </ul>
            </div>
          </template>
        </div>

        <!-- 矩阵 -->
        <div class="rounded-lg border border-slate-700 bg-slate-800/40 p-3" data-testid="diplomacy-matrix">
          <div class="mb-2 flex flex-wrap items-center gap-2">
            <span class="text-[12px] font-semibold text-slate-200">关系矩阵 · {{ dateText }}</span>
            <span class="text-[11px] text-slate-400">行 = 甲，列 = 乙；共 {{ polities.length }} 个势力</span>
          </div>

          <div v-if="polities.length > MATRIX_MAX" class="text-[11px] leading-relaxed text-amber-200" data-testid="diplomacy-matrix-hint">
            势力共 {{ polities.length }} 个（超过 {{ MATRIX_MAX }} 个）—— 矩阵会挤成一团，已收起。
            请用上方甲 / 乙查询单个配对。
          </div>
          <div v-else-if="polities.length < 2" class="text-[11px] text-slate-400" data-testid="diplomacy-matrix-hint">
            这个剧本还不到两个势力，没有可比的配对。
          </div>

          <div v-else class="max-h-72 overflow-auto">
            <table class="border-collapse text-[10px]">
              <thead>
                <tr>
                  <th class="px-1 py-0.5"></th>
                  <th
                    v-for="p in polities"
                    :key="'mh-' + p.id"
                    class="px-1 py-0.5 text-center font-normal text-slate-400"
                    :title="p.name || p.id"
                  >{{ shortName(p) }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in polities" :key="'mr-' + row.id">
                  <th class="px-1 py-0.5 text-right font-normal text-slate-400" :title="row.name || row.id">
                    {{ shortName(row) }}
                  </th>
                  <td
                    v-for="col in polities"
                    :key="'mc-' + row.id + '-' + col.id"
                    class="border border-slate-700/70 p-0 text-center"
                  >
                    <button
                      v-if="!sameId(row.id, col.id)"
                      type="button"
                      class="block w-full min-w-[3.25rem] cursor-pointer px-1 py-0.5 text-center hover:brightness-125"
                      :style="cellStyle(row.id, col.id)"
                      :title="cellTitle(row, col)"
                      @click="pickPair(row.id, col.id)"
                    >{{ cellLabel(row.id, col.id) }}</button>
                    <span v-else class="block w-full min-w-[3.25rem] px-1 py-0.5 text-slate-600">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="mt-2 text-[10px] leading-relaxed text-slate-500">
            “{{ NEUTRAL_LABEL }}”有两层意思：账本里没有这一对的事件，或事件已到期 ——
            想知道是哪一种，点开该格子看上方结果里的“为什么”。
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
