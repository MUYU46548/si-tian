<template>
  <div v-if="open" class="sse-overlay" @click.self="emit('close')">
    <div class="sse-dialog" data-testid="slice-export-panel" role="dialog" aria-modal="true" aria-labelledby="sse-title">
      <div class="sse-head">
        <div class="sse-heading">
          <span class="sse-rule" aria-hidden="true"></span>
          <div class="sse-heading-text">
            <h2 id="sse-title" class="sse-title"><Icon name="layers" :size="15" /> 逐年切片导出</h2>
            <p class="sse-sub">
              按“状态真的变了”出帧 · 一次选目录写一批<span v-if="groupName"> · 剧本集“{{ groupName }}”</span>
            </p>
          </div>
        </div>
        <span class="sse-spacer"></span>
        <Button variant="ghost" size="xs" class="sse-x text-muted-foreground"
                data-testid="slice-export-close" title="关闭" aria-label="关闭" @click="emit('close')">
          <Icon name="x" :size="14" />
          <span>关闭</span>
        </Button>
      </div>

      <div class="sse-body">
        <p class="sse-note">
          每一帧 = 一个<strong>状态发生变化</strong>的<strong>日期</strong>，由两类来源组成：
          <strong>切片点</strong>（你在时间轴上存的命名时间点，默认必出）∪
          <strong>自动帧</strong>（剧本起点 + 每次易主）。同一日期只出一张。
          导出后目录里会有 <code>frames.json</code> 清单（帧序 / 日期 / 剧本 / 易主省份 / 来源），
          可直接交给外部 <code>ffmpeg</code> 合成视频 —— 本应用不做动画编码。
        </p>

        <!-- 日期可信度：合成值必须摆在最前面，不许拿“好看的时间轴”冒充史料 -->
        <div v-if="dates.synthesized > 0" class="sse-warn" data-testid="slice-date-warn">
          <strong>{{ dates.synthesized }}/{{ dates.total }}</strong> 个易主日期是
          <strong>自动铺开的合成值</strong>（没有录入真实日期）—— 导出的时间轴是按剧本推出来的，
          不是史料。可到“势力谱系管理 → 易主日期”逐个录入真值（支持精确到月日）。
        </div>
        <div v-if="dates.outOfRange.length" class="sse-warn" data-testid="slice-range-warn">
          有 <strong>{{ dates.outOfRange.length }}</strong> 个易主日期落在本剧本年代区间之外
          （帧仍会出，但日期本身该修）：
          <span class="sse-dim">{{ outOfRangeText }}</span>
        </div>
        <div v-if="!dates.synthesized && dates.total" class="sse-ok" data-testid="slice-date-ok">
          全部 {{ dates.total }} 个易主日期都来自显式录入。
        </div>
        <div v-if="dates.multiPerProvince.length" class="sse-ok" data-testid="slice-multi-warn">
          有 <strong>{{ dates.multiPerProvince.length }}</strong> 个省在同一个剧本内
          <strong>多次易主</strong>（月日精度支持）—— 每一次都会单独出一帧。
        </div>
        <div v-if="!slicePoints.length" class="sse-dim-block" data-testid="slice-nopoint-hint">
          还没有切片点 —— 在时间轴上把游标拖到想导的那天，点“存为切片点”即可命名保存。
        </div>

        <div class="sse-row">
          <span class="sse-kv">范围</span>
          <select v-model="scope" data-testid="slice-scope" class="sse-scope"
                  title="本剧本 = 只出当前时间轴所在这一段的帧；全部剧本 = 当前剧本集里的全部剧本（不是整个项目）">
            <option value="era">本剧本（{{ eraName }}）</option>
            <option value="all">全部剧本（本组 {{ timeline.scenarios.length }} 段）</option>
          </select>
          <span v-if="autoSwitched" class="sse-dim" data-testid="slice-scope-auto">
            本组全部剧本共 {{ allFrameCount }} 帧，超过上限 {{ MAX_SLICE_FRAMES }} →
            已默认切到“本剧本”（{{ eraFrameCount }} 帧）
          </span>
          <span class="sse-kv">帧数 <b data-testid="slice-frame-count">{{ frames.length }}</b></span>
          <span class="sse-kv">切片点 <b data-testid="slice-point-count">{{ slicePoints.length }}</b></span>
          <span class="sse-kv">年代跨度 <b>{{ stats.firstText }} ~ {{ stats.lastText }}</b></span>
          <span class="sse-kv">易主 <b>{{ stats.changeCount }}</b> 次</span>
        </div>

        <div v-if="frames.length > MAX_SLICE_FRAMES" class="sse-warn" data-testid="slice-over-limit">
          帧数超过上限 {{ MAX_SLICE_FRAMES }} —— 把范围切到“本剧本”，或先合并/精简剧本
          （当前是一天一帧就会变成逐帧动画）。
        </div>
        <!-- 体量提示（2026-10-24）：真实项目一段剧本就有 184 帧，PNG 2× 每帧数 MB。
             不编造精确总量，只说量级与减负办法 —— 用户按“导出”之前该知道这一下会写多少。 -->
        <div v-if="frames.length >= 60" class="sse-warn" data-testid="slice-size-hint">
          {{ frames.length }} 帧：PNG 每帧通常数 MB（整张 415 省地图），一段剧本就可能占数百 MB 磁盘；
          只要矢量图请保持 SVG（每帧几十 KB），或在下面把倍率降到 1×。
        </div>

        <div class="sse-list" data-testid="slice-frame-list">
          <table class="sse-table">
            <thead>
              <tr><th>#</th><th>日期</th><th>剧本</th><th>本帧易主</th><th>来源</th><th>日期来源</th></tr>
            </thead>
            <tbody>
              <tr v-for="(f, i) in frames.slice(0, 400)" :key="f.dateKey"
                  :class="{ 'is-change': f.changed.length > 0, 'is-bookmark': f.sources.includes(bookmarkSrc), 'is-out': f.outOfRange }"
                  :data-testid="`slice-frame-${i}`" :data-kind="f.kind">
                <td class="sse-num">{{ i + 1 }}</td>
                <td class="sse-num" :data-testid="`slice-frame-date-${i}`">{{ formatDate(f.date) }}</td>
                <td>{{ timeline.scenarios[f.era]?.name || f.era }}</td>
                <td>
                  <span v-if="!f.changed.length" class="sse-dim">（剧本起点）</span>
                  <span v-else>{{ changedText(f) }}</span>
                </td>
                <td class="sse-src">
                  <span v-if="f.sources.includes(bookmarkSrc)" class="sse-pill-bm">切片点{{ f.label ? `“${f.label}”` : '' }}</span>
                  <span v-if="f.sources.includes(eraSrc)" class="sse-pill-era">起点</span>
                  <span v-if="f.sources.includes(changeSrc)" class="sse-pill-ch">易主</span>
                </td>
                <td>
                  <span v-if="!f.changed.length" class="sse-dim">—</span>
                  <span v-else-if="explicitCount(f) === f.changed.length" class="sse-okpill">显式</span>
                  <span v-else-if="explicitCount(f) === 0" class="sse-warnpill">自动推算</span>
                  <span v-else class="sse-mixpill">{{ explicitCount(f) }}/{{ f.changed.length }} 显式</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="sse-foot">
        <label class="sse-check">
          <input type="checkbox" v-model="png" data-testid="slice-format-png" /> 输出 PNG（默认 SVG 矢量）
        </label>
        <label v-if="png" class="sse-check">
          倍率
          <select v-model.number="scale" data-testid="slice-scale">
            <option :value="1">1×</option><option :value="2">2×</option><option :value="3">3×</option>
          </select>
        </label>
        <span class="sse-status" data-testid="slice-status">{{ status || '' }}</span>
        <span class="sse-spacer"></span>
        <Button variant="default" size="sm" class="sse-run" data-testid="slice-export-run"
                :disabled="busy || !frames.length || frames.length > MAX_SLICE_FRAMES"
                @click="emit('run', { png, scale, era: runEra })">
          {{ busy ? '导出中…' : `导出 ${frames.length} 帧…` }}
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup>
// 逐年切片导出对话框：**纯展示 + 事件**。
// 帧索引与日期体检都来自纯函数层 `utils/scenarioSlices.js`（与导出链、与用例同一份判定），
// 这里不重算“哪些日期要出帧”——重算就是第二个事实源。
import { computed, ref } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import {
  collectSliceFrames, changeDateStats, MAX_SLICE_FRAMES, FRAME_SOURCE,
  pickSliceScope, SLICE_SCOPE,
} from '../utils/scenarioSlices';
import { formatDate } from '../utils/scenarioDates';

const props = defineProps({
  open: { type: Boolean, default: false },
  timeline: { type: Object, required: true },
  /** 切片点书签（项目级）：默认必出的帧来源 */
  slicePoints: { type: Array, default: () => [] },
  provinceNames: { type: Object, default: () => ({}) },
  status: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  /** 当前时间轴所在的那一段（“本剧本”范围用它；导出请求也带回去） */
  currentEra: { type: Number, default: 0 },
  /** 当前剧本集名（只用于标题/清单说明；范围过滤已在父级 timeline 里做过） */
  groupName: { type: String, default: '' },
});

const emit = defineEmits(['close', 'run']);

const png = ref(false);
const scale = ref(2);

// 来源标记常量（模板里要比对；从纯函数层取，别在模板里写字符串字面量）
const bookmarkSrc = FRAME_SOURCE.BOOKMARK;
const eraSrc = FRAME_SOURCE.ERA;
const changeSrc = FRAME_SOURCE.CHANGE;

// 范围（2026-10-24）：默认值由**纯函数**判定（超上限才切本剧本），用户点了就以用户为准。
const scopeOverride = ref('');
const allModel = computed(() => collectSliceFrames(props.timeline, props.slicePoints, {}));
const eraModel = computed(() => collectSliceFrames(props.timeline, props.slicePoints, { era: props.currentEra }));
const allFrameCount = computed(() => allModel.value.frames.length);
const eraFrameCount = computed(() => eraModel.value.frames.length);
const autoScope = computed(() => pickSliceScope(allFrameCount.value, eraFrameCount.value, MAX_SLICE_FRAMES));
const autoSwitched = computed(() => !scopeOverride.value && autoScope.value === SLICE_SCOPE.ERA);
const scope = computed({
  get: () => scopeOverride.value || autoScope.value,
  set: (v) => { scopeOverride.value = v; },
});
const eraName = computed(() => props.timeline?.scenarios?.[props.currentEra]?.name || `第 ${props.currentEra + 1} 段`);

const model = computed(() => {
  try {
    return scope.value === SLICE_SCOPE.ERA ? eraModel.value : allModel.value;
  } catch (_) {
    return {
      frames: [],
      stats: {
        frameCount: 0, eraCount: 0, changeCount: 0, bookmarkCount: 0,
        firstYear: 0, lastYear: 0, firstText: '', lastText: '',
      },
    };
  }
});
const frames = computed(() => model.value.frames);
const stats = computed(() => model.value.stats);
const dates = computed(() => changeDateStats(props.timeline));
/** 导出请求带回去的范围：本剧本 → 段号；全部 → null（与 store/纯函数同一口径） */
const runEra = computed(() => (scope.value === SLICE_SCOPE.ERA ? props.currentEra : null));

const outOfRangeText = computed(() => dates.value.outOfRange
  .slice(0, 6)
  // 这里原写 `provinceNames.value[…]` —— 那是**未声明标识符**（props 已在 120 行用
  // `const props = defineProps(...)` 取出，`provinceNames` 这个名字全文件不存在），
  // 一执行就 `ReferenceError`。触发条件是“易主日期落在时间窗之外”——
  // 正是用户在切片对话框最需要看到的那句提示。由 test_93 的静态守卫抓出。
  .map((d) => `${props.provinceNames[d.provinceId] || d.provinceId} ${d.text || d.year} ∉ [${d.start},${d.end}]`)
  .join('；') + (dates.value.outOfRange.length > 6 ? ` …（另有 ${dates.value.outOfRange.length - 6} 条）` : ''));

function changedText(f) {
  const names = f.changed.map((pid) => props.provinceNames[pid] || pid);
  return names.slice(0, 4).join('、') + (names.length > 4 ? ` 等 ${names.length} 省` : '');
}

function explicitCount(f) {
  return Object.keys(f.explicit || {}).length;
}
</script>

<style scoped>
.sse-overlay {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--ui-overlay);
  font-family: var(--ui-font-sans);
}

.sse-dialog {
  width: min(860px, 94vw);
  max-height: 84vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--ui-card-foreground);
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  font-size: 13px;
  line-height: 1.5;
}

.sse-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 16px;
  padding: 16px 24px;
  border-bottom: 1px solid var(--ui-border-soft);
}

.sse-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.sse-rule {
  flex: none;
  width: 2px;
  height: 36px;
  border-radius: 1px;
  background: var(--ui-primary);
}

.sse-heading-text {
  min-width: 0;
}

.sse-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-family: var(--ui-font-serif);
  font-size: 20px;
  line-height: 1.25;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
}

.sse-title :deep(svg) {
  color: var(--ui-primary);
}

.sse-sub {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted-foreground);
}

.sse-spacer {
  flex: 1 1 auto;
}

.sse-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px;
}

.sse-note {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--ui-muted-foreground);
}

.sse-note strong {
  color: var(--ui-foreground);
  font-weight: 600;
}

.sse-note code {
  padding: 0 4px;
  border-radius: var(--radius-sm);
  background: var(--ui-muted);
  color: var(--ui-foreground);
}

.sse-warn {
  margin: 0 0 8px;
  padding: 8px 12px;
  border: 1px solid var(--ui-warning);
  border-radius: var(--radius-md);
  background: var(--ui-background);
  color: var(--ui-warning);
  font-size: 12px;
  line-height: 1.6;
}

.sse-ok {
  margin: 0 0 8px;
  padding: 8px 12px;
  border: 1px solid var(--ui-success);
  border-radius: var(--radius-md);
  background: var(--ui-background);
  color: var(--ui-success);
  font-size: 12px;
  line-height: 1.6;
}

.sse-dim {
  color: var(--ui-muted-foreground);
}

.sse-dim-block {
  margin: 0 0 8px;
  padding: 8px 12px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--radius-md);
  background: var(--ui-background);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.6;
}

.sse-src {
  white-space: nowrap;
}

.sse-pill-bm {
  margin-right: 4px;
  color: var(--ui-warning);
}

.sse-pill-era {
  margin-right: 4px;
  color: var(--ui-muted-foreground);
}

.sse-pill-ch {
  color: var(--ui-info);
}

.sse-table tr.is-bookmark td {
  background: var(--ui-row-explicit);
}

.sse-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  margin-bottom: 12px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.sse-kv b {
  color: var(--ui-foreground);
  font-variant-numeric: tabular-nums;
}

.sse-scope {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 12px;
}

.sse-scope:focus-visible {
  border-color: var(--ui-ring);
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.sse-list {
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--ui-border-soft);
  border-radius: var(--radius-md);
}

.sse-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.sse-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-muted);
  color: var(--ui-muted-foreground);
  text-align: left;
  font-size: 12px;
  font-weight: 500;
}

.sse-table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border-soft);
  vertical-align: middle;
}

.sse-table tbody tr:last-child td {
  border-bottom: 0;
}

.sse-table tr.is-change td {
  background: var(--ui-row-hover);
}

.sse-table tr.is-out td {
  background: var(--ui-muted);
}

.sse-table tbody tr:hover td {
  background: var(--ui-row-hover);
}

.sse-num {
  width: 56px;
  color: var(--ui-muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.sse-okpill {
  color: var(--ui-success);
}

.sse-warnpill {
  color: var(--ui-warning);
}

.sse-mixpill {
  color: var(--ui-info);
}

.sse-foot {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  padding: 12px 24px;
  border-top: 1px solid var(--ui-border-soft);
}

.sse-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  font-size: 12px;
  color: var(--ui-muted-foreground);
  cursor: pointer;
}

.sse-check input[type="checkbox"] {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--ui-primary);
}

.sse-check input[type="checkbox"]:focus-visible {
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.sse-check select {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  background: var(--ui-field);
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 12px;
}

.sse-check select:focus-visible {
  border-color: var(--ui-ring);
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}

.sse-status {
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--ui-info);
}

.sse-run {
  flex: none;
}

.sse-body::-webkit-scrollbar,
.sse-list::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.sse-body::-webkit-scrollbar-track,
.sse-list::-webkit-scrollbar-track {
  background: transparent;
}

.sse-body::-webkit-scrollbar-thumb,
.sse-list::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border: 3px solid var(--ui-card);
  border-radius: 999px;
}
</style>
