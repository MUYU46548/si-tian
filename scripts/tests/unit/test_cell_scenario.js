#!/usr/bin/env node
/**
 * Node 单元测试：cells 产物 → 产品数据形态（src/renderer/src/utils/provinceGen/scenario.js）
 *
 * 为什么要有这一层判据：
 *   P5 接线时最容易犯的错，是把 cells 的几何**另存一套**塞给渲染层（M1 明令禁止的"第二套几何"）。
 *   适配器必须做到：省 = 产品认的 {id,name,points}、势力 = {id,name}、归属能对上、
 *   高度图的 grid 与 cells 同构；而且**多环省不能丢环**（洞/飞地）。
 *
 * 用法：node scripts/tests/unit/test_cell_scenario.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `cellscenario-${process.pid}-${Date.now()}`);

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
function near(a, b, tol, label) {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`${label}: 期望 ${b} ±${tol}，实际 ${a}`);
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

const ringArea = (pts) => {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    s += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return Math.abs(s / 2);
};

async function main() {
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  // 2026-12-15 修 fixture：`terrain.js` 现在 import './genDefaults.js'（生成参数表），名单漏了它
  // → 用例从那天起就「模块找不到」自己崩溃（不是产品红）。
  for (const f of ['cells.js', 'heap.js', 'genDefaults.js', 'noise.js', 'plates.js', 'coupledErosion.js', 'terrain.js', 'provinces.js', 'borders.js', 'polities.js', 'popThemes.js', 'provinceAttributes.js', 'scenario.js', 'lakeRings.js']) {
    fs.copyFileSync(path.join(SRC, 'provinceGen', f), path.join(TMP, 'provinceGen', f));
  }
  fs.copyFileSync(path.join(SRC, 'fmg', 'lattice.js'), path.join(TMP, 'fmg', 'lattice.js'));
  // 2026-12-09：`scenario.js` 现在还要产出气候/湖/文化（用户：“没数据说明生成器没做”），
  // 它 import 的 `../heightMath` / `../lakes` / `../cultureDerive` 及其**传递依赖**都要搬过去。
  // 手动列名单会漏（`cultureDerive` → `voronoiBatch` → `polygonBool` 就是这样被漏掉的），
  // 所以按 import 图自动走一遍；顺带补齐省略的 .js 扩展名（Vite 能解析，Node 不能）。
  const fixSpec = (src) => src.replace(/from '(\.{1,2}\/[^']+)'/g,
    (all, spec) => (spec.endsWith('.js') ? all : `from '${spec}.js'`));
  // 2026-12-23：terrain.js 现在 import '../terrainErosion.js'（可选侵蚀层）——它的传递依赖也要搬
  const queue = ['heightMath.js', 'lakes.js', 'cultureDerive.js', 'terrainErosion.js', 'popThemeDefs.js',
    'terrainLabels.js'];
  const done = new Set();
  while (queue.length) {
    const f = queue.pop().replace(/\\/g, '/');
    if (done.has(f)) continue;
    done.add(f);
    const src = fs.readFileSync(path.join(SRC, f), 'utf8');
    fs.mkdirSync(path.dirname(path.join(TMP, f)), { recursive: true });
    fs.writeFileSync(path.join(TMP, f), fixSpec(src));
    for (const m of src.matchAll(/from '(\.\.?\/[^']+)'/g)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
      queue.push(rel.endsWith('.js') ? rel : rel + '.js');
    }
  }
  fs.writeFileSync(path.join(TMP, 'provinceGen', 'scenario.js'),
    fixSpec(fs.readFileSync(path.join(SRC, 'provinceGen', 'scenario.js'), 'utf8')));
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));

  const { buildCells } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'cells.js')).href);
  const { buildTerrain } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'terrain.js')).href);
  const { growProvinces } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'provinces.js')).href);
  const { buildProvinceBorders, buildProvinceRings, buildCoastRings } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'borders.js')).href);
  const { provinceAdjacency, growPolities } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'polities.js')).href);
  const { buildScenarioPayload } = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'scenario.js')).href);
  const { buildAutoTerrainLabels } = await import(pathToFileURL(path.join(TMP, 'terrainLabels.js')).href);

  const cells = buildCells({ width: 320, height: 200, spacing: 8, jitter: 0.9, rng: mulberry32(7) });
  const terrain = buildTerrain(cells, { seed: 7, landRatio: 0.45 });
  const provinces = growProvinces(cells, terrain, { count: 40, rng: mulberry32(8) });
  const borders = buildProvinceBorders(cells, provinces.labels, { smoothIters: 1 });
  const rings = buildProvinceRings(cells, provinces.labels, borders);
  const coastRings = buildCoastRings(cells, provinces.labels, { smoothIters: 1 });
  const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
  const polities = growPolities(padj, { count: 6, rng: mulberry32(9) });

  const payload = buildScenarioPayload({
    cells, terrain, provinces, polities, rings,
    coastRings,
    provinceNameOf: (i) => `省${i}`,
    polityNameOf: (k) => `国${k}`,
    colorOfProvince: () => '#887766',
    colorOfPolity: () => '#aa5544',
  });

  check('s1 省列表：只导出有环的省，且 id 唯一、点数 ≥3', () => {
    assert(payload.terrain.length > 0, '没有导出任何省');
    const ids = new Set();
    for (const p of payload.terrain) {
      assert(!ids.has(p.id), `id 重复：${p.id}`);
      ids.add(p.id);
      assert(p.points.length >= 3, `${p.id} 只有 ${p.points.length} 点`);
      assert(p.kind === 'land', `${p.id} kind=${p.kind}`);
      assert(typeof p.name === 'string' && p.name.length > 0, `${p.id} 没有名字`);
    }
    return `${payload.terrain.length} 省`;
  });

  check('s2 势力：只导出有省的势力，颜色/名字齐', () => {
    assert(payload.polities.length > 0, '没有导出势力');
    for (const g of payload.polities) {
      assert(/^cellpol_\d+$/.test(g.id), `势力 id 形状不对：${g.id}`);
      assert(g.name && g.color, `${g.id} 缺名字或颜色`);
    }
    assert(payload.polities.length <= polities.count, '势力数超过生成结果');
    return `${payload.polities.length} 势力`;
  });

  check('s3 归属：ownership 的键是省 id、值是已导出的势力 id', () => {
    const provIds = new Set(payload.terrain.map((p) => p.id));
    const polIds = new Set(payload.polities.map((g) => g.id));
    const keys = Object.keys(payload.ownership);
    assert(keys.length > 0, '没有任何归属');
    for (const k of keys) {
      assert(provIds.has(k), `归属键不在省列表：${k}`);
      assert(polIds.has(payload.ownership[k]), `归属值不在势力列表：${payload.ownership[k]}`);
    }
    return `${keys.length} 省有主`;
  });

  check('s4 高度图：grid 与 cells 同构、h 长度一致', () => {
    const { grid, h, shoreline } = payload.heightmap;
    eq(grid.cellsX, cells.cellsX, 'cellsX');
    eq(grid.cellsY, cells.cellsY, 'cellsY');
    eq(grid.points.length, cells.count, 'grid.points');
    eq(h.length, cells.count, 'h 长度');
    near(shoreline, terrain.seaLevel, 1e-9, 'shoreline');
    return `${grid.cellsX}×${grid.cellsY} / ${h.length} 格`;
  });

  check('s5 面积：省环面积之和 ≈ 陆地格面积之和（±10%）', () => {
    const cellByProv = new Float64Array(provinces.count);
    for (let i = 0; i < cells.count; i++) {
      const p = provinces.labels[i];
      if (p >= 0) cellByProv[p] += cells.area[i];
    }
    let ringSum = 0;
    let cellSum = 0;
    let worst = 0;
    let worstId = -1;
    for (const p of payload.terrain) {
      const idx = Number(String(p.id).split('_')[1]);
      let a = ringArea(p.points);
      for (const r of p.extraRings || []) a += ringArea(r.points);
      ringSum += a;
      cellSum += cellByProv[idx];
      const e = Math.abs(a - cellByProv[idx]) / Math.max(1e-6, cellByProv[idx]);
      if (e > worst) { worst = e; worstId = idx; }
    }
    const err = Math.abs(ringSum - cellSum) / Math.max(1e-6, cellSum);
    assert(err < 0.10, `面积误差 ${(err * 100).toFixed(2)}%；最差省 ${worstId} 误差 ${(worst * 100).toFixed(2)}%（openRings=${rings.stats.openRings}）`);
    return `${ringSum.toFixed(1)} / ${cellSum.toFixed(1)}（误差 ${(err * 100).toFixed(2)}%）`;
  });

  check('s6 meta：生成凭据齐全（generator/cells/provinces/polities/spacing）', () => {
    const m = payload.meta;
    eq(m.generator, 'cells', 'generator');
    eq(m.cells, cells.count, 'cells');
    eq(m.provinces, payload.terrain.length, 'provinces');
    eq(m.polities, payload.polities.length, 'polities');
    near(m.spacing, cells.spacing, 1e-9, 'spacing');
    return JSON.stringify(m);
  });

  check('s7 海岸环：来自同一批 cell 边，环数 > 0 且每环 ≥3 点', () => {
    assert(Array.isArray(payload.landFeatures), 'landFeatures 不是数组');
    assert(payload.landFeatures.length > 0, '一条海岸环都没有');
    for (const f of payload.landFeatures) {
      assert(f.points && f.points.length >= 3, '海岸环点数不足');
      for (const q of f.points) assert(Number.isFinite(q.x) && Number.isFinite(q.y), '海岸环坐标非数');
    }
    eq(payload.meta.coastRings, payload.landFeatures.length, 'coastRings 计数');
    return `${payload.landFeatures.length} 环 / ${payload.landFeatures.reduce((s, f) => s + f.points.length, 0)} 点`;
  });

  // ═══════════════════════════════════════════════════════════════════════
  // s8/s9 —— 生成器必须**连气候与湖一起产出**（2026-12-09 用户：“没数据说明生成器没做”）
  //
  // 病根（本轮修的）：`buildScenarioPayload` 旧版只写 `{h, grid, shoreline}`，
  // 于是 cells 世界（真正在用的生成器）生成出来永远没有 temp/prec/biome/lakes：
  // 画布「气温 / 降水 / 卫星影像」三档空白，河网也拿不到降水权重。
  // ═══════════════════════════════════════════════════════════════════════

  check('s8 气候：heightmap 带 temp/prec/biome，长度与 h 一致、且不是一堆常数', () => {
    const hm = payload.heightmap;
    const n = hm.h.length;
    for (const k of ['temp', 'prec', 'biome']) {
      assert(hm[k] && hm[k].length === n, `${k} 缺失或长度不对（${hm[k] && hm[k].length} vs ${n}）`);
    }
    assert(hm.climateSpec && Number.isFinite(hm.climateSpec.latitudeSpanDeg),
      'climateSpec.latitudeSpanDeg 没落盘 —— 之后“重算派生图层”会用另一个跨度算');
    const uniq = (arr) => new Set(Array.from(arr, (v) => Math.round(v))).size;
    // 负向：全 0 的数组长度也对，但那是“生成了个空壳”。气温至少要有几档、
    // 降水同理；群系至少要有 2 种（纯海洋世界除外 —— 这里陆地 45%，必有陆地群系）。
    assert(uniq(hm.temp) >= 5, `气温只有 ${uniq(hm.temp)} 种取值，基本等于没算`);
    assert(uniq(hm.prec) >= 5, `降水只有 ${uniq(hm.prec)} 种取值，基本等于没算`);
    assert(uniq(hm.biome) >= 2, `群系只有 ${uniq(hm.biome)} 种，陆地上一片同色`);
    return `temp ${uniq(hm.temp)} 档 / prec ${uniq(hm.prec)} 档 / biome ${uniq(hm.biome)} 种`;
  });

  check('s9 确定性：同 seed 两次生成，气候与湖逐值一致（不许用随机数）', () => {
    const again = buildScenarioPayload({
      cells, terrain, provinces, polities, rings,
      coastRings,
      provinceNameOf: (i) => `省${i}`,
      polityNameOf: (k) => `国${k}`,
      colorOfProvince: () => '#887766',
      colorOfPolity: () => '#aa5544',
    });
    const a = payload.heightmap, b = again.heightmap;
    for (const k of ['temp', 'prec', 'biome']) {
      assert(a[k].length === b[k].length, `${k} 长度不一致`);
      for (let i = 0; i < a[k].length; i++) {
        assert(a[k][i] === b[k][i], `${k}[${i}] 两次不同：${a[k][i]} vs ${b[k][i]}`);
      }
    }
    const la = JSON.stringify(a.lakes || []), lb = JSON.stringify(b.lakes || []);
    assert(la === lb, ' 湖（lakes）两次不一致');
    return '气候 + 湖逐值一致';
  });

  check('s10 湖：形状是 {level, cells}，索引在界内、条数受封顶', () => {
    const lakes = payload.heightmap.lakes || [];
    assert(Array.isArray(lakes), 'lakes 不是数组');
    let cellsTotal = 0;
    for (const lk of lakes) {
      assert(typeof lk.level === 'number' && Number.isFinite(lk.level), '湖没有水位');
      assert(Array.isArray(lk.cells) && lk.cells.length >= 8, `湖只有 ${lk.cells && lk.cells.length} 格（口径 minArea=8）`);
      for (const i of lk.cells) {
        assert(Number.isInteger(i) && i >= 0 && i < payload.heightmap.h.length, `湖格下标越界：${i}`);
        assert(payload.heightmap.h[i] >= 20, '湖格不在陆地上（会画到海里）');
      }
      cellsTotal += lk.cells.length;
    }
    // 这一份 fixture 不保证一定有湖（取决于 seed 的洼地）；没有就明确报“0 条”，
    // 不假装通过 —— 真要验“有湖”，用真实 415 省项目（`desite` 底图有 4 条湖）做真机那条。
    return lakes.length ? `${lakes.length} 条 / ${cellsTotal} 格` : '0 条（本 fixture 无洼地湖）';
  });

  // ── s11/s12：文化 / 宗教（同一类缺口：生成器没做）──────────────────────────
  check('s11 文化/宗教：逐格通道 + 元数据一起产出，且陆地上真的有分区', () => {
    const hm = payload.heightmap;
    const n = hm.h.length;
    for (const k of ['culture', 'religion']) {
      assert(hm[k] && hm[k].length === n, `${k} 通道缺失或长度不对`);
    }
    assert(Array.isArray(hm.cultures) && hm.cultures.length >= 2, `文化元数据只有 ${(hm.cultures || []).length} 条`);
    assert(Array.isArray(hm.religions) && hm.religions.length >= 2, `宗教元数据只有 ${(hm.religions || []).length} 条`);
    for (const c of hm.cultures) {
      assert(typeof c.name === 'string' && c.name.length, '文化没有名字');
      assert(/^#[0-9a-fA-F]{6}$/.test(String(c.color)), `文化颜色不合法：${c.color}`);
    }
    // 陆地上不许全是同一个文化（那等于没分区）
    const landIdx = [];
    for (let i = 0; i < n; i++) if (hm.h[i] >= 20) landIdx.push(hm.culture[i]);
    const uniq = new Set(landIdx);
    assert(uniq.size >= 2, `陆地文化只有 ${uniq.size} 种，没分区`);
    assert(hm.culture[0] === 0 || hm.h[0] < 20, '海格不该有文化');
    return `${hm.cultures.length} 文化 / ${hm.religions.length} 宗教，陆地 ${uniq.size} 区`;
  });

  check('s12 文化/宗教：省份摘要字段齐全（属性面板与“按文化分组建势力”都读它）', () => {
    let withCulture = 0;
    for (const p of payload.terrain) {
      if (!p.cultureId) continue;
      withCulture++;
      assert(typeof p.culture === 'string' && p.culture.length, `${p.id} 有 cultureId 却没有名字`);
      assert(/^#[0-9a-fA-F]{6}$/.test(String(p.cultureColor)), `${p.id} 的 cultureColor 不合法`);
      assert(Number.isInteger(p.religionId) && p.religionId > 0, `${p.id} 没有宗教`);
    }
    assert(withCulture === payload.terrain.length,
      `只有 ${withCulture}/${payload.terrain.length} 个省拿到文化 —— 形心落海的省没有被兜住`);
    return `${withCulture}/${payload.terrain.length} 省有文化`;
  });

  // 2026-12-25：cells 生成器的地形注记（store 接线那一侧由 test_terrain_labels g5 守；
  // 这里验 cells 真实产出的 heightmap 喂给 buildAutoTerrainLabels 真能出注记，不是空转）。
  check('s13 地形注记：cells 高度图能出注记（山系/海域/平原，名字/几何齐全）', () => {
    const auto = buildAutoTerrainLabels(payload.heightmap, { seed: 7, seaLevel: payload.heightmap.shoreline });
    assert(Array.isArray(auto.labels) && auto.labels.length > 0,
      `cells 高度图生不出注记：0 条（stats=${JSON.stringify(auto.stats)}）`);
    assert(auto.stats.seas > 0, '没有海域注记（图边水域连通块应出 sea 条）');
    for (const lb of auto.labels) {
      assert(['range', 'sea', 'plain'].includes(lb.kind), `注记 kind 非法：${lb.kind}`);
      assert(typeof lb.name === 'string' && lb.name.length > 0, '注记没有名字');
      assert(Array.isArray(lb.points) && lb.points.length >= (lb.kind === 'plain' ? 1 : 2), `${lb.kind} 注记几何不足`);
    }
    return `${auto.labels.length} 条（山 ${auto.stats.ranges} / 海 ${auto.stats.seas} / 原 ${auto.stats.plains}）`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  — ${r.detail}` : ''}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('测试崩溃：', (err && err.stack) || err);
  process.exitCode = 1;
}).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 不影响结论 */ }
});
