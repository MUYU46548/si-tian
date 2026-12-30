#!/usr/bin/env node
/**
 * Node 单元测试：G4 群星表现层抄满（2026-12-30）
 *
 * 卡：`1229-星系地图-g4--群星表现层抄-563ee6b4`
 * 覆盖：
 *   g1 形态 6 → 10（群星口径）：GEN_SHAPE_CHOICES 10 项（椭圆 / 2·3·4·6 臂旋涡 / 环带 / 棒旋 / 星爆 / 车轮 / 轮辐），
 *      GEN_SHAPES 8 个基础形态（含 wheel / spokes）；shapeChoiceKey 能把 (shape, arms) 映射回选项
 *   g2 车轮 / 轮辐的分布真的不同（不是换名不换形）：几何签名与其它形态两两不同；车轮有外环 + 辐条；轮辐 5 条直臂
 *   g3 航道密度（0.5×–2.75×–Full）：航道数随倍率单调变多；1× 与缺省逐字节同图；非法值被 validateParams 拒
 *   g4 预设 D（1000 星）：能生成 + 硬指标（重叠 0 / 最大度 ≤ cap / 连通 1）
 *   g5 接线：工坊有密度滑杆 / Full 勾选 / 预设 D；store 的 GEN_PARAM_KEYS 有 edgeDensity、预设白名单有 D
 *   g6 星图专题模式：GalaxyMap 有 galaxy-theme-select + 4 个专题 + themeColorOf 覆盖归属色
 *
 * 用法：node scripts/tests/unit/test_galaxy_g4.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function main() {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'galaxy', 'generator.js')).href);
  const {
    generateGalaxy, presetParams, GEN_SHAPES, GEN_SHAPE_CHOICES, shapeChoiceKey, effectiveDegreeCap,
  } = mod;

  check('g1 群星口径 10 种形态：GEN_SHAPE_CHOICES 10 项 + GEN_SHAPES 8 基础（含 wheel / spokes）', () => {
    assert(Array.isArray(GEN_SHAPE_CHOICES) && GEN_SHAPE_CHOICES.length === 10,
      'GEN_SHAPE_CHOICES 应 10 项，实测 ' + (GEN_SHAPE_CHOICES && GEN_SHAPE_CHOICES.length));
    const labels = GEN_SHAPE_CHOICES.map((c) => c.label).join('/');
    for (const want of ['椭圆', '2 臂旋涡', '3 臂旋涡', '4 臂旋涡', '6 臂旋涡', '环带', '棒旋', '星爆', '车轮', '轮辐']) {
      assert(labels.includes(want), '10 种口径缺 “' + want + '”：' + labels);
    }
    assert(Array.isArray(GEN_SHAPES) && GEN_SHAPES.length === 8, 'GEN_SHAPES 应 8 种，实测 ' + GEN_SHAPES.length);
    for (const s of ['wheel', 'spokes']) assert(GEN_SHAPES.includes(s), 'GEN_SHAPES 缺 ' + s);
    assert(shapeChoiceKey('spiral', 3) === 'spiral3', 'spiral/3 应映射 spiral3，实测 ' + shapeChoiceKey('spiral', 3));
    assert(shapeChoiceKey('spiral', 5) === '', 'spiral/5 不在 10 种口径里应返回空串');
    assert(shapeChoiceKey('wheel', 0) === 'wheel', 'wheel 应映射 wheel');
    assert(shapeChoiceKey('disc', 3) === '', 'disc 不在 10 种口径里（工坊另列一项）');
    return GEN_SHAPE_CHOICES.map((c) => c.label).join(' / ');
  });

  check('g2 车轮 / 轮辐分布真的不同 + 形态学特征（外环 / 5 条辐条）', () => {
    const sig = (g) => JSON.stringify(g.nodes.map((n) => [Math.round(n.x), Math.round(n.y)]));
    const geos = {};
    for (const s of GEN_SHAPES) geos[s] = sig(generateGalaxy({ ...presetParams('A'), shape: s }));
    assert(new Set(Object.values(geos)).size === GEN_SHAPES.length, '有形态坐标分布两两相同（换名不换形）');
    // 轮辐：角度聚成 5 簇（|cos(5θ/2)| 大）→ 用角向占空比粗判
    const angSpread = (g) => {
      const bins = new Array(20).fill(0);
      for (const n of g.nodes) {
        const a = (Math.atan2(n.y, n.x) + Math.PI * 2) % (Math.PI * 2);
        bins[Math.min(19, Math.floor((a / (Math.PI * 2)) * 20))] += 1;
      }
      return bins.filter((v) => v === 0).length;
    };
    const sp = generateGalaxy({ ...presetParams('A'), shape: 'spokes' });
    const di = generateGalaxy({ ...presetParams('A'), shape: 'disc' });
    assert(angSpread(sp) > angSpread(di) + 2,
      '轮辐应比盘状更“空角”（直臂）：' + angSpread(sp) + ' vs ' + angSpread(di));
    // 车轮：外环上有相当比例的星（半径 0.7~1.0）
    const wh = generateGalaxy({ ...presetParams('A'), shape: 'wheel' });
    const cx = wh.nodes.reduce((a, n) => a + n.x, 0) / wh.nodes.length;
    const cy = wh.nodes.reduce((a, n) => a + n.y, 0) / wh.nodes.length;
    const maxR = Math.max(...wh.nodes.map((n) => Math.hypot(n.x - cx, n.y - cy)));
    const ringish = wh.nodes.filter((n) => Math.hypot(n.x - cx, n.y - cy) / maxR >= 0.66).length;
    assert(ringish >= wh.nodes.length * 0.25, '车轮外环上的星太少：' + ringish + '/' + wh.nodes.length);
    return '轮辐空角 ' + angSpread(sp) + ' vs 盘状 ' + angSpread(di) + ' · 车轮外环 ' + ringish + '/' + wh.nodes.length;
  });

  check('g3 航道密度 0.5×–2.75×–Full：航道数单调变多；1× = 缺省同图；非法值被拒', () => {
    const lanes = {};
    for (const d of [0.5, 1, 2.75, 'full']) {
      const g = generateGalaxy({ ...presetParams('A'), edgeDensity: d });
      lanes[d] = g.edges.length;
      assert(g.metrics.overlapPairs === 0, 'density ' + d + ' 重叠对 ≠ 0');
      assert(g.metrics.components === 1, 'density ' + d + ' 不连通');
      assert(g.metrics.maxDegree <= effectiveDegreeCap(g.params), 'density ' + d + ' 最大度超上限');
    }
    assert(lanes[0.5] < lanes[1] && lanes[1] < lanes[2.75] && lanes[2.75] < lanes.full,
      '航道数没随密度单调变多：' + JSON.stringify(lanes));
    const a1 = generateGalaxy({ ...presetParams('A'), edgeDensity: 1 });
    const a0 = generateGalaxy(presetParams('A'));
    assert(JSON.stringify(a1.nodes) === JSON.stringify(a0.nodes) && JSON.stringify(a1.edges) === JSON.stringify(a0.edges),
      '1× 应与缺省逐字节同图（同 seed 同参）');
    assert(effectiveDegreeCap({ edgeDegreeCap: 5, edgeDensity: 'full' }) === 32, 'full 应把度上限拉到 32');
    let msg = '';
    try { generateGalaxy({ ...presetParams('A'), edgeDensity: 9 }); } catch (e) { msg = String(e.message || e); }
    assert(msg.includes('edgeDensity'), '非法密度没被拒：' + msg);
    return '0.5×=' + lanes[0.5] + ' / 1×=' + lanes[1] + ' / 2.75×=' + lanes[2.75] + ' / Full=' + lanes.full;
  });

  check('g4 预设 D（1000 星）：能生成 + 硬指标（重叠 0 / 最大度 ≤ cap / 连通 1）', () => {
    const p = presetParams('D');
    assert(p.nodeCount === 1000, '预设 D 应 1000 星，实测 ' + p.nodeCount);
    const g = generateGalaxy(p);
    assert(g.nodes.length === 1000, '节点数不对：' + g.nodes.length);
    assert(g.metrics.overlapPairs === 0, '重叠对 ' + g.metrics.overlapPairs);
    assert(g.metrics.maxDegree <= p.edgeDegreeCap, '最大度 ' + g.metrics.maxDegree + ' > cap ' + p.edgeDegreeCap);
    assert(g.metrics.components === 1, '连通分量 ' + g.metrics.components);
    assert(new Set(g.nodes.map((n) => n.name)).size === 1000, '1000 星名字有重复');
    return '1000 星 / 航道 ' + g.edges.length + ' / 最大度 ' + g.metrics.maxDegree + ' / 星域 ' + g.regions.length;
  });

  check('g5 接线：工坊密度滑杆 + Full 勾选 + 预设 D + store 白名单 / GEN_PARAM_KEYS', () => {
    const w = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyWorkshop.vue'), 'utf8');
    for (const sel of ['gw-edge-density', 'gw-edge-density-full', 'gw-edge-density-val', 'gw-shape', 'gw-arms']) {
      assert(w.includes(sel), '工坊缺 ' + sel);
    }
    assert(w.includes("key: 'D'"), '工坊预设缺 D（千星）');
    assert(w.includes('GEN_SHAPE_CHOICES'), '工坊形态下拉没接 GEN_SHAPE_CHOICES');
    assert(/edgeDensity:\s*form\.edgeDensity/.test(w), 'buildParams 没带 edgeDensity');
    assert(w.includes('onDensityInput') && w.includes('onDensityFull'), '工坊缺密度处理函数');
    const gd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    const m = /const GEN_PARAM_KEYS = \[([\s\S]*?)\];/.exec(gd);
    assert(m && /'edgeDensity'/.test(m[1]), 'store 的 GEN_PARAM_KEYS 缺 edgeDensity（重开不回显）');
    assert(/\['A', 'B', 'C', 'D'\]\.includes/.test(gd), 'store 预设白名单缺 D');
    return 'ok';
  });

  check('g6 星图专题模式：4 个专题 + themeColorOf 覆盖归属色（默认空串不改）', () => {
    const g = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyMap.vue'), 'utf8');
    for (const sel of ['galaxy-theme-select', 'GALAXY_THEMES', 'galaxyTheme']) {
      assert(g.includes(sel), 'GalaxyMap 缺 ' + sel);
    }
    for (const key of ["'spectral'", "'degree'", "'domain'"]) {
      assert(g.includes(key), '专题模式缺 ' + key);
    }
    assert(g.includes('themeColorOf(galaxy) || galaxy.factionColor'), '专题色没接进星点 factionColor');
    assert(/const theme = galaxyTheme\.value;/.test(g), 'drawGalaxyNodes 没读 galaxyTheme');
    return '默认 / 恒星类型 / 航道度 / 星域规模';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.detail ? '  —— ' + r.detail : ''));
  console.log('\n=== G4 群星表现层抄满 ' + (results.length - failed.length) + '/' + results.length + ' 通过 ===');
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err); process.exit(1); });
