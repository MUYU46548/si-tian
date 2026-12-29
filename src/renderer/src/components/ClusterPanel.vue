<template>
  <PanelShell class="cluster-panel" title="地点簇" :open="open" @close="$emit('close')">
    <template #actions>
      <Button variant="outline" size="xs" @click="$emit('create-cluster')" title="创建地点簇（框选地点后创建）">新建</Button>
    </template>
    <div class="panel-body">
      <div v-if="clusters.length === 0" class="empty-hint">
        暂无地点簇<br />
        <span class="sub">框选多个地点 → 创建簇，便于统一管理</span>
      </div>
      <div
        v-for="cluster in clusters"
        :key="cluster.id"
        class="cluster-row"
        :class="{ active: activeClusterId === cluster.id }"
      >
        <div class="cluster-head" @click="$emit('focus-cluster', cluster.id)">
          <Button
            variant="ghost"
            size="xs"
            class="fold-btn"
            :title="cluster.collapsed ? '展开簇' : '折叠簇'"
            @click.stop="$emit('toggle-collapse', cluster.id)"
          >
            <Icon :name="cluster.collapsed ? 'chevron-right' : 'chevron-down'" :size="12"/>
          </Button>
          <span class="cluster-color" :style="{ background: cluster.color || '#FF6B6B' }"></span>
          <span class="cluster-name">{{ cluster.name }}</span>
          <span class="cluster-count">{{ cluster.memberIds.length }}</span>
        </div>
        <div v-if="!cluster.collapsed" class="cluster-members">
          <div
            v-for="memberId in cluster.memberIds"
            :key="memberId"
            class="member-row"
            :class="{ hovered: hoverMemberId === memberId }"
            @mouseenter="$emit('hover-member', memberId)"
            @mouseleave="$emit('hover-member', null)"
            @click="$emit('select-member', memberId)"
          >
            <span class="member-dot" :style="{ background: cluster.color || '#FF6B6B' }"></span>
            {{ getMemberName(memberId) }}
          </div>
        </div>
        <div class="cluster-actions">
          <Button variant="outline" size="xs" class="mini-btn" @click="$emit('edit-cluster', cluster.id)" title="重命名/改色"><Icon name="pencil" :size="12"/> 改名</Button>
          <Button variant="outline" size="xs" class="mini-btn" @click="$emit('disband-cluster', cluster.id)" title="解散簇（成员恢复独立）"><Icon name="x" :size="12"/> 解散</Button>
        </div>
      </div>
    </div>
  </PanelShell>
</template>

<script setup>
import Icon from './Icon.vue';
import { computed } from 'vue';
import PanelShell from './PanelShell.vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';

const store = useGeodataStore();

const props = defineProps({
  planet: { type: Object, default: null },
  open: { type: Boolean, default: false },
  activeClusterId: { type: String, default: null },
  hoverMemberId: { type: String, default: null },
});

defineEmits([
  'create-cluster', 'focus-cluster', 'toggle-collapse',
  'hover-member', 'select-member', 'edit-cluster', 'disband-cluster', 'close',
]);

const clusters = computed(() => {
  if (!props.planet) return [];
  const data = store.mapData[props.planet.id];
  return data?.clusters || [];
});
function getMemberName(memberId) {
  const node = store.nodes.find(n => n.id === memberId);
  return node?.name || memberId;
}
</script>

<style scoped>
/* 定位与尺寸由本类提供，外观/拖拽/折叠由 PanelShell 统一处理 */
.cluster-panel {
  position: absolute;
  left: 8px;
  bottom: 8px;
  z-index: 30;
  min-width: 220px;
  max-width: 280px;
  max-height: 320px;
}

.panel-body {
  overflow-y: auto;
  padding: 8px;
}

.empty-hint {
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  line-height: 1.6;
}

.empty-hint .sub {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.cluster-row {
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  margin-bottom: 8px;
  background: var(--ui-card);
  position: relative;
}

.cluster-row.active {
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 1px var(--ui-primary);
}

.cluster-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  cursor: pointer;
  font-size: 13px;
  color: var(--ui-foreground);
  user-select: none;
}

.cluster-head:hover {
  background: var(--ui-row-hover);
}

.fold-btn {
  flex-shrink: 0;
}

.cluster-color {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex-shrink: 0;
}

.cluster-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cluster-count {
  background: var(--ui-secondary);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  padding: 0 8px;
  border-radius: 999px;
}

.cluster-members {
  padding: 4px 8px 8px 24px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.member-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--ui-muted-foreground);
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.member-row:hover,
.member-row.hovered {
  background: var(--ui-row-explicit);
  color: var(--ui-foreground);
}

.member-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.cluster-actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
  padding: 0 8px 8px;
  opacity: 0.45;
  transition: opacity 0.15s;
}

.cluster-row:hover .cluster-actions,
.cluster-row:focus-within .cluster-actions {
  opacity: 1;
}

.mini-btn {
  padding: 0 4px;
  gap: 4px;
  font-size: 12px;
}
</style>
