// scenario/interaction/burgBinding.js — 聚落 ↔ 场景节点绑定（2026-12-24）
//
// 从 ScenarioMap.vue 拆出的交互逻辑（ScenarioMap 有 5,762 行棘轮）：
//   · 面板用的当前节点 / 候选节点；
//   · 绑定 / 解绑 / 从聚落新建节点 / 查看节点；
//   · NodeDetailPanel 的 sitian:focus-burg → 定位并选中底图聚落；
//   · 监听面板打开期间的 Ctrl+Z（只同步 nodeId，不覆盖用户正在改的其他字段）。
import { computed, watch, onMounted, onUnmounted } from 'vue';
import { candidateSettlementNodes, findBurgForNodeInMap } from '../../utils/burgBinding';

export function createBurgBindingActions(ctx) {
  const {
    store, baseMapKey, baseMap, selectedScenario, editingBurg, selectedBurg,
    statusMsg, render, cameraX, cameraY, cameraScale, cw, ch, settleCamera,
  } = ctx;

  // 城镇数据：优先取 .map 导入的 burgs，兼容旧数据（早期导入只把首都写进剧本 markers）。
  // 2026-12-24 从 ScenarioMap 搬来（聚落相关；同时腾出 5,762 行棘轮余量）。
  const burgs = computed(() => {
    const list = baseMap.value?.burgs;
    if (Array.isArray(list) && list.length) return list;
    return (selectedScenario.value?.markers || []).map((m, i) => ({
      id: `marker_${i}`,
      name: m.name || '',
      x: m.x,
      y: m.y,
      capital: 1,
      population: 0,
    }));
  });

  const boundNodeForEditingBurg = computed(() => {
    const id = editingBurg.value && editingBurg.value.nodeId;
    if (!id) return null;
    return (store.nodes || []).find((n) => n && String(n.id) === String(id)) || null;
  });
  const burgNodeCandidates = computed(() => candidateSettlementNodes(
    store.nodes, baseMap.value, (editingBurg.value && editingBurg.value.nodeId) || '',
  ));

  // 绑定是即时写（不等“保存”按钮）；面板开着时按 Ctrl+Z 也要把显示同步回来，
  // 否则会出现“store 已解绑、面板还显示已绑定”的假状态。只同步 nodeId，不覆盖用户正在改的其他字段。
  watch(
    () => {
      const id = editingBurg.value && editingBurg.value.id;
      const b = id == null ? null : (baseMap.value?.burgs || []).find((x) => x && x.id === id);
      return b ? (b.nodeId || '') : '';
    },
    (nodeId) => {
      if (!editingBurg.value) return;
      if (String(editingBurg.value.nodeId || '') !== String(nodeId || '')) {
        editingBurg.value = { ...editingBurg.value, nodeId: nodeId || undefined };
      }
    },
  );

  function refreshEditingBurgNodeId(nodeId) {
    if (!editingBurg.value) return;
    const next = nodeId || undefined;
    editingBurg.value = { ...editingBurg.value, nodeId: next };
    if (selectedBurg.value && String(selectedBurg.value.id) === String(editingBurg.value.id)) {
      selectedBurg.value = { ...selectedBurg.value, nodeId: next };
    }
  }

  function bindEditingBurgNode(nodeId) {
    if (!editingBurg.value) return;
    const r = store.bindBaseMapBurgToNode(baseMapKey.value, editingBurg.value.id, nodeId);
    if (!r || !r.ok) {
      statusMsg(`聚落节点没绑上：${(r && r.message) || '未知原因'}`);
      return;
    }
    refreshEditingBurgNodeId(nodeId);
    const node = (store.nodes || []).find((n) => n && String(n.id) === String(nodeId));
    statusMsg(`已把聚落“${editingBurg.value.name || editingBurg.value.id}”绑定到节点“${(node && node.name) || nodeId}”`);
    render();
  }

  function unbindEditingBurgNode() {
    if (!editingBurg.value) return;
    const r = store.bindBaseMapBurgToNode(baseMapKey.value, editingBurg.value.id, null);
    if (!r || !r.ok) {
      statusMsg(`聚落节点没解开：${(r && r.message) || '未知原因'}`);
      return;
    }
    refreshEditingBurgNodeId('');
    statusMsg(`已解除聚落“${editingBurg.value.name || editingBurg.value.id}”的节点绑定`);
    render();
  }

  function createNodeForEditingBurg() {
    if (!editingBurg.value) return;
    const parentId = baseMap.value?.planetId || store.currentPlanet?.id || null;
    const r = store.createNodeForBurg(baseMapKey.value, editingBurg.value.id, { parentId });
    if (!r || !r.ok) {
      statusMsg(`没建成节点：${(r && r.message) || '未知原因'}`);
      return;
    }
    refreshEditingBurgNodeId(r.node.id);
    statusMsg(`已新建草稿节点“${r.node.name}”并绑定（Ctrl+Z 一步撤回）`);
    render();
  }

  function openBoundNode() {
    const n = boundNodeForEditingBurg.value;
    if (n) store.selectNode(n);
  }

  function onFocusBurg(e) {
    const nodeId = e && e.detail && (e.detail.nodeId || e.detail.id);
    if (!nodeId) return;
    const burg = findBurgForNodeInMap(baseMap.value, nodeId);
    if (!burg) return;
    selectedBurg.value = burg;
    const s = Math.max(1, Number(cameraScale.value) || 1);
    cameraScale.value = s;
    cameraX.value = cw() / 2 - (Number(burg.x) || 0) * s;
    cameraY.value = ch() / 2 - (Number(burg.y) || 0) * s;
    settleCamera();
    render();
    statusMsg(`已定位到聚落“${burg.name || burg.id}”`);
  }

  onMounted(() => window.addEventListener('sitian:focus-burg', onFocusBurg));
  onUnmounted(() => window.removeEventListener('sitian:focus-burg', onFocusBurg));

  return {
    burgs, boundNodeForEditingBurg, burgNodeCandidates,
    bindEditingBurgNode, unbindEditingBurgNode, createNodeForEditingBurg, openBoundNode,
  };
}
