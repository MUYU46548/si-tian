#!/usr/bin/env node
/**
 * Node 单元测试：省界链「到岸 / 接到网络」收口（2026-12-15）
 *
 * 背景：省界只描「省-省共边」，而共边索引按 1e-3 量化配对；渲染环是逐环独立平滑的，
 * 相邻两省在共享边末端会漂 0.01~0.5 世界单位 → 末端那一段被判成「单省边（海岸）」
 * → **省界线在内陆断头**（314% 下 15~120px）。处置见 `utils/borderChainToCoast.js`。
 *
 * 判据（全用合成数据，不依赖真实项目）：
 *   ① 到岸收口：沿所属省的渲染环补点，补到「原始索引里的海岸边」就停，末点必须是海岸顶点；
 *   ② 接网收口：走到另一条省界链已有的顶点就停（不重复描、不绕整圈）；
 *   ③ 负向控制：端点被两条链共用（交叉口）→ **一个点都不补**（证明不是无脑延长）；
 *   ④ 内陆地界（整圈没有海岸边）也不会无限走：靠②停住，且补点数量有上界。
 *
 * 用法：node scripts/tests/unit/test_border_chain_to_coast.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'borderChainToCoast.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

/** 与 `vertexSharing.vertexKey` / `buildEdgeIndex` 同一口径（quantum = 1e-3，键按字符串排序） */
const vk = (p) => `${Math.round(p.x / 1e-3)}|${Math.round(p.y / 1e-3)}`;
const ek = (a, b) => {
  const ka = vk(a), kb = vk(b);
  return ka < kb ? `${ka}~${kb}` : `${kb}~${ka}`;
};
/** 手搓一份「原始共边索引」：edges = [{a, b, provs}] */
function mkRaw(edges) {
  const m = new Map();
  for (const e of edges) m.set(ek(e.a, e.b), { a: e.a, b: e.b, provs: e.provs });
  return m;
}
const p = (x, y) => ({ x, y });
/** 环：给定点列，相邻（含首尾）算一条边 */
function ringEdges(pts, provIdx, sharedWith) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    out.push({ a, b, provs: sharedWith && sharedWith.includes(i) ? [provIdx, 1] : [provIdx] });
  }
  return out;
}

async function main() {
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n'), 'utf8').toString('base64'));
  const { extendChainEndsToCoast } = mod;
  assert(typeof extendChainEndsToCoast === 'function', '没导出 extendChainEndsToCoast');

  // ── 场景：A 是 2×2 方块；A 的右边缘（第 1 条边 B→C）与 B 共享，其余是海岸 ──
  //   A 的环（顺时针）：(0,0) (2,0) (2,2) (0,2)
  //   共享边 = (2,0)-(2,2)（A 的第 1 条边），也就是「省界」；另外三条是海岸。
  const A = [p(0, 0), p(2, 0), p(2, 2), p(0, 2)];
  const rawRings = [[A.slice()], []];
  const rings = [[A.slice()], []];
  const rawIndex = mkRaw([
    ...ringEdges(A, 0, [1]),          // 第 1 条边（(2,0)→(2,2)）与 B 共享
    { a: p(2, 0), b: p(2, 2), provs: [0, 1] },
  ]);

  check('① 到岸收口：沿渲染环补到海岸边就停（末点是海岸顶点）', () => {
    // 2026-12-31 修法：walk 之前先判“这一步要走的边”是不是海岸；是岸停在当前顶点，不描进海岸。
    // A 的边：海岸 / 与B共边 (2,0)-(2,1) / 与B共边 (2,1)-(2,2) / 海岸 (2,2)-(0,2) / 海岸 (0,2)-(0,0)
    const A5 = [p(0, 0), p(2, 0), p(2, 1), p(2, 2), p(0, 2)];
    const rings5 = [[A5.slice()], []];
    const rawRings5 = [[A5.slice()], []];
    const rawIndex5 = mkRaw([
      { a: p(0, 0), b: p(2, 0), provs: [0] },
      { a: p(2, 0), b: p(2, 1), provs: [0, 1] },
      { a: p(2, 1), b: p(2, 2), provs: [0, 1] },
      { a: p(2, 2), b: p(0, 2), provs: [0] },
      { a: p(0, 2), b: p(0, 0), provs: [0] },
    ]);
    // 只有共享边的链，端点 (2,1) 内陆；往 (2,2) 走一步到岸，不应跨过 (2,2)-(0,2) 那条海岸边
    const chains = [{ pts: [p(2, 0), p(2, 1)] }];
    const res = extendChainEndsToCoast(chains, { rings: rings5, rawRings: rawRings5, rawIndex: rawIndex5 });
    assert(res.addedPoints > 0, '一个点都没补 —— 到岸收口没生效');
    const pts = res.chains[0].pts;
    const end = pts[pts.length - 1];
    assert(Math.abs(end.x - 2) < 1e-9 && Math.abs(end.y - 2) < 1e-9,
      `收口末点应为海岸顶点 (2,2)，实际 (${end.x}, ${end.y})`);
    assert(pts.length === 3, `应从 2 点补到 3 点（只补 (2,2)），实际 ${pts.length} 点`);
    assert(res.coastStops >= 1, `应有至少一次“到岸”停靠，实际 coastStops=${res.coastStops}`);
    return `补 ${res.addedPoints} 点，到岸 ${res.coastStops}`;
  });

  check('② 接网收口：走到另一条链已有的顶点就停（不重复描）', () => {
    // 7 点环：x=2 那侧 4 条边都是共边（→ 没有海岸可停），另给一条链占住 (2,3)、(2,4)
    const B = [p(0, 0), p(2, 0), p(2, 1), p(2, 2), p(2, 3), p(2, 4), p(0, 4)];
    const rawB = mkRaw([
      { a: p(0, 0), b: p(2, 0), provs: [0] },
      { a: p(2, 0), b: p(2, 1), provs: [0, 1] },
      { a: p(2, 1), b: p(2, 2), provs: [0, 1] },
      { a: p(2, 2), b: p(2, 3), provs: [0, 1] },
      { a: p(2, 3), b: p(2, 4), provs: [0, 1] },
      { a: p(2, 4), b: p(0, 4), provs: [0] },
      { a: p(0, 4), b: p(0, 0), provs: [0] },
    ]);
    const chains = [
      { pts: [p(2, 0), p(2, 1), p(2, 2)] },
      { pts: [p(2, 3), p(2, 4)] },
    ];
    const res = extendChainEndsToCoast(chains, { rings: [[B.slice()], []], rawRings: [[B.slice()], []], rawIndex: rawB });
    // (2,2) 那端沿环下一站就是 (2,3)（另一条链的顶点）→ 必须停在那里，不许越过它
    const pts = res.chains[0].pts;
    const tail = pts[pts.length - 1];
    assert(Math.abs(tail.x - 2) < 1e-9 && Math.abs(tail.y - 3) < 1e-9,
      `接网末点应为 (2,3)，实际 (${tail.x}, ${tail.y})`);
    assert(res.weldStops >= 1, `应有至少一次接网停靠，实际 weldStops=${res.weldStops}`);
    return `接网 ${res.weldStops} 次 / 到岸 ${res.coastStops} 次，补 ${res.addedPoints} 点`;
  });

  check('③ 负向控制：两端都是交叉口（各被两条链共用）→ 一个点都不补', () => {
    const chains = [
      { pts: [p(2, 0), p(2, 2)] },     // 两端都在下面两条链里
      { pts: [p(2, 2), p(0, 2)] },
      { pts: [p(2, 0), p(0, 0)] },
    ];
    const res = extendChainEndsToCoast(chains, { rings, rawRings, rawIndex });
    assert(res.chains[0].pts.length === 2, `交叉口不该补点，实际 ${res.chains[0].pts.length} 点`);
    return '交叉口 0 补点';
  });

  check('④ 内陆地界（整圈没有海岸边）不会无限走：有上界、不误报到岸', () => {
    // 规则反过来：整圈都算共边 → 没有“到岸”可停
    const inner = mkRaw(ringEdges(A, 0, [0, 1, 2, 3]));
    const chains = [{ pts: [p(2, 0), p(2, 2)] }, { pts: [p(0, 0), p(0.5, 0)] }];
    const res = extendChainEndsToCoast(chains, { rings, rawRings, rawIndex: inner, maxFraction: 0.5 });
    const pts = res.chains[0].pts;
    assert(pts.length >= 2 && pts.length <= 2 + A.length, `补点数量必须有界（≤ 环长），实际 ${pts.length}`);
    assert(res.coastStops === 0, '整圈无海岸边时不该报“到岸”');
    return `补 ${res.addedPoints} 点，未误报到岸`;
  });

  check('⑥ 陆↔海共边也算岸（2026-12-31 卡 656f0a73）：传 isLand 时到岸收口，不沿环走进海', () => {
    // A 的环：三条边与海区共边（provs=[0,2]，lands=1），两条边与 B 共享（provs=[0,1]，lands=2）。
    // 旧口径只看 provs.length===1 → 认不出陆↔海共边是岸 → 链端沿环继续走并越进海侧。
    const A5 = [p(0, 0), p(2, 0), p(2, 1), p(2, 2), p(0, 2)];
    const rawSea = mkRaw([
      { a: p(0, 0), b: p(2, 0), provs: [0, 2] },
      { a: p(2, 0), b: p(2, 1), provs: [0, 1] },
      { a: p(2, 1), b: p(2, 2), provs: [0, 1] },
      { a: p(2, 2), b: p(0, 2), provs: [0, 2] },
      { a: p(0, 2), b: p(0, 0), provs: [0, 2] },
    ]);
    const chains = [{ pts: [p(2, 0), p(2, 1)] }];
    const ctx = { rings: [[A5.slice()], []], rawRings: [[A5.slice()], []], rawIndex: rawSea };
    const oldWay = extendChainEndsToCoast(chains, ctx);                    // 不传 isLand = 旧口径
    const newWay = extendChainEndsToCoast(chains, { ...ctx, isLand: new Uint8Array([1, 1, 0]) });
    assert(oldWay.coastStops === 0, `旧口径不该把 provs=2 认成岸，实际 coastStops=${oldWay.coastStops}`);
    assert(oldWay.addedPoints === 0, `旧口径认不出岸 → 不该补点，实际 ${oldWay.addedPoints}`);
    assert(newWay.coastStops === 1, `传 isLand 时应到岸 1 次，实际 coastStops=${newWay.coastStops}`);
    assert(newWay.addedPoints === 1, `只补 1 点到 (2,2)，实际 ${newWay.addedPoints}`);
    const pts = newWay.chains[0].pts;
    const tail = pts[pts.length - 1];
    assert(Math.abs(tail.x - 2) < 1e-9 && Math.abs(tail.y - 2) < 1e-9,
      `应在 (2,2) 收口，实际 (${tail.x}, ${tail.y})`);
    return `isLand：补 1 点到岸 / 旧口径 0 到岸`;
  });

  check('⑤ 源码闸门：省界层真的接上了收口（不是写完没人调）', () => {
    const layer = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'provinces.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    // 2026-12-20：省界路径改成首进分帧的生成器版（同一份实现分段抽）；判据跟着认 Steps 名，
    // 仍然要求省界层真的调了收口（不是写完没人调）。
    assert(/extendChainEndsToCoastSteps\s*\(/.test(layer), 'provinces.js 没有调用 extendChainEndsToCoastSteps（分帧版收口）');
    assert(/edgeIndexFor\s*\(\s*terrain\s*\)/.test(layer), '收口没有拿原始共边索引判海岸（edgeIndexFor）');
    assert(/ringPointsForRender\s*\(/.test(layer), '收口没用填色同一串渲染环顶点（ringPointsForRender）');
    return '收口已接线';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 省界到岸收口 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
