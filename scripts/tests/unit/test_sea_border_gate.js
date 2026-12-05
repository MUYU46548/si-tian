#!/usr/bin/env node
/**
 * Node 单元测试：**海省虚线栅格门**（2026-12-02）
 *
 * 背景：5228 省场景里 221 个海省，每个都被 `paintProvinceBodies` 描一圈 `SEA_EDGE` 虚线，
 * 整片海变成六边形格纸（`build/accept-check/world.png`）。修法：`landsea` 档（政治默认）
 * 的海面由栅格画深度色带，海省虚线**不再描**；其它栅格档保留原口径。
 *
 * 判据（stub canvas，不依赖浏览器）：
 *   a. sea + landsea → 0 次 fill / 0 次 stroke / 0 次 setLineDash；
 *   b. sea + height（非 landsea）→ 仍有 fill + stroke + setLineDash（不许把别的档一起关掉）；
 *   c. land + landsea → 填色 + 同色描边照旧（陆地省界一个字节不动）；
 *   d. 源码闸门：`provinces.js` 的海界分支必须带 `!seaFromRaster` 门（防以后被重构掉）。
 *
 * 用法：node scripts/tests/unit/test_sea_border_gate.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'provinces.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function makeCtx() {
  const calls = { fill: 0, stroke: 0, setLineDash: 0 };
  return {
    calls,
    globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1,
    fill() { calls.fill += 1; },
    stroke() { calls.stroke += 1; },
    setLineDash() { calls.setLineDash += 1; },
    save() {}, restore() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, arc() {},
  };
}
function makeView(rasterLayer, kind) {
  const prov = { id: 'p1', kind, points: [], rings: [] };
  return {
    prov,
    view: {
      rasterLayer, altStraight: false, politicalWash: 0.5,
      rawProvOf: (p) => p,
      provincePathFor: () => ({ __stubPath: true }),
      getProvinceColor: () => '#112233',
      px: (v) => v,
      SEA_EDGE: 'rgba(206,228,244,0.75)',
      BORDER_COLOR: '#7b5b3f',
      timeline: null, eraIndex: 0, date: {}, diffMode: '', mode: '',
      isStriped: () => false, polityColor: () => '#000000',
      provinceBBox: () => ({ x: 0, y: 0, w: 1, h: 1 }),
      selectedProvince: null, multiSelect: [], mergeProvId: null,
    },
  };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-seagate-'));
  // 2026-11-27：provinces.js 现在 import '../polityBorders.js'（国界接链平滑，纯函数、无依赖）。
  // 本用例把 provinces.js **摊平**到临时目录根，所以那条 '../x' 会跑到上一级 —— 改写成 './x'
  // 并把 polityBorders.js 一起搬过来（不往 %TEMP% 根写字）。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(SRC, 'utf8').replace(/'\.\.\/polityBorders\.js'/g, "'./polityBorders.js'"));
  fs.copyFileSync(path.join(path.dirname(SRC), '..', 'polityBorders.js'), path.join(tmp, 'polityBorders.js'));
  // 2026-12-05：provinces.js 还 import 了 '../landUnion.js'（陆地并集，纯函数）—— 同样摊平过来。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/landUnion\.js'/g, "'./landUnion.js'"));
  fs.copyFileSync(path.join(path.dirname(SRC), '..', 'landUnion.js'), path.join(tmp, 'landUnion.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const P = await import(pathToFileURL(path.join(tmp, 'provinces.js')).href);

  check('a sea + landsea（政治默认）：不填、不描、不设虚线', () => {
    const c = makeCtx();
    const { prov, view } = makeView('landsea', 'sea');
    P.paintProvinceBodies(c, view, [prov], true);
    assert(c.calls.fill === 0, `海省被填了 ${c.calls.fill} 次`);
    assert(c.calls.stroke === 0, `海省被描了 ${c.calls.stroke} 次（海面会变六边形格纸）`);
    assert(c.calls.setLineDash === 0, `海省被设了 ${c.calls.setLineDash} 次虚线`);
    return '0 fill / 0 stroke / 0 dash';
  });

  check('b sea + height（非 landsea）：填色 + 虚线海界照旧', () => {
    const c = makeCtx();
    const { prov, view } = makeView('height', 'sea');
    P.paintProvinceBodies(c, view, [prov], true);
    assert(c.calls.fill === 1, `非 landsea 档海省应填 1 次，实际 ${c.calls.fill}`);
    assert(c.calls.stroke === 1, `非 landsea 档海省应描 1 次，实际 ${c.calls.stroke}`);
    assert(c.calls.setLineDash === 2, `非 landsea 档应设 1 次虚线并复位 1 次，实际 ${c.calls.setLineDash}`);
    return '1 fill / 1 stroke / 1 dash + 1 reset';
  });

  check('c land + landsea：陆地省填色 + 同色描边照旧', () => {
    const c = makeCtx();
    const { prov, view } = makeView('landsea', 'land');
    P.paintProvinceBodies(c, view, [prov], true);
    assert(c.calls.fill === 1, `陆地省应填 1 次，实际 ${c.calls.fill}`);
    assert(c.calls.stroke === 1, `陆地省应描 1 次，实际 ${c.calls.stroke}`);
    assert(c.calls.setLineDash === 0, '陆地省不该用虚线');
    return '1 fill / 1 stroke / 0 dash';
  });

  check('d 源码闸门：海界分支必须带 `!seaFromRaster` 门', () => {
    const src = fs.readFileSync(SRC, 'utf8');
    assert(/if\s*\(\s*!seaFromRaster\s*\)/.test(src), '海界分支没有 `if (!seaFromRaster)` 门 —— 海面网格会复发');
    assert(/rp\.kind\s*===\s*'sea'/.test(src), '找不到海省分支');
    return 'ok';
  });

  // 省界层（drawProvinceBordersLayer）：landsea 档必须跳过海省，否则 221 个海格变成六边形格纸
  global.Path2D = class { addPath() {} };
  function makeBorderView(rasterLayer, terrain, extra = {}) {
    return {
      baseMap: { terrain },
      multiSelect: new Set(),
      rawTerrain: () => terrain,
      rawProvOf: (p) => p,
      provincePathFor: () => ({ __stub: true }),
      altStraight: false,
      px: (v) => v,
      PROVINCE_BORDER_COLOR: '#7b5b3f',
      PROVINCE_BORDER_PX: 0.7,
      selectedProvince: null,
      mergeProvId: null,
      rasterLayer,
      w: 1000,
      cameraScale: 1,
      mapWorldSize: () => ({ w: 1000 }),
      ...extra,
    };
  }
  const sea = { id: 'sea1', kind: 'sea' };
  const land = { id: 'land1', kind: 'land' };

  check('e 省界层 sea + landsea：0 次 stroke（海面不再变六边形格纸）', () => {
    const c = makeCtx();
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', [sea]));
    assert(c.calls.stroke === 0, `海省边界被描了 ${c.calls.stroke} 次`);
    return '0 stroke';
  });

  check('f 省界层 land+sea + landsea：只描陆地（1 次合成 stroke）', () => {
    const c = makeCtx();
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', [land, sea]));
    assert(c.calls.stroke === 1, `应只描 1 次（陆地合成路径），实际 ${c.calls.stroke}`);
    return '1 stroke';
  });

  check('g 省界层 sea + height（非 landsea）：海省边界保留（1 次）', () => {
    const c = makeCtx();
    P.drawProvinceBordersLayer(c, makeBorderView('height', [sea]));
    assert(c.calls.stroke === 1, `非 landsea 档海省应描 1 次，实际 ${c.calls.stroke}`);
    return '1 stroke';
  });

  check('h 源码闸门：省界层必须带 skipSea && rp.kind === sea', () => {
    const src = fs.readFileSync(SRC, 'utf8');
    assert(/skipSea\s*&&\s*rp\.kind\s*===\s*'sea'/.test(src), '省界层没有跳过海省');
    return 'ok';
  });

  // 2026-12-02 dc84744 改向：世界档**照画省界但压淡**（EU4 口径），不再整层不画。判据随之改。
  check('i 省界 LOD：世界档（可见 2715 省）照画但压淡（一次合成描边）', () => {
    const c = makeCtx();
    const many = Array.from({ length: 2715 }, (_, i) => ({ id: `l${i}`, kind: 'land' }));
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', many, {
      cameraScale: 0.06, mapWorldSize: () => ({ w: 12000 }),
    }));
    assert(c.calls.stroke === 1, `世界档陆地省界应合成描 1 次（压淡），实际 ${c.calls.stroke}`);
    return '2715 可见省 → 1 stroke（压淡）';
  });

  check('j 省界强度：按省的屏幕尺寸分档（越小越淡越细）；省数判据仍保留', () => {
    assert(P.provinceBordersVisibleAt(3) === true, '3 省应画省界');
    assert(P.provinceBordersVisibleAt(800) === true, '800 省应画省界（含边界）');
    assert(P.provinceBordersVisibleAt(801) === false, '801 省应不画省界');
    assert(P.provinceBordersVisibleAt(2715) === false, '2715 省应不画省界');
    const many = Array.from({ length: 2715 }, (_, i) => ({ id: `l${i}`, kind: 'land' }));
    // 区域档（24%）：可见 ~210 省 → 画
    assert(P.provinceBordersVisible(makeBorderView('landsea', many, {
      cameraScale: 0.3, mapWorldSize: () => ({ w: 12000 }),
    })) === true, '区域档应画省界');
    // 世界档（6%）：可见 ~2715 省 → 不画
    assert(P.provinceBordersVisible(makeBorderView('landsea', many, {
      cameraScale: 0.06, mapWorldSize: () => ({ w: 12000 }),
    })) === false, '世界档不应画省界');
    // 底图未到：null 不许抛，按“画”处理
    assert(P.provinceBordersVisible(makeBorderView('landsea', null)) === true, '空底图应安全返回 true');

    // ── 2026-12-05：新增「按省在屏幕上多大」分档（300 省世界档此前完全不淡）──
    const sq = (side) => [{ id: 'sq', kind: 'land',
      points: [{ x: 0, y: 0 }, { x: side, y: 0 }, { x: side, y: side }, { x: 0, y: side }] }];
    const big = sq(400);
    assert(P.provinceBorderWeightFor(big, 1).faint === 0, '400 世界单位的大省 @1× → 满强度');
    assert(P.provinceBorderWeightFor(big, 0.1).faint > 0, '同一个省缩到 40px → 必须压淡（判据不是恒真）');
    const w40 = P.provinceBorderWeightFor(sq(40), 1);
    const w12 = P.provinceBorderWeightFor(sq(12), 1);
    assert(w40.faint >= 1 && w12.faint > w40.faint, '越小越淡（12px 比 40px 更淡）——单调性');
    assert(w12.alpha < w40.alpha && w40.alpha < P.provinceBorderWeightFor(big, 1).alpha, 'alpha 单调递减');
    assert(w12.widthScale < 1, '小省必须同时压细（否则 5000 省还是糊）');
    assert(P.provinceBorderWeightFor(null, 1).faint === 0, '没有地形不许抛，按满强度兜底');

    const src = fs.readFileSync(SRC, 'utf8');
    assert(/function provinceBordersVisible\s*\(/.test(src), '缺少 provinceBordersVisible');
    assert(/function provinceBorderWeightFor\s*\(/.test(src), '缺少 provinceBorderWeightFor');
    // 源码闸门：省界层必须**用**这个档位（不是算完不用）
    assert(/provinceBorderWeightFor\(terrain, view\.cameraScale\)/.test(src), '省界层没有按屏幕尺寸取档');
    assert(/if \(faint\) c\.globalAlpha = weight\.alpha;/.test(src), '省界层没有把 alpha 落到档位上');
    assert(/PROVINCE_BORDER_PX \* weight\.widthScale/.test(src), '省界层没有把线宽落到档位上');
    return `大省满强度 / 40px→${w40.faint}档 / 12px→${w12.faint}档 · 省数判据仍保留`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err && err.stack ? err.stack : err); process.exit(1); });
