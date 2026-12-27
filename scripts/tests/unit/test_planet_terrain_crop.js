#!/usr/bin/env node
/**
 * Node 单元测试：planetTerrainCrop.js（裁切行星地形 → 区域视口）
 * 纯函数、无 DOM。验证：视口裁切 / 世界坐标对齐 / 群系配色 / 兜底 / 不修改输入。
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
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-terraincrop-'));
  for (const f of ['heightMath.js', 'biomeColors.js', 'planetTerrainCrop.js']) fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const T = await import(pathToFileURL(path.join(tmp, 'planetTerrainCrop.js')).href + '?t=' + Date.now());
  const B = await import(pathToFileURL(path.join(tmp, 'biomeColors.js')).href + '?t=' + Date.now());

  // 3×3 网格，spacing=10，点坐标 (0,0),(10,0),(20,0) / (0,10)...
  const hm = {
    h: [20, 20, 20, 20, 20, 20, 20, 20, 20],
    biome: [0, 1, 2, 5, 6, 7, 11, 12, 13], // ocean/hot_desert/cold_desert/...
    grid: {
      points: [[0,0],[10,0],[20,0],[0,10],[10,10],[20,10],[0,20],[10,20],[20,20]],
      spacing: 10, cellsX: 3, cellsY: 3, count: 9,
    },
  };

  check('cropCellColor：编码→BIOME_COLORS 同源（0=ocean）', () => {
    assert(T.cropCellColor(0) === B.BIOME_COLORS.ocean, '0 应为 ocean 色');
    assert(T.cropCellColor(6) === B.BIOME_COLORS.temperate_deciduous, '6 应为 temperate_deciduous');
    assert(T.cropCellColor(13) === B.BIOME_COLORS.mediterranean, '13 应为 mediterranean');
  });

  check('cropCellColor：非法编码落兜底色', () => {
    assert(T.cropCellColor(-1, '#fff') === '#fff', '负数应兜底');
    assert(T.cropCellColor(999, '#fff') === '#fff', '越界应兜底');
  });

  check('cropPlanetTerrain：视口只裁出范围内单元', () => {
    const r = T.cropPlanetTerrain(hm, { minX: 5, minY: 5, maxX: 15, maxY: 15 });
    assert(r.total === 9 && r.visible === 1, `应只裁出中心 1 格：${JSON.stringify({total:r.total,visible:r.visible})}`);
    assert(r.cells[0].x === 5 && r.cells[0].y === 5, '单元左下角 = 点-半间距');
    assert(r.cells[0].size === 10, 'size=spacing');
  });

  check('cropPlanetTerrain：世界坐标对齐（点在哪就裁到哪）', () => {
    const r = T.cropPlanetTerrain(hm, { minX: -1, minY: -1, maxX: 1, maxY: 1 });
    assert(r.visible === 1 && r.cells[0].x === -5 && r.cells[0].y === -5, '原点单元应在 (-5,-5)');
  });

  check('cropPlanetTerrain：padding 扩大裁切范围', () => {
    const r0 = T.cropPlanetTerrain(hm, { minX: 5, minY: 5, maxX: 15, maxY: 15 });
    const r1 = T.cropPlanetTerrain(hm, { minX: 5, minY: 5, maxX: 15, maxY: 15 }, { padding: 10 });
    assert(r1.visible > r0.visible, `padding 应裁出更多：${r0.visible} → ${r1.visible}`);
  });

  check('cropPlanetTerrain：空格/无 biome 落兜底色', () => {
    const noBiome = { h: hm.h, grid: hm.grid };
    const r = T.cropPlanetTerrain(noBiome, { minX: -1, minY: -1, maxX: 25, maxY: 25 });
    assert(r.visible === 9 && r.cells.every(c => c.color === '#A3C4BC'), '无 biome 应全兜底');
  });

  check('cropPlanetTerrain：不修改输入', () => {
    const before = JSON.stringify(hm);
    T.cropPlanetTerrain(hm, { minX: 0, minY: 0, maxX: 20, maxY: 20 });
    assert(JSON.stringify(hm) === before, '不应修改输入 heightmap');
  });

  check('cropPlanetTerrain：空数据/无 bounds 不崩', () => {
    assert(T.cropPlanetTerrain(null, { minX:0,minY:0,maxX:1,maxY:1 }).visible === 0, 'null 应返回空');
    assert(T.cropPlanetTerrain(hm, null).visible === 0, '无 bounds 应返回空');
  });

  check('cropPlanetTerrain：视口外全部裁掉', () => {
    const r = T.cropPlanetTerrain(hm, { minX: 1000, minY: 1000, maxX: 2000, maxY: 2000 });
    assert(r.visible === 0 && r.total === 9, '视口外应 0 可见');
  });

  check('cropPlanetTerrain：每格颜色来自对应 biome 编码', () => {
    const r = T.cropPlanetTerrain(hm, { minX: -1, minY: -1, maxX: 21, maxY: 21 });
    assert(r.cells[0].color === B.BIOME_COLORS.ocean, '第 0 格 ocean');
    assert(r.cells[1].color === B.BIOME_COLORS.hot_desert, '第 1 格 hot_desert');
  });

  check('空间索引：规律网格 O(可见格) 与全表扫描逐字段一致（含 padding / 边界 / 大网格）', () => {
    const idx = T.buildTerrainCellIndex(hm);
    assert(idx.kind === 'regular', '3×3 规律网格应走 regular 索引');
    const views = [
      { minX: 5, minY: 5, maxX: 15, maxY: 15 },
      { minX: -1, minY: -1, maxX: 1, maxY: 1 },
      { minX: -50, minY: -50, maxX: 100, maxY: 100 },
      { minX: 1000, minY: 1000, maxX: 2000, maxY: 2000 },
      { minX: 10, minY: 0, maxX: 20, maxY: 20 },
    ];
    for (const vp of views) {
      for (const pad of [0, 1, 10]) {
        const a = T.cropPlanetTerrain(hm, vp, { padding: pad, noIndex: true });
        const b = T.cropPlanetTerrainIndexed(idx, vp, { padding: pad });
        assert(JSON.stringify(a) === JSON.stringify(b), `索引与全表扫描不一致：${JSON.stringify(vp)} pad=${pad}`);
      }
    }
    // 大网格：512×512（262144 点）只裁 4800 格，输出一致且 total 仍报全量
    const cols = 512, rows = 512, sp = 14.4, n = cols * rows;
    const pts = new Array(n), bio = new Uint8Array(n);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c; pts[i] = [c * sp, r * sp]; bio[i] = (r + c) % 7;
    }
    const big = { h: null, biome: bio, grid: { points: pts, spacing: sp, cellsX: cols, cellsY: rows, count: n } };
    const vp = { minX: 2000, minY: 2000, maxX: 2000 + 80 * sp, maxY: 2000 + 60 * sp };
    const a = T.cropPlanetTerrain(big, vp, { padding: 1, noIndex: true });
    const b = T.cropPlanetTerrain(big, vp, { padding: 1 });
    assert(a.total === n && a.visible === 4800, '大网格裁切读数');
    assert(JSON.stringify(a) === JSON.stringify(b), '大网格索引与全表扫描逐字段一致');
    return `3×3×15 组 + 512²→${b.visible} 格全一致`;
  });

  check('空间索引：非规律点集退回空间哈希，输出与全表扫描同序；biome 换引用自动重建', () => {
    const irr = { biome: [0, 1, 2, 3], grid: { points: [[0, 0], [10, 3], [3, 10], [17, 21]], spacing: 10 } };
    const idx = T.buildTerrainCellIndex(irr);
    assert(idx.kind === 'hash', '非规律点集应走 hash 索引');
    const vp = { minX: -5, minY: -5, maxX: 30, maxY: 30 };
    assert(JSON.stringify(T.cropPlanetTerrain(irr, vp, { noIndex: true })) === JSON.stringify(T.cropPlanetTerrain(irr, vp)), 'hash 输出应逐字段一致');
    // 自动缓存：同 heightmap 换 biome 引用 → 颜色跟着变（不读旧索引）
    const hm2 = { h: hm.h, biome: hm.biome, grid: hm.grid };
    const before = T.cropPlanetTerrain(hm2, vp).cells[0].color;
    hm2.biome = hm2.biome.map(() => 0);
    const after = T.cropPlanetTerrain(hm2, vp).cells[0].color;
    assert(before === B.BIOME_COLORS.ocean && after === B.BIOME_COLORS.ocean, 'biome 变化缓存不失效的基线');
    hm2.biome = hm2.biome.map(() => 6);
    assert(T.cropPlanetTerrain(hm2, vp).cells[0].color === B.BIOME_COLORS.temperate_deciduous, '换 biome 引用后应重建索引，颜色更新');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 行星地形裁切：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
