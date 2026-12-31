<template>
  <!--
    星图工坊（2026-12-27）：独立的“世界骨架生成台”页。
   · 左侧：预设 / 星图参数 / 命名 / 落到现有世界；
   · 右侧：与星图画布、导出同源的大预览（paintGalaxySky + paintDomainBorders +
     paintStar / paintStarIcons / paintStarLabels + sparsifyHyperlanes）+ 指标；
   · 候选只在内存里算（generateGalaxy → toSiTianEntities），不写 store、不进撤销；
     “用这张 / 重新生成”才走正式写口 store.generateWorldGalaxy（一条 undo）。
  -->
  <div class="gworkshop" data-testid="galaxy-workshop-page">
    <header class="gw-header">
      <div class="gw-header-left">
        <Button variant="ghost" size="xs" class="gw-back" data-testid="gworkshop-back" @click="$emit('close')">
          <Icon name="chevron-left" :size="14" /> 返回星图
        </Button>
        <h2 class="gw-title">星图工坊</h2>
        <span class="gw-sub" v-if="world">{{ world.name }}</span>
      </div>
      <div class="gw-header-actions">
        <span v-if="readOnly" class="gw-ro" data-testid="gworkshop-readonly">{{ readOnlyReason || '只读：打开或新建项目后才能写入' }}</span>
        <Button
          variant="ghost"
          size="xs"
          class="gw-btn"
          data-testid="gworkshop-reroll"
          title="换一个种子，其它参数不变（只重画内存预览）"
          @click="rollSeed"
        ><Icon name="refresh-cw" :size="14" /> 换一批</Button>
        <Button
          variant="default"
          size="xs"
          class="gw-btn gw-btn-primary"
          data-testid="gworkshop-apply"
          :disabled="applyBusy || readOnly || !preview"
          :title="applyTitle"
          @click="applyCandidate"
        >{{ applyLabel }}</Button>
      </div>
    </header>

    <div class="gw-body">
      <aside class="gw-params" data-testid="gworkshop-params" @wheel.stop>
        <section class="gw-section">
          <div class="gw-section-title">预设</div>
          <div class="gw-presets" role="group" aria-label="预设">
            <Button
              v-for="p in PRESETS"
              :key="p.key"
              variant="ghost"
              size="xs"
              class="gw-preset"
              :class="{ active: activePreset === p.key }"
              :data-testid="'gw-preset-' + p.key"
              :title="`预设 ${p.key}：${p.hint}`"
              @click="applyPreset(p.key)"
            >
              <b>{{ p.key }} · {{ p.name }}</b>
              <em>{{ p.hint }}</em>
            </Button>
          </div>
        </section>

        <section class="gw-section">
          <div class="gw-section-title">星图参数</div>
          <label class="gw-row" title="种子：同一个种子 + 同一组参数 = 同一张图；点“换一批”随机换种子">
            <span>种子</span>
            <input type="number" class="gw-input" data-testid="gw-seed" v-model.number="form.seed" />
          </label>
          <label class="gw-row" title="恒星数：生成的恒星系数量（1–2000）">
            <span>恒星数</span>
            <input type="number" class="gw-input" min="1" max="2000" data-testid="gw-node-count" v-model.number="form.nodeCount" />
          </label>
          <label class="gw-row" title="星域数：星域（行政区）的数量 —— 星域和势力是两回事">
            <span>星域数</span>
            <input type="number" class="gw-input" min="1" :max="form.nodeCount" data-testid="gw-cluster-count" v-model.number="form.clusterCount" />
          </label>
          <label class="gw-row" title="势力数：把恒星分到几个势力下（默认 8，可调）；无主恒星不染色">
            <span>势力数</span>
            <input type="number" class="gw-input" min="1" :max="form.nodeCount" data-testid="gw-faction-count" v-model.number="form.factionCount" />
          </label>
          <label class="gw-row" title="形态：银河的形状（群星 10 种形态 + 盘状）">
            <span>形态</span>
            <select class="gw-input" data-testid="gw-shape" :value="shapeChoice" @change="onShapeChoice">
              <option v-if="!shapeChoice" value="">自定义（{{ form.arms }} 臂）</option>
              <option v-for="c in SHAPE_CHOICES" :key="c.key" :value="c.key">{{ c.label }}</option>
              <option value="disc">盘状</option>
            </select>
          </label>
          <label class="gw-row" v-if="form.shape === 'spiral'" title="旋臂数：旋臂的条数（只对旋涡形态有效）">
            <span>旋臂数</span>
            <input type="number" class="gw-input" min="1" max="6" data-testid="gw-arms" v-model.number="form.arms" />
          </label>
          <label class="gw-row" title="连接规则：近邻 = 每颗星连最近的几颗；平面图 = 连线不交叉（更慢）">
            <span>连接规则</span>
            <select class="gw-input" data-testid="gw-edge-rule" v-model="form.edgeRule">
              <option value="knn">近邻</option>
              <option value="degree">平面图</option>
            </select>
          </label>
          <label class="gw-row" title="度上限：一颗星最多连出去几条航道">
            <span>度上限</span>
            <input type="number" class="gw-input" min="1" max="32" data-testid="gw-degree-cap" v-model.number="form.edgeDegreeCap" />
          </label>
          <label class="gw-row gw-row-density" title="航道密度：在基础连线上乘倍率；勾“满载 Full”= 不限密度">
            <span>航道密度</span>
            <input type="range" class="gw-range" min="0.5" max="2.75" step="0.25" data-testid="gw-edge-density"
                   :value="densityValue" :disabled="form.edgeDensity === 'full'" @input="onDensityInput" />
            <b class="gw-density-val" data-testid="gw-edge-density-val">{{ densityLabel }}</b>
          </label>
          <label class="gw-check">
            <input type="checkbox" data-testid="gw-edge-density-full" :checked="form.edgeDensity === 'full'" @change="onDensityFull" />
            <span>满载 Full（不按倍率限密度）</span>
          </label>
          <label class="gw-row" title="星域散布：星域中心离开银河核心的总铺开程度">
            <span>星域散布</span>
            <input type="number" class="gw-input" min="1" data-testid="gw-cluster-spread" v-model.number="form.clusterSpread" />
          </label>
          <label class="gw-row" title="最小间距：恒星之间至少隔多远（世界单位）">
            <span>最小间距</span>
            <input type="number" class="gw-input" min="1" data-testid="gw-min-distance" v-model.number="form.minDistance" />
          </label>
          <label class="gw-row" title="边距：星图外圈留白（世界单位）">
            <span>边距</span>
            <input type="number" class="gw-input" min="0" data-testid="gw-margin" v-model.number="form.margin" />
          </label>
        </section>

        <section class="gw-section">
          <div class="gw-section-title">命名</div>
          <label class="gw-row" title="命名风格：生成出来的星域 / 恒星 / 行星叫什么名字">
            <span>命名风格</span>
            <select class="gw-input" data-testid="gw-naming-style" v-model="form.namingStyle">
              <option value="cn">中文古风</option>
              <option value="translit">西式音译</option>
              <option value="prefix">自填前缀</option>
            </select>
          </label>
          <label class="gw-row" v-if="form.namingStyle === 'prefix'">
            <span>前缀</span>
            <input
              type="text"
              class="gw-input"
              data-testid="gw-name-prefix"
              v-model.trim="form.namePrefix"
              placeholder="例如：星海"
              maxlength="12"
            />
          </label>
          <p class="gw-hint">行星名保持“主星 / Ⅰ Ⅱ Ⅲ”格式；生成的名字都可以在星图里手改。</p>
        </section>

        <section class="gw-section">
          <div class="gw-section-title">落到现有世界</div>
          <label class="gw-radio">
            <input type="radio" value="replace" v-model="applyMode" :disabled="readOnly" />
            <span>只替换生成器生成的部分<em>手建节点、手改属性、锁定节点不动</em></span>
          </label>
          <label class="gw-radio">
            <input type="radio" value="append" v-model="applyMode" :disabled="readOnly" />
            <span>追加到现有星图<em>和已有星域叠在一起</em></span>
          </label>
        </section>

        <!-- 重生成前的差异摘要（2026-12-29 · G1）：数字来自 store.previewWorldGalaxy（与写入同一段计算） -->
        <section class="gw-section" v-if="hasWorldGen && diff" data-testid="gw-diff-section">
          <div class="gw-section-title">{{ applyMode === 'replace' ? '这次重新生成会' : '这次追加会' }}</div>
          <div class="gw-diff" data-testid="gw-diff-summary">
            <template v-if="applyMode === 'replace'">
              <span>替换 <b>{{ diff.replaced }}</b> 个生成物</span>
              <span>带回 <b>{{ diff.mergedEdits }}</b> 个手改</span>
              <span>保留 <b>{{ diff.keptLocked }}</b> 个锁定</span>
              <span>新生成 <b>{{ diff.added }}</b> 个节点</span>
              <span v-if="diff.keptManual">手建保留 <b>{{ diff.keptManual }}</b></span>
            </template>
            <template v-else>
              <span>追加 <b>{{ diff.added }}</b> 个节点（旧节点一律不动）</span>
            </template>
          </div>
          <p v-if="worldGenVersion && worldGenVersion !== GEN_VERSION" class="gw-hint" data-testid="gw-gen-version">
            上次由生成器 v{{ worldGenVersion }} 生成，当前 v{{ GEN_VERSION }}（重新生成会按当前版本出图）
          </p>
        </section>

        <p class="gw-foot">预览只在内存里算，不改项目、不进撤销；点“用这张”才写入（一次撤销可撤回）。</p>
        <p v-if="applyMsg" class="gw-apply-msg" data-testid="gworkshop-apply-msg">{{ applyMsg }}</p>
      </aside>

      <section class="gw-stage">
        <div class="gw-preview-wrap">
          <div
            class="gw-preview"
            :class="{ zoomed: viewZoom > 1 }"
            ref="previewBox"
            @wheel.prevent="onPreviewWheel"
            @pointerdown="onPreviewPointerDown"
          >
            <canvas ref="previewCanvas" data-testid="gw-preview-canvas"></canvas>
            <div class="gw-zoom-ctl" data-testid="gw-zoom-ctl">
              <Button variant="ghost" size="xs" data-testid="gw-zoom-out" title="缩小" @click="zoomBy(1 / 1.25)">−</Button>
              <span data-testid="gw-zoom-pct">{{ zoomPct }}%</span>
              <Button variant="ghost" size="xs" data-testid="gw-zoom-in" title="放大" @click="zoomBy(1.25)">＋</Button>
              <Button variant="ghost" size="xs" data-testid="gw-zoom-reset" title="回到适配窗口" @click="resetZoom">适配</Button>
            </div>
            <div v-if="errorMsg" class="gw-preview-error" data-testid="gw-preview-error">
              <b>这组参数暂时生成不出星图</b>
              <span>{{ errorMsg }}</span>
            </div>
          </div>
          <div class="gw-caption">
            <span>预览 · 种子 {{ previewSeed }} · 预设 {{ activePreset || '自定义' }}{{ hasWorldGen ? ' · 沿用上次生成参数' : '' }}</span>
            <span v-if="preview">与星图 / 导出同一套画法 · 滚轮缩放 · 放大后按住拖动平移</span>
          </div>
        </div>
        <div class="gw-metrics" data-testid="gw-metrics">
          <div v-for="m in metricCells" :key="m.label" class="gw-metric">
            <span class="gw-metric-label">{{ m.label }}</span>
            <b class="gw-metric-value">{{ m.value }}</b>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, shallowRef, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';
import { generateGalaxy, presetParams, toSiTianEntities, GEN_VERSION, GEN_SHAPE_CHOICES, shapeChoiceKey } from '../galaxy/generator';
import {
  layoutDomains, layoutGalaxies, factionBorders, galaxyFrame,
  sparsifyHyperlanes, hyperlaneColor, hyperlaneStroke,
} from '../utils/galaxyLayout';
import { paintGalaxySky, paintGalaxyNebulas, skySeedFor } from '../galaxy/sky';
import { paintFactionTerritories, factionLabelBoxes } from '../galaxy/domainPaint';
import { paintStar, starTypeBySystemMap } from '../galaxy/starArt';
import { paintStarIcons } from '../galaxy/starIcons';
import { collectStarLabels, cullStarLabels, paintStarLabels } from '../galaxy/labels';
import { targetMatches } from '../utils/eventTarget';

const props = defineProps({
  world: { type: Object, default: null },
  readOnly: { type: Boolean, default: false },
  readOnlyReason: { type: String, default: '' },
});
const emit = defineEmits(['close', 'applied']);
const store = useGeodataStore();

const PRESETS = [
  { key: 'A', name: '群星', hint: '120 星 · 4 域' },
  { key: 'B', name: '小型', hint: '30 星 · 1 域' },
  { key: 'C', name: '稠密', hint: '300 星 · 8 域' },
  { key: 'D', name: '千星', hint: '1000 星 · 12 域' },
];

// 群星口径 10 种形态（椭圆 / 2·3·4·6 臂旋涡 / 环带 / 棒旋 / 星爆 / 车轮 / 轮辐）+ 司天自带盘状
const SHAPE_CHOICES = GEN_SHAPE_CHOICES;
const shapeChoice = computed(() => shapeChoiceKey(form.shape, form.arms));
function onShapeChoice(e) {
  const key = String((e && e.target && e.target.value) || '');
  if (!key) return;
  if (key === 'disc') { form.shape = 'disc'; return; }
  const c = SHAPE_CHOICES.find((x) => x.key === key);
  if (!c) return;
  form.shape = c.shape;
  if (c.arms) form.arms = c.arms;
}

// 航道密度（G4 · 群星 0.5×–2.75×–Full）：滑杆 0.5~2.75 + “满载 Full” 勾选
const densityValue = computed(() => (form.edgeDensity === 'full' ? 2.75 : (Number(form.edgeDensity) || 1)));
const densityLabel = computed(() => (form.edgeDensity === 'full' ? 'Full' : (Number(form.edgeDensity) || 1) + '×'));
function onDensityInput(e) { form.edgeDensity = Number(e && e.target && e.target.value); }
function onDensityFull(e) { form.edgeDensity = e && e.target && e.target.checked ? 'full' : 1; }

// 表单初始：世界节点上有 genParams（上次生成落库的）就回显它，没有才用预设 A。
// 命名两项（namingStyle / namePrefix）也是 genParams 的一部分。
function initialForm() {
  const base = { ...presetParams('A'), namingStyle: 'cn', namePrefix: '' };
  const gp = props.world && props.world.genParams;
  if (gp && typeof gp === 'object') {
    for (const k of Object.keys(base)) {
      if (gp[k] !== undefined && gp[k] !== null) base[k] = gp[k];
    }
  }
  return base;
}
const form = reactive(initialForm());
const applyMode = ref('replace');
const worldGenVersion = computed(() => (props.world && props.world.genParams && props.world.genParams.genVersion) || null);

const activePreset = computed(() => {
  for (const p of PRESETS) {
    const q = presetParams(p.key);
    if (q.nodeCount === form.nodeCount && q.clusterCount === form.clusterCount
      && q.factionCount === form.factionCount
      && q.shape === form.shape && q.edgeRule === form.edgeRule
      && q.edgeDegreeCap === form.edgeDegreeCap
      && (q.edgeDensity ?? 1) === (form.edgeDensity ?? 1)) return p.key;
  }
  return '';
});

function applyPreset(key) {
  const p = presetParams(key);
  Object.assign(form, p, { namingStyle: form.namingStyle, namePrefix: form.namePrefix });
}

function rollSeed() {
  form.seed = Math.floor(Math.random() * 2147483647);
}

// ── 内存候选：generateGalaxy → toSiTianEntities（不写 store / 不进 undo）──
const preview = shallowRef(null);
const errorMsg = ref('');
const previewCanvas = ref(null);
const previewBox = ref(null);
let regenTimer = null;

// ── 预览缩放 / 平移（2026-12-29 · G1：大图能看清）─────────────────────────────
// 视图变换只加在“世界 → 预览像素”的映射上（fit 比例 × viewZoom + 平移量）：
// 布局 / 领土场 / 画法与画布完全同源，缩放不改任何世界坐标。
const viewZoom = ref(1);
const viewPan = reactive({ x: 0, y: 0 });
const zoomPct = computed(() => Math.round(viewZoom.value * 100));
let lastMetrics = null;   // 最近一次 drawPreview 的 fit 参数（缩放中心用的锚）
let panDrag = null;

function scheduleRegenerate() {
  if (regenTimer) clearTimeout(regenTimer);
  regenTimer = setTimeout(regenerate, 120);
}

function buildParams() {
  return {
    seed: Number.isFinite(form.seed) ? Math.trunc(form.seed) : form.seed,
    nodeCount: form.nodeCount,
    clusterCount: form.clusterCount,
    shape: form.shape,
    arms: form.arms,
    edgeRule: form.edgeRule,
    edgeDegreeCap: form.edgeDegreeCap,
    edgeDensity: form.edgeDensity,
    clusterSpread: form.clusterSpread,
    minDistance: form.minDistance,
    margin: form.margin,
    factionCount: form.factionCount,
    namingStyle: form.namingStyle,
    namePrefix: form.namePrefix,
  };
}

function regenerate() {
  // 参数变了 → 预览回到适配窗口（缩放在换图后没有意义）
  viewZoom.value = 1;
  viewPan.x = 0;
  viewPan.y = 0;
  try {
    // 命名（中文古风 / 西式音译 / 自填前缀）由生成器内部按风格起名；这里只把选择传进去
    const gen = generateGalaxy(buildParams());
    const ent = toSiTianEntities(gen, {
      worldId: (props.world && props.world.id) || 'preview_world',
      idPrefix: 'cand_' + gen.params.seed,
    });
    preview.value = { gen, ent };
    errorMsg.value = '';
  } catch (e) {
    preview.value = null;
    errorMsg.value = (e && e.message) || '参数非法';
  }
  updateDiff();
  nextTick(drawPreview);
}

// ── 差异摘要（G1）：重新生成前先算“替换 / 带回手改 / 保留锁定 / 新生成 / 手建保留” ──
// 数字来自 store.previewWorldGalaxy = generateWorldGalaxy(dryRun)，与真正写入同一段计算。
const diff = ref(null);
function updateDiff() {
  diff.value = null;
  if (!preview.value || !hasWorldGen.value || !props.world) return;
  try {
    const r = store.previewWorldGalaxy({
      worldId: props.world.id,
      preset: activePreset.value || 'A',
      params: buildParams(),
      mode: applyMode.value,
    });
    if (r && r.ok) diff.value = r;
  } catch (e) {
    diff.value = null;
  }
}
watch(applyMode, () => { updateDiff(); });

// ── 预览缩放 / 拖动平移（G1）──
function clampZoom(z) { return Math.max(1, Math.min(8, z)); }
function zoomAt(nextZoomRaw, mx, my) {
  const m = lastMetrics;
  const prev = viewZoom.value;
  const next = clampZoom(nextZoomRaw);
  if (!m || next === prev) return;
  if (next === 1) {
    viewZoom.value = 1;
    viewPan.x = 0;
    viewPan.y = 0;
    nextTick(drawPreview);
    return;
  }
  const s0 = m.fitS * prev;
  const ox0 = m.w / 2 - m.cx * s0 + viewPan.x;
  const oy0 = m.h / 2 - m.cy * s0 + viewPan.y;
  const wx = (mx - ox0) / s0;
  const wy = (my - oy0) / s0;
  const s1 = m.fitS * next;
  viewPan.x = mx - wx * s1 - (m.w / 2 - m.cx * s1);
  viewPan.y = my - wy * s1 - (m.h / 2 - m.cy * s1);
  viewZoom.value = next;
  nextTick(drawPreview);
}
function onPreviewWheel(e) {
  const box = previewBox.value;
  if (!box) return;
  const rect = box.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  zoomAt(viewZoom.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15), mx, my);
}
function zoomBy(factor) {
  const box = previewBox.value;
  const w = box ? box.clientWidth : 0;
  const h = box ? box.clientHeight : 0;
  zoomAt(viewZoom.value * factor, w / 2, h / 2);
}
function resetZoom() {
  viewZoom.value = 1;
  viewPan.x = 0;
  viewPan.y = 0;
  nextTick(drawPreview);
}
function onPreviewPointerDown(e) {
  if (e.button !== 0) return;
  if (targetMatches(e.target, '.gw-zoom-ctl')) return;
  if (viewZoom.value <= 1) return;
  panDrag = { sx: e.clientX, sy: e.clientY, px: viewPan.x, py: viewPan.y };
  window.addEventListener('pointermove', onPanMove);
  window.addEventListener('pointerup', onPanEnd, { once: true });
}
function onPanMove(e) {
  if (!panDrag) return;
  viewPan.x = panDrag.px + (e.clientX - panDrag.sx);
  viewPan.y = panDrag.py + (e.clientY - panDrag.sy);
  drawPreview();
}
function onPanEnd() {
  panDrag = null;
  window.removeEventListener('pointermove', onPanMove);
}

const previewSeed = computed(() => (preview.value && preview.value.gen && preview.value.gen.params.seed) || form.seed);
const hasWorldGen = computed(() => !!(props.world && props.world.genParams));
const applyLabel = computed(() => (hasWorldGen.value ? '重新生成' : '用这张'));
const applyBusy = ref(false);
const applyMsg = ref('');
const applyTitle = computed(() => {
  if (props.readOnly) return props.readOnlyReason || '只读：打开或新建项目后才能写入';
  if (!preview.value) return '当前参数生成不出星图：改一改参数再试';
  if (applyMode.value === 'append') return '追加到现有星图（旧节点一律不动）；一条撤销可撤回';
  if (hasWorldGen.value) return '按当前参数重生成：只替换生成器生成的部分，手改按槽位保留，锁定节点不动；一条撤销可撤回';
  return '把这张候选写入世界（一条撤销可撤回）';
});

function applyCandidate() {
  if (applyBusy.value || props.readOnly || !preview.value) return;
  applyMsg.value = '';
  applyBusy.value = true;
  try {
    const gp = props.world && props.world.genParams;
    const prevPreset = gp && ['A', 'B', 'C', 'D'].includes(gp.preset) ? gp.preset : 'A';
    const r = store.generateWorldGalaxy({
      worldId: props.world && props.world.id,
      preset: activePreset.value || prevPreset,
      params: buildParams(),
      mode: applyMode.value,
    });
    if (!r || !r.ok) {
      applyMsg.value = (r && r.message) || '写入失败：未知原因';
      return;
    }
    emit('applied', r);
  } finally {
    applyBusy.value = false;
  }
}

const metricCells = computed(() => {
  const pv = preview.value;
  if (!pv) {
    return ['星域', '势力', '恒星', '行星', '航道', '重叠对', '平均度', '最大度', '连通分量']
      .map((label) => ({ label, value: '—' }));
  }
  const { gen, ent } = pv;
  const m = gen.metrics || {};
  return [
    { label: '星域', value: ent.domains.length },
    { label: '势力', value: ent.factions ? ent.factions.length : Object.keys(ent.factionPalette || {}).length },
    { label: '恒星', value: ent.galaxies.length },
    { label: '行星', value: ent.planets.length },
    { label: '航道', value: ent.lanes.length },
    { label: '重叠对', value: m.overlapPairs != null ? m.overlapPairs : '—' },
    { label: '平均度', value: Number.isFinite(m.avgDegree) ? m.avgDegree.toFixed(2) : '—' },
    { label: '最大度', value: m.maxDegree != null ? m.maxDegree : '—' },
    { label: '连通分量', value: m.components != null ? m.components : '—' },
  ];
});

// ── 预览画法：与星图画布 / 导出 PNG 共用同一套画法函数 ──
// 做法：先在**世界坐标**算布局与领土（territory 场有绝度常数，不能缩坐标），
// 再把点映射到预览像素空间；painting 全走 exportMode 的同一套函数（与“导出 PNG(全图)”同口径）。
function drawPreview() {
  const cvs = previewCanvas.value;
  const box = previewBox.value;
  if (!cvs || !box) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, box.clientWidth);
  const h = Math.max(1, box.clientHeight);
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (cvs.width !== pw || cvs.height !== ph) { cvs.width = pw; cvs.height = ph; }
  const ctx = cvs.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#02030a';
  ctx.fillRect(0, 0, w, h);

  const pv = preview.value;
  if (!pv) return;
  const { gen, ent } = pv;
  const domNodes = layoutDomains(ent.domains, {});
  const galNodes = layoutGalaxies(ent.galaxies, domNodes, { factionPalette: ent.factionPalette || {} });
  const frame = galaxyFrame(domNodes, galNodes);
  if (!(frame.radius > 0)) return;
  const fitS = Math.min(w / (frame.radius * 2 * 1.04), h / (frame.radius * 2 * 1.04));
  const s = fitS * viewZoom.value;
  const ox = w / 2 - frame.cx * s + viewPan.x;
  const oy = h / 2 - frame.cy * s + viewPan.y;
  lastMetrics = { fitS, cx: frame.cx, cy: frame.cy, w, h };
  const P = (p) => ({ x: p.x * s + ox, y: p.y * s + oy });
  const mappedFrame = {
    cx: frame.cx * s + ox,
    cy: frame.cy * s + oy,
    radius: frame.radius * s,
    discRadius: frame.discRadius * s,
    coreRadius: frame.coreRadius * s,
  };
  const UI = 0.9;

  // 1) 背景银河（与画布 / 导出同一份 paintGalaxySky）
  const skySeed = skySeedFor('gw_' + gen.params.seed);
  paintGalaxySky(ctx, { x: 0, y: 0, w, h }, {
    seed: skySeed,
    frame: mappedFrame,
    dim: 1,
    shape: gen.params.shape,
    arms: gen.params.arms,
  });

  // 2) 势力版图（2026-12-31 重做：按星系归属聚合的势力 → factionBorders → paintFactionTerritories 导出档）
  const borders = factionBorders({ galaxyNodes: galNodes, domainNodes: domNodes, factionPalette: ent.factionPalette || {} });
  const mappedBorders = borders.map((b) => ({
    ...b,
    points: (b.points || []).map(P),
    loops: (b.loops || []).map((loop) => loop.map(P)),
    center: P(b.center || { x: 0, y: 0 }),
    labelPos: b.labelPos ? P(b.labelPos) : undefined,
    fadeRadius: (b.fadeRadius || 360) * s,
  }));
  // 2026-12-31：预览画布只有 ~665×505，势力名比全图导出再收一档（0.9 → 0.7）——
  // 否则 17px 的势力名把 300 星预览挤成文字墙；字号与避让盒共用同一份 labelUI。
  const labelUI = UI * 0.78;
  paintFactionTerritories(ctx, mappedBorders, {
    exportMode: true,
    uiScale: labelUI,
    isDark: true,
    lod: 0,
    labelAlpha: 1,
  });
  // 2.5) 星云层（G4，V5 起改在领土填充之后）：与画布 / 导出一致
  paintGalaxyNebulas(ctx, { x: 0, y: 0, w, h }, { seed: skySeed, frame: mappedFrame, dim: 1 });

  // 3) 航道（sparsifyHyperlanes 同源；颜色 / 线型走 hyperlaneColor / hyperlaneStroke）
  const mappedGals = galNodes.map((g) => ({ ...g, ...P(g) }));
  const nodeById = new Map(mappedGals.map((g) => [g.id, g]));
  const degreeOf = new Map();
  for (const hl of ent.lanes) {
    degreeOf.set(hl.fromId, (degreeOf.get(hl.fromId) || 0) + 1);
    degreeOf.set(hl.toId, (degreeOf.get(hl.toId) || 0) + 1);
  }
  const lanes = sparsifyHyperlanes(ent.lanes, {
    nodeById,
    domainOf: new Map(mappedGals.map((g) => [g.id, g.domainId])),
    lod: 0.45,
    editMode: false,
  });
  for (const hl of lanes) {
    const a = nodeById.get(hl.fromId);
    const b = nodeById.get(hl.toId);
    if (!a || !b) continue;
    const color = hyperlaneColor(hl, { isDark: true });
    const stroke = hyperlaneStroke(hl, { hovered: false });
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 6;
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.width * UI;
    ctx.globalAlpha = 0.72;
    if (stroke.dash) ctx.setLineDash(stroke.dash.map((d) => d * UI));
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.restore();
    const dotR = 1.8 * UI;
    ctx.save();
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = color;
    for (const p of [a, b]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 4) 恒星（paintStar / paintStarIcons / labels 同一套；导出档）
  const starTypeBySystem = starTypeBySystemMap([...ent.galaxies, ...ent.stars]);
  // 预览走“概览档”（与星图远景同口径）：小星点、无光晕；标签只留枢纽/首府（collectStarLabels 的 major 档），
  // 图标只留首府 / 空间站 / 星门（生成器给每颗星都配了行星 → 殖民圆 120 个会在概览尺寸糊成一片）。
  const starEntries = mappedGals.map((g) => {
    const tags = g.tags || [];
    const capital = tags.includes('capital');
    const star = {
      id: g.id,
      x: g.x,
      y: g.y,
      name: g.name,
      factionColor: g.factionColor,
      degree: degreeOf.get(g.id) || 0,
      matched: false,
      current: false,
      developed: false,
      hasPlanets: false,
      capital,
      major: capital,
      tags,
      starType: starTypeBySystem.get(g.id) || '',
      fade: 1,
    };
    paintStar(ctx, star, { scale: 0.9, lod: 0.21, time: 0 });
    return star;
  });
  paintStarIcons(ctx, starEntries, { exportMode: true, uiScale: 0.45 });

  const fontPx = 11;
  // 2026-12-31：300 星以上预览只留枢纽/首府级名字（far 档，数量自然收在十余条）；
  // 星名避让势力名（同一份 factionLabelBox）—— 名字不再互相压。
  const labelScale = ent.galaxies.length >= 200 ? 0.36 : 0.6;
  const avoid = factionLabelBoxes(mappedBorders, { exportMode: true, uiScale: labelUI });
  const labels = cullStarLabels(collectStarLabels(starEntries, { scale: labelScale }), ctx, { fontPx, scale: 1, avoid });
  paintStarLabels(ctx, labels, { scale: 1, fontPx, isDark: true });
}

let ro = null;
watch(form, scheduleRegenerate, { deep: true });

onMounted(() => {
  regenerate();
  window.addEventListener('resize', drawPreview);
  if (typeof ResizeObserver !== 'undefined' && previewBox.value) {
    ro = new ResizeObserver(() => drawPreview());
    ro.observe(previewBox.value);
  }
});

onUnmounted(() => {
  if (regenTimer) clearTimeout(regenTimer);
  window.removeEventListener('resize', drawPreview);
  window.removeEventListener('pointermove', onPanMove);
  if (ro) { ro.disconnect(); ro = null; }
});
</script>

<style scoped>
/* 2026-12-28：按 showroom 样板房（GeneratorBlock）套 UI 基座 —— 自建 --gw-* 色板退役，
   颜色 / 圆角走 tailwind.css 的 --ui-* / --radius-*；字号收到 12 / 13 / 15 / 20 四档 */
.gworkshop {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  height: 100%;
  background: var(--ui-background);
  color: var(--ui-foreground);
  font-size: 13px;
}


.gw-header {
  flex: 0 0 52px;
  height: 52px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 16px;
  border-bottom: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
}
.gw-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.gw-back {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: none;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
}
.gw-back:hover { color: var(--ui-foreground); background: var(--ui-row-explicit); }
.gw-input:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.gw-title {
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.02em;
  color: var(--ui-foreground);
  white-space: nowrap;
}
.gw-sub {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gw-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.gw-ro {
  max-width: 280px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gw-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--ui-foreground);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.gw-btn:hover:not(:disabled) { background: var(--ui-row-explicit); border-color: var(--ui-primary); }
.gw-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.gw-btn-primary {
  background: var(--ui-primary);
  border-color: transparent;
  color: var(--ui-primary-foreground);
  font-weight: 600;
}
.gw-btn-primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--ui-primary); }

.gw-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.gw-params {
  flex: 0 0 304px;
  width: 304px;
  overflow-y: auto;
  padding: 8px 16px 8px;
  border-right: 1px solid var(--ui-border-soft);
  background: var(--ui-card);
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.gw-section { padding: 4px 0 6px; border-bottom: 1px solid var(--ui-border-soft); }
.gw-section:last-of-type { border-bottom: 0; }
.gw-section-title {
  margin-bottom: 6px;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--ui-foreground);
}
.gw-presets { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.gw-preset {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-height: 40px;
  padding: 5px 8px;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--ui-foreground);
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}
.gw-preset b { font-size: 13px; font-weight: 600; white-space: nowrap; }
.gw-preset em { font-style: normal; font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.gw-preset:hover { border-color: var(--ui-primary); }
.gw-preset.active { border-color: var(--ui-primary); background: var(--ui-row-explicit); }
.gw-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
}
.gw-row > span {
  flex: 0 0 64px;
  font-size: 13px;
  color: var(--ui-muted-foreground);
}
.gw-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  font-size: 13px;
  font-family: inherit;
  color: var(--ui-foreground);
  background: var(--ui-field);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-md);
  outline: none;
}
select.gw-input { padding: 0 4px; }
.gw-input:hover { border-color: var(--ui-primary); }
.gw-input:focus { border-color: var(--ui-primary); }
.gw-range { flex: 1; min-width: 0; accent-color: var(--ui-primary); }
.gw-density-val { flex: 0 0 auto; min-width: 40px; text-align: right; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--ui-foreground); }
.gw-check { display: flex; align-items: center; gap: 6px; min-height: 22px; font-size: 12px; color: var(--ui-muted-foreground); cursor: pointer; }
.gw-check input { accent-color: var(--ui-primary); }
.gw-hint {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-muted-foreground);
}
.gw-radio {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 4px 0;
  font-size: 13px;
  line-height: 1.45;
  cursor: pointer;
}
.gw-radio input { margin-top: 3px; accent-color: var(--ui-primary); }
.gw-radio span { display: flex; flex-direction: column; }
.gw-radio em { font-style: normal; font-size: 12px; color: var(--ui-muted-foreground); }
.gw-foot {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ui-muted-foreground);
}
.gw-apply-msg {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-destructive);
}

.gw-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 16px 14px;
}
.gw-preview-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.gw-preview {
  flex: 1;
  min-height: 0;
  position: relative;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--ui-field);
}
.gw-preview canvas { display: block; width: 100%; height: 100%; }
.gw-preview.zoomed { cursor: grab; }
.gw-zoom-ctl {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--ui-card) 86%, transparent);
  font-size: 12px;
  color: var(--ui-foreground);
  user-select: none;
}
.gw-zoom-ctl button {
  /* 可点区 ≥28×28（showroom CatalogBlock 硬口径）—— 原 24×24 低于口径 */
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ui-foreground);
  font-size: 12px;
  cursor: pointer;
}
.gw-zoom-ctl button:hover { background: var(--ui-accent); }
.gw-zoom-ctl span {
  min-width: 40px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.gw-diff {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted-foreground);
}
.gw-diff b {
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ui-foreground);
}
.gw-preview-error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 16px;
  text-align: center;
  color: var(--ui-destructive);
  font-size: 13px;
  background: color-mix(in srgb, var(--ui-background) 88%, transparent);
}
.gw-preview-error b { font-size: 15px; }
.gw-caption {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.gw-metrics {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
  background: var(--ui-card);
}
.gw-metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-left: 1px solid var(--ui-border-soft);
  min-width: 0;
}
.gw-metric:first-child { border-left: 0; }
.gw-metric-label { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.gw-metric-value {
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ui-foreground);
}

</style>
