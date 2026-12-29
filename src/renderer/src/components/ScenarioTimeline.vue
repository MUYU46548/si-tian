<template>
  <div class="scenario-timeline-root" :data-testid="'scenario-timeline'">
    <!-- 轨道：数字年份轴 / 时代块 / 断层块 / 游标 -->
    <div class="tl-railwrap" ref="railWrap"
         @pointerdown="onPointerDown"
         @pointermove="onPointerMove"
         @pointerup="onPointerUp"
         @pointercancel="onPointerCancel">
      <div class="tl-rail" ref="rail">
        <div v-for="(t, i) in ticks" :key="'t' + i" class="tl-tickline" :style="{ left: tickPct(t) + '%' }"></div>
        <div v-for="(t, i) in ticks" :key="'tl' + i" class="tl-tick" :style="{ left: tickPct(t) + '%' }">{{ t }}</div>

        <!-- 切片点书签（月日精度）：在轨道上标出来，用户才看得见“我存过哪些时间点” -->
        <div v-for="sp in pointMarks" :key="sp.id" class="tl-bookmark"
             :class="{ 'is-on': sp.onCursor }"
             :style="{ left: sp.pct + '%' }"
             :title="`切片点：${sp.label}（${sp.text}）`"
             :data-testid="`tl-bookmark-${sp.id}`"
             @pointerdown.stop
             @click.stop="openBookmarkMenu($event, sp)"
             @contextmenu.prevent.stop="openBookmarkMenu($event, sp)"></div>

        <div
          v-for="b in blocks"
          :key="b.key"
          class="tl-block"
          :class="{ 'is-on': b.active, 'is-past': b.past, 'is-gap': b.gap, 'is-tiny': b.tiny }"
          :style="{ left: b.left + '%', width: b.width + '%' }"
          :title="b.title"
          :data-era="b.era"
          :data-key="b.key"
          :data-testid="b.gap ? 'tl-gap' : 'tl-era-' + b.era"
          @click="onBlockClick(b)"
        >
          <span class="tl-l">{{ b.label }}</span>
          <span class="tl-y">{{ b.sub }}</span>
          <span v-if="b.badge" class="tl-badge" :title="`相对上一剧本：${b.badge} 省谱系变化`">{{ b.badge }}</span>
        </div>
      </div>
      <div class="tl-playhead" :style="{ left: playheadPct + '%' }" data-testid="tl-playhead"></div>
    </div>

    <!-- 书签菜单：改名 / 改日期 / 删除（2026-12-24；三个写口都在 store，一条 undo） -->
    <div v-if="bookmarkMenu" class="tl-bookmark-backdrop" @click="closeBookmarkMenu"></div>
    <div v-if="bookmarkMenu" class="tl-bookmark-menu"
         :style="{ left: bookmarkMenu.x + 'px', top: bookmarkMenu.y + 'px' }"
         data-testid="tl-bookmark-menu">
      <div class="tl-bookmark-menu-title">{{ bookmarkMenu.title }}</div>
      <Button
        variant="ghost"
        size="xs"
        data-testid="tl-bookmark-rename"
        @click="bookmarkAction('rename')"
      >改名</Button>
      <Button
        variant="ghost"
        size="xs"
        data-testid="tl-bookmark-date"
        @click="bookmarkAction('date')"
      >改日期</Button>
      <Button
        variant="ghost"
        size="xs"
        data-testid="tl-bookmark-delete"
        @click="bookmarkAction('delete')"
      >删除</Button>
    </div>

    <!-- 控制条 -->
    <div class="tl-controls">
      <Button
        :class="{ active: playing }"
        :variant="playing ? 'default' : 'outline'"
        size="xs"
        data-testid="tl-play"
        :title="playing ? '暂停演变' : '播放演变（按剧本推进，约 1.3s/剧本）'"
        @click="emit('update:playing', !playing)"
      >
        <Icon :name="playing ? 'pause' : 'play'" :size="13" />
        <span>{{ playing ? '暂停' : '播放演变' }}</span>
      </Button>
      <Button variant="outline" size="xs" data-testid="tl-prev" @click="stepEra(-1)">
        <Icon name="chevron-left" :size="13" />
        <span>上一剧本</span>
      </Button>
      <Button variant="outline" size="xs" data-testid="tl-next" @click="stepEra(1)">
        <span>下一剧本</span>
        <Icon name="chevron-right" :size="13" />
      </Button>

      <span class="tl-spacer"></span>

      <span class="tl-grp">
        <span class="tl-grp-label">轴向</span>
        <Button
          :class="{ active: axisMode === 'year' }"
          :variant="axisMode === 'year' ? 'default' : 'outline'"
          size="xs"
          data-testid="tl-axis-year"
          title="按真实年份线性排布（短时代会缩得很窄）"
          @click="emit('update:axisMode', 'year')"
        >按年比例</Button>
        <Button
          :class="{ active: axisMode === 'equal' }"
          :variant="axisMode === 'equal' ? 'default' : 'outline'"
          size="xs"
          data-testid="tl-axis-equal"
          title="每个剧本等宽（短时代也点得中）"
          @click="emit('update:axisMode', 'equal')"
        >等宽</Button>
      </span>

      <span class="tl-grp">
        <span class="tl-grp-label">变化图层</span>
        <Button
          :class="{ active: diffMode === 'eu4' }"
          :variant="diffMode === 'eu4' ? 'default' : 'outline'"
          size="xs"
          data-testid="tl-diff-eu4"
          title="斜线占领：旧主底色 + 新主斜线（易主落定后出现）"
          @click="emit('update:diffMode', 'eu4')"
        >斜线占领</Button>
        <Button
          :class="{ active: diffMode === 'outline' }"
          :variant="diffMode === 'outline' ? 'default' : 'outline'"
          size="xs"
          data-testid="tl-diff-outline"
          title="只给谱系变化省加白描边"
          @click="emit('update:diffMode', 'outline')"
        >白描边</Button>
        <Button
          :class="{ active: diffMode === 'off' }"
          :variant="diffMode === 'off' ? 'default' : 'outline'"
          size="xs"
          data-testid="tl-diff-off"
          @click="emit('update:diffMode', 'off')"
        >关</Button>
      </span>

      <Button
        variant="secondary"
        size="xs"
        data-testid="tl-save-slice-point"
        title="把当前日期存为一个命名的切片点（切片导出会默认带上它；月日精度）"
        @click="emit('save-slice-point')"
      >
        <Icon name="bookmark" :size="13" />
        <span>存为切片点</span>
      </Button>

      <Button
        variant="outline"
        size="xs"
        data-testid="tl-lineage"
        title="势力谱系管理（可视化纠正 successorOf / 显式易主日期）"
        @click="emit('open-lineage')"
      >
        <Icon name="git-branch" :size="13" />
        <span>谱系</span>
      </Button>
    </div>
  </div>
</template>

<script setup>
// 历史剧本时间轴：按年比例 / 等宽 双轴向 + EU4 斜线占领开关 + 键盘导航
// 纯展示组件：所有状态由父级（ScenarioMap）持有，通过多个 v-model 同步。
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { yearToU, uToYear, eraIndexOfYear, axisTicks, dateToYearValue } from '../utils/scenarioTimeline';
import { formatDate } from '../utils/scenarioDates';

const props = defineProps({
  timeline: { type: Object, required: true },
  year: { type: Number, required: true },
  era: { type: Number, default: 0 },
  axisMode: { type: String, default: 'year' },
  diffMode: { type: String, default: 'eu4' },
  playing: { type: Boolean, default: false },
  /** 切片点书签（项目级，store 持有）：只用于在轨道上画标记，不参与任何判定 */
  slicePoints: { type: Array, default: () => [] },
});

const emit = defineEmits([
  'update:year', 'update:era', 'update:axisMode', 'update:diffMode', 'update:playing',
  'select-scenario', 'open-lineage', 'save-slice-point', 'edit-slice-point',
]);

const railWrap = ref(null);
const rail = ref(null);
const bookmarkMenu = ref(null);
/** 极窄块的标签收起标记（两个 track：先量后判，避免来回抖动） */
const tinyFlags = ref({});

const ticks = computed(() => {
  if (props.axisMode !== 'year') return [];
  return axisTicks(props.timeline.minYear, props.timeline.maxYear, 8);
});

function tickPct(y) {
  const { minYear, maxYear } = props.timeline;
  const span = maxYear - minYear;
  return span > 0 ? ((y - minYear) / span) * 100 : 0;
}

const playheadPct = computed(() => yearToU(props.timeline, props.year, props.axisMode) * 100);

/**
 * 切片点在轨道上的位置（0..100）。
 * ⚠️ 位置必须与播放头**同一口径**（`yearToU`）—— 各算一套就会出现“标记画在这里、
 *    游标拖动到这里却是另一年”这种只有对齐时才发现的不一致。
 */
const pointMarks = computed(() => (props.slicePoints || []).map((p) => {
  const v = dateToYearValue({ y: p.y, m: p.m ?? null, d: p.d ?? null });
  return {
    id: p.id,
    label: p.label || formatDate(p),
    text: formatDate(p),
    pct: yearToU(props.timeline, v, props.axisMode) * 100,
    // “游标正停在这个切片点上”——同年同日才算，月日不同就是不同时刻
    onCursor: Math.abs(v - props.year) < 1e-6,
  };
}));

const blocks = computed(() => {
  const tl = props.timeline;
  const n = tl.years.length;
  if (!n) return [];
  const out = [];
  const span = tl.maxYear - tl.minYear;

  const push = (key, { era, label, sub, title, left, width, gap }) => {
    const badge = !gap && era > 0 ? (tl.eraChg[era]?.changed.length || 0) : 0;
    out.push({
      key, era, label, sub, title, left, width, gap,
      badge,
      active: !gap && era === props.era,
      past: !gap && era < props.era,
      tiny: !!tinyFlags.value[key],
    });
  };

  if (props.axisMode === 'equal') {
    tl.scenarios.forEach((s, k) => {
      push('era' + k, {
        era: k,
        label: s.name,
        sub: `${tl.years[k].start}~${tl.years[k].end}`,
        title: `${s.name} ${tl.years[k].start} ~ ${tl.years[k].end}`,
        left: (k / n) * 100,
        width: 100 / n,
      });
    });
    return out;
  }

  tl.scenarios.forEach((s, k) => {
    const y = tl.years[k];
    const left = span > 0 ? ((y.start - tl.minYear) / span) * 100 : 0;
    const right = span > 0 ? ((y.end - tl.minYear) / span) * 100 : 0;
    push('era' + k, {
      era: k,
      label: s.name,
      sub: `${y.start}~${y.end}`,
      title: `${s.name} ${y.start} ~ ${y.end}（${y.end - y.start} 年）`,
      left,
      width: Math.max(0.06, right - left),
    });
  });
  // 断层块（无剧本年代）
  tl.gaps.forEach((g, i) => {
    const left = span > 0 ? ((g.from - tl.minYear) / span) * 100 : 0;
    const right = span > 0 ? ((g.to - tl.minYear) / span) * 100 : 0;
    push('gap' + i, {
      era: -1,
      label: `空位 ${Math.round(g.to - g.from)}年`,
      sub: `${g.from}~${g.to}`,
      title: `${g.from} → ${g.to} 无剧本（沿用前一剧本版图）`,
      left,
      width: right - left,
      gap: true,
    });
  });
  return out;
});

/** 极窄块收起标签：必须两趟（加上 is-tiny 后 .tl-l 变 display:none，scrollWidth 归零会抖动） */
async function fitLabels() {
  await nextTick();
  const el = rail.value;
  if (!el) return;
  const nodes = [...el.querySelectorAll('.tl-block')];
  tinyFlags.value = {};
  // 第一趟：全部按“展开”量真实文字宽度
  const need = nodes.map((b) => {
    b.classList.remove('is-tiny');
    const l = b.querySelector('.tl-l');
    const badge = b.querySelector('.tl-badge');
    // 左右 padding 各 8px，与 .tl-block 的 padding: 0 8px 对齐；12px 徽标按 24px 预留
    return (l ? l.scrollWidth : 0) + (badge ? 24 : 0) + 16;
  });
  // 第二趟：按宽度判定
  const flags = {};
  nodes.forEach((b, i) => {
    flags[b.dataset.key || ('idx' + i)] = b.clientWidth < need[i];
  });
  tinyFlags.value = flags;
}

// ===== 拖动 =====
let scrubbing = false;

function yearFromClientX(clientX) {
  const r = rail.value?.getBoundingClientRect();
  if (!r || r.width <= 0) return props.year;
  return uToYear(props.timeline, (clientX - r.left) / r.width, props.axisMode);
}

function onPointerDown(e) {
  if (!rail.value) return;
  scrubbing = true;
  if (props.playing) emit('update:playing', false);
  // ⚠️ 合成指针事件（自动化测试）下 setPointerCapture 会抛 NotFoundError，
  //    不兜住会打断后续 setYear —— 拖动整条链路静默失效
  try { railWrap.value?.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
  emit('update:year', Math.round(yearFromClientX(e.clientX)));
}

function onPointerMove(e) {
  if (!scrubbing) return;
  emit('update:year', Math.round(yearFromClientX(e.clientX)));
}

function onPointerUp(e) {
  scrubbing = false;
  try { railWrap.value?.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
}

function onPointerCancel() { scrubbing = false; }

function onBlockClick(b) {
  if (b.gap) return;
  if (props.playing) emit('update:playing', false);
  emit('update:era', b.era);
  emit('update:year', props.timeline.years[b.era].start);
  emit('select-scenario', props.timeline.scenarios[b.era]);
}

/** 书签菜单：点/右键书签打开；坐标按视口夹住，避免菜单跑出窗口 */
function openBookmarkMenu(e, sp) {
  if (!sp || !sp.id) return;
  const x = Number(e && e.clientX) || 0;
  const y = Number(e && e.clientY) || 0;
  bookmarkMenu.value = {
    id: sp.id,
    title: `${sp.label}（${sp.text}）`,
    x: Math.max(8, Math.min(x, window.innerWidth - 190)),
    y: Math.max(8, Math.min(y, window.innerHeight - 150)),
  };
}
function closeBookmarkMenu() {
  bookmarkMenu.value = null;
}
function bookmarkAction(action) {
  const m = bookmarkMenu.value;
  if (!m) return;
  closeBookmarkMenu();
  emit('edit-slice-point', { id: m.id, action });
}

function stepEra(delta) {
  if (props.playing) emit('update:playing', false);
  const n = props.timeline.years.length;
  const k = Math.max(0, Math.min(n - 1, props.era + delta));
  emit('update:era', k);
  emit('update:year', props.timeline.years[k].start);
  emit('select-scenario', props.timeline.scenarios[k]);
}

// ===== 键盘 =====
const KEYS = new Set(['ArrowLeft', 'ArrowRight', ' ', 'Home', 'End']);

function isTypingTarget(t) {
  if (!t) return false;
  const tag = (t.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

function onKeydown(e) {
  if (e.key === 'Escape' && bookmarkMenu.value) {
    e.preventDefault(); e.stopPropagation();
    closeBookmarkMenu();
    return;
  }
  if (!KEYS.has(e.key)) return;
  if (isTypingTarget(e.target)) return;
  const n = props.timeline.years.length;
  if (!n) return;
  const k = props.era;

  if (e.key === ' ') {
    e.preventDefault(); e.stopPropagation();
    emit('update:playing', !props.playing);
    return;
  }
  if (e.key === 'Home') {
    e.preventDefault(); e.stopPropagation();
    if (props.playing) emit('update:playing', false);
    emit('update:era', 0); emit('update:year', props.timeline.years[0].start);
    return;
  }
  if (e.key === 'End') {
    e.preventDefault(); e.stopPropagation();
    if (props.playing) emit('update:playing', false);
    emit('update:era', n - 1); emit('update:year', props.timeline.years[n - 1].start);
    return;
  }
  e.preventDefault(); e.stopPropagation();
  if (props.playing) emit('update:playing', false);
  // Shift + 左右 = 逐年微调；否则跳剧本
  if (e.shiftKey) {
    emit('update:year', props.year + (e.key === 'ArrowLeft' ? -1 : 1));
    return;
  }
  const d = e.key === 'ArrowLeft' ? -1 : 1;
  const nk = Math.max(0, Math.min(n - 1, k + d));
  emit('update:era', nk);
  emit('update:year', props.timeline.years[nk].start);
}

watch(() => [props.axisMode, props.timeline], fitLabels, { deep: false });
watch(() => props.timeline.stats.scenarios, fitLabels);

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', fitLabels);
  fitLabels();
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('resize', fitLabels);
});

// 供父级/测试调用
defineExpose({ fitLabels, eraIndexOfYear });
</script>

<style scoped>
.scenario-timeline-root {
  flex: none;
  background: var(--ui-card);
  border-top: 1px solid var(--ui-border);
  color: var(--ui-foreground);
  font-family: var(--ui-font-sans);
}

.tl-railwrap {
  position: relative;
  height: 64px;
  margin: 0 12px;
  cursor: ew-resize;
  touch-action: none;
  user-select: none;
}

.tl-rail {
  position: absolute;
  inset: 16px 0 0 0;
  background: var(--ui-field);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
}

.tl-block {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 0 8px;
  overflow: hidden;
  border-right: 1px solid var(--ui-border-soft);
  cursor: pointer;
}
.tl-block:last-child { border-right: none; }
.tl-block:not(.is-gap):not(.is-on):hover { background: var(--ui-row-hover); }
.tl-block:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.tl-block .tl-l {
  font-size: 13px;
  color: var(--ui-foreground);
  white-space: nowrap;
  line-height: 1.25;
}
.tl-block .tl-y {
  font-size: 12px;
  color: var(--ui-muted-foreground);
  white-space: nowrap;
  line-height: 1.25;
}
.tl-block.is-past .tl-l { color: var(--ui-muted-foreground); }
.tl-block.is-on {
  background: var(--ui-row-explicit);
  box-shadow: inset 0 0 0 1px var(--ui-primary);
}
.tl-badge {
  position: absolute;
  right: 4px;
  top: 4px;
  font-size: 12px;
  line-height: 16px;
  background: var(--ui-primary);
  color: var(--ui-primary-foreground);
  border-radius: 999px;
  padding: 0 4px;
}
/* 极窄块（真朝 6 年 ≈ 1.6px）放不下标签 → 收成小圆点，信息交给 title 悬停 */
.tl-block.is-tiny { padding: 0; }
.tl-block.is-tiny .tl-l,
.tl-block.is-tiny .tl-y,
.tl-block.is-tiny .tl-badge { display: none; }
.tl-block.is-tiny::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--ui-muted-foreground);
  transform: translate(-50%, -50%);
}
.tl-block.is-tiny.is-on::after {
  background: var(--ui-primary);
  width: 6px;
  height: 6px;
}
.tl-block.is-gap {
  background: repeating-linear-gradient(45deg, var(--ui-border-soft) 0 4px, transparent 4px 8px);
  cursor: default;
}
.tl-block.is-gap .tl-l { color: var(--ui-muted-foreground); font-size: 12px; }

.tl-tick {
  position: absolute;
  top: -16px;
  transform: translateX(-50%);
  font-size: 12px;
  line-height: 16px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.tl-tickline {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--ui-border-soft);
}

/* 切片点书签：轨道上的小菱形。金色 = 用户自己标的时间点，与时代块区分开 */
.tl-bookmark {
  position: absolute;
  top: -4px;
  width: 7px;
  height: 7px;
  background: var(--ui-warning);
  border: 1px solid var(--ui-background);
  transform: translateX(-50%) rotate(45deg);
  pointer-events: auto;
  cursor: pointer;
  z-index: 3;
}
.tl-bookmark:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 2px; }
.tl-bookmark.is-on {
  background: var(--ui-primary);
  box-shadow: var(--shadow-sm);
  transform: translateX(-50%) rotate(45deg) scale(1.4);
}
.tl-bookmark::after {
  content: "";
  position: absolute;
  inset: -11px;
}

.tl-bookmark-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: transparent;
}
.tl-bookmark-menu {
  position: fixed;
  z-index: 41;
  min-width: 170px;
  padding: 4px;
  color: var(--ui-popover-foreground);
  background: var(--ui-popover);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
}
.tl-bookmark-menu-title {
  padding: 8px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
  border-bottom: 1px solid var(--ui-border-soft);
  margin-bottom: 4px;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tl-bookmark-menu button {
  display: flex;
  width: 100%;
  min-height: 28px;
  justify-content: flex-start;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  line-height: 1.4;
}
.tl-bookmark-menu button[data-testid="tl-bookmark-delete"] {
  color: var(--ui-destructive);
}

.tl-playhead {
  position: absolute;
  top: 8px;
  bottom: -4px;
  width: 2px;
  background: var(--ui-primary);
  transform: translateX(-1px);
  pointer-events: none;
}
.tl-playhead::after {
  content: "";
  position: absolute;
  left: 50%;
  top: -8px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--ui-primary);
  border: 2px solid var(--ui-background);
  transform: translateX(-50%);
}

.tl-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px 12px;
  flex-wrap: wrap;
}
.tl-controls .active { font-weight: 600; }
.tl-spacer { flex: 1; }
.tl-grp { display: inline-flex; align-items: center; gap: 4px; }
.tl-grp-label { font-size: 12px; color: var(--ui-muted-foreground); }
</style>
