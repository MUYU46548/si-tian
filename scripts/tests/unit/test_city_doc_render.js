#!/usr/bin/env node
/**
 * Node 单元测试：cityDoc Canvas 渲染（src/renderer/src/utils/cityDocRender.js，原型观感移植版）
 * 用一个假 ctx 记录调用 —— 不依赖浏览器，只验证「文档 → 画布调用」这层没有静默失效。
 *
 * 用法：node scripts/tests/unit/test_city_doc_render.js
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
  const log = { fillRect: 0, strokeRect: 0, fill: 0, stroke: 0, arc: 0, ellipse: 0, moveTo: [], lineTo: [], setTransform: [], translate: 0, rotate: 0, styles: [] };
  const ctx = {
    canvas: { width: w, height: h },
    save() {}, restore() {},
    beginPath() {}, closePath() {},
    moveTo(x, y) { log.moveTo.push([x, y]); },
    lineTo(x, y) { log.lineTo.push([x, y]); },
    arc() { log.arc++; },
    ellipse() { log.ellipse++; },
    fillRect() { log.fillRect++; },
    strokeRect() { log.strokeRect++; },
    fill() { log.fill++; },
    stroke() { log.stroke++; },
    setTransform(...a) { log.setTransform.push(a); },
    translate() { log.translate++; },
    rotate() { log.rotate++; },
    set fillStyle(v) { log.styles.push(['fill', v]); }, get fillStyle() { return '#000'; },
    set strokeStyle(v) { log.styles.push(['stroke', v]); }, get strokeStyle() { return '#000'; },
    lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', globalAlpha: 1,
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
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityDocRender.js', 'cityBezier.js', 'canvasIcon.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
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

  check('drawCityDoc：背景 fillRect + 文档米制变换 + 大量 fill/stroke（原型各层都画出来）', () => {
    const ctx = fakeCtx();
    const view = R.fitCityDocView(doc, 400, 400, 16);
    R.drawCityDoc(ctx, doc, view);
    const log = ctx.__log;
    assert(log.fillRect >= 1, '应有背景 fillRect');
    assert(log.setTransform.length >= 1, '应设置文档米制变换');
    const t = log.setTransform[0];
    assert(t[0] === view.k && t[3] === -view.k && t[4] === view.ox && t[5] === view.oy, '变换应为 x×k / y×-k / 平移中心');
    assert(log.fill > 800 && log.stroke > 500, `填充/描边次数应成规模（fill=${log.fill} stroke=${log.stroke}）`);
    const styles = log.styles.map((s) => s[1]);
    assert(styles.includes('#fbf3dc'), '应画主干路面');
    assert(styles.includes('#9dc8de'), '应画水');
    assert(styles.includes('#f2e9d4'), '应画城墙');
    assert(styles.includes('#f0e8d4'), '应画地标院落地面');
    assert(styles.includes('#ecefd3') || styles.includes('#bcd4a4') || styles.includes('#d8e5c1') || styles.includes('#e2ecc8'), '应画郊野田块');
    // 2026-12-29：底图不再画行道树圆点（全景里像绿糖豆）；公园/大院树走 drawTreeDisc（冠底 rgba(76,100,58,0.92)）
    assert(!styles.includes('rgba(126,160,96,0.82)'), '底图不应再画旧版平涂行道树绿点');
    assert(styles.includes('rgba(76,100,58,0.92)'), '公园/大院树应走 drawTreeDisc（冠底 + 树冠）');
    assert(styles.includes('#dcd6c6'), '应画路缘石/人行道带');
    assert(styles.includes('#a88f73'), '应画城楼/水门屋顶');
  });

  check('drawCityDoc：y 翻转（世界上方 → 屏幕上方，由 setTransform 负 y 实现）', () => {
    const ctx = fakeCtx();
    const view = { k: 1, ox: 200, oy: 200 };
    const mini = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    mini.layers.roads = [{ id: 'r0', grade: 'lane', pts: [[0, 0], [0, 100]] }];
    R.drawCityDoc(ctx, mini, view);
    const t = ctx.__log.setTransform[0];
    assert(t && t[3] === -1, 'y 轴应取负（翻转）');
    const ys = ctx.__log.moveTo.concat(ctx.__log.lineTo).map((p) => p[1]);
    assert(ys.includes(0) && ys.includes(100), '道路点应以文档米制传入（y=100 在图上方）');
  });

  check('drawCityDoc：空文档不崩（所有层空）', () => {
    const ctx = fakeCtx();
    const view = R.fitCityDocView(D.emptyCityDoc(), 400, 400, 16);
    R.drawCityDoc(ctx, D.emptyCityDoc(), view);
    assert(ctx.__log.fillRect.length !== 0 && ctx.__log.fillRect >= 1, '空文档也应有背景');
  });

  check('drawCityDoc：水系层 —— 湖（绿带/水/岸线）+ 主江（河面+岸线）都画', () => {
    const empty = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    const ctx0 = fakeCtx();
    R.drawCityDoc(ctx0, empty, { k: 1, ox: 200, oy: 200 });
    const ctx = fakeCtx();
    const mini = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    mini.layers.water = {
      rivers: [{ id: 'r0', pts: [[-100, 0], [0, 10], [100, 0]], ws: [30, 36, 30], w: 32 }],
      lakes: [{ id: 'l0', cx: 70, cy: 70, r: 12, poly: [[60, 60], [80, 60], [80, 80], [60, 80]], belt: [[56, 56], [84, 56], [84, 84], [56, 84]], ring: [[59, 59], [81, 59], [81, 81], [59, 81]] }],
      tributaries: [],
    };
    R.drawCityDoc(ctx, mini, { k: 1, ox: 200, oy: 200 });
    const log = ctx.__log;
    // 湖：腰带 fill + 环 stroke×2 + 水面 fill + 岸线 stroke；江：河面 fill + 岸线 stroke
    assert(log.fill - ctx0.__log.fill >= 3, '湖(腰带+水面)+江面应新增 ≥3 次 fill（含绿带树点），实际 ' + (log.fill - ctx0.__log.fill));
    assert(log.stroke - ctx0.__log.stroke >= 5, '湖(腰带+环+岸线)+江岸线应新增 ≥5 次 stroke，实际 ' + (log.stroke - ctx0.__log.stroke));
    const styles = log.styles.map((s) => s[1]);
    assert(styles.includes('#9dc8de'), '应画水色');
    assert(styles.includes('#83b4c9'), '应画岸线色');
    assert(styles.includes('#d4e5c0'), '应画湖岸绿带');
  });

  check('drawCityDoc：地标院落按 plan 执行（translate/rotate + rect/roof/tree）', () => {
    const ctx = fakeCtx();
    const mini = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    mini.layers.landmarks = [{
      id: 'lm-0', kind: 'yamen', name: '衙署', x: 0, y: 0, compound: true, cx: 0, cy: 0, ang: 0.3,
      plan: [
        { t: 'rect', u: 0, v: 0, w: 20, h: 12, fill: '#f0e8d4', stroke: '#7b6b54', lw: 1 },
        { t: 'roof', u: 0, v: 4, w: 14, h: 8, tone: 'main' },
        { t: 'tree', u: -6, v: -4, r: 1.6 },
      ],
    }];
    R.drawCityDoc(ctx, mini, { k: 1, ox: 200, oy: 200 });
    const log = ctx.__log;
    assert(log.translate >= 1 && log.rotate >= 1, '院落应 translate + rotate 到局部坐标');
    assert(log.fillRect >= 3, 'rect + roof 两层 fillRect 应画出来，实际 ' + log.fillRect);
    assert(log.strokeRect >= 1, '院落 rect 描边应画出');
  });

  check('drawCityDoc：城墙/城门/敌台/护城河会画', () => {
    const ctx = fakeCtx();
    const mini = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    mini.layers.walls = [{
      id: 'wall-0', kind: 'wall', era: 'stone', thick: 4, moatW: 10, moatD: 14,
      loop: [[-80, -60], [80, -60], [80, 60], [-80, 60]], solid: [true, true, true, true],
      gates: [{ x: 80, y: 0, ang: 0, nx: 1, ny: 0, bridge: true, pav: { w: 14, h: 8 } }],
      towers: [{ x: 0, y: -60, nx: 0, ny: -1, ang: 0, protrude: true }, { x: 0, y: 60, nx: 0, ny: 1, ang: 0, protrude: false }],
      moat: [[[-90, -70], [90, -70], [90, 70]]],
      waterGates: [],
    }];
    R.drawCityDoc(ctx, mini, { k: 1, ox: 200, oy: 200 });
    const log = ctx.__log;
    assert(log.stroke > 8, '墙段两遍描 + 护城河 + 桥 + 门路，stroke 次数应成规模，实际 ' + log.stroke);
    const styles = log.styles.map((s) => s[1]);
    assert(styles.includes('#7e7462') && styles.includes('#f2e9d4'), '应有墙外描边色 + 墙石色');
    assert(styles.includes('#9dc8de'), '护城河应画水色');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== cityDoc 渲染：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
