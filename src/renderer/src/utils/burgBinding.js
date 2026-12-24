// utils/burgBinding.js — 底图聚落（burg）与项目实体节点（city/town/village）的绑定口径
//
// 2026-12-24（卡 1224-聚落--场景节点绑定底图）：聚落生成/导入只写 `baseMap.burgs`，
// 实体树只读 `store.nodes`，两边没有关系。绑定口径：
//   · **单源**：`burg.nodeId` 是唯一绑定字段（不另写 `node.burgId`，避免两个源漂移）；
//   · **只绑实体聚落**：node.layer 必须是 city / town / village；
//   · **一个节点只归一个 burg**：同一张底图上不允许两个 burg 指向同一个 nodeId；
//   · 这里只放纯函数（Node 可直接测），写入口在 store/geodata.js（一条 undo + guardWrite）。
import { isSettlementLayer } from './settlement.js';

/** burg.nodeId 的规范读取：空值一律返回 ''。 */
export function burgNodeIdOf(burg) {
  if (!burg || burg.nodeId === undefined || burg.nodeId === null) return '';
  return String(burg.nodeId);
}

/**
 * 按节点 id 反查底图上的聚落。
 * @param {object} baseMaps `store.baseMaps`
 * @param {string} nodeId
 * @returns {{baseMapKey:string, burg:object}|null}
 */
export function findBurgForNode(baseMaps, nodeId) {
  const want = nodeId === undefined || nodeId === null ? '' : String(nodeId);
  if (!want || !baseMaps) return null;
  for (const [baseMapKey, bm] of Object.entries(baseMaps)) {
    const burgs = bm && Array.isArray(bm.burgs) ? bm.burgs : [];
    for (const burg of burgs) {
      if (burg && burgNodeIdOf(burg) === want) return { baseMapKey, burg };
    }
  }
  return null;
}

/** 在单张底图里按节点 id 找聚落（ScenarioMap 的定位事件用）。 */
export function findBurgForNodeInMap(baseMap, nodeId) {
  const want = nodeId === undefined || nodeId === null ? '' : String(nodeId);
  if (!want || !baseMap || !Array.isArray(baseMap.burgs)) return null;
  for (const burg of baseMap.burgs) {
    if (burg && burgNodeIdOf(burg) === want) return burg;
  }
  return null;
}

/** 聚落当前绑定的实体节点（找不到返回 null，不把悬空 id 当已绑定）。 */
export function findBoundNode(burg, nodes) {
  const id = burgNodeIdOf(burg);
  if (!id || !Array.isArray(nodes)) return null;
  return nodes.find((n) => n && String(n.id) === id) || null;
}

/**
 * 聚落编辑器里“可绑定的已有节点”：
 *   · 只留 city / town / village；
 *   · 同一张底图上已经绑给别的 burg 的节点不再列出（防止一节点两聚落）；
 *   · `keepNodeId` 是当前 burg 自己的绑定，保留在列表里（显示为当前值）。
 * @param {Array} nodes
 * @param {object} baseMap
 * @param {string} [keepNodeId]
 * @returns {Array<{id:string,name:string,layerLabel:string}>}
 */
export function candidateSettlementNodes(nodes, baseMap, keepNodeId = '') {
  const keep = keepNodeId === undefined || keepNodeId === null ? '' : String(keepNodeId);
  const boundElsewhere = new Set();
  for (const b of (baseMap && Array.isArray(baseMap.burgs) ? baseMap.burgs : [])) {
    const id = burgNodeIdOf(b);
    if (id && id !== keep) boundElsewhere.add(id);
  }
  return (Array.isArray(nodes) ? nodes : [])
    .filter((n) => n && isSettlementLayer(n.layer) && !boundElsewhere.has(String(n.id)))
    .map((n) => ({
      id: n.id,
      name: n.displayName || n.name || n.id,
      layerLabel: n.layerLabel || n.layer || '',
    }));
}

/** 聚落规模 → 实体节点层级：首都/城市 → city，城镇 → town，其余 → village。 */
export function settlementLayerForBurg(burg) {
  if (!burg) return 'village';
  const size = String(burg.size || '').toLowerCase();
  if (size === 'capital' || size === 'city') return 'city';
  if (size === 'town') return 'town';
  const pop = Number(burg.population) || 0;
  if (pop >= 100000) return 'city';
  if (pop >= 5000) return 'town';
  return 'village';
}

/** 为聚落生成一个不撞现有节点的草稿节点 id（稳定前缀，便于人工辨认）。 */
export function nodeIdForBurg(baseMapKey, burgId, nodes) {
  const base = `burg-${String(baseMapKey || 'map')}-${String(burgId === undefined || burgId === null ? '0' : burgId)}`;
  const taken = new Set((Array.isArray(nodes) ? nodes : []).map((n) => String(n && n.id)));
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

/**
 * 从聚落生成“新建实体节点”的草稿形状。
 * 只造形状，不执行写入；真正的 addNode + burg.nodeId 由 store 一条 undo 完成。
 */
export function nodeDraftForBurg(burg, opts = {}) {
  const id = opts.id || '';
  return {
    id,
    name: (burg && burg.name) || '聚落',
    layer: settlementLayerForBurg(burg),
    parentId: opts.parentId || null,
    tags: [],
    coordinate: {
      x: Number.isFinite(Number(burg && burg.x)) ? Number(burg.x) : 0,
      y: Number.isFinite(Number(burg && burg.y)) ? Number(burg.y) : 0,
    },
    population: Math.max(0, Number(burg && burg.population) || 0),
    sizeScale: 1,
    sourcePath: '',
    draft: true,
  };
}
