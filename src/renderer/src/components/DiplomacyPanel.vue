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
// 读写纪律：本组件不直接改 `scenario.timelineEvents`、不自己存数组 —— 只调 store 写口；
//    落盘由 store 的防抖调度（撤销也会落盘，见 `applyTimelineEvents`）。
//    年份步进仍然只移动时间轴游标（改的是 UI 游标，不是世界观数据）。
//
// 样式（2026-12-27 按 showroom 样板房迁移）：只走 `--ui-*` / `--radius-*` / `--shadow-*`
//   token 与基座 Button；原生 select / input 保留并 token 化。关系色改为语义 token。
//   面板挂在 `.theme-*` 作用域内（挂载点见 ScenarioMap.vue 的 diplomacy-wrap），不再写死色值。
import { computed, ref, watch } from 'vue';
import { useGeodataStore } from '../store/geodata';
import Icon from './Icon.vue';
import { Button } from './ui/button';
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
const polities = computed(() => (scenario.value?.polities || []).filter((p) => p && p.id !== undefined && p.id !== null && !p.hidden && !p.rebel));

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

// ── 关系配色（语义 token；未知关系回落到中立）────────────────────────────────
const RELATION_STYLE = {
  [RELATIONS.NEUTRAL]: { dot: 'var(--ui-muted-foreground)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-muted-foreground)' },
  [RELATIONS.ALLY]: { dot: 'var(--ui-success)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-success)' },
  [RELATIONS.FRIENDLY]: { dot: 'var(--ui-info)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-info)' },
  [RELATIONS.SUSPICIOUS]: { dot: 'var(--ui-warning)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-warning)' },
  [RELATIONS.ENEMY]: { dot: 'var(--ui-destructive)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-destructive)' },
  [RELATIONS.RIVAL]: { dot: 'var(--ui-warning)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-warning)' },
  [RELATIONS.VASSAL]: { dot: 'var(--ui-primary)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-primary)' },
  [RELATIONS.SUZERAIN]: { dot: 'var(--ui-primary)', bg: 'var(--ui-row-explicit)', fg: 'var(--ui-primary)' },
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
  if (!cell) return { color: 'var(--ui-muted-foreground)' };
  const s = styleOf(cell.relation);
  return { color: s.fg };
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
  if (v === null || v === 0) return { color: 'var(--ui-muted-foreground)' };
  return v > 0
    ? { color: 'var(--ui-success)' }
    : { color: 'var(--ui-destructive)' };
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

// ── 外交动作（2026-12-19；数值/规则取自本机离线百科，见 utils/diplomacyActions.js 文件头）──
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
    class="dp-panel"
    data-testid="diplomacy-panel"
  >
    <!-- 头部：标题 + 能力徽标 + 当前剧本 -->
    <div class="dp-head">
      <span class="dp-head-icon"><Icon name="flag" :size="16" /></span>
      <div class="dp-heading">
        <div class="dp-title-row">
          <span class="dp-title">外交 · 某年谁与谁</span>
          <span class="dp-badge dp-badge-success">可录入</span>
          <span v-if="scenario" class="dp-head-scenario">{{ scenario.name }}</span>
        </div>
        <div class="dp-head-sub">
          数据来自当前剧本的事件账本（谁和谁 · 什么事 · 起止）。这里可以查关系，也可以在下面补录一条 ——
          一次录入 = 一条撤销，写进项目文件。
        </div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        class="dp-close"
        data-testid="diplomacy-close"
        title="关闭外交面板（不影响任何数据）"
        @click="emit('close')"
      >
        <Icon name="x" :size="14" />
        <span>关闭</span>
      </Button>
    </div>

    <!-- 空状态 1：没有剧本 -->
    <div
      v-if="!scenario"
      class="dp-empty"
      data-testid="diplomacy-empty-scenario"
    >
      没有剧本 —— 先在左侧“历史剧本”里选一个时期（或用“新建 / 管理剧本…”建一个），
      外交关系表才有事件可查。
    </div>

    <template v-else>
      <!-- 甲 / 乙 + 年份 -->
      <div class="dp-filters">
        <label class="dp-label">
          <span class="dp-dot" :style="{ background: colorA }"></span>甲
          <select
            v-model="aId"
            class="dp-select"
            data-testid="diplomacy-a"
            :disabled="!polities.length"
            title="甲方势力（来自当前剧本的势力表）"
          >
            <option v-if="!polities.length" value="">（该剧本没有势力）</option>
            <option v-for="p in polities" :key="'a-' + p.id" :value="p.id">{{ p.name || p.id }}</option>
          </select>
        </label>

        <span class="dp-filters-x">×</span>

        <label class="dp-label">
          <span class="dp-dot" :style="{ background: colorB }"></span>乙
          <select
            v-model="bId"
            class="dp-select"
            data-testid="diplomacy-b"
            :disabled="polities.length < 2"
            title="乙方势力（来自当前剧本的势力表）"
          >
            <option v-if="!polities.length" value="">（该剧本没有势力）</option>
            <option v-for="p in polities" :key="'b-' + p.id" :value="p.id">{{ p.name || p.id }}</option>
          </select>
        </label>

        <span class="dp-sep" aria-hidden="true"></span>

        <label class="dp-label dp-year-group" title="改年份 = 移动时间轴游标（画布年份一起变）；这里查的就是游标那一天">
          年份
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="diplomacy-year-prev"
            title="上一年"
            @click="stepYear(-1)"
          >上一年</Button>
          <input
            type="number"
            class="dp-input dp-year-input"
            data-testid="diplomacy-year"
            :value="year"
            title="年份（回车或失焦生效）"
            @change="onYearChange"
          />
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="diplomacy-year-next"
            title="下一年"
            @click="stepYear(1)"
          >下一年</Button>
        </label>

        <span v-if="eraText" class="dp-note">{{ eraText }}</span>
        <span v-if="scenario && !events.length" class="dp-note dp-note-warning">该剧本没有时间线事件</span>
      </div>

      <!-- 外交动作（2026-12-19 用户要求）：状态徽标 + 分组动作。数值/规则取自本机离线百科
           （build/eu4-wiki/）；状态全部由账本推导；动作经 store.addTimelineEvents 一次写入（一条撤销）。 -->
      <div v-if="polities.length >= 2" class="dp-section" data-testid="diplomacy-actions">
        <div class="dp-section-head">
          <span class="dp-section-title">外交动作</span>
          <span class="dp-meta">{{ nameA }} × {{ nameB }} · {{ dateText }}</span>
          <span class="dp-muted">数值取自本机离线百科（粗模型；未建模项见悬停/卡片说明）</span>
        </div>
        <div class="dp-status" data-testid="diplomacy-status">
          <span>观点：{{ nameA }} 对 {{ nameB }} <b data-testid="diplo-op-ab">{{ diploNow.opAB.known ? diploNow.opAB.value : 0 }}</b>
            · {{ nameB }} 对 {{ nameA }} <b data-testid="diplo-op-ba">{{ diploNow.opBA.known ? diploNow.opBA.value : 0 }}</b></span>
          <span v-if="diploNow.atWar" class="dp-badge dp-badge-danger" data-testid="diplo-flag-war">战争中</span>
          <span v-if="diploNow.allied" class="dp-badge dp-badge-success" data-testid="diplo-flag-alliance">同盟</span>
          <span v-if="diploNow.married" class="dp-badge dp-badge-primary" data-testid="diplo-flag-marriage">王室联姻</span>
          <span v-if="diploNow.aIsSuzerainOfB" class="dp-badge dp-badge-warning">甲是乙的宗主</span>
          <span v-if="diploNow.aIsVassalOfB" class="dp-badge dp-badge-warning">甲是乙的藩属</span>
          <span v-if="diploNow.rivals" class="dp-badge dp-badge-warning" data-testid="diplo-flag-rival">宿敌</span>
          <span v-if="diploNow.truce" class="dp-badge dp-badge-muted" data-testid="diplo-flag-truce">停战至 {{ diploNow.truce.until ? diploNow.truce.until.y : '' }}</span>
          <span v-if="diploNow.cbAB" class="dp-badge dp-badge-info" data-testid="diplo-flag-cb">甲有对乙的宣战理由（至 {{ diploNow.cbAB.until ? diploNow.cbAB.until.y : '' }}）</span>
          <span v-if="diploNow.cbBA" class="dp-badge dp-badge-info">乙有对甲的宣战理由（至 {{ diploNow.cbBA.until ? diploNow.cbBA.until.y : '' }}）</span>
          <span class="dp-status-meta" data-testid="diplo-relation-limit">外交关系 {{ relationLimitNow.used }} / {{ relationLimitNow.limit }}</span>
          <span class="dp-status-meta" data-testid="diplo-stats">国势（{{ nameA }}）：稳定度 <b data-testid="diplo-stat-stability">{{ diploNow.statsA.stability }}</b>
            · 厌战度 <b data-testid="diplo-stat-we">{{ diploNow.statsA.warExhaustion }}</b>
            · 侵略扩张 <b data-testid="diplo-stat-ae">{{ diploNow.statsA.aggressiveExpansion }}</b>
            · 威望 <b data-testid="diplo-stat-prestige">{{ diploNow.statsA.prestige }}</b></span>
        </div>
        <div v-if="diploNow.atWar" class="dp-war-score" data-testid="diplo-war-score">
          <span>战争分数（{{ nameA }} 对 {{ nameB }}）：<b data-testid="diplo-war-score-now">{{ diploNow.warScoreAB }}</b>%</span>
          <input
            type="number" min="-100" max="100" step="1" v-model.number="warScoreInput"
            class="dp-input dp-score-input"
            data-testid="diplo-war-score-input" title="-100 ~ 100（甲对乙的战争分数）"
          />
          <Button
            type="button" variant="secondary" size="xs"
            data-testid="diplo-war-score-set" @click="submitWarScore"
          >记下战争分数</Button>
          <span class="dp-hint">乙对甲 = 相反数；和约条款（支付赔款/战争赔款/承认战败/羞辱）按它判定</span>
        </div>
        <div class="dp-action-list" data-testid="diplo-action-list">
          <div v-for="g in diploActionGroups" :key="'dg-' + g" class="dp-action-group">
            <span class="dp-action-group-label">{{ g }}</span>
            <Button v-for="act in diploActions.filter((x) => x.group === g)" :key="'da-' + act.id" type="button"
                    :variant="act.id === 'declare_war' ? 'destructive' : 'outline'" size="xs" class="dp-action"
                    :disabled="!act.enabled" :title="act.enabled ? act.desc : (act.reason || act.desc)"
                    :data-testid="'diplo-act-' + act.id" @click="runDiploAction(act)">{{ act.label }}</Button>
          </div>
        </div>
        <div class="dp-hint" data-testid="diplo-action-hint">
          {{ (diploActions.find((x) => x.enabled) || {}).desc || '当前没有可执行的动作 —— 看按钮悬停里的原因' }}
        </div>
        <div v-if="actionMsg" class="dp-msg" :class="actionOk ? 'dp-msg-success' : 'dp-msg-danger'" data-testid="diplo-action-msg">{{ actionMsg }}</div>
      </div>

      <!-- 补录一条关系（A1，2026-11-05）：读与写在同一块面板里 —— 看的是事件账本，
           递进去的也是同一条账本（store.addTimelineEvent = 唯一写口，一条 undo） -->
      <div
        v-if="polities.length >= 2"
        class="dp-section"
        data-testid="diplomacy-compose"
      >
        <div class="dp-section-head">
          <span class="dp-section-title">补录一条关系</span>
          <span class="dp-meta">{{ nameA }} × {{ nameB }}</span>
          <span class="dp-muted">· 一次录入 = 一条撤销（Ctrl+Z 可撤回）</span>
        </div>
        <div class="dp-form-row">
          <label class="dp-field">
            类型
            <select
              v-model="draftType"
              class="dp-select"
              data-testid="diplomacy-type"
              title="关系类型（战争 / 同盟 / 臣属…；记事不改关系）"
            >
              <option v-for="t in COMPOSE_TYPES" :key="'ct-' + t.id" :value="t.id">{{ t.label }}</option>
            </select>
          </label>
          <label class="dp-field">
            起（年）
            <input
              v-model="draftFrom"
              type="number"
              class="dp-input dp-year-input"
              data-testid="diplomacy-from-year"
              :placeholder="String(year)"
              title="起始年份；留空 = 用上面时间轴那一年"
            />
          </label>
          <label class="dp-field">
            止（年，可留空）
            <input
              v-model="draftTo"
              type="number"
              class="dp-input dp-year-input"
              data-testid="diplomacy-to-year"
              placeholder="至今"
              title="终止年份；留空 = 至今"
            />
          </label>
          <label class="dp-field dp-field-grow">
            标题（可留空）
            <input
              v-model="draftTitle"
              type="text"
              class="dp-input dp-input-wide"
              data-testid="diplomacy-title"
              placeholder="留空 = 自动取“甲 × 乙：类型”"
              title="这条事件的名字（留空会自动生成）"
            />
          </label>
          <Button
            type="button"
            variant="default"
            size="sm"
            data-testid="diplomacy-add"
            title="把这条事件记进当前剧本的事件账本（一条撤销）"
            @click="submitDraft"
          >记下这条</Button>
        </div>
        <div v-if="draftHint" class="dp-hint">{{ draftHint }}</div>
        <div
          v-if="draftMsg"
          class="dp-msg"
          :class="draftOk ? 'dp-msg-success' : 'dp-msg-danger'"
          data-testid="diplomacy-add-msg"
        >{{ draftMsg }}</div>
      </div>

      <!-- 好感度视图（2026-12-19 用户要求）：有方向数值好感 + 全势力好感矩阵（查询走 ledger 的
           opinionBetween / opinionsAt；写入仍只经 store.addTimelineEvents = 一条撤销） -->
      <div class="dp-section" data-testid="diplomacy-opinion">
        <div class="dp-section-head">
          <span class="dp-section-title">好感度视图 · {{ dateText }}</span>
          <span class="dp-meta">行 = 谁看，列 = 看谁；没记 = 0（范围 {{ OPINION_MIN }} ~ {{ OPINION_MAX }}）</span>
        </div>
        <div v-if="polities.length < 2" class="dp-hint" data-testid="diplomacy-opinion-hint">
          这个剧本还不到两个势力，没有可看的好感配对。
        </div>
        <template v-else>
          <div class="dp-form-row" data-testid="diplomacy-opinion-form">
            <span class="dp-opinion-pair">
              {{ nameA }} 对 {{ nameB }}：<b data-testid="diplomacy-opinion-a2b">{{ opinionPair.a2b.known ? opinionPair.a2b.value : 0 }}</b>
              · {{ nameB }} 对 {{ nameA }}：<b data-testid="diplomacy-opinion-b2a">{{ opinionPair.b2a.known ? opinionPair.b2a.value : 0 }}</b>
            </span>
            <label class="dp-field">
              好感数值
              <input v-model="opinionValue" type="number" :min="OPINION_MIN" :max="OPINION_MAX" step="5"
                     class="dp-input dp-year-input"
                     data-testid="diplomacy-opinion-input" title="好感数值 -200 ~ 200" />
            </label>
            <label class="dp-field">
              方向
              <select v-model="opinionDir" class="dp-select"
                      data-testid="diplomacy-opinion-dir" title="好感是有方向的：谁对谁">
                <option value="a2b">甲 → 乙</option>
                <option value="b2a">乙 → 甲</option>
                <option value="both">双向都记</option>
              </select>
            </label>
            <Button type="button" variant="default" size="sm"
                    data-testid="diplomacy-opinion-add" title="写进当前事件账本（沿用上方补录区的起 / 止年份；一条撤销）"
                    @click="submitOpinion">记下好感</Button>
          </div>
          <div v-if="opinionMsg" class="dp-msg" :class="opinionOk ? 'dp-msg-success' : 'dp-msg-danger'" data-testid="diplomacy-opinion-msg">{{ opinionMsg }}</div>
          <div v-if="polities.length > MATRIX_MAX" class="dp-hint dp-hint-warning" data-testid="diplomacy-opinion-matrix-hint">
            势力共 {{ polities.length }} 个（超过 {{ MATRIX_MAX }} 个）—— 好感矩阵太宽，已收起；请用上方甲 / 乙查询单个方向。
          </div>
          <div v-else class="dp-table-wrap dp-table-scroll">
            <table class="dp-table dp-matrix" data-testid="diplomacy-opinion-matrix">
              <thead>
                <tr>
                  <th class="dp-matrix-corner"></th>
                  <th v-for="p in polities" :key="'oh-' + p.id" class="dp-matrix-col" :title="p.name || p.id">{{ shortName(p) }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in polities" :key="'or-' + row.id">
                  <th class="dp-matrix-row" :title="row.name || row.id">{{ shortName(row) }}</th>
                  <td v-for="col in polities" :key="'oc-' + row.id + '-' + col.id" class="dp-cell">
                    <Button v-if="!sameId(row.id, col.id)" type="button" variant="ghost" size="xs" class="dp-cell-btn"
                            :style="opinionCellStyle(row.id, col.id)" :title="opinionCellTitle(row, col)"
                            @click="pickPair(row.id, col.id)">{{ opinionCellValue(row.id, col.id) === null ? '0' : opinionCellValue(row.id, col.id) }}</Button>
                    <span v-else class="dp-cell-self">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="dp-hint">好感 = 事件账本里的“好感”事件（有方向 · 数值 · 起止）；点格子把这一对设为甲 / 乙；查询年份来自上方时间轴游标。</div>
        </template>
      </div>

      <!-- 批量编辑外交关系（2026-12-19 用户要求）：甲固定、勾选多位乙 → 每位各记一条（一条撤销） -->
      <div class="dp-section" data-testid="diplomacy-batch">
        <div class="dp-section-head">
          <span class="dp-section-title">批量编辑外交关系</span>
          <span class="dp-meta">甲固定，勾选多位“另一方” → 每位各记一条（同类型 / 同起止）· 一条撤销</span>
        </div>
        <div class="dp-form-row">
          <label class="dp-field">类型
            <select v-model="batchType" class="dp-select"
                    data-testid="diplomacy-batch-type" title="批量写入的事件类型（关系或好感）">
              <option v-for="t in BATCH_TYPES" :key="'bt-' + t.id" :value="t.id">{{ t.label }}</option>
            </select>
          </label>
          <label class="dp-field">甲（固定）
            <select v-model="batchA" class="dp-select"
                    data-testid="diplomacy-batch-a" title="固定的一方（有方向的类型里 = 第一方）">
              <option v-for="p in polities" :key="'ba-' + p.id" :value="p.id">{{ p.name || p.id }}</option>
            </select>
          </label>
          <label v-if="batchType === 'opinion'" class="dp-field">好感数值
            <input v-model="batchValue" type="number" :min="OPINION_MIN" :max="OPINION_MAX" step="5"
                   class="dp-input dp-year-input"
                   data-testid="diplomacy-batch-value" title="-200 ~ 200" />
          </label>
          <label class="dp-field">起（年）
            <input v-model="batchFrom" type="number"
                   class="dp-input dp-year-input"
                   data-testid="diplomacy-batch-from" :placeholder="String(year)" title="留空 = 用上方时间轴那一年" />
          </label>
          <label class="dp-field">止（年，可留空）
            <input v-model="batchTo" type="number"
                   class="dp-input dp-year-input"
                   data-testid="diplomacy-batch-to" placeholder="至今" title="留空 = 至今" />
          </label>
        </div>
        <div class="dp-batch-pick">
          <div class="dp-batch-tools">
            <span>另一方（可多选）：</span>
            <Button type="button" variant="outline" size="xs"
                    data-testid="diplomacy-batch-all" @click="batchSelectAll">全选</Button>
            <Button type="button" variant="outline" size="xs"
                    data-testid="diplomacy-batch-clear" @click="batchClear">清空</Button>
          </div>
          <div class="dp-batch-targets" data-testid="diplomacy-batch-b">
            <label v-for="p in batchTargets" :key="'bb-' + p.id" class="dp-check">
              <input type="checkbox" class="dp-checkbox" :value="p.id" v-model="batchB" />{{ p.name || p.id }}
            </label>
            <span v-if="!batchTargets.length" class="dp-muted">这个剧本还没有第二方势力</span>
          </div>
        </div>
        <div class="dp-batch-apply-row">
          <Button type="button" variant="default" size="sm"
                  data-testid="diplomacy-batch-apply" :disabled="!batchA || !batchB.length"
                  title="把甲与勾选的每一位各记一条（一条撤销）" @click="submitBatch">批量应用（{{ batchB.length }} 条，一条撤销）</Button>
          <span class="dp-meta">{{ batchHint }}</span>
        </div>
        <div v-if="batchMsg" class="dp-msg" :class="batchOk ? 'dp-msg-success' : 'dp-msg-danger'" data-testid="diplomacy-batch-msg">{{ batchMsg }}</div>
      </div>

      <!-- 空状态 2：没有时间线事件 -->
      <div
        v-if="!events.length"
        class="dp-empty"
        data-testid="diplomacy-empty-events"
      >
        没有时间线事件 —— 这个剧本的 <code class="dp-code">timelineEvents</code> 还是空的。
        用上面“补录一条关系”记一条（战争 / 同盟 / 臣属 / 和约…），关系就会出现在这里。
      </div>

      <template>
        <!-- 结果 -->
        <div class="dp-section" data-testid="diplomacy-result">
          <div v-if="!pair" class="dp-result-empty">
            选择两个<b>不同</b>的势力（甲 / 乙），就能查出“这一年的它们是什么关系”。
          </div>
          <template v-else>
            <div class="dp-result-row">
              <span class="dp-result-dot" :style="dotStyle"></span>
              <span class="dp-chip" :style="chipStyle">{{ pair.label }}</span>
              <span class="dp-result-pair">{{ nameA }} × {{ nameB }}</span>
              <span class="dp-meta">@ {{ dateText }}</span>
              <span v-if="spanText" class="dp-meta">生效窗口 {{ spanText }}</span>
            </div>

            <!-- store 的同一句话答案（describeRelation；与命令行同源） -->
            <div class="dp-result-text">{{ pair.text }}</div>

            <!-- 为什么 = 哪条事件把关系写成现在这样 -->
            <div class="dp-why" :class="pair.known ? 'dp-why-known' : 'dp-why-unknown'">
              <span class="font-semibold">为什么：</span>{{ why }}
            </div>

            <!-- 该年生效的双方事件 -->
            <div class="dp-events">
              <div class="dp-events-head">
                该年生效的双方事件（{{ pairEvents.length }}）
                <span class="dp-muted">· 记事类不改关系，但同样列出来</span>
              </div>
              <div v-if="!pairEvents.length" class="dp-hint" data-testid="diplomacy-no-relation">
                该年两方无关系：账本里没有任何在这两方之间生效的事件（中立）。
              </div>
              <ul v-else class="dp-event-list">
                <li
                  v-for="(ev, i) in pairEvents"
                  :key="ev.id || ('ev-' + i)"
                  class="dp-event-item"
                >
                  <span class="dp-tag">{{ typeLabel(ev.type) }}</span>
                  <span class="dp-event-title">{{ ev.title || ev.id || '（无标题）' }}</span>
                  <span class="dp-meta">{{ formatEventSpan(ev) }}</span>
                </li>
              </ul>
            </div>
          </template>
        </div>

        <!-- 矩阵 -->
        <div class="dp-section" data-testid="diplomacy-matrix">
          <div class="dp-section-head">
            <span class="dp-section-title">关系矩阵 · {{ dateText }}</span>
            <span class="dp-meta">行 = 甲，列 = 乙；共 {{ polities.length }} 个势力</span>
          </div>

          <div v-if="polities.length > MATRIX_MAX" class="dp-hint dp-hint-warning" data-testid="diplomacy-matrix-hint">
            势力共 {{ polities.length }} 个（超过 {{ MATRIX_MAX }} 个）—— 矩阵会挤成一团，已收起。
            请用上方甲 / 乙查询单个配对。
          </div>
          <div v-else-if="polities.length < 2" class="dp-hint" data-testid="diplomacy-matrix-hint">
            这个剧本还不到两个势力，没有可比的配对。
          </div>

          <div v-else class="dp-table-wrap dp-table-scroll">
            <table class="dp-table dp-matrix">
              <thead>
                <tr>
                  <th class="dp-matrix-corner"></th>
                  <th
                    v-for="p in polities"
                    :key="'mh-' + p.id"
                    class="dp-matrix-col"
                    :title="p.name || p.id"
                  >{{ shortName(p) }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in polities" :key="'mr-' + row.id">
                  <th class="dp-matrix-row" :title="row.name || row.id">
                    {{ shortName(row) }}
                  </th>
                  <td
                    v-for="col in polities"
                    :key="'mc-' + row.id + '-' + col.id"
                    class="dp-cell"
                  >
                    <Button
                      v-if="!sameId(row.id, col.id)"
                      type="button"
                      variant="ghost"
                      size="xs"
                      class="dp-cell-btn"
                      :style="cellStyle(row.id, col.id)"
                      :title="cellTitle(row, col)"
                      @click="pickPair(row.id, col.id)"
                    >{{ cellLabel(row.id, col.id) }}</Button>
                    <span v-else class="dp-cell-self">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="dp-hint">
            “{{ NEUTRAL_LABEL }}”有两层意思：账本里没有这一对的事件，或事件已到期 ——
            想知道是哪一种，点开该格子看上方结果里的“为什么”。
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.dp-panel {
  box-sizing: border-box;
  width: min(1040px, calc(100vw - 48px));
  max-height: calc(100vh - 128px);
  overflow: auto;
  padding: 16px;
  color: var(--ui-card-foreground);
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
}

.dp-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.dp-head::before {
  content: "";
  flex: none;
  width: 2px;
  height: 36px;
  border-radius: 1px;
  background: var(--ui-primary);
}

.dp-head-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  color: var(--ui-primary);
}

.dp-heading {
  flex: 1 1 auto;
  min-width: 0;
}

.dp-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.dp-title {
  font-family: var(--ui-font-serif);
  font-size: 20px;
  line-height: 1.25;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
}

.dp-head-scenario {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.dp-head-sub {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-muted-foreground);
}

.dp-close {
  flex: none;
  color: var(--ui-muted-foreground);
}

.dp-badge {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 0 8px;
  border: 1px solid currentColor;
  border-radius: 999px;
  background: var(--ui-muted);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
}

.dp-badge-success {
  color: var(--ui-success);
}

.dp-badge-danger {
  color: var(--ui-destructive);
}

.dp-badge-primary {
  color: var(--ui-primary);
}

.dp-badge-warning {
  color: var(--ui-warning);
}

.dp-badge-info {
  color: var(--ui-info);
}

.dp-badge-muted {
  color: var(--ui-muted-foreground);
}

.dp-empty {
  margin-bottom: 12px;
  padding: 24px 16px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-muted);
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.7;
  text-align: center;
}

.dp-code {
  padding: 0 4px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-sm);
  background: var(--ui-muted);
  color: var(--ui-foreground);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
}

.dp-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-bottom: 12px;
}

.dp-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
}

.dp-filters-x {
  color: var(--ui-muted-foreground);
}

.dp-sep {
  width: 1px;
  height: 16px;
  background: var(--ui-border);
}

.dp-dot {
  display: inline-block;
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--ui-border);
  vertical-align: middle;
}

.dp-select,
.dp-input {
  box-sizing: border-box;
  height: 28px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
}

.dp-select {
  max-width: 240px;
  padding: 0 24px 0 8px;
  cursor: pointer;
}

.dp-input {
  padding: 0 8px;
}

.dp-select:focus-visible,
.dp-input:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.dp-select:disabled,
.dp-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dp-input::placeholder {
  color: var(--ui-muted-foreground);
}

.dp-year-input {
  width: 80px;
}

.dp-score-input {
  width: 64px;
}

.dp-input-wide {
  width: 100%;
}

.dp-form-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 12px;
}

.dp-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.dp-field-grow {
  flex: 1 1 160px;
  min-width: 144px;
}

.dp-opinion-pair {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-height: 28px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ui-foreground);
}

.dp-opinion-pair b,
.dp-status b,
.dp-war-score b {
  color: var(--ui-foreground);
  font-variant-numeric: tabular-nums;
}

.dp-section {
  margin-bottom: 12px;
  padding: 12px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-muted);
}

.dp-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-bottom: 8px;
}

.dp-section-title {
  font-size: 15px;
  line-height: 1.4;
  font-weight: 600;
  color: var(--ui-foreground);
}

.dp-meta,
.dp-muted,
.dp-hint,
.dp-note {
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-muted-foreground);
}

.dp-hint {
  margin-top: 4px;
}

.dp-hint-warning,
.dp-note-warning {
  color: var(--ui-warning);
}

.dp-msg {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
}

.dp-msg-success {
  color: var(--ui-success);
}

.dp-msg-danger {
  color: var(--ui-destructive);
}

.dp-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-bottom: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-foreground);
}

.dp-status-meta {
  color: var(--ui-muted-foreground);
}

.dp-war-score {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-foreground);
}

.dp-war-score .dp-hint {
  margin-top: 0;
}

.dp-action-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dp-action-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.dp-action-group-label {
  flex: none;
  width: 32px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}

.dp-batch-pick {
  margin-top: 8px;
}

.dp-batch-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}

.dp-batch-targets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 4px;
}

.dp-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ui-foreground);
  cursor: pointer;
}

.dp-checkbox {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--ui-primary);
  cursor: pointer;
}

.dp-checkbox:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.dp-batch-apply-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.dp-table-wrap {
  margin-top: 8px;
  overflow: auto;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-background);
}

.dp-table-scroll {
  max-height: 288px;
}

.dp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.dp-table th,
.dp-table td {
  border: 1px solid var(--ui-border-soft);
}

.dp-matrix th,
.dp-matrix td {
  padding: 0;
  text-align: center;
}

.dp-matrix th {
  height: 28px;
  padding: 0 8px;
  background: var(--ui-muted);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
}

.dp-matrix th.dp-matrix-row {
  text-align: right;
}

.dp-matrix-corner {
  width: 48px;
}

.dp-cell {
  padding: 0;
  text-align: center;
}

.dp-cell-btn {
  display: flex;
  justify-content: center;
  gap: 0;
  width: 100%;
  min-width: 52px;
  height: 28px;
  padding: 0 4px;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.dp-cell-btn:hover {
  background: transparent;
}

.dp-cell-btn:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: -2px;
}

.dp-table tbody tr:hover td {
  background: var(--ui-row-hover);
}

.dp-cell-self {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 52px;
  height: 28px;
  padding: 0 4px;
  color: var(--ui-muted-foreground);
}

.dp-result-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.dp-result-dot {
  display: inline-block;
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--ui-border);
}

.dp-chip {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid currentColor;
  border-radius: 999px;
  font-size: 13px;
  line-height: 1.2;
  font-weight: 600;
}

.dp-result-pair {
  font-size: 13px;
  line-height: 1.5;
  color: var(--ui-foreground);
}

.dp-result-empty {
  font-size: 13px;
  line-height: 1.7;
  color: var(--ui-muted-foreground);
}

.dp-result-text {
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ui-foreground);
}

.dp-why {
  margin-top: 4px;
  font-size: 13px;
  line-height: 1.7;
}

.dp-why-known {
  color: var(--ui-warning);
}

.dp-why-unknown {
  color: var(--ui-muted-foreground);
}

.dp-events {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border-soft);
}

.dp-events-head {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}

.dp-event-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}

.dp-event-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-foreground);
}

.dp-tag {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 0 8px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-sm);
  background: var(--ui-muted);
  color: var(--ui-foreground);
  font-size: 12px;
  line-height: 1.4;
}

.dp-event-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dp-panel::-webkit-scrollbar,
.dp-table-wrap::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.dp-panel::-webkit-scrollbar-track,
.dp-table-wrap::-webkit-scrollbar-track {
  background: transparent;
}

.dp-panel::-webkit-scrollbar-thumb,
.dp-table-wrap::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--ui-border);
}

.dp-panel::-webkit-scrollbar-thumb {
  border: 3px solid var(--ui-card);
}

.dp-table-wrap::-webkit-scrollbar-thumb {
  border: 3px solid var(--ui-background);
}
</style>
