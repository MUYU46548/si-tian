#!/usr/bin/env node
/**
 * 生成器自动场景标注（2026-12-26）
 * 用户 2026-12-26 选 A：自动 markers/labels 只在省名档（省名档 = 省名缩放档）画；
 * 整图/势力名档保持干净；导出仍全画。
 *
 * 口径：
 *   · labels：非首都城镇（人口高→低，cap 50）
 *   · markers：当前时代仍存活势力的首都（cap 80，按领土省数）
 *   · 都带 auto:true + autoTier:'province'；手放/导入条目没有 autoTier，不受闸影响
 *   · 生成器只补空（已有 labels/markers 不覆盖，保留用户手放）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const UTIL = path.join(SRC, 'utils', 'scenarioAutoAnnotations.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}：期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(fs.readFileSync(UTIL, 'utf8'), 'utf8').toString('base64'));
  const {
    AUTO_ANNOTATION_TIER, AUTO_LABEL_LIMIT, AUTO_MARKER_LIMIT,
    autoAnnotationVisible, buildAutoScenarioAnnotations,
  } = mod;

  const burgs = [
    { id: 1, name: '都甲', x: 10, y: 20, capital: 1, polity: 0, province: 0, population: 100 },
    { id: 2, name: '镇乙', x: 30, y: 40, capital: 0, polity: 0, province: 1, population: 50 },
    { id: 3, name: '都丙', x: 50, y: 60, capital: 1, polity: 1, province: 2, population: 80 },
    { id: 4, name: '镇丁', x: 70, y: 80, capital: 0, polity: 2, province: 3, population: 70 },
    { id: 5, name: '都死', x: 90, y: 10, capital: 1, polity: 2, province: 4, population: 60 },
    { id: 6, name: '镇戊', x: 11, y: 12, capital: 0, polity: 1, province: 5, population: 90 },
  ];
  const polities = [
    { id: 'cellpol_0', name: '甲' },
    { id: 'cellpol_1', name: '乙', hidden: true },
    { id: 'cellpol_2', name: '丙' },
  ];

  check('a1 labels 只收非首都城镇、人口降序、带 autoTier', () => {
    const out = buildAutoScenarioAnnotations(burgs, { polities, ownership: { cellprov_0: 'cellpol_0' } });
    eq(out.labels.length, 3, '非首都城镇条数');
    eq(out.labels.map((l) => l.text).join('/'), '镇戊/镇丁/镇乙', '人口降序');
    for (const l of out.labels) {
      assert(l.auto === true, 'labels 缺 auto:true');
      eq(l.autoTier, AUTO_ANNOTATION_TIER, 'autoTier');
      assert(Number.isFinite(l.x) && Number.isFinite(l.y), '坐标必须是有限数');
    }
    assert(AUTO_LABEL_LIMIT === 50, '默认 label 上限应为 50');
    return `3 条（${out.labels.map((l) => l.text).join('/')}）`;
  });

  check('a2 markers 只收存活且非隐藏的首都；死亡/隐藏势力排除', () => {
    const out = buildAutoScenarioAnnotations(burgs, {
      polities, ownership: { cellprov_0: 'cellpol_0', cellprov_2: 'cellpol_1' },
    });
    eq(out.markers.length, 1, '存活首都条数');
    eq(out.markers[0].name, '都甲', 'marker 名称');
    eq(out.markers[0].type, 'capital', 'marker 类型');
    eq(out.markers[0].icon, 'castle', 'marker 图标');
    eq(out.markers[0].autoTier, AUTO_ANNOTATION_TIER, 'marker autoTier');
    assert(AUTO_MARKER_LIMIT === 80, '默认 marker 上限应为 80');
    return '存活且非隐藏的首都 1 个（都丙隐藏 / 都死势力已死都排除）';
  });

  check('a3 上限参数真的截断', () => {
    const out = buildAutoScenarioAnnotations(burgs, {
      polities, ownership: { cellprov_0: 'cellpol_0', cellprov_4: 'cellpol_2' },
      labelLimit: 1, markerLimit: 1,
    });
    eq(out.labels.length, 1, 'labelLimit=1');
    eq(out.markers.length, 1, 'markerLimit=1');
    return `labels=${out.labels.length} markers=${out.markers.length}`;
  });

  check('a3b 历史层新势力也能选都城座位，且该城镇不再重复出 label', () => {
    const out = buildAutoScenarioAnnotations(burgs, {
      polities: [...polities, { id: 'cellpol_3', name: '丁' }],
      ownership: { cellprov_0: 'cellpol_0', cellprov_3: 'cellpol_3' },
    });
    const names = out.markers.map((m) => m.name).sort();
    eq(names.join('/'), '都甲/镇丁', '新势力座位');
    assert(!out.labels.some((l) => l.text === '镇丁'), '新势力都城座位不应重复出现在 labels');
    eq(out.labels.map((l) => l.text).join('/'), '镇戊/镇乙', '剩余城镇 labels');
    return `markers=${names.join('/')} labels=${out.labels.length}`;
  });

  check('a4 档位闸：自动标注只在省名档画；手放/导入条目恒显示', () => {
    const auto = { autoTier: 'province' };
    assert(autoAnnotationVisible({ polityLabelTier: 'province' }, auto) === true, '省名档应显示');
    assert(autoAnnotationVisible({ polityLabelTier: 'polity' }, auto) === false, '势力名档不应显示');
    assert(autoAnnotationVisible({ polityLabelTier: 'abbr' }, auto) === false, '简称档不应显示');
    assert(autoAnnotationVisible({}, auto) === true, '缺 tier 的旧视图应兜底显示');
    assert(autoAnnotationVisible({ polityLabelTier: 'polity' }, { text: '手放' }) === true,
      '手放 label 不应被 autoTier 闸拦住');
    return '省名档 true / 势力名档+简称档 false / 手放 true';
  });

  check('a5 源码闸门：生成器写入 + 画布两个层都过闸', () => {
    const se = read('store/geodataModules/scenarioEditing.js');
    assert(/import \{ buildAutoScenarioAnnotations \}/.test(se), 'store 没 import buildAutoScenarioAnnotations');
    assert(/const era0Auto = autoAnnotationsOf\(era0\)/.test(se), 'base 时代没生成 auto 标注');
    assert(/labels: \(Array\.isArray\(sc\.labels\) && sc\.labels\.length\) \? sc\.labels : era0Auto\.labels/.test(se),
      'base 时代没有“只补空”labels');
    assert(/markers: \(Array\.isArray\(sc\.markers\) && sc\.markers\.length\) \? sc\.markers : era0Auto\.markers/.test(se),
      'base 时代没有“只补空”markers');
    assert(/labels: \(prev && Array\.isArray\(prev\.labels\) && prev\.labels\.length\) \? prev\.labels : eraAuto\.labels/.test(se),
      '后续时代没有“只补空”labels');
    assert(/markers: \(prev && Array\.isArray\(prev\.markers\) && prev\.markers\.length\) \? prev\.markers : eraAuto\.markers/.test(se),
      '后续时代没有“只补空”markers');
    const labels = read('scenario/layers/labels.js');
    const feats = read('scenario/layers/features.js');
    assert(/autoAnnotationVisible\(view, label\)/.test(labels), 'drawScenarioLabels 没过档位闸');
    assert(/autoAnnotationVisible\(view, m\)/.test(feats), 'drawScenarioMarkersLayer 没过档位闸');
    assert(!/autoAnnotationVisible/.test(read('composables/useScenarioExport.js')),
      '导出不应被画布档位闸拦住（导出是固定成品图，全画）');
    return 'store 补空 + labels/features 档位闸 + 导出不拦';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 生成器自动场景标注 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
