#!/usr/bin/env node
/**
 * Node 单元测试：cityDoc Canvas 渲染（src/renderer/src/utils/cityDocRender.js）
 * 用一个假 ctx 记录调用 —— 不依赖浏览器，只验证「文档 → 画布调用」这层没有静默失效。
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

function fakeCtx(w = 400, h = 400) {
  const log = { fillRect: [], fill: 0, stroke: 0, arc: [], moveTo: [], lineTo: [] };
  const ctx = {
    canvas: { width: w, height: h },
    save() {}, restore() {},
    beginPath() {}, closePath() {},
    moveTo(x, y) { log.moveTo.push([x, y]); },
    lineTo(x, y) { log.lineTo.push([x, y]); },
    arc(x, y, r) { log.arc.push([x, y, r]); },
    fillRect(x, y, ww, hh) { log.fillRect.push([x, y, ww, hh]); },
    fill() { log.fill++; },
    stroke() { log.stroke++; },
    __log: log,
  };
  return ctx;
}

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
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-cityrender-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityDoc.js', 'cityDocRender.js']) fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const R = await import(pathToFileURL(path.join(tmp, 'cityDocRender.js')).href + '?t=' + Date.now());
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());

  const doc = D.generateCityDoc({ seed: 'aurelia', extent: 300 });

  check('fitCityDocView：缩放为正、中心落在画布中心', () => {
    const v = R.fitCityDocView(doc, 400, 400, 16);
    assert(v.k > 0, 'k 应为正');
    assert(v.ox === 200 && v.oy === 200, '原点应在画布中心');
    // 画幅 600 米 → 400-32=368 像素 → k=368/600
    assert(Math.abs(v.k - 368 / 600) < 1e-9, 'k 应刚好铺满留边');
  });

  check('drawCityDoc：画出背景 / 街区 fill / 道路 stroke', () => {
    const ctx = fakeCtx();
    const view = R.fitCityDocView(doc, 400, 400, 16);
    R.drawCityDoc(ctx, doc, view);
    const log = ctx.__log;
    assert(log.fillRect.length >= 1, '应有背景 fillRect');
    const nb = doc.layers.blocks.length;
    assert(log.fill >= nb, `街区 fill 次数应 ≥ 街区数（${log.fill} vs ${nb}）`);
    assert(log.stroke >= nb + doc.layers.roads.length, '街区描边 + 道路 stroke 数不足');
  });

  check('drawCityDoc：y 翻转（世界上方 → 屏幕上方）', () => {
    const ctx = fakeCtx();
    const view = { k: 1, ox: 200, oy: 200 };
    const mini = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    mini.layers.roads = [{ id: 'r0', grade: 'main', pts: [[0, 0], [0, 100]] }];
    R.drawCityDoc(ctx, mini, view);
    const ys = ctx.__log.moveTo.concat(ctx.__log.lineTo).map((p) => p[1]);
    assert(ys.includes(200) && ys.includes(100), 'y=100 应映射到屏幕 y=100（翻转）');
  });

  check('drawCityDoc：空文档不崩（所有层空）', () => {
    const ctx = fakeCtx();
    const view = R.fitCityDocView(D.emptyCityDoc(), 400, 400, 16);
    R.drawCityDoc(ctx, D.emptyCityDoc(), view);
    assert(ctx.__log.fillRect.length >= 1, '空文档也应有背景');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== cityDoc 渲染：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
