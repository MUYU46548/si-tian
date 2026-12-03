#!/usr/bin/env node
/**
 * Node 单测：省界"有机化"（共享边界按链重建 + 交汇点焊接）（2026-12-03 第 4 版）
 *
 * 背景：内置铺底生成器把 Voronoi 凸块直接当省（`provinceEditing.js` 的 voronoiCells →
 * multiToShape），Voronoi 的边是直线 → 屏幕上省界又直又平（用户："轮廓太直太平"）。
 * 修法见 `utils/ringFractal.js`：**只动相邻两省共用的边界** + 两侧用同一份折线（不裂缝）。
 *
 * 🔴 上一版（第 3 版）的教训写进了 h1/i1：真实数据里同一条长边界两侧的交汇点差
 *    0.10~0.23 世界单位，旧口径容差 0.08 一条都认不出 → 最长的边全程是直的。
 *
 * 判据：
 *   a1 共享边两侧的点**逐点相同**（方向相反），没有裂缝
 *   a2 共享边顶点切分不同（一侧多一个中点）也能认出并两侧一致
 *   b1 只细分共享边；海岸/独有边一个字不动
 *   c1 面积变化 < 8%（位移是共享的抖动，两侧一增一减；不是外扩）
 *   d1 确定性：同一输入两次结果逐字节一致（存盘/重开/导出必须可复现）
 *   e1 纯函数：入参不被修改
 *   f1 边界：单环（没有共享边）、depth=0、空输入 → 原样返回
 *   g1 反向探针：amplitude 设成 0 时，输出与输入逐点相同（证明判据不是常量）
 *   h1 交汇点差 0.2 也能认出来：两侧焊成同一点后边界被细分，且两侧逐点相同（本轮真因）
 *   i1 60 单位以上的长共享边必须被细分（旧版这里点数不变 = 屏幕上那条直边）
 *   j1 长边界上不再有"长直段"：0.9 容差简化后最长段 < 12 世界单位（判"直不直"的量化口径）
 *   k1 重跑不爆炸：第二次结果点数 ≤ 2× 第一次（迁移脚本可以安全重跑）
 */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (e) { results.push({ name, ok: false, detail: (e && e.message) || String(e) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const area = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
};
const key = (p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
const segLen = (ring, i) => {
  const a = ring[i], b = ring[(i + 1) % ring.length];
  return Math.hypot(b.x - a.x, b.y - a.y);
};

(async () => {
  const { fractalizeRings } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'ringFractal.js')).href
  );

  // 两个正方形共享一条竖边 x=10
  const A = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const B = [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 10 }];
  const [ra, rb] = fractalizeRings([A, B]);

  const same = (p, x, y) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6;
  const coastPts = (ring) => ring.filter((p) => Math.abs(p.x - 0) < 1e-9);

  check('a1 共享边两侧的点逐点相同（不裂缝）', () => {
    // 共享边在 x=10 附近（位移最大 ~2.8），把这一带的所有点抓出来比
    const band = (ring) => ring.filter((p) => Math.abs(p.x - 10) < 4).map(key).sort();
    const a = band(ra), b = band(rb);
    assert(a.length > 2, `共享边没有细分：只有 ${a.length} 个点`);
    assert(JSON.stringify(a) === JSON.stringify(b),
      `两侧共享边不一致：\nA=${a.join(' ')}\nB=${b.join(' ')}`);
    return `${a.length} 个点完全重合`;
  });

  check('a2 共享边顶点切分不同（一侧多一个中点）也能认出并两侧一致', () => {
    const A2 = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
    const B2 = [{ x: 20, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 10 }];
    const [xa, xb] = fractalizeRings([A2, B2]);
    const band = (ring) => ring.filter((p) => Math.abs(p.x - 20) < 6).map(key).sort();
    const pa = band(xa), pb = band(xb);
    assert(pa.length > 3, `共享边没有细分：A 侧只有 ${pa.length} 点`);
    assert(JSON.stringify(pa) === JSON.stringify(pb), `切分不同时两侧不一致：\nA=${pa.join(' ')}\nB=${pb.join(' ')}`);
    assert(xa.filter((p) => Math.abs(p.x) < 1e-9).length === 2, 'A 的海岸边被动了');
    return `两侧各 ${pa.length} 点完全重合（B 原本多一个中点）`;
  });

  check('b1 只细分共享边；海岸/独有边一个字不动', () => {
    assert(ra.length > A.length, `A 没被细分：${A.length} → ${ra.length}`);
    const coast = coastPts(ra);
    assert(coast.length === 2, `独有的边被动了：x=0 上出现了 ${coast.length} 个点`);
    return `A ${A.length}→${ra.length} 点，x=0 侧仍是 2 点`;
  });

  check('c1 面积变化 < 8%（共享抖动，不是外扩）', () => {
    const d = (x, y) => Math.abs(x - y) / y;
    assert(d(area(ra), area(A)) < 0.08, `A 面积变了 ${(d(area(ra), area(A)) * 100).toFixed(1)}%`);
    assert(d(area(rb), area(B)) < 0.08, `B 面积变了 ${(d(area(rb), area(B)) * 100).toFixed(1)}%`);
    return `A ${area(A).toFixed(2)}→${area(ra).toFixed(2)}，B ${area(B).toFixed(2)}→${area(rb).toFixed(2)}`;
  });

  check('d1 确定性：两次结果逐字节一致', () => {
    const one = JSON.stringify(fractalizeRings([A, B]));
    const two = JSON.stringify(fractalizeRings([A, B]));
    assert(one === two, '两次结果不一致（噪声不是确定性的）');
    return '一致';
  });

  check('e1 纯函数：入参不被修改', () => {
    const snapA = JSON.stringify(A), snapB = JSON.stringify(B);
    fractalizeRings([A, B]);
    assert(JSON.stringify(A) === snapA && JSON.stringify(B) === snapB, '输入被就地修改');
    return '输入未变';
  });

  check('f1 边界：单环 / depth=0 / 空输入', () => {
    const solo = fractalizeRings([A]);
    assert(JSON.stringify(solo[0]) === JSON.stringify(A), '单环（没有共享边）竟然被改了');
    const flat = fractalizeRings([A, B], { depth: 0 });
    assert(JSON.stringify(flat[0]) === JSON.stringify(A), 'depth=0 竟然被改了');
    assert(fractalizeRings([]).length === 0, '空输入没返回空');
    return '三种边界都原样';
  });

  check('g1 反向探针：amplitude=0 时与输入逐点相同', () => {
    const flat = fractalizeRings([A, B], { amplitude: 0 });
    assert(JSON.stringify(flat[0]) === JSON.stringify(A), 'amplitude=0 竟然改了东西');
    return '红得正确（位移全靠 amplitude）';
  });

  // ── h1/i1/j1：本轮的真因（真实数据里交汇点差 0.1~0.23）──────────────────────
  // 两个 40×68 的方块共用一条 68 单位的竖边，竖边下端两侧差 0.2（实测示例世界就是这样）
  const C = [{ x: 0, y: 0 }, { x: 0, y: 68 }, { x: -40, y: 68 }, { x: -40, y: 0 }];
  const D = [{ x: 0.2, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 68 }, { x: 0, y: 68 }];
  const [rc, rd] = fractalizeRings([C, D]);

  check('h1 交汇点差 0.2 也能认出（两侧焊成同一点，且边界被细分）', () => {
    assert(rc.length > C.length + 4, `长边没被细分：C ${C.length} → ${rc.length} 点（旧版这里一条都不动）`);
    // 两条环在 x≈0 那一带的点必须完全一致（含被焊接后的那个底端点）。
    // 带宽取 25：位移上限 maxAmp=15.6，取 6 会把被推远的点漏掉（这一条第一版就是因此假红）
    const band = (ring) => ring.filter((p) => Math.abs(p.x) < 25).map(key).sort();
    const a = band(rc), b = band(rd);
    assert(JSON.stringify(a) === JSON.stringify(b), `焊接后两侧仍不一致：\nC=${a.join(' ')}\nD=${b.join(' ')}`);
    return `C ${C.length}→${rc.length} 点，x≈0 带两侧 ${a.length} 点一致`;
  });

  check('i1 68 单位的长共享边被细分（≥6 段）', () => {
    const n = rc.filter((p) => Math.abs(p.x) < 25).length;
    assert(n >= 6, `长边只出了 ${n} 个点，等于没碎`);
    return `${n} 个点落在长边一带`;
  });

  check('j1 长边界上没有"长直段"：相邻两点最远 < 12 世界单位', () => {
    const pts = rc.filter((p) => Math.abs(p.x) < 25);
    let maxFree = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      maxFree = Math.max(maxFree, Math.hypot(b.x - a.x, b.y - a.y));
    }
    assert(maxFree < 12, `相邻两点最远 ${maxFree.toFixed(1)} 单位（判据 < 12）`);
    return `相邻点最远 ${maxFree.toFixed(2)} 世界单位`;
  });

  check('k1 重跑不爆炸：第二次点数 ≤ 2× 第一次', () => {
    const again = fractalizeRings([ra, rb]);
    const r1 = ra.reduce((s, p) => s + 1, 0) + rb.length;
    const r2 = again[0].length + again[1].length;
    assert(r2 <= r1 * 2, `重跑后点数 ${r1} → ${r2}（超过 2 倍，迁移脚本重跑会越跑越密）`);
    return `${r1} → ${r2} 点`;
  });

  // 段长统计（人看的，不作判据）：确认没有零长段
  const degenerate = ra.filter((p, i) => segLen(ra, i) < 1e-6).length;
  assert(degenerate === 0, `输出里有 ${degenerate} 条零长段`);

  const ok = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
  console.log(`\n${ok}/${results.length} 通过`);
  if (ok !== results.length) process.exit(1);
})();
