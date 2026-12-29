<template>
  <footer v-if="state.visible" class="status-bar">
    <span class="sb-item sb-view">{{ state.viewLabel }}</span>
    <!-- 单一写闸门（Phase 2）：无项目只读态必须常驻可见，否则用户会以为“保存坏了” -->
    <span v-if="isReadOnly" class="sb-item sb-readonly" :title="readOnlyReason">{{ READONLY_BADGE }}</span>
    <!-- 保存状态（B5，2026-09-24）：常驻可见，失败**不自动消失** —— 项目面板可能关着，
         “画了几小时的东西到底存没存”必须在任何时候一眼看到。
         2026-10-17：文案不再直接读 `state.saveState`，而是走 `useSaveDisplay()`
         —— 它把“已落盘 / 已交给项目 / 有改动未落盘 / 失败原因”合成一句（唯一实现），
         和剧本工具条、行星图保存横幅同一份口径。 -->
    <span
      v-if="saveChip.state !== 'idle'"
      class="sb-item sb-save"
      :class="'sb-save-' + saveChip.kind"
      :data-testid="'save-state-' + saveChip.state"
      :title="saveChip.title || ''"
    >{{ saveChip.text }}</span>
    <span v-if="state.toolLabel" class="sb-item">工具：{{ state.toolLabel }}</span>
    <span class="sb-item sb-coord" :title="'鼠标世界坐标'">{{ coordText }}</span>
    <span v-if="state.zoom != null" class="sb-item sb-zoom">缩放 {{ Math.round(state.zoom) }}%</span>
    <span v-if="state.selectionCount" class="sb-item sb-selection">已选中 {{ state.selectionCount }} 个对象</span>
    <span v-if="state.snap" class="sb-item sb-snap">{{ state.snap }}</span>
    <span class="sb-spacer" />
  </footer>
</template>

<script setup>
import { computed } from 'vue';
import { useStatusBarState, formatWorldCoord } from '../composables/useStatusBar';
import { useSaveDisplay } from '../composables/useSaveDisplay';
import { isReadOnly, writeModeReason, READONLY_BADGE } from '../store/writeGate';

// E11: 底部状态栏 — 数据由各画布经 useStatusBar 写入，本组件只读
// 坐标更新走 rAF 节流（useStatusBar.setStatusThrottled），不触发画布重渲染

const state = useStatusBarState();
const coordText = computed(() => formatWorldCoord(state.mouseWorld?.x, state.mouseWorld?.y));
// 保存 chip：`useSaveDisplay()` 是唯一实现（geodata 的两段保存 + projectStore 的 dirty 合成）
const saveChip = useSaveDisplay();
// 只读徽标的说明文案：写闸门给的人类可读原因（含“打开项目后即可编辑”的能力说明）
const readOnlyReason = writeModeReason;
</script>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  height: 28px;
  padding: 0 12px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  background: var(--ui-card);
  border-top: 1px solid var(--ui-border-soft);
  user-select: none;
  flex-shrink: 0;
}
.sb-item {
  white-space: nowrap;
}
.sb-view {
  color: var(--ui-foreground);
  font-weight: 600;
}
.sb-coord {
  font-variant-numeric: tabular-nums;
  min-width: 128px;
}
.sb-selection {
  color: var(--ui-info);
}
/* 只读徽标：常驻可见 + 悬停给出“打开项目后即可编辑”的能力说明（能力不减） */
.sb-readonly {
  padding: 0 8px;
  border-radius: 8px;
  color: var(--ui-warning);
  background: color-mix(in srgb, var(--ui-warning) 14%, transparent);
  font-weight: 600;
  cursor: help;
}
/* 保存状态（B5）：ok/warn/err/busy 四档；err 用高对比红，不自动消失 */
.sb-save {
  padding: 0 8px;
  border-radius: 8px;
  font-weight: 600;
  cursor: help;
}
.sb-save-ok {
  color: var(--ui-success);
  background: color-mix(in srgb, var(--ui-success) 14%, transparent);
}
.sb-save-warn {
  color: var(--ui-warning);
  background: color-mix(in srgb, var(--ui-warning) 14%, transparent);
}
.sb-save-err {
  color: var(--ui-destructive);
  background: color-mix(in srgb, var(--ui-destructive) 18%, transparent);
}
.sb-save-busy {
  color: var(--ui-muted-foreground);
}
.sb-spacer {
  flex: 1;
}
</style>
