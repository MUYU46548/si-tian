<template>
  <div class="search-bar-container">
    <div class="search-input-wrapper">
      <span class="search-icon"><Icon name="search" :size="13"/></span>
      <input
        ref="input"
        v-model="query"
        type="text"
        placeholder="搜索节点... (Ctrl+F)"
        @input="onInput"
        @keydown.enter="onEnter"
        @keydown.esc="onEsc"
        @focus="showResults = true"
      />
      <span v-if="query" class="match-count" :class="{ 'no-results': showNoResults }">
        {{ store.searchResults.length > 0 ? `${store.searchMatchIndex + 1}/${store.searchResults.length}` : (showNoResults ? '无结果' : '0') }}
        <span v-if="filterCount > 0" class="filter-badge">{{ filterCount }}</span>
      </span>
      <Button v-if="query" variant="ghost" size="xs" class="clear-btn" title="清空搜索" @click="clear">×</Button>
      <Button
        variant="ghost"
        size="xs"
        class="filter-btn"
        :class="{ active: store.searchLayerFilter.length > 0 }"
        title="类型过滤"
        @click="store.isFilterOpen = !store.isFilterOpen"
      ><Icon name="filter" :size="13"/><span class="btn-txt">筛选</span></Button>
    </div>

    <!-- 浮动搜索结果面板 -->
    <div v-if="showResults && query && store.searchResults.length > 0" class="search-results-panel" @click.stop>
      <div class="results-header">
        <span>搜索结果</span>
        <span class="results-count">{{ store.searchResults.length }} 个结果</span>
      </div>
      <div class="results-list">
        <!-- 按层级分组显示 -->
        <div v-for="group in groupedResults" :key="group.layer" class="result-group">
          <div class="result-group-header">
            <span class="result-group-label">{{ group.label }}</span>
            <span class="result-group-count">{{ group.items.length }}</span>
          </div>
          <div 
            v-for="item in group.items" 
            :key="item.nodeId"
            class="result-item"
            :class="{ current: item.index === store.searchMatchIndex }"
            @click="selectResult(item.nodeId, item.index)"
            @mouseenter="store.searchMatchIndex = item.index"
          >
            <div class="result-name">{{ getNodeName(item.nodeId) }}</div>
            <div class="result-meta">
              <span v-if="store.isWikilinkMatch(item.nodeId)" class="result-mention-badge" title="该词条正文提及了搜索词（反向链接）">提及</span>
              <span v-if="getNodeFaction(item.nodeId)" class="result-faction" :style="{ color: getNodeFactionColor(item.nodeId) }">
                {{ getNodeFaction(item.nodeId) }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 无结果提示（P1-3）：有查询但无命中时给出建议 -->
    <div v-if="showResults && query && store.searchResults.length === 0" class="no-results-panel" @click.stop>
      <div class="no-results-title">未找到“{{ query }}”</div>
      <div class="no-results-hint">
        试试：
        <span v-if="filterCount > 0">清除类型过滤 · </span>
        检查名称拼写 · 使用更短的关键词 · 用 tag:前缀 搜标签
      </div>
      <Button v-if="filterCount > 0" variant="outline" size="xs" class="no-results-clear" @click="clearFilters">清除过滤 ({{ filterCount }})</Button>
    </div>

    <!-- 类型过滤面板 -->
    <div v-if="store.isFilterOpen" class="filter-panel" @click.stop>
      <div class="filter-header">类型过滤</div>
      <div class="filter-options">
        <div class="filter-subtitle">层级</div>
        <label 
          v-for="layer in store.availableLayers" 
          :key="layer" 
          class="filter-option"
          :class="{ active: store.searchLayerFilter.includes(layer) }"
        >
          <input 
            type="checkbox" 
            :checked="store.searchLayerFilter.includes(layer)"
            @change="store.toggleLayerFilter(layer)"
          />
          <span>{{ store.layerLabels[layer] || layer }}</span>
        </label>
      </div>
      <div v-if="store.availablePlaceTypes.length > 0" class="filter-options">
        <div class="filter-subtitle">地点类型</div>
        <label 
          v-for="type in store.availablePlaceTypes" 
          :key="type" 
          class="filter-option"
          :class="{ active: store.searchPlaceTypeFilter.includes(type) }"
        >
          <input 
            type="checkbox" 
            :checked="store.searchPlaceTypeFilter.includes(type)"
            @change="store.togglePlaceTypeFilter(type)"
          />
          <span>{{ type }}</span>
        </label>
      </div>
      <div class="filter-footer">
        <label class="filter-option include-scenarios">
          <input 
            type="checkbox" 
            :checked="store.includeScenarios"
            @change="store.toggleIncludeScenarios()"
          />
          <span>含剧本地点</span>
        </label>
        <Button variant="ghost" size="xs" class="filter-clear" @click="store.searchLayerFilter = []; store.searchPlaceTypeFilter = []; store.includeScenarios = false; if (store.searchQuery.trim()) store.performSearch(store.searchQuery)">清除</Button>
      </div>
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { useNodeNavigation } from '../composables/useNodeNavigation';

const store = useGeodataStore();
// 跳转逻辑与树导航共用（批次A4 抽取为共享 composable）
const { navigateToNode: autoNavigateToNode } = useNodeNavigation();
const query = ref('');
const input = ref(null);
const showResults = ref(false);

const hasResults = computed(() => query.value.trim().length > 0 && store.searchResults.length === 0);
const showNoResults = computed(() => hasResults.value && query.value.trim().length > 0);
const filterCount = computed(() => store.searchLayerFilter.length + store.searchPlaceTypeFilter.length);

// 按层级分组搜索结果
const groupedResults = computed(() => {
  const groups = new Map();
  const layerOrder = ['world', 'star_domain', 'galaxy', 'planet', 'city', 'town', 'location'];
  
  store.searchResults.forEach((nodeId, index) => {
    const node = store.nodes.find(n => n.id === nodeId);
    if (!node) return;
    
    const layer = node.layer || 'unknown';
    if (!groups.has(layer)) {
      groups.set(layer, {
        layer,
        label: store.layerLabels[layer] || layer,
        order: layerOrder.indexOf(layer) !== -1 ? layerOrder.indexOf(layer) : 99,
        items: [],
      });
    }
    groups.get(layer).items.push({ nodeId, index });
  });
  
  return Array.from(groups.values())
    .sort((a, b) => a.order - b.order);
});

function getNodeName(nodeId) {
  const node = store.nodes.find(n => n.id === nodeId);
  return node?.name || nodeId;
}

function getNodeFaction(nodeId) {
  const node = store.nodes.find(n => n.id === nodeId);
  return node?.faction || '';
}

function getNodeFactionColor(nodeId) {
  const node = store.nodes.find(n => n.id === nodeId);
  if (!node?.faction) return '';
  return store.getFactionColor(node.faction);
}

function selectResult(nodeId, index) {
  store.searchMatchIndex = index;
  const node = store.currentMatchNode;
  if (node && node.coordinate.x !== null) {
    autoNavigateToNode(node);
    // 等 v-if 视图切换完成后再派发焦点事件，确保目标组件已挂载监听
    nextTick(() => window.dispatchEvent(new CustomEvent('sitian:focus-node', { detail: node })));
    // 导航成功后清空搜索状态：避免输入框残留 query + searchResults 已被 clearSearch 清空
    // → 无结果面板误报“未找到 xx”（原 showResults = false 是对 const ref 非法赋值，运行时抛 TypeError 中断）
    query.value = '';
    store.clearSearch();
  }
  showResults.value = false;
}

function onInput() {
  store.performSearch(query.value);
  // 有查询就显示面板（有结果显示列表，无结果显示建议），空查询不显示
  showResults.value = query.value.trim().length > 0;
}

function clearFilters() {
  store.searchLayerFilter = [];
  store.searchPlaceTypeFilter = [];
  if (store.searchQuery.trim()) store.performSearch(store.searchQuery);
}

function onEnter() {
  if (store.searchResults.length > 0) {
    store.cycleSearchMatch();
    const node = store.currentMatchNode;
    if (node && node.coordinate.x !== null) {
      autoNavigateToNode(node);
      nextTick(() => window.dispatchEvent(new CustomEvent('sitian:focus-node', { detail: node })));
      // 与 selectResult 一致：导航后清空搜索状态，防止无结果面板误报
      query.value = '';
      store.clearSearch();
    }
    showResults.value = false;
  }
}

function onEsc() {
  showResults.value = false;
  clear();
  input.value?.blur();
}

function clear() {
  query.value = '';
  store.clearSearch();
}

function focus() {
  input.value?.select();
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
  document.addEventListener('click', closeFilterPanel);
  window.addEventListener('sitian:search-tag', handleSearchTag);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
  document.removeEventListener('click', closeFilterPanel);
  window.removeEventListener('sitian:search-tag', handleSearchTag);
});

function handleSearchTag(e) {
  const tag = e.detail;
  if (tag) {
    query.value = `tag:${tag}`;
    store.performSearch(query.value);
    focus();
  }
}

function closeFilterPanel(e) {
  const searchBar = input.value?.closest('.search-bar-container');
  if (searchBar && !searchBar.contains(e.target)) {
    store.isFilterOpen = false;
    showResults.value = false;
  }
}

function handleGlobalKeydown(e) {
  if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
    e.preventDefault();
    focus();
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'F') {
    e.preventDefault();
    focus();
    store.isFilterOpen = true;
    return;
  }
  if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
    e.preventDefault();
    focus();
  }
}

defineExpose({ focus });
</script>

<style scoped>
.search-bar-container {
  display: flex;
  align-items: center;
  position: relative;
}

/* 顶部栏搜索：外层 32px 高，输入区 28px 高；可点控件不小于 28×28 */
.search-input-wrapper {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 240px;
  height: 32px;
  padding: 0 4px 0 8px;
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-md);
}

.search-input-wrapper:focus-within {
  border-color: var(--ui-ring);
}

.search-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.search-input-wrapper input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0;
  background: transparent;
  border: none;
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 13px;
}

.search-input-wrapper input::placeholder {
  color: var(--ui-muted-foreground);
}

/* 原生输入框的焦点必须看得见：用焦点环替代 outline:none 的静默抹除 */
.search-input-wrapper input:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: -2px;
  border-radius: var(--radius-sm);
}

.match-count {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
  min-width: 40px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.match-count.no-results {
  color: var(--ui-destructive);
  background: color-mix(in srgb, var(--ui-destructive) 12%, transparent);
  padding: 2px 8px;
  border-radius: var(--radius-sm);
}

.filter-badge {
  display: inline-block;
  margin-left: 4px;
  padding: 0 4px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ui-primary) 16%, transparent);
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: 600;
}

/* 清空 / 筛选都走基座 Button；xs = 28px 高，满足可点区 */
.clear-btn {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  font-size: 15px;
  line-height: 1;
}

.clear-btn:hover {
  color: var(--ui-foreground);
}

.filter-btn {
  flex: none;
  height: 28px;
  padding: 0 8px;
  gap: 4px;
  color: var(--ui-muted-foreground);
}

.filter-btn .btn-txt {
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
}

.filter-btn:hover {
  color: var(--ui-foreground);
}

.filter-btn.active {
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 14%, transparent);
}

.search-results-panel {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  margin-top: 8px;
  max-height: 360px;
  overflow-y: auto;
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  z-index: 200;
}

/* 无结果建议面板（P1-3）：缺数据也要给出下一步建议 */
.no-results-panel {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  margin-top: 8px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  z-index: 200;
}

.no-results-title {
  font-size: 13px;
  color: var(--ui-foreground);
  font-weight: 600;
}

.no-results-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}

.no-results-clear {
  align-self: flex-start;
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 12%, transparent);
  border-color: color-mix(in srgb, var(--ui-primary) 45%, transparent);
}

.no-results-clear:hover {
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 22%, transparent);
}

.results-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border-soft);
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.results-count {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.results-list {
  padding: 4px 0;
}

.result-group {
  margin-bottom: 4px;
}

.result-group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  background: var(--ui-muted);
}

.result-group-label {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.result-group-count {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  background: var(--ui-accent);
  padding: 0 8px;
  border-radius: 999px;
}

.result-item {
  padding: 8px 12px 8px 20px;
  cursor: pointer;
  transition: background 0.15s;
}

.result-item:hover {
  background: var(--ui-row-hover);
}

.result-item.current {
  background: color-mix(in srgb, var(--ui-primary) 14%, transparent);
}

.result-name {
  font-size: 13px;
  color: var(--ui-foreground);
  font-weight: 500;
}

.result-meta {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.result-faction {
  font-size: 12px;
  font-weight: 500;
}

/* “提及”徽标：该结果靠正文 wikilink 命中（反向链接），非名称直配 */
.result-mention-badge {
  font-size: 12px;
  line-height: 1.4;
  padding: 0 4px;
  border-radius: 999px;
  color: var(--ui-secondary-foreground);
  background: var(--ui-accent);
  border: 1px solid var(--ui-border);
}

.filter-panel {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: 8px;
  min-width: 176px;
  padding: 12px;
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  z-index: 200;
}

.filter-header {
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.filter-options {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 240px;
  overflow-y: auto;
}

.filter-subtitle {
  margin: 8px 0 4px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--ui-border-soft);
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.filter-option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 4px 8px;
  box-sizing: border-box;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  color: var(--ui-foreground);
}

.filter-option:hover {
  background: var(--ui-accent);
}

.filter-option.active {
  background: color-mix(in srgb, var(--ui-primary) 14%, transparent);
  color: var(--ui-primary);
}

.filter-option input[type="checkbox"] {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--ui-primary);
}

.filter-option input[type="checkbox"]:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 2px;
}

.filter-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border);
}

.filter-clear {
  flex: none;
  color: var(--ui-muted-foreground);
}

.filter-clear:hover {
  color: var(--ui-foreground);
}

.include-scenarios {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  padding: 4px 0;
  box-sizing: border-box;
  margin: 0;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  cursor: pointer;
}

.include-scenarios input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--ui-primary);
}

.include-scenarios input:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 2px;
}
</style>
