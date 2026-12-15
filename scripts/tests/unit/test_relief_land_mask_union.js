#!/usr/bin/env node
/**
 * Node 单元测试：浮雕掩膜来源 = 省并集（2026-12-15）
 *
 * 用户 2026-12-14：「不要又来两套几何甚至三套几何」（2026-12-15 追加：「不得擅自降级需求」）。
 * 浮雕栅格原来只认 `landFeatures`（生成器另存的海岸环），与画面上的省填色/海岸带/省界/河流
 * （全是省并集）不是一份 —— 在 landFeatures 比省并集大的地方（本项目湾区）浮雕档会把海涂成陆色。
 *
 * 这条用例守三件事：
 *   ① 省份驱动的图（≥ PROVINCE_MASK_MIN 个省）→ 用省并集边界环；
 *   ② 没省 / 省很少的图 → 退回 landFeatures（不把稀疏省图的大陆刷成海）；
 *   ③ 缓存键必须带上掩膜来源（否则项目里存的旧 reliefCache 会被当命中，改了等于没改）。
 *
 * ⚠️ 与 `test_relief_land_mask.js`（D-300 S1，2026-11-29：只认 landFeatures）**并存**：
 *    那份的 fixture 都是 1~2 个省，走的是“少于 8 省 → landFeatures”的旧分支，断言没改。
 *
 * 用法：node scripts/tests/unit/test_relief_land_mask_union.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const MASK = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'reliefLandMask.js');
const RASTER = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'heightmapRaster.js');
const SLOT = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'reliefRasterSlot.js');
const EDIT = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const src = read(MASK)
    .replace(/^import\s+\{[^}]*\}\s+from\s+'\.\.\/scenario\/coastFromProvinces';\s*$/m, '');
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(src, 'utf8').toString('base64'));
  const { reliefMaskSource, reliefLandRings, PROVINCE_MASK_MIN } = mod;

  const prov = (i, extra) => ({
    name: `p${i}`, kind: 'land',
    points: [{ x: i, y: 0 }, { x: i + 1, y: 0 }, { x: i + 1, y: 1 }],
    ...(extra ? { extraRings: [{ points: [{ x: i + 2, y: 0 }, { x: i + 2, y: 0.5 }, { x: i + 3, y: 0.5 }] }] } : {}),
  });

  check('① ≥8 省的图 → 来源 provinces，rings 用省并集（不是 landFeatures）', () => {
    const terrain = Array.from({ length: 8 }, (_, i) => prov(i));
    const bm = { terrain, landFeatures: [{ points: [{ x: 9, y: 9 }, { x: 9, y: 10 }, { x: 10, y: 10 }] }] };
    assert(reliefMaskSource(bm) === 'provinces', `来源错：${reliefMaskSource(bm)}`);
    const rings = reliefLandRings(bm);
    assert(Array.isArray(rings) && rings.length === 8, `应返回 8 个省环，实际 ${rings && rings.length}`);
    assert(rings[0] === terrain[0].points, '应原样返回省填色环（同一引用）');
    return `PROVINCE_MASK_MIN=${PROVINCE_MASK_MIN} → 8 个省环`;
  });

  check('①b 省的额外环（洞）也进掩膜；海省不进', () => {
    const terrain = Array.from({ length: 8 }, (_, i) => prov(i, i === 0));
    terrain.push({ name: 'sea1', kind: 'sea', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] });
    const rings = reliefLandRings({ terrain });
    assert(rings.length === 9, `8 省 + 1 个额外环 = 9 环，实际 ${rings.length}`);
    assert(rings.some((r) => r === terrain[8].points) === false, '海省不应进掩膜');
    return '9 环（含 1 个额外环，海省排除）';
  });

  check('② 少于 8 省的图 → 退回 landFeatures（不把稀疏省图的大陆刷成海）', () => {
    const terrain = Array.from({ length: 3 }, (_, i) => prov(i));
    const feats = [{ points: [{ x: 9, y: 9 }, { x: 9, y: 10 }, { x: 10, y: 10 }] }];
    assert(reliefMaskSource({ terrain, landFeatures: feats }) === 'features', '稀疏省图应退回 features');
    const rings = reliefLandRings({ terrain, landFeatures: feats });
    assert(rings && rings[0][0].x === 9, 'rings 应是 landFeatures 那圈');
    return '3 省 → features';
  });

  check('③ 没有省也没有 landFeatures → source none，rings null', () => {
    assert(reliefMaskSource({}) === 'none', '空底图应是 none');
    assert(reliefLandRings({}) === null, '空底图 rings 应为 null');
    return 'none / null';
  });

  check('④ 排障口 __SITIAN_RELIEF_MASK_SOURCE__ 可以强制覆盖', () => {
    globalThis.window = { __SITIAN_RELIEF_MASK_SOURCE__: 'features' };
    const terrain = Array.from({ length: 8 }, (_, i) => ({ name: `p${i}`, kind: 'land' }));
    assert(reliefMaskSource({ terrain }) === 'features', '强制 features 没生效');
    delete globalThis.window;
    assert(reliefMaskSource({ terrain }) === 'provinces', '去掉强制应回到 provinces');
    return 'override 生效';
  });

  check('⑤ 样式键带掩膜来源（不然旧 reliefCache 命中 = 改了没反应）', () => {
    const s = read(RASTER);
    assert(/export function reliefStyleKey\(maskSource\)/.test(s), 'reliefStyleKey 没有 maskSource 形参');
    assert(/maskSource === 'provinces' \? 'u'/.test(s), '样式键没有把 provinces 编成 u');
    assert(/'m' \+ \(maskOff \? 0 : 1\) \+ src/.test(s), '样式键没有拼上 src');
    return 'm1 + src';
  });

  check('⑥ 三个调用点都传了来源（渲染槽 ×2 + 生成器烘焙）', () => {
    const slot = read(SLOT);
    const n = (slot.match(/reliefStyleKey\(reliefMaskSource\(baseMap\)\)/g) || []).length;
    assert(n >= 2, `reliefRasterSlot 里带来源的调用只有 ${n} 处；warmReliefForBaseMap 要接 baseMap`);
    assert(/warmReliefForBaseMap\(hm, baseMap\)/.test(slot), 'warmReliefForBaseMap 没接 baseMap');
    const edit = read(EDIT);
    assert(/reliefStyleKey\(reliefMaskSource\(\{ terrain, landFeatures \}\)\)/.test(edit),
      'scenarioEditing.bakeReliefCache 没把来源写进键');
    assert(/reliefLandRingsFor\(\{ terrain, landFeatures \}\)/.test(edit),
      'bakeReliefCache 没把 terrain 传给掩膜');
    return '两处渲染 + 一处生成';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 浮雕掩膜=省并集 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
