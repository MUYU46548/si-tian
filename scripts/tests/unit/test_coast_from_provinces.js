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
  const { hasSeaProvinces, buildLandSeaCoastEdges, buildLandSeaCoastLines } = await loadModule();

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
    const moved = {
      id: 'a', kind: 'land', points: [[0, 0], [10, 0], [10, 10], [0, 12]],   // (0,10) → (0,12)
    };
    const after = buildLandSeaCoastEdges([moved, t[1], t[2], t[3]]).length;
    assert(before === 2, `改前应有 2 条岸边，实际 ${before}`);
    assert(after === 1, `改后 A-C 不再共边，应只剩 1 条（B-D），实际 ${after}`);
    return `改前 ${before} → 改后 ${after}`;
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
