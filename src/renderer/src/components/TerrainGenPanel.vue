<template>
  <div class="tgen" data-testid="terrain-gen-panel">
    <div class="tgen-head">
      <span class="tgen-rule" aria-hidden="true"></span>
      <div class="tgen-heading">
        <strong class="tgen-title">地形生成参数</strong>
        <span class="tgen-sub">同种子 + 同参数 = 同一份地形</span>
      </div>
      <Button variant="ghost" size="xs" class="tgen-x" title="收起面板" aria-label="收起面板" @click="$emit('close')">
        <Icon name="x" :size="14" /><span>收起</span>
      </Button>
    </div>

    <!-- 预设：不是“另一套参数”，只是把下面这些滑杆摆到几组起点（参数表仍只有 utils/terrainParams.js 一份） -->
    <div class="tgen-presets">
      <Button
        v-for="p in presets"
        :key="p.id"
        variant="outline"
        size="xs"
        class="tgen-chip"
        :class="{ on: activePreset === p.id }"
        :data-testid="`tgen-preset-${p.id}`"
        @click="applyPreset(p)"
      >{{ p.name }}</Button>
    </div>

    <div class="tgen-rows">
      <div v-for="f in fields" :key="f.key" class="tgen-row" :title="f.hint">
        <label :for="`tgen-${f.key}`">{{ f.label }}</label>
        <template v-if="f.kind === 'choice'">
          <select
            :id="`tgen-${f.key}`"
            :value="params[f.key]"
            :data-testid="`tgen-${f.key}`"
            @change="setChoice(f.key, $event)"
          >
            <option v-for="o in f.options" :key="o" :value="o">{{ o }} 格</option>
          </select>
        </template>
        <template v-else-if="f.key === 'seed'">
          <input
            :id="`tgen-${f.key}`"
            type="range" :min="f.min" :max="f.max" :step="f.step"
            :value="params[f.key]"
            data-testid="tgen-seed"
            @input="setNum(f.key, $event)"
          >
          <input
            class="tgen-num"
            type="number" :min="f.min" :max="f.max" :step="f.step"
            :value="params[f.key]"
            data-testid="tgen-seed-num"
            @change="setNum(f.key, $event)"
          >
          <Button variant="outline" size="xs" class="tgen-dice" title="换一个种子（确定性推进，可复现）" data-testid="tgen-dice" @click="dice">
            <Icon name="refresh-cw" :size="13" /><span class="tgen-dice-txt">换种子</span>
          </Button>
        </template>
        <template v-else-if="f.kind === 'optional-int'">
          <select
            :id="`tgen-${f.key}`"
            :value="params[f.key] === null ? 'auto' : 'fixed'"
            :data-testid="`tgen-${f.key}-mode`"
            @change="setAxisMode($event)"
          >
            <option value="auto">随种子</option>
            <option value="fixed">固定走向</option>
          </select>
          <input
            v-if="params[f.key] !== null"
            type="range" :min="f.min" :max="f.max" :step="f.step"
            :value="params[f.key]"
            :data-testid="`tgen-${f.key}`"
            @input="setNum(f.key, $event)"
          >
          <span class="tgen-val">{{ params[f.key] === null ? '—' : params[f.key] + '°' }}</span>
        </template>
        <template v-else>
          <input
            :id="`tgen-${f.key}`"
            type="range" :min="f.min" :max="f.max" :step="f.step"
            :value="params[f.key]"
            :data-testid="`tgen-${f.key}`"
            @input="setNum(f.key, $event)"
          >
          <span class="tgen-val">{{ f.kind === 'int' ? Math.round(Number(params[f.key])) : Number(params[f.key]).toFixed(f.step < 0.1 ? 2 : 1) }}{{ f.key === 'latitudeSpanDeg' ? '°' : '' }}</span>
        </template>
      </div>
    </div>

    <!-- 重生成保留手绘（2026-10-28，补 §3.2 欠账）：默认开；关掉 = 用户明确要“彻底重来” -->
    <label
      class="tgen-check"
      title="重生成时把这张地图上已手绘/笔刷改过的高度按坐标写回新地形（只对同种子有效）；关掉 = 手绘全部丢弃，彻底重来"
    >
      <input type="checkbox" v-model="keepHandEdits" data-testid="tgen-keep-hand" />
      重生成保留手绘地形
      <span class="tgen-sub">（同种子才有效；关掉等于彻底重来）</span>
    </label>

    <label
      v-if="!isPlanet"
      class="tgen-check"
      title="生成地形时顺手给山系/海域/平原起名（同种子同名字）。只补空：这类注记你已经有了，就一条都不加；关掉 = 不生成注记"
    >
      <input type="checkbox" v-model="autoLabels" data-testid="tgen-auto-labels" />
      同时生成地形注记
      <span class="tgen-sub">（山系/海域/平原自动起名；只补空，可在“地形注记”面板改）</span>
    </label>

    <div class="tgen-cands-head">
      <span>候选（同参数、不同种子）</span>
      <Button variant="outline" size="xs" class="tgen-mini" :disabled="busy" data-testid="tgen-preview" @click="runPreview">
        {{ busy ? '生成中…' : '重新出候选' }}
      </Button>
      <span v-if="elapsedMs != null" class="tgen-sub">{{ elapsedMs }} ms</span>
    </div>
    <div class="tgen-cands">
      <Button
        v-for="(c, i) in candidates"
        :key="c.id"
        variant="outline"
        size="xs"
        class="tgen-cand"
        :class="{ on: i === selected }"
        :data-testid="`tgen-cand-${i}`"
        :title="`种子 ${c.seed} · 走向 ${c.axis == null ? '—' : c.axis + '°'} · 裂谷 ${c.rifts} 条`"
        @click="selected = i"
      >
        <canvas :ref="(el) => setCanvas(i, el)" width="132" height="84" />
        <span class="tgen-cand-name">候选 {{ ['一', '二', '三', '四'][i] || i + 1 }}</span>
        <span class="tgen-cand-meta">种子 {{ c.seed }}</span>
      </Button>
      <div v-if="!candidates.length && !busy" class="tgen-empty">还没有候选 —— 点“重新出候选”</div>
    </div>

    <div v-if="warn" class="tgen-warn">{{ warn }}</div>
    <div v-if="paramWarn" class="tgen-warn">{{ paramWarn }}</div>
    <!-- 2026-11-08：参数改了但候选没重出 → 应用用的是**改之前**的参数（实测：把侵蚀拖到 2 轮，
         应用出来的地形与 0 轮一模一样，`structure.erode` 还是 null）。不静默，直接把话说出来。 -->
    <div v-if="stale" class="tgen-warn" data-testid="tgen-stale">
      参数已改 —— 先点“重新出候选”再应用（否则应用的是改之前的参数）
    </div>

    <div class="tgen-actions">
      <Button
        variant="default"
        size="xs"
        class="tgen-btn primary"
        :disabled="busy || !candidates.length || stale"
        data-testid="tgen-apply"
        @click="apply"
      >应用所选（一条撤销）</Button>
      <Button variant="outline" size="xs" class="tgen-btn" data-testid="tgen-cancel" @click="$emit('close')">取消</Button>
    </div>
    <div class="tgen-note">
      应用会**替换**现有地形高度图（一条 Ctrl+Z 可撤回）；缩略图是粗网格预览，应用时按你选的精度重算。
      气候（温度/降水/群系）随地形一起按纬度与离岸距离派生。
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';
import {
  DEFAULT_TERRAIN_PARAMS, TERRAIN_PARAM_FIELDS, TERRAIN_PRESETS,
  normalizeTerrainParams, describeTerrainParams, rollSeed,
} from '../utils/terrainParams';
import { SEA_LEVEL } from '../utils/heightMath';
import { drawHeightThumb } from '../utils/heightThumb';

const props = defineProps({
  baseMapKey: { type: String, default: '' },
  // A6（2026-10-29）：面板也能用在**行星**上 —— 传 planetId 就写 `mapData[planetId].heightmap`，
  // 推演 / 手绘搬移 / 气候派生仍是同一份实现（store 侧 `synthesizeTerrainInto`）。
  planetId: { type: String, default: '' },
  hasHeightmap: { type: Boolean, default: false },
});
const emit = defineEmits(['apply', 'close']);

const isPlanet = computed(() => !!props.planetId);
const targetName = computed(() => (isPlanet.value ? '这颗行星' : '这张底图'));

const store = useGeodataStore();
const fields = TERRAIN_PARAM_FIELDS;
const presets = TERRAIN_PRESETS;

const params = reactive({ ...DEFAULT_TERRAIN_PARAMS });
const activePreset = ref('default');
const candidates = ref([]);
const selected = ref(0);
const busy = ref(false);
const elapsedMs = ref(null);
const warn = ref('');
const paramWarn = ref('');
// 参数改过、但候选还是上一批 → `apply()` 用的是**候选快照**（`c.params`），会静默用旧参数。
// 2026-11-08 实测：侵蚀轮数拖到 2 再应用，地形与 0 轮逐字节相同、`structure.erode` 仍为 null。
const stale = ref(false);
const keepHandEdits = ref(true);
// 生成即出地形注记（2026-11-04）：默认开 —— 用户不该为了有山名/海名再点一遍面板逐条起名。
// 只补空：已有山系/海域/平原注记的那一种一条都不加（见 utils/terrainLabels.js#mergeAutoTerrainLabels）。
const autoLabels = ref(true);
const canvases = new Map();

function setCanvas(i, el) {
  if (el) canvases.set(i, el);
  else canvases.delete(i);
}

function syncFrom(raw, presetId = '') {
  const { params: p, warnings } = normalizeTerrainParams(raw);
  for (const f of fields) params[f.key] = p[f.key];
  activePreset.value = presetId;
  paramWarn.value = warnings.length
    ? `参数已自动夹取：${warnings.map((w) => `${w.key}${w.from != null ? ` ${w.from}→${w.to}` : '→默认'}`).join('、')}`
    : '';
}

function applyPreset(p) {
  syncFrom(p.params, p.id);
  runPreview();
}

function setNum(key, e) {
  const v = Number(e.target.value);
  if (Number.isFinite(v)) {
    params[key] = v;
    activePreset.value = '';
    paramWarn.value = '';
    stale.value = true;      // 候选还是旧参数 → 应用前必须重出候选
  }
}

function setChoice(key, e) {
  params[key] = Number(e.target.value);
  activePreset.value = '';
  stale.value = true;
}

function setAxisMode(e) {
  params.rangeAxisDeg = e.target.value === 'auto' ? null : (params.rangeAxisDeg ?? 0);
  activePreset.value = '';
  stale.value = true;
}

function dice() {
  params.seed = rollSeed(params.seed);
  activePreset.value = '';
  runPreview();
}

function paramSnapshot() {
  const raw = {};
  for (const f of fields) raw[f.key] = params[f.key];
  return normalizeTerrainParams(raw).params;
}

function runPreview() {
  if (!props.baseMapKey && !props.planetId) { warn.value = `先打开${isPlanet.value ? '一颗行星' : '一张底图'}`; return; }
  busy.value = true;
  warn.value = '';
  // 逐帧让 UI 先画出“生成中”再同步算（推演是同步纯函数；预览用粗网格，单张几十毫秒）
  nextTick(() => {
    const t0 = performance.now();
    let r = null;
    try {
      r = isPlanet.value
        ? store.previewPlanetTerrainSynthesis(props.planetId, paramSnapshot(), { count: 3 })
        : store.previewTerrainSynthesis(props.baseMapKey, paramSnapshot(), { count: 3 });
    } catch (err) {
      warn.value = `候选生成失败：${(err && err.message) || err}`;
    }
    busy.value = false;
    if (!r || r.ok === false) {
      candidates.value = [];
      warn.value = (r && r.message) || warn.value || '候选生成失败';
      return;
    }
    candidates.value = r.candidates;
    selected.value = 0;
    stale.value = false;      // 候选与当前参数同步了
    elapsedMs.value = Math.round(performance.now() - t0);
    if (r.paramWarnings && r.paramWarnings.length) {
      paramWarn.value = `参数已自动夹取：${r.paramWarnings.map((w) => `${w.key}→${w.to}`).join('、')}`;
    }
    nextTick(() => drawAll());
  });
}

// ── 缩略图：三段色（海/低地/高地）—— 与 FMG 面板**共用** `utils/heightThumb.js`（同一高度同一种颜色）──
function drawOne(c) {
  const el = canvases.get(c.index);
  if (!el || !c) return;
  const ctx = el.getContext('2d');
  ctx.clearRect(0, 0, el.width, el.height);
  drawHeightThumb(ctx, { h: c.h, cols: c.cols, rows: c.rows }, { seaLevel: SEA_LEVEL });
}
function drawAll() {
  for (const c of candidates.value) drawOne(c);
}

function apply() {
  const c = candidates.value[selected.value];
  if (!c) return;
  // 兜底（2026-11-08）：按钮虽然 `:disabled` 了，但**程序化 `.click()` 对 disabled 元素是静默 no-op**，
  //    测试/脚本可能绕过去；而且万一将来有人把 disabled 去掉，这里也必须挡住“用旧参数静默生成”。
  if (stale.value) {
    warn.value = '参数已改 —— 先点“重新出候选”再应用（否则应用的是改之前的参数）';
    return;
  }
  busy.value = true;
  nextTick(() => {
    const r = isPlanet.value
      ? store.synthesizePlanetTerrain(props.planetId, {
        params: c.params,
        force: true,
        keepHandEdits: keepHandEdits.value,
      })
      : store.synthesizeBaseMapTerrain(props.baseMapKey, {
        params: c.params,
        force: true,
        keepHandEdits: keepHandEdits.value,
        labels: autoLabels.value,
      });
    busy.value = false;
    if (!r || r.ok === false) {
      warn.value = (r && r.message) || '应用失败';
      return;
    }
    emit('apply', r);
  });
}

// 换底图 / 换行星 → 旧候选作废（否则会把上一张地图的缩略图当成这一张的）
watch(() => [props.baseMapKey, props.planetId], () => {
  candidates.value = [];
  selected.value = 0;
  stale.value = false;
  elapsedMs.value = null;
});

watch(candidates, () => nextTick(() => drawAll()));

const summary = computed(() => describeTerrainParams(paramSnapshot()));

// 打开面板即出一组候选（用户不用先猜“先在哪儿点”）
if (props.baseMapKey || props.planetId) runPreview();
defineExpose({ summary, keepHandEdits, autoLabels });
</script>

<style scoped>
/* 面板颜色走 --ui-* token（深 / 浅主题都能读）；标题宋体 20px + 黄铜竖线 + 12px 副文。 */
.tgen {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  max-width: 680px;
  padding: 12px 16px;
  font-family: var(--ui-font-sans);
  font-size: 13px;
  line-height: 1.5;
  color: var(--ui-card-foreground);
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
}
.tgen-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.tgen-rule { flex: none; width: 2px; height: 36px; border-radius: 1px; background: var(--ui-primary); }
.tgen-heading { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-width: 0; }
.tgen-title {
  font-family: var(--ui-font-serif);
  font-size: 20px;
  line-height: 1.25;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
}
.tgen-sub { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.4; }
.tgen-x { flex: none; color: var(--ui-muted-foreground); }
.tgen-presets { display: flex; gap: 8px; flex-wrap: wrap; }
.tgen-chip { height: 28px; border-radius: 999px; padding: 0 12px; }
.tgen-chip.on { border-color: var(--ui-primary); color: var(--ui-foreground); background: var(--ui-row-explicit); }
.tgen-rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 4px 16px; }
.tgen-check {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  color: var(--ui-card-foreground);
  font-size: 13px;
  cursor: pointer;
}
.tgen-check input[type='checkbox'] { accent-color: var(--ui-primary); }
/* 2026-11-08：标签列原来是**固定 64px** —— “河源海拔门槛 / 成河汇水面积”这种 6 字标签
   会被滑杆压住最后两个字（真机截图才看得见；DOM 判据只查“文本存在”，查不出重叠）。
   改成 `max-content`：列宽跟着**最长标签**走，滑杆吃剩下的宽度。 */
.tgen-row { display: grid; grid-template-columns: max-content minmax(60px, 1fr) auto; align-items: center; gap: 4px 8px; }
.tgen-row > .tgen-dice { grid-column: 2 / -1; justify-self: start; }
.tgen-row label { color: var(--ui-muted-foreground); font-size: 12px; white-space: nowrap; }
.tgen-row input[type='range'] { width: 100%; height: 28px; accent-color: var(--ui-primary); }
.tgen-row select {
  height: 28px;
  background: var(--ui-field);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 8px;
  font-family: inherit;
  font-size: 13px;
}
.tgen-num {
  width: 76px;
  height: 28px;
  background: var(--ui-field);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 8px;
  font-family: inherit;
  font-size: 13px;
}
.tgen-row select:focus-visible,
.tgen-num:focus-visible {
  border-color: var(--ui-ring);
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}
.tgen-val { min-width: 36px; text-align: right; color: var(--ui-muted-foreground); font-size: 12px; font-variant-numeric: tabular-nums; }
.tgen-dice { flex: none; }
.tgen-dice-txt { white-space: nowrap; }
.tgen-cands-head { display: flex; align-items: center; gap: 8px; color: var(--ui-muted-foreground); font-size: 12px; }
.tgen-mini { flex: none; }
.tgen-cands { display: flex; gap: 8px; flex-wrap: wrap; }
.tgen-cand {
  height: auto;
  min-height: 28px;
  padding: 4px;
  gap: 4px;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  white-space: normal;
  border-radius: var(--radius-md);
  background: var(--ui-background);
  color: var(--ui-foreground);
}
.tgen-cand.on { border-color: var(--ui-primary); box-shadow: 0 0 0 1px var(--ui-primary) inset; }
.tgen-cand canvas { display: block; border-radius: var(--radius-sm); width: 132px; height: 84px; }
.tgen-cand-name { font-size: 12px; line-height: 1.4; }
.tgen-cand-meta { font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); }
.tgen-empty { color: var(--ui-muted-foreground); font-size: 12px; padding: 12px 0; }
.tgen-warn { color: var(--ui-warning); font-size: 12px; line-height: 1.6; }
.tgen-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.tgen-btn { white-space: nowrap; }
.tgen-btn.primary { font-weight: 600; }
.tgen-note { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; }
.tgen::-webkit-scrollbar { width: 10px; height: 10px; }
.tgen::-webkit-scrollbar-track { background: transparent; }
.tgen::-webkit-scrollbar-thumb { background: var(--ui-border); border: 3px solid var(--ui-card); border-radius: 999px; }
</style>
