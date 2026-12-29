<template>
  <div v-if="visible" class="note-search-overlay" data-testid="note-search-panel" @click.self="close">
    <div class="note-search">
      <header class="ns-head">
        <h2>全库资料搜索</h2>
        <Button variant="ghost" size="icon-sm" class="ns-close" @click="close" title="关闭">×</Button>
      </header>
      <div class="ns-bar">
        <input
          ref="inputEl"
          v-model="query"
          class="ns-input"
          placeholder="搜标题 / 标签 / 正文（人物、组织、事件都能搜）"
          @keydown.enter.prevent="doSearch"
        />
        <Button variant="default" size="sm" class="ns-btn" :disabled="busy || !query.trim()" @click="doSearch">{{ busy ? '搜索中…' : '搜索' }}</Button>
      </div>
      <div v-if="error" class="ns-error">{{ error }}</div>
      <div class="ns-results">
        <p v-if="!busy && searched && !results.length" class="ns-empty">没有命中。试试更短的关键词。</p>
        <Button
          v-for="r in results"
          :key="r.path + r.matchedIn"
          variant="ghost"
          class="ns-row"
          :data-testid="'ns-row'"
          @click="pick(r)"
        >
          <span class="ns-kind">{{ r.matchedIn === 'content' ? '正文' : (r.layerHint || r.kind || '资料') }}</span>
          <span class="ns-title">{{ r.title }}</span>
          <span class="ns-path">{{ r.path }}</span>
          <span v-if="r.snippet" class="ns-snippet">{{ r.snippet }}</span>
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup>
// NoteSearchPanel.vue — 全库资料搜索（D2）
// 与地图搜索的分工：这里搜**所有 .md**（标题/标签/正文），结果直接进阅读器；
// 不改变地图选中、不碰画布。
import { ref, nextTick, onMounted, onUnmounted } from 'vue';
import { Button } from './ui/button';
import { useVaultIndexStore } from '../store/vaultIndex';
import { OPEN_NOTE_SEARCH_EVENT, openNote } from '../utils/noteReader';

const store = useVaultIndexStore();
const visible = ref(false);
const query = ref('');
const busy = ref(false);
const searched = ref(false);
const results = ref([]);
const error = ref('');
const inputEl = ref(null);

async function doSearch() {
  const q = query.value.trim();
  if (!q) return;
  busy.value = true;
  error.value = '';
  const rows = await store.searchDeep(q, 40);
  busy.value = false;
  searched.value = true;
  results.value = rows || [];
  if (store.error) error.value = store.error;
}

function pick(row) {
  if (!row || !row.path) return;
  openNote(row.path);
  close();
}

async function open(initialQuery = '') {
  visible.value = true;
  if (initialQuery) query.value = String(initialQuery);
  await nextTick();
  if (inputEl.value && inputEl.value.focus) inputEl.value.focus();
  // 带词打开 = 直接把结果搜出来（读料桥：设定卡读不到笔记时"全库搜这个名字"一步到位）
  if (initialQuery && query.value.trim()) await doSearch();
}

function close() {
  visible.value = false;
  query.value = '';
  results.value = [];
  searched.value = false;
  error.value = '';
}

function onOpenEvent(e) { open((e && e.detail && e.detail.query) || ''); }

onMounted(() => window.addEventListener(OPEN_NOTE_SEARCH_EVENT, onOpenEvent));
onUnmounted(() => window.removeEventListener(OPEN_NOTE_SEARCH_EVENT, onOpenEvent));

defineExpose({ open, close });
</script>

<style scoped>
.note-search-overlay {
  position: fixed;
  inset: 0;
  background: var(--ui-overlay);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 10vh;
  z-index: 1250;
  backdrop-filter: blur(3px);
}
.note-search {
  width: min(760px, 92vw);
  max-height: 72vh;
  display: flex;
  flex-direction: column;
  background: var(--ui-card);
  color: var(--ui-card-foreground);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
}
.ns-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px 8px; }
.ns-head h2 { margin: 0; font-size: 20px; font-family: var(--ui-font-serif); color: var(--ui-foreground); }
.ns-close { flex-shrink: 0; }
.ns-bar { display: flex; gap: 8px; padding: 0 16px 12px; }
.ns-input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  font-size: 13px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
}
.ns-input:focus { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.ns-btn {
  flex-shrink: 0;
}
.ns-error { padding: 0 16px 8px; color: var(--ui-destructive); font-size: 12px; }
.ns-results { overflow: auto; padding: 0 12px 12px; }
.ns-empty { padding: 16px 8px; color: var(--ui-muted-foreground); font-size: 13px; }
.ns-row {
  display: grid;
  grid-template-columns: 48px 1fr auto;
  align-items: center;
  justify-content: initial;
  gap: 4px 12px;
  height: auto;
  width: 100%;
  padding: 8px;
  text-align: left;
  background: none;
  border: none;
  border-bottom: 1px solid var(--ui-border-soft);
  border-radius: 0;
  white-space: normal;
  cursor: pointer;
}
.ns-row:hover { background: var(--ui-row-hover); }
.ns-kind { font-size: 12px; color: var(--ui-muted-foreground); }
.ns-title { font-size: 13px; color: var(--ui-foreground); }
.ns-path {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ns-snippet { grid-column: 1 / -1; font-size: 12px; color: var(--ui-muted-foreground); }
</style>
