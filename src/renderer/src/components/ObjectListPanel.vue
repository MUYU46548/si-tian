<template>
  <PanelShell class="object-panel" title="对象列表" :open="open" @close="$emit('close')">
    <div class="panel-body">
      <div class="tab-bar">
        <Button
          v-for="t in tabs"
          :key="t.key"
          variant="ghost"
          size="xs"
          class="tab-btn"
          :class="{ active: tab === t.key }"
          @click="tab = t.key"
        >
          {{ t.label }}
          <span v-if="counts[t.key] > 0" class="tab-count">{{ counts[t.key] }}</span>
        </Button>
      </div>

      <!-- 地形 -->
      <div v-if="tab === 'terrain'" class="list">
        <div v-if="terrainItems.length === 0" class="empty-hint">暂无地形<br /><span class="sub"><Icon name="pencil" :size="12"/> 绘制 → 选择地形类型 → 按住拖动绘制省份</span></div>
        <div
          v-for="poly in terrainItems"
          :key="poly.id"
          class="row"
          :class="{ active: activeObjectId === poly.id }"
        >
          <span class="row-color" :style="{ background: terrainColor(poly.type) }"></span>
          <span class="row-name" :title="poly.name || '未命名'" @click="$emit('focus-object', { type: 'terrain', id: poly.id })">
            {{ poly.name || '未命名' }}
          </span>
          <span class="row-tag">{{ terrainLabel(poly.type) }}</span>
          <div class="row-actions">
            <Button variant="ghost" size="xs" class="mini-btn" @click="startRename('terrain', poly)" title="重命名"><Icon name="pencil" :size="12"/> 改名</Button>
            <Button variant="ghost" size="xs" class="mini-btn danger" @click="$emit('delete-object', { type: 'terrain', id: poly.id })" title="删除"><Icon name="trash" :size="12"/> 删除</Button>
          </div>
        </div>
      </div>

      <!-- 标记 -->
      <div v-if="tab === 'markers'" class="list">
        <div v-if="markerItems.length === 0" class="empty-hint">暂无标记<br /><span class="sub"><Icon name="map-pin" :size="12"/> 标记模式 → 点击地图放置</span></div>
        <div
          v-for="m in markerItems"
          :key="m.id"
          class="row"
          :class="{ active: activeObjectId === m.id }"
        >
          <span class="row-icon"><Icon :name="markerIcon(m)" :size="13"/></span>
          <span class="row-name" :title="m.name || markerLabel(m.type)" @click="$emit('focus-object', { type: 'marker', id: m.id })">
            {{ m.name || markerLabel(m.type) }}
          </span>
          <div class="row-actions">
            <Button variant="ghost" size="xs" class="mini-btn" @click="startRename('marker', m)" title="重命名"><Icon name="pencil" :size="12"/> 改名</Button>
            <Button variant="ghost" size="xs" class="mini-btn danger" @click="$emit('delete-object', { type: 'marker', id: m.id })" title="删除"><Icon name="trash" :size="12"/> 删除</Button>
          </div>
        </div>
      </div>

      <!-- 路线 -->
      <div v-if="tab === 'routes'" class="list">
        <div v-if="routeItems.length === 0" class="empty-hint">暂无路线<br /><span class="sub"><Icon name="route" :size="12"/> 路线模式 → 点击放置顶点 → 双击完成</span></div>
        <div
          v-for="r in routeItems"
          :key="r.id"
          class="row"
          :class="{ active: activeObjectId === r.id }"
        >
          <span class="row-color" :style="{ background: r.color || '#E67E22' }"></span>
          <span class="row-name" :title="r.name || '未命名'" @click="$emit('focus-object', { type: 'route', id: r.id })">
            {{ r.name || '未命名' }}
            <span class="row-sub">{{ r.points?.length || 0 }} 点</span>
          </span>
          <span class="row-tag">{{ r.dashed ? '虚线' : '实线' }}</span>
          <div class="row-actions">
            <Button variant="ghost" size="xs" class="mini-btn" @click="startRename('route', r)" title="重命名"><Icon name="pencil" :size="12"/> 改名</Button>
            <Button variant="ghost" size="xs" class="mini-btn danger" @click="$emit('delete-object', { type: 'route', id: r.id })" title="删除"><Icon name="trash" :size="12"/> 删除</Button>
          </div>
        </div>
      </div>

      <!-- 文本 -->
      <div v-if="tab === 'texts'" class="list">
        <div v-if="textItems.length === 0" class="empty-hint">暂无浮动文本<br /><span class="sub"><Icon name="type" :size="12"/> 文本模式 → 点击地图放置</span></div>
        <div
          v-for="t in textItems"
          :key="t.id"
          class="row"
          :class="{ active: activeObjectId === t.id }"
        >
          <span class="row-color" :style="{ background: t.color || '#58A6FF' }"></span>
          <span class="row-name" :title="t.text" @click="$emit('focus-object', { type: 'text', id: t.id })">
            {{ t.text || '文本' }}
          </span>
          <div class="row-actions">
            <Button variant="ghost" size="xs" class="mini-btn" @click="startRename('text', t)" title="重命名"><Icon name="pencil" :size="12"/> 改名</Button>
            <Button variant="ghost" size="xs" class="mini-btn danger" @click="$emit('delete-object', { type: 'text', id: t.id })" title="删除"><Icon name="trash" :size="12"/> 删除</Button>
          </div>
        </div>
      </div>

      <!-- 内联改名输入框 -->
      <div v-if="renaming" class="rename-bar">
        <input
          ref="renameInput"
          v-model="renameValue"
          @keydown.enter="commitRename"
          @keydown.esc="renaming = null"
          @blur="commitRename"
          :placeholder="renameHint"
        />
      </div>
    </div>
  </PanelShell>
</template>

<script setup>
import Icon from './Icon.vue';
import { ref, computed, nextTick } from 'vue';
import PanelShell from './PanelShell.vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';

const store = useGeodataStore();

const props = defineProps({
  planet: { type: Object, default: null },
  open: { type: Boolean, default: false },
  activeObjectId: { type: String, default: null },
});

const emit = defineEmits(['close', 'focus-object', 'rename-object', 'delete-object']);

const TERRAIN_META = {
  ocean: { label: '海洋', color: '#2E86AB' },
  land: { label: '陆地', color: '#A3C4BC' },
  forest: { label: '森林', color: '#2D6A4F' },
  desert: { label: '沙漠', color: '#E9C46A' },
  mountain: { label: '山脉', color: '#8B7355' },
  snow: { label: '雪地', color: '#E8E8E8' },
  lake: { label: '湖泊', color: '#457B9D' },
};

const MARKER_META = {
  chest: { label: '宝箱', icon: 'package', color: '#FFD700' },
  teleport: { label: '传送点', icon: 'spiral', color: '#9B59B6' },
  boss: { label: 'Boss', icon: 'skull', color: '#E74C3C' },
  resource: { label: '资源', icon: 'gem', color: '#3498DB' },
  npc: { label: 'NPC', icon: 'user', color: '#2ECC71' },
  flag: { label: '旗帜', icon: 'flag', color: '#E67E22' },
};

const tabs = [
  { key: 'terrain', label: '地形' },
  { key: 'markers', label: '标记' },
  { key: 'routes', label: '路线' },
  { key: 'texts', label: '文本' },
];

const tab = ref('terrain');

const mapData = computed(() => (props.planet ? store.mapData[props.planet.id] : null));

const terrainItems = computed(() => mapData.value?.terrain || []);
const markerItems = computed(() => mapData.value?.markers || []);
const routeItems = computed(() => mapData.value?.routes || []);
const textItems = computed(() => mapData.value?.textLabels || []);

const counts = computed(() => ({
  terrain: terrainItems.value.length,
  markers: markerItems.value.length,
  routes: routeItems.value.length,
  texts: textItems.value.length,
}));

function terrainColor(type) {
  return TERRAIN_META[type]?.color || '#A3C4BC';
}
function terrainLabel(type) {
  return TERRAIN_META[type]?.label || type;
}
function markerIcon(m) {
  return m.icon || MARKER_META[m.type]?.icon || 'map-pin';
}
function markerLabel(type) {
  return MARKER_META[type]?.label || type;
}

// ===== 内联改名 =====
const renaming = ref(null); // { type, obj }
const renameValue = ref('');
const renameInput = ref(null);
const renameHint = ref('');

function startRename(type, obj) {
  renaming.value = { type, obj };
  renameValue.value = type === 'text' ? (obj.text || '') : (obj.name || '');
  renameHint.value = type === 'text' ? '文本内容' : '名称';
  nextTick(() => renameInput.value?.focus());
}

function commitRename() {
  if (!renaming.value) return;
  const { type, obj } = renaming.value;
  const val = renameValue.value.trim();
  if (val && val !== (type === 'text' ? obj.text : obj.name)) {
    emit('rename-object', { type, id: obj.id, name: val });
  }
  renaming.value = null;
}
</script>

<style scoped>
/* 定位与尺寸由本类提供，外观/拖拽/折叠/关闭由 PanelShell 统一处理 */
.object-panel {
  position: absolute;
  left: 8px;
  bottom: 8px;
  z-index: 31;
  min-width: 240px;
  max-width: 300px;
  max-height: 360px;
}

.panel-body {
  overflow-y: auto;
  padding: 8px;
}

.tab-bar {
  display: flex;
  gap: 4px;
  margin-bottom: 8px;
}

.tab-btn {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: 1px solid var(--ui-border);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  padding: 0 4px;
  gap: 4px;
  border-radius: var(--radius-sm);
}

.tab-btn.active {
  background: var(--ui-row-explicit);
  color: var(--ui-foreground);
  border-color: var(--ui-primary);
}

.tab-count {
  background: var(--ui-secondary);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  padding: 0 4px;
  border-radius: 999px;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  color: var(--ui-muted-foreground);
  cursor: default;
}

.row:hover {
  background: var(--ui-row-hover);
}

.row.active {
  background: var(--ui-row-explicit);
  border: 1px solid var(--ui-primary);
  padding: 3px 7px;
}

.row-color {
  width: 12px;
  height: 12px;
  border-radius: var(--radius-sm);
  flex-shrink: 0;
}

.row-icon {
  font-size: 12px;
  width: 16px;
  text-align: center;
  flex-shrink: 0;
}

.row-name {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.row-name:hover {
  color: var(--ui-foreground);
}

.row-sub {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  margin-left: 4px;
}

.row-tag {
  background: var(--ui-secondary);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  padding: 0 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

/* 行内操作：以前是 opacity:0（悬停才出现）—— 用户实测“分不清删还是复制、也找不到”。
   现在默认淡显（0.45），悬停/聚焦到行才变实。既不再要求“先悬停才知道这里有按钮”，也不会把行塞满。 */
.row-actions {
  display: flex;
  gap: 4px;
  opacity: 0.45;
  transition: opacity 0.15s;
  flex-shrink: 0;
}

.row:hover .row-actions,
.row:focus-within .row-actions {
  opacity: 1;
}

.mini-btn {
  padding: 0 4px;
  gap: 4px;
  font-size: 12px;
}

.mini-btn.danger:hover {
  color: var(--ui-destructive);
}

.empty-hint {
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  line-height: 1.6;
}

.empty-hint .sub {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.rename-bar {
  margin-top: 8px;
}

.rename-bar input {
  width: 100%;
  background: var(--ui-field);
  border: 1px solid var(--ui-primary);
  color: var(--ui-foreground);
  font-size: 13px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
}

.rename-bar input:focus {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}
</style>
