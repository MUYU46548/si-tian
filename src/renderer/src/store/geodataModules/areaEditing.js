// store/geodataModules/areaEditing.js — 区域地图编辑数据（区域多边形/道路/标记/文本）
// ctx: { execute, scheduleAutoSave }
import { ref } from 'vue';
// 内存编辑闸门：区域参考图两条路径不走 execute()，只读态必须同样拦
import { guardWrite } from '../writeGate';
// 城市底稿 id 前缀契约（cityDocToArea.js）：批量写入只替换 `citydoc-` 前缀对象，手画对象保留
import { isCityDocLayer } from '../../utils/cityDocToArea.js';

export function createAreaEditingModule(ctx) {
  const { execute, scheduleAutoSave } = ctx;

  // ===== 区域地图数据（区域多边形） =====
  const areaZones = ref({});

  // ===== 区域地图编辑数据（道路、标记、文本） =====
  const areaRoutes = ref({});
  const areaMarkers = ref({});
  const areaTextLabels = ref({});

  // ===== 参考图底图（P2 多图）=====
  const areaReferenceImages = ref({});

  function addAreaZone(areaId, zone) {
    execute({
      type: 'add-area-zone',
      label: '绘制区域',
      undo: () => {
        areaZones.value[areaId] = areaZones.value[areaId].filter(z => z.id !== zone.id);
      },
      redo: () => {
        if (!areaZones.value[areaId]) areaZones.value[areaId] = [];
        areaZones.value[areaId].push(zone);
      },
    });
    scheduleAutoSave();
  }

  /**
   * 批量写入区域底稿（城市预设）——**一条 undo**。
   * 只替换 `citydoc-` 前缀对象（cityDocToArea 的 id 契约），用户手画的 zone/route/marker/text 原样保留；
   * 重生成 = 整份替换旧的 citydoc 对象（复用同一条 undo，可整体撤销）。
   * 走 execute()（其内部已有写闸门）：只读态自动被拦，不进 MEMORY_WRITE_CALLSITES。
   * @param {string} areaId
   * @param {{zones?:Array, routes?:Array, markers?:Array, texts?:Array}} payload
   * @returns {boolean} 是否执行
   */
  function replaceAreaCityBase(areaId, payload = {}) {
    if (!areaId || !payload) return false;
    const next = {
      zones: Array.isArray(payload.zones) ? payload.zones : [],
      routes: Array.isArray(payload.routes) ? payload.routes : [],
      markers: Array.isArray(payload.markers) ? payload.markers : [],
      texts: Array.isArray(payload.texts) ? payload.texts : [],
    };
    const prev = {
      zones: areaZones.value[areaId] || [],
      routes: areaRoutes.value[areaId] || [],
      markers: areaMarkers.value[areaId] || [],
      texts: areaTextLabels.value[areaId] || [],
    };
    const keepHand = (list) => list.filter((o) => o && !isCityDocLayer(o));
    execute({
      type: 'replace-area-city-base',
      label: '生成城市底稿',
      undo: () => {
        areaZones.value[areaId] = prev.zones;
        areaRoutes.value[areaId] = prev.routes;
        areaMarkers.value[areaId] = prev.markers;
        areaTextLabels.value[areaId] = prev.texts;
      },
      redo: () => {
        areaZones.value[areaId] = keepHand(prev.zones).concat(next.zones);
        areaRoutes.value[areaId] = keepHand(prev.routes).concat(next.routes);
        areaMarkers.value[areaId] = keepHand(prev.markers).concat(next.markers);
        areaTextLabels.value[areaId] = keepHand(prev.texts).concat(next.texts);
      },
    });
    scheduleAutoSave();
    return true;
  }

  function removeAreaZone(areaId, zoneId) {
    if (!areaZones.value[areaId]) return;
    const idx = areaZones.value[areaId].findIndex(z => z.id === zoneId);
    if (idx === -1) return;
    const removed = areaZones.value[areaId][idx];
    execute({
      type: 'remove-area-zone',
      label: '删除区域',
      undo: () => { areaZones.value[areaId].splice(idx, 0, removed); },
      redo: () => { areaZones.value[areaId] = areaZones.value[areaId].filter(z => z.id !== zoneId); },
    });
    scheduleAutoSave();
  }

  function updateAreaZone(areaId, zoneId, updates, oldSnapshot = null) {
    if (!areaZones.value[areaId]) return;
    const zone = areaZones.value[areaId].find(z => z.id === zoneId);
    if (!zone) return;
    const oldState = {};
    if (oldSnapshot) {
      Object.assign(oldState, oldSnapshot);
    } else {
      for (const key of Object.keys(updates)) {
        oldState[key] = Array.isArray(zone[key]) ? zone[key].map(p => ({...p})) : zone[key];
      }
    }
    execute({
      type: 'update-area-zone',
      label: '编辑区域',
      undo: () => { Object.assign(zone, oldState); },
      redo: () => { Object.assign(zone, updates); },
    });
    scheduleAutoSave();
  }

  // ===== 区域地图道路管理 =====
  function addAreaRoute(areaId, route) {
    execute({
      type: 'add-area-route',
      label: '绘制道路',
      undo: () => { areaRoutes.value[areaId] = areaRoutes.value[areaId].filter(r => r.id !== route.id); },
      redo: () => {
        if (!areaRoutes.value[areaId]) areaRoutes.value[areaId] = [];
        areaRoutes.value[areaId].push(route);
      },
    });
    scheduleAutoSave();
  }

  function removeAreaRoute(areaId, routeId) {
    if (!areaRoutes.value[areaId]) return;
    const idx = areaRoutes.value[areaId].findIndex(r => r.id === routeId);
    if (idx === -1) return;
    const removed = areaRoutes.value[areaId][idx];
    execute({
      type: 'remove-area-route',
      label: '删除道路',
      undo: () => { areaRoutes.value[areaId].splice(idx, 0, removed); },
      redo: () => { areaRoutes.value[areaId] = areaRoutes.value[areaId].filter(r => r.id !== routeId); },
    });
    scheduleAutoSave();
  }

  function updateAreaRoute(areaId, routeId, updates, oldSnapshot = null) {
    if (!areaRoutes.value[areaId]) return;
    const route = areaRoutes.value[areaId].find(r => r.id === routeId);
    if (!route) return;
    // oldSnapshot：拖拽控制点时对象已被就地改写 —— 由调用方传拖前快照（口径同 updateAreaZone）；
    // 不传时按 updates 的键从当前值兜底（数组做浅拷贝，防别名）
    const oldState = {};
    if (oldSnapshot) {
      Object.assign(oldState, oldSnapshot);
    } else {
      for (const key of Object.keys(updates || {})) {
        oldState[key] = Array.isArray(route[key]) ? route[key].map(p => ({ ...p })) : route[key];
      }
    }
    execute({
      type: 'update-area-route',
      label: '编辑道路',
      undo: () => { Object.assign(route, oldState); },
      redo: () => { Object.assign(route, updates); },
    });
    scheduleAutoSave();
  }

  // ===== 区域地图标记管理 =====
  function addAreaMarker(areaId, marker) {
    execute({
      type: 'add-area-marker',
      label: '放置标记',
      undo: () => { areaMarkers.value[areaId] = areaMarkers.value[areaId].filter(m => m.id !== marker.id); },
      redo: () => {
        if (!areaMarkers.value[areaId]) areaMarkers.value[areaId] = [];
        areaMarkers.value[areaId].push(marker);
      },
    });
    scheduleAutoSave();
  }

  function removeAreaMarker(areaId, markerId) {
    if (!areaMarkers.value[areaId]) return;
    const idx = areaMarkers.value[areaId].findIndex(m => m.id === markerId);
    if (idx === -1) return;
    const removed = areaMarkers.value[areaId][idx];
    execute({
      type: 'remove-area-marker',
      label: '删除标记',
      undo: () => { areaMarkers.value[areaId].splice(idx, 0, removed); },
      redo: () => { areaMarkers.value[areaId] = areaMarkers.value[areaId].filter(m => m.id !== markerId); },
    });
    scheduleAutoSave();
  }

  function updateAreaMarker(areaId, markerId, updates) {
    if (!areaMarkers.value[areaId]) return;
    const marker = areaMarkers.value[areaId].find(m => m.id === markerId);
    if (!marker) return;
    const oldState = { ...marker };
    execute({
      type: 'update-area-marker',
      label: '编辑标记',
      undo: () => { Object.assign(marker, oldState); },
      redo: () => { Object.assign(marker, updates); },
    });
    scheduleAutoSave();
  }

  // ===== 区域地图文本管理 =====
  function addAreaTextLabel(areaId, label) {
    execute({
      type: 'add-area-text',
      label: '放置文本',
      undo: () => { areaTextLabels.value[areaId] = areaTextLabels.value[areaId].filter(l => l.id !== label.id); },
      redo: () => {
        if (!areaTextLabels.value[areaId]) areaTextLabels.value[areaId] = [];
        areaTextLabels.value[areaId].push(label);
      },
    });
    scheduleAutoSave();
  }

  function removeAreaTextLabel(areaId, labelId) {
    if (!areaTextLabels.value[areaId]) return;
    const idx = areaTextLabels.value[areaId].findIndex(l => l.id === labelId);
    if (idx === -1) return;
    const removed = areaTextLabels.value[areaId][idx];
    execute({
      type: 'remove-area-text',
      label: '删除文本',
      undo: () => { areaTextLabels.value[areaId].splice(idx, 0, removed); },
      redo: () => { areaTextLabels.value[areaId] = areaTextLabels.value[areaId].filter(l => l.id !== labelId); },
    });
    scheduleAutoSave();
  }

  function updateAreaTextLabel(areaId, labelId, updates) {
    if (!areaTextLabels.value[areaId]) return;
    const label = areaTextLabels.value[areaId].find(l => l.id === labelId);
    if (!label) return;
    const oldState = { ...label };
    execute({
      type: 'update-area-text',
      label: '编辑文本',
      undo: () => { Object.assign(label, oldState); },
      redo: () => { Object.assign(label, updates); },
    });
    scheduleAutoSave();
  }

  /**
   * 批量追加地点（标记 + 文字），一条 undo 全有或全无（2026-12-25 问卷 T2=C）。
   * 只追加、不覆盖已有对象；id 由调用方（areaPointsIo.parseAreaPoints）发号，避免撞车。
   */
  function appendAreaPoints(areaId, { markers = [], texts = [], label = '导入地点表' } = {}) {
    const ms = Array.isArray(markers) ? markers : [];
    const ts = Array.isArray(texts) ? texts : [];
    if (!ms.length && !ts.length) return false;
    const oldMarkers = areaMarkers.value[areaId];
    const oldTexts = areaTextLabels.value[areaId];
    execute({
      type: 'append-area-points',
      label,
      undo: () => {
        areaMarkers.value[areaId] = oldMarkers;
        areaTextLabels.value[areaId] = oldTexts;
      },
      redo: () => {
        const prevM = areaMarkers.value[areaId] || [];
        const prevT = areaTextLabels.value[areaId] || [];
        areaMarkers.value[areaId] = prevM.concat(ms);
        areaTextLabels.value[areaId] = prevT.concat(ts);
      },
    });
    scheduleAutoSave();
    return true;
  }

  function updateAreaReferenceImage(areaId, refImage) {
    if (!guardWrite('更新区域参考图').ok) return null;
    if (!areaReferenceImages.value[areaId]) {
      areaReferenceImages.value[areaId] = [];
    }
    const list = areaReferenceImages.value[areaId];
    const idx = list.findIndex(r => r.id === refImage?.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...refImage };
    } else if (refImage?.id) {
      list.push(refImage);
    }
    scheduleAutoSave();
  }

  function removeAreaReferenceImage(areaId, refId) {
    if (!guardWrite('移除区域参考图').ok) return null;
    if (!areaReferenceImages.value[areaId]) return;
    areaReferenceImages.value[areaId] = areaReferenceImages.value[areaId].filter(r => r.id !== refId);
    scheduleAutoSave();
  }

  return {
    areaZones,
    areaRoutes,
    areaMarkers,
    areaTextLabels,
    areaReferenceImages,
    addAreaZone,
    replaceAreaCityBase,
    removeAreaZone,
    updateAreaZone,
    addAreaRoute,
    removeAreaRoute,
    updateAreaRoute,
    addAreaMarker,
    removeAreaMarker,
    updateAreaMarker,
    addAreaTextLabel,
    appendAreaPoints,
    removeAreaTextLabel,
    updateAreaTextLabel,
    updateAreaReferenceImage,
    removeAreaReferenceImage,
  };
}
