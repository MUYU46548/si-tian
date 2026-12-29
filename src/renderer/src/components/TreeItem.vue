<template>
  <div class="tree-item">
    <div
      class="tree-node"
      :class="{ expanded: isExpanded, selected: selectedId === node.id, 'draggable-node': isPlaceNode }"
      :style="{ paddingLeft: depth * 12 + 8 + 'px' }"
      :draggable="isPlaceNode"
      :title="`${node.displayName || node.name}（单击选中 · 双击跳转）`"
      @dragstart="onDragStart"
      @click="$emit('select', node)"
      @dblclick="$emit('jump', node)"
    >
      <Button
        v-if="node.children && node.children.length"
        variant="ghost"
        size="xs"
        class="expand-toggle"
        :title="isExpanded ? '收起' : '展开'"
        :aria-label="isExpanded ? '收起' : '展开'"
        :aria-expanded="isExpanded"
        @click.stop="toggle"
      >
        <Icon :name="isExpanded ? 'chevron-down' : 'chevron-right'" :size="12"/>
      </Button>
      <span v-else class="expand-placeholder"></span>
      <span class="node-icon" :class="node.layer"></span>
      <span class="node-name">{{ node.displayName || node.name }}</span>
    </div>
    <div v-if="isExpanded && node.children" class="tree-children">
      <tree-item
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :depth="depth + 1"
        :selected-id="selectedId"
        @select="$emit('select', $event)"
        @jump="$emit('jump', $event)"
      />
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed } from 'vue';

const props = defineProps({
  node: { type: Object, required: true },
  depth: { type: Number, default: 0 },
  selectedId: { type: String, default: null },
});

defineEmits(['select', 'jump']);

const isExpanded = ref(true);

// 地点类节点可拖拽到行星地图画布放置（location/city/town/village/facility）
const isPlaceNode = computed(() =>
  ['location', 'city', 'town', 'village', 'facility'].includes(props.node.layer)
);

function onDragStart(e) {
  if (!isPlaceNode.value) return;
  e.dataTransfer.setData('text/sitian-node-id', props.node.id);
  e.dataTransfer.effectAllowed = 'copy';
  // 拖拽视觉反馈（部分浏览器需要设置 drag image，默认即可）
}

function toggle() {
  isExpanded.value = !isExpanded.value;
}
</script>

<style scoped>
.tree-node {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 0 8px;
  cursor: pointer;
  font-size: 12px;
  border-radius: var(--radius-sm);
  user-select: none;
}

.tree-node:hover {
  background: var(--ui-row-hover);
}

.tree-node.draggable-node {
  cursor: grab;
}
.tree-node.draggable-node:active {
  cursor: grabbing;
}

.tree-node.selected {
  background: var(--ui-row-explicit);
  box-shadow: inset 2px 0 0 var(--ui-primary);
}

.expand-toggle {
  flex: none;
  margin-left: -8px;
  margin-right: -4px;
  color: var(--ui-muted-foreground);
}

.expand-toggle:hover {
  color: var(--ui-foreground);
}

.expand-placeholder {
  flex: none;
  width: 16px;
}

.node-icon {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

/* 层色只用 --ui-* token 或 color-mix；浅色主题下 primary 与 warning 接近，city / town 用混色区分。 */
.node-icon.world { background: var(--ui-primary); }
.node-icon.star_domain { background: color-mix(in srgb, var(--ui-destructive) 60%, var(--ui-info)); }
.node-icon.galaxy { background: var(--ui-info); }
.node-icon.planet { background: var(--ui-success); }
.node-icon.city { background: color-mix(in srgb, var(--ui-warning) 65%, var(--ui-info)); }
.node-icon.town { background: color-mix(in srgb, var(--ui-warning) 60%, var(--ui-destructive)); }
.node-icon.location { background: var(--ui-muted-foreground); }
.node-icon.unknown { background: color-mix(in srgb, var(--ui-muted-foreground) 70%, var(--ui-border)); }

.node-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tree-children {
  overflow: hidden;
}
</style>
