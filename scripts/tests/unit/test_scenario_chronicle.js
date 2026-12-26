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
 *   c7 chronicleToCsv：BOM + 表头 + RFC4180 转义 + 空值安全
 *   c8 onChronicleJump：切时代/日期/定位省/相机居中（只动视图与选中态）
 *   c9 源码闸门：面板导出/跳转按钮 + ScenarioMap 接线 + 行数 ≤5,762
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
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
  const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src');
  const flat = (rel) => {
    const src = fs.readFileSync(path.join(SRC_DIR, rel), 'utf8').replace(/\r\n/g, '\n');
    // 全部相对 import 拉平到临时目录同一层（只给 Node 加载纯模块用，不改仓库源码）
    return src.replace(/from '(?:\.\.?\/)+(?:utils\/)?([A-Za-z0-9_-]+)(?:\.js)?'/g, "from './$1.js'");
  };
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const rel of [
    'utils/scenarioDates.js', 'utils/scenarioEventLedger.js', 'utils/scenarioChronicle.js',
    'utils/scenarioTimeline.js', 'utils/scenarioGroups.js', 'utils/polityLabels.js',
    'utils/labelOrient.js', 'utils/mapTextStyles.js', 'utils/rebelFactions.js',
    'scenario/worldFrame.js', 'scenario/interaction/timeline.js',
  ]) {
    fs.writeFileSync(path.join(TMP, path.basename(rel)), flat(rel));
  }
  const C = await import(pathToFileURL(path.join(TMP, 'scenarioChronicle.js')).href);
  const TL = await import(pathToFileURL(path.join(TMP, 'timeline.js')).href);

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
    assert(/import \{ buildChronicle(?:, chronicleToCsv)? \} from '\.\.\/utils\/scenarioChronicle'/.test(panel), '面板没引 buildChronicle');
    assert(/data-testid="slp-chron-table"/.test(panel) && /data-testid="slp-chron-era"/.test(panel), '面板缺年表表格/时代选择');
    assert(/data-testid="slp-chronicle-body"/.test(panel), '缺年表主体');
    return 'tab + 表格 + 时代选择';
  });

  check('c7 chronicleToCsv：BOM + 表头 + RFC4180 转义 + 空值安全', () => {
    eq(typeof C.chronicleToCsv, 'function', 'chronicleToCsv 存在');
    const csv = C.chronicleToCsv(C.buildChronicle(tl, 1, names));
    assert(csv.startsWith('\uFEFF日期,类别,事由,详情,原因/叙述\r\n'), 'BOM + 表头 + CRLF');
    assert(csv.includes('350-06-01,易主,青原 易主,甲国 → 乙国,甲国 × 乙国：战争'), '易主行');
    assert(csv.includes('340-01-01 ~ 350-06-01,事件,乙国 × 甲国：战争'), '事件行');
    eq(csv.split('\r\n').filter(Boolean).length, 4, '表头+3 行');
    const esc = C.chronicleToCsv({ rows: [{ dateText: '1', kind: 'owner', title: 'a,b', detail: '说"好"', note: '第一行\n第二行' }] });
    assert(esc.includes('"a,b","说""好""","第一行\n第二行"'), '逗号/引号/换行转义');
    eq(C.chronicleToCsv(null), '\uFEFF日期,类别,事由,详情,原因/叙述\r\n', 'null 只出表头');
    return 'BOM/CRLF/转义/空安全';
  });

  check('c8 onChronicleJump：切时代/日期/定位省/相机居中，只动视图', () => {
    const calls = { render: 0, status: [] };
    const scenarios = [{ id: 's1', name: '一', order: 1 }, { id: 's2', name: '二', order: 2 }];
    const province = { id: 'p2', name: '云岭', points: [[0, 0], [10, 0], [10, 10], [0, 10]] };
    const ctx = {
      askText: async () => '',
      render: () => { calls.render += 1; },
      selectedPolity: { value: { id: 'old' } },
      selectedScenario: { value: scenarios[0] },
      sortedScenarios: { value: scenarios },
      statusMsg: (t) => { calls.status.push(String(t)); },
      store: {},
      timeline: { value: { years: [{ start: 100, end: 300 }, { start: 300, end: 500 }], scenarios } },
      tlDate: { value: { y: 0, m: null, d: null } },
      tlEra: { value: 0 },
      tlPlaying: { value: false },
      viewMode: { value: 'basemap' },
      baseMapKey: { value: 'k' },
      activeGroupId: { value: 'default' },
      baseMap: { value: { terrain: [province] } },
      selectedProvince: { value: null },
      cameraX: { value: 0 }, cameraY: { value: 0 }, cameraScale: { value: 1 },
      cw: () => 800, ch: () => 600,
      markUserCamera: () => { calls.claimed = true; },
    };
    const acts = TL.createTimelineActions(ctx);
    const ok = acts.onChronicleJump({ eraIndex: 1, row: { kind: 'owner', provinceId: 'p2', date: { y: 350, m: 6, d: 1 }, dateText: '350-06-01', title: '云岭 易主' } });
    eq(ok, true, '返回 true');
    eq(calls.claimed, true, '接管镜头（不再被自动适屏抢回去）');
    eq(ctx.tlEra.value, 1, '切到目标时代');
    eq(ctx.selectedScenario.value.id, 's2', '切到目标剧本');
    eq(ctx.tlDate.value.y, 350, '年份');
    eq(ctx.tlDate.value.m, 6, '月');
    eq(ctx.tlDate.value.d, 1, '日');
    eq(ctx.selectedProvince.value.id, 'p2', '选中省');
    eq(ctx.cameraX.value, 380, '相机 x 居中（4×）');
    eq(ctx.cameraY.value, 280, '相机 y 居中（4×）');
    eq(ctx.cameraScale.value, 4, '小省拉近到 4×');
    eq(ctx.viewMode.value, 'scenario', '切回剧本视图');
    ctx.cameraScale.value = 10;
    acts.onChronicleJump({ eraIndex: 1, row: { kind: 'owner', provinceId: 'p2', date: { y: 350, m: 6, d: 1 }, dateText: '350-06-01', title: '云岭 易主' } });
    eq(ctx.cameraScale.value, 10, '已经更近时不拉远');
    eq(ctx.cameraX.value, 350, '新倍率下重新居中 x');
    eq(ctx.cameraY.value, 250, '新倍率下重新居中 y');
    const res = acts.onChronicleJump({ eraIndex: 0, row: { kind: 'diplomacy', date: { y: 150, m: 1, d: 1 }, dateText: '150-01-01 ~ 至今', title: '同盟' } });
    eq(res, true, '事件行也跳');
    eq(ctx.tlDate.value.y, 150, '事件日期');
    eq(ctx.selectedProvince.value.id, 'p2', '事件行不改选中省');
    const bad = acts.onChronicleJump({ eraIndex: 0, row: { kind: 'owner', date: {} } });
    eq(bad, false, '无日期返回 false');
    eq(ctx.tlDate.value.y, 150, '无日期的行不改游标');
    assert(calls.status.length >= 4 && calls.render >= 3, '状态/渲染有回音');
    return 'era/date/province/camera/zoom';
  });

  check('c9 源码闸门：面板联动按钮 + ScenarioMap 接线 + 行数 ≤5,762', () => {
    const panel = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioLineagePanel.vue'), 'utf8');
    assert(/data-testid="slp-chron-export"/.test(panel), '缺导出 CSV 按钮');
    assert(/slp-chron-jump-/.test(panel), '缺行跳转按钮');
    assert(/emit\('jump-chronicle'/.test(panel), '面板没发 jump-chronicle');
    assert(/chronicleToCsv/.test(panel), '面板没用 chronicleToCsv');
    const sm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue'), 'utf8').replace(/\r\n/g, '\n');
    assert(/@jump-chronicle="onChronicleJump"/.test(sm), 'ScenarioMap 没接 jump-chronicle');
    assert(sm.split('\n').length <= 5762, `ScenarioMap 行数 ${sm.split('\n').length} 超 5,762`);
    const tjs = fs.readFileSync(path.join(SRC_DIR, 'scenario', 'interaction', 'timeline.js'), 'utf8');
    assert(/function onChronicleJump/.test(tjs), 'timeline.js 缺 onChronicleJump');
    return 'panel/ScenarioMap/timeline 接线 + 行数';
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
