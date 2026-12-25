#!/usr/bin/env node
/**
 * Node 单元测试：cells 道路 / 航线生成（2026-12-23）
 *
 * 结构照 Cartographer（MIT）roads.ts：陆路代价 + 最近几城候选 + MST + 捷径 + A*；
 * 跨陆块港口多源 Dijkstra + 陆块 MST。司天侧直接走 cells 图，输出 baseMap.routes 既有形状。
 * 守七件事：
 *   r1 确定性：同 seed 两遍逐字段一致，且有陆路与海路输出；
 *   r2 合法：group/id/name/points/cells 合法、点在图幅内、无重复 id；
 *   r3 落地：roads/trails 的 cells 全在可走陆地（land=1 且非湖）；searoutes cells 全是海格；
 *   r4 连通：同一陆块（可走陆地分量）内 ≥2 聚落时，每座聚落都被道路/小路的 cells 覆盖；
 *   r5 参数：roadDensity=0 不出陆路；seaLanes=0 不出海路；density=2 的陆路不少于 density=1；
 *   r6 海路形状：searoutes 首尾点落在陆地聚落（或近岸），中间点是海格；
 *   r7 接线闸门：store import/调用/写 baseMap.routes；genDefaults 两个参数 + meta。
 * 用法：node scripts/tests/unit/test_road_generation.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const GEN = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen');
const U = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

(async () => {
  const C = await import(pathToFileURL(path.join(GEN, 'cells.js')).href);
  const T = await import(pathToFileURL(path.join(GEN, 'terrain.js')).href);
  const PR = await import(pathToFileURL(path.join(GEN, 'provinces.js')).href);
  const PO = await import(pathToFileURL(path.join(GEN, 'polities.js')).href);
  const S = await import(pathToFileURL(path.join(GEN, 'settlements.js')).href);
  const R = await import(pathToFileURL(path.join(GEN, 'roads.js')).href);
  const HM = await import(pathToFileURL(path.join(U, 'heightMath.js')).href);
  const D = await import(pathToFileURL(path.join(GEN, 'genDefaults.js')).href);

  const W = 1200, H = 800, SP = 10;
  const cells = C.buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(7) });
  const terrain = T.buildTerrain(cells, { seed: 7, landRatio: 0.35 });
  const provinces = PR.growProvinces(cells, terrain, { count: 120, rng: mulberry32(8) });
  const padj = PO.provinceAdjacency(cells, provinces.labels, provinces.count);
  const polities = PO.growPolities(padj, { count: 8, rng: mulberry32(9) });
  const grid = {
    points: Array.from({ length: cells.count }, (_, i) => [cells.points[i * 2], cells.points[i * 2 + 1]]),
    cellsX: cells.cellsX, cellsY: cells.cellsY, spacing: cells.spacing,
  };
  const climate = HM.buildClimateInputs(terrain.h, grid, {});
  const derived = HM.deriveLayers(terrain.h, grid.points,
    climate.lat ? (_p, i) => climate.lat[i] : null,
    climate.ocean ? (_p, i) => climate.ocean[i] : null);
  const settle = S.generateSettlements({
    cells, terrain, provinces, polities,
    temp: derived.temperature, prec: derived.precipitation, biome: derived.biome,
    latitudeSpanDeg: climate.latitudeSpanDeg, seed: 7, density: 1, spacingMul: 5,
  });
  const run = (extra = {}) => R.generateRoads({ cells, terrain, biome: derived.biome, burgs: settle.burgs, density: 1, seaLanes: 1, ...extra });
  const res = run();
  const res2 = run();
  const routes = res.routes;
  const GROUPS = new Set(['roads', 'trails', 'searoutes']);

  check('r1 确定性：同 seed 两遍逐字段一致，且陆路/海路都有', () => {
    assert(JSON.stringify(res.routes) === JSON.stringify(res2.routes), '两次生成不一致');
    assert(res.stats.roads > 0, '没有 roads');
    assert(res.stats.trails >= 0, 'trails 负数');
    assert(res.stats.total === res.routes.length, `stats.total ${res.stats.total} ≠ ${res.routes.length}`);
    return `routes ${res.stats.total} = roads ${res.stats.roads} + trails ${res.stats.trails} + sea ${res.stats.searoutes}`;
  });

  check('r2 合法：group/id/name/points/cells 合法、点在图幅内、id 不重复', () => {
    const ids = new Set();
    for (const r of routes) {
      assert(GROUPS.has(r.group), `非法 group：${r.group}`);
      assert(Number.isInteger(r.id) && r.id > 0, 'id 非法');
      assert(!ids.has(r.id), `id 重复：${r.id}`);
      ids.add(r.id);
      assert(typeof r.name === 'string' && r.name.length > 0, 'name 为空');
      assert(Array.isArray(r.points) && r.points.length >= 2, `points 不足：${r.name}`);
      for (const p of r.points) {
        assert(Number.isFinite(p.x) && Number.isFinite(p.y), `点非有限：${r.name}`);
        assert(p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H, `点出界：${r.name} (${p.x},${p.y})`);
      }
      assert(Array.isArray(r.cells) && r.cells.length >= 2, `cells 不足：${r.name}`);
      for (const c of r.cells) assert(Number.isInteger(c) && c >= 0 && c < cells.count, `cell 下标非法：${c}`);
    }
    return `${routes.length} 条合法`;
  });

  check('r3 落地：陆路 cells 全在可走陆地；海路 cells 全是海', () => {
    for (const r of routes) {
      if (r.group === 'searoutes') {
        for (const c of r.cells) {
          assert(terrain.land[c] !== 1, `海路 ${r.name} 的 cell ${c} 不在海里`);
        }
      } else {
        for (const c of r.cells) {
          assert(terrain.land[c] === 1 && terrain.lake[c] !== 1, `陆路 ${r.name} 的 cell ${c} 不在可走陆地`);
        }
      }
    }
    return 'roads/trails on land-non-lake · searoutes on sea';
  });

  check('r4 连通：同陆块内 ≥2 聚落时每座聚落都被道路/小路覆盖', () => {
    // 可走陆地分量 + 每座聚落 cell 的覆盖
    const covered = new Set();
    for (const r of routes) if (r.group !== 'searoutes') for (const c of r.cells) covered.add(c);
    const comp = new Int32Array(cells.count).fill(-1);
    const q = []; let cc = 0;
    for (let s = 0; s < cells.count; s++) {
      if (comp[s] >= 0 || terrain.land[s] !== 1 || terrain.lake[s] === 1) continue;
      q.length = 0; q.push(s); comp[s] = cc;
      for (let h = 0; h < q.length; h++) {
        const c = q[h];
        for (const j of cells.neighbors[c]) {
          if (comp[j] >= 0 || terrain.land[j] !== 1 || terrain.lake[j] === 1) continue;
          comp[j] = cc; q.push(j);
        }
      }
      cc++;
    }
    const perComp = new Map();
    for (const b of settle.burgs) {
      const k = comp[b.cell];
      if (k < 0) continue;
      if (!perComp.has(k)) perComp.set(k, []);
      perComp.get(k).push(b);
    }
    let need = 0, missing = 0;
    for (const list of perComp.values()) {
      if (list.length < 2) continue;
      for (const b of list) { need++; if (!covered.has(b.cell)) missing++; }
    }
    assert(need > 0, '没有 ≥2 聚落的陆块（测试图不适用）');
    assert(missing === 0, `有 ${missing}/${need} 座聚落没被道路/小路覆盖`);
    return `聚落 ${need} 座全被覆盖（${perComp.size} 个陆块）`;
  });

  check('r5 参数：roadDensity=0 无陆路；seaLanes=0 无海路；density=2 陆路不少于 1', () => {
    const noRoad = run({ density: 0 });
    assert(noRoad.routes.filter((r) => r.group !== 'searoutes').length === 0, 'density=0 仍生成陆路');
    const noSea = run({ seaLanes: 0 });
    assert(noSea.routes.filter((r) => r.group === 'searoutes').length === 0, 'seaLanes=0 仍生成海路');
    const d2 = run({ density: 2 });
    const c1 = res.routes.filter((r) => r.group !== 'searoutes').length;
    const c2 = d2.routes.filter((r) => r.group !== 'searoutes').length;
    assert(c2 >= c1, `density=2 的陆路 ${c2} 少于 density=1 的 ${c1}`);
    return `noRoad 0 · noSea 0 · d1 ${c1} · d2 ${c2}`;
  });

  check('r6 海路形状：首尾是岸格（陆地），中间 cells 是海，点数 ≥ 2', () => {
    const seas = routes.filter((r) => r.group === 'searoutes');
    if (!seas.length) return '本小图无跨陆块海路（skip，平台大图由 probe 覆盖）';
    for (const r of seas) {
      const a = r.points[0], b = r.points[r.points.length - 1];
      assert(Number.isFinite(a.x) && Number.isFinite(b.x), '端点非法');
      assert(r.cells.length >= 1, '海路没有海格');
      for (const c of r.cells) assert(terrain.land[c] !== 1, '海路中间格不是海');
    }
    return `searoutes ${seas.length} 条，端点/海格形状合法`;
  });

  check('r8 港口短陆路：海路两端接岸格 + 城市到岸格有陆路（Cartographer roads.ts 177-188）', () => {
    const seas = routes.filter((r) => r.group === 'searoutes');
    if (!seas.length) return '本小图无跨陆块海路（skip）';
    const covered = new Set();
    for (const r of routes) if (r.group !== 'searoutes') for (const c of r.cells) covered.add(c);
    const burgCells = new Set(settle.burgs.map((b) => b.cell));
    const nearestCell = (p) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < cells.count; i++) {
        const dx = cells.points[i * 2] - p.x, dy = cells.points[i * 2 + 1] - p.y;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    };
    const coastOf = (seaCell) => {
      // 海格 ≤3 步内最近的陆格（与 roads.js#nearestShoreCell 同口径）
      const seen = new Set([seaCell]);
      let frontier = [seaCell];
      for (let depth = 0; depth <= 3; depth++) {
        for (const c of frontier) if (c !== seaCell && terrain.land[c] === 1 && terrain.lake[c] !== 1) return c;
        const next = [];
        for (const c of frontier) for (const j of cells.neighbors[c]) if (!seen.has(j)) { seen.add(j); next.push(j); }
        frontier = next;
      }
      return -1;
    };
    for (const r of seas) {
      for (const p of [r.points[0], r.points[r.points.length - 1]]) {
        const c = nearestCell(p);
        assert(terrain.land[c] === 1 && terrain.lake[c] !== 1,
          `海路端点不在陆地岸格：${r.name} (${p.x},${p.y}) cell=${c}`);
      }
      for (const seaEnd of [r.cells[0], r.cells[r.cells.length - 1]]) {
        const shore = coastOf(seaEnd);
        assert(shore >= 0, `海路 ${r.name} 的端点海格 ${seaEnd} ≤3 步内没有岸格`);
        assert(covered.has(shore) || burgCells.has(shore),
          `海路 ${r.name} 的岸格 ${shore} 没有港口短陆路/干道接回城市`);
      }
    }
    assert(res.stats.portRoads > 0, `没有生成港口短陆路（portRoads=${res.stats.portRoads}）`);
    return `searoutes ${seas.length} 条端点全在岸格；portRoads ${res.stats.portRoads}`;
  });

  check('r9 同陆块沿海航线：只在海路比陆路短时连（端点同陆块、cells 全海、与 stats 对得上）', () => {
    const seas = routes.filter((r) => r.group === 'searoutes');
    const nearestCell = (p) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < cells.count; i++) {
        const dx = cells.points[i * 2] - p.x, dy = cells.points[i * 2 + 1] - p.y;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    };
    // 可走陆地连通分量（与 r4 同口径）
    const comp = new Int32Array(cells.count).fill(-1);
    const qq = [];
    let cc = 0;
    for (let s = 0; s < cells.count; s++) {
      if (comp[s] >= 0 || terrain.land[s] !== 1 || terrain.lake[s] === 1) continue;
      qq.length = 0; qq.push(s); comp[s] = cc;
      for (let h = 0; h < qq.length; h++) {
        for (const j of cells.neighbors[qq[h]]) {
          if (comp[j] >= 0 || terrain.land[j] !== 1 || terrain.lake[j] === 1) continue;
          comp[j] = cc; qq.push(j);
        }
      }
      cc++;
    }
    let same = 0;
    for (const r of seas) {
      const a = nearestCell(r.points[0]), b = nearestCell(r.points[r.points.length - 1]);
      assert(comp[a] >= 0 && comp[b] >= 0, `海路端点不在可走陆地：${r.name}`);
      if (comp[a] === comp[b]) {
        same++;
        assert(a !== b, `沿海航线两端是同一格：${r.name}`);
        for (const c of r.cells) assert(terrain.land[c] !== 1, `沿海航线 ${r.name} 的 cell ${c} 不在海里`);
      }
    }
    assert(res.stats.coastalSeaLinks > 0, `本小图没有同陆块沿海航线（coastalSeaLinks=${res.stats.coastalSeaLinks}）`);
    assert(same === res.stats.coastalSeaLinks,
      `同陆块海路 ${same} 条 ≠ stats.coastalSeaLinks ${res.stats.coastalSeaLinks}`);
    const noSea = run({ seaLanes: 0 });
    assert((noSea.stats.coastalSeaLinks || 0) === 0, 'seaLanes=0 仍生成沿海航线');
    return `searoutes ${seas.length}（同陆块沿海 ${same} / 跨陆块 ${seas.length - same}）`;
  });

  check('r10 桥/渡口标记：桥数据在过河格、渡口在海路两端岸格；桥不再绘制、渡口照画', () => {
    assert(res.stats.bridges > 0, `小图没有桥标记（bridges=${res.stats.bridges}）`);
    const seas = routes.filter((r) => r.group === 'searoutes');
    assert(res.stats.ferries === seas.length * 2,
      `渡口数 ${res.stats.ferries} ≠ 海路数×2 ${seas.length * 2}`);
    for (const r of routes) {
      if (r.group === 'searoutes') {
        assert(Array.isArray(r.ferries) && r.ferries.length === 2, `海路 ${r.name} 缺 2 个渡口`);
        for (const f of r.ferries) {
          assert(terrain.land[f.cell] === 1 && terrain.lake[f.cell] !== 1, `渡口 ${f.cell} 不在岸格`);
          assert(Number.isFinite(f.x) && Number.isFinite(f.y), '渡口坐标非法');
        }
      } else {
        if (r.bridges) {
          assert(r.bridges.length > 0, '空 bridges 数组不该落盘');
          for (const b of r.bridges) {
            assert(terrain.river[b.cell] === 1, `桥 ${b.cell} 不在河格`);
            assert(Number.isFinite(b.x) && Number.isFinite(b.y), '桥坐标非法');
          }
        }
      }
    }
    const feat = read(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'features.js'));
    assert(/r\.ferries/.test(feat), 'features.js drawRoutesLayer 没画渡口标记');
    // 2026-12-25（用户：“那些白色筷子是桥吗？丑爆了，哪怕不画出来都比画出来好”）：桥标记不再绘制
    assert(!/r\.bridges/.test(feat) && !/tangentAt\(/.test(feat),
      'features.js 还在画桥标记（白色筷子）；用户口径是不画');
    return `bridges ${res.stats.bridges} / ferries ${res.stats.ferries}（海路 ${seas.length}）`;
  });

  check('r7 接线闸门：store import + 调 generateRoads + 写 baseMap.routes；genDefaults 2 参数', () => {
    const store = read(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js'));
    const defaults = read(path.join(GEN, 'genDefaults.js'));
    assert(/import \{ generateRoads \} from '\.\.\/\.\.\/utils\/provinceGen\/roads'/.test(store), 'store 没 import generateRoads');
    assert(/const rd = generateRoads\(\{/.test(store), 'store 没调用 generateRoads');
    assert(/routes: settlementRoutes,/.test(store), 'afterBm 没写 routes');
    assert(/roadDensity:\s*1/.test(defaults) && /seaLanes:\s*1/.test(defaults), 'genDefaults 缺 roadDensity/seaLanes');
    const meta = D.GEN_PARAM_META.map((m) => m.key);
    assert(meta.includes('roadDensity') && meta.includes('seaLanes'), 'meta 缺道路/海路参数');
    return 'store import/call/routes + defaults/meta';
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail);
  console.log(`\n=== 道路/海路生成 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('[fatal] ' + ((e && e.stack) || e)); process.exit(1); });
