#!/usr/bin/env node
/**
 * Node 单元测试：古城 MapLibre 渲染辅助（cityAncientMap.js，2026-12-31）
 *   - 古城四档（stone/earth/ruin/open）都从 cityDoc 生成 anc-* GeoJSON 源（屋顶/街区/水系/城墙/道路/桥/标注/POI）
 *   - 样式：全部图层 source 已定义、图层 id 唯一、glyphs 走本地字形协议
 *   - 时代差异：开城是环城林荫道（无实墙）、残城有断墙虚线、四档城墙色板不同
 *   - 图层显隐映射 / updateAncientSources 全源 setData / 米→像素 zoom 表达式
 *
 * 用法：node scripts/tests/unit/test_city_ancient_map.js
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

const FILES = [
  'cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js',
  'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityEdit.js',
  'cityProject.js', 'canvasIcon.js', 'cityDocRender.js', 'cityBezier.js', 'cityAncientMap.js',
  'normalizeId.js', 'planetClasses.js', 'planetPalettes.js', 'projectSchema.js',
];

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-ancientmap-'));
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.copyFileSync(path.join(ASSETS, 'modernBrightStyle.json'), path.join(tmp, 'modernBrightStyle.json'));
  let mm = fs.readFileSync(path.join(SRC, 'cityModernMap.js'), 'utf8');
  mm = mm.replace("from '../assets/modernBrightStyle.json'", "from './modernBrightStyle.json' with { type: 'json' }");
  fs.writeFileSync(path.join(tmp, 'cityModernMap.js'), mm);
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href + '?t=' + Date.now());
  const D = await imp('cityDoc.js');
  const AM = await imp('cityAncientMap.js');
  const stone = D.generateCityDoc({ seed: '梓坂城', extent: 300, roadSep: 60, era: 'stone', pop: 1, name: '梓坂城' });

  check('数据源：石城 cityDoc → anc-* 源（屋顶/街区/道路/水系/城墙/桥/标注/POI 都有货）', () => {
    const src = AM.ancientSourcesFromDoc(stone);
    for (const id of AM.ANCIENT_SOURCE_IDS) assert(src[id] && Array.isArray(src[id].features), '缺源 ' + id);
    const n = (id) => src[id].features.length;
    assert(n('anc-parcels') > 1000, '屋顶太少 ' + n('anc-parcels'));
    assert(n('anc-blocks') > 100, '街坊太少 ' + n('anc-blocks'));
    assert(n('anc-roads') > 50, '道路太少 ' + n('anc-roads'));
    assert(n('anc-water') > 3, '水系太少 ' + n('anc-water'));
    assert(n('anc-walls') > 0, '城墙线为 0');
    assert(n('anc-wall-points') > 4, '城门/敌台太少');
    assert(n('anc-pois') > 200, 'POI 太少 ' + n('anc-pois'));
    assert(n('anc-labels') > 30, '地名标注太少 ' + n('anc-labels'));
    assert(n('anc-street-labels') > 5, '沿路路名太少 ' + n('anc-street-labels'));
    assert(n('anc-country') > 50, '郊野田块太少 ' + n('anc-country'));
    assert(n('anc-moat') > 0, '护城河为 0');
    // 坐标必须都是合法经纬度（离城市原点不超过 ~1 度）
    const bad = [];
    for (const id of AM.ANCIENT_SOURCE_IDS) {
      for (const f of src[id].features) {
        const coords = f.geometry.type === 'Point' ? [f.geometry.coordinates]
          : f.geometry.type === 'LineString' ? f.geometry.coordinates : [].concat(...f.geometry.coordinates);
        for (const c of coords) {
          if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[0] - 121.47) > 1 || Math.abs(c[1] - 31.23) > 1) bad.push(id);
        }
      }
    }
    assert(bad.length === 0, '非法经纬度：' + bad.slice(0, 4));
    return `${AM.ANCIENT_SOURCE_IDS.length} 源 · 屋顶 ${n('anc-parcels')} / 路 ${n('anc-roads')} / POI ${n('anc-pois')}`;
  });

  check('样式：全部图层 source 已定义、图层 id 唯一、glyphs 用本地字形目录', () => {
    const style = AM.buildAncientStyle(stone, { href: 'http://localhost:5180/', protocol: 'http:' });
    const ids = new Set(Object.keys(style.sources));
    for (const l of style.layers) if (l.source) assert(ids.has(l.source), '图层 ' + l.id + ' 引用了未定义源 ' + l.source);
    const lids = style.layers.map((l) => l.id);
    assert(new Set(lids).size === lids.length, '图层 id 有重复');
    assert(style.glyphs.includes('maplibre-fonts/{fontstack}/{range}.pbf'), 'glyphs 未指向本地字形：' + style.glyphs);
    assert(lids.includes('anc-bg') && lids.includes('anc-parcels') && lids.includes('anc-water') && lids.includes('anc-road-arterial') && lids.includes('anc-wall-case') && lids.includes('anc-pois') && lids.includes('anc-label-city'), '关键图层缺失');
    const wxml = AM.buildAncientStyle(stone, { href: 'file:///C:/app/resources/app.asar/dist/index.html', protocol: 'file:' });
    assert(wxml.glyphs.startsWith('sitian-asset://dist/'), '打包态 glyphs 未走 sitian-asset：' + wxml.glyphs);
    return `${style.layers.length} 层`;
  });

  check('时代差异：开城=环城林荫道（无实墙）/ 残城=断墙虚线 / 四档城墙色板不同', () => {
    const eras = ['stone', 'earth', 'ruin', 'open'];
    const styles = {};
    for (const era of eras) {
      const d = D.generateCityDoc({ seed: '梓坂城', extent: 300, roadSep: 60, era, pop: 1, name: '梓坂城' });
      styles[era] = AM.buildAncientStyle(d, { href: 'http://localhost:5180/', protocol: 'http:' });
      const src = AM.ancientSourcesFromDoc(d);
      if (era === 'open') {
        assert(src['anc-walls'].features.some((f) => f.properties.kind === 'ring'), '开城应有环城林荫道');
        assert(!src['anc-walls'].features.some((f) => f.properties.kind === 'wall'), '开城不应有实墙');
      } else {
        assert(src['anc-walls'].features.some((f) => f.properties.kind === 'wall'), era + ' 应有实墙段');
      }
      if (era === 'ruin') assert(src['anc-walls'].features.some((f) => f.properties.kind === 'gone'), '残城应有断墙虚线');
    }
    const wallCase = (s) => s.layers.find((l) => l.id === 'anc-wall-case').paint['line-color'];
    assert(wallCase(styles.stone) !== wallCase(styles.earth) && wallCase(styles.earth) !== wallCase(styles.ruin), '四档墙色应不同');
    assert(styles.open.layers.some((l) => l.id === 'anc-wall-ring-fill') && !styles.open.layers.some((l) => l.id === 'anc-wall-face'), '开城图层结构不对');
    return '四档样式均可构建 · 墙色随时代变';
  });

  check('图层显隐映射：关掉哪层，对应 MapLibre 层 visibility=none', () => {
    const style = AM.buildAncientStyle(stone, { href: 'http://localhost:5180/', protocol: 'http:' });
    const visMap = {};
    const fakeMap = {
      getStyle: () => ({ layers: style.layers.filter((l) => l.id !== 'anc-bg') }),
      setLayoutProperty: (id, k, v) => { visMap[id] = v; },
    };
    AM.applyAncientVisibility(fakeMap, { roads: true, blocks: true, parcels: true, labels: true, pois: true, water: true, walls: true, bridges: true, landmarks: true, country: true });
    assert(Object.values(visMap).every((v) => v === 'visible'), '全开应全部 visible');
    AM.applyAncientVisibility(fakeMap, { roads: false, blocks: false, parcels: false, labels: false, pois: false, water: false, walls: false, bridges: false, landmarks: false, country: false });
    const hidden = Object.entries(visMap).filter(([, v]) => v === 'none').map(([k]) => k);
    for (const need of ['anc-road-arterial', 'anc-blocks', 'anc-parcels', 'anc-water', 'anc-wall-case', 'anc-bridge-pair-fill', 'anc-pois', 'anc-country']) {
      assert(hidden.includes(need), '关闭对应开关后未隐藏 ' + need);
    }
    return '全开 visible / 全关 none';
  });

  check('updateAncientSources：全部 anc-* 源都 setData；米→像素 zoom 表达式口径正确', () => {
    const called = {};
    const fakeMap = { getSource: (id) => ({ setData: () => { called[id] = (called[id] || 0) + 1; } }) };
    AM.updateAncientSources(fakeMap, stone);
    for (const id of AM.ANCIENT_SOURCE_IDS) assert(called[id] === 1, id + ' 未 setData');
    const ex = AM.metersToPxExpr(1);
    assert(ex[0] === 'interpolate' && ex[1][0] === 'exponential' && ex[2][0] === 'zoom', 'width 表达式结构不对');
    const c = ex[4], c24 = ex[6];
    assert(Math.abs(c - 1 / (40075016.686 / 512 * Math.cos(31.2324 * Math.PI / 180))) < 1e-9, 'z0 像素/米 口径不对');
    assert(Math.abs(c24 / c - 16777216) < 1e-3, '指数缩放应为 2^(zoom)');
    return `${AM.ANCIENT_SOURCE_IDS.length} 源 setData · z0 px/m=${c.toExponential(3)}`;
  });

  check('观感口径（2026-12-31 矢量干净版）：无做旧纹理/投影、无位图源；道路有主次宽度层级', () => {
    const style = AM.buildAncientStyle(stone, { href: 'http://localhost:5180/', protocol: 'http:' });
    const ids = style.layers.map((l) => l.id);
    assert(!ids.includes('anc-parcels-pattern') && !ids.includes('anc-parcels-shadow'), '发霉感的纹理/投影层应已移除');
    assert(!Object.values(style.sources).some((s) => s.type === 'image' || s.type === 'raster'), '古城应为纯矢量 GeoJSON 源，不再用位图源');
    const bg = style.layers.find((l) => l.id === 'anc-bg').paint['background-color'];
    assert(bg === '#f8f4f0', '底色应与现代城 Bright 同底（#f8f4f0）：' + bg);
    const wm = (id) => {
      const l = style.layers.find((x) => x.id === id);
      const ex = l && l.paint['line-width'];
      assert(Array.isArray(ex) && ex[4] > 0, id + ' 缺宽度表达式');
      return ex[4]; // zoom=0 时的米·系数，同比可比较
    };
    assert(wm('anc-road-arterial') > wm('anc-road-main') && wm('anc-road-main') > wm('anc-road-lane'), '道路宽度应主干 > 主街 > 巷');
    assert(wm('anc-road-arterial-case') > wm('anc-road-arterial'), '主干应带路缘 casing');
    assert(ids.includes('anc-bridge-pair-fill') && ids.includes('anc-bridge-cross-arterial'), '桥图层应齐全');
    return '纯矢量 · 无投影/hatch · 道路层级 ' + ['arterial', 'main', 'lane'].map((g) => wm('anc-road-' + g).toExponential(2)).join(' / ');
  });

  console.log('');
  for (const r of results) console.log((r.ok ? '  ok   ' : '  FAIL ') + r.name + (r.detail ? '  — ' + r.detail : ''));
  const passed = results.filter((r) => r.ok).length;
  console.log('\n=== 古城 MapLibre 渲染辅助：' + passed + '/' + results.length + ' 通过 ===');
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
