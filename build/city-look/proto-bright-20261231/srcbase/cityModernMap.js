/**
 * cityModernMap.js —— 现代城 MapLibre 渲染辅助（2026-12-30 正式接入）
 *
 * 纯虚构数据：cityDoc → OpenMapTiles 语义的 GeoJSON sources → 改写自 OpenFreeMap Bright 的样式模板。
 * 离线：样式模板来自 src/assets/modernBrightStyle.json；字形 PBF 在 public/maplibre-fonts；
 *       POI 图标用司天自己的 canvasIcon 在运行时 rasterize 后 map.addImage，不请求外网。
 */
import styleTemplate from './modernBrightStyle.json' with { type: 'json' };
import { CANVAS_ICON_PATHS, drawCanvasIcon } from './canvasIcon.js';

export const MAP_LAT0 = 31.2324;
export const MAP_LNG0 = 121.4744;
const MPLAT = 110990.0;
const MPLNG = 111320.0 * Math.cos((MAP_LAT0 * Math.PI) / 180);
// MapLibre 的世界在 zoom=0 时宽 512px（tileSize=512），所以每像素米数 = 40075016.686·cos(lat) / (512·2^z)；
// 反解 zoom = log2(k · 78271.517 · cos(lat))（不是 156543.034 —— 那是 256px 瓦片惯例，会差整整一级）。
const WORLD_M_PER_PX_Z0 = 40075016.686 / 512;
export const MAP_POI_CLASSES = [
  'cafe', 'restaurant', 'fast_food', 'bakery', 'grocery', 'clothing_store', 'shop', 'bank', 'pharmacy',
  'lodging', 'cinema', 'florist', 'ice_cream', 'hairdresser', 'furniture', 'doctors', 'post', 'parking',
  'information', 'commercial', 'park', 'museum', 'theatre', 'library', 'town_hall', 'school', 'college',
  'hospital', 'railway_metro', 'bus', 'parking_garage', 'swimming', 'attraction', 'garden', 'stadium',
  'laundry', 'office', 'industrial',
];
const ICON_FOR_CLASS = {
  cafe: 'table', restaurant: 'table', fast_food: 'shop', bakery: 'shop', grocery: 'store', clothing_store: 'shop',
  shop: 'shop', bank: 'building', pharmacy: 'shield', lodging: 'bed', cinema: 'star', florist: 'tree',
  ice_cream: 'table', hairdresser: 'swords', furniture: 'armchair', doctors: 'shield', post: 'package',
  parking: 'pin', parking_garage: 'pin', information: 'flag', commercial: 'building', park: 'tree',
  museum: 'flag', theatre: 'star', library: 'layers', town_hall: 'building', school: 'layers', college: 'layers',
  hospital: 'shield', railway_metro: 'route', bus: 'route', swimming: 'anchor', attraction: 'star', garden: 'tree',
  stadium: 'flag', laundry: 'shop', office: 'building', industrial: 'factory',
};

export function docToLngLat(x, y) {
  return [MAP_LNG0 + x / MPLNG, MAP_LAT0 + y / MPLAT];
}

/** 画布 view（doc 米→像素）对应的 MapLibre 相机 */
export function cameraForView(doc, view, w, h) {
  const cx = (w / 2 - view.ox) / view.k;
  const cy = (view.oy - h / 2) / view.k;
  const zoom = Math.log2(Math.max(1e-6, view.k * WORLD_M_PER_PX_Z0 * Math.cos((MAP_LAT0 * Math.PI) / 180)));
  return { center: docToLngLat(cx, cy), zoom };
}

function ringOf(poly, close = true) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  const out = poly.map((p) => docToLngLat(p[0], p[1]));
  if (close) out.push(out[0]);
  return out;
}
function lineOf(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  return pts.map((p) => docToLngLat(p[0], p[1]));
}
const fc = (features = []) => ({ type: 'FeatureCollection', features });
const feat = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
const hasLatin = (en, zh) => !!(en && String(en).trim() && String(en) !== String(zh));

const GRADE_TO_CLASS = {
  arterial: 'primary', main: 'secondary', tertiary: 'tertiary', lane: 'minor', river: 'service',
  outer: 'tertiary', highway: 'motorway',
};

/** 样式模板里引用的全部 source 名（数据源为空也要建，否则 MapLibre 会报 unknown source） */
export function sourceIds() {
  return ['transportation', 'transportation_name', 'building', 'landuse', 'landcover', 'park', 'water',
    'waterway', 'water_name', 'place', 'poi', 'aeroway', 'boundary', 'aerodrome_label'];
}

/** cityDoc → 各 source-layer 的 FeatureCollection（OpenMapTiles 语义字段） */
export function sourcesFromDoc(doc) {
  const L = (doc && doc.layers) || {};
  const q = {
    transportation: [], transportation_name: [], building: [], landuse: [], landcover: [], park: [],
    water: [], waterway: [], water_name: [], place: [], poi: [],
  };
  // 道路（含桥梁段；自定义桥也进 transportation，让 Bright 桥层能画）
  for (const r of L.roads || []) {
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
    const cls = r.cls || GRADE_TO_CLASS[r.grade] || 'minor';
    const coords = lineOf(r.pts);
    if (!coords) continue;
    const pr = { class: cls, ramp: 0 };
    if (r.brunnel) pr.brunnel = r.brunnel;
    if (r.oneway) pr.oneway = r.oneway;
    q.transportation.push(feat({ type: 'LineString', coordinates: coords }, pr));
    if (r.name) {
      const np = { class: cls, name: String(r.name) };
      // Bright 的 text-field：有 name:nonlatin → 拼 name:latin + 换行 + name:nonlatin；否则只显示 name。
      // 所以只有确实有英文名时才写这一对，否则中文名会被拼两行。
      if (hasLatin(r.nameEn, r.name)) { np['name:latin'] = String(r.nameEn); np['name:nonlatin'] = String(r.name); }
      q.transportation_name.push(feat({ type: 'LineString', coordinates: coords }, np));
    }
  }
  for (const b of L.bridges || []) {
    if (!b || b.fromRoad) continue;   // 生成器里过河路段本身已带 brunnel=bridge，不重复画一条
    let pts = null;
    if (Array.isArray(b.pts) && b.pts.length >= 2) pts = b.pts;
    else if (b.kind === 'pair' && Array.isArray(b.a) && Array.isArray(b.b)) pts = [b.a, b.b];
    if (!pts) continue;
    const coords = lineOf(pts);
    if (coords) q.transportation.push(feat({ type: 'LineString', coordinates: coords }, { class: 'service', ramp: 0, brunnel: 'bridge' }));
  }
  // 地块（用地色块 + 公园/绿地）
  for (const b of L.blocks || []) {
    if (!b || !Array.isArray(b.poly) || b.poly.length < 3) continue;
    const ring = ringOf(b.poly);
    if (!ring) continue;
    const cover = b.cover || 'built';
    if (cover === 'park' || cover === 'green') {
      if (cover === 'park') q.park.push(feat({ type: 'Polygon', coordinates: [ring] }, { class: 'public_park' }));
      q.landcover.push(feat({ type: 'Polygon', coordinates: [ring] }, { class: cover === 'park' ? 'public_park' : (b.coverClass || 'grass') }));
    } else if (b.mapLanduse) {
      q.landuse.push(feat({ type: 'Polygon', coordinates: [ring] }, { class: b.mapLanduse }));
    }
    if (Array.isArray(b.yardPoly) && b.yardPoly.length >= 3 && b.yardKind !== 'yard') {
      const yr = ringOf(b.yardPoly);
      if (yr) q.landcover.push(feat({ type: 'Polygon', coordinates: [yr] }, { class: 'grass' }));
    }
  }
  // 建筑
  for (const p of L.parcels || []) {
    if (!p || !Array.isArray(p.poly) || p.poly.length < 3) continue;
    const ring = ringOf(p.poly);
    if (ring) q.building.push(feat({ type: 'Polygon', coordinates: [ring] }, {}));
  }
  // 水系（河带 + 湖）
  for (const rv of (L.water && L.water.rivers) || []) {
    if (!rv || !Array.isArray(rv.pts) || rv.pts.length < 2) continue;
    const pts = rv.pts;
    const ws = Array.isArray(rv.ws) && rv.ws.length === pts.length ? rv.ws : pts.map(() => rv.w || 16);
    const left = [], right = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1e-6;
      const nx = -dy / len, ny = dx / len;
      const half = Math.max(1, (Number(ws[i]) || 16) / 2);
      left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
      right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
    }
    const ring = ringOf(left.concat(right.slice().reverse()));
    if (ring) q.water.push(feat({ type: 'Polygon', coordinates: [ring] }, {}));
    const cl = lineOf(pts);
    if (cl) {
      q.waterway.push(feat({ type: 'LineString', coordinates: cl }, { class: 'canal', intermittent: 0 }));
      if (rv.name) {
        const wn = { name: String(rv.name) };
        if (hasLatin(rv.nameEn, rv.name)) { wn['name:latin'] = String(rv.nameEn); wn['name:nonlatin'] = String(rv.name); }
        q.water_name.push(feat({ type: 'LineString', coordinates: cl }, wn));
      }
    }
  }
  for (const lk of (L.water && L.water.lakes) || []) {
    if (!lk || !Array.isArray(lk.poly)) continue;
    const ring = ringOf(lk.poly);
    if (ring) q.water.push(feat({ type: 'Polygon', coordinates: [ring] }, {}));
    if (lk.name) {
      const ln = { name: String(lk.name) };
      if (hasLatin(lk.nameEn, lk.name)) { ln['name:latin'] = String(lk.nameEn); ln['name:nonlatin'] = String(lk.name); }
      q.water_name.push(feat({ type: 'Point', coordinates: docToLngLat(lk.x ?? lk.cx ?? 0, lk.y ?? lk.cy ?? 0) }, ln));
    }
  }
  // 片区名（labels 里 kind=ward）→ place
  for (const lb of L.labels || []) {
    if (!lb || !lb.text) continue;
    if (lb.kind === 'ward' || lb.kind === 'district' || lb.mapClass) {
      const pl = { class: String(lb.mapClass || 'neighbourhood'), name: String(lb.text) };
      if (hasLatin(lb.textEn, lb.text)) { pl['name:latin'] = String(lb.textEn); pl['name:nonlatin'] = String(lb.text); }
      q.place.push(feat({ type: 'Point', coordinates: docToLngLat(lb.x, lb.y) }, pl));
    }
  }
  // POI
  for (const p of L.pois || []) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const cls = p.mapClass || p.kind || 'shop';
    const pr = { class: cls, name: String(p.name || ''), rank: Math.max(1, Math.min(24, Number(p.rank) || 12)) };
    if (p.name && hasLatin(p.nameEn, p.name)) { pr['name:latin'] = String(p.nameEn); pr['name:nonlatin'] = String(p.name); }
    if (p.subclass) pr.subclass = String(p.subclass);
    q.poi.push(feat({ type: 'Point', coordinates: docToLngLat(p.x, p.y) }, pr));
  }
  const out = {};
  for (const k of Object.keys(q)) out[k] = fc(q[k]);
  return out;
}

/** 字形目录前缀：dev/浏览器走同源静态目录；打包后 file:// 页面不能 fetch(file://)，走主进程注册的 sitian-asset 协议 */
export function fontBase(loc) {
  const L = loc || (typeof window !== 'undefined' ? window.location : null);
  if (!L) return '';
  if (L.protocol === 'file:') return 'sitian-asset://dist/';
  return L.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
}

/** 生成可用的 MapLibre style（GeoJSON 源 + 本地字形路径；图标运行时 addImage） */
export function buildModernStyle(doc, loc) {
  const style = JSON.parse(JSON.stringify(styleTemplate));
  const base = fontBase(loc);
  style.glyphs = base + 'maplibre-fonts/{fontstack}/{range}.pbf';
  const data = sourcesFromDoc(doc);
  style.sources = {};
  for (const id of sourceIds()) {
    style.sources['src-' + id] = { type: 'geojson', data: data[id] || fc() };
  }
  return style;
}

/** 更新已有 MapLibre 实例的全部 GeoJSON 源（编辑/重生成后调用） */
export function updateModernSources(map, doc) {
  if (!map || !doc) return;
  const data = sourcesFromDoc(doc);
  for (const id of sourceIds()) {
    const src = map.getSource && map.getSource('src-' + id);
    if (src && typeof src.setData === 'function') {
      try { src.setData(data[id] || fc()); } catch (e) { /* 忽略未就绪源 */ }
    }
  }
}

/** 在 MapLibre 运行时用司天自有的 canvasIcon 生成 POI 图标（不请求外网 sprite） */
export function addModernMapIcons(map) {
  if (!map || typeof document === 'undefined') return;
  for (const cls of MAP_POI_CLASSES) {
    const icon = ICON_FOR_CLASS[cls] || 'building';
    if (!CANVAS_ICON_PATHS[icon]) continue;
    try {
      if (map.hasImage && map.hasImage(cls)) continue;
      const cv = document.createElement('canvas');
      cv.width = 24; cv.height = 24;
      const ctx = cv.getContext('2d');
      drawCanvasIcon(ctx, icon, 12, 12, 16, '#4b5563');
      const img = ctx.getImageData(0, 0, 24, 24);
      map.addImage(cls, img, { pixelRatio: 2 });
    } catch (e) { /* 图标缺失不阻塞地图 */ }
  }
}

/** 把图层面板显隐映射到 MapLibre 图层 */
export function applyModernVisibility(map, vis) {
  if (!map || !map.getStyle) return;
  try {
    const layers = map.getStyle().layers || [];
    for (const l of layers) {
      if (!l || !l.id || !l.source) continue;
      const src = String(l.source);
      const id = String(l.id);
      let show = true;
      if (src === 'src-building' || src === 'src-landcover' || src === 'src-landuse') show = vis.blocks !== false && vis.parcels !== false;
      else if (src === 'src-park') show = vis.blocks !== false;
      else if (src === 'src-water' || src === 'src-waterway') show = vis.water !== false;
      else if (src === 'src-water_name') show = vis.labels !== false && vis.water !== false;
      else if (src === 'src-transportation' || src === 'src-transportation_name') show = vis.roads !== false && (src === 'src-transportation' || vis.labels !== false);
      else if (src === 'src-poi') show = vis.pois !== false;
      else if (src === 'src-place') show = vis.labels !== false;
      if (typeof map.setLayoutProperty === 'function') {
        try { map.setLayoutProperty(l.id, 'visibility', show ? 'visible' : 'none'); } catch (e) { /* 该层没有布局可见性 */ }
      }
    }
  } catch (e) { /* 忽略 */ }
}
