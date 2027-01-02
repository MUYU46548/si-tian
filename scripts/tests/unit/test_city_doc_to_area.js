#!/usr/bin/env node
/**
 * Node 单元测试：cityDocToArea.js（cityDoc 城市底稿 → AreaMap 容器）
 * 纯函数、无 DOM。验证：形状映射 / 锚点+y翻转 / id 前缀 / 空文档 / 不修改输入。
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

function pickTmpRoot() {
  const cands = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : ''];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-city2area-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityDocToArea.js']) fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const C = await import(pathToFileURL(path.join(tmp, 'cityDocToArea.js')).href + '?t=' + Date.now());
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());

  const anchor = { x: 10000, y: -5000 };

  check('cityPointToArea：锚点偏移 + y 翻转（与 anchor proof 同口径）', () => {
    const p = C.cityPointToArea([120, -35], anchor, 1);
    assert(p.x === 10120 && p.y === -4965, `错：${JSON.stringify(p)}`);
  });

  check('cityPointToArea：支持 {x,y} 对象输入 + scale', () => {
    const p = C.cityPointToArea({ x: 10, y: 20 }, anchor, 2);
    assert(p.x === 10020 && p.y === -5040, `错：${JSON.stringify(p)}`);
  });

  check('cityDocToArea：blocks → zones（points 为 {x,y} 数组）', () => {
    const doc = D.emptyCityDoc({ layers: { blocks: [
      { id: 'ward-0', poly: [[0, 0], [10, 0], [10, 10]], cover: 'built' },
    ] } });
    const out = C.cityDocToArea(doc, { anchor });
    assert(out.zones.length === 1, '应有 1 个 zone');
    assert(out.zones[0].points.length === 3 && out.zones[0].points[0].x === 10000, 'points 形状/坐标错');
    assert(Array.isArray(out.zones[0].points) && !Array.isArray(out.zones[0].points[0]), 'points 元素应是 {x,y} 对象');
  });

  check('cityDocToArea：roads → routes（points + grade 透出）', () => {
    const doc = D.emptyCityDoc({ layers: { roads: [
      { id: 'main-0', grade: 'main', pts: [[0, 0], [0, 100]] },
    ] } });
    const out = C.cityDocToArea(doc, { anchor });
    assert(out.routes.length === 1 && out.routes[0].points.length === 2, 'route 错');
    assert(out.routes[0].grade === 'main', 'grade 应透出');
  });

  check('cityDocToArea：landmarks → markers（图标映射 + 坐标翻转）', () => {
    const doc = D.emptyCityDoc({ layers: { landmarks: [
      { id: 'lm-0', kind: 'yamen', x: 50, y: 50 },
      { id: 'lm-1', kind: 'weird', x: 0, y: 0 },
    ] } });
    const out = C.cityDocToArea(doc, { anchor });
    assert(out.markers.length === 2, 'marker 数错');
    assert(out.markers[0].icon === 'building', 'yamen 应映射 building');
    assert(out.markers[1].icon === 'map-pin', '未知 kind 应落 map-pin');
    assert(out.markers[0].x === 10050 && out.markers[0].y === -5050, 'marker 坐标错');
  });

  check('cityDocToArea：labels → texts（text 字段）', () => {
    const doc = D.emptyCityDoc({ layers: { labels: [
      { id: 'l-0', text: '东市', x: 10, y: 20 },
    ] } });
    const out = C.cityDocToArea(doc, { anchor });
    assert(out.texts.length === 1 && out.texts[0].text === '东市', 'text 错');
  });

  check('cityDocToArea：id 加前缀，不与手画 zone_/route_ 冲突', () => {
    const doc = D.emptyCityDoc({ layers: {
      blocks: [{ id: 'ward-0', poly: [[0,0],[1,0],[1,1]] }],
      roads: [{ id: 'lane-0', grade: 'lane', pts: [[0,0],[1,1]] }],
    } });
    const out = C.cityDocToArea(doc);
    assert(out.zones[0].id === 'citydoc-ward-0', 'zone id 前缀错');
    assert(out.routes[0].id === 'citydoc-lane-0', 'route id 前缀错');
    assert(C.isCityDocLayer(out.zones[0]) && !C.isCityDocLayer({ id: 'zone_123' }), 'isCityDocLayer 错');
  });

  check('cityDocToArea：空文档返回四组空数组（不崩）', () => {
    const out = C.cityDocToArea(D.emptyCityDoc());
    assert(out.zones.length === 0 && out.routes.length === 0 && out.markers.length === 0 && out.texts.length === 0, '应全空');
  });

  check('cityDocToArea：不修改输入 doc（纯函数）', () => {
    const doc = D.emptyCityDoc({ layers: { blocks: [{ id: 'b0', poly: [[0,0],[1,0],[1,1]] }] } });
    const before = JSON.stringify(doc);
    C.cityDocToArea(doc, { anchor });
    assert(JSON.stringify(doc) === before, '不应修改输入 doc');
  });

  check('cityDocToArea：真实生成器结果能转换（end-to-end）', () => {
    const doc = D.generateCityDoc({ seed: 'aurelia', extent: 100 });
    const out = C.cityDocToArea(doc, { anchor });
    assert(out.zones.length > 0 && out.routes.length > 0, '真实文档应产出 zone+route');
    const finite = [...out.zones, ...out.routes].every((o) => o.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
    assert(finite, '所有点坐标必须是有限数值');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== cityDoc → AreaMap 转换：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
