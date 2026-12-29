<template>
  <!-- 剧本管理对话框（2026-11-06 从 ScenarioMap.vue 拆出，拆分第二批）
       为什么拆：172 行模板 + 约 200 行样式只服务这一个对话框，而 `ScenarioMap.vue` 已经 6,900 行
       （SFC 行数闸门见 `unit/test_scenario_map_split.js` m1）。

       口径（**与拆分前逐字同效**）：
       · 状态仍在父组件（`newScenario` / `editingScenarioId` / `editingGroupId` / 两个名字输入框），
         这里用 `defineModel` 双向绑定 —— 不复制一份，避免“对话框里的草稿和真实草稿不是同一个对象”；
       · 写口仍全在父组件（`createGroup` / `startEditScenario` / `saveEditScenario` / `deleteScenario`
         / `clearAllScenarios` / `deleteAnnotation`… 各自都是 store 的一条 undo），这里只 `emit`；
       · 只读态由父组件传 `readOnly` / `readOnlyReason` 进来，本组件不自己去读 store 的闸门。

       2026-12-27 按 showroom 样板房迁移：卡片底 / 边 / 圆角 / 阴影、宋体 20px 标题 +
       黄铜竖线 + 12px 副文、基座 Button + token 色板 + 字号 20/15/13/12 + 间距 4 的倍数；
       只换外观与控件，不改 props / emit / data-testid 钩子与事件绑定。 -->
  <div v-if="open" class="modal-overlay" data-testid="scenario-manager-overlay" @click.self="$emit('close')">
    <div class="modal-dialog scenario-manager" role="dialog" aria-modal="true" aria-labelledby="scenario-manager-title">
      <div class="modal-head">
        <span class="modal-head-rule" aria-hidden="true"></span>
        <div class="modal-heading">
          <h3 id="scenario-manager-title" class="modal-title">剧本管理</h3>
          <p class="modal-sub">{{ scenarios.length }} 条剧本 · {{ groups.length }} 个剧本集 · 底图与省份不受影响</p>
        </div>
      </div>
      <p v-if="readOnly" class="ro-banner" data-testid="scenario-manager-readonly">
        {{ readOnlyReason || '只读：未打开项目' }} —— 先打开或新建项目才能管理剧本。
      </p>

      <!-- 剧本集管理（2026-10-25）：一组 = 一条独立时间线。删除组**不删剧本**，只退回默认组。 -->
      <div class="scenario-groups" data-testid="scenario-groups">
        <div class="sg-head">
          <span class="sg-title">剧本集</span>
          <span class="sg-hint">切换后左栏、时间轴、播放与切片导出只显示这一组</span>
        </div>
        <div v-for="g in groups" :key="g.id" class="sg-row" :data-testid="'scenario-group-row-' + g.id">
          <template v-if="editingGroupId === g.id">
            <input v-model="editGroupName" :disabled="readOnly" class="sg-name-input" data-testid="scenario-group-rename-input"
                   @keydown.enter="$emit('commitRenameGroup')" @keydown.esc="$emit('cancelRenameGroup')" />
            <Button variant="default" size="xs" class="sg-btn primary" data-testid="scenario-group-rename-save"
                    :disabled="!editGroupName.trim()" @click="$emit('commitRenameGroup')">保存</Button>
            <Button variant="outline" size="xs" class="sg-btn" @click="$emit('cancelRenameGroup')">取消</Button>
          </template>
          <template v-else>
            <span class="sg-name" :class="{ current: g.id === activeGroupId }">{{ g.name }}</span>
            <span class="sg-count">{{ groupCount(g.id) }} 条</span>
            <Button v-if="g.id !== defaultGroup" variant="outline" size="xs" class="sg-btn" data-testid="scenario-group-rename"
                    :disabled="readOnly" title="重命名这个剧本集"
                    @click="$emit('startRenameGroup', g)">改名</Button>
            <Button v-if="g.id !== defaultGroup" variant="outline" size="xs" class="sg-btn danger" data-testid="scenario-group-delete"
                    :disabled="readOnly"
                    :title="`删除剧本集“${g.name}”—— 组内 ${groupCount(g.id)} 条剧本会退回“默认”，一条剧本都不会删`"
                    @click="$emit('deleteGroup', g)">删除</Button>
          </template>
        </div>
        <div class="sg-new">
          <input v-model="newGroupName" :disabled="readOnly" class="sg-name-input" placeholder="新剧本集名称（如：第二时间线 / 另一张底图）"
                 data-testid="scenario-group-name" @keydown.enter="$emit('createGroup')" />
          <Button variant="default" size="xs" class="sg-btn primary" data-testid="scenario-group-create"
                  :disabled="readOnly || !newGroupName.trim()" @click="$emit('createGroup')">新建剧本集</Button>
        </div>
        <p class="sg-note">
          剧本集只决定“哪些剧本一起出现在左栏和时间轴上”；删除组只是取消分类，剧本、省份、归属一条都不动。
        </p>
      </div>

      <div class="scenario-list">
        <div v-for="s in scenarios" :key="s.id" class="scenario-item" :class="{ 'is-selected': selectedScenario && s.id === selectedScenario.id }" :data-testid="'scenario-item-' + s.id">
          <span class="item-era">{{ s.era?.roman || '·' }}</span>
          <span class="item-name">{{ s.name }}</span>
          <span class="item-years">{{ s.era?.startYear || '?' }} – {{ s.era?.endYear || '?' }}</span>
          <select class="item-group" :value="scenarioGroupIdOf(s)" :disabled="readOnly"
                  :title="`把“${s.name}”移到别的剧本集（不删任何数据）`"
                  data-testid="scenario-item-group"
                  @change="$emit('moveScenarioToGroup', s, $event.target.value)">
            <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
          <Button variant="ghost" size="xs" class="item-edit" data-testid="scenario-edit" :disabled="readOnly"
                  :title="readOnly ? (readOnlyReason || '只读：未打开项目')
                    : '编辑剧本信息（名称 / 罗马数字 / 时代标签 / 起止年 / 描述）—— 不改动已录的省份归属与易主日期'"
                  @click="$emit('startEditScenario', s)"><Icon name="edit" :size="15"/> 编辑</Button>
          <Button variant="ghost" size="xs" class="item-delete" data-testid="scenario-delete" :disabled="readOnly"
                  :title="readOnly ? (readOnlyReason || '只读：未打开项目') : '删除剧本'"
                  @click="$emit('deleteScenario', s)"><Icon name="trash" :size="15"/> 删除</Button>
        </div>
      </div>
      <!-- 批量清空（2026-10-11 接活死入口 `removeAllScenarios`）：真实场景是导入的年表塞了 12 条占位剧本，
           一条条点垃圾桶又慢又容易点错 —— 这里给一条撤销可回退的整批清空（只删剧本，不动底图/省份）。 -->
      <div class="scenario-bulk" data-testid="scenario-bulk">
        <Button
          variant="outline"
          size="sm"
          class="btn-clear-all"
          data-testid="scenario-clear-all"
          :disabled="readOnly || !scenarios.length"
          :title="readOnly ? (readOnlyReason || '只读：未打开项目')
            : ('删除全部 ' + scenarios.length + ' 条剧本（所有剧本集）。只删剧本本身（名称/年份/势力归属/易主记录/标注标记），'
              + '底图与省份边界一个都不动；一条撤销即可回退')"
          @click="$emit('clearAllScenarios')"
        >清空全部剧本（保留底图与省份）</Button>
        <span class="bulk-hint">
          共 {{ scenarios.length }} 条（所有剧本集）· 底图与省份不受影响 · Ctrl+Z 可撤销
        </span>
      </div>
      <div class="scenario-annos" data-testid="scenario-annotations">
        <h4>“{{ selectedScenario?.name || '（未选剧本）' }}”的标注与标记</h4>
        <div v-if="!annoRows.length" class="anno-empty">
          还没有地名或标记 —— 用工具栏“更多”里的“地名 (T)”“标记 (K)”在地图上放置
        </div>
        <div v-for="row in annoRows" :key="row.key" class="anno-row" :data-testid="'anno-' + row.kind">
          <span class="anno-kind">{{ row.kind === 'label' ? '地名' : '标记' }}</span>
          <input
            v-if="row.kind === 'label'"
            class="anno-text anno-input"
            :value="row.text"
            :disabled="readOnly"
            :title="readOnly ? (readOnlyReason || '只读：未打开项目') : '改地名文字（可 Ctrl+Z 撤回）'"
            :data-testid="'anno-label-' + row.key"
            @change="$emit('renameAnnotation', row, $event)"
          />
          <span v-else class="anno-text">{{ row.text }}</span>
          <Button variant="ghost" size="xs" class="anno-del" data-testid="anno-del" :disabled="readOnly"
                  :title="readOnly ? (readOnlyReason || '只读：未打开项目')
                    : ('删除' + (row.kind === 'label' ? '地名' : '标记') + '“' + row.text + '”（可撤销）')"
                  @click="$emit('deleteAnnotation', row)"><Icon name="trash" :size="12"/> 删除</Button>
        </div>
      </div>
      <!-- B1：剧本 ↔ 笔记（候选来自同一个资料段；写口在父面板，一条撤销） -->
      <VaultLoreSection testid="scenario-vault" :query="selectedScenario?.name || ''"
                        :binding="{ path: selectedScenario?.notePath || '', label: '这个剧本' }"
                        :bind-fn="bindNote" :unbind-fn="unbindNote" />
      <div class="new-scenario-form">
        <h4>{{ editingScenarioId ? '编辑剧本' : '新建剧本' }}</h4>
        <!-- 2026-10-22：把“新剧本会绑哪张底图”摆在表单第一行。
             以前不显示，用户以为“新建剧本 = 新地图”，结果还是一张旧底图（真实困惑）。 -->
        <div class="form-row bound-row" data-testid="new-scenario-basemap">
          <label>底图：</label>
          <span class="bound-basemap" :title="baseMapKey ? `新剧本将绑定底图“${baseMapKey}”` : '还没有底图'">
            {{ baseMapKey || '（还没有底图）' }}
          </span>
          <!-- 对话框里也给出口：不管有没有底图，都能“新建一张空底图再建剧本”——
               用户的困惑就发生在这张表单前（“新建剧本怎么还是旧底图”）。 -->
          <Button
            type="button"
            variant="outline"
            size="xs"
            class="bound-add"
            data-testid="new-scenario-basemap-add"
            :disabled="readOnly"
            :title="readOnly ? `新建底图已停用：${readOnlyReason || '只读：未打开项目'}` : '新建一张空白底图，并让本剧本绑定它'"
            @click="$emit('addEmptyBaseMap')"
          >＋ 新建空底图</Button>
        </div>
        <div class="form-row">
          <label>剧本集：</label>
          <select v-model="newScenario.group" data-testid="new-scenario-group" class="short-input" :disabled="readOnly"
                  title="新剧本落在哪条时间线；切到该组后才出现在左栏与时间轴">
            <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
        </div>
        <div class="form-row">
          <label>名称：</label>
          <input v-model="newScenario.name" :disabled="readOnly" placeholder="如：第一时代·黑暗时代" />
        </div>
        <div class="form-row">
          <label>罗马数字：</label>
          <input v-model="newScenario.roman" :disabled="readOnly" placeholder="如：Ⅰ" class="short-input" />
        </div>
        <div class="form-row">
          <label>时代标签：</label>
          <input v-model="newScenario.label" :disabled="readOnly" placeholder="如：黑暗时代" />
        </div>
        <div class="form-row">
          <label>起始年：</label>
          <input v-model="newScenario.startYear" :disabled="readOnly" placeholder="如：历年 2006" />
        </div>
        <div class="form-row">
          <label>结束年：</label>
          <input v-model="newScenario.endYear" :disabled="readOnly" placeholder="如：历年 2008" />
        </div>
        <div class="form-row">
          <label>描述：</label>
          <textarea v-model="newScenario.description" :disabled="readOnly" placeholder="可选说明" rows="2"></textarea>
        </div>
        <div class="form-row">
          <label title="剧本卡片墙（选剧本界面）上显示的一句钩子文案，1-2 句为宜；留空则卡片不显示这行">钩子文案：</label>
          <textarea v-model="newScenario.hook" :disabled="readOnly" placeholder="可选 —— 选剧本卡片上的一句话钩子，如：五雄歃血为盟又彼此提防" rows="2"></textarea>
        </div>
        <div class="form-row checkbox">
          <label for="scenario-inherit" title="把本组上一剧本的省份归属 / 势力 / 标注 / 标记 / 外交与好感事件整份复制过来（易主日期不继承，按新剧本重新推算）">继承上一时代：</label>
          <input id="scenario-inherit" type="checkbox" v-model="newScenario.inherit" :disabled="readOnly" />
        </div>
        <div class="form-actions">
          <Button v-if="editingScenarioId" variant="default" size="sm" data-testid="scenario-save-edit"
                  @click="$emit('saveEditScenario')" :disabled="readOnly || !newScenario.name">保存</Button>
          <Button v-else variant="default" size="sm" data-testid="scenario-create" @click="$emit('createNewScenario')"
                  :disabled="!newScenario.name || !baseMapKey || !baseMaps?.[baseMapKey] || readOnly"
                  :title="(!baseMapKey || !baseMaps?.[baseMapKey]) ? '还没有底图：先在下面点“＋ 新建空底图”，或用“＋”导入 .map' : ''">创建</Button>
          <Button v-if="editingScenarioId" variant="outline" size="sm" data-testid="scenario-cancel-edit" @click="$emit('cancelEditScenario')">取消编辑</Button>
          <Button v-else variant="outline" size="sm" @click="$emit('close')">关闭</Button>
        </div>
        <div v-if="editingScenarioId" class="edit-hint">
          正在编辑既有剧本 —— 保存只改上面这些字段，省份归属 / 易主日期 / 标注 / 标记全部保留
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import Icon from '../../components/Icon.vue';
import VaultLoreSection from '../../components/VaultLoreSection.vue';
import { Button } from '../../components/ui/button';

defineProps({
  open: { type: Boolean, default: false },
  /** 已按当前底图过滤、排好序的剧本（父组件的 allSortedScenarios） */
  scenarios: { type: Array, default: () => [] },
  /** 剧本集选项（父组件的 groupOptions） */
  groups: { type: Array, default: () => [] },
  /** 某一组有几条（父组件的 groupCount） */
  groupCount: { type: Function, default: () => 0 },
  /** 剧本属于哪一组（utils/scenarioGroups.scenarioGroupIdOf） */
  scenarioGroupIdOf: { type: Function, default: () => '' },
  activeGroupId: { type: String, default: '' },
  defaultGroup: { type: String, default: 'default' },
  selectedScenario: { type: Object, default: null },
  annoRows: { type: Array, default: () => [] },
  baseMapKey: { type: String, default: '' },
  baseMaps: { type: Object, default: () => ({}) },
  readOnly: { type: Boolean, default: false },
  readOnlyReason: { type: String, default: '' },
  bindNote: { type: Function, default: null },
  unbindNote: { type: Function, default: null },
});

// 与父组件**同一个对象**（defineModel 不复制）：拆分前就是直接读写父组件的 ref
const newScenario = defineModel('newScenario', { type: Object, default: () => ({}) });
// 父组件里这个 ref 初值是 null（不是空串）—— 别给 String 约束，否则开发态会刷类型警告
const editingScenarioId = defineModel('editingScenarioId', { default: null });
const editingGroupId = defineModel('editingGroupId', { type: String, default: '' });
const editGroupName = defineModel('editGroupName', { type: String, default: '' });
const newGroupName = defineModel('newGroupName', { type: String, default: '' });

defineEmits([
  'close', 'createGroup', 'startRenameGroup', 'commitRenameGroup', 'cancelRenameGroup',
  'deleteGroup', 'moveScenarioToGroup', 'startEditScenario', 'deleteScenario',
  'clearAllScenarios', 'deleteAnnotation', 'renameAnnotation', 'saveEditScenario', 'createNewScenario',
  'cancelEditScenario', 'addEmptyBaseMap',
]);
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--ui-overlay);
}

.modal-dialog {
  width: 100%;
  max-width: 500px;
  max-height: 80vh;
  overflow-y: auto;
  padding: 20px;
  color: var(--ui-card-foreground);
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-lg);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
}

.modal-dialog::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.modal-dialog::-webkit-scrollbar-track {
  background: transparent;
}

.modal-dialog::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border: 3px solid var(--ui-card);
  border-radius: 999px;
}

.modal-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.modal-head-rule {
  flex: none;
  width: 2px;
  height: 36px;
  border-radius: 1px;
  background: var(--ui-primary);
}

.modal-heading {
  min-width: 0;
}

.modal-title {
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
}

.modal-sub {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
}

.ro-banner {
  margin: 0 0 12px;
  padding: 8px 12px;
  border: 1px solid var(--ui-warning);
  border-radius: var(--radius-md);
  background: var(--ui-row-explicit);
  color: var(--ui-warning);
  font-size: 12px;
  line-height: 1.5;
}

.scenario-groups {
  margin: 0 0 16px;
  padding: 12px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-lg);
  background: var(--ui-muted);
}

.sg-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.sg-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-foreground);
}

.sg-hint {
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.sg-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 4px;
  border-bottom: 1px solid var(--ui-border-soft);
}

.sg-row:last-of-type {
  border-bottom: 0;
}

.sg-row:hover {
  background: var(--ui-row-hover);
  border-radius: var(--radius-sm);
}

.sg-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--ui-foreground);
}

.sg-name.current {
  color: var(--ui-primary);
  font-weight: 600;
}

.sg-count {
  flex: none;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
}

.sg-name-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 13px;
}

.sg-name-input:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.sg-name-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.sg-btn {
  flex: none;
}

.sg-btn.danger {
  color: var(--ui-destructive);
}

.sg-btn.danger:hover:not(:disabled) {
  color: var(--ui-destructive);
}

.sg-new {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.sg-note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-muted-foreground);
}

.scenario-list {
  margin-bottom: 16px;
}

.scenario-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-sm);
}

.scenario-item:hover {
  background: var(--ui-row-hover);
}

.scenario-item.is-selected {
  background: var(--ui-row-explicit);
}

.item-era {
  flex: none;
  min-width: 20px;
  font-weight: 600;
  color: var(--ui-primary);
}

.item-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.item-years {
  flex: none;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.item-group {
  flex: none;
  max-width: 92px;
  height: 28px;
  padding: 0 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 12px;
}

.item-group:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.item-group:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.item-edit,
.item-delete {
  flex: none;
  color: var(--ui-muted-foreground);
}

.item-edit:hover:not(:disabled) {
  color: var(--ui-foreground);
}

.item-delete:hover:not(:disabled) {
  color: var(--ui-destructive);
}

.scenario-bulk {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0 0 16px;
}

.btn-clear-all {
  color: var(--ui-destructive);
  border-color: var(--ui-destructive);
}

.btn-clear-all:hover:not(:disabled) {
  color: var(--ui-destructive);
  background: var(--ui-row-hover);
}

.bulk-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}

.scenario-annos {
  border-top: 1px solid var(--ui-border-soft);
  padding-top: 12px;
  margin-bottom: 16px;
}

.scenario-annos h4 {
  margin: 0 0 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-foreground);
}

.anno-empty {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  line-height: 1.6;
}

.anno-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 12px;
}

.anno-kind {
  flex: 0 0 auto;
  padding: 0 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-info);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-muted);
}

.anno-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.anno-input {
  height: 28px;
  padding: 0 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-foreground);
  font: inherit;
}

.anno-input:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.anno-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.anno-del {
  flex: none;
  color: var(--ui-muted-foreground);
}

.anno-del:hover:not(:disabled) {
  color: var(--ui-destructive);
}

.edit-hint {
  margin-top: 8px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  line-height: 1.5;
}

.new-scenario-form {
  border-top: 1px solid var(--ui-border-soft);
  padding-top: 16px;
}

.new-scenario-form h4 {
  margin: 0 0 12px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-foreground);
}

.bound-row .bound-basemap {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bound-row .bound-add {
  flex: none;
}

.form-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.form-row label {
  flex: none;
  min-width: 80px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.form-row input:not([type="checkbox"]),
.form-row textarea {
  flex: 1;
  min-width: 0;
  min-height: 28px;
  padding: 4px 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
}

.form-row input:not([type="checkbox"]):focus-visible,
.form-row textarea:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.form-row input:not([type="checkbox"]):disabled,
.form-row textarea:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.form-row textarea {
  resize: vertical;
}

.form-row input.short-input {
  max-width: 60px;
}

.form-row.checkbox label {
  min-width: auto;
}

.form-row input[type="checkbox"] {
  flex: none;
  width: 16px;
  height: 16px;
  accent-color: var(--ui-primary);
  cursor: pointer;
}

.form-row input[type="checkbox"]:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 2px;
}

.form-row input[type="checkbox"]:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.form-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 12px;
}
</style>
