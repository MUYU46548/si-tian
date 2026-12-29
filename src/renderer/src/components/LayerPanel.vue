<template>
  <PanelShell title="图层" :open="layers.panelOpen" class="layer-panel" @close="layers.togglePanel()">
    <div class="panel-body">
      <div
        v-for="layer in currentLayers"
        :key="layer.id"
        class="layer-row"
      >
        <label class="layer-toggle">
          <input
            type="checkbox"
            :checked="layer.visible"
            @change="layers.toggleLayer(currentView, layer.id)"
          />
          <span class="layer-label">{{ layer.label }}</span>
        </label>
        <Button
          variant="outline"
          size="xs"
          class="lock-btn"
          :class="{ locked: layer.locked }"
          :title="layer.locked ? '解锁图层' : '锁定图层（不可编辑）'"
          @click="layers.toggleLayerLock(currentView, layer.id)"
        ><Icon :name="layer.locked ? 'lock' : 'unlock'" :size="13"/> {{ layer.locked ? '已锁定' : '锁定' }}</Button>
      </div>
    </div>
  </PanelShell>
</template>

<script setup>
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { computed } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { useLayersStore } from '../store/layers';
import PanelShell from './PanelShell.vue';

const store = useGeodataStore();
const layers = useLayersStore();

const currentView = computed(() => {
  const level = store.viewLevel;
  if (level === 'domain') return 'domain';
  if (level === 'planet') return 'planet';
  if (level === 'area') return 'area';
  if (level === 'interior') return 'interior';
  return 'domain'; // fallback
});

const currentLayers = computed(() => layers.getViewLayers(currentView.value));
</script>

<style scoped>
/* 定位/尺寸透传到 PanelShell 根节点（批次A9 收编统一外壳，header/关闭/拖拽/折叠由 PanelShell 提供） */
.layer-panel {
  /* 让开顶栏（1280×800 实测 .toolbar 高 73px、z-index 6000）：贴顶会把标题栏与关闭键压在顶栏下面 */
  top: 81px;
  left: 8px;
  z-index: 30;
  min-width: 160px;
}

.panel-body {
  padding: 6px;
  max-height: 240px;
  overflow-y: auto;
}

.layer-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.lock-btn {
  flex-shrink: 0;
  font-size: 12px;
  opacity: 0.7;
  /* 2026-11-05：从纯锁图标改成“图标 + 锁定/已锁定”（纯图标只有 title，要悬停才知道）。 */
  white-space: nowrap;
}

.lock-btn:hover {
  opacity: 1;
}

.lock-btn.locked {
  opacity: 1;
  color: var(--ui-primary);
}

.layer-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--ui-foreground);
  transition: background 0.1s ease;
}

.layer-toggle:hover {
  background: var(--ui-row-hover);
}

.layer-toggle input[type="checkbox"] {
  accent-color: var(--ui-primary);
  width: 14px;
  height: 14px;
  cursor: pointer;
}

.layer-label {
  flex: 1;
}
</style>
