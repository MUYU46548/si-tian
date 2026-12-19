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
// ── v2（2026-12-19）：战争分数 / 和约条款 / 国势 ──────────────────────────────
//   · 战争分数：war_score 事件（有方向，data.value -100~100）；宣战时写 0 覆盖上一场旧分数
//   · 和约条款（wiki 战争·和平条款表）：支付赔款 5%、战争赔款 10%、承认战败 10%、羞辱 40%
//     （羞辱仅对宿敌：wiki 原文“仅当战败方是战胜方的宿敌时可用”）；威望：战争赔款 ±2、承认战败 ±10、羞辱 ±5
//   · 停战年数 = 5 + 0.1 × 和约花费的战争分数（wiki 战争-停战公式：白和 5 年、100% 15 年）；
//     日期只到整年 → 四舍五入（5%→6、10%→6、40%→9）
//   · 无理由宣战惩罚（wiki 宣战理由 1.35：+30 侵略扩张、-2 稳定度；wiki 战争 1.24 另记 +2 厌战度，
//     两版数字不一致，取 1.35 的 AE/稳定度并保留 1.24 的厌战度，代码注释里标明）
//   · 关系良好宣战惩罚（wiki 战争 1.24）：被宣战国对宣战方观点 >100 → 稳定度 -1、厌战度 +1；
//     >150 → 稳定度 -2、厌战度 +2
//   · 国势由账本推导：stability / war_exhaustion / aggressive_expansion / prestige 事件的 data.delta 累计
//     （稳定度 -3~+3，-3 时不能宣战；威望 -100~+100；厌战度 0~20 为 EU4 惯例）
//
// 明确未建：外交官、外交点数、金钱/收入（赔款只记账不扣钱）、包围网（AE 只累计不触发）、
// 联统/继承、贸易/通行、盟友召唤/参战、割让省份（省份无发展度，和平条款只做非割地项）、战争目标/战争热情。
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
/** EU4 国势边界（wiki：稳定度 -3 时不能宣战；威望 -100~+100；厌战度 0~20 为 EU4 惯例） */
export const STABILITY_MIN = -3;
export const STABILITY_MAX = 3;
export const PRESTIGE_MIN = -100;
export const PRESTIGE_MAX = 100;
export const WAR_EXHAUSTION_MAX = 20;
export const WAR_SCORE_MIN = -100;
export const WAR_SCORE_MAX = 100;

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

const STAT_TYPES = ['stability', 'war_exhaustion', 'aggressive_expansion', 'prestige'];

/**
 * 某国在某日的国势（2026-12-19 v2，全部由账本推导）：
 * 稳定度 / 厌战度 / 侵略扩张 / 威望 = 该势力名下对应类型事件的 `data.delta` 之和（没记 = 0）。
 * 只累计**当前日期仍生效**的事件（即 from <= atDate、to 为空）；一次性事件天然一直保留。
 */
export function nationalStats(events, polityId, atDate) {
  const id = S(polityId);
  const out = { stability: 0, warExhaustion: 0, aggressiveExpansion: 0, prestige: 0 };
  if (!id) return out;
  const act = activeEventsAt(events, atDate);
  for (let i = 0; i < act.length; i++) {
    const ev = act[i];
    if (!ev || !STAT_TYPES.includes(ev.type)) continue;
    const ac = actorsOf(ev);
    if (ac.length !== 1 || ac[0] !== id) continue;
    const d = Number(ev.data && ev.data.delta);
    if (!Number.isFinite(d)) continue;
    if (ev.type === 'stability') out.stability += d;
    else if (ev.type === 'war_exhaustion') out.warExhaustion += d;
    else if (ev.type === 'aggressive_expansion') out.aggressiveExpansion += d;
    else if (ev.type === 'prestige') out.prestige += d;
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return {
    stability: clamp(out.stability, STABILITY_MIN, STABILITY_MAX),
    warExhaustion: clamp(out.warExhaustion, 0, WAR_EXHAUSTION_MAX),
    aggressiveExpansion: Math.max(0, out.aggressiveExpansion),
    prestige: clamp(out.prestige, PRESTIGE_MIN, PRESTIGE_MAX),
  };
}

/** 战争分数（a 对 b）：账本里最近一条生效中的有方向 war_score 的 data.value；没记 = 0 */
export function warScoreBetween(events, aId, bId, atDate) {
  const a = S(aId), b = S(bId);
  if (!a || !b || a === b) return 0;
  const act = activeEventsAt(events, atDate);
  for (let i = act.length - 1; i >= 0; i--) {
    const ev = act[i];
    if (!ev || ev.type !== 'war_score') continue;
    const ac = actorsOf(ev);
    if (ac.length === 2 && ac[0] === a && ac[1] === b) {
      const v = Number(ev.data && ev.data.value);
      return Number.isFinite(v) ? Math.max(WAR_SCORE_MIN, Math.min(WAR_SCORE_MAX, v)) : 0;
    }
  }
  return 0;
}

/**
 * 停战年数：wiki 战争-停战协议「5 + 0.1 × 和平条约所值的战争分数」。
 * 本仓日期只到整年（parseDateText 的 Math.trunc）→ 四舍五入到年：
 * 白和 0% = 5 年；5% ≈ 5.5 → 6；10% = 6；40% = 9；100% = 15。
 */
export function truceYearsFor(spentWarScore) {
  const s = Math.max(0, Math.min(100, Number(spentWarScore) || 0));
  return Math.round(5 + 0.1 * s);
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
  // 2026-12-19 v2：宿敌是长期身份（rivalry 事件），战争/和约的关系标签会盖过它；
  // 和约“羞辱”要判“乙是甲的宿敌”，不能只看当前关系标签（否则宣战期间永远是 Enemy）。
  const rivals = rAB.relation === RELATIONS.RIVAL || !!activePairEvent(events, 'rivalry', a, b, atDate);
  const aIsVassalOfB = rAB.relation === RELATIONS.VASSAL;
  const aIsSuzerainOfB = rAB.relation === RELATIONS.SUZERAIN;
  const truceEv = activePairEvent(events, 'truce', a, b, atDate);
  const married = marriageActive(events, a, b, atDate);
  const cbAB = activeDirectedEvent(events, 'casus_belli', a, b, atDate);
  const cbBA = activeDirectedEvent(events, 'casus_belli', b, a, atDate);
  const wsAB = warScoreBetween(events, a, b, atDate);
  return {
    a, b, opAB, opBA, relation: rAB, atWar, allied, rivals,
    aIsVassalOfB, aIsSuzerainOfB, vassalRelated: aIsVassalOfB || aIsSuzerainOfB,
    married, truce: truceEv ? { since: truceEv.from, until: truceEv.to || null } : null,
    cbAB: cbAB ? { since: cbAB.from, until: cbAB.to || null, title: cbAB.title || '' } : null,
    cbBA: cbBA ? { since: cbBA.from, until: cbBA.to || null, title: cbBA.title || '' } : null,
    warScoreAB: wsAB,
    warScoreBA: -wsAB,
    statsA: nationalStats(events, a, atDate),
    statsB: nationalStats(events, b, atDate),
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
/** 国势增减草稿（单一国家，data.delta） */
function statDraft(type, actor, delta, year) {
  return { type, actors: [S(actor)], from: year, to: null, data: { delta: Math.round(Number(delta) * 100) / 100 } };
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
  const statsA = st.statsA;
  const noReasonWar = !st.cbAB;
  const attitudePen = st.opBA.value > 150 ? '（乙对甲观点 >150：额外 稳定度 -2、厌战度 +2）'
    : st.opBA.value > 100 ? '（乙对甲观点 >100：额外 稳定度 -1、厌战度 +1）' : '';
  add('declare_war', '战争', '宣战', !st.atWar && !st.truce && statsA.stability > STABILITY_MIN,
    st.atWar ? '已经在战争中'
      : st.truce ? `停战中（至 ${st.truce.until && st.truce.until.y ? st.truce.until.y : '?'}）`
        : statsA.stability <= STABILITY_MIN ? `稳定度 ${statsA.stability}（EU4：稳定度 -3 不能宣战）` : '',
    (st.cbAB ? '有宣战理由：按已有 casus_belli 代号宣战；开战后关系变“敌对”'
      : '无理由宣战：稳定度 -2、厌战度 +2、侵略扩张 +30（wiki 宣战理由 1.35 / 战争 1.24；外交理念减半未建模）；开战后关系变“敌对”')
      + (attitudePen ? attitudePen : ''));
  add('peace', '战争', '无条件和平', st.atWar,
    st.atWar ? '' : '现在没有战争',
    '停战 5 年（wiki 停战：5 + 0.1×战争分数，无条件和平 = 5 年）；有条件条款见下面（支付赔款/战争赔款/承认战败/羞辱）');
  const warTermReason = (need) => !st.atWar ? '现在没有战争'
    : st.warScoreAB < need ? `需战争分数 ≥ ${need}%（现 ${st.warScoreAB}%）` : '';
  add('peace_indemnity', '战争', '支付赔款', st.atWar && st.warScoreAB >= 5,
    warTermReason(5),
    '和约条款：乙向甲支付一笔赔款（wiki 战争-支付赔款：5% 战争分数）；停战 6 年（5 + 0.1×5 → 5.5 取整）');
  add('peace_reparations', '战争', '战争赔款', st.atWar && st.warScoreAB >= 10,
    warTermReason(10),
    '和约条款：乙在 10 年内每月向甲支付收入 10%（wiki 战争-战争赔款：10% 战争分数，威望 ±2）；停战 6 年');
  add('peace_recognize_defeat', '战争', '承认战败', st.atWar && st.warScoreAB >= 10,
    warTermReason(10),
    '和约条款：无条件和平 + 威望（wiki 战争-承认战败：10% 战争分数，威望 ±10）；停战 6 年');
  add('peace_humiliate', '战争', '羞辱', st.atWar && st.warScoreAB >= 40 && st.rivals,
    !st.atWar ? '现在没有战争'
      : !st.rivals ? '仅当乙是甲的宿敌（wiki 战争-羞辱）'
        : st.warScoreAB < 40 ? `需战争分数 ≥ 40%（现 ${st.warScoreAB}%）` : '',
    '和约条款：乙是甲的宿敌时才可用（wiki 战争-羞辱：40% 战争分数，威望 ±5）；停战 9 年');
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
  declare_war: (c) => `宣战：${c.a} → ${c.b}（关系变为敌对；${c.cb ? '使用宣战理由' : '无理由宣战'}${c.pen ? `；${c.pen}` : ''}${c.marriage ? '；已终止联姻' : ''}）`,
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
      const pen = { stability: 0, warExhaustion: 0, aggressiveExpansion: 0 };
      const penTxt = [];
      if (!st.cbAB) {
        // 无理由宣战（wiki 宣战理由 1.35：+30 侵略扩张、-2 稳定度；wiki 战争 1.24：另 +2 厌战度）
        pen.stability -= 2; pen.warExhaustion += 2; pen.aggressiveExpansion += 30;
        penTxt.push('稳定度 -2、厌战度 +2、侵略扩张 +30');
      }
      if (st.opBA.value > 150) {
        // 关系良好宣战（wiki 战争 1.24：目标对宣战方观点 >150 → 稳定度 -2、厌战度 +2）
        pen.stability -= 2; pen.warExhaustion += 2;
        penTxt.push('关系良好（>150）：稳定度 -2、厌战度 +2');
      } else if (st.opBA.value > 100) {
        // 关系良好宣战（wiki 战争 1.24：>100 → 稳定度 -1、厌战度 +1）
        pen.stability -= 1; pen.warExhaustion += 1;
        penTxt.push('关系良好（>100）：稳定度 -1、厌战度 +1');
      }
      if (hadMarriage) drafts.push(windowDraft('royal_marriage_end', [a, b], year, null));
      drafts.push(windowDraft('war', [a, b], year, null, { title: `${a} × ${b}：战争` }));
      // 新战争从 0% 重新计分（覆盖上一场战争的旧 war_score）
      drafts.push(windowDraft('war_score', [a, b], year, null, { title: `${a} 对 ${b}：战争分数`, data: { value: 0 } }));
      if (pen.stability) drafts.push(statDraft('stability', a, pen.stability, year));
      if (pen.warExhaustion) drafts.push(statDraft('war_exhaustion', a, pen.warExhaustion, year));
      if (pen.aggressiveExpansion) drafts.push(statDraft('aggressive_expansion', a, pen.aggressiveExpansion, year));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, cb: !!st.cbAB, marriage: hadMarriage, pen: penTxt.join('；') }) };
    }
    case 'peace': {
      drafts.push(windowDraft('truce', [a, b], year, year + 5));
      drafts.push(windowDraft('peace', [a, b], year, null, { title: `${a} × ${b}：无条件和平` }));
      return { ok: true, id: actionId, drafts, message: text({ a: na, b: nb, until: year + 5 }) };
    }
    case 'peace_indemnity':
    case 'peace_reparations':
    case 'peace_recognize_defeat':
    case 'peace_humiliate': {
      const defs = {
        peace_indemnity: { cost: 5, type: 'indemnity', prestige: 0, label: '支付赔款' },
        peace_reparations: { cost: 10, type: 'war_reparations', prestige: 2, label: '战争赔款' },
        peace_recognize_defeat: { cost: 10, type: 'recognize_defeat', prestige: 10, label: '承认战败' },
        peace_humiliate: { cost: 40, type: 'humiliation', prestige: 5, label: '羞辱' },
      };
      const d = defs[actionId];
      const years = truceYearsFor(d.cost);
      const until = year + years;
      if (d.type === 'war_reparations') {
        drafts.push(windowDraft('war_reparations', [a, b], year, year + 10, { title: `${b} → ${a}：战争赔款（10 年）` }));
      } else {
        drafts.push({ type: d.type, actors: [a, b], from: year, to: null, title: `${a} ← ${b}：${d.label}` });
      }
      if (d.prestige) {
        drafts.push(statDraft('prestige', a, d.prestige, year));
        drafts.push(statDraft('prestige', b, -d.prestige, year));
      }
      drafts.push(windowDraft('truce', [a, b], year, until));
      drafts.push(windowDraft('peace', [a, b], year, null, { title: `${a} × ${b}：${d.label}` }));
      const ptxt = d.prestige ? `；威望 ${d.prestige} / -${d.prestige}` : '';
      return {
        ok: true, id: actionId, drafts,
        message: `和约：${na} × ${nb} · ${d.label}（花费 ${d.cost}% 战争分数；停战 ${years} 年，至 ${until}${ptxt}）`,
      };
    }
    default:
      return { ok: false, id: actionId, drafts: [], message: `未实现的外交动作：${actionId}` };
  }
}

/**
 * 记下当前战争的战争分数（甲对乙，-100~100）。只产出一条有方向的 `war_score` 草稿；
 * 写入仍走 `store.addTimelineEvents`（一条撤销）。战争外不允许（返回 ok:false）。
 */
export function buildWarScoreDraft(ctx, value) {
  const events = Array.isArray(ctx.events) ? ctx.events : [];
  const a = S(ctx.aId), b = S(ctx.bId);
  const year = YEAR(ctx.atDate);
  if (!a || !b || a === b) return { ok: false, drafts: [], message: '先选两个不同的势力（甲 / 乙）' };
  const st = diploState(events, a, b, ctx.atDate);
  if (!st.atWar) return { ok: false, drafts: [], message: '现在没有战争 —— 只有战争期间才记战争分数' };
  const v = Number(value);
  if (!Number.isFinite(v)) return { ok: false, drafts: [], message: '战争分数必须是 -100 ~ 100 的数字' };
  const clamped = Math.max(WAR_SCORE_MIN, Math.min(WAR_SCORE_MAX, Math.round(v)));
  const na = typeof ctx.nameOf === 'function' ? (ctx.nameOf(a) || a) : a;
  const nb = typeof ctx.nameOf === 'function' ? (ctx.nameOf(b) || b) : b;
  return {
    ok: true,
    drafts: [{
      type: 'war_score', actors: [a, b], from: year, to: null, data: { value: clamped },
      title: `${na} 对 ${nb}：战争分数 ${clamped}%`,
    }],
    message: `战争分数：${na} 对 ${nb} = ${clamped}%（-100 ~ 100；和约条款按它判定）`,
  };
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
  peace_indemnity: { label: '支付赔款', group: '战争', wiki: '战争/和平条款' },
  peace_reparations: { label: '战争赔款', group: '战争', wiki: '战争/和平条款' },
  peace_recognize_defeat: { label: '承认战败', group: '战争', wiki: '战争/和平条款' },
  peace_humiliate: { label: '羞辱', group: '战争', wiki: '战争/和平条款' },
};
/** 供测试/文档核对：动作数 */
export const DIPLO_ACTION_COUNT = Object.keys(DIPLO_ACTION_META).length || Object.keys(EVENT_TYPES).length;
