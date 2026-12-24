#!/usr/bin/env node
/**
 * Node 单元测试：树种几何移植（treeForms.js）
 *
 * 覆盖：15 个物种可生成、数组自洽且数值有限、确定性、LOD 递减、松/阔形态差异、尺度、MIT 署名。
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'landscape');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const KINDS = ['oak', 'broadleaf', 'pine', 'birch', 'willow', 'maple', 'gold', 'dead', 'elder', 'young',
  'palm', 'cactus', 'acacia', 'cherry', 'jungle', 'fern', 'blossoms', 'dry_grass', 'agave'];

function bbox(g) {
  let minY = Infinity, maxY = -Infinity, maxR = 0;
  for (let i = 0; i < g.positions.length; i += 3) {
    const y = g.positions[i + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const r = Math.hypot(g.positions[i], g.positions[i + 2]);
    if (r > maxR) maxR = r;
  }
  return { minY, maxY, maxR };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-trees-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.copyFileSync(path.join(SRC, 'treeForms.js'), path.join(tmp, 'treeForms.js'));
  const T = await import(pathToFileURL(path.join(tmp, 'treeForms.js')).href + '?t=' + Date.now());

  check('T1 15 个物种都能生成自洽几何且数值有限', () => {
    for (const k of KINDS) {
      const g = T.buildTreeGeometry(k, { seed: 7, lod: 0 });
      assert(g.tris > 5, k + ' 三角形太少：' + g.tris);
      assert(g.positions.length === g.tris * 9, k + ' positions 长度不符');
      assert(g.normals.length === g.tris * 9 && g.colors.length === g.tris * 9, k + ' normals/colors 长度不符');
      assert(g.positions.every(Number.isFinite) && g.normals.every(Number.isFinite), k + ' 出现非有限数');
      assert(g.colors.every((v) => v >= 0 && v <= 1), k + ' 颜色越界');
    }
  });

  check('T2 确定性：同 seed 逐字节一致，不同 seed 有差异', () => {
    for (const k of ['oak', 'pine', 'cherry', 'palm']) {
      const a = T.buildTreeGeometry(k, { seed: 42, lod: 0 });
      const b = T.buildTreeGeometry(k, { seed: 42, lod: 0 });
      assert(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer)), k + ' 不可复现');
      const c = T.buildTreeGeometry(k, { seed: 43, lod: 0 });
      assert(!Buffer.from(a.positions.buffer).equals(Buffer.from(c.positions.buffer)), k + ' 换 seed 没变化');
    }
  });

  check('T3 LOD 递减：lod 2 显著少于 lod 0', () => {
    for (const k of ['oak', 'pine', 'willow', 'dead', 'jungle']) {
      const l0 = T.buildTreeGeometry(k, { seed: 5, lod: 0 }).tris;
      const l2 = T.buildTreeGeometry(k, { seed: 5, lod: 2 }).tris;
      assert(l2 < l0, k + ' LOD 未递减：' + l0 + ' -> ' + l2);
    }
  });

  check('T4 形态与尺度：橡树约 9m 高、松树与阔叶明显不同形', () => {
    const oak = T.buildTreeGeometry('oak', { seed: 3, lod: 0 });
    const pine = T.buildTreeGeometry('pine', { seed: 3, lod: 0 });
    const ob = bbox(oak), pb = bbox(pine);
    assert(ob.maxY > 7 && ob.maxY < 13, '橡树高度异常：' + ob.maxY);
    assert(ob.maxR > 1.5 && pb.maxR > 0.8, '树冠横向尺寸异常');
    assert(oak.tris !== pine.tris, '松树与橡树形态完全相同');
    const young = bbox(T.buildTreeGeometry('young', { seed: 3, lod: 0 }));
    assert(young.maxY < ob.maxY * 0.6, '幼树应明显更矮');
  });

  check('T5 物种名解析：别名与未知回落', () => {
    assert(T.resolveTreeKind('olive') === 'oak', 'olive 应映射 oak');
    assert(T.resolveTreeKind('palm') === 'palm', 'palm 应保留');
    assert(T.resolveTreeKind('unknown-x') === 'broadleaf', '未知应回落 broadleaf');
  });

  check('T6 源码守卫：MIT 署名与上游出处', () => {
    const src = fs.readFileSync(path.join(SRC, 'treeForms.js'), 'utf8');
    assert(src.includes('Copyright (c) 2026 BugMaker') && src.includes('MIT License'), '缺 MIT 署名');
    assert(src.includes('vendor/lowpoly-terrain/'), '缺上游出处');
    assert(!/res:\/\//.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')), '残留 Godot 路径');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' —— ' + r.detail));
  console.log(`\n=== 树种几何 ${results.length - bad.length}/${results.length} 通过 ===`);
  process.exitCode = bad.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
