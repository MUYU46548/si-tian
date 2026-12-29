<template>
  <div v-if="visible" class="change-log-overlay" @click.self="close">
    <div class="change-log-panel">
      <div class="change-log-header">
        <h2>变更日志</h2>
        <Button variant="ghost" size="icon-sm" class="close-btn" title="关闭" @click="close">×</Button>
      </div>
      <div class="change-log-filters">
        <Button
          v-for="cat in categories" 
          :key="cat.value"
          variant="ghost"
          size="xs"
          class="filter-btn"
          :class="{ active: activeFilter === cat.value }"
          @click="activeFilter = cat.value"
        >{{ cat.label }}</Button>
      </div>
      <div class="change-log-content">
        <div v-if="filteredLogs.length === 0" class="empty-hint">
          暂无变更记录
        </div>
        <div 
          v-for="log in filteredLogs" 
          :key="log.index"
          class="log-item"
        >
          <div class="log-icon"><Icon :name="getCategoryIcon(log.category)" :size="14"/></div>
          <div class="log-info">
            <span class="log-label">{{ log.label }}</span>
            <span class="log-time">{{ formatTime(log.timestamp) }}</span>
          </div>
          <span class="log-type">{{ log.type }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed } from 'vue';
import { getHistory } from '../store/undo';

const visible = ref(false);
const activeFilter = ref('all');

const categories = [
  { value: 'all', label: '全部' },
  { value: 'coordinate', label: '坐标' },
  { value: 'hyperlane', label: '航道' },
  { value: 'terrain', label: '地形' },
  { value: 'region', label: '区域' },
  { value: 'property', label: '属性' },
];

const logs = computed(() => getHistory());

const filteredLogs = computed(() => {
  if (activeFilter.value === 'all') return logs.value;
  return logs.value.filter(log => log.category === activeFilter.value);
});

function open() {
  visible.value = true;
}

function close() {
  visible.value = false;
}

function formatTime(timestamp) {
  const d = new Date(timestamp);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getCategoryIcon(category) {
  const icons = {
    coordinate: 'map-pin',
    hyperlane: 'route',
    terrain: 'map',
    region: 'folder-open',
    property: 'pencil',
  };
  return icons[category] || 'file-text';
}

defineExpose({ open, close });
</script>

<style scoped>
.change-log-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--ui-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  backdrop-filter: blur(4px);
}

.change-log-panel {
  background: var(--ui-card);
  color: var(--ui-card-foreground);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  width: 500px;
  max-width: 90vw;
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-lg);
}

.change-log-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  border-bottom: 1px solid var(--ui-border-soft);
}

.change-log-header h2 {
  font-size: 20px;
  font-family: var(--ui-font-serif);
  color: var(--ui-foreground);
  margin: 0;
}

.close-btn {
  flex-shrink: 0;
}

.change-log-filters {
  display: flex;
  gap: 8px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--ui-border-soft);
}

.filter-btn {
  padding: 0 12px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.filter-btn.active {
  background: var(--ui-row-explicit);
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}

.change-log-content {
  padding: 12px 20px;
  overflow-y: auto;
  flex: 1;
}

.empty-hint {
  padding: 32px;
  text-align: center;
  font-size: 13px;
  color: var(--ui-muted-foreground);
}

.log-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--ui-border-soft);
}

.log-item:last-child {
  border-bottom: none;
}

.log-icon {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ui-primary);
  background: var(--ui-muted);
  border-radius: var(--radius-md);
  flex-shrink: 0;
}

.log-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.log-label {
  font-size: 13px;
  color: var(--ui-foreground);
}

.log-time {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.log-type {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  padding: 0 8px;
  background: var(--ui-secondary);
  border-radius: var(--radius-sm);
}
</style>
