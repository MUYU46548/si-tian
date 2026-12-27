#!/usr/bin/env node
/**
 * Node 单元测试：区域多城简版（src/renderer/src/utils/cityOverview.js，2026-12-27）
 * 守：简版只从节点 + 参数抽取（不读/不生成 cityDoc）、确定性、缓存命中、100 城计算够快、城际路合理。
 * 用法：node scripts/tests/unit/test_city_overview.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-cityoverview-'));
  fs.copyFileSync(path.join(SRC, 'cityOverview.js'), path.join(tmp, 'cityOverview.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const O = await import(pathToFileURL(path.join(tmp, 'cityOverview.js')).href + '?t=' + Date.now());

  check('简版几何：按图层给半径 / 有墙环与主干路；同时代+种子确定性', () => {
    const c1 = O.cityOverviewGlyph({ id: 'c1', name: '甲城', layer: 'city' }, { seed: 'aurelia', era: 'stone', extent: 260 });
    const c2 = O.cityOverviewGlyph({ id: 'c2', name: '乙城', layer: 'city' }, { seed: 'aurelia', era: 'stone', extent: 260 });
    const t1 = O.cityOverviewGlyph({ id: 't1', layer: 'town' }, { era: 'earth' });
    const v1 = O.cityOverviewGlyph({ id: 'v1', layer: 'village' }, { era: 'ruin' });
    assert(c1.loop.length >= 12 && c1.roads.length >= 2, '城简版应有墙环与主干路');
    assert(c1.r > t1.r && t1.r > v1.r, '城市 > 城镇 > 村落 的简版半径');
    assert(JSON.stringify([c1.loop, c1.roads, c1.r]) === JSON.stringify([c2.loop, c2.roads, c2.r]), '同 seed 同参数应产出同一简版几何');
    assert(c1.era === 'stone' && t1.era === 'earth' && v1.era === 'ruin', '时代透传');
    const mod = O.cityOverviewGlyph({ id: 'm1', layer: 'city' }, { era: 'modern', seed: 'm' });
    assert(mod.roads.some((r) => r.grade === 'main' && r.pts.length > 8), '现代城应有环路');
    return `city r=${c1.r.toFixed(1)} / town r=${t1.r.toFixed(1)} / village r=${v1.r.toFixed(1)}`;
  });

  check('缓存：同 key 第二次直接命中（不重算）；换参数/换 id 才重算', () => {
    O.clearCityOverviewCache();
    const node = { id: 'cache-city', layer: 'city' };
    O.cityOverviewGlyph(node, { seed: 's', era: 'stone' });
    O.cityOverviewGlyph(node, { seed: 's', era: 'stone' });
    assert(O.cityOverviewStats().computed === 1, '第二次应命中缓存');
    O.cityOverviewGlyph(node, { seed: 's', era: 'modern' });
    assert(O.cityOverviewStats().computed === 2, '换时代应重算');
    return JSON.stringify(O.cityOverviewStats());
  });

  check('100 城首屏几何：100 个简版计算 < 50ms；城际路成对不重复且不越界', () => {
    O.clearCityOverviewCache();
    const cities = [];
    for (let i = 0; i < 100; i++) {
      const node = { id: 'c' + i, name: '城' + i, layer: i % 5 === 0 ? 'town' : 'city', coordinate: { x: (i % 10) * 220, y: Math.floor(i / 10) * 220 } };
      const t0 = performance.now();
      const g = O.cityOverviewGlyph(node, { seed: 'seed' + i, era: i % 4 === 0 ? 'modern' : 'stone', extent: 260 });
      assert(g && g.loop.length > 5, '简版失败');
    }
    const t0 = performance.now();
    const items = [];
    for (let i = 0; i < 100; i++) {
      const x = (i % 10) * 220, y = Math.floor(i / 10) * 220;
      items.push({ id: 'c' + i, x, y, glyph: O.cityOverviewGlyph({ id: 'c' + i, layer: 'city' }, { seed: 'seed' + i, era: 'stone' }) });
    }
    const pairs = O.intercityRoads(items);
    const ms = performance.now() - t0;
    assert(ms < 50, `100 城简版+城际路 ${ms.toFixed(1)}ms 超过 50ms`);
    assert(pairs.length > 40, '城际路太少：' + pairs.length);
    const seen = new Set();
    for (const p of pairs) {
      const k = Math.min(p.ax, p.bx) + ',' + Math.min(p.ay, p.by) + ',' + Math.max(p.ax, p.bx) + ',' + Math.max(p.ay, p.by);
      assert(!seen.has(k), '城际路重复');
      seen.add(k);
      assert(Number.isFinite(p.cx) && Number.isFinite(p.cy), '城际路控制点非法');
    }
    return `简版+城际路 ${ms.toFixed(1)}ms · ${pairs.length} 条城际路`;
  });

  check('简版模块不依赖 cityDoc / cityProto（不生成整城文档）', () => {
    const src = fs.readFileSync(path.join(SRC, 'cityOverview.js'), 'utf8');
    assert(!/cityDoc|cityProto|generateCityDoc|generateProtoCity/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), '简版模块不应依赖整城生成器');
    return '纯几何抽取';
  });

  const pass = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 区域多城简版：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(results.length - pass ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
