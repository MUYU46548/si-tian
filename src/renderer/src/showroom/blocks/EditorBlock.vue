<!--
  用途：编辑类页面的整页样板——分层工具条（主工具行 + 模式行）+ 画布占位 + 侧边面板（标题统计、Tabs、表格 / 输入、底栏）+ 底栏状态。
  何时照抄：新建或迁移“工具条 + 画布 + 面板”的编辑页面时整页照抄；只读查看页抄预览块，参数生成页抄生成器块。
  必用：Button、Input、Tabs（../../components/ui/button、input、tabs）、Icon（../../components/Icon.vue）；token --ui-background / --ui-card / --ui-field / --ui-border / --ui-border-soft / --ui-primary / --ui-muted-foreground / --ui-row-hover / --ui-row-explicit，圆角与阴影走 tailwind.css 的 --radius-* / --shadow-*；字号仅 20（宋体面板标题）/ 15 / 13 / 12。
  尺寸与间距：工具条 padding 8px 16px，主工具行 32px、模式行 28px；工作区 padding 12px、画布与面板间距 12px；侧栏宽 408px；间距全取 4 的倍数；圆角走 --radius-md / --radius-lg；可点区 ≥ 28×28。
  能放：退出与剧本标题、主工具行（一行只放当前任务工具 + 更多）、模式行（底图编辑开关 / 图层 / 模式提示 / 小地图）、画布占位、缩放浮层、侧边面板（竖线标题 + 统计、Tabs、表格、Input、面板底栏）、底栏状态。
  不能放：真实 store / undo / 数据读写、业务组件（ScenarioMap / ScenarioLineagePanel 等）、画布渲染实现、一屏超过 6 个常驻主工具、硬编码 hex、10–11px 字号、把面板做成不可缩的巨表。
  禁改：工具条必须分主工具行与模式行；主工具行常驻可见控件不超过 6 个；面板标题必须是“黄铜竖线 + 宋体标题 + 12px 统计”；表格显式行用 --ui-row-explicit、悬停用 --ui-row-hover；底栏必须在画布与面板之后。
  可换：剧本标题、年份、工具名、图层名、面板标题 / 统计 / 表头 / 示例行、画布占位图形、底栏文字；换工具时保留 Button、Tabs、Input 的尺寸与 token。
  参照真模块：src/renderer/src/components/ScenarioMap.vue（只借结构；借 123-165 行的工具条分层——主工具行 + 模式行 + 底图编辑开关 / 图层 / 模式提示 / 小地图槽位；不借 190 行起的画布与业务逻辑、旧 CSS / hex）与 src/renderer/src/components/ScenarioLineagePanel.vue（只借结构；借 header 竖线 + 标题 + 12px 统计、Tabs、表格 / Input、底栏；不借业务字段、props / emit、store 接线、testid 与旧样式值；浅色已按本页复验）。
-->
<template>
  <div class="ed" data-showroom-block="editor">
    <header class="ed-toolbar">
      <div class="ed-row ed-row-primary">
        <div class="ed-toolbar-left">
          <Button variant="ghost" size="xs" class="ed-exit" title="占位样例：退出剧本" @click="placeholder('退出剧本')">
            <Icon name="chevron-left" :size="14" />
            <span>退出剧本</span>
          </Button>
          <span class="ed-rule" aria-hidden="true"></span>
          <div class="ed-title-group">
            <span class="ed-title">霜潮纪元</span>
            <span class="ed-meta">第 1 幕 · 100 年 · 占位样例</span>
          </div>
        </div>
        <div class="ed-main-tools" role="group" aria-label="剧本主工具">
          <Button
            v-for="t in mainTools"
            :key="t.key"
            :variant="tool === t.key ? 'default' : 'ghost'"
            size="sm"
            :title="`占位样例：${t.label}`"
            @click="setTool(t.key)"
          >
            <Icon :name="t.icon" :size="14" />
            <span>{{ t.label }}</span>
          </Button>
          <Button variant="outline" size="sm" title="占位样例：更多工具" @click="placeholder('更多工具')">
            <Icon name="more-horizontal" :size="14" />
            <span>更多</span>
          </Button>
        </div>
      </div>

      <div class="ed-row ed-row-mode">
        <Button
          :variant="basemapEditMode ? 'secondary' : 'ghost'"
          size="xs"
          :class="{ 'is-on': basemapEditMode }"
          title="占位样例：切换底图编辑模式"
          @click="toggleBasemap"
        >
          <Icon name="mountain" :size="13" />
          <span>底图编辑</span>
          <Icon v-if="basemapEditMode" name="check" :size="12" />
        </Button>
        <span class="ed-divider" aria-hidden="true"></span>
        <span class="ed-mode-label">图层</span>
        <div class="ed-layers" role="group" aria-label="图层">
          <Button
            v-for="l in layers"
            :key="l.key"
            :variant="layer === l.key ? 'secondary' : 'ghost'"
            size="xs"
            :class="{ 'is-on': layer === l.key }"
            :title="`占位样例：${l.label}图层`"
            @click="setLayer(l.key)"
          >{{ l.label }}</Button>
        </div>
        <span class="ed-mode-hint">{{ basemapEditMode ? '底图 / 地理编辑中（占位）' : '日常剧本编辑（省份 / 归属 / 剧本）' }}</span>
        <span class="ed-row-spacer"></span>
        <Button
          :variant="showMinimap ? 'secondary' : 'ghost'"
          size="xs"
          :class="{ 'is-on': showMinimap }"
          title="占位样例：显示或隐藏小地图"
          @click="showMinimap = !showMinimap"
        >
          <Icon name="map" :size="13" />
          <span>小地图</span>
          <Icon v-if="showMinimap" name="check" :size="12" />
        </Button>
      </div>
    </header>

    <div class="ed-workspace">
      <section class="ed-canvas" aria-label="画布占位">
        <div class="ed-canvas-top">
          <span class="ed-chip">画布占位</span>
          <span class="ed-chip ed-chip-soft">{{ basemapEditMode ? '底图 / 地理' : '日常剧本编辑' }} · {{ layerLabel }}</span>
        </div>
        <span class="ed-chip ed-chip-soft ed-canvas-note">不接画布渲染 / 不碰业务数据</span>

        <svg class="ed-map" viewBox="0 0 800 560" preserveAspectRatio="xMidYMid slice" role="img" aria-label="示例画布：省份与归属">
          <defs>
            <pattern id="ed-grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path class="ed-grid-line" d="M 40 0 L 0 0 0 40" />
            </pattern>
          </defs>
          <rect width="800" height="560" fill="url(#ed-grid)" />

          <path class="ed-land" d="M 120 132 C 196 64, 320 56, 410 104 C 486 68, 590 96, 640 160 C 710 170, 752 240, 722 306 C 740 386, 672 452, 588 440 C 548 492, 434 502, 360 462 C 282 490, 188 462, 152 402 C 86 360, 74 256, 120 132 Z" />

          <g class="ed-provinces">
            <path class="ed-province" d="M 120 132 C 196 64, 320 56, 410 104 L 388 240 L 240 264 L 86 256 C 74 200, 90 160, 120 132 Z" />
            <path class="ed-province" d="M 410 104 C 486 68, 590 96, 640 160 L 592 268 L 388 240 Z" />
            <path class="ed-province" d="M 640 160 C 710 170, 752 240, 722 306 L 620 330 L 592 268 Z" />
            <path class="ed-province ed-province-on" d="M 240 264 L 388 240 L 592 268 L 620 330 L 588 440 C 548 492, 434 502, 360 462 L 318 376 Z" />
            <path class="ed-province" d="M 86 256 L 240 264 L 318 376 L 152 402 C 86 360, 74 256, 86 256 Z" />
            <path class="ed-province" d="M 620 330 L 722 306 C 740 386, 672 452, 588 440 L 620 330 Z" />
          </g>

          <path class="ed-river" d="M 446 110 C 462 174, 420 218, 470 260 C 508 292, 474 340, 506 390 C 520 414, 548 432, 574 448" />
          <path class="ed-river ed-river-thin" d="M 280 288 C 314 314, 332 354, 346 398" />
          <path class="ed-road" d="M 248 202 C 332 230, 430 212, 514 246 C 592 278, 664 250, 704 286" />

          <g class="ed-ridges" aria-hidden="true">
            <path d="M 190 168 L 210 132 L 230 168" />
            <path d="M 222 160 L 242 124 L 262 160" />
            <path d="M 586 230 L 606 194 L 626 230" />
            <path d="M 618 222 L 638 186 L 658 222" />
            <path d="M 378 388 L 396 356 L 414 388" />
          </g>

          <g class="ed-labels">
            <text class="ed-label" x="388" y="196">霜潮大陆</text>
            <text class="ed-label-sub" x="252" y="194">北岬</text>
            <text class="ed-label-sub" x="484" y="238">镜湖</text>
            <text class="ed-label-sub" x="636" y="316">潮湾</text>
            <text class="ed-label-sub" x="414" y="426">岚原（选中）</text>
            <text class="ed-label-sub" x="124" y="358">西陆</text>
          </g>

          <g class="ed-markers">
            <circle class="ed-marker" cx="248" cy="202" r="7" />
            <circle class="ed-marker" cx="514" cy="246" r="7" />
            <circle class="ed-marker ed-marker-destructive" cx="448" cy="318" r="7" />
            <circle class="ed-marker" cx="632" cy="342" r="7" />
          </g>
        </svg>

        <div class="ed-canvas-tools" role="group" aria-label="画布缩放">
          <Button variant="outline" size="icon-sm" title="缩小（占位）" aria-label="缩小" @click="placeholder('缩小')">
            <Icon name="zoom-out" :size="15" />
          </Button>
          <Button variant="outline" size="icon-sm" title="放大（占位）" aria-label="放大" @click="placeholder('放大')">
            <Icon name="zoom-in" :size="15" />
          </Button>
          <Button variant="outline" size="icon-sm" title="适应窗口（占位）" aria-label="适应窗口" @click="placeholder('适应窗口')">
            <Icon name="maximize" :size="15" />
          </Button>
        </div>

        <div v-if="showMinimap" class="ed-minimap" aria-hidden="true">
          <span class="ed-minimap-title">小地图</span>
          <svg viewBox="0 0 156 76">
            <rect class="ed-minimap-bg" width="156" height="76" />
            <path class="ed-minimap-land" d="M 24 22 C 42 8, 72 10, 88 20 C 112 14, 132 30, 128 48 C 124 66, 100 70, 82 62 C 64 72, 38 66, 30 52 C 16 44, 14 30, 24 22 Z" />
            <path class="ed-minimap-on" d="M 54 42 L 82 32 L 108 44 L 100 62 L 68 64 Z" />
          </svg>
        </div>
      </section>

      <aside class="ed-panel" aria-label="势力谱系面板">
        <header class="ed-panel-head">
          <div class="ed-panel-heading">
            <span class="ed-panel-rule" aria-hidden="true"></span>
            <div class="ed-panel-heading-text">
              <h2 class="ed-panel-title"><Icon name="git-branch" :size="15" /> 势力谱系</h2>
              <p class="ed-panel-sub">3 剧本 · 128 省 · 自动匹配 12 条谱系 · <b>人工 2 条</b></p>
            </div>
          </div>
          <Button variant="ghost" size="icon-sm" class="ed-panel-x" title="关闭面板（占位）" aria-label="关闭面板" @click="placeholder('关闭面板')">
            <Icon name="x" :size="16" />
          </Button>
        </header>

        <Tabs :model-value="tab" class="ed-tabs" @update:model-value="onTabChange">
          <TabsList class="w-full gap-4">
            <TabsTrigger value="lineage">谱系纠正</TabsTrigger>
            <TabsTrigger value="years">易主年份</TabsTrigger>
            <TabsTrigger value="chronicle">账本年表</TabsTrigger>
          </TabsList>
        </Tabs>

        <div v-if="tab === 'lineage'" class="ed-panel-body">
          <p class="ed-note">
            占位说明：自动匹配按相邻剧本的省份重叠度推断继承关系。若推断错了，用
            <b>承自</b> 指向前一剧本的势力即可。
          </p>
          <div class="ed-table-wrap">
            <table class="ed-table">
              <thead>
                <tr><th>势力</th><th>省</th><th>谱系</th><th>承自</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in lineageRows" :key="row.id" :class="{ 'is-explicit': row.explicit }">
                  <td class="ed-nowrap"><span class="ed-dot" :class="`ed-dot-${row.tone}`"></span>{{ row.name }}</td>
                  <td class="ed-num">{{ row.provinces }}</td>
                  <td class="ed-num">L{{ row.lineage }}<b v-if="row.explicit">*</b></td>
                  <td>
                    <Input
                      class="ed-cell-input px-3"
                      type="text"
                      :value="row.successor"
                      :aria-label="`${row.name} 承自`"
                      @input="setSuccessor(row.id, $event)"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else-if="tab === 'years'" class="ed-panel-body">
          <p class="ed-note">占位说明：未显式指定时按本剧本内均匀铺开推算；日期可精确到月日。</p>
          <div class="ed-bulk">
            <span class="ed-bulk-label">批量日期</span>
            <Input class="ed-bulk-input px-3" type="number" :value="bulkYear" aria-label="批量年份" @input="setBulkYear" />
            <Button variant="secondary" size="xs" title="占位样例：统一设为该日" @click="placeholder('统一设为该日')">统一设为该日</Button>
            <Button variant="ghost" size="xs" title="占位样例：固化推算值" @click="placeholder('固化推算值')">固化推算值</Button>
          </div>
          <div class="ed-table-wrap">
            <table class="ed-table">
              <thead><tr><th>省份</th><th>旧主</th><th>新主</th><th>日期</th></tr></thead>
              <tbody>
                <tr v-for="row in yearRows" :key="row.id" :class="{ 'is-explicit': row.explicit }">
                  <td class="ed-nowrap">{{ row.name }}</td>
                  <td class="ed-nowrap">{{ row.oldOwner }}</td>
                  <td class="ed-nowrap">{{ row.newOwner }}</td>
                  <td><Input class="ed-cell-input px-3" type="number" :value="row.year" :aria-label="`${row.name} 易主日期`" @input="setYear(row, $event)" /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else class="ed-panel-body">
          <p class="ed-note">占位说明：按日期列出易主与事件；点“跳到该日”把时间轴移到该日期。</p>
          <ul class="ed-chron">
            <li v-for="row in chronicleRows" :key="row.id">
              <span class="ed-chron-date">{{ row.date }}</span>
              <span class="ed-chron-kind">{{ row.kind }}</span>
              <span class="ed-chron-text">{{ row.text }}</span>
            </li>
          </ul>
        </div>

        <footer class="ed-panel-foot">
          <span class="ed-foot-hint">示例面板 · 不写入任何项目</span>
          <span class="ed-row-spacer"></span>
          <Button variant="outline" size="sm" title="占位样例：关闭面板" @click="placeholder('关闭面板')">关闭</Button>
        </footer>
      </aside>
    </div>

    <footer class="ed-status" role="status">
      <span class="ed-status-dot" aria-hidden="true"></span>
      <span>{{ notice }}</span>
      <span class="ed-row-spacer"></span>
      <span>工具：{{ currentToolLabel }}</span>
      <span class="ed-status-sep" aria-hidden="true">/</span>
      <span>图层：{{ layerLabel }}</span>
      <span class="ed-status-sep" aria-hidden="true">/</span>
      <span>缩放 100%</span>
    </footer>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue';
import Icon from '../../components/Icon.vue';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs';

defineProps({
  theme: { type: String, default: 'dark' },
});

const mainTools = [
  { key: 'select', label: '选择', icon: 'mouse-pointer' },
  { key: 'province', label: '画省份', icon: 'pencil' },
  { key: 'owner', label: '涂归属', icon: 'palette' },
  { key: 'vertex', label: '顶点', icon: 'crosshair' },
];
const layers = [
  { key: 'political', label: '政治' },
  { key: 'terrain', label: '地形' },
  { key: 'topic', label: '专题' },
];

const tool = ref('province');
const basemapEditMode = ref(false);
const layer = ref('political');
const showMinimap = ref(true);
const tab = ref('lineage');
const bulkYear = ref(100);
const notice = ref('示例编辑器 · 所有操作只为演示，不接业务数据');

const lineageRows = reactive([
  { id: 'lan', name: '岚朝', provinces: 12, lineage: 1, explicit: false, successor: '—', tone: 'primary' },
  { id: 'shuang', name: '霜庭', provinces: 8, lineage: 2, explicit: true, successor: '岚朝', tone: 'success' },
  { id: 'chao', name: '潮盟', provinces: 5, lineage: 1, explicit: false, successor: '—', tone: 'info' },
]);
const yearRows = reactive([
  { id: 'yutang', name: '玉塘', oldOwner: '岚朝', newOwner: '霜庭', year: 100, explicit: false },
  { id: 'jinghu', name: '镜湖', oldOwner: '岚朝', newOwner: '潮盟', year: 118, explicit: true },
]);
const chronicleRows = [
  { id: 'c1', date: '100', kind: '易主', text: '玉塘 · 岚朝 → 霜庭' },
  { id: 'c2', date: '118', kind: '易主', text: '镜湖 · 岚朝 → 潮盟' },
  { id: 'c3', date: '121', kind: '事件', text: '霜庭 × 潮盟：边境和约' },
];

const currentToolLabel = computed(() => mainTools.find((t) => t.key === tool.value)?.label || tool.value);
const layerLabel = computed(() => layers.find((l) => l.key === layer.value)?.label || layer.value);

function setTool(key) {
  tool.value = key;
  notice.value = `当前工具：${mainTools.find((t) => t.key === key)?.label || key}（占位）`;
}

function setLayer(key) {
  layer.value = key;
  notice.value = `图层：${layers.find((l) => l.key === key)?.label || key}（占位）`;
}

function toggleBasemap() {
  basemapEditMode.value = !basemapEditMode.value;
  notice.value = basemapEditMode.value ? '底图编辑模式（占位）' : '日常剧本编辑（占位）';
}

function onTabChange(value) {
  tab.value = String(value);
}

function setSuccessor(id, event) {
  const row = lineageRows.find((r) => r.id === id);
  if (row) row.successor = event && event.target ? String(event.target.value) : '';
}

function setYear(row, event) {
  const raw = event && event.target ? event.target.value : '';
  const n = Number(raw);
  row.year = Number.isFinite(n) && raw !== '' ? Math.round(n) : 0;
}

function setBulkYear(event) {
  const raw = event && event.target ? event.target.value : '';
  const n = Number(raw);
  bulkYear.value = Number.isFinite(n) && raw !== '' ? Math.round(n) : 0;
}

function placeholder(label) {
  notice.value = `占位样例：${label}（不接业务数据）`;
}
</script>

<style scoped>
.ed {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--ui-background);
  color: var(--ui-foreground);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
}

.ed-toolbar {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: 4px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
}
.ed-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ed-row-primary { min-height: 32px; }
.ed-row-mode { min-height: 28px; }
.ed-toolbar-left { display: flex; flex: none; align-items: center; gap: 8px; min-width: 0; }
.ed-exit { padding-left: 4px; padding-right: 8px; color: var(--ui-muted-foreground); }
.ed-rule { flex: none; width: 2px; height: 28px; border-radius: 2px; background: var(--ui-primary); }
.ed-title-group { display: flex; flex-direction: column; min-width: 0; }
.ed-title { font-family: var(--ui-font-serif); font-size: 15px; font-weight: 600; line-height: 1.25; color: var(--ui-foreground); white-space: nowrap; }
.ed-meta { font-size: 12px; line-height: 1.35; color: var(--ui-muted-foreground); white-space: nowrap; }
.ed-main-tools { display: flex; flex: 1 1 auto; align-items: center; justify-content: center; gap: 4px; min-width: 0; }
.ed-divider { width: 1px; height: 16px; background: var(--ui-border); }
.ed-mode-label { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.ed-layers { display: flex; align-items: center; gap: 4px; }
.ed-mode-hint { margin-left: 4px; font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.ed-row-spacer { flex: 1 1 auto; }
.ed-row .is-on { color: var(--ui-primary); }

.ed-workspace {
  display: flex;
  flex: 1 1 auto;
  gap: 12px;
  min-height: 0;
  padding: 12px;
}

.ed-canvas {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  background: var(--ui-field);
  box-shadow: var(--shadow-sm);
}
.ed-map { position: absolute; inset: 0; width: 100%; height: 100%; }
.ed-canvas-top { position: absolute; top: 12px; left: 12px; z-index: 2; display: flex; gap: 8px; }
.ed-canvas-note { position: absolute; top: 12px; right: 12px; z-index: 2; }
.ed-chip {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}
.ed-chip-soft { background: var(--ui-background); color: var(--ui-muted-foreground); }

.ed-canvas-tools {
  position: absolute;
  bottom: 12px;
  left: 12px;
  z-index: 2;
  display: flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-card);
}
.ed-minimap {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 2;
  width: 172px;
  padding: 8px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-card);
}
.ed-minimap-title { display: block; margin-bottom: 4px; font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); }
.ed-minimap svg { display: block; width: 100%; height: auto; border: 1px solid var(--ui-border-soft); border-radius: 2px; }
.ed-minimap-bg { fill: var(--ui-field); }
.ed-minimap-land { fill: var(--ui-muted); stroke: var(--ui-border); stroke-width: 1; }
.ed-minimap-on { fill: var(--ui-row-explicit); stroke: var(--ui-primary); stroke-width: 1.5; }

.ed-grid-line { fill: none; stroke: var(--ui-border-soft); stroke-width: 1; }
.ed-land { fill: var(--ui-muted); stroke: var(--ui-border); stroke-width: 2; }
.ed-province { fill: var(--ui-card); stroke: var(--ui-border-soft); stroke-width: 1.5; }
.ed-province-on { fill: var(--ui-row-explicit); stroke: var(--ui-primary); stroke-width: 2; }
.ed-river { fill: none; stroke: var(--ui-info); stroke-width: 3; stroke-linecap: round; }
.ed-river-thin { stroke-width: 2; opacity: 0.7; }
.ed-road { fill: none; stroke: var(--ui-warning); stroke-width: 2; stroke-dasharray: 8 8; stroke-linecap: round; }
.ed-ridges path { fill: none; stroke: var(--ui-muted-foreground); stroke-width: 1.5; opacity: 0.55; stroke-linejoin: round; }
.ed-marker { fill: var(--ui-primary); stroke: var(--ui-background); stroke-width: 2; }
.ed-marker-destructive { fill: var(--ui-destructive); }
.ed-label { fill: var(--ui-foreground); font-family: var(--ui-font-serif); font-size: 15px; font-weight: 600; letter-spacing: 0.08em; }
.ed-label-sub { fill: var(--ui-muted-foreground); font-size: 12px; }

.ed-panel {
  display: flex;
  flex: 0 0 408px;
  flex-direction: column;
  width: 408px;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  background: var(--ui-card);
  box-shadow: var(--shadow-md);
}
.ed-panel-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.ed-panel-heading { display: flex; align-items: center; gap: 12px; min-width: 0; }
.ed-panel-rule { flex: none; width: 2px; height: 36px; border-radius: 2px; background: var(--ui-primary); }
.ed-panel-heading-text { min-width: 0; }
.ed-panel-title {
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
}
.ed-panel-title :deep(svg) { color: var(--ui-primary); }
.ed-panel-sub { margin: 4px 0 0; font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); font-variant-numeric: tabular-nums; }
.ed-panel-sub b { color: var(--ui-foreground); font-weight: 600; }
.ed-panel-x { margin-left: auto; color: var(--ui-muted-foreground); }
.ed-tabs { flex-shrink: 0; padding: 0 16px; }
.ed-panel-body { flex: 1 1 auto; min-height: 0; overflow: hidden; padding: 12px 16px; }
.ed-note { margin: 0 0 12px; font-size: 13px; line-height: 1.65; color: var(--ui-muted-foreground); }
.ed-note b { color: var(--ui-foreground); font-weight: 600; }
.ed-table-wrap { overflow: hidden; border: 1px solid var(--ui-border-soft); border-radius: var(--radius-md); background: var(--ui-background); }
.ed-table { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
.ed-table th {
  padding: 8px 8px;
  text-align: left;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-muted-foreground);
  background: var(--ui-muted);
  border-bottom: 1px solid var(--ui-border);
  white-space: nowrap;
}
.ed-table td {
  padding: 8px 8px;
  vertical-align: middle;
  color: var(--ui-foreground);
  border-bottom: 1px solid var(--ui-border-soft);
  overflow: hidden;
  text-overflow: ellipsis;
}
.ed-table tbody tr:last-child td { border-bottom: 0; }
.ed-table tbody tr:hover td { background: var(--ui-row-hover); }
.ed-table tbody tr.is-explicit td { background: var(--ui-row-explicit); }
.ed-table tbody tr.is-explicit:hover td { background: var(--ui-row-hover); }
.ed-table th:nth-child(1), .ed-table td:nth-child(1) { width: 104px; }
.ed-table th:nth-child(2), .ed-table td:nth-child(2) { width: 44px; }
.ed-table th:nth-child(3), .ed-table td:nth-child(3) { width: 56px; }
.ed-nowrap { white-space: nowrap; }
.ed-num { font-variant-numeric: tabular-nums; color: var(--ui-muted-foreground); }
.ed-dot { display: inline-block; width: 8px; height: 8px; margin-right: 8px; border-radius: 2px; vertical-align: 0; box-shadow: 0 0 0 1px var(--ui-border); }
.ed-dot-primary { background: var(--ui-primary); }
.ed-dot-success { background: var(--ui-success); }
.ed-dot-info { background: var(--ui-info); }
.ed-cell-input { height: 28px; width: 100%; padding-top: 0; padding-bottom: 0; font-size: 13px; }
.ed-bulk { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; padding: 8px 12px; border: 1px solid var(--ui-border-soft); border-radius: var(--radius-md); background: var(--ui-muted); }
.ed-bulk-label { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.ed-bulk-input { width: 80px; height: 28px; padding-top: 0; padding-bottom: 0; text-align: center; font-variant-numeric: tabular-nums; }
.ed-chron { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.ed-chron li { display: flex; align-items: center; gap: 8px; padding: 8px; border: 1px solid var(--ui-border-soft); border-radius: var(--radius-md); background: var(--ui-background); font-size: 13px; }
.ed-chron-date { width: 40px; flex: none; font-size: 12px; color: var(--ui-muted-foreground); font-variant-numeric: tabular-nums; }
.ed-chron-kind { flex: none; padding: 0 8px; border: 1px solid var(--ui-border); border-radius: 999px; font-size: 12px; line-height: 20px; color: var(--ui-warning); }
.ed-chron-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ed-panel-foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  border-top: 1px solid var(--ui-border-soft);
}
.ed-foot-hint { font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }

.ed-status {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  height: 32px;
  padding: 0 16px;
  border-top: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}
.ed-status-dot { width: 8px; height: 8px; border-radius: 999px; background: var(--ui-success); }
.ed-status-sep { color: var(--ui-border); }
</style>
