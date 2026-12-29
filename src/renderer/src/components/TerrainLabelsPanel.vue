<template>
  <div class="tlab" data-testid="terrain-labels-panel">
    <div class="tlab-head">
      <span class="tlab-rule" aria-hidden="true"></span>
      <strong>地形注记</strong>
      <span class="tlab-sub">
        山系名沿脊线排；名字由你给，几何由地形决定。
        <b>产出 = 地图上的地名文字</b>（山系沿海脊排、海域贴海面、平原是一个点），
        存进这张底图的文字注记层，导出/切片时会一起出图。
      </span>
      <Button variant="ghost" size="icon-sm" class="tlab-x" title="收起面板" aria-label="收起面板" @click="$emit('close')"><Icon name="x" :size="14"/></Button>
    </div>

    <div class="tlab-actions">
      <Button
        variant="outline"
        size="xs"
        class="tlab-btn"
        data-testid="terrain-labels-detect"
        :disabled="busy || !hasHeightmap"
        :title="hasHeightmap ? '从高度图抽山脊候选（只算一次；已命名的条目不覆盖）' : '这张底图还没有高度图 —— 先造陆或生成地形'"
        @click="detect"
      >{{ busy ? '检测中…' : '检测山脊' }}</Button>
      <Button
        variant="default"
        size="xs"
        class="tlab-btn primary"
        data-testid="terrain-labels-apply"
        :disabled="busy || !rows.length"
        title="整表保存（一条 Ctrl+Z 可退回）"
        @click="apply"
      >应用</Button>
      <span class="tlab-status" data-testid="terrain-labels-status">{{ status }}</span>
    </div>

    <!-- 手动新建（2026-10-27）：山系/海域 = 在地图上拖一条线；平原 = 点一下落个点。
         几何由 ScenarioMap 采集（`terrainLabelPick`），本面板只负责“命名 + 应用”——
         与山脊候选同一条落库路径（整表一条 undo）。 -->
    <div class="tlab-manual">
      <span class="tlab-manual-label">手动新建：</span>
      <Button variant="outline" size="xs" class="tlab-btn sm" data-testid="terrain-labels-pick-range" :disabled="!!pick" @click="$emit('pick', 'range')">画山系</Button>
      <Button variant="outline" size="xs" class="tlab-btn sm" data-testid="terrain-labels-pick-sea" :disabled="!!pick" @click="$emit('pick', 'sea')">画海域</Button>
      <Button variant="outline" size="xs" class="tlab-btn sm" data-testid="terrain-labels-pick-plain" :disabled="!!pick" @click="$emit('pick', 'plain')">点平原</Button>
      <template v-if="pick">
        <span class="tlab-status" data-testid="terrain-labels-pick-status">{{ pickStatus }}</span>
        <Button variant="default" size="xs" class="tlab-btn sm" data-testid="terrain-labels-pick-done" :disabled="!pickReady" @click="finishPick">完成</Button>
        <Button variant="ghost" size="xs" class="tlab-btn sm" data-testid="terrain-labels-pick-cancel" @click="$emit('pick-cancel')">取消</Button>
      </template>
    </div>

    <div v-if="!rows.length" class="tlab-empty">
      还没有注记。点“检测山脊”抽候选，或手动“画/点”一条；填名字后再“应用”——
      没名字的不会落库（不自动编专名）。
    </div>

    <div v-else class="tlab-rows">
      <div v-for="(row, i) in rows" :key="row.id" class="tlab-row" :class="{ auto: row.origin === 'auto' }">
        <input
          class="tlab-name"
          :value="row.name"
          :placeholder="row.origin === 'auto' ? '给这条山脊起名…' : '（无名字）'"
          :data-testid="`terrain-label-name-${i}`"
          @input="row.name = $event.target.value"
        >
        <span class="tlab-badge" :class="{ auto: row.origin === 'auto' }">{{ row.origin === 'auto' ? '自动' : '手绘' }}</span>
        <span class="tlab-meta">{{ row.meta || `${(row.points || []).length} 点` }}</span>
        <Button variant="ghost" size="xs" class="tlab-del" title="删掉这一条" @click="removeRow(i)"><Icon name="trash-2" :size="13"/><span class="tlab-del-txt">删</span></Button>
      </div>
    </div>

    <div class="tlab-note">
      自动项只来自高度图抽出的脊线（候选可筛、可删）；用户手绘的注记永远不会被“重新检测”覆盖。
      手绘的走同一条落库路径：填名字 →“应用”= 一条 Ctrl+Z。
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { useGeodataStore } from '../store/geodata';
import { detectRidges } from '../utils/ridges';
import { smoothPolyline } from '../utils/polylineSmooth';
import { simplifyContour } from '../utils/contour';
import { SEA_LEVEL } from '../utils/heightMath';

const KIND_LABEL = { range: '山系', sea: '海域', plain: '平原' };

const props = defineProps({
  baseMapKey: { type: String, default: '' },
  hasHeightmap: { type: Boolean, default: false },
  // 手绘采集中的状态（由 ScenarioMap 采集）：{ kind, points:[{x,y}], finished }
  pick: { type: Object, default: null },
});
const emit = defineEmits(['applied', 'close', 'pick', 'pick-done', 'pick-cancel']);

const store = useGeodataStore();
const rows = ref([]);
const busy = ref(false);
const status = ref('');

function bm() {
  return (store.baseMaps && props.baseMapKey) ? store.baseMaps[props.baseMapKey] : null;
}

function loadSaved() {
  const m = bm();
  const list = (m && Array.isArray(m.terrainLabels)) ? m.terrainLabels : [];
  rows.value = list.map((t) => ({
    id: t.id,
    kind: t.kind || 'range',
    name: t.name || '',
    points: Array.isArray(t.points) ? t.points : [],
    origin: t.origin === 'auto' ? 'auto' : 'user',
    meta: `${KIND_LABEL[t.kind || 'range'] || ''} · ${(t.points || []).length} 点`,
  }));
  status.value = '';
}

watch(() => props.baseMapKey, loadSaved, { immediate: true });

function detect() {
  busy.value = true;
  status.value = '';
  try {
    const hm = store.getHeightmapFor ? store.getHeightmapFor(props.baseMapKey) : null;
    if (!hm || !hm.grid || !hm.h) {
      status.value = '这张底图没有高度图 —— 先造陆/生成地形';
      return;
    }
    const cands = detectRidges(hm, {
      seaLevel: SEA_LEVEL,
      maxRidges: 10,
      smooth: (pts) => smoothPolyline(pts, 2),
    });
    // “检测”只替换**没命名的自动候选**：已命名的（用户正在编辑的）与手绘的一条都不动。
    const kept = rows.value.filter((r) => !(r.origin === 'auto' && !String(r.name || '').trim()));
    const stamp = Date.now().toString(36);
    // 平滑后的脊线点数会被 Chaikin 放大 4 倍（实测 148 点/条）→ 落库前 RDP 抽稀，
    // 保留形状（eps = 0.35 格）；一条山脊 30~50 点足够画字。
    const eps = Math.max(3, (Number(hm.grid.spacing) || 10) * 0.35);
    const added = cands.map((c, i) => {
      const simplified = simplifyContour(c.points, eps);
      const points = simplified.length >= 2 ? simplified : c.points;
      return {
        id: `auto_${stamp}_${i}`,
        kind: 'range',
        name: '',
        points,
        origin: 'auto',
        meta: `${c.cells} 格 · 峰 ${Math.round(c.peakHeight)} · ${points.length} 点`,
      };
    });
    rows.value = [...kept, ...added];
    status.value = cands.length
      ? `检测到 ${cands.length} 条山脊候选 —— 填名字后“应用”（没名字的不会落库）`
      : '没检测到山脊（地形太平缓，或这张图没有起伏）';
  } catch (err) {
    status.value = `检测失败：${(err && err.message) || err}`;
  } finally {
    busy.value = false;
  }
}

function removeRow(i) {
  rows.value.splice(i, 1);
}

// ── 手动新建（2026-10-27）───────────────────────────────────────────────────
// 几何采集在 ScenarioMap（它才知道相机/屏幕坐标）；本面板只把采到的点做成一行，
// 跟着“应用”一起整表落库 —— 与山脊候选同一条路（一条 undo）。
const pickReady = computed(() => {
  const p = props.pick;
  if (!p) return false;
  const n = (p.points || []).length;
  return p.kind === 'plain' ? n >= 1 : n >= 2;
});
const pickStatus = computed(() => {
  const p = props.pick;
  if (!p) return '';
  const n = (p.points || []).length;
  const name = KIND_LABEL[p.kind] || '注记';
  if (p.kind === 'plain') {
    return n >= 1 ? `${name}：已取点，点“完成”再命名` : `${name}：在地图上点一下`;
  }
  return `${name}：已取 ${n} 点${n >= 2 ? '，点“完成”再命名' : ' —— 在地图上拖一条线'}`;
});

function finishPick() {
  const p = props.pick;
  if (!pickReady.value || !p) return;
  rows.value = [...rows.value, {
    id: `user_${Date.now().toString(36)}_${rows.value.length}`,
    kind: p.kind,
    name: '',
    points: (p.points || []).map((q) => ({ x: q.x, y: q.y })),
    origin: 'user',
    meta: `${KIND_LABEL[p.kind] || ''} · ${(p.points || []).length} 点 · 手绘`,
  }];
  emit('pick-done');
  status.value = `已加入一条手绘${KIND_LABEL[p.kind] || '注记'} —— 填名字后“应用”才会落库`;
}

function apply() {
  const labels = rows.value
    .filter((r) => String(r.name || '').trim())
    .map((r) => ({ id: r.id, kind: r.kind || 'range', name: String(r.name).trim(), points: r.points, origin: r.origin }));
  if (!labels.length) {
    status.value = '还没有命名任何一条 —— 没名字不落库';
    return;
  }
  const res = store.applyTerrainLabels ? store.applyTerrainLabels(props.baseMapKey, labels) : null;
  if (!res) { status.value = 'store 没有 applyTerrainLabels（模块未挂上）'; return; }
  status.value = res.message || (res.ok ? '已保存' : '保存失败');
  if (res.ok && res.changed) emit('applied', res.message || '');
}
</script>

<style scoped>
/* 2026-12-27 showroom 迁移：token 化、字号 12/13/20、基座 Button */
.tlab {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 0 4px;
  width: 100%;
  max-width: 680px;
  font-family: var(--ui-font-sans);
  font-size: 13px;
  color: var(--ui-secondary-foreground);
}
.tlab-head { display: flex; align-items: center; gap: 8px; }
.tlab-rule { flex: none; width: 2px; height: 28px; border-radius: 1px; background: var(--ui-primary); }
.tlab-head strong { flex: none; white-space: nowrap; font-family: var(--ui-font-serif); font-size: 20px; font-weight: 600; letter-spacing: 0.04em; line-height: 1.25; color: var(--ui-foreground); }
.tlab-sub { flex: 1 1 auto; min-width: 0; color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.5; }
.tlab-x { margin-left: auto; color: var(--ui-muted-foreground); }
.tlab-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tlab-btn { white-space: nowrap; }
.tlab-btn.primary { font-weight: 600; }
.tlab-manual { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tlab-manual-label { color: var(--ui-muted-foreground); font-size: 12px; }
.tlab-status { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.5; }
.tlab-empty { color: var(--ui-muted-foreground); font-size: 13px; line-height: 1.7; padding: 4px 0; }
.tlab-rows { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow: auto; }
.tlab-rows::-webkit-scrollbar { width: 10px; height: 10px; }
.tlab-rows::-webkit-scrollbar-thumb { background: var(--ui-border); border: 3px solid var(--ui-card); border-radius: 999px; }
.tlab-row {
  display: grid; grid-template-columns: 1fr auto 90px auto; align-items: center; gap: 8px;
  padding: 4px 8px; border: 1px solid var(--ui-border-soft); border-radius: var(--radius-sm);
}
.tlab-row.auto { border-color: var(--ui-border); }
.tlab-name {
  background: var(--ui-field); color: var(--ui-foreground); border: 1px solid var(--ui-input);
  border-radius: var(--radius-sm); padding: 4px 8px; font-family: inherit; font-size: 12px; min-width: 0; min-height: 28px;
}
.tlab-name:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 1px; }
.tlab-badge {
  font-size: 12px; padding: 2px 8px; border-radius: 999px;
  border: 1px solid var(--ui-border); color: var(--ui-muted-foreground);
}
.tlab-badge.auto { border-color: var(--ui-info); color: var(--ui-info); }
.tlab-meta { color: var(--ui-muted-foreground); font-size: 12px; text-align: right; font-variant-numeric: tabular-nums; }
.tlab-del { color: var(--ui-muted-foreground); }
/* 2026-11-08：纯图标按钮补文字 */
.tlab-del:hover { color: var(--ui-destructive); }
.tlab-del-txt { line-height: 1; }
.tlab-note { color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; }
</style>
