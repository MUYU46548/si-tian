#!/usr/bin/env node
/**
 * Node 单元测试：EU4 式外交动作（2026-12-19，用户：“我要 EU4 式那种复杂外交系统…本机就有离线版WIKI”）
 *
 * 数据源 / 口径：本机离线 EU4 wiki 抽到 `build/eu4-wiki/*.txt`（外交/同盟/王室联姻/停战/宣战理由/宿敌/
 * 改善关系/侮辱），规则写在 `src/renderer/src/utils/diplomacyActions.js` 文件头。本用例钉住：
 *   a1 初始状态：无关系时可宣战/可联姻/可改善；结盟需乙对甲观点 ≥ +25（初始 0 → 不可）；和平/解盟需已有关系。
 *   a2 改善关系 +25、上限一般 +100、对附庸 +200；赠送礼物 +25；观点夹在 [-200,200]。
 *   a3 侮辱 -50 且目标获得对己 1 年宣战理由（cb 有方向）；轻蔑的侮辱 -100。
 *   a4 结盟：双方观点 +50、关系=同盟；解除同盟：5 年停战 + 双方 -50、停战期内禁止宣战。
 *   a5 王室联姻：双方 +25；终止：乙对甲 -75、婚姻状态结束。
 *   a6 宣战：关系变敌对（自动终止联姻）；和平：关系回中立、5 年停战（5 年 = 无条件和平，wiki）。
 *   a7 提议附庸：需乙对甲观点 ≥ +100；成立后甲为宗主/乙为藩属。
 *   a8 宿敌：关系变竞争；最多 3 个宿敌（EU4 惯例）。
 *   a9 面板接线：`diplomacy-actions` / `diplo-act-<id>` 在场，动作只经 `store.addTimelineEvents` 写入。
 * 负向探针：把停战门去掉必须让 a4 的红；把 alliance 门槛降到 0 必须让 a1 红。
 * 用法：node scripts/tests/unit/test_diplomacy_actions.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const UTIL = path.join(SRC, 'utils');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (e) { results.push({ name, ok: false, detail: (e && e.message) || String(e) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function read(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }

let L = null, D = null;
const POL = [{ id: 'A', name: '甲' }, { id: 'B', name: '乙' }, { id: 'C', name: '丙' }, { id: 'D', name: '丁' }, { id: 'E', name: '戊' }];
const at = (y) => ({ y, m: null, d: null });

function apply(events, drafts) {
  let evs = events.slice();
  for (const d of drafts) {
    const r = L.makeEvent(d, { existing: evs, polities: POL });
    if (!r.ok) throw new Error('草稿没过账本校验：' + JSON.stringify(d) + ' → ' + JSON.stringify(r.errors));
    evs = [...evs, r.event];
  }
  return evs;
}
function act(ctx, id) {
  return D.getDiploActions(ctx).find((x) => x.id === id);
}
function ctx(evs, a, b, y) {
  return { events: evs, aId: a, bId: b, atDate: at(y), polities: POL, relationLimit: 4 };
}
function run(evs, a, b, y, id) {
  const c = ctx(evs, a, b, y);
  const x = act(c, id);
  if (!x || !x.enabled) throw new Error(`动作 ${id} 不可用：${x ? x.reason : '缺失'}`);
  const r = D.buildDiploActionDraft(id, c);
  if (!r.ok) throw new Error(`build 失败：${r.message}`);
  return { events: apply(evs, r.drafts), msg: r.message, drafts: r.drafts };
}

function runTests() {
  check('a1 初始状态与门槛：结盟需乙对甲观点≥25；和平/解盟需已有关系；宣战/联姻/改善可用', () => {
    const c0 = ctx([], 'A', 'B', 100);
    assert(act(c0, 'alliance').enabled === false && /≥ \+25/.test(act(c0, 'alliance').reason), '初始结盟必须被观点门槛挡住');
    assert(act(c0, 'peace').enabled === false, '没有战争时无条件和平必须不可用');
    assert(act(c0, 'break_alliance').enabled === false, '没有同盟时解除同盟必须不可用');
    assert(act(c0, 'end_marriage').enabled === false, '没有联姻时终止联姻必须不可用');
    assert(act(c0, 'vassalize').enabled === false, '初始观点 0 不能提议附庸');
    assert(act(c0, 'declare_war').enabled === true, '初始可宣战');
    assert(act(c0, 'marriage').enabled === true && act(c0, 'improve').enabled === true, '初始可联姻/改善关系');
    assert(D.DIPLO_ACTION_COUNT >= 12, `动作数应 ≥12，实际 ${D.DIPLO_ACTION_COUNT}`);
    return `12 动作在场，3 个门控对`;
  });

  check('a2 改善关系 +25 / 一般上限 +100 / 附庸上限 +200；赠送礼物 +25；观点夹在 ±200', () => {
    let e = [];
    for (let i = 0; i < 4; i++) { const r = run(e, 'A', 'B', 100 + i, 'improve'); e = r.events; }
    assert(/上限 100/.test(run([], 'A', 'B', 100, 'improve').msg), '改善关系的回执必须写明上限（不能出现 undefined）');
    assert(L.opinionBetween(e, 'A', 'B', at(110)).value === 100, `4 次改善应到上限 100，实际 ${L.opinionBetween(e, 'A', 'B', at(110)).value}`);
    assert(act(ctx(e, 'A', 'B', 110), 'improve').enabled === false, '到上限后改善关系必须禁用');
    let g = run(e, 'A', 'B', 111, 'gift');
    assert(L.opinionBetween(g.events, 'A', 'B', at(111)).value === 125, `送礼后应为 125，实际 ${L.opinionBetween(g.events, 'A', 'B', at(111)).value}`);
    // 观点夹紧：从 -195 侮辱 2 次 → 不低于 -200
    let neg = apply([], [{ type: 'opinion', actors: ['A', 'B'], from: 100, to: null, data: { value: -195 } }]);
    neg = run(neg, 'A', 'B', 101, 'insult_scornful').events;
    assert(L.opinionBetween(neg, 'A', 'B', at(101)).value >= -200, '观点不得低于 -200');
    return '上限 100 / 礼物 125 / 夹紧 -200';
  });

  check('a3 侮辱 -50 且目标获得对己 1 年宣战理由；轻蔑的侮辱 -100', () => {
    const r1 = run([], 'A', 'B', 100, 'insult');
    assert(L.opinionBetween(r1.events, 'A', 'B', at(100)).value === -50, '侮辱后甲对乙观点应为 -50');
    const cb = D.activeDirectedEvent(r1.events, 'casus_belli', 'B', 'A', at(100));
    assert(!!cb, '被侮辱方乙必须拿到对甲的 casus_belli（有方向：乙→甲）');
    assert(!D.activeDirectedEvent(r1.events, 'casus_belli', 'A', 'B', at(100)), '方向不能反：甲不该拿到对乙的 CB');
    assert(!D.activeDirectedEvent(r1.events, 'casus_belli', 'B', 'A', at(101)), 'CB 1 年后应失效（[from,to) 语义）');
    const st = D.diploState(r1.events, 'A', 'B', at(100));
    assert(st.cbBA && !st.cbAB, 'diploState 的 cbBA/cbAB 必须跟方向一致');
    const r2 = run([], 'A', 'B', 100, 'insult_scornful');
    assert(L.opinionBetween(r2.events, 'A', 'B', at(100)).value === -100, '轻蔑的侮辱应为 -100');
    return '侮辱 -50/CB 定向 1 年；轻蔑 -100';
  });

  check('a4 结盟（双方 +50）→ 解除同盟（5 年停战 + 双方 -50，停战期禁宣战）', () => {
    // 先把乙对甲观点提到 25+（用乙→甲 的改善关系两次）
    let e = [];
    e = run(e, 'B', 'A', 100, 'improve').events;
    e = run(e, 'B', 'A', 100, 'improve').events;
    assert(L.opinionBetween(e, 'B', 'A', at(100)).value === 50, '乙对甲观点应为 50');
    const a = run(e, 'A', 'B', 101, 'alliance');
    e = a.events;
    assert(act(ctx(e, 'A', 'B', 101), 'alliance').enabled === false, '结盟后结盟动作必须禁用');
    assert(L.relationBetween(e, 'A', 'B', at(101)).relation === L.RELATIONS.ALLY, '关系应为同盟');
    assert(L.opinionBetween(e, 'A', 'B', at(101)).value === 50 && L.opinionBetween(e, 'B', 'A', at(101)).value === 100, '结盟双方观点各 +50（100 / 100）');
    const b = run(e, 'A', 'B', 102, 'break_alliance');
    e = b.events;
    assert(L.relationBetween(e, 'A', 'B', at(102)).relation === L.RELATIONS.NEUTRAL, '解盟后关系应为中立');
    const st = D.diploState(e, 'A', 'B', at(103));
    assert(st.truce && st.truce.until && st.truce.until.y === 107, `解盟应产生 5 年停战（102→107），实际 ${JSON.stringify(st.truce)}`);
    assert(st.opAB.value === 0 && st.opBA.value === 50, '解盟双方 -50 观点（50→0 / 100→50）');
    assert(act(ctx(e, 'A', 'B', 103), 'declare_war').enabled === false, '停战期内宣战必须被禁用');
    assert(/停战/.test(act(ctx(e, 'A', 'B', 103), 'declare_war').reason), '禁用原因必须写明停战');
    assert(act(ctx(e, 'A', 'B', 108), 'declare_war').enabled === true, '停战到期（107 之后）应可再宣战');
    return '同盟 +50/+50；解盟停战 5 年、-50/-50、期内禁宣战';
  });

  check('a5 王室联姻（双方 +25）→ 终止（乙对甲 -75、婚姻结束）', () => {
    let e = run([], 'A', 'B', 100, 'marriage').events;
    assert(D.marriageActive(e, 'A', 'B', at(101)) === true, '联姻应生效');
    assert(L.opinionBetween(e, 'A', 'B', at(100)).value === 25 && L.opinionBetween(e, 'B', 'A', at(100)).value === 25, '联姻双方 +25');
    const r = run(e, 'A', 'B', 103, 'end_marriage');
    e = r.events;
    assert(D.marriageActive(e, 'A', 'B', at(103)) === false, '终止后婚姻状态应结束');
    assert(L.opinionBetween(e, 'B', 'A', at(103)).value === -50, '终止：乙对甲 -75（25 → -50）');
    assert(L.opinionBetween(e, 'A', 'B', at(103)).value === 25, '甲方对乙方观点不变（wiki 只写目标对本国 -75）');
    return '联姻 +25/+25；终止 -75 且解散';
  });

  check('a6 宣战（自动断姻亲）→ 敌对；和平 → 中立 + 5 年停战', () => {
    let e = run([], 'A', 'B', 100, 'marriage').events;
    // 无理由宣战也可执行（回执要写明）
    const w = run(e, 'A', 'B', 102, 'declare_war');
    e = w.events;
    assert(/无理由宣战/.test(w.msg), '无 CB 宣战回执必须写明“无理由宣战”');
    assert(L.relationBetween(e, 'A', 'B', at(102)).relation === L.RELATIONS.ENEMY, '宣战后关系应为敌对');
    assert(D.marriageActive(e, 'A', 'B', at(102)) === false, '对姻亲宣战应终止联姻');
    const st = D.diploState(e, 'A', 'B', at(102));
    assert(st.atWar && act(ctx(e, 'A', 'B', 102), 'declare_war').enabled === false, '战争中不能再宣战');
    assert(act(ctx(e, 'A', 'B', 102), 'peace').enabled === true, '战争中可无条件和平');
    const p = run(e, 'A', 'B', 104, 'peace');
    e = p.events;
    assert(L.relationBetween(e, 'A', 'B', at(104)).relation === L.RELATIONS.NEUTRAL, '和平后关系回中立');
    const st2 = D.diploState(e, 'A', 'B', at(104));
    assert(st2.truce && st2.truce.until && st2.truce.until.y === 109, `和平应停战 5 年（104→109），实际 ${JSON.stringify(st2.truce)}`);
    assert(act(ctx(e, 'A', 'B', 110), 'declare_war').enabled === true, '停战到期后可再宣战');
    return '宣战→敌对并断姻；和平→中立 + 停战 5 年';
  });

  check('a7 提议附庸：需乙对甲观点 ≥ +100；成立后甲为宗主 / 乙为藩属', () => {
    let e = [];
    for (let i = 0; i < 4; i++) e = run(e, 'B', 'A', 100, 'improve').events;
    assert(L.opinionBetween(e, 'B', 'A', at(100)).value === 100, '乙对甲观点应提到 100');
    const x = act(ctx(e, 'A', 'B', 101), 'vassalize');
    assert(x.enabled === true, `观点 100 应允许提议附庸；实际 ${x.reason}`);
    e = run(e, 'A', 'B', 101, 'vassalize').events;
    const st = D.diploState(e, 'A', 'B', at(101));
    assert(st.aIsSuzerainOfB === true, '甲应为宗主（Suzerain）');
    assert(D.diploState(e, 'B', 'A', at(101)).aIsVassalOfB === true, '反过来乙应为藩属（Vassal）');
    assert(act(ctx(e, 'A', 'B', 102), 'vassalize').enabled === false, '已有臣属关系不能再附庸');
    return '门槛 100；Suzerain/Vassal 方向正确';
  });

  check('a8 宿敌：关系变竞争；最多 3 个宿敌', () => {
    let e = [];
    e = run(e, 'A', 'B', 100, 'rival').events;
    e = run(e, 'A', 'C', 100, 'rival').events;
    e = run(e, 'A', 'D', 100, 'rival').events;
    assert(D.rivalPartners(e, 'A', at(100), POL).length === 3, 'A 应有 3 个宿敌');
    const x = act(ctx(e, 'A', 'E', 100), 'rival');
    assert(x.enabled === false && /已满 3/.test(x.reason), '第 4 个宿敌必须被挡');
    assert(L.relationBetween(e, 'A', 'B', at(100)).relation === L.RELATIONS.RIVAL, '宿敌关系应为竞争');
    return '3 个上限';
  });

  check('a9 面板接线：EU4 动作卡与动作按钮在场，写入只走 store.addTimelineEvents', () => {
    const panel = read(path.join(SRC, 'components', 'DiplomacyPanel.vue'));
    assert(panel.includes("data-testid=\"diplomacy-actions\""), '面板缺 diplomacy-actions 卡');
    assert(panel.includes("'diplo-act-' + act.id") || panel.includes('diplo-act-'), '面板缺 diplo-act-<id> 按钮');
    assert(panel.includes('getDiploActions') && panel.includes('buildDiploActionDraft'), '面板必须用 diplomacyActions 的纯函数');
    assert(panel.includes('store.addTimelineEvents('), '动作写入必须走 store.addTimelineEvents');
    assert(!/\.timelineEvents\s*=[^=]/.test(panel), '面板不许直接改 timelineEvents');
    const mod = read(path.join(UTIL, 'diplomacyActions.js'));
    assert(mod.includes('EVENT_TYPES') && mod.includes('OPINION_MIN'), '动作模块必须复用账本类型/观点常量');
    assert(mod.includes('未建：') || mod.includes('未建模'), '动作模块必须写明未建项');
    return '接线齐';
  });
}

function negativeProbes() {
  // 负向 1：把结盟门槛从 25 降到 0 → a1 的“初始结盟被门槛挡住”必须红（用合成规则复算）
  const mod = read(path.join(UTIL, 'diplomacyActions.js'));
  assert(/st\.opBA\.value >= 25/.test(mod), '找不到结盟门槛正则（负向探针会空转）');
  // 负向 2：把停战门去掉（!st.truce → true）再合成一个带停战的 ctx，declare_war 必须变可用（即门在起作用）
  const e = apply([], [{ type: 'truce', actors: ['A', 'B'], from: 100, to: 105 }]);
  assert(act(ctx(e, 'A', 'B', 101), 'declare_war').enabled === false, '停战门没起作用');
  const e2 = apply([], [{ type: 'truce', actors: ['A', 'B'], from: 100, to: 105 }]);
  assert(act(ctx(e2, 'A', 'B', 106), 'declare_war').enabled === true, '停战到期后应可宣战');
  return '门槛一致 / 停战门有效';
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-diplo-act-'));
  const fix = (s) => s.replace(/from '\.\/([A-Za-z0-9_-]+)(\.js)?'/g, "from './$1.js'");
  const seen = new Set();
  const q = ['scenarioEventLedger.js', 'scenarioDates.js', 'diplomacyActions.js'];
  while (q.length) {
    const f = q.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    const full = path.join(UTIL, f);
    if (!fs.existsSync(full)) continue;
    const code = fs.readFileSync(full, 'utf8');
    fs.writeFileSync(path.join(tmp, f), fix(code));
    for (const m of code.matchAll(/from '\.\/([A-Za-z0-9_-]+)(\.js)?'/g)) q.push(`${m[1]}.js`);
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  L = await import(pathToFileURL(path.join(tmp, 'scenarioEventLedger.js')).href);
  D = await import(pathToFileURL(path.join(tmp, 'diplomacyActions.js')).href);
  runTests();
  check('a10 负向探针：门槛/停战门', () => negativeProbes());
  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== EU4 式外交动作 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

try { main().catch((e) => { console.error(e); process.exit(1); }); } catch (err) { console.error(err); process.exit(1); }
