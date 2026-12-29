<template>
  <PanelShell title="视口书签" class="bookmarks-panel" @close="$emit('close')">
    <div class="bookmarks-content">
      <div v-if="bookmarks.length === 0" class="empty-hint">
        暂无书签。点击 "+" 保存当前视图位置。
      </div>
      <div
        v-for="(bm, index) in bookmarks"
        :key="bm.id"
        class="bookmark-item"
        :class="{ current: index === currentIndex, foreign: isForeign(bm) }"
        :title="isForeign(bm) ? '这条书签记于其他层级，点击会先切到那个视图再套用相机' : '点击跳转到这个视口'"
        @click="$emit('navigate', bm)"
      >
        <div class="bookmark-info">
          <span class="bookmark-name">{{ bm.name }}</span>
          <span class="bookmark-meta">
            {{ bm.viewLevel }} · {{ formatDate(bm.createdAt) }}
            <!-- R5：异层书签**事先可见**（旧版点了没反应才知道），点击后会先切视图 -->
            <span v-if="isForeign(bm)" class="level-badge" data-testid="bm-foreign-badge">异层</span>
          </span>
        </div>
        <Button variant="ghost" size="xs" class="remove-btn" title="删除书签" @click.stop="$emit('remove', bm.id)">×</Button>
      </div>
    </div>
    <div class="bookmarks-footer">
      <Button variant="outline" size="xs" class="bm-foot-btn" @click="$emit('add')" title="添加当前视图为书签">+ 添加书签</Button>
      <Button variant="outline" size="xs" class="bm-foot-btn" @click="$emit('clear')" :disabled="bookmarks.length === 0">清空全部</Button>
    </div>
  </PanelShell>
</template>

<script setup>
import PanelShell from './PanelShell.vue';
import { Button } from './ui/button';

const props = defineProps({
  bookmarks: { type: Array, default: () => [] },
  currentIndex: { type: Number, default: -1 },
  // R5：当前视图层级 —— 用来标出"异层"书签（点它会先切视图，不是就地套相机）
  currentLevel: { type: String, default: '' },
});

defineEmits(['close', 'navigate', 'add', 'remove', 'clear']);

function isForeign(bm) {
  return !!props.currentLevel && bm.viewLevel !== props.currentLevel;
}

function formatDate(iso) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}
</script>

<style scoped>
/* 定位/尺寸透传到 PanelShell 根节点（批次A9 收编统一外壳，header/关闭/拖拽/折叠由 PanelShell 提供） */
.bookmarks-panel {
  top: 50px;
  right: 16px;
  width: 280px;
  z-index: 200;
}

.bookmarks-content {
  max-height: 300px;
  overflow-y: auto;
  padding: 8px 8px;
}

.empty-hint {
  padding: 16px;
  font-size: 13px;
  color: var(--ui-muted-foreground);
  text-align: center;
}

.bookmark-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 0.15s;
}

.bookmark-item:hover {
  background: var(--ui-row-hover);
}

.bookmark-item.current {
  background: var(--ui-row-explicit);
}

.bookmark-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.bookmark-name {
  font-size: 13px;
  color: var(--ui-foreground);
}

.bookmark-meta {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  display: flex;
  align-items: center;
  gap: 8px;
}

/* R5：异层书签 —— 用左侧竖线 + 徽标区分，不靠颜色单独表意 */
.bookmark-item.foreign {
  border-left: 2px solid var(--ui-warning);
}

.level-badge {
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: var(--radius-sm);
  color: var(--ui-warning);
  font-size: 12px;
  line-height: 1.4;
}

.remove-btn {
  padding: 0 4px;
  opacity: 0.45;
  transition: opacity 0.15s;
}

.bookmark-item:hover .remove-btn,
.bookmark-item:focus-within .remove-btn {
  opacity: 1;
}

.remove-btn:hover {
  color: var(--ui-destructive);
}

.bookmarks-footer {
  display: flex;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--ui-border-soft);
}

.bm-foot-btn {
  flex: 1;
}
</style>
