#!/usr/bin/env node
/**
 * Node 单元测试：**海岸线取「陆地省 / 海省的共边」**（2026-12-10，卡 `96478fc8` P2）
 *
 * 为什么单独立这一条：`getSeaDetail()` 对生成图原来用「高度场海平面等值线」推海岸，
 * 而省界 / 国界走 `renderEdgeIndexFor` 的渲染环 —— 两套几何。本卡要求海岸与省界同源：
 *   · 海岸 = 共边索引里「一侧陆地省、一侧海省」的边；
 *   · 端点必须是 `ringPointsForRender` 的渲染环顶点（与填色 / 省界 / 国界同一条曲线）；
 *   · 改海岸省的几何 → 换 terrain 数组 → 海岸随之重建（不是“改了不动”）。
 *
 * 守七件事：
 *   c1. 有海省 → 能识别；全陆地 → 不算（回落到旧口径）；
 *   c2. 2×2 四象限：只取 陆↔海 两条边，陆↔陆 / 海↔海一条都不取；
 *   c3. 两条海岸边在共用顶点处接成一条链（不是两条各画各的）；
 *   c4. 返回的端点 = 共享环顶点（同源），不是等值线插值点；
 *   c5. 全海 / 无海 → 空数组（调用方回落到 landFeatures → 高度场）；
 *   c6. 四面环海的岛：四条海岸边接成**首尾同点**的闭合链（绘制方不用再 closePath）；
 *   c7. 反例：改陆地省一个顶点 → 原本共边不再重合 → 海岸必须跟着少一条（证明不是缓存死值）。
 *   c8. 没有海省的生成图：陆地省并集边界 = 只属于一个省的边（内部共边一条都不取），
 *       并接成首尾同点的闭环（2026-12-14 P2.1；浅海带改跟它走）；
 *   c9. 有海省时并集只算陆地省（海省的边不混进来）。
 *
 * 用法：node scripts/tests/unit/test_coast_from_provinces.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');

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
const readText = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const coord = (p) => `${p.x},${p.y}`;

async function loadModule() {
  // 与 test_layer_mode.js 同一手法：目录结构照抄源码，只把省略的 `.js` 补上（Vite 能解析、Node 不能）。
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-coast-'));
  fs.mkdirSync(path.join(tmp, 'scenario'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'utils'), { recursive: true });
  const fixSpec = (src) => src.replace(/from '(\.{1,2}\/[^']+)'/g,
    (all, spec) => (spec.endsWith('.js') ? all : `from '${spec}.js'`));
  const files = [
    ['scenario', 'coastFromProvinces.js'],
    ['scenario', 'polityBorders.js'],
    ['utils', 'vertexSharing.js'],
    ['utils', 'provinceShape.js'],
    ['utils', 'polylineSmooth.js'],
    ['utils', 'geometry.js'],
    ['utils', 'gridOutline.js'],
  ];
  for (const [dir, name] of files) {
    fs.writeFileSync(path.join(tmp, dir, name), fixSpec(readText(path.join(SRC, dir, name))));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  return import(pathToFileURL(path.join(tmp, 'scenario', 'coastFromProvinces.js')).href);
}

/** 2×2 四象限：A/B 陆地、C/D 海；共享边 A-B（陆陆）、C-D（海海）、A-C / B-D（海岸） */
function quadTerrain() {
  return [
    { id: 'a', kind: 'land', points: [[0, 0], [10, 0], [10, 10], [0, 10]] },
    { id: 'b', kind: 'land', points: [[10, 0], [20, 0], [20, 10], [10, 10]] },
    { id: 'c', kind: 'sea', points: [[0, 10], [10, 10], [10, 20], [0, 20]] },
    { id: 'd', kind: 'sea', points: [[10, 10], [20, 10], [20, 20], [10, 20]] },
  ];
}

/** 四面环海的岛：海岸应接成一整圈（首尾同点） */
function islandTerrain() {
  return [
    { id: 'island', kind: 'land', points: [[5, 5], [15, 5], [15, 15], [5, 15]] },
    { id: 'n', kind: 'sea', points: [[0, 0], [20, 0], [20, 5], [15, 5], [5, 5], [0, 5]] },
    { id: 's', kind: 'sea', points: [[0, 20], [20, 20], [20, 15], [15, 15], [5, 15], [0, 15]] },
    { id: 'w', kind: 'sea', points: [[0, 0], [5, 0], [5, 5], [5, 15], [5, 20], [0, 20]] },
    { id: 'e', kind: 'sea', points: [[20, 0], [20, 20], [15, 20], [15, 15], [15, 5], [20, 5]] },
  ];
}

async function main() {
  const { hasSeaProvinces, buildLandSeaCoastEdges, buildLandSeaCoastLines,
    buildLandUnionCoastEdges, buildLandUnionCoastLines, mergeCoastLines } = await loadModule();

  check('c1 识别：有海省 → true；全陆地 → false', () => {
    assert(hasSeaProvinces(quadTerrain()) === true, '四象限里有 2 个海省，应识别为 true');
    assert(hasSeaProvinces([quadTerrain()[0], quadTerrain()[1]]) === false, '全陆地不应识别为海省图');
    assert(hasSeaProvinces([]) === false, '空地形应为 false');
    return 'land/sea 判定与空数组都正确';
  });

  check('c2 只取 陆↔海 的共边（陆陆 / 海海一条都不取）', () => {
    const edges = buildLandSeaCoastEdges(quadTerrain());
    assert(edges.length === 2, `应恰好 2 条海岸边，实际 ${edges.length}`);
    const mids = edges.map((e) => `${(e.a.x + e.b.x) / 2},${(e.a.y + e.b.y) / 2}`);
    assert(mids.includes('5,10') && mids.includes('15,10'),
      `海岸边中点应含 5,10 与 15,10，实际 ${mids.join(' ')}`);
    assert(!mids.includes('10,5') && !mids.includes('10,15'),
      `陆陆 / 海海共边不该混进来，实际 ${mids.join(' ')}`);
    return mids.join(' / ');
  });

  check('c3 共顶点接链：两条岸边接成一条折线（不是各画各的）', () => {
    const lines = buildLandSeaCoastLines(quadTerrain());
    assert(lines.length === 1, `应接成 1 条链，实际 ${lines.length}`);
    assert(lines[0].length === 3, `链应有 3 个点，实际 ${lines[0].length}`);
    return `1 条链 / ${lines[0].length} 点`;
  });

  check('c4 端点 = 共享环顶点（与省界同源）', () => {
    const lines = buildLandSeaCoastLines(quadTerrain());
    const got = lines[0].map(coord).sort().join(' ');
    assert(got === '0,10 10,10 20,10', `端点应严格来自共享顶点，实际 ${got}`);
    // 负向：若混进高度场等值线的插值点，会出现非整数坐标
    const allInt = lines[0].every((p) => Number.isInteger(p.x) && Number.isInteger(p.y));
    assert(allInt, '同源顶点应是原始整数坐标（等值线插值不会是整数）');
    return got;
  });

  check('c5 全海 / 无海 → 空（调用方回落到旧口径）', () => {
    const allSea = [
      { id: 'x', kind: 'sea', points: [[0, 0], [10, 0], [10, 10], [0, 10]] },
      { id: 'y', kind: 'sea', points: [[10, 0], [20, 0], [20, 10], [10, 10]] },
    ];
    assert(buildLandSeaCoastEdges(allSea).length === 0, '全海不应产生海岸边');
    assert(buildLandSeaCoastLines(allSea).length === 0, '全海不应产生海岸线');
    const allLand = [
      { id: 'x', kind: 'land', points: [[0, 0], [10, 0], [10, 10], [0, 10]] },
      { id: 'y', kind: 'land', points: [[10, 0], [20, 0], [20, 10], [10, 10]] },
    ];
    assert(buildLandSeaCoastLines(allLand).length === 0, '全陆地不应产生海岸线');
    return '全海 / 全陆均返回空';
  });

  check('c6 环海岛：四条岸边接成首尾同点的闭合链', () => {
    const lines = buildLandSeaCoastLines(islandTerrain());
    assert(lines.length === 1, `应接成 1 条闭合链，实际 ${lines.length}`);
    const ln = lines[0];
    assert(ln.length === 5, `闭合链应有 5 个点（4 边 + 回到起点），实际 ${ln.length}`);
    assert(coord(ln[0]) === coord(ln[ln.length - 1]), `首尾应同点（已闭合），实际 ${coord(ln[0])} vs ${coord(ln[ln.length - 1])}`);
    return `闭环 ${ln.length} 点，首尾 ${coord(ln[0])}`;
  });

  check('c7 反例：改陆地一个顶点 → 原共边不再重合，海岸跟着少一条', () => {
    const t = quadTerrain();
    const before = buildLandSeaCoastEdges(t).length;
    // 2026-12-31 新口径：海岸 = 恰好一个陆地省参与 + 海区漂移容差（≤0.4×中位边长）。
    // 把 A 换成一个远离海区的小三角 → A 自己的边离海区远（不算海岸），A-C 那条也不再是 B 的海岸，
    // 只剩 B-D 一条（仍证明“改几何 → 海岸跟着变，不是缓存死值”）。
    const moved = {
      id: 'a', kind: 'land', points: [[0, 0], [1, 0], [1, 1]],
    };
    const after = buildLandSeaCoastEdges([moved, t[1], t[2], t[3]]).length;
    assert(before === 2, `改前应有 2 条岸边，实际 ${before}`);
    assert(after === 1, `改后 A 的边离海区远，应只剩 B-D 的 1 条，实际 ${after}`);
    return `改前 ${before} → 改后 ${after}`;
  });

  check('c8 全陆地：并集边界只取外圈（内部共边 0 条），接成闭环', () => {
    const allLand = [
      { id: 'a', kind: 'land', points: [[0, 0], [10, 0], [10, 10], [0, 10]] },
      { id: 'b', kind: 'land', points: [[10, 0], [20, 0], [20, 10], [10, 10]] },
      { id: 'c', kind: 'land', points: [[0, 10], [10, 10], [10, 20], [0, 20]] },
      { id: 'd', kind: 'land', points: [[10, 10], [20, 10], [20, 20], [10, 20]] },
    ];
    const edges = buildLandUnionCoastEdges(allLand);
    assert(edges.length === 8, `外圈应 8 条边（内部 4 条共边不许取），实际 ${edges.length}`);
    const mids = edges.map((e) => `${(e.a.x + e.b.x) / 2},${(e.a.y + e.b.y) / 2}`).sort();
    assert(!mids.includes('10,5') && !mids.includes('5,10'),
      `陆陆共边不该混进并集边界，实际 ${mids.join(' ')}`);
    const lines = buildLandUnionCoastLines(allLand);
    assert(lines.length === 1, `外圈应接成 1 条闭合链，实际 ${lines.length}`);
    assert(lines[0].length === 9, `闭合链应有 9 点（8 边 + 回到起点），实际 ${lines[0].length}`);
    assert(coord(lines[0][0]) === coord(lines[0][8]),
      `首尾应同点，实际 ${coord(lines[0][0])} vs ${coord(lines[0][8])}`);
    return `8 边 / 1 环 / 9 点`;
  });

  check('c9 有海省：海省自己的单主边不算陆地并集边界', () => {
    const mixed = [
      { id: 'land', kind: 'land', points: [[0, 0], [10, 0], [10, 10], [0, 10]] },
      // 孤立的海省：四条边都是“单主边”，但它属于水，不能进陆地并集
      { id: 'sea', kind: 'sea', points: [[20, 0], [30, 0], [30, 10], [20, 10]] },
    ];
    const edges = buildLandUnionCoastEdges(mixed);
    assert(edges.length === 4, `只应剩陆地省那 4 条边，实际 ${edges.length}`);
    for (const e of edges) {
      for (const idx of e.provs) {
        assert(mixed[idx].kind !== 'sea', `海省 ${idx} 的边混进了陆地并集`);
      }
    }
    const lines = buildLandUnionCoastLines(mixed);
    assert(lines.length === 1, `应接成 1 条闭合链，实际 ${lines.length}`);
    assert(lines[0].length === 5, `链应有 5 点（4 边 + 回到起点），实际 ${lines[0].length}`);
    return `4 边 / 1 链 / 5 点（海省 0 条）`;
  });

  check('c10 海岸断头：90° 接上、180° 回折不接、闭环不动', () => {
    const A = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    const B = [{ x: 10, y: 0 }, { x: 10, y: 10 }];
    const ok = mergeCoastLines([A, B]);
    assert(ok.length === 1 && ok[0].length === 3, `90° 应接成 1 条 3 点链，实际 ${ok.length} 条`);
    const C = [{ x: 10, y: 0 }, { x: 0, y: 0 }];
    const cusp = mergeCoastLines([A, C]);
    assert(cusp.length === 2, `180° 回折不该接，实际 ${cusp.length} 条`);
    const loop = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 10 }, { x: 0, y: 0 }];
    const same = mergeCoastLines([loop, B]);
    assert(same.length === 2, `闭环不该被拆/接，实际 ${same.length} 条`);
    return `90°→1 / 180°→2 / 闭环→2`;
  });

  check('c11 漂移海岸（2026-12-31 卡 656f0a73）：海区环与陆地省环顶点漂 1.5 仍认整圈海岸', () => {
    // 岛 0..10；海区环外圈 -1.5..11.5 → 顶点与岛环差 1.5 世界单位（1e-3 量化对不上）。
    // 旧口径（只认陆↔海共边）会认成 0 条 → 浅海带/海岸线半截；新口径按“陆地单源 + 漂移容差”认全。
    const drifted = [
      { id: 'island', kind: 'land', points: [[0, 0], [10, 0], [10, 10], [0, 10]] },
      { id: 'sea', kind: 'sea', points: [[-1.5, -1.5], [11.5, -1.5], [11.5, 11.5], [-1.5, 11.5]] },
    ];
    const edges = buildLandSeaCoastEdges(drifted);
    assert(edges.length === 4, `漂 1.5 的岛应仍有 4 条海岸边，实际 ${edges.length}`);
    const lines = buildLandSeaCoastLines(drifted);
    assert(lines.length === 1, `应接成 1 条闭合链，实际 ${lines.length}`);
    assert(lines[0].length === 5, `闭合链应有 5 点，实际 ${lines[0].length}`);
    return '4 边 / 1 条闭合链（旧口径 0 边）';
  });

  check('c12 湖岸/未覆盖格类：离海区远的单陆省环不算海岸', () => {
    // 陆地省带到边一个内洞环（extraRings，像湖岸/未覆盖格）；洞环离海区 21.5 单位 → 不是海岸。
    const land = {
      id: 'land', kind: 'land',
      points: [[0, 0], [50, 0], [50, 50], [0, 50]],
      extraRings: [{ points: [[20, 20], [30, 20], [30, 30], [20, 30]] }],
    };
    const sea = { id: 'sea', kind: 'sea', points: [[-1.5, -1.5], [51.5, -1.5], [51.5, 51.5], [-1.5, 51.5]] };
    const edges = buildLandSeaCoastEdges([land, sea]);
    assert(edges.length === 4, `应只认陆地省外圈 4 条边（洞环不算），实际 ${edges.length}`);
    for (const e of edges) {
      const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
      assert(!(mx > 15 && mx < 35 && my > 15 && my < 35), `洞环边混进了海岸：中点 (${mx},${my})`);
    }
    return '4 边（洞环 0 条）';
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  —— ${r.detail}` : ''}`);
  console.log(`\n${results.length - bad.length}/${results.length} 通过`);
  return bad.length ? 1 : 0;
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
