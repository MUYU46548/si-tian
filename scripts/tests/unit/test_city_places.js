#!/usr/bin/env node
/**
 * Node 单元测试：cityPlaces.js + 地点检索/跳转接线（问卷 T1=D，2026-12-25）
 *
 * 守：
 *   ① 地标 ≤50（重点带职能），POI ≥100（数百个），地名文字 ≥100（典型 300m 城）
 *   ② 名字非空且唯一；图标名全部在 canvasIcon.CANVAS_ICON_PATHS 有实现（Canvas 画得出）
 *   ③ 坐标有限、落在城框内；同 seed 同 doc 逐字节一致；不同 seed 不同
 *   ④ cityDoc → cityDocToArea 后 markers/texts 带 citydoc- 前缀、kind/source/presetKey 透出
 *   ⑤ AreaMap 检索跳转接线守卫：检索框、匹配表、focusOn、高亮圈、浏览 LOD
 *
 * 用法：node scripts/tests/unit/test_city_places.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const AREAMAP = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'AreaMap.vue');

const results = [];
function check(name, fn) {
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function pickTmpRoot() {
  const cands = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : ''];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-cityplaces-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityDocToArea.js', 'canvasIcon.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const P = await import(pathToFileURL(path.join(tmp, 'cityPlaces.js')).href + '?t=' + Date.now());
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());
  const C = await import(pathToFileURL(path.join(tmp, 'cityDocToArea.js')).href + '?t=' + Date.now());
  const I = await import(pathToFileURL(path.join(tmp, 'canvasIcon.js')).href + '?t=' + Date.now());

  const doc = D.generateCityDoc({ seed: 'aurelia', extent: 300, name: '丰竹镇' });
  const places = P.generateCityPlaces(doc);

  check('三类数量达标：地标 ≤50、POI ≥100、地名 ≥100（300m 城）', () => {
    assert(places.landmarks.length > 0 && places.landmarks.length <= 50, `地标 ${places.landmarks.length} 越界`);
    assert(places.pois.length >= 100, `POI 仅 ${places.pois.length}`);
    assert(places.labels.length >= 100, `地名仅 ${places.labels.length}`);
    assert(places.labels[0].text === '丰竹镇' && places.labels[0].kind === 'city', '城名应第一条');
    return `lm=${places.landmarks.length} poi=${places.pois.length} labels=${places.labels.length}`;
  });

  check('名字非空且唯一；图标名全部有 Canvas 实现（不会画空）', () => {
    const all = places.landmarks.concat(places.pois);
    const names = new Set();
    for (const m of all) {
      assert(typeof m.name === 'string' && m.name.trim(), '空名字');
      assert(!names.has(m.name), '名字重复：' + m.name);
      names.add(m.name);
      assert(I.CANVAS_ICON_PATHS[m.icon], `图标无 Canvas 实现：${m.icon}`);
    }
    return `${names.size} 个唯一名字 / 图标全命中`;
  });

  check('坐标有限且落在画幅内；同 doc 逐字节一致；换 seed 不同', () => {
    const half = doc.frame.w / 2;
    for (const m of places.landmarks.concat(places.pois, places.labels)) {
      assert(Number.isFinite(m.x) && Number.isFinite(m.y), '坐标非法');
      assert(Math.abs(m.x) <= half + 1 && Math.abs(m.y) <= half + 1, '坐标越出画幅');
    }
    assert(JSON.stringify(P.generateCityPlaces(doc)) === JSON.stringify(places), '同 doc 应逐字节一致');
    const doc2 = D.generateCityDoc({ seed: 'other-seed', extent: 300, name: '丰竹镇' });
    assert(JSON.stringify(P.generateCityPlaces(doc2)) !== JSON.stringify(places), '不同 seed 应不同');
    return '确定性 + 坐标界内';
  });

  check('cityDoc 落三层 + cityDocToArea 转出带前缀 markers/texts（可被地点表导出）', () => {
    assert(doc.layers.pois.length === places.pois.length && doc.layers.labels.length === places.labels.length, 'cityDoc 未落层');
    assert(D.validateCityDoc(doc).ok, 'cityDoc 校验失败');
    const st = D.cityDocStats(doc);
    assert(st.pois >= 100 && st.landmarks <= 50 && st.labels >= 100, 'stats 读数');
    const out = C.cityDocToArea(doc, { anchor: { x: 500, y: -200 } });
    assert(out.markers.length === places.landmarks.length + places.pois.length, 'markers 数错');
    assert(out.texts.length === places.labels.length, 'texts 数错');
    assert(out.markers.every(m => C.isCityDocLayer(m) && m.name && m.icon), 'marker 缺字段/前缀');
    assert(out.texts.every(t => C.isCityDocLayer(t) && t.text && t.presetKey), 'text 缺字段/前缀');
    assert(out.markers.some(m => m.source === 'citydoc-poi' && m.kind), 'POI 标记未透出');
    assert(out.markers.every(m => I.CANVAS_ICON_PATHS[m.icon]), '转换后图标应全可画');
    return `markers=${out.markers.length} texts=${out.texts.length}`;
  });

  check('AreaMap 检索跳转 + 浏览 LOD 接线守卫', () => {
    const src = fs.readFileSync(AREAMAP, 'utf8');
    for (const kw of ['area-place-search', 'placeMatches', 'jumpToPlace', 'renderer.focusOn',
      'focusHighlightPoint', 'drawFocusPoint', 'poiDot', 'hidePoiName']) {
      assert(src.includes(kw), '缺接线：' + kw);
    }
    return '8 处接线齐';
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市地点层与检索：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
