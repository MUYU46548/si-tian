#!/usr/bin/env node
/**
 * Node 单元测试：省界只描“省-省共边”（2026-12-14）
 *
 * 背景（用户 2026-12-14：「所有省份和海岸（湖泊）交接的边是不是还有些奇怪？」）：
 * 旧实现把**每个省多边形的整圈**描一遍 —— 海岸线/湖岸也被当成“省界”描了一条深线，
 * 而且居中描边一半压在水里（EU4 里海陆边归海岸层）。
 *
 * 这条用例守三件事：
 *   ① 判据：`provs.length >= 2` 的边才是省界；只出现一次（海岸/湖岸）不算；
 *   ② 陆-海边不画；海-海边按 `skipSea`（landsea 档不画，其它档画，与旧口径一致）；
 *   ③ 渲染层真的用了这条判据（源码闸门，不然测的是没人调的函数）。
 *
 * 用法：node scripts/tests/unit/test_province_border_shared_edges.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const UTIL = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceBorderEdges.js');
const LAYER = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'provinces.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(read(UTIL), 'utf8').toString('base64'));
  const { pickProvinceBorderEdges } = mod;
  assert(typeof pickProvinceBorderEdges === 'function', 'provinceBorderEdges.js 没导出 pickProvinceBorderEdges');

  const terrain = [{ kind: 'land' }, { kind: 'land' }, { kind: 'sea' }, { kind: 'sea' }];
  const E = (id, provs) => ({ a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, id, provs });
  const index = new Map([
    ['land-land', E('land-land', [0, 1])],
    ['coast', E('coast', [0])],
    ['land-sea', E('land-sea', [1, 2])],
    ['sea-sea', E('sea-sea', [2, 3])],
    ['triple', E('triple', [0, 1])],
  ]);

  check('① 陆-陆共边入选；海岸/湖岸（只出现一次）不入选', () => {
    const out = pickProvinceBorderEdges(index, terrain, { skipSea: true });
    const ids = out.map((e) => e.id);
    assert(ids.includes('land-land'), '陆-陆共边应当入选');
    assert(!ids.includes('coast'), '只出现一次的边（海岸/湖岸）不该入选');
    assert(!ids.includes('land-sea'), '陆-海共边（海岸线）不该画成省界');
    return `选中 ${ids.length} 条：${ids.join(',')}`;
  });

  check('② 海-海边按 skipSea：landsea 档不画，其它档照旧', () => {
    const withSkip = pickProvinceBorderEdges(index, terrain, { skipSea: true }).map((e) => e.id);
    const noSkip = pickProvinceBorderEdges(index, terrain, { skipSea: false }).map((e) => e.id);
    assert(!withSkip.includes('sea-sea'), 'skipSea=true 时海-海边不该画');
    assert(noSkip.includes('sea-sea'), 'skipSea=false 时海-海边应照旧画（旧口径）');
    return `skipSea=true:${withSkip.length} 条 / false:${noSkip.length} 条`;
  });

  check('③ 负向控制：把判据反过来（provs<2 也算）必须改变结果 —— 证明不是恒真', () => {
    const onlyCoast = new Map([['coast', E('coast', [0])]]);
    const out = pickProvinceBorderEdges(onlyCoast, terrain, { skipSea: true });
    assert(out.length === 0, '只有海岸边时结果必须为空');
    // 反向：给一条两省共享的边，结果必须非空
    const shared = new Map([['x', E('x', [0, 1])]]);
    assert(pickProvinceBorderEdges(shared, terrain, {}).length === 1, '两省共边必须入选');
    return '海岸 → 0 条；共边 → 1 条';
  });

  check('④ 源码闸门：省界层用的是共边路径（不再拿整圈 provincePathFor 当省界）', () => {
    const src = read(LAYER);
    assert(/pickProvinceBorderEdges\s*\(/.test(src), 'provinces.js 没有调用 pickProvinceBorderEdges');
    assert(/sharedProvinceBorderPath\s*\(\s*terrain\s*,\s*skipSea\s*\)/.test(src),
      'drawProvinceBordersLayer 没有走 sharedProvinceBorderPath(terrain, skipSea)');
    assert(/c\.stroke\(shared\.path\)/.test(src), '共边路径没有被描边');
    return '共边路径 + 描边都在';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 省界只用省-省共边 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
