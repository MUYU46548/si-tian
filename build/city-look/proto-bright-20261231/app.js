/* app.js —— 古城 Bright 隔离原型（2026-12-31）
 * 三 tab 共享同一相机：现代城样板(MapLibre Bright) / 古城旧手绘(Canvas2D) / 古城新原型(MapLibre 古城矢量)。
 * 隔离副本渲染模块，不动主程序。URL: ?seed=&extent=&roadSep=&pop=&srcset=base|work&anc=base|work
 *   srcset=base → srcbase/（4f6e1c5 全套）；srcset=work → src/（HEAD 全套，可再选 anc 样式文件版本）。
 */
const q = new URLSearchParams(location.search);
const SEED = q.get('seed') || 'aurelia';
const EXTENT = Number(q.get('extent')) || 520;
const ROAD_SEP = Number(q.get('roadSep')) || 60;
const POP = Number(q.get('pop')) || 1;
const ERA = q.get('era') || 'stone';
const SRCSET = q.get('srcset') || 'work';   // base=4f6e1c5 全套复现；work=HEAD 工作副本
const ANC_FILE = q.get('anc') || '';         // 仅 srcset=work 有效：base=用 4f6e1c5 样式文件
const DIR = SRCSET === 'base' ? './srcbase/' : './src/';

const W = 1400, H = 950;
const DPR = Number(q.get('dpr')) || 1;
const stage = document.getElementById('stage');
const meta = document.getElementById('meta');
const errBox = document.getElementById('err');
const c2d = document.getElementById('c2d');
c2d.width = W; c2d.height = H;
const ctx = c2d.getContext('2d');

let tab = 'new';
let docAnc = null, docModern = null;
let mapModern = null, mapAncient = null;
let ancient = null;
const view = { k: 1, ox: W / 2, oy: H / 2 };
const LAT0 = 31.2324, LNG0 = 121.4744;
const WORLD_M_PER_PX_Z0 = 40075016.686 / 512;
const M0 = WORLD_M_PER_PX_Z0 * Math.cos((LAT0 * Math.PI) / 180);

function fail(msg) { window.__err = String(msg && msg.stack || msg); errBox.style.display = 'block'; errBox.textContent = window.__err.slice(0, 300); }
window.onerror = (m) => fail(m);

function mapOptions(container, style, cam) {
  return {
    container, style, center: cam.center, zoom: cam.zoom,
    interactive: false, attributionControl: false, preserveDrawingBuffer: true,
    fadeDuration: 0, renderWorldCopies: false, maxPitch: 0, pixelRatio: DPR,
    localIdeographFontFamily: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Noto Sans CJK SC", sans-serif',
  };
}

function setTab(t) {
  tab = t;
  stage.className = 'tab-' + t;
  document.querySelectorAll('#bar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  if (t === 'old' || t === 'new') syncMap(mapAncient);
  if (t === 'modern') syncMap(mapModern);
  draw();
}

function camOf(doc) {
  const cx = (W / 2 - view.ox) / view.k;
  const cy = (view.oy - H / 2) / view.k;
  const zoom = Math.log2(Math.max(1e-6, view.k * M0));
  return { center: [LNG0 + cx / (111320.0 * Math.cos((LAT0 * Math.PI) / 180)), LAT0 + cy / 110990.0], zoom };
}
function syncMap(map) {
  const doc = map === mapModern ? docModern : docAnc;
  if (!map || !doc) return;
  try { map.jumpTo(Object.assign(camOf(doc), { bearing: 0, pitch: 0 })); } catch (e) { /* 未就绪 */ }
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (tab === 'old') {
    drawCityDocFn(ctx, docAnc, { k: view.k, ox: view.ox, oy: view.oy }, {});
  } else {
    ctx.clearRect(0, 0, W, H);
    syncMap(tab === 'modern' ? mapModern : mapAncient);
  }
}
let drawCityDocFn = null;

async function idleMap(map) {
  if (!map) return;
  await new Promise((res) => {
    let done = false;
    const finish = () => { if (!done) { done = true; res(); } };
    setTimeout(finish, 2500);
    try { map.once('idle', finish); map.triggerRepaint(); } catch (e) { finish(); }
  });
}

async function boot() {
  const maplibregl = window.maplibregl;
  if (!maplibregl) { fail('maplibre-gl.js 未加载'); return; }
  const useBaseAnc = SRCSET === 'base' || ANC_FILE === 'base';
  const ancFile = SRCSET === 'base' ? 'cityAncientMap.js' : (useBaseAnc ? 'cityAncientMap.base.js' : 'cityAncientMap.js');
  const mod = useBaseAnc ? 'base' : 'work';
  const [cityDoc, render, modernMapU, ancientMapU] = await Promise.all([
    import(DIR + 'cityDoc.js'),
    import(DIR + 'cityDocRender.js'),
    import(DIR + 'cityModernMap.js'),
    import(DIR + ancFile),
  ]);
  drawCityDocFn = render.drawCityDoc;
  ancient = ancientMapU;
  window.__ancient = ancientMapU;

  docAnc = cityDoc.generateCityDoc({ seed: SEED, extent: EXTENT, roadSep: ROAD_SEP, pop: POP, era: ERA, name: '石城' });
  docModern = cityDoc.generateCityDoc({ seed: SEED, extent: EXTENT, roadSep: ROAD_SEP, pop: POP, era: 'modern', name: '现代城' });

  // 整城视野
  const fit = render.fitCityDocView(docAnc, W, H, 24);
  view.k = fit.k; view.ox = fit.ox; view.oy = fit.oy;

  const mkDiv = (id) => {
    const d = document.createElement('div');
    d.id = id; d.style.cssText = 'position:absolute;inset:0;';
    document.getElementById('mapWrap').appendChild(d);
    return d;
  };

  mapModern = new maplibregl.Map(mapOptions(mkDiv('m1'), modernMapU.buildModernStyle(docModern, location), camOf(docModern)));
  await new Promise((res) => { mapModern.once('load', res); mapModern.on('error', () => {}); setTimeout(res, 20000); });
  try { modernMapU.addModernMapIcons(mapModern); } catch (e) { fail('icons:' + e); }

  mapAncient = new maplibregl.Map(mapOptions(mkDiv('m2'), ancient.buildAncientStyle(docAnc, location), camOf(docAnc)));
  await new Promise((res) => { mapAncient.once('load', res); mapAncient.on('error', () => {}); setTimeout(res, 20000); });
  try {
    ancient.updateAncientSources(mapAncient, docAnc);
    ancient.addAncientMapIcons(mapAncient, docAnc);
  } catch (e) { fail('anc-sync:' + e); }

  // 默认隐藏现代/古城地图 div，按 tab 切
  const applyDivs = () => {
    document.getElementById('m1').style.display = tab === 'modern' ? 'block' : 'none';
    document.getElementById('m2').style.display = tab === 'new' ? 'block' : 'none';
  };
  const origSetTab = setTab;
  setTab = (t) => { origSetTab(t); applyDivs(); };
  setTab(tab);

  window.__ready = true;
  meta.textContent = `seed=${SEED} era=${ERA} extent=${EXTENT} srcset=${SRCSET} anc=${mod} · 街区${(docAnc.layers.blocks || []).length} 屋顶${(docAnc.layers.parcels || []).length} 路${(docAnc.layers.roads || []).length} 桥${(docAnc.layers.bridges || []).length}`;
}

/* ── 相机 API（截图脚本用） ── */
window.__setCam = async function ({ lng, lat, zoom, scale = 1 }) {
  view.k = Math.pow(2, zoom) / M0 * scale;
  const x = (lng - LNG0) * 111320.0 * Math.cos((LAT0 * Math.PI) / 180);
  const y = (lat - LAT0) * 110990.0;
  view.ox = W / 2 - view.k * x;
  view.oy = H / 2 + view.k * y;
  draw();
  await idleMap(tab === 'modern' ? mapModern : (tab === 'new' ? mapAncient : null));
  return true;
};
window.__getCam = () => { const c = camOf(docAnc); return { lng: c.center[0], lat: c.center[1], zoom: c.zoom, k: view.k }; };
window.__tab = (t) => { setTab(t); return tab; };
window.__fullView = async () => {
  const k = Math.min((W - 48) / docAnc.frame.w, (H - 48) / docAnc.frame.h);
  view.k = k; view.ox = W / 2; view.oy = H / 2;
  draw();
  await idleMap(tab === 'modern' ? mapModern : (tab === 'new' ? mapAncient : null));
  return true;
};
window.__capture = (which) => {
  const t = which || tab;
  if (t === 'old') return c2d.toDataURL('image/png');
  const m = t === 'modern' ? mapModern : mapAncient;
  return m ? m.getCanvas().toDataURL('image/png') : null;
};
window.__anchors = () => {
  const L = docAnc.layers;
  const A = [];
  const lm = (L.landmarks || []).find((x) => x && Number.isFinite(x.x) && x.compound) || (L.landmarks || []).find((x) => x && Number.isFinite(x.x));
  if (lm) A.push({ name: '宫城/地标', lng: LNG0 + lm.x / (111320.0 * Math.cos((LAT0 * Math.PI) / 180)), lat: LAT0 + lm.y / 110990.0 });
  const br = (L.bridges || []).find((b) => b && b.kind === 'pair') || (L.bridges || []).find((b) => b && Array.isArray(b.pts));
  if (br) {
    const a = br.kind === 'pair' ? br.a : br.pts[0], z = br.kind === 'pair' ? br.b : br.pts[br.pts.length - 1];
    if (a && z) A.push({ name: '跨江桥', lng: LNG0 + (a[0] + z[0]) / 2 / (111320.0 * Math.cos((LAT0 * Math.PI) / 180)), lat: LAT0 + (a[1] + z[1]) / 2 / 110990.0 });
  }
  const wall = (L.walls || [])[0];
  const g = wall && Array.isArray(wall.gates) && wall.gates.find((x) => x && Number.isFinite(x.x));
  if (g) A.push({ name: '城门+护城河', lng: LNG0 + g.x / (111320.0 * Math.cos((LAT0 * Math.PI) / 180)), lat: LAT0 + g.y / 110990.0 });
  A.push({ name: '市中心', lng: LNG0, lat: LAT0 });
  return A.slice(0, 4);
};
window.__map = () => mapAncient;
window.__setWaterFill = (v) => { try { mapAncient.setPaintProperty('anc-water', 'fill-color', v); return true; } catch (e) { return String(e); } };
window.__waterPolyOnly = () => {
  const src = mapAncient.getSource('anc-water');
  if (!src) return false;
  const data = src._data || src.serialize().data;
  src.setData({ type: 'FeatureCollection', features: (data.features || []).filter((f) => f.geometry && f.geometry.type === 'Polygon') });
  return true;
};
window.__soloLayer = (ids) => {
  const map = mapAncient;
  if (!map || !map.getStyle) return false;
  const set = new Set(ids);
  try {
    for (const l of map.getStyle().layers || []) {
      if (l.id === 'anc-bg') continue;
      try { map.setLayoutProperty(l.id, 'visibility', set.has(l.id) ? 'visible' : 'none'); } catch (e) { /* ignore */ }
    }
  } catch (e) { return false; }
  return true;
};
window.__soloGroup = (group) => {
  // 逐组显隐二分：group ∈ country|blocks|parcels|water|roads|bridges|walls|landmarks|poi
  const map = mapAncient;
  if (!map || !map.getStyle) return false;
  const inG = (id) => {
    switch (group) {
      case 'country': return id.startsWith('anc-country') || id.startsWith('anc-suburb');
      case 'blocks': return id === 'anc-blocks' || id === 'anc-yards';
      case 'parcels': return id.startsWith('anc-parcels');
      case 'water': return id === 'anc-water' || id === 'anc-water-outline' || id === 'anc-water-stream' || id === 'anc-water-land' || id.startsWith('anc-moat');
      case 'roads': return id.startsWith('anc-road');
      case 'bridges': return id.startsWith('anc-bridge');
      case 'walls': return id.startsWith('anc-wall');
      case 'landmarks': return id.startsWith('anc-landmark');
      case 'poi': return id.startsWith('anc-poi');
      default: return false;
    }
  };
  try {
    for (const l of map.getStyle().layers || []) {
      if (!l.id || l.id === 'anc-bg') continue;
      try { map.setLayoutProperty(l.id, 'visibility', inG(l.id) ? 'visible' : 'none'); } catch (e) { /* ignore */ }
    }
  } catch (e) { return false; }
  return true;
};
window.__counts = () => {
  const L = docAnc.layers;
  return { blocks: (L.blocks || []).length, parcels: (L.parcels || []).length, roads: (L.roads || []).length, bridges: (L.bridges || []).length, pois: (L.pois || []).length, labels: (L.labels || []).length };
};

/* 拖拽/滚轮（人眼检查用；截图脚本直接调 __setCam） */
let drag = null;
c2d.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy }; c2d.setPointerCapture(e.pointerId); });
c2d.addEventListener('pointermove', (e) => {
  if (!drag) return;
  view.ox = drag.ox + (e.clientX - drag.x);
  view.oy = drag.oy + (e.clientY - drag.y);
  draw();
});
c2d.addEventListener('pointerup', () => { drag = null; });
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const f = Math.exp(-e.deltaY * 0.0016);
  const nk = Math.min(64, Math.max(0.05, view.k * f));
  const wx = (mx - view.ox) / view.k, wy = (view.oy - my) / view.k;
  view.k = nk; view.ox = mx - nk * wx; view.oy = my + nk * wy;
  draw();
}, { passive: false });

document.querySelectorAll('#bar button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

boot().catch(fail);
