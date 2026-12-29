#!/usr/bin/env node
/**
 * Node 单测：空 / 越界 timeline 的归属取值保护（1227c）
 *
 * 判据：
 *   ① 空剧本集（buildTimeline([]) 或 scenarios 空）—— currentOwnerRef / baseOwnerRef /
 *      politicalOwnerRef / isStriped 一律不抛，返回无主（owner undefined, era 0）；
 *   ② 越界 k（k >= scenarios.length 或负数）—— 不抛；越界夹到末段，负数按 era 0；
 *   ③ 正常 k 的取值与 era 返回不变（与 test_scenario_ledger.js 的三代合成数据一致）。
 *
 * 用法：node scripts/tests/unit/test_scenario_timeline_empty.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (e) { results.push({ name, ok: false, detail: (e && e.message) || String(e) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-timeline-'));
  const fix = (s) => s.replace(/from '\.\/([A-Za-z0-9_-]+)(\.js)?'/g, "from './$1.js'");
  const seen = new Set(); const q = ['scenarioTimeline.js', 'scenarioDates.js'];
  while (q.length) {
    const f = q.shift(); if (seen.has(f)) continue; seen.add(f);
    const full = path.join(SRC, f); if (!fs.existsSync(full)) continue;
    const code = fs.readFileSync(full, 'utf8');
    fs.writeFileSync(path.join(tmp, f), fix(code));
    for (const m of code.matchAll(/from '\.\/([A-Za-z0-9_-]+)(\.js)?'/g)) q.push(`${m[1]}.js`);
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const TL = await import(pathToFileURL(path.join(tmp, 'scenarioTimeline.js')).href);

  // 三代合成历史（与 test_scenario_ledger.js 同形）
  const scenarios = [
    {
      id: 's1', order: 1, era: { startYear: '2000', endYear: '2010' },
      polities: [{ id: 'A1', name: '甲', lineage: 'L1' }, { id: 'A2', name: '乙', lineage: 'L2' }],
      ownership: { p1: 'A2', p2: 'A2', p3: 'A1', p4: 'A2' },
      changeEvents: { p1: [{ y: 2005, m: 6, d: 1, owner: 'A2' }] },
    },
    {
      id: 's2', order: 2, era: { startYear: '2010', endYear: '2020' },
      polities: [{ id: 'B1', name: '甲', lineage: 'L1' }, { id: 'B2', name: '乙', lineage: 'L2' }],
      ownership: { p1: 'B1', p2: 'B1', p3: 'B1', p4: 'B2' },
      changeEvents: { p2: [{ y: 2015, m: 6, d: 1, owner: 'B1' }] },
    },
    {
      id: 's3', order: 3, era: { startYear: '2020', endYear: '2030' },
      polities: [{ id: 'C1', name: '丙', lineage: 'L1' }, { id: 'C2', name: '丁', lineage: 'L2' }],
      ownership: { p1: 'C1', p2: 'C1', p3: 'C2', p4: 'C2' },
    },
  ];
  const at = { y: 2025, m: 6, d: 1 };

  check('a 空剧本集：所有归属取值口不抛、返回无主', () => {
    const empty = TL.buildTimeline([]);
    assert(Array.isArray(empty.scenarios) && empty.scenarios.length === 0, '空 timeline 应有 scenarios=[]');
    for (const k of [0, 1, 5]) {
      const r = TL.currentOwnerRef(empty, k, 'p1', at);
      assert(r.owner === undefined, `currentOwnerRef 空 k=${k} 应无主，实际 ${r.owner}`);
      assert(r.era === 0, `currentOwnerRef 空 k=${k} era 应为 0，实际 ${r.era}`);
      assert(TL.baseOwnerRef(empty, k, 'p1', at).owner === undefined, `baseOwnerRef 空 k=${k} 应无主`);
      assert(TL.politicalOwnerRef(empty, k, 'p1', at, 'eu4').owner === undefined, `politicalOwnerRef 空 k=${k} 应无主`);
      assert(TL.politicalOwnerAt(empty, k, 'p1', at, '') === undefined, `politicalOwnerAt 空 k=${k} 应无主`);
      assert(TL.isStriped(empty, k, 'p1', at) === false, `isStriped 空 k=${k} 应 false`);
    }
    // selectScenario 列表缺失时也不能抛
    const bare = { scenarios: [], eraChg: [] };
    assert(TL.currentOwnerRef(bare, 2, 'p1', at).owner === undefined, '空 eraChg 应无主');
    assert(TL.baseOwnerRef({}, 2, 'p1', at).owner === undefined, '缺 scenarios 应无主');
    return '空 / 缺字段都不抛';
  });

  check('b 越界 k：夹到末段不抛（负数按 era 0）', () => {
    const tl = TL.buildTimeline(scenarios);
    assert(tl.scenarios.length === 3, '三代时间轴');
    for (const k of [3, 9, 999]) {
      const r = TL.currentOwnerRef(tl, k, 'p1', at);
      assert(r.era === 2, `越界 k=${k} era 应夹到 2，实际 ${r.era}`);
      assert(r.owner === 'C1', `越界 k=${k} owner 应为末段快照 C1，实际 ${r.owner}`);
      const b = TL.baseOwnerRef(tl, k, 'p1', at);
      assert(b.era === 2 && b.owner === 'C1', `baseOwnerRef 越界 k=${k} 应夹到末段`);
      assert(TL.politicalOwnerRef(tl, k, 'p1', at, 'eu4').owner === 'C1', `politicalOwnerRef 越界 k=${k} 应夹到末段`);
      assert(TL.isStriped(tl, k, 'p1', at) === false, `isStriped 越界 k=${k} 应 false`);
    }
    const neg = TL.currentOwnerRef(tl, -5, 'p3', at);
    assert(neg.era === 0, `负 k era 应为 0，实际 ${neg.era}`);
    assert(neg.owner === 'A1', `负 k 应取 era 0 快照 A1，实际 ${neg.owner}`);
    return '3 / 9 / 999 / -5 都不抛';
  });

  check('c 正常 k：取值与 era 返回同旧语义', () => {
    const tl = TL.buildTimeline(scenarios);
    assert(TL.currentOwnerRef(tl, 0, 'p1', { y: 2001 }).owner === null, 'era0 p1 2001（事件前）应无主（定案 A）');
    assert(TL.currentOwnerRef(tl, 0, 'p1', { y: 2005, m: 6, d: 1 }).owner === 'A2', 'era0 p1 2005-06-01 事件当天应 A2');
    const before = TL.currentOwnerRef(tl, 1, 'p2', { y: 2015, m: 5, d: 31 });
    assert(before.owner === 'A2' && before.era === 0, `未落定应旧主 A2/era0，实际 ${before.owner}/${before.era}`);
    const on = TL.currentOwnerRef(tl, 1, 'p2', { y: 2015, m: 6, d: 1 });
    assert(on.owner === 'B1' && on.era === 1, `落定当天应 B1/era1，实际 ${on.owner}/${on.era}`);
    assert(TL.currentOwnerRef(tl, 2, 'p4', at).owner === 'C2', 'era2 p4 应 C2');
    assert(TL.baseOwnerRef(tl, 1, 'p2', at).era === 0, '斜线占领底色应旧主 era0');
    assert(TL.politicalOwnerRef(tl, 1, 'p2', at, 'eu4').era === 0, 'eu4 斜线应走 baseOwnerRef');
    return '0/1/2 三代正常取值不变';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('用例自身崩溃：', e); process.exit(1); });
