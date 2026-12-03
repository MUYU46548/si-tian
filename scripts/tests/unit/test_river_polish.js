#!/usr/bin/env node
/**
 * Node 单测：河线控制点低通（去抖）+ 河宽层级下限（2026-12-03 第一步渲染）
 *
 * 背景（用户 2026-12-02/12-03 原话，见方寸日志「司天河流难题」）：
 *   "不是水文不合理，是形状碎、抖、没有主次"；"每 10°~30° 抖一下的弹簧感"。
 *   实测 sample 656 条河：原始折线转角中位 9.8° / p90 33.3°，逐点加密后曲线转角中位 1.1°
 *   —— 曲线很顺，抖的是**位置**；所以低通要做在控制点上（`utils/riverPolish.js`）。
 *   另一半是"没有主次"：屏幕宽度下限一刀切 1.8px，把 120 倍的宽度跨度压平
 *   （`utils/rivers.js#riverWidthFloor`）。
 *
 * 判据：
 *   a1 端点逐字不动（源头 / 河口——385/656 条支流的河口落在别的河身上，端点一漂接头就裂）
 *   a2 小抖动（±10° 锯齿）被抹：转角 p90 与内部摆幅都明显下降
 *   a3 大弯（半径 300 的长弧）基本不动：半径变化 < 5%、总转角保留 ≥ 85%
 *   a4 纯函数：入参一个字都不改
 *   a5 边界：0/1/2 点、非有限坐标 → 原样返回，不抛
 *   a6 反向探针：passes=0 时逐字等于输入（判据不是常量）；passes 4 比 2 削得更多（单调）
 *   a7 河宽层级：主河下限 > 支流下限，且都不超过基础下限；rank 单调、scale 越大 needWorld 越小
 *   a8 反向探针：minRatio=1（回到"一刀切"）时主河与支流下限相等——证明 a7 判据有区分度
 *
 * 用法：node scripts/tests/unit/test_river_polish.js
 */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];

function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (e) {
    results.push({ name, ok: false, detail: (e && e.message) || String(e) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// 与 riverPolish.turnAngleDeg 同口径（测试自己算一份，避免"用被测函数验证被测函数"）
function turnDeg(a, b, c) {
  const v1 = Math.atan2(b.y - a.y, b.x - a.x);
  const v2 = Math.atan2(c.y - b.y, c.x - b.x);
  let d = Math.abs(v2 - v1) * 180 / Math.PI;
  if (d > 180) d = 360 - d;
  return d;
}
const p90 = (list) => {
  const s = list.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.9))];
};
const totalTurn = (list) => {
  let s = 0;
  for (let i = 1; i + 1 < list.length; i++) s += turnDeg(list[i - 1], list[i], list[i + 1]);
  return s;
};

(async () => {
  const { smoothControlPoints, riverLodMinFrac, riverPassesLod, turnAngleDeg, RIVER_POLISH_DEFAULTS, RIVER_LOD_DEFAULTS, RIVER_POLISH_VERSION } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'riverPolish.js')).href
  );
  const { riverWidthFloor } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'rivers.js')).href
  );

  // "抖动"折线：相邻点步长 2.5 / 间距 14.4 ≈ 9.9° → 顶点转角 ≈ 19.8°（实测 p50 那一档）
  const zig = [];
  for (let i = 0; i < 15; i++) zig.push({ x: i * 14.4, y: (i % 2 ? 1.25 : -1.25) });
  // "大弯"：半径 300 的圆弧，步长 ≈ 1 格（14.4）→ 每步转角 ≈ 2.75°
  const arc = [];
  {
    const R = 300, step = 14.4 / R;
    for (let i = 0; i < 40; i++) arc.push({ x: R * Math.cos(i * step), y: R * Math.sin(i * step) });
  }

  check('a1 端点逐字不动（源头 / 河口）', () => {
    const out = smoothControlPoints(zig);
    assert(out.length === zig.length, `点数变了：${zig.length} → ${out.length}`);
    assert(out[0].x === zig[0].x && out[0].y === zig[0].y, '起点被挪了');
    const n = zig.length - 1;
    assert(out[n].x === zig[n].x && out[n].y === zig[n].y, '终点被挪了');
    return `首 (${out[0].x}, ${out[0].y}) / 末 (${out[n].x}, ${out[n].y}) 未动`;
  });

  check('a2 小抖动被抹平（±10° 锯齿）', () => {
    const before = [];
    for (let i = 1; i + 1 < zig.length; i++) before.push(turnDeg(zig[i - 1], zig[i], zig[i + 1]));
    const out = smoothControlPoints(zig);
    const after = [];
    for (let i = 1; i + 1 < out.length; i++) after.push(turnDeg(out[i - 1], out[i], out[i + 1]));
    assert(p90(after) < p90(before) * 0.8, `转角 p90 没降下来：${p90(before).toFixed(1)}° → ${p90(after).toFixed(1)}°`);
    // 摆幅只看**内部点**：端点是被钉死的，算进来等于用常量证明变量
    const interior = (list) => Math.max(...list.slice(1, -1).map((p) => Math.abs(p.y)));
    assert(interior(out) < interior(zig) * 0.6, `内部摆幅没降：${interior(zig)} → ${interior(out).toFixed(2)}`);
    return `转角 p90 ${p90(before).toFixed(1)}° → ${p90(after).toFixed(1)}°，内部摆幅 ${interior(zig)} → ${interior(out).toFixed(2)}`;
  });

  check('a3 大弯（半径 300 长弧）基本不动', () => {
    const out = smoothControlPoints(arc);
    const radiusOf = (list) => {
      // 用圆周上三点定半径（中点附近，避开端点）
      const k = Math.floor(list.length / 2);
      const a = list[k - 1], b = list[k], c = list[k + 1];
      const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
      const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
      return area2 < 1e-9 ? Infinity : (ab * bc * ca) / (2 * area2);
    };
    const r0 = radiusOf(arc), r1 = radiusOf(out);
    assert(Math.abs(r1 - r0) / r0 < 0.05, `大弯半径变了 ${(Math.abs(r1 - r0) / r0 * 100).toFixed(1)}%：${r0.toFixed(1)} → ${r1.toFixed(1)}`);
    const keep = totalTurn(out) / totalTurn(arc);
    assert(keep >= 0.85, `总转角只剩 ${(keep * 100).toFixed(0)}%（大弯被削）`);
    return `半径 ${r0.toFixed(1)} → ${r1.toFixed(1)}（${(Math.abs(r1 - r0) / r0 * 100).toFixed(1)}%），总转角保留 ${(keep * 100).toFixed(0)}%`;
  });

  check('a4 纯函数：入参一个字都不改', () => {
    const snap = JSON.stringify(zig);
    smoothControlPoints(zig);
    assert(JSON.stringify(zig) === snap, '输入被就地修改了');
    return '输入未变';
  });

  check('a5 边界：0/1/2 点、非有限坐标不抛', () => {
    for (const pts of [[], [{ x: 1, y: 2 }], [{ x: 0, y: 0 }, { x: 1, y: 1 }], [{ x: NaN, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }]]) {
      const out = smoothControlPoints(pts);
      assert(Array.isArray(out) && out.length === pts.length, '长度/类型变了');
    }
    assert(turnAngleDeg({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }) === 0, '共线/退化转角应为 0°');
    return '4 种退化输入都安全';
  });

  check('a6 反向探针：passes=0 等于输入；passes 越多削得越多（单调）', () => {
    const zero = smoothControlPoints(zig, { passes: 0 });
    assert(JSON.stringify(zero) === JSON.stringify(zig), 'passes=0 竟然改了东西');
    const t2 = totalTurn(smoothControlPoints(arc, { passes: 2 }));
    const t4 = totalTurn(smoothControlPoints(arc, { passes: 4 }));
    assert(t4 < t2, `单调性失败：passes2=${t2.toFixed(1)} passes4=${t4.toFixed(1)}`);
    return `passes0 原样；弧总转角 passes2=${t2.toFixed(0)}° > passes4=${t4.toFixed(0)}°`;
  });

  check('a7 河宽层级下限：主河 > 支流，且都不超过基础下限', () => {
    const base = { scale: 0.487, minScreenPx: 1.8, capPx: 12 };
    const big = riverWidthFloor({ ...base, dataW: 1.2, maxW: 1.2 });
    const small = riverWidthFloor({ ...base, dataW: 0.0103, maxW: 1.2 });
    const mid = riverWidthFloor({ ...base, dataW: 0.45, maxW: 1.2 });
    assert(big.floorScreenPx > mid.floorScreenPx && mid.floorScreenPx > small.floorScreenPx,
      `层级没拉开：${big.floorScreenPx.toFixed(2)} / ${mid.floorScreenPx.toFixed(2)} / ${small.floorScreenPx.toFixed(2)}`);
    assert(big.floorScreenPx <= 1.8 + 1e-9, `主河下限超过基础下限：${big.floorScreenPx}`);
    assert(small.floorScreenPx >= 1.8 * 0.42 - 1e-9, `最细支流下限被压到看不见：${small.floorScreenPx}`);
    assert(big.rank === 1 && near(small.rank, Math.sqrt(0.0103 / 1.2), 1e-9), 'rank 口径不对');
    const zoomed = riverWidthFloor({ ...base, scale: 4, dataW: 1.2, maxW: 1.2 });
    assert(zoomed.needWorld < big.needWorld, '放大后 needWorld 应该变小（否则"越放大越细"会回来）');
    const noRef = riverWidthFloor({ ...base, dataW: 0.5, maxW: 0 });
    assert(noRef.rank === 0.5, `没参照时应取中性 rank，实际 ${noRef.rank}`);
    return `主河 ${big.floorScreenPx.toFixed(2)}px / 中 ${mid.floorScreenPx.toFixed(2)}px / 支流 ${small.floorScreenPx.toFixed(2)}px`;
  });

  check('a8 反向探针：minRatio=1（一刀切）时主河与支流下限相等', () => {
    const base = { scale: 0.487, minScreenPx: 1.8, capPx: 12, minRatio: 1 };
    const big = riverWidthFloor({ ...base, dataW: 1.2, maxW: 1.2 });
    const small = riverWidthFloor({ ...base, dataW: 0.0103, maxW: 1.2 });
    assert(near(big.floorScreenPx, small.floorScreenPx, 1e-9),
      `探针失败：minRatio=1 居然还拉开了层级（${big.floorScreenPx} vs ${small.floorScreenPx}）`);
    return '探针红得正确：一刀切时两者相等（= 旧口径）';
  });

  check('a9 默认口径是唯一来源', () => {
    const out = smoothControlPoints(zig);
    const explicit = smoothControlPoints(zig, {
      passes: RIVER_POLISH_DEFAULTS.passes,
      strength: RIVER_POLISH_DEFAULTS.strength,
    });
    assert(JSON.stringify(out) === JSON.stringify(explicit), '默认值与显式传参结果不一致（双源）');
    assert(RIVER_POLISH_VERSION >= 2, '版本标记应随"限曲率→二项式"这次改判据 +1');
    return `passes=${RIVER_POLISH_DEFAULTS.passes} / strength=${RIVER_POLISH_DEFAULTS.strength} / v${RIVER_POLISH_VERSION}`;
  });

  check('a10 河网分级阈值：适屏档 0.16、拉近到 1.9× 全画、中间单调', () => {
    const fit = riverLodMinFrac(0.487);
    const far = riverLodMinFrac(0.2);
    const near = riverLodMinFrac(2.9);
    assert(near === 0, `拉近后应当全画（frac=0），实际 ${near}`);
    assert(near <= fit && fit <= far, `阈值不是随缩放单调递减：${far} / ${fit} / ${near}`);
    assert(Math.abs(fit - RIVER_LOD_DEFAULTS.minFrac) < 1e-9, `适屏档阈值应等于默认 minFrac，实际 ${fit}`);
    return `0.2×→${far.toFixed(3)} / 0.487×→${fit.toFixed(3)} / 2.9×→${near}`;
  });

  check('a11 riverPassesLod：适屏档裁细支流、拉近全画；无参照不裁', () => {
    const maxW = 1.2;
    assert(riverPassesLod(0.2, maxW, 0.487) === true, 'w=0.2 在适屏档应保留（>=0.192）');
    assert(riverPassesLod(0.1, maxW, 0.487) === false, 'w=0.1 在适屏档应裁掉');
    assert(riverPassesLod(0.01, maxW, 2.9) === true, '拉近后最细的河也要画');
    assert(riverPassesLod(0.01, 0, 0.487) === true, '没有参照（maxW=0）时不许裁');
    assert(riverPassesLod(0.1, maxW, 0.487, { minFrac: 0 }) === true, '旧口径（minFrac=0）下不该裁');
    return 'w0.2 留 / w0.1 裁 / 2.9× 全画 / 无参照不裁';
  });

  const ok = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
  console.log(`\n${ok}/${results.length} 通过`);
  if (ok !== results.length) process.exit(1);
})();
