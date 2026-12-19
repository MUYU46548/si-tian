#!/usr/bin/env node
/**
 * Node 单元测试：地图范围（全球/局部）+ 边缘摆动 + 高纬破碎（2026-12-19，卡 4b45c3cd）
 *
 * 用户原话：
 *   “好像整个世界都是被切出来的一样，陆地有明显矩形框。真实地图里高纬度是破碎的。
 *     另外部分用户可能不会画全球地图，只需要画一个局部。这时候边缘可以不需要海区，
 *     陆地直接顶满边界。”
 *
 * 判据（纯函数，Node 直接跑；fixture 1600×1000 / spacing 24 / seed 7 / landRatio 0.45）：
 *   m1 局部图（mapScope=0）：陆地触到图幅四边；全球图（默认）四边 0 个陆格触边
 *   m2 全球图不再矩形等宽带：顶陆 y 的 p75-p25 显著变宽（摆动 + 高纬破碎各自有贡献）
 *   m3 高纬破碎：上下 16% 带内出现多个陆块/群岛（带内陆块数 ↑、带内陆地占比 ↓）
 *   m4 同 seed 可复现；4 个新参数分别改产物都有效（不是写了不生效）
 *   m5 局部图省环：顶满图幅边的陆地省有 frame 边界段、省环不碎（openRings=0）、helper 幂等
 *   m6 源码闸门：terrain 读 4 参数；borders 有 frame 标记/coast 跳过 frame；接线透传 + 面板控件
 *
 * 用法：node scripts/tests/unit/test_map_scope.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `mapscope-${process.pid}-${Date.now()}`);

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}

async function main() {
  // 与 test_cell_scenario / make_cells_accept_scene 同口径：把 product modules 摊到 TMP，相对 import 补 .js
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  for (const f of fs.readdirSync(path.join(SRC, 'provinceGen'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'provinceGen', f), path.join(TMP, 'provinceGen', f));
  }
  for (const f of fs.readdirSync(path.join(SRC, 'fmg'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'fmg', f), path.join(TMP, 'fmg', f));
  }
  for (const f of fs.readdirSync(SRC)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, f), path.join(TMP, f));
  }
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g, (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixSpec(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(TMP);
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));

  const imp = (rel) => import(pathToFileURL(path.join(TMP, rel)).href);
  const { buildCells } = await imp('provinceGen/cells.js');
  const { buildTerrain } = await imp('provinceGen/terrain.js');
  const { growProvinces } = await imp('provinceGen/provinces.js');
  const { buildProvinceBorders, buildProvinceRings, buildCoastRings, withMapBoundarySegments, provinceBorderEdges } = await imp('provinceGen/borders.js');

  const W = 1600, H = 1000, SP = 24, SEED = 7, LAND = 0.45;
  const cells = buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(SEED) });
  const cx = cells.cellsX, cy = cells.cellsY;
  const P = cells.points;
  const build = (o) => buildTerrain(cells, { seed: SEED, landRatio: LAND, ...o });
  const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };

  /** 顶陆 y（每列最北陆格）的 p25/p50/p75 与“带宽” p75-p25 */
  const topStats = (t) => {
    const top = [];
    for (let col = 0; col < cx; col++) {
      let mn = Infinity;
      for (let row = 0; row < cy; row++) { const i = row * cx + col; if (t.land[i]) { const y = P[i * 2 + 1]; if (y < mn) mn = y; } }
      if (mn < Infinity) top.push(mn);
    }
    return { p25: q(top, 0.25), p50: q(top, 0.5), p75: q(top, 0.75), spread: q(top, 0.75) - q(top, 0.25), n: top.length };
  };
  /** 上（下）polarFragBand 带内的陆块数与陆地占比（限制在带内做连通，岛屿会被分开数） */
  const polarStats = (t, bandFrac = 0.16) => {
    const band = H * bandFrac;
    const inBand = (i) => P[i * 2 + 1] < band || P[i * 2 + 1] > H - band;
    const seen = new Uint8Array(cells.count);
    let comps = 0, land = 0, tot = 0;
    for (let i = 0; i < cells.count; i++) {
      if (inBand(i)) { tot++; if (t.land[i]) land++; }
      if (!inBand(i) || !t.land[i] || seen[i]) continue;
      comps++;
      const st = [i]; seen[i] = 1;
      while (st.length) {
        const c = st.pop();
        for (const j of cells.neighbors[c]) if (inBand(j) && t.land[j] && !seen[j]) { seen[j] = 1; st.push(j); }
      }
    }
    return { comps, landRatio: land / Math.max(1, tot), land, tot };
  };
  /** 触到图幅边的陆格（按裁切多边形顶点落在 x=0/W 或 y=0/H 判，不是按质心靠近） */
  const frameTouch = (t) => {
    const eps = 1e-3;
    const cnt = { T: 0, B: 0, L: 0, R: 0 };
    for (let i = 0; i < cells.count; i++) {
      if (t.land[i] !== 1) continue;
      const poly = cells.polys[i];
      if (!poly) continue;
      for (let k = 0; k < poly.length; k += 2) {
        const x = poly[k], y = poly[k + 1];
        if (Math.abs(y) < eps) cnt.T++;
        if (Math.abs(y - H) < eps) cnt.B++;
        if (Math.abs(x) < eps) cnt.L++;
        if (Math.abs(x - W) < eps) cnt.R++;
      }
    }
    return cnt;
  };

  const g0 = build({ edgeWobble: 0, polarFragAmp: 0 });
  const gw = build({ polarFragAmp: 0 });           // 只开边缘摆动
  const gp = build({ edgeWobble: 0 });            // 只开高纬破碎
  const gd = build({});                            // 默认（全开）
  const loc = build({ mapScope: 0 });

  check('m1 局部图陆地顶到图幅四边；全球图四边 0 个陆格触边', () => {
    const gl = frameTouch(gd);
    assert(gl.T + gl.B + gl.L + gl.R === 0, `全球图陆地顶到了图幅边：${JSON.stringify(gl)}（图幅四边必须留海）`);
    const lc = frameTouch(loc);
    for (const s of ['T', 'B', 'L', 'R']) assert(lc[s] > 0, `局部图 ${s} 边没有陆地顶满（${JSON.stringify(lc)}）`);
    return `global 0 触边 · local T/B/L/R=${lc.T}/${lc.B}/${lc.L}/${lc.R}`;
  });

  check('m2 全球图不再矩形等宽带：顶陆 y 带宽 p75-p25 显著变宽（摆动+破碎各有贡献）', () => {
    const s0 = topStats(g0), sw = topStats(gw), sp = topStats(gp), sd = topStats(gd);
    assert(sd.spread > s0.spread * 3,
      `默认顶陆带宽 ${sd.spread.toFixed(1)} 没比无摆动无破碎 ${s0.spread.toFixed(1)} 宽 3 倍以上（矩形框还在）`);
    assert(sw.spread > s0.spread * 1.5, `只开边缘摆动后带宽 ${sw.spread.toFixed(1)} vs ${s0.spread.toFixed(1)}，摆动没生效`);
    assert(sp.spread > s0.spread * 2, `只开高纬破碎后带宽 ${sp.spread.toFixed(1)} vs ${s0.spread.toFixed(1)}，破碎没生效`);
    return `带宽：无 ${s0.spread.toFixed(1)} → 只摆 ${sw.spread.toFixed(1)} / 只碎 ${sp.spread.toFixed(1)} / 默认 ${sd.spread.toFixed(1)}`;
  });

  check('m3 高纬破碎：上下 16% 带内出现多个陆块/群岛（带内陆块 ↑、陆地占比 ↓）', () => {
    const p0 = polarStats(gw, 0.16);            // 无破碎基线（只有边缘摆动）
    const pd = polarStats(gd, 0.16);            // 默认
    assert(pd.comps >= 6, `默认高纬带内只有 ${pd.comps} 个陆块（要 ≥6：群岛/峡湾）`);
    assert(p0.comps <= 4, `对照组（不开破碎）带内陆块不该这么多：${p0.comps}`);
    assert(pd.comps >= p0.comps + 2, `高纬陆块没变多：${p0.comps} → ${pd.comps}`);
    assert(pd.landRatio < p0.landRatio * 0.6,
      `高纬带内陆地占比没降下来：默认 ${(pd.landRatio * 100).toFixed(1)}% vs 不开破碎 ${(p0.landRatio * 100).toFixed(1)}%`);
    return `带内陆块 ${p0.comps} → ${pd.comps}；陆地占比 ${(p0.landRatio * 100).toFixed(1)}% → ${(pd.landRatio * 100).toFixed(1)}%`;
  });

  check('m4 同 seed 可复现；4 个新参数分别改产物都有效', () => {
    const again = build({});
    let same = true;
    for (let i = 0; i < cells.count; i++) if (again.land[i] !== gd.land[i]) { same = false; break; }
    assert(same, '同 seed 两次 terrain 的 land 不一致（不可复现）');
    // mapScope：局部 vs 全球触边
    assert(frameTouch(loc).T > 0 && frameTouch(gd).T === 0, 'mapScope 改了但触边结果没变');
    // edgeWobble：带宽
    assert(topStats(gw).spread > topStats(g0).spread * 1.5, 'edgeWobble 改了但顶陆带宽没变');
    // polarFragAmp：带内陆块
    assert(polarStats(gd).comps > polarStats(gw).comps, 'polarFragAmp 改了但高纬陆块数没变');
    // polarFragBand：带更宽 → 带内陆块更多/占比更低
    const b8 = polarStats(build({ polarFragBand: 0.08 }), 0.08);
    const b24 = polarStats(build({ polarFragBand: 0.24 }), 0.24);
    assert(b24.comps > b8.comps, `polarFragBand 0.08→0.24 带内陆块没变多：${b8.comps}→${b24.comps}`);
    return `same ✓ · mapScope/edgeWobble/polarFragAmp/polarFragBand 全生效（band comps ${b8.comps}→${b24.comps}）`;
  });

  check('m5 局部图省环：顶满图幅边的陆地省有 frame 边界段、省环不碎、helper 幂等', () => {
    const prov = growProvinces(cells, loc, { count: 60, rng: mulberry32(SEED + 1) });
    const tc = withMapBoundarySegments(cells, prov.labels);
    const tc2 = withMapBoundarySegments(tc, prov.labels);
    assert(tc2 === tc, 'withMapBoundarySegments 不幂等（重复补边界段会让共边重复）');
    assert(tc.__frameSegments === true && tc.segments.length > cells.segments.length, '没有追加图幅边界段');
    const pe = provinceBorderEdges(tc, prov.labels);
    const frameEdges = pe.edges.filter((e) => e.frame).length;
    assert(frameEdges > 0, '局部图里没有任何 frame 边界段（陆地省环会开链）');
    const borders = buildProvinceBorders(cells, prov.labels, { smoothIters: 1 });
    const frameInBorders = borders.edges.filter((e) => e.frame).length;
    assert(frameInBorders === frameEdges, `buildProvinceBorders 里的 frame 段 ${frameInBorders} ≠ ${frameEdges}`);
    const rings = buildProvinceRings(cells, prov.labels, borders);
    assert(rings.stats.openRings === 0, `局部图省环有 ${rings.stats.openRings} 条 <3 点碎片`);
    const coast = buildCoastRings(cells, prov.labels, { smoothIters: 1 });
    assert(coast.length > 0, '局部图没有海岸环');
    return `frame 段 ${frameEdges} / 省 ${prov.count} / openRings=0 / coast ${coast.length} 环`;
  });

  check('m6 源码闸门：terrain 读 4 参数；borders frame 标记 + coast 跳过；接线/面板透传', () => {
    const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
    const terrain = rd('src/renderer/src/utils/provinceGen/terrain.js');
    for (const k of ['mapScope', 'edgeWobble', 'polarFragBand', 'polarFragAmp']) {
      assert(terrain.includes(`genParam(o, '${k}')`), `terrain.js 没读参数 ${k}`);
    }
    assert(/withMapBoundarySegments\(cells, labels\)/.test(rd('src/renderer/src/utils/provinceGen/borders.js')), 'buildProvinceBorders/buildCoastRings 没补图幅边界段');
    const borders = rd('src/renderer/src/utils/provinceGen/borders.js');
    assert(/export function withMapBoundarySegments/.test(borders), '缺少 withMapBoundarySegments');
    assert(/frame\s*=\s*ca\s*<\s*0\s*\|\|\s*cb\s*<\s*0/.test(borders), 'provinceBorderEdges 没标 frame');
    assert(/!e\.frame/.test(borders), 'buildCoastRings 没跳过 frame 边');
    const se = rd('src/renderer/src/store/geodataModules/scenarioEditing.js');
    for (const k of ['mapScope', 'edgeWobble', 'polarFragBand', 'polarFragAmp']) {
      assert(se.includes(`genParam(opts, '${k}')`), `scenarioEditing.js 没透传 ${k}`);
    }
    assert(/mapScope:\s*genParam\(opts,\s*'mapScope'\)/.test(se), 'buildScenarioPayload 没带 mapScope（heightmap.mapScope 写不进去）');
    assert(/mapScope:\s*o\.mapScope === 0 \? 0 : 1/.test(rd('src/renderer/src/utils/provinceGen/scenario.js')),
      'scenario.js 没把 mapScope 写进 heightmap（渲染端无法区分全球/局部）');
    assert(/mapScope:\s*MAP_SCOPE/.test(rd('scripts/tests/tools/make_cells_accept_scene.mjs')),
      '验收夹具没把 mapScope 传进 payload');
    const fmg = rd('src/renderer/src/components/FmgPanel.vue');
    assert(/data-testid="fmg-map-scope"/.test(fmg), 'FmgPanel 没加范围控件');
    assert(/mapScope:\s*params\.mapScope/.test(fmg), 'FmgPanel 的生成按钮没传 mapScope');
    return 'terrain×4 / withMapBoundarySegments+frame / coast!frame / 透传×4 / 面板控件';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 地图范围/高纬破碎 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('用例自身崩溃：', e && e.stack ? e.stack : e); process.exit(1); });
