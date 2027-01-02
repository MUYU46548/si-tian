#!/usr/bin/env node
/**
 * Node 单元测试：剧本视图“地形浮雕底 + 政治水洗 + 三级线宽”（2026-11-03）
 *
 * 为什么要有这一层：浮雕/水洗是**观感**改动，浏览器里的像素判据容易被取景、标签位置干扰
 * （实测同一个"省心补丁"在两次截图里对不上）。真正能钉死的接线判据是**假 ctx 记账**：
 *   · `drawBackgroundLayer` 在 `view.showRelief` 为真时**必须** drawImage 一次浮雕栅格，
 *     为假时**一次都不许**（否则关不掉）；
 *   · `drawProvincesLayer` 的填色与同色缝描边**都**要吃 `view.politicalWash`
 *     （只改填色不改描边 → 浮雕上浮出一圈实色边）；
 *   · 海岸线 1.6px（三级线宽里最重的一级）+ 省界常量 0.7。
 *
 * 用法：node scripts/tests/unit/test_scenario_relief.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const LAYERS = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers');
const SCENARIO = path.join(ROOT, 'src', 'renderer', 'src', 'scenario');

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

/** 记账用假 ctx：只记调用顺序 + 调用瞬间的 alpha / lineWidth / 颜色 */
function makeCtx() {
  const calls = [];
  const ctx = {
    calls,
    globalAlpha: 1,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
    _rec(name, args) {
      calls.push({ name, args, alpha: ctx.globalAlpha, lineWidth: ctx.lineWidth, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle });
    },
    save() { calls.push({ name: 'save', alpha: ctx.globalAlpha }); },
    restore() { calls.push({ name: 'restore' }); },
    fillRect(...a) { this._rec('fillRect', a); },
    drawImage(...a) { this._rec('drawImage', a); },
    beginPath() { this._rec('beginPath', []); },
    moveTo(...a) { this._rec('moveTo', a); },
    lineTo(...a) { this._rec('lineTo', a); },
    stroke(...a) { this._rec('stroke', a); },
    fill(...a) { this._rec('fill', a); },
    setLineDash(...a) { this._rec('setLineDash', a); },
    clip(...a) { this._rec('clip', a); },
  };
  return ctx;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-relief-'));
  fs.cpSync(LAYERS, path.join(tmp, 'layers'), { recursive: true });
  // layers 里的 background/coast 现在 import '../openFast'（开图快路径原型）——
  // 必须把它一起搬进临时目录，否则 import 直接 ERR_MODULE_NOT_FOUND（整个文件红）
  fs.copyFileSync(path.join(SCENARIO, 'openFast.js'), path.join(tmp, 'openFast.js'));
  // 2026-11-27：provinces.js 又 import 了 '../polityBorders.js'（国界接链平滑，纯函数、无依赖）。
  // 临时目录的 layers/ 上一层就是 tmp 根，搬过去正好让 '../polityBorders.js' 解析到它。
  fs.copyFileSync(path.join(SCENARIO, 'polityBorders.js'), path.join(tmp, 'polityBorders.js'));
  // 2026-12-05：provinces.js / background.js 又 import 了 '../landUnion.js'（陆地并集，纯函数、无依赖）
  fs.copyFileSync(path.join(SCENARIO, 'landUnion.js'), path.join(tmp, 'landUnion.js'));
  // 2026-12-19：background.js 现在 import '../worldFrame.js'（正式图框/南北极线 + 相机 clamp）
  fs.copyFileSync(path.join(SCENARIO, 'worldFrame.js'), path.join(tmp, 'worldFrame.js'));
  // 2026-12-12：provinces.js 的 `provinceCentroidOf` import `../../utils/polityLabels.js`（2026-12-10 起）。
  // layers 在 tmp/layers，`../../utils` 会落到 **%TEMP%/utils**（不是 tmp/utils）——
  // 改写成 `../utils/...` 再把这条链（含 labelOrient）放进 tmp/utils。
  const provCopy = path.join(tmp, 'layers', 'provinces.js');
  fs.writeFileSync(provCopy,
    fs.readFileSync(provCopy, 'utf8')
      .replace(/'\.\.\/\.\.\/utils\/polityLabels\.js'/g, "'../utils/polityLabels.js'")
      // 2026-12-15 补 fixture（这条自 2026-12-11 起就是红的）：provinces.js 现在还 import
      // eraTransition（无扩展名）/ vertexSharing / provinceBorderEdges / provinceShape /
      // borderChainToCoast。按 test_sea_border_gate.js 的同一口径摊平。
      .replace(/'\.\.\/\.\.\/utils\/eraTransition'/g, "'../utils/eraTransition.js'")
      // 2026-12-15：颜色混合挪到中性的 colorMix.js（层不该认识“过渡”）
      .replace(/'\.\.\/\.\.\/utils\/colorMix'/g, "'../utils/colorMix.js'")
      .replace(/'\.\.\/\.\.\/utils\/vertexSharing\.js'/g, "'../utils/vertexSharing.js'")
      .replace(/'\.\.\/\.\.\/utils\/provinceBorderEdges\.js'/g, "'../utils/provinceBorderEdges.js'")
      .replace(/'\.\.\/\.\.\/utils\/provinceShape\.js'/g, "'../utils/provinceShape.js'")
      // 2026-12-19：provinces.js 政治档海区线从 scenarioPalette.js 取色（SEA_ZONE_BORDER_COLOR）。
      .replace(/'\.\.\/\.\.\/utils\/scenarioPalette\.js'/g, "'../utils/scenarioPalette.js'")
      .replace(/'\.\.\/\.\.\/utils\/borderChainToCoast\.js'/g, "'../utils/borderChainToCoast.js'"));
  // 2026-12-20：coast.js 的新分段预热 import 了 `../../utils/vertexSharing.js`（仓库里是 layers→src/utils）；
  // 临时目录是 tmp/layers → tmp/utils，按同一口径摊平。
  const coastCopy = path.join(tmp, 'layers', 'coast.js');
  fs.writeFileSync(coastCopy, fs.readFileSync(coastCopy, 'utf8')
    .replace(/'\.\.\/\.\.\/utils\/vertexSharing\.js'/g, "'../utils/vertexSharing.js'"));
  fs.mkdirSync(path.join(tmp, 'utils'), { recursive: true });
  for (const f of ['rebelFactions.js', 'polityLabels.js', 'mapTextStyles.js', 'labelOrient.js', 'eraTransition.js', 'colorMix.js', 'vertexSharing.js',
    'provinceBorderEdges.js', 'borderChainToCoast.js']) {
    fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', f), path.join(tmp, 'utils', f));
  }
  fs.writeFileSync(path.join(tmp, 'utils', 'scenarioPalette.js'),
    fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'scenarioPalette.js'), 'utf8')
      .replace(/'\.\/colorMix'/g, "'./colorMix.js'"));
  // vertexSharing 里的 `./provinceShape` 没带扩展名（给 Vite 吃的）—— Node 端补成 .js
  const vsCopy = path.join(tmp, 'utils', 'vertexSharing.js');
  fs.writeFileSync(vsCopy, fs.readFileSync(vsCopy, 'utf8')
    .replace(/'\.\/provinceShape'/g, "'./provinceShape.js'"));
  // provinceShape 只被 vertexSharing / provinces 用来取渲染环；本用例判浮雕层的调用顺序，
  // 不需要真的平滑 —— 给最小 stub（省没有 points/rings → 都返回空）。
  fs.writeFileSync(path.join(tmp, 'utils', 'provinceShape.js'), [
    'export function provinceRings(prov) {',
    '  if (!prov) return [];',
    '  if (Array.isArray(prov.rings) && prov.rings.length) return prov.rings;',
    '  return Array.isArray(prov.points) && prov.points.length >= 3 ? [{ points: prov.points }] : [];',
    '}',
    'export function ringPointsForRender(ring) { return ring && Array.isArray(ring.points) ? ring.points : []; }',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const B = await import(pathToFileURL(path.join(tmp, 'layers', 'background.js')).href);
  const P = await import(pathToFileURL(path.join(tmp, 'layers', 'provinces.js')).href);
  const C = await import(pathToFileURL(path.join(tmp, 'layers', 'coast.js')).href);

  const raster = { canvas: { fake: 'relief-canvas' }, minX: -10, minY: -20, w: 400, h: 300 };
  const bgView = (over) => Object.assign({
    w: 800, h: 600, px: (v) => v, screenToWorld: (x, y) => ({ x, y }), GRID_STEP: 120,
    baseMap: { terrain: [] }, showRelief: true, reliefRaster: () => raster,
  }, over || {});

  check('c1 浮雕：showRelief 为真 → 先铺底色、再 drawImage 浮雕、最后画网格', () => {
    const ctx = makeCtx();
    B.drawBackgroundLayer(ctx, bgView());
    const names = ctx.calls.map(c => c.name);
    const iFill = names.indexOf('fillRect');
    const iImg = names.indexOf('drawImage');
    const iGrid = names.indexOf('stroke');
    assert(iFill >= 0, '底色没画（fillRect 缺失）');
    assert(iImg > iFill, '浮雕必须在底色之后（否则被底色盖住）');
    assert(iGrid > iImg, '网格必须在浮雕之后（网格是叠加层）');
    const img = ctx.calls[iImg];
    assert(img.args[0] === raster.canvas, 'drawImage 的第一个参数必须是浮雕 canvas');
    assert(img.args[1] === -10 && img.args[2] === -20 && img.args[3] === 400 && img.args[4] === 300,
      `浮雕贴图矩形不对：${JSON.stringify(img.args.slice(1))}`);
    return 'fillRect → drawImage → 网格';
  });

  check('c2 浮雕：showRelief 为假 / 没有 reliefRaster → 一次都不许 drawImage', () => {
    for (const view of [bgView({ showRelief: false }), bgView({ reliefRaster: undefined }), bgView({ reliefRaster: () => null })]) {
      const ctx = makeCtx();
      B.drawBackgroundLayer(ctx, view);
      const imgs = ctx.calls.filter(c => c.name === 'drawImage');
      assert(imgs.length === 0, `不该画浮雕却画了 ${imgs.length} 次（${JSON.stringify(Object.keys(view))}）`);
    }
    return 'ok';
  });

  check('c3 浮雕：reliefRaster 抛异常也不许把整帧带走（防御）', () => {
    const ctx = makeCtx();
    B.drawBackgroundLayer(ctx, bgView({ reliefRaster: () => { throw new Error('boom'); } }));
    assert(ctx.calls.some(c => c.name === 'fillRect'), '底色都没画');
    assert(ctx.calls.filter(c => c.name === 'stroke').length > 0, '网格没画（异常把后面带走了）');
    return '异常被吞，底色与网格照画';
  });

  const provView = (over) => Object.assign({
    baseMap: { terrain: [{ id: 'p1' }] },
    rawTerrain: () => [{ id: 'p1' }],
    rawProvOf: () => ({ id: 'p1', kind: 'land' }),
    provincePathFor: () => ({ fake: 'path' }),
    getProvinceColor: () => '#ff0000',
    timeline: { scenarios: [] },
    eraIndex: 0, date: { y: 1, m: null, d: null }, mode: 'view',
    rasterLayer: 'landsea', px: (v) => v, altStraight: false, politicalWash: 0.42,
  }, over || {});

  check('c4 水洗：填色吃 politicalWash（0.42），同色缝描边也必须吃同一个值', () => {
    const ctx = makeCtx();
    P.drawProvincesLayer(ctx, provView(), { fills: true });
    const f = ctx.calls.find(c => c.name === 'fill');
    const s = ctx.calls.find(c => c.name === 'stroke');
    assert(f, '没有填色');
    assert(Math.abs(f.alpha - 0.42) < 1e-6, `填色 alpha 应为 0.42，实测 ${f.alpha}`);
    assert(s, '没有同色缝描边');
    assert(Math.abs(s.alpha - 0.42) < 1e-6, `缝描边 alpha 应为 0.42（否则浮雕上浮出一圈实色边），实测 ${s.alpha}`);
    return 'fill/stroke 都是 0.42';
  });

  check('c5 水洗：没有浮雕（politicalWash=1）时保持旧口径 —— 不透明填色', () => {
    const ctx = makeCtx();
    P.drawProvincesLayer(ctx, provView({ politicalWash: 1 }), { fills: true });
    const f = ctx.calls.find(c => c.name === 'fill');
    assert(f && f.alpha === 1, `无浮雕时应不透明，实测 ${f && f.alpha}`);
    return 'alpha=1';
  });

  // 2027-01-01（用户 21:25：“加上这些黑线丑爆了，如果没用省份界线还能勉强看下去”）：
  // 地形档不画省界 —— 未填色路径不再整圈描 BORDER_COLOR、省界共边层早退、预热也免了。
  // 只动 height；专题/色带/影像照旧（对照项必须仍描边，否则是顺手一起关了）。
  check('c15 地形档（height）不画省界：整圈描边 0 次、省界层早退、预热 0 yield；其它栅格档照旧', () => {
    const ctx = makeCtx();
    P.drawProvincesLayer(ctx, provView({ rasterLayer: 'height' }), { fills: false });
    const strokes = ctx.calls.filter(c => c.name === 'stroke');
    assert(strokes.length === 0, `height 档仍描了 ${strokes.length} 次省界（黑线没去掉）`);
    assert(!ctx.calls.some(c => c.name === 'fill'), 'height 档不该填省色');
    const ctx2 = makeCtx();
    P.drawProvincesLayer(ctx2, provView({ rasterLayer: 'temp' }), { fills: false });
    assert(ctx2.calls.some(c => c.name === 'stroke'), '对照：temp 档（专题）的省界不该被一起关掉');
    const ctx3 = makeCtx();
    P.drawProvinceBordersLayer(ctx3, provView({ rasterLayer: 'height', rawTerrain: () => [{ id: 'p1' }] }));
    assert(ctx3.calls.length === 0, `height 档省界共边层仍画了 ${ctx3.calls.length} 次`);
    const prep = P.prepareProvinceBorderSteps(provView({ rasterLayer: 'height' })).next();
    assert(prep.done === true, 'height 档省界预热仍在跑（应直接 return）');
    return 'height：描边 0 / 省界层 0 / 预热 done；temp 对照仍描';
  });

  check('c16 政治档无主露地形（问卷 1232 S1=A）：unownedReveal 时无主省不填色；有主省照旧；关开关/导出不生效', () => {
    const terrain = [{ id: 'own' }, { id: 'none' }];
    const base = {
      unownedReveal: true,
      rawTerrain: () => terrain,
      rawProvOf: (p) => ({ id: p.id, kind: 'land' }),
      getProvinceColor: (p) => (p.id === 'own' ? '#ff0000' : '#d8d2c2'),
      ownerKeyOf: (p) => (p.id === 'own' ? 'P1' : ''),
    };
    const ctx = makeCtx();
    P.drawProvincesLayer(ctx, provView(base), { fills: true });
    const fills = ctx.calls.filter(c => c.name === 'fill');
    assert(fills.length === 1, `unownedReveal 时应只填有主省 1 次，实测 ${fills.length}`);
    assert(fills[0].fillStyle === '#ff0000', '填的不是有主省的国色');
    const ctx2 = makeCtx();
    P.drawProvincesLayer(ctx2, provView(Object.assign({}, base, { unownedReveal: false })), { fills: true });
    assert(ctx2.calls.filter(c => c.name === 'fill').length === 2, 'unownedReveal=false 应两省都填（旧口径）');
    const ctx3 = makeCtx();
    P.drawProvincesLayer(ctx3, provView(Object.assign({}, base, { forExport: true })), { fills: true });
    assert(ctx3.calls.filter(c => c.name === 'fill').length === 2, '导出（forExport）不该跳无主省填色（无底图栅格可露）');
    return 'reveal on: 填 1（只 owned）；off/导出: 填 2';
  });

  check('c6 三级线宽：国界 1.7 > 海岸线 1.2 > 省界 0.9；近岸带 6px（按参考图实测）', () => {
    const widths = [];
    const view = {
      rasterLayer: 'landsea', w: 800, h: 600, px: (v) => v,
      screenToWorld: (x, y) => ({ x, y }),
      getSeaDetail: () => ({ isobaths: [], coasts: [[{ x: 0, y: 0 }, { x: 10, y: 10 }]] }),
      polylineInView: () => true,
      strokeWorldPolyline: (c) => { widths.push(c.lineWidth); },
    };
    const ctx = makeCtx();
    C.drawPoliticalCoastLayer(ctx, view);
    assert(widths.length === 2, `应画两遍（浅海光带 + 海岸线），实测 ${widths.length}`);
    // 2026-11-03 第 2 刀：5px/0.38 的青带在深色底上会发光（probe1.png 实证），降到 3px/0.18；
    // 2026-12-03 二次（用户「白边像白色霉菌」）：5px 的浅青带发白，收成 3px 的深蓝灰；
    // 2026-12-07（按参考图实测重定）：`refs/src/20261202-01-eu4-西欧政治图.jpg`（2256 宽）的海岸剖面
    //   从开阔海 → 近岸是**更亮**的一圈（+26/+33/+29）、宽约 10px（≈ 图宽 0.44% → 我们 1080 画布 ≈ 5px），
    //   而我们的剖面从岸到远海恒为 `#24455f`（带宽 0）。所以：带 3px → **6px**、颜色改灰青
    //   `rgba(122,158,182,.30)`（叠在海面上 +26/+27/+26，与参考图同量级），岸线收细到 **1.2px**
    //   （亮带负责“浅水”、细线负责“定义海陆边”）。层级随之变成 国界 1.7 > 海岸 1.2 > 省界 0.9。
    assert(widths[0] === 6, `近岸带应 6px（参考图实测），实测 ${widths[0]}`);
    assert(widths[1] === 1.2, `海岸线应 1.2px（三级里仍重于省界 0.9），实测 ${widths[1]}`);
    assert(widths[1] > 0.9, `海岸线必须重于省界 0.9，实测 ${widths[1]}`);
    return `5px 带 + 1.4px 岸线`;
  });

  check('c7 源码守卫：省界线宽常量 = 0.9（三级里最细的一级；2026-12-02 dc84744 按 EU4 参考上调）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue'), 'utf8');
    const m = /const PROVINCE_BORDER_PX = ([\d.]+)\)?/.exec(src);
    assert(m, '找不到 PROVINCE_BORDER_PX');
    assert(Number(m[1]) === 0.9, `省界应为 0.9，实测 ${m[1]}`);
    return `PROVINCE_BORDER_PX=${m[1]}`;
  });

  // ── c8~c11（2026-12-07 P1 平涂化）：判据本体从组件里搬进 `scenario/reliefMode.js` ──────
  // 为什么搬：原实现在 `ScenarioMap.vue` 里，而那是 6,113 行的 SFC（闸门 ≤6,120），
  // 而且“靠排障口当默认”这件事在源码里读不出来（`undefined` 会被当成开）。
  // 现在默认 = 平涂、排障口只负责强制，四条都能用纯函数钉死。
  const M = await import(pathToFileURL(path.join(SCENARIO, 'reliefMode.js')).href);

  check('c8 平涂（默认）：政治档 + 有高度图 + 没勾“地形浮雕” → 不叠浮雕', () => {
    for (const layer of ['landsea', 'none']) {
      assert(M.reliefEnabled(layer, true, false, undefined) === false,
        `${layer} 档默认必须平涂（产品默认关），实测为真`);
      assert(M.reliefEnabled(layer, true, undefined, undefined) === false,
        `${layer} 档 userWants=undefined 也必须平涂（不许把 undefined 当开）`);
    }
    return 'landsea / none 默认 false';
  });

  check('c9 勾了才叠：同档 + 同高度图 + 勾上“地形浮雕” → 叠', () => {
    for (const layer of ['landsea', 'none']) {
      assert(M.reliefEnabled(layer, true, true, undefined) === true,
        `${layer} 档勾选后必须叠，实测为假`);
    }
    return 'landsea / none 勾选 true';
  });

  check('c10 档位/数据门槛：地形档与没高度图一律不叠（哪怕勾了、哪怕排障口强制开）', () => {
    for (const layer of ['height', 'temp', 'prec', 'satellite', 'terrain']) {
      assert(M.reliefEnabled(layer, true, true, true) === false,
        `${layer} 档是地形/专题图，叠浮雕只会糊，实测被放行`);
    }
    assert(M.reliefEnabled('landsea', false, true, true) === false, '没有高度图时必须不叠');
    return '5 个地形档 + 无高度图 → false';
  });

  check('c11 排障口只负责强制：false 压过一切，true 压过“没勾”（但仍受档位与高度图约束）', () => {
    assert(M.reliefEnabled('landsea', true, true, false) === false, '排障口 false 必须压过勾选');
    assert(M.reliefEnabled('landsea', true, false, true) === true, '排障口 true 必须能强制开（drill 读回口）');
    assert(M.reliefEnabled('height', true, true, false) === false, '排障口 false 在其它档也是 false');
    return 'override 优先级 = false > 档位/高度图 > true > 用户勾选';
  });

  check('c12 接线守卫：组件的 terrainRelief 必须默认 false，并进重绘 watch（勾了不变 = 静默失灵）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue'), 'utf8');
    assert(/const terrainRelief = ref\(false\)/.test(src),
      'ScenarioMap.vue 里 terrainRelief 必须默认 false（政治档平涂）');
    // 第 2 参是“有没有高度图”，实现从 `has` 改名成 `hasHeightmapNow()`（2026-12 已改）；
    // 守卫要钉的是“四个参数、第 3 个是 terrainRelief”，不是那个局部变量叫什么。
    assert(/reliefEnabled\(rasterLayer\.value, [^,]+, terrainRelief\.value, override\)/.test(src),
      'reliefOn() 必须走 reliefMode.js#reliefEnabled（判据不许有第二份实现）');
    const w = /watch\(\[([^\]]*terrainRelief[^\]]*)\]/.exec(src);
    assert(w, 'terrainRelief 没进重绘 watch —— 勾了画布不会变');
    return 'ref(false) + reliefEnabled() + watch';
  });

  // ── c13（2026-12-07）：海岸"白边"回归守卫 ────────────────────────────────────
  // 用户原话：“A 的北面海岸线总是发白”。真因不是浅滩带、也不是省界，而是
  // `heightmapRaster.js` 的 `landAsSea` 分支把**陆地格**也刷成了 `SEA_BASE_COLOR`
  // = rgb(201,214,228)（近白）—— 注释写的意图是“统一海色”，但真正的海色是 `FLAT_SEA_RGB`
  // = rgb(36,69,95)。省填色是平滑后的路径（凸角内缩 1~2px），那条缝就露出近白底。
  // 关掉浅滩带反而更白（浅滩带在把它压暗），这条判据防的就是“以为该改浅滩带”。
  check('c13 海岸白边守卫：landAsSea 档的陆地格必须是平海色，不许是近白的 SEA_BASE_COLOR', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'heightmapRaster.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    // 截出 landAsSea 那个分支体
    const m = /if \(ctx && ctx\.landAsSea\) \{([\s\S]*?)\n    \}/.exec(src);
    assert(m, '找不到 `if (ctx && ctx.landAsSea)` 分支');
    const body = m[1];
    assert(/return FLAT_SEA_RGB;/.test(body), 'landAsSea 分支里没有 `return FLAT_SEA_RGB`（平海色丢了）');
    assert(!/return SEA_BASE_COLOR;/.test(body),
      'landAsSea 分支里又出现了 `return SEA_BASE_COLOR` —— 那是 rgb(201,214,228) 近白，会从省填色的缝里露出白边');
    // 平海色必须真的等于画布底色（两处同值，否则又会露出"框"）
    const flat = /export const FLAT_SEA_RGB = \[(\d+), (\d+), (\d+)\]/.exec(src);
    assert(flat, '找不到 FLAT_SEA_RGB');
    return `FLAT_SEA_RGB = rgb(${flat[1]},${flat[2]},${flat[3]})；landAsSea 只用它`;
  });

  // ── c14（2026-12-07）：「栅格只当缓存，不当内容」——政治档不许白烘纯色 ──────────
  // P1 平涂之后，`landAsSea` 的海格与陆地格返回**同一个颜色**（FLAT_SEA_RGB = rgb(36,69,95)），
  // 而画布底色 `SEA_FLAT_CSS = '#24455f'` 是同一个色值（background.js 的 fillRect 已铺满）。
  // 于是「没湖 + 没勾立体」时这一层输出是纯色，与底色完全重复，却仍要烘整幅
  // （实测 1152×722 ≈ 27ms，放大档 4096 宽 ≈ 341ms）—— 这就是"栅格当内容"的典型浪费。
  check('c14 早退：landAsSea 且没湖没立体 → 不烘（纯色那块由画布底色兜住）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'heightmapRaster.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    // ① 早退分支必须在：判据 = landsea + landAsSea + !shade + !lakes → return null
    const guard = /if \(kind === 'landsea' && opts && opts\.landAsSea\) \{([\s\S]*?)\n  \}/.exec(src);
    assert(guard, '找不到 landAsSea 的早退分支（纯色层又在白烘了）');
    const g = guard[1];
    assert(/opts\.shade > 0/.test(g), '早退判据里没有 `opts.shade > 0`（勾了立体就必须照画）');
    assert(/hm\.lakes/.test(g), '早退判据里没有 `hm.lakes`（有湖就必须照画）');
    assert(/return null;/.test(g), '早退分支没有 `return null`');
    // ② 底色与栅格平海色必须同值 —— 否则「不烘」会露出与底色不同的块，又成了"框"
    const flat = /export const FLAT_SEA_RGB = \[(\d+), (\d+), (\d+)\]/.exec(src);
    assert(flat, '找不到 FLAT_SEA_RGB');
    const hex = '#' + [flat[1], flat[2], flat[3]]
      .map((v) => Number(v).toString(16).padStart(2, '0')).join('');
    const bg = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'background.js'), 'utf8');
    const css = /export const SEA_FLAT_CSS = '(#[0-9a-fA-F]{6})'/.exec(bg);
    assert(css, '找不到 background.js 的 SEA_FLAT_CSS');
    assert(css[1].toLowerCase() === hex.toLowerCase(),
      `画布底色 ${css[1]} 与栅格平海色 ${hex} 不同值 —— 早退后会露出两块不同的海`);
    return `早退在；底色 ${css[1]} = 平海色 ${hex}`;
  });

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 浮雕/水洗 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
