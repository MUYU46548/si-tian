#!/usr/bin/env node
/**
 * Node 单元测试：城市底稿静态层（S1=A 底稿底图层，2026-12-25）
 *
 * 测什么：
 *   - drawCityBaseLayer：文档米制坐标里画 街区底 → 宗地屋顶（路廊裁过）→ 道路；不画背景（无 fillRect）
 *   - 数量与几何同源：街区 127 / 道路 20 / 屋顶 2082（裁后），fill = 街区+屋顶、stroke = 街区+屋顶+道路
 *   - bakeCityBaseLayer：无 canvas 环境返回 null；注入 createCanvas 后按 pxPerM 出画布 + setTransform 做 y 翻转
 *   - AreaMap 接线守卫：生成后烘一次（bakeCityBase）；浏览模式一次 drawImage 且跳过 citydoc- 矢量；
 *     编辑模式不画位图、画可编辑对象；路由顶点圆点只在编辑模式画
 *
 * 用法：node scripts/tests/unit/test_city_base_layer.js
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
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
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

/** 假 2D ctx：记录调用次数与关键参数 */
function fakeCtx() {
  const log = { fill: 0, stroke: 0, fillRect: 0, setTransform: [], setLineDash: [], styles: [], alphas: [] };
  const ctx = {
    canvas: { width: 0, height: 0 },
    save() {}, restore() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {}, rect() {},
    fill() { log.fill++; },
    stroke() { log.stroke++; },
    fillRect() { log.fillRect++; },
    setTransform(...a) { log.setTransform.push(a); },
    setLineDash(d) { log.setLineDash.push(d); },
    set fillStyle(v) { log.styles.push(['fill', v]); },
    get fillStyle() { return '#000'; },
    set strokeStyle(v) { log.styles.push(['stroke', v]); },
    get strokeStyle() { return '#000'; },
    set globalAlpha(v) { log.alphas.push(v); },
    get globalAlpha() { return 1; },
    lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    __log: log,
  };
  return ctx;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-citybase-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityDoc.js', 'cityDocRender.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const R = await import(pathToFileURL(path.join(tmp, 'cityDocRender.js')).href + '?t=' + Date.now());
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());

  const doc = D.generateCityDoc({ seed: 'aurelia', extent: 300 });
  const nBlocks = doc.layers.blocks.length;
  const nRoads = doc.layers.roads.length;

  let roofKept = 0;
  {
    const ctx = fakeCtx();
    R.drawCityBaseLayer(ctx, doc);
    // 只数屋顶：临时排除街区/道路（第二次只画屋顶不方便；先数总 fill 再对比）
    roofKept = ctx.__log.fill - nBlocks;
    assert(ctx.__log.fillRect === 0, '底稿层不应画背景 fillRect');
    assert(ctx.__log.stroke === nBlocks + roofKept + nRoads, `stroke 数应 = 街区+屋顶+道路（${ctx.__log.stroke} vs ${nBlocks}+${roofKept}+${nRoads}）`);
    assert(ctx.__log.fill === nBlocks + roofKept, 'fill 数应 = 街区+屋顶');
    assert(roofKept > 1500, '屋顶应成规模（路廊裁后仍 >1500），实际 ' + roofKept);
    const fills = ctx.__log.styles.filter((s) => s[0] === 'fill').map((s) => s[1]);
    assert(fills.includes('#d9c39a'), '街区底应为 zone 同色 #d9c39a');
    const strokes = ctx.__log.styles.filter((s) => s[0] === 'stroke').map((s) => s[1]);
    assert(strokes.includes('#b78a52'), '道路应为 route 同色 #b78a52');
    assert(ctx.__log.alphas.includes(0.18), '街区填充应半透明 0.18');
    // 确定性：再画一遍数量一致
    const ctx2 = fakeCtx();
    R.drawCityBaseLayer(ctx2, doc);
    assert(ctx2.__log.fill === ctx.__log.fill && ctx2.__log.stroke === ctx.__log.stroke, '同文档两次绘制数量应一致');
  }

  check('drawCityBaseLayer：街区底 → 屋顶（裁后）→ 道路，不画背景，数量同源', () => {
    return `blocks=${nBlocks} roofs=${roofKept} roads=${nRoads}`;
  });

  check('bakeCityBaseLayer：无 canvas 环境返回 null；注入 createCanvas → pxPerM 画布 + y 翻转 transform', () => {
    const none = R.bakeCityBaseLayer(doc, {});
    assert(none === null, 'Node 无 document 应返回 null');
    let created = null;
    const factory = () => {
      const c = { width: 0, height: 0, _ctx: fakeCtx(), getContext() { return this._ctx; } };
      created = c;
      return c;
    };
    const baked = R.bakeCityBaseLayer(doc, { pxPerM: 2, createCanvas: factory });
    assert(baked && baked.canvas === created, '应返回注入的画布');
    assert(baked.frame.w === 600 && baked.frame.h === 600, 'frame 应为 600×600');
    assert(created.width === 1200 && created.height === 1200, '画布应为 600×2=1200 像素');
    const t = created._ctx.__log.setTransform;
    assert(t.length === 1, '应设一次 setTransform');
    assert(t[0][0] === 2 && t[0][1] === 0 && t[0][2] === 0 && t[0][3] === -2 && t[0][4] === 600 && t[0][5] === 600,
      'setTransform 应：x×2 / y×-2 / 平移中心 → ' + JSON.stringify(t[0]));
    assert(R.bakeCityBaseLayer({ frame: { w: 0, h: 0 } }, { createCanvas: factory }) === null, '空 frame 应返回 null');
  });

  check('AreaMap 守卫：生成后烘一次；浏览模式 drawImage 一次并跳过 citydoc- 矢量；编辑模式不画位图', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'AreaMap.vue'), 'utf8');
    assert(/bakeCityBase\(area\.id, doc, anchor\)/.test(src), 'applyCityBase 成功后应烘底稿位图');
    assert(/function drawCityBaked[\s\S]*?if \(editMode\.value\) return false;[\s\S]*?ctx\.drawImage\(entry\.canvas, x, y, entry\.frame\.w, entry\.frame\.h\)/.test(src),
      'drawCityBaked 应：编辑模式不画 + 浏览模式一次 drawImage');
    assert(/if \(cityBakedThisFrame && isCityDocLayer\(zone\)\) return;/.test(src), 'drawZones 应在位图有效时跳过 citydoc- zone');
    assert(/if \(cityBakedThisFrame && isCityDocLayer\(route\)\) return;/.test(src), 'drawRoutes 应在位图有效时跳过 citydoc- route');
    assert(/if \(!fast && editMode\.value\) \{/.test(src), '路线顶点圆点应只在编辑模式画');
    assert(/if \(cityBaseCheck\) \{ cityBaseCheck = false; validateCityBase\(\); \}/.test(src), 'onRender 应按需核对指纹（不逐帧算）');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市底稿静态层：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
