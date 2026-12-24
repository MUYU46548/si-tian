#!/usr/bin/env node
/**
 * Node 单元测试：聚落 ↔ 场景节点绑定（2026-12-24）
 *   · 纯函数：按 nodeId 反查 burg / 候选节点过滤 / burg→节点层 / 草稿节点 id 与形状；
 *   · 源码门：store 两个写口有 guardWrite + execute、登记在 MEMORY_WRITE_CALLSITES；
 *     ScenarioMap 监听 sitian:focus-burg；NodeDetailPanel 派发它；BurgEditorPanel 有绑定/解绑/新建入口。
 *
 * 用法：node scripts/tests/unit/test_burg_binding.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const UTIL = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'burgBinding.js');
const GEODATA = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js');
const WRITE_GATE = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'writeGate.js');
const SCENARIO_MAP = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue');
const BURG_BINDING_MODULE = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'interaction', 'burgBinding.js');
const NODE_PANEL = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'NodeDetailPanel.vue');
const BURG_PANEL = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'panels', 'BurgEditorPanel.vue');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }
function eq(a, b, l) { if (a !== b) throw new Error(`${l}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function read(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }
function fnBody(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`找不到函数 ${name}`);
  const next = src.indexOf('\n  function ', start + 1);
  return src.slice(start, next < 0 ? src.length : next);
}

async function main() {
  const mod = await import(pathToFileURL(UTIL).href);
  const {
    burgNodeIdOf, findBurgForNode, findBurgForNodeInMap, findBoundNode,
    candidateSettlementNodes, settlementLayerForBurg, nodeIdForBurg, nodeDraftForBurg,
  } = mod;

  const nodes = [
    { id: 'n-beijing', name: '北京', layer: 'city' },
    { id: 'n-town', name: '小镇', layer: 'town' },
    { id: 'n-village', name: '小村', layer: 'village' },
    { id: 'n-planet', name: '行星', layer: 'planet' },
    { id: 'n-taken', name: '已绑', layer: 'town' },
  ];
  const baseMaps = {
    '底图甲': {
      burgs: [
        { id: 1, name: '北京', nodeId: 'n-beijing' },
        { id: 2, name: '旧城', nodeId: 'missing-node' },
        { id: 3, name: '已绑城', nodeId: 'n-taken' },
      ],
    },
    '底图乙': {
      burgs: [{ id: 1, name: '乙城', nodeId: 'n-village' }],
    },
  };

  check('b1 按 nodeId 反查 burg（跨底图；空 id 不匹配）', () => {
    const a = findBurgForNode(baseMaps, 'n-beijing');
    assert(a && a.baseMapKey === '底图甲' && a.burg.id === 1, '应找到底图甲/北京');
    const b = findBurgForNode(baseMaps, 'n-village');
    assert(b && b.baseMapKey === '底图乙' && b.burg.id === 1, '应找到底图乙/乙城');
    eq(findBurgForNode(baseMaps, ''), null, '空 nodeId');
    eq(findBurgForNode(baseMaps, 'nope'), null, '不存在的 nodeId');
    eq(burgNodeIdOf({ nodeId: 123 }), '123', '数字 id 规范成字符串');
    eq(burgNodeIdOf({}), '', '缺省空串');
    return '跨底图反查 / 空值';
  });

  check('b2 单张底图反查：不会跨到别的底图', () => {
    const a = findBurgForNodeInMap(baseMaps['底图甲'], 'n-beijing');
    assert(a && a.name === '北京', '底图甲应找到北京');
    eq(findBurgForNodeInMap(baseMaps['底图甲'], 'n-village'), null, '底图甲不应找到乙城的节点');
    return '单图隔离';
  });

  check('b3 悬空 nodeId 不当作已绑定（findBoundNode 返回 null）', () => {
    eq(findBoundNode({ nodeId: 'missing-node' }, nodes), null, '悬空 id');
    const n = findBoundNode({ nodeId: 'n-beijing' }, nodes);
    assert(n && n.name === '北京', '正常绑定应解析');
    return '悬空 id 回落';
  });

  check('b4 候选节点：只留聚落层，排除已绑给别的 burg 的节点，保留当前节点', () => {
    const list = candidateSettlementNodes(nodes, baseMaps['底图甲'], 'n-beijing');
    const ids = list.map((n) => n.id);
    assert(ids.includes('n-beijing'), '当前绑定的节点应保留');
    assert(ids.includes('n-town'), '未绑定的城镇应在候选里');
    assert(!ids.includes('n-taken'), '已绑给别的 burg 的节点不应出现');
    assert(!ids.includes('n-planet'), '行星不是聚落节点');
    return `候选=${ids.join(',')}`;
  });

  check('b5 burg→节点层：首都/城市 city，城镇 town，村庄 village，人口兜底', () => {
    eq(settlementLayerForBurg({ size: 'capital' }), 'city', 'capital');
    eq(settlementLayerForBurg({ size: 'city' }), 'city', 'city');
    eq(settlementLayerForBurg({ size: 'town' }), 'town', 'town');
    eq(settlementLayerForBurg({ size: 'village' }), 'village', 'village');
    eq(settlementLayerForBurg({ population: 120000 }), 'city', '人口城市');
    eq(settlementLayerForBurg({ population: 8000 }), 'town', '人口城镇');
    eq(settlementLayerForBurg({ population: 900 }), 'village', '人口村庄');
    return '7 种规模';
  });

  check('b6 草稿节点 id 不撞现有节点；节点形状带人口/坐标/父节点', () => {
    const id1 = nodeIdForBurg('底图甲', 7, nodes);
    eq(id1, 'burg-底图甲-7', '首次 id');
    const id2 = nodeIdForBurg('底图甲', 7, nodes.concat([{ id: id1 }]));
    eq(id2, 'burg-底图甲-7-2', '撞 id 时加后缀');
    const d = nodeDraftForBurg({ id: 7, name: '新京', x: 12, y: 34, size: 'town', population: 8000 },
      { id: id1, parentId: 'n-planet' });
    eq(d.id, id1, 'id');
    eq(d.name, '新京', 'name');
    eq(d.layer, 'town', 'layer');
    eq(d.parentId, 'n-planet', 'parentId');
    eq(d.coordinate.x, 12, 'x');
    eq(d.coordinate.y, 34, 'y');
    eq(d.population, 8000, 'population');
    eq(d.draft, true, 'draft');
    return 'id 唯一 / 形状';
  });

  check('s1 store 两个写口：首行 guardWrite + execute；登记进 MEMORY_WRITE_CALLSITES', () => {
    const src = read(GEODATA);
    const gate = read(WRITE_GATE);
    for (const name of ['bindBaseMapBurgToNode', 'createNodeForBurg']) {
      const body = fnBody(src, name);
      assert(body.includes('guardWrite('), `${name} 缺 guardWrite`);
      assert(body.includes('execute('), `${name} 缺 execute（没有 undo）`);
      assert(gate.includes(`'${name}'`), `writeGate 没登记 ${name}`);
    }
    assert(src.includes('bindBaseMapBurgToNode, createNodeForBurg'), 'store 没导出两个写口');
    return 'guardWrite + execute + 登记 + 导出';
  });

  check('s2 聚落面板有绑定/解绑/新建入口；节点面板改派 focus-burg；ScenarioMap 监听', () => {
    const bp = read(BURG_PANEL);
    assert(bp.includes('burg-node-bind') && bp.includes('burg-node-unbind') && bp.includes('burg-node-create'),
      'BurgEditorPanel 缺绑定/解绑/新建入口');
    const np = read(NODE_PANEL);
    assert(np.includes("sitian:focus-burg"), 'NodeDetailPanel 没派发 focus-burg');
    assert(np.includes('findBurgForNode'), 'NodeDetailPanel 没反查绑定');
    const bm = read(BURG_BINDING_MODULE);
    assert(bm.includes("addEventListener('sitian:focus-burg'"), 'burgBinding 没监听 focus-burg');
    assert(bm.includes("removeEventListener('sitian:focus-burg'"), 'burgBinding 卸载没移除 focus-burg');
    assert(bm.includes('createNodeForBurg'), 'burgBinding 没接新建节点');
    const sm = read(SCENARIO_MAP);
    assert(sm.includes('createBurgBindingActions'), 'ScenarioMap 没接 burgBinding 模块');
    assert(sm.includes(':bound-node='), 'ScenarioMap 没把绑定状态传给聚落面板');
    return 'UI 入口 / 事件监听';
  });

  let bad = 0;
  for (const r of results) {
    if (!r.ok) bad++;
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - bad}/${results.length} 通过`);
  process.exitCode = bad ? 1 : 0;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
