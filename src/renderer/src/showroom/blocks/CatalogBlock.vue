<!--
  用途：控件目录——统一查墨青档案室的深 / 浅色板与 token 名、4 档字号、4px 间距与圆角、Button 全态、Input、Tabs、表格（显式行 / 悬停）、表单、弹窗、空态、状态色；每项附“该用 / 不该用”。
  何时照抄：接到界面任务先读它查标准；写页面时从预览 / 生成器 / 编辑器三块组合样板里选一块照抄，不整页照抄目录。
  必用：Button、Input、Tabs、Dialog（../../components/ui/button、input、tabs、dialog）、Icon（../../components/Icon.vue）；token（--ui-* / --radius-* / --shadow-*）全部从 tailwind.css 的 .theme-* 取；字号仅 20（宋体标题）/ 15 / 13 / 12；圆角走 --radius-sm / md / lg / xl。
  尺寸与间距：页面 padding 12px 16px；目录纸 padding 8px 16px；token 格高 28px；所有间距取 4 的倍数；可点区 ≥ 28×28；表格行高 28px；间距全用 4 / 8 / 12 / 16 / 24 / 32。
  能放：色板 token 名与色块、字号四档、间距 / 圆角刻度、Button 全态与变体、Input、Tabs、表格显式行 / 悬停行、表单、弹窗、空态、状态色、每节“该用 / 不该用”。
  不能放：业务组件、store / undo / 真实数据、新增基座控件、硬编码 hex、10–11px 字号、第 5 档字号、侧栏 / 页签式目录导航、长滚动导航。
  禁改：字号只许 20 / 15 / 13 / 12；间距只许 4 的倍数；颜色只许语义 token；表格必须同时给出常规 / 显式 / 悬停三种行；每节必须保留“该用 / 不该用”。
  可换：目录标题、示例文案、示例表格行、画布占位色块；换示例时保留 token 名、字号、间距与组件尺寸。
  参照真模块：src/renderer/src/components/ScenarioLineagePanel.vue（只借结构；借 header 的黄铜竖线 + 宋体标题 + 12px 统计、Tabs、表格 / Input、底栏的已迁基座写法；不借业务字段、props / emit、store 接线、testid 与旧样式值；浅色已按本页复验，无基座层待修）。
-->
<template>
  <div ref="rootEl" class="cat" data-showroom-block="catalog">
    <div class="cat-sheet" :class="{ 'is-single': !!section }">
      <div class="cat-titlebar">
        <div class="cat-title-wrap">
          <span class="cat-title-rule" aria-hidden="true"></span>
          <h1 class="cat-title">界面控件目录</h1>
        </div>
        <span class="cat-meta">墨青档案室 · 4 档字号 · 4px 网格 · 当前主题：{{ theme === 'dark' ? '深色' : '浅色' }}</span>
        <span class="cat-title-spacer"></span>
        <span class="cat-meta cat-meta-hint">切顶部主题看另一套；以 tailwind.css 的 --ui-* 为准</span>
      </div>

      <section v-if="show('palette')" class="cat-palette">
        <div class="cat-section-head">
          <span class="cat-section-rule" aria-hidden="true"></span>
          <h2 class="cat-section-title">深 / 浅色板与 token 名</h2>
          <span class="cat-section-extra">当前主题 <b>{{ theme === 'dark' ? '深色' : '浅色' }}</b> · {{ palette.length }} 个 token</span>
        </div>
        <p class="cat-rule"><b>该用</b> --ui-background / card / popover 分层，正文用 --ui-foreground；<b>不该用</b> 旧 --panel-bg 或写死 hex。</p>
        <div class="cat-token-grid" :class="{ 'is-detail': section === 'palette' }">
          <div v-for="t in palette" :key="t.name" class="cat-token" :title="`${t.name} · ${t.role} · ${paletteValues[t.name] || ''}`">
            <span class="cat-swatch" :style="{ background: `var(${t.name})` }"></span>
            <span class="cat-token-name">{{ t.name }}</span>
            <span v-if="section === 'palette'" class="cat-token-value">{{ paletteValues[t.name] || '—' }}</span>
          </div>
        </div>
      </section>

      <div v-if="show('type') || show('controls') || show('forms')" class="cat-body" :class="{ 'is-single': !!section }">
        <div v-if="show('type')" class="cat-col">
          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">字号</h2>
              <span class="cat-section-extra">--ui-font-serif</span>
            </div>
            <p class="cat-rule"><b>该用</b> 20 / 15 / 13 / 12；<b>不该用</b> 10–11px 或第 5 档。</p>
            <div class="cat-type-grid">
              <div class="cat-type-row">
                <span class="cat-type-sample cat-type-20">霜潮大陆</span>
                <span class="cat-type-meta">20 宋体 · 标题</span>
              </div>
              <div class="cat-type-row">
                <span class="cat-type-sample cat-type-15">星图参数</span>
                <span class="cat-type-meta">15 · 小标题</span>
              </div>
              <div class="cat-type-row">
                <span class="cat-type-sample cat-type-13">正文与表格</span>
                <span class="cat-type-meta">13 · 正文</span>
              </div>
              <div class="cat-type-row">
                <span class="cat-type-sample cat-type-12">辅助说明 12px</span>
                <span class="cat-type-meta">12 · 辅助</span>
              </div>
            </div>
          </section>

          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">间距与圆角</h2>
              <span class="cat-section-extra">--radius-*</span>
            </div>
            <p class="cat-rule"><b>该用</b> 4 的倍数、--radius-sm/md/lg/xl；<b>不该用</b> 6 / 10 / 14px 散值。</p>
            <div class="cat-scale">
              <div class="cat-scale-row">
                <span class="cat-mini-label">间距</span>
                <span v-for="sp in spacingSteps" :key="sp" class="cat-space-item">
                  <span class="cat-space-bar" :style="{ width: sp + 'px' }"></span>
                  <span class="cat-mini-value">{{ sp }}</span>
                </span>
              </div>
              <div class="cat-scale-row">
                <span class="cat-mini-label">圆角</span>
                <span v-for="r in radii" :key="r.key" class="cat-radius-item">
                  <span class="cat-radius-box" :class="`cat-radius-${r.key}`"></span>
                  <span class="cat-mini-value">{{ r.key }} {{ r.value }}</span>
                </span>
              </div>
            </div>
          </section>

          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">状态色</h2>
              <span class="cat-section-extra">4 色</span>
            </div>
            <p class="cat-rule"><b>该用</b> 语义色 + 文案说明状态；<b>不该用</b> 颜色当唯一提示。</p>
            <div class="cat-status-row">
              <span class="cat-status"><span class="cat-status-dot cat-status-success"></span>已保存 <em>--ui-success</em></span>
              <span class="cat-status"><span class="cat-status-dot cat-status-warning"></span>待核对 <em>--ui-warning</em></span>
              <span class="cat-status"><span class="cat-status-dot cat-status-info"></span>导入中 <em>--ui-info</em></span>
              <span class="cat-status"><span class="cat-status-dot cat-status-destructive"></span>已拒绝 <em>--ui-destructive</em></span>
            </div>
          </section>

          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">空态</h2>
              <span class="cat-section-extra">--ui-muted-foreground</span>
            </div>
            <p class="cat-rule"><b>该用</b> 原因 + 下一步 + 动作；<b>不该用</b> 只写 0 或空白。</p>
            <div class="cat-empty">
              <div class="cat-empty-title">还没有可显示的记录</div>
              <p class="cat-empty-desc">调整筛选条件后再试，或新建一条记录。</p>
              <Button variant="outline" size="xs" title="占位样例：新建记录" @click="clicked = '新建记录'">新建记录</Button>
            </div>
          </section>
        </div>

        <div v-if="show('controls')" class="cat-col">
          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">Button 全态</h2>
              <span class="cat-section-extra">--ui-primary / --ui-ring</span>
            </div>
            <p class="cat-rule"><b>该用</b> variant / size 与 ≥ 28px；<b>不该用</b> 裸 button 或纯图标无名字。</p>
            <div class="cat-state-grid" role="group" aria-label="Button 状态">
              <div class="cat-state"><span class="cat-state-label">默认</span><Button size="xs">保存</Button></div>
              <div class="cat-state"><span class="cat-state-label">悬停</span><Button size="xs" class="cat-force-hover">保存</Button></div>
              <div class="cat-state"><span class="cat-state-label">按下</span><Button size="xs" class="cat-force-active">保存</Button></div>
              <div class="cat-state"><span class="cat-state-label">焦点</span><Button size="xs" class="cat-force-focus">保存</Button></div>
              <div class="cat-state"><span class="cat-state-label">禁用</span><Button size="xs" disabled>保存</Button></div>
            </div>
            <div class="cat-variant-row" role="group" aria-label="Button 变体">
              <Button size="xs">默认</Button>
              <Button size="xs" variant="secondary">次要</Button>
              <Button size="xs" variant="outline">描边</Button>
              <Button size="xs" variant="ghost">幽灵</Button>
              <Button size="xs" variant="destructive">危险</Button>
              <Button size="xs" variant="link">链接</Button>
            </div>
            <p class="cat-meta-line">尺寸 xs 28 · sm 32 · default 36 · lg 40 · 图标 36 / 32；可点区 ≥ 28×28</p>
          </section>

          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">Input</h2>
              <span class="cat-section-extra">--ui-field / --ui-input / --ui-ring</span>
            </div>
            <p class="cat-rule"><b>该用</b> 可见标签 + 13px + 焦点环；<b>不该用</b> placeholder 当标签。</p>
            <div class="cat-input-row">
              <label class="cat-field">
                <span class="cat-field-label">名称</span>
                <Input class="px-3" type="text" placeholder="输入名称" />
              </label>
              <label class="cat-field">
                <span class="cat-field-label">只读值</span>
                <Input class="px-3" type="text" value="霜潮星" disabled />
              </label>
            </div>
          </section>

          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">Tabs</h2>
              <span class="cat-section-extra">--ui-border / --ui-primary</span>
            </div>
            <p class="cat-rule"><b>该用</b> Tabs 切同级内容；<b>不该用</b> Tabs 当主导航。</p>
            <Tabs default-value="lineage" class="cat-tabs">
              <TabsList class="w-full gap-4">
                <TabsTrigger value="lineage">谱系纠正</TabsTrigger>
                <TabsTrigger value="years">易主年份</TabsTrigger>
                <TabsTrigger value="chronicle">账本年表</TabsTrigger>
              </TabsList>
              <TabsContent value="lineage" class="cat-tab-content">谱系纠正：表格与输入示例</TabsContent>
              <TabsContent value="years" class="cat-tab-content">易主年份：批量日期与日期输入</TabsContent>
              <TabsContent value="chronicle" class="cat-tab-content">账本年表：按日期排列的事件</TabsContent>
            </Tabs>
          </section>
        </div>

        <div v-if="show('forms')" class="cat-col">
          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">表格</h2>
              <span class="cat-section-extra">--ui-row-hover / --ui-row-explicit</span>
            </div>
            <p class="cat-rule"><b>该用</b> row-explicit / row-hover；<b>不该用</b> 斑马纹叠色。</p>
            <div class="cat-table-wrap">
              <table class="cat-table">
                <thead>
                  <tr><th>势力</th><th>省</th><th>谱系</th><th>行态</th></tr>
                </thead>
                <tbody>
                  <tr><td>岚朝</td><td class="cat-num">12</td><td class="cat-num">L1</td><td>常规</td></tr>
                  <tr class="cat-row-explicit"><td>霜庭</td><td class="cat-num">8</td><td class="cat-num">L2*</td><td>显式行</td></tr>
                  <tr class="cat-row-hover"><td>潮盟</td><td class="cat-num">5</td><td class="cat-num">L1</td><td>悬停行</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">表单</h2>
              <span class="cat-section-extra">--ui-field / --ui-input / --ui-destructive</span>
            </div>
            <p class="cat-rule"><b>该用</b> 标签 + 就地错误 + 取消 / 保存；<b>不该用</b> 整页一次报错。</p>
            <form class="cat-form" @submit.prevent="clicked = '保存表单'">
              <div class="cat-field">
                <div class="cat-field-head">
                  <span class="cat-field-label">名称</span>
                  <span class="cat-field-error">名称不能为空</span>
                </div>
                <Input class="px-3 border-destructive" type="text" placeholder="输入名称" aria-invalid="true" />
              </div>
              <div class="cat-form-actions">
                <Button size="xs" type="submit">保存</Button>
                <Button size="xs" variant="outline" type="button">取消</Button>
              </div>
            </form>
          </section>

          <section class="cat-section">
            <div class="cat-section-head">
              <span class="cat-section-rule" aria-hidden="true"></span>
              <h2 class="cat-section-title">弹窗</h2>
              <span class="cat-section-extra">--ui-popover / --ui-overlay</span>
              <Button size="xs" variant="outline" title="打开真实 Dialog 组件" @click="dialogOpen = true">打开真实弹窗</Button>
            </div>
            <p class="cat-rule"><b>该用</b> 阻塞确认或短表单；<b>不该用</b> 长表单或嵌套弹窗。</p>
            <div class="cat-dialog" role="group" aria-label="弹窗样式示例">
              <div class="cat-dialog-head">
                <span class="cat-dialog-title">确认删除这条记录？</span>
                <Icon name="x" :size="14" />
              </div>
              <p class="cat-dialog-desc">删除后无法恢复，相关引用会一并解除。</p>
              <div class="cat-dialog-foot">
                <Button size="xs" variant="outline">取消</Button>
                <Button size="xs" variant="destructive">确认删除</Button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>

    <Dialog :open="dialogOpen" @update:open="dialogOpen = $event">
      <DialogOverlay style="background: var(--ui-overlay)" />
      <DialogContent class="p-0" data-testid="showroom-catalog-dialog">
        <DialogHeader class="gap-2 p-4 pb-0">
          <DialogTitle class="font-serif text-[20px]">确认删除这条记录？</DialogTitle>
          <DialogDescription>删除后无法恢复，相关引用会一并解除。这是控件目录里的真实 Dialog 组件示例。</DialogDescription>
        </DialogHeader>
        <DialogFooter class="p-4 pt-2">
          <Button size="sm" variant="outline" @click="dialogOpen = false">取消</Button>
          <Button size="sm" variant="destructive" @click="dialogOpen = false">确认删除</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref, watch } from 'vue';
import Icon from '../../components/Icon.vue';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs';
import { Dialog, DialogOverlay, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription } from '../../components/ui/dialog';

const props = defineProps({
  theme: { type: String, default: 'dark' },
  section: { type: String, default: '' },
});

const palette = [
  { name: '--ui-background', role: '页面 / 最底层' },
  { name: '--ui-card', role: '面板 / 卡片' },
  { name: '--ui-popover', role: '浮层' },
  { name: '--ui-field', role: '输入框底' },
  { name: '--ui-muted', role: '表头 / 批量条' },
  { name: '--ui-foreground', role: '主文字' },
  { name: '--ui-muted-foreground', role: '辅助文字' },
  { name: '--ui-border', role: '常规描边' },
  { name: '--ui-border-soft', role: '表格 / 内部分隔' },
  { name: '--ui-input', role: '输入框描边' },
  { name: '--ui-primary', role: '主操作 / 焦点 / 活动态' },
  { name: '--ui-primary-foreground', role: '主操作上的字' },
  { name: '--ui-secondary', role: '次要表面' },
  { name: '--ui-secondary-foreground', role: '次要表面上的字' },
  { name: '--ui-accent', role: '悬停 / 轻量强调底' },
  { name: '--ui-accent-foreground', role: '强调底上的字' },
  { name: '--ui-ring', role: '焦点环' },
  { name: '--ui-destructive', role: '删除 / 危险' },
  { name: '--ui-destructive-foreground', role: '危险操作上的字' },
  { name: '--ui-success', role: '成功状态' },
  { name: '--ui-warning', role: '提醒 / 警告状态' },
  { name: '--ui-info', role: '信息状态' },
  { name: '--ui-row-hover', role: '行悬停' },
  { name: '--ui-row-explicit', role: '显式行' },
  { name: '--ui-overlay', role: '弹窗遮罩' },
];
const spacingSteps = [4, 8, 12, 16, 24, 32];
const radii = [
  { key: 'sm', value: 4 },
  { key: 'md', value: 6 },
  { key: 'lg', value: 10 },
  { key: 'xl', value: 12 },
];
const rootEl = ref(null);
const paletteValues = ref({});
const dialogOpen = ref(false);
const clicked = ref('');

function show(key) {
  return !props.section || props.section === key;
}

function refreshPalette() {
  if (!rootEl.value) return;
  const cs = getComputedStyle(rootEl.value);
  const next = {};
  for (const t of palette) next[t.name] = cs.getPropertyValue(t.name).trim();
  paletteValues.value = next;
}

onMounted(() => nextTick(refreshPalette));
watch(() => props.theme, () => nextTick(refreshPalette));
</script>

<style scoped>
.cat {
  height: 100%;
  min-height: 0;
  padding: 12px 16px;
  overflow: hidden;
  background: var(--ui-background);
  color: var(--ui-foreground);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
}
.cat-sheet {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  background: var(--ui-card);
  box-shadow: var(--shadow-sm);
}
.cat-sheet.is-single { max-width: 1120px; margin: 0 auto; }
.cat-titlebar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  padding: 4px 16px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.cat-title-wrap { display: flex; align-items: center; gap: 8px; }
.cat-title-rule { width: 2px; height: 24px; border-radius: 2px; background: var(--ui-primary); }
.cat-title {
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
}
.cat-meta { font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); white-space: nowrap; }
.cat-title-spacer { flex: 1 1 auto; }
.cat-meta-hint { font-size: 12px; }

.cat-palette {
  flex-shrink: 0;
  padding: 4px 16px 8px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.cat-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 20px;
  margin-bottom: 4px;
}
.cat-section-rule { flex: none; width: 2px; height: 16px; border-radius: 2px; background: var(--ui-primary); }
.cat-section-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.4; color: var(--ui-foreground); }
.cat-section-extra { margin-left: auto; font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); white-space: nowrap; }
.cat-section-head .btn { margin-left: 4px; }
.cat-rule {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-muted-foreground);
}
.cat-rule b { color: var(--ui-foreground); font-weight: 600; }
.cat-token-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
.cat-token {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-sm);
  background: var(--ui-background);
}
.cat-token-grid.is-detail { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.cat-token-grid.is-detail .cat-token { height: 28px; }
.cat-swatch {
  flex: none;
  width: 12px;
  height: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 2px;
}
.cat-token-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-foreground);
}
.cat-token-value { margin-left: auto; font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }

.cat-body {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  min-height: 0;
}
.cat-body.is-single { display: block; overflow: hidden; }
.cat-col {
  min-width: 0;
  min-height: 0;
  padding: 8px 16px;
  overflow: hidden;
  border-right: 1px solid var(--ui-border-soft);
}
.cat-col:last-child { border-right: 0; }
.cat-body.is-single .cat-col { max-width: 920px; margin: 0 auto; border-right: 0; }
.cat-section + .cat-section { margin-top: 4px; padding-top: 8px; border-top: 1px solid var(--ui-border-soft); }

.cat-type-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 8px; }
.cat-type-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0; }
.cat-type-sample { flex: none; color: var(--ui-foreground); white-space: nowrap; }
.cat-type-20 { font-family: var(--ui-font-serif); font-size: 20px; font-weight: 600; line-height: 1.25; }
.cat-type-15 { font-size: 15px; font-weight: 600; line-height: 1.35; }
.cat-type-13 { font-size: 13px; line-height: 1.5; }
.cat-type-12 { font-size: 12px; line-height: 1.5; }
.cat-type-meta { min-width: 0; font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.cat-scale { display: flex; flex-direction: column; gap: 4px; }
.cat-scale-row { display: flex; align-items: center; gap: 8px; min-height: 24px; }
.cat-mini-label { flex: none; width: 28px; font-size: 12px; color: var(--ui-muted-foreground); }
.cat-space-item, .cat-radius-item { display: inline-flex; align-items: center; gap: 4px; }
.cat-space-bar { display: block; height: 8px; border-radius: 2px; background: var(--ui-primary); }
.cat-space-item:nth-child(2) .cat-space-bar { opacity: 0.55; }
.cat-mini-value { font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cat-radius-box { display: block; width: 16px; height: 16px; border: 1px solid var(--ui-border); background: var(--ui-muted); }
.cat-radius-sm { border-radius: var(--radius-sm); }
.cat-radius-md { border-radius: var(--radius-md); }
.cat-radius-lg { border-radius: var(--radius-lg); }
.cat-radius-xl { border-radius: var(--radius-xl); }

.cat-status-row { display: flex; flex-wrap: wrap; gap: 4px; }
.cat-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--ui-border-soft);
  border-radius: 999px;
  background: var(--ui-background);
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-foreground);
  white-space: nowrap;
}
.cat-status em { font-style: normal; color: var(--ui-muted-foreground); }
.cat-status-dot { width: 8px; height: 8px; border-radius: 999px; }
.cat-status-success { background: var(--ui-success); }
.cat-status-warning { background: var(--ui-warning); }
.cat-status-info { background: var(--ui-info); }
.cat-status-destructive { background: var(--ui-destructive); }

.cat-empty {
  padding: 8px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-background);
  text-align: center;
}
.cat-empty-title { font-size: 13px; font-weight: 600; line-height: 1.5; color: var(--ui-foreground); }
.cat-empty-desc { margin: 4px 0 8px; font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }

.cat-state-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; margin-bottom: 8px; }
.cat-state { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; }
.cat-state-label { font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); }
.cat-force-hover { opacity: 0.9; }
.cat-force-active { opacity: 0.85; }
.cat-force-focus { box-shadow: 0 0 0 2px var(--ui-background), 0 0 0 4px var(--ui-ring); }
.cat-variant-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-bottom: 4px; }
.cat-meta-line { margin: 0; font-size: 12px; line-height: 1.45; color: var(--ui-muted-foreground); }

.cat-input-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.cat-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.cat-field-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cat-field-label { font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); white-space: nowrap; }
.cat-field-error { font-size: 12px; line-height: 1.4; color: var(--ui-destructive); white-space: nowrap; }

.cat-tabs { margin-top: 0; }
.cat-tab-content { margin-top: 4px; font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }

.cat-table-wrap { overflow: hidden; border: 1px solid var(--ui-border-soft); border-radius: var(--radius-md); background: var(--ui-background); }
.cat-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.cat-table th {
  padding: 4px 8px;
  text-align: left;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
  background: var(--ui-muted);
  border-bottom: 1px solid var(--ui-border);
  white-space: nowrap;
}
.cat-table td {
  padding: 4px 8px;
  line-height: 1.5;
  color: var(--ui-foreground);
  border-bottom: 1px solid var(--ui-border-soft);
  white-space: nowrap;
}
.cat-table tbody tr:last-child td { border-bottom: 0; }
.cat-table tbody tr:hover td { background: var(--ui-row-hover); }
.cat-table tbody tr.cat-row-explicit td { background: var(--ui-row-explicit); }
.cat-table tbody tr.cat-row-explicit:hover td { background: var(--ui-row-hover); }
.cat-table tbody tr.cat-row-hover td { background: var(--ui-row-hover); }
.cat-num { font-variant-numeric: tabular-nums; color: var(--ui-muted-foreground); }
.cat-table th:nth-child(2), .cat-table td:nth-child(2) { width: 40px; }
.cat-table th:nth-child(3), .cat-table td:nth-child(3) { width: 48px; }
.cat-table th:nth-child(4), .cat-table td:nth-child(4) { width: 64px; color: var(--ui-muted-foreground); }

.cat-form { display: flex; flex-direction: column; gap: 8px; }
.cat-form-actions { display: flex; gap: 4px; }

.cat-dialog {
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-popover);
  color: var(--ui-popover-foreground);
  box-shadow: var(--shadow-sm);
}
.cat-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cat-dialog-title { font-size: 13px; font-weight: 600; line-height: 1.5; color: var(--ui-foreground); }
.cat-dialog-head :deep(svg) { flex: none; color: var(--ui-muted-foreground); }
.cat-dialog-desc { margin: 4px 0 8px; font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }
.cat-dialog-foot { display: flex; justify-content: flex-end; gap: 4px; }
</style>
