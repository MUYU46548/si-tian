<template>
  <div class="area-landscape-3d" data-testid="area-landscape-3d">
    <div class="landscape-bar">
      <div class="landscape-title">
        <Icon name="mountain" :size="15"/>
        <span>{{ areaNode?.name || '区域' }} — 3D 地表</span>
        <span class="landscape-stat" data-testid="landscape-stat">{{ statText }}</span>
      </div>
      <div class="landscape-controls">
        <label class="landscape-field" title="地形细节倍率（在行星裁切底子上局部细化，不写回行星）">
          <span>细节</span>
          <input type="range" min="1" max="4" step="1" v-model.number="detailFactor"
                 data-testid="landscape-detail"/>
        </label>
        <label class="landscape-field" title="林地的茂密程度">
          <span>林地</span>
          <input type="range" min="0" max="200" step="10" v-model.number="forestDensity"
                 data-testid="landscape-forest"/>
        </label>
        <Button variant="ghost" size="xs" class="landscape-btn" :class="{ active: showWater }"
                data-testid="landscape-water" @click="showWater = !showWater"
                title="显示或隐藏水系"><Icon name="droplet" :size="13"/> 水系</Button>
        <Button variant="ghost" size="xs" class="landscape-btn" :class="{ active: brushOn }"
                data-testid="landscape-brush" @click="toggleBrush"
                title="抬起或压低地形：左键涂抹，右键旋转，中键缩放"><Icon name="pencil" :size="13"/> 地形笔刷</Button>
        <Button variant="ghost" size="xs" class="landscape-btn" data-testid="landscape-back" @click="$emit('close')"
                title="回到 2D 城市图，已画的内容原样保留"><Icon name="map" :size="13"/> 返回 2D</Button>
      </div>
    </div>
    <div v-if="brushOn" class="landscape-brush-bar" data-testid="landscape-brush-bar">
      <Button v-for="t in BRUSH_TOOL_LIST" :key="t.id" variant="ghost" size="xs" class="landscape-btn"
              :class="{ active: brushTool === t.id }" :data-testid="'brush-tool-' + t.id"
              @click="brushTool = t.id">{{ t.label }}</Button>
      <label class="landscape-field"><span>半径</span>
        <input type="range" min="12" max="80" step="4" v-model.number="brushRadius" data-testid="brush-radius"/>
      </label>
      <label class="landscape-field"><span>强度</span>
        <input type="range" min="4" max="40" step="2" v-model.number="brushStrength" data-testid="brush-strength"/>
      </label>
      <Button variant="ghost" size="xs" class="landscape-btn" :disabled="!brushUndoable" data-testid="brush-undo" @click="undoBrush">↶ 撤销</Button>
      <Button variant="ghost" size="xs" class="landscape-btn" :disabled="!brushRedoable" data-testid="brush-redo" @click="redoBrush">↷ 重做</Button>
      <span class="landscape-hint" data-testid="brush-hint">左键涂抹 · 右键旋转 · 中键缩放</span>
    </div>
    <div ref="host" class="landscape-host" data-testid="landscape-canvas-host"></div>
    <div v-if="error" class="landscape-error" data-testid="landscape-error">{{ error }}</div>
  </div>
</template>

<script setup>
/**
 * AreaLandscape3D.vue —— 区域地图的 3D 地表形态（只读预览，不改变任何项目数据）
 *
 * 数据源与 2D 城市图完全同源：store.mapData[planetId].heightmap（行星裁切）。
 * 3D 只是区域的一种呈现形态；关闭即销毁 three 资源，2D 城市底稿与手画对象不受影响。
 *
 * 算法内核自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain, MIT, Copyright (c) 2026 BugMaker)
 * 移植为纯 JS，见 src/renderer/src/utils/landscape/ 各文件头署名与出处。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { Button } from './ui/button';
import { BIOME_COLORS } from '../utils/biomeColors.js';
import { sampleHeightmapRegion, buildTerrainGeometry, heightAtRegion } from '../utils/landscape/terrainGrid.js';
import { refineRegion } from '../utils/landscape/refineRegion.js';
import { generateFloraSites, chunkSites } from '../utils/landscape/floraSites.js';
import { buildTreeGeometry, resolveTreeKind } from '../utils/landscape/treeForms.js';
import { buildGroundCoverGeometry, BIOME_GROUNDCOVER } from '../utils/landscape/groundCover.js';
import { buildFootbridgeGeometry, buildCampGeometry, buildPlatformGeometry, bridgeDeck } from '../utils/landscape/structures.js';
import { findCrossing, crossingClearance } from '../utils/landscape/crossing.js';
import { computeHydrology } from '../utils/landscape/hydrology.js';
import {
  beginStroke, paintStroke, endStroke, pushHistory,
  undo as brushUndo, redo as brushRedo, canUndo as brushCanUndo, canRedo as brushCanRedo,
  resetHistory,
} from '../utils/landscape/terrainBrush.js';
import { biomeKeyFromIndex } from '../utils/heightMath.js';

const props = defineProps({
  areaNode: { type: Object, default: null },
  heightmap: { type: Object, default: null },
});
defineEmits(['close']);

const host = ref(null);
const error = ref('');
const detailFactor = ref(3);
const forestDensity = ref(100);
const showWater = ref(true);
const statText = ref('');

// ===== 地形笔刷（2026-12-24，移植 Terrace Lab LandscapeMapEditor）=====
// 只改当前 3D 会话内的区域高度（不写回行星、不写盘）；历史 64 步同上游
const BRUSH_TOOL_LIST = [
  { id: 'raise', label: '抬升' },
  { id: 'lower', label: '降低' },
  { id: 'smooth', label: '平滑' },
  { id: 'flatten', label: '压平' },
];
const brushOn = ref(false);
const brushTool = ref('raise');
const brushRadius = ref(28);
const brushStrength = ref(16);
const brushUndoable = ref(false);
const brushRedoable = ref(false);
const brushHist = resetHistory({ entries: [], cursor: 0 });
let brushStroke = null;
let brushPainting = false;
let brushLastTs = 0;
let canvasEl = null;
let terrainMesh = null;
let raycaster = null;
let ndcVec = null;

let THREE = null;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let resizeObs = null;
let raf = 0;
let destroyed = false;
let paused = false;
let region = null;
let lastHydro = null;
let lastCrossing = null;
function crossingSite() {
  if (lastCrossing) return lastCrossing;
  if (!region || !lastHydro) return null;
  lastCrossing = findCrossing(region, lastHydro, { verticalScale: VERTICAL_SCALE });
  return lastCrossing;
}
let terrainGroup = null;
let forestGroup = null;
let groundGroup = null;
let crossingGroup = null;
let crossingCount = 0;
let waterGroup = null;
let chunks = [];
let lastEye = { x: Infinity, y: Infinity, z: Infinity };
const DETAIL_RANGE = 620; // 覆盖默认视角（约 500 单位），远处才退 LOD2
const SHADOW_MARGIN = 6;
// 垂直夸张：真实底图区域高差只有 10 单位左右（480 单位宽），1:1 看不出山脊，按地形图惯例放大
const VERTICAL_SCALE = 1.8;

function colorOf(hex) {
  return new THREE.Color(hex);
}

function seedOf(node) {
  const s = String((node && node.id) || (node && node.name) || 'city');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 999999 + 1;
}

function disposeObject(obj) {
  if (!obj) return;
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) m.dispose();
    }
  });
  if (obj.parent) obj.parent.remove(obj);
}

function buildTerrain() {
  disposeObject(terrainGroup);
  terrainGroup = new THREE.Group();
  scene.add(terrainGroup);
  if (!props.heightmap) return;
  const center = props.areaNode?.coordinate || null;
  const coarse = sampleHeightmapRegion(props.heightmap, center, { cols: 34, rows: 34 });
  if (!coarse) { error.value = '没有可用的地形高度数据'; return; }
  // 局部细化：复用司天唯一重采样口 + Terrace Lab 山脊细节，不写回行星
  const refined = refineRegion(coarse, {
    factor: detailFactor.value, detail: 3.5, seed: seedOf(props.areaNode),
  });
  region = refined.region;
  const hydro = computeHydrology(region, { thermal: 2, runoff: 50 });
  lastHydro = hydro;
  lastCrossing = null;
  // 工作高度 = 下切后的地形：region.h 指向同一数组，笔刷直接改它（绝不回写行星）
  region = { ...region, h: hydro.elevation };
  resetHistory(brushHist);
  refreshBrushButtons();
  // 用下切后的高度铺地形（河道是真实地形，不是贴上去的蓝线）
  const geoData = buildTerrainGeometry(region, { elevationScale: VERTICAL_SCALE, shade: true });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(geoData.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(geoData.colors, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(geoData.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(geoData.indices, 1));
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.name = 'landscape-terrain';
  terrainMesh = mesh;
  terrainGroup.add(mesh);
  buildWater(hydro);
  buildForest();
  buildGroundCover();
  buildCrossing();
  updateStat();
}

function buildWater(hydro) {
  disposeObject(waterGroup);
  waterGroup = new THREE.Group();
  scene.add(waterGroup);
  if (!region || !showWater.value) return;
  const span = region.spacing;
  const x0 = region.originX;
  const z0 = region.originY;
  const mat = new THREE.MeshPhongMaterial({
    color: colorOf(BIOME_COLORS.ocean),
    transparent: true, opacity: 0.72, shininess: 60,
    side: THREE.DoubleSide, depthWrite: false,
  });
  waterGroup.userData.mat = mat;
  // 🔴 司天海陆以 biome 编码为准（BIOME_KEYS[0]='ocean'），不是 h<=SEA_LEVEL=20：
  //    真实底图里 82.5% 的格 h<=20 但 biome=5（低地热带季节林），若铺满 y=0 海平面，
  //    就会与 h=20 的陆地共面 z-fighting 成满屏黄蓝条纹。2D cropPlanetTerrain 同样只看 biome。
  const seaPos = [], seaIdx = [], riverPos = [], riverIdx = [];
  let sv = 0, rv = 0;
  for (let r = 0; r < region.rows - 1; r++) {
    for (let c = 0; c < region.cols - 1; c++) {
      const k = r * region.cols + c;
      const x = x0 + c * span, z = z0 + r * span;
      const e3d = (hydro.elevation[k] - region.seaLevel) * VERTICAL_SCALE;
      const b = region.biome ? region.biome[k] : -1;
      if (b === 0) {
        const y = e3d + 0.3; // 贴在海格地形上方，避免同面闪烁
        seaPos.push(x, y, z, x + span, y, z, x, y, z + span, x + span, y, z + span);
        seaIdx.push(sv, sv + 2, sv + 1, sv + 1, sv + 2, sv + 3);
        sv += 4;
      } else if (hydro.surface) {
        // 抬升河湖：surface 高于下切后地面的陆地格（抄 Terrace Lab surface 语义）
        const y = (hydro.surface[k] - region.seaLevel) * VERTICAL_SCALE;
        if (y <= e3d + 0.05 || y <= 0.2) continue;
        riverPos.push(x, y, z, x + span, y, z, x, y, z + span, x + span, y, z + span);
        riverIdx.push(rv, rv + 2, rv + 1, rv + 1, rv + 2, rv + 3);
        rv += 4;
      }
    }
  }
  for (const [pos, idx] of [[seaPos, seaIdx], [riverPos, riverIdx]]) {
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    waterGroup.add(new THREE.Mesh(g, mat.clone()));
  }
}

function buildForest() {
  disposeObject(forestGroup);
  forestGroup = new THREE.Group();
  scene.add(forestGroup);
  chunks = [];
  if (!region || forestDensity.value <= 0) { updateStat(); return; }
  const sites = generateFloraSites(region, {
    seed: seedOf(props.areaNode),
    density: forestDensity.value / 100,
    minSpacing: 8.9, // 世界单位恒定：细化后不因 spacing 变小而让树爆量
    elevationScale: VERTICAL_SCALE,
  });
  // 河湖水面格不长树；桥面/引道/营地平台按上游 clearance 清空（同 LandscapeCrossing.clearance）
  const hydro = lastHydro;
  const cr = crossingSite();
  const drySites = sites.filter((s) => {
    // 上游 RandomLandscapeFlora：乔木净空 <2.5（留树冠余量）
    if (cr && crossingClearance(cr, s.x, s.z) < 2.5) return false;
    if (hydro && hydro.surface) {
      const c = Math.max(0, Math.min(region.cols - 1, Math.round((s.x - region.originX) / region.spacing)));
      const r = Math.max(0, Math.min(region.rows - 1, Math.round((s.z - region.originY) / region.spacing)));
      const k = r * region.cols + c;
      if (hydro.surface[k] > hydro.elevation[k] + 0.05 && hydro.surface[k] > region.seaLevel + 0.2) return false;
    }
    return true;
  });
  const groups = chunkSites(drySites, 48);
  // 树种几何（移植 Terrace Lab TreeForms/Plants）：按物种分组实例化，
  // 详细 LOD0 / 远景 LOD2（同一份几何缓存跨 chunk 复用，关闭组件时统一释放）
  const dummy = new THREE.Object3D();
  for (const ch of groups) {
    const byKind = new Map();
    for (const s of ch.sites) {
      const k = resolveTreeKind(s.species);
      if (!byKind.has(k)) byKind.set(k, []);
      byKind.get(k).push(s);
    }
    const detail = new THREE.Group();
    const far = new THREE.Group();
    for (const [kind, list] of byKind) {
      // 近景用 LOD1（团块树冠+枝干，~1k 三角/株，比 LOD0 省 8 倍）；远景 LOD2（~150 三角）
      const detailMesh = new THREE.InstancedMesh(treeGeometry(kind, 1), treeMaterial(), list.length);
      const farMesh = new THREE.InstancedMesh(treeGeometry(kind, 2), treeMaterial(), list.length);
      list.forEach((s, i) => {
        const sc = s.scale;
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        detailMesh.setMatrixAt(i, dummy.matrix);
        farMesh.setMatrixAt(i, dummy.matrix);
      });
      detailMesh.instanceMatrix.needsUpdate = true;
      farMesh.instanceMatrix.needsUpdate = true;
      detail.add(detailMesh);
      far.add(farMesh);
    }
    forestGroup.add(detail, far);
    chunks.push({ cx: ch.cx, cz: ch.cz, detail, far, detailed: true, count: ch.sites.length });
  }
  lastEye = { x: Infinity, y: Infinity, z: Infinity };
  updateStat();
}

// 树形几何缓存：key = kind|lod
const treeGeoCache = new Map();
function treeGeometry(kind, lod) {
  const key = kind + '|' + lod;
  if (!treeGeoCache.has(key)) {
    const data = buildTreeGeometry(kind, { seed: seedOf(props.areaNode) ^ 0x51ed, lod });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    treeGeoCache.set(key, g);
  }
  return treeGeoCache.get(key);
}
let treeMat = null;
function treeMaterial() {
  if (!treeMat) {
    treeMat = new THREE.MeshLambertMaterial({
      vertexColors: true, side: THREE.DoubleSide, flatShading: true,
    });
  }
  return treeMat;
}

// ── 地被层（移植 GroundCover.gd 9 种）：按群系组合撒在陆地格，只随林地滑块缩放 ──
const groundGeoCache = new Map();
let groundChunks = [];
let groundCount = 0;
function groundGeometry(kind) {
  if (!groundGeoCache.has(kind)) {
    const data = buildGroundCoverGeometry(kind);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    groundGeoCache.set(kind, g);
  }
  return groundGeoCache.get(kind);
}
function hashCell(a, b, s) {
  let x = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function buildGroundCover() {
  disposeObject(groundGroup);
  groundGroup = new THREE.Group();
  scene.add(groundGroup);
  groundChunks = [];
  groundCount = 0;
  if (!region || forestDensity.value <= 0) return;
  const hydro = lastHydro;
  const cr = crossingSite();
  const hRegion = hydro ? { ...region, h: hydro.elevation } : region;
  const chance = 0.42 * (forestDensity.value / 100);
  const buckets = new Map();
  for (let r = 0; r < region.rows - 1; r++) {
    for (let c = 0; c < region.cols - 1; c++) {
      const k = r * region.cols + c;
      const b = region.biome ? region.biome[k] : -1;
      if (b === 0 || b < 0) continue;
      const pool = BIOME_GROUNDCOVER[biomeKeyFromIndex(b)];
      if (!pool || !pool.length) continue;
      if (hydro && hydro.surface && hydro.surface[k] > hydro.elevation[k] + 0.05
        && hydro.surface[k] > region.seaLevel + 0.2) continue;
      if (hashCell(r, c, 7) > chance) continue;
      const kind = pool[Math.floor(hashCell(r, c, 11) * pool.length) % pool.length];
      const x = region.originX + (c + hashCell(r, c, 13)) * region.spacing;
      const z = region.originY + (r + hashCell(r, c, 17)) * region.spacing;
      if (cr && crossingClearance(cr, x, z) < 0.65) continue;
      const y = (heightAtRegion(hRegion, x, z) - region.seaLevel) * VERTICAL_SCALE;
      const ck = Math.floor(x / 48) + ',' + Math.floor(z / 48);
      if (!buckets.has(ck)) buckets.set(ck, []);
      buckets.get(ck).push({
        x, y, z, kind,
        scale: 2.2 + 1.4 * hashCell(r, c, 19),
        rot: hashCell(r, c, 23) * Math.PI * 2,
      });
    }
  }
  const dummy = new THREE.Object3D();
  for (const [ck, list] of buckets) {
    groundCount += list.length;
    const byKind = new Map();
    for (const s of list) {
      if (!byKind.has(s.kind)) byKind.set(s.kind, []);
      byKind.get(s.kind).push(s);
    }
    const g = new THREE.Group();
    for (const [kind, items] of byKind) {
      const mesh = new THREE.InstancedMesh(groundGeometry(kind), treeMaterial(), items.length);
      items.forEach((s, i) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.rot, 0);
        dummy.scale.set(s.scale, s.scale, s.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      g.add(mesh);
    }
    g.visible = false;
    groundGroup.add(g);
    const [bx, bz] = ck.split(',').map(Number);
    groundChunks.push({ key: ck, cx: (bx + 0.5) * 48, cz: (bz + 0.5) * 48, group: g, visible: false });
  }
  updateStat();
}

// ===== 地形笔刷交互 =====
function refreshBrushButtons() {
  brushUndoable.value = brushCanUndo(brushHist);
  brushRedoable.value = brushCanRedo(brushHist);
}

function toggleBrush() {
  brushOn.value = !brushOn.value;
  if (!brushOn.value && brushPainting) finishBrushStrokeSafe();
  if (controls && THREE && THREE.MOUSE) {
    controls.mouseButtons.LEFT = brushOn.value ? null : THREE.MOUSE.ROTATE;
  }
}

function raycastTerrain(ev) {
  if (!terrainMesh || !camera || !raycaster || !canvasEl) return null;
  const rect = canvasEl.getBoundingClientRect();
  ndcVec.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndcVec, camera);
  const hits = raycaster.intersectObject(terrainMesh, false);
  return hits.length ? hits[0] : null;
}

function onBrushDown(ev) {
  if (!brushOn.value || ev.button !== 0 || !region) return;
  const hit = raycastTerrain(ev);
  if (!hit) return;
  ev.preventDefault();
  brushPainting = true;
  brushLastTs = performance.now();
  brushStroke = beginStroke(region, hit.point.x, hit.point.z);
  if (canvasEl.setPointerCapture) {
    try { canvasEl.setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
  }
  paintAt(hit, 0.016);
}

function paintAt(hit, delta) {
  if (!brushPainting || !brushStroke || !region) return;
  const changed = paintStroke(region.h, region, brushStroke, {
    wx: hit.point.x, wz: hit.point.z, tool: brushTool.value,
    radius: brushRadius.value, strength: brushStrength.value, delta,
  });
  if (changed) updateTerrainMeshOnly();
}

function onBrushMove(ev) {
  if (!brushPainting) return;
  const now = performance.now();
  const delta = Math.min(0.05, Math.max(0.001, (now - brushLastTs) / 1000));
  brushLastTs = now;
  const hit = raycastTerrain(ev);
  if (hit) paintAt(hit, delta);
}

function finishBrushStrokeSafe() {
  if (!brushPainting || !region) { brushPainting = false; return; }
  brushPainting = false;
  const patch = endStroke(region.h, brushStroke);
  brushStroke = null;
  if (!patch) return;
  pushHistory(brushHist, patch);
  refreshBrushButtons();
  rebuildAfterBrush();
}

function onBrushUp(ev) {
  if (!brushPainting) return;
  finishBrushStrokeSafe();
  if (canvasEl && canvasEl.releasePointerCapture) {
    try { canvasEl.releasePointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
  }
}

function updateTerrainMeshOnly() {
  if (!region || !terrainMesh || !THREE) return;
  const geoData = buildTerrainGeometry(region, { elevationScale: VERTICAL_SCALE, shade: true });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(geoData.positions, 3));
  g.setAttribute('color', new THREE.BufferAttribute(geoData.colors, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(geoData.normals, 3));
  g.setIndex(new THREE.BufferAttribute(geoData.indices, 1));
  terrainMesh.geometry.dispose();
  terrainMesh.geometry = g;
}

function rebuildAfterBrush() {
  // 笔画结束：水/树/地被/桥与营地跟随新地形重建（同上游「笔画结束重刷植被与渡口」）
  if (!region) return;
  lastCrossing = null;
  buildWater(lastHydro);
  buildForest();
  buildGroundCover();
  buildCrossing();
  updateStat();
}

function undoBrush() {
  if (!region || !brushCanUndo(brushHist)) return;
  brushUndo(brushHist, region.h);
  refreshBrushButtons();
  updateTerrainMeshOnly();
  rebuildAfterBrush();
}

function redoBrush() {
  if (!region || !brushCanRedo(brushHist)) return;
  brushRedo(brushHist, region.h);
  refreshBrushButtons();
  updateTerrainMeshOnly();
  rebuildAfterBrush();
}

// ── 木桥与营地（移植 LandscapeCrossing.gd；搜索规则搬到司天 heightmap + hydrology）──
const structureGeoCache = new Map();
function structureGeometry(key, make) {
  if (!structureGeoCache.has(key)) {
    const data = make();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    structureGeoCache.set(key, g);
  }
  return structureGeoCache.get(key);
}

function buildCrossing() {
  disposeObject(crossingGroup);
  crossingGroup = new THREE.Group();
  scene.add(crossingGroup);
  crossingCount = 0;
  if (!region || !lastHydro) { updateStat(); return; }
  const cr = crossingSite();
  if (!cr) { updateStat(); return; }
  // 桥：局部 x 沿两岸连线；span/9.5 只缩放 x（同上游 Basis(span/9.5, UP, BACK)）
  const bridge = new THREE.Mesh(structureGeometry('bridge', () => buildFootbridgeGeometry()), treeMaterial());
  bridge.scale.set(cr.span / 9.5, 1, 1);
  bridge.position.set((cr.ax + cr.bx) / 2, (cr.ay + cr.by) / 2 - (bridgeDeck(4.75) - 0.03), (cr.az + cr.bz) / 2);
  crossingGroup.add(bridge);
  // 两个营地：木平台 + 帐篷/火堆（同上游 camp()）
  for (const [index, camp] of [cr.campA, cr.campB].entries()) {
    const deck = new THREE.Mesh(structureGeometry('platform', () => buildPlatformGeometry()), treeMaterial());
    deck.position.set(camp.x, camp.y, camp.z);
    crossingGroup.add(deck);
    const props = new THREE.Mesh(structureGeometry('camp', () => buildCampGeometry()), treeMaterial());
    props.position.set(camp.x, camp.y, camp.z);
    props.rotation.y = index === 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    crossingGroup.add(props);
  }
  crossingCount = 1;
  updateStat();
}

function updateStat() {
  const n = chunks.reduce((s, c) => s + c.count, 0);
  // 标来源（暮雨要求能看出数据来自哪）：行星裁切底子 + 独立局部细化，不写回行星
  statText.value = region
    ? `${n} 株林地 · ${groundCount} 簇地被${crossingCount ? ' · 木桥+营地' : ''} · 细节 ×${detailFactor.value} · ${region.cols}×${region.rows}（来自行星裁切）`
    : '无地形数据';
}

function updateLod() {
  if (!camera || !chunks.length) return;
  const e = camera.position;
  if (Math.hypot(e.x - lastEye.x, e.y - lastEye.y, e.z - lastEye.z) < 1.0) return;
  lastEye = { x: e.x, y: e.y, z: e.z };
  for (const ch of chunks) {
    const d = Math.hypot(e.x - ch.cx, e.y, e.z - ch.cz);
    // 滞回 6m，避免相机在临界距离反复切换（抄 Terrace Lab TreeChunk.update）
    const wantDetail = d < DETAIL_RANGE + (ch.detailed ? SHADOW_MARGIN : -SHADOW_MARGIN);
    if (wantDetail !== ch.detailed) {
      ch.detailed = wantDetail;
      ch.detail.visible = wantDetail;
      ch.far.visible = !wantDetail;
    }
  }
  // 地被只在近景显示（远景看不见草，省掉大量实例）
  for (const g of groundChunks) {
    const d = Math.hypot(e.x - g.cx, e.y, e.z - g.cz);
    const want = d < DETAIL_RANGE + (g.visible ? SHADOW_MARGIN : -SHADOW_MARGIN);
    if (want !== g.visible) {
      g.visible = want;
      g.group.visible = want;
    }
  }
}

function resize() {
  if (!host.value || !renderer || !camera) return;
  const w = Math.max(1, host.value.clientWidth);
  const h = Math.max(1, host.value.clientHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function onVisibility() {
  paused = document.hidden;
  if (!paused) startLoop();
}

function startLoop() {
  if (destroyed || raf) return;
  const tick = () => {
    raf = 0;
    if (destroyed || paused) return;
    if (controls) controls.update();
    updateLod();
    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

function disposeAll() {
  if (raf) { cancelAnimationFrame(raf); raf = 0; }
  if (resizeObs) { resizeObs.disconnect(); resizeObs = null; }
  if (canvasEl) {
    canvasEl.removeEventListener('pointerdown', onBrushDown);
    canvasEl.removeEventListener('pointermove', onBrushMove);
    canvasEl.removeEventListener('pointerup', onBrushUp);
    canvasEl.removeEventListener('pointercancel', onBrushUp);
    canvasEl = null;
  }
  terrainMesh = null;
  lastCrossing = null;
  raycaster = null;
  ndcVec = null;
  brushPainting = false;
  brushStroke = null;
  if (controls) { controls.dispose(); controls = null; }
  for (const g of [terrainGroup, forestGroup, groundGroup, crossingGroup, waterGroup]) disposeObject(g);
  for (const g of treeGeoCache.values()) g.dispose();
  treeGeoCache.clear();
  for (const g of groundGeoCache.values()) g.dispose();
  groundGeoCache.clear();
  for (const g of structureGeoCache.values()) g.dispose();
  structureGeoCache.clear();
  groundChunks = [];
  crossingCount = 0;
  if (treeMat) { treeMat.dispose(); treeMat = null; }
  terrainGroup = forestGroup = waterGroup = groundGroup = crossingGroup = null;
  chunks = [];
  if (renderer) {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer = null;
  }
  scene = null;
  camera = null;
}

async function init() {
  try {
    THREE = await import('three');
    const mod = await import('three/examples/jsm/controls/OrbitControls.js');
    if (destroyed) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'landscape-canvas';
    canvas.setAttribute('data-testid', 'landscape-canvas');
    host.value.appendChild(canvas);
    canvasEl = canvas;
    raycaster = new THREE.Raycaster();
    ndcVec = new THREE.Vector2();
    canvas.addEventListener('pointerdown', onBrushDown);
    canvas.addEventListener('pointermove', onBrushMove);
    canvas.addEventListener('pointerup', onBrushUp);
    canvas.addEventListener('pointercancel', onBrushUp);
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    if ('outputEncoding' in renderer) renderer.outputEncoding = THREE.sRGBEncoding;
    if ('toneMapping' in renderer) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
    }
    scene = new THREE.Scene();
    scene.background = colorOf('#dfeaf0');
    camera = new THREE.PerspectiveCamera(45, 1, 0.1, 20000);
    controls = new mod.OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.48;
    scene.add(new THREE.HemisphereLight('#eef2f7', '#b6ada0', 0.55));
    const sun = new THREE.DirectionalLight('#fff6e2', 1.9);
    sun.position.set(-180, 300, 220);
    scene.add(sun);
    const fill = new THREE.DirectionalLight('#dfe8f2', 0.35);
    fill.position.set(200, 120, -180);
    scene.add(fill);

    buildTerrain();
    const cx = region ? region.originX + (region.cols - 1) * region.spacing / 2 : 0;
    const cz = region ? region.originY + (region.rows - 1) * region.spacing / 2 : 0;
    const span = region ? (region.cols - 1) * region.spacing : 400;
    controls.target.set(cx, 0, cz);
    camera.position.set(cx + span * 0.62, span * 0.52, cz + span * 0.62);
    controls.update();
    resize();
    if (typeof ResizeObserver !== 'undefined' && host.value) {
      resizeObs = new ResizeObserver(() => resize());
      resizeObs.observe(host.value);
    }
    document.addEventListener('visibilitychange', onVisibility);
    startLoop();
  } catch (e) {
    error.value = `3D 地表加载失败：${(e && e.message) || e}`;
  }
}

onMounted(init);
onBeforeUnmount(() => { destroyed = true; disposeAll(); });

watch(forestDensity, () => { if (scene && region) { buildForest(); buildGroundCover(); } });
watch(detailFactor, () => { if (scene && props.heightmap) buildTerrain(); });
watch(showWater, () => { if (scene && region) buildWater(lastHydro); });
</script>

<style scoped>
.area-landscape-3d {
  position: absolute;
  inset: 0;
  z-index: 90;
  background: var(--ui-background);
  display: flex;
  flex-direction: column;
  color: var(--ui-foreground);
}
.landscape-bar {
  flex: none;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 14px;
  background: var(--ui-card);
  border-bottom: 1px solid var(--ui-border);
}
.landscape-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-foreground);
  min-width: 0;
  white-space: nowrap;
}
.landscape-stat {
  font-size: 12px; font-weight: 400; color: var(--ui-muted-foreground);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 340px;
}
.landscape-controls { display: flex; align-items: center; gap: 10px; flex: none; }
.landscape-field { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ui-muted-foreground); white-space: nowrap; }
.landscape-field input { width: 96px; accent-color: var(--ui-primary); }
.landscape-btn {
  display: inline-flex; align-items: center; gap: 5px;
  min-height: 28px; min-width: 64px; padding: 4px 10px;
  border: 1px solid var(--ui-border); border-radius: var(--radius-sm);
  background: var(--ui-field); color: var(--ui-foreground); font-size: 12px; cursor: pointer;
}
.landscape-btn:hover { background: var(--ui-accent); }
.landscape-btn.active { background: var(--ui-row-explicit); border-color: var(--ui-primary); color: var(--ui-primary); }
.landscape-btn:disabled { opacity: 0.45; cursor: default; }
.landscape-brush-bar {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 6px 14px;
  background: var(--ui-card);
  border-bottom: 1px solid var(--ui-border);
}
.landscape-hint { font-size: 12px; color: var(--ui-muted-foreground); }
.landscape-host { flex: 1; min-height: 0; position: relative; }
.landscape-canvas { display: block; width: 100%; height: 100%; }
.landscape-error {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  padding: 12px 18px; background: color-mix(in srgb, var(--ui-destructive) 12%, var(--ui-card));
  color: var(--ui-destructive);
  border: 1px solid var(--ui-destructive); border-radius: var(--radius-md); font-size: 13px;
}
</style>
