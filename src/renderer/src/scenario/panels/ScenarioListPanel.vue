<template>
  <!-- 左侧“历史剧本”列表（2026-11-06 从 ScenarioMap.vue 拆出，拆分第三批）
       为什么拆：76 行模板 + 约 200 行 `.scenario-list-panel/.slp-*` 样式只服务这一块。

       职责边界（与拆分前逐字同效）：
       · 只负责“列出当前剧本集的剧本 + 点一条 = 选时期”这个**显示层**；
         真正切剧本（切 era + 跳年份 + 同步时间轴）仍是父组件的 `selectScenarioAt`（点一条发 `select`）。
       · “换剧本”回卡片墙走 `picker`，父组件转发给 App。
       · “管理”只是把剧本管理对话框打开（`manage`），不再自己写数据。
       · 收起/展开（`open`）与“看全部”总览（`overview`）都是本组件的本地开关，
         用 `v-model` 让父组件仍能读它们（沉浸模式 / 测试要查）。

       2026-12-27 按 showroom 样板房迁移（S-02 / S-12）：黄铜竖线 + 宋体面板标题 +
       基座 Button + token 色板 + 字号 20/15/13/12 + 间距 4 的倍数；
       只换外观与控件，不改 props / emit / data-testid 钩子。 -->
  <div class="scenario-list-panel" :class="{ collapsed: !open }" data-testid="scenario-list-panel">
    <div class="slp-head">
      <span class="slp-head-rule" aria-hidden="true"></span>
      <div class="slp-heading">
        <div class="slp-title-row">
          <h2 class="slp-title"><Icon name="history" :size="16" />历史剧本</h2>
          <Button
            variant="ghost"
            size="xs"
            class="slp-toggle"
            data-testid="slp-toggle"
            :title="open ? '收起列表（腾出画布）' : '展开剧本列表'"
            @click="open = !open"
          >
            <Icon :name="open ? 'chevron-left' : 'chevron-right'" :size="14" /><span>{{ open ? '收起' : '展开' }}</span>
          </Button>
        </div>
        <div class="slp-sub-row">
          <span class="slp-hint">选一条，地图切到该时期</span>
          <!-- 换剧本（P0-1，2026-10-17 第三轮）：此前从编辑器回卡片墙只能“返回世界”再点一次
               “历史剧本”（三步），而“返回”的语义是**离开剧本域**（去世界选择页），
               不该兼职“选另一个剧本”。这里给一条**一步回到卡片墙**的路。
               ⚠️ 放在头部而不是工具栏主行：主行受 P3“恰好 6 个可见控件”闸门管
               （test_65/test_97），而“换剧本”属于剧本导航、与左侧剧本列表同族。 -->
          <Button
            variant="outline"
            size="xs"
            class="slp-picker"
            data-testid="slp-picker"
            title="回到剧本选择（卡片墙）换一个时期"
            @click="$emit('picker')"
          >换剧本</Button>
        </div>
      </div>
    </div>
    <!-- 剧本集切换（2026-10-25）：一组 = 一条独立时间线（同一张底图 + 连续年代）。
         不切换 = 不同底图/不同时间线的剧本混在一条年份轴上，断层与“上一剧本”语义都会乱。 -->
    <div v-if="open" class="slp-groupbar" data-testid="scenario-group-bar">
      <span class="slp-group-label">剧本集</span>
      <select
        class="slp-group-select"
        :value="activeGroupId"
        data-testid="scenario-group-switch"
        title="一组 = 一条独立时间线。切换后左栏、时间轴、播放与切片导出的“全部剧本”都只取这一组。"
        @change="$emit('switchGroup', $event.target.value)"
      >
        <option v-for="g in groups" :key="g.id" :value="g.id">
          {{ g.name }}（{{ groupCount(g.id) }}）
        </option>
      </select>
      <Button
        variant="ghost"
        size="xs"
        class="slp-group-manage"
        data-testid="scenario-group-manage"
        :disabled="readOnly"
        :title="readOnly ? '只读：未打开项目，先打开或新建项目' : '新建 / 改名 / 删除剧本集，或把某条剧本移到别的组（不删任何剧本）'"
        @click="$emit('manage')"
      >管理</Button>
      <!-- A3：看全部剧本集（只读总览）—— 别的时间线只能看、要改先切过去 -->
      <Button
        :variant="overview ? 'secondary' : 'ghost'"
        size="xs"
        class="slp-group-overview"
        :class="{ on: overview }"
        data-testid="scenario-group-overview"
        :title="overview ? '收起总览，只看当前剧本集' : '看全部剧本集：别的时间线只能看，要改先切过去'"
        @click="overview = !overview"
      >{{ overview ? '收起' : '看全部' }}</Button>
    </div>
    <template v-if="open">
      <ScenarioGroupOverview v-if="overview" :scenarios="scenarios"
                             :groups="scenarioGroups" :active-group-id="activeGroupId"
                             :selected-id="selectedId"
                             @select="$emit('select', $event)" @switch-group="$emit('switchGroup', $event)"
                             @msg="$emit('msg', $event)" />
      <template v-else>
        <div v-if="!shown.length" class="slp-empty" data-testid="slp-empty">
          还没有剧本 —— 点下方“新建 / 管理剧本…”创建第一个时期。<br />
          <b>一个剧本 = 一个时间点的版图快照</b>（谁占了哪些省）。<br />
          “涂归属”和上方的势力色板都挂在剧本上：没有剧本时它们不出现，不是坏了。
        </div>
        <div v-else class="slp-list">
          <div v-for="(s, i) in shown" :key="s.id"
               class="slp-item"
               :class="{ active: selectedId === s.id }"
               role="button"
               tabindex="0"
               :aria-current="selectedId === s.id ? 'true' : undefined"
               :data-testid="'scenario-list-item-' + i"
               :title="`切到“${s.name}”——地图跳到 ${s.era?.startYear || '?'} 年并同步时间轴`"
               @click="$emit('select', s)"
               @keydown.enter.prevent="$emit('select', s)"
               @keydown.space.prevent="$emit('select', s)">
            <div class="slp-row1">
              <span class="slp-era">{{ s.era?.roman || '·' }}</span>
              <span class="slp-name">{{ s.name }}</span>
            </div>
            <div class="slp-row2">
              <span class="slp-years">{{ s.era?.startYear || '?' }} – {{ s.era?.endYear || '?' }}</span>
              <span class="slp-meta">{{ scenarioMeta(s) }}</span>
            </div>
          </div>
        </div>
      </template>
      <div class="slp-foot">
        <Button
          variant="secondary"
          size="sm"
          class="slp-next-era"
          data-testid="slp-next-era"
          :disabled="readOnly || !selectedId"
          :title="readOnly ? '只读：未打开项目，先打开或新建项目' : '把所选剧本的省份归属、势力、标注、标记、外交与好感事件整份复制成下一个时间节点（一条撤销可撤回）；年代终点留给你补'"
          @click="$emit('nextEra', selectedId)"
        >
          <Icon name="copy" :size="14" /> 以所选剧本新建下一时代
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="slp-manage"
          data-testid="slp-manage"
          :disabled="readOnly"
          :title="readOnly ? '只读：未打开项目，先打开或新建项目' : '新建 / 编辑 / 删除剧本，以及管理当前剧本的地名与标记'"
          @click="$emit('manage')"
        >
          <Icon name="file-text" :size="14" /> 新建 / 管理剧本…
        </Button>
      </div>
    </template>
  </div>
</template>

<script setup>
import Icon from '../../components/Icon.vue';
import { Button } from '../../components/ui/button';
import ScenarioGroupOverview from '../../components/ScenarioGroupOverview.vue';

defineProps({
  /** 剧本集选项 + 每组条数 */
  groups: { type: Array, default: () => [] },
  groupCount: { type: Function, default: () => 0 },
  activeGroupId: { type: String, default: '' },
  /** “看全部”总览用的全量（所有剧本集）与当前组过滤后的列表 */
  scenarios: { type: Array, default: () => [] },
  shown: { type: Array, default: () => [] },
  scenarioGroups: { type: Array, default: () => [] },
  selectedId: { type: String, default: '' },
  /** 每条剧本的第二行小字（父组件的 scenarioMeta） */
  scenarioMeta: { type: Function, default: () => '' },
  /** 只读（未打开项目）：管理入口直接灰，不要“点了才提示” */
  readOnly: { type: Boolean, default: false },
});

const open = defineModel('open', { type: Boolean, default: true });
const overview = defineModel('overview', { type: Boolean, default: false });

defineEmits(['picker', 'select', 'switchGroup', 'manage', 'nextEra', 'msg']);
</script>

<style scoped>
.scenario-list-panel {
  position: absolute;
  left: 12px;
  top: 12px;
  bottom: 12px;
  width: 292px;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  color: var(--ui-card-foreground);
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-md);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
  overflow: hidden;
}

.scenario-list-panel.collapsed {
  width: 88px;
  bottom: auto;
  padding: 8px;
}

.scenario-list-panel.collapsed .slp-head {
  padding: 0;
  border-bottom: 0;
}

.scenario-list-panel.collapsed .slp-head-rule,
.scenario-list-panel.collapsed .slp-title,
.scenario-list-panel.collapsed .slp-hint,
.scenario-list-panel.collapsed .slp-picker,
.scenario-list-panel.collapsed .slp-sub-row {
  display: none;
}

.scenario-list-panel.collapsed .slp-title-row {
  justify-content: center;
}

.scenario-list-panel.collapsed .slp-toggle {
  margin-left: 0;
}

.slp-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 0 0 8px;
  border-bottom: 1px solid var(--ui-border-soft);
}

.slp-head-rule {
  flex: none;
  width: 2px;
  height: 36px;
  border-radius: 1px;
  background: var(--ui-primary);
}

.slp-heading {
  flex: 1 1 auto;
  min-width: 0;
}

.slp-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.slp-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
  white-space: nowrap;
}

.slp-title :deep(svg) {
  color: var(--ui-primary);
}

.slp-sub-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: 4px;
}

.slp-hint {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.slp-toggle {
  flex: none;
  margin-left: auto;
  color: var(--ui-muted-foreground);
}

.slp-picker {
  flex: none;
}

.slp-groupbar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 0 0 8px;
  border-bottom: 1px solid var(--ui-border-soft);
}

.slp-group-label {
  flex: none;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.slp-group-select {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px;
  padding: 0 20px 0 8px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.4;
}

.slp-group-select:focus-visible {
  border-color: var(--ui-ring);
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.slp-group-manage,
.slp-group-overview {
  flex: none;
}

.slp-group-overview.on {
  color: var(--ui-primary);
}

.slp-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow-y: auto;
}

.slp-list::-webkit-scrollbar,
.slp-empty::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.slp-list::-webkit-scrollbar-track,
.slp-empty::-webkit-scrollbar-track {
  background: transparent;
}

.slp-list::-webkit-scrollbar-thumb,
.slp-empty::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border: 3px solid var(--ui-card);
  border-radius: 999px;
}

.slp-item {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 4px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-background);
  cursor: pointer;
  user-select: none;
}

.slp-item:hover {
  border-color: var(--ui-border);
  background: var(--ui-row-hover);
}

.slp-item.active {
  border-color: var(--ui-primary);
  background: var(--ui-row-explicit);
}

.slp-item:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.slp-row1 {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.slp-era {
  flex: none;
  min-width: 16px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.slp-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 1.4;
  color: var(--ui-foreground);
}

.slp-item.active .slp-name {
  font-weight: 600;
}

.slp-row2 {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.slp-years {
  flex: none;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.slp-meta {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.slp-empty {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ui-muted-foreground);
}

.slp-empty b {
  color: var(--ui-foreground);
  font-weight: 600;
}

.slp-foot {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
}

.slp-next-era {
  width: 100%;
}

.slp-manage {
  width: 100%;
}
</style>
