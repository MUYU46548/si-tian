<template>
  <!-- 图层锁定面板（2026-11-06 从 ScenarioMap.vue 拆出）
       为什么拆：`ScenarioMap.vue` 一度 6,969 行（闸门 ≤7,000），一个浮层塞在大文件里
       既改不动也没人敢改。这个面板完全自包含（只读图层表 + 两件事：关、切锁定），
       所以连同它那 70 行样式一起搬出来，样式跟着组件走（scoped），不再挤在 scenario-map.css。

       对外只三样：`open`（显隐）/ `layers`（{ id: { label, locked } }）/ 两个事件。
       父组件仍持有状态与写口（`toggleLayerLock` 走 store 的那条路），这里不碰数据。

       2026-12-27 按 showroom 样板房迁移（S-02 / S-12）：黄铜竖线 + 宋体 20px 标题、
       基座 Button、token 色板、字号 12/13/20；事件 / testid / 结构不动。 -->
  <div v-if="open" class="layer-lock-panel" data-testid="layer-lock-panel">
    <div class="layer-lock-header">
      <span class="layer-lock-rule" aria-hidden="true"></span>
      <span class="layer-lock-title">图层锁定</span>
      <Button variant="ghost" size="icon-sm" class="layer-lock-close" title="关闭图层锁定面板" @click="$emit('close')">×</Button>
    </div>
    <div class="layer-lock-list">
      <div v-for="(layer, id) in layers" :key="id" class="layer-lock-row">
        <span class="layer-lock-label">{{ layer.label }}</span>
        <Button
          variant="ghost"
          size="xs"
          class="layer-lock-btn"
          :class="{ locked: layer.locked }"
          :title="layer.locked ? '解锁图层' : '锁定图层（不可编辑）'"
          @click="$emit('toggle', id)"
        >
          <Icon :name="layer.locked ? 'lock' : 'unlock'" :size="13"/> {{ layer.locked ? '已锁定' : '锁定' }}
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup>
import Icon from '../../components/Icon.vue';
import { Button } from '../../components/ui/button';

defineProps({
  open: { type: Boolean, default: false },
  layers: { type: Object, default: () => ({}) },
});
defineEmits(['close', 'toggle']);
</script>

<style scoped>
.layer-lock-panel {
  position: absolute;
  top: 100px;
  right: 16px;
  width: 240px;
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-xl);
  padding: 16px;
  z-index: 100;
  box-shadow: var(--shadow-lg);
  color: var(--ui-card-foreground);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
}

.layer-lock-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.layer-lock-rule {
  flex: none;
  width: 2px;
  height: 28px;
  border-radius: 1px;
  background: var(--ui-primary);
}

.layer-lock-title {
  flex: 1 1 auto;
  min-width: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
  white-space: nowrap;
}

.layer-lock-close {
  flex: none;
  color: var(--ui-muted-foreground);
}

.layer-lock-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.layer-lock-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
}

.layer-lock-row:hover { background: var(--ui-row-hover); }

.layer-lock-label {
  font-size: 13px;
  color: var(--ui-foreground);
}

.layer-lock-btn {
  color: var(--ui-muted-foreground);
  /* 2026-11-05：从纯锁图标改成“图标 + 锁定/已锁定”（纯图标只有 title，要悬停才知道）。 */
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.layer-lock-btn:hover { color: var(--ui-foreground); }

.layer-lock-btn.locked {
  color: var(--ui-warning);
  border-color: var(--ui-warning);
}
</style>
