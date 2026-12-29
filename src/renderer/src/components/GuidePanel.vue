<template>
  <div v-if="isOpen" class="guide-overlay" @click.self="close" data-testid="guide-overlay">
    <div class="guide-panel" role="dialog" aria-modal="true" aria-label="司天使用手册">
      <header class="guide-header">
        <h2><Icon name="book" :size="18" style="margin-right:6px"/>使用手册</h2>
        <input
          v-model="q"
          class="guide-search"
          data-testid="guide-search"
          type="text"
          placeholder="搜一搜：铺底 / 快照 / 铺省 / 快捷键…"
          aria-label="搜索手册"
        />
        <Button variant="ghost" size="icon-sm" class="close-btn" title="关闭（Esc）" @click="close">×</Button>
      </header>

      <div class="guide-body">
        <nav class="guide-toc" data-testid="guide-toc">
          <Button
            v-for="s in filtered"
            :key="s.id"
            variant="ghost"
            size="xs"
            class="guide-toc-item"
            :class="{ active: s.id === currentId }"
            :data-testid="'guide-toc-' + s.id"
            @click="currentId = s.id"
          >{{ s.title }}</Button>
          <p v-if="!filtered.length" class="guide-none" data-testid="guide-none">
            没有匹配“{{ q }}”的章节 —— 换个词试试（例如“省”“快照”“导出”）
          </p>
        </nav>

        <article v-if="currentSection" class="guide-content" data-testid="guide-content">
          <h3 data-testid="guide-title">{{ currentSection.title }}</h3>
          <template v-for="(b, i) in currentSection.blocks" :key="i">
            <p v-if="b.t === 'p'" class="g-p">{{ b.v }}</p>
            <ol v-else-if="b.t === 'steps'" class="g-steps">
              <li v-for="(x, j) in b.v" :key="j">{{ x }}</li>
            </ol>
            <ul v-else-if="b.t === 'list'" class="g-list">
              <li v-for="(x, j) in b.v" :key="j">{{ x }}</li>
            </ul>
            <div v-else-if="b.t === 'key'" class="g-keys">
              <div v-for="(pair, j) in b.v" :key="j" class="g-key-row">
                <kbd>{{ pair[0] }}</kbd><span>{{ pair[1] }}</span>
              </div>
            </div>
            <p v-else-if="b.t === 'warn'" class="g-warn"><Icon name="alert-triangle" :size="13" style="margin-right:4px;vertical-align:-2px"/>{{ b.v }}</p>
            <p v-else-if="b.t === 'tip'" class="g-tip"><Icon name="sparkles" :size="13" style="margin-right:4px;vertical-align:-2px"/>{{ b.v }}</p>
          </template>
          <p v-if="currentSection.cite" class="g-cite">出处：{{ currentSection.cite }}</p>
        </article>

        <!-- 右留白（2026-11-16 统一版式）：暮雨要求“右侧留空，预留给后续使用”。
             这里**不塞占位文案** —— 空就是空。 -->
        <aside class="guide-rail" aria-hidden="true"></aside>
      </div>

      <footer class="guide-footer">
        <span>共 {{ GUIDE_SECTIONS.length }} 节 · 右上角“?”或 F1 随时打开</span>
        <span v-if="q">筛出 {{ filtered.length }} 节</span>
      </footer>
    </div>
  </div>
</template>

<script setup>
/**
 * 组件：使用手册（应用内教程）
 *
 * 为什么会有这个文件（2026-10-11）：
 *   暮雨的原话 ——“右上角问号点进去是关于，司天内没有教程。我记得以前有（虽然很简陋没什么用）”
 *   “顺便告诉我我应该怎么测试，如何真正用起来？”。
 *   实情是：文档一直都在（`docs/SCENARIO_GUIDE.md` 写得比这里细得多），但**他只有 exe**，
 *   仓库里的 .md 对他等于不存在。“关于”面板里的"快速开始"停在五层视图时代，
 *   既没提项目文件，也没提省份/剧本 —— 这就是"很简陋没什么用"的来源。
 *
 * 三条纪律：
 *   ① 文案**只在** `utils/userGuide.js`（单一事实源）—— 组件零文案，改字不动组件
 *      （与 `utils/disclaimer.js` 同一套做法）；搜到的关键词也在那里。
 *   ② 内容必须是**可照做**的操作步骤，且每节带 `cite`（仓库内出处），
 *      免得手册慢慢长成一堆没人敢改的传闻。
 *   ③ 关闭路径要全：× / Esc / 点遮罩。Esc 走的是组件自己的 keydown（挂载时才注册），
 *      不与 App 的全局 Esc（关闭面板）抢 —— 见 onKey。
 */
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { GUIDE_SECTIONS, searchGuide } from '../utils/userGuide';

const isOpen = ref(false);
const q = ref('');
const currentId = ref(GUIDE_SECTIONS[0] ? GUIDE_SECTIONS[0].id : '');

const filtered = computed(() => searchGuide(q.value));
const currentSection = computed(() => {
  const list = filtered.value;
  if (!list.length) return null;
  return list.find((s) => s.id === currentId.value) || list[0];
});

// 搜索把当前章节筛掉了 → 自动落到第一条，避免右边空着而左边有内容
watch(filtered, (list) => {
  if (list.length && !list.some((s) => s.id === currentId.value)) currentId.value = list[0].id;
});

function open(sectionId = '') {
  isOpen.value = true;
  q.value = '';
  if (sectionId) currentId.value = sectionId;
}
function close() { isOpen.value = false; }

function onKey(e) {
  if (!isOpen.value) return;
  if (e.key === 'Escape') { e.stopPropagation(); close(); }
}

onMounted(() => window.addEventListener('keydown', onKey, true));
onUnmounted(() => window.removeEventListener('keydown', onKey, true));

defineExpose({ open, close, isOpen });
</script>

<style scoped>
/* 卡面与 ProjectPanel / 关于面板同族：只用 --ui-* 语义 token，深浅主题自动跟随 */
.guide-overlay {
  position: fixed;
  inset: 0;
  background: var(--ui-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 950;
}
.guide-panel {
  width: min(980px, 94vw);
  height: min(720px, 90vh);
  display: flex;
  flex-direction: column;
  background: var(--ui-card);
  color: var(--ui-card-foreground);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
}
.guide-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.guide-header h2 {
  font-size: 20px;
  margin: 0;
  color: var(--ui-foreground);
  font-family: var(--ui-font-serif);
  display: flex;
  align-items: center;
}
.guide-search {
  flex: 1;
  min-width: 0;
  padding: 6px 12px;
  font-size: 13px;
  color: var(--ui-foreground);    /* preflight 关闭 → 表单控件没有 color: inherit，必须显式设色 */
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
}
.guide-search:focus { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.close-btn {
  flex-shrink: 0;
}

.guide-body { flex: 1; display: flex; min-height: 0; }
/* ── 2026-11-16 统一版式（暮雨授权“仅限本次手册样式统一重制”）─────────
   三个产品此前**各写各的**，暮雨原话“全都不一样，神了，
   全是看都没看从头瞎造，而且每个都不好用，很丑”。统一骨架：**左目录 / 中正文 / 右留白**。

   这里只动两处，文案与搜索逻辑一个字没改：
   ① 中栏不再 `flex:1` 撑满 —— 撑满时右边界贴着弹窗边，读一行要走完整个 980px；
   ② 新增右留白 220（真的空，不画边框）。 */
.guide-toc {
  width: 240px;
  flex-shrink: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 8px;
  border-right: 1px solid var(--ui-border-soft);
  background: var(--ui-muted);
}
.guide-toc-item {
  display: flex;
  justify-content: flex-start;
  width: 100%;
  height: auto;
  min-height: 28px;
  text-align: left;
  white-space: normal;
  line-height: 1.5;
  padding: 4px 8px;
  margin-bottom: 4px;
  font-size: 13px;
  color: var(--ui-muted-foreground);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
}
.guide-toc-item:hover { background: var(--ui-row-hover); color: var(--ui-foreground); }
.guide-toc-item.active { background: var(--ui-row-explicit); border-color: var(--ui-primary); color: var(--ui-primary); font-weight: 600; }
.guide-none { font-size: 13px; color: var(--ui-muted-foreground); line-height: 1.6; padding: 8px; }

.guide-content { flex: 1; min-width: 0; overflow-y: auto; padding: 20px 24px 24px; max-width: 760px; }
/* 右留白：**真的空** —— 不画边框、不画底色。第一版给方寸加了 border-left，
   截图就是一大块带边框空白、像界面画崩了，回了话之后已废。
   窄屏先收掉它（留白不该在弹窗里挤掉正文）。 */
.guide-rail { flex: 1 1 auto; min-width: 0; }
@media (max-width: 900px) { .guide-rail { display: none; } .guide-content { max-width: none; } }
.guide-content h3 { margin: 0 0 12px; font-size: 15px; color: var(--ui-foreground); font-family: var(--ui-font-serif); }
.g-p { font-size: 13px; line-height: 1.75; color: var(--ui-foreground); margin: 0 0 12px; }
.g-steps, .g-list { font-size: 13px; line-height: 1.75; color: var(--ui-foreground); margin: 0 0 12px; padding-left: 24px; }
.g-steps { list-style: decimal; }
.g-list { list-style: disc; }
.g-steps li, .g-list li { margin-bottom: 4px; }
.g-keys { margin: 4px 0 12px; display: flex; flex-direction: column; gap: 4px; }
.g-key-row { display: flex; align-items: baseline; gap: 12px; font-size: 13px; color: var(--ui-foreground); }
.g-key-row kbd {
  min-width: 64px;
  text-align: center;
  padding: 2px 8px;
  font-family: inherit;
  font-size: 12px;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-border);
  border-bottom-width: 2px;
  border-radius: var(--radius-sm);
}
.g-warn, .g-tip {
  font-size: 13px; line-height: 1.7;
  margin: 0 0 12px; padding: 8px 12px; border-radius: var(--radius-sm);
  background: var(--ui-muted);
}
.g-warn { color: var(--ui-warning); border: 1px solid var(--ui-warning); }
.g-tip { color: var(--ui-success); border: 1px solid var(--ui-success); }
.g-cite { font-size: 12px; color: var(--ui-muted-foreground); margin: 20px 0 0; }

.guide-footer {
  display: flex; justify-content: space-between;
  padding: 8px 16px;
  font-size: 12px; color: var(--ui-muted-foreground);
  border-top: 1px solid var(--ui-border-soft);
  background: var(--ui-muted);
}
</style>
