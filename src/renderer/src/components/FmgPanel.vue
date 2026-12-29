<template>
  <div class="fmg" data-testid="fmg-panel">
    <div class="fmg-head">
      <span class="fmg-rule" aria-hidden="true"></span>
      <div class="fmg-heading">
        <strong class="fmg-title">FMG 模板地形</strong>
        <span class="fmg-sub">14 套 Azgaar 模板（大陆 / 群岛 / 环礁 / 地中海…）→ 直接出高度图</span>
      </div>
      <Button variant="ghost" size="xs" class="fmg-x" title="收起面板" aria-label="收起面板" @click="$emit('close')">
        <Icon name="x" :size="14" /><span>收起</span>
      </Button>
    </div>

    <div class="fmg-rows">
      <div class="fmg-row">
        <label>模板</label>
        <select v-model="params.template" data-testid="fmg-template" @change="runPreview">
          <option v-for="t in templates" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
      </div>
      <div class="fmg-row">
        <label>种子</label>
        <input type="number" class="fmg-num" min="1" max="999999" v-model.number="params.seed" data-testid="fmg-seed" @change="runPreview" />
        <Button variant="outline" size="xs" class="fmg-dice" title="换一个种子（确定性推进，可复现）" data-testid="fmg-dice" @click="dice">
          <Icon name="refresh-cw" :size="13" /><span>换个种子</span>
        </Button>
      </div>
      <div class="fmg-row">
        <label>陆地</label>
        <input type="range" min="5" max="90" step="1" v-model.number="coveragePct" data-testid="fmg-coverage" />
        <span class="fmg-val">{{ coveragePct }}%</span>
      </div>
      <div class="fmg-row">
        <label>崎岖度</label>
        <input type="range" min="0" max="100" step="5" v-model.number="params.roughness" data-testid="fmg-roughness" />
        <span class="fmg-val">{{ params.roughness }}</span>
      </div>
      <div class="fmg-row">
        <label title="生成省时留下多少“无主”连片荒野（世界档读得出来的一层；0 = 全归属）">无主</label>
        <input type="range" min="0" max="40" step="1" v-model.number="params.unownedPct" data-testid="fmg-unowned" />
        <span class="fmg-val">{{ params.unownedPct }}%</span>
      </div>
      <div class="fmg-row">
        <label title="山脊幅度：0 = 纯缓坡（与旧世界一致），越大山脉越明显">山脊</label>
        <input type="range" min="0" max="80" step="2" v-model.number="params.ridgeAmp" data-testid="fmg-ridge" />
        <span class="fmg-val">{{ params.ridgeAmp }}</span>
      </div>
      <div class="fmg-row">
        <label title="起伏强度：整幅地形的高低差（0.2 = 很平，2 = 极端）">起伏</label>
        <input type="range" min="0.2" max="2" step="0.1" v-model.number="params.relief" data-testid="fmg-relief" />
        <span class="fmg-val">{{ params.relief }}</span>
      </div>
      <div class="fmg-row">
        <label title="地形精度：每省大约多少格。越大细节越细，也越慢">细节</label>
        <input type="range" min="6" max="30" step="2" v-model.number="params.cellsPerProvince" data-testid="fmg-detail" />
        <span class="fmg-val">{{ params.cellsPerProvince }}</span>
      </div>
      <div class="fmg-row">
        <label title="全球地图：四边留海、高纬破碎；局部地图：不强制留海，陆地可直接顶满图幅边界">范围</label>
        <select v-model.number="params.mapScope" data-testid="fmg-map-scope">
          <option :value="1">全球地图</option>
          <option :value="0">局部地图</option>
        </select>
        <span class="fmg-val"></span>
      </div>
      <div class="fmg-row">
        <label>精度</label>
        <select v-model.number="params.cells" data-testid="fmg-cells">
          <option :value="2000">2k 格（快）</option>
          <option :value="8000">8k 格</option>
          <option :value="16000">16k 格</option>
          <option :value="32000">32k 格</option>
        </select>
      </div>
    </div>

    <!-- 2026-12-23：cells 生成器全部可调参数（默认折叠；默认值 = CELLS_GEN_DEFAULTS，点“生成省（cells）”仍一键出图） -->
    <details class="fmg-adv" data-testid="fmg-advanced">
      <summary>高级参数（cells 生成省 · {{ ADV_TOTAL }} 项）</summary>
      <div v-for="g in advGroups" :key="g.name" class="fmg-adv-group">
        <div class="fmg-adv-title">{{ g.name }}</div>
        <div class="fmg-adv-grid">
          <label v-for="m in g.items" :key="m.key" class="fmg-adv-row" :title="m.hint || m.label">
            <span class="fmg-adv-label">{{ m.label }}</span>
            <select v-if="m.options" class="fmg-adv-input" v-model.number="cellsExtra[m.key]" :data-testid="'fmg-adv-' + m.key">
              <option v-for="o in m.options" :key="o.v" :value="o.v">{{ o.t }}</option>
            </select>
            <input v-else class="fmg-adv-input" type="number" :min="m.min" :max="m.max" :step="m.step"
                   :placeholder="m.auto ? '自动' : ''" v-model.number="cellsExtra[m.key]" :data-testid="'fmg-adv-' + m.key" />
          </label>
        </div>
      </div>
      <div class="fmg-adv-note">只作用于“生成省（cells）”；上面的模板 / 陆地 / 崎岖度属于“应用所选（FMG 模板地形）”。默认值原样，点“生成省（cells）”仍是一键出图。</div>
    </details>

    <!-- 2026-12-26：历史层参数（之前 newPolitiesPerEra 写死 1，eras / eraSpan 没进面板） -->
    <details class="fmg-adv" data-testid="fmg-history">
      <summary>历史剧本（{{ HIST_FIELDS.length }} 项）</summary>
      <div class="fmg-adv-grid">
        <label v-for="f in HIST_FIELDS" :key="f.key" class="fmg-adv-row" :title="f.hint">
          <span class="fmg-adv-label">{{ f.label }}</span>
          <input class="fmg-adv-input" type="number" :min="f.min" :max="f.max" :step="f.step"
                 v-model.number="histExtra[f.key]" :data-testid="'fmg-hist-' + f.key" />
        </label>
      </div>
      <div class="fmg-adv-note">作用于“生成省（cells）”时顺手生成的多时代剧本（同一条 undo）。默认值即原来的历史层默认。</div>
    </details>

    <label class="fmg-check" title="重生成时把已手绘的高度按图幅相对位置搬到新图（换种子则不保留）。关掉 = 手绘全部丢弃。">
      <input type="checkbox" v-model="keepHandEdits" data-testid="fmg-keep-hand" />
      重生成保留手绘地形
    </label>

    <div class="fmg-cands-head">
      <span>候选（同参数、不同种子）</span>
      <Button variant="outline" size="xs" class="fmg-mini" :disabled="busy" data-testid="fmg-preview" @click="runPreview">
        {{ busy ? '生成中…' : '重新出候选' }}
      </Button>
      <span v-if="elapsedMs != null" class="fmg-sub">{{ elapsedMs }} ms</span>
    </div>
    <div class="fmg-cands">
      <Button
        v-for="(c, i) in candidates"
        :key="c.id"
        variant="outline"
        size="xs"
        class="fmg-cand"
        :class="{ on: i === selected }"
        :data-testid="`fmg-cand-${i}`"
        :title="`种子 ${c.seed} · ${c.cols}×${c.rows} · 陆地 ${(c.landRatio * 100).toFixed(1)}%`"
        @click="selected = i"
      >
        <canvas :ref="(el) => setCanvas(i, el)" width="132" height="84" />
        <span class="fmg-cand-name">候选 {{ ['一', '二', '三', '四'][i] || i + 1 }}</span>
        <span class="fmg-cand-meta">种子 {{ c.seed }} · 陆地 {{ (c.landRatio * 100).toFixed(0) }}%</span>
      </Button>
      <div v-if="!candidates.length && !busy" class="fmg-empty">还没有候选 —— 点“重新出候选”</div>
    </div>

    <div v-if="warn" class="fmg-warn">{{ warn }}</div>

    <div class="fmg-actions">
      <Button variant="default" size="sm" class="fmg-btn primary" :disabled="busy || !candidates.length" data-testid="fmg-apply" @click="apply">
        {{ busy ? '生成中…' : '应用所选（一条撤销）' }}
      </Button>
      <Button variant="outline" size="sm" class="fmg-btn" :disabled="busy" data-testid="cells-generate"
        title="用 cells 引擎生成省与势力（按地图大小给省份密度：约 35×35 世界单位一省；一条 Ctrl+Z 可撤回）"
        @click="generateCells">
        生成省（cells）
      </Button>
      <Button variant="ghost" size="sm" class="fmg-btn" data-testid="fmg-cancel" @click="$emit('close')">取消</Button>
    </div>
    <div class="fmg-note">
      应用会**替换**现有地形高度图（一条 Ctrl+Z 可撤回）。预览是粗网格（{{ previewCells }} 格），
      应用时按你选的精度重算 —— 同种子 + 同参数 = 逐格一致。
      <br>河道不在这一步生成：应用后点“自动河流”（用的是同一套河网追踪，FMG 地形已填平洼地，能长出河）。
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';
// 默认省数按地图面积给（2026-11-29 用户：不做 EU5 超碎地块，EU4 密度够看）
import { cellsDefaultsForSize } from '../utils/cellsDensity';
import { CELLS_GEN_DEFAULTS, GEN_PARAM_META } from '../utils/provinceGen/genDefaults';
import { HISTORY_DEFAULTS } from '../utils/provinceGen/history';
import { TEMPLATE_IDS, HEIGHT_TEMPLATES } from '../utils/fmg/templates';
import { drawHeightThumb } from '../utils/heightThumb';

const props = defineProps({
  baseMapKey: { type: String, default: '' },
  planetId: { type: String, default: '' },
});
const emit = defineEmits(['apply', 'close']);

const store = useGeodataStore();
const templates = TEMPLATE_IDS.map((id) => ({ id, name: HEIGHT_TEMPLATES[id].name }));
const isPlanet = computed(() => !!props.planetId);

const params = reactive({
  template: 'continents', seed: 7, coverage: 0.35, roughness: 0, cells: 8000,
  // 2026-12-11（用户：生成器是给人调参的，不许写死）：下面三项直接进 cells 生成器
  unownedPct: 0, ridgeAmp: CELLS_GEN_DEFAULTS.ridgeAmp, relief: CELLS_GEN_DEFAULTS.relief, cellsPerProvince: 12,
  // 2026-12-19（用户：局部地图的陆地可直接顶满边界）：1 = 全球，0 = 局部
  mapScope: 1,
});
const coveragePct = computed({
  get: () => Math.round(params.coverage * 100),
  set: (v) => { params.coverage = Math.max(0.05, Math.min(0.9, Number(v) / 100)); },
});
// 2026-12-23（用户：“生成器参数尽量全部暴露”）：cells 生成器里**没在主行出现的**参数全部进“高级参数”。
// 主行已有 seed/unowned/ridgeAmp/relief/cellsPerProvince/mapScope（meta 标 basic:true），
// 这里只列其余；默认值直接取 CELLS_GEN_DEFAULTS（点一下出图的行为不变）。
const ADV_META = GEN_PARAM_META.filter((m) => !m.basic);
const ADV_TOTAL = ADV_META.length;
const advGroups = [];
for (const m of ADV_META) {
  let g = advGroups.find((x) => x.name === m.group);
  if (!g) { g = { name: m.group, items: [] }; advGroups.push(g); }
  g.items.push(m);
}
const cellsExtra = reactive({});
for (const m of ADV_META) cellsExtra[m.key] = m.auto ? '' : CELLS_GEN_DEFAULTS[m.key];
// 2026-12-26：历史层参数（默认值直接取 HISTORY_DEFAULTS，避免和 history.js 双源漂移）。
const HIST_FIELDS = [
  { key: 'eras', label: '时代数', min: 1, max: 6, step: 1, hint: '1–6 个时代；默认 3' },
  { key: 'eraSpan', label: '每代年数', min: 20, max: 2000, step: 10, hint: '每个时代跨度（年）；默认 200' },
  { key: 'newPolitiesPerEra', label: '每代新势力', min: 0, max: 8, step: 1, hint: '每代最多新生几个正常势力；0 = 不新增（默认 1）' },
  { key: 'maxWarsPerEra', label: '每代战争上限', min: 0, max: 80, step: 1, hint: '每代最多几场战争；0 = 不打仗（默认 12）' },
  { key: 'warsRatio', label: '战争比例', min: 0, max: 1, step: 0.05, hint: '每代参战规模比例（活势力数 × 比例，受上限约束）；0 = 不打仗（默认 0.3）' },
  { key: 'targetSmallChance', label: '专挑小国', min: 0, max: 1, step: 0.05, hint: '专门挑最小邻接势力开战的概率（默认 0.5）' },
  { key: 'maxCessionsPerWar', label: '每战胜割地上限', min: 1, max: 20, step: 1, hint: '每场非灭国战最多割几省（默认 5）' },
  { key: 'annexSize', label: '灭国规模阈值', min: 0, max: 50, step: 1, hint: '败方省份数不大于此值时，可能被整国吞并（默认 6）' },
  { key: 'annexChance', label: '灭国概率', min: 0, max: 1, step: 0.05, hint: '满足灭国规模阈值时整国吞并的概率（默认 0.5）' },
  { key: 'rebelFactionsPerEra', label: '每代叛军', min: 0, max: 12, step: 1, hint: '每代最多新爆发几支隐藏叛军；0 = 关（默认 2）' },
  { key: 'rebelCaptureMax', label: '叛军占省上限', min: 1, max: 8, step: 1, hint: '每支叛军最多占领几省（默认 2）' },
];
const histExtra = reactive({});
for (const f of HIST_FIELDS) histExtra[f.key] = HISTORY_DEFAULTS[f.key];
const keepHandEdits = ref(true);
const candidates = ref([]);
const selected = ref(0);
const busy = ref(false);
const elapsedMs = ref(null);
const previewCells = ref(2500);
const warn = ref('');
const canvases = new Map();

function setCanvas(i, el) {
  if (el) canvases.set(i, el);
  else canvases.delete(i);
}

function snapshot() {
  return { ...params, coverage: coveragePct.value / 100 };
}

function runPreview() {
  if (!props.baseMapKey && !props.planetId) { warn.value = '先打开一张地图'; return; }
  busy.value = true;
  warn.value = '';
  nextTick(() => {
    const t0 = performance.now();
    let r = null;
    try {
      const target = isPlanet.value
        ? { kind: 'planet', planetId: props.planetId }
        : { kind: 'basemap', key: props.baseMapKey };
      r = store.previewFmgTerrain(target, snapshot(), { count: 3, cells: 2500 });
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
    previewCells.value = r.previewCells || 2500;
    selected.value = 0;
    elapsedMs.value = Math.round(performance.now() - t0);
    nextTick(() => drawAll());
  });
}

function drawAll() {
  for (let i = 0; i < candidates.value.length; i++) {
    const c = candidates.value[i];
    const el = canvases.get(i);
    if (!el || !c) continue;
    const ctx = el.getContext('2d');
    ctx.clearRect(0, 0, el.width, el.height);
    drawHeightThumb(ctx, { h: c.h, cols: c.cols, rows: c.rows });
  }
}

function dice() {
  params.seed = Math.max(1, (Math.floor(params.seed * 1.6180339887) % 997) + 1);
  runPreview();
}

/**
 * 当前底图的世界包围盒。生成省按它算默认规模 —— 与 `generateCellsProvinces` 取 width/height
 * 的口径一致（已有省时取省包围盒；空底图回落 1600×1000）。
 */
function mapSizeForCells() {
  const bm = (store.baseMaps && store.baseMaps[props.baseMapKey]) || null;
  let maxX = 0, maxY = 0;
  for (const p of (bm && bm.terrain) || []) {
    for (const q of (p && p.points) || []) {
      const x = Array.isArray(q) ? Number(q[0]) : Number(q && q.x);
      const y = Array.isArray(q) ? Number(q[1]) : Number(q && q.y);
      if (Number.isFinite(x) && x > maxX) maxX = x;
      if (Number.isFinite(y) && y > maxY) maxY = y;
    }
  }
  return { width: maxX, height: maxY };
}

/**
 * 生成省（cells 引擎，P5-b）：一次写底图的省与剧本的势力/归属（一条 Ctrl+Z 可撤回）。
 * 行星侧暂不支持（cells 目前只接剧本底图）。
 */
function generateCells() {
  if (isPlanet.value) { warn.value = '行星侧暂不支持 cells 生成省 —— 请在剧本底图上用。'; return; }
  if (!props.baseMapKey) { warn.value = '先打开一张底图'; return; }
  busy.value = true;
  warn.value = '';
  nextTick(() => {
    let r = null;
    try {
      const size = mapSizeForCells();
      const defaults = cellsDefaultsForSize(size.width, size.height);
      // 高级参数：auto 项（省数/势力数）留空走面积默认；其余按面板值（默认 = CELLS_GEN_DEFAULTS）
      const extra = {};
      for (const m of ADV_META) {
        if (m.auto) continue;
        const v = cellsExtra[m.key];
        if (v === '' || v == null) continue;
        const n = Number(v);
        if (Number.isFinite(n)) extra[m.key] = n;
      }
      const hist = {};
      for (const f of HIST_FIELDS) {
        const v = histExtra[f.key];
        if (v === '' || v == null) continue;
        const n = Number(v);
        if (Number.isFinite(n)) hist[f.key] = n;
      }
      const provinces = cellsExtra.provinces === '' || cellsExtra.provinces == null
        ? defaults.provinces : Number(cellsExtra.provinces);
      const polities = cellsExtra.polities === '' || cellsExtra.polities == null
        ? defaults.polities : Number(cellsExtra.polities);
      r = store.generateCellsProvinces(props.baseMapKey, {
        provinces: Number.isFinite(provinces) ? provinces : defaults.provinces,
        polities: Number.isFinite(polities) ? polities : defaults.polities,
        seed: params.seed,
        // 无主是**生成参数**，不写死（用户 2026-12-11 S03）：0 = 全归属，默认 0 向后兼容。
        unowned: params.unownedPct / 100,
        // 地形/精度同理（见 `utils/provinceGen/genDefaults.js`：默认值只在那里写一次）
        ridgeAmp: params.ridgeAmp,
        relief: params.relief,
        cellsPerProvince: params.cellsPerProvince,
        mapScope: params.mapScope,
        ...extra,
        ...hist,
      });
    } catch (err) {
      r = { ok: false, message: `生成失败：${(err && err.message) || err}` };
    }
    busy.value = false;
    if (!r || r.ok === false) { warn.value = (r && r.message) || '生成失败'; return; }
    warn.value = r.message;
    emit('close');            // 关面板，让用户直接看到新地图
  });
}

function apply() {
  const c = candidates.value[selected.value];
  if (!c) return;
  busy.value = true;
  warn.value = '';
  nextTick(() => {
    const target = isPlanet.value
      ? { kind: 'planet', planetId: props.planetId }
      : { kind: 'basemap', key: props.baseMapKey };
    const r = store.applyFmgTerrain(target, { ...snapshot(), seed: c.seed }, {
      force: true,
      keepHandEdits: keepHandEdits.value,
    });
    busy.value = false;
    if (!r || r.ok === false) {
      warn.value = (r && r.message) || '应用失败';
      return;
    }
    emit('apply', r);
  });
}

watch(() => [props.baseMapKey, props.planetId], () => {
  candidates.value = [];
  selected.value = 0;
  elapsedMs.value = null;
});
watch(candidates, () => nextTick(() => drawAll()));

if (props.baseMapKey || props.planetId) runPreview();
</script>

<style scoped>
/* 深 / 浅主题共用 token：面板底 --ui-card、边 --ui-border、圆角 --radius-lg、阴影 --shadow-lg；
   标题宋体 20px + 黄铜竖线 + 12px 副文（按 showroom 样板）。 */
.fmg {
  display: flex;
  flex-direction: column;
  gap: 8px;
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
.fmg-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.fmg-rule { flex: none; width: 2px; height: 36px; border-radius: 1px; background: var(--ui-primary); }
.fmg-heading { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-width: 0; }
.fmg-title {
  font-family: var(--ui-font-serif);
  font-size: 20px;
  line-height: 1.25;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
}
.fmg-sub { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.4; }
.fmg-x { flex: none; color: var(--ui-muted-foreground); }
.fmg-rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 4px 16px; }
.fmg-row { display: grid; grid-template-columns: 64px 1fr auto; align-items: center; gap: 8px; }
.fmg-row label { color: var(--ui-muted-foreground); font-size: 12px; white-space: nowrap; }
.fmg-row input[type='range'] { width: 100%; height: 28px; accent-color: var(--ui-primary); }
.fmg-row select {
  height: 28px;
  background: var(--ui-field);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 8px;
  font-family: inherit;
  font-size: 13px;
}
.fmg-num {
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
.fmg-row select:focus-visible,
.fmg-num:focus-visible,
.fmg-adv-input:focus-visible {
  border-color: var(--ui-ring);
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}
.fmg-val { min-width: 36px; text-align: right; color: var(--ui-muted-foreground); font-size: 12px; font-variant-numeric: tabular-nums; }
.fmg-dice { flex: none; white-space: nowrap; }
.fmg-check {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  color: var(--ui-card-foreground);
  font-size: 13px;
  cursor: pointer;
}
.fmg-check input[type='checkbox'] { accent-color: var(--ui-primary); }
.fmg-adv { border: 1px solid var(--ui-border); border-radius: var(--radius-md); padding: 4px 12px; }
.fmg-adv > summary {
  min-height: 28px;
  cursor: pointer;
  color: var(--ui-foreground);
  font-size: 13px;
  font-weight: 600;
  padding: 4px 0;
}
.fmg-adv > summary:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.fmg-adv-group { margin-top: 8px; }
.fmg-adv-title { color: var(--ui-muted-foreground); font-size: 12px; margin-bottom: 4px; }
.fmg-adv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(176px, 1fr)); gap: 4px 12px; }
.fmg-adv-row {
  display: grid;
  grid-template-columns: 92px 1fr;
  align-items: center;
  gap: 8px;
  color: var(--ui-card-foreground);
  font-size: 12px;
}
.fmg-adv-label { color: var(--ui-muted-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fmg-adv-input {
  height: 28px;
  background: var(--ui-field);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 8px;
  font-family: inherit;
  font-size: 13px;
  min-width: 0;
}
.fmg-adv-note { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; margin-top: 8px; }
.fmg-cands-head { display: flex; align-items: center; gap: 8px; color: var(--ui-muted-foreground); font-size: 12px; }
.fmg-mini { flex: none; }
.fmg-cands { display: flex; gap: 8px; flex-wrap: wrap; }
.fmg-cand {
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
.fmg-cand.on { border-color: var(--ui-primary); box-shadow: 0 0 0 1px var(--ui-primary) inset; }
.fmg-cand canvas { display: block; border-radius: var(--radius-sm); width: 132px; height: 84px; }
.fmg-cand-name { font-size: 13px; line-height: 1.4; }
.fmg-cand-meta { font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); }
.fmg-empty { color: var(--ui-muted-foreground); font-size: 12px; padding: 12px 0; }
.fmg-warn { color: var(--ui-warning); font-size: 12px; line-height: 1.6; }
.fmg-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.fmg-btn { white-space: nowrap; }
.fmg-btn.primary { font-weight: 600; }
.fmg-note { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; }
.fmg::-webkit-scrollbar { width: 10px; height: 10px; }
.fmg::-webkit-scrollbar-track { background: transparent; }
.fmg::-webkit-scrollbar-thumb { background: var(--ui-border); border: 3px solid var(--ui-card); border-radius: 999px; }
</style>
