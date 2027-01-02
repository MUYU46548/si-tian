#!/usr/bin/env node
/**
 * Node 单元测试：政治档“无主露真地形”（2027-01-02 · 问卷 1232-sitian-terrain-landscape S1=A）
 *
 * 背景：S1 选了“无主露真地形（EU4 口径）”——政治档（landsea）垫地形栅格（海仍平涂），
 * 无主省份跳国色填充露地形；有主照旧。本文件钉死的四件事（纯函数，错了不会抛，只会“改了没反应”）：
 *
 *   u1 开关默认开：`unownedTerrainEnabled()` 默认 true；`__SITIAN_UNOWNED_TERRAIN__=false` → false
 *   u2 走哪条渲染：`useScenarioBaseRaster` —— height 永远 true；landsea 跟开关；其它档 false
 *   u3 缓存指纹：`terrainLayerMaskKey` 随开关变（切开关不能命中旧图）
 *   u4 `flatSea`：政治档垫图的海**必须**是平海 FLAT_SEA_RGB（不带地形档的近岸浅带）；
 *      陆地像素与不传 flatSea 时一致（只影响海，不改地形）
 *
 * 用法：node scripts/tests/unit/test_unowned_terrain.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `unowned-terrain-${process.pid}-${Date.now()}`);

// 产品源码是打包器风格（相对 import 不带 .js）；Node ESM 要扩展名 → 拷到 TMP 并补 .js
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

(async () => {
  const TLR = await import(pathToFileURL(path.join(TMP, 'scenario', 'terrainLayerRaster.js')).href);
  const TR = await import(pathToFileURL(path.join(TMP, 'utils', 'terrainRaster.js')).href);
  const HR = await import(pathToFileURL(path.join(TMP, 'utils', 'heightmapRaster.js')).href);
  const FLAT = HR.FLAT_SEA_RGB;

  check('u1 开关默认开；__SITIAN_UNOWNED_TERRAIN__=false → 关', () => {
    assert(typeof TLR.unownedTerrainEnabled === 'function', '缺 unownedTerrainEnabled 导出');
    assert(TLR.unownedTerrainEnabled() === true, '默认应为开（问卷 S1=A）');
    globalThis.window = { __SITIAN_UNOWNED_TERRAIN__: false };
    try {
      assert(TLR.unownedTerrainEnabled() === false, '排障口 false 没关掉');
      globalThis.window.__SITIAN_UNOWNED_TERRAIN__ = true;
      assert(TLR.unownedTerrainEnabled() === true, '排障口 true 没开');
    } finally { delete globalThis.window; }
    return '关/开都认';
  });

  check('u2 走哪条渲染：height 永远走新渲染；landsea 跟开关；terrain/satellite 永不走', () => {
    const f = TLR.useScenarioBaseRaster;
    assert(typeof f === 'function', '缺 useScenarioBaseRaster 导出');
    assert(f('height') === true, 'height 不走新渲染了');
    assert(f('landsea') === true, 'landsea 默认应走新渲染（无主露地形）');
    assert(f('terrain') === false && f('satellite') === false, 'terrain/satellite 不该被带去');
    globalThis.window = { __SITIAN_UNOWNED_TERRAIN__: false };
    try {
      assert(f('landsea') === false, '关掉开关后 landsea 应退回旧口径');
      assert(f('height') === true, '关掉开关不该把 height 也关掉');
    } finally { delete globalThis.window; }
    return 'height 恒新；landsea 跟开关；其它旧';
  });

  check('u3 掩膜缓存指纹随开关变（切开关不能命中旧图）', () => {
    const bm = {};
    const a = TLR.terrainLayerMaskKey(bm);
    globalThis.window = { __SITIAN_UNOWNED_TERRAIN__: false };
    try {
      const b = TLR.terrainLayerMaskKey(bm);
      assert(a !== b, `开关变了指纹没变：${a}`);
    } finally { delete globalThis.window; }
    return `on≠off`;
  });

  check('u4 flatSea：海=平海 FLAT_SEA_RGB（无近岸浅带），陆地像素不受影响', () => {
    const cols = 14, rows = 10, spacing = 20;
    const pts = [];
    const h = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      pts.push([c * spacing, r * spacing]);
      h[r * cols + c] = (c >= 5 && c <= 8 && r >= 3 && r <= 6) ? 45 + (c - 5) * 6 : 10;
    }
    const hm = { h, grid: { cellsX: cols, cellsY: rows, spacing, points: pts } };
    const oFlat = TR.renderTerrainPixels(hm, { bakeWidth: 120, flatSea: true });
    const oNear = TR.renderTerrainPixels(hm, { bakeWidth: 120 });
    assert(oFlat && oNear, 'renderTerrainPixels 返回空');
    const px = (out, wx, wy) => {
      const sx = Math.floor((wx - out.minX) * out.ppu), sy = Math.floor((wy - out.minY) * out.ppu);
      assert(sx >= 0 && sx < out.w && sy >= 0 && sy < out.h, `像素越界 (${wx},${wy})`);
      const p = (sy * out.w + sx) * 4;
      return [out.rgba[p], out.rgba[p + 1], out.rgba[p + 2]];
    };
    // 不依赖“一定有浅带”：直接用 landMask —— flatSea 下**每一个海像素都必须是平海**，
    // 陆地像素两版逐像素一致（flatSea 只动海）。
    const landMask = oFlat.landMask;
    assert(landMask && landMask.length === oFlat.w * oFlat.h, 'renderTerrainPixels 缺 landMask');
    let sea = 0, seaFlat = 0, seaBandInNear = 0, landSame = 0, landDiff = 0;
    for (let i = 0; i < landMask.length; i++) {
      const p = i * 4;
      const fFlat = oFlat.rgba[p] === FLAT[0] && oFlat.rgba[p + 1] === FLAT[1] && oFlat.rgba[p + 2] === FLAT[2];
      const nFlat = oNear.rgba[p] === FLAT[0] && oNear.rgba[p + 1] === FLAT[1] && oNear.rgba[p + 2] === FLAT[2];
      if (!landMask[i]) {
        sea++;
        if (fFlat) seaFlat++;
        if (!nFlat) seaBandInNear++;
      } else if (oFlat.rgba[p] === oNear.rgba[p] && oFlat.rgba[p + 1] === oNear.rgba[p + 1]
        && oFlat.rgba[p + 2] === oNear.rgba[p + 2]) landSame++;
      else landDiff++;
    }
    assert(sea > 100, `海像素太少：${sea}`);
    // 海：纯海像素都必须是平海；掩膜=0 的少量像素是海岸抗锯齿（landAlpha 0..0.5 的过渡），
    //     它们本来就混了地形色，允许不是平海 → 要求 ≥90% 是平海。
    assert(seaFlat / sea >= 0.9, `flatSea 下只有 ${seaFlat}/${sea} 个海像素是平海色（应 ≥90%）`);
    // 陆地：绝大多数着陆像素两版一致；差异只应出在海岸抗锯齿那一圈（flatSea 改了混色用的海色）。
    assert(landDiff <= (landSame + landDiff) * 0.1 && landSame > 100,
      `flatSea 改到太多陆地像素（same=${landSame} diff=${landDiff}）`);
    return `海 ${sea} 点中 ${seaFlat} 点=平海（near 带浅带 ${seaBandInNear} 点）；陆 ${landSame} 点一致 / ${landDiff} 点岸边抗锯齿`;
  });

  // 汇总
  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  —— ' + r.detail : ''));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  console.log('');
  console.log(`=== 无主露真地形 ${results.length - bad.length}/${results.length} ${bad.length ? '失败' : '通过'} ===`);
  process.exit(bad.length ? 1 : 0);
})();
