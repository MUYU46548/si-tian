<template>
  <div class="sys3d" :class="{ 'sys3d-editing': editing }" data-testid="system-3d">
    <div
      ref="host"
      class="sys3d-host"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointermove="onPointerMove"
      @pointerleave="onPointerLeave"
      @dblclick="onDblClick"
      @contextmenu.prevent="onContextMenu"
    ></div>
    <!-- C 古观星台 · 暗角（只压四周，不挡中间恒星） -->
    <div class="sys3d-vignette" aria-hidden="true"></div>

    <!-- 空态：这个恒星系还没有行星 -->
    <div v-if="isEmpty" class="sys3d-empty" data-testid="sys3d-empty">
      <div class="sys3d-empty-big">这个恒星系还没有行星</div>
      <div>进入编辑态，点“＋天体”放第一颗行星</div>
    </div>

    <!-- 观景轻卡（非编辑态单击天体；恒星任何态都只出这张信息卡——恒星不进行星编辑卡） -->
    <div
      v-if="picked && (!editing || picked.kind === 'star')"
      ref="viewCardEl"
      class="sys3d-viewcard"
      data-testid="sys3d-viewcard"
      @pointerdown.stop
      @pointerup.stop
      @dblclick.stop
    >
      <div class="sys3d-vc-head">
        <span class="sys3d-vc-dot" :style="{ background: pickedDot }"></span>
        <span class="sys3d-vc-name">{{ picked.name }}</span>
        <span class="sys3d-vc-sub">{{ pickedKindLabel }}</span>
        <Button variant="ghost" size="icon-sm" class="sys3d-vc-close" title="关闭" aria-label="关闭" @click="picked = null">
          <Icon name="x" :size="12" />
        </Button>
      </div>
      <!-- 2027-01-02 恒星类型补全：编辑态点恒星 → 卡里直接改光谱/特殊天体类型（写回节点 starType，一条 undo） -->
      <div v-if="editing && picked.kind === 'star' && starEditable" class="sys3d-vc-edit">
        <span>类型</span>
        <select data-testid="sys3d-star-type" :value="picked.starType || 'G'" @change="onStarTypeChange">
          <option v-for="t in starTypeOptions" :key="t.key" :value="t.key">{{ t.label }}</option>
        </select>
      </div>
      <div class="sys3d-vc-actions">
        <Button v-if="canDrillPicked" variant="default" size="xs" class="sys3d-vc-go" data-testid="sys3d-view-drill" @click="onDrill">
          进入行星地图
        </Button>
        <Button variant="outline" size="xs" @click="picked = null">关闭</Button>
      </div>
    </div>

    <!-- E1/E2（2026-10-29）：点中一颗行星 → 小卡片（改类型 / 下钻到行星地图）。
         2026-12-31 双态壳：编辑态才出这张编辑卡（含类别 / 配色 / 设为卫星 / 删除）。 -->
    <div v-if="picked && editing && !picked.sprite && picked.kind !== 'star'" ref="bodyCardEl" class="sys3d-card" data-testid="sys3d-card"
         @pointerdown.stop @pointerup.stop>
      <div class="sys3d-card-head">
        <span class="sys3d-vc-dot" :style="{ background: pickedDot }"></span>
        <strong>{{ picked.name }}</strong>
        <span class="sys3d-card-sub">{{ pickedKindLabel }}</span>
        <Button variant="ghost" size="icon-sm" class="sys3d-card-x" title="取消选择" @click="picked = null">
          <Icon name="x" :size="12" />
        </Button>
      </div>
      <!-- 2027-01-02 非恒星天体类型：形态（行星 / 矮行星 / 小行星 / 彗星 / 星云 / 星团）——落 node.bodyForm，
           改形态走重建（几何/材质/尺寸档都按 BODY_FORMS 表分派） -->
      <label v-if="picked.kind !== 'station'" class="sys3d-card-row" title="天体形态：行星 / 矮行星 / 小行星 / 彗星 / 星云 / 星团">
        <span>形态</span>
        <select data-testid="sys3d-form" :value="picked.kind" @change="onFormChange">
          <option v-for="f in bodyForms" :key="f.id" :value="f.id">{{ f.label }}</option>
        </select>
      </label>
      <label class="sys3d-card-row" title="行星类型：落数据（node.planetClass），下次打开 3D / 2D 图标都按它">
        <span>类型</span>
        <select data-testid="sys3d-class" :value="picked.classId" @change="onClassChange">
          <optgroup label="内置类型">
            <option v-for="c in stockClasses" :key="c.id" :value="c.id">{{ c.label }}</option>
          </optgroup>
          <optgroup v-if="customClasses.length" label="本项目自定义">
            <option v-for="c in customClasses" :key="c.id" :value="c.id">{{ c.label }}</option>
          </optgroup>
        </select>
      </label>
      <label class="sys3d-card-row" title="逐颗改色：只影响这一颗，写进项目文件的 planetColors（2D 圆盘同步变）">
        <span>颜色</span>
        <input class="sys3d-color" type="color" data-testid="sys3d-color-base"
               :value="pickedColors.base" title="地表主色（海/底色）" @input="onColor('base', $event)" />
        <input class="sys3d-color" type="color" data-testid="sys3d-color-land"
               :value="pickedColors.land" title="陆块色" @input="onColor('land', $event)" />
        <input class="sys3d-color" type="color" data-testid="sys3d-color-atmo"
               :value="pickedColors.atmosphere" title="大气边光色" @input="onColor('atmosphere', $event)" />
      </label>
      <label class="sys3d-card-row" title="我的配色（本机保存，跨项目可用；套用只影响这一颗）">
        <span>配色</span>
        <select data-testid="sys3d-preset" :value="''" @change="onApplyPreset">
          <option value="">{{ presets.length ? '选一套…' : '（还没有）' }}</option>
          <option v-for="p in presets" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </label>
      <label class="sys3d-card-row">
        <input class="sys3d-preset-name" data-testid="sys3d-preset-name" v-model="presetName"
               placeholder="名字（配色 / 类别共用）" />
        <Button variant="ghost" size="xs" class="sys3d-preset-save" data-testid="sys3d-preset-save" @click="onSavePreset">存为配色</Button>
      </label>
      <!-- 2026-11-25 第六轮：配色库 → **自定义类别**。与“存为配色”的区别是存在哪儿：
           配色在本机（localStorage，跨项目）；类别写进项目文件（.sitian，随项目共享、换机器也在）。 -->
      <label class="sys3d-card-row"
             :title="canSaveClass
               ? '把当前这颗的观感存成项目类别：写进 .sitian，出现在上面的类型下拉里，换台机器打开同一个项目也在'
               : '要存类别，先打开（或新建）一个项目文件 —— 类别是项目数据，不写在未保存的临时画布里'">
        <Button variant="ghost" size="xs" class="sys3d-preset-save sys3d-class-save" data-testid="sys3d-class-save"
                :disabled="!canSaveClass" @click="onSaveClass">存为类别（随项目）</Button>
      </label>
      <label v-if="customClasses.length" class="sys3d-card-row"
             title="删除一个本项目自定义类别；还有天体在用它时会被拒绝（那些天体是用户一颗颗调过的，不替人重置）">
        <span>类别库</span>
        <select data-testid="sys3d-class-manage" :value="manageClassId"
                @change="manageClassId = $event.target.value">
          <option value="">选一个…</option>
          <option v-for="c in customClasses" :key="c.id" :value="c.id">{{ c.label }}</option>
        </select>
        <Button variant="ghost" size="xs" class="sys3d-preset-save" data-testid="sys3d-class-delete"
                :disabled="!manageClassId" @click="onDeleteClass">删除</Button>
      </label>
      <!-- 2027-01-02 非恒星天体：小行星 / 彗星 / 星云 / 星团没有行星地图（canDrillPicked=false → 不出这个按钮） -->
      <Button v-if="canDrillPicked" variant="ghost" size="xs" class="sys3d-card-go" data-testid="sys3d-drill" @click="onDrill">
        进入行星地图 <Icon name="chevron-right" :size="12" />
      </Button>
      <div class="sys3d-card-btns">
        <Button v-if="picked.kind === 'planet'" variant="outline" size="xs" class="sys3d-card-act" data-testid="sys3d-card-moon" @click="onRequestMoon">
          设为卫星
        </Button>
        <Button variant="outline" size="xs" class="sys3d-card-act sys3d-card-del" data-testid="sys3d-card-del" @click="onRequestDelete">
          删除
        </Button>
      </div>
    </div>

    <!-- 底栏（C 古观星台）：左计数 / 中名牌 / 右操作提示 -->
    <div class="sys3d-bottombar">
      <span class="sys3d-counts" data-testid="sys3d-counts">{{ countsText }}</span>
      <!-- 2026-12-25 ④：星系名移到底部横幅（群星 `星系视图1` ④：系统名在底部）；
           星区名（司天=所属星域名）在名下一行：斜体 + 字距大 + 低饱和（群星 `星系视图2~4`）。 -->
      <div class="sys3d-nameplate" data-testid="sys3d-nameplate">
        <div class="sys3d-nameplate-name">{{ spec.star.name }} 恒星系</div>
        <div v-if="spec.sectorName" class="sys3d-nameplate-sector">{{ spec.sectorName }}</div>
      </div>
      <span class="sys3d-hint">{{ hintText }}</span>
    </div>

    <div v-show="showFps" ref="fpsEl" class="sys3d-fps" data-testid="sys3d-fps">-- fps</div>

    <Button v-if="!mainView" variant="ghost" size="xs" class="sys3d-close" data-testid="system-3d-close" @click="requestClose">
      <Icon name="x" :size="14" /> 返回 2D
    </Button>

    <div v-if="status" class="sys3d-status" data-testid="system-3d-status">{{ status }}</div>
    <div v-if="qualityBadge" class="sys3d-quality" data-testid="system-3d-quality">{{ qualityBadge }}</div>
    <div v-if="error" class="sys3d-error" data-testid="system-3d-error">
      <div class="sys3d-error-title">3D 观景不可用</div>
      <div class="sys3d-error-body">{{ error }}</div>
      <Button v-if="!mainView" variant="outline" size="xs" @click="requestClose">返回 2D</Button>
    </div>
  </div>
</template>

<script setup>
/**
 * 星系 3D 观景（2026-10-27 计划 §1，独立一轮交付）
 *
 * 低配口径（SP-1025 已踩过，照抄）：无阴影 / 低模 / MeshLambert / 关闭即遍历 dispose /
 * OrbitControls 阻尼 / rAF + 可见性暂停。
 * ⚠️ 2026-11-25 起 AA 是**开**的、像素比上限 2、球面 40×28 —— 单星系是近景主视图，
 *    旧的"低配观感"取舍用在这里就是"锯齿 + 模糊"（见 init() 里的长注释）。
 *
 * 四条必须守住的纪律：
 * 1) **three 不进首屏**：`await import('three')` 放在 onMounted 里 → Vite 单独出 chunk。
 * 2) **不留常驻动画**：页面不可见 / 卸载都 cancelAnimationFrame；场景只在挂载期存在。
 * 3) **资源归零**：geometry/material/texture 全进 `disposable`，关闭时逐个 dispose，
 *    再 `renderer.dispose()` + `forceContextLoss()`；`getStats().memoryAtDispose` 供验收读。
 * 4) **prop 名不叫 scene**：组件内已有 `scene`（three 场景）局部变量，同名 prop 会被 setup 绑定
 *    遮蔽，模板里 `scene.star.name` 直接炸。这里叫 `spec`。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import {
  PLANET_CLASSES, SeededRng, atmosphereForClass, customClassFromPalette, getCloudTexture, getPlanetTexture,
  hashString, hexAlpha, paletteForClass, planetClassLabel,
} from '../utils/planetArt.js';
import {
  SYS3D_QUALITY, SYS3D_GEOM, SYS3D_THEME, starLookFor, nextQualityLevel,
  BODY_FORMS, bodyFormLabel, isBodyFormId,
} from '../utils/system3dScene.js';
import { ORBIT_PERSPECTIVE, STAR_TYPES } from '../composables/systemOrbit';
import { loadPresets, savePreset } from '../utils/planetPalettes.js';
// 自定义类别是**项目数据**（写进 .sitian）—— 卡片的“存为类别 / 删除”直接走 store 的写口，
// 不经父组件转手：那两条写要立刻拿到“成功/被拒”的回执（还有天体的类别不许删），
// 走 emit 只能发出去、拿不回原因，最后会变成“点了没反应”。
import { useGeodataStore } from '../store/geodata';

const props = defineProps({
  // buildSystem3dScene() 的产物；父组件每次打开时现算
  spec: { type: Object, required: true },
  // 2026-12-26（问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）：
  // 单系 3D 升为主视图后没有“2D 可返回”→ 隐藏“返回 2D”按钮、HUD 文案去掉 Esc 返回 2D、Esc 不再关掉
  mainView: { type: Boolean, default: false },
  // 2026-12-31 双态壳（C 古观星台）：
  //   · editing=false 观景态：单击行星出轻卡（看）；右键 / 拖轨道不动作
  //   · editing=true  编辑态：单击行星出编辑卡；拖轨道 / 右键 / 工具条可用；进入时自动暂停公转
  editing: { type: Boolean, default: false },
  // FPS 徽标默认隐藏（顶栏 FPS 按钮切换）
  showFps: { type: Boolean, default: false },
  // 系内部队卡片 / 太空标记（父组件按 systemId 过滤后传入；坐标为相对恒星的系内偏移）
  fleetCards: { type: Array, default: () => [] },
  spaceMarkers: { type: Array, default: () => [] },
});
const emit = defineEmits([
  'close', 'select-node', 'set-class', 'set-colors', 'set-star-type', 'set-form', 'contextmenu-body', 'contextmenu-space', 'orbit-drag',
  'request-moon', 'request-delete', 'pause-change',
]);

const host = ref(null);
const fpsEl = ref(null);
const viewCardEl = ref(null);
const bodyCardEl = ref(null);
const status = ref('正在加载 3D 引擎…');
const error = ref('');
const paused = ref(false);

const countsText = computed(() => {
  const c = props.spec?.counts || {};
  const parts = [`${c.planets ?? 0} 行星`, `${c.moons ?? 0} 卫星`];
  if (c.dwarf) parts.push(`${c.dwarf} 矮行星`);
  if (c.asteroid) parts.push(`${c.asteroid} 小行星`);
  if (c.comet) parts.push(`${c.comet} 彗星`);
  if (c.nebula) parts.push(`${c.nebula} 星云`);
  if (c.cluster) parts.push(`${c.cluster} 星团`);
  if (c.stations) parts.push(`${c.stations} 空间站`);
  return parts.join(' · ');
});
const isEmpty = computed(() => !(props.spec?.bodies || []).length);
const hintText = computed(() => (props.editing
  ? '拖行星改轨道圈 · 右键更多操作 · 单击行星开行星球卡'
  : '拖拽旋转 · 滚轮缩放 · 单击行星看卡片 · 双击进入行星地图 · P 暂停公转'));

// 双击 / 拖动 / 右键 / 键盘改用 props.editing 与 paused 的联动
watch(paused, (v) => { emit('pause-change', v); });
watch(() => props.editing, (v) => {
  // 进入编辑态自动暂停公转（原型 C 口径）；退出编辑恢复公转（原型 setEditing(false) → setPaused(false)）
  picked.value = null;
  paused.value = !!v;
  status.value = v ? '已进入编辑态（公转已暂停，按 P 恢复）' : '';
});
watch(() => [props.fleetCards, props.spaceMarkers], () => {
  // 太空实体变了（增删 / 缩放可能没有结构签名变化）→ 只重建场景（保住镜头）
  if (renderer && camera && controls) rebuild();
}, { deep: true });

// ===== E1/E2（2026-10-29）：3D 里点中行星 → 改类型 / 下钻 =====
const geodata = useGeodataStore();
const stockClasses = PLANET_CLASSES;
const picked = ref(null);       // { id, name, classId, kind }（选中那颗）
/** 卡片锚点：选中天体的网格（卡片跟在天体旁边；每帧按投影摆位） */
watch(picked, (p) => {
  if (!p) { pickedAnchor = null; return; }
  const hit = pickables.find((x) => x.body && x.body.id === p.id)
    || spacePickables.find((x) => x.body && x.body.id === p.id);
  pickedAnchor = hit ? hit.mesh : null;
});
/** 可点对象：mesh 用于射线检测，mat 用于换贴图（改类型当场生效，不必重开 3D） */
const pickables = [];
let raycaster = null;
let downAt = null;              // pointerdown 位置：用来区分“点选”与“拖拽旋转”

const classLabel = (id) => planetClassLabel(id);
/** 2027-01-02 非恒星天体类型：形态下拉选项（与 system3dScene.BODY_FORMS 同一张表） */
const bodyForms = BODY_FORMS;
/** 可拖轨道的绕恒星天体形态（恒星 / 空间站不拖） */
const ORBIT_DRAG_KINDS = new Set(['planet', 'dwarf', 'asteroid', 'comet', 'nebula', 'cluster']);

/**
 * 项目级自定义类别（2026-11-25 第六轮）：
 * · 类型下拉里与内置类别分组显示；
 * · “存为类别”把当前这颗的观感写进项目文件（.sitian）；
 * · 只读态（没打开项目）不给存 —— 类别是项目数据，不是本机设置。
 */
const customClasses = computed(() => geodata.planetClasses || []);
const manageClassId = ref('');
const canSaveClass = computed(() => geodata.canvasSource === 'project' && !!picked.value);

function onPointerDown(e) {
  downAt = { x: e.clientX, y: e.clientY, t: Date.now() };
  // 2026-12-29（G2 · 拖轨道）：按在行星上 → 先挂起“可能要拖轨道”；
  // 真拖超过 6px 才进入拖轨道（点选 / 旋转视角的老手感一字不动）。
  // 2026-12-31 双态壳：只有编辑态才允许拖轨道（观景态拖动 = 只转视角）。
  // 2027-01-02：绕恒星的天体形态（含矮行星/小行星/彗星/星云/星团）都允许拖轨道。
  orbitDrag = null;
  if (e.button === 0 && props.editing) {
    const hit = pickAtEvent(e);
    if (hit && !hit.sprite && ORBIT_DRAG_KINDS.has(hit.body.kind)) {
      orbitDrag = {
        id: hit.body.id, startX: e.clientX, startY: e.clientY,
        active: false, startOrbit: hit.body.orbit, orbit: hit.body.orbit,
      };
      if (controls) controls.enabled = false;
      window.addEventListener('pointermove', onOrbitDragMove);
      window.addEventListener('pointerup', onOrbitDragEnd, { once: true });
    }
  }
}

function onPointerUp(e) {
  // 拖轨道走 onOrbitDragEnd 那条路（window pointerup）；这里只把点选状态清掉。
  // 编辑态按在行星上但没拖动（<6px）= 点选：取消拖拽挂起，继续走下面的卡片逻辑。
  if (orbitDrag) {
    if (orbitDrag.active) { downAt = null; return; }
    orbitDrag = null;
    window.removeEventListener('pointermove', onOrbitDragMove);
    window.removeEventListener('pointerup', onOrbitDragEnd);
    if (controls) controls.enabled = true;
  }
  if (!downAt || !raycaster || !camera || !host.value) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const held = Date.now() - downAt.t;
  downAt = null;
  // 拖拽（旋转视角）与长按都不算点选 —— 否则每次转视角都会弹出卡片
  if (moved > 6 || held > 700) return;
  const hit = pickAtEvent(e);
  if (!hit) { picked.value = null; return; }
  picked.value = { ...hit.body, sprite: !!hit.sprite };
  if (hit.sprite) picked.value.kind = hit.body.kind || 'marker';
}

// ===== 第 3 步交互收口（2027-01-02）：悬停高亮 =====
// 标签是 pointer-events:none，悬停判定走同一条射线检测；只记 id，高亮态在 layoutLabels 里翻类。
let hoveredId = null;
function onPointerMove(e) {
  if (!raycaster || !camera || !host.value) return;
  if (orbitDrag && orbitDrag.active) return;
  const hit = pickAtEvent(e);
  const id = hit && hit.body ? hit.body.id : null;
  if (id !== hoveredId) {
    hoveredId = id;
    host.value.style.cursor = id ? 'pointer' : '';
  }
}
function onPointerLeave() {
  hoveredId = null;
  if (host.value) host.value.style.cursor = '';
}

/** 屏幕坐标 → 命中的可点天体/太空实体（点选 / 右键 / 拖轨道三处共用一份射线检测） */
function pickAtEvent(e) {
  if (!raycaster || !camera || !host.value) return null;
  const rect = host.value.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  raycaster.setFromCamera({
    x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
    y: -((e.clientY - rect.top) / rect.height) * 2 + 1,
  }, camera);
  const objs = pickables.map((p) => p.mesh).concat(spacePickables.map((p) => p.mesh));
  const hits = raycaster.intersectObjects(objs, false);
  if (!hits.length) return null;
  const first = hits[0].object;
  return pickables.find((p) => p.mesh === first)
    || spacePickables.find((p) => p.mesh === first)
    || null;
}

/** 观景态双击行星/空间站 → 直接进入行星地图（编辑态双击不动作；小行星/彗星/星云/星团没有行星地图） */
function onDblClick(e) {
  if (props.editing || !picked.value || picked.value.sprite) return;
  if (!canDrillPicked.value) return;
  void e;
  onDrill();
}

// ===== 观景轻卡 / 编辑卡（C 古观星台 2026-12-31）=====
const canDrillPicked = computed(() => {
  const p = picked.value;
  // 恒星只出信息卡（没有行星地图可进）；行星 / 矮行星 / 空间站才给“进入行星地图”。
  // 2027-01-02 非恒星天体：小行星 / 彗星 / 星云 / 星团没有行星地图（不给进入）
  return !!p && !p.sprite && p.kind !== 'fleet' && p.kind !== 'marker' && p.kind !== 'star'
    && p.kind !== 'asteroid' && p.kind !== 'comet' && p.kind !== 'nebula' && p.kind !== 'cluster';
});
/** 恒星类型人话（STAR_TYPES 与节点属性面板的光谱类型下拉同一张表） */
const starTypeOptions = STAR_TYPES;
function starTypeLabel(key) {
  const t = STAR_TYPES.find((x) => x.key === key);
  return t ? t.label : '';
}
/** 编辑态恒星卡可改类型：只有 real 恒星节点（不是 fallback 的 __star__）才可写回 */
const starEditable = computed(() => {
  const p = picked.value;
  return !!p && p.kind === 'star' && !!p.id && p.id !== '__star__';
});
function onStarTypeChange(e) {
  const p = picked.value;
  const starType = String((e && e.target && e.target.value) || '');
  if (!p || p.kind !== 'star' || !p.id || p.id === '__star__' || !starType) return;
  picked.value = { ...p, starType };
  emit('set-star-type', { id: p.id, starType });
}
const pickedKindLabel = computed(() => {
  const p = picked.value;
  if (!p) return '';
  if (p.kind === 'star') {
    const lab = starTypeLabel(p.starType);
    if (!lab) return '恒星 · 未定光谱型';
    // 黑洞 / 中子星本身已经是“特殊天体”文案，不再加“恒星 ·”前缀
    return (p.starType === 'BH' || p.starType === 'NS') ? lab : `恒星 · ${lab}`;
  }
  if (p.kind === 'station') return '空间站';
  // 2027-01-02 非恒星天体形态：矮行星带类别副标；小行星 / 彗星 / 星云 / 星团只报名
  if (p.kind === 'dwarf') return `矮行星 · ${planetClassLabel(p.classId)}`;
  if (p.kind === 'asteroid' || p.kind === 'comet' || p.kind === 'nebula' || p.kind === 'cluster') {
    return bodyFormLabel(p.kind);
  }
  if (p.kind === 'fleet') return p.fleetKind ? `部队 · ${p.fleetKind}` : '部队';
  if (p.kind === 'marker') return p.markerType || '太空标记';
  return planetClassLabel(p.classId);
});
/** 2027-01-02 非恒星天体：编辑卡里改形态 → 写 node.bodyForm（父组件走 store.updateNode + 重建） */
function onFormChange(e) {
  const p = picked.value;
  const form = String((e && e.target && e.target.value) || '');
  if (!p || !p.id || !isBodyFormId(form) || form === p.kind) return;
  picked.value = { ...p, kind: form, form };
  emit('set-form', { id: p.id, form });
}
const pickedDot = computed(() => {
  const p = picked.value;
  if (!p) return '#888888';
  if (p.kind === 'star') return (props.spec && props.spec.star && props.spec.star.tint) || '#ffd2a1';
  if (p.kind === 'fleet') return '#8fb6ff';
  if (p.kind === 'marker') return p.markerColor || '#d8a45f';
  const eff = paletteForClass(p.classId || 'continental', p.palette);
  return eff.base;
});

function onRequestMoon() {
  const p = picked.value;
  if (!p) return;
  emit('request-moon', { id: p.id, name: p.name });
}
function onRequestDelete() {
  const p = picked.value;
  if (!p) return;
  emit('request-delete', { id: p.id, name: p.name });
}

// ===== G2（2026-12-29）：拖轨道 =====
// 拖拽行星 → 射线打到轨道平面（y=0）→ 半径吸附到标准轨道圈（orbitBase + k·orbitStep）。
// 只做“视觉预览 + 发意图”：数据由父组件写（store 一条 undo），父组件写完调 rebuild()。
let orbitDrag = null;
/** 天体 id → { holder, orbitLine }（重建 / 预览时定位那颗天体的位置节点与轨道线） */
const bodyHandles = new Map();
const orbitPlaneNormal = { x: 0, y: 1, z: 0 };

function snapOrbit3dRadius(r) {
  const base = SYS3D_GEOM.orbitBase;
  const step = SYS3D_GEOM.orbitStep;
  const k = Math.max(0, Math.round((r - base) / step));
  return base + k * step;
}

/** 屏幕坐标 → 轨道平面上离恒星的距离（打不中平面返回 null） */
function orbitRadiusAtEvent(e) {
  if (!raycaster || !camera || !host.value || !THREE) return null;
  const rect = host.value.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  raycaster.setFromCamera({
    x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
    y: -((e.clientY - rect.top) / rect.height) * 2 + 1,
  }, camera);
  const plane = new THREE.Plane(new THREE.Vector3(orbitPlaneNormal.x, orbitPlaneNormal.y, orbitPlaneNormal.z), 0);
  const target = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(plane, target)) return null;
  return Math.hypot(target.x, target.z);
}

/** 拖拽预览：把 holder 挪到新半径、轨道线重画到新半径（只改视觉，不写数据） */
function applyOrbitPreview(id, radius) {
  const h = bodyHandles.get(id);
  if (!h) return;
  h.holder.position.x = radius;
  const line = h.orbitLine;
  if (line && line.geometry && line.geometry.attributes.position) {
    const attr = line.geometry.attributes.position;
    const segs = attr.count - 1;
    for (let k = 0; k <= segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      attr.setXYZ(k, Math.cos(a) * radius, 0, Math.sin(a) * radius);
    }
    attr.needsUpdate = true;
    try { line.computeLineDistances(); } catch { /* 几何被 dispose 的边界情况忽略 */ }
  }
}

function onOrbitDragMove(e) {
  if (!orbitDrag) return;
  const dx = e.clientX - orbitDrag.startX;
  const dy = e.clientY - orbitDrag.startY;
  if (!orbitDrag.active) {
    if (Math.hypot(dx, dy) < 6) return;   // 不到 6px 还是“点选”，不算拖
    orbitDrag.active = true;
  }
  const r = orbitRadiusAtEvent(e);
  if (r == null) return;
  const snapped = snapOrbit3dRadius(r);
  orbitDrag.orbit = snapped;
  applyOrbitPreview(orbitDrag.id, snapped);
}

function onOrbitDragEnd(e) {
  window.removeEventListener('pointermove', onOrbitDragMove);
  if (!orbitDrag) return;
  const d = orbitDrag;
  orbitDrag = null;
  if (controls) controls.enabled = true;
  if (!d.active) return;                       // 没真拖：仍按老路（点选）
  if (Math.abs(d.orbit - d.startOrbit) > 0.01) {
    emit('orbit-drag', { id: d.id, orbit: d.orbit });
  } else {
    applyOrbitPreview(d.id, d.startOrbit);     // 没换圈：视觉还原
  }
  void e;
}

// ===== G2（2026-12-29）：右键菜单（3D 主视图）=====
// 命中天体 → contextmenu-body；空白 → 轨道平面求交 → contextmenu-space（x = 3D x，y = 3D z × 透视系数）。
function onContextMenu(e) {
  if (!host.value) return;
  // 2026-12-31 双态壳：观景态右键不弹编辑菜单（先进编辑态）
  if (!props.editing) {
    status.value = '右键编辑操作在编辑态可用（点右上角“编辑”）';
    return;
  }
  const rect = host.value.getBoundingClientRect();
  const localX = e.clientX - rect.left;
  const localY = e.clientY - rect.top;
  const hit = pickAtEvent(e);
  if (hit) {
    // 恒星不在 3D 里做删除 / 设为卫星（右键菜单是行星/空间站的编辑动作；恒星类型去左侧节点面板改）
    if (hit.body.kind === 'star') {
      status.value = '恒星：点它看类型；改光谱类型 / 黑洞 / 中子星在左侧节点面板';
      return;
    }
    emit('contextmenu-body', {
      id: hit.body.id, name: hit.body.name || '', kind: hit.body.kind || 'planet',
      x: localX, y: localY, clientX: e.clientX, clientY: e.clientY,
    });
    return;
  }
  let wx = 0, wy = 0;
  let ok = false;
  if (raycaster && camera && THREE) {
    raycaster.setFromCamera({
      x: (localX / Math.max(1, rect.width)) * 2 - 1,
      y: -(localY / Math.max(1, rect.height)) * 2 + 1,
    }, camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const target = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(plane, target)) {
      wx = target.x;
      wy = target.z * ORBIT_PERSPECTIVE;   // 与 2D 椭圆轨道同口径（y 压 ×0.42）
      ok = true;
    }
  }
  emit('contextmenu-space', { x: wx, y: wy, ok, clientX: e.clientX, clientY: e.clientY });
}

/** 卡上三个拾色器当前显示的值（类别默认 + 这一颗的覆盖） */
const pickedColors = computed(() => {
  const p = picked.value;
  const d = p ? paletteForClass(p.classId, p.palette) : null;
  if (!d) return { base: "#888888", land: "#888888", atmosphere: "#888888" };
  return {
    base: d.base,
    land: (Array.isArray(d.land) && d.land[0]) || d.base,
    atmosphere: d.atmosphere || d.base,
  };
});

/** 把一份色板**当场画到这颗天体上**（贴图重建 + 大气色/浓淡）。改色和改类型都走它。 */
function applyPalette(hit, palette) {
  if (!hit || !THREE) return;
  // 2027-01-02 非恒星天体：星云 / 星团没有球面贴图 —— 色板直接改云气 / 光晕材质颜色
  if (hit.sky && hit.sky.kind === 'nebula') {
    const eff = paletteForClass(hit.body.classId, palette);
    const accent = eff.atmosphere || eff.base;
    const core = (Array.isArray(eff.land) && eff.land[0]) || eff.cap || accent;
    hit.sky.mats.main.color.set(eff.base);
    hit.sky.mats.accent.color.set(accent);
    hit.sky.mats.core.color.set(core);
    return;
  }
  if (hit.sky && hit.sky.kind === 'cluster') {
    const eff = paletteForClass(hit.body.classId, palette);
    hit.sky.mats.halo.color.set(eff.base);
    return;
  }
  const tex = new THREE.CanvasTexture(getPlanetTexture(hit.body.classId, palette));
  tex.encoding = THREE.sRGBEncoding;
  track(tex);
  setPlanetSurface(hit, tex, null);
  hit.mat.needsUpdate = true;
  const atmo = atmosphereForClass(hit.body.classId, palette);
  // 没有大气壳层的天体（小行星 / 彗核 / 空间站）不改边缘散射色 —— 否则无气天体又会出现蓝边
  if (hit.body.atmo && hit.mat.uniforms && hit.mat.uniforms.uAtmoColor) {
    hit.mat.uniforms.uAtmoColor.value.set(atmo.color);
  }
  if (hit.atmoMat) {
    hit.atmoMat.uniforms.uColor.value.set(atmo.color);
    hit.atmoMat.userData.baseStrength = atmo.strength * ATMO_GAIN;
    hit.atmoMat.uniforms.uStrength.value = atmo.strength * ATMO_GAIN * atmoScale;
  }
}

/**
 * 拾色器改动：只改**这一颗**（写 planetColors 覆盖，不动类别默认值）。
 * 三个口：base = 地表主色（海/底色）、land = 陆块色（数组只填第一档）、atmosphere = 大气色。
 */
function onColor(slot, e) {
  const p = picked.value;
  const v = String((e && e.target && e.target.value) || "");
  if (!p || !/^#[0-9a-fA-F]{6}$/.test(v)) return;
  const colors = { ...(p.palette || {}) };
  if (slot === "land") colors.land = [v];
  else colors[slot] = v;
  const hit = pickables.find((x) => x.body.id === p.id);
  if (hit) {
    hit.body.palette = colors;
    applyPalette(hit, colors);
  }
  picked.value = { ...p, palette: colors };
  emit("set-colors", { id: p.id, colors });
}

/** 本机配色库（B 前半段）：跨项目可选的 DIY 配色；改动只作用在**当前这一颗** */
const presets = ref(loadPresets());
const presetName = ref("");

/** 选中一套配色 → 套到当前这颗上（走与拾色器同一条 applyPalette + set-colors） */
function onApplyPreset(e) {
  const id = String((e && e.target && e.target.value) || "");
  const p = picked.value;
  if (!id || !p) return;
  const hit = pickables.find((x) => x.body.id === p.id);
  const preset = presets.value.find((x) => x.id === id);
  if (!hit || !preset) return;
  const colors = { ...(p.palette || {}), ...preset.colors };
  hit.body.palette = colors;
  applyPalette(hit, colors);
  picked.value = { ...p, palette: colors };
  emit("set-colors", { id: p.id, colors });
}

/** 把当前这颗的**完整配色**存进本机库（存的是覆盖补丁，不是整套类别定义） */
function onSavePreset() {
  const p = picked.value;
  if (!p) return null;
  const eff = paletteForClass(p.classId, p.palette);
  const r = savePreset({
    name: presetName.value || p.name,
    classId: p.classId,
    colors: { base: eff.base, cap: eff.cap, atmosphere: eff.atmosphere, land: eff.land },
  });
  presets.value = r.list;
  presetName.value = "";
  status.value = r.ok ? "已存为配色（本机，跨项目可用）" : "配色没存进去（浏览器存储被禁用？）";
  return r;
}

/**
 * “存为类别”（2026-11-25 第六轮）：把**当前这颗的完整观感**写成项目级类别。
 *
 * 与“存为配色”的区别是存在哪儿：配色进本机库（跨项目），类别进项目文件（随项目共享）。
 * 存的是完整类别定义而不是“颜色补丁”—— 内置类别将来改观感时，用户的世界不跟着变。
 */
function onSaveClass() {
  const p = picked.value;
  if (!p) return null;
  const eff = paletteForClass(p.classId, p.palette);
  const def = customClassFromPalette({
    name: presetName.value || p.name,
    classId: p.classId,
    palette: { base: eff.base, cap: eff.cap, atmosphere: eff.atmosphere, land: eff.land },
  });
  if (!def) {
    status.value = "这个类别存不了（配色不完整）";
    return null;
  }
  const r = geodata.addPlanetClass(def);
  if (!r.ok) {
    status.value = r.reason || "类别没存进去";
    return r;
  }
  presetName.value = "";
  manageClassId.value = "";
  status.value = `已存为类别“${r.def.label}”（写进项目文件；在类型下拉里选它）`;
  return r;
}

/** “删除”类别：store 会拒绝“还有天体在用”的删除，回执原样显示 —— 不替用户重置那些天体 */
function onDeleteClass() {
  const id = manageClassId.value;
  if (!id) return null;
  const r = geodata.removePlanetClass(id);
  if (!r.ok) {
    status.value = r.reason || "类别没删掉";
    return r;
  }
  manageClassId.value = "";
  status.value = "已删除该类别（撤销可恢复）";
  return r;
}

/** 改类型：**当场换贴图/大气** + 落数据（planetClass 走父组件的 store 写口） */
function onClassChange(e) {
  const id = picked.value && picked.value.id;
  const classId = String(e.target.value || '');
  if (!id || !classId) return;
  const hit = pickables.find((p) => p.body.id === id);
  if (hit && THREE) {
    if (hit.sky) {
      // 2027-01-02 非恒星天体：星云 / 星团没有球面贴图 —— 换类别只换调色板
      hit.body.classId = classId;
      applyPalette(hit, hit.body.palette);
    } else {
      // 🔴 必须把这一颗的逐颗色板一起传下去：不传的话“改类型”会把这颗行星自己调过的颜色
      //    在 3D 里丢掉（2D 圆盘仍按 planetColors 画 → 两个视图不一致）。A 方案的同一个取色口。
      const tex = new THREE.CanvasTexture(getPlanetTexture(classId, hit.body.palette));
      tex.encoding = THREE.sRGBEncoding;
      track(tex);
      // 类别换了 → 云层可能也换了（气巨没有云壳）：一并重建云贴图，着色器的云影/海面高光同步换
      const cc = getCloudTexture(classId);
      let cTex = null;
      if (cc) {
        cTex = new THREE.CanvasTexture(cc);
        cTex.encoding = THREE.sRGBEncoding;
        track(cTex);
      }
      setPlanetSurface(hit, tex, classId, cTex);
      hit.mat.needsUpdate = true;
      // 大气色/浓淡也跟着类别走：荒芜 → 盖亚，边缘光不能还是原来那圈土黄
      const atmo = atmosphereForClass(classId, hit.body.palette);
      // 无大气天体（小行星 / 彗核 / 空间站）不跟着类别上边缘色
      if (hit.body.atmo && hit.mat.uniforms && hit.mat.uniforms.uAtmoColor) hit.mat.uniforms.uAtmoColor.value.set(atmo.color);
      if (hit.atmoMat) {
        hit.atmoMat.uniforms.uColor.value.set(atmo.color);
        hit.atmoMat.userData.baseStrength = atmo.strength * ATMO_GAIN;
        hit.atmoMat.uniforms.uStrength.value = atmo.strength * ATMO_GAIN * atmoScale;
      }
    }
    picked.value = { ...picked.value, classId };
  }
  emit('set-class', { id, classId });
}

/** 下钻：只报 id，父组件自己按 id 找到**真节点**（3D spec 里没有整份节点对象） */
function onDrill() {
  const p = picked.value;
  if (!p) return;
  picked.value = null;
  emit('select-node', { id: p.id });
}

// ===== three 运行期状态（刻意不进响应式：每帧改它会触发 Vue 重渲染） =====
let THREE = null;
let OrbitControlsCtor = null;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let rafId = 0;
let destroyed = false;
let clockLast = 0;
/** G2：rebuild() 期间暂存的镜头（重建后摆回去） */
let pendingRestore = null;
const disposable = [];
const labels = [];            // DOM 标签（C 古观星台：DOM 投影 + 分层避让）
const orbits = [];
/** 部队卡片 / 太空标记 sprite（3D 里也要看得见，不只在面板列表里） */
const spacePickables = [];
/** 观景卡 / 编辑卡的锚点网格（卡片跟在天体旁边；每帧按投影更新位置） */
let pickedAnchor = null;
/** 初始取景距离（setCam('fit'|'far'|'side') 复用同一口径） */
let fitDist = 60;
/** E3：伴星 pivot（公转角度每帧推进） */
const starPivots = [];
/**
 * 大气壳层的材质清单（2026-11-25）。
 * 一是给排障口 `setAtmosphereScale` 用（验收要做"关掉必红"的反向探针），
 * 二是给 `stats.atmospheres` 计数 —— 判据“每颗行星都得有大气”要读得到数。
 */
const atmoMats = [];
/** 其中属于卫星的那些（判据要分开数：行星数 / 卫星数各有一条） */
const moonAtmoMats = [];
/** 日冕材质（每帧慢转：静止的放射光针看着像贴纸） */
const coronaMats = [];
/** 云层网格（每帧比地表多转一点：云不该跟地形一起死转） */
const cloudMeshes = [];
/** 大气强度总系数（排障口可改；0 = 全关） */
let atmoScale = 1;
/** 建了几个环（验收读数：气巨/冰巨必须各有一个） */
let ringCount = 0;
/** 环的暗带（判据 A5：有环就必须有投影暗带） */
let ringShadowCount = 0;
/** 2027-01-02 非恒星天体：建了几条彗尾（验收读数：彗星形态必须 >= 1） */
let cometTailCount = 0;
/** 大气壳层半径 = 行星半径 × 这个倍数（1.22 → 光晕向外延伸约 22% 半径；量过 1.18 只剩 ~1.10R） */
const ATMO_SHELL = 1.22;
/**
 * 大气整体增益（**观感系数**，不是又一张分类表）。
 * 1.0 时贴近轮廓那一圈的 alpha 能到 0.85 —— 在 140px 的行星上就是一圈发白的浓雾；
 * 0.72 是看着"裹了一层气"而不是"套了个发光垫圈"的那个值（2026-11-25 截图上量的）。
 */
const ATMO_GAIN = SYS3D_THEME.atmoGain;
const projectVec = { v: null };
let lastFpsStamp = 0;
let framesSinceStamp = 0;

// ===== E5（2026-10-29）：按实测帧耗自动降档（只降不升，判据是纯函数） =====
let qualityLevel = 'high';
let qualityAvgMs = 0;
let qualityAccumMs = 0;
let qualityAccumN = 0;
let beltMesh = null;
/** 恒星本体（第 2 步：颗粒表面随球体慢转，静止截图之外动起来也像在翻涌） */
let starMesh = null;
/** 2027-01-02 恒星类型补全：脉冲星光束材质（每帧转）与黑洞吸积盘等自转件 */
const beamMats = [];
const spinExtras = [];
const qualityBadge = ref('');

function applyQuality() {
  const q = SYS3D_QUALITY[qualityLevel] || SYS3D_QUALITY.high;
  try {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatioCap));
  } catch (e) { /* 上下文丢失时忽略 */ }
  resize();
  if (beltMesh) beltMesh.visible = q.belt;
  stats.quality = {
    level: qualityLevel,
    pixelRatio: (() => { try { return renderer.getPixelRatio(); } catch (e) { return null; } })(),
    avgFrameMs: Math.round(qualityAvgMs * 10) / 10,
  };
  qualityBadge.value = qualityLevel === 'high'
    ? ''
    : `已自动降档（${q.label}）：帧耗 ${Math.round(qualityAvgMs)}ms，像素比 ${stats.quality.pixelRatio}`;
}

/** 关闭后的验收数据（也用于排查 WebGL 泄漏） */
const stats = {
  geometries: 0,
  textures: 0,
  memoryAtDispose: null,
  disposed: 0,
  frames: 0,
  labels: 0,
  error: '',
  // 2026-11-25：大气壳层计数（判据：必须 == planets）与总系数（反向探针用）
  atmospheres: 0,
  planets: 0,
  atmoScale: 1,
  // 第二轮：卫星大气 / 云层（卫星的大气薄一档，单独计数）
  moonAtmospheres: 0,
  moons: 0,
  clouds: 0,
  coronaScale: 1,
  // 2027-01-02 非恒星天体：彗尾数 + 各形态计数（真机演练读数）
  cometTails: 0,
  forms: null,
};

function track(d) {
  if (d && typeof d.dispose === 'function') {
    disposable.push(d);
    stats.disposed += 1;
  }
  return d;
}

function requestClose() {
  emit('close');
}

function onKey(e) {
  if (e.code === 'Escape') { if (props.mainView) return; e.preventDefault(); requestClose(); return; }
  if (e.code === 'KeyP') {
    paused.value = !paused.value;
    status.value = paused.value ? '已暂停公转（P 继续）' : '';
  }
}

function onVisibility() {
  if (document.hidden) stopLoop();
  else if (renderer) startLoop();
}

function onContextLost(e) {
  e.preventDefault();
  error.value = '显卡驱动丢失了 WebGL 上下文（GPU 崩溃或驱动重置）。关掉 3D、回 2D 即可，不影响项目数据。';
  stats.error = error.value;
  stopLoop();
}

function resize() {
  const el = host.value;
  if (!el || !renderer || !camera) return;
  const w = Math.max(1, el.clientWidth);
  const h = Math.max(1, el.clientHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

function makeGlowTexture(tint) {
  // 🔴 2026-11-25：128 → 512（用户：“只让人觉得模糊”）
  //
  // 128×128 的径向渐变贴到屏幕上 300px+ 的光晕上是**放大 2.4 倍**，
  // 双线性放大会把渐变的 stop 边缘抹成一片均匀的雾 —— 这就是"模糊"的直接来源，
  // 而且它盖在恒星边缘上，把恒星的轮廓也一起糊掉了。
  // 512 之后同样尺寸是缩小采样（1×），渐变干净。
  // 代价：一张 512×512 的 RGBA canvas ≈ 1 MB，只生成一次（按 tint 缓存），可接受。
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const half = S / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, hexAlpha(tint, 0.95));
  grad.addColorStop(0.25, hexAlpha(tint, 0.42));
  grad.addColorStop(0.6, hexAlpha(tint, 0.12));
  grad.addColorStop(1, hexAlpha(tint, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  // 缩小采样时用 mipmap 更干净（原值默认 AlsoGenerateMipmaps，这里显式写清意图）
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/**
 * 恒星本体材质（2026-11-25）：**自发光球 + 临边昏暗**，用着色器做在球面上。
 *
 * 之前是 `MeshBasicMaterial` 平涂 + 一张"暗边 sprite"贴在前面（makeLimbTexture）。
 * 那张 sprite 有两个毛病：① 它是个**平面**，恒星在屏幕边缘时暗边圈和球对不上；
 * ② 平涂球完全没有"中间过曝、边缘偏色"的太阳质感 —— 截图里就是一块橙色圆盘。
 *
 * 现在：球面按"正对相机程度"混两色 —— 中心接近白（过曝），边缘压暗并偏回本色。
 * 这比 sprite 版多不了几个像素的代价，但恒星一眼是"发光的球"而不是"圆盘"。
 *
 * ⚠️ 颜色口径：自定义 ShaderMaterial **不经过** `renderer.outputEncoding` 的 sRGB 转换
 *    （那是内置材质才有的 fragment chunk）。所以这里直接输出**作者写的 sRGB 值**，
 *    与 CanvasTexture（sRGB 解码）画出来的光晕在同一空间里，不会一深一浅。
 */
function makeStarMaterial(tint) {
  const core = new THREE.Color(tint).lerp(new THREE.Color(0xffffff), 0.72);
  const edge = new THREE.Color(tint).multiplyScalar(0.5);
  return new THREE.ShaderMaterial({
    uniforms: {
      uCore: { value: core },
      uEdge: { value: edge },
      // 1.0 = 按 cos(视角) 线性压暗（临边昏暗的经典近似）。
      // 之前 0.6 等于"整块盘都接近亮核"，所以看起来是平圆盘而不是球。
      uPow: { value: 1.0 },
    },
    vertexShader: `
      varying vec3 vViewNormal;
      varying vec3 vViewPos;
      varying vec3 vLocal;
      void main() {
        vViewNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mv.xyz;
        vLocal = normalize(position);
        gl_Position = projectionMatrix * mv;
      }`,
    // 2027-01-02 第 2 步（恒星颗粒表面）：在球面局部坐标上叠两层程序化噪声 ——
    //   低频大团（米粒组织）+ 高频细粒；亮度只做 ±15% 左右的调制，加少量阈值暗斑（黑子）。
    //   球体每帧慢转（animate），颗粒跟着流动；静止截图里也看得出"光球不是平涂圆盘"。
    fragmentShader: `
      uniform vec3 uCore;
      uniform vec3 uEdge;
      uniform float uPow;
      varying vec3 vViewNormal;
      varying vec3 vViewPos;
      varying vec3 vLocal;
      float hash31(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      }
      float vnoise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
        return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
                   mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
      }
      float fbm(vec3 p) {
        float a = 0.5;
        float s = 0.0;
        for (int k = 0; k < 4; k++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
        return s;
      }
      void main() {
        float facing = clamp(dot(normalize(vViewNormal), normalize(-vViewPos)), 0.0, 1.0);
        vec3 base = mix(uEdge, uCore, pow(facing, uPow));
        float n1 = fbm(vLocal * 4.6);
        float n2 = fbm(vLocal * 15.0 + n1 * 2.4);
        float gran = mix(n1, n2, 0.55);
        float mod = 0.84 + gran * 0.34 * pow(facing, 0.6);
        float spot = smoothstep(0.70, 0.79, fbm(vLocal * 3.1 + 0.7)) * 0.20 * pow(facing, 1.2);
        vec3 col = base * mod * (1.0 - spot);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/**
 * 行星大气边缘光（2026-11-25，用户：“很多行星根本没有大气”）。
 *
 * 做法：比行星**大一圈的背面球壳** + 加色混合，但衰减**不是**按"菲涅耳"算的。
 *
 * 🔴 第一版用的是 `1 - |dot(法线, 视线)|`（球壳自己的掠射角），截图里立刻现出两个毛病：
 *    ① 亮度峰值落在**壳层的轮廓上**，所以外缘是一圈**硬边**（像给行星套了个垫圈）；
 *    ② 整圈灰蒙蒙、贴边那一截反而是最暗的 —— 不像"气"，像阴影。
 *    根因：菲涅耳量的是"这层壳表面有多斜"，而大气要的是"这条视线离行星多远"。
 *
 * 现在按**冲击参数**（视线到行星中心的最短距离，视空间里就是 `s = |frag.xy - center.xy|`）算：
 *   把 `s` 归一化成 `t = (s - 行星半径) / (壳层半径 - 行星半径)`，`rim = (1 - t)^0.7` ——
 *   在行星轮廓处最亮、向外单调衰减到 0，两端都不出硬边。
 *
 * 🔴 为什么是 `(1-t)^0.7` 而不是 `1 - smoothstep(...)`（第二版试过，判据直接把它抓了）：
 *    背面球壳在屏幕上被**透视压扁** —— `t` 从 0.6 到 1.0 那一段在 140px 半径的行星上
 *    只占 10 来个像素，smoothstep 的两端导数为 0，于是光晕"看着只有薄薄一圈"，
 *    实测轮廓外 1.06R~1.18R 的平均增量只有 5.9（判据要求 ≥ 6）。幂函数换成小于 1 的指数，
 *    外段才有能量。这是"数学上均匀"与"屏幕上均匀"的差别 —— 量出来的，不是猜的。
 *
 * `lit` 让**朝恒星那一侧更亮**：方向取**屏幕平面**上的（`朝向恒星的视空间 xy`），
 * 这样"哪边亮"与肉眼看到的光照方向一致；暗面只留一层极淡的轮廓。
 *
 * `s` 在一条视线上是不变的（它垂直于视线），所以用顶点的视空间坐标算就精确，不必逐像素射线求交。
 *
 * ⚠️ 颜色口径：自定义 ShaderMaterial **不经过** `renderer.outputEncoding` 的 sRGB 转换
 *    （那是内置材质才有的 fragment chunk）。所以这里直接输出**作者写的 sRGB 值**，
 *    与 CanvasTexture（sRGB 解码）画出来的贴图在同一空间里，不会一深一浅。
 */
/**
 * 行星表面材质（2027-01-02 · 第 2 步质感）：替换 MeshLambert 平光，着色器里做
 *   · 柔和晨昏线（smoothstep 过渡带，不是一刀切的硬分界）
 *   · 夜半球只剩极淡的冷色反射（不纯黑，也不"整球一样亮"）
 *   · 海面高光（按底色蓝占比区分海/陆：海面出反光，陆块几乎不反）
 *   · 云影（云图 alpha 错开一点采样，压昼半球 → 贴图不靠叠半透明壳也有层次）
 *   · 轮廓处的大气边缘散射（菲涅耳；与独立大气壳层同色，向内也有一点厚度）
 *
 * 颜色口径：贴图按 sRGB 上传（r128 不解码）→ 这里 `sRGBToLinear` 解码后做光照，
 * 末尾 `LinearTosRGB` 编回（与内置材质走 `renderer.outputEncoding=sRGBEncoding` 同一空间）。
 * 兼容：`mat.map` 仍指向当前贴图（test_163 读 `hit.mat.map.image` 验"改类型贴图真换了"）。
 */
function planetOceaniness(classId) {
  if (classId === 'ocean' || classId === 'continental' || classId === 'gaia' || classId === 'tropical') return 1.0;
  if (classId === 'arctic' || classId === 'frozen') return 0.5;
  if (classId === 'iceGiant' || classId === 'gasGiant') return 0.35;
  return 0.15;
}

function makePlanetMaterial(tex, body, cloudTex) {
  // 没有大气壳层（空间站 / 小行星 / 彗核）→ 边缘散射置黑（不给金属壳或无气岩块套蓝边）
  const atmo = (body && body.atmo) || { color: '#000000', strength: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex },
      uCloud: { value: cloudTex || tex },
      uHasCloud: { value: cloudTex ? 1 : 0 },
      uAtmoColor: { value: new THREE.Color(atmo.color) },
      uOcean: { value: planetOceaniness(body && body.classId) },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform sampler2D uCloud;
      uniform float uHasCloud;
      uniform vec3 uAtmoColor;
      uniform float uOcean;
      uniform vec3 uSunPos;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 texel = texture2D(uMap, vUv);
        vec3 albedo = sRGBToLinear(texel).rgb;
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunPos - vWorldPos);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = dot(N, L);
        float day = smoothstep(-0.16, 0.34, ndl);
        vec3 night = albedo * vec3(0.030, 0.042, 0.075);
        float diffuse = mix(0.0, pow(max(ndl, 0.0), 0.85) * 1.18 + 0.06, day);
        vec3 col = albedo * diffuse + night * (1.0 - day);
        if (uHasCloud > 0.5) {
          float cl = texture2D(uCloud, vUv - vec2(0.018, 0.0)).a;
          col *= 1.0 - cl * 0.42 * day;
        }
        float wet = smoothstep(0.02, 0.30, albedo.b - albedo.r);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 56.0) * day * uOcean * mix(0.18, 1.0, wet);
        col += vec3(1.0, 0.94, 0.84) * spec * 0.55;
        float fres = pow(1.0 - max(dot(N, V), 0.0), 2.8);
        vec3 atmo = sRGBToLinear(vec4(uAtmoColor, 1.0)).rgb;
        col += atmo * fres * (0.16 + 0.72 * day) * 0.85;
        gl_FragColor = LinearTosRGB(vec4(col, 1.0));
      }`,
  });
  mat.map = tex;
  return mat;
}

/** 换贴图（改色 / 改类型共用）：uniform + 兼容字段一起换 */
function setPlanetSurface(hit, tex, classId, cloudTex) {
  if (!hit || !hit.mat || !hit.mat.uniforms) return;
  hit.mat.uniforms.uMap.value = tex;
  hit.mat.map = tex;
  if (classId) {
    hit.mat.uniforms.uOcean.value = planetOceaniness(classId);
    if (hit.mat.uniforms.uHasCloud) {
      hit.mat.uniforms.uCloud.value = cloudTex || tex;
      hit.mat.uniforms.uHasCloud.value = cloudTex ? 1 : 0;
    }
  }
}

function makeAtmosphereMaterial(tint, strength, planetR, shellR) {
  const base = strength * ATMO_GAIN;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(tint) },
      uStrength: { value: base },
      uPlanetR: { value: planetR },
      uShellR: { value: shellR },
    },
    vertexShader: `
      varying vec3 vViewPos;
      varying vec3 vCenterView;
      void main() {
        // 行星中心（视空间）+ 本片元（视空间）：两者 xy 之差就是冲击参数
        vCenterView = (viewMatrix * modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);
        vViewPos = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uPlanetR;
      uniform float uShellR;
      varying vec3 vViewPos;
      varying vec3 vCenterView;
      void main() {
        vec2 dv = vViewPos.xy - vCenterView.xy;
        float s = length(dv);
        float t = clamp((s - uPlanetR) / max(1e-4, uShellR - uPlanetR), 0.0, 1.0);
        float rim = pow(1.0 - t, 0.7);
        // 屏幕平面上"朝恒星"的方向（恒星在世界原点 → 视空间里就是 -行星中心）
        vec2 starDir = normalize(-vCenterView.xy + vec2(1e-6, 0.0));
        float lit = 0.55 + 0.45 * clamp(dot(s > 1e-4 ? dv / s : vec2(0.0), starDir), 0.0, 1.0);
        gl_FragColor = vec4(uColor, rim * uStrength * lit);
      }`,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  mat.userData.baseStrength = base;
  return mat;
}

/**
 * 日冕 / 耀斑贴图（2026-11-25，用户：“恒星没有日冕/耀斑 —— 现在是个亮球”）。
 *
 * 参考图里的恒星不只是"亮球"：外面有一圈**长短不一的放射光针**，而且整团是缓慢流动的。
 * 一张 512 的贴图（26 根细锥 + 内层柔光）贴在加色 sprite 上、每帧慢转 —— 静态截图也看得出"毛边"，
 * 动起来是流动的。全部由 `hashString(tint)` 定种子，同一颗恒星每次打开长得一样。
 */
function makeCoronaTexture(tint) {
  const S = 512;
  const half = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rng = new SeededRng(hashString(`corona:${tint}`));
  g.globalCompositeOperation = 'lighter';
  // ① 光针：从球面（0.2R）伸到 0.35~0.75R，越长越淡。
  //    32 根（原来是 26）—— 根数少时那圈放射线太像"画上去的太阳"，多几根、长短差大更像日冕。
  const RAYS = 32;
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2 + (rng.next() - 0.5) * 0.2;
    const len = half * (0.35 + rng.next() * 0.4);
    const w = 0.005 + rng.next() * 0.011;
    const grad = g.createLinearGradient(half, half, half + Math.cos(a) * len, half + Math.sin(a) * len);
    grad.addColorStop(0, hexAlpha(tint, 0.46));
    grad.addColorStop(0.45, hexAlpha(tint, 0.13));
    grad.addColorStop(1, hexAlpha(tint, 0));
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(half + Math.cos(a - w) * half * 0.2, half + Math.sin(a - w) * half * 0.2);
    g.lineTo(half + Math.cos(a) * len, half + Math.sin(a) * len);
    g.lineTo(half + Math.cos(a + w) * half * 0.2, half + Math.sin(a + w) * half * 0.2);
    g.closePath();
    g.fill();
  }
  // ② 内层柔光：比"光晕"更宽更淡，把光针的根部接回球面（否则光针像凭空插上去的）
  const halo = g.createRadialGradient(half, half, half * 0.1, half, half, half * 0.88);
  halo.addColorStop(0, hexAlpha(tint, 0.26));
  halo.addColorStop(0.45, hexAlpha(tint, 0.08));
  halo.addColorStop(1, hexAlpha(tint, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/**
 * 黑洞吸积盘贴图（2027-01-02 恒星类型补全）：环形平面 UV（RingGeometry 内径 0.64、外径 1.0）上的
 * 同心热带 —— 内缘白热（最亮）→ 橙 → 外缘暗红紫，叠一点湍流条纹（确定性 seed）。
 * 用加色混合贴在环面网格上；不是真的 Kerr 透镜，但“黑视界 + 发光盘 + 光子环”一眼可辨。
 */
function makeAccretionDiskTexture() {
  const S = 256;
  const half = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rng = new SeededRng(hashString('system3d:accretion'));
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'butt';
  // RingGeometry 的 UV 是平面映射：环内径/外径 = uv 半径比例（1.35/3.4 ≈ 0.40）→ 纹理画 0.40~0.99
  for (let i = 0; i < 96; i++) {
    const t = i / 95;
    const r0 = half * (0.40 + t * 0.59);
    // 色温：内圈白热 → 橙 → 外缘暗红紫
    const hue = t < 0.55 ? 46 - t * 44 : 302 - (t - 0.55) * 70;
    const sat = 76 - t * 34;
    const lum = 93 - t * 56;
    const alpha = (0.16 + 0.46 * (1 - t) * (1 - t)) * (0.75 + rng.next() * 0.5);
    g.strokeStyle = `hsla(${hue.toFixed(0)}, ${sat.toFixed(0)}%, ${lum.toFixed(0)}%, ${alpha.toFixed(3)})`;
    g.lineWidth = half * (0.022 + rng.next() * 0.03);
    g.beginPath();
    g.arc(half, half, r0, 0, Math.PI * 2);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

/** 脉冲星双极光束贴图（2027-01-02）：一根竖直的双向光锥（中心亮 → 两端透明），贴在加色 sprite 上。 */
function makeBeamTexture(tint) {
  const W = 64;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.globalCompositeOperation = 'lighter';
  const cx = W / 2;
  const cy = H / 2;
  for (const dir of [-1, 1]) {
    const grad = g.createLinearGradient(0, cy, 0, cy + dir * (H / 2));
    grad.addColorStop(0, hexAlpha(tint, 0.95));
    grad.addColorStop(0.35, hexAlpha(tint, 0.38));
    grad.addColorStop(1, hexAlpha(tint, 0));
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(cx - 2.5, cy);
    g.lineTo(cx + 2.5, cy);
    g.lineTo(cx + 1.0, cy + dir * (H / 2));
    g.lineTo(cx - 1.0, cy + dir * (H / 2));
    g.closePath();
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

/**
 * 星云贴图（2026-11-25，用户：“背景空”）：一团软边、内部不均匀的色块。
 *
 * 抄的是星域 3D 原型（`scripts/proto/domain3d-proto.html`）那套 —— 那边已经为"深空感"
 * 调过一轮（3000 颗星场 + 4 团星云 + 1 个亮核）。单星系视图不需要亮核（恒星自己就是亮的），
 * 只要 4 团极淡的冷色让黑底不平。
 */
function makeNebulaTexture(seed) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rng = new SeededRng(seed);
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.5)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.2)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.055)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  // 叠十几团小浓淡：真实星云是不规则的，一个完美的圆一眼假
  for (let i = 0; i < 14; i++) {
    const x = S / 2 + (rng.next() - 0.5) * S * 0.8;
    const y = S / 2 + (rng.next() - 0.5) * S * 0.8;
    const r = S * (0.06 + rng.next() * 0.2);
    const g2 = g.createRadialGradient(x, y, 0, x, y, r);
    g2.addColorStop(0, `rgba(255,255,255,${0.05 + rng.next() * 0.09})`);
    g2.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = g2;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

/**
 * 2027-01-02 非恒星天体类型：不规则岩质几何（小行星 / 彗核不是球）。
 * 二十面体球细分后按顶点方向做确定性径向扰动（同一颗每次长得一样）→ 重算法线得碎面岩块。
 */
function makeAsteroidGeometry(size, seed) {
  const geo = new THREE.IcosahedronGeometry(size, 2);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const s = (seed % 997) * 0.013;
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    const n = Math.sin(v.x * 5.3 + s) * Math.cos(v.y * 4.7 + s * 1.7)
      + 0.6 * Math.sin(v.z * 6.1 + s * 2.3) * Math.cos(v.x * 3.9 - s)
      + 0.4 * Math.sin((v.x + v.y + v.z) * 8.3 + s * 3.1);
    const k = 1 + 0.2 * n;
    pos.setXYZ(i, v.x * size * k, v.y * size * k, v.z * size * k);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * 2027-01-02 非恒星天体类型：彗尾 —— 沿 holder 局部 +X（背离恒星的方向；holder 在 pivot 的 +X 上，
 * 公转时自动跟着转）从彗核向外张开的加色锥体，越远越淡。顶点/片元只用几何局部 x 做衰减。
 */
function makeCometTail(size, tint) {
  const len = size * 15;
  const rad = size * 2.2;
  const geo = new THREE.ConeGeometry(rad, len, 20, 1, true);
  // 默认锥：尖端 +Y / 底面 -Y → 转成尖端在原点、向 +X 张开
  geo.rotateZ(Math.PI / 2);
  geo.translate(len / 2, 0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uLen: { value: len },
      uColor: { value: new THREE.Color(tint) },
    },
    vertexShader: `
      varying float vX;
      void main() {
        vX = position.x;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uLen;
      uniform vec3 uColor;
      varying float vX;
      void main() {
        float t = clamp(vX / uLen, 0.0, 1.0);
        float fade = pow(1.0 - t, 1.7) * smoothstep(0.0, 0.05, t);
        gl_FragColor = vec4(uColor * 1.4, fade * 0.62);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(track(geo), track(mat));
  mesh.renderOrder = 2;
  return mesh;
}

/**
 * 行星环贴图（2026-11-25 第三轮）：**同心带状**的径向纹理（256×256）。
 *
 * 🔴 旧版是一张 2×64 的竖向渐变条带。`RingGeometry` 的 UV 是**平面映射**
 *    （uv = 顶点位置映射到 0~1²），拿竖条渐变去贴，环面上得到的是一道**横向明暗**，
 *    不是"一圈圈同心环"——看起来像一块半透明胶带。
 *    平面映射要的是**径向**纹理：从画布中心往外一圈圈画，贴上去正好对上。
 *
 * 带隙：中段留两条低不透明度的窄缝（真实环的卡西尼缝），内缘淡入、外缘渐隐。
 */
/**
 * 环投在行星上的**暗带**（2026-11-25 第四轮）。
 *
 * 真实的行星环会挡住阳光，在行星赤道带压出一条比周围暗的带子 —— 气巨的"球感"
 * 有一半来自这个细节（不然环看起来像贴在球外面的一张纸）。
 *
 * 做法：贴着一层 1.004R 的球壳，用着色器在**行星局部坐标**里量"离环面多远"。
 *   环躺在行星赤道面里（`ringTilt.rotation.z = body.tilt` + RingGeometry 摆平），
 *   所以局部 y 就是**到环面的距离**：`|y| < uBand` 的地方压暗，边缘平滑过渡。
 *   再乘一个"受光程度"：暗面本来就黑，暗带只在**受光侧**才看得见。
 *
 * 为什么不用真阴影贴图（shadowMap）：那要给整个场景开阴影 + 让环投光，
 * 代价是帧耗翻倍（这个视图还有日冕/云/大气三层加色），而效果用一条带子就够了。
 */
function makeRingShadowMaterial(planetR) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRadius: { value: planetR },
      // 0.34 ≈ 环的投影带半高（相对半径）。再宽会把两极也压暗，看起来像"行星被切了一刀"。
      uBand: { value: 0.34 },
      uStrength: { value: 0.55 },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uRadius;
      uniform float uBand;
      uniform float uStrength;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        float y = clamp(vLocalPos.y / uRadius, -1.0, 1.0);
        float band = 1.0 - smoothstep(uBand * 0.55, uBand, abs(y));
        vec3 toStar = normalize(-vWorldPos);
        float lit = smoothstep(-0.15, 0.35, dot(normalize(vWorldNormal), toStar));
        gl_FragColor = vec4(0.0, 0.0, 0.0, band * lit * uStrength);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

function makeRingTexture() {
  const S = 256;
  const half = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rng = new SeededRng(hashString('system3d:ring'));
  // RingGeometry 的内/外径是 1.35R / 2.1R（见调用处），平面 UV 下可见环带是 0.643R~1.0R。
  // 所以条纹画在这个区间里（画布半径 0.64~1.0），否则一半条纹会落在中间的洞里。
  const rings = 34;
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1);
    const r0 = half * (0.64 + t * 0.36);
    const w = half * 0.014;
    // 亮度：整体偏亮、中间两条缝（卡西尼缝）
    let alpha = 0.5 + rng.next() * 0.4;
    if (t > 0.42 && t < 0.47) alpha *= 0.18;
    if (t > 0.62 && t < 0.65) alpha *= 0.35;
    if (t < 0.05 || t > 0.95) alpha *= 0.35;   // 内外缘淡入淡出
    g.strokeStyle = `rgba(232, 214, 176, ${alpha.toFixed(3)})`;
    g.lineWidth = w * (1 + rng.next() * 1.2);
    g.beginPath();
    g.arc(half, half, r0, 0, Math.PI * 2);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

/** 部队 / 太空标记图标贴图（确定性；C 古观星台：小三角旗 / 盾 / 菱形信标 / 准星） */
function makeIconTexture(kind, tint) {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const h = S / 2;
  g.strokeStyle = hexAlpha(tint, 0.95);
  g.fillStyle = hexAlpha(tint, 0.85);
  g.lineWidth = 7;
  if (kind === 'fleet') {           // 小三角旗 + 旗杆
    g.beginPath(); g.moveTo(h - 26, 26); g.lineTo(h + 30, h - 6); g.lineTo(h - 26, h + 14); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(h - 26, 26); g.lineTo(h - 26, h + 44); g.stroke();
  } else if (kind === 'shield') {   // 行星军：盾形
    g.beginPath(); g.moveTo(h, 20); g.lineTo(h + 30, 36); g.lineTo(h + 26, h + 18);
    g.lineTo(h, h + 44); g.lineTo(h - 26, h + 18); g.lineTo(h - 30, 36); g.closePath(); g.stroke();
  } else if (kind === 'anomaly') {  // 异常：准星
    g.beginPath(); g.arc(h, h, 30, 0, Math.PI * 2); g.stroke();
    for (const [x1, y1, x2, y2] of [[h, 12, h, 34], [h, h + 22, h, h + 46], [12, h, 34, h], [h + 22, h, h + 46, h]]) {
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    }
  } else {                          // 其余太空标记：菱形信标 + 中心点
    g.beginPath(); g.moveTo(h, 30); g.lineTo(h + 34, h); g.lineTo(h, h + 34); g.lineTo(h - 34, h); g.closePath(); g.stroke();
    g.beginPath(); g.arc(h, h, 8, 0, Math.PI * 2); g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

/**
 * 2027-01-02 非恒星天体类型：牌匾副标（近景 / 选中才显示）。
 * 行星 = 类别名；矮行星 = “矮行星 · 类别”；小行星 / 彗星 / 星云 / 星团 = 形态名。
 */
function bodySubLabel(body) {
  const k = body && body.kind;
  if (k === 'dwarf') return `矮行星 · ${planetClassLabel(body.classId)}`;
  if (k === 'asteroid' || k === 'comet' || k === 'nebula' || k === 'cluster') return bodyFormLabel(k);
  return planetClassLabel(body && body.classId);
}

/** 太空标记类型 → 人话（与 store/geodataModules/spaceEditing.js 的 SPACE_MARKER_TYPES 同口径） */
function markerTypeLabel(type) {
  return ({ anomaly: '异常', resource: '资源点', ruin: '古战场', beast: '太空兽群' })[type] || '太空标记';
}

/** 太空实体图标在 3D 里的大小（"小旗子"量级，不糊屏） */
const ICON_R = 1.35;

/** 系内 2D 偏移 → 3D 轨道平面坐标（与 prototype C 同口径；2D y 压过 ORBIT_PERSPECTIVE） */
function body3dFrom2d(x, y, floatY) {
  const r2 = Math.hypot(x, y / ORBIT_PERSPECTIVE);
  const r3 = props.spec.bodies.length
    ? Math.max(6.5, Math.min(80, SYS3D_GEOM.orbitBase + (r2 - SYS3D_GEOM.orbitRef2d) / SYS3D_GEOM.orbitRef2dStep * SYS3D_GEOM.orbitStep))
    : 14;
  const a = Math.atan2(y / ORBIT_PERSPECTIVE, x);
  return new THREE.Vector3(Math.cos(a) * r3, floatY, Math.sin(a) * r3);
}

function buildScene() {
  const spec = props.spec;
  scene = new THREE.Scene();
  // 甲·夜幕版（2026-12-31 拍板）：星图永远是夜景 —— 画布底色不随亮色主题变浅，
  // 亮色主题只换顶栏 / 底栏 / 卡片的浅色 chrome（见 SYS3D_THEME）。
  scene.background = new THREE.Color(SYS3D_THEME.canvasBg);

  camera = new THREE.PerspectiveCamera(48, 1, 0.1, 4000);
  const maxOrbit = Math.max(spec.maxOrbit || 6, 6);
  // 初始取景：按"盘面半宽 maxOrbit / 俯角 36°"反算距离，横向与纵向都不裁。
  // （不要用固定 1.6*maxOrbit+14：窗口宽高比一变就是要么太远要么裁边 —— 第一版截图即如此）
  const el = host.value;
  const aspect = Math.max(0.6, (el?.clientWidth || 1600) / Math.max(1, el?.clientHeight || 900));
  const vFov = (48 * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const distH = (maxOrbit + 1.6) / Math.tan(hFov / 2);
  const distV = (maxOrbit * 0.55 + 2.2) / Math.tan(vFov / 2);
  // 2027-01-02 第 1 步（比例重做）：旧值余量 1.28 + 俯角 33° 把盘面压得太小 —— 行星缩成一粒米。
  // 收紧到 1.12 并压低俯角到 24.5°（0.42 / 0.92）：球体先成为主角，轨道盘仍完整在画内。
  const dist = Math.max(14, Math.max(distH, distV) * CAM_FIT_MARGIN);
  fitDist = dist;
  camera.position.set(0, dist * CAM_ELEV, dist * CAM_FRONT);

  controls = new OrbitControlsCtor(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = Math.max(4, spec.star.radius * 1.6);
  controls.maxDistance = maxOrbit * 4 + 40;
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = Math.PI / 2 + 0.35;
  controls.rotateSpeed = 0.6;

  scene.add(new THREE.AmbientLight(0x4a5578, 0.85));
  // 2027-01-02 恒星类型补全：按 starType 分派外观（STAR_LOOKS 一张表；黑洞走专用几何）
  const starType = spec.star.starType || '';
  const starLook = starLookFor(starType);
  const isBlackHole = starType === 'BH';
  const sunLight = new THREE.PointLight(
    new THREE.Color(isBlackHole ? '#ffb066' : spec.star.tint),
    isBlackHole ? 1.5 : 2.1 * (starLook.light ?? 1), 0, 1.25);
  scene.add(sunLight);

  // 恒星：低模球 + 加色光晕（光晕不参与光照，纯观感）
  // 🔴 2026-11-25：28×20 → 48×32。恒星是画面里最大的物体（半径 2.4，近景可占 250px+），
  //    低段数时轮廓的多边形棱在加色光晕衬托下特别明显 —— 那正是"锯齿感"最集中的地方。
  const starGeo = new THREE.SphereGeometry(spec.star.radius, 48, 32);
  // 2026-11-25：平涂 MeshBasic → 自发光着色器（中间过曝、边缘压暗偏色）。见 makeStarMaterial。
  // 黑洞：视界用纯黑球（不发光、不画颗粒）；吸积盘/光子环/淡紫晕在下面单独建。
  const starMat = isBlackHole ? new THREE.MeshBasicMaterial({ color: 0x000000 }) : makeStarMaterial(spec.star.tint);
  const star = new THREE.Mesh(track(starGeo), track(starMat));
  star.name = 'star';
  scene.add(star);
  starMesh = isBlackHole ? null : star;

  if (isBlackHole) {
    // 黑洞（2027-01-02）：黑视界 + 倾斜吸积盘（内白热→橙→外暗紫）+ 光子环 + 极淡紫晕
    const auraMat = new THREE.SpriteMaterial({
      map: track(makeGlowTexture('#8b5cf6')),
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.38,
    });
    const aura = new THREE.Sprite(track(auraMat));
    aura.scale.setScalar(spec.star.radius * 5.2);
    scene.add(aura);
    const diskMat = new THREE.MeshBasicMaterial({
      map: track(makeAccretionDiskTexture()), side: THREE.DoubleSide, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.96,
    });
    const disk = new THREE.Mesh(track(new THREE.RingGeometry(spec.star.radius * 1.35, spec.star.radius * 3.4, 128)), track(diskMat));
    const diskTilt = new THREE.Object3D();
    // 盘面法线与视线夹角约 62°（椭圆短轴/长轴 ≈ 0.47）——旧值 66° 仰角配默认机位几乎正侧视，
    // 吸积盘缩成一条线看不见（2027-01-02 画册截图发现）
    diskTilt.rotation.x = 0.65;
    diskTilt.add(disk);
    scene.add(diskTilt);
    spinExtras.push({ obj: disk, speed: 0.22 });
    const photonMat = new THREE.MeshBasicMaterial({
      color: 0xffe4bb, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const photon = new THREE.Mesh(track(new THREE.RingGeometry(spec.star.radius * 1.09, spec.star.radius * 1.17, 96)), track(photonMat));
    photon.renderOrder = 3;
    scene.add(photon);
  } else {
    const glowMat = new THREE.SpriteMaterial({
      map: track(makeGlowTexture(spec.star.tint)),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const glow = new THREE.Sprite(track(glowMat));
    glow.scale.setScalar(spec.star.radius * SYS3D_THEME.star.glow * (starLook.glow ?? 1));
    scene.add(glow);
    // 内层亮核：平涂球面单看像一块橙色圆盘，叠一层小光晕才有"发光"的味道
    const coreMat = new THREE.SpriteMaterial({
      map: track(makeGlowTexture(spec.star.tint)),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const core = new THREE.Sprite(track(coreMat));
    core.scale.setScalar(spec.star.radius * SYS3D_THEME.star.core * (starLook.core ?? 1));
    scene.add(core);
    // 外层极淡宽晕（第 2 步：多层光晕）—— 把亮核 / 贴球光晕 / 日冕针包进一片暖雾里，边缘不生硬
    const haloMat = new THREE.SpriteMaterial({
      map: glowMat.map,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: SYS3D_THEME.star.haloOpacity * (starLook.halo ?? 1),
    });
    const halo = new THREE.Sprite(track(haloMat));
    halo.scale.setScalar(spec.star.radius * SYS3D_THEME.star.halo * (starLook.halo ?? 1));
    halo.renderOrder = -1;
    scene.add(halo);

    // 日冕 / 耀斑（2026-11-25）：一张 32 根光针的加色贴图，比光晕大一圈、每帧慢转。
    // 光晕给的是"过曝"，日冕给的是"毛边"—— 两者缺一个都像贴纸。
    const CORONA_OPACITY = SYS3D_THEME.star.coronaOpacity * (starLook.coronaOpacity ?? 1);
    if (CORONA_OPACITY > 0.001) {
      const coronaMat = new THREE.SpriteMaterial({
        map: track(makeCoronaTexture(spec.star.tint)),
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        opacity: CORONA_OPACITY,
      });
      const corona = new THREE.Sprite(track(coronaMat));
      corona.scale.setScalar(spec.star.radius * SYS3D_THEME.star.corona * (starLook.corona ?? 1));
      corona.renderOrder = 1;
      scene.add(corona);
      coronaMat.userData.baseOpacity = CORONA_OPACITY;
      coronaMats.push(coronaMat);
    }
    // 脉冲星：两道反向光束（加色 sprite，每帧绕屏幕旋转 → 灯塔扫过的感觉）
    if (starLook.beams) {
      const beamMat = new THREE.SpriteMaterial({
        map: track(makeBeamTexture(spec.star.tint)),
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.9,
      });
      const beam = new THREE.Sprite(track(beamMat));
      beam.scale.set(spec.star.radius * 4.2, spec.star.radius * 15, 1);
      scene.add(beam);
      beamMats.push(beamMat);
    }
  }

  // 恒星名（2027-01-02 补：恒星牌匾）——旧版图五式纯文字贴在亮光晕里几乎看不见
  // （用户 2027-01-02 反馈“恒星本身为什么没有标签”），改成与行星同款牌匾 + 太阳星芒徽记；
  // 优先级 0，最先落位、其余铭牌避让它。恒星本体也进拾取清单（点它出恒星信息卡）。
  const starBody = {
    id: spec.star.id || '__star__',
    name: spec.star.bodyName || spec.star.name,
    kind: 'star',
    starType: spec.star.starType || '',
    size: spec.star.radius,
  };
  pickables.push({ mesh: star, mat: starMat, body: starBody, atmoMat: null });
  addLabel(starBody.name, star, 'star', 0, starBody, { shape: 'sun' });

  // 临边昏暗叠层（sprite 版）2026-11-25 **已删**：那是个贴在恒星前面的平面，
  // 恒星转到屏幕边缘时暗边圈和球对不上；现在由 makeStarMaterial 在球面上算。

  // ── 双星（E3，2026-10-29）：子恒星绕主恒星转，自带点光与光晕 ──────────────────
  // 以前 3D 只按主恒星取色 → 双星系和单星系长得一模一样（数据在 `parentStar` 上，画不出来）。
  for (const c of (spec.companions || [])) {
    const pivot = new THREE.Object3D();
    pivot.rotation.y = c.phase;
    scene.add(pivot);
    const holder = new THREE.Object3D();
    holder.position.set(c.orbit, 0, 0);
    pivot.add(holder);
    const cGeo = new THREE.SphereGeometry(c.radius, 28, 20);
    // 伴星用与主星同一套颗粒着色器（旧版 MeshBasic 是一颗平涂彩球），同样有光晕；按伴星自己的类型取观感
    const cLook = starLookFor(c.starType || '');
    const cIsBH = c.starType === 'BH';
    const cMat = cIsBH ? new THREE.MeshBasicMaterial({ color: 0x000000 }) : makeStarMaterial(c.tint);
    const cMesh = new THREE.Mesh(track(cGeo), track(cMat));
    holder.add(cMesh);
    const cGlow = new THREE.Sprite(track(new THREE.SpriteMaterial({
      map: track(makeGlowTexture(cIsBH ? '#8b5cf6' : c.tint)),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: cIsBH ? 0.38 : 0.9,
    })));
    cGlow.scale.setScalar(c.radius * (cIsBH ? 4.8 : 5.2 * (cLook.glow || 1)));
    holder.add(cGlow);
    if (cLook.beams) {
      const cbMat = new THREE.SpriteMaterial({
        map: track(makeBeamTexture(c.tint)), blending: THREE.AdditiveBlending,
        transparent: true, depthWrite: false, opacity: 0.85,
      });
      const cb = new THREE.Sprite(track(cbMat));
      cb.scale.set(c.radius * 3.4, c.radius * 12, 1);
      holder.add(cb);
      beamMats.push(cbMat);
    }
    // 伴星也参与照明（强度低一档：主星仍是主光源，否则行星暗面会"两面都亮"）
    holder.add(new THREE.PointLight(new THREE.Color(cIsBH ? '#ffb066' : c.tint), 0.8 * (cLook.light || 1), 0, 1.4));
    starPivots.push({ pivot, speed: c.speed });
    // 双星 / 三星：伴星也进拾取清单 + 有自己的恒星牌匾（旧版只有主星有名字）
    const cBody = { id: c.id, name: c.name, kind: 'star', starType: c.starType || '', size: c.radius };
    pickables.push({ mesh: cMesh, mat: cMat, body: cBody, atmoMat: null });
    addLabel(c.name, cMesh, 'star', 1, cBody, { shape: 'sun' });
  }

  // ── 观星刻度网格（C 古观星台）：同心环 6 圈 + 12 辐条，压在轨道面里、很淡 ──
  {
    const gpts = [];
    const gR = maxOrbit * 1.18;
    for (let k = 1; k <= 6; k++) {
      const r = gR * k / 6;
      for (let i = 0; i < 96; i++) {
        const a0 = (i / 96) * Math.PI * 2;
        const a1 = ((i + 1) / 96) * Math.PI * 2;
        gpts.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r);
      }
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      gpts.push(0, 0, 0, Math.cos(a) * gR, 0, Math.sin(a) * gR);
    }
    const ggeo = new THREE.BufferGeometry();
    ggeo.setAttribute('position', new THREE.Float32BufferAttribute(gpts, 3));
    const gmat = new THREE.LineBasicMaterial({
      color: SYS3D_THEME.grid.color, transparent: true, opacity: SYS3D_THEME.grid.opacity, depthWrite: false,
    });
    scene.add(new THREE.LineSegments(track(ggeo), track(gmat)));
  }

  for (const body of spec.bodies) {
    // 轨道环（128 段折线）：C 古观星台 = **实线黄铜**（2026-12-31 拍板；旧的多圈细虚线口径退场）。
    const pts = [];
    for (let k = 0; k <= 128; k++) {
      const a = (k / 128) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * body.orbit, 0, Math.sin(a) * body.orbit));
    }
    const orbitGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const orbitMat = new THREE.LineBasicMaterial({
      color: SYS3D_THEME.orbit.color, transparent: true, opacity: SYS3D_THEME.orbit.opacity,
    });
    const orbitLine = new THREE.Line(track(orbitGeo), track(orbitMat));
    scene.add(orbitLine);

    const pivot = new THREE.Object3D();
    pivot.rotation.y = body.phase;
    scene.add(pivot);

    // holder = 天体在轨道上的位置（pivot 只负责公转角度）。卫星/环挂 holder 而不是 mesh：
    // mesh 每帧自转，挂上去卫星轨道会跟着行星一起转（第一版真实踩过）。
    const holder = new THREE.Object3D();
    holder.position.set(body.orbit, 0, 0);
    pivot.add(holder);

    // ── 2027-01-02 非恒星天体类型：按 body.kind 分派几何/材质 ──────────────────────
    //   planet / dwarf：球（矮行星小一档、大气薄一档，走同一套行星着色器）
    //   asteroid / comet：不规则岩块（彗星另有彗发 + 背离恒星的尾迹）
    //   nebula：多层半透明星云 sprite（无实心球）
    //   cluster：一团星点（Points）+ 淡光晕（可点选/聚焦的锚点）
    //   station：八面体（旧口径）
    const isNebula = body.kind === 'nebula';
    const isCluster = body.kind === 'cluster';
    const isComet = body.kind === 'comet';
    const isAsteroid = body.kind === 'asteroid';
    const isStation = body.kind === 'station';
    const isRock = isAsteroid || isComet;
    let mesh = null;
    let mat = null;
    let cloudMesh = null;
    let skyExtras = null;    // 星云 / 星团：改色要用的材质引用 + 可慢转的子对象

    if (isNebula) {
      // 星云：三张软边云气 sprite 叠成一团（主团 + 两片偏色云）。贴图是白色 alpha 云气 →
      // 色相全由 SpriteMaterial.color 决定（走 paletteForClass 取色口，改色/换类别时改 color 即可）。
      const pal = paletteForClass(body.classId, body.palette);
      const group = new THREE.Object3D();
      const mkCloud = (seedKey, tint, scaleMul, pos, opacity) => {
        const m = new THREE.SpriteMaterial({
          map: track(makeNebulaTexture(hashString(seedKey))),
          color: new THREE.Color(tint),
          transparent: true,
          opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const sp = new THREE.Sprite(track(m));
        sp.scale.setScalar(body.size * scaleMul);
        sp.position.set(pos[0], pos[1], pos[2]);
        group.add(sp);
        return { sp, m };
      };
      const accent = pal.atmosphere || pal.base;
      const core = (Array.isArray(pal.land) && pal.land[0]) || pal.cap || accent;
      const main = mkCloud(`nebula:${body.id}:a`, pal.base, 2.2, [0, 0, 0], 0.62);
      const acc = mkCloud(`nebula:${body.id}:b`, accent, 1.5,
        [body.size * 0.5, body.size * 0.16, body.size * 0.12], 0.5);
      const cor = mkCloud(`nebula:${body.id}:c`, core, 0.9,
        [-body.size * 0.42, -body.size * 0.1, -body.size * 0.2], 0.45);
      holder.add(group);
      mesh = main.sp;
      mat = main.m;
      skyExtras = { kind: 'nebula', mats: { main: main.m, accent: acc.m, core: cor.m } };
    } else if (isCluster) {
      // 星团：一团细碎星点（Points，确定性分布 + 冷白/暖白混色）+ 淡光晕（当拾取/聚焦锚点）
      const pal = paletteForClass(body.classId, body.palette);
      const rng = new SeededRng(hashString(`cluster:${body.id}`));
      const N = 110;
      const pos = new Float32Array(N * 3);
      const col = new Float32Array(N * 3);
      const cTmp = new THREE.Color();
      const R = body.size * 0.95;
      for (let i = 0; i < N; i++) {
        const rr = R * Math.pow(rng.next(), 0.55);
        const th = rng.next() * Math.PI * 2;
        const ph = Math.acos(2 * rng.next() - 1);
        pos[i * 3] = rr * Math.sin(ph) * Math.cos(th);
        pos[i * 3 + 1] = rr * Math.sin(ph) * Math.sin(th) * 0.72;
        pos[i * 3 + 2] = rr * Math.cos(ph);
        if (rng.next() < 0.45) cTmp.setHSL(0.58 + rng.next() * 0.04, 0.35, 0.7 + rng.next() * 0.25);
        else cTmp.setHSL(0.09 + rng.next() * 0.04, 0.35, 0.68 + rng.next() * 0.28);
        col[i * 3] = cTmp.r; col[i * 3 + 1] = cTmp.g; col[i * 3 + 2] = cTmp.b;
      }
      const cGeo = new THREE.BufferGeometry();
      cGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      cGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const cMat = new THREE.PointsMaterial({
        size: 0.075, sizeAttenuation: true, vertexColors: true, transparent: true,
        opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      const points = new THREE.Points(track(cGeo), track(cMat));
      const group = new THREE.Object3D();
      group.add(points);
      const haloMat = new THREE.SpriteMaterial({
        map: track(makeGlowTexture('#ffffff')),
        color: new THREE.Color(pal.base),
        transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const halo = new THREE.Sprite(track(haloMat));
      halo.scale.setScalar(body.size * 2.4);
      group.add(halo);
      holder.add(group);
      mesh = halo;
      mat = haloMat;
      skyExtras = { kind: 'cluster', mats: { halo: haloMat }, spin: group };
    } else {
      // 球 / 岩质 / 空间站：贴图 + 行星着色器（岩质用小行星几何）
      const tex = new THREE.CanvasTexture(getPlanetTexture(body.classId, body.palette));
      tex.encoding = THREE.sRGBEncoding;
      track(tex);
      // 云图先建（第 2 步）：同一张贴图既做半透云壳，也给地表着色器当云影采样源
      const cloudCanvas = body.kind === 'planet' ? getCloudTexture(body.classId) : null;
      let cTex = null;
      if (cloudCanvas) {
        cTex = new THREE.CanvasTexture(cloudCanvas);
        cTex.encoding = THREE.sRGBEncoding;
        track(cTex);
      }
      mat = makePlanetMaterial(tex, body, cTex);
      const geo = isStation
        ? new THREE.OctahedronGeometry(body.size, 0)
        : isRock
          ? makeAsteroidGeometry(body.size, hashString(body.id))
          // 🔴 2026-11-25：24×16 → 40×28（用户：“锯齿感非常强”）
          //    单星系是近景视图，行星在屏幕上可以占到 100~200px，
          //    24 段的球在这个尺寸下**轮廓能看出多边形棱**（不是抗锯齿能救的 —— 那是几何问题）。
          //    代价：顶点数 24×16≈400 → 40×28≈1100，8 颗行星共 +5600 顶点，可忽略。
          : new THREE.SphereGeometry(body.size, 40, 28);
      mesh = new THREE.Mesh(track(geo), track(mat));
      mesh.rotation.z = body.tilt;
      holder.add(mesh);
      if (isComet) {
        // 彗发（淡青白光晕）+ 尾迹（背离恒星；holder 的 +X 就是径向外侧）
        const comaMat = new THREE.SpriteMaterial({
          map: track(makeGlowTexture('#bfe8ff')),
          transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false,
        });
        const coma = new THREE.Sprite(track(comaMat));
        coma.scale.setScalar(body.size * 6.5);
        holder.add(coma);
        holder.add(makeCometTail(body.size, '#9fdcff'));
        cometTailCount += 1;
      }
      // 云层（2026-11-25 第二轮）：比球面大 2% 的**半透明白云壳**，自转比地表快一档。
      // 以前云是画在地表贴图里的 —— 球一转，云跟地形一起转，看着像"石头上的白斑"。
      // 只有 terra 且 `def.clouds > 0` 的类别有（气巨的云本来就是条带，不再叠）。
      if (cTex) {
        const cGeo = new THREE.SphereGeometry(body.size * 1.02, 40, 28);
        // 不写深度、稍后画：远半球的云被行星本体挡掉，只留正面那层
        const cMat = new THREE.MeshLambertMaterial({ map: cTex, transparent: true, depthWrite: false });
        cloudMesh = new THREE.Mesh(track(cGeo), track(cMat));
        cloudMesh.rotation.z = body.tilt;
        holder.add(cloudMesh);
        cloudMeshes.push(cloudMesh);
      }
    }

    // 大气边缘光（2026-11-25，用户：“很多行星根本没有大气”）。
    // 挂在 holder 上（不吃 mesh 的自转/倾角）：大气层不该跟着地表一起转。
    // `body.atmo` 由 buildSystem3dScene 给 —— 行星都有、矮行星薄一档；空间站/小行星/彗星/星云/星团没有。
    let atmoMat = null;
    if (body.atmo) {
      const shellR = body.size * ATMO_SHELL;
      atmoMat = makeAtmosphereMaterial(body.atmo.color, body.atmo.strength, body.size, shellR);
      atmoMat.userData.bodyId = body.id;   // 反向探针要能只关这一颗
      // 壳层段数不必很高（光晕是着色器算的、不吃几何），但轮廓是几何 → 32×22 不肉
      const atmoGeo = new THREE.SphereGeometry(shellR, 32, 22);
      const atmo = new THREE.Mesh(track(atmoGeo), track(atmoMat));
      atmo.renderOrder = 2;      // 透明层：行星之后画，只留轮廓外那一圈
      holder.add(atmo);
      atmoMats.push(atmoMat);
    }
    // E1：这颗球可被点中（射线检测只认这一份清单）
    pickables.push({ mesh, mat, body, atmoMat, sky: skyExtras });

    if (body.ring) {
      const ringGeo = new THREE.RingGeometry(body.size * 1.35, body.size * 2.1, 96);
      const ringMat = new THREE.MeshBasicMaterial({
        map: track(makeRingTexture()),
        color: 0xd8c290,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(track(ringGeo), track(ringMat));
      // 🔴 环要躺在**这颗行星的赤道面**里：旧版写死 `rotation.x = PI/2.25`，
      //    与 `body.tilt`（自转轴倾角）无关 —— 倾角大的行星会出现"环斜着穿过球"。
      //    做法：外层转 tilt（与 mesh.rotation.z 同一个轴），内层再摆平。
      const ringTilt = new THREE.Object3D();
      ringTilt.rotation.z = body.tilt;
      ring.rotation.x = Math.PI / 2;
      ringTilt.add(ring);
      holder.add(ringTilt);
      ringCount += 1;

      // 环投在行星赤道带上的暗带（挂在 mesh 上：跟着自转/倾角一起走）
      const shadowMat = makeRingShadowMaterial(body.size);
      const shadowGeo = new THREE.SphereGeometry(body.size * 1.004, 40, 28);
      const shadow = new THREE.Mesh(track(shadowGeo), track(shadowMat));
      shadow.renderOrder = 1;
      mesh.add(shadow);
      ringShadowCount += 1;
    }

    const moonPivots = [];
    for (const moon of body.moons) {
      // 2026-11-25 第二轮：卫星不再是一颗灰球 —— 用地表美术库的同一套类别贴图
      //（`barren`/`frozen` 两种），段数 12×8 → 20×14（近景才不是多面体）。
      const mTex = new THREE.CanvasTexture(getPlanetTexture(moon.classId, moon.palette));
      mTex.encoding = THREE.sRGBEncoding;
      track(mTex);
      const mGeo = new THREE.SphereGeometry(moon.size, 20, 14);
      const mMat = new THREE.MeshLambertMaterial({ map: mTex });
      const mMesh = new THREE.Mesh(track(mGeo), track(mMat));
      mMesh.position.set(moon.orbit, 0, 0);
      const mp = new THREE.Object3D();
      mp.rotation.y = moon.phase;
      mp.add(mMesh);
      // 卫星挂在母行星的**位置节点**上：公转时跟着走，但不吃行星自转
      holder.add(mp);

      // 卫星的大气（比同类行星薄一档：SYS3D_GEOM.moonAtmoScale）
      if (moon.atmo) {
        const mShellR = moon.size * ATMO_SHELL;
        const mAtmoMat = makeAtmosphereMaterial(moon.atmo.color, moon.atmo.strength, moon.size, mShellR);
        const mAtmoGeo = new THREE.SphereGeometry(mShellR, 20, 14);
        const mAtmo = new THREE.Mesh(track(mAtmoGeo), track(mAtmoMat));
        mAtmo.renderOrder = 2;
        mMesh.add(mAtmo);
        mAtmoMat.userData.bodyId = moon.id;
        atmoMats.push(mAtmoMat);
        moonAtmoMats.push(mAtmoMat);
      }

      const mPts = [];
      for (let k = 0; k <= 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        mPts.push(new THREE.Vector3(Math.cos(a) * moon.orbit, 0, Math.sin(a) * moon.orbit));
      }
      const mOrbitGeo = new THREE.BufferGeometry().setFromPoints(mPts);
      // 卫星轨道（C 口径）：实线、比主轨道更淡
      const mOrbitMat = new THREE.LineBasicMaterial({
        color: SYS3D_THEME.moonOrbit.color, transparent: true, opacity: SYS3D_THEME.moonOrbit.opacity,
      });
      const mOrbitLine = new THREE.Line(track(mOrbitGeo), track(mOrbitMat));
      holder.add(mOrbitLine);
      moonPivots.push({ pivot: mp, speed: moon.speed, mesh: mMesh, spin: moon.spin || 0.3 });
      addLabel(moon.name, mMesh, 'moon', 4, { id: moon.id, size: moon.size, classId: moon.classId, palette: moon.palette });
    }

    orbits.push({
      pivot, mesh, speed: body.speed, moonPivots, clouds: cloudMesh,
      // 星云 / 星团不转“球”（sprite 无自转观感），改为慢转子对象；岩质/行星/空间站照旧
      spin: (isNebula || isCluster) ? 0 : 0.25,
      spinObj: skyExtras && skyExtras.spin ? skyExtras.spin : null,
    });
    // 2026-12-29（G2 拖轨道）：记住这颗天体的位置节点与轨道线 —— 拖拽预览要改它们
    bodyHandles.set(body.id, { holder, orbitLine });

    // 名称铭牌（DOM 投影 + 分层避让；照参考图：深色铭牌 + 徽记 + 浅色无衬线字，选中才带类别副标）
    addLabel(body.name, mesh, isStation ? 'station' : 'planet',
      isStation ? 2 : 1, body, {
        shape: 'crest',
        sub: isStation ? '' : bodySubLabel(body),
        fac: isStation ? '' : ((props.spec && props.spec.faction && props.spec.faction.name) || ''),
      });
  }

  // ── 部队卡片 / 太空标记：3D 里也要看得见（图标 sprite + 铭牌），不只在面板列表里 ──
  for (const f of (props.fleetCards || [])) {
    const kind = f.kind === 'army' ? 'army' : 'fleet';
    const tint = kind === 'army' ? '#ffc46e' : '#8fb6ff';
    const sp = new THREE.Sprite(track(new THREE.SpriteMaterial({
      map: track(makeIconTexture(kind === 'army' ? 'shield' : 'fleet', tint)),
      transparent: true, depthWrite: false,
    })));
    sp.scale.setScalar(ICON_R);
    sp.position.copy(body3dFrom2d(f.x ?? 0, f.y ?? 0, 0.5));
    scene.add(sp);
    const body = { id: f.id, name: f.name || '未命名部队', kind: 'fleet', fleetKind: kind === 'army' ? '行星军' : '太空舰队' };
    spacePickables.push({ mesh: sp, body, sprite: true });
    // 部队旗色牌：卡片自己的势力色优先，无势力回落类型色（蓝＝舰队 / 琥珀＝行星军）
    addLabel(f.name || '未命名部队', sp, 'fleet', 3, { id: f.id, size: ICON_R * 0.5 },
      { shape: 'flag', tint: f.factionColor || tint });
  }
  for (const m of (props.spaceMarkers || [])) {
    const iconKind = m.type === 'anomaly' ? 'anomaly' : 'beacon';
    const sp = new THREE.Sprite(track(new THREE.SpriteMaterial({
      map: track(makeIconTexture(iconKind, '#d8a45f')),
      transparent: true, depthWrite: false, opacity: 0.95,
    })));
    sp.scale.setScalar(ICON_R * 0.72);
    sp.position.copy(body3dFrom2d(m.x ?? 0, m.y ?? 0, 0.2));
    scene.add(sp);
    const body = { id: m.id, name: m.label || '太空标记', kind: 'marker', markerType: markerTypeLabel(m.type) };
    spacePickables.push({ mesh: sp, body, sprite: true });
    addLabel(m.label || '太空标记', sp, 'marker', 3, { id: m.id, size: ICON_R * 0.36 },
      { shape: 'diamond', tint: '#d8a45f' });
  }

  // 小行星带：**一圈窄带**，不是"内轨到外轨之间的整片区域"。
  //
  // 🔴 2026-11-25 修（用户看到满屏小点后追查）：
  //    原实现把带子铺在 `min(orbit)+1.6 ~ max(orbit)-1.2` —— 也就是**跨越所有行星轨道**。
  //    2 颗行星时那是 8.6~13.2 的整片环域，720 个点撒在两圈之间，
  //    看起来是"满天碎屑"而不是"小行星带"。
  //    真实小行星带（以及群星里那条）是**夹在两条相邻轨道之间的一条窄环**。
  //
  //    改法：取最外侧两颗行星之间的**中点**，带宽 = 相邻轨道间距的 22%（窄带）。
  //    ⚠️ 这也顺带修掉了"带子压住行星轨道"的观感 —— 原实现的内外边界直接等于行星轨道位置。
  if (spec.bodies.length >= 2) {
    const rng = new SeededRng(hashString(`${spec.star.name}:belt`));
    const orbits = spec.bodies.map((b) => b.orbit).sort((a, b) => a - b);
    // 用最外两个轨道的中间那条缝（真实恒星系里小行星带通常在火星/木星之间）
    const gapMid = (orbits[orbits.length - 2] + orbits[orbits.length - 1]) / 2;
    const gapSpan = orbits[orbits.length - 1] - orbits[orbits.length - 2];
    const halfWidth = Math.max(0.35, gapSpan * 0.11);   // 窄：带宽 ≈ 轨道间距的 22%
    const inner = gapMid - halfWidth;
    const outer = gapMid + halfWidth;
    // 点的数量随带宽走（窄带不需要 720 个点，会显得密得像实线）
    const n = Math.round(720 * (halfWidth * 2) / Math.max(1, gapSpan));
    const count = Math.max(80, Math.min(720, n));
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = rng.next() * Math.PI * 2;
      const r = inner + rng.next() * (outer - inner);
      pos[i * 3] = Math.cos(a) * r;
      // 竖向厚度也收窄（原来 ±0.4，在窄带里显得上下一团）
      pos[i * 3 + 1] = (rng.next() - 0.5) * 0.22;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const beltGeo = new THREE.BufferGeometry();
    beltGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const beltMat = new THREE.PointsMaterial({
      color: SYS3D_THEME.belt.color, size: SYS3D_THEME.belt.size, transparent: true, opacity: SYS3D_THEME.belt.opacity,
      // 关掉距离衰减：正交/透视下都保持同样大小的碎石颗粒（这是"带"的质感，不是"星点"）
      sizeAttenuation: false,
      depthWrite: false,
    });
    const belt = new THREE.Points(track(beltGeo), track(beltMat));
    belt.name = 'belt';
    scene.add(belt);
    beltMesh = belt;    // E5：降到最低档时整条带子关掉（它是纯装饰、点最多）
  }

  // ── 背景星空（C 古观星台）：1700 颗暖白星点，亮度按幂律分布（多数暗、少数亮）。
  // 星云在 C 版明确关掉（nebula 0）—— 观星台是干净的夜空，不要彩色烟雾。
  const srng = new SeededRng(hashString(`${spec.star.name}:stars`));
  const starN = SYS3D_THEME.stars.count;
  const starPos = new Float32Array(starN * 3);
  const starCol = new Float32Array(starN * 3);
  const tmpCol = new THREE.Color();
  for (let i = 0; i < starN; i++) {
    const r = 900 + srng.next() * 700;
    const t = srng.next() * Math.PI * 2;
    const ph = Math.acos(2 * srng.next() - 1);
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(t);
    starPos[i * 3 + 1] = r * Math.cos(ph);
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(t);
    const b = 0.2 + 0.8 * Math.pow(srng.next(), 2.4);
    tmpCol.setHSL(0.09 + srng.next() * 0.06, 0.3 * srng.next(), b * 0.8);
    starCol[i * 3] = tmpCol.r;
    starCol[i * 3 + 1] = tmpCol.g;
    starCol[i * 3 + 2] = tmpCol.b;
  }
  const bgGeo = new THREE.BufferGeometry();
  bgGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  bgGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const bgMat = new THREE.PointsMaterial({
    // sizeAttenuation: false —— 星点固定像素大小（远景星场不该因为远近变大变小）
    size: SYS3D_THEME.stars.size, sizeAttenuation: false, vertexColors: true,
    transparent: true, opacity: SYS3D_THEME.stars.opacity, depthWrite: false,
  });
  const bgStars = new THREE.Points(track(bgGeo), track(bgMat));
  bgStars.renderOrder = -80;
  scene.add(bgStars);

  // ── 第二层星点（第 2 步）：少量更亮、略大的星（冷白/暖白交替）——星场有主次，不是均匀噪点 ──
  const brightN = SYS3D_THEME.stars.brightCount;
  const brPos = new Float32Array(brightN * 3);
  const brCol = new Float32Array(brightN * 3);
  for (let i = 0; i < brightN; i++) {
    const r = 950 + srng.next() * 650;
    const t = srng.next() * Math.PI * 2;
    const ph = Math.acos(2 * srng.next() - 1);
    brPos[i * 3] = r * Math.sin(ph) * Math.cos(t);
    brPos[i * 3 + 1] = r * Math.cos(ph);
    brPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(t);
    const b = 0.62 + srng.next() * 0.38;
    if (srng.next() < 0.55) tmpCol.setHSL(0.08 + srng.next() * 0.05, 0.30, b * 0.92);
    else tmpCol.setHSL(0.58 + srng.next() * 0.06, 0.22, b * 0.9);
    brCol[i * 3] = tmpCol.r;
    brCol[i * 3 + 1] = tmpCol.g;
    brCol[i * 3 + 2] = tmpCol.b;
  }
  const brGeo = new THREE.BufferGeometry();
  brGeo.setAttribute('position', new THREE.BufferAttribute(brPos, 3));
  brGeo.setAttribute('color', new THREE.BufferAttribute(brCol, 3));
  const brMat = new THREE.PointsMaterial({
    size: SYS3D_THEME.stars.brightSize, sizeAttenuation: false, vertexColors: true,
    transparent: true, opacity: SYS3D_THEME.stars.brightOpacity, depthWrite: false,
  });
  const brightStars = new THREE.Points(track(brGeo), track(brMat));
  brightStars.renderOrder = -79;
  scene.add(brightStars);

  // ── 极淡暖尘（第 2 步）：三块低饱和远尘，把纯黑底压出一点厚度（不是彩色星云） ──
  (SYS3D_THEME.dust || []).forEach((d, i) => {
    const mat = new THREE.SpriteMaterial({
      map: track(makeNebulaTexture(hashString(`dust:${spec.star.name}:${i}`))),
      color: new THREE.Color(d.color),
      transparent: true,
      opacity: d.opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    const sp = new THREE.Sprite(track(mat));
    sp.position.set(d.dir[0], d.dir[1], d.dir[2]).normalize().multiplyScalar(1200);
    sp.scale.setScalar(d.scale);
    sp.renderOrder = -90;
    scene.add(sp);
  });

  projectVec.v = new THREE.Vector3();
  stats.geometries = renderer.info.memory.geometries;
  stats.textures = renderer.info.memory.textures;
  stats.labels = labels.length;
  // 验收判据（2026-11-25）：“每颗行星都要有大气”= 壳层数必须等于行星数。
  // 以前 3D 里一颗都没有 —— 用户说的"很多行星根本没有大气"就是这个。
  // 卫星的大气单独计数（薄一档，判据 A2 用），别混进行星那一栏。
  stats.moonAtmospheres = moonAtmoMats.length;
  stats.atmospheres = atmoMats.length - moonAtmoMats.length;
  stats.planets = spec.bodies.filter((b) => b.kind === 'planet').length;
  stats.moons = spec.bodies.reduce((n, b) => n + b.moons.length, 0);
  stats.clouds = cloudMeshes.length;
  stats.rings = ringCount;
  stats.ringShadows = ringShadowCount;
  // 2027-01-02 非恒星天体：彗尾数 + 各形态计数（真机演练读数）
  stats.cometTails = cometTailCount;
  stats.forms = {};
  for (const k of ['planet', 'dwarf', 'asteroid', 'comet', 'nebula', 'cluster', 'station']) {
    stats.forms[k] = spec.bodies.filter((b) => b.kind === k).length;
  }
  // E5：初始就在最高档（不预设降档 —— 用户机器够快就不该看到任何变化）
  stats.quality = { level: qualityLevel, pixelRatio: renderer ? renderer.getPixelRatio() : null, avgFrameMs: 0 };
}

// ===== DOM 铭牌（2027-01-02 第 1 步重做：势力牌匾，照 Stellaris 群星参考图一/三/四） =====
const BOTTOM_BAR_H = 50;
const LABEL_SAFE_TOP = 8;
// 无主星系 / 太空标记的中性铜（与 C 古观星台的黄铜轨道同一色系）
const NEUTRAL_ACCENT = '#c8a35a';
// 默认全景机位：距离余量 + 俯角（水平/垂直分量，约 24.5°）—— buildScene 与 setCam('fit') 共用一份
const CAM_FIT_MARGIN = 1.12;
const CAM_ELEV = 0.42;
const CAM_FRONT = 0.92;

/**
 * 牌匾主色（左缘色条 + 徽记）：
 *   · 天体（行星/卫星/空间站）：全系共用的势力色（spec.faction.color）；无主 = 中性铜
 *   · 部队：卡片自己的势力色（factionColor）> 类型色（opts.tint）
 *   · 太空标记：opts.tint（铜）
 * 徽记不再按单颗行星的贴图主色走（旧版是“彩色六边形”＝调试标签）：势力色是暗画面里唯一的识别色。
 */
function labelAccent(opts) {
  const o = opts || {};
  if (o.tint) return o.tint;
  const fc = props.spec && props.spec.faction && props.spec.faction.color;
  return fc || NEUTRAL_ACCENT;
}

/**
 * 为一个天体 / 太空实体建牌匾（左缘势力色条 + 徽记 + 名称 + 选中才显的类别副标）：
 *   · kind: 'star' | 'planet' | 'station' | 'moon' | 'fleet' | 'marker'
 *   · star：恒星牌匾（2027-01-02 改回有底板的牌匾 + 太阳星芒徽记；旧图五式纯文字在亮光晕上几乎看不见）
 *   · opts.shape: 'sun'（恒星）| 'crest'（天体势力徽记）| 'flag'（部队）| 'diamond'（太空标记）
 *   · opts.sub 有值时生成 `.sub` 副标（只在选中时显示：`.sys3d-label.sel .sub`）
 */
function addLabel(text, mesh, kind, pri, body, opts) {
  const o = opts || {};
  const el = document.createElement('div');
  el.className = `sys3d-label sys3d-label-${kind}`;
  if (body && body.id) el.dataset.bodyId = body.id;   // 验收探针用：牌 ↔ 天体 id 一一对应
  el.style.setProperty('--sys3d-accent', labelAccent(o));
  {
    const bar = document.createElement('span');
    bar.className = 'sys3d-bar';
    el.appendChild(bar);
    const emblem = document.createElement('span');
    const shape = o.shape || (kind === 'marker' ? 'diamond' : kind === 'star' ? 'sun' : 'crest');
    emblem.className = `sys3d-emblem sys3d-emblem-${shape}`;
    const chip = document.createElement('i');
    emblem.appendChild(chip);
    el.appendChild(emblem);
  }
  const nm = document.createElement('span');
  nm.className = 'sys3d-name';
  nm.textContent = text;
  el.appendChild(nm);
  if (o.sub) {
    const sub = document.createElement('span');
    sub.className = 'sub';
    sub.textContent = o.sub;
    el.appendChild(sub);
  }
  // 势力归属（近景 / 选中 / 悬停才显示：远景只留名，参考图一“只标少量天体”）
  if (o.fac) {
    const fac = document.createElement('span');
    fac.className = 'fac';
    fac.textContent = o.fac;
    el.appendChild(fac);
  }
  if (props.spec && props.spec.faction && props.spec.faction.name) {
    el.title = props.spec.faction.name;   // 悬停看归属（观景态无侵入）
  }
  host.value.appendChild(el);
  labels.push({
    el, mesh, kind, pri: pri ?? 3,
    body: body || null,
    size: (body && body.size) || 0.35,
  });
}

/**
 * 标签投影 + 分层避让（每帧一次）：
 *   1) 相机背后 / 画布外 → 不显示；
 *   2) 卫星标签只在近档（相机距原点 < 26）出现（远档太挤，也看不清）；
 *   3) 按 优先级（行星 > 空间站 > 太空实体 > 卫星）→ 距离 排序，
 *      每个标签放在天体正下方（under）：放不进安全区或与已放标签相交 → 宁可不显示。
 * 返回计数给机检：shown / total / overlaps（必须 0）/ clipped（必须 0）。
 */
function layoutLabels() {
  if (!camera || !renderer || !host.value) {
    return { shown: 0, total: labels.length, overlaps: 0, clipped: 0, hidden: labels.length, hiddenByOverlap: 0, hiddenByEdge: 0 };
  }
  const w = host.value.clientWidth || 1;
  const h = host.value.clientHeight || 1;
  const top = LABEL_SAFE_TOP;
  const bottom = h - BOTTOM_BAR_H - 8;
  const camDist = camera.position.length();
  // 近档 = 相机比默认全景距离再近 22%（拉近一档以上）：卫星牌出现、行星牌展开“类别 + 归属”副行；
  // 默认远景只留名（参考图一 ⑤“只标部分天体”）。用相对 fitDist 判定，不随星系大小漂移。
  const nearView = camDist < (fitDist || 36) * 0.78;
  const placed = [];
  let overlaps = 0, clipped = 0, shown = 0, hidden = 0, hiddenByOverlap = 0, hiddenByEdge = 0;
  const pv = new THREE.Vector3();
  const cand = [];
  for (const it of labels) {
    it.el.style.display = 'none';
    pv.setFromMatrixPosition(it.mesh.matrixWorld);
    const dist = Math.max(0.5, pv.distanceTo(camera.position));
    pv.project(camera);
    if (pv.z > 1) { hidden += 1; continue; }
    const x = ((pv.x + 1) / 2) * w;
    const y = ((1 - pv.y) / 2) * h;
    if (x < -40 || x > w + 40 || y < 0 || y > h) { hidden += 1; continue; }
    if (it.kind === 'moon' && !nearView) { hidden += 1; continue; }
    const ppu = h / (2 * Math.tan((camera.fov * Math.PI / 180) / 2) * dist);
    const rpx = it.size * ppu;
    cand.push({ it, x, y, rpx, dist });
  }
  cand.sort((a, b) => (a.it.pri - b.it.pri) || (a.dist - b.dist));
  for (const cnd of cand) {
    const el = cnd.it.el;
    // 清掉内联 display（= 回到 CSS 的 inline-flex）：写成 'block' 会把牌的 flex 布局打掉 →
    // 左色条（flex 子项 width:3px）宽度塌成 0、徽记不再居中（2027-01-02 探针实测）
    el.style.display = '';
    // 2027-01-02 第 3 步：类先翻再量宽（.sel 会放大牌 → 避让必须按放大后的尺寸算，否则互压）
    const sel = !!picked.value && cnd.it.body && picked.value.id === cnd.it.body.id;
    const hov = !!hoveredId && cnd.it.body && hoveredId === cnd.it.body.id;
    el.classList.toggle('near', nearView);
    el.classList.toggle('sel', sel);
    el.classList.toggle('hov', hov && !sel);
    const rw = el.offsetWidth;
    const rh = el.offsetHeight;
    const rx = cnd.x - rw / 2;
    // 牌匾直接贴在天体下缘（旧版 +4px 悬空 + 小竖针，像贴在旁边的调试标签）
    const ry = cnd.y + cnd.rpx + 2;
    const rect = { x: rx, y: ry, w: rw, h: rh };
    if (rect.y < top || rect.y + rect.h > bottom || rect.x < 4 || rect.x + rect.w > w - 4) {
      hiddenByEdge += 1;
      el.style.display = 'none';
      hidden += 1;
      continue;
    }
    let hit = false;
    for (const p of placed) {
      if (rect.x < p.x + p.w && rect.x + rect.w > p.x && rect.y < p.y + p.h && rect.y + rect.h > p.y) { hit = true; break; }
    }
    if (hit) {
      hiddenByOverlap += 1;
      el.style.display = 'none';
      hidden += 1;
      continue;
    }
    placed.push(rect);
    el.style.transform = `translate(${Math.round(rx)}px, ${Math.round(ry)}px)`;
    shown += 1;
    // 判据真值：已上屏标签两两 AABB 必须无交集、且完整在安全区内
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > w || rect.y + rect.h > h) clipped += 1;
    for (const p of placed) {
      if (p === rect) continue;
      if (rect.x < p.x + p.w && rect.x + rect.w > p.x && rect.y < p.y + p.h && rect.y + rect.h > p.y) overlaps += 1;
    }
  }
  return { shown, total: labels.length, overlaps, clipped, hidden, hiddenByOverlap, hiddenByEdge };
}

/** 观景卡 / 编辑卡跟在天体旁边（每帧按投影摆位；夹在画布安全区内） */
function updateCardPositions() {
  const p = picked.value;
  if (!p || !pickedAnchor || !camera || !host.value) return;
  const el = props.editing ? bodyCardEl.value : viewCardEl.value;
  if (!el) return;
  const v = new THREE.Vector3().setFromMatrixPosition(pickedAnchor.matrixWorld).project(camera);
  const w = host.value.clientWidth || 1;
  const h = host.value.clientHeight || 1;
  if (v.z > 1) { el.style.visibility = 'hidden'; return; }
  el.style.visibility = 'visible';
  const sx = ((v.x + 1) / 2) * w;
  const sy = ((1 - v.y) / 2) * h;
  // 卡片摆在天体**侧边**（球半径之外），不压球、不压下方铭牌；右侧放不下就改左侧
  const dist = Math.max(0.5, camera.position.distanceTo(new THREE.Vector3().setFromMatrixPosition(pickedAnchor.matrixWorld)));
  const ppu = h / (2 * Math.tan((camera.fov * Math.PI / 180) / 2) * dist);
  const rpx = (picked.value.size || 0.45) * ppu;
  const cw = el.offsetWidth || 220;
  const ch = el.offsetHeight || 120;
  let x = sx + rpx + 14;
  if (x + cw > w - 12) x = sx - rpx - 14 - cw;
  let y = sy - ch / 2;
  x = Math.max(12, Math.min(w - cw - 12, x));
  y = Math.max(12, Math.min(h - BOTTOM_BAR_H - 10 - ch, y));
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
}

function animate() {
  rafId = 0;
  if (destroyed || !renderer || !scene || !camera) return;
  rafId = requestAnimationFrame(animate);

  const now = performance.now();
  const dt = clockLast ? Math.min(0.05, (now - clockLast) / 1000) : 0.016;
  clockLast = now;
  stats.frames += 1;

  if (!paused.value) {
    for (const o of orbits) {
      o.pivot.rotation.y += o.speed * dt;
      if (o.mesh && o.spin) o.mesh.rotation.y += o.spin * dt;
      if (o.spinObj) o.spinObj.rotation.y += 0.14 * dt;   // 星团点群慢转
      if (o.clouds) o.clouds.rotation.y += 0.33 * dt;   // 云比地表转得快一点
      for (const mp of o.moonPivots) {
        mp.pivot.rotation.y += mp.speed * dt;
        mp.mesh.rotation.y += mp.spin * dt;   // 第三轮：卫星也自转（以前近景是颗不动的球）
      }
    }
    for (const s of starPivots) s.pivot.rotation.y += s.speed * dt;
    if (starMesh) starMesh.rotation.y += dt * 0.035;   // 恒星表面颗粒慢转（约 3 分钟一圈）
    for (const m of beamMats) m.rotation += dt * 1.15;  // 脉冲星双极光束扫动
    for (const s of spinExtras) s.obj.rotation.z += dt * s.speed;   // 黑洞吸积盘自转
    // 日冕慢转：静止的放射光针看着像贴纸，转起来才是"被风吹的光"（0.02 rad/s ≈ 5 分钟一圈）
    for (const m of coronaMats) m.rotation += dt * 0.02;
  }
  controls.update();
  renderer.render(scene, camera);
  // three 的 info.memory 只在**渲染时**记账：构景刚结束读到的是 0，必须每帧同步一次，
  // 否则面板显示"0 geo / 0 tex"，验收也没法判断资源到底有没有真的分配/释放。
  stats.geometries = renderer.info.memory.geometries;
  stats.textures = renderer.info.memory.textures;

  // 标签投影 + 分层避让（互压=0、被裁=0 的机检来源）
  const lm = layoutLabels();
  stats.labelLayout = lm;
  updateCardPositions();

  framesSinceStamp += 1;
  if (now - lastFpsStamp >= 500) {
    if (fpsEl.value) fpsEl.value.textContent = `${Math.round((framesSinceStamp * 1000) / (now - lastFpsStamp))} fps`;
    lastFpsStamp = now;
    framesSinceStamp = 0;
  }

  // E5：每 45 帧评一次档（窗口太短会被一次 GC 误伤，太长则用户已经卡了半天）
  qualityAccumMs += dt * 1000;
  qualityAccumN += 1;
  if (qualityAccumN >= 45) {
    qualityAvgMs = qualityAccumMs / qualityAccumN;
    qualityAccumMs = 0;
    qualityAccumN = 0;
    const next = nextQualityLevel(qualityLevel, qualityAvgMs);
    if (next !== qualityLevel) {
      qualityLevel = next;
      applyQuality();
    }
  }
}

function startLoop() {
  if (rafId || destroyed || !renderer) return;
  clockLast = 0;
  lastFpsStamp = performance.now();
  framesSinceStamp = 0;
  animate();
}

/**
 * 重建场景（2026-12-29 · G2 单系 3D 收尾）：
 * 数据改了（＋天体 / 删除天体 / 设为卫星 / 拖轨道）→ 父组件改完 store 后调它，
 * 按新的 `spec` 重新布景；镜头位置与注视点原样保留（否则每改一次视角就跳回默认）。
 * 定时器 / 事件 / 资源归零仍走 disposeAll() 那一套（复用同一条清理路径）。
 */
async function rebuild() {
  if (destroyed || !renderer || !camera || !controls) return false;
  pendingRestore = { pos: camera.position.clone(), target: controls.target.clone() };
  disposeAll();
  await init();
  return true;
}

function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function disposeAll() {
  stopLoop();
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', resize);
  document.removeEventListener('visibilitychange', onVisibility);
  if (renderer?.domElement) renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
  for (const l of labels) l.el.remove();
  labels.length = 0;
  orbits.length = 0;
  bodyHandles.clear();
  // E1：点选清单与选中态一起清（否则重开 3D 会拿到已 dispose 的 mesh）
  pickables.length = 0;
  spacePickables.length = 0;
  pickedAnchor = null;
  picked.value = null;
  hoveredId = null;
  if (host.value) host.value.style.cursor = '';
  stats.labelLayout = null;
  raycaster = null;
  // E3/E5：伴星 pivot 与降档状态也归零（重开 3D 从最高档开始）
  starPivots.length = 0;
  atmoMats.length = 0;
  moonAtmoMats.length = 0;
  coronaMats.length = 0;
  cloudMeshes.length = 0;
  ringCount = 0;
  ringShadowCount = 0;
  cometTailCount = 0;
  atmoScale = 1;
  beltMesh = null;
  starMesh = null;
  beamMats.length = 0;
  spinExtras.length = 0;
  qualityLevel = 'high';
  qualityAvgMs = 0;
  qualityAccumMs = 0;
  qualityAccumN = 0;
  qualityBadge.value = '';

  try { controls?.dispose(); } catch { /* 上下文已丢失时可能抛 */ }

  if (scene) {
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mat = o.material;
      if (Array.isArray(mat)) mat.forEach((m) => m && m.dispose());
      else if (mat) mat.dispose();
    });
  }
  for (const d of disposable) {
    try { d.dispose(); } catch { /* 材质与列表可能各 dispose 一次，重复调用无害 */ }
  }
  disposable.length = 0;

  if (renderer) {
    // 记"遍历 dispose 之后"的计数：验收判据就是这两个数归零
    stats.memoryAtDispose = {
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    };
    renderer.dispose();
    if (typeof renderer.forceContextLoss === 'function') renderer.forceContextLoss();
    renderer.domElement?.remove();
  }
  renderer = null;
  scene = null;
  camera = null;
  controls = null;
  projectVec.v = null;
  if (fpsEl.value) fpsEl.value.textContent = '-- fps';
}

async function init() {
  try {
    // 动态 import：首屏 bundle 不含 three（构建产物检查见 docs/agents-archive/views.md）
    THREE = await import('three');
    const mod = await import('three/examples/jsm/controls/OrbitControls.js');
    if (destroyed) return;
    OrbitControlsCtor = mod.OrbitControls;
    // E1：点选用的射线检测器（只建一个，每帧不重建）
    raycaster = new THREE.Raycaster();

    const canvas = document.createElement('canvas');
    canvas.className = 'sys3d-canvas';
    canvas.setAttribute('data-testid', 'system-3d-canvas');
    host.value.appendChild(canvas);

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        // 🔴 2026-11-25 改成 true（用户：“这版锯齿感非常强，但是完全没有像素游戏的美感，
        //    只让人觉得模糊”）。
        //
        // 原值是 false —— 那是 2026-10-28 按"低配观感"定的，理由是省 GPU。
        // 但**单星系内部是近景主视图**（不是星域那种远景总览），
        // 行星球面、轨道细线、字母标签全是高对比边缘，关掉 MSAA 后：
        //   · 球面轮廓出现台阶（用户说的"锯齿感"）
        //   · 细轨道线（1px）在斜向被采样成断续的点（用户说的"模糊"）
        // 这两件事同时发生 —— 就是"又锯齿又模糊"。
        //
        // 代价：MSAA 4x 大约多 20~30% 的 GPU（本机实测帧耗 0.4ms → 0.5ms，可忽略）。
        // 低配兜底仍在：`qualityLevel` 自动降档会先把 pixelRatioCap 降下来。
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch (e) {
      error.value = `当前环境无法创建 WebGL 上下文（${e && e.message ? e.message : '未知原因'}）。3D 观景需要开启硬件加速。`;
      stats.error = error.value;
      return;
    }
    // 像素比上限 1.5 → 2：高分屏上 1.5 会让细线落在半像素上，反而更糊。
    // （自动降档仍会在帧耗超标时把它压回去）
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = false;
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

    buildScene();
    resize();
    status.value = '';
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    startLoop();
    // 2026-12-29（G2）：rebuild() 重建后把镜头摆回原位（不跳相机）
    if (pendingRestore && camera && controls) {
      camera.position.copy(pendingRestore.pos);
      controls.target.copy(pendingRestore.target);
      controls.update();
      pendingRestore = null;
    }
  } catch (e) {
    error.value = `3D 模块加载失败：${e && e.message ? e.message : String(e)}`;
    stats.error = error.value;
  }
}

onMounted(init);

onBeforeUnmount(() => {
  destroyed = true;
  disposeAll();
});

/** 验收/测试入口：读运行期统计（关闭后仍可读，因为对象在父组件手里） */
function getStats() {
  return { ...stats, memoryAtDispose: stats.memoryAtDispose ? { ...stats.memoryAtDispose } : null };
}

// ===== 验收 / 排障口（2026-11-25）=====
//
// 为什么要把这几个函数暴露出来：观感件（大气边缘光）**只能在画出来的像素上验**，
// 而 headless 下相机位置每次都不同 —— 没有"把镜头对到这颗行星上"的入口，
// 截图判据就只能靠运气（行星可能在恒星背面、可能被标签压住）。
// 这三个都**不写数据、不改视图状态**，与 `paused` / `getStats` 同一条性质。

/** 缩放：mult > 1 拉近（相机到目标的距离 ÷ mult），夹在 OrbitControls 的上下限里 */
function zoomTo(mult) {
  if (!camera || !controls) return false;
  const k = Number(mult);
  if (!Number.isFinite(k) || k <= 0) return false;
  const off = camera.position.clone().sub(controls.target);
  const dist = Math.max(controls.minDistance, Math.min(controls.maxDistance, off.length() / k));
  camera.position.copy(controls.target).add(off.setLength(dist));
  controls.update();
  return true;
}

/**
 * 把镜头对到某颗行星（验收截图用）。
 * ⚠️ 行星在公转 —— 不暂停的话下一帧就跑出画面，调用方先按 P（`paused`）。
 * @param {string} id body.id
 * @param {number} [distMul] 相机距离 = 行星半径 × distMul（默认 3.2，行星约占屏高 1/3）
 */
function focusBody(id, distMul = 3.2) {
  if (!camera || !controls) return false;
  const hit = pickables.find((p) => p.body.id === id);
  if (!hit) return false;
  const target = new THREE.Vector3();
  hit.mesh.getWorldPosition(target);
  controls.target.copy(target);
  const dist = Math.max(controls.minDistance, hit.body.size * Math.max(1.2, distMul));
  const dir = new THREE.Vector3(0.62, 0.42, 1).normalize().multiplyScalar(dist);
  camera.position.copy(target).add(dir);
  controls.update();
  return true;
}

/** 踢一帧（headless 下 rAF 可能挂住：场景换了但画面没刷 → 截图 0 像素差） */
function tick() {
  if (!renderer || !scene || !camera) return false;
  try { controls?.update(); } catch { /* 上下文丢失时忽略 */ }
  renderer.render(scene, camera);
  return true;
}

/** 世界坐标 → 屏幕像素（含画布在页面里的偏移与 devicePixelRatio，截图上直接能采） */
function projectRect(worldCenter, worldRadius) {
  const el = renderer?.domElement;
  if (!el || !camera) return null;
  // 🔴 必须先强制刷新相机矩阵：`controls.update()` 里只有 `lookAt()` 会改朝向，
  //    而它内部那次 `updateWorldMatrix` 是在**设新四元数之前**跑的 —— 于是
  //    `matrixWorld` 会停在"新位置 + 旧朝向"，`matrixWorldInverse` 更是上一次渲染的。
  //    不刷新就投影，会得到"行星明明在画面正中，算出来却在左上角"这种假数字
  //    （2026-11-25 第一版判据就是这么错的：B/C 两条全红，其实是采样点偏了 400px）。
  camera.updateMatrixWorld(true);
  const w = el.clientWidth || 1;
  const h = el.clientHeight || 1;
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const p0 = worldCenter.clone().project(camera);
  const p1 = worldCenter.clone().add(right.multiplyScalar(worldRadius)).project(camera);
  const rect = el.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return {
    // canvas 内的 CSS 像素
    cx: ((p0.x + 1) / 2) * w,
    cy: ((1 - p0.y) / 2) * h,
    r: Math.hypot(((p1.x - p0.x) / 2) * w, ((p1.y - p0.y) / 2) * h),
    // 换算到"整页截图"的像素（截图是 devicePixelRatio 倍）
    pageCx: (rect.left + ((p0.x + 1) / 2) * w) * dpr,
    pageCy: (rect.top + ((1 - p0.y) / 2) * h) * dpr,
    pageR: Math.hypot(((p1.x - p0.x) / 2) * w, ((p1.y - p0.y) / 2) * h) * dpr,
    dpr,
  };
}

/**
 * 某颗行星在屏幕上的位置/半径 —— **验收判据用**：像素采样得知道往哪儿采。
 * 行星在公转，所以要采样就得先 `paused = true`（或先 focusBody 再立刻拍）。
 */
function bodyScreenRect(id) {
  const hit = pickables.find((p) => p.body.id === id);
  if (!hit) return null;
  const center = new THREE.Vector3();
  hit.mesh.getWorldPosition(center);
  return projectRect(center, hit.body.size);
}

/**
 * 2027-01-02 非恒星天体：天体「径向外侧」在屏幕上的单位方向（page 像素坐标，y 向下）。
 * 彗尾这类「背离恒星」的观感判据要它：直接投影世界径向方向（不是拿恒星屏幕位置反推 ——
 * 聚焦天体时恒星可能在相机背后，project() 会反号）。只读，不改任何状态。
 * @param {string} id body.id
 * @returns {{ux:number, uy:number}|null}
 */
function bodyOutwardScreenDir(id) {
  const hit = pickables.find((p) => p.body && p.body.id === id);
  if (!hit || !camera) return null;
  const c = new THREE.Vector3();
  hit.mesh.getWorldPosition(c);
  const rr = Math.hypot(c.x, c.z) || 1;
  const p0 = c.clone().project(camera);
  const p1 = c.clone().add(new THREE.Vector3(c.x / rr, 0, c.z / rr)).project(camera);
  const dx = p1.x - p0.x;
  const dy = -(p1.y - p0.y);
  const len = Math.hypot(dx, dy) || 1;
  return { ux: dx / len, uy: dy / len };
}

/** 恒星在屏幕上的位置/半径（同上；日冕/临边昏暗的判据要它） */
function starScreenRect() {
  return projectRect(new THREE.Vector3(0, 0, 0), props.spec.star.radius);
}

/** 验收口：列出天体（id/name/kind）—— 截图脚本要挑一颗行星聚焦，不该去猜 spec 的结构 */
function listBodies() {
  return pickables.map((p) => ({
    id: p.body.id, name: p.body.name, kind: p.body.kind, form: p.body.form || '',
    ring: !!p.body.ring, size: p.body.size,
  }));
}

/**
 * 大气强度总系数（**验收的反向探针**用）：0 = 全关，1 = 正常。
 * 判据是"关掉之后行星轮廓外那圈亮度必须掉下来"—— 没有这个口就没法证明
 * 截图里那圈光真的是大气壳层画的，而不是背景星云碰巧亮在那里。
 *
 * @param {number} k 0~2
 * @param {string} [onlyId] 只改这一颗（天体 id）。**验收必须用它**：
 *   画面里还有别的行星/卫星，全局关掉会让它们的轮廓也一起变，判据就成了假红
 *   （2026-11-25 第二轮，卫星刚加上就把判据 C 顶红了）。
 */
function setAtmosphereScale(k, onlyId) {
  const v = Number(k);
  const scale = Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : 1;
  const target = onlyId ? String(onlyId) : '';
  for (const m of atmoMats) {
    if (target && m.userData.bodyId !== target) continue;
    m.uniforms.uStrength.value = (m.userData.baseStrength || 0) * scale;
  }
  if (!target) {
    atmoScale = scale;
    stats.atmoScale = atmoScale;
  }
  return scale;
}

/**
 * 日冕强度总系数（同样是**验收的反向探针**）：0 = 关掉光针，1 = 正常。
 * 判据是"关掉之后，恒星周围那一圈的**角向变异系数**必须掉下来"——
 * 没有这个口就没法证明截图里那些放射光针是日冕画的，而不是星云/背景星碰巧排成那样。
 */
function setCoronaScale(k) {
  const v = Number(k);
  const s = Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : 1;
  for (const m of coronaMats) m.opacity = (m.userData.baseOpacity || 0) * s;
  stats.coronaScale = s;
  return s;
}

/**
 * 定机位（2026-12-31 · 真机 A/B 同机位对照用）：
 *   fit  默认全景（初始取景距离 fitDist、俯角约 36°）
 *   near 聚焦第一颗行星（3.2× 半径，等同旧 focusBody）
 *   far  退远（1.22× 距离、更高俯角）
 *   side 低视角贴近轨道面（看相位与黄铜轨道线）
 * 只读/只动相机，不写数据；调用方先暂停公转（同相位）。
 */
function setCam(name) {
  if (!camera || !controls) return false;
  const d = fitDist || 60;
  if (name === 'near') {
    const p = pickables.find((x) => x.body && x.body.kind === 'planet');
    return p ? focusBody(p.body.id, 3.2) : false;
  }
  controls.target.set(0, 0, 0);
  if (name === 'far') camera.position.set(0, d * 0.8, d * 1.22);
  else if (name === 'side') camera.position.set(0, d * 0.16, d * 1.02);
  else camera.position.set(0, d * CAM_ELEV, d * CAM_FRONT);
  controls.update();
  return true;
}

function setPaused(v) {
  paused.value = !!v;
}

function clearPicked() {
  picked.value = null;
}

defineExpose({
  getStats, paused, zoomTo, focusBody, tick, setAtmosphereScale, setCoronaScale,
  bodyScreenRect, bodyOutwardScreenDir, starScreenRect, listBodies, rebuild,
  setCam, setPaused, clearPicked, layoutLabels,
});
</script>

<style scoped>
/* C 古观星台 × 甲·夜幕版（2026-12-31）：画布永远是深空；亮色主题只把“壳”换浅色纸面 */
.sys3d {
  position: absolute;
  inset: 0;
  z-index: 40;
  background: var(--ui-space-bg);
  overflow: hidden;
  font-family: "Source Han Serif SC", "Noto Serif SC", "PingFang SC", "Microsoft YaHei", serif;
}
.sys3d-host { position: absolute; inset: 0; }
.sys3d-host :deep(canvas.sys3d-canvas) { display: block; width: 100%; height: 100%; }
.sys3d-vignette {
  position: absolute; inset: 0; z-index: 2; pointer-events: none;
  background: radial-gradient(ellipse at 50% 42%, transparent 46%, color-mix(in srgb, var(--ui-space-bg) 88%, transparent) 100%);
}

/* ===== 底栏：计数 / 名牌 / 操作提示 ===== */
.sys3d-bottombar {
  position: absolute; left: 0; right: 0; bottom: 0; height: 50px; z-index: 30;
  display: flex; align-items: center; gap: 10px; padding: 0 14px;
  background: color-mix(in srgb, var(--ui-card) 82%, transparent);
  border-top: 1px solid var(--ui-border);
  backdrop-filter: blur(6px);
  pointer-events: none;
}
.sys3d-counts { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.sys3d-hint { margin-left: auto; font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.sys3d-nameplate {
  position: absolute;
  left: 50%;
  bottom: 6px;
  transform: translateX(-50%);
  text-align: center;
  pointer-events: none;
}
.sys3d-nameplate-name {
  font-size: 20px; font-weight: 600; letter-spacing: 0.12em; color: var(--ui-foreground);
  white-space: nowrap;
}
.sys3d-nameplate-name::before,
.sys3d-nameplate-name::after {
  content: "◆"; font-size: 12px; color: var(--ui-primary); margin: 0 8px; vertical-align: 2px;
}
.sys3d-nameplate-sector {
  margin-top: 2px; font-size: 12px; font-style: italic;
  letter-spacing: 0.22em; color: var(--ui-muted-foreground);
}
.sys3d-fps {
  position: absolute; top: 10px; right: 16px; z-index: 28;
  font: 12px/1 ui-monospace, Consolas, monospace;
  padding: 3px 7px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-card) 76%, transparent);
  color: var(--ui-muted-foreground);
  pointer-events: none;
}
.sys3d-close {
  position: absolute; right: 16px; bottom: 62px;
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--ui-card) 88%, transparent);
  color: var(--ui-foreground);
  font-size: 12px;
  cursor: pointer;
}
.sys3d-close:hover { background: var(--ui-accent); }
.sys3d-status {
  position: absolute; left: 50%; bottom: 62px; z-index: 50;
  transform: translateX(-50%);
  padding: 3px 12px;
  border-radius: 999px;
  border: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-popover) 92%, transparent);
  font-size: 12px; color: var(--ui-foreground);
  box-shadow: var(--shadow-lg);
  pointer-events: none;
}

/* ===== 空态 ===== */
.sys3d-empty {
  position: absolute; left: 50%; top: 48%; transform: translate(-50%, -50%); z-index: 32;
  text-align: center; padding: 12px 20px; border-radius: var(--radius-lg);
  border: 1px dashed var(--ui-border);
  background: color-mix(in srgb, var(--ui-card) 72%, transparent);
  color: var(--ui-muted-foreground); font-size: 13px;
  pointer-events: none;
}
.sys3d-empty-big { font-size: 15px; color: var(--ui-foreground); letter-spacing: 0.06em; margin-bottom: 4px; }

/* ===== 观景轻卡（非编辑态单击天体） ===== */
.sys3d-viewcard {
  position: absolute; left: 0; top: 0; z-index: 40;
  min-width: 212px; max-width: 252px;
  padding: 10px 12px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-card) 92%, transparent);
  backdrop-filter: blur(8px);
  box-shadow: var(--shadow-lg);
  color: var(--ui-card-foreground);
  font-size: 12px;
}
.sys3d-vc-head { display: flex; align-items: center; gap: 8px; }
.sys3d-vc-dot { width: 11px; height: 11px; border-radius: 50%; flex: none; box-shadow: 0 0 0 3px color-mix(in srgb, var(--ui-foreground) 10%, transparent); }
.sys3d-vc-name { font-size: 15px; font-weight: 600; color: var(--ui-card-foreground); white-space: nowrap; }
.sys3d-vc-sub { font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.sys3d-vc-close { margin-left: auto; color: var(--ui-muted-foreground); }
.sys3d-vc-close:hover { color: var(--ui-foreground); }
.sys3d-vc-actions { display: flex; gap: 8px; margin-top: 10px; }
.sys3d-vc-actions > * { flex: 1; justify-content: center; }
.sys3d-vc-edit { display: flex; align-items: center; gap: 8px; margin-top: 9px; color: var(--ui-muted-foreground); }
.sys3d-vc-edit select {
  flex: 1;
  background: var(--ui-field); color: var(--ui-foreground);
  border: 1px solid var(--ui-input); border-radius: var(--radius-sm);
  padding: 2px 6px; font-size: 12px;
}

/* E5（2026-10-29）：自动降档提示（只在真的降了才出现） */
.sys3d-quality {
  position: absolute;
  left: 16px;
  top: 10px;
  z-index: 28;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--ui-warning);
  background: color-mix(in srgb, var(--ui-warning) 20%, var(--ui-card));
  color: var(--ui-warning);
  font-size: 12px;
  pointer-events: none;
}

.sys3d-error {
  position: absolute; inset: 0; z-index: 60;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
  background: var(--ui-background);
  color: var(--ui-foreground);
  text-align: center;
  padding: 24px;
}
.sys3d-error-title { font-size: 15px; font-weight: 600; color: var(--ui-destructive); }
.sys3d-error-body { font-size: 12px; color: var(--ui-muted-foreground); max-width: 420px; line-height: 1.7; }
.sys3d-error button {
  margin-top: 6px; padding: 6px 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md); background: var(--ui-secondary); color: var(--ui-foreground); cursor: pointer;
}
</style>

<style>
/* 标签是运行时 append 到 host 的 DOM，scoped 选不到 → 用非 scoped 的全局类名（前缀唯一）
 * 2027-01-02 第 1 步重做：势力牌匾（照 Stellaris 群星参考图一/三/四）——
 *   左缘势力色条（--sys3d-accent）+ 势力徽记（crest）+ 深色内底 + 细亮边 + 浅色名字；
 *   去掉旧版牌顶小竖针；亮色主题下仍是夜幕深牌（--ui-space-* 两主题同值，用户 2027-01-01 拍板）。 */
.sys3d-label {
  position: absolute;
  top: 0;
  left: 0;
  display: inline-flex;
  align-items: stretch;
  height: 22px;
  border-radius: 3px;
  background: var(--ui-space-plate);
  border: 1px solid var(--ui-space-plate-line);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--ui-space-bg) 80%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--ui-space-ink) 8%, transparent);
  color: var(--ui-space-ink);
  font-family: var(--ui-font-sans);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  pointer-events: none;
  will-change: transform;
}
/* 左缘势力色条：全牌唯一的高饱和色（无主 = 中性铜） */
.sys3d-bar {
  flex: none;
  width: 3px;
  align-self: stretch;
  background: var(--sys3d-accent, var(--ui-primary));
  box-shadow: 0 0 6px color-mix(in srgb, var(--sys3d-accent, var(--ui-primary)) 70%, transparent);
}
.sys3d-emblem {
  width: 11px;
  height: 11px;
  flex: none;
  align-self: center;
  margin: 0 5px 0 5px;
  display: inline-block;
  filter: drop-shadow(0 0 2px color-mix(in srgb, var(--sys3d-accent, var(--ui-primary)) 60%, transparent));
}
.sys3d-emblem i { display: block; width: 100%; height: 100%; background: var(--sys3d-accent, var(--ui-primary)); }
/* 势力徽记 = 六角盾（crest） */
.sys3d-emblem-crest i { clip-path: polygon(50% 0, 96% 16%, 86% 70%, 50% 100%, 14% 70%, 4% 16%); }
.sys3d-emblem-sun i { clip-path: polygon(50% 0, 60% 40%, 100% 50%, 60% 60%, 50% 100%, 40% 60%, 0 50%, 40% 40%); }
.sys3d-emblem-diamond i { clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%); }
.sys3d-emblem-flag i { clip-path: polygon(0 0, 100% 30%, 0 64%, 0 100%, 22% 100%, 22% 0); }
.sys3d-name {
  align-self: center;
  padding: 0 8px 0 0;
  font-weight: 500;
  letter-spacing: 0.04em;
}
.sys3d-label .sub,
.sys3d-label .fac {
  display: none;
  align-self: center;
  font-size: 12px;
  color: var(--ui-space-ink-dim);
  letter-spacing: 0.06em;
  padding: 0 7px 0 6px;
  margin-left: -2px;
  border-left: 1px solid color-mix(in srgb, var(--ui-space-plate-line) 65%, transparent);
}
.sys3d-label .fac {
  color: color-mix(in srgb, var(--sys3d-accent, var(--ui-primary)) 62%, var(--ui-space-ink));
  padding-left: 6px;
}
/* 第 3 步交互收口：近景显类别/归属；选中牌放大；悬停高亮（远景只留名） */
.sys3d-label.near .sub, .sys3d-label.near .fac,
.sys3d-label.sel .sub, .sys3d-label.sel .fac { display: inline; }
.sys3d-label.sel {
  height: 25px;
  font-size: 13px;
  border-color: var(--sys3d-accent, var(--ui-primary));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--sys3d-accent, var(--ui-primary)) 55%, transparent),
    0 2px 8px color-mix(in srgb, var(--ui-space-bg) 80%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--ui-space-ink) 10%, transparent);
}
.sys3d-label.sel .sys3d-emblem { width: 12px; height: 12px; }
.sys3d-label.sel .sys3d-bar { width: 4px; }
.sys3d-label.hov {
  border-color: color-mix(in srgb, var(--sys3d-accent, var(--ui-primary)) 80%, var(--ui-space-ink) 20%);
  background: color-mix(in srgb, var(--ui-space-plate) 88%, var(--ui-space-ink) 12%);
  box-shadow: 0 0 10px color-mix(in srgb, var(--sys3d-accent, var(--ui-primary)) 45%, transparent),
    0 1px 4px color-mix(in srgb, var(--ui-space-bg) 80%, transparent);
}
/* 恒星牌匾（2027-01-02 改：与行星同款牌匾 + 太阳星芒徽记，比行星牌大一号衬线字；
 * 旧版图五式纯文字贴在亮光晕上几乎看不见 → 用户反馈“恒星本身为什么没有标签”） */
.sys3d-label-star {
  height: 25px;
  border-color: color-mix(in srgb, var(--ui-space-plate-line) 75%, var(--sys3d-accent, var(--ui-primary)) 25%);
  background: var(--ui-space-plate);
  font-family: var(--ui-font-serif);
  font-size: 15px;
  letter-spacing: 0.12em;
}
.sys3d-label-star .sys3d-name { padding: 0 10px 0 0; font-weight: 600; letter-spacing: inherit; }
.sys3d-label-star .sys3d-emblem { width: 12px; height: 12px; }
.sys3d-label-star.sel { height: 27px; font-size: 15px; }
/* 卫星：弱化小牌（小一号、半透明底、无左色条） */
.sys3d-label-moon {
  height: 18px;
  opacity: 0.84;
  background: color-mix(in srgb, var(--ui-space-plate) 72%, transparent);
  border-color: color-mix(in srgb, var(--ui-space-plate-line) 55%, transparent);
  box-shadow: none;
  font-size: 12px;
}
.sys3d-label-moon .sys3d-bar { display: none; }
.sys3d-label-moon .sys3d-emblem { width: 8px; height: 8px; margin: 0 4px 0 6px; filter: none; opacity: 0.8; }
.sys3d-label-moon .sys3d-name { padding-right: 6px; font-weight: 400; }
/* 部队：旗色牌（底色/边框掺势力色；无势力回落类型色） */
.sys3d-label-fleet {
  border-color: color-mix(in srgb, var(--sys3d-accent, var(--ui-primary)) 55%, var(--ui-space-plate-line));
  background: color-mix(in srgb, var(--ui-space-plate) 88%, var(--sys3d-accent, var(--ui-primary)) 12%);
}
.sys3d-label-fleet .sys3d-name { font-weight: 600; }
/* 太空标记：小菱形牌（弱一档，不抢天体） */
.sys3d-label-marker {
  height: 18px;
  background: color-mix(in srgb, var(--ui-space-plate) 72%, transparent);
  border-color: color-mix(in srgb, var(--ui-space-plate-line) 55%, transparent);
  box-shadow: none;
  font-size: 12px;
  color: var(--ui-space-ink-dim);
}
.sys3d-label-marker .sys3d-bar { width: 2px; opacity: 0.6; }
.sys3d-label-marker .sys3d-emblem { width: 8px; height: 8px; margin: 0 4px 0 5px; filter: none; opacity: 0.8; }
.sys3d-label-marker .sys3d-name { padding-right: 6px; font-weight: 400; }

/* 编辑态行星球卡（原 sys3d-card，C 口径：跟在天体旁边的浮卡） */
.sys3d-card {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 40;
  width: 252px;
  max-height: calc(100% - 70px);
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--ui-card) 94%, transparent);
  backdrop-filter: blur(8px);
  color: var(--ui-card-foreground);
  font-size: 12px;
  box-shadow: var(--shadow-lg);
}
.sys3d-card-head { display: flex; align-items: center; gap: 8px; }
.sys3d-card-head strong { font-size: 15px; color: var(--ui-card-foreground); }
.sys3d-card-sub { color: var(--ui-muted-foreground); font-size: 12px; }
.sys3d-card-x {
  margin-left: auto;
  border: none; background: transparent; color: var(--ui-muted-foreground);
  cursor: pointer; display: inline-flex; padding: 0 2px;
}
.sys3d-card-row { display: flex; align-items: center; gap: 8px; color: var(--ui-muted-foreground); }
.sys3d-card-row select {
  flex: 1;
  background: var(--ui-field); color: var(--ui-foreground);
  border: 1px solid var(--ui-input); border-radius: var(--radius-sm);
  padding: 2px 6px; font-size: 12px;
}
.sys3d-color {
  width: 26px; height: 20px;
  padding: 0; border: 1px solid var(--ui-input); border-radius: var(--radius-sm);
  background: transparent; cursor: pointer;
}
.sys3d-preset-name {
  flex: 1; min-width: 0;
  background: var(--ui-field); color: var(--ui-foreground);
  border: 1px solid var(--ui-input); border-radius: var(--radius-sm);
  padding: 2px 6px; font-size: 12px;
}
.sys3d-preset-save {
  border: 1px solid var(--ui-border); border-radius: var(--radius-sm);
  background: var(--ui-secondary); color: var(--ui-foreground);
  padding: 3px 8px; font-size: 12px; cursor: pointer; white-space: nowrap;
}
.sys3d-preset-save:hover { background: var(--ui-accent); }
.sys3d-preset-save:disabled { opacity: 0.42; cursor: not-allowed; }
/* “存为类别”独占一行：它和“存为配色”是两个去处（项目 vs 本机），别挤在同一行的按钮组里 */
.sys3d-class-save { flex: 1; }
.sys3d-card-go {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  border: 1px solid var(--ui-primary);
  background: var(--ui-primary);
  color: var(--ui-primary-foreground); border-radius: var(--radius-sm);
  padding: 5px 10px; font-size: 12px; cursor: pointer;
}
.sys3d-card-go:hover { background: color-mix(in srgb, var(--ui-primary) 86%, var(--ui-foreground)); }
.sys3d-card-btns { display: flex; gap: 6px; }
.sys3d-card-btns .sys3d-card-act { flex: 1; justify-content: center; padding: 4px 4px; font-size: 12px; }
.sys3d-card-del { color: var(--ui-destructive); border-color: var(--ui-destructive); }
</style>
