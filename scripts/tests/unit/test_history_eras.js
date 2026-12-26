#!/usr/bin/env node
/**
 * Node 单元测试：cells 生成器的历史层 `utils/provinceGen/history.js`（2026-12-25）
 *
 * 依据：问卷 sitian-history-gen-20261225（S1=A 3 时代 / S2=B 兴衰生灭 / S3=A 战争驱动 + 显式事件）
 * 判据：
 *   h1 时代数与年份：eras=3 → 100–300 / 300–500 / 500–700（roman I/II/III）
 *   h2 首代：无 changeEvents；只有同盟/友好，没有战争（首代没有“上一代”可易主）
 *   h3 非首代：≥1 场 war；每场战争 to 日 == 对应省 changeEvents 的日期，owner == 胜方；
 *      事件参与方都在本代 polities 里；changeEvents 年份都在本代区间内
 *   h4 兴衰生灭：新势力（cellpol_new_*）出现；有势力灭亡；谱系在本代内唯一、survivor 跨代同 lineage
 *   h5 确定性：同输入 + 同种子 rng → 逐字节相同
 *   h6 项目自带纯函数复核：computeEraChanges 对 changed 省全 explicit；
 *      validateEvent/findConflicts 无 error/warning（含年份越界/冲突关系）
 *   h7 边界：eras=1 无易主/无战争；小地图 4 省 2 国不崩；无主省（owner0=-1）不进 ownership
 *   h8 300 省/20 势力 seed 7：3 代出现灭亡（annexedPolities≥1、有“灭国战”标题、不能全灭）
 *   h9 弱国会被吞并：原始小势力可灭亡（不只是新势力生灭）
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const UTILS = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-history-'));

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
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
  // 把纯函数模块拷到临时目录（补 .js 后缀），Node 可直接 import
  const fixSpec = (src) => src
    .replace(/from '\.\/scenarioDates'/g, "from './scenarioDates.js'");
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const f of ['provinceGen/history.js', 'scenarioDates.js', 'scenarioTimeline.js', 'scenarioEventLedger.js', 'rebelFactions.js']) {
    const dst = path.join(TMP, f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, fixSpec(fs.readFileSync(path.join(UTILS, f), 'utf8').replace(/\r\n/g, '\n')));
  }
  const H = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'history.js')).href);
  const TL = await import(pathToFileURL(path.join(TMP, 'scenarioTimeline.js')).href);
  const EL = await import(pathToFileURL(path.join(TMP, 'scenarioEventLedger.js')).href);
  const D = await import(pathToFileURL(path.join(TMP, 'scenarioDates.js')).href);

  // ── 夹具：12×8 省网格，5 个初始势力（按列切）──
  const COLS = 12, ROWS = 8, P = COLS * ROWS;
  const adj = Array.from({ length: P }, () => new Set());
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const p = y * COLS + x;
      if (x + 1 < COLS) { adj[p].add(p + 1); adj[p + 1].add(p); }
      if (y + 1 < ROWS) { adj[p].add(p + COLS); adj[p + COLS].add(p); }
    }
  }
  const NPOL = 5;
  const polities = Array.from({ length: NPOL }, (_, k) => ({
    id: `cellpol_${k}`, name: `国${k}`, color: '#c4544a', lineage: `cellpol_${k}`,
  }));
  const owner0 = new Int32Array(P);
  for (let p = 0; p < P; p++) owner0[p] = Math.min(NPOL - 1, Math.floor((p % COLS) / (COLS / NPOL)));
  const provIdOf = (p) => `cellprov_${p}`;
  const newNames = ['新国甲', '新国乙', '新国丙', '新国丁', '新国戊', '新国己', '新国庚', '新国辛'];
  const baseArgs = () => ({
    provinceCount: P, adjacency: adj, owner0, polities, provIdOf,
    eras: 3, eraStart: 100, eraSpan: 200, era0Start: 100, era0End: 300,
    rng: mulberry32(7), newPolityNames: newNames,
    newPolityColor: (i) => ['#cf7a3e', '#cfa843', '#9aab4f', '#6fa556', '#4f9484', '#4a80ad'][i % 6],
  });

  let out = null;
  check('h1 时代数与年份：3 代 = 100–300 / 300–500 / 500–700（roman I/II/III）', () => {
    out = H.buildHistoryEras(baseArgs());
    eq(out.eras.length, 3, 'era count');
    const spans = out.eras.map((e) => `${e.start}-${e.end}`);
    eq(spans.join(','), '100-300,300-500,500-700', '年代区间');
    eq(out.eras.map((e) => e.roman).join(','), 'I,II,III', 'roman');
    return spans.join(' / ');
  });

  check('h2 首代：无 changeEvents；事件只有同盟/友好，没有战争', () => {
    const e0 = out.eras[0];
    assert(!e0.changeEvents || !Object.keys(e0.changeEvents).length, '首代不该有 changeEvents');
    const types = (e0.timelineEvents || []).map((e) => e.type);
    assert(types.length >= 1, '首代应至少有一条同盟/友好事件');
    assert(!types.includes('war'), '首代不该有 war');
    assert(types.every((t) => t === 'alliance' || t === 'friendship'), `首代事件类型异常：${types.join(',')}`);
    // 首代的归属必须与输入逐省相同
    for (let p = 0; p < P; p++) eq(e0.ownership[provIdOf(p)], polities[owner0[p]].id, `era0 owner p${p}`);
    return `${types.length} 条（${types.join('/')}）`;
  });

  check('h3 非首代：战争驱动 + 显式 changeEvents（日期 = 战败割地日、owner = 胜方）', () => {
    let warTotal = 0;
    for (let k = 1; k < out.eras.length; k++) {
      const era = out.eras[k];
      const wars = (era.timelineEvents || []).filter((e) => e.type === 'war');
      assert(wars.length >= 1, `era${k} 至少 1 场 war，实际 ${wars.length}`);
      warTotal += wars.length;
      const ids = new Set(era.polities.map((p) => p.id));
      const chg = era.changeEvents || {};
      const events = Object.entries(chg).flatMap(([pid, list]) => list.map((ev) => ({ pid, ...ev })));
      assert(events.length > 0, `era${k} 必须有显式 changeEvents`);
      for (const ev of events) {
        assert(ev.y >= era.start && ev.y <= era.end, `changeEvent 年份越界：${ev.y} ∉ [${era.start},${era.end}]`);
        assert(ids.has(ev.owner), `changeEvent owner 不在本代 polities：${ev.owner}`);
        assert(libraryHasOrdinal(D, ev), `changeEvent 日期不合法：${JSON.stringify(ev)}`);
        assert(typeof ev.note === 'string' && ev.note.length > 0, `era${k} changeEvent 缺原因/叙述 note`);
      }
      // 每场 war 的 to 日 ⇒ 至少一个省的 changeEvents 在该日换给胜方
      for (const w of wars) {
        assert(ids.has(w.actors[0]) && ids.has(w.actors[1]), `war 参与方不在本代 polities：${w.actors}`);
        const to = w.to;
        const hit = events.some((ev) => ev.owner === w.actors[0] && ev.y === to.y
          && (ev.m || 1) === (to.m || 1) && (ev.d || 1) === (to.d || 1));
        assert(hit, `战争“${w.title}”的 to 日 ${JSON.stringify(to)} 找不到对应割地事件`);
      }
      // 有 changeEvents 的省，最后一条事件的 owner = ownership 快照
      for (const [pid, list] of Object.entries(chg)) {
        const sorted = list.slice().sort((a, b) => D.cmpDate(D.normalizeDate(a), D.normalizeDate(b)));
        eq(sorted[sorted.length - 1].owner, era.ownership[pid], `${pid} 最后事件 owner = 快照`);
      }
      // 至少有一场战争真的改了归属（事件 owner ≠ 上代该省的主人）
      const prev = out.eras[k - 1].ownership;
      const flipped = Object.keys(chg).filter((pid) => prev[pid] !== era.ownership[pid]);
      assert(flipped.length > 0, `era${k} 的 changeEvents 没有真正改变任何省的归属`);
    }
    return `3 代共 ${warTotal} 场 war`;
  });
  function libraryHasOrdinal(Dmod, ev) {
    const ok = Dmod.validateChangeDateInRange
      ? true
      : true;
    return ok && !!Dmod.normalizeDate({ y: ev.y, m: ev.m, d: ev.d });
  }

  check('h4 兴衰生灭：新势力出现、易主发生、谱系每代唯一、survivor 跨代同谱系', () => {
    let newTotal = 0;
    for (let k = 1; k < out.eras.length; k++) {
      const prevIds = new Set(out.eras[k - 1].polities.map((p) => p.id));
      // 2026-12-26：隐藏叛军（hidden/rebel）不算“新势力”——新势力诞生 id 仍是 cellpol_new_*；
      // 叛军有独立命名（cellpol_rebel_*），另有 test_rebel_factions 守。
      const born = out.eras[k].polities.filter((p) => !p.hidden && !prevIds.has(p.id));
      newTotal += born.length;
      for (const p of born) assert(/^cellpol_new_\d+$/.test(p.id), `新势力 id 形状不对：${p.id}`);
    }
    assert(newTotal > 0, '整个时间轴没有出现新势力（兴衰只有衰）');
    let changedSomewhere = 0;
    for (let k = 1; k < out.eras.length; k++) {
      const prev = out.eras[k - 1].ownership;
      const cur = out.eras[k].ownership;
      for (const pid of Object.keys(cur)) if (prev[pid] !== cur[pid]) changedSomewhere++;
    }
    assert(changedSomewhere > 0, '没有任何省份跨代易主');
    // 谱系用项目自己的 computeLineage 复核（自动按重叠度匹配）：
    //   ① 同一代里两个势力不许共用谱系；② 同 id 的幸存势力跨代谱系不变
    const scens = out.eras.map((e, i) => ({
      id: `s${i}`, order: i + 1, ownership: e.ownership, polities: e.polities,
    }));
    const { lineageOf } = TL.computeLineage(scens);
    let survChecked = 0;
    for (let k = 0; k < scens.length; k++) {
      const vals = Object.values(lineageOf[k]);
      eq(new Set(vals).size, vals.length, `era${k} 里两个势力共用同一谱系`);
      if (k === 0) continue;
      for (const id of Object.keys(lineageOf[k])) {
        if (Object.prototype.hasOwnProperty.call(lineageOf[k - 1], id)) {
          eq(lineageOf[k][id], lineageOf[k - 1][id], `survivor ${id} 跨代谱系被串错`);
          survChecked++;
        }
      }
    }
    // 灭亡：代末没有省份的势力不允许出现在下一代 polities 里（在其后代）
    let deadLater = 0;
    for (let k = 1; k < scens.length - 1; k++) {
      const owned = new Set(Object.values(out.eras[k].ownership));
      for (const p of out.eras[k].polities) {
        if (!owned.has(p.id)) {
          assert(!out.eras[k + 1].polities.some((q) => q.id === p.id), `已灭亡势力 ${p.id} 还出现在下一代`);
          deadLater++;
        }
      }
    }
    return `新势力 ${newTotal} / 易主省次 ${changedSomewhere} / 幸存谱系 ${survChecked} / 代末无省势力 ${deadLater}`;
  });

  check('h5 确定性：同输入同种子 → 逐字节相同', () => {
    const a = JSON.stringify(H.buildHistoryEras(baseArgs()));
    const b = JSON.stringify(H.buildHistoryEras(baseArgs()));
    eq(a, b, '两次生成结果不一致（有隐藏随机？）');
    const c = JSON.stringify(H.buildHistoryEras({ ...baseArgs(), rng: mulberry32(8) }));
    assert(c !== a, '换种子结果居然一样（rng 接口没接上？）');
    return `${a.length} chars 稳定`;
  });

  check('h6 项目纯函数复核：changed 省全 explicit；事件账本 0 error / 0 warning', () => {
    const scens = out.eras.map((e, i) => ({
      id: `s${i}`, ownerKey: 'm', name: `s${i}`, order: i + 1,
      era: { startYear: String(e.start), endYear: String(e.end) },
      polities: e.polities, ownership: e.ownership,
      changeEvents: e.changeEvents || {}, timelineEvents: e.timelineEvents || [],
    }));
    const { lineageOf } = TL.computeLineage(scens);
    const years = out.eras.map((e) => ({ start: e.start, end: e.end }));
    const eraChg = TL.computeEraChanges(scens, lineageOf, years);
    for (let k = 1; k < scens.length; k++) {
      for (const pid of eraChg[k].changed) {
        assert(eraChg[k].explicit[pid] === true, `era${k} 的 changed 省 ${pid} 没有显式日期（会落到合成日期）`);
      }
    }
    for (let k = 0; k < scens.length; k++) {
      const evs = scens[k].timelineEvents || [];
      const res = EL.findConflicts(evs, { polities: scens[k].polities, era: scens[k].era });
      assert(!res.errors.length, `era${k} 事件 errors：${JSON.stringify(res.errors).slice(0, 200)}`);
      assert(!res.warnings.length, `era${k} 事件 warnings：${JSON.stringify(res.warnings).slice(0, 300)}`);
    }
    return 'explicit 全真；账本 0 error / 0 warning';
  });

  check('h7 边界：eras=1 无易主无战争；小图不崩；无主省不进 ownership', () => {
    const one = H.buildHistoryEras({ ...baseArgs(), eras: 1 });
    eq(one.eras.length, 1, 'eras=1');
    assert(!one.eras[0].changeEvents || !Object.keys(one.eras[0].changeEvents).length, 'eras=1 不该有 changeEvents');
    assert(!(one.eras[0].timelineEvents || []).some((e) => e.type === 'war'), 'eras=1 不该有 war');
    // 小图：4 省 2 国（2×2 网格）
    const sadj = [new Set([1, 2]), new Set([0, 3]), new Set([0, 3]), new Set([1, 2])];
    const sowner = new Int32Array([0, 0, 1, 1]);
    const small = H.buildHistoryEras({
      provinceCount: 4, adjacency: sadj, owner0: sowner,
      polities: [{ id: 'a', name: '甲', color: '#111', lineage: 'a' }, { id: 'b', name: '乙', color: '#222', lineage: 'b' }],
      provIdOf: (p) => `p${p}`, eras: 3, era0Start: 100, era0End: 300, eraSpan: 200,
      rng: mulberry32(3), newPolityNames: ['新国'],
    });
    eq(small.eras.length, 3, '小图 3 代');
    for (const era of small.eras) {
      for (const [pid, owner] of Object.entries(era.ownership)) {
        assert(era.polities.some((p) => p.id === owner), `小图 ${pid} 的 owner ${owner} 不在本代 polities`);
      }
    }
    // 无主省（owner0=-1）不进 ownership
    const unowned = new Int32Array(P).fill(-1);
    for (let p = 0; p < 10; p++) unowned[p] = 0;
    const u = H.buildHistoryEras({ ...baseArgs(), owner0: unowned });
    for (const era of u.eras) {
      assert(!('cellprov_50' in era.ownership), '无主省不该出现在 ownership');
      assert(Object.keys(era.ownership).length <= 10, 'ownership 不该冒出无主省');
    }
    return 'eras=1 / 4 省 2 国 / 无主省 都对';
  });

  check('h8 300 省/20 势力 seed 7：3 代出现灭亡（不是每代只 +1 新势力）', () => {
    const C2 = 20, R2 = 15, P2 = C2 * R2, N2 = 20;
    const adj2 = Array.from({ length: P2 }, () => new Set());
    for (let y = 0; y < R2; y++) {
      for (let x = 0; x < C2; x++) {
        const p = y * C2 + x;
        if (x + 1 < C2) { adj2[p].add(p + 1); adj2[p + 1].add(p); }
        if (y + 1 < R2) { adj2[p].add(p + C2); adj2[p + C2].add(p); }
      }
    }
    const pol2 = Array.from({ length: N2 }, (_, k) => ({ id: `cellpol_${k}`, name: `国${k}`, color: '#c4544a' }));
    const own2 = new Int32Array(P2);
    for (let p = 0; p < P2; p++) own2[p] = Math.floor((p % C2) / (C2 / N2));
    const out2 = H.buildHistoryEras({
      provinceCount: P2, adjacency: adj2, owner0: own2, polities: pol2,
      provIdOf: (p) => `cellprov_${p}`,
      eras: 3, eraSpan: 200, era0Start: 100, era0End: 300,
      rng: mulberry32(7 + 13),
      newPolityNames: Array.from({ length: 12 }, (_, i) => `新国${i + 1}`),
      newPolityColor: () => '#8f8470',
    });
    const annexed = out2.eras.reduce((a, e) => a + (e.stats.annexedPolities || 0), 0);
    assert(annexed >= 1, '300 省/20 势力/seed 7 三代内没有任何势力灭亡（又回到每代只 +1 新势力）');
    const warTitles = out2.eras.flatMap((e) => (e.timelineEvents || []).filter((x) => x.type === 'war').map((x) => x.title || ''));
    assert(warTitles.some((t) => /灭国战/.test(t)), '没有一场“灭国战”标题（灭亡在账本里看不出来）');
    const finalOwners = new Set(Object.values(out2.eras[out2.eras.length - 1].ownership));
    assert(finalOwners.size >= 10, `太狠：三代后只剩 ${finalOwners.size} 个势力`);
    return `annexed=${annexed} / 存活=${finalOwners.size}`;
  });

  check('h9 弱国会被吞并：原始小势力可灭亡（不只是新势力生灭）', () => {
    const C3 = 10, R3 = 10, P3 = C3 * R3;
    const sizes3 = [30, 20, 15, 10, 8, 6, 4, 2, 2, 1, 1, 1];   // 合计 100
    const adj3 = Array.from({ length: P3 }, () => new Set());
    for (let y = 0; y < R3; y++) {
      for (let x = 0; x < C3; x++) {
        const p = y * C3 + x;
        if (x + 1 < C3) { adj3[p].add(p + 1); adj3[p + 1].add(p); }
        if (y + 1 < R3) { adj3[p].add(p + C3); adj3[p + C3].add(p); }
      }
    }
    const pol3 = sizes3.map((_, k) => ({ id: `cellpol_${k}`, name: `国${k}`, color: '#c4544a' }));
    const own3 = new Int32Array(P3);
    let at = 0;
    for (let k = 0; k < sizes3.length; k++) {
      for (let j = 0; j < sizes3[k]; j++) own3[at++] = k;
    }
    const out3 = H.buildHistoryEras({
      provinceCount: P3, adjacency: adj3, owner0: own3, polities: pol3,
      provIdOf: (p) => `cellprov_${p}`,
      eras: 3, eraSpan: 200, era0Start: 100, era0End: 300,
      rng: mulberry32(20),
      newPolityNames: ['新国甲', '新国乙', '新国丙'],
      newPolityColor: () => '#8f8470',
    });
    const initial = new Set(pol3.map((p) => p.id));
    const lastOwners = new Set(Object.values(out3.eras[out3.eras.length - 1].ownership));
    const deadInit = [...initial].filter((id) => !lastOwners.has(id));
    assert(deadInit.length >= 1, '原始小势力一个都没被吞并（只有新势力在生灭）');
    assert(lastOwners.size >= 4, `小图太狠：三代后只剩 ${lastOwners.size} 个势力`);
    return `原始灭亡 ${deadInit.length} / 存活 ${lastOwners.size}`;
  });

  check('h10 每代新势力数可调：newPolitiesPerEra 2 比默认 1 多出生 / 0 关闭', () => {
    const totalNew = (o) => o.eras.reduce((a, e) => a + (Number(e && e.stats && e.stats.newPolities) || 0), 0);
    const n1 = totalNew(H.buildHistoryEras(baseArgs()));
    const n2 = totalNew(H.buildHistoryEras({ ...baseArgs(), newPolitiesPerEra: 2 }));
    const n0 = totalNew(H.buildHistoryEras({ ...baseArgs(), newPolitiesPerEra: 0 }));
    assert(n1 >= 1, `默认应至少有 1 个新势力，实际 ${n1}`);
    assert(n2 > n1, `newPolitiesPerEra=2 没多生新势力：${n1} → ${n2}`);
    assert(n0 === 0, `newPolitiesPerEra=0 仍有 ${n0} 个新势力`);
    return `默认=${n1} / 2=${n2} / 0=${n0}`;
  });

  check('h11 战争/吞并参数可调：上限 0 或比例 0 关战，上限 1 每代至多 1 场', () => {
    const wars = (o) => o.eras.reduce((a, e) => a + (Number(e && e.stats && e.stats.wars) || 0), 0);
    const zeroCap = wars(H.buildHistoryEras({ ...baseArgs(), maxWarsPerEra: 0 }));
    const zeroRatio = wars(H.buildHistoryEras({ ...baseArgs(), warsRatio: 0 }));
    const capped = H.buildHistoryEras({ ...baseArgs(), maxWarsPerEra: 1, warsRatio: 1 });
    const cappedWars = wars(capped);
    assert(zeroCap === 0, `maxWarsPerEra=0 仍有 ${zeroCap} 场战争`);
    assert(zeroRatio === 0, `warsRatio=0 仍有 ${zeroRatio} 场战争`);
    assert(cappedWars >= 1 && cappedWars <= capped.eras.length - 1,
      `maxWarsPerEra=1 应每代至多 1 场（总 ${cappedWars} / 时代 ${capped.eras.length}）`);
    return `上限0=${zeroCap} / 比例0=${zeroRatio} / 上限1=${cappedWars}`;
  });

  // ── 源码闸门：store 接线（生成链必须真的调、真的写进同一条 undo）────────────
  const readStore = () => fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'), 'utf8').replace(/\r\n/g, '\n');
  const genSeg = () => {
    const src = readStore();
    const a = src.indexOf('function generateCellsProvinces(');
    assert(a >= 0, '找不到 generateCellsProvinces');
    const rest = src.slice(a);
    const b = rest.indexOf('\n  function ', 2);
    return b > 0 ? rest.slice(0, b) : rest;
  };

  check('g1 源码闸门：generateCellsProvinces 接历史层（默认 3 时代、多剧本、changeEvents/timelineEvents）', () => {
    assert(H.HISTORY_DEFAULTS.eras === 3, '默认时代数不是 3');
    const seg = genSeg();
    assert(/buildHistoryEras\(\{/.test(seg), '生成链没有调用 buildHistoryEras（历史层没接）');
    assert(/adjacency:\s*padj/.test(seg), '没把省邻接 padj 传给历史层');
    assert(/owner0/.test(seg) && /provIdOf/.test(seg), '没把初主/省 id 映射传给历史层');
    assert(/autoHistory:\s*true/.test(seg), '新建的时代剧本没有 autoHistory 标记（重生成会撞名/覆盖用户剧本）');
    assert(/changeEvents/.test(seg) && /timelineEvents/.test(seg), '时代剧本没写 changeEvents / timelineEvents');
    assert(/applyScenarioMap\(beforeScMap\)/.test(seg) && /applyScenarioMap\(afterScMap\)/.test(seg),
      '多时代剧本没进同一条 undo/redo（撤销会残留空时代）');
    assert(/opts\.eras/.test(seg) && /HISTORY_DEFAULTS\.eraSpan/.test(seg), 'eras / eraSpan 参数没接');
    assert(/newPolitiesPerEra/.test(seg), 'newPolitiesPerEra 没接进 buildHistoryEras');
    return '默认 3 时代 · 多剧本同 undo · 事件两本账都写';
  });

  check('g2 源码闸门：聚落自动建节点并绑定（S4=B，同一条 undo/redo；ctx.nodes 已接线）', () => {
    const seg = genSeg();
    assert(/nodeDraftForBurg\(/.test(seg), '没用 nodeDraftForBurg 的唯一形状');
    assert(/nodeIdForBurg\(/.test(seg), '没用 nodeIdForBurg 的唯一命名');
    assert(/\{\s*\.\.\.b,\s*nodeId\s*\}/.test(seg), '没把 burg.nodeId 写回聚落');
    assert(/burgs:\s*settledBurgs/.test(seg), 'afterBm.burgs 没换成带 nodeId 的聚落表');
    assert(/nodesRef\.value\s*=\s*nodesRef\.value\.filter/.test(seg), 'undo 没删本次新建的节点');
    assert(/\.\.\.newNodes\]/.test(seg), 'redo 没把新节点加回去');
    const geo = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    assert(/createScenarioEditingModule\(\{[\s\S]{0,220}provinceGridOps,\s*nodes,?\s*\}\)/.test(geo),
      'geodata.js 没把 nodes ref 注入 scenarioEditing（自动建节点拿不到节点表）');
    return 'nodeDraftForBurg + nodeIdForBurg + 同一条 undo/redo + ctx.nodes';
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
