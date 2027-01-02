<template>
  <div class="system-detail-3d-container" :class="{ 'is-editing': editing }">
    <!-- 顶栏（C 古观星台 · 双态壳）：面包屑 / 编辑中徽标 / 邻系 / 部队·标记 / FPS / 编辑·完成 -->
    <div class="sys-shell-top" data-testid="sys-shell-top">
      <AppBreadcrumb />
      <span v-if="editing" class="sys-modechip" data-testid="sys-modechip">{{ modeChipText }}</span>
      <span class="shell-spacer"></span>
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
        :class="{ active: showFps }"
        data-testid="sys3d-fps-toggle"
        title="显示帧率徽标（默认隐藏）"
        @click="showFps = !showFps"
      >FPS</Button>
      <Button
        variant="ghost"
        size="xs"
        class="shell-edit-btn"
        :class="{ 'on': editing, 'primary-btn': !editing }"
        data-testid="sys3d-edit-toggle"
        :title="editing ? '完成编辑，回到观景态' : '进入编辑态：加天体 / 拖轨道 / 改配色的操作会打开'"
        @click="toggleEditing"
      >{{ editing ? '完成' : '编辑' }}</Button>
    </div>

    <!-- 编辑态细工具条（只有编辑态出现） -->
    <div v-if="editing" class="sys-shell-toolbar" data-testid="sys-shell-toolbar">
      <Button
        variant="ghost"
        size="xs"
        data-testid="system-add-body"
        title="在下一轨道槽添加天体（行星/卫星/空间站/矮行星/小行星/彗星/星云/星团）"
        @click="createBody"
      >＋天体</Button>
      <Button
        variant="ghost"
        size="xs"
        data-testid="system-add-companion"
        title="添加一颗伴星（双星 / 三星；同一恒星最多 2 颗伴星）"
        @click="addCompanion"
      >＋伴星</Button>
      <Button
        variant="ghost"
        size="xs"
        data-testid="system-add-marker"
        title="在本系添加太空标记"
        @click="addMarkerDefault"
      >＋太空标记</Button>
      <Button
        variant="ghost"
        size="xs"
        data-testid="system-add-fleet"
        title="在本系添加部队卡片"
        @click="addFleetDefault"
      >＋部队卡片</Button>
      <span class="shell-tsep"></span>
      <Button
        variant="ghost"
        size="xs"
        data-testid="sys3d-pause-toggle"
        title="暂停 / 继续公转（快捷键 P）"
        @click="togglePause"
      >{{ isPaused ? '继续公转 (P)' : '暂停公转 (P)' }}</Button>
      <span class="shell-thint">拖行星改轨道圈 · 右键更多操作 · 单击行星开行星球卡</span>
    </div>

    <div class="canvas-wrapper" ref="wrapEl">
      <System3DView
        ref="view3dRef"
        :spec="spec3d"
        main-view
        :editing="editing"
        :show-fps="showFps"
        :fleet-cards="systemFleetCards"
        :space-markers="systemSpaceMarkers"
        @select-node="on3dSelectNode"
        @set-class="on3dSetClass"
        @set-colors="on3dSetColors"
        @set-star-type="on3dSetStarType"
        @set-form="on3dSetForm"
        @contextmenu-body="on3dContextBody"
        @contextmenu-space="on3dContextSpace"
        @orbit-drag="on3dOrbitDrag"
        @request-moon="onRequestMoon"
        @request-delete="onRequestDelete"
        @pause-change="onPauseChange"
      />
      <ContextMenu :state="ctxMenu.state" @close="ctxMenu.close()" />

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
import AppBreadcrumb from './AppBreadcrumb.vue';
import { ref, computed, defineAsyncComponent, nextTick, watch } from 'vue';
import { useGeodataStore } from '../store/geodata';
import {
  planetOrbitLayout, ORBIT_PERSPECTIVE, legacyOrbitPoint,
  getStarColor, sortPlanetsByOrbit,
} from '../composables/systemOrbit';
import { SPACE_MARKER_TYPES, FLEET_KINDS } from '../store/geodataModules/spaceEditing';
import { usePromptDialog } from '../composables/usePromptDialog';
import PanelShell from './PanelShell.vue';
import ContextMenu from './ContextMenu.vue';
import { useContextMenu } from '../composables/useContextMenu';
import { buildSystem3dScene, bodyFormForNode, isStationNode, SYS3D_GEOM } from '../utils/system3dScene.js';
import { resolveFactionColor } from '../utils/galaxyLayout.js';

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
const ctxMenu = useContextMenu();
const wrapEl = ref(null);
const view3dRef = ref(null);

// ===== 双态壳（2026-12-31 · C 古观星台）：观景态（默认） ↔ 编辑态 =====
const editing = ref(false);       // true = 编辑态（工具条 / 编辑卡 / 右键菜单 / 拖轨道可用；自动暂停公转）
const isPaused = ref(false);      // 3D 组件广播的公转暂停状态（顶栏徽标 / 工具条按钮共用）
const showFps = ref(false);       // FPS 徽标默认隐藏
const modeChipText = computed(() => (editing.value
  ? (isPaused.value ? '编辑中 · 公转已暂停（P 恢复）' : '编辑中 · 公转运行（P 暂停）')
  : ''));
function toggleEditing() { editing.value = !editing.value; }
function togglePause() { view3dRef.value?.setPaused?.(!isPaused.value); }
function onPauseChange(v) { isPaused.value = !!v; }
function onRequestMoon(payload) {
  if (!payload || !payload.id) return;
  const node = store.nodes.find((n) => n.id === payload.id);
  view3dRef.value?.clearPicked?.();
  if (node) beginPickHost(node);
}
function onRequestDelete(payload) {
  if (!payload || !payload.id) return;
  view3dRef.value?.clearPicked?.();
  deleteBodyById(payload.id);
}
function addMarkerDefault() { return createSpaceMarkerAt(120, -60); }
function addFleetDefault() { return createFleetCardAt(150, 40); }
// 跳到别的恒星系 → 退出编辑态（不让上一条系的编辑态串过去）
watch(() => props.system?.id, () => { editing.value = false; });

/** 改完数据 → 让 3D 场景按新 spec 重建（镜头由 System3DView#rebuild 自己保住） */
function rebuild3d() {
  nextTick(() => { view3dRef.value?.rebuild?.(); });
}

/** 右键菜单定位：容器内坐标（.canvas-wrapper 是 relative） */
function openMenuAt(clientX, clientY, items) {
  const rect = wrapEl.value ? wrapEl.value.getBoundingClientRect() : { left: 0, top: 0 };
  ctxMenu.open(items, { x: (clientX || 0) - rect.left, y: (clientY || 0) - rect.top }, wrapEl.value);
}

// ===== 添加天体类型（B3，从 SystemDetailView 原样搬；2027-01-02 补非恒星天体形态） =====
const BODY_TYPES = [
  { key: 'planet', label: '行星', prefix: '新行星' },
  { key: 'moon', label: '卫星', prefix: '新卫星' },
  { key: 'station', label: '空间站', prefix: '新空间站' },
  { key: 'dwarf', label: '矮行星', prefix: '新矮行星' },
  { key: 'asteroid', label: '小行星', prefix: '新小行星' },
  { key: 'comet', label: '彗星', prefix: '新彗星' },
  { key: 'nebula', label: '星云', prefix: '新星云' },
  { key: 'cluster', label: '星团', prefix: '新星团' },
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

// 势力归属（2027-01-02 · 第 1 步铭牌重做）：星系节点的 faction → 世界 factionPalette（与星图同一解析口）。
// 无主星系返回空色 → 铭牌用中性铜；铭牌颜色只认这一处，不在渲染层再解析。
const systemFaction = computed(() => {
  const name = typeof props.system?.faction === 'string' ? props.system.faction.trim() : '';
  if (!name) return { name: '', color: '' };
  const pal = (store.currentWorld && store.currentWorld.factionPalette) || {};
  return { name, color: resolveFactionColor(name, pal) };
});

const spec3d = computed(() => ({
  ...buildSystem3dScene({
    starName: props.system?.displayName || props.system?.name || starName.value || '恒星',
    starBodyName: starName.value || '',
    starId: systemBodies.value.primaryStar?.id || '',
    starType: systemBodies.value.primaryStar?.starType || '',
    starTint: getStarColor(systemBodies.value.primaryStar?.starType).mid,
    planets: planetLayouts.value.filter((p) => !p.isMoon),
    moons: systemBodies.value.moons,
    companions: systemBodies.value.binaryStars.map((s) => ({
      id: s.id,
      name: s.displayName || s.name,
      starType: s.starType || '',
      tint: getStarColor(s.starType).mid,
    })),
    factionName: systemFaction.value.name,
    factionColor: systemFaction.value.color,
  }),
  sectorName: systemSectorName.value,
}));

// 结构签名（2026-12-29 · G2）：只有“天体增删 / 设为卫星 / 轨道换了”才变 → 才重建 3D 场景。
// 改类别 / 改色（点行星小卡片）不改结构 → 不重建（卡片不会被关掉，贴图当场换）。
// undo / redo 改了结构也会走到这里 —— 撤销“设为卫星 / 删除天体”后 3D 跟着回去。
const specSig = computed(() => {
  const sp = spec3d.value;
  // 2027-01-02 非恒星天体：kind（形态）进结构签名 —— 改形态要重建（几何/材质/尺寸档全换）
  const bodiesSig = (sp.bodies || []).map(b => `${b.id}:${b.kind}:${Number(b.orbit).toFixed(2)}:${b.moons.length}`).join('|');
  // 2027-01-02：恒星（主星 / 伴星）的类型 / 名字 / 数量变了也要重建 —— 恒星类型可点卡显示、双星/三星牌匾与颜色
  const starSig = `${sp.star?.id || ''}:${sp.star?.starType || ''}:${sp.star?.bodyName || ''}`;
  const compSig = (sp.companions || []).map(c => `${c.id}:${c.starType || ''}:${c.name || ''}`).join(',');
  // 势力归属变了（换势力 / 改色）铭牌要跟着重画 → 把势力名与色塞进结构签名
  return `${bodiesSig}#${starSig}#${compSig}#${sp.faction?.name || ''}:${sp.faction?.color || ''}`;
});
watch(specSig, () => { rebuild3d(); });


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
/** 2027-01-02 恒星类型补全：3D 恒星卡里改光谱/特殊天体类型 → 写节点 starType（与左侧节点面板同一写口） */
function on3dSetStarType(payload) {
  const id = payload && payload.id;
  const starType = payload && payload.starType;
  if (!id || !starType) return;
  const node = store.nodes.find(n => n.id === id);
  if (!node || node.layer !== 'star') return;
  store.updateNode(id, { starType });
  emit('dirty', true);
}
/** 2027-01-02 非恒星天体：编辑卡里改形态 → 写节点 bodyForm（specSig 含 kind → 重建场景） */
function on3dSetForm(payload) {
  const id = payload && payload.id;
  const form = payload && payload.form;
  if (!id || !form) return;
  const node = store.nodes.find(n => n.id === id);
  if (!node || node.layer !== 'planet') return;
  store.updateNode(id, { bodyForm: form });
  emit('dirty', true);
}
/** 添加伴星（双星 / 三星）：同系 star 子节点 + parentStar 指向主星；最多 2 颗伴星（合计三星） */
function addCompanion() {
  if (!props.system) return null;
  const prim = systemBodies.value.primaryStar;
  if (!prim) return null;
  const have = systemBodies.value.binaryStars.length;
  if (have >= 2) return null;
  const node = {
    id: `star_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: `伴星${have + 1}`,
    layer: 'star',
    parentId: props.system.id,
    parentStar: prim.id,
    starType: have === 0 ? 'K' : 'M',
    tags: ['新创建', '伴星'],
    sourcePath: '',
    coordinate: { ...sysBase() },
    draft: true,
  };
  store.addNode(node);
  emit('dirty', true);
  return node;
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
  const pal = (store.currentWorld && store.currentWorld.factionPalette) || {};
  return store.fleetCards
    .filter(c => c.systemId === props.system.id)
    .map(c => ({
      ...c, x: c.x ?? 0, y: c.y ?? 0,
      // 部队旗色牌：卡片自己的 faction 优先（同一解析口），空则回落类型色（在渲染层）
      factionColor: c.faction ? resolveFactionColor(c.faction, pal) : '',
    }));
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
  // 2027-01-02 非恒星天体：选矮行星/小行星/彗星/星云/星团时落 node.bodyForm（缺省就是行星，旧数据零迁移）
  const bodyForm = ['dwarf', 'asteroid', 'comet', 'nebula', 'cluster'].includes(type.key) ? type.key : '';
  const newBody = {
    id: `planet_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: `${type.prefix}${Date.now() % 1000}`,
    layer: 'planet',
    parentId: props.system.id,
    ...(bodyForm ? { bodyForm } : {}),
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

// ===== G2（2026-12-29）：单系 3D 收尾 —— 右键加天体·标记·部队卡 / 删除天体 / 设为卫星 / 拖轨道 =====
// 说明：2D 单系（SystemDetailView）删掉后这 4 件事在 3D 主视图里缺了好几天；
// 这里把数据写口按原 2D 口径接回（store.addSpaceMarker / addFleetCard / removeNode / updateNode），
// 3D 场景改完数据后调 rebuild3d() 按新 spec 重建（镜头由 System3DView#rebuild 保住）。

async function createSpaceMarkerAt(wx, wy) {
  if (!props.system) return null;
  const type = await usePromptDialogState.askChoice({ title: '选择太空标记类型', options: SPACE_MARKER_TYPES });
  if (!type) return null;
  const name = await usePromptDialogState.askText({ title: '标记名称', label: type.label, defaultValue: `新${type.label}` });
  if (name == null) return null;
  const marker = {
    id: `space_marker_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    systemId: props.system.id,
    x: Math.round(wx),
    y: Math.round(wy),
    type: type.key,
    label: name.trim() || `新${type.label}`,
  };
  store.addSpaceMarker(marker);
  emit('dirty', true);
  return marker;
}

async function createFleetCardAt(wx, wy) {
  if (!props.system) return null;
  const kind = await usePromptDialogState.askChoice({ title: '选择部队类型', options: FLEET_KINDS });
  if (!kind) return null;
  const name = await usePromptDialogState.askText({ title: '部队名称', label: kind.label, defaultValue: `新${kind.label}` });
  if (name == null) return null;
  const faction = await usePromptDialogState.askText({ title: '所属阵营', label: '可留空', defaultValue: '' }) ?? '';
  const card = {
    id: `fleet_card_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    systemId: props.system.id,
    x: Math.round(wx),
    y: Math.round(wy),
    name: name.trim() || `新${kind.label}`,
    kind: kind.key,
    faction: faction.trim(),
    note: '',
  };
  store.addFleetCard(card);
  emit('dirty', true);
  return card;
}

function deleteBodyById(nodeId) {
  if (!nodeId) return;
  store.removeNode(nodeId);
  emit('dirty', true);
}

/** “设为卫星…”：弹选项挑一颗母行星（排除自己与空间站）→ 一次 updateNode 事务（入 undo 栈） */
async function beginPickHost(node) {
  if (!node) return;
  // 只有行星 / 矮行星能当卫星的母天体（小行星 / 彗星 / 星云 / 星团 / 空间站不列）
  const candidates = systemBodies.value.planets.filter(p =>
    p.id !== node.id && !isStationNode(p) && ['planet', 'dwarf'].includes(bodyFormForNode(p)));
  if (!candidates.length) return;
  const chosen = await usePromptDialogState.askChoice({
    title: '设为卫星：选择母行星',
    options: candidates.map(p => ({ key: p.id, label: p.displayName || p.name })),
  });
  if (!chosen || !chosen.key) return;
  // 与 2D 同一口径：layer → moon、parentId → 母行星、userMoved → false（卫星布局由母行星锚定推导）
  store.updateNode(node.id, { parentId: chosen.key, layer: 'moon', userMoved: false });
  emit('dirty', true);
}

/** 3D 右键 → 命中天体：设为卫星… / 删除天体 */
function on3dContextBody(payload) {
  if (!payload || !payload.id) return;
  const node = store.nodes.find(n => n.id === payload.id);
  if (!node) return;
  const items = [];
  if (payload.kind === 'planet') {
    items.push({ key: 'set-moon', label: '设为卫星…', icon: 'satellite', action: () => { beginPickHost(node); } });
  }
  items.push({ key: 'del-body', label: '删除天体', icon: 'trash', danger: true, action: () => { deleteBodyById(node.id); } });
  openMenuAt(payload.clientX, payload.clientY, items);
}

/** 3D 右键 → 空白：添加天体 / 太空标记 / 部队卡片（位置 = 射线打到轨道平面的系内坐标） */
function on3dContextSpace(payload) {
  if (!payload) return;
  const wx = Number.isFinite(payload.x) ? payload.x : 0;
  const wy = Number.isFinite(payload.y) ? payload.y : 0;
  const items = [
    { key: 'add-body', label: '添加天体（此位置）', icon: 'plus', action: () => { createBodyAt(wx, wy); } },
    { key: 'add-marker', label: '添加太空标记（此位置）', icon: 'crosshair', action: () => { createSpaceMarkerAt(wx, wy); } },
    { key: 'add-fleet', label: '添加部队卡片（此位置）', icon: 'flag', action: () => { createFleetCardAt(wx, wy); } },
  ];
  openMenuAt(payload.clientX, payload.clientY, items);
}

/**
 * 3D 拖轨道落盘（2026-12-29 · G2）：
 * System3DView 只发“松手时落在第几圈（3D 轨道半径）”；这里把它换算成**该天体在
 * 行星布局里的名次**（planetLayouts 按 orbitRadius 升序 → buildSystem3dScene 按同序给 3D 圈），
 * 再把名次写回坐标（userMoved + 相邻两颗半径的中点）—— 与 2D 旧拖拽同一套写口（一条 undo）。
 */
function on3dOrbitDrag(payload) {
  const id = payload && payload.id;
  const orbit = payload && payload.orbit;
  if (!id || !Number.isFinite(orbit) || !props.system) return;
  const planets = planetLayouts.value.filter(p => !p.isMoon);
  const cur = planets.find(p => p.id === id);
  if (!cur) return;
  const others = planets.filter(p => p.id !== id).sort((a, b) => a.orbitRadius - b.orbitRadius);
  const k = Math.max(0, Math.round((orbit - SYS3D_GEOM.orbitBase) / SYS3D_GEOM.orbitStep));
  let r;
  if (!others.length) r = 75;
  else if (k <= 0) r = Math.max(1, others[0].orbitRadius - 10);
  else if (k >= others.length) r = others[others.length - 1].orbitRadius + 10;
  else r = (others[k - 1].orbitRadius + others[k].orbitRadius) / 2;
  const angle = (Number.isFinite(cur.x) && Number.isFinite(cur.y) && (cur.x || cur.y))
    ? Math.atan2(cur.y / ORBIT_PERSPECTIVE, cur.x)
    : 0;
  const base = sysBase();
  const nx = Math.round((base.x + Math.cos(angle) * r) * 100) / 100;
  const ny = Math.round((base.y + Math.sin(angle) * r * ORBIT_PERSPECTIVE) * 100) / 100;
  store.beginNodePositionCapture(id);
  store.updateNodePosition(id, nx, ny);
  store.endNodePositionCapture();
  emit('dirty', true);
}

defineExpose({
  spec3d, systemBodies, allNeighbors, systemFleetCards, systemSpaceMarkers, createBody,
  createBodyAt, createSpaceMarkerAt, createFleetCardAt, deleteBodyById, beginPickHost,
  on3dContextBody, on3dContextSpace, on3dOrbitDrag, rebuild3d,
});
</script>

<style scoped>
.system-detail-3d-container { display: flex; flex-direction: column; height: 100%; position: relative; background: var(--ui-background); }

/* ===== 顶栏（C 古观星台 · 双态壳）：44px 细栏，亮色主题下是浅纸 chrome ===== */
.sys-shell-top {
  height: 44px; flex: none;
  display: flex; align-items: center; gap: 8px;
  padding: 0 14px;
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-card) 82%, transparent);
  backdrop-filter: blur(6px);
  position: relative; z-index: 45;
}
.sys-shell-top :deep(.app-breadcrumb) { margin: 0; padding: 0; }
.shell-spacer { flex: 1; }
.sys-modechip {
  font-size: 12px; padding: 2px 8px; border-radius: 999px;
  border: 1px solid var(--ui-warning); color: var(--ui-warning);
  background: color-mix(in srgb, var(--ui-warning) 14%, transparent);
  white-space: nowrap;
}
.sys-shell-top :deep(button), .sys-shell-toolbar :deep(button) {
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-sm);
  background: var(--ui-secondary);
  color: var(--ui-secondary-foreground);
  font-size: 12px;
}
.sys-shell-top :deep(button:hover), .sys-shell-toolbar :deep(button:hover) { background: var(--ui-accent); color: var(--ui-foreground); }
.sys-shell-top :deep(button.active) {
  border-color: var(--ui-success); color: var(--ui-success);
  background: color-mix(in srgb, var(--ui-success) 12%, transparent);
}
.sys-shell-top :deep(button.shell-edit-btn.primary-btn) {
  background: var(--ui-primary); color: var(--ui-primary-foreground); border-color: transparent;
}
.sys-shell-top :deep(button.shell-edit-btn.on) {
  border-color: var(--ui-success); color: var(--ui-success);
  background: color-mix(in srgb, var(--ui-success) 12%, transparent);
}

/* ===== 编辑态细工具条：顶栏下沿一条（只有编辑态出现） ===== */
.sys-shell-toolbar {
  height: 34px; flex: none;
  display: flex; align-items: center; gap: 8px; padding: 0 14px;
  background: color-mix(in srgb, var(--ui-secondary) 88%, transparent);
  border-bottom: 1px solid var(--ui-border);
  position: relative; z-index: 44;
}
.shell-tsep { width: 1px; height: 16px; background: var(--ui-border); margin: 0 4px; }
.shell-thint { color: var(--ui-muted-foreground); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.canvas-wrapper { flex: 1; position: relative; overflow: hidden; min-height: 0; }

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
