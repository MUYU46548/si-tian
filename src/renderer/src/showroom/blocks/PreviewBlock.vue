<!--
  用途：只读查看类页面的整页样板——页头（返回 / 宋体标题 / 提示 / 只读动作）+ 流内视图动作条 + 只读大画布 + 底栏。
  何时照抄：新建或迁移“看 / 浏览为主、不直接改数据”的页面时整页照抄；编辑页不要抄它。
  必用：Button（../../components/ui/button）、Icon（../../components/Icon.vue）；token --ui-background / --ui-card / --ui-field / --ui-border / --ui-border-soft / --ui-primary / --ui-muted-foreground / --ui-success / --ui-row-explicit，圆角与阴影走 tailwind.css 的 --radius-* / --shadow-*；class 用语义 token 类；字号仅 20（宋体页标题）/ 15 / 13 / 12。
  尺寸与间距：页头 padding 12px 24px；动作条 padding 8px 24px；画布区 padding 16px 24px；间距全取 4 的倍数；圆角走 --radius-md / --radius-lg；可点区 ≥ 28×28。
  能放：返回按钮、页标题、提示行、只读状态徽标、标题右侧的只读动作、文档流内的视图动作条、只读画布占位、底栏状态文字。
  不能放：编辑工具条、真实文件操作、store / undo / 业务数据、业务组件（PlanetMap 等）、硬编码 hex、10–11px 字号、浮在画布上的动作条。
  禁改：页头“返回 + 标题/提示 → 右侧动作 → 下方动作条”的顺序；动作条必须在文档流内不可绝对定位；颜色只用语义 token；提示行必须写在页头里。
  可换：标题、提示、动作条按钮文案、画布占位图形、底栏状态文字；换按钮时保留 Button 的 variant / size 与 ≥ 28px 点击区。
  参照真模块：src/renderer/src/components/PlanetMap.vue（只借结构；借 1-54 行的非编辑浏览态：map-header 的返回 / 标题 / 提示 / 右侧动作，以及 in-flow 的 view-actions 五个动作槽位；不借 57 行起的编辑工具条、画布绘制、业务事件、旧 class / CSS 与硬编码色；浅色已按本页复验）。
-->
<template>
  <div class="pv" data-showroom-block="preview">
    <header class="pv-head">
      <div class="pv-head-main">
        <div class="pv-title-row">
          <Button variant="ghost" size="xs" class="pv-back" title="占位样例：返回上一级" @click="placeholder('返回')">
            <Icon name="chevron-left" :size="14" />
            <span>返回</span>
          </Button>
          <span class="pv-rule" aria-hidden="true"></span>
          <div class="pv-title-group">
            <h2 class="pv-title">霜潮星 · 行星地图</h2>
            <p class="pv-hint">点击地形块选中 · 点击地点查看详情 · 滚动缩放 · 拖拽平移</p>
          </div>
        </div>
      </div>
      <div class="pv-head-actions">
        <span class="pv-readonly">
          <Icon name="lock" :size="12" />
          <span>只读预览</span>
        </span>
        <Button variant="secondary" size="sm" title="占位样例：采用自动区域" @click="placeholder('采用自动区域')">
          <Icon name="sparkles" :size="14" />
          <span>采用自动区域 (2)</span>
        </Button>
        <Button variant="default" size="sm" title="占位样例：进入编辑模式" @click="placeholder('编辑地图')">
          <Icon name="pencil" :size="14" />
          <span>编辑地图</span>
        </Button>
      </div>
    </header>

    <div class="pv-actions" role="group" aria-label="视图动作条">
      <span class="pv-actions-label">视图动作</span>
      <Button variant="secondary" size="sm" title="占位样例：地点簇" @click="placeholder('地点簇')">
        <Icon name="folder-open" :size="14" />
        <span>地点簇</span>
      </Button>
      <Button variant="outline" size="sm" title="占位样例：对象列表" @click="placeholder('对象列表')">
        <Icon name="list" :size="14" />
        <span>对象</span>
      </Button>
      <Button variant="outline" size="sm" title="占位样例：地图快照" @click="placeholder('地图快照')">
        <Icon name="camera" :size="14" />
        <span>快照</span>
      </Button>
      <Button variant="outline" size="sm" title="占位样例：导出全图" @click="placeholder('导出全图')">
        <Icon name="export" :size="14" />
        <span>导出全图</span>
      </Button>
      <Button variant="outline" size="sm" title="占位样例：导出 SVG" @click="placeholder('导出 SVG')">
        <Icon name="layers" :size="14" />
        <span>导出 SVG</span>
      </Button>
      <span class="pv-actions-hint">动作只做占位样例，不接真实文件操作</span>
    </div>

    <section class="pv-canvas-wrap" aria-label="只读画布占位">
      <div class="pv-canvas">
        <div class="pv-canvas-chips">
          <span class="pv-chip"><Icon name="eye" :size="12" /> 只读画布</span>
          <span class="pv-chip">示例图层 · 地形</span>
        </div>

        <svg class="pv-map" viewBox="0 0 960 480" preserveAspectRatio="xMidYMid slice" role="img" aria-label="示例地图：只读浏览态">
          <defs>
            <pattern id="pv-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path class="pv-grid-line" d="M 48 0 L 0 0 0 48" />
            </pattern>
          </defs>
          <rect width="960" height="480" fill="url(#pv-grid)" />

          <g class="pv-contours" aria-hidden="true">
            <path d="M 52 92 C 132 36, 250 28, 322 72" />
            <path d="M 70 122 C 142 76, 236 66, 296 98" />
            <path d="M 688 392 C 780 402, 862 366, 902 306" />
            <path d="M 716 408 C 792 414, 846 388, 880 346" />
          </g>

          <path class="pv-island" d="M 786 154 C 814 142, 844 154, 848 178 C 852 200, 824 214, 802 206 C 780 198, 768 170, 786 154 Z" />

          <path class="pv-land" d="M 160 140 C 230 80, 330 72, 400 112 C 450 84, 530 92, 588 140 C 660 128, 742 176, 752 244 C 760 304, 706 352, 636 360 C 600 418, 500 430, 430 392 C 360 420, 282 404, 244 356 C 176 340, 128 286, 142 220 C 148 188, 150 162, 160 140 Z" />

          <g class="pv-provinces">
            <path class="pv-province" d="M 160 140 C 230 80, 330 72, 400 112 L 392 228 L 260 252 L 142 220 C 148 188, 150 162, 160 140 Z" />
            <path class="pv-province" d="M 400 112 C 450 84, 530 92, 588 140 L 570 248 L 392 228 Z" />
            <path class="pv-province" d="M 588 140 C 660 128, 742 176, 752 244 L 640 300 L 570 248 Z" />
            <path class="pv-province pv-province-on" d="M 260 252 L 392 228 L 570 248 L 640 300 L 636 360 C 600 418, 500 430, 430 392 L 330 420 L 318 322 Z" />
            <path class="pv-province" d="M 142 220 L 260 252 L 318 322 L 244 356 C 176 340, 128 286, 142 220 Z" />
            <path class="pv-province" d="M 640 300 L 752 244 C 760 304, 706 352, 636 360 Z" />
          </g>

          <path class="pv-river" d="M 454 118 C 470 162, 446 204, 480 236 C 510 264, 486 306, 510 352 C 520 370, 538 382, 552 398" />
          <path class="pv-river pv-river-thin" d="M 314 282 C 342 300, 362 330, 378 362" />
          <path class="pv-road" d="M 286 196 C 360 214, 438 196, 510 218 C 590 242, 650 212, 706 240" />

          <g class="pv-ridges" aria-hidden="true">
            <path d="M 224 164 L 242 132 L 260 164" />
            <path d="M 254 156 L 272 124 L 290 156" />
            <path d="M 590 250 L 608 218 L 626 250" />
            <path d="M 620 242 L 638 210 L 656 242" />
            <path d="M 360 332 L 376 304 L 392 332" />
          </g>

          <g class="pv-markers">
            <circle class="pv-marker" cx="286" cy="196" r="6" />
            <circle class="pv-marker" cx="510" cy="218" r="6" />
            <circle class="pv-marker pv-marker-destructive" cx="438" cy="286" r="6" />
            <circle class="pv-marker" cx="642" cy="312" r="6" />
            <circle class="pv-marker pv-marker-muted" cx="334" cy="176" r="4" />
            <circle class="pv-marker pv-marker-muted" cx="610" cy="188" r="4" />
          </g>

          <g class="pv-labels">
            <text class="pv-label" x="420" y="188">霜潮大陆</text>
            <text class="pv-label-sub" x="452" y="208">示例地名</text>
            <text class="pv-label-sub" x="300" y="184">北岬</text>
            <text class="pv-label-sub" x="522" y="208">镜湖</text>
            <text class="pv-label-sub" x="636" y="300">潮湾</text>
            <text class="pv-label-sub" x="456" y="340">岚原</text>
          </g>

          <g class="pv-compass" transform="translate(888 66)" aria-hidden="true">
            <circle r="24" />
            <path d="M 0 -18 L 4 -4 L 18 0 L 4 4 L 0 18 L -4 4 L -18 0 L -4 -4 Z" />
            <text class="pv-compass-label" x="18" y="-28">N</text>
          </g>
        </svg>

        <div class="pv-canvas-foot">
          <span class="pv-chip pv-chip-soft">只读画布 · 不接数据</span>
          <span class="pv-canvas-meta">示例选中：岚原（占位）</span>
        </div>
      </div>
    </section>

    <footer class="pv-status" role="status">
      <span class="pv-status-dot" aria-hidden="true"></span>
      <span>{{ notice }}</span>
      <span class="pv-status-spacer"></span>
      <span>示例项目 · 只读</span>
      <span class="pv-status-sep" aria-hidden="true">/</span>
      <span>缩放 100%</span>
    </footer>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import Icon from '../../components/Icon.vue';
import { Button } from '../../components/ui/button';

defineProps({
  theme: { type: String, default: 'dark' },
});

const notice = ref('只读浏览态 · 动作均为占位样例');

function placeholder(label) {
  notice.value = `占位样例：${label}（本页不接文件操作）`;
}
</script>

<style scoped>
.pv {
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

.pv-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 24px;
  border-bottom: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
}

.pv-head-main { min-width: 0; }
.pv-title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pv-back { flex: none; padding-left: 4px; padding-right: 8px; color: var(--ui-muted-foreground); }
.pv-rule {
  flex: none;
  width: 2px;
  height: 36px;
  border-radius: 2px;
  background: var(--ui-primary);
}
.pv-title-group { min-width: 0; }
.pv-title {
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.02em;
  color: var(--ui-foreground);
}
.pv-hint {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}
.pv-head-actions { display: flex; flex: none; align-items: center; gap: 8px; }
.pv-readonly {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-background);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}

.pv-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 8px 24px;
  border-bottom: 1px solid var(--ui-border-soft);
  background: var(--ui-background);
}
.pv-actions-label { margin-right: 4px; font-size: 12px; color: var(--ui-muted-foreground); }
.pv-actions-hint { margin-left: auto; font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }

.pv-canvas-wrap {
  flex: 1 1 auto;
  min-height: 0;
  padding: 16px 24px;
}
.pv-canvas {
  position: relative;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  background: var(--ui-field);
  box-shadow: var(--shadow-sm);
}
.pv-map { position: absolute; inset: 0; width: 100%; height: 100%; }
.pv-canvas-chips { position: absolute; top: 12px; left: 12px; z-index: 2; display: flex; gap: 8px; }
.pv-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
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
.pv-chip-soft { background: var(--ui-background); color: var(--ui-muted-foreground); }
.pv-canvas-foot {
  position: absolute;
  right: 12px;
  bottom: 12px;
  left: 12px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.pv-canvas-meta { font-size: 12px; color: var(--ui-muted-foreground); }

.pv-grid-line { fill: none; stroke: var(--ui-border-soft); stroke-width: 1; }
.pv-contours path { fill: none; stroke: var(--ui-border-soft); stroke-width: 1.5; stroke-dasharray: 4 8; }
.pv-land { fill: var(--ui-muted); stroke: var(--ui-border); stroke-width: 2; }
.pv-island { fill: var(--ui-muted); stroke: var(--ui-border); stroke-width: 2; }
.pv-province { fill: var(--ui-card); stroke: var(--ui-border-soft); stroke-width: 1.5; }
.pv-province-on { fill: var(--ui-row-explicit); stroke: var(--ui-primary); stroke-width: 2; }
.pv-river { fill: none; stroke: var(--ui-info); stroke-width: 3; stroke-linecap: round; }
.pv-river-thin { stroke-width: 2; opacity: 0.7; }
.pv-road { fill: none; stroke: var(--ui-warning); stroke-width: 2; stroke-dasharray: 8 8; stroke-linecap: round; }
.pv-ridges path { fill: none; stroke: var(--ui-muted-foreground); stroke-width: 1.5; opacity: 0.55; stroke-linejoin: round; }
.pv-marker { fill: var(--ui-primary); stroke: var(--ui-background); stroke-width: 2; }
.pv-marker-destructive { fill: var(--ui-destructive); }
.pv-marker-muted { fill: var(--ui-muted-foreground); }
.pv-label {
  fill: var(--ui-foreground);
  font-family: var(--ui-font-serif);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.08em;
}
.pv-label-sub { fill: var(--ui-muted-foreground); font-size: 12px; }
.pv-compass circle { fill: none; stroke: var(--ui-border); stroke-width: 1; }
.pv-compass path { fill: var(--ui-primary); opacity: 0.8; }
.pv-compass-label { fill: var(--ui-muted-foreground); font-size: 12px; }

.pv-status {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  height: 32px;
  padding: 0 24px;
  border-top: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}
.pv-status-dot { width: 8px; height: 8px; border-radius: 999px; background: var(--ui-success); }
.pv-status-spacer { flex: 1 1 auto; }
.pv-status-sep { color: var(--ui-border); }
</style>
