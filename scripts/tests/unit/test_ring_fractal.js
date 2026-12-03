#!/usr/bin/env node
/**
 * Node 单测：省界"有机化"（共享边细分 + 确定性噪声位移）（2026-12-03）
 *
 * 背景：内置铺底生成器把 Voronoi 凸块直接当省（`provinceEditing.js` 的 voronoiCells →
 * multiToShape），实测真实项目 415 省顶点中位只有 8 个、示例世界 18 个；渲染端对
 * 非栅格环不平滑（`provinceShape.js:498`）→ 屏幕上全是直边，用户点名"轮廓怪异/边界扭曲"。
 * 修法见 `utils/ringFractal.js`：**只动共享边**（海岸不动）＋**两侧位移完全相同**（不裂缝）。
 *
 * 判据：
 *   a1 共享边两侧的点**逐点相同**（方向相反），没有裂缝
 *   b1 共享边被细分（点数增加），海岸/独有边一个字不动
 *   c1 面积基本不变（位移是抖动，不是外扩）—— 相对变化 < 3%
 *   d1 确定性：同一输入两次结果逐字节一致（存盘/重开/导出必须可复现）
 *   e1 纯函数：入参不被修改
 *   f1 边界：单环（没有共享边）、depth=0、空输入 → 原样返回
 *   g1 反向探针：把 amplitude 设成 0 时，输出与输入逐点相同（证明判据不是常量）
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

(async () => {
  const { fractalizeRings } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'ringFractal.js')).href
  );

  // 两个正方形共享一条竖边 x=10
  const A = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const B = [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 10 }];
  const [ra, rb] = fractalizeRings([A, B]);

  const same = (p, x, y) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6;
  // 从环里取 "p→q 这一段" 的所有点（含两端；按环的方向走）
  const segment = (ring, from, to) => {
    const i0 = ring.findIndex((p) => same(p, from[0], from[1]));
    assert(i0 >= 0, `环里找不到端点 ${from}`);
    const out = [ring[i0]];
    for (let k = 1; k <= ring.length; k++) {
      const p = ring[(i0 + k) % ring.length];
      out.push(p);
      if (same(p, to[0], to[1])) return out;
    }
    throw new Error('没走到另一个端点');
  };
  const coastPts = (ring) => ring.filter((p) => Math.abs(p.x - 0) < 1e-9);

  check('a1 共享边两侧的点逐点相同（不裂缝）', () => {
    // 共享边在 x=10 附近（位移最大 ~0.6），把这一带的所有点抓出来比
    const band = (ring) => ring.filter((p) => Math.abs(p.x - 10) < 2).map(key).sort();
    const a = band(ra), b = band(rb);
    assert(a.length > 2, `共享边没有细分：只有 ${a.length} 个点`);
    assert(JSON.stringify(a) === JSON.stringify(b),
      `两侧共享边不一致：\nA=${a.join(' ')}\nB=${b.join(' ')}`);
    return `${a.length} 个点完全重合`;
  });

  check('a2 共享边顶点切分不同（一侧多一个中点）也能认出并两侧一致', () => {
    // B 的共享边上多一个 (10,5) —— 端点不相等，但几何重合。示例世界就是这种（123/1293 精确相等）
    const A2 = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
    const B2 = [{ x: 20, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 10 }];
    const [xa, xb] = fractalizeRings([A2, B2]);
    const band = (ring) => ring.filter((p) => Math.abs(p.x - 20) < 3).map(key).sort();
    const pa = band(xa), pb = band(xb);
    assert(pa.length > 3, `共享边没有细分：A 侧只有 ${pa.length} 点`);
    assert(JSON.stringify(pa) === JSON.stringify(pb), `切分不同时两侧不一致：\nA=${pa.join(' ')}\nB=${pb.join(' ')}`);
    // 海岸（x=0）仍然原样
    assert(xa.filter((p) => Math.abs(p.x) < 1e-9).length === 2, 'A 的海岸边被动了');
    return `两侧各 ${pa.length} 点完全重合（B 原本多一个中点）`;
  });

  check('b1 只细分共享边；海岸/独有边一个字不动', () => {
    assert(ra.length > A.length, `A 没被细分：${A.length} → ${ra.length}`);
    const coast = coastPts(ra);
    assert(coast.length === 2, `独有的边被动了：x=0 上出现了 ${coast.length} 个点`);
    return `A ${A.length}→${ra.length} 点，x=0 侧仍是 2 点`;
  });

  check('c1 面积基本不变（< 3%）', () => {
    const d = (x, y) => Math.abs(x - y) / y;
    assert(d(area(ra), area(A)) < 0.03, `A 面积变了 ${(d(area(ra), area(A)) * 100).toFixed(1)}%`);
    assert(d(area(rb), area(B)) < 0.03, `B 面积变了 ${(d(area(rb), area(B)) * 100).toFixed(1)}%`);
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
    const same = fractalizeRings([A, B], { amplitude: 0 });
    assert(JSON.stringify(same[0]) === JSON.stringify(A), 'amplitude=0 竟然改了东西');
    return '红得正确（位移全靠 amplitude）';
  });

  const ok = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
  console.log(`\n${ok}/${results.length} 通过`);
  if (ok !== results.length) process.exit(1);
})();
