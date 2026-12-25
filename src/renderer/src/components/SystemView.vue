<template>
  <div class="system-view-container">
    <div class="map-header">
      <div class="header-left">
        <div class="header-title-row">
          <button class="back-btn" @click="$emit('back')" title="返回星域总览">← 返回</button>
          <h2>{{ domain?.name }} — 域内恒星系总览</h2>
        </div>
        <p class="hint">
          <span v-if="!editMode">点击节点查看详情 · 滚动缩放 · 拖拽空白处平移 · <b>“移动”工具下拖拽节点调整坐标</b>（默认拖手模式防误触）</span>
          <span v-else class="edit-hint">编辑模式：拖拽恒星间创建航道 · 右键航道删除 · 点击空白取消</span>
        </p>
      </div>
      <div class="header-actions">
        <template v-if="!editMode">
          <button
            :class="{ active: interactionMode === 'pan' }"
            @click="interactionMode = 'pan'"
            title="拖手模式：拖拽空白处平移，节点只选中不移动（防误触）"
          ><Icon name="hand" :size="14"/> 拖手</button>
          <button
            :class="{ active: interactionMode === 'move' }"
            @click="interactionMode = 'move'"
            title="移动模式：拖拽恒星系/行星调整坐标"
          ><Icon name="move" :size="14"/> 移动</button>
        </template>
        <button
          :class="{ active: editMode }"
          @click="toggleEditMode"
        >
          <template v-if="editMode"><Icon name="check" :size="14"/> 完成编辑</template><template v-else><Icon name="pencil" :size="14"/> 编辑地图</template>
        </button>
        <button v-if="editMode" title="在当前星域创建恒星系（视图中心）" @click="createSystem">
          ＋ 恒星系
        </button>
        <button v-if="editMode" title="在选中恒星系下创建行星（无选中则归属最近恒星系）" @click="createPlanet">
          ＋ 行星
        </button>
      </div>
    </div>
    <div class="canvas-wrapper">
      <canvas ref="canvas"></canvas>
      <!-- U3: 右键菜单迁移到统一 ContextMenu 组件 -->
      <context-menu :state="ctxMenu.state" @close="closeCtxMenu" />
      <eagle-eye
        :view-bounds="systemViewBounds"
        :elements="systemEyeElements"
        :world-bounds="systemWorldBounds"
        @navigate="handleSystemEagleNavigate"
      />
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue';
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useGeodataStore } from '../store/geodata';
import { useLayersStore } from '../store/layers';
// 叙事状态淡化（2026-09-24）：已毁灭/荒废/封印/失联的实体在画布上降视觉权重
import { fadedAlpha } from '../utils/entityStatus';
import { useCanvasRenderer } from '../composables/useCanvasRenderer';
import { useContextMenu } from '../composables/useContextMenu';
import { planetOrbitLayout, ORBIT_PERSPECTIVE, legacyOrbitPoint, getPlanetColor, getPlanetRadius, sortPlanetsByOrbit } from '../composables/systemOrbit';
import { hyperlaneColor, hyperlaneStroke } from '../utils/galaxyLayout';
import { FLEET_KINDS } from '../store/geodataModules/spaceEditing';
import { drawDeepSpaceBackground as drawSpaceBg } from '../composables/spaceBackground';
import EagleEye from './EagleEye.vue';
import ContextMenu from './ContextMenu.vue';

const store = useGeodataStore();
const layers = useLayersStore();

const props = defineProps({
  domain: { type: Object, default: null },
  systems: { type: Array, default: () => [] },
  planets: { type: Array, default: () => [] },
  locations: { type: Array, default: () => [] }
});

const emit = defineEmits(['back', 'select-node', 'dirty']);

const canvas = ref(null);
let systemLayouts = [];
// 2026-12-25 ②：轨道改**椭圆透视**（群星 `星系视图1`：同心椭圆，不是正圆）——
// 透视系数 `ORBIT_PERSPECTIVE` 从 systemOrbit.js 共享（③ SystemDetailView 同源）。
let hoveredNode = null;
const editMode = ref(false);
// 浏览模式交互：'pan' 拖手（默认，防误触）| 'move' 移动工具（拖拽节点调整坐标）
const interactionMode = ref('pan');
let dragSourceNode = null;
let dragMousePos = { x: 0, y: 0 };
let targetNode = null;

// ===== 右键菜单与选中状态 =====
const selectedSystemId = ref(null);
// U3: 统一右键菜单框架；ctxTarget/ctxWorld 保存命中对象与坐标供菜单动作读取
const ctxMenu = useContextMenu();
const ctxTarget = ref(null);
const ctxWorld = ref({ x: 0, y: 0 });

function worldToScreen(wx, wy) {
  const vt = renderer.getViewTransform();
  const cvs = canvas.value;
  return {
    x: wx * vt.scale + vt.x + cvs.clientWidth / 2,
    y: wy * vt.scale + vt.y + cvs.clientHeight / 2,
  };
}

function openContextMenu(wx, wy, target) {
  ctxTarget.value = target;
  ctxWorld.value = { x: wx, y: wy };
  const items = [];
  if (target?.type === 'star') {
    items.push({ key: 'add-planet', label: '添加行星', icon: 'plus', action: ctxAddPlanet });
  }
  if (target?.type === 'star' || target?.type === 'planet') {
    items.push({ key: 'delete-node', label: '删除该节点', icon: 'trash', danger: true, action: ctxDeleteNode });
  }
  if (target?.type === 'hyperlane') {
    items.push({ key: 'delete-lane', label: '删除航道', icon: 'trash', danger: true, action: ctxDeleteHyperlane });
  }
  if (!target) {
    items.push({ key: 'create-system', label: '在此创建恒星系', icon: 'plus', action: ctxCreateSystemHere });
  }
  ctxMenu.open(items, worldToScreen(wx, wy), canvas.value?.parentElement);
}

function closeCtxMenu() {
  ctxMenu.close();
  ctxTarget.value = null;
}

function createSystemAt(wx, wy, namePrefix = '新恒星系') {
  const newSystem = {
    id: `galaxy_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: `${namePrefix}${Date.now() % 1000}`,
    layer: 'galaxy',
    parentId: props.domain?.id || null,
    tags: ['新创建'],
    sourcePath: '',
    coordinate: { x: Math.round(wx), y: Math.round(wy) },
    userMoved: true, // 创建位置即用户意图，布局重算时保留
  };
  store.addNode(newSystem);
  selectedSystemId.value = newSystem.id;
  emit('dirty', true);
  renderer.requestRender();
}

function createSystem() {
  const vt = renderer.getViewTransform();
  const cx = -vt.x / vt.scale;
  const cy = -vt.y / vt.scale;
  createSystemAt(cx, cy);
}

function getTargetSystemId() {
  if (selectedSystemId.value && systemLayouts.some(s => s.id === selectedSystemId.value)) {
    return selectedSystemId.value;
  }
  // 无选中 → 最近视图中心的恒星系
  const vt = renderer.getViewTransform();
  const cx = -vt.x / vt.scale;
  const cy = -vt.y / vt.scale;
  let best = null;
  let minD = Infinity;
  for (const s of systemLayouts) {
    const d = Math.hypot(s.x - cx, s.y - cy);
    if (d < minD) { minD = d; best = s; }
  }
  return best?.id || null;
}

function createPlanet() {
  const parentId = getTargetSystemId();
  if (!parentId) {
    // 无任何恒星系 → 先创建一个
    createSystem();
    return;
  }
  const parent = systemLayouts.find(s => s.id === parentId);
  // 轨道位置（与 applyLayout 的 orbit 算法一致，首次布局即落在轨道上）
  const siblings = allBodies.value.filter(b => b.parentId === parentId);
  const pIdx = siblings.length;
  const { angle, orbitRadius } = planetOrbitLayout(pIdx);
  const newPlanet = {
    id: `planet_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name: `新行星${Date.now() % 1000}`,
    layer: 'planet',
    parentId,
    tags: ['新创建'],
    sourcePath: '',
    coordinate: {
      x: Math.round(parent.x + Math.cos(angle) * orbitRadius),
      y: Math.round(parent.y + Math.sin(angle) * orbitRadius * ORBIT_PERSPECTIVE),
    },
    userMoved: true,
  };
  store.addNode(newPlanet);
  emit('dirty', true);
  renderer.requestRender();
}

function deleteNodeById(nodeId) {
  store.removeNode(nodeId);
  // 本地布局缓存同步过滤（store 变化通过 watch 触发 applyLayout 兜底）
  systemLayouts = systemLayouts.filter(s => s.id !== nodeId);
  for (const s of systemLayouts) {
    s.planets = s.planets.filter(p => p.id !== nodeId);
  }
  if (selectedSystemId.value === nodeId) selectedSystemId.value = null;
  emit('dirty', true);
  renderer.requestRender();
}

// ===== 右键菜单操作 =====
function ctxAddPlanet() {
  const sys = ctxTarget.value?.node;
  if (sys) {
    selectedSystemId.value = sys.id;
    createPlanet();
  }
  closeCtxMenu();
}

function ctxDeleteNode() {
  const node = ctxTarget.value?.node;
  if (node) deleteNodeById(node.id);
  closeCtxMenu();
}

function ctxDeleteHyperlane() {
  const hl = ctxTarget.value?.hyperlane;
  if (hl) {
    store.removeHyperlane(hl.id);
    emit('dirty', true);
    renderer.requestRender();
  }
  closeCtxMenu();
}

function ctxCreateSystemHere() {
  createSystemAt(ctxWorld.value.x, ctxWorld.value.y, '新恒星系');
  closeCtxMenu();
}

const allBodies = computed(() => props.planets);

// 本视图可见航道（批次 B4 修正：改读 store.hyperlanes 真数据；原为 dist<450 距离启发，与数据层脱钩）
const visibleSystemHyperlanes = computed(() => {
  const ids = new Set(props.systems.map(s => s.id));
  return store.hyperlanes.filter(h => ids.has(h.fromId) && ids.has(h.toId));
});

// ===== 布局计算 =====
function applyLayout() {
  const systems = props.systems;
  const gridSize = Math.ceil(Math.sqrt(systems.length));
  const spacing = 500;
  
  systemLayouts = systems.map((system, idx) => {
    const col = idx % gridSize;
    const row = Math.floor(idx / gridSize);
    const gridX = (col - (gridSize - 1) / 2) * spacing;
    const gridY = (row - (gridSize - 1) / 2) * spacing;
    // 用户手动放置过的恒星系坐标优先保留
    const sysSaved = system.userMoved && system.coordinate?.x !== null && system.coordinate?.x !== undefined;
    const sysX = sysSaved ? system.coordinate.x : gridX;
    const sysY = sysSaved ? system.coordinate.y : gridY;
    
    // 轨道顺序按标准化命名罗马数字（衡佑Ⅲ < 津廊Ⅵ），无数字保持原序
    const systemPlanets = sortPlanetsByOrbit(allBodies.value.filter(b => b.parentId === system.id));
    
    const planetLayouts = systemPlanets.map((planet, pIdx) => {
      const { angle, orbitRadius } = planetOrbitLayout(pIdx);
      // 行星同样保留手动坐标
      const plSaved = planet.userMoved && planet.coordinate?.x !== null && planet.coordinate?.x !== undefined;
      // 2026-12-25 尾巴：`userMoved` 旧坐标（椭圆透视前按正圆存的）→ 只读换算回椭圆（systemOrbit.legacyOrbitPoint 唯一实现）
      const leg = plSaved ? legacyOrbitPoint(planet.coordinate.x - sysX, planet.coordinate.y - sysY) : null;
      return {
        ...planet,
        x: leg ? sysX + leg.x : sysX + Math.cos(angle) * orbitRadius,
        y: leg ? sysY + leg.y : sysY + Math.sin(angle) * orbitRadius * ORBIT_PERSPECTIVE,
        orbitRadius,
        angle
      };
    });
    
    return { ...system, x: sysX, y: sysY, planets: planetLayouts };
  });
}

// ===== 命中测试 =====
function hitTest(wx, wy) {
  if (!layers.isVisible('system', 'nodes')) return null;
  
  for (const system of systemLayouts) {
    const dx = wx - system.x;
    const dy = wy - system.y;
    if (dx * dx + dy * dy < 12 * 12) return { type: 'star', node: system };
  }
  for (const system of systemLayouts) {
    for (const planet of system.planets) {
      const dx = wx - planet.x;
      const dy = wy - planet.y;
      const r = getPlanetRadius(planet.layer) + 3;
      if (dx * dx + dy * dy < r * r) return { type: 'planet', node: planet };
    }
  }
  return null;
}

function hitTestHyperlane(wx, wy) {
  const layoutMap = new Map(systemLayouts.map(s => [s.id, s]));
  for (const h of visibleSystemHyperlanes.value) {
    const s1 = layoutMap.get(h.fromId);
    const s2 = layoutMap.get(h.toId);
    if (!s1 || !s2) continue;
    if (pointToSegmentDist(wx, wy, s1.x, s1.y, s2.x, s2.y) < 6) return h;
  }
  return null;
}

function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  return Math.hypot(px - closestX, py - closestY);
}

// ===== 绘制逻辑 =====
function onRender(ctx) {
  drawSpaceBg(ctx);
  if (layers.isVisible('system', 'orbits')) {
    if (!renderer.isFastMode()) {
      systemLayouts.forEach(system => drawSystemOrbits(ctx, system));
    }
  }
  if (layers.isVisible('system', 'hyperlanes')) {
    drawHyperlanes(ctx);
  }
  if (layers.isVisible('system', 'nodes')) {
    systemLayouts.forEach(system => drawSystemStar(ctx, system));
    systemLayouts.forEach(system => drawSystemPlanets(ctx, system));
    drawSystemFleets(ctx);
  }
  if (layers.isVisible('system', 'editHelpers')) {
    drawDragPreview(ctx);
  }
}

function drawSystemOrbits(ctx, system) {
  // 2026-12-25 ②：**椭圆透视**（同心椭圆，不是正圆）+ **近景更淡**（群星：近景轨道几乎看不见，靠行星本身读）
  // + 细虚线 / 细实线相间（`星系视图1` ①）。
  const scale = renderer.getViewTransform().scale || 1;
  const alpha = Math.max(0.05, Math.min(0.24, 0.24 - (scale - 0.6) * 0.16));
  ctx.strokeStyle = `rgba(110, 170, 230, ${alpha})`;
  ctx.lineWidth = 1 / Math.max(0.2, scale);
  const maxOrbit = system.planets.reduce((max, p) => Math.max(max, p.orbitRadius || 40), 40);
  let ring = 0;
  for (let r = 40; r <= maxOrbit + 30; r += 35) {
    ctx.setLineDash(ring % 2 === 0 ? [3, 4] : []);
    ctx.beginPath();
    ctx.ellipse(system.x, system.y, r, r * ORBIT_PERSPECTIVE, 0, 0, Math.PI * 2);
    ctx.stroke();
    ring += 1;
  }
  ctx.setLineDash([]);
}

function drawHyperlanes(ctx) {
  const layoutMap = new Map(systemLayouts.map(s => [s.id, s]));
  const scale = renderer.getViewTransform().scale || 1;
  const px = 1 / Math.max(0.2, scale);
  for (const h of visibleSystemHyperlanes.value) {
    const s1 = layoutMap.get(h.fromId);
    const s2 = layoutMap.get(h.toId);
    if (!s1 || !s2) continue;
    // 2026-12-25：颜色/线型走共享 `hyperlaneColor` + `hyperlaneStroke`（与星域视图同一份口径：
    // 普通航道青色实线、跨域虚线、跳跃紫虚线、贸易路线细虚线 —— 旧实现这里自己写蓝/紫两色）。
    const color = hyperlaneColor(h, { isDark: true, hovered: false });
    const stroke = hyperlaneStroke(h, { hovered: false });
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.width * px;
    ctx.setLineDash(stroke.dash ? stroke.dash.map(d => d * px) : []);
    ctx.beginPath();
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s2.x, s2.y);
    ctx.stroke();
    ctx.setLineDash([]);
    // 端点小圆点（与 GalaxyMap 同一语义：2.2 屏幕像素、同色）
    const dotR = 2.2 * px;
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = color;
    for (const p of [s1, s2]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawDragPreview(ctx) {
  if (!editMode.value || !dragSourceNode) return;
  
  ctx.strokeStyle = 'rgba(100, 255, 180, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(dragSourceNode.x, dragSourceNode.y);
  ctx.lineTo(dragMousePos.x, dragMousePos.y);
  ctx.stroke();
  ctx.setLineDash([]);
  
  ctx.strokeStyle = 'rgba(100, 255, 180, 0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(dragSourceNode.x, dragSourceNode.y, 14, 0, Math.PI * 2);
  ctx.stroke();
  
  if (targetNode) {
    ctx.strokeStyle = 'rgba(100, 255, 180, 0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(targetNode.x, targetNode.y, 14, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawSystemStar(ctx, system) {
  const matched = store.isNodeMatched(system.id);
  const isCurrent = store.isCurrentMatch(system.id);
  const isHovered = hoveredNode && hoveredNode.id === system.id;
  const isSource = editMode.value && dragSourceNode && dragSourceNode.id === system.id;
  const isTarget = editMode.value && targetNode && targetNode.id === system.id;

  // 叙事状态淡化（2026-09-24）：**降视觉权重，不隐藏、不删数据**。
  // 命中匹配 / 悬停 / 选中 / 拖拽中不淡化（你正在关注或操作它 → “编辑优先于装饰”）。
  // ⚠️ 本函数**无中途 return**，所以 save/restore 可包住整个函数体。
  const fade = fadedAlpha(system.status, {
    focused: matched || isHovered || isSource || isTarget || selectedSystemId.value === system.id,
  });
  if (fade < 1) { ctx.save(); ctx.globalAlpha = fade; }
  
  if (renderer.isFastMode() && !matched && !isHovered) {
    ctx.fillStyle = '#ffd700';
    ctx.beginPath();
    ctx.arc(system.x, system.y, 7, 0, Math.PI * 2);
    ctx.fill();
  } else {
    if (matched) {
      ctx.shadowColor = isCurrent ? 'rgba(255, 200, 50, 0.9)' : 'rgba(255, 170, 0, 0.7)';
      ctx.shadowBlur = isCurrent ? 25 : 15;
    } else if (isHovered || isSource || isTarget) {
      ctx.shadowColor = 'rgba(100, 255, 180, 0.7)';
      ctx.shadowBlur = 15;
    } else {
      ctx.shadowColor = '#ffd700';
      ctx.shadowBlur = 8;
    }
    const gradient = ctx.createRadialGradient(system.x, system.y, 0, system.x, system.y, 25);
    if (matched) {
      gradient.addColorStop(0, isCurrent ? 'rgba(255, 220, 80, 1)' : 'rgba(255, 180, 50, 0.9)');
      gradient.addColorStop(0.3, 'rgba(255, 160, 50, 0.5)');
      gradient.addColorStop(1, 'rgba(255, 120, 50, 0)');
    } else {
      gradient.addColorStop(0, 'rgba(255, 200, 50, 0.8)');
      gradient.addColorStop(0.3, 'rgba(255, 150, 50, 0.4)');
      gradient.addColorStop(1, 'rgba(255, 100, 50, 0)');
    }
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(system.x, system.y, 25, 0, Math.PI * 2);
    ctx.fill();
    
    ctx.fillStyle = matched ? (isCurrent ? '#fff' : '#ffd700') : '#ffd700';
    ctx.beginPath();
    ctx.arc(system.x, system.y, matched ? 9 : 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
  
  ctx.fillStyle = '#e2e8f0';
  // 字号按"目标屏幕字号 / scale"稳定（世界坐标被 scale 放大，字号需反比抵消，避免放大过大/缩小看不清）
  const starScale = renderer.getViewTransform().scale;
  const starFont = Math.min(70, Math.max(6, Math.round(14 / starScale)));
  ctx.font = `bold ${starFont}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(system.displayName || system.name, system.x, system.y + starFont * 1.7);

  // 选中恒星系 → 金色虚线环
  if (selectedSystemId.value === system.id) {
    ctx.strokeStyle = 'rgba(255, 215, 0, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.arc(system.x, system.y, 32, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (fade < 1) ctx.restore();   // 与函数开头的 save 配对（叙事状态淡化）
}

function drawSystemPlanets(ctx, system) {
  system.planets.forEach(planet => {
    const matched = store.isNodeMatched(planet.id);
    const isCurrent = store.isCurrentMatch(planet.id);
    const isHovered = hoveredNode && hoveredNode.id === planet.id;

    // 叙事状态淡化（2026-09-24）：同 drawSystemStar；命中匹配 / 悬停时不淡化
    const fade = fadedAlpha(planet.status, { focused: matched || isHovered });
    if (fade < 1) { ctx.save(); ctx.globalAlpha = fade; }
    
    if (matched) {
      ctx.fillStyle = isCurrent ? '#ffd700' : '#ffaa00';
      ctx.shadowColor = isCurrent ? 'rgba(255, 200, 50, 0.8)' : 'rgba(255, 170, 0, 0.6)';
      ctx.shadowBlur = isCurrent ? 15 : 8;
    } else if (isHovered) {
      ctx.fillStyle = '#7affb4';
      ctx.shadowColor = 'rgba(100, 255, 180, 0.6)';
      ctx.shadowBlur = 10;
    } else {
      ctx.fillStyle = getPlanetColor(planet.layer);
    }
    const planetR = matched ? getPlanetRadius(planet.layer) + 2 : getPlanetRadius(planet.layer);
    ctx.beginPath();
    ctx.arc(planet.x, planet.y, planetR, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    // 2026-12-25：行星是**小圆盘（有明暗）**，不是纯色点 —— 左上高光 + 右下暗边（`星系视图1` ②）
    if (!matched && !isHovered) {
      const g = ctx.createRadialGradient(
        planet.x - planetR * 0.35, planet.y - planetR * 0.35, planetR * 0.05,
        planet.x, planet.y, planetR * 1.15,
      );
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.45, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.45)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(planet.x, planet.y, planetR, 0, Math.PI * 2);
      ctx.fill();
    }
    
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();
    
    if (!renderer.isFastMode()) {
      ctx.fillStyle = '#8b949e';
      const pScale = renderer.getViewTransform().scale;
      const pFont = Math.min(55, Math.max(5, Math.round(10 / pScale)));
      ctx.font = `${pFont}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(planet.displayName || planet.name, planet.x, planet.y + getPlanetRadius(planet.layer) + pFont * 1.2);
    }

    if (fade < 1) ctx.restore();   // 与上面的 save 配对（叙事状态淡化）
  });
}

// ===== 舰队小三角 + 数字（2026-12-25 吸收群星 `星系视图1` ③）=====
// 域内恒星系视图只看“这个系里有没有部队、有几张卡”—— 按 `store.fleetCards` 的 systemId 汇总，
// 画在恒星右上角（屏幕恒定大小：三角 + 右下角数字）。卡片本身的名称/详情仍在单系视图（SystemDetailView）。
// 2026-12-25 尾巴：**三角按 kind 分色**（太空舰队 / 行星军，颜色唯一来源 `FLEET_KINDS.color`）——
// 两种都有时按数量多的那种上色（并列 → 太空舰队）；数字仍是该系卡片总数。
function drawSystemFleets(ctx) {
  const cards = store.fleetCards || [];
  if (!cards.length) return;
  const countBySystem = new Map();
  for (const c of cards) {
    if (!c || !c.systemId) continue;
    let rec = countBySystem.get(c.systemId);
    if (!rec) { rec = { total: 0, fleet: 0, army: 0 }; countBySystem.set(c.systemId, rec); }
    rec.total += 1;
    if (c.kind === 'army') rec.army += 1; else rec.fleet += 1;
  }
  if (!countBySystem.size) return;
  const scale = renderer.getViewTransform().scale || 1;
  const px = 1 / Math.max(0.2, scale);
  for (const system of systemLayouts) {
    const rec = countBySystem.get(system.id);
    if (!rec) continue;
    const n = rec.total;
    const kind = FLEET_KINDS.find(k => k.key === (rec.army > rec.fleet ? 'army' : 'fleet')) || FLEET_KINDS[0];
    const x = system.x + 18 * px;
    const y = system.y - 18 * px;
    const r = 7 * px;
    ctx.save();
    ctx.fillStyle = kind.color;
    ctx.strokeStyle = 'rgba(8, 16, 12, 0.85)';
    ctx.lineWidth = 1.5 * px;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * 0.92, y + r * 0.72);
    ctx.lineTo(x - r * 0.92, y + r * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    const fs = 11 * px;
    ctx.font = `600 ${fs}px "Segoe UI", system-ui, "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(4, 7, 14, 0.85)';
    ctx.lineWidth = 3 * px;
    ctx.strokeText(String(n), x + r * 1.3, y + r * 0.25);
    ctx.fillStyle = '#e8f5ea';
    ctx.fillText(String(n), x + r * 1.3, y + r * 0.25);
    ctx.restore();
  }
}

// ===== Canvas Renderer =====
const renderer = useCanvasRenderer(canvas, {
  onRender,
  onHitTest: (wx, wy) => hitTest(wx, wy),
  onHover: (hit, wx, wy) => {
    hoveredNode = hit?.node || null;
    if (editMode.value && dragSourceNode) {
      const h = hitTest(wx, wy);
      targetNode = (h && h.type === 'star' && h.node.id !== dragSourceNode.id) ? h.node : null;
    }
    // 浏览模式光标反馈：移动工具下可移动节点显示 move，拖手模式空白显示 grab
    if (!editMode.value && canvas.value) {
      if (interactionMode.value === 'move' && (hit?.type === 'star' || hit?.type === 'planet')) {
        canvas.value.style.cursor = 'move';
      } else if (interactionMode.value === 'move') {
        canvas.value.style.cursor = 'default';
      } else {
        canvas.value.style.cursor = 'grab';
      }
    }
  },
  onDragStart: (wx, wy, button, shiftKey, ctrlKey, panTry) => {
    if (button !== 0) return true;
    
    // panTry=true：pan 模式的顶点试探，本组件无顶点拖拽，直接允许平移
    if (panTry) return true;
    
    const hit = hitTest(wx, wy);
    if (!hit) return true;
    
    // 锁定节点不可拖拽（仍可选中）
    if ((hit.type === 'star' || hit.type === 'planet') && hit.node.locked) {
      return true;
    }
    
    if (editMode.value) {
      if (hit.type === 'star') {
        dragSourceNode = hit.node;
        dragMousePos = { x: wx, y: wy };
        return false;
      }
      return true;
    } else {
      // 拖手模式（默认）：节点只选中不移动，防止浏览时误触
      if (interactionMode.value === 'pan') return true;
      // 移动工具：拖拽 star/planet 调整坐标
      if (hit.type === 'star' || hit.type === 'planet') {
        store.beginNodePositionCapture(hit.node.id);
      }
      return { mode: 'node', nodeId: hit.node.id };
    }
  },
  onDragMove: (wx, wy, dragInfo) => {
    if (dragInfo.mode === 'node') {
      const system = systemLayouts.find(s => s.id === dragInfo.nodeId);
      if (system) {
        system.x = wx;
        system.y = wy;
        store.updateNodePosition(dragInfo.nodeId, wx, wy);
      } else {
        for (const s of systemLayouts) {
          const planet = s.planets.find(p => p.id === dragInfo.nodeId);
          if (planet) {
            planet.x = wx;
            planet.y = wy;
            store.updateNodePosition(dragInfo.nodeId, wx, wy);
            break;
          }
        }
      }
      return;
    }
    
    if (editMode.value && dragSourceNode) {
      dragMousePos = { x: wx, y: wy };
      const hit = hitTest(wx, wy);
      targetNode = (hit && hit.type === 'star' && hit.node.id !== dragSourceNode.id) ? hit.node : null;
    }
  },
  onDragEnd: (wx, wy, dragInfo) => {
    if (dragInfo.mode === 'node') {
      store.endNodePositionCapture();
      emit('dirty', true);
      return;
    }
    
    if (editMode.value && dragSourceNode) {
      const hit = hitTest(wx, wy);
      if (hit && hit.type === 'star' && hit.node.id !== dragSourceNode.id) {
        const result = store.addHyperlane(dragSourceNode.id, hit.node.id);
        if (result) {
          emit('dirty', true);
        }
      }
      dragSourceNode = null;
      targetNode = null;
    }
  },
  onClick: (hit) => {
    closeCtxMenu();
    if (hit?.node) {
      if (hit.type === 'star') selectedSystemId.value = hit.node.id;
      if (hit.type === 'planet') {
        const parent = systemLayouts.find(s => s.id === hit.node.parentId);
        if (parent) selectedSystemId.value = parent.id;
      }
      emit('select-node', hit.node);
    }
  },
  onDblClick: (hit) => {
    if (!hit?.node) return;
    // 双击恒星 → 进入单系详情视图
    if (hit.type === 'star') {
      store.enterSystemDetail(hit.node);
    }
    // 双击行星 → 进入该行星所在恒星的单系详情视图
    else if (hit.type === 'planet') {
      const parent = systemLayouts.find(s => s.id === hit.node.parentId);
      if (parent) {
        store.enterSystemDetail(parent);
      }
    }
  },
  onContextMenu: (wx, wy) => {
    // 🔴 浏览态不许弹菜单（§bug6）：菜单里的“创建 / 删除”全是写操作。
    //    写法照抄 `SystemDetailView.vue:1143-1145` 的既有闸门（星系三层里那一层早就修好了，
    //    GalaxyMap 与 SystemView 是漏网的）。
    if (!editMode.value) return;
    const hit = hitTest(wx, wy);
    let target = null;
    if (hit?.type === 'star' || hit?.type === 'planet') {
      target = { type: hit.type, node: hit.node };
    } else {
      const hyperlane = hitTestHyperlane(wx, wy);
      if (hyperlane) {
        target = { type: 'hyperlane', hyperlane };
      }
    }
    openContextMenu(wx, wy, target);
  },
});

// ===== 监听聚焦节点事件 =====
function onFocusNode(e) {
  const node = e.detail;
  if (!node) return;
  const sys = systemLayouts.find(s => s.id === node.id);
  if (sys) {
    renderer.focusOn(sys.x, sys.y, 1.5);
  } else {
    for (const s of systemLayouts) {
      const p = s.planets.find(p => p.id === node.id);
      if (p) {
        renderer.focusOn(p.x, p.y, 2);
        break;
      }
    }
  }
}

// ===== 监听节点移除事件（NodeDetailPanel 删除后同步布局） =====
function onNodeRemovedFromMap(e) {
  const nodeId = e.detail;
  if (!nodeId) return;
  if (selectedSystemId.value === nodeId) selectedSystemId.value = null;
  // 从本地布局缓存中过滤（store.nodes 变化会触发 deep watch 重建布局）
  systemLayouts = systemLayouts.filter(s => s.id !== nodeId);
  for (const s of systemLayouts) {
    s.planets = s.planets.filter(p => p.id !== nodeId);
  }
  renderer.requestRender();
}

// ===== 生命周期 =====
// E2: 撤销历史跳转后重绘画布（历史面板广播）
function onHistoryJump() {
  renderer.requestRender();
}

onMounted(() => {
  renderer.initCanvas();
  applyLayout();
  renderer.requestRender();
  window.addEventListener('sitian:focus-node', onFocusNode);
  window.addEventListener('sitian:history-jump', onHistoryJump);
  window.addEventListener('sitian:node-removed-from-map', onNodeRemovedFromMap);
});

onUnmounted(() => {
  renderer.cleanupCanvas();
  window.removeEventListener('sitian:focus-node', onFocusNode);
  window.removeEventListener('sitian:history-jump', onHistoryJump);
  window.removeEventListener('sitian:node-removed-from-map', onNodeRemovedFromMap);
});

// ===== 监听 props 变化 =====
watch(() => [props.systems, props.planets, props.locations], () => {
  applyLayout();
  renderer.requestRender();
}, { deep: true });

// ===== 监听搜索状态变化 =====
watch(() => [store.searchResults, store.searchMatchIndex], () => {
  renderer.requestRender();
}, { deep: true });

// 舰队卡片变化 → 重绘（2026-12-25：域内视图的舰队小三角 + 数字按 fleetCards 汇总）
watch(() => store.fleetCards, () => {
  renderer.requestRender();
}, { deep: true });

// 叙事状态变更 → 重绘（2026-09-24）。
// ⚠️ 必须走这个指纹：`updateNode` 是 `Object.assign(node, …)` **就地改字段** —— 既不换数组引用、
//    也不换节点对象，所以基于“数组/对象引用”的浅 watch 全都捕捉不到 status 变化。
// ⚠️ `systemLayouts` 是本地缓存（由 applyLayout 重建、status 为拷贝值），所以这里必须重建，
//    不能只 requestRender。（上面的 props deep watch 其实覆盖了同一条路径，这里是显式声明 +
//    防止 props 来源变化后静默失效。）
watch(() => store.statusRevision, () => {
  applyLayout();
  renderer.requestRender();
});

// ===== 编辑模式切换 =====
function toggleEditMode() {
  editMode.value = !editMode.value;
  dragSourceNode = null;
  targetNode = null;
  closeCtxMenu();
  if (canvas.value) canvas.value.style.cursor = 'default';
  renderer.requestRender();
}

// ===== 鹰眼导航 =====
const systemWorldBounds = computed(() => {
  if (!systemLayouts.length) {
    return { minX: -500, maxX: 500, minY: -500, maxY: 500 };
  }
  
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  
  for (const s of systemLayouts) {
    minX = Math.min(minX, s.x - 40);
    maxX = Math.max(maxX, s.x + 40);
    minY = Math.min(minY, s.y - 40);
    maxY = Math.max(maxY, s.y + 40);
    for (const p of s.planets) {
      minX = Math.min(minX, p.x - 10);
      maxX = Math.max(maxX, p.x + 10);
      minY = Math.min(minY, p.y - 10);
      maxY = Math.max(maxY, p.y + 10);
    }
  }
  
  const padding = 50;
  return {
    minX: minX - padding,
    maxX: maxX + padding,
    minY: minY - padding,
    maxY: maxY + padding,
  };
});

const systemViewBounds = computed(() => {
  const vt = renderer.viewTransform;
  const cvs = canvas.value;
  if (!cvs) return systemWorldBounds.value;
  
  const w = cvs.clientWidth / vt.scale;
  const h = cvs.clientHeight / vt.scale;
  const cx = -vt.x / vt.scale;
  const cy = -vt.y / vt.scale;
  
  return {
    minX: cx - w / 2,
    maxX: cx + w / 2,
    minY: cy - h / 2,
    maxY: cy + h / 2,
  };
});

const systemEyeElements = computed(() => {
  const elements = [];
  
  // 恒星系节点（金色大点）
  for (const s of systemLayouts) {
    elements.push({
      type: 'node',
      x: s.x,
      y: s.y,
      r: 4,
      color: '#ffd700',
      glow: false,
    });
  }
  
  // 行星节点（彩色小点）
  for (const s of systemLayouts) {
    for (const p of s.planets) {
      const color = getPlanetColor(p.layer);
      elements.push({
        type: 'node',
        x: p.x,
        y: p.y,
        r: 2,
        color: color,
        glow: false,
      });
    }
  }
  
  // 航道（虚线，真实 hyperlanes 数据）
  {
    const layoutMap = new Map(systemLayouts.map(s => [s.id, s]));
    for (const h of visibleSystemHyperlanes.value) {
      const s1 = layoutMap.get(h.fromId);
      const s2 = layoutMap.get(h.toId);
      if (!s1 || !s2) continue;
      elements.push({
        type: 'line',
        from: { x: s1.x, y: s1.y },
        to: { x: s2.x, y: s2.y },
        color: 'rgba(100, 150, 200, 0.3)',
        lineWidth: 0.5,
        dashed: true,
      });
    }
  }
  
  return elements;
});

function handleSystemEagleNavigate(world) {
  // 修复：getViewTransform() 返回浅拷贝，改 vt 无效。改为 focusOn 直接设置内部 viewTransform
  renderer.focusOn(world.x, world.y, renderer.getViewTransform().scale);
}

defineExpose({ canvas, renderer });
</script>

<style scoped>
.system-view-container { display: flex; flex-direction: column; height: 100%; }
.map-header { 
  padding: 12px 16px; 
  border-bottom: 1px solid var(--map-header-border); 
  background: var(--map-header-bg); 
  display: flex; 
  justify-content: space-between;
  align-items: center;
}
.header-left { display: flex; flex-direction: column; }
.header-title-row { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.header-title-row h2 { margin-bottom: 0; }
.back-btn {
  padding: 3px 10px;
  border: 1px solid var(--map-btn-border);
  border-radius: var(--radius-sm);
  background: var(--map-btn-bg);
  color: var(--map-btn-text);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s;
}
.back-btn:hover { background: var(--map-btn-hover); }
.header-actions { display: flex; gap: 8px; }
.header-actions button {
  padding: 6px 14px;
  border: 1px solid var(--map-btn-border);
  border-radius: var(--radius-sm);
  background: var(--map-btn-bg);
  color: var(--map-btn-text);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s;
}
.header-actions button:hover { background: var(--map-btn-hover); }
.header-actions button.active {
  background: var(--map-accent-green-bg);
  border-color: var(--map-accent-green-border);
  color: var(--map-accent-green);
}
.map-header h2 { font-size: 14px; color: var(--map-text-heading); margin-bottom: 4px; }
.hint { font-size: 11px; color: var(--map-text-hint); }
.edit-hint { color: var(--map-accent-green); }
.canvas-wrapper { flex: 1; position: relative; overflow: hidden; }
canvas { display: block; width: 100%; height: 100%; background: var(--map-bg); }

/* ===== 右键菜单 ===== */
/* 右键菜单样式已迁移到统一 ContextMenu 组件（U3） */
</style>
