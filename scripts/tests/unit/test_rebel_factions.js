#!/usr/bin/env node
/**
 * Node 单元测试：EU4 式叛军（R1 数据/可见性 + R2 生成/账本）—— 2026-12-26
 *
 * 用户 2026-12-25 口径（方寸卡 `1225-叛军eu4-式叛军虚空势力---e117ae73`）：
 *   · 叛军 = 隐藏虚空势力（hidden/rebel/rebelType，颜色 EU4 Rebels.txt：#1e1e1e）；正常看不到；
 *   · “属于哪个派系”= 叛军类型（id+name+branch），类型可极多，不写死 6 种；
 *   · 不同叛军类型默认互相敌对，叛军之间会互相打；
 *   · 军队/围城数据层暂不做（不新增事件类型/不改两本账）。
 *
 * 用例：
 *   r1 类型池：默认 > 6 种且多分支；可注册极多；自定义优先；类型字段规整
 *   r2 隐藏势力形状：makeRebelPolity → 黑色/hidden/rebel/rebelType；visible 过滤
 *   r3 敌对口径：不同叛军类型互相敌对；同类型不是；普通势力不算叛军
 *   r4 可见性纯函数：labelTextFor 不出字；polityColor 强制黑；computeLineage 不进谱系；摘要不计
 *   r5 生成器 R2：首代无叛军；后续代有爆发/占领/平叛/叛军互斗/rivalry；事件类型全是既有账本类型
 *   r6 生成器确定性 + 开关（rebelFactionsPerEra=0 时零叛军）
 *   r7 账本干净：所有 era 的 findConflicts 0 error/0 warning；hidden 占省 owner 在 polities
 *   r8 源码闸门：正常列表/谱系/外交/图例/标签都过滤 hidden；store 接 r2 参数与写口
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const UTILS = path.join(SRC, 'utils');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-rebels-'));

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

function read(rel) {
  return fs.readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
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
  for (const f of [
    'rebelFactions.js', 'scenarioDates.js', 'scenarioTimeline.js', 'scenarioEventLedger.js',
    'scenarioGroups.js', 'polityLabels.js', 'labelOrient.js', 'mapTextStyles.js',
  ]) write(f, read(`utils/${f}`));
  write('provinceGen/history.js', read('utils/provinceGen/history.js'));

  const R = await import(pathToFileURL(path.join(TMP, 'rebelFactions.js')).href);
  const H = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'history.js')).href);
  const TL = await import(pathToFileURL(path.join(TMP, 'scenarioTimeline.js')).href);
  const EL = await import(pathToFileURL(path.join(TMP, 'scenarioEventLedger.js')).href);
  const SG = await import(pathToFileURL(path.join(TMP, 'scenarioGroups.js')).href);
  const PL = await import(pathToFileURL(path.join(TMP, 'polityLabels.js')).href);

  // ── 300 省 / 20 势力夹具（与 test_history_eras h8 同一张网）┐
  const C = 20; const RW = 15; const P = C * RW; const NP = 20;
  const adj = Array.from({ length: P }, () => new Set());
  for (let y = 0; y < RW; y++) {
    for (let x = 0; x < C; x++) {
      const p = y * C + x;
      if (x + 1 < C) { adj[p].add(p + 1); adj[p + 1].add(p); }
      if (y + 1 < RW) { adj[p].add(p + C); adj[p + C].add(p); }
    }
  }
  const polities = Array.from({ length: NP }, (_, k) => ({
    id: `cellpol_${k}`, name: `国${k}`, color: '#c4544a',
  }));
  const owner0 = new Int32Array(P);
  for (let p = 0; p < P; p++) owner0[p] = Math.floor((p % C) / (C / NP));
  const build = (extra) => H.buildHistoryEras({
    provinceCount: P, adjacency: adj, owner0, polities,
    provIdOf: (p) => `cellprov_${p}`,
    eras: 3, eraSpan: 200, era0Start: 100, era0End: 300,
    rng: mulberry32(20), rebelSeed: 777,
    newPolityNames: Array.from({ length: 12 }, (_, i) => `新国${i + 1}`),
    newPolityColor: () => '#8f8470',
    ...(extra || {}),
  });

  check('r1 类型池：默认 > 6 种且多分支；可注册极多；自定义优先', () => {
    assert(R.DEFAULT_REBEL_TYPES.length > 6, '默认叛军类型不足 7 种');
    const branches = new Set(R.DEFAULT_REBEL_TYPES.map((t) => t.branch));
    assert(branches.size >= 5, `默认类型家族不足：${[...branches].join('/')}`);
    // “几万种”：规整/合并不能设上限
    const many = Array.from({ length: 5000 }, (_, i) => ({
      id: `custom_${i}`, name: `自定义叛军${i}`, branch: `家族${i % 13}`,
    }));
    const norm = R.normalizeRebelTypes(many);
    eq(norm.length, 5000, '5000 种自定义类型不能截断');
    const pool = R.rebelTypePool(many);
    eq(pool.length, 5000 + R.DEFAULT_REBEL_TYPES.length, '自定义 + 默认合并');
    // 自定义同 id 优先（覆盖默认名称），且默认仍在
    const over = R.rebelTypePool([{ id: 'religious_lollard', name: '我的罗拉德派', branch: '自定义' }]);
    eq(over.find((t) => t.id === 'religious_lollard').name, '我的罗拉德派', '自定义优先');
    eq(over.length, R.DEFAULT_REBEL_TYPES.length, '同 id 不重复');
    // 脏行丢掉；branch 可空但不丢 id/name
    eq(R.normalizeRebelTypes([{ id: 'x' }, { id: 'y', name: 'Y' }, null, { name: '无 id' }]).length, 1, '脏类型规整');
    return `默认 ${R.DEFAULT_REBEL_TYPES.length} 种 / ${branches.size} 家族；上限 0`;
  });

  check('r2 隐藏势力形状：黑色 + hidden/rebel/rebelType；visible 过滤', () => {
    const type = { id: 'religious_hussite', name: '胡斯派叛军', branch: '宗教叛军' };
    const p = R.makeRebelPolity({ id: 'cellpol_rebel_0', type });
    assert(p, 'makeRebelPolity 不应返回 null');
    eq(p.color, '#1e1e1e', '叛军颜色（EU4 Rebels.txt RGB 30,30,30）');
    eq(p.hidden, true, 'hidden');
    eq(p.rebel, true, 'rebel');
    eq(p.rebelType, 'religious_hussite', 'rebelType');
    eq(p.name, '胡斯派叛军', '显示名');
    // 即使传了别的颜色，落盘仍是黑
    const p2 = R.makeRebelPolity({ id: 'x', type, name: '自定义名' });
    eq(p2.name, '自定义名', '自定义显示名');
    const list = [p, { id: 'a', name: '正常国', color: '#123456' }, { id: 'b', hidden: true }];
    eq(R.visiblePolities(list).map((x) => x.id).join(','), 'a', '正常列表只留可见');
    eq(R.hiddenPolities(list).length, 2, '隐藏势力计数');
    assert(R.isHiddenPolity(p) && R.isRebelPolity(p), '判据');
    assert(!R.isHiddenPolity(list[1]) && !R.isRebelPolity(list[1]), '正常势力不算叛军');
    return '近似黑 #1e1e1e / hidden / rebel / rebelType / visible 过滤';
  });

  check('r3 敌对口径：不同叛军类型默认互相敌对（同类型不算）', () => {
    eq(R.areRebelTypesHostile('religious_lollard', 'noble_royalist'), true, '不同类型敌对');
    eq(R.areRebelTypesHostile('religious_lollard', 'religious_lollard'), false, '同类型不敌对');
    eq(R.areRebelTypesHostile('', 'x'), false, '空类型不算');
    const a = { hidden: true, rebel: true, rebelType: 'a' };
    const b = { hidden: true, rebel: true, rebelType: 'b' };
    const c = { hidden: true, rebel: true, rebelType: 'a' };
    eq(R.areRebelFactionsHostile(a, b), true, '两支异类叛军敌对');
    eq(R.areRebelFactionsHostile(a, c), false, '同类不敌对');
    eq(R.areRebelFactionsHostile(a, { id: 'normal' }), false, '普通势力不是叛军');
    return '不同叛军类型 → 敌对';
  });

  check('r4 可见性纯函数：标签不出字 / 颜色强制黑 / 谱系不进 / 摘要不计', () => {
    const rebel = { id: 'R', name: '胡斯派叛军', color: '#ff00ff', hidden: true, rebel: true, rebelType: 'religious_hussite' };
    eq(PL.labelTextFor(rebel, 'polity'), '', '隐藏叛军不出地图标签');
    eq(PL.labelTextFor(rebel, 'abbr'), '', '隐藏叛军不出简称');
    eq(PL.labelTextFor({ name: '正常国' }, 'polity'), '正常国', '正常势力照常出字');
    const sc = { polities: [{ id: 'A', name: '甲', color: '#111111' }, rebel], ownership: { p1: 'A', p2: 'R' } };
    eq(TL.polityColor(sc, 'R'), '#1e1e1e', '隐藏叛军取色强制用 Rebels.txt 色');
    eq(TL.polityColor(sc, 'A'), '#111111', '正常势力取色不变');
    const s0 = { id: 's0', order: 1, polities: [{ id: 'A', name: '甲', color: '#111' }, { id: 'B', name: '乙', color: '#222' }], ownership: { p1: 'A', p2: 'B' } };
    const s1 = { id: 's1', order: 2, polities: [{ id: 'A', name: '甲', color: '#111' }, rebel], ownership: { p1: 'A', p2: 'R' } };
    const { lineageOf } = TL.computeLineage([s0, s1]);
    assert(!Object.prototype.hasOwnProperty.call(lineageOf[1], 'R'), '隐藏叛军不应进入谱系表');
    assert(lineageOf[1].A !== undefined, '正常势力谱系不能一起丢');
    eq(SG.scenarioMetaText(sc), '1 势力 · 2 省', '摘要只数正常势力');
    // EU4 斜线占领模式（2026-12-26 用户退回“地图涂黑”后的正确口径）：
    // 隐藏叛军控制省的底色仍是**原拥有者**（旧主），占领色只以斜线叠在上面；
    // 只有非 EU4 模式才显示当前隐藏持有者。整省涂黑是错的。
    const tl = {
      scenarios: [
        { id: 's0', order: 1, polities: [{ id: 'A', name: '甲', color: '#111111' }], ownership: { p1: 'A' } },
        { id: 's1', order: 2, polities: [{ id: 'A', name: '甲', color: '#111111' }, rebel], ownership: { p1: 'R' },
          changeEvents: { p1: [{ y: 250, m: 6, d: 1, owner: 'R' }] } },
      ],
      years: [{ start: 100, end: 200 }, { start: 200, end: 300 }],
      eraChg: [{ byProvince: {} }, { byProvince: { p1: [{ provinceId: 'p1', y: 250, m: 6, d: 1, owner: 'R' }] } }],
    };
    const eu4Ref = TL.politicalOwnerRef(tl, 1, 'p1', { y: 260, m: 1, d: 1 }, 'eu4');
    eq(eu4Ref.owner, 'A', 'EU4 斜线模式下隐藏叛军省的底色必须是原拥有者（不是整省黑）');
    const offRef = TL.politicalOwnerRef(tl, 1, 'p1', { y: 260, m: 1, d: 1 }, 'off');
    eq(offRef.owner, 'R', '关掉占领斜线后才显示当前隐藏持有者');
    return 'labelTextFor=”” / 黑 / 谱系跳过 / 摘要 1 势力';
  });

  const out = build();

  check('r5 生成器 R2：首代无叛军；后续有爆发/占领/平叛/互斗/rivalry', () => {
    const e0 = out.eras[0];
    assert(!(e0.polities || []).some((p) => p.hidden || p.rebel), '首代不应有叛军');
    assert(!(e0.timelineEvents || []).some((e) => e.type === 'custom' || e.type === 'rivalry'), '首代不应有叛军事件');
    let hiddenCount = 0; let rebelOwned = 0; let spawnEv = 0; let supEv = 0; let fightEv = 0; let rivalEv = 0;
    let typeRows = 0;
    for (let k = 1; k < out.eras.length; k++) {
      const era = out.eras[k];
      const hidden = (era.polities || []).filter((p) => p.hidden && p.rebel);
      hiddenCount += hidden.length;
      const typeIds = new Set((era.rebelTypes || []).map((t) => t.id));
      typeRows += (era.rebelTypes || []).length;
      for (const p of hidden) {
        eq(p.color, '#1e1e1e', '生成叛军颜色必须是 EU4 Rebels.txt 色');
        eq(p.hidden, true, 'hidden');
        eq(p.rebel, true, 'rebel');
        assert(p.id.startsWith('cellpol_rebel_'), `叛军 id 形状：${p.id}`);
        assert(p.rebelType && typeIds.has(p.rebelType), `叛军类型不在本代 rebelTypes：${p.id}/${p.rebelType}`);
        assert(!('army' in p) && !('siege' in p), '不建军队/围城字段');
      }
      const ownerHidden = new Set(hidden.map((p) => p.id));
      for (const owner of Object.values(era.ownership || {})) {
        if (ownerHidden.has(owner)) rebelOwned += 1;
      }
      const evs = era.timelineEvents || [];
      for (const ev of evs) {
        assert(EL.EVENT_TYPE_LIST.includes(ev.type), `用了账本之外的事件类型：${ev.type}`);
        if (ev.type === 'custom' && /爆发/.test(ev.title || '')) spawnEv += 1;
        if (ev.type === 'war' && /平叛/.test(ev.title || '')) supEv += 1;
        if (ev.type === 'war' && /叛军互斗/.test(ev.title || '')) fightEv += 1;
        if (ev.type === 'rivalry' && /异类叛军/.test(ev.title || '')) rivalEv += 1;
      }
      // 账本注释：叛军易主都有原因/叙述
      for (const list of Object.values(era.changeEvents || {})) {
        for (const ev of list) {
          if (ownerHidden.has(ev.owner)) assert(typeof ev.note === 'string' && ev.note.length > 0, '叛军易主缺 note');
        }
      }
    }
    assert(hiddenCount > 0, '生成器没有任何隐藏叛军');
    assert(rebelOwned > 0, '没有任何省归叛军控制（没有黑色省）');
    assert(spawnEv > 0, '没有叛军爆发事件');
    assert(supEv > 0, '没有平叛事件');
    assert(fightEv > 0, '没有叛军互斗事件');
    assert(rivalEv > 0, '没有异类叛军敌对关系（rivalry）');
    assert(typeRows > 0, '没有 rebelTypes 数据');
    // 最后一代必须有叛军占省（黑省可被看见）
    const last = out.eras[out.eras.length - 1];
    const lastHidden = new Set((last.polities || []).filter((p) => p.hidden).map((p) => p.id));
    assert(Object.values(last.ownership || {}).some((o) => lastHidden.has(o)), '最后一代没有叛军占省');
    return `隐藏 ${hiddenCount} / 黑省 ${rebelOwned} / 爆发 ${spawnEv} / 平叛 ${supEv} / 互斗 ${fightEv} / 敌对 ${rivalEv}`;
  });

  check('r6 确定性 + 开关：同 rebelSeed 逐字节相同；关掉时零叛军', () => {
    const a = JSON.stringify(build());
    const b = JSON.stringify(build());
    eq(a, b, '同输入同 rebelSeed 必须逐字节相同');
    const c = JSON.stringify(build({ rebelSeed: 778 }));
    assert(c !== a, '换 rebelSeed 叛军结果应变化');
    const off = build({ rebelFactionsPerEra: 0 });
    for (const era of off.eras) {
      assert(!(era.polities || []).some((p) => p.hidden || p.rebel), '关掉叛军后不应有隐藏势力');
      assert(!(era.timelineEvents || []).some((e) => e.type === 'custom' || e.type === 'rivalry'), '关掉叛军后不应有叛军事件');
    }
    return `${a.length} chars 稳定；开关可关`;
  });

  check('r7 账本干净：findConflicts 0 error/0 warning；隐藏 owner 都在 polities', () => {
    let checked = 0;
    for (const era of out.eras) {
      const sc = {
        id: `s${era.start}`, ownerKey: 'm', name: `s${era.start}`,
        era: { startYear: String(era.start), endYear: String(era.end) },
        polities: era.polities, ownership: era.ownership,
        changeEvents: era.changeEvents || {}, timelineEvents: era.timelineEvents || [],
      };
      const res = EL.findConflicts(sc.timelineEvents, { polities: sc.polities, era: sc.era });
      assert(!res.errors.length, `era${era.start} errors：${JSON.stringify(res.errors).slice(0, 200)}`);
      assert(!res.warnings.length, `era${era.start} warnings：${JSON.stringify(res.warnings).slice(0, 240)}`);
      const ids = new Set((era.polities || []).map((p) => p.id));
      for (const owner of Object.values(era.ownership || {})) assert(ids.has(owner), `owner 不在 polities：${owner}`);
      checked += 1;
    }
    return `${checked} 代 0 error / 0 warning`;
  });

  check('r8 源码闸门：正常列表/谱系/外交/图例/标签过滤 hidden；store 接 R2 参数与写口', () => {
    const map = read('components/ScenarioMap.vue');
    assert(/v-for="polity in \(selectedScenario\.polities \|\| \[\]\)\.filter\(\(p\) => p && !p\.hidden && !p\.rebel\)"/.test(map),
      'ScenarioMap 势力色板没过滤 hidden 叛军');
    assert(/find\(\(p\) => p\.id === owner && !p\.hidden && !p\.rebel\)/.test(map), 'ScenarioMap 吸管没过滤隐藏叛军');
    const dip = read('components/DiplomacyPanel.vue');
    assert(/const polities = computed\(\(\) => .*!p\.hidden && !p\.rebel/.test(dip), 'DiplomacyPanel 没过滤隐藏叛军');
    const lin = read('components/ScenarioLineagePanel.vue');
    assert(/\.filter\(\(p\) => !p\.hidden && !p\.rebel && \(g\[p\.id\] \|\| \[\]\)\.length > 0\)/.test(lin),
      'ScenarioLineagePanel 谱系列表没过滤隐藏叛军');
    const exp = read('composables/useScenarioExport.js');
    assert(/const rows = \(s\.polities \|\| \[\]\)\.filter\(\(p\) => p && p\.id && !p\.hidden && !p\.rebel\)/.test(exp),
      '导出图例没过滤隐藏叛军');
    assert(/import \{ isHiddenPolity \} from '\.\/rebelFactions\.js'/.test(read('utils/polityLabels.js'))
      && /isHiddenPolity\(polity\)/.test(read('utils/polityLabels.js')), '标签层没过滤隐藏叛军');
    assert(/import \{ isHiddenPolity, REBEL_COLOR \} from '\.\/rebelFactions\.js'/.test(read('utils/scenarioTimeline.js'))
      && /filter\(isHiddenPolity\)/.test(read('utils/scenarioTimeline.js')), '谱系/取色层没过滤隐藏叛军');
    const store = read('store/geodataModules/scenarioEditing.js');
    assert(/rebelSeed:\s*seed \+ 29/.test(store) && /rebelTypes:\s*Array\.isArray\(sc\?\.rebelTypes\)/.test(store),
      'generateCellsProvinces 没把叛军类型/种子传给历史层');
    assert(/function addRebelType\(/.test(store) && /function addRebelFaction\(/.test(store),
      'store 缺自定义叛军类型/势力写口');
    assert(/addRebelType, addRebelFaction,/.test(store), 'store 没导出叛军写口');
    return '色板/吸管/外交/谱系/图例/标签/谱系计算/摘要/store 全接';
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
