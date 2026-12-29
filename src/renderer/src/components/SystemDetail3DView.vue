<template>
  <div class="system-detail-3d-container">
    <div class="map-header">
      <div class="header-left">
        <div class="header-title-row">
          <Button variant="ghost" size="xs" class="back-btn" @click="$emit('back')" title="返回星域地图">← 返回</Button>
          <h2>{{ system?.displayName || system?.name || '未知恒星系' }} — 恒星系</h2>
        </div>
        <p class="hint">
          <span>拖拽旋转 · 滚轮缩放（0.5x–6x） · 点行星看卡片 / 进入行星地图 · P 暂停公转</span>
        </p>
      </div>
      <div class="header-actions">
        <Button
          variant="ghost"
          size="xs"
          :class="{ active: neighborPanelOpen }"
          data-testid="system-neighbor-toggle"
          title="邻近恒星系列表（含未显示航道）"
          @click="neighborPanelOpen = !neighborPanelOpen"
        ><Icon name="compass" :size="14"/> 邻系 ({{ allNeighbors.length }})</Button>
        <Button
          variant="ghost"
          size="xs"
          :class="{ active: fleetPanelOpen }"
          data-testid="system-fleet-toggle"
          title="系内部队卡片 / 太空标记"
          @click="fleetPanelOpen = !fleetPanelOpen"
        ><Icon name="flag" :size="14"/> 部队/标记 ({{ systemFleetCards.length + systemSpaceMarkers.length }})</Button>
        <Button
          variant="ghost"
          size="xs"
          data-testid="system-add-body"
          title="在下一轨道槽添加天体（行星/卫星/空间站）"
          @click="createBody"
        >＋ 天体</Button>
      </div>
    </div>

    <div class="canvas-wrapper">
      <System3DView
        :spec="spec3d"
        main-view
        @select-node="on3dSelectNode"
        @set-class="on3dSetClass"
        @set-colors="on3dSetColors"
      />

      <!-- 邻系跳转面板（从 SystemDetailView 2D 搬来） -->
      <PanelShell
        class="system-neighbor-panel"
        title="邻近恒星系"
        :open="neighborPanelOpen"
        @close="neighborPanelOpen = false"
      >
        <div class="neighbor-list">
          <div v-if="allNeighbors.length === 0" class="neighbor-empty">暂无航道连接的相邻恒星系</div>
          <div
            v-for="n in allNeighbors"
            :key="n.id"
            class="neighbor-row"
            @click="jumpTo(n.neighborId)"
          >
            <span class="neighbor-badge" :class="{ cross: n.crossDomain }">{{ n.crossDomain ? '跨域' : '同域' }}</span>
            <span class="neighbor-name" :title="n.neighborName">{{ n.neighborName }}</span>
            <span class="neighbor-dist">{{ Math.round(n.dist) }}</span>
          </div>
        </div>
      </PanelShell>

      <!-- 部队卡片 / 太空标记（3D 主视图不画 2D 图标 → 列表给全） -->
      <PanelShell
        class="system-fleet-panel"
        title="部队卡片 / 太空标记"
        :open="fleetPanelOpen"
        @close="fleetPanelOpen = false"
      >
        <div class="fleet-list">
          <div v-if="!systemFleetCards.length && !systemSpaceMarkers.length" class="fleet-empty">
            本系还没有部队卡片或太空标记
          </div>
          <div v-for="c in systemFleetCards" :key="c.id" class="fleet-row">
            <span class="fleet-kind" :style="{ color: fleetKindStyle(c.kind).color }">{{ fleetKindStyle(c.kind).label }}</span>
            <span class="fleet-name">{{ c.name }}</span>
            <span v-if="c.faction" class="fleet-sub">{{ c.faction }}</span>
          </div>
          <div v-for="m in systemSpaceMarkers" :key="m.id" class="fleet-row">
            <span class="fleet-kind" :style="{ color: spaceMarkerStyle(m.type).color }">{{ spaceMarkerStyle(m.type).label }}</span>
            <span class="fleet-name">{{ m.label || spaceMarkerStyle(m.type).label }}</span>
          </div>
        </div>
      </PanelShell>
    </div>
  </div>
</template>

<script setup>
/**
 * 单恒星系 3D 主视图（2026-12-26 · 问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）
 *
 * 用户拍板：“单系 2D 删掉，单系 3D 当唯一主视图”——
 *   · 点恒星系（GalaxyMap / 恒星系列表）→ 直接进本组件（viewLevel === 'system_detail'）
 *   · 原 SystemDetailView（2D 单系，1731 行）删掉
 *   · 3D 里现在能做的：点行星小卡片（改类型/颜色/配色）+ 下钻行星地图（System3DView 已有）
 *     本组件补：邻系面板跳转、部队卡片/太空标记列表、＋天体
 *   · 2D 独有且 3D 暂未复刻的：拖轨道 / 右键加天体·标记·部队卡 / 删除 / 设为卫星 ——
 *     这一轮先不做（写明缺口），不假装做了
 *
 * 数据计算（systemBodies / planetLayouts / spec3d）从 SystemDetailView 原样搬来（同一套口径）。
 */
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { ref, computed, defineAsyncComponent } from 'vue';
import { useGeodataStore } from '../store/geodata';
import {
  planetOrbitLayout, ORBIT_PERSPECTIVE, legacyOrbitPoint,
  getStarColor, sortPlanetsByOrbit,
} from '../composables/systemOrbit';
import { SPACE_MARKER_TYPES, FLEET_KINDS } from '../store/geodataModules/spaceEditing';
import { usePromptDialog } from '../composables/usePromptDialog';
import PanelShell from './PanelShell.vue';
import { buildSystem3dScene } from '../utils/system3dScene.js';

// 3D 组件异步加载（three 在 System3DView 挂载后才 await import，首屏不背）
// 🔴 必须 PascalCase 标签（<system-3d-view> 会被 camelize 成 System3dView，对不上 → 动态 import 被摇掉）
const System3DView = defineAsyncComponent(() => import('./System3DView.vue'));

const store = useGeodataStore();
const props = defineProps({
  system: { type: Object, default: null },
});
const emit = defineEmits(['back', 'select-node', 'dirty']);

const neighborPanelOpen = ref(false);
const fleetPanelOpen = ref(false);
const usePromptDialogState = usePromptDialog();

// ===== 添加天体类型（B3，从 SystemDetailView 原样搬） =====
const BODY_TYPES = [
  { key: 'planet', label: '行星', prefix: '新行星' },
  { key: 'moon', label: '卫星', prefix: '新卫星' },
  { key: 'station', label: '空间站', prefix: '新空间站' },
];

function sysBase() {
  const c = props.system?.coordinate;
  return { x: c?.x ?? 0, y: c?.y ?? 0 };
}

// ===== 恒星系数据（与 SystemDetailView 同一口径） =====
const starName = computed(() => {
  const primary = systemBodies.value.primaryStar;
  if (primary) return primary.displayName || primary.name;
  return null;
});

const systemBodies = computed(() => {
  if (!props.system) return { stars: [], primaryStar: null, binaryStars: [], planets: [], moons: [] };
  const children = store.currentSystemPlanets;
  const stars = children.filter(n => n.layer === 'star');
  const primaryStar = stars.find(s => !s.parentStar) || stars[0] || null;
  const binaryStars = stars.filter(s => s.parentStar && s.parentStar !== s.id);
  const planets = children.filter(n => n.layer !== 'star');
  const planetIds = new Set(planets.map(p => p.id));
  const moons = store.nodes.filter(n => n.layer === 'moon' && planetIds.has(n.parentId));
  return { stars, primaryStar, binaryStars, planets, moons };
});

// 行星布局（与 2D 同口径：公式位 + userMoved 手动坐标 + 旧圆坐标只读换算）
const planetLayouts = computed(() => {
  void store.statusRevision;
  if (!props.system) return [];
  const sysCoord = props.system.coordinate;
  const layouts = sortPlanetsByOrbit(systemBodies.value.planets).map((planet, pIdx) => {
    const { angle, orbitRadius } = planetOrbitLayout(pIdx);
    const saved = planet.userMoved && planet.coordinate?.x != null && sysCoord?.x != null;
    const px = saved ? planet.coordinate.x - sysCoord.x : Math.cos(angle) * orbitRadius;
    const py = saved ? planet.coordinate.y - sysCoord.y : Math.sin(angle) * orbitRadius * ORBIT_PERSPECTIVE;
    const probe = saved ? legacyOrbitPoint(px, py) : null;
    const ry = probe ? probe.y : py;
    return {
      ...planet,
      x: px,
      y: ry,
      orbitRadius: saved ? (probe ? probe.radius : Math.hypot(px, ry / ORBIT_PERSPECTIVE)) : orbitRadius,
      angle,
      isMoon: false,
    };
  });
  // 卫星：绕母行星（与 2D 同一公式）
  const moonsByParent = new Map();
  for (const moon of systemBodies.value.moons) {
    if (!moonsByParent.has(moon.parentId)) moonsByParent.set(moon.parentId, []);
    moonsByParent.get(moon.parentId).push(moon);
  }
  const hostCount = layouts.length;
  for (let pi = 0; pi < hostCount; pi++) {
    const planet = layouts[pi];
    const moons = moonsByParent.get(planet.id);
    if (!moons) continue;
    moons.forEach((moon, mIdx) => {
      const r = 8 * 2 + 12 + mIdx * 9;
      const a = (Math.PI * 2 * (mIdx + 1)) / (moons.length + 1) + 0.7;
      layouts.push({
        ...moon,
        x: planet.x + Math.cos(a) * r,
        y: planet.y + Math.sin(a) * r,
        orbitRadius: null,
        angle: a,
        isMoon: true,
        moonOrbitRadius: r,
        hostX: planet.x,
        hostY: planet.y,
      });
    });
  }
  return layouts;
});

const systemSectorName = computed(() => {
  const sys = props.system;
  if (!sys) return '';
  const d = (store.nodes || []).find((n) => n.id === sys.parentId && n.layer === 'star_domain')
    || store.currentDomain;
  return (d && (d.displayName || d.name)) || '';
});

const spec3d = computed(() => ({
  ...buildSystem3dScene({
    starName: props.system?.displayName || props.system?.name || starName.value || '恒星',
    starTint: getStarColor(systemBodies.value.primaryStar?.starType).mid,
    planets: planetLayouts.value.filter((p) => !p.isMoon),
    moons: systemBodies.value.moons,
    companions: systemBodies.value.binaryStars.map((s) => ({
      id: s.id,
      name: s.displayName || s.name,
      tint: getStarColor(s.starType).mid,
    })),
  }),
  sectorName: systemSectorName.value,
}));

// ===== 3D 事件（从 SystemDetailView 原样搬） =====
function on3dSelectNode(payload) {
  const id = payload && payload.id;
  if (!id) return;
  const node = store.nodes.find((n) => n.id === id);
  if (!node) return;
  emit('select-node', node);
}
function on3dSetClass(payload) {
  const id = payload && payload.id;
  const classId = payload && payload.classId;
  if (!id || !classId) return;
  store.updateNode(id, { planetClass: classId });
  emit('dirty', true);
}
function on3dSetColors(payload) {
  const id = payload && payload.id;
  const colors = payload && payload.colors;
  if (!id || !colors || typeof colors !== 'object') return;
  store.updateNode(id, { planetColors: colors });
  emit('dirty', true);
}

// ===== 太空实体数据（B6 标记 / B7 部队卡片）=====
const systemSpaceMarkers = computed(() => {
  if (!props.system) return [];
  return store.spaceMarkers
    .filter(m => m.systemId === props.system.id)
    .map(m => ({ ...m, x: m.x ?? 0, y: m.y ?? 0 }));
});
const systemFleetCards = computed(() => {
  if (!props.system) return [];
  return store.fleetCards
    .filter(c => c.systemId === props.system.id)
    .map(c => ({ ...c, x: c.x ?? 0, y: c.y ?? 0 }));
});
function spaceMarkerStyle(type) {
  return SPACE_MARKER_TYPES.find(t => t.key === type) || SPACE_MARKER_TYPES[0];
}
function fleetKindStyle(kind) {
  return FLEET_KINDS.find(k => k.key === kind) || FLEET_KINDS[0];
}

// ===== 邻系（B5：真实 hyperlanes 邻接） =====
const allNeighbors = computed(() => {
  if (!props.system) return [];
  const sys = props.system;
  const sysCoord = sys.coordinate;
  const nodeMap = new Map(store.nodes.map(n => [n.id, n]));
  const lanes = store.hyperlanes.filter(h => h.fromId === sys.id || h.toId === sys.id);
  const list = lanes.map(h => {
    const neighborId = h.fromId === sys.id ? h.toId : h.fromId;
    const neighbor = nodeMap.get(neighborId);
    const nCoord = neighbor?.coordinate;
    const dist = nCoord?.x != null && sysCoord?.x != null
      ? Math.hypot(nCoord.x - sysCoord.x, nCoord.y - sysCoord.y)
      : Infinity;
    return {
      id: h.id,
      neighborId,
      neighborName: neighbor?.displayName || neighbor?.name || neighborId,
      crossDomain: h.type === 'cross_domain' || (neighbor ? neighbor.parentId !== sys.parentId : false),
      dist,
      sortDist: dist === Infinity ? Number.MAX_SAFE_INTEGER : dist,
    };
  });
  list.sort((a, b) => (a.sortDist - b.sortDist) || (a.id < b.id ? -1 : 1));
  return list;
});

function jumpTo(neighborId) {
  const neighbor = store.nodes.find(n => n.id === neighborId);
  if (neighbor) store.selectSystem(neighbor);
}

// ===== ＋天体（B3，从 SystemDetailView 原样搬：落下一轨道槽公式位） =====
async function promptBodyType() {
  return usePromptDialogState.askChoice({ title: '选择天体类型', options: BODY_TYPES });
}

async function createBodyAt(wx, wy) {
  if (!props.system) return null;
  const type = await promptBodyType();
  if (!type) return null;
  const base = sysBase();
  const newBody = {
    id: `planet_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: `${type.prefix}${Date.now() % 1000}`,
    layer: 'planet',
    parentId: props.system.id,
    tags: ['新创建', type.label],
    sourcePath: '',
    coordinate: {
      x: Math.round(base.x + wx),
      y: Math.round(base.y + wy),
    },
    userMoved: true,
  };
  store.addNode(newBody);
  emit('dirty', true);
  return newBody;
}

function createBody() {
  if (!props.system) return null;
  const sorted = sortPlanetsByOrbit(store.currentSystemPlanets.filter(n => n.layer !== 'star'));
  const { angle, orbitRadius } = planetOrbitLayout(sorted.length);
  return createBodyAt(Math.cos(angle) * orbitRadius, Math.sin(angle) * orbitRadius * ORBIT_PERSPECTIVE);
}

defineExpose({ spec3d, systemBodies, allNeighbors, systemFleetCards, systemSpaceMarkers, createBody });
</script>

<style scoped>
.system-detail-3d-container { display: flex; flex-direction: column; height: 100%; position: relative; }
.map-header {
  padding: 12px 16px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-card);
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.header-left { display: flex; flex-direction: column; }
.header-title-row { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.header-title-row h2 { margin-bottom: 0; }
.back-btn {
  padding: 3px 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s;
}
.back-btn:hover { background: var(--ui-accent); }
.map-header h2 { font-size: 15px; color: var(--ui-foreground); margin-bottom: 4px; }
.hint { font-size: 12px; color: var(--ui-muted-foreground); }
.header-actions { display: flex; gap: 8px; }
.header-actions button {
  padding: 6px 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-secondary);
  color: var(--ui-foreground);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s;
}
.header-actions button:hover { background: var(--ui-accent); }
.header-actions button.active {
  background: color-mix(in srgb, var(--ui-success) 14%, transparent);
  border-color: var(--ui-success);
  color: var(--ui-success);
}
.canvas-wrapper { flex: 1; position: relative; overflow: hidden; }

.system-neighbor-panel {
  right: 12px;
  top: 12px;
  z-index: 60;   /* .sys3d 是 z-index:40（absolute inset:0）→ 面板必须高于它，否则被 3D 画布盖住 */
  min-width: 200px;
  max-width: 260px;
  max-height: 300px;
}
.system-fleet-panel {
  right: 12px;
  top: 12px;
  z-index: 59;   /* 同上：高于 .sys3d 的 40 */
  min-width: 220px;
  max-width: 280px;
  max-height: 300px;
}
.neighbor-list { padding: 6px; }
.neighbor-empty { padding: 14px 10px; text-align: center; font-size: 12px; color: var(--ui-muted-foreground); }
.neighbor-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
  cursor: pointer;
}
.neighbor-row:hover { background: var(--ui-row-explicit); color: var(--ui-foreground); }
.neighbor-badge {
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid var(--ui-border);
  color: var(--ui-primary);
  background: var(--ui-row-explicit);
  flex-shrink: 0;
}
.neighbor-badge.cross { color: var(--ui-warning); background: color-mix(in srgb, var(--ui-warning) 12%, transparent); }
.neighbor-name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.neighbor-dist { font-size: 12px; color: var(--ui-muted-foreground); }

.fleet-list { padding: 6px; }
.fleet-empty { padding: 14px 10px; text-align: center; font-size: 12px; color: var(--ui-muted-foreground); }
.fleet-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  font-size: 12px;
  color: color-mix(in srgb, var(--ui-foreground) 76%, var(--ui-background));
}
.fleet-kind { font-size: 12px; flex-shrink: 0; }
.fleet-name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fleet-sub { font-size: 12px; color: var(--ui-muted-foreground); }
</style>
