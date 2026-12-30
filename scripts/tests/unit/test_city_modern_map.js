#!/usr/bin/env node
/**
 * Node 单元测试：现代城 MapLibre 渲染辅助（cityModernMap.js，2026-12-30）
 *   - doc 米制 → lng/lat 与 view(k/ox/oy) → MapLibre 相机（zoom 用 512px 世界口径，不再差一级）
 *   - 样式：本地字形模板（http 同源 / 打包 file:// 走 sitian-asset:// 协议）、14 个 GeoJSON 源齐全
 *   - 数据：cityDoc → OpenMapTiles 语义源（路/桥/地块/建筑/水系/片区/POI；中文名不重复拼两行）
 *   - updateModernSources / applyModernVisibility 与图层显隐映射
 *
 * 用法：node scripts/tests/unit/test_city_modern_map.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const ASSETS = path.join(ROOT, 'src', 'renderer', 'src', 'assets');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function fakeDoc() {
  return {
    params: { era: 'modern' },
    layers: {
      roads: [
        { id: 'r1', grade: 'arterial', cls: 'primary', name: '望江大道', nameEn: 'Wangjiang Avenue', pts: [[-100, 0], [100, 0]] },
        { id: 'r2', grade: 'main', cls: 'secondary', name: '人民路', pts: [[0, -80], [0, 80]] },
        { id: 'r3', grade: 'main', cls: 'secondary', brunnel: 'bridge', pts: [[-20, 30], [20, 30]] },
      ],
      blocks: [
        { id: 'b1', cover: 'built', mapLanduse: 'commercial', poly: [[0, 0], [40, 0], [40, 40], [0, 40]], yardPoly: [[5, 5], [15, 5], [15, 15], [5, 15]], yardKind: 'green' },
        { id: 'b2', cover: 'park', poly: [[50, 0], [90, 0], [90, 40], [50, 40]] },
        { id: 'b3', cover: 'green', coverClass: 'wood', poly: [[10, 50], [30, 50], [30, 70], [10, 70]] },
      ],
      parcels: [{ id: 'p1', poly: [[2, 2], [12, 2], [12, 12], [2, 12]] }],
      water: {
        rivers: [{ id: 'river-0', pts: [[-200, -100], [0, -100], [200, -100]], ws: [30, 30, 30], w: 30, name: '澄江' }],
        lakes: [{ id: 'lake-0', poly: [[0, 20], [10, 20], [10, 30], [0, 30]], name: '镜湖', x: 5, y: 25 }],
      },
      labels: [
        { id: 'l1', kind: 'ward', text: '老城厢', textEn: 'Old Town', mapClass: 'suburb', x: -50, y: 50 },
        { id: 'l2', kind: 'ward', text: '青禾里', mapClass: 'neighbourhood', x: 60, y: 60 },
        { id: 'l3', kind: 'city', text: '星港市', x: 0, y: 90 },
        { id: 'l4', kind: 'landmark', text: '中央公园', x: 70, y: 20 },
      ],
      pois: [
        { id: 'poi-1', kind: 'cafe', mapClass: 'cafe', rank: 9, name: '拾光咖啡', x: 10, y: 10 },
        { id: 'poi-2', kind: 'bank', mapClass: 'bank', rank: 30, name: '云港银行', nameEn: 'Yungang Bank', x: 20, y: 10 },
      ],
      bridges: [
        { id: 'br-0', kind: 'cross', fromRoad: true, pts: [[-20, -100], [20, -100]] },
        { id: 'br-1', kind: 'pair', a: [0, 0], b: [10, 10] },
      ],
    },
  };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-modernmap-'));
  for (const f of ['canvasIcon.js', 'cityPlaces.js', 'cityParcels.js']) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.copyFileSync(path.join(ASSETS, 'modernBrightStyle.json'), path.join(tmp, 'modernBrightStyle.json'));
  let mm = fs.readFileSync(path.join(SRC, 'cityModernMap.js'), 'utf8');
  // Node ESM 导入 JSON 要带 import 属性；Vite 侧原样导入
  mm = mm.replace("from '../assets/modernBrightStyle.json'", "from './modernBrightStyle.json' with { type: 'json' }");
  fs.writeFileSync(path.join(tmp, 'cityModernMap.js'), mm);
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const M = await import(pathToFileURL(path.join(tmp, 'cityModernMap.js')).href);

  check('相机：view 中心 → 中心点 lng/lat，zoom 按 512px 世界口径（k×2 → zoom+1）', () => {
    const d = fakeDoc();
    const cam = M.cameraForView(d, { k: 1, ox: 0, oy: 0 }, 200, 100);
    const want = M.docToLngLat(100, -50);
    assert(near(cam.center[0], want[0], 1e-9) && near(cam.center[1], want[1], 1e-9), '中心点错：' + JSON.stringify(cam.center));
    const z0 = Math.log2((40075016.686 / 512) * Math.cos((M.MAP_LAT0 * Math.PI) / 180));
    assert(near(cam.zoom, z0, 1e-9), 'zoom 口径错：' + cam.zoom + ' vs ' + z0);
    const cam2 = M.cameraForView(d, { k: 2, ox: 0, oy: 0 }, 200, 100);
    assert(near(cam2.zoom - cam.zoom, 1, 1e-9), 'k 翻倍 zoom 应 +1');
    // 反算：zoom 对应每米像素数 = 512*2^z / (40075016.686*cos(lat)) = k
    const kImplied = (512 * Math.pow(2, cam.zoom)) / (40075016.686 * Math.cos((M.MAP_LAT0 * Math.PI) / 180));
    assert(near(kImplied, 1, 1e-9), '每米像素数反算应等于 k：' + kImplied);
    // 真实城市里 MapLibre 的缩放级在 15~19 之间
    const camCity = M.cameraForView(d, { k: 1.2, ox: 400, oy: 300 }, 800, 600);
    assert(camCity.zoom > 15 && camCity.zoom < 19, 'z16 档附近：' + camCity.zoom);
    return `zoom(k=1)=${cam.zoom.toFixed(3)} · 城市场景=${camCity.zoom.toFixed(2)}`;
  });

  check('docToLngLat：经纬线性比例与米制换算一致', () => {
    const a = M.docToLngLat(0, 0), b = M.docToLngLat(1000, 0), c = M.docToLngLat(0, 1000);
    assert(near(a[0], M.MAP_LNG0) && near(a[1], M.MAP_LAT0), '原点');
    const dLng = b[0] - a[0], dLat = c[1] - a[1];
    assert(near(dLng * 111320 * Math.cos((M.MAP_LAT0 * Math.PI) / 180), 1000, 1e-3), '经度 1000m');
    assert(near(dLat * 110990, 1000, 1e-3), '纬度 1000m');
    return '1000m → Δlng/Δlat 精确';
  });

  check('字形地址：http 同源静态目录；file:// 打包走 sitian-asset://dist/ 协议', () => {
    assert(M.fontBase({ protocol: 'http:', href: 'http://localhost:5180/index.html' }) === 'http://localhost:5180/', 'http base');
    assert(M.fontBase({ protocol: 'http:', href: 'http://localhost:5180/app/index.html?x=1#y' }) === 'http://localhost:5180/app/', 'http 子目录');
    assert(M.fontBase({ protocol: 'file:', href: 'file:///D:/SiTian/dist/index.html' }) === 'sitian-asset://dist/', 'file 协议');
    const d = fakeDoc();
    const s1 = M.buildModernStyle(d, { protocol: 'http:', href: 'http://localhost:5180/' });
    assert(s1.glyphs === 'http://localhost:5180/maplibre-fonts/{fontstack}/{range}.pbf', 'http glyphs: ' + s1.glyphs);
    const s2 = M.buildModernStyle(d, { protocol: 'file:', href: 'file:///D:/SiTian/dist/index.html' });
    assert(s2.glyphs === 'sitian-asset://dist/maplibre-fonts/{fontstack}/{range}.pbf', 'file glyphs: ' + s2.glyphs);
    return s2.glyphs;
  });

  check('样式：14 个 GeoJSON 源齐全（样式模板引用的 source 全部有定义），模板不被就地改动', () => {
    const d = fakeDoc();
    const ids = M.sourceIds();
    for (const k of ['transportation', 'transportation_name', 'building', 'landuse', 'landcover', 'park', 'water', 'waterway', 'water_name', 'place', 'poi', 'aeroway', 'boundary', 'aerodrome_label']) {
      assert(ids.includes(k), '缺 source ' + k);
    }
    const s = M.buildModernStyle(d, { protocol: 'http:', href: 'http://localhost:5180/' });
    assert(Object.keys(s.sources).length === ids.length, '源数量应为 ' + ids.length);
    for (const id of ids) {
      assert(s.sources['src-' + id] && s.sources['src-' + id].type === 'geojson', '源类型错 src-' + id);
      assert(s.sources['src-' + id].data && s.sources['src-' + id].data.type === 'FeatureCollection', '源数据错 src-' + id);
    }
    const used = new Set(s.layers.filter((l) => l.source).map((l) => l.source));
    for (const u of used) assert(s.sources[u], '样式图层引用了未定义的源：' + u);
    const s2 = M.buildModernStyle({ layers: {} }, { protocol: 'http:', href: 'http://localhost:5180/' });
    assert(s2.sources['src-building'].data.features.length === 0, '换文档应重新建源（不共享可变模板）');
    assert(s.layers.length >= 100, '图层数应保持 Bright 全量：' + s.layers.length);
    return `${ids.length} 源 / ${s.layers.length} 图层`;
  });

  check('数据源：道路（桥段 brunnel / 路名成对字段）、地块（用地/公园/木斑/院子）、水系、片区、POI', () => {
    const S = M.sourcesFromDoc(fakeDoc());
    const tr = S.transportation.features;
    // r1 + r2 + r3(bridge) + br-1(pair 自定义桥)；br-0(fromRoad) 不重复画
    assert(tr.length === 4, 'transportation 数错：' + tr.length);
    assert(tr.some((f) => f.properties.brunnel === 'bridge' && f.properties.class === 'secondary'), '桥段 brunnel');
    assert(tr.some((f) => f.properties.class === 'service' && f.properties.brunnel === 'bridge'), '自定义桥进 transportation');
    const tn = S.transportation_name.features;
    assert(tn.length === 2, 'transportation_name 数错：' + tn.length);
    const r1 = tn.find((f) => f.properties.name === '望江大道');
    assert(r1 && r1.properties['name:latin'] === 'Wangjiang Avenue' && r1.properties['name:nonlatin'] === '望江大道', '有英文名 → 成对写 latin/nonlatin');
    const r2 = tn.find((f) => f.properties.name === '人民路');
    assert(r2 && r2.properties['name:latin'] === undefined && r2.properties['name:nonlatin'] === undefined, '纯中文路名不应写 name:nonlatin（否则样式拼两行）');
    assert(S.building.features.length === 1, 'building');
    const lu = S.landuse.features;
    assert(lu.length === 1 && lu[0].properties.class === 'commercial', 'landuse commercial');
    const lc = S.landcover.features.map((f) => f.properties.class);
    assert(lc.includes('grass'), '院子草地：' + lc.join(','));
    assert(lc.includes('wood'), '木斑要走 wood：' + lc.join(','));
    assert(lc.includes('public_park'), '公园 landcover public_park：' + lc.join(','));
    assert(S.park.features.length === 1, 'park');
    assert(S.water.features.length === 2, 'water 应含河面 + 湖：' + S.water.features.length);
    assert(S.waterway.features.length === 1, 'waterway');
    assert(S.water_name.features.length === 2, 'water_name 河 + 湖：' + S.water_name.features.length);
    const pl = S.place.features;
    assert(pl.length === 2, 'place 只出带 mapClass 的片区标（城名/地标名不出）：' + pl.length);
    const pSub = pl.find((f) => f.properties.name === '老城厢');
    assert(pSub && pSub.properties.class === 'suburb' && pSub.properties['name:latin'] === 'Old Town', 'suburb 片区名成对字段');
    assert(pl.some((f) => f.properties.name === '青禾里' && f.properties.class === 'neighbourhood'), 'neighbourhood 片区');
    const poi = S.poi.features;
    assert(poi.length === 2, 'poi 数');
    const p1 = poi.find((f) => f.properties.name === '拾光咖啡');
    assert(p1 && p1.properties.class === 'cafe' && p1.properties.rank === 9 && p1.properties['name:nonlatin'] === undefined, '纯中文 POI 不写 nonlatin');
    const p2 = poi.find((f) => f.properties.name === '云港银行');
    assert(p2 && p2.properties['name:latin'] === 'Yungang Bank' && p2.properties.rank === 24, 'rank 封顶 24 + 英文名成对');
    return `tr=${tr.length} bld=${S.building.features.length} poi=${poi.length} place=${pl.length}`;
  });

  check('updateModernSources：全部源 setData；applyModernVisibility：按图层显隐映射到 MapLibre', () => {
    const S = M.sourcesFromDoc(fakeDoc());
    const sources = {};
    for (const id of M.sourceIds()) sources['src-' + id] = { data: null, setData(d) { this.data = d; } };
    const layers = [
      { id: 'bg' }, { id: 'b1', source: 'src-building' }, { id: 'l1', source: 'src-landuse' }, { id: 'lc1', source: 'src-landcover' },
      { id: 'p1', source: 'src-park' }, { id: 'r1', source: 'src-transportation', 'source-layer': 'transportation' },
      { id: 'tn1', source: 'src-transportation_name' }, { id: 'w1', source: 'src-water' }, { id: 'wn1', source: 'src-water_name' },
      { id: 'poi1', source: 'src-poi' }, { id: 'pl1', source: 'src-place' },
    ];
    const visCalls = [];
    const fakeMap = {
      getSource: (id) => sources[id] || null,
      getStyle: () => ({ layers }),
      setLayoutProperty(id, k, v) { visCalls.push([id, k, v]); },
    };
    M.updateModernSources(fakeMap, fakeDoc());
    assert(sources['src-building'].data && JSON.stringify(sources['src-building'].data) === JSON.stringify(S.building), 'building 源应更新为新的 FeatureCollection');
    assert(sources['src-aeroway'].data && sources['src-aeroway'].data.features.length === 0, '空源也 setData');
    M.applyModernVisibility(fakeMap, { blocks: true, parcels: true, roads: false, labels: false, pois: false, water: true });
    const last = {};
    for (const [id, , v] of visCalls) last[id] = v;
    assert(last.r1 === 'none' && last.tn1 === 'none', '道路/路名隐藏');
    assert(last.poi1 === 'none' && last.pl1 === 'none' && last.wn1 === 'none', 'POI/片区/水名（随 labels）隐藏');
    assert(last.b1 === 'visible' && last.p1 === 'visible' && last.w1 === 'visible', '街区/公园/水系仍显示');
    assert(last.bg === undefined, '背景层不动');
    visCalls.length = 0;
    M.applyModernVisibility(fakeMap, { blocks: false, parcels: false, roads: true, labels: true, pois: true, water: true });
    const last2 = {};
    for (const [id, , v] of visCalls) last2[id] = v;
    assert(last2.b1 === 'none' && last2.l1 === 'none' && last2.p1 === 'none', '街区关闭 → 建筑/用地/公园隐藏');
    assert(last2.r1 === 'visible' && last2.poi1 === 'visible' && last2.pl1 === 'visible', '路/POI/片区恢复显示');
    return 'setData 14 源 · 显隐映射正确';
  });

  let passed = 0;
  for (const r of results) {
    console.log((r.ok ? '  ok   ' : '  FAIL ') + r.name + (r.detail ? '  — ' + r.detail : ''));
    if (!r.ok) console.log('        ' + String(r.detail).split('\n').slice(0, 4).join('\n        '));
    if (r.ok) passed++;
  }
  console.log(`\n=== 现代城 MapLibre 辅助：${passed}/${results.length} 通过 ===`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
