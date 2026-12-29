#!/usr/bin/env node
// 千星探针（2026-12-29 · G1）：星图生成器在 120 / 300 / 1000 / 2000 星的耗时与指标。
//
// 用法：node scripts/tests/tools/probe_galaxy_scale.mjs [--json]
//
// 口径：
//   · 纯函数路径（无 DOM / 无 store）：generateGalaxy（生成 + 自验）→ toSiTianEntities（转司天实体）
//     → layoutDomains / layoutGalaxies / factionBorders / galaxyFrame（画布每次开图/重绘都算的那套）；
//   · “帧时间 / 开图时间”在真机里要另测（本脚本只量纯函数段，数字是 Node 20+ 单线程）；
//   · 1000 / 2000 星必须调小 minDistance（默认 30 放不下）—— 这组参数就是探针的“千星档”：
//       1000 星：knn · 度上限 6 · minDistance 10 · 12 星域 · clusterSpread 80（spiral）
//       2000 星：knn · 度上限 6 · minDistance 6 · 16 星域 · clusterSpread 70（disc）
// 退出码：0 = 四档都生成成功且硬指标（重叠对 0 / 最大度 ≤ cap / 连通分量 1）通过。
import { performance } from 'node:perf_hooks';
import { generateGalaxy, presetParams, toSiTianEntities, GEN_SHAPES } from '../../../src/renderer/src/galaxy/generator.js';
import {
  layoutDomains, layoutGalaxies, factionBorders, galaxyFrame,
} from '../../../src/renderer/src/utils/galaxyLayout.js';

const CASES = [
  { key: 'A 120', params: { ...presetParams('A') } },
  { key: 'C 300', params: { ...presetParams('C') } },
  { key: '1000', params: { ...presetParams('C'), nodeCount: 1000, edgeRule: 'knn', edgeDegreeCap: 6, minDistance: 10, clusterCount: 12, clusterSpread: 80 } },
  { key: '2000', params: { ...presetParams('C'), nodeCount: 2000, edgeRule: 'knn', edgeDegreeCap: 6, minDistance: 6, clusterCount: 16, clusterSpread: 70, shape: 'disc' } },
];

function runCase(c) {
  const row = { key: c.key, params: c.params };
  const t0 = performance.now();
  let gen;
  try {
    gen = generateGalaxy(c.params);
  } catch (e) {
    return { ...row, ok: false, error: (e && e.message) || String(e) };
  }
  const tGen = performance.now() - t0;
  const t1 = performance.now();
  const ent = toSiTianEntities(gen, { worldId: 'probe_world', idPrefix: 'probe' });
  const tEnt = performance.now() - t1;
  const t2 = performance.now();
  const domNodes = layoutDomains(ent.domains, {});
  const galNodes = layoutGalaxies(ent.galaxies, domNodes, {});
  const frame = galaxyFrame(domNodes, galNodes);
  const borders = factionBorders({ domainNodes: domNodes, galaxyNodes: galNodes });
  const tLayout = performance.now() - t2;
  const m = gen.metrics || {};
  return {
    ...row,
    ok: true,
    msGen: Math.round(tGen), msEnt: Math.round(tEnt), msLayout: Math.round(tLayout),
    domains: ent.domains.length, stars: ent.galaxies.length, planets: ent.planets.length,
    lanes: ent.lanes.length, avgDegree: Number(m.avgDegree || 0), maxDegree: m.maxDegree || 0,
    components: m.components, overlapPairs: m.overlapPairs, borders: borders.length,
    frameRadius: Math.round(frame.radius || 0),
  };
}

const rows = CASES.map(runCase);

// 六种形态在同一档（120 星）下都要能生成 + 硬指标不掉
const shapeRows = [];
for (const shape of GEN_SHAPES) {
  const p = { ...presetParams('A'), shape };
  try {
    const g = generateGalaxy(p);
    shapeRows.push({
      shape, ok: true, maxDegree: g.metrics.maxDegree, components: g.metrics.components,
      overlapPairs: g.metrics.overlapPairs, lanes: g.edges.length,
    });
  } catch (e) {
    shapeRows.push({ shape, ok: false, error: (e && e.message) || String(e) });
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ rows, shapeRows }, null, 2));
} else {
  console.log('== 千星探针（Node 纯函数段；单线程）==');
  const head = ['档位', '生成ms', '实体ms', '布局+领土ms', '星域', '恒星', '行星', '航道', '平均度', '最大度', '连通', '重叠', '边界', '盘半径'];
  console.log(head.join('\t'));
  for (const r of rows) {
    if (!r.ok) { console.log(`${r.key}\tFAIL\t${r.error}`); continue; }
    console.log([
      r.key, r.msGen, r.msEnt, r.msLayout, r.domains, r.stars, r.planets, r.lanes,
      r.avgDegree.toFixed(2), r.maxDegree, r.components, r.overlapPairs, r.borders, r.frameRadius,
    ].join('\t'));
  }
  console.log('\n== 六种形态（120 星 · 预设 A 基参数）==');
  for (const s of shapeRows) {
    console.log(s.ok
      ? `${s.shape}\tok  航道=${s.lanes} 最大度=${s.maxDegree} 连通=${s.components} 重叠=${s.overlapPairs}`
      : `${s.shape}\tFAIL ${s.error}`);
  }
}

const bad = rows.some((r) => !r.ok
  || r.overlapPairs !== 0
  || r.maxDegree > r.params.edgeDegreeCap
  || (r.params.edgeDegreeCap >= 3 && r.params.nodeCount >= 12 && r.components !== 1))
  || shapeRows.some((s) => !s.ok);
process.exit(bad ? 1 : 0);
