#!/usr/bin/env node
/**
 * Node 单元测试：首进分帧的“冷缓存预热”生成器（2026-12-20）
 *
 * 为什么要有这一份：`firstFrameProgress` 只是调度器；真正把长任务拆开的是几处
 * “同步建缓存 → 分段建同一份缓存”的生成器（共边索引 / 陆地并集 / 陆地掩膜 / 省界共边路径）。
 * 这里钉三件事：
 *   g1 分段生成器抽干后的结果与同步实现**逐项相同**（索引、路径、掩膜判定），且真的让过帧；
 *   g2 第二遍调用命中缓存（零 yield），不会把同一样东西再建一次；
 *   g3 省界层在“预热 + 绘制”之后与同步绘制逐条描边相同（只改时机，不改几何）。
 *
 * 用法：node scripts/tests/unit/test_first_frame_chunks.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const fixExt = (src) => src
  .replace(/from '\.\/([A-Za-z0-9_-]+)'/g, "from './$1.js'")
  .replace(/from '\.\.\/([A-Za-z0-9_-]+)'/g, "from '../$1.js'")
  .replace(/from '\.\.\/\.\.\/utils\/([A-Za-z0-9_-]+)'/g, "from '../../utils/$1.js'");

const COPY = [
  'scenario/layers/provinces.js',
  'scenario/layers/lakes.js',
  'scenario/polityBorders.js',
  'scenario/landUnion.js',
  'scenario/landMaskCache.js',
  'utils/vertexSharing.js',
  'utils/provinceShape.js',
  'utils/polylineSmooth.js',
  'utils/geometry.js',
  'utils/gridOutline.js',
  'utils/provinceBorderEdges.js',
  'utils/borderChainToCoast.js',
  'utils/rebelFactions.js',
  'utils/polityLabels.js',
  'utils/mapTextStyles.js',
  'utils/labelOrient.js',
  'utils/colorMix.js',
  'utils/scenarioPalette.js',
  'utils/coastline.js',
];

class FakePath2D {
  constructor() { this.ops = []; }
  moveTo(x, y) { this.ops.push(['M', x, y]); }
  lineTo(x, y) { this.ops.push(['L', x, y]); }
  closePath() { this.ops.push(['Z']); }
  addPath(p) { this.ops.push(['A', p && p.ops ? p.ops.length : -1]); }
}

function drain(gen) {
  let yields = 0;
  let r = gen.next();
  while (!r.done) { yields++; r = gen.next(); }
  return { value: r.value, yields };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-chunks-'));
  for (const rel of COPY) {
    const dst = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, fixExt(fs.readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n')));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  global.Path2D = FakePath2D;
  global.window = {};

  const V = await import(pathToFileURL(path.join(tmp, 'utils', 'vertexSharing.js')).href);
  const P = await import(pathToFileURL(path.join(tmp, 'scenario', 'layers', 'provinces.js')).href);
  const LU = await import(pathToFileURL(path.join(tmp, 'scenario', 'landUnion.js')).href);
  const LM = await import(pathToFileURL(path.join(tmp, 'scenario', 'landMaskCache.js')).href);
  const C = await import(pathToFileURL(path.join(tmp, 'utils', 'coastline.js')).href);

  check('g1 共边索引：分段构建 = 同步构建（逐条相同），且 ≥17 省会让帧；缓存命中零 yield', () => {
    const mk = (n) => Array.from({ length: n }, (_, i) => ({
      id: 'p' + i, kind: 'land',
      points: [{ x: i * 20, y: 0 }, { x: i * 20 + 10, y: 0 }, { x: i * 20 + 10, y: 10 }, { x: i * 20, y: 10 }],
    }));
    const sync = V.buildEdgeIndex(mk(20), { render: true, numericKeys: true });
    const terrain = mk(20);
    const { value: viaPrep, yields } = drain(V.prepareRenderEdgeIndexSteps(terrain));
    assert(yields >= 1, `20 省应至少让帧 1 次，实测 ${yields}`);
    assert(viaPrep.size === sync.size, `边数不一致：同步 ${sync.size} / 分段 ${viaPrep.size}`);
    const norm = (m) => [...m.values()].map((e) => JSON.stringify([e.a, e.b, e.provs])).sort();
    assert(JSON.stringify(norm(sync)) === JSON.stringify(norm(viaPrep)), '分段与同步的边几何/归属不一致');
    assert(V.renderEdgeIndexFor(terrain) === viaPrep, 'renderEdgeIndexFor 没有命中分段建好的同一份索引');
    assert(drain(V.prepareRenderEdgeIndexSteps(terrain)).yields === 0, '缓存命中应零 yield（不许重建）');
    return `${viaPrep.size} 条边 / 让帧 ${yields} 次`;
  });

  check('g2 陆地并集：只预热陆地省（跳过 sea）；并集路径建好；第二遍零 yield', () => {
    const terrain = Array.from({ length: 10 }, (_, i) => ({
      id: 'p' + i, kind: i === 3 ? 'sea' : 'land',
      points: [{ x: i * 10, y: 0 }, { x: i * 10 + 8, y: 0 }, { x: i * 10 + 8, y: 8 }, { x: i * 10, y: 8 }],
    }));
    const warmed = new Set();
    const view = {
      altStraight: false, rawTerrain: () => terrain, rawProvOf: (p) => p,
      provincePathFor: (p) => { warmed.add(p.id); return new FakePath2D(); },
    };
    const { yields } = drain(LU.landUnionPrepareSteps(view));
    assert(yields >= 1, `10 省应至少让帧 1 次，实测 ${yields}`);
    assert(!warmed.has('p3'), '海省被当成陆地预热了');
    assert(warmed.size === 9, `应只预热 9 个陆地省，实测 ${warmed.size}`);
    const union = LU.landUnionFor(view);
    assert(union instanceof FakePath2D, '并集路径没建出来');
    assert(drain(LU.landUnionPrepareSteps(view)).yields === 0, '缓存命中应零 yield');
    return `9 陆地省 / 让帧 ${yields} 次`;
  });

  check('g3 陆地掩膜：分段建好与同步逐点判定一致，且真的让帧；缓存命中零 yield', () => {
    const mk = () => Array.from({ length: 20 }, (_, i) => ({
      id: 'm' + i, kind: 'land',
      points: [{ x: i * 30, y: 0 }, { x: i * 30 + 20, y: 0 }, { x: i * 30 + 20, y: 20 }, { x: i * 30, y: 20 }],
    }));
    const terrain = mk();
    const { value: mask, yields } = drain(LM.prepareLandMaskSteps(terrain));
    assert(yields >= 1, `20 省应至少让帧 1 次，实测 ${yields}`);
    const syncMask = C.buildLandMask(mk());
    for (const [x, y] of [[5, 5], [25, 25], [35, 5], [1000, 5], [0, 0], [20, 20]]) {
      assert(mask.lookup(x, y) === syncMask.lookup(x, y), `判定不一致 @(${x},${y})`);
    }
    assert(LM.landMaskFor(terrain) === mask, 'landMaskFor 没有命中分段建好的掩膜');
    assert(drain(LM.prepareLandMaskSteps(terrain)).yields === 0, '缓存命中应零 yield');
    return `让帧 ${yields} 次 / 6 点判定与同步一致`;
  });

  check('g4 省界共边路径：预热 + 绘制 = 同步绘制（描边路径逐条相同）；第二遍零 yield', () => {
    const mkGrid = () => {
      const out = [];
      for (let gy = 0; gy < 2; gy++) for (let gx = 0; gx < 3; gx++) {
        out.push({
          id: `g${gx}_${gy}`, kind: 'land',
          points: [
            { x: gx * 10, y: gy * 10 }, { x: gx * 10 + 10, y: gy * 10 },
            { x: gx * 10 + 10, y: gy * 10 + 10 }, { x: gx * 10, y: gy * 10 + 10 },
          ],
        });
      }
      return out;
    };
    const mkCtx = () => {
      const strokes = [];
      return { strokes, save() {}, restore() {}, globalAlpha: 1, strokeStyle: '', lineWidth: 1, lineJoin: '', lineCap: '',
        stroke(p) { strokes.push(p && p.ops ? JSON.stringify(p.ops) : String(p)); } };
    };
    const mkView = (terrain) => ({
      // 2027-01-01：地形档（height）按用户 21:25 反馈不画省界（省界层提前 return）——
      // 这条用例的判据是“省界共边路径的分段预热与同步一致”，所以用仍画省界的政治档。
      baseMap: { terrain }, rasterLayer: 'landsea', altStraight: false, rawTerrain: () => terrain,
      rawProvOf: (p) => p, provincePathFor: () => null, px: (v) => v, cameraScale: 1,
      PROVINCE_BORDER_COLOR: '#7b5b3f', PROVINCE_BORDER_PX: 0.9,
      selectedProvince: null, multiSelect: new Set(), mergeProvId: null, mapWorldSize: () => ({ w: 30, h: 20 }),
    });
    const tA = mkGrid(); const cA = mkCtx();
    P.drawProvinceBordersLayer(cA, mkView(tA));
    const tB = mkGrid(); const vB = mkView(tB);
    const { yields } = drain(P.prepareProvinceBorderSteps(vB));
    assert(yields >= 2, `预热应至少让帧 2 次（edges + extend），实测 ${yields}`);
    const cB = mkCtx();
    P.drawProvinceBordersLayer(cB, vB);
    assert(cB.strokes.length === 1 && cA.strokes.length === 1, `省界应合成 1 次描边，实测 chunk ${cB.strokes.length} / sync ${cA.strokes.length}`);
    assert(cB.strokes[0] === cA.strokes[0], '分段预热后描出的路径与同步不一致');
    assert(drain(P.prepareProvinceBorderSteps(vB)).yields === 0, '第二遍预热应命中缓存（零 yield）');
    return `让帧 ${yields} 次 / 路径逐条相同`;
  });

  let bad = 0;
  for (const r of results) {
    if (!r.ok) bad++;
    console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  }
  console.log(`\n=== 首进分帧冷缓存预热 ${results.length - bad}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 留着也行 */ }
  if (bad) process.exit(1);
}

main().catch((e) => { console.error('用例自身崩溃：', (e && e.stack) || e); process.exit(1); });
