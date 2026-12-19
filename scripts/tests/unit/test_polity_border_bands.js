#!/usr/bin/env node
/**
 * Node 单元测试：国界双色带的**侧别**（2026-12-10）
 *
 * 用户报障（原话）：「贴边的时候应该能同时看到绿色和红色的国界线，永远贴在一起并排走，
 * 不是这样两种选一个还断断续续。」→「连结构都不会，继续修。」
 *
 * 真实缺陷不在配色，在**定侧**：旧实现用「边 a→b 的法向 + provs 下标」决定往哪边偏，
 * 而 `buildEdgeIndex` 里 a/b 的顺序取决于哪个省的环先被扫到 —— 没有任何“左/右”含义。
 * 于是每条边有 50% 概率把两条带画到同一侧（对方的国土里），看起来就是
 * “两条叠在一起 / 断断续续 / 只有一种颜色”。
 *
 * 判据（这一条做错了不会报错，只会画歪，所以必须钉死几何）：
 *   b1 左右两块并排 → A 的带在边线**左边**、B 的带在**右边**（y 向边）；
 *   b2 把边的 a/b 两端对调（顺序任意）→ 侧别**不变**（旧写法会翻面，这是本用例的核心）；
 *   b3 上下两块并排 → 同样各自在自己那一侧（x 向边）；
 *   b4 形心退化（拿不到）→ 两条带仍落在**相反**两侧，绝不重叠；
 *   b5 同一侧有多个省（sliver）→ 只出一条带，不把线描粗；
 *   b6 零长边 / 空数据不抛。
 *   b12（2026-12-19）画法闸门：带子沿国界中线描宽线并**裁到本势力（当前填色）一侧**
 *       （`seamByOwner` + `c.clip(clip)`）；海岸端不再用偏移曲线+圆头（旧画法在 1000% 下
 *       卷成小钩、三叉口偏移自交出缺口），无 Path2D 环境仍保留旧偏移 fallback。
 *
 * 用法：node scripts/tests/unit/test_polity_border_bands.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCENARIO = path.join(ROOT, 'src', 'renderer', 'src', 'scenario');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 一个方块省：点按 (x0,y0)-(x1,y1) 顺时针 */
function square(x0, y0, x1, y1) {
  return {
    points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
  };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-band-'));
  // 复制被测模块 + 给相对 import 补 `.js`（与 test_polity_borders 同法）
  const src = path.join(SCENARIO, 'polityBorders.js');
  fs.writeFileSync(path.join(tmp, 'polityBorders.js'), fs.readFileSync(src, 'utf8'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const M = await import(pathToFileURL(path.join(tmp, 'polityBorders.js')).href);

  const OFF = 2;
  const EXT = 0;
  const opts = { offset: OFF, ext: EXT };

  // 左右并排：A 在左（x 0..10），B 在右（x 10..20），共边是 x=10 的竖线
  const A = square(0, 0, 10, 10);
  const B = square(10, 0, 20, 10);
  const centroid = (idx) => {
    const p = idx === 0 ? { x: 5, y: 5 } : { x: 15, y: 5 };
    return p;
  };
  const vEdge = { a: { x: 10, y: 0 }, b: { x: 10, y: 10 }, provs: [0, 1] };

  check('b1 竖边：A 的带在左边（x<10），B 的带在右边（x>10）', () => {
    const segs = M.buildPolityBandSegments([vEdge], centroid, opts);
    assert(segs.length === 2, `应有 2 条带，实测 ${segs.length}`);
    const sa = segs.find(s => s.prov === 0);
    const sb = segs.find(s => s.prov === 1);
    assert(sa && sb, '两侧都该有带');
    const ax = (sa.a.x + sa.b.x) / 2;
    const bx = (sb.a.x + sb.b.x) / 2;
    assert(ax < 10 - OFF / 2, `A 的带应在 x<10，实测 x=${ax}`);
    assert(bx > 10 + OFF / 2, `B 的带应在 x>10，实测 x=${bx}`);
    return `A@${ax} B@${bx}`;
  });

  check('b2 边的 a/b 对调（顺序任意）→ 侧别不翻面', () => {
    const flipped = { a: { x: 10, y: 10 }, b: { x: 10, y: 0 }, provs: [0, 1] };
    const segs = M.buildPolityBandSegments([flipped], centroid, opts);
    const sa = segs.find(s => s.prov === 0);
    const sb = segs.find(s => s.prov === 1);
    assert(sa && sb, '两侧都该有带');
    const ax = (sa.a.x + sa.b.x) / 2;
    const bx = (sb.a.x + sb.b.x) / 2;
    assert(ax < 10 && bx > 10, `对调端点后带子翻面了：A@${ax} B@${bx}`);
    return `A@${ax} B@${bx}`;
  });

  check('b3 横边（上下两块）：各自仍在自己那一侧', () => {
    // 上块 (0..10, 0..10)、下块 (0..10, 10..20)，共边 y=10
    const cU = () => ({ x: 5, y: 5 });
    const cD = () => ({ x: 5, y: 15 });
    const hEdge = { a: { x: 0, y: 10 }, b: { x: 10, y: 10 }, provs: [0, 1] };
    const segs = M.buildPolityBandSegments([hEdge], (i) => (i === 0 ? cU() : cD()), opts);
    const su = segs.find(s => s.prov === 0);
    const sd = segs.find(s => s.prov === 1);
    assert(su && sd, '两侧都该有带');
    const uy = (su.a.y + su.b.y) / 2;
    const dy = (sd.a.y + sd.b.y) / 2;
    assert(uy < 10, `上块的带应在 y<10，实测 y=${uy}`);
    assert(dy > 10, `下块的带应在 y>10，实测 y=${dy}`);
    return `U@${uy} D@${dy}`;
  });

  check('b4 形心取不到（退化）→ 两条带仍在相反两侧，绝不重叠', () => {
    const segs = M.buildPolityBandSegments([vEdge], () => null, opts);
    assert(segs.length === 2, `应有 2 条带，实测 ${segs.length}`);
    const xs = segs.map(s => (s.a.x + s.b.x) / 2).sort((m, n) => m - n);
    assert(Math.abs(xs[0] - xs[1]) > OFF, `两条带落在同一侧了：${xs.join(',')}`);
    return xs.join(',');
  });

  check('b5 同一侧多个省（sliver）→ 只出一条带', () => {
    const edge3 = { a: { x: 10, y: 0 }, b: { x: 10, y: 10 }, provs: [0, 1, 2] };
    // 省 2 也在左侧（形心 x=4）
    const segs = M.buildPolityBandSegments([edge3], (i) => ({ x: i === 1 ? 15 : 4, y: 5 }), opts);
    assert(segs.length === 2, `同侧多省只应有 2 条带，实测 ${segs.length}`);
    assert(segs.filter(s => s.side > 0).length === 1 && segs.filter(s => s.side < 0).length === 1,
      '两侧应各恰好一条');
    return `segs=${segs.length}`;
  });

  check('b6 零长边 / 空数据 / 缺 provs 都不抛', () => {
    assert(M.buildPolityBandSegments([], centroid).length === 0, '空数组应返回空');
    assert(M.buildPolityBandSegments(null, centroid).length === 0, 'null 应返回空');
    const zero = M.buildPolityBandSegments([{ a: { x: 1, y: 1 }, b: { x: 1, y: 1 }, provs: [0, 1] }], centroid);
    assert(zero.length === 0, '零长边应跳过');
    const noProv = M.buildPolityBandSegments([{ a: { x: 0, y: 0 }, b: { x: 0, y: 5 } }], centroid);
    assert(noProv.length === 0, '缺 provs 应跳过');
    return 'ok';
  });

  // ── 2026-12-14：按势力定向边 + 面遍历（3/4/5 叉、闭合环、坐标错位） ──
  const mkEdge = (ax, ay, bx, by, provs) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, provs });
  const ctxFor = (owners, cents) => ({ ownerOf: (i) => owners[i], centroidOf: (i) => cents[i] });
  const loopKey = (loops) => loops.map((l) => l.edgeIdxs.slice().sort((a, b) => a - b).join(',')).sort().join('|');

  check('b7 三叉：每个势力一条弧，穿过交点不断', () => {
    const edges = [
      mkEdge(0, 0, 0, 10, [0, 1]),
      mkEdge(0, 0, -8.66025, -5, [1, 2]),
      mkEdge(0, 0, 8.66025, -5, [2, 0]),
    ];
    const ctx = ctxFor(['A', 'B', 'C'], [{ x: 8, y: 8 }, { x: -8, y: 8 }, { x: 0, y: -10 }]);
    const a = M.buildPolityOwnerLoops(edges, 'A', ctx);
    assert(a.length === 1 && !a[0].closed && a[0].pts.length === 3, `A 应 1 条 3 点开弧，实测 ${a.length}/${a[0] && a[0].pts.length}`);
    assert(loopKey(a) === '0,2', `A 应穿 e0+e2，实测 ${loopKey(a)}`);
    assert(loopKey(M.buildPolityOwnerLoops(edges, 'B', ctx)) === '0,1', 'B 应穿 e0+e1');
    assert(loopKey(M.buildPolityOwnerLoops(edges, 'C', ctx)) === '1,2', 'C 应穿 e1+e2');
    return 'A:0,2 / B:0,1 / C:1,2';
  });

  check('b8 四叉：A 占对角两格 → 两条弧，不串成一条', () => {
    const edges = [
      mkEdge(0, 0, 0, 10, [0, 1]),
      mkEdge(0, 0, -10, 0, [1, 2]),
      mkEdge(0, 0, 0, -10, [2, 3]),
      mkEdge(0, 0, 10, 0, [3, 0]),
    ];
    const ctx = ctxFor(['A', 'B', 'A', 'C'], [{ x: 7, y: 7 }, { x: -7, y: 7 }, { x: -7, y: -7 }, { x: 7, y: -7 }]);
    const a = M.buildPolityOwnerLoops(edges, 'A', ctx);
    assert(a.length === 2, `A 应 2 条弧（对角两个扇区），实测 ${a.length}`);
    assert(loopKey(a) === '0,3|1,2', `A 弧配对错：${loopKey(a)}`);
    const b = M.buildPolityOwnerLoops(edges, 'B', ctx);
    assert(b.length === 1 && loopKey(b) === '0,1', `B 应一条 0,1 弧，实测 ${loopKey(b)}`);
    return `A:${loopKey(a)} / B:${loopKey(b)}`;
  });

  check('b9 五叉：五个势力各一条弧，全部穿过交点', () => {
    const N = 5;
    const edges = [], cents = [], owners = [];
    for (let k = 0; k < N; k++) {
      const ang = Math.PI / 2 + (k * 2 * Math.PI) / N;
      edges.push(mkEdge(0, 0, Math.cos(ang) * 10, Math.sin(ang) * 10, [k, (k + 1) % N]));
      // prov k 夹在 edge k-1 与 edge k 之间 → 扇区中线是 k-0.5，不是 k+0.5
      const mid = Math.PI / 2 + ((k - 0.5) * 2 * Math.PI) / N;
      cents.push({ x: Math.cos(mid) * 7, y: Math.sin(mid) * 7 });
      owners.push('O' + k);
    }
    const ctx = { ownerOf: (i) => owners[i], centroidOf: (i) => cents[i] };
    for (let k = 0; k < N; k++) {
      const l = M.buildPolityOwnerLoops(edges, 'O' + k, ctx);
      assert(l.length === 1 && !l[0].closed && l[0].pts.length === 3, `O${k} 应 1 条 3 点弧，实测 ${l.length}/${l[0] && l[0].pts.length}`);
    }
    return '5 条弧';
  });

  check('b10 闭合环：四边围成方块 → 一条闭合环（首尾同点）', () => {
    const edges = [
      mkEdge(0, 0, 10, 0, [0, 1]),
      mkEdge(10, 0, 10, 10, [0, 2]),
      mkEdge(10, 10, 0, 10, [0, 3]),
      mkEdge(0, 10, 0, 0, [0, 4]),
    ];
    const ctx = ctxFor(['A', 'B', 'B', 'B', 'B'], [{ x: 5, y: 5 }, { x: 5, y: -5 }, { x: 15, y: 5 }, { x: 5, y: 15 }, { x: -5, y: 5 }]);
    const a = M.buildPolityOwnerLoops(edges, 'A', ctx);
    assert(a.length === 1 && a[0].closed, `A 应一条闭合环，实测 ${a.length}/${a[0] && a[0].closed}`);
    assert(a[0].pts.length === 5, `闭环应 5 点（首尾同点），实测 ${a[0].pts.length}`);
    const f = a[0].pts[0], l = a[0].pts[a[0].pts.length - 1];
    assert(Math.hypot(f.x - l.x, f.y - l.y) < 1e-6, '闭环首尾应同点');
    const b = M.buildPolityOwnerLoops(edges, 'B', ctx);
    assert(b.length === 1 && b[0].closed, `B 应一条闭合环，实测 ${b.length}`);
    return 'A/B 各 1 闭环，5 点';
  });

  check('b11 0.3 坐标错位：tol 聚类后三叉仍连成一条弧', () => {
    const edges = [
      mkEdge(0, 0, 0, 10, [0, 1]),
      mkEdge(0.3, 0.2, -8.66025, -5, [1, 2]),
      mkEdge(0, 0, 8.66025, -5, [2, 0]),
    ];
    const ctx = ctxFor(['A', 'B', 'C'], [{ x: 8, y: 8 }, { x: -8, y: 8 }, { x: 0, y: -10 }]);
    const a = M.buildPolityOwnerLoops(edges, 'A', ctx);
    assert(a.length === 1 && a[0].pts.length === 3, `聚类后 A 应 1 条 3 点弧，实测 ${a.length}/${a[0] && a[0].pts.length}`);
    return 'tol=0.75 合并 0.36 错位';
  });

  check('b12 画法闸门：国界带按势力裁剪（中线宽线）而非旧偏移曲线；保留无 Path2D 的 fallback', () => {
    const src = fs.readFileSync(path.join(SCENARIO, 'layers', 'provinces.js'), 'utf8').replace(/\r\n/g, '\n');
    assert(/seamByOwner/.test(src) && /c\.clip\(b\.clip\)/.test(src), '没有按势力裁剪的带子绘制（seamByOwner / c.clip(b.clip)）');
    assert(/const lightBand = view\.px\(8\.4/.test(src) && /const darkBand = view\.px\(10\.8/.test(src), '中线宽线宽度没对齐旧偏移外缘（4.2px / 5.4px 半宽）');
    assert(/const hasClip = owners\.every\(\(o\) => !!o\.clip\)/.test(src) && /lights: hasClip \? null : lights/.test(src),
      '有本势力裁剪时还画旧偏移路径（两套带子会叠）');
    assert(/bandPaths\.hasClip/.test(src) && /offsetOpenPolyline\(pts, lightOff\)/.test(src) && /offsetClosedPolyline\(smooth, lightOff\)/.test(src),
      '没有保留无 Path2D/无省路径环境的旧偏移 fallback（单测/旧环境会空画）');
    assert(/light: mixCssColor\(col, '#ffffff', POLITY_LIGHT_MIX\)/.test(src), '浅带颜色取色口没了');
    return 'seamByOwner + owner clip + 8.4/10.8 宽线 + fallback';
  });

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 国界双色带 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
