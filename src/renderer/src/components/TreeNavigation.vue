<template>
  <div class="tree-navigation" :class="{ collapsed: collapsed }">
    <div class="tree-header">
      <h4>导航</h4>
      <Button
        variant="ghost"
        size="xs"
        class="toggle-btn"
        :title="collapsed ? '展开' : '收起'"
        :aria-label="collapsed ? '展开' : '收起'"
        @click="collapsed = !collapsed"
      >
        <Icon :name="collapsed ? 'chevron-right' : 'chevron-left'" :size="12"/>
      </Button>
    </div>
    <div v-if="!collapsed" class="tree-body">
      <div v-if="tree.length === 0" class="tree-empty">暂无节点</div>
      <tree-item
        v-for="node in tree"
        :key="node.id"
        :node="node"
        :depth="0"
        :selected-id="store.selectedNode?.id || null"
        @select="handleSelect"
        @jump="handleJump"
      />
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { useNodeNavigation } from '../composables/useNodeNavigation';
import TreeItem from './TreeItem.vue';

const store = useGeodataStore();
const { jumpToNode } = useNodeNavigation();
const collapsed = ref(false);

const tree = computed(() => store.tree);

// 单击=选中并打开详情面板（所有层级统一语义，批次A4）
function handleSelect(node) {
  store.selectNode(node);
}

// 双击=跳转到节点对应视图（含镜头聚焦与详情面板恢复，逻辑与搜索直达共用）
function handleJump(node) {
  jumpToNode(node);
}
</script>

<style scoped>
.tree-navigation {
  width: 200px;
  min-width: 200px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  border-right: 1px solid var(--ui-border);
  display: flex;
  flex-direction: column;
  transition: width 0.2s, min-width 0.2s;
  overflow: hidden;
}

.tree-navigation.collapsed {
  width: 36px;
  min-width: 36px;
}

.tree-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-card);
}

.collapsed .tree-header {
  justify-content: center;
  padding: 8px 4px;
}

.tree-header h4 {
  margin: 0;
  padding-left: 8px;
  border-left: 2px solid var(--ui-primary);
  font-family: var(--ui-font-serif);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--ui-foreground);
  white-space: nowrap;
}

.collapsed .tree-header h4 {
  display: none;
}

.toggle-btn {
  flex: none;
  color: var(--ui-muted-foreground);
}

.toggle-btn:hover {
  color: var(--ui-foreground);
}

.tree-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0;
}

.tree-empty {
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

/* 滚动条样式 */
.tree-body::-webkit-scrollbar {
  width: 8px;
}

.tree-body::-webkit-scrollbar-track {
  background: transparent;
}

.tree-body::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border-radius: 4px;
}

.tree-body::-webkit-scrollbar-thumb:hover {
  background: var(--ui-input);
}
</style>
