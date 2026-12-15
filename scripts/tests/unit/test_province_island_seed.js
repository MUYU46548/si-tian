#!/usr/bin/env node
/**
 * Node 单元测试：陆地必有主 —— 没有种子的孤岛也要长出省（2026-12-15）
 *
 * 对账（`build/_hm_audit.py`）：`验收-20261205.sitian` 的 23,912 个高度格 vs 300 个省并集：
 *   land_land 9,451 ／ land_sea **114** ／ sea_land 0 ／ sea_sea 14,347
 *   那 114 格分成 **3 个孤立陆块**（最大 42 格）—— 高度图说陆、却没有任何省 → 画面上是海，
 *   河网还在上面长河（`river_gen_818` 那种“海里的河”）。
 * 根因：`growProvinces` 的多源 Dijkstra 只从种子长，孤岛没种子就永远 labels=-1。
 *
 * 用法：node scripts/tests/unit/test_province_island_seed.js
 */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');

const UTILS = path.resolve(__dirname, '..', '..', '..', 'src', 'renderer', 'src', 'utils', 'provinceGen');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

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

// 31 格：0..29 是一条连着的陆地（h=10，权重高的“宜居地”），30 是孤岛（h=90，权重低）
function makeWorld({ islandConnected = false } = {}) {
  const n = 31;
  const neighbors = [];
  for (let i = 0; i < n; i++) neighbors.push([]);
  for (let i = 0; i < 29; i++) { neighbors[i].push(i + 1); neighbors[i + 1].push(i); }
  if (islandConnected) { neighbors[29].push(30); neighbors[30].push(29); }
  const points = new Float32Array(n * 2);
  const centroid = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { points[i * 2] = i * 8; points[i * 2 + 1] = 0; centroid[i * 2] = i * 8; }
  const cells = {
    count: n, neighbors, points, centroid,
    area: new Float32Array(n).fill(64),
  };
  const terrain = {
    h: new Float32Array(n).fill(10),
    slope: new Float32Array(n),
    lake: new Uint8Array(n),
    river: new Uint8Array(n),
    land: new Uint8Array(n).fill(1),
  };
  terrain.h[30] = 90;              // 孤岛是高地 → 抽样权重最低（0.05）
  return { cells, terrain };
}

async function main() {
  const { growProvinces } = await import(pathToFileURL(path.join(UTILS, 'provinces.js')).href);
  assert(typeof growProvinces === 'function', 'provinces.js 没导出 growProvinces');

  check('① 孤岛没有种子 → 补种子，陆地全都有主（unassignedLand = 0）', () => {
    const { cells, terrain } = makeWorld();
    const res = growProvinces(cells, terrain, { count: 1, rng: mulberry32(123) });
    assert(res.stats.unassignedLand === 0, `还有 ${res.stats.unassignedLand} 格陆地没主`);
    assert(res.labels[30] >= 0, '孤岛格仍然是 -1（没长省）');
    return `unassignedLand=0，孤岛 label=${res.labels[30]}`;
  });

  check('② 孤岛自成一个省（与大陆不同 label），stats.islandProvinces 记数', () => {
    const { cells, terrain } = makeWorld();
    const res = growProvinces(cells, terrain, { count: 1, rng: mulberry32(123) });
    assert(res.stats.islandProvinces === 1, `应补 1 个孤岛省，实际 ${res.stats.islandProvinces}`);
    // 注意 want = Math.max(2, count) —— count:1 时大陆也会分成 2 个省（两粒种子），不是 1 个
    assert(res.count === res.seeds.length, `count=${res.count} 应等于种子数 ${res.seeds.length}`);
    assert(res.labels[30] !== res.labels[0], '孤岛应是一个独立的省，不能并进大陆那个省');
    let islandSize = 0;
    for (let i = 0; i < cells.count; i++) if (res.labels[i] === res.labels[30]) islandSize++;
    assert(islandSize === 1, `孤岛省应只有它自己 1 格，实际 ${islandSize}`);
    return `count=${res.count}（want=2 → 大陆 2 + 孤岛 1）`;
  });

  check('③ 负向控制：孤岛与大陆连着（有种子能长到）→ 不补种子、不记数', () => {
    const { cells, terrain } = makeWorld({ islandConnected: true });
    const res = growProvinces(cells, terrain, { count: 1, rng: mulberry32(123) });
    assert(res.stats.islandProvinces === 0, `连通时不该补孤岛省，实际 ${res.stats.islandProvinces}`);
    assert(res.stats.unassignedLand === 0, '连通时陆地也应有主');
    assert(res.labels[30] === res.labels[29], '连通时孤岛应被 29 号所在的那个省长进去');
    assert(res.count === res.seeds.length && res.count === 2, `连通时省数应为 2（want=2），实际 ${res.count}`);
    return `count=${res.count}，islandProvinces=0，孤岛并入邻省`;
  });

  check('④ 孤岛省至少 1 格、且所有格都在陆地上（不把海格划进省）', () => {
    const { cells, terrain } = makeWorld();
    terrain.land[5] = 0;                       // 挖一格当海
    terrain.h[5] = 0;
    const res = growProvinces(cells, terrain, { count: 1, rng: mulberry32(123) });
    for (let i = 0; i < cells.count; i++) {
      if (terrain.land[i] !== 1) assert(res.labels[i] === -1, `海格 ${i} 被划进了省`);
    }
    const isl = res.labels[30];
    let size = 0;
    for (let i = 0; i < cells.count; i++) if (res.labels[i] === isl) size++;
    assert(size === 1, `孤岛省应只有 1 格，实际 ${size}`);
    return `海格格外；孤岛省 ${size} 格`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 孤岛补省（陆地必有主） ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
