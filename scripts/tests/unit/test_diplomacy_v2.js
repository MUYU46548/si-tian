#!/usr/bin/env node
/**
 * Node 单元测试：EU4 式外交 v2（2026-12-19）—— 战争分数 / 和约条款 / 宣战惩罚 / 国势
 *
 * 口径（本机离线 EU4 wiki，抽到 build/eu4-wiki/；规则见 utils/diplomacyActions.js 文件头）：
 *   b1 无理由宣战：A 稳定度 -2、厌战度 +2、侵略扩张 +30；有宣战理由则没有这三项
 *   b2 关系良好宣战（wiki 战争 1.24）：被宣战国对宣战方观点 >100 → 稳定度 -1、厌战度 +1；>150 → -2/+2
 *   b3 稳定度 -3 不能宣战（wiki 稳定度）；国势由账本事件累计/夹紧
 *   b4 战争分数：war_score 事件（有方向 -100~100）；宣战时写 0 覆盖旧分；反方向为相反数；非法输入拒绝
 *   b5 和约条款（wiki 战争-和平条款）：支付赔款 5% / 战争赔款 10%（威望 ±2、10 年）/ 承认战败 10%（威望 ±10）/
 *      羞辱 40%（仅宿敌、威望 ±5）；停战年数 = round(5 + 0.1×花费)；条款都有“需战争分数”的门
 *   b6 面板接线：战争分数输入框 + 记下按钮 + 国势徽标；写入只走 store.addTimelineEvents；新内部类型不进补录下拉
 *   b7 负向探针：truceYearsFor 公式、战争分数越界被账本校验拒
 *
 * 用法：node scripts/tests/unit/test_diplomacy_v2.js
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
  catch (e) { results.push({ name, ok: false, detail: (e && e.stack) || String(e) }); }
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
function ctx(evs, a, b, y) {
  return { events: evs, aId: a, bId: b, atDate: at(y), polities: POL, relationLimit: 4, nameOf: (id) => (POL.find((p) => p.id === id) || {}).name || id };
}
function act(c, id) { return D.getDiploActions(c).find((x) => x.id === id); }
function run(c, id) {
  const x = act(c, id);
  if (!x || !x.enabled) throw new Error(`动作 ${id} 不可用：${x ? x.reason : '缺失'}`);
  const r = D.buildDiploActionDraft(id, c);
  if (!r.ok) throw new Error(`build 失败：${r.message}`);
  return { events: apply(c.events, r.drafts), msg: r.message, drafts: r.drafts };
}
function opDraft(a, b, value, year) { return { type: 'opinion', actors: [a, b], from: year, to: null, data: { value } }; }
function warSetup(scoreAt = null) {
  let e = [];
  const w = run(ctx(e, 'A', 'B', 100), 'declare_war');
  e = w.events;
  if (scoreAt != null) {
    const r = D.buildWarScoreDraft(ctx(e, 'A', 'B', scoreAt.year), scoreAt.value);
    if (!r.ok) throw new Error('记战争分数失败：' + r.message);
    e = apply(e, r.drafts);
  }
  return e;
}

function runTests() {
  check('b1 无理由宣战：稳定度 -2 / 厌战度 +2 / 侵略扩张 +30；有 CB 则无这三项', () => {
    const e0 = run(ctx([], 'A', 'B', 100), 'declare_war');
    const st0 = D.diploState(e0.events, 'A', 'B', at(101));
    assert(st0.statsA.stability === -2, `无理由宣战稳定度应为 -2，实际 ${st0.statsA.stability}`);
    assert(st0.statsA.warExhaustion === 2, `无理由宣战厌战度应为 +2，实际 ${st0.statsA.warExhaustion}`);
    assert(st0.statsA.aggressiveExpansion === 30, `无理由宣战侵略扩张应为 +30，实际 ${st0.statsA.aggressiveExpansion}`);
    assert(/无理由/.test(e0.msg) && /稳定度 -2/.test(e0.msg) && /侵略扩张 \+30/.test(e0.msg), `回执要写清惩罚：${e0.msg}`);
    assert(D.diploState(e0.events, 'A', 'B', at(101)).warScoreAB === 0, '宣战时战争分数应从 0 开始');
    // B 侮辱 A → A 获得对 B 的 CB；再用 CB 宣战 → 无无理由惩罚
    const e1 = run(ctx([], 'B', 'A', 100), 'insult').events;
    const before = D.diploState(e1, 'A', 'B', at(100));
    assert(before.cbAB, 'B 侮辱 A 后 A 应有对 B 的宣战理由');
    const w = run(ctx(e1, 'A', 'B', 100), 'declare_war');
    const st1 = D.diploState(w.events, 'A', 'B', at(101));
    assert(st1.statsA.stability === 0 && st1.statsA.warExhaustion === 0 && st1.statsA.aggressiveExpansion === 0,
      `有 CB 的宣战不应有无理由惩罚：${JSON.stringify(st1.statsA)}`);
    return `无理由 ${JSON.stringify(st0.statsA)} · CB 无罚`;
  });

  check('b2 关系良好宣战惩罚：乙对甲观点 >100 → 稳定度 -1/厌战 +1；>150 → 稳定度 -2/厌战 +2', () => {
    const e110 = apply([], [opDraft('B', 'A', 110, 99)]);
    const w110 = run(ctx(e110, 'A', 'B', 100), 'declare_war');
    const s110 = D.diploState(w110.events, 'A', 'B', at(101)).statsA;
    assert(s110.stability === -3 && s110.warExhaustion === 3,
      `观点 110：应 -2-1=-3 稳定度、+2+1=+3 厌战，实际 ${JSON.stringify(s110)}`);
    assert(/关系良好/.test(w110.msg), `回执应写关系良好惩罚：${w110.msg}`);
    const e160 = apply([], [opDraft('B', 'A', 160, 99)]);
    const w160 = run(ctx(e160, 'A', 'B', 100), 'declare_war');
    const s160 = D.diploState(w160.events, 'A', 'B', at(101)).statsA;
    assert(s160.stability === -3 && s160.warExhaustion === 4,
      `观点 160：-2-2=-4 夹到 -3、厌战 +2+2=+4，实际 ${JSON.stringify(s160)}`);
    // 观点 100 整不触发（wiki 是 >100）
    const e100 = apply([], [opDraft('B', 'A', 100, 99)]);
    const w100 = run(ctx(e100, 'A', 'B', 100), 'declare_war');
    const s100 = D.diploState(w100.events, 'A', 'B', at(101)).statsA;
    assert(s100.stability === -2 && s100.warExhaustion === 2, `观点 100 不应额外惩罚：${JSON.stringify(s100)}`);
    return '110 → -3/+3；160 → -3/+4；100 不触发';
  });

  check('b3 稳定度 -3 不能宣战；国势累计与夹紧（稳定度 ±3 / 威望 ±100 / 厌战 0~20）', () => {
    const e = apply([], [
      { type: 'stability', actors: ['A'], from: 90, to: null, data: { delta: -3 } },
      { type: 'prestige', actors: ['A'], from: 90, to: null, data: { delta: 150 } },
      { type: 'war_exhaustion', actors: ['A'], from: 90, to: null, data: { delta: -5 } },
    ]);
    const st = D.nationalStats(e, 'A', at(91));
    assert(st.stability === -3 && st.prestige === 100 && st.warExhaustion === 0, `夹紧不对：${JSON.stringify(st)}`);
    const x = act(ctx(e, 'A', 'B', 91), 'declare_war');
    assert(x.enabled === false && /稳定度 -3/.test(x.reason) && /不能宣战/.test(x.reason),
      `稳定度 -3 必须挡宣战并说明原因，实际 enabled=${x.enabled} reason=${x.reason}`);
    // B 仍可对别人正常宣战（只挡 A 自己的稳定度）
    assert(act(ctx(e, 'A', 'C', 91), 'declare_war').enabled === false, 'A 对 C 也应被挡');
    const e2 = apply([], [{ type: 'stability', actors: ['A'], from: 90, to: null, data: { delta: -2 } }]);
    assert(act(ctx(e2, 'A', 'B', 91), 'declare_war').enabled === true, '稳定度 -2 仍可宣战');
    return '稳定度 -3 挡宣战；夹紧 -3 / +100 / 0';
  });

  check('b4 战争分数：war_score 有方向 -100~100；宣战时写 0 覆盖旧分；反方向取相反数；战争外拒绝', () => {
    const e0 = warSetup({ year: 101, value: 30 });
    const st = D.diploState(e0, 'A', 'B', at(101));
    assert(st.warScoreAB === 30 && st.warScoreBA === -30, `战争分数方向不对：${st.warScoreAB}/${st.warScoreBA}`);
    const r = D.buildWarScoreDraft(ctx(e0, 'A', 'B', 102), -40);
    assert(r.ok && r.drafts.length === 1 && r.drafts[0].type === 'war_score' && r.drafts[0].data.value === -40, '战争分数草稿不对');
    const e1 = apply(e0, r.drafts);
    assert(D.diploState(e1, 'A', 'B', at(102)).warScoreAB === -40, '覆盖后应为 -40');
    assert(D.diploState(e1, 'A', 'B', at(102)).warScoreBA === 40, '反方向应为 +40');
    // 非数字 / 越界夹紧 / 战争外
    assert(D.buildWarScoreDraft(ctx(e1, 'A', 'B', 102), 'abc').ok === false, '非数字应拒绝');
    const big = D.buildWarScoreDraft(ctx(e1, 'A', 'B', 102), 150);
    assert(big.ok && big.drafts[0].data.value === 100, '越界应夹到 100');
    const notWar = D.buildWarScoreDraft(ctx([], 'A', 'B', 100), 10);
    assert(notWar.ok === false && /没有战争/.test(notWar.message), '战争外必须拒绝记战争分数');
    // 新战争重新计分：结束旧战后重新宣战 → war_score 0
    let e2 = run(ctx(e1, 'A', 'B', 103), 'peace').events;
    e2 = run(ctx(e2, 'A', 'B', 110), 'declare_war').events;
    assert(D.diploState(e2, 'A', 'B', at(110)).warScoreAB === 0, '新宣战必须把战争分数重置为 0');
    return '30/-30 · 覆盖 -40/+40 · 夹 100 · 战争外拒绝 · 新战重置 0';
  });

  check('b5 和约条款：门槛按战争分数；停战 = round(5+0.1×花费)；威望与条款事件写进账本', () => {
    let e = warSetup({ year: 101, value: 0 });
    assert(act(ctx(e, 'A', 'B', 102), 'peace').enabled === true, '无条件和平应可用');
    for (const id of ['peace_indemnity', 'peace_reparations', 'peace_recognize_defeat', 'peace_humiliate']) {
      assert(act(ctx(e, 'A', 'B', 102), id).enabled === false, `${id} 在战争分数 0 时必须不可用`);
    }
    // 5%：支付赔款（5% → 停战 6 年：5+0.5=5.5 四舍五入）
    e = apply(e, D.buildWarScoreDraft(ctx(e, 'A', 'B', 105), 5).drafts);
    const x5 = act(ctx(e, 'A', 'B', 105), 'peace_indemnity');
    assert(x5.enabled === true, `战争分数 5% 应可支付赔款：${x5.reason}`);
    const p5 = run(ctx(e, 'A', 'B', 105), 'peace_indemnity');
    const st5 = D.diploState(p5.events, 'A', 'B', at(106));
    assert(!st5.atWar, '和约后应结束战争');
    assert(st5.truce && st5.truce.until && st5.truce.until.y === 111, `支付赔款 5% → 停战 6 年（105→111），实际 ${JSON.stringify(st5.truce)}`);
    assert(p5.events.some((ev) => ev.type === 'indemnity'), '应写入 indemnity 条款事件');
    assert(st5.statsA.prestige === 0 && st5.statsB.prestige === 0, '支付赔款不改威望');
    // 10%：战争赔款（10%、威望 ±2、10 年窗口）+ 承认战败（威望 ±10）
    let e10 = warSetup({ year: 105, value: 10 });
    const pRep = run(ctx(e10, 'A', 'B', 105), 'peace_reparations');
    const stRep = D.diploState(pRep.events, 'A', 'B', at(106));
    assert(stRep.truce.until.y === 111, `10% → 停战 6 年（105→111），实际 ${JSON.stringify(stRep.truce)}`);
    assert(stRep.statsA.prestige === 2 && stRep.statsB.prestige === -2, `战争赔款威望应 ±2：${stRep.statsA.prestige}/${stRep.statsB.prestige}`);
    const repEv = pRep.events.find((ev) => ev.type === 'war_reparations');
    assert(repEv && repEv.from && repEv.from.y === 105 && repEv.to && repEv.to.y === 115, '战争赔款应为 10 年窗口（105→115）');
    const pDef = run(ctx(e10, 'A', 'B', 105), 'peace_recognize_defeat');
    const stDef = D.diploState(pDef.events, 'A', 'B', at(106));
    assert(stDef.statsA.prestige === 10 && stDef.statsB.prestige === -10, `承认战败威望应 ±10：${stDef.statsA.prestige}/${stDef.statsB.prestige}`);
    assert(pDef.events.some((ev) => ev.type === 'recognize_defeat'), '应写入 recognize_defeat 事件');
    // 40%：羞辱——仅宿敌；先立宿敌（100）再宣战（102）
    let e40 = [];
    e40 = run(ctx(e40, 'A', 'B', 100), 'rival').events;
    e40 = run(ctx(e40, 'A', 'B', 102), 'declare_war').events;
    e40 = apply(e40, D.buildWarScoreDraft(ctx(e40, 'A', 'B', 106), 40).drafts);
    const xh = act(ctx(e40, 'A', 'B', 106), 'peace_humiliate');
    assert(xh.enabled === true, `宿敌 + 战争分数 40% 应可羞辱：${xh.reason}`);
    const ph = run(ctx(e40, 'A', 'B', 106), 'peace_humiliate');
    const stH = D.diploState(ph.events, 'A', 'B', at(107));
    assert(stH.truce.until.y === 115, `羞辱 40% → 停战 9 年（106→115），实际 ${JSON.stringify(stH.truce)}`);
    assert(stH.statsA.prestige === 5 && stH.statsB.prestige === -5, `羞辱威望应 ±5：${stH.statsA.prestige}/${stH.statsB.prestige}`);
    assert(ph.events.some((ev) => ev.type === 'humiliation'), '应写入 humiliation 事件');
    // 非宿敌 40% 不能羞辱（同一场战争，但没 rivalry 事件）
    let eNo = warSetup({ year: 106, value: 40 });
    const xn = act(ctx(eNo, 'A', 'B', 106), 'peace_humiliate');
    assert(xn.enabled === false && /宿敌/.test(xn.reason), `非宿敌应不能羞辱：${xn.reason}`);
    return '5%→6y · 10%→6y/±2/10y · 10%→±10 · 40%+宿敌→9y/±5 · 非宿敌挡';
  });

  check('b6 面板接线：战争分数输入/记下按钮/国势徽标在场；写入走 store.addTimelineEvents；内部类型不进补录下拉', () => {
    const panel = read(path.join(SRC, 'components', 'DiplomacyPanel.vue'));
    for (const tid of ['diplo-war-score-input', 'diplo-war-score-set', 'diplo-war-score-now', 'diplo-stats', 'diplo-stat-stability', 'diplo-stat-we', 'diplo-stat-ae', 'diplo-stat-prestige']) {
      assert(panel.includes(`data-testid="${tid}"`), `面板缺 ${tid}`);
    }
    assert(panel.includes('buildWarScoreDraft') && panel.includes('submitWarScore'), '面板必须调用 buildWarScoreDraft');
    assert(panel.includes('store.addTimelineEvents('), '写入必须走 store.addTimelineEvents');
    assert(!/\.timelineEvents\s*=[^=]/.test(panel), '面板不许直接改 timelineEvents');
    for (const t of ['war_score', 'stability', 'war_exhaustion', 'aggressive_expansion', 'prestige', 'war_reparations', 'indemnity', 'humiliation', 'recognize_defeat']) {
      assert(panel.includes(`'${t}'`), `面板补录/批量过滤里没排除内部类型 ${t}`);
    }
    const mod = read(path.join(UTIL, 'diplomacyActions.js'));
    for (const fn of ['nationalStats', 'warScoreBetween', 'truceYearsFor', 'buildWarScoreDraft']) {
      assert(new RegExp(`export function ${fn}\\(`).test(mod), `diplomacyActions.js 缺 export ${fn}`);
    }
    for (const a of ['peace_indemnity', 'peace_reparations', 'peace_recognize_defeat', 'peace_humiliate']) {
      assert(mod.includes(`${a}:`), `动作表缺 ${a}`);
    }
    assert(D.DIPLO_ACTION_COUNT >= 16, `动作数应 ≥16，实际 ${D.DIPLO_ACTION_COUNT}`);
    return `面板 8 个 testid · 动作 ${D.DIPLO_ACTION_COUNT} 个 · 4 个导出函数`;
  });

  check('b7 负向探针：停战年数公式；war_score 越界/缺值被账本校验拒', () => {
    assert(D.truceYearsFor(0) === 5, '0% 应 5 年');
    assert(D.truceYearsFor(5) === 6 && D.truceYearsFor(10) === 6 && D.truceYearsFor(40) === 9 && D.truceYearsFor(100) === 15,
      `公式不对：${[0, 5, 10, 40, 100].map((x) => D.truceYearsFor(x)).join('/')}`);
    const bad1 = L.makeEvent({ type: 'war_score', actors: ['A', 'B'], from: 100, data: {} }, { polities: POL });
    assert(bad1.ok === false && bad1.errors.some((e) => /战争分数/.test(e)), '缺 data.value 必须被拒');
    const bad2 = L.makeEvent({ type: 'war_score', actors: ['A', 'B'], from: 100, data: { value: 150 } }, { polities: POL });
    assert(bad2.ok === false, '战争分数 150 必须被拒');
    const bad3 = L.makeEvent({ type: 'stability', actors: ['A'], from: 100, data: {} }, { polities: POL });
    assert(bad3.ok === false && bad3.errors.some((e) => /data.delta/.test(e)), 'stability 缺 delta 必须被拒');
    const ok = L.makeEvent({ type: 'stability', actors: ['A'], from: 100, data: { delta: -2 } }, { polities: POL });
    assert(ok.ok === true, '合法 stability 应通过：' + JSON.stringify(ok.errors));
    return '5/6/6/9/15 · 缺值/越界被拒';
  });
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-diplo-v2-'));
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
  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== EU4 式外交 v2 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
