#!/usr/bin/env node
/**
 * Node 单元测试：省名 fit 的环判据提速件（2026-12-01）
 *
 * 背景：一次 fit 对**同一个屏幕环**要做几千次“点在环内 / 盒到环的边距”。
 * 旧实现每次都 `map(pointXY).filter(...)` 重新解码环（`pointInRing` / `boxMargin`），
 * 62 候选的 fitMs ≈ 29ms 主要花在这。提速件把环解码成 flat 一次复用。
 *
 * 这条用例守两件事：
 *   ① `pointInRingFlat` 与 `pointInRing` **逐点同口径**（含边界、凹多边形、退化环）；
 *   ② 提速件真的被 fit 路径用上（源码闸门：labels.js 必须 import 并传给 bestBoxAnchor/boxMargin）——
 *      否则“同口径”守的是一个没人用的函数，等于空转。
 *
 * 用法：node scripts/tests/unit/test_label_box_fit.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const ORIENT = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'labelOrient.js');
const LABELS = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'labels.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const read = (p) => fs.readFileSync(p, 'utf8');

async function main() {
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(read(ORIENT), 'utf8').toString('base64'));
  const { pointInRing, pointInRingFlat, ringFlat } = mod;

  // 正方形 + 一个凹口：既有内/外，也有凹处“在外但包围盒内”的点（最容易两边判不同的地方）
  const ring = [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 },
    { x: 60, y: 60 }, { x: 60, y: 100 }, { x: 0, y: 100 },
  ];
  const flat = ringFlat(ring);

  check('w1 pointInRingFlat 与 pointInRing 逐点同口径（网格 + 边界 + 凹口）', () => {
    let inside = 0, total = 0;
    for (let x = -10; x <= 110; x += 5) {
      for (let y = -10; y <= 110; y += 5) {
        total += 1;
        const a = pointInRing(x, y, ring);
        const b = pointInRingFlat(x, y, flat);
        if (a !== b) throw new Error(`判据不一致 @(${x},${y})：pointInRing=${a} flat=${b}`);
        if (a) inside += 1;
      }
    }
    assert(inside > 50 && inside < total - 50, `采样没有区分度（inside=${inside}/${total}）`);
    return `${total} 点一致（内 ${inside} / 外 ${total - inside}）`;
  });

  check('w2 边界点：两条路径都把“恰在边上”算在里（与旧口径一致，不偷偷改语义）', () => {
    const edge = [[0, 0], [100, 0], [0, 100], [60, 60], [100, 60]];
    for (const [x, y] of edge) {
      const a = pointInRing(x, y, ring);
      const b = pointInRingFlat(x, y, flat);
      if (a !== b) throw new Error(`边界点 (${x},${y}) 判据不一致：${a} vs ${b}`);
    }
    return `${edge.length} 个边界点一致`;
  });

  check('w3 退化环：<3 点 / 非有限值 —— 两条路径都返回 false，不抛', () => {
    for (const bad of [[], [{ x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 1, y: 1 }]]) {
      assert(pointInRing(0, 0, bad) === false, 'pointInRing 对退化环应 false');
      assert(pointInRingFlat(0, 0, ringFlat(bad)) === false, 'pointInRingFlat 对退化环应 false');
    }
    const withNaN = [{ x: 0, y: 0 }, { x: NaN, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    assert(pointInRingFlat(1, 1, ringFlat(withNaN)) === pointInRing(1, 1, withNaN),
      '含非有限值的环：flat 过滤后应与 pointInRing 过滤后同口径');
    return '3 种退化输入 + 非有限值';
  });

  check('w4 负向探针：把 flat 的某条边挪走，判据必须变（证明 w1 不是恒真）', () => {
    const broken = flat.slice();
    broken[0] = 1000; broken[1] = 1000;          // 第 0 个顶点挪到很远
    const p = [10, 10];
    const a = pointInRingFlat(p[0], p[1], flat);
    const b = pointInRingFlat(p[0], p[1], broken);
    assert(a === true && b === false, `挪边后应翻转：(10,10) flat=${a} broken=${b}`);
    return '挪边 → 翻转';
  });

  check('w5 源码闸门：fit 路径真的用了提速件（不是写了个没人调的函数）', () => {
    const src = read(LABELS);
    assert(/pointInRingFlat/.test(src), 'labels.js 没有 import/使用 pointInRingFlat');
    assert(/flatIn/.test(src), 'boxMargin/bestBoxAnchor 没有 flatIn 复用参数');
    assert(/ringScreenFlat/.test(src), 'fit 路径没有把屏幕环解码一次（ringScreenFlat）');
    assert(/bestBoxAnchor\(ringScreen, boxW, boxH, cand\.rotate \|\| 0,\s*\n\s*\{ x: anchorX, y: anchorY \}, 5, ringScreenFlat\)/.test(src),
      'bestBoxAnchor 调用没有把 flat 传下去（等于每次仍重新解码）');
    assert(/boxMargin\(\s*\n?\s*anchorX \+ dx, anchorY \+ dy, boxW, boxH, ang, ringScreen, ringScreenFlat\)/.test(src),
      '挪位验算的 boxMargin 没有复用 flat');
    return 'import / ringScreenFlat / 两处调用都在';
  });

  check('w6 无环 label（势力无 rings）：fitArea 不许对 null 取 .length（2026-12-21 实测 TypeError）', () => {
    const src = read(LABELS);
    // 真实栈：fitArea (labels.js) @ `visRings.length` —— rawRings=null → visRings 仍是 null
    assert(/if \(!hit && visRings && visRings\.length\)/.test(src),
      'fitArea 的“可见领土最大块形心”分支没判 visRings 判空');
    assert(/p\.kind === 'polity' && visRings && visRings\.length/.test(src),
      'fitArea 的势力 9×9 网格兜底没判 visRings 判空');
    return '两处 visRings.length 都有 null 门';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 省名 fit 环判据 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
