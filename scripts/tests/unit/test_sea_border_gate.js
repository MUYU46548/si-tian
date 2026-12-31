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
  const styles = [];
  return {
    calls,
    styles,
    globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1,
    fill() { calls.fill += 1; },
    stroke() { calls.stroke += 1; styles.push(String(this.strokeStyle)); },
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
  // 2026-12-13：`provinces.js` 现在 import `../strokeBaseFrame.js`（材质缓存键比较）。
  // 同样摊平到临时目录根，改写成 './strokeBaseFrame.js'。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/strokeBaseFrame\.js'/g, "'./strokeBaseFrame.js'"));
  fs.copyFileSync(path.join(path.dirname(SRC), '..', 'strokeBaseFrame.js'), path.join(tmp, 'strokeBaseFrame.js'));
  // 2026-12-12：`provinceCentroidOf` 用 `../../utils/polityLabels.js` 的形心（2026-12-10 起就有）。
  // 摊平后它指向 %TEMP%/utils/ —— 这条链从加上那天起就是红的（fixture 没跟着更新），
  // 顺手补齐：polityLabels.js 只再依赖 labelOrient.js。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/\.\.\/utils\/polityLabels\.js'/g, "'./polityLabels.js'"));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'polityLabels.js'),
    path.join(tmp, 'polityLabels.js'));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'rebelFactions.js'),
    path.join(tmp, 'rebelFactions.js'));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'mapTextStyles.js'),
    path.join(tmp, 'mapTextStyles.js'));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'labelOrient.js'),
    path.join(tmp, 'labelOrient.js'));
  // 2026-12-14：省界改成只描「省-省共边」（`utils/provinceBorderEdges.js` + `utils/vertexSharing.js`）。
  // 前者的共边索引来自 vertexSharing，它依赖 provinceShape 一整条链 —— 这里给个**空索引 stub**
  // （本用例判的是海省填/描的闸门，不判省界画法）。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/\.\.\/utils\/provinceBorderEdges\.js'/g, "'./provinceBorderEdges.js'")
      .replace(/'\.\.\/\.\.\/utils\/vertexSharing\.js'/g, "'./vertexSharing.js'"));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceBorderEdges.js'),
    path.join(tmp, 'provinceBorderEdges.js'));
  // 2026-12-15：省界链“到岸收口”（`borderChainToCoast.js`）+ `provinceShape` 的两个查询。
  // 本 fixture 的省没有 points/rings → provinceShape 给最小 stub 就够（判的是省界层的描边次数）。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/\.\.\/utils\/provinceShape\.js'/g, "'./provinceShape.js'")
      .replace(/'\.\.\/\.\.\/utils\/borderChainToCoast\.js'/g, "'./borderChainToCoast.js'"));
  fs.writeFileSync(path.join(tmp, 'provinceShape.js'), [
    'export function provinceRings(prov) {',
    '  if (!prov) return [];',
    '  if (Array.isArray(prov.rings) && prov.rings.length) return prov.rings;',
    '  return Array.isArray(prov.points) && prov.points.length >= 3 ? [{ points: prov.points }] : [];',
    '}',
    'export function ringPointsForRender(ring) { return ring && Array.isArray(ring.points) ? ring.points : []; }',
    '',
  ].join('\n'));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'borderChainToCoast.js'),
    path.join(tmp, 'borderChainToCoast.js'));
  // 共边索引 stub：**按 terrain 造一份最小可用索引** —— 每个省一条“只出现一次”的海岸边，
  // 相邻且同类的两省之间一条“共享边”。这样 e/f/g/i 判的仍是“省界层画了几次描边”，
  // 只是口径跟着 2026-12-14 的新规则走：**省界只画在省-省共边上**。
  fs.writeFileSync(path.join(tmp, 'vertexSharing.js'), [
    'export function buildEdgeIndex(terrain) {',
    '  const idx = new Map();',
    '  const list = Array.isArray(terrain) ? terrain : [];',
    '  for (let i = 0; i < list.length; i++) {',
    "    idx.set('coast' + i, { a: { x: i, y: 0 }, b: { x: i + 1, y: 0 }, provs: [i] });",
    '    if (i + 1 < list.length) {',
    "      const k1 = (list[i] && list[i].kind) || 'land';",
    "      const k2 = (list[i + 1] && list[i + 1].kind) || 'land';",
    "      if (k1 === k2) idx.set('shared' + i, { a: { x: i, y: 1 }, b: { x: i + 1, y: 1 }, provs: [i, i + 1] });",
    '    }',
    '  }',
    '  return idx;',
    '}',
    'export function renderEdgeIndexFor(terrain) { return buildEdgeIndex(terrain); }',
    'export function edgeIndexFor(terrain) { return buildEdgeIndex(terrain); }',
    'export function* prepareRenderEdgeIndexSteps(terrain) { return renderEdgeIndexFor(terrain); }',
    'export function* prepareEdgeIndexSteps(terrain) { return edgeIndexFor(terrain); }',
    '',
  ].join('\n'));
  // 2026-12-14 顺手补一个**早就红了**的洞：provinces.js 从 2026-12-11 起 import
  // `../../utils/eraTransition`（无扩展名），摊平后指向 %TEMP%/utils/ —— 这个用例从那之后
  // 一直是「用例自身崩溃」，不是产品红。eraTransition 是纯函数，拷过来 + 改路径即可。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/\.\.\/utils\/eraTransition'/g, "'./eraTransition.js'"));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'eraTransition.js'),
    path.join(tmp, 'eraTransition.js'));
  // 2026-12-15：颜色混合从 eraTransition 挪到中性的 `utils/colorMix.js`（层不该认识“过渡”），
  // provinces.js 现在 import 的是 `../../utils/colorMix`（同样无扩展名）。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/\.\.\/utils\/colorMix'/g, "'./colorMix.js'"));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'colorMix.js'),
    path.join(tmp, 'colorMix.js'));
  // 2026-12-19：政治档 EU4 式海区线从配色单源 `scenarioPalette.js` 取色（SEA_ZONE_BORDER_COLOR）。
  fs.writeFileSync(path.join(tmp, 'provinces.js'),
    fs.readFileSync(path.join(tmp, 'provinces.js'), 'utf8')
      .replace(/'\.\.\/\.\.\/utils\/scenarioPalette\.js'/g, "'./scenarioPalette.js'"));
  fs.writeFileSync(path.join(tmp, 'scenarioPalette.js'),
    fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'scenarioPalette.js'), 'utf8')
      .replace(/'\.\/colorMix'/g, "'./colorMix.js'"));
  // 2026-12-31：省填色层在省填色之后画矢量湖面（`./lakes.js`）—— lake 层本身无依赖，直接摊平过来。
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'lakes.js'),
    path.join(tmp, 'lakes.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const P = await import(pathToFileURL(path.join(tmp, 'provinces.js')).href);
  const PAL = await import(pathToFileURL(path.join(tmp, 'scenarioPalette.js')).href);

  check('a sea + landsea（政治默认）：不填、不描、不设虚线', () => {
    const c = makeCtx();
    const { prov, view } = makeView('landsea', 'sea');
    P.paintProvinceBodies(c, view, [prov], true);
    assert(c.calls.fill === 0, `海省被填了 ${c.calls.fill} 次`);
    assert(c.calls.stroke === 0, `海省被描了 ${c.calls.stroke} 次（海面会变六边形格纸）`);
    assert(c.calls.setLineDash === 0, `海省被设了 ${c.calls.setLineDash} 次虚线`);
    return '0 fill / 0 stroke / 0 dash';
  });

  check('b sea + height（非 landsea）：海省不填、不描、不设虚线（海面交给栅格/海深）', () => {
    const c = makeCtx();
    const { prov, view } = makeView('height', 'sea');
    P.paintProvinceBodies(c, view, [prov], true);
    assert(c.calls.fill === 0, `非 landsea 档海省不该填色（会盖住高度/海深栅格），实际 ${c.calls.fill}`);
    assert(c.calls.stroke === 0, `非 landsea 档海省不该描边，实际 ${c.calls.stroke}`);
    assert(c.calls.setLineDash === 0, `非 landsea 档海省不该再画虚线（用户 12-19 问的穿插虚线），实际 ${c.calls.setLineDash}`);
    return '0 fill / 0 stroke / 0 dash';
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

  check('d 源码闸门：海省整体跳过填/描；provinces.js 不再有海省虚线', () => {
    const src = fs.readFileSync(SRC, 'utf8');
    assert(/const seaFromRaster = rp\.kind === 'sea';/.test(src), '海省没有整体跳过填色/描边');
    assert(/rp\.kind\s*===\s*'sea'/.test(src), '找不到海省分支');
    assert(!/setLineDash/.test(src), 'provinces.js 还在设虚线（海省虚线界会复发）');
    return 'ok（无 setLineDash）';
  });

  // 省界层（drawProvinceBordersLayer）：landsea 档必须跳过海省，否则 221 个海格变成六边形格纸
  global.Path2D = class { addPath() {} moveTo() {} lineTo() {} };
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

  // 🔴 2026-12-14（用户拍板 A）：省界只画在**省-省共边**上。省-海之间没有共边 →
  //    这一格不再描“省/海之间那条线”（那是海岸层的事），所以期望值从 1 → 0。
  check('f 省界层 land+sea + landsea：省-海之间不画省界（0 次）', () => {
    const c = makeCtx();
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', [land, sea]));
    assert(c.calls.stroke === 0, `省-海之间不该有省界，实际 ${c.calls.stroke}`);
    return '0 stroke（海岸归 coast 层）';
  });

  check('g 省界层 sea + height（非 landsea）：单个海省也没有省-省共边（0 次）', () => {
    const c = makeCtx();
    P.drawProvinceBordersLayer(c, makeBorderView('height', [sea]));
    assert(c.calls.stroke === 0, `单个海省只有海岸边，不该画省界，实际 ${c.calls.stroke}`);
    return '0 stroke';
  });

  check('h 源码闸门：省界层必须带 skipSea && rp.kind === sea', () => {
    const src = fs.readFileSync(SRC, 'utf8');
    assert(/skipSea\s*&&\s*rp\.kind\s*===\s*'sea'/.test(src), '省界层没有跳过海省');
    return 'ok';
  });

  // 2026-12-19（用户：“我最终要的是 EU4 式的海洋省份（对海洋进行分区，分为近海和远海等）”）：
  // 海-海共边在政治档必须有一条**淡线**（不是 12-02 的虚线格纸，也不是整层不画）。
  check('m 省界层 两相邻海省 + landsea：描 1 次海区淡线（EU4 式海区分区）', () => {
    const c = makeCtx();
    const sea2 = { id: 'sea2', kind: 'sea' };
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', [sea, sea2]));
    assert(c.calls.stroke === 1, `两相邻海省应描 1 次海区线，实际 ${c.calls.stroke}`);
    assert(c.styles[0] === PAL.SEA_ZONE_BORDER_COLOR, `海区线颜色不是配色单源：${c.styles[0]}`);
    return '1 stroke · SEA_ZONE_BORDER_COLOR';
  });

  // 2026-12-25（用户：海区分界要有显示开关；势力名缩放档默认关闭，只留海名）
  check('m3 省界层 两相邻海省 + 势力名档（polity）：海区线不画（0 次）', () => {
    const c = makeCtx();
    const sea2 = { id: 'sea2', kind: 'sea' };
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', [sea, sea2], { polityLabelTier: 'polity' }));
    assert(c.calls.stroke === 0, `势力名档不该画海区线，实际 ${c.calls.stroke}`);
    return '0 stroke（势力名档自动隐藏）';
  });

  check('m4 省界层 两相邻海省 + 省名档（province）+ 开关开：仍描 1 次', () => {
    const c = makeCtx();
    const sea2 = { id: 'sea2', kind: 'sea' };
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', [sea, sea2], {
      polityLabelTier: 'province', showSeaBorders: true,
    }));
    assert(c.calls.stroke === 1, `省名档 + 开关开应描 1 次海区线，实际 ${c.calls.stroke}`);
    return '1 stroke（省名档）';
  });

  check('m5 省界层 两相邻海省 + 开关关（showSeaBorders:false）：0 次', () => {
    const c = makeCtx();
    const sea2 = { id: 'sea2', kind: 'sea' };
    P.drawProvinceBordersLayer(c, makeBorderView('landsea', [sea, sea2], {
      polityLabelTier: 'province', showSeaBorders: false,
    }));
    assert(c.calls.stroke === 0, `开关关掉后不该画海区线，实际 ${c.calls.stroke}`);
    return '0 stroke（开关关闭）';
  });

  check('m2 省界层 两相邻海省 + height（非 landsea）：不描海-海共边（0 次，用户 12-19 问的穿插虚线/实线）', () => {
    const c = makeCtx();
    const sea2 = { id: 'sea2', kind: 'sea' };
    P.drawProvinceBordersLayer(c, makeBorderView('height', [sea, sea2]));
    assert(c.calls.stroke === 0, `非 landsea 档不应描海-海共边，实际 ${c.calls.stroke}`);
    return '0 stroke';
  });

  check('n 源码闸门：海区线只能取海-海共边（seaOnly）且只在 landsea 档', () => {
    const src = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
    assert(/pickProvinceBorderEdges\(index, terrain, \{ seaOnly: true \}\)/.test(src),
      '海区线没有走 `seaOnly`（会把陆-海海岸也描成海区线）');
    assert(/view\.rasterLayer === 'landsea'[^\n]*canBatch[^\n]*!view\.altStraight/.test(src),
      '海区线没有只限 landsea 档');
    assert(/view\.showSeaBorders !== false/.test(src), '海区线没有接显示开关 showSeaBorders');
    assert(/view\.polityLabelTier === 'province'/.test(src), '海区线没有按势力名/省名档位隐藏');
    assert(!/seaShared\.path[^\n]*setLineDash/.test(src), '海区线又用回虚线了（六边形格纸口径）');
    return 'seaOnly / landsea / 无虚线';
  });

  check('o 开关接线：工具栏有“海区分界”复选框，ScenarioMap 把 showSeaBorders 送进 view', () => {
    const row = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'panels', 'toolbar', 'LayerColorRow.vue'), 'utf8');
    const map = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue'), 'utf8');
    assert(/data-testid="toggle-sea-borders"/.test(row) && /showSeaBorders/.test(row),
      'LayerColorRow 里没有“海区分界”开关（用户要能看见/关掉）');
    assert(/v-model:show-sea-borders="showSeaBorders"/.test(map), 'ScenarioMap 没把开关接到 LayerColorRow');
    assert(/showSeaBorders:\s*showSeaBorders\.value/.test(map), 'buildLayerView 没把 showSeaBorders 送进层视图');
    return '复选框 + v-model + view 字段都在';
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

  // 2026-12-13 用户实测：EU4 斜线模式下，绿国（旧主）的国界带被画成蓝色（当前主）。
  // 2026-12-13 晚：国界从「像素材质」改回**矢量三线**（用户：「像素铅笔」「EU4 放大都清」）。
  // 2026-12-14：三线带又升级成**六线带**（`buildPolityOwnerLoops` 面遍历 + 亮/暗/缝三条 +
  //   两侧各一份偏移），`provinces.js` 里已经**没有** multiply / 像素材质了。
  // 判据只留**同源**这一条：带色必须取自底下那份填色（`getProvinceColor`），
  //   再 `mixCssColor` 出亮/暗线；不许另起 `polityColor` 这类「第二取色口」。
  //   （2026-12-14 记录：旧版还要求 `multiply` 与「不许出现 ownerKeyOf」——
  //    前者是已下线的像素材质口径、后者现在是**分组**要用的归属（不是取色），都已删除。）
  check('k 国界带取色必须与省填色同源（EU4 斜线不许绿国蓝带）', () => {
    const src = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
    // 2026-12-20：建缓存搬到 preparePolityBordersSteps、描边搬到 drawPolityBordersPrepared（首进分帧），
    // 取色同源这条判据覆盖“准备 + 描边”两段（不代表放宽）。
    const start = src.indexOf('export function* preparePolityBordersSteps');
    const end = src.indexOf('export function provinceBorderWeightFor');
    assert(start >= 0 && end > start, '找不到 drawPolityBordersLayer');
    const fn = src.slice(start, end);
    const code = fn.replace(/\/\/[^\n]*/g, '');   // 判据先剥注释：注释里提到旧实现不算违规
    assert(/view\.getProvinceColor\s*\(/.test(code),
      '国界带没有从省填色取色（getProvinceColor）—— 另起了一套颜色');
    assert(/mixCssColor\(\s*col\s*,\s*'#ffffff'/.test(code),
      '亮线不是从填色 mix 出来的（mixCssColor(col, #ffffff)）');
    assert(/mixCssColor\(\s*col\s*,\s*'#000000'/.test(code),
      '暗线不是从填色 mix 出来的（mixCssColor(col, #000000)）');
    assert(!/view\.polityColor/.test(code), '国界带另起 polityColor 取色 —— 与填色双源');
    return '同源（getProvinceColor → mixCssColor）';
  });

  // 2026-12-16：同源还不够 —— 按势力只取一次色时，EU4 斜线占领下同一当前势力内
  // 不同旧主（不同底色）的省会共用第一条边的颜色。必须逐**省侧**取色、按颜色分组画带。
  check('k2 国界带逐侧取色：同势力下不同填色的省必须各用各的带色', () => {
    const terrain = [
      { id: 'p0', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] },
      { id: 'p1', points: [{ x: 10, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 30 }, { x: 10, y: 30 }] },
      { id: 'p2', points: [{ x: 20, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }, { x: 20, y: 10 }] },
    ];
    const edges = [
      { a: { x: 10, y: 0 }, b: { x: 10, y: 10 }, provs: [0, 1] },
      { a: { x: 20, y: 0 }, b: { x: 20, y: 10 }, provs: [2, 1] },
    ];
    const fill = ['#ff0000', '#0000ff', '#00ff00'];  // O1: p0 红 / p2 绿（同势力不同底色）；O2: p1 蓝
    const view = {
      baseMap: { terrain },
      rawTerrain: () => terrain,
      rawProvOf: (p) => p,
      polityBorderEdges: () => edges,
      ownerKeyOf: (prov) => (prov.id === 'p1' ? 'O2' : 'O1'),
      getProvinceColor: (prov) => fill[Number(prov.id.slice(1))],
      cameraScale: 1, px: (v) => v, w: 1000,
      colorMode: 'political', diffMode: 'eu4', eraIndex: 1, date: { y: 499, m: null, d: null },
    };
    const strokes = [];
    const c = {
      save() {}, restore() {}, strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '',
      stroke() { strokes.push(String(this.strokeStyle)); },
    };
    P.drawPolityBordersLayer(c, view);
    const uniq = new Set(strokes);
    assert(strokes.length >= 7, `期望至少 7 次 stroke（3 亮 + 3 暗 + 1 缝），实际 ${strokes.length}：${strokes.join(',')}`);
    assert(uniq.size >= 7, `带色没有逐侧取（同势力不同填色被并成同色）：${[...uniq].join(',')}`);
    return `${strokes.length} stroke / ${uniq.size} 色`;
  });

  check('k3 国界拓扑按拥有者（EU4 斜线占领时不能用控制者）', () => {
    const sm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue'), 'utf8');
    const a = sm.indexOf('function ownerKeyOf');
    const b = sm.indexOf('function polityBorderEdges');
    assert(a >= 0 && b > a, '找不到 ownerKeyOf / polityBorderEdges');
    const code = sm.slice(a, b).replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert(/politicalOwnerRef\s*\(/.test(code), '国界归属没有走 politicalOwnerRef（会按控制者画边界）');
    assert(!/currentOwnerRef\s*\(/.test(code), '国界归属还在用 currentOwnerRef（EU4 斜线会错）');
    return 'ownerKeyOf → politicalOwnerRef';
  });

  // 2026-12-13 用户实测：选中高亮在国界线处断开（画在材质之前）+ 锐角扎刺（miter）。
  // 判据：高亮层必须在国界材质之后、且不在基帧键里（否则每次选中重建基帧，体感卡五秒）。
  check('l 选中高亮必须画在国界材质之后，且不进基帧', () => {
    const sm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue'), 'utf8');
    const iPol = sm.indexOf('drawPolityBordersLayer(ctx.value');
    const iSel = sm.indexOf('drawProvinceSelectionLayer(ctx.value');
    assert(iPol >= 0, '找不到 drawPolityBordersLayer 调用');
    assert(iSel > iPol, '选中高亮画在国界材质之前（会被盖住）');
    const ps = fs.readFileSync(SRC, 'utf8');
    const start = ps.indexOf('export function drawProvinceBordersLayer');
    const end = ps.indexOf('export function drawProvinceSelectionLayer');
    assert(start >= 0 && end > start, '找不到省界层/高亮层');
    assert(!/isSelected/.test(ps.slice(start, end)), '省界层仍含选中高亮（会被材质盖住）');
    assert(/export function drawProvinceSelectionLayer/.test(ps), '缺少 drawProvinceSelectionLayer');
    const pd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'p0Drag.js'), 'utf8');
    assert(!/selectedProvince:/.test(pd), 'selectedProvince 仍在基帧键里 —— 每次选中会重建基帧');
    return '材质之后 / 不进基帧';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err && err.stack ? err.stack : err); process.exit(1); });
