<template>
  <!-- 跨剧本集“只读总览”（A3，2026-11-05）
       为什么需要：剧本集 = 一条独立时间线，左栏/时间轴/切片只取当前组 —— 于是**看不见别的时间线**。
       这里把全部剧本按组列出来：能看（年代 + 规模），别组**点不改**（只读），
       要编辑就点组名那一行的“切到这一组”（明确动作，不会悄悄换掉当前编辑目标）。

       2026-12-27 按 showroom 样板房迁移（S-02 / S-12）：基座 Button + token 色板 +
       字号 12/13，只换外观与控件，不改 emits / data-testid / 只读边界。 -->
  <div class="sgo" data-testid="scenario-overview">
    <div class="sgo-tip">全部剧本集（只读）：别的时间线只能看，要改先切过去</div>
    <div v-for="row in rows" :key="row.id" class="sgo-group" :class="{ active: row.isActive }">
      <div class="sgo-head">
        <span class="sgo-name" :title="row.name">{{ row.name }}</span>
        <span class="sgo-count">{{ row.scenarios.length }} 本</span>
        <span v-if="row.isActive" class="sgo-cur">当前</span>
        <Button v-else
                variant="outline"
                size="xs"
                class="sgo-go"
                :data-testid="'scenario-overview-switch-' + row.id"
                :title="`切到“${row.name}”这条时间线（切过去之后就能编辑）`"
                @click="emit('switch-group', row.id)">切到这一组</Button>
      </div>
      <Button v-for="(s, si) in row.scenarios" :key="s.id"
              variant="ghost"
              size="xs"
              class="sgo-item"
              :class="{ sel: s.id === selectedId, ro: s.readonly }"
              :data-testid="'scenario-overview-item-' + row.id + '-' + si"
              :title="s.readonly ? `只读：这是“${row.name}”里的剧本，切到那一组才能改` : `切到“${s.name}”`"
              @click="onClick(row, s)">
        <span class="sgo-era">{{ s.era?.roman || '·' }}</span>
        <span class="sgo-title">{{ s.name }}</span>
        <span class="sgo-yrs">{{ s.era?.startYear || '?' }}–{{ s.era?.endYear || '?' }}</span>
        <span v-if="s.readonly" class="sgo-ro">只读</span>
      </Button>
    </div>
    <div v-if="!rows.length" class="sgo-empty">这张底图下还没有剧本。</div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Button } from './ui/button';
import { scenarioOverviewRows } from '../utils/scenarioGroups';

const props = defineProps({
  /** 全部剧本（同一张底图下、已按 order 排好） */
  scenarios: { type: Array, default: () => [] },
  /** 项目级剧本集表 */
  groups: { type: Array, default: () => [] },
  /** 当前组（时间轴/播放/切片只取它） */
  activeGroupId: { type: String, default: '' },
  /** 当前选中的剧本 id（只用来高亮） */
  selectedId: { type: String, default: '' },
});
const emit = defineEmits(['select', 'switch-group', 'msg']);

const rows = computed(() => scenarioOverviewRows(props.scenarios, props.groups, props.activeGroupId));

/** 点条目：当前组 = 真的切过去；别组 = **只读**，只给一句可读回执（不改任何状态） */
function onClick(row, s) {
  if (!s.readonly) {
    emit('select', s);
    return;
  }
  emit('msg', `“${s.name}”在剧本集“${row.name}”里（只读总览）—— 点那一行的“切到这一组”才能打开它编辑`);
}
</script>

<style scoped>
.sgo {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow-y: auto;
}

.sgo::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.sgo::-webkit-scrollbar-track {
  background: transparent;
}

.sgo::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border: 3px solid var(--ui-card);
  border-radius: 999px;
}

.sgo-tip {
  flex: none;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.sgo-group {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-background);
}

.sgo-group.active {
  border-color: var(--ui-primary);
}

.sgo-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.sgo-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-foreground);
}

.sgo-count {
  flex: none;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.sgo-cur {
  flex: none;
  font-size: 12px;
  color: var(--ui-success);
}

.sgo-go {
  flex: none;
}

.sgo-item {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  width: 100%;
  height: auto;
  min-height: 28px;
  padding: 4px 8px;
  text-align: left;
  font-size: 13px;
  font-weight: 400;
  color: var(--ui-foreground);
  white-space: nowrap;
}

.sgo-item:hover {
  background: var(--ui-row-hover);
}

.sgo-item.sel {
  background: var(--ui-row-explicit);
}

.sgo-item.ro {
  color: var(--ui-muted-foreground);
}

.sgo-era {
  flex: none;
  min-width: 16px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.sgo-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sgo-yrs {
  flex: none;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
}

.sgo-ro {
  flex: none;
  padding: 0 4px;
  border: 1px solid var(--ui-warning);
  border-radius: var(--radius-sm);
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-warning);
}

.sgo-empty {
  flex: none;
  padding: 8px 0;
  font-size: 13px;
  color: var(--ui-muted-foreground);
}
</style>
