#!/usr/bin/env node
/**
 * Node 单元测试：地形档 WebGL2 逐像素（2027-01-02 · 问卷 1232-sitian-terrain-vector-render S1=A）
 *
 * 背景：地形档/政治档无主露地形的底图不再靠“固定宽烘焙位图 + 拉伸”（bakeWidthFor 封顶 1152
 * → 110% 拉 1.54×、314% 拉 4.4×，越放大越糊），改 WebGL2 片元着色器按屏幕设备像素逐像素算。
 * 本文件钉死能纯 Node 验的几件事（GL 画面本身在真机截图里验，不在 Node）：
 *
 *   g1 开关/回退：无 document → 用不了 GL；`__SITIAN_TERRAIN_WEBGL__ = false` → false；
 *      `drawScenarioBaseGL` 在 Node 一律 false（调用方回旧烘焙，不能抛）
 *   g2 与 CPU 同源的场：terrainGLPrep / terrainGLRect 与 renderTerrainPixels 同一份矩形与字段；
 *      色板/梯度表有值；坡度归一化 K=0.40/p80、按 ppu 取档缓存、确定
 *   g3 掩膜：有省环时栅格化到 2048…4096 宽（按世界宽定）、陆地/海都有、确定、二次调用同一份；
 *      没环 → null（着色器走 maskH 阈值口径）
 *   g4 源码守卫：GLSL 是 ES 3.00、WebGL2、浮点 RT 扩展、两个 program、排障口都在；无 Math.random
 *
 * 用法：node scripts/tests/unit/test_terrain_gl.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `terrain-gl-${process.pid}-${Date.now()}`);

fs.cpSync(path.join(SRC, 'utils'), path.join(TMP, 'utils'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'scenario'), { recursive: true });
for (const f of ['terrainLayerRaster.js', 'terrainGLRaster.js']) fs.copyFileSync(path.join(SRC, 'scenario', f), path.join(TMP, 'scenario', f));
{
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g, (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixSpec(fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')));
    }
  };
  walk(TMP);
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
}

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function makeHm() {
  const cols = 14, rows = 10, spacing = 20;
  const pts = [];
  const h = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    pts.push([c * spacing, r * spacing]);
    h[r * cols + c] = (c >= 5 && c <= 8 && r >= 3 && r <= 6) ? 45 + (c - 5) * 6 : 10;
  }
  const hm = { h, grid: { cellsX: cols, cellsY: rows, spacing, points: pts } };
  // 10 个陆地省（≥ PROVINCE_MASK_MIN=8 → 掩膜走“省并集”口径）：铺满格点范围
  const terrain = [];
  for (let i = 0; i < 10; i++) {
    const x0 = (i % 5) * 60, y0 = Math.floor(i / 5) * 100;
    terrain.push({
      id: `p${i}`, kind: 'land',
      points: [{ x: x0, y: y0 }, { x: x0 + 60, y: y0 }, { x: x0 + 60, y: y0 + 100 }, { x: x0, y: y0 + 100 }],
    });
  }
  return { hm, baseMap: { terrain } };
}

(async () => {
  const TR = await import(pathToFileURL(path.join(TMP, 'utils', 'terrainRaster.js')).href);
  const TG = await import(pathToFileURL(path.join(TMP, 'utils', 'terrainGL.js')).href);
  const TLR = await import(pathToFileURL(path.join(TMP, 'scenario', 'terrainLayerRaster.js')).href);
  const { hm, baseMap } = makeHm();
  const geo = { landRings: baseMap.terrain.map((p) => p.points), landKey: 'unit-gl' };

  check('g1 开关/回退：无 document → 用不了 GL；排障口 false 关；drawScenarioBaseGL 不抛、一律 false', () => {
    assert(typeof TG.terrainWebGLEnabled === 'function', '缺 terrainWebGLEnabled 导出');
    assert(TG.terrainWebGLEnabled() === false, 'Node 无 document 应判用不了 GL');
    globalThis.document = { createElement: () => ({ getContext: () => null }) };
    const hadGl2 = 'WebGL2RenderingContext' in globalThis;
    if (!hadGl2) globalThis.WebGL2RenderingContext = function WebGL2RenderingContext() {};
    try {
      assert(TG.terrainWebGLEnabled() === true, '有 document 且未关排障口，开关应开（能不能起 GL 由 ensureState 判）');
      globalThis.window = { __SITIAN_TERRAIN_WEBGL__: false };
      try { assert(TG.terrainWebGLEnabled() === false, '__SITIAN_TERRAIN_WEBGL__=false 没关掉'); } finally { delete globalThis.window; }
      const fakeCtx = {};
      assert(TG.drawTerrainGL(fakeCtx, { hm, glOpts: geo, camX: 0, camY: 0, camScale: 1, dpr: 1, bw: 100, bh: 80 }) === false,
        'Node 里拿不到 webgl2 必须返回 false（回退旧烘焙）不能抛');
      assert(TLR.drawScenarioBaseGL(fakeCtx, 'height', { hm, baseMap, camX: 0, camY: 0, camScale: 1, dpr: 1, bw: 100, bh: 80 }) === false,
        'drawScenarioBaseGL 在 Node 应 false');
      assert(TLR.drawScenarioBaseGL(fakeCtx, 'terrain', { hm, baseMap }) === false, 'terrain 档不该被 GL 接管');
    } finally { delete globalThis.document; if (!hadGl2) delete globalThis.WebGL2RenderingContext; }
    return 'Node 回退安全、排障口认';
  });

  check('g2 与 CPU 同源：prep/rect 与 renderTerrainPixels 同一份；色板/梯度表有值；K=0.40/p80 且按 ppu 缓存', () => {
    const out = TR.renderTerrainPixels(hm, { bakeWidth: 120 });
    assert(out, 'renderTerrainPixels 返回空（夹具高度图有问题）');
    const prep = TR.terrainGLPrep(hm, {});
    const rect = TR.terrainGLRect(hm, {});
    assert(prep && rect, '缺 terrainGLPrep / terrainGLRect 导出或返回空');
    assert(prep.cols === 14 && prep.rows === 10, `格数不符：${prep.cols}x${prep.rows}`);
    assert(prep.hSm && prep.hSm.length === 140 && prep.hSm2 && prep.hSmPeak, '缺平滑场 hSm/hSm2/hSmPeak');
    assert(Math.abs(rect.minX - out.minX) < 1e-9 && Math.abs(rect.minY - out.minY) < 1e-9
      && Math.abs(rect.w - out.worldW) < 1e-9 && Math.abs(rect.h - out.worldH) < 1e-9,
      `rect 与 CPU 不一致：${JSON.stringify(rect)} vs ${out.minX},${out.minY},${out.worldW},${out.worldH}`);
    const pal = TR.terrainGLPalette();
    assert(pal && pal.hypso.length === 7 && pal.hypso.every((c) => c.length === 3), '色板缺 7 级 HYPSO');
    assert(pal.light1.length === 3 && pal.light2.length === 3, '缺光方向');
    assert(Math.abs(Math.hypot(...pal.light1) - 1) < 1e-6, 'LIGHT_1 没归一');
    const grad = TR.terrainGLGrad();
    assert(grad && grad.length === 2048, `梯度表长度应 2048，实测 ${grad && grad.length}`);
    const s1 = TR.terrainGLSlope(hm, {}, 2);
    const s2 = TR.terrainGLSlope(hm, {}, 2);
    assert(s1 === s2, '同 ppu 二次调用应命中缓存（同一对象）');
    assert(s1.K > 0 && s1.KM > 0 && Math.abs(s1.K - 0.40 / s1.p80) < 1e-9 && Math.abs(s1.KM - 0.55 / s1.p80M) < 1e-9,
      `K 口径不符：K=${s1.K} p80=${s1.p80}`);
    const s3 = TR.terrainGLSlope(hm, {}, 8);
    assert(s3 !== s1, '不同 ppu 应重新估 p80（有缓存档）');
    return `rect 同源 · HYPSO 7 级 · K=${s1.K.toFixed(2)}(p80 ${s1.p80.toFixed(2)})/ppu8 K=${s3.K.toFixed(2)}(p80 ${s3.p80.toFixed(2)})`;
  });

  check('g3 掩膜：有省环 → 2048…4096 宽（按世界宽）、陆海都有、确定、二次同一份；没环 → null', () => {
    const m1 = TR.terrainGLMask(hm, geo);
    const m2 = TR.terrainGLMask(hm, geo);
    assert(m1 && m2, '有省环时应给出掩膜纹理');
    assert(m1 === m2, '同口径二次调用应同一份（缓存在 prep 上）');
    const rect = TR.terrainGLRect(hm, {});
    assert(m1.w === 2048, `掩膜宽应夹 2048（cols 14 → 2×=28），实测 ${m1.w}`);
    assert(Math.abs(m1.h / m1.w - rect.h / rect.w) < 0.01, `掩膜长宽比没跟世界走：${m1.w}x${m1.h} vs ${rect.w}x${rect.h}`);
    assert(m1.data.length === m1.w * m1.h && m1.data instanceof Uint8Array, '掩膜数据长度/类型不对');
    let land = 0, sea = 0;
    for (let i = 0; i < m1.data.length; i += 7) { if (m1.data[i] > 200) land++; else if (m1.data[i] === 0) sea++; }
    assert(land > 50 && sea > 50, `掩膜陆/海像素太少：land=${land} sea=${sea}`);
    const noRings = TR.terrainGLMask(hm, {});
    assert(noRings === null, '没环应返回 null（着色器走 maskH 阈值口径）');
    return `${m1.w}x${m1.h} 陆/海采样 ${land}/${sea}；无环 null`;
  });

  check('g4 源码守卫：GLSL ES3 两段、WebGL2+浮点 RT、排障口、无 Math.random', () => {
    const src = fs.readFileSync(path.join(SRC, 'utils', 'terrainGL.js'), 'utf8');
    assert(!/Math\s*\.\s*random/.test(src), 'terrainGL.js 里出现 Math.random（确定性，Spec S-11）');
    assert(/#version 300 es/.test(src), '缺 GLSL ES 3.00 声明');
    assert(/FRAG_FIELD/.test(src) && /FRAG_COLOR/.test(src), '缺两段片元着色器');
    assert(/getContext\('webgl2'/.test(src), '没用 webgl2 上下文');
    assert(/EXT_color_buffer_float/.test(src), '没查浮点渲染目标扩展（拿不到要回退）');
    assert(/__SITIAN_TERRAIN_WEBGL__/.test(src), '缺强制回退排障口');
    assert(/__SITIAN_TERRAIN_GL__/.test(src), '缺排障读数口');
    assert(/drawImage\(st\.canvas/.test(src), '缺把 GL 画布贴进 2D 主画布这一步');
    const nm = (src.match(/hashBits/g) || []).length;
    assert(nm >= 2, 'perlin 噪声没搬过来（应在 GLSL 里）');
    const tlr = fs.readFileSync(path.join(SRC, 'scenario', 'terrainLayerRaster.js'), 'utf8');
    assert(/drawScenarioBaseGL/.test(tlr) && /terrainLayerMaskKey/.test(tlr), '接线没走同一份掩膜键');
    const map = fs.readFileSync(path.join(SRC, 'components', 'ScenarioMap.vue'), 'utf8');
    assert(/drawScenarioBaseGL\(c, kind,/.test(map), 'ScenarioMap.drawRasterLayer 没调 GL 入口');
    return '两段 GLSL + 回退口 + 同源掩膜键都在';
  });

  // 汇总
  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  —— ' + r.detail : ''));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  console.log('');
  console.log(`=== 地形档 WebGL2 逐像素 ${results.length - bad.length}/${results.length} ${bad.length ? '失败' : '通过'} ===`);
  process.exit(bad.length ? 1 : 0);
})();
