<!--
  用途：界面样板房的承载壳——一屏一份、地址即文件；顶部只显示源文件路径、深浅主题切换、上一份 / 下一份。
  何时照抄：不要照抄承载壳；它只服务样板房，业务页面从 blocks/ 里选一块照抄。
  必用：Button（../components/ui/button）、Icon（../components/Icon.vue）；token --ui-background / --ui-card / --ui-border-soft / --ui-foreground；字号仅 13 / 12（壳层不放正文内容）。
  尺寸与间距：顶栏高 48px，padding 8px 16px；源文件路径与按钮间距 12px / 8px；所有间距取 4 的倍数；可点区 ≥ 28×28。
  能放：当前源文件完整路径、主题切换、上一份 / 下一份、四块内容之一（每次只挂一份）。
  不能放：侧栏、页签、总览、搜索、长滚动导航、业务数据、生产环境入口。
  禁改：一屏只挂一份；源文件路径必须真实对应 blocks/ 下的文件；主题只切 .theme-dark / .theme-light；不 import 业务组件与 store。
  可换：主题记忆 key、按钮文案；地址↔文件映射必须与 README.md 保持一致。
  参照真模块：无（承载壳另起；只沿用 App.vue 的主题类命名 .theme-dark / .theme-light 与语义 token 口径）。
-->
<template>
  <div class="showroom-shell sr" :class="`theme-${theme}`" data-testid="showroom-shell">
    <header class="sr-topbar">
      <div class="sr-source" data-testid="showroom-source-path" :title="current.path">
        <Icon name="code" :size="14" />
        <code class="sr-path">{{ current.path }}</code>
      </div>
      <div class="sr-controls">
        <Button variant="ghost" size="sm" :disabled="!prev" data-testid="showroom-prev" title="上一份" @click="goPrev">
          <Icon name="chevron-left" :size="14" />
          <span>上一份</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-testid="showroom-theme-toggle"
          :title="theme === 'dark' ? '切到浅色主题' : '切到深色主题'"
          @click="toggleTheme"
        >
          <Icon :name="theme === 'dark' ? 'sun' : 'moon'" :size="14" />
          <span>{{ theme === 'dark' ? '切到浅色' : '切到深色' }}</span>
        </Button>
        <Button variant="ghost" size="sm" :disabled="!next" data-testid="showroom-next" title="下一份" @click="goNext">
          <span>下一份</span>
          <Icon name="chevron-right" :size="14" />
        </Button>
      </div>
    </header>

    <main class="sr-main">
      <component :is="current.component" :theme="theme" :section="section" />
    </main>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import Icon from '../components/Icon.vue';
import { Button } from '../components/ui/button';
import CatalogBlock from './blocks/CatalogBlock.vue';
import PreviewBlock from './blocks/PreviewBlock.vue';
import GeneratorBlock from './blocks/GeneratorBlock.vue';
import EditorBlock from './blocks/EditorBlock.vue';

const SECTIONS = [
  { id: 'catalog', label: '控件目录', path: 'src/renderer/src/showroom/blocks/CatalogBlock.vue', component: CatalogBlock },
  { id: 'preview', label: '预览块', path: 'src/renderer/src/showroom/blocks/PreviewBlock.vue', component: PreviewBlock },
  { id: 'generator', label: '生成器块', path: 'src/renderer/src/showroom/blocks/GeneratorBlock.vue', component: GeneratorBlock },
  { id: 'editor', label: '编辑器块', path: 'src/renderer/src/showroom/blocks/EditorBlock.vue', component: EditorBlock },
];
const CATALOG_PARTS = new Set(['palette', 'type', 'controls', 'forms']);
const THEME_KEY = 'sitian-showroom-theme';

function parseHash() {
  const raw = window.location.hash || '';
  const rest = raw.replace(/^#\/showroom\/?/, '').split('?')[0].replace(/\/+$/, '');
  if (!rest) return { id: 'catalog', section: '' };
  const [id, sub] = rest.split('/');
  const match = SECTIONS.find((s) => s.id === id);
  if (!match) return { id: 'catalog', section: '' };
  return {
    id: match.id,
    section: match.id === 'catalog' && CATALOG_PARTS.has(sub) ? sub : '',
  };
}

const route = ref(parseHash());
const current = computed(() => SECTIONS.find((s) => s.id === route.value.id) || SECTIONS[0]);
const currentIndex = computed(() => SECTIONS.findIndex((s) => s.id === current.value.id));
const prev = computed(() => SECTIONS[currentIndex.value - 1] || null);
const next = computed(() => SECTIONS[currentIndex.value + 1] || null);
const section = computed(() => route.value.section);

const stored = (() => {
  try { return window.localStorage.getItem(THEME_KEY); } catch (e) { return null; }
})();
const theme = ref(stored === 'light' ? 'light' : 'dark');

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  try { window.localStorage.setItem(THEME_KEY, theme.value); } catch (e) { /* 非关键记忆 */ }
}

function go(id) {
  window.location.hash = `#/showroom/${id}`;
}
function goPrev() {
  if (prev.value) go(prev.value.id);
}
function goNext() {
  if (next.value) go(next.value.id);
}

function onHashChange() {
  if (!/^#\/showroom(?:\/|$)/.test(window.location.hash || '')) return;
  route.value = parseHash();
}

onMounted(() => window.addEventListener('hashchange', onHashChange));
onUnmounted(() => window.removeEventListener('hashchange', onHashChange));
</script>

<style scoped>
.sr {
  display: flex;
  flex-direction: column;
  height: 100vh;
  min-height: 0;
  overflow: hidden;
  background: var(--ui-background);
  color: var(--ui-foreground);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
}
.sr-topbar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
}
.sr-source { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--ui-primary); }
.sr-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-foreground);
}
.sr-controls { display: flex; flex: none; align-items: center; gap: 8px; }
.sr-main { flex: 1 1 auto; min-height: 0; overflow: hidden; }
</style>
