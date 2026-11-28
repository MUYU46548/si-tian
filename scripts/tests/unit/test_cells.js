#!/usr/bin/env node
/**
 * Node 单元测试：cells 底座（src/renderer/src/utils/provinceGen/cells.js）
 *
 * 为什么先测这一层（P1，D-275 C / M1=A）：
 *   换代后**所有几何都从 cells 出**（省环、共边、海岸、导出）。如果这一层有洞——
 *   缺格、面积不守恒、相邻格共用边不是同一份坐标——上层怎么平滑都会把缝/洞带到图面上，
 *   而且那时只能看像素，定位不到根因。所以先在纯函数层把拓扑钉死。
 *
 * 判据（与卡片"判据"段同一份口径）：
 *   a1 点阵/计数      a2 多边形有界且 CCW      a3 面积守恒
 *   a4 无退化格        a5 邻接对称、度数合理    a6 **相邻格共用边逐位相同**（零缝的前提）
 *   a7 同 seed 可复现  a8 面积均匀性            a9 4 万格量级性能
 *
 * 用法：node scripts/tests/unit/test_cells.js
 * 退出码：0 = 全通过，1 = 有失败（run_tests.py 作为前置步骤计入）
 *
 * ⚠️ 被测模块是 ESM 且 import 了 `delaunator`（第三方）与 `../fmg/lattice.js`：
 *    复制到 **仓库内** 的 build/_unit-tmp 下（不是系统临时目录），这样 node 向上能找到
 *    ROOT/node_modules；再补 `{"type":"module"}`。源码一个字符都不改。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP_ROOT = path.join(ROOT, 'build', '_unit-tmp');
const TMP = path.join(TMP_ROOT, `cells-${process.pid}-${Date.now()}`);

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
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}
function near(a, b, tol, label) {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`${label}: 期望 ${b} ±${tol}，实际 ${a}`);
}

/** 与 fmg/rng 同族的确定性随机（mulberry32），只暴露 `next()` */
function mulberry32(seed) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

function segKeys(poly) {
  const set = new Set();
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x1 = poly[i * 2];
    const y1 = poly[i * 2 + 1];
    const x2 = poly[j * 2];
    const y2 = poly[j * 2 + 1];
    const k1 = `${x1},${y1}`;
    const k2 = `${x2},${y2}`;
    set.add(k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`);
  }
  return set;
}

async function main() {
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  fs.copyFileSync(path.join(SRC, 'provinceGen', 'cells.js'), path.join(TMP, 'provinceGen', 'cells.js'));
  fs.copyFileSync(path.join(SRC, 'fmg', 'lattice.js'), path.join(TMP, 'fmg', 'lattice.js'));
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));

  const mod = await import(pathToFileURL(path.join(TMP, 'provinceGen', 'cells.js')).href);
  const { buildCells, cellPolygon, cellSlotAt, CELL_QUANTUM } = mod;

  const W = 400;
  const H = 250;
  const SP = 10;
  const base = buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(7) });

  // ── a1 点阵与计数 ──────────────────────────────────────────────────────
  check('a1 计数与图幅：count = cellsX*cellsY，格心全在图幅内', () => {
    eq(base.count, base.cellsX * base.cellsY, 'count');
    assert(base.count > 500, `格数太少：${base.count}`);
    for (let i = 0; i < base.count; i++) {
      const x = base.points[i * 2];
      const y = base.points[i * 2 + 1];
      assert(x >= 0 && x <= W, `第 ${i} 格 x 越界：${x}`);
      assert(y >= 0 && y <= H, `第 ${i} 格 y 越界：${y}`);
    }
    return `${base.cellsX}×${base.cellsY} = ${base.count} 格`;
  });

  // ── a2 多边形：有界、≥3 点、逆时针（正面积）────────────────────────────
  check('a2 多边形：每格 ≥3 点、坐标不越界、逆时针', () => {
    let minPts = 99;
    for (let i = 0; i < base.count; i++) {
      const poly = base.polys[i];
      const n = poly.length / 2;
      if (n < minPts) minPts = n;
      assert(n >= 3, `第 ${i} 格只有 ${n} 个点`);
      for (let k = 0; k < poly.length; k += 2) {
        const x = poly[k];
        const y = poly[k + 1];
        assert(x >= -1e-9 && x <= W + 1e-9, `第 ${i} 格多边形 x 越界：${x}`);
        assert(y >= -1e-9 && y <= H + 1e-9, `第 ${i} 格多边形 y 越界：${y}`);
      }
      assert(base.area[i] > 0, `第 ${i} 格面积非正：${base.area[i]}`);
    }
    return `最少顶点 ${minPts}`;
  });

  // ── a3 面积守恒 ────────────────────────────────────────────────────────
  check('a3 面积守恒：Σ格面积 = 图幅面积（误差 <0.5%）', () => {
    near(base.stats.sumArea, W * H, W * H * 0.005, '总面积');
    assert(base.stats.areaError < 0.005, `areaError=${base.stats.areaError}`);
    return `sum=${base.stats.sumArea.toFixed(1)} / ${W * H}`;
  });

  // ── a4 无退化格 ────────────────────────────────────────────────────────
  check('a4 无退化格：degenerate = 0', () => {
    eq(base.stats.degenerate, 0, 'degenerate');
    assert(base.stats.minArea > 0, `minArea=${base.stats.minArea}`);
    return `minArea=${base.stats.minArea.toFixed(2)} maxArea=${base.stats.maxArea.toFixed(1)}`;
  });

  // ── a5 邻接对称、度数合理 ──────────────────────────────────────────────
  check('a5 邻接：对称、度数 2..12、边数 = Σ度数/2', () => {
    let degSum = 0;
    for (let i = 0; i < base.count; i++) {
      const nb = base.neighbors[i];
      degSum += nb.length;
      // 角格被图幅裁掉两条边，度数可以到 2；内部格一般 5~7
      assert(nb.length >= 2, `第 ${i} 格只有 ${nb.length} 个邻居`);
      assert(nb.length <= 12, `第 ${i} 格有 ${nb.length} 个邻居（异常）`);
      for (const j of nb) {
        assert(j >= 0 && j < base.count, `第 ${i} 格邻居越界：${j}`);
        assert(base.neighbors[j].includes(i), `邻接不对称：${i}→${j} 但没有 ${j}→${i}`);
      }
    }
    eq(base.edges.length / 2, degSum / 2, '边数');
    near(base.stats.meanDegree, 6, 1.2, '平均度数');
    return `meanDeg=${base.stats.meanDegree.toFixed(2)} edges=${base.edges.length / 2}`;
  });

  // ── a6 ★ 相邻格共用边逐位相同（零缝的前提）────────────────────────────
  check('a6 共边：每对相邻格至少共享一条逐位相同的边', () => {
    const keys = new Array(base.count);
    for (let i = 0; i < base.count; i++) keys[i] = segKeys(base.polys[i]);
    let missing = 0;
    let first = '';
    for (let e = 0; e < base.edges.length; e += 2) {
      const a = base.edges[e];
      const b = base.edges[e + 1];
      let shared = false;
      for (const k of keys[a]) {
        if (keys[b].has(k)) { shared = true; break; }
      }
      if (!shared) {
        missing++;
        if (!first) first = `${a}↔${b}`;
      }
    }
    eq(missing, 0, `不共享边的邻接对（首个 ${first}）`);
    return `${base.edges.length / 2} 对全部共享`;
  });

  // ── a7 同 seed 可复现、异 seed 不同 ───────────────────────────────────
  check('a7 可复现：同 seed 逐位相同，异 seed 明显不同', () => {
    const again = buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(7) });
    eq(again.count, base.count, 'count');
    for (let i = 0; i < base.points.length; i++) {
      assert(again.points[i] === base.points[i], `第 ${i} 个坐标不一致`);
    }
    for (let i = 0; i < base.count; i++) {
      const p = base.polys[i];
      const q = again.polys[i];
      eq(q.length, p.length, `第 ${i} 格顶点数`);
      for (let k = 0; k < p.length; k++) assert(q[k] === p[k], `第 ${i} 格第 ${k} 个分量不一致`);
    }
    const other = buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(8) });
    let moved = 0;
    for (let i = 0; i < base.count; i++) {
      if (other.points[i * 2] !== base.points[i * 2]) moved++;
    }
    assert(moved > base.count * 0.9, `异 seed 只有 ${moved}/${base.count} 格移动`);
    return `同 seed 全等；异 seed ${moved}/${base.count} 格移动`;
  });

  // ── a8 面积均匀性 ──────────────────────────────────────────────────────
  check('a8 面积：中位数 ≈ spacing²（0.4–2.5 倍），无极端巨格', () => {
    const mid = base.stats.medianArea;
    const ratio = mid / (SP * SP);
    assert(ratio > 0.4 && ratio < 2.5, `median/spacing² = ${ratio.toFixed(3)}`);
    assert(base.stats.maxArea < SP * SP * 30, `最大格 ${base.stats.maxArea} 过大`);
    return `median=${mid.toFixed(2)} (${ratio.toFixed(2)}×sp²) max=${base.stats.maxArea.toFixed(1)}`;
  });

  // ── a9 4 万格量级性能（P1 的规模门槛；M4=A 只记录不设死线，这里给个上限）──
  check('a9 性能：1600×1000 / spacing 6（≈4.4 万格）在 15s 内', () => {
    const t0 = Date.now();
    const big = buildCells({ width: 1600, height: 1000, spacing: 6, jitter: 0.9, rng: mulberry32(11) });
    const ms = Date.now() - t0;
    assert(big.stats.degenerate === 0, `大图有 ${big.stats.degenerate} 个退化格`);
    assert(big.stats.areaError < 0.005, `大图面积误差 ${big.stats.areaError}`);
    assert(ms < 15000, `建 ${big.count} 格用了 ${ms}ms`);
    return `${big.count} 格 / ${ms}ms`;
  });

  // ── a10 小工具：多边形点列与槽位 ──────────────────────────────────────
  check('a10 小工具：cellPolygon 返回 [{x,y}]，cellSlotAt 落在合法槽位', () => {
    const poly = cellPolygon(base, 0);
    assert(Array.isArray(poly) && poly.length >= 3, 'cellPolygon 点数不足');
    assert(typeof poly[0].x === 'number' && typeof poly[0].y === 'number', 'cellPolygon 形状不对');
    const slot = cellSlotAt(base, W / 2, H / 2);
    assert(slot >= 0 && slot < base.count, `cellSlotAt 越界：${slot}`);
    return `poly0=${poly.length} 点 slot=${slot}`;
  });

  // ── a12 共边记录 ↔ 邻接一致（P2 直接消费这份段表）────────────────────
  check('a12 共边表：内部段都在邻接里、nonManifold=0、边界段存在', () => {
    eq(base.stats.nonManifold, 0, 'nonManifold');
    let interior = 0;
    for (let s = 0; s < base.segments.length; s += 6) {
      const a = base.segments[s + 4];
      const b = base.segments[s + 5];
      if (a < 0 || b < 0) continue;
      interior++;
      assert(
        base.neighbors[a].includes(b) && base.neighbors[b].includes(a),
        `第 ${s / 6} 段（${a}↔${b}）不在邻接里`,
      );
    }
    eq(interior, base.stats.interiorSegments, '内部段数');
    assert(base.stats.boundarySegments >= 4, `边界段太少：${base.stats.boundarySegments}`);
    return `内部段 ${interior} / 边界段 ${base.stats.boundarySegments}`;
  });

  // 量化口径自检：所有坐标必须是量子整数倍
  check('a11 量化：所有多边形坐标都是 CELL_QUANTUM 的整数倍', () => {
    for (let i = 0; i < base.count; i++) {
      const poly = base.polys[i];
      for (let k = 0; k < poly.length; k++) {
        const v = poly[k] / CELL_QUANTUM;
        assert(Math.abs(v - Math.round(v)) < 1e-6, `第 ${i} 格坐标 ${poly[k]} 未量化`);
      }
    }
    return `quantum=${CELL_QUANTUM}`;
  });

  // ── 汇总 ───────────────────────────────────────────────────────────────
  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  — ${r.detail}` : ''}`);
    if (!r.ok) console.log(`      ${r.detail}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('测试崩溃：', (err && err.stack) || err);
  process.exitCode = 1;
}).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 残留不影响结论 */ }
});
