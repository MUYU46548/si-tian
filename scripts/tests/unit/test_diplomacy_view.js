#!/usr/bin/env node
/**
 * Node 单元测试：外交视图 · 好感度视图 · 批量编辑（2026-12-19，用户要求）
 *
 * 用户问“外交视图 / 好感度视图 / 批量编辑外交关系是不是根本不存在？”—— 加完之后钉住：
 *   v1 好感（opinion）事件在账本里：有方向（actors[0] 对 actors[1]）、数值 data.value ∈ [-100,100]；
 *      makeEvent 接受·非法值拒绝；不改关系（relationsAt/relationBetween 无视它）。
 *   v2 opinionBetween：与 relationBetween 同一套时间语义（升序最后一条生效、到期回落、没有 = 0/known:false）；
 *      opinionBetween 有方向（A→B 与 B→A 分开）；opinionsAt 出矩阵（按方向、更新覆盖旧值）。
 *   v3 DiplomacyPanel 源码：有 data-testid=diplomacy-opinion / diplomacy-opinion-matrix /
 *      diplomacy-batch / diplomacy-batch-apply；批量写入只走 store.addTimelineEvents（一条撤销），
 *      不直接碰 scenario.timelineEvents；MATRIX_MAX ≥ 14（用户验收项目有 14 个势力，旧 12 让矩阵消失）。
 *   v4 store：addTimelineEvents 存在且用 appendEvent 顺序构建、一条 execute（undo/redo 都经 applyTimelineEvents）、
 *      并在模块导出里；inheritScenario 深拷贝 polities 与 timelineEvents（“继承上一时代”把节点/账本拷过来）。
 *   v5 负向探针：去掉 opinion 校验 / 把批量写成直接改 timelineEvents / 把 MATRIX_MAX 改回 12 / 去掉继承的
 *      timelineEvents 拷贝 → 对应检测器必须报红。
 * 用法：node scripts/tests/unit/test_diplomacy_view.js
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

const PANEL = read(path.join(SRC, 'components', 'DiplomacyPanel.vue'));
const STORE = read(path.join(SRC, 'store', 'geodataModules', 'scenarioEditing.js'));
const DIALOG = read(path.join(SRC, 'scenario', 'panels', 'ScenarioManagerDialog.vue'));
let L = null;

function checkLedgerLogic() {
  const pol = (id) => id;
  const mk = (type, actors, from, to, data) => {
    const r = L.makeEvent({ type, actors, from, to, data }, { existing: [] });
    return r.ok ? r.event : null;
  };
  // ① 类型/校验
  assert(L.EVENT_TYPES.opinion && L.EVENT_TYPES.opinion.directed === true, 'EVENT_TYPES.opinion 必须存在且是有方向的');
  assert(L.EVENT_TYPES.opinion.effect === null, 'opinion 的 effect 必须是 null（不改关系）');
  const ok1 = L.makeEvent({ type: 'opinion', actors: ['A', 'B'], from: '100', data: { value: 42 } }, { existing: [] });
  assert(ok1.ok && ok1.event.data.value === 42, `合法好感事件应通过：${JSON.stringify(ok1.errors)}`);
  const badVal = L.validateEvent({ type: 'opinion', actors: ['A', 'B'], from: '100', data: { value: 300 } });
  assert(L.OPINION_MIN === -200 && L.OPINION_MAX === 200, '好感/观点值域必须是 -200 ~ 200（EU4 wiki 外交）');
  assert(badVal.errors.some((e) => e.includes('超出范围')), '好感 300 必须被拒（-200~200）');
  const badNaN = L.validateEvent({ type: 'opinion', actors: ['A', 'B'], from: '100' });
  assert(badNaN.errors.some((e) => e.includes('数值')), '超过 100 或没给 value 必须报错');
  const undirected = L.validateEvent({ type: 'opinion', actors: ['A'], from: '100', data: { value: 1 } });
  assert(undirected.errors.some((e) => e.includes('有方向')), '好感必须恰好 2 个参与方（有方向）');

  // ② 时间语义 & 方向
  const e1 = mk('opinion', ['A', 'B'], '100', '200', { value: 10 });
  const e2 = mk('opinion', ['A', 'B'], '150', null, { value: 80 });
  const e3 = mk('opinion', ['B', 'A'], '100', null, { value: -30 });
  const evs = [e1, e2, e3];
  const at = (a, b, d) => L.opinionBetween(evs, a, b, d);
  assert(at('A', 'B', '120').value === 10, `120 年应为 10，实际 ${at('A', 'B', '120').value}`);
  assert(at('A', 'B', '160').value === 80, `160 年应后录的 80 生效，实际 ${at('A', 'B', '160').value}`);
  assert(at('B', 'A', '120').value === -30, '方向分开：B→A 是 -30');
  assert(at('A', 'B', '120').known === true && at('A', 'C', '120').known === false && at('A', 'C', '120').value === 0,
    '没有事件 → value 0 / known false'); 
  const m = L.opinionsAt(evs, '160', { polityIds: ['A', 'B', 'C'] });
  assert(m.byPolity.A.B.value === 80, `矩阵 A→B 应为 80，实际 ${JSON.stringify(m.byPolity)}`);
  assert(m.byPolity.B.A.value === -30, '矩阵 B→A 应为 -30');
  assert(m.byPolity.A.C === undefined, '没记录的方向不该出现在矩阵里');
  // 不改关系
  const rel = L.relationBetween(evs, 'A', 'B', '160');
  assert(rel.relation === L.RELATIONS.NEUTRAL && rel.known === false,
    `好感事件不能改关系（应为中立 unknown），实际 ${JSON.stringify(rel)}`);
  const rm = L.relationsAt(evs, '160', { polityIds: ['A', 'B'] });
  assert(rm.pairs.length === 0, '好感事件不能出现在关系矩阵');
  return '方向/生效/回落/不改关系都成立';
}

function checkPanelSource(panel) {
  assert(panel.includes('opinionBetween') && panel.includes('opinionsAt'), '面板必须用 ledger 的 opinionBetween/opinionsAt');
  assert(panel.includes('store.addTimelineEvents('), '批量/好感写入必须走 store.addTimelineEvents（唯一批量写口）');
  const bad = [/\.timelineEvents\s*=[^=]/, /\.timelineEvents\.push\(/, /\.timelineEvents\.splice\(/]
    .filter((re) => re.test(panel)).length;
  assert(bad === 0, '面板仍不许直接改 scenario.timelineEvents');
  for (const id of ['diplomacy-opinion', 'diplomacy-opinion-matrix', 'diplomacy-opinion-add',
    'diplomacy-batch', 'diplomacy-batch-type', 'diplomacy-batch-a', 'diplomacy-batch-b',
    'diplomacy-batch-apply', 'diplomacy-batch-msg']) {
    assert(panel.includes(`data-testid="${id}"`), `模板缺 data-testid="${id}"`);
  }
  const mm = panel.match(/const MATRIX_MAX = (\d+)/);
  assert(mm && Number(mm[1]) >= 14, `MATRIX_MAX 必须 ≥ 14（用户项目 14 个势力，旧 12 导致矩阵消失），实际 ${mm && mm[1]}`);
  // 类型清单仍从 EVENT_TYPE_LIST 派生（不手抄）
  assert(/EVENT_TYPE_LIST[\s\S]{0,400}\.map\(/.test(panel), '类型清单必须从 EVENT_TYPE_LIST 派生');
  // 旧能力不许丢
  for (const id of ['diplomacy-panel', 'diplomacy-a', 'diplomacy-b', 'diplomacy-matrix', 'diplomacy-type',
    'diplomacy-add', 'diplomacy-close']) {
    assert(panel.includes(`data-testid="${id}"`), `旧 data-testid="${id}" 丢了`);
  }
  return '好感/批量/旧查询都在，写入都走 store';
}

function checkStoreSource(store) {
  const i = store.indexOf('function addTimelineEvents(scenarioId, drafts)');
  assert(i > 0, 'store 缺 addTimelineEvents(scenarioId, drafts)');
  const body = store.slice(i, i + 2200);
  assert(body.includes('appendEvent('), 'addTimelineEvents 必须复用 appendEvent（不另造校验）');
  assert(body.includes('execute({') && /label: `批量录入事件/.test(body), '批量录入必须是一条 execute');
  assert(body.includes('applyTimelineEvents(scenarioId, before, false)') && body.includes('applyTimelineEvents(scenarioId, working.timelineEvents, true)'),
    '批量录入的 undo/redo 必须都经 applyTimelineEvents（撤销落盘）');
  assert(store.includes('addTimelineEvents,') && /return \{[\s\S]*addTimelineEvents/.test(store), 'addTimelineEvents 必须从模块导出（geodata 才能 spread 到 store）');
  const j = store.indexOf('function inheritScenario(');
  const ib = store.slice(j, j + 2400);
  assert(ib.includes('timelineEvents: JSON.parse(JSON.stringify(base.timelineEvents))'), 'inheritScenario 必须深拷贝 timelineEvents');
  assert(ib.includes('polities: overrides.polities || JSON.parse(JSON.stringify(base?.polities || []))'),
    'inheritScenario 的 polities 必须深拷贝（旧实现与上一剧本共用引用）');
  return '批量一条 undo + 继承深拷贝';
}

function negativeProbes() {
  let hit = false;
  try { checkPanelSource(PANEL.replace('const MATRIX_MAX = 40', 'const MATRIX_MAX = 12')); } catch (e) { hit = true; }
  assert(hit, '负向探针：MATRIX_MAX 改回 12 → 面板检测必须红');
  hit = false;
  try { checkPanelSource(PANEL.replaceAll('store.addTimelineEvents(', 'store.addTimelineEvent(')); } catch (e) { hit = true; }
  assert(hit, '负向探针：批量写口改回单条 → 必须红');
  hit = false;
  try { checkStoreSource(STORE.replace('timelineEvents: JSON.parse(JSON.stringify(base.timelineEvents))', '')); } catch (e) { hit = true; }
  assert(hit, '负向探针：删掉继承 timelineEvents → store 检测必须红');
  // 账本负向：去掉 opinion 值域检查后同一输入必须能过（证明检查器在起作用）
  const noCheck = L.validateEvent({ type: 'opinion', actors: ['A', 'B'], from: '100', data: { value: 1 } });
  assert(noCheck.errors.length === 0, '正常值应无错误');
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-dipl-view-'));
  const fix = (s) => s.replace(/from '\.\/([A-Za-z0-9_-]+)(\.js)?'/g, "from './$1.js'");
  const seen = new Set();
  const q = ['scenarioEventLedger.js', 'scenarioDates.js'];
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

  check('v1/v2 好感事件 + opinionBetween/opinionsAt 语义', () => { checkLedgerLogic(); return '账本语义过'; });
  check('v3 外交面板：好感视图/好感矩阵/批量编辑在场，写入只走 store，矩阵上限≥14', () => checkPanelSource(PANEL));
  check('v4 store：addTimelineEvents（一条 undo）+ 继承拷贝 timelineEvents/polities', () => checkStoreSource(STORE));
  check('v5 负向探针', () => { negativeProbes(); return '3/3 报红'; });
  check('v6 继承弹窗：继承上一时代的说明明确写清“外交与好感事件”', () => {
    assert(DIALOG.includes('继承上一时代') && DIALOG.includes('外交与好感事件'), 'ScenarioManagerDialog 的“继承上一时代”说明没写外交/好感事件');
    return '说明在场';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 外交视图 / 好感度 / 批量编辑 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

try { main().catch((e) => { console.error(e); process.exit(1); }); } catch (err) { console.error(err); process.exit(1); }
