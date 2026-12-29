<template>
  <!-- 聚落编辑器面板（2026-11-06 从 ScenarioMap.vue 拆出）
       为什么拆：`ScenarioMap.vue` 里这个浮层大约 36 行模板 + 90 行样式，全都只服务这一处。
       拆出来之后本文件不再需要 `.burg-editor-*` 这套样式（已随组件搬走，scoped）。

       数据口径（**刻意保持不变**）：`burg` 是父组件里的草稿对象（`editingBurg`），
       这里直接改它的字段 —— 与拆分前 `v-model="editingBurg.xxx"` 逐字同效；
       保存仍由父组件走 `saveBurgEditor`（唯一写口，一条撤销），本组件不碰 store。

       2026-12-27 按 showroom 样板房迁移（S-02 / S-12）：黄铜竖线 + 宋体 20px 标题、
       基座 Button、token 色板、字号 12/13/15/20；事件 / testid / 结构不动。 -->
  <div v-if="open && burg" class="burg-editor-panel" data-testid="burg-editor">
    <div class="burg-editor-header">
      <span class="burg-editor-rule" aria-hidden="true"></span>
      <span class="burg-editor-title">聚落编辑</span>
      <Button variant="ghost" size="icon-sm" class="burg-editor-close" title="关闭聚落编辑面板" @click="$emit('close')">×</Button>
    </div>
    <div class="burg-editor-body">
      <div class="burg-editor-row">
        <label>名称：</label>
        <input v-model="burg.name" placeholder="聚落名称" />
      </div>
      <div class="burg-editor-row">
        <label>规模：</label>
        <select v-model="burg.size">
          <option v-for="size in sizes" :key="size.id" :value="size.id">{{ size.name }}</option>
        </select>
      </div>
      <div class="burg-editor-row">
        <label>人口：</label>
        <input v-model.number="burg.population" type="number" min="0" />
      </div>
      <div class="burg-editor-row">
        <label>文化：</label>
        <input v-model="burg.culture" placeholder="文化归属" />
      </div>
      <div class="burg-editor-row checkbox-row">
        <label>首都：</label>
        <input type="checkbox" v-model="burg.capital" :true-value="1" :false-value="0" />
      </div>
      <div class="burg-editor-row">
        <label>场景节点：</label>
        <span v-if="boundNode" class="burg-node-name" :title="boundNode.name">{{ boundNode.name }}</span>
        <span v-else class="burg-node-empty">未绑定</span>
      </div>
      <div v-if="boundNode" class="burg-editor-actions burg-node-actions">
        <Button variant="outline" size="xs" data-testid="burg-node-open" @click="$emit('open-node')">查看节点</Button>
        <Button variant="ghost" size="xs" data-testid="burg-node-unbind" :disabled="readOnly" @click="$emit('unbind-node')">解绑</Button>
      </div>
      <template v-else>
        <div class="burg-editor-row">
          <label>绑定到：</label>
          <select v-model="pickedNodeId" :disabled="readOnly || !candidateNodes.length" data-testid="burg-node-select">
            <option value="">{{ candidateNodes.length ? '选择场景节点…' : '没有可绑定的聚落节点' }}</option>
            <option v-for="n in candidateNodes" :key="n.id" :value="n.id">{{ n.name }}</option>
          </select>
        </div>
        <div class="burg-editor-actions burg-node-actions">
          <Button variant="outline" size="xs" data-testid="burg-node-bind" :disabled="readOnly || !pickedNodeId" @click="bindPicked">绑定</Button>
          <Button variant="ghost" size="xs" data-testid="burg-node-create" :disabled="readOnly" @click="$emit('create-node')">新建节点</Button>
        </div>
      </template>
      <div class="burg-editor-actions">
        <Button variant="default" size="sm" class="burg-save-btn" @click="$emit('save')">保存</Button>
        <Button variant="ghost" size="sm" @click="$emit('close')">取消</Button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import { Button } from '../../components/ui/button';

const props = defineProps({
  open: { type: Boolean, default: false },
  burg: { type: Object, default: null },
  sizes: { type: Array, default: () => [] },
  boundNode: { type: Object, default: null },
  candidateNodes: { type: Array, default: () => [] },
  readOnly: { type: Boolean, default: false },
});
const emit = defineEmits(['save', 'close', 'bind-node', 'unbind-node', 'create-node', 'open-node']);

const pickedNodeId = ref('');
watch(() => props.burg && props.burg.id, () => { pickedNodeId.value = ''; });

function bindPicked() {
  if (pickedNodeId.value) emit('bind-node', pickedNodeId.value);
}
</script>

<style scoped>
.burg-editor-panel {
  position: absolute;
  top: 100px;
  right: 16px;
  width: 280px;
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

.burg-editor-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.burg-editor-rule {
  flex: none;
  width: 2px;
  height: 28px;
  border-radius: 1px;
  background: var(--ui-primary);
}

.burg-editor-title {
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

.burg-editor-close {
  flex: none;
  color: var(--ui-muted-foreground);
}

.burg-editor-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.burg-editor-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.burg-editor-row label {
  min-width: 60px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.burg-editor-row input:not([type="checkbox"]),
.burg-editor-row select {
  flex: 1;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 4px 8px;
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 13px;
}

.burg-editor-row input:focus-visible,
.burg-editor-row select:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.burg-editor-row input[type="checkbox"] {
  accent-color: var(--ui-primary);
}

.burg-editor-row.checkbox-row label {
  min-width: auto;
}

.burg-node-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--ui-foreground);
}

.burg-node-empty {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.burg-node-actions {
  margin-top: 0;
}

.burg-editor-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 8px;
}

.burg-editor-actions .burg-save-btn {
  border-color: var(--ui-primary);
}
</style>
