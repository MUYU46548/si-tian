#!/usr/bin/env node
/**
 * Node 单元测试：海区名只在「省名档」上屏（2026-12-26，用户口径 B）。
 *
 * 背景：cells 世界生成器产出 82 个 `cellsea_*` 海区（每个海区已有 `name`，如“洲峡”），
 * 但省名收集链一直按 `ring.kind === 'sea'` 跳过它们；中档仍显示 terrainLabels 的大海洋名。
 * 口径：海区名与陆省名同一套收集/排布，但只在省名档（near/close）出现，中档不出现。
 *
 * 判据：
 *   s1 collectScenarioLabels 在 tier='province' 时收 82 个海区名（逐个带 sea:true / province:<id> key）
 *   s2 tier='polity' 时不收海区省名（中档不挤）
 *   s3 labels.js 源码闸门：sea 只在 provinceOnly 收集；海区名用 SEA_ZONE_LABEL_STYLE（浅色海名样式）
 *
 * 用法：node scripts/tests/unit/test_sea_zone_names.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const UTILS = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const LABELS = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'labels.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

function rect(x0, y0, w, h) {
  return [
    { x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h },
  ];
}

function loadUtils(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-sea-names-'));
  for (const f of names) {
    const src = fs.readFileSync(path.join(UTILS, f), 'utf8').replace(/\r\n/g, '\n')
      .replace(/from '\.\/([A-Za-z0-9_.-]+)'/g, (m, p) => (p.endsWith('.js') ? m : `from './${p}.js'`));
    fs.writeFileSync(path.join(dir, f), src);
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  return { dir, url: (f) => pathToFileURL(path.join(dir, f)).href };
}

(async () => {
  const tmp = loadUtils([
    'scenarioLabels.js', 'polityLabels.js', 'labelOrient.js', 'rebelFactions.js', 'mapTextStyles.js',
  ]);
  const SL = await import(tmp.url('scenarioLabels.js'));

  const makeSeaProvinces = (count) => Array.from({ length: count }, (_, i) => ({
    id: `cellsea_${i}`,
    name: `海区${i + 1}`,
    rings: [{ kind: 'sea', points: rect(i * 300, 0, 120, 120) }],
  }));
  const seaProvinces = makeSeaProvinces(82);
  const base = {
    scale: 1,
    ownerRefOf: () => null,
    polityOfEra: () => null,
  };

  check('s1 省名档收 82 个海区名：sea:true / province:cellsea_<i> key', () => {
    const out = SL.collectScenarioLabels({ ...base, tier: 'province', provinces: seaProvinces });
    eq(out.length, 82, '海区名标签数');
    const sea = out.filter((l) => l.kind === 'province' && l.sea === true);
    eq(sea.length, 82, '带 sea:true 的标签数');
    assert(sea.every((l) => /^province:cellsea_\d+$/.test(l.key)), '海区标签 key 必须仍是 province:cellsea_<i>');
    assert(sea.every((l) => /^海区\d+$/.test(l.text)), '海区标签文本应来自海区省名');
    return `${out.length} 条，全部 sea:true`;
  });

  check('s2 中档（tier=polity）不收海区省名（仍只剩势力名/无省名）', () => {
    const out = SL.collectScenarioLabels({ ...base, tier: 'polity', provinces: seaProvinces });
    eq(out.filter((l) => l.kind === 'province').length, 0, '中档不应有省名（含海区名）');
    return `中档 province 标签 0 / 总 ${out.length}`;
  });

  check('s3 labels.js 源码闸门：海区只在省名档收集 + 海名浅色样式', () => {
    const src = fs.readFileSync(LABELS, 'utf8').replace(/\r\n/g, '\n');
    assert(/const isSea = r0\.kind === 'sea';/.test(src), 'buildPlanState 未判定海区');
    assert(/if \(isSea && !provinceOnly\) continue;/.test(src), '海区未限定在省名档（中档会挤进海区名）');
    assert(/SEA_ZONE_LABEL_STYLE/.test(src), '缺海区名样式 SEA_ZONE_LABEL_STYLE');
    assert(/\(seaZone \? SEA_ZONE_LABEL_STYLE : PROVINCE_LABEL_STYLE\)/.test(src), '海区名没走海名样式');
    assert(/sea: isSea/.test(src), 'provinces.push 未带 sea 标记');
    const idx = src.indexOf('function protoTerrainIndex(');
    assert(idx >= 0, '找不到 protoTerrainIndex');
    assert(!/prov\.kind === 'sea'\) continue;/.test(src.slice(idx, idx + 900)),
      '原型视口索引仍跳过海区（海区名到不了省名档）');
    return '只 provinceOnly + SEA_ZONE_LABEL_STYLE + sea 标记';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  fs.rmSync(tmp.dir, { recursive: true, force: true });
  if (failed.length) process.exit(1);
})().catch((err) => { console.error(err && err.stack || err); process.exit(1); });
