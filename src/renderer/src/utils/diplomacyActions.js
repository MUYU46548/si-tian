// utils/diplomacyActions.js — EU4 式外交动作（粗模型 v1，2026-12-19）
//
// 用户 2026-12-19：“账本视图没多大意义。我要的就是 EU4 式那种复杂外交系统（其实也没多复杂，
// 很粗糙，而且本机就有离线版 WIKI）。” —— 本模块按本机离线 EU4 wiki（`E:\Games\EU4_WIKI_1.37\wiki`，
// 已抽到 `build/eu4-wiki/*.txt`）的数值把“看得见、点得动、有后果”的外交动作做出来；仍落在
// `scenario.timelineEvents` 同一条账本里（不新建第二套数据），面板交给 `store.addTimelineEvents`
// 一次写入（一条撤销）。
//
// 口径（wiki 原文数字，粗模型未建的项在文件末统一列出）：
//   · 观点/好感 = -200 ~ +200（wiki `外交`：关系的上限与下限为 +200 / -200）
//   · 改善关系：每次 +25，上限一般 +100、对附庸 +200（wiki：最高 +100 / 附庸 +200；原版是外交官月度累加）
//   · 赠送礼物：每次 +25（wiki：赠送礼物最多 +25）
//   · 发送侮辱：目标对己 -50，且目标获得对己 1 年宣战理由；轻蔑的侮辱 -100（wiki `侮辱`）
//   · 提议结盟：建立后双方 +50 观点（wiki `同盟`）；解除同盟：5 年停战 + 双方 -50（wiki `同盟`）
//   · 王室联姻：双方 +25；终止：目标对己 -75（wiki `王室联姻`）
//   · 停战：5 年（wiki `停战`：无条件和平 5 年；公式 5 + 0.1×战争分数）；停战期内禁止宣战
//   · 宣战：有宣战理由（casus_belli）标出来；无理由也能宣战但回执写明“无理由宣战（稳定度/侵略扩张未建模）”
//   · 提议附庸：乙对甲观点 ≥ +100（粗门槛；原版靠实力/关系综合）
//   · 宿敌上限 3（EU4 惯例；离线页是重定向页，未在抽取文本里给出数字）
//   · 外交关系限额 4（wiki `外交关系限额`）：已有协定（同盟/联姻/附庸）的不同国家数超过 4 只提示
//
// 明确未建：外交官、外交点数、威望、稳定度、金钱/收入、侵略扩张/包围网、联统/继承、贸易/通行、
// 战争分数与战争目标（和平只做“无条件和平 = 5 年停战”）。
import {
  EVENT_TYPES, RELATIONS, OPINION_MIN, OPINION_MAX,
  relationBetween, opinionBetween, activeEventsAt,
} from './scenarioEventLedger';

const YEAR = (atDate) => {
  const y = atDate && typeof atDate === 'object' ? atDate.y : atDate;
  const n = Number(y);
  return Number.isFinite(n) && n !== 0 ? Math.trunc(n) : 1;
};
const S = (x) => (x === null || x === undefined ? '' : String(x));
const clampOp = (v) => Math.max(OPINION_MIN, Math.min(OPINION_MAX, v));
const actorsOf = (ev) => (Array.isArray(ev && ev.actors) ? ev.actors.map(S) : []);

function pairMatches(ev, a, b) {
  const ac = actorsOf(ev);
  if (ac.length !== 2) return false;
  return (ac[0] === S(a) && ac[1] === S(b)) || (ac[0] === S(b) && ac[1] === S(a));
}

/** 某日仍在生效的某类型窗口事件（不分方向） */
export function activePairEvent(events, type, a, b, atDate) {
  const act = activeEventsAt(events, atDate);
  for (let i = act.length - 1; i >= 0; i--) {
    const ev = act[i];
    if (ev.type === type && pairMatches(ev, a, b)) return ev;
  }
  return null;
}

/** 某日仍在生效的有方向事件：from 对 to */
export function activeDirectedEvent(events, type, from, to, atDate) {
  const act = activeEventsAt(events, atDate);
  for (let i = act.length - 1; i >= 0; i--) {
    const ev = act[i];
    if (ev.type !== type) continue;
    const ac = actorsOf(ev);
    if (ac.length === 2 && ac[0] === S(from) && ac[1] === S(to)) return ev;
  }
  return null;
}

/** 王室联姻是否仍在（royal_marriage / royal_marriage_end 里按时间取最后一条） */
export function marriageActive(events, a, b, atDate) {
  const act = activeEventsAt(events, atDate)
    .filter((ev) => (ev.type === 'royal_marriage' || ev.type === 'royal_marriage_end') && pairMatches(ev, a, b));
  if (!act.length) return false;
  return act[act.length - 1].type === 'royal_marriage';
}

/**
 * 甲 × 乙 在某日的外交实况（全部由账本推导，不存第二份状态）。
 */
export function diploState(events, aId, bId, atDate) {
  const a = S(aId), b = S(bId);
  const none = { value: 0, known: false, since: null, until: null, eventId: null, title: '', type: null };
  const opAB = a && b && a !== b ? opinionBetween(events, a, b, atDate) : none;
  const opBA = a && b && a !== b ? opinionBetween(events, b, a, atDate) : none;
  const rAB = relationBetween(events, a, b, atDate);
  const atWar = rAB.relation === RELATIONS.ENEMY;
  const allied = rAB.relation === RELATIONS.ALLY;
  const rivals = rAB.relation === RELATIONS.RIVAL;
  const aIsVassalOfB = rAB.relation === RELATIONS.VASSAL;
  const aIsSuzerainOfB = rAB.relation === RELATIONS.SUZERAIN;
  const truceEv = activePairEvent(events, 'truce', a, b, atDate);
  const married = marriageActive(events, a, b, atDate);
  const cbAB = activeDirectedEvent(events, 'casus_belli', a, b, atDate);
  const cbBA = activeDirectedEvent(events, 'casus_belli', b, a, atDate);
  return {
    a, b, opAB, opBA, relation: rAB, atWar, allied, rivals,
    aIsVassalOfB, aIsSuzerainOfB, vassalRelated: aIsVassalOfB || aIsSuzerainOfB,
    married, truce: truceEv ? { since: truceEv.from, until: truceEv.to || null } : null,
    cbAB: cbAB ? { since: cbAB.from, until: cbAB.to || null, title: cbAB.title || '' } : null,
    cbBA: cbBA ? { since: cbBA.from, until: cbBA.to || null, title: cbBA.title || '' } : null,
  };
}

/** 某国当前在外交关系限额里占用的“不同国家”数（同盟 / 联姻 / 附庸 任一即算 1） */
export function diploRelationPartners(events, aId, atDate, polities) {
  const a = S(aId);
  const out = new Set();
  for (const p of (polities || [])) {
    const b = S(p && typeof p === 'object' ? p.id : p);
    if (!b || b === a) continue;
    const r = relationBetween(events, a, b, atDate);
    const linked = r.relation === RELATIONS.ALLY || r.relation === RELATIONS.SUZERAIN || r.relation === RELATIONS.VASSAL
      || marriageActive(events, a, b, atDate);
    if (linked) out.add(b);
  }
  return [...out];
}

/** 某国当前宿敌数 */
export function rivalPartners(events, aId, atDate, polities) {
  const a = S(aId);
  const out = [];
  for (const p of (polities || [])) {
    const b = S(p && typeof p === 'object' ? p.id : p);
    if (!b || b === a) continue;
    if (relationBetween(events, a, b, atDate).relation === RELATIONS.RIVAL) out.push(b);
  }
  return out;
}

/** 构造一条 opinion 事件草稿（覆盖式：写入新值） */
function opDraft(a, b, value, year) {
  return { type: 'opinion', actors: [S(a), S(b)], from: year, to: null, data: { value: clampOp(Math.round(value)) } };
}
function windowDraft(type, actors, fromYear, toYear, extra) {
  return Object.assign({ type, actors: actors.map(S), from: fromYear, to: toYear === null ? null : toYear }, extra || {});
}

/**
 * 生成“甲对乙”的第 i 个外交动作列表（含 enabled/reason/desc）。
 * @param {{events:Array, aId:string, bId:string, atDate:any, polities?:Array, relationLimit?:number}} ctx
 */
export function getDiploActions(ctx) {
  const events = Array.isArray(ctx.events) ? ctx.events : [];
  const { aId, bId, atDate } = ctx;
  const a = S(aId), b = S(bId);
  const year = YEAR(atDate);
  const st = diploState(events, a, b, atDate);
  const relLimit = Number.isFinite(ctx.relationLimit) ? ctx.relationLimit : 4;
  const partnersA = diploRelationPartners(events, a, atDate, ctx.polities || []);
  const overLimit = partnersA.length >= relLimit && !st.allied;
  const rivalsA = rivalPartners(events, a, atDate, ctx.polities || []);
  const out = [];
  const add = (id, group, label, enabled, reason, desc, extra) => out.push({ id, group, label, enabled: !!enabled, reason: reason || '', desc: desc || '', ...(extra || {}) });
  if (!a || !b || a === b) {
    return [{ id: 'none', group: '—', label: '先选两个不同的势力（甲 / 乙）', enabled: false, reason: '甲和乙不能是同一个或被选空', desc: '' }];
  }

  // ── 关系 ───────────────────────────────────────────────────────────────
  const cap = st.aIsSuzerainOfB ? 200 : 100;
  add('improve', '关系', '改善关系', st.opAB.value < cap,
    st.opAB.value >= cap ? `甲对乙观点已是上限 +${cap}` : '',
    `甲对乙观点 +25（上限 ${cap}；wiki：一般 +100、附庸 +200）`);
  add('gift', '关系', '赠送礼物', st.opAB.value < OPINION_MAX,
    st.opAB.value >= OPINION_MAX ? '甲对乙观点已到 +200' : '',
    '甲对乙观点 +25（最高 +200；金币未建模）');
  add('insult', '关系', '发送侮辱', true, '',
    '甲对乙观点 -50，乙获得对甲 1 年宣战理由（wiki 侮辱）');
  add('insult_scornful', '关系', '轻蔑的侮辱', true, '',
    '甲对乙观点 -100，乙获得对甲 1 年宣战理由（wiki 轻蔑的侮辱；5 威望未建模）');

  // ── 同盟 ───────────────────────────────────────────────────────────────
  add('alliance', '同盟', '提议结盟', !st.allied && !st.atWar && st.opBA.value >= 25,
    st.allied ? '已经是同盟' : st.atWar ? '战争中不能结盟' : st.opBA.value < 25 ? `需乙对甲观点 ≥ +25（现 ${st.opBA.value}）` : '',
    '结盟成功则双方观点 +50（wiki 同盟）；粗模型：乙对甲观点 ≥ +25 即接受');
  add('break_alliance', '同盟', '解除同盟', st.allied,
    st.allied ? '' : '现在不是同盟',
    '解除：5 年停战 + 双方观点 -50（wiki 同盟）');
  add('vassalize', '影响', '提议附庸', !st.vassalRelated && !st.atWar && st.opBA.value >= 100,
    st.vassalRelated ? '两国已有臣属关系' : st.atWar ? '战争中不能附庸' : st.opBA.value < 100 ? `需乙对甲观点 ≥ +100（现 ${st.opBA.value}）` : '',
    '甲 = 宗主，乙 = 藩属（与原有“臣属”事件同一类型；粗模型：观点 ≥ +100 即接受）');

  // ── 王朝 ───────────────────────────────────────────────────────────────
  add('marriage', '王朝', '王室联姻', !st.married && !st.atWar && st.opAB.value >= 0 && st.opBA.value >= 0,
    st.married ? '已有王室联姻' : st.atWar ? '战争中不能联姻' : (st.opAB.value < 0 || st.opBA.value < 0) ? '需双方观点均 ≥ 0' : '',
    '联姻期间双方观点 +25（wiki 王室联姻）；粗模型：双方观点均 ≥ 0 即接受');
  add('end_marriage', '王朝', '终止王室联姻', st.married,
    st.married ? '' : '现在没有王室联姻',
    '终止：乙对甲观点 -75（wiki 王室联姻；稳定/威望惩罚未建模）');
  add('rival', '王朝', '选定宿敌', !st.rivals && rivalsA.length < 3 && !st.allied && !st.atWar,
    st.rivals ? '已是宿敌' : rivalsA.length >= 3 ? '宿敌已满 3 个' : st.allied ? '不能把盟友选作宿敌' : st.atWar ? '战争中不能选定宿敌' : '',
    '把乙设为甲的宿敌（关系变成“竞争”；EU4 惯例最多 3 个宿敌）');

  // ── 战争 ───────────────────────────────────────────────────────────────
  add('declare_war', '战争', '宣战', !st.atWar && !st.truce,
    st.atWar ? '已经在战争中' : st.truce ? `停战中（至 ${st.truce.until && st.truce.until.y ? st.truce.until.y : '?'}）` : '',
    st.cbAB ? '有宣战理由：按已有 casus_belli 代号宣战；开战后关系变“敌对”'
      : '无理由宣战（EU4 有稳定度/侵略扩张惩罚，本模型未建模）；开战后关系变“敌对”');
  add('peace', '战争', '无条件和平', st.atWar,
    st.atWar ? '' : '现在没有战争',
    '停战 5 年（wiki 停战：无条件和平 = 5 年）；突击/索赔/割地未建模');
  return out;
}

const ACTION_TEXT = {
  improve: (c) => `改善关系：${c.a} 对 ${c.b} 观点 ${c.from} → ${c.to}（上限 ${c.cap}）`,
  gift: (c) => `赠送礼物：${c.a} 对 ${c.b} 观点 ${c.from} → ${c.to}`,
  insult: (c) => `发送侮辱：${c.a} 对 ${c.b} 观点 ${c.from} → ${c.to}；${c.b} 获得对 ${c.a} 的 1 年宣战理由`,
  insult_scornful: (c) => `轻蔑的侮辱：${c.a} 对 ${c.b} 观点 ${c.from} → ${c.to}；${c.b} 获得对 ${c.a} 的 1 年宣战理由`,
  alliance: (c) => `已结盟：${c.a} × ${c.b}（双方观点 ${c.fromA} → ${c.toA} / ${c.fromB} → ${c.toB}）`,
  break_alliance: (c) => `解除同盟：${c.a} × ${c.b}（5 年停战 + 双方观点 -50）`,
  vassalize: (c) => `附庸成立：${c.a}（宗主）→ ${c.b}（藩属）`,
  marriage: (c) => `王室联姻：${c.a} × ${c.b}（双方观点 +25）`,
  end_marriage: (c) => `终止王室联姻：${c.b} 对 ${c.a} 观点 -75`,
  rival: (c) => `选定宿敌：${c.a} → ${c.b}`,
  declare_war: (c) => `宣战：${c.a} → ${c.b}（关系变为敌对；${c.cb ? '使用宣战理由' : '无理由宣战'}${c.marriage ? '；已终止联姻' : ''}）`,
  peace: (c) => `无条件和平：${c.a} × ${c.b}，停战 5 年（至 ${c.until}）`,
};

/**
 * 把动作转成草稿（真正写入由面板调 `store.addTimelineEvents` = 一条撤销）。
 * @returns {{ok:boolean, id:string, drafts:Array, message:string, reason?:string}}
 */
export function buildDiploActionDraft(actionId, ctx) {
  const events = Array.isArray(ctx.events) ? ctx.events : [];
  const a = S(ctx.aId), b = S(ctx.bId);
  const year = YEAR(ctx.atDate);
  const na = typeof ctx.nameOf === 'function' ? (ctx.nameOf(a) || a) : a;
  const nb = typeof ctx.nameOf === 'function' ? (ctx.nameOf(b) || b) : b;
  const st = diploState(events, a, b, ctx.atDate);
  const list = getDiploActions(ctx);
  const act = list.find((x) => x.id === actionId);
  if (!act) return { ok: false, id: actionId, drafts: [], message: `未知外交动作：${actionId}` };
  if (!act.enabled) return { ok: false, id: actionId, drafts: [], message: `不能执行：${act.reason || '条件不满足'}` };
  const drafts = [];
  const text = (c) => (ACTION_TEXT[actionId] ? ACTION_TEXT[actionId](c) : actionId);
  const vA = st.opAB.value;
  const vB = st.opBA.value;
  const nextV = (cur, delta) => clampOp(cur + delta);

  switch (actionId) {
    case 'improve': {
      const cap = st.aIsSuzerainOfB ? 200 : 100;
      const to = Math.min(cap, nextV(vA, 25));
      drafts.push(opDraft(a, b, to, year));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, from: vA, to, cap }) };
    }
    case 'gift': {
      const to = nextV(vA, 25);
      drafts.push(opDraft(a, b, to, year));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, from: vA, to }) };
    }
    case 'insult':
    case 'insult_scornful': {
      const delta = actionId === 'insult' ? -50 : -100;
      const to = nextV(vA, delta);
      drafts.push(opDraft(a, b, to, year));
      drafts.push(windowDraft('casus_belli', [b, a], year, year + 1, { title: `${b} 对 ${a}：外交侮辱` }));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, from: vA, to }) };
    }
    case 'alliance': {
      drafts.push(windowDraft('alliance', [a, b], year, null));
      drafts.push(opDraft(a, b, nextV(vA, 50), year));
      drafts.push(opDraft(b, a, nextV(vB, 50), year));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, fromA: vA, toA: nextV(vA, 50), fromB: vB, toB: nextV(vB, 50) }) };
    }
    case 'break_alliance': {
      drafts.push(windowDraft('break_alliance', [a, b], year, null));
      drafts.push(windowDraft('truce', [a, b], year, year + 5));
      drafts.push(opDraft(a, b, nextV(vA, -50), year));
      drafts.push(opDraft(b, a, nextV(vB, -50), year));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb }) };
    }
    case 'vassalize': {
      drafts.push(windowDraft('vassalage', [a, b], year, null));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb }) };
    }
    case 'marriage': {
      drafts.push(windowDraft('royal_marriage', [a, b], year, null));
      drafts.push(opDraft(a, b, nextV(vA, 25), year));
      drafts.push(opDraft(b, a, nextV(vB, 25), year));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb }) };
    }
    case 'end_marriage': {
      drafts.push(windowDraft('royal_marriage_end', [a, b], year, null));
      drafts.push(opDraft(b, a, nextV(vB, -75), year));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, fromB: vB, toB: nextV(vB, -75) }) };
    }
    case 'rival': {
      drafts.push(windowDraft('rivalry', [a, b], year, null));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb }) };
    }
    case 'declare_war': {
      // 先终止联姻（同一 from 年、草稿顺序在下），再写 war —— sortEvents 稳定，war 最后生效 = 敌对
      const hadMarriage = st.married;
      if (hadMarriage) drafts.push(windowDraft('royal_marriage_end', [a, b], year, null));
      drafts.push(windowDraft('war', [a, b], year, null, { title: `${a} × ${b}：战争` }));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, cb: !!st.cbAB, marriage: hadMarriage }) };
    }
    case 'peace': {
      drafts.push(windowDraft('truce', [a, b], year, year + 5));
      drafts.push(windowDraft('peace', [a, b], year, null, { title: `${a} × ${b}：无条件和平` }));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, until: year + 5 }) };
    }
    default:
      return { ok: false, id: actionId, drafts: [], message: `未实现的外交动作：${actionId}` };
  }
}

/** 给 UI/测试用：动作分组顺序与说明（不依赖数据） */
export const DIPLO_ACTION_GROUPS = ['关系', '同盟', '影响', '王朝', '战争'];
export const DIPLO_ACTION_META = {
  improve: { label: '改善关系', group: '关系', wiki: '外交/改善关系' },
  gift: { label: '赠送礼物', group: '关系', wiki: '外交' },
  insult: { label: '发送侮辱', group: '关系', wiki: '外交' },
  insult_scornful: { label: '轻蔑的侮辱', group: '关系', wiki: '外交' },
  alliance: { label: '提议结盟', group: '同盟', wiki: '同盟' },
  break_alliance: { label: '解除同盟', group: '同盟', wiki: '同盟' },
  vassalize: { label: '提议附庸', group: '影响', wiki: '附庸' },
  marriage: { label: '王室联姻', group: '王朝', wiki: '王室联姻' },
  end_marriage: { label: '终止王室联姻', group: '王朝', wiki: '王室联姻' },
  rival: { label: '选定宿敌', group: '王朝', wiki: '宿敌' },
  declare_war: { label: '宣战', group: '战争', wiki: '宣战理由' },
  peace: { label: '无条件和平', group: '战争', wiki: '停战' },
};
/** 供测试/文档核对：动作数 */
export const DIPLO_ACTION_COUNT = Object.keys(DIPLO_ACTION_META).length || Object.keys(EVENT_TYPES).length;
