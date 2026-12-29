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
          <label class="gw-row">
            <span>种子</span>
            <input type="number" class="gw-input" data-testid="gw-seed" v-model.number="form.seed" />
          </label>
          <label class="gw-row">
            <span>恒星数</span>
            <input type="number" class="gw-input" min="1" max="2000" data-testid="gw-node-count" v-model.number="form.nodeCount" />
          </label>
          <label class="gw-row">
            <span>星域数</span>
            <input type="number" class="gw-input" min="1" :max="form.nodeCount" data-testid="gw-cluster-count" v-model.number="form.clusterCount" />
          </label>
          <label class="gw-row">
            <span>形态</span>
            <select class="gw-input" data-testid="gw-shape" v-model="form.shape">
              <option value="spiral">旋涡</option>
              <option value="disc">盘状</option>
              <option value="ring">环带</option>
            </select>
          </label>
          <label class="gw-row" v-if="form.shape === 'spiral'">
            <span>旋臂数</span>
            <input type="number" class="gw-input" min="1" max="6" data-testid="gw-arms" v-model.number="form.arms" />
          </label>
          <label class="gw-row">
            <span>连接规则</span>
            <select class="gw-input" data-testid="gw-edge-rule" v-model="form.edgeRule">
              <option value="knn">近邻</option>
              <option value="degree">平面图</option>
            </select>
          </label>
          <label class="gw-row">
            <span>度上限</span>
            <input type="number" class="gw-input" min="1" max="32" data-testid="gw-degree-cap" v-model.number="form.edgeDegreeCap" />
          </label>
        </section>

        <section class="gw-section">
          <div class="gw-section-title">命名</div>
          <label class="gw-row">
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

        <p class="gw-foot">预览只在内存里算，不改项目、不进撤销；点“用这张”才写入（一次撤销可撤回）。</p>
        <p v-if="applyMsg" class="gw-apply-msg" data-testid="gworkshop-apply-msg">{{ applyMsg }}</p>
      </aside>

      <section class="gw-stage">
        <div class="gw-preview-wrap">
          <div class="gw-preview" ref="previewBox">
            <canvas ref="previewCanvas" data-testid="gw-preview-canvas"></canvas>
            <div v-if="errorMsg" class="gw-preview-error" data-testid="gw-preview-error">
              <b>这组参数暂时生成不出星图</b>
              <span>{{ errorMsg }}</span>
            </div>
          </div>
          <div class="gw-caption">
            <span>候选底稿 · 种子 {{ previewSeed }} · 预设 {{ activePreset || '自定义' }}{{ hasWorldGen ? ' · 已回显上次参数' : '' }}</span>
            <span v-if="preview">按当前窗口内的候选数据绘制，与星图 / 导出同一套画法</span>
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
import { generateGalaxy, presetParams, toSiTianEntities } from '../galaxy/generator';
import {
  layoutDomains, layoutGalaxies, factionBorders, galaxyFrame,
  sparsifyHyperlanes, hyperlaneColor, hyperlaneStroke,
} from '../utils/galaxyLayout';
import { paintGalaxySky, skySeedFor } from '../galaxy/sky';
import { paintDomainBorders } from '../galaxy/domainPaint';
import { paintStar, starTypeBySystemMap } from '../galaxy/starArt';
import { paintStarIcons } from '../galaxy/starIcons';
import { collectStarLabels, cullStarLabels, paintStarLabels } from '../galaxy/labels';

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
];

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

const activePreset = computed(() => {
  for (const p of PRESETS) {
    const q = presetParams(p.key);
    if (q.nodeCount === form.nodeCount && q.clusterCount === form.clusterCount
      && q.shape === form.shape && q.edgeRule === form.edgeRule
      && q.edgeDegreeCap === form.edgeDegreeCap) return p.key;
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
    clusterSpread: form.clusterSpread,
    minDistance: form.minDistance,
    margin: form.margin,
    namingStyle: form.namingStyle,
    namePrefix: form.namePrefix,
  };
}

function regenerate() {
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
  nextTick(drawPreview);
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
    const prevPreset = gp && ['A', 'B', 'C'].includes(gp.preset) ? gp.preset : 'A';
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
    return ['星域', '恒星', '行星', '航道', '重叠对', '平均度', '最大度', '连通分量']
      .map((label) => ({ label, value: '—' }));
  }
  const { gen, ent } = pv;
  const m = gen.metrics || {};
  return [
    { label: '星域', value: ent.domains.length },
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
  const galNodes = layoutGalaxies(ent.galaxies, domNodes, {});
  const frame = galaxyFrame(domNodes, galNodes);
  if (!(frame.radius > 0)) return;
  const s = Math.min(w / (frame.radius * 2 * 1.04), h / (frame.radius * 2 * 1.04));
  const ox = w / 2 - frame.cx * s;
  const oy = h / 2 - frame.cy * s;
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
  paintGalaxySky(ctx, { x: 0, y: 0, w, h }, {
    seed: skySeedFor('gw_' + gen.params.seed),
    frame: mappedFrame,
    dim: 1,
  });

  // 2) 领土（factionBorders 世界坐标 → 映射 → paintDomainBorders 导出档）
  const borders = factionBorders({ domainNodes: domNodes, galaxyNodes: galNodes });
  const mappedBorders = borders.map((b) => ({
    ...b,
    points: (b.points || []).map(P),
    loops: (b.loops || []).map((loop) => loop.map(P)),
    center: P(b.center || { x: 0, y: 0 }),
    labelPos: b.labelPos ? P(b.labelPos) : undefined,
    fadeRadius: (b.fadeRadius || 360) * s,
  }));
  paintDomainBorders(ctx, mappedBorders, {
    exportMode: true,
    uiScale: UI,
    isDark: true,
    lod: 0,
    labelAlpha: 1,
  });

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
  const labels = cullStarLabels(collectStarLabels(starEntries, { scale: 0.6 }), ctx, { fontPx, scale: 1 });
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
.gw-presets { display: flex; gap: 6px; }
.gw-preset {
  flex: 1;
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
