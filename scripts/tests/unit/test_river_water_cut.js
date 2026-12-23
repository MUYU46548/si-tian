#!/usr/bin/env node
/**
 * Node 单元测试：河流**中段**过水要切开（2026-12-14）
 *
 * 背景（用户 2026-12-14：「湖里有河流穿过是什么鬼……哪怕是里海也不该有河流从中间穿过」）：
 * 旧口径 `clipPolylineToCoast` **只裁两端、中段一律保留**（注释写“那是湖”）。但这份数据里
 * 没有湖对象（300 省全是 land），画面上那片水就是海 —— 河横穿海面是错的。
 *
 * 这条用例守三件事：
 *   ① 中段水段 ≥ minRun 必须切开，且两侧切点都往陆侧回缩 pullBack；
 *   ② 贴着岸擦一下（水段 < minRun）**不许**切 —— 否则会出现“河凭空断一节”；
 *   ③ 调用方（`scenario/layers/features.js`）真的用了它（源码闸门，不然测的是没人调的函数）。
 *
 * 用法：node scripts/tests/unit/test_river_water_cut.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const COAST = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'coastline.js');
const FEATURES = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'features.js');
const MISC = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'interaction', 'misc.js');
const MAP = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(read(COAST), 'utf8').toString('base64'));
  const { splitPolylineAtWater } = mod;
  assert(typeof splitPolylineAtWater === 'function', 'coastline.js 没有导出 splitPolylineAtWater');

  // 陆地 = 100x100 的方块；x∈[40,60] 挖成水（“海”），其余是陆
  const isLand = (x, y) => !(x >= 40 && x <= 60 && y >= 0 && y <= 100);
  const line = [];
  for (let x = 10; x <= 90; x += 5) line.push({ x, y: 50 });

  check('① 中段 20 宽的“海”→ 切成两段，切口落在岸线附近且回缩到陆地一侧', () => {
    const pieces = splitPolylineAtWater(line, isLand, { minRun: 6, pullBack: 2 });
    assert(pieces.length === 2, `应切成 2 段，实际 ${pieces.length} 段`);
    const [a, b] = pieces;
    const aEnd = a[a.length - 1];
    const bStart = b[0];
    // 入水口在 x=40 附近（二分有 ~1e-3 容差），回缩 pullBack=2 → 端点应在 [37.9,40.01]（陆侧）
    assert(aEnd.x <= 40.01 && aEnd.x >= 37.9, `入水切口应在 37.9~40（陆侧回缩），实际 ${aEnd.x}`);
    assert(bStart.x >= 59.9 && bStart.x <= 62.01, `出水切口应在 59.9~62（陆侧回缩），实际 ${bStart.x}`);
    // 切完之后，两段里都不该有“水里”的点
    for (const pc of pieces) {
      for (const p of pc) assert(isLand(p.x, p.y), `切完仍有水里的点 x=${p.x}`);
    }
    return `2 段：…→${aEnd.x} ｜ ${bStart.x}→…`;
  });

  check('② 贴着岸擦一下（水段 3 宽 < minRun）→ 不切，仍是一段', () => {
    const narrow = (x, y) => !(x >= 40 && x <= 43 && y >= 0 && y <= 100);
    const pieces = splitPolylineAtWater(line, narrow, { minRun: 6, pullBack: 2 });
    assert(pieces.length === 1, `短擦不该切，实际 ${pieces.length} 段`);
    assert(pieces[0].length === line.length, `短擦应原样保留全部点，实际 ${pieces[0].length}/${line.length}`);
    return `1 段 ${pieces[0].length} 点`;
  });

  check('③ 负向控制：minRun 调到比整条河还长 → 不切（证明 ① 不是恒真）', () => {
    const pieces = splitPolylineAtWater(line, isLand, { minRun: 10000, pullBack: 2 });
    assert(pieces.length === 1, `minRun 极大时不该切，实际 ${pieces.length} 段`);
    return '1 段';
  });

  check('④ 整条都在水里 → 返回空数组（调用方按“丢掉”处理）', () => {
    const allWater = () => false;
    const pieces = splitPolylineAtWater(line, allWater, { minRun: 1, pullBack: 2 });
    assert(pieces.length === 0, `全在水里应返回空，实际 ${pieces.length} 段`);
    return '[]';
  });

  check('⑤ 源码闸门：河流层真的调用了它（不是写了个没人用的函数）', () => {
    const src = read(FEATURES);
    assert(/splitPolylineAtWater\s*\(/.test(src), 'features.js 没有调用 splitPolylineAtWater');
    assert(/coastCut/.test(src), 'features.js 没有记录切段诊断（__RIVER_DRAW__.coastCut）');
    assert(/const minRun = Math\.max\(1, halfW \* 3\)/.test(src),
      'features.js 中段切水默认下限不是 1（2026-12-23：旧示例 2.66~2.97 过水段卡在 3）');
    return '调用 + coastCut 诊断都在';
  });

  check('⑥ 整条在水里的河不画（用户 2026-12-14：“生成在海里的河不该出现”）', () => {
    const src = read(FEATURES);
    // 2026-12-20：逐河处理搬进 buildRiverCurveSteps 的 processRiver（continue 变成 return）；
    // 判据仍要求 dropped 分支当场跳过、不许把这条河 push 进 built。
    assert(/if\s*\(\s*res\.dropped\s*\)\s*\{\s*coastDropped\+\+;\s*(?:continue|return);/.test(src),
      'features.js 里 dropped（整条在水里）没有跳过 —— 那条河会照旧画在海面上');
    assert(!/coastDroppedKept/.test(src), '还留着旧的 coastDroppedKept 口径（画着不删）');
    return 'dropped → 不画';
  });

  check('⑦ 导入河（.map / 非 river_ 前缀）也切中段：getDisplayRivers 调用了它（2026-12-23）', () => {
    const src = read(MISC);
    assert(/function getDisplayRivers/.test(src), 'misc.js 缺 getDisplayRivers');
    assert(/splitPolylineAtWater\s*\(/.test(src), 'getDisplayRivers 没调用 splitPolylineAtWater（中段仍横穿湖/海）');
    assert(/minRun:\s*1,\s*pullBack:\s*MOUTH_PULLBACK/.test(src),
      '导入河中段切水口径不是 minRun 1 + MOUTH_PULLBACK');
    // 2026-12-23 河宽语义：拆段要按整条原河的 width series 取样，不能拆完各自从源头重算
    assert(/riverWidthSeries\s*\(r,\s*src\)/.test(src), '导入河拆段没按整条原河取 widths');
    assert(/pieceObj\.widths\s*=\s*ws/.test(src), '导入河拆段没把取样的 widths 写到分段');
    const map = read(MAP);
    assert(/createMiscActions\(\{[\s\S]{0,4000}?riverWidthSeries,/.test(map),
      'ScenarioMap 没把 riverWidthSeries 传给 createMiscActions');
    return '导入河也切中段';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 河道中段过水切分 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
