#!/usr/bin/env node
/**
 * Node 单元测试：历史剧本账本年表纯函数 `utils/scenarioChronicle.js`（2026-12-25）
 *
 * 判据：
 *   c1 易主行：按日期排、旧主→新主来自 initial + 逐条回放、note 原样带出
 *   c2 外交/战争行：from~to（to 空 = 至今）、类型标题、参与方名字
 *   c3 混排按日期升序；同日期易主在前、事件在后（确定性）
 *   c4 era 选择 / 越界夹取 / 空账本 / 无 timeline 不崩
 *   c5 synthesized 事件日期标“（推算）”、explicit=false
 *   c6 源码闸门：ScenarioLineagePanel 有“账本年表”tab 并接 buildChronicle
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const UTILS = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-chronicle-'));

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}

async function main() {
  const fixExt = (src) => src.replace(/from '(\.{1,2}\/[A-Za-z0-9_./-]+)'/g,
    (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const f of ['scenarioDates.js', 'scenarioEventLedger.js', 'scenarioChronicle.js']) {
    fs.writeFileSync(path.join(TMP, f), fixExt(fs.readFileSync(path.join(UTILS, f), 'utf8').replace(/\r\n/g, '\n')));
  }
  const C = await import(pathToFileURL(path.join(TMP, 'scenarioChronicle.js')).href);

  const factions = [{ id: 'A', name: '甲国' }, { id: 'B', name: '乙国' }, { id: 'C', name: '丙国' }];
  const tl = {
    years: [{ start: 100, end: 300 }, { start: 300, end: 500 }],
    scenarios: [
      {
        id: 's1', name: '示例时代一', polities: factions.slice(0, 2),
        ownership: { p1: 'A', p2: 'B' },
        timelineEvents: [{
          id: 'ev1', type: 'alliance', actors: ['A', 'B'],
          from: { y: 150, m: 1, d: 1 }, to: null, title: '甲国 × 乙国：同盟', note: '',
        }],
      },
      {
        id: 's2', name: '示例时代二', polities: factions,
        ownership: { p1: 'B', p2: 'C' },
        timelineEvents: [{
          id: 'ev2', type: 'war', actors: ['B', 'A'],
          from: { y: 340, m: 1, d: 1 }, to: { y: 350, m: 6, d: 1 }, title: '乙国 × 甲国：战争', note: '',
        }],
      },
    ],
    ledger: {
      eras: [
        { initial: { p1: 'A', p2: 'B' }, events: [] },
        {
          initial: { p1: 'A', p2: 'B' },
          events: [
            { provinceId: 'p1', y: 350, m: 6, d: 1, owner: 'B', note: '甲国 × 乙国：战争', explicit: true },
            { provinceId: 'p2', y: 360, m: 3, d: 1, owner: 'C', note: '丙国 自立（脱离 乙国）', explicit: true },
          ],
        },
      ],
    },
  };
  const names = { p1: '青原', p2: '云岭' };

  check('c1 易主行：日期/旧主→新主/原因 note 全对', () => {
    const ch = C.buildChronicle(tl, 1, names);
    const own = ch.rows.filter((r) => r.kind === 'owner');
    eq(own.length, 2, '易主行数');
    eq(own[0].dateText, '350-06-01', '日期文本');
    eq(own[0].title, '青原 易主', '事由');
    eq(own[0].detail, '甲国 → 乙国', '旧主→新主');
    eq(own[0].note, '甲国 × 乙国：战争', 'note 透传');
    eq(own[1].title, '云岭 易主', '省名映射');
    eq(own[1].detail, '乙国 → 丙国', '第二条旧主=上一条回放后的主人');
    eq(own[1].note, '丙国 自立（脱离 乙国）', 'note 2');
    return '2 条易主（含 note/旧主回放）';
  });

  check('c2 外交/战争行：起止、标题、参与方名字', () => {
    const ch = C.buildChronicle(tl, 1, names);
    const dip = ch.rows.filter((r) => r.kind === 'diplomacy');
    eq(dip.length, 1, '事件行数');
    eq(dip[0].type, 'war', '类型');
    eq(dip[0].dateText, '340-01-01 ~ 350-06-01', '起止');
    eq(dip[0].title, '乙国 × 甲国：战争', '标题');
    eq(dip[0].detail, '乙国 × 甲国', '参与方名字');
    const ch0 = C.buildChronicle(tl, 0, names);
    eq(ch0.rows.length, 1, 'era0 行数');
    eq(ch0.rows[0].type, 'alliance', 'era0 同盟');
    eq(ch0.rows[0].dateText, '150-01-01 ~ 至今', 'to 空 = 至今');
    return 'war 起止 + 同盟至今';
  });

  check('c3 混排按日期升序（同日期易主在前）', () => {
    const ch = C.buildChronicle(tl, 1, names);
    eq(ch.rows.map((r) => r.kind).join(','), 'diplomacy,owner,owner', '排序（340 事件 → 350 → 360）');
    const tl2 = {
      years: [{ start: 0, end: 10 }],
      scenarios: [{ id: 'x', name: 'x', polities: factions, ownership: { p1: 'B' }, timelineEvents: [{
        id: 'e', type: 'custom', actors: ['A'], from: { y: 5, m: 1, d: 1 }, to: null, title: '同日记事', note: '',
      }] }],
      ledger: { eras: [{ initial: { p1: 'A' }, events: [{ provinceId: 'p1', y: 5, m: 1, d: 1, owner: 'B' }] }] },
    };
    const ch2 = C.buildChronicle(tl2, 0, names);
    eq(ch2.rows.map((r) => r.kind).join(','), 'owner,diplomacy', '同日期：易主在前');
    return '日期升序 / 同日易主优先';
  });

  check('c4 era 选择 / 越界夹取 / 空账本 / 无 timeline 不崩', () => {
    eq(C.buildChronicle(tl, 0, names).eraIndex, 0, 'era 0');
    eq(C.buildChronicle(tl, 99, names).eraIndex, 1, '越界夹到最后一个');
    eq(C.buildChronicle(tl, -3, names).eraIndex, 0, '负数夹到 0');
    const empty = C.buildChronicle({ scenarios: [{ id: 'z', name: '空', ownership: {} }], years: [{ start: 1, end: 2 }], ledger: { eras: [{ initial: {}, events: [] }] } }, 0, names);
    eq(empty.rows.length, 0, '空账本 0 行');
    eq(empty.counts.ownership + empty.counts.diplomacy, 0, '空账本计数');
    const none = C.buildChronicle(null, 0, names);
    eq(none.rows.length, 0, 'null timeline 不崩');
    return '夹取/空账本/null 安全';
  });

  check('c5 synthesized 事件标（推算）、explicit=false', () => {
    const tl3 = {
      years: [{ start: 0, end: 10 }],
      scenarios: [{ id: 'x', name: 'x', polities: factions, ownership: { p1: 'B' }, timelineEvents: [] }],
      ledger: { eras: [{ initial: { p1: 'A' }, events: [{ provinceId: 'p1', y: 7, m: null, d: null, owner: 'B', synthesized: true }] }] },
    };
    const ch = C.buildChronicle(tl3, 0, names);
    eq(ch.rows[0].dateText, '7（推算）', '合成日期标记');
    eq(ch.rows[0].explicit, false, 'explicit=false');
    eq(ch.rows[0].synthesized, true, 'synthesized=true');
    return '7（推算）';
  });

  check('c6 源码闸门：谱系面板有“账本年表”tab 且用 buildChronicle', () => {
    const panel = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioLineagePanel.vue'), 'utf8');
    assert(/data-testid="slp-tab-chronicle"/.test(panel), '缺“账本年表”tab');
    assert(/import \{ buildChronicle \} from '\.\.\/utils\/scenarioChronicle'/.test(panel), '面板没引 buildChronicle');
    assert(/data-testid="slp-chron-table"/.test(panel) && /data-testid="slp-chron-era"/.test(panel), '面板缺年表表格/时代选择');
    assert(/data-testid="slp-chronicle-body"/.test(panel), '缺年表主体');
    return 'tab + 表格 + 时代选择';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  fs.rmSync(TMP, { recursive: true, force: true });
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('测试崩溃：', (err && err.stack) || err);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exitCode = 1;
});
