<!--
  用途：参数生成类页面的整页样板——页头（返回 / 宋体标题 / 副标题 / 应用与重新生成）+ 左侧参数分区 + 右侧同源大预览 + 指标行。
  何时照抄：新建或迁移“左边调参数、右边看预览、最后应用”的生成器页面时整页照抄；纯表单页或只读页不要抄它。
  必用：Button、Input（../../components/ui/button、../../components/ui/input）、Icon（../../components/Icon.vue）；token --ui-background / --ui-card / --ui-field / --ui-border / --ui-border-soft / --ui-primary / --ui-primary-foreground / --ui-muted-foreground / --ui-row-explicit，圆角与阴影走 tailwind.css 的 --radius-* / --shadow-*；字号仅 20（宋体页标题）/ 15 / 13 / 12。
  尺寸与间距：页头 padding 12px 24px；左侧栏宽 288px、padding 16px；右侧舞台 padding 16px；参数行高 32px；间距全取 4 的倍数；圆角走 --radius-md / --radius-lg；可点区 ≥ 28×28。
  能放：页头返回与标题、参数预设、参数输入（Input 或 Button 分段选择）、命名选项、应用方式、底部说明、同源大预览占位、预览说明、指标格、占位回执。
  不能放：真实生成算法、store / undo 写入、业务组件（GalaxyWorkshop 等）、canvas 绘制、硬编码 hex、10–11px 字号、把“重新生成 / 应用”做成点了就偷偷写盘。
  禁改：页头 → 左参数 / 右预览的两栏结构；预览区必须是大面积主体且与指标在同一右栏；输入只用 Input 或 Button 分段，不引入原生 select；所有按钮必须带文字名字。
  可换：标题、副标题、预设名与提示、参数字段、命名文案、应用方式文案、预览占位图形、指标标签与数值；换字段时保留行高 32px 与 4px 间距。
  参照真模块：src/renderer/src/components/GalaxyWorkshop.vue（只借结构；借 1-160 行的页头、左参数分区、右同源大预览、预览说明与指标行，以及“重新生成 / 应用”槽位；不借 generateGalaxy / toSiTianEntities / store / undo 写入、canvas 绘制、旧 CSS / 硬编码色；浅色已按本页复验）。
-->
<template>
  <div class="gw" data-showroom-block="generator">
    <header class="gw-head">
      <div class="gw-head-left">
        <Button variant="ghost" size="xs" class="gw-back" title="占位样例：返回星图" @click="placeholder('返回星图')">
          <Icon name="chevron-left" :size="14" />
          <span>返回星图</span>
        </Button>
        <span class="gw-rule" aria-hidden="true"></span>
        <div class="gw-title-group">
          <h2 class="gw-title">星图工坊</h2>
          <p class="gw-sub">示例世界 · 星图参数与同源预览</p>
        </div>
      </div>
      <div class="gw-head-actions">
        <span class="gw-status">占位样例 · 不写项目</span>
        <Button variant="outline" size="sm" title="占位样例：只重画预览，不写项目" @click="regenerate">
          <Icon name="refresh-cw" :size="14" />
          <span>重新生成</span>
        </Button>
        <Button variant="default" size="sm" title="占位样例：应用参数，不写项目" @click="apply">
          <Icon name="check" :size="14" />
          <span>应用参数</span>
        </Button>
      </div>
    </header>

    <div class="gw-body">
      <aside class="gw-params" aria-label="星图参数">
        <section class="gw-section">
          <h3 class="gw-section-title">预设</h3>
          <div class="gw-presets" role="group" aria-label="预设">
            <Button
              v-for="p in presets"
              :key="p.key"
              :variant="activePreset === p.key ? 'default' : 'outline'"
              size="sm"
              class="gw-preset"
              :class="{ 'is-active': activePreset === p.key }"
              :title="`预设 ${p.key}：${p.name} · ${p.hint} · ${p.detail}`"
              @click="applyPreset(p.key)"
            >
              <b>{{ p.name }}</b>
              <em>{{ p.hint }}</em>
            </Button>
          </div>
        </section>

        <section class="gw-section">
          <h3 class="gw-section-title">星图参数</h3>
          <div class="gw-fields">
            <label class="gw-row">
              <span class="gw-label">种子</span>
              <Input class="gw-input px-3" type="number" :value="form.seed" @input="setNumber('seed', $event, 1)" />
            </label>
            <label class="gw-row">
              <span class="gw-label">恒星数</span>
              <Input class="gw-input px-3" type="number" :value="form.nodeCount" @input="setNumber('nodeCount', $event, 1)" />
            </label>
            <label class="gw-row">
              <span class="gw-label">星域数</span>
              <Input class="gw-input px-3" type="number" :value="form.clusterCount" @input="setNumber('clusterCount', $event, 1)" />
            </label>
            <div class="gw-row">
              <span class="gw-label">形态</span>
              <div class="gw-segment" role="group" aria-label="形态">
                <Button
                  v-for="s in shapes"
                  :key="s.value"
                  :variant="form.shape === s.value ? 'default' : 'outline'"
                  size="xs"
                  @click="setShape(s.value)"
                >{{ s.label }}</Button>
              </div>
            </div>
            <div class="gw-row">
              <span class="gw-label">连接规则</span>
              <div class="gw-segment" role="group" aria-label="连接规则">
                <Button
                  v-for="r in edgeRules"
                  :key="r.value"
                  :variant="form.edgeRule === r.value ? 'default' : 'outline'"
                  size="xs"
                  @click="setEdgeRule(r.value)"
                >{{ r.label }}</Button>
              </div>
            </div>
            <label class="gw-row">
              <span class="gw-label">度上限</span>
              <Input class="gw-input px-3" type="number" :value="form.edgeDegreeCap" @input="setNumber('edgeDegreeCap', $event, 1)" />
            </label>
          </div>
        </section>

        <section class="gw-section">
          <h3 class="gw-section-title">命名</h3>
          <div class="gw-fields">
            <div class="gw-row">
              <span class="gw-label">命名风格</span>
              <div class="gw-segment" role="group" aria-label="命名风格">
                <Button
                  v-for="n in namingStyles"
                  :key="n.value"
                  :variant="form.namingStyle === n.value ? 'default' : 'outline'"
                  size="xs"
                  @click="form.namingStyle = n.value"
                >{{ n.label }}</Button>
              </div>
            </div>
            <label class="gw-row">
              <span class="gw-label">前缀</span>
              <Input class="gw-input px-3" type="text" :value="form.namePrefix" placeholder="例如：星海" @input="setText('namePrefix', $event)" />
            </label>
          </div>
        </section>

        <section class="gw-section">
          <h3 class="gw-section-title">落到现有世界</h3>
          <div class="gw-apply-options" role="group" aria-label="应用方式">
            <Button
              variant="outline"
              size="xs"
              :class="{ 'is-selected': applyMode === 'replace' }"
              :aria-pressed="applyMode === 'replace'"
              @click="applyMode = 'replace'"
            >替换生成部分</Button>
            <Button
              variant="outline"
              size="xs"
              :class="{ 'is-selected': applyMode === 'append' }"
              :aria-pressed="applyMode === 'append'"
              @click="applyMode = 'append'"
            >追加到现有星图</Button>
          </div>
          <p class="gw-hint">占位选项：只改本页的选中态，不读世界、不写入任何项目。</p>
        </section>

        <p class="gw-foot">预览只在内存里陈列，不改项目、不进撤销；点“应用参数”也只在本页显示占位回执。</p>
      </aside>

      <section class="gw-stage" aria-label="预览与指标">
        <div class="gw-preview-wrap">
          <div class="gw-preview">
            <div class="gw-preview-top">
              <span class="gw-chip">候选底稿</span>
              <span class="gw-chip gw-chip-soft">种子 {{ form.seed }} · 预设 {{ activePreset || '自定义' }}</span>
            </div>

            <svg class="gw-map" viewBox="0 0 100 62" preserveAspectRatio="xMidYMid slice" role="img" aria-label="星图预览占位">
              <ellipse class="gw-nebula" cx="36" cy="23" rx="26" ry="14" />
              <ellipse class="gw-nebula gw-nebula-soft" cx="68" cy="36" rx="22" ry="12" />
              <ellipse class="gw-domain" cx="50" cy="31" rx="42" ry="23" />
              <ellipse class="gw-domain gw-domain-inner" cx="50" cy="31" rx="25" ry="13" />
              <path class="gw-arm" d="M 20 36 C 32 18, 56 12, 76 22" />
              <path class="gw-arm gw-arm-soft" d="M 28 42 C 43 30, 62 30, 78 39" />
              <path class="gw-lane" d="M 22 30 L 34 24 L 46 32 L 58 23 L 72 28" />
              <path class="gw-lane gw-lane-soft" d="M 34 24 L 40 38 L 58 23" />
              <path class="gw-lane gw-lane-soft" d="M 46 32 L 58 42 L 72 28" />
              <circle class="gw-core" cx="50" cy="31" r="5" />
              <circle
                v-for="(s, i) in stars"
                :key="i"
                :cx="s.x"
                :cy="s.y"
                :r="s.r"
                :class="s.bright ? 'gw-star gw-star-bright' : 'gw-star'"
              />
            </svg>

            <div class="gw-preview-foot">
              <span class="gw-chip gw-chip-soft">占位预览 · 不调用星图生成器与导出</span>
            </div>
          </div>
          <div class="gw-caption">
            <span>候选底稿 · 种子 {{ form.seed }} · 预设 {{ activePreset || '自定义' }}</span>
            <span>占位预览：不接 generateGalaxy / store</span>
          </div>
        </div>

        <div class="gw-metrics" role="group" aria-label="预览指标">
          <div v-for="m in metrics" :key="m.label" class="gw-metric">
            <span class="gw-metric-label">{{ m.label }}</span>
            <b class="gw-metric-value">{{ m.value }}</b>
          </div>
        </div>

        <p class="gw-msg" role="status">{{ notice }}</p>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue';
import Icon from '../../components/Icon.vue';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';

defineProps({
  theme: { type: String, default: 'dark' },
});

const presets = [
  { key: 'A', name: '群星', hint: '120 星', detail: '4 域', nodeCount: 120, clusterCount: 4, shape: 'spiral', edgeRule: 'knn', edgeDegreeCap: 6 },
  { key: 'B', name: '小型', hint: '30 星', detail: '1 域', nodeCount: 30, clusterCount: 1, shape: 'disc', edgeRule: 'knn', edgeDegreeCap: 4 },
  { key: 'C', name: '稠密', hint: '300 星', detail: '8 域', nodeCount: 300, clusterCount: 8, shape: 'ring', edgeRule: 'degree', edgeDegreeCap: 8 },
];
const shapes = [
  { value: 'spiral', label: '旋涡' },
  { value: 'disc', label: '盘状' },
  { value: 'ring', label: '环带' },
];
const edgeRules = [
  { value: 'knn', label: '近邻' },
  { value: 'degree', label: '平面图' },
];
const namingStyles = [
  { value: 'cn', label: '古风' },
  { value: 'translit', label: '音译' },
  { value: 'prefix', label: '前缀' },
];

const form = reactive({
  seed: 2407,
  nodeCount: 120,
  clusterCount: 4,
  shape: 'spiral',
  edgeRule: 'knn',
  edgeDegreeCap: 6,
  namingStyle: 'cn',
  namePrefix: '',
});
const activePreset = ref('A');
const applyMode = ref('replace');
const notice = ref('占位样例：只改本页参数与预览，不连接真实数据');

const metrics = computed(() => [
  { label: '恒星数', value: form.nodeCount },
  { label: '星域数', value: form.clusterCount },
  { label: '度上限', value: form.edgeDegreeCap },
  { label: '应用方式', value: applyMode.value === 'replace' ? '替换' : '追加' },
]);

const stars = Array.from({ length: 54 }, (_, i) => {
  const angle = i * 2.3999632297;
  const radius = Math.sqrt((i + 1) / 54) * 40;
  const bright = i % 7 === 0 || i % 11 === 0;
  return {
    x: Number((50 + Math.cos(angle) * radius).toFixed(2)),
    y: Number((31 + Math.sin(angle) * radius * 0.58).toFixed(2)),
    r: bright ? 1.2 : i % 3 === 0 ? 0.8 : 0.55,
    bright,
  };
});

function setNumber(key, event, min = 1) {
  const raw = event && event.target ? event.target.value : '';
  const n = raw === '' ? min : Number(raw);
  form[key] = Number.isFinite(n) ? Math.max(min, Math.round(n)) : min;
}

function setText(key, event) {
  form[key] = event && event.target ? String(event.target.value) : '';
}

function applyPreset(key) {
  const p = presets.find((x) => x.key === key);
  if (!p) return;
  Object.assign(form, {
    nodeCount: p.nodeCount,
    clusterCount: p.clusterCount,
    shape: p.shape,
    edgeRule: p.edgeRule,
    edgeDegreeCap: p.edgeDegreeCap,
  });
  activePreset.value = key;
  notice.value = `已切到预设 ${key}（仅演示，不跑生成算法）`;
}

function setShape(value) {
  form.shape = value;
  activePreset.value = '';
  notice.value = `形态：${shapes.find((s) => s.value === value)?.label || value}（占位）`;
}

function setEdgeRule(value) {
  form.edgeRule = value;
  activePreset.value = '';
  notice.value = `连接规则：${edgeRules.find((r) => r.value === value)?.label || value}（占位）`;
}

function regenerate() {
  form.seed = Number(form.seed) + 1;
  notice.value = '重新生成：种子 +1（仅演示，不调用星图生成器）';
}

function apply() {
  notice.value = '应用占位：本页不接 store、不写入项目';
}

function placeholder(label) {
  notice.value = `占位样例：${label}`;
}
</script>

<style scoped>
.gw {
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

.gw-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 24px;
  border-bottom: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
}
.gw-head-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.gw-back { flex: none; padding-left: 4px; padding-right: 8px; color: var(--ui-muted-foreground); }
.gw-rule { flex: none; width: 2px; height: 36px; border-radius: 2px; background: var(--ui-primary); }
.gw-title-group { min-width: 0; }
.gw-title {
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.02em;
  color: var(--ui-foreground);
}
.gw-sub { margin: 4px 0 0; font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }
.gw-head-actions { display: flex; flex: none; align-items: center; gap: 8px; }
.gw-status {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-background);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  white-space: nowrap;
}

.gw-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}

.gw-params {
  display: flex;
  flex: 0 0 288px;
  flex-direction: column;
  gap: 8px;
  width: 288px;
  padding: 16px;
  overflow: hidden;
  border-right: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
}
.gw-section { min-width: 0; }
.gw-section + .gw-section { padding-top: 8px; border-top: 1px solid var(--ui-border-soft); }
.gw-section-title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ui-foreground);
}
.gw-presets { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.gw-preset {
  height: 44px;
  flex-direction: column;
  gap: 0;
  align-items: flex-start;
  justify-content: center;
  padding: 4px 8px;
  white-space: normal;
  text-align: left;
}
.gw-preset b { font-size: 13px; font-weight: 600; line-height: 1.3; }
.gw-preset em { font-size: 12px; font-style: normal; line-height: 1.3; }
.gw-fields { display: flex; flex-direction: column; gap: 8px; }
.gw-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; }
.gw-label { flex: none; font-size: 13px; line-height: 1.5; color: var(--ui-foreground); white-space: nowrap; }
.gw-input { flex: 0 0 128px; width: 128px; text-align: right; }
.gw-segment { display: flex; flex: 1 1 auto; justify-content: flex-end; gap: 4px; min-width: 0; }
.gw-apply-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
.gw-apply-options :deep(button) { width: 100%; }
.gw-apply-options .is-selected {
  border-color: var(--ui-primary);
  background: var(--ui-muted);
  color: var(--ui-primary);
}
.gw-hint { margin: 8px 0 0; font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }
.gw-foot {
  margin: auto 0 0;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border-soft);
  font-size: 12px;
  line-height: 1.65;
  color: var(--ui-muted-foreground);
}

.gw-stage {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  min-height: 0;
  padding: 16px;
}
.gw-preview-wrap { display: flex; flex: 1 1 auto; flex-direction: column; gap: 8px; min-height: 0; }
.gw-preview {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  background:
    radial-gradient(ellipse at 50% 45%, var(--ui-row-explicit), transparent 62%),
    var(--ui-field);
  box-shadow: var(--shadow-sm);
}
.gw-map { position: absolute; inset: 0; width: 100%; height: 100%; }
.gw-preview-top {
  position: absolute;
  top: 12px;
  right: 12px;
  left: 12px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.gw-preview-foot { position: absolute; right: 12px; bottom: 12px; z-index: 2; }
.gw-chip {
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
.gw-chip-soft { background: var(--ui-background); color: var(--ui-muted-foreground); }
.gw-nebula { fill: var(--ui-row-explicit); }
.gw-nebula-soft { fill: var(--ui-muted); opacity: 0.45; }
.gw-domain { fill: none; stroke: var(--ui-border); stroke-width: 0.25; stroke-dasharray: 1 1; }
.gw-domain-inner { stroke: var(--ui-border-soft); }
.gw-arm { fill: none; stroke: var(--ui-primary); stroke-width: 0.34; stroke-linecap: round; opacity: 0.5; }
.gw-arm-soft { stroke: var(--ui-info); stroke-width: 0.24; opacity: 0.45; }
.gw-lane { fill: none; stroke: var(--ui-info); stroke-width: 0.24; stroke-linecap: round; stroke-linejoin: round; opacity: 0.7; }
.gw-lane-soft { stroke: var(--ui-border); stroke-dasharray: 0.8 0.8; opacity: 0.9; }
.gw-core { fill: var(--ui-primary); opacity: 0.22; }
.gw-star { fill: var(--ui-muted-foreground); }
.gw-star-bright { fill: var(--ui-primary); }

.gw-caption {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
}
.gw-metrics {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.gw-metric {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-card);
}
.gw-metric-label { font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); }
.gw-metric-value { font-size: 15px; font-weight: 600; line-height: 1.4; color: var(--ui-foreground); font-variant-numeric: tabular-nums; }
.gw-msg {
  flex-shrink: 0;
  min-height: 20px;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}
</style>
