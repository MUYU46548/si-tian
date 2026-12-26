/**
 * cityDocToArea.js —— cityDoc（城市预设底稿）→ AreaMap 现有容器（zones/routes/markers/texts）
 *
 * ⚠️ 纯函数模块：无 DOM / 无 store / 无 IPC。只做数据形状转换，不写盘、不进 undo。
 *
 * 定位（2026-12-22 暮雨拍板：城市只是区域底稿的「一种预设」）：
 *   - cityDoc 生成的是**密集城市**底稿（街道场 + Voronoi 街区），适合有城的区域；
 *   - 野外自然 / 空白手画是另外的预设，本模块不碰。
 *   - 转换结果写进 AreaMap 已有的 areaZones/areaRoutes/areaMarkers/areaTextLabels，
 *     复用其 undo / 自动存 / 选命中 / 编辑工具，不另建视图或容器。
 *
 * 形状映射（查自 areaEditing.js / AreaMap.vue 的真实字段，非臆测）：
 *   cityDoc.blocks[].poly [[x,y],...]  → areaZones[].points [{x,y},...]
 *   cityDoc.roads[].pts  [[x,y],...]  → areaRoutes[].points [{x,y},...]
 *   cityDoc.landmarks[]  {x,y,kind}   → areaMarkers[] {x,y,icon,name}
 *   cityDoc.labels[]     {x,y,text}   → areaTexts[]   {x,y,text}
 *
 * 坐标：cityDoc 米制、中心原点、**y 向上**；AreaMap 用全局米制、y 向下。
 *   转换 = 锚点偏移 + y 翻转（与 test_city_anchor_proof.js 的 localToGlobal 同口径）：
 *     gx = anchor.x + lx * scale
 *     gy = anchor.y - ly * scale
 *   anchor 缺省 {0,0}（城市原点即区域原点）；scale 缺省 1。
 *
 * id 前缀：所有产出 id 加 `citydoc-`，避免与用户手画的 `zone_<ts>` / `route_<ts>` 冲突。
 *   重生成时调用方按前缀整批替换（符合 §6.3「整份替换」），不覆盖手画对象。
 */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

export const CITY_DOC_ID_PREFIX = 'citydoc-';

/** 城市局部点 → 全局点（与 anchor proof 的 localToGlobal 同口径） */
export function cityPointToArea(p, anchor = { x: 0, y: 0 }, scale = 1) {
  const lx = Array.isArray(p) ? num(p[0]) : num(p && p.x);
  const ly = Array.isArray(p) ? num(p[1]) : num(p && p.y);
  const ax = num(anchor && anchor.x);
  const ay = num(anchor && anchor.y);
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { x: ax + lx * s, y: ay - ly * s };
}

const toPoints = (pts, anchor, scale) => {
  if (!Array.isArray(pts)) return [];
  return pts.map((p) => cityPointToArea(p, anchor, scale));
};

/** landmark kind → AreaMap 图标名（Icon.vue 内置；未知归 map-pin） */
/** 图标名必须 ∈ canvasIcon.js 的 CANVAS_ICON_PATHS（否则 Canvas 画不出） */
const LANDMARK_ICON = {
  yamen: 'building', temple: 'church', market: 'store', tower: 'castle',
  gate: 'door-open', dock: 'anchor', granary: 'archive', academy: 'home',
  shrine: 'flame', other: 'map-pin',
};

/**
 * 转换整份 cityDoc → 四组 AreaMap 容器数组。
 * @param {object} doc cityDoc
 * @param {{anchor?:{x:number,y:number}, scale?:number, idPrefix?:string}} [opts]
 * @returns {{zones:Array, routes:Array, markers:Array, texts:Array}}
 */
export function cityDocToArea(doc, opts = {}) {
  const anchor = isObj(opts.anchor) ? opts.anchor : { x: 0, y: 0 };
  const scale = Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1;
  const prefix = typeof opts.idPrefix === 'string' ? opts.idPrefix : CITY_DOC_ID_PREFIX;
  const L = (doc && doc.layers) || {};
  const id = (s) => `${prefix}${s}`;

  const zones = (Array.isArray(L.blocks) ? L.blocks : [])
    .filter((b) => Array.isArray(b.poly) && b.poly.length >= 3)
    .map((b, i) => ({
      id: id(b.id || `block-${i}`),
      name: '',
      color: '#d9c39a',
      points: toPoints(b.poly, anchor, scale),
      source: 'citydoc-block',
    }));

  const routes = (Array.isArray(L.roads) ? L.roads : [])
    .filter((r) => Array.isArray(r.pts) && r.pts.length >= 2)
    .map((r, i) => ({
      id: id(r.id || `road-${i}`),
      name: '',
      color: '#b78a52',
      dashed: false,
      points: toPoints(r.pts, anchor, scale),
      source: 'citydoc-road',
      grade: r.grade,
    }));

  const toMarker = (m, i, source) => {
    const p = cityPointToArea([m.x, m.y], anchor, scale);
    return {
      id: id(m.id || `${source}-${i}`),
      x: p.x,
      y: p.y,
      icon: m.icon || LANDMARK_ICON[m.kind] || 'map-pin',
      name: m.name || '',
      source: `citydoc-${source}`,
      ...(m.kind ? { kind: m.kind } : {}),
    };
  };

  const markers = (Array.isArray(L.landmarks) ? L.landmarks : [])
    .filter((m) => Number.isFinite(m.x) && Number.isFinite(m.y))
    .map((m, i) => toMarker(m, i, 'landmark'))
    .concat((Array.isArray(L.pois) ? L.pois : [])
      .filter((m) => Number.isFinite(m.x) && Number.isFinite(m.y))
      .map((m, i) => toMarker(m, i, 'poi')));

  const texts = (Array.isArray(L.labels) ? L.labels : [])
    .filter((l) => Number.isFinite(l.x) && Number.isFinite(l.y))
    .map((l, i) => {
      const p = cityPointToArea([l.x, l.y], anchor, scale);
      return {
        id: id(l.id || `label-${i}`),
        x: p.x,
        y: p.y,
        text: String(l.text || ''),
        source: 'citydoc-label',
        ...(l.kind ? { kind: l.kind } : {}),
        ...(l.presetKey ? { presetKey: l.presetKey } : {}),
      };
    });

  return { zones, routes, markers, texts };
}

/** 判断一个 zone/route/marker/text 是否由本模块产出（供调用方整批替换） */
export function isCityDocLayer(obj) {
  return !!(obj && typeof obj === 'object' && typeof obj.id === 'string' && obj.id.startsWith(CITY_DOC_ID_PREFIX));
}
