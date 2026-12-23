#!/usr/bin/env node
/**
 * Node 单元测试：落库的河不得“整条在海里”（2026-12-15）
 *
 * 用户原话（2026-12-14 22:26）：「生成在海里的河不该出现」。
 * 渲染层已挡（`features.js` 的 `res.dropped` → 不画，`358ca57`）；这里守**数据侧**：
 * `toStoredRivers()` 在 clip 之后还有 snapRiverTails / weldRiverJunctions —— 它们会把残段
 * 往邻居河上拉，掩膜边界一抖就可能把一条整条在水里的河抱回来（本项目实测 `river_gen_818`）。
 * 所以落库前按同一个 `isLand` 再筛一次：一个点都不在陆上的河不存。
 *
 * 用法：node scripts/tests/unit/test_river_sea_drop.js
 */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');

const UTILS = path.resolve(__dirname, '..', '..', '..', 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

function river(id, pts) {
  return { id, name: '', points: pts.map(([x, y]) => ({ x, y })), width: 0.5, discharge: 100, flow: 100 };
}

async function main() {
  const R = await import(pathToFileURL(path.join(UTILS, 'fmg', 'rivers.js')).href);
  assert(typeof R.toStoredRivers === 'function', 'fmg/rivers.js 没导出 toStoredRivers');

  // 陆地 = x < 50；x >= 50 是“海”
  const isLand = (x, y) => x < 50;
  const seaRiver = river('sea1', [[60, 10], [70, 12], [80, 14]]);      // 整条在海里
  const landRiver = river('land1', [[10, 10], [30, 12], [40, 14]]);    // 整条在陆上
  const mouthRiver = river('mouth1', [[30, 20], [45, 20], [55, 20]]);  // 河口咬进海一点

  check('① 整条在海里的河落库时被丢掉，陆上/河口河保留', () => {
    const out = R.toStoredRivers({ rivers: [seaRiver, landRiver, mouthRiver] }, { isLand });
    const ids = out.map((r) => r.id);
    // 落库 id 统一加前缀 `river_gen_`（toStoredRivers 的口径，不是本用例的约定）
    assert(ids.includes('river_gen_land1'), `陆上的河被误丢（实际 ${ids.join(',')}）`);
    assert(!ids.includes('river_gen_sea1'), '整条在海里的河仍然落库了');
    assert(ids.includes('river_gen_mouth1'), '河口那条应保留（夹在岸上，不能整条丢）');
    return `留下 ${ids.join(',')}`;
  });

  check('② 负向控制：没有 isLand 时不做筛选（老调用点行为不变）', () => {
    const out = R.toStoredRivers({ rivers: [seaRiver, landRiver] });
    assert(out.length === 2, `不传 isLand 时两条都该在，实际 ${out.length}`);
    return '2 条都在';
  });

  check('③ isLand 总是 true 时也不筛（证明 ① 是 isLand 在起作用）', () => {
    const out = R.toStoredRivers({ rivers: [seaRiver] }, { isLand: () => true });
    assert(out.length === 1, 'isLand 恒真时不该丢');
    return '1 条';
  });

  check('④ isLand 抛错 → 当陆（与裁剪同口径：宁可不删）', () => {
    const out = R.toStoredRivers({ rivers: [seaRiver] }, { isLand: () => { throw new Error('boom'); } });
    assert(out.length === 1, 'isLand 抛错时不该把河删掉');
    return '1 条';
  });

  // 2026-12-15 第二步：中段过水也在落库前切开（与渲染层同一份 splitPolylineAtWater）
  const bandLand = (x) => !(x >= 40 && x <= 60);          // 40..60 是一条“水带”
  const crossRiver = river('cross1', [[10, 10], [30, 10], [50, 10], [70, 10], [90, 10]]);

  check('⑤ 中段过水的河落库时切成两段（数据侧也切，导出/搜索不再看到横穿）', () => {
    const out = R.toStoredRivers({ rivers: [crossRiver] }, { isLand: bandLand, midWaterMinRun: 3 });
    assert(out.length === 2, `应切成 2 段，实际 ${out.length} 段`);
    const ids = out.map((r) => r.id).sort();
    assert(ids[0] === 'river_gen_cross1_p1' && ids[1] === 'river_gen_cross1_p2',
      `分段 id 不对：${ids.join(',')}`);
    for (const r of out) {
      for (const p of r.points) assert(bandLand(p.x), `切完仍有水里的点 x=${p.x}`);
    }
    return '2 段（_p1 / _p2），无水里点';
  });

  check('⑥ 负向控制：midWaterMinRun 调到比整条河长 → 不切（证明 ⑤ 是阈值在起作用）', () => {
    const out = R.toStoredRivers({ rivers: [crossRiver] }, { isLand: bandLand, midWaterMinRun: 1000 });
    assert(out.length === 1, `阈值极大时不该切，实际 ${out.length} 段`);
    return '1 段';
  });

  check('⑦ 擦岸（水段 < minRun）不切 → 仍是一条', () => {
    const narrow = (x) => !(x >= 49.5 && x <= 50.5);      // 只有 1 宽的水缝（点距 1，量得 2 世界单位 < minRun 3）
    const graze = river('graze1', [[10, 10], [40, 10], [49, 10], [50, 10], [51, 10], [60, 10], [90, 10]]);
    const out = R.toStoredRivers({ rivers: [graze] }, { isLand: narrow, midWaterMinRun: 3 });
    assert(out.length === 1, `擦岸不该切，实际 ${out.length} 段`);
    return '1 段';
  });

  check('⑧ 默认阈值=1（2026-12-23）：2.9 中段过水要切，0.6 河口咬海保留', () => {
    // 2.9 宽水段 + 细点距：默认 minRun（=1）→ 切；旧的 3 门槛会漏掉（旧示例 3 条河正卡在这）
    const band = (x) => !(x >= 40 && x <= 42.5);
    const fine = river('fine1', [[39.5, 10], [40.2, 10], [41, 10], [41.8, 10], [42.4, 10], [43, 10], [50, 10]]);
    const out = R.toStoredRivers({ rivers: [fine] }, { isLand: band });
    assert(out.length === 2, `2.9 水段默认阈值应切成 2 段，实际 ${out.length}`);
    // 0.6 河口咬海：默认阈值不能切掉（阈值若 ≤0.6 会切）
    const coast = (x) => x <= 40;
    const mouth = river('mouth1', [[30, 10], [39, 10], [40, 10], [40.6, 10]]);
    const out2 = R.toStoredRivers({ rivers: [mouth] }, { isLand: coast });
    assert(out2.length === 1, `0.6 河口不该被切成多段，实际 ${out2.length}`);
    assert(out2[0].points.some((p) => !coast(p.x)), '0.6 河口咬海被切没了');
    return `2.9 → ${out.length} 段；0.6 河口保留 ${out2[0].points.length} 点`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 落库河不得整条在海里 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
