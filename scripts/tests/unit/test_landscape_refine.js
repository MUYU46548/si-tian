#!/usr/bin/env node
/**
 * Node 单元测试：区域高度场局部细化（refineRegion.js）
 *
 * 守三条口径：复用司天唯一重采样口、不破海陆边界、同种子可复现。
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
function assert(c, m) { if (!c) throw new Error(m); }

function makeRegion(cols, rows, spacing, fn, biomeFn) {
  const h = new Float32Array(cols * rows);
  const biome = new Int16Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      h[r * cols + c] = fn(c, r);
      biome[r * cols + c] = biomeFn ? biomeFn(c, r) : 8;
    }
  }
  return { cols, rows, spacing, originX: 100, originY: -200, h, biome, seaLevel: 20 };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-refine-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.mkdirSync(path.join(tmp, 'landscape'), { recursive: true });
  for (const f of ['heightmapResample.js', 'heightMath.js', 'biomeColors.js']) {
    fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  }
  fs.copyFileSync(path.join(SRC, 'landscape', 'refineRegion.js'), path.join(tmp, 'landscape', 'refineRegion.js'));
  const R = await import(pathToFileURL(path.join(tmp, 'landscape', 'refineRegion.js')).href + '?t=' + Date.now());

  check('R1 分辨率与坐标：factor=3 → (cols-1)*3+1，原点不变，spacing 等比缩小', () => {
    const src = makeRegion(10, 8, 14.4, (c, r) => 30 + c + r);
    const out = R.refineRegion(src, { factor: 3, detail: 0 });
    assert(out.ok && out.refined && out.factor === 3, '细化失败');
    assert(out.region.cols === 28 && out.region.rows === 22, '分辨率错');
    assert(out.region.originX === 100 && out.region.originY === -200, '原点飘了');
    assert(Math.abs(out.region.spacing - 4.8) < 1e-6, 'spacing 错：' + out.region.spacing);
    // 线性场在双三次下应精确，不产生新极值
    const v = out.region.h[10 * 28 + 12];
    assert(Math.abs(v - (30 + 4 + (10 / 3))) < 1e-3, '线性场插值偏离：' + v);
  });

  check('R2 海陆守恒：海面以下不变、陆地不被压到海平面下', () => {
    const src = makeRegion(12, 12, 14.4, (c, r) => (c < 6 ? 15 : 32 + r * 2), (c) => (c < 6 ? 0 : 8));
    const out = R.refineRegion(src, { factor: 3, detail: 8, seed: 1743 });
    assert(out.ok, '细化失败');
    const g = out.region;
    let seaOk = 0, land = 0;
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        const h0 = g.h[r * g.cols + c];
        const wx = g.originX + c * g.spacing;
        // 留 1 个粗格宽的过渡带：双三次在阶跃海岸允许平滑，但绝不能把海抬成陆地
        if (wx < g.originX + 5 * 14.4) {
          if (Math.abs(h0 - 15) < 1e-4) seaOk++;
        } else if (wx > g.originX + 7 * 14.4) {
          land++;
          assert(h0 >= 20.2, '陆地被压到海平面下：' + h0);
        }
      }
    }
    assert(seaOk > 100 && land > 100, '海陆格数异常：' + seaOk + '/' + land);
  });

  check('R3 确定性与 biome 最近邻：同 seed 逐字节一致、无非法编码', () => {
    const src = makeRegion(10, 10, 14.4, (c, r) => 24 + c * 2 + r, (c) => (c < 5 ? 8 : 9));
    const a = R.refineRegion(src, { factor: 4, detail: 3.5, seed: 1743 });
    const b = R.refineRegion(src, { factor: 4, detail: 3.5, seed: 1743 });
    assert(a.ok && b.ok, '细化失败');
    assert(Buffer.from(a.region.h.buffer).equals(Buffer.from(b.region.h.buffer)), '同种子不可复现');
    assert(a.region.biome.every((v) => v === -1 || (v >= 0 && v < 16)), '出现非法 biome 编码');
    assert(a.region.biome.includes(8) && a.region.biome.includes(9), 'biome 最近邻未保留两侧编码');
  });

  check('R4 边界输入：factor=1 / 无效 region / 超限均不崩', () => {
    const src = makeRegion(6, 6, 14.4, () => 30);
    assert(R.refineRegion(src, { factor: 1 }).region === src, 'factor=1 应原样返回');
    const bad = R.refineRegion(null, { factor: 3 });
    assert(!bad.ok && bad.region === null, 'null 输入处理错');
    const huge = R.refineRegion(src, { factor: 3, maxCells: 1 });
    assert(!huge.ok && huge.region === src, '超限应回退原 region');
  });

  check('R5 源码守卫：复用唯一重采样口，不另写插值', () => {
    const src = fs.readFileSync(path.join(SRC, 'landscape', 'refineRegion.js'), 'utf8');
    assert(src.includes('resampleHeightmap('), '未调用唯一重采样口');
    assert(src.includes('Copyright (c) 2026 BugMaker') && src.includes('vendor/lowpoly-terrain/'), '缺 MIT 署名/出处');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' —— ' + r.detail));
  console.log(`\n=== 区域地形细化 ${results.length - bad.length}/${results.length} 通过 ===`);
  process.exitCode = bad.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
