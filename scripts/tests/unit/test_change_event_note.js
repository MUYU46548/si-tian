#!/usr/bin/env node
/**
 * Node 单元测试：易主事件（changeEvents）的“原因 / 叙述” note 贯通（2026-12-25）
 *
 * 依据：日志 log_20261224141900_5sxxtf「还没做的」——`历史剧本易主事件只有 owner/日期，没有原因/叙述`。
 * 判据：
 *   n1 normalizeEventList 保留非空 note（字符串 trim）；非字符串/空 note 不落字段
 *   n2 normalizeScenarioDates 对含 note 的新格式幂等（sameEventMap 比 note，不会每次换对象）
 *   n3 v2 → 账本（eventsFromV2）→ v2 投影（toV2Projection）note 逐字往返；validateEvent 认 note（非字符串报错）
 *   n4 replaceProvinceEvents（面板写口）保留 list 里的 note
 *   n5 history.js 生成的 changeEvents 全部带 note：战争割地 note = 战争事件标题；新势力自立 = “X 自立（脱离 Y）”
 *   n6 批量日期/单省改日期（actions.js 源闸门）不会把 note 丢掉
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const UTILS = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const LEDGER = path.join(ROOT, 'src', 'ledger');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-cnote-'));

const results = [];
function check(name, fn) {
  try {
    results.push({ name, ok: true, detail: fn() || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

async function main() {
  const fixExt = (src) => src.replace(/from '(\.{1,2}\/[A-Za-z0-9_./-]+)'/g,
    (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
  const write = (rel, src) => {
    const dst = path.join(TMP, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, fixExt(src.replace(/\r\n/g, '\n')));
  };
  write('scenarioDates.js', fs.readFileSync(path.join(UTILS, 'scenarioDates.js'), 'utf8'));
  write('rebelFactions.js', fs.readFileSync(path.join(UTILS, 'rebelFactions.js'), 'utf8'));
  for (const f of ['schema.js', 'replay.js', 'migrate.js']) {
    write(`ledger/${f}`, fs.readFileSync(path.join(LEDGER, f), 'utf8'));
  }
  write('provinceGen/history.js', fs.readFileSync(path.join(UTILS, 'provinceGen', 'history.js'), 'utf8'));

  const D = await import(pathToFileURL(path.join(TMP, 'scenarioDates.js')).href);
  const L = await import(pathToFileURL(path.join(TMP, 'ledger', 'migrate.js')).href);
  const S = await import(pathToFileURL(path.join(TMP, 'ledger', 'schema.js')).href);
  const H = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'history.js')).href);

  check('n1 normalizeEventList 保留/规整 note', () => {
    const list = D.normalizeEventList([
      { y: 10, m: 1, d: 1, owner: 'A', note: '  战争割让  ' },
      { y: 11, m: null, d: null, owner: 'B' },
      { y: 12, m: 1, d: 1, owner: 'C', note: 123 },
      { y: 12, m: 1, d: 1, owner: 'C', note: '' },
    ]);
    eq(list[0].note, '战争割让', 'note trim');
    assert(!('note' in list[1]), '没有 note 时不落空字段');
    assert(!('note' in list[2]), '非字符串 note 不落字段');
    return '保留非空字符串 note；空/非字符串不落';
  });

  check('n2 normalizeScenarioDates 对含 note 的新格式幂等（返回同一引用）', () => {
    const sc = {
      initialOwnership: { p1: 'A' },
      changeEvents: { p1: [{ y: 10, m: 1, d: 1, owner: 'B', note: 'X × Y：战争' }] },
      ownership: { p1: 'B' },
    };
    const out = D.normalizeScenarioDates(sc);
    assert(out === sc, '含 note 的已规整数据不该被重建（sameEventMap 比 note）');
    return 'same ref';
  });

  check('n3 v2 → 账本 → v2 投影 note 往返；validateEvent 认 note', () => {
    const sc = {
      id: 'snit', initialOwnership: { p1: 'A' },
      changeEvents: { p1: [{ y: 10, m: 6, d: 1, owner: 'B', note: 'A × B：战争' }] },
      ownership: { p1: 'B' },
    };
    const { ledger } = L.fromV2Scenario(sc);
    const ev = ledger.events.find((e) => e.type === S.EVENT_OWNER_CHANGED);
    eq(ev.payload.note, 'A × B：战争', '账本 payload.note');
    const proj = L.toV2Projection(ledger);
    eq(proj.changeEvents.p1[0].note, 'A × B：战争', 'v2 投影 note');
    eq(proj.changeEvents.p1[0].owner, 'B', 'owner 不变');
    eq(proj.changeEvents.p1[0].y, 10, 'y 不变');
    assert(S.validateEvent(ev).ok, `validateEvent 不该拒带 note 的事件：${S.validateEvent(ev).errors}`);
    const bad = { ...ev, payload: { ...ev.payload, note: 123 } };
    assert(!S.validateEvent(bad).ok, 'note 非字符串应报错');
    return 'payload.note / 投影 note 往返；非字符串被拒';
  });

  check('n4 replaceProvinceEvents（面板写口）保留 list 里的 note', () => {
    const sc = { id: 'sn4', initialOwnership: { p1: 'A' }, changeEvents: {}, ownership: { p1: 'A' } };
    const { ledger } = L.fromV2Scenario(sc);
    const out = L.replaceProvinceEvents(ledger, 'p1', [
      { y: 20, m: 3, d: 1, owner: 'B', note: 'B 自立（脱离 A）' },
    ], { groupId: 'g1', provenance: 'ui', calendar: ledger.calendar });
    const ev = out.ledger.events.find((e) => e.type === S.EVENT_OWNER_CHANGED && e.payload.provinceId === 'p1');
    eq(ev.payload.note, 'B 自立（脱离 A）', '写入账本的 note');
    const proj = L.toV2Projection(out.ledger);
    eq(proj.changeEvents.p1[0].note, 'B 自立（脱离 A）', '投影回 v2 的 note');
    return '写入 + 投影都保留';
  });

  check('n5 history.js 生成的 changeEvents 全部带 note（战争=标题；自立=脱离某国）', () => {
    const COLS = 8, ROWS = 6, P = COLS * ROWS;
    const adj = Array.from({ length: P }, () => new Set());
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const p = y * COLS + x;
        if (x + 1 < COLS) { adj[p].add(p + 1); adj[p + 1].add(p); }
        if (y + 1 < ROWS) { adj[p].add(p + COLS); adj[p + COLS].add(p); }
      }
    }
    const polities = [
      { id: 'cellpol_0', name: '甲国', color: '#c4544a' },
      { id: 'cellpol_1', name: '乙国', color: '#cf7a3e' },
      { id: 'cellpol_2', name: '丙国', color: '#cfa843' },
    ];
    const owner0 = new Int32Array(P);
    for (let p = 0; p < P; p++) owner0[p] = Math.min(2, Math.floor((p % COLS) / (COLS / 3)));
    const out = H.buildHistoryEras({
      provinceCount: P, adjacency: adj, owner0, polities, provIdOf: (p) => `cellprov_${p}`,
      eras: 3, era0Start: 100, era0End: 300, eraSpan: 200,
      rng: mulberry32(7), newPolityNames: ['新国甲', '新国乙', '新国丙'],
      newPolityColor: () => '#9aab4f',
    });
    let n = 0, warNotes = 0, revoltNotes = 0;
    for (let k = 1; k < out.eras.length; k++) {
      const era = out.eras[k];
      const warTitles = new Set((era.timelineEvents || []).filter((e) => e.type === 'war').map((e) => e.title));
      for (const list of Object.values(era.changeEvents || {})) {
        for (const ev of list) {
          n += 1;
          assert(typeof ev.note === 'string' && ev.note.length > 0, `era${k} 的 changeEvent 缺 note`);
          if (warTitles.has(ev.note)) warNotes += 1;
          if (/自立（脱离 .+）$/.test(ev.note)) revoltNotes += 1;
        }
      }
    }
    assert(n > 0, '没有任何 changeEvents');
    assert(warNotes > 0, '没有一条易主 note 对应战争标题');
    assert(revoltNotes > 0, '没有一条新势力自立的 note');
    return `${n} 条 changeEvent 全带 note（战争 ${warNotes} / 自立 ${revoltNotes}）`;
  });

  check('n6 actions.js 改日期/批量操作保留 note（源码闸门）', () => {
    const act = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'interaction', 'actions.js'), 'utf8');
    assert(/\.\.\.\(e\.note \? \{ note: e\.note \} : \{\}\)/.test(act), 'onSetChangeDate 复制 existing 时没带 note');
    assert(/existing\[0\]\?\.note/.test(act), '单条替换时没保留旧 note');
    const panel = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioLineagePanel.vue'), 'utf8');
    assert(/note: pick\.note \|\| ''/.test(panel), '面板 pickDisplayEvent 没取 note');
    assert(/r\.note \? \{ note: r\.note \} : \{\}/.test(panel), '面板批量设日期/固化时没带 note');
    assert(/slp-cynote-/.test(panel), '面板没显示“原因 / 叙述”列');
    return 'actions + 面板都保 note';
  });

  check('n7 scenarioEditing.js 读/写口保留 note，新增 setChangeEventNote 走唯一落库口', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    const seg = (a, b) => {
      const i = src.indexOf(a);
      const j = src.indexOf(b, i + 1);
      assert(i >= 0 && j > i, `找不到片段：${a} … ${b}`);
      return src.slice(i, j);
    };
    const evOf = seg('function eventsOf(', 'function putEvents(');
    assert(/note/.test(evOf), 'eventsOf 重建事件时又丢了 note');
    const single = seg('function setChangeEvents(', 'function setChangeEventsBulk(');
    assert(/raw\.note/.test(single) && /\.\.\.\(note \? \{ note \} : \{\}\)/.test(single), 'setChangeEvents 没把输入 list 里的 note 写回');
    const bulk = seg('function setChangeEventsBulk(', 'function setChangeEventNote(');
    assert(/item\.note/.test(bulk) && /\.\.\.\(note \? \{ note \} : \{\}\)/.test(bulk), 'setChangeEventsBulk 没保留 note');
    const own = seg('function ownershipCommand(', 'function setOwnership(');
    assert(/oldNote/.test(own) && /note: oldNote/.test(own), 'ownershipCommand 同日替换/重涂归属会丢旧 note');
    const setNote = seg('function setChangeEventNote(', '// 事件账本');
    assert(/changeEventsCommand\(\{/.test(setNote) && /execute\(cmd\)/.test(setNote), 'setChangeEventNote 没走 changeEventsCommand + execute（一条 undo）');
    assert(/created/.test(setNote) && /note: clean/.test(setNote), 'setChangeEventNote 没实现合成行固化/写 note');
    assert(/setChangeEventsBulk, setChangeEventNote,/.test(src), 'scenarioEditing 返回口没导出 setChangeEventNote');
    return 'eventsOf / setChangeEvents / setChangeEventsBulk / ownershipCommand 保 note；新写口一条 undo';
  });

  check('n8 面板原因列可编辑 + ScenarioMap 接线', () => {
    const panel = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioLineagePanel.vue'), 'utf8')
      .replace(/\r\n/g, '\n');
    assert(/<Input[\s\S]{0,1200}slp-cynote-/.test(panel), '面板原因列不是可编辑输入框');
    assert(/@change="onNoteChange\(r, \$event\)"/.test(panel), '面板原因输入框没提交事件');
    assert(/emit\('set-change-note'/.test(panel), '面板没 emit set-change-note');
    const act = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'interaction', 'actions.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    assert(/function onSetChangeEventNote\(/.test(act) && /store\.setChangeEventNote\(/.test(act), 'actions 没接 onSetChangeEventNote');
    assert(/onSetChangeDate, onSetChangeEventNote,/.test(act), 'actions 返回口没导出 onSetChangeEventNote');
    const map = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue'), 'utf8')
      .replace(/\r\n/g, '\n');
    assert(/@set-change-note="onSetChangeEventNote"/.test(map), 'ScenarioMap 模板没挂 set-change-note');
    return '面板输入框 + actions + ScenarioMap 已接线';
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
