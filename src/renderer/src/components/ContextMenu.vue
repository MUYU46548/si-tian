<template>
  <div
    v-if="state.visible"
    class="sitian-context-menu context-menu"
    :style="{ left: state.x + 'px', top: state.y + 'px' }"
    @mousedown.stop
    @contextmenu.prevent
  >
    <template v-for="(item, i) in state.items" :key="item.key || i">
      <div v-if="item.separator" class="menu-separator" />
      <div v-else-if="item.header" class="menu-item menu-header"><Icon v-if="item.icon" :name="item.icon" :size="13" style="margin-right:4px"/>{{ item.label }}</div>
      <div
        v-else
        class="menu-item"
        :class="{ danger: item.danger, disabled: item.disabled }"
        :title="item.title || undefined"
        @click="onSelect(item)"
      >
        <span v-if="item.icon" class="menu-icon"><Icon :name="item.icon" :size="13"/></span>
        <span>{{ item.label }}</span>
      </div>
    </template>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { targetMatches } from '../utils/eventTarget';
// U3: 统一右键菜单组件 — 配合 useContextMenu 使用，定位状态由 composable 管理
const props = defineProps({
  state: { type: Object, required: true },
});
const emit = defineEmits(['close']);

function onSelect(item) {
  if (item.disabled) return;
  // 先执行动作再关闭：动作可能读取 ctxTarget 等菜单状态；
  // keepOpen 项（如“设为卫星”切换菜单内容）由动作自行控制菜单去留
  item.action?.();
  if (!item.keepOpen) emit('close');
}

function onGlobalMouseDown(e) {
  // `e.target` **不保证是元素**（程序化派发打到 window 上、合成事件、文本节点都没有 `closest`）
  // → 统一走 utils/eventTarget.js 的防御式判定（2026-11-24 页面错误判据抓到过这里）。
  if (props.state.visible && !targetMatches(e.target, '.sitian-context-menu')) {
    emit('close');
  }
}
function onGlobalKeydown(e) {
  if (e.key === 'Escape' && props.state.visible) emit('close');
}

window.addEventListener('mousedown', onGlobalMouseDown, true);
window.addEventListener('keydown', onGlobalKeydown, true);
</script>

<style>
/* 全局样式（非 scoped）：菜单 DOM 需要被 composable 的 querySelector 查到 */
.sitian-context-menu {
  position: absolute;
  z-index: 5000;
  min-width: 168px;
  padding: 4px;
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  user-select: none;
}
.sitian-context-menu .menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  padding: 8px 12px;
  font-size: 13px;
  color: var(--ui-popover-foreground);
  border-radius: var(--radius-sm);
  cursor: pointer;
  white-space: nowrap;
}
.sitian-context-menu .menu-item:hover {
  background: var(--ui-row-hover);
}
.sitian-context-menu .menu-item.danger {
  color: var(--ui-destructive);
}
.sitian-context-menu .menu-item.danger:hover {
  background: var(--ui-row-explicit);
}
.sitian-context-menu .menu-item.disabled {
  opacity: 0.45;
  cursor: default;
}
.sitian-context-menu .menu-item.disabled:hover {
  background: transparent;
}
.sitian-context-menu .menu-header {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  cursor: default;
  font-weight: 600;
}
.sitian-context-menu .menu-header:hover {
  background: transparent;
}
.sitian-context-menu .menu-icon {
  width: 16px;
  text-align: center;
}
.sitian-context-menu .menu-separator {
  height: 1px;
  margin: 4px 8px;
  background: var(--ui-border);
}
</style>
