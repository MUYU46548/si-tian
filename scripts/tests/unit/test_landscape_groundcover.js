#!/usr/bin/env node
/**
 * Node 单元测试：地被植物几何（groundCover.js，移植 Terrace Lab GroundCover.gd）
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
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const NAMES = ['bush', 'grass', 'tall', 'gold', 'white', 'fungi', 'litter', 'reeds', 'pads',
  'fern', 'blossoms', 'dry_grass', 'agave'];

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-ground-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.copyFileSync(path.join(SRC, 'biomeColors.js'), path.join(tmp, 'biomeColors.js'));
  fs.copyFileSync(path.join(SRC, 'heightMath.js'), path.join(tmp, 'heightMath.js'));
  fs.mkdirSync(path.join(tmp, 'landscape'), { recursive: true });
  fs.copyFileSync(path.join(SRC, 'landscape', 'groundCover.js'), path.join(tmp, 'landscape', 'groundCover.js'));
  fs.copyFileSync(path.join(SRC, 'landscape', 'treeForms.js'), path.join(tmp, 'landscape', 'treeForms.js'));
  const G = await import(pathToFileURL(path.join(tmp, 'landscape', 'groundCover.js')).href + '?t=' + Date.now());
  const { BIOME_KEYS } = await import(pathToFileURL(path.join(tmp, 'heightMath.js')).href);

  check('C1 13 种地被/花草都能生成自洽几何且数值有限', () => {
    for (const n of NAMES) {
      const g = G.buildGroundCoverGeometry(n);
      assert(g.tris > 0, n + ' 三角形为 0');
      assert(g.positions.length === g.tris * 9 && g.normals.length === g.tris * 9 && g.colors.length === g.tris * 9, n + ' 数组长度不符');
      assert(g.positions.every(Number.isFinite) && g.normals.every(Number.isFinite), n + ' 出现非有限数');
      const id = G.PLANT[n.toUpperCase()];
      if (id != null) {
        const byId = G.buildGroundCoverGeometry(id);
        assert(byId.tris === g.tris, n + ' 名字与数值 ID 结果不一致');
      }
    }
  });

  check('C2 确定性：同 kind 逐字节一致，不同 kind 形状不同', () => {
    const a = G.buildGroundCoverGeometry('grass');
    const b = G.buildGroundCoverGeometry('grass');
    assert(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer)), '不可复现');
    const t = G.buildGroundCoverGeometry('tall');
    assert(a.tris !== t.tris || !Buffer.from(a.positions.buffer).equals(Buffer.from(t.positions.buffer)), '不同地被形态相同');
  });

  check('C3 尺寸量级：草高 ~0.2–0.45m，灌木更高', () => {
    const maxY = (g) => { let m = -Infinity; for (let i = 1; i < g.positions.length; i += 3) m = Math.max(m, g.positions[i]); return m; };
    const grass = maxY(G.buildGroundCoverGeometry('grass'));
    const reeds = maxY(G.buildGroundCoverGeometry('reeds'));
    const bush = maxY(G.buildGroundCoverGeometry('bush'));
    assert(grass > 0.15 && grass < 0.9, '草高异常：' + grass);
    assert(reeds > grass, '芦苇应高于草：' + reeds + ' vs ' + grass);
    assert(bush > 0.3, '灌木太矮：' + bush);
  });

  check('C4 群系组合表覆盖司天全部 BIOME_KEYS', () => {
    for (const k of BIOME_KEYS) {
      assert(Array.isArray(G.BIOME_GROUNDCOVER[k]), '缺群系：' + k);
      for (const item of G.BIOME_GROUNDCOVER[k]) assert(NAMES.includes(item), k + ' 出现未登记地被：' + item);
    }
  });

  check('C5 源码守卫：MIT 署名与上游出处', () => {
    const src = fs.readFileSync(path.join(SRC, 'landscape', 'groundCover.js'), 'utf8');
    assert(src.includes('Copyright (c) 2026 BugMaker') && src.includes('MIT License'), '缺 MIT 署名');
    assert(src.includes('vendor/lowpoly-terrain/Scripts/Vegetation/GroundCover.gd'), '缺上游出处');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' —— ' + r.detail));
  console.log(`\n=== 地被几何 ${results.length - bad.length}/${results.length} 通过 ===`);
  process.exitCode = bad.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
