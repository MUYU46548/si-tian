#!/usr/bin/env node
/**
 * Node 单元测试：3D 地表景观纯 JS 内核（移植自 Terrace Lab，MIT）
 *
 * 覆盖：heightmap 区域裁切、三角网格与法线、林地站点（群系/水面/坡度/间距/可复现）、
 *       分块聚合、热力侵蚀 + Priority-Flood + D8 汇流。
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

function makeHeightmap(cols, rows, spacing, fn, biomeFn) {
  const points = [];
  const h = [];
  const biome = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      points.push([c * spacing, r * spacing]);
      h.push(fn(c, r));
      biome.push(biomeFn ? biomeFn(c, r) : 0);
    }
  }
  return { h, biome, grid: { points, spacing, cellsX: cols, cellsY: rows, count: cols * rows } };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-landscape-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const f of ['biomeColors.js', 'heightMath.js']) {
    fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  }
  fs.mkdirSync(path.join(tmp, 'landscape'), { recursive: true });
  for (const f of ['terrainGrid.js', 'floraSites.js', 'hydrology.js']) {
    fs.copyFileSync(path.join(SRC, 'landscape', f), path.join(tmp, 'landscape', f));
  }
  const url = (f) => pathToFileURL(path.join(tmp, 'landscape', f)).href + '?t=' + Date.now();
  const T = await import(url('terrainGrid.js'));
  const F = await import(url('floraSites.js'));
  const H = await import(url('hydrology.js'));

  // 20×20 网格、间距 14.4；中间是森林(8=temperate_rainforest)，其余海洋(0)
  const hm = makeHeightmap(20, 20, 14.4, (c, r) => {
    const d = Math.hypot(c - 10, r - 10);
    return d < 7 ? 30 + (7 - d) * 2 : 15;
  }, (c, r) => (Math.hypot(c - 10, r - 10) < 7 ? 8 : 0));

  check('G1 区域裁切：中心对齐、格值与坐标正确、不越界', () => {
    const region = T.sampleHeightmapRegion(hm, { x: 10 * 14.4, y: 10 * 14.4 }, { cols: 8, rows: 8 });
    assert(region && region.cols === 8 && region.rows === 8, '裁切尺寸错');
    assert(region.originX === 6 * 14.4 && region.originY === 6 * 14.4, '原点未对齐中心：' + region.originX);
    assert(Math.abs(region.h[2 * 8 + 2] - hm.h[8 * 20 + 8]) < 1e-4, '中心格值错');
    assert(T.sampleHeightmapRegion(null, { x: 0, y: 0 }) === null, '无效输入须返回 null');
  });

  check('G2 三角网格：顶点/索引数、法线朝上、顶点色来自唯一色表', () => {
    const region = T.sampleHeightmapRegion(hm, { x: 144, y: 144 }, { cols: 8, rows: 8 });
    const geo = T.buildTerrainGeometry(region, { elevationScale: 1 });
    assert(geo.positions.length === 64 * 3 && geo.indices.length === 7 * 7 * 6, '数组长度错');
    assert(geo.normals[1] > 0.5, '法线须朝 +Y');
    // 中心 (c=4,r=4) 对应全局 (10,10) biome=8 → temperate_rainforest '#409C43'
    const i = 4 * 8 + 4;
    assert(Math.abs(geo.colors[i * 3] - 0x40 / 255) < 1e-3, '顶点色未按 biomeColors 取');
    assert(Math.abs(geo.positions[i * 3 + 1] - (region.h[i] - 20)) < 1e-3, '高度未减去海平面');
  });

  check('G3 贴地插值：heightAtRegion 与 biomeAtRegion 读回一致', () => {
    const region = T.sampleHeightmapRegion(hm, { x: 144, y: 144 }, { cols: 8, rows: 8 });
    const x = region.originX + 3.5 * region.spacing;
    const z = region.originY + 3.5 * region.spacing;
    const hh = T.heightAtRegion(region, x, z);
    assert(hh > 30 && hh < 50, '插值高度越界：' + hh);
    assert(T.biomeAtRegion(region, x, z) === 8, '群系读回错');
  });

  check('G4 坡向明暗：shade=true 时山脊两侧一明一暗、颜色不越界', () => {
    // 山脊：h 沿 c 先升后降 → 左坡朝 +x、右坡朝 -x，光从左上来 ⇒ 一侧亮一侧暗
    const ridge = makeHeightmap(12, 10, 14.4, (c) => 20 + 4 * Math.min(c, 11 - c));
    const region = T.sampleHeightmapRegion(ridge, { x: 72, y: 72 }, { cols: 12, rows: 10 });
    const plain = T.buildTerrainGeometry(region, { elevationScale: 1 });
    const shaded = T.buildTerrainGeometry(region, { elevationScale: 1, shade: true });
    assert(shaded.colors.every((v) => v >= 0 && v <= 1), '明暗后颜色越界');
    const lum = (g, c) => {
      let s = 0;
      for (let r = 0; r < 10; r++) { const i = (r * 12 + c) * 3; s += g.colors[i] + g.colors[i + 1] + g.colors[i + 2]; }
      return s / 10;
    };
    const left = lum(shaded, 1), right = lum(shaded, 10);
    const plainL = lum(plain, 1), plainR = lum(plain, 10);
    assert(Math.abs(plainL - plainR) < 1e-6, '未 shade 时两侧应同色');
    assert(Math.abs(left - right) > 0.05, '坡向明暗未生效：左右差 ' + Math.abs(left - right));
  });

  check('F1 林地：只长在陆地、确定性可复现、满足最小间距', () => {
    const region = T.sampleHeightmapRegion(hm, { x: 144, y: 144 }, { cols: 16, rows: 16 });
    const a = F.generateFloraSites(region, { seed: 1743, minSpacing: region.spacing * 0.62 });
    const b = F.generateFloraSites(region, { seed: 1743, minSpacing: region.spacing * 0.62 });
    assert(a.length > 20, '森林站点太少：' + a.length);
    assert(JSON.stringify(a) === JSON.stringify(b), '同种子不可复现');
    assert(a.every((s) => s.y > 0), '水面/海平面下不应长树');
    let minD = Infinity;
    for (let i = 0; i < a.length; i++) {
      for (let j = i + 1; j < a.length; j++) {
        minD = Math.min(minD, Math.hypot(a[i].x - a[j].x, a[i].z - a[j].z));
      }
    }
    assert(minD >= region.spacing * 0.62 - 1e-6, '最小间距未守住：' + minD);
    assert(a.every((s) => F.TREE_COLORS[s.species] && F.TREE_SIZE[s.species]), '存在未登记树种');
  });

  check('F2 林地：全海洋 / 全冰川不长树，分块聚合中心正确', () => {
    const sea = T.sampleHeightmapRegion(makeHeightmap(10, 10, 14.4, () => 20, () => 0), { x: 72, y: 72 }, { cols: 8, rows: 8 });
    assert(F.generateFloraSites(sea, { seed: 7 }).length === 0, '海洋长树了（h=20 但 biome=0）');
    const ice = T.sampleHeightmapRegion(makeHeightmap(10, 10, 14.4, () => 45, () => 11), { x: 72, y: 72 }, { cols: 8, rows: 8 });
    assert(F.generateFloraSites(ice, { seed: 7 }).length === 0, '冰川长树了');
    const region = T.sampleHeightmapRegion(hm, { x: 144, y: 144 }, { cols: 16, rows: 16 });
    const sites = F.generateFloraSites(region, { seed: 1743 });
    const chunks = F.chunkSites(sites, 40);
    assert(chunks.length > 0 && chunks.reduce((s, c) => s + c.sites.length, 0) === sites.length, '分块丢站点');
    assert(chunks.every((c) => Number.isFinite(c.cx) && Number.isFinite(c.cz)), '分块中心无效');
  });

  check('F2b 真实数据口径：h=20 但 biome=5 是低地陆地，应长树', () => {
    const low = T.sampleHeightmapRegion(
      makeHeightmap(10, 10, 14.4, () => 20, () => 5), { x: 72, y: 72 }, { cols: 8, rows: 8 },
    );
    const sites = F.generateFloraSites(low, { seed: 7 });
    assert(sites.length > 5, '低地陆地未长树：' + sites.length);
    assert(sites.every((s) => Math.abs(s.y) < 1e-6), 'h=20 贴海平面的树高度错');
  });

  check('H1 水文：热力侵蚀削陡坡、不修改输入数组', () => {
    const hm2 = makeHeightmap(9, 9, 14.4, (c, r) => (c < 4 ? 20 : 60));
    const region = T.sampleHeightmapRegion(hm2, { x: 4 * 14.4, y: 4 * 14.4 }, { cols: 9, rows: 9 });
    const before = Float32Array.from(region.h);
    const res = H.computeHydrology(region, { thermal: 3, runoff: 0 });
    assert(res && res.elevation.length === 81, '水文结果为空');
    assert(region.h.every((v, i) => v === before[i]), '水文修改了输入数组');
    const slopeBefore = Math.abs(before[4 * 9 + 3] - before[4 * 9 + 4]);
    const slopeAfter = Math.abs(res.elevation[4 * 9 + 3] - res.elevation[4 * 9 + 4]);
    assert(slopeAfter < slopeBefore, '热力侵蚀未削陡坡：' + slopeBefore + ' -> ' + slopeAfter);
    assert(res.order.length === 0, 'runoff=0 不该有汇流顺序');
  });

  check('H2 水文：Priority-Flood 覆盖全格、D8 下游汇水量 ≥ 上游', () => {
    const hm3 = makeHeightmap(12, 12, 14.4, (c, r) => {
      const d = Math.hypot(c - 6, r - 6);
      return d < 4 ? 20 + (4 - d) * 8 : 18;
    });
    const region = T.sampleHeightmapRegion(hm3, { x: 86.4, y: 86.4 }, { cols: 12, rows: 12 });
    const res = H.computeHydrology(region, { thermal: 1, runoff: 50 });
    assert(res.order.length === region.h.length, 'Priority-Flood 未覆盖全部格：' + res.order.length);
    assert(res.spill.every(Number.isFinite), '存在 Infinity 溢流水位');
    let checked = 0;
    for (let k = 0; k < region.h.length; k++) {
      const m = res.downstream[k];
      if (m < 0) continue;
      assert(res.flow[m] >= res.flow[k], '汇流量逆坡减少：' + k + '->' + m);
      checked++;
    }
    // 12×12 中中心高地半径 4 ≈ 50 格，外圈与海面均为 outlet（无下游）
    assert(checked >= 40, '高地接入下游的格太少：' + checked);
    assert(Number.isFinite(res.threshold) && res.threshold >= 2, '河道阈值无效');
    assert(res.flow.some((v) => v > 1), 'D8 未产生汇流累积');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' —— ' + r.detail));
  console.log(`\n=== 3D 地表核心 ${results.length - bad.length}/${results.length} 通过 ===`);
  process.exitCode = bad.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
