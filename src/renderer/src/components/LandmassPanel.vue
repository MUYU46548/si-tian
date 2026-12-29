<template>
  <div class="lgen" data-testid="landmass-panel">
    <div class="lgen-head">
      <span class="lgen-rule" aria-hidden="true"></span>
      <div class="lgen-heading">
        <strong class="lgen-title">造陆</strong>
        <span class="lgen-sub">参数生成大陆轮廓 → 用现有铺底切成省（一条撤销）</span>
      </div>
      <Button variant="ghost" size="xs" class="lgen-x" title="收起面板" aria-label="收起面板" @click="$emit('close')">
        <Icon name="x" :size="14" /><span>收起</span>
      </Button>
    </div>

    <div class="lgen-presets">
      <Button
        v-for="p in presets"
        :key="p.id"
        variant="outline"
        size="xs"
        class="lgen-chip"
        :class="{ on: activePreset === p.id }"
        :data-testid="`lgen-preset-${p.id}`"
        @click="applyPreset(p)"
      >{{ p.name }}</Button>
    </div>

    <div class="lgen-rows">
      <!-- 2026-11-27（尺度三件套）：新图的世界框不再写死 1800×1000。省越多/越想放大看
           省内细节，就把世界框开大；地形精度默认按“省份数 × 陆地占比”自动算。 -->
      <div class="lgen-row" title="新地图的世界坐标范围（已有地图不会因此缩回已画范围）。省多时把世界框开大，省在世界上才有足够尺寸。">
        <label>世界尺寸</label>
        <input class="lgen-num" type="number" min="1200" max="20000" step="100"
               v-model.number="params.worldWidth" data-testid="lgen-worldWidth" />
        <span class="lgen-sub">×</span>
        <input class="lgen-num" type="number" min="800" max="12000" step="100"
               v-model.number="params.worldHeight" data-testid="lgen-worldHeight" />
        <span class="lgen-val">{{ params.worldWidth }} × {{ params.worldHeight }}</span>
      </div>
      <div class="lgen-note" data-testid="lgen-scale-hint">
        地形精度：{{ params.terrainCells > 0 ? `${params.terrainCells} 格（手填）` : `自动 ${autoCells} 格` }}；
        目标约每省直径 6 格。省数 / 世界尺寸改变时自动值跟着变。
      </div>
      <div v-if="params.provinceCount >= 2000" class="lgen-warn" data-testid="lgen-scale-warn">
        省数 {{ params.provinceCount }}：铺底和开图都会明显变慢（地形 {{ autoCells }} 格）。
        建议先小批量试一张，确认手感再上大规模。
      </div>
      <div v-for="f in visibleFields" :key="f.key" class="lgen-row" :title="f.hint">
        <label>{{ f.label }}</label>
        <template v-if="f.kind === 'enum'">
          <select :value="params[f.key]" :data-testid="`lgen-${f.key}`" @change="setEnum(f.key, $event)">
            <option v-for="o in f.options" :key="o" :value="o">{{ shapeName(o) }}</option>
            <option v-if="!f.options.includes(params[f.key])" :value="params[f.key]">{{ params[f.key] }}</option>
          </select>
        </template>
        <template v-else-if="f.key === 'seed'">
          <input type="range" :min="f.min" :max="f.max" :step="f.step" :value="params[f.key]"
                 data-testid="lgen-seed" @input="setNum(f.key, $event)">
          <input class="lgen-num" type="number" :min="f.min" :max="f.max" :step="f.step"
                 :value="params[f.key]" data-testid="lgen-seed-num" @change="setNum(f.key, $event)">
          <Button variant="outline" size="xs" class="lgen-dice" title="换一个种子（确定性推进）" data-testid="lgen-dice" @click="dice">
            <Icon name="refresh-cw" :size="13" /><span>换个种子</span>
          </Button>
        </template>
        <template v-else-if="f.key === 'provinceCount'">
          <input type="range" :min="f.min" :max="f.max" :step="f.step" :value="params[f.key]"
                 data-testid="lgen-provinceCount" @input="setNum(f.key, $event)">
          <!-- 上万省时滑块太粗：给一个数字框（范围仍走 normalizeLandParams 夹取） -->
          <input class="lgen-num" type="number" :min="f.min" :max="f.max" :step="f.step"
                 :value="params[f.key]" data-testid="lgen-provinceCount-num" @change="setNum(f.key, $event)">
          <span class="lgen-val">{{ params[f.key] }}</span>
        </template>
        <template v-else>
          <input type="range" :min="f.min" :max="f.max" :step="f.step" :value="params[f.key]"
                 :data-testid="`lgen-${f.key}`" @input="setNum(f.key, $event)">
          <span class="lgen-val">{{ fmt(f) }}</span>
        </template>
      </div>
    </div>

    <!-- A5（2026-10-29）的“保留手绘地形”开关已随“应用”一起退掉（2026-12-03）：
         面板只出形状候选、不落库，世界生成统一走 `generateWorld`（cells）。
         开关没有写口就是死控件（点了没反应），不留。 -->

    <div class="lgen-cands-head">
      <span>候选（同参数、不同种子）</span>
      <Button variant="outline" size="xs" class="lgen-mini" :disabled="busy" data-testid="lgen-preview" @click="runPreview">重新出候选</Button>
      <span v-if="previewMs != null" class="lgen-sub">{{ previewMs }} ms</span>
    </div>
    <div class="lgen-cands">
      <Button
        v-for="(c, i) in candidates"
        :key="c.id"
        variant="outline"
        size="xs"
        class="lgen-cand"
        :class="{ on: i === selected }"
        :data-testid="`lgen-cand-${i}`"
        :title="`种子 ${c.seed} · ${c.stats.ringCount} 个环 · 陆地 ${(c.stats.landRatio * 100).toFixed(1)}%`"
        @click="selected = i"
      >
        <canvas :ref="(el) => setCanvas(i, el)" width="184" height="108" />
        <span class="lgen-cand-name">候选 {{ ['一', '二', '三', '四'][i] || i + 1 }}</span>
        <span class="lgen-cand-meta">种子 {{ c.seed }} · {{ (c.stats.landRatio * 100).toFixed(0) }}% 陆地</span>
      </Button>
      <div v-if="!candidates.length && !busy" class="lgen-empty">还没有候选 —— 点“重新出候选”</div>
    </div>

    <div v-if="warn" class="lgen-warn">{{ warn }}</div>
    <div v-if="progress" class="lgen-progress" data-testid="lgen-progress">{{ progress }}</div>

    <div class="lgen-actions">
      <!-- 2026-12-03（用户拍板“把 cells 作为唯一生成器”）：这里原来有“造陆并铺 N 省”，
           它走的是 `generateLandmass`（Voronoi 凸块铺底）—— 第二套世界生成器，已退掉。
           本面板现在**只出形状候选、不落库**：真要生成世界，去简易模式 / FMG 面板的“生成省（cells）”。 -->
      <Button variant="outline" size="sm" class="lgen-btn" data-testid="lgen-cancel" @click="$emit('close')">关闭</Button>
    </div>
    <div class="lgen-note">
      本面板**只做形状预览，不改数据**（旧铺底路已退掉，世界生成统一走 cells）。
      缩略图里的海岸线来自轮廓、山地河湖来自同一份地形高度图（绿=低地、褐=山地、灰=高山），
      只用来看“造出来的陆地大概长什么样”。
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';
import {
  DEFAULT_LAND_PARAMS, LAND_PARAM_FIELDS, LAND_PRESETS,
  normalizeLandParams, describeLandParams, rollSeed, resolveLandTerrainCells,
} from '../utils/terrainParams';
import { reliefRgb } from '../utils/landmassRelief';

const props = defineProps({
  baseMapKey: { type: String, default: '' },
  hasTerrain: { type: Boolean, default: false },
});
const emit = defineEmits(['close']);   // 'apply' 已退（世界生成统一走 cells）

const store = useGeodataStore();
const fields = LAND_PARAM_FIELDS;
const presets = LAND_PRESETS;
// 世界尺寸单独一行（数字框，不走滑杆）；其余字段走通用渲染
const visibleFields = computed(() => fields.filter((f) => f.key !== 'worldWidth' && f.key !== 'worldHeight'));

const params = reactive({ ...DEFAULT_LAND_PARAMS });
// 自动地形精度（0 = 自动）：随“省份数 / 世界尺寸 / 陆地占比”即时变化，面板上直接看得见
const autoCells = computed(() => resolveLandTerrainCells(params));
const activePreset = ref('continent');
const candidates = ref([]);
const selected = ref(0);
const busy = ref(false);
const previewMs = ref(null);
const warn = ref('');
const progress = ref('');
const canvases = new Map();

function shapeName(id) {
  return { continent: '圆润大陆', elongated: '长条大陆', archipelago: '群岛' }[id] || id;
}
function setCanvas(i, el) {
  if (el) canvases.set(i, el); else canvases.delete(i);
}
function fmt(f) {
  if (f.key === 'landRatio') return `${(Number(params[f.key]) * 100).toFixed(0)}%`;
  if (f.key === 'terrainCells') {
    return Number(params[f.key]) > 0 ? `${params[f.key]} 格` : `自动 ${autoCells.value} 格`;
  }
  return f.kind === 'int' ? String(params[f.key]) : Number(params[f.key]).toFixed(2);
}
function syncFrom(raw, presetId = '') {
  const { params: p } = normalizeLandParams(raw);
  for (const f of fields) params[f.key] = p[f.key];
  activePreset.value = presetId;
}
function applyPreset(p) {
  syncFrom(p.params, p.id);
  runPreview();
}
function setNum(key, e) {
  const v = Number(e.target.value);
  if (Number.isFinite(v)) { params[key] = v; activePreset.value = ''; warn.value = ''; }
}
function setEnum(key, e) {
  params[key] = e.target.value;
  activePreset.value = '';
}
function dice() {
  params.seed = rollSeed(params.seed);
  activePreset.value = '';
  runPreview();
}
function snapshot() {
  const raw = {};
  for (const f of fields) raw[f.key] = params[f.key];
  return normalizeLandParams(raw).params;
}
function runPreview() {
  if (!props.baseMapKey) { warn.value = '先选一张底图'; return; }
  busy.value = true;
  warn.value = '';
  nextTick(() => {
    const t0 = performance.now();
    let r = null;
    try {
      r = store.previewLandmass(props.baseMapKey, snapshot(), { count: 3 });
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
    previewMs.value = Math.round(performance.now() - t0);
    if (r.params) syncFrom(r.params, activePreset.value);
    nextTick(() => drawAll());
  });
}

// ── 缩略图：地形底图（高度栅格 + 山体阴影）+ 海岸线；没有地形数据时退回平涂 ────────
//
// v4（2026-10-25）：v3 的缩略图是一块**平涂的土黄**，只能看轮廓、看不出山与水。
// 现在造陆会顺带合成一份地形高度图（`terrainSynthesis`），这里把它染成地形图：
//   · 色带走 `utils/landmassRelief.js`（与出图工具**同一份**，否则预览与出图不同色）；
//   · 叠一层山体阴影（左上光源），山脊/谷地才看得出来；
//   · 湖泊（洞）与海岸线仍按矢量描，保证与真正铺底的轮廓一致。
function drawRelief(ctx, c, X, Y, s) {
  const r = c.relief;
  if (!r || !r.data || !r.w || !r.h) return false;
  // 必须用**地形栅格自己的**海平面：`stats.seaLevel` 是体元场的分位数
  //    （长条 / 低占比时能低到 12），而合成地形的高度口径是 20 —— 混用会让整片海
  //    显示成“浅水色”，画面上就是一块比外面更亮的方框（实测踩到）。
  const sea = Number.isFinite(r.seaLevel) ? r.seaLevel
    : (Number.isFinite(c.stats && c.stats.seaLevel) ? c.stats.seaLevel : 20);
  const off = document.createElement('canvas');
  off.width = r.w;
  off.height = r.h;
  const octx = off.getContext('2d');
  if (!octx) return false;
  const img = octx.createImageData(r.w, r.h);
  const px = img.data;
  const at = (i, j) => r.data[Math.min(r.h - 1, j) * r.w + Math.min(r.w - 1, i)] * (100 / 255);
  for (let j = 0; j < r.h; j++) {
    for (let i = 0; i < r.w; i++) {
      const hv = at(i, j);
      const [cr, cg, cb] = reliefRgb(hv, sea);
      // 山体阴影只打在**陆地**上：海面是平的，给它叠阴影只会在栅格边缘露出
      // 一圈“比海更深/更浅”的带子（实测：看上去像一张贴图方框）。
      let shade = 1;
      if (hv >= sea) {
        const dx = (at(i + 1, j) - at(Math.max(0, i - 1), j)) * 0.5;
        const dy = (at(i, j + 1) - at(i, Math.max(0, j - 1))) * 0.5;
        // 0.18（不是 0.3）：合成地形里有一层 13 波长的走向噪声，阴影太强会把它放大成
        // 一片“斜向笔触”（缩略图里看着像刷痕）。轻一点才像山体阴影。
        shade = 1 + Math.max(-0.3, Math.min(0.3, (dx + dy) * 0.18));
      }
      const o = (j * r.w + i) * 4;
      px[o] = Math.max(0, Math.min(255, cr * shade));
      px[o + 1] = Math.max(0, Math.min(255, cg * shade));
      px[o + 2] = Math.max(0, Math.min(255, cb * shade));
      px[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  // 栅格的世界坐标 → 画布：`origin`/`spacing` 是它自己的口径（比 bbox 多一圈 pad），
  // 直接铺满画布会与矢量海岸线错开 3%（0.94 的留白），所以按同一套 X/Y 换算贴图。
  const ox0 = (r.origin && Number.isFinite(r.origin.x)) ? r.origin.x : (c.bbox ? c.bbox.minX : 0);
  const oy0 = (r.origin && Number.isFinite(r.origin.y)) ? r.origin.y : (c.bbox ? c.bbox.minY : 0);
  const sp = Number.isFinite(r.spacing) && r.spacing > 0 ? r.spacing : 1;
  const x0 = X(ox0), y0 = Y(oy0);
  const wpx = (r.w - 1) * sp * s, hpx = (r.h - 1) * sp * s;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, x0, y0, wpx, hpx);
  return true;
}

/** 画布用色从主题 token 读，文件里不写死色值。 */
function cssToken(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
function rgbHex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function drawOne(c) {
  const el = canvases.get(c.index);
  if (!el || !c) return;
  const ctx = el.getContext('2d');
  const w = el.width, h = el.height;
  const seaLevel = (c.relief && Number.isFinite(c.relief.seaLevel)) ? c.relief.seaLevel
    : (Number.isFinite(c.stats && c.stats.seaLevel) ? c.stats.seaLevel : 20);
  // 底色必须与地形栅格的**深海色**一致：地形图是矩形贴上去的，
  // 底色差一点就会在画面上露出一个“比海更深”的方框（实测：一眼就看得出是贴图边界）。
  const [sr, sg, sb] = reliefRgb(0, seaLevel);
  ctx.fillStyle = rgbHex([sr, sg, sb]);
  ctx.fillRect(0, 0, w, h);
  const b = c.bbox || { minX: -900, minY: -500, maxX: 900, maxY: 500 };
  const bw = Math.max(1e-6, b.maxX - b.minX), bh = Math.max(1e-6, b.maxY - b.minY);
  const s = Math.min(w / bw, h / bh) * 0.94;
  const ox = (w - bw * s) / 2, oy = (h - bh * s) / 2;
  const X = (x) => ox + (x - b.minX) * s;
  const Y = (y) => oy + (y - b.minY) * s;
  ctx.fillStyle = cssToken('--ui-primary');
  ctx.strokeStyle = cssToken('--ui-warning');
  ctx.lineWidth = 1;
  const trace = (pts) => {
    if (!pts || pts.length < 3) return false;
    ctx.beginPath();
    ctx.moveTo(X(pts[0].x), Y(pts[0].y));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(X(pts[i].x), Y(pts[i].y));
    ctx.closePath();
    return true;
  };
  if (!drawRelief(ctx, c, X, Y, s)) {
    for (const ring of c.rings || []) {
      if (!trace(ring.points)) continue;
      ctx.fill();
      ctx.stroke();
    }
  } else {
    // 海岸线：只描不填（地形底图已经铺过陆地色）
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = cssToken('--ui-primary-foreground');
    for (const ring of c.rings || []) {
      if (!trace(ring.points)) continue;
      ctx.stroke();
    }
    ctx.restore();
  }
  // 河流：只画**最长的 18 条**、0.8px —— 184px 的缩略图上 50 多条会把画面糊成一片蓝。
  // 线宽按“本图最大 discharge”归一（与画布 `basemapRiverWidthPx` 同一条纪律：比的是分布）。
  const rv = Array.isArray(c.rivers) ? c.rivers : [];
  if (rv.length) {
    const shown = rv.slice()
      .sort((a, b) => (Number(b.discharge) || 0) - (Number(a.discharge) || 0))
      .slice(0, 18);
    const maxD = shown.reduce((a, r) => Math.max(a, Number(r.discharge) || 0), 0) || 1;
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = cssToken('--ui-info');
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const r of shown) {
      const pts = r.points || [];
      if (pts.length < 2) continue;
      ctx.lineWidth = 0.55 + 0.75 * Math.sqrt((Number(r.discharge) || 1) / maxD);
      ctx.beginPath();
      ctx.moveTo(X(pts[0].x), Y(pts[0].y));
      for (let i = 1; i < pts.length; i++) ctx.lineTo(X(pts[i].x), Y(pts[i].y));
      ctx.stroke();
    }
    ctx.restore();
  }
  // 湖泊：用海色挖回去（视觉上才能看出“里面有水”，而不是一整块面团）
  ctx.fillStyle = rgbHex([sr, sg, sb]);
  for (const ring of c.rings || []) {
    for (const hole of ring.holes || []) {
      if (!trace(hole)) continue;
      ctx.fill();
    }
  }
}
function drawAll() {
  for (const c of candidates.value) drawOne(c);
}

// 2026-12-03（用户拍板“把 cells 作为唯一生成器”）：原来的 `apply()` 走
// `store.generateLandmass`（Voronoi 凸块铺底）—— 那是第二套世界生成器，已退掉。
// 本面板现在**只出形状候选、不写任何数据**；世界生成统一走 `store.generateWorld`（cells）。
// 旧实现的参数（applyParams / keepHandEdits / 手绘地形迁移）随函数一起删除，没有第二份留在这里。

watch(() => props.baseMapKey, () => {
  candidates.value = [];
  selected.value = 0;
  previewMs.value = null;
});
watch(candidates, () => nextTick(() => drawAll()));

if (props.baseMapKey) runPreview();
defineExpose({ summary: () => describeLandParams(snapshot()) });
</script>

<style scoped>
/* 深 / 浅主题共用 token：面板底 --ui-card、边 --ui-border、圆角 --radius-lg、阴影 --shadow-lg；
   标题宋体 20px + 黄铜竖线 + 12px 副文（按 showroom 样板）。 */
.lgen {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 700px;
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
.lgen-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--ui-border-soft);
}
.lgen-rule { flex: none; width: 2px; height: 36px; border-radius: 1px; background: var(--ui-primary); }
.lgen-heading { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-width: 0; }
.lgen-title {
  font-family: var(--ui-font-serif);
  font-size: 20px;
  line-height: 1.25;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ui-foreground);
}
.lgen-sub { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.4; }
.lgen-x { flex: none; color: var(--ui-muted-foreground); }
.lgen-presets { display: flex; gap: 8px; flex-wrap: wrap; }
.lgen-chip { height: 28px; border-radius: 999px; padding: 0 12px; }
.lgen-chip.on { border-color: var(--ui-success); color: var(--ui-foreground); background: var(--ui-row-explicit); }
.lgen-rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(248px, 1fr)); gap: 4px 16px; }
.lgen-row { display: grid; grid-template-columns: 76px 1fr auto; align-items: center; gap: 8px; }
.lgen-row label { color: var(--ui-muted-foreground); font-size: 12px; white-space: nowrap; }
.lgen-row input[type='range'] { width: 100%; height: 28px; accent-color: var(--ui-success); }
.lgen-row select {
  height: 28px;
  background: var(--ui-field);
  color: var(--ui-foreground);
  border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm);
  padding: 0 8px;
  font-family: inherit;
  font-size: 13px;
}
.lgen-num {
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
.lgen-row select:focus-visible,
.lgen-num:focus-visible {
  border-color: var(--ui-ring);
  outline: 2px solid var(--ui-ring);
  outline-offset: 1px;
}
.lgen-val { min-width: 44px; text-align: right; color: var(--ui-muted-foreground); font-size: 12px; font-variant-numeric: tabular-nums; }
.lgen-dice { flex: none; white-space: nowrap; }
.lgen-cands-head { display: flex; align-items: center; gap: 8px; color: var(--ui-muted-foreground); font-size: 12px; }
.lgen-mini { flex: none; }
.lgen-cands { display: flex; gap: 8px; flex-wrap: wrap; }
.lgen-cand {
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
.lgen-cand.on { border-color: var(--ui-success); box-shadow: 0 0 0 1px var(--ui-success) inset; }
.lgen-cand canvas { display: block; border-radius: var(--radius-sm); width: 184px; height: 108px; }
.lgen-cand-name { font-size: 13px; line-height: 1.4; }
.lgen-cand-meta { font-size: 12px; line-height: 1.4; color: var(--ui-muted-foreground); }
.lgen-empty { color: var(--ui-muted-foreground); font-size: 12px; padding: 12px 0; }
.lgen-warn { color: var(--ui-warning); font-size: 12px; line-height: 1.6; }
.lgen-progress { color: var(--ui-info); font-size: 12px; line-height: 1.4; }
.lgen-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.lgen-btn { white-space: nowrap; }
.lgen-btn.primary { font-weight: 600; }
.lgen-note { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; }
.lgen-check {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  color: var(--ui-card-foreground);
  font-size: 13px;
  cursor: pointer;
}
.lgen-check input[type='checkbox'] { accent-color: var(--ui-success); }
.lgen::-webkit-scrollbar { width: 10px; height: 10px; }
.lgen::-webkit-scrollbar-track { background: transparent; }
.lgen::-webkit-scrollbar-thumb { background: var(--ui-border); border: 3px solid var(--ui-card); border-radius: 999px; }
</style>
