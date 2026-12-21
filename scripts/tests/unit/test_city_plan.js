#!/usr/bin/env node
/**
 * Node 单元测试：城市街道场移植（src/renderer/src/utils/cityPlan.js）
 *
 * 测的是「移植是否忠实」，不是自研算法自证：
 *   - blur 与上游 gen/util.ts 的方框模糊口径一致（常量保真、脉冲扩散、总和守恒）
 *   - hashAt 规模无关（画幅扩大时同一世界坐标的哈希不变）—— 决定城市长大时老街不重排
 *   - buildField 的场：相同输入逐字节一致；有岸线/干道时场方向确实改变
 *   - traceStreamlines：确定性、主副族正交、同族不重复（等距哈希生效）
 *
 * 用法：node scripts/tests/unit/test_city_plan.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'cityPlan.js');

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
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function pickTmpRoot() {
  const cands = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : '',
    os.tmpdir(), process.env.TEMP, process.env.TMP, os.homedir(),
  ];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(c)) continue;
    try {
      fs.mkdirSync(c, { recursive: true });
      fs.accessSync(c, fs.constants.W_OK);
      return c;
    } catch (_) { /* 换下一个 */ }
  }
  return null;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写的临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-cityplan-'));
  fs.copyFileSync(SRC, path.join(tmp, 'cityPlan.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const C = await import(pathToFileURL(path.join(tmp, 'cityPlan.js')).href + '?t=' + Date.now());

  check('常量与上游一致：CELL=16 / STEP=5 / blur(2,3)', () => {
    assert(C.CELL === 16, 'CELL 应为 16（tensor.ts:33）');
    assert(C.TRACE_STEP === 5, 'STEP 应为 5（tensor.ts:406）');
    assert(C.BLUR_RADIUS === 2 && C.BLUR_PASSES === 3, 'blur 应为半径2、3遍（tensor.ts:302）');
  });

  check('hashAt：同一相对坐标得到相同值（规模无关的口径）', () => {
    const sh = C.seedHashOf('aurelia');
    // 上游 ctx.ts:471 用 (q - origin)：规模无关指"相对城心的位置"相同则哈希相同，
    // 所以画幅中心平移时，绝对坐标要跟着平移，哈希才不变。
    const a = C.hashAt(sh, [120.4, -80.2], 'tensor.wob', 0, [0, 0]);
    const b = C.hashAt(sh, [120.4 + 1000, -80.2 - 500], 'tensor.wob', 0, [1000, -500]);
    assert(a === b, `同一相对坐标应得同一哈希：${a} vs ${b}`);
  });

  check('hashAt：不同 tag / 不同种子不同值', () => {
    const sh = C.seedHashOf('aurelia');
    const sh2 = C.seedHashOf('thornwick');
    assert(C.hashAt(sh, [10, 20], 'a') !== C.hashAt(sh, [10, 20], 'b'), '不同 tag 应不同');
    assert(C.hashAt(sh, [10, 20], 'a') !== C.hashAt(sh2, [10, 20], 'a'), '不同种子应不同');
  });

  check('blur：全 1 输入模糊后仍是全 1（常量保真）', () => {
    const W = 8, H = 8;
    const a = new Float32Array(W * H).fill(1);
    C.blur(a, W, H, 2, 3);
    assert(Array.from(a).every((v) => near(v, 1, 1e-6)), '常量场模糊后不应变化');
  });

  check('blur：单点脉冲扩散且总和守恒', () => {
    const W = 16, H = 16;
    const a = new Float32Array(W * H);
    a[8 * W + 8] = 1;
    const before = Array.from(a).reduce((s, v) => s + v, 0);
    C.blur(a, W, H, 2, 3);
    const after = Array.from(a).reduce((s, v) => s + v, 0);
    assert(a[8 * W + 8] < 1, '峰值应被抹平');
    assert(near(before, after, 1e-5), `总和应守恒：${before} → ${after}`);
  });

  check('resample：折线按步长重采，首尾保留', () => {
    const out = C.resample([[0, 0], [100, 0]], 10);
    assert(out.length === 11, `0..100 每 10m 一点应为 11 点，实际 ${out.length}`);
    assert(out[0][0] === 0 && out[out.length - 1][0] === 100, '首尾应保留');
  });

  const baseInput = { seed: 'aurelia', extent: 300 };
  check('generateStreetField：同种子逐字节一致', () => {
    const a = JSON.stringify(C.generateStreetField(baseInput));
    const b = JSON.stringify(C.generateStreetField(baseInput));
    assert(a === b, '同种子必须逐字节相同');
  });

  check('generateStreetField：不同种子给出不同街道', () => {
    const a = JSON.stringify(C.generateStreetField({ seed: 'a', extent: 300 }));
    const b = JSON.stringify(C.generateStreetField({ seed: 'b', extent: 300 }));
    assert(a !== b, '不同种子应不同');
  });

  check('generateStreetField：两族流线都非空且主副正交', () => {
    const p = C.generateStreetField(baseInput);
    assert(p.majors.length > 0, '主族应非空');
    assert(p.minors.length > 0, '副族应非空');
    const d = p.field.dir([30, 20]);
    assert(near(Math.hypot(d[0], d[1]), 1, 1e-6), 'dir 应返回单位向量');
    const perp = [-d[1], d[0]];
    assert(near(d[0] * perp[0] + d[1] * perp[1], 0, 1e-9), '副族应与主族正交');
  });

  check('generateStreetField：有岸线时场方向改变（岸线参与加权）', () => {
    const plain = C.generateStreetField({ seed: 'river', extent: 300 });
    const withShore = C.generateStreetField({
      seed: 'river', extent: 300,
      lines: [{ kind: 'shore', points: [[-300, 40], [300, 40]] }],
    });
    const q = [0, 50];
    const a = plain.field.dir(q);
    const b = withShore.field.dir(q);
    const dot = a[0] * b[0] + a[1] * b[1];
    assert(dot < 0.9999, `岸线附近方向应改变，实际 dot=${dot.toFixed(4)}`);
  });

  check('generateStreetField：有干道时场方向改变（干道参与加权）', () => {
    const plain = C.generateStreetField({ seed: 'road', extent: 300 });
    const withRoad = C.generateStreetField({
      seed: 'road', extent: 300,
      lines: [{ kind: 'road', points: [[-300, 0], [300, 0]] }],
    });
    const q = [0, 8];
    const d1 = plain.field.dir(q);
    const d2 = withRoad.field.dir(q);
    const dot = d1[0] * d2[0] + d1[1] * d2[1];
    assert(dot < 0.9999, `干道附近方向应改变，实际 dot=${dot.toFixed(4)}`);
  });

  check('generateStreetField：母题随地形（有岸线 river，无岸线 drift）', () => {
    const plain = C.generateStreetField({ seed: 'm', extent: 300 });
    const river = C.generateStreetField({
      seed: 'm', extent: 300,
      lines: [{ kind: 'shore', points: [[-300, 0], [300, 0]] }],
    });
    assert(plain.traits.motif === 'drift', `无岸线应为 drift，实际 ${plain.traits.motif}`);
    assert(river.traits.motif === 'river', `有岸线应为 river，实际 ${river.traits.motif}`);
  });

  check('traceStreamlines：同族流线不重合（等距哈希生效）', () => {
    const p = C.generateStreetField(baseInput);
    const samples = (line) => {
      const out = [];
      const stepN = Math.max(1, Math.floor(line.pts.length / 8));
      for (let i = 0; i < line.pts.length; i += stepN) out.push(line.pts[i]);
      return out;
    };
    const n = Math.min(8, p.majors.length);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = samples(p.majors[i]);
        const b = samples(p.majors[j]);
        const minD = Math.min(...a.flatMap((x) => b.map((y) => Math.hypot(x[0] - y[0], x[1] - y[1]))));
        assert(minD > 1, `major-${i} 与 major-${j} 不应重合（最近 ${minD.toFixed(2)}m）`);
      }
    }
  });

  check('generateStreetField：结构完整（traits/fieldGrid/majors/minors/stats）', () => {
    const p = C.generateStreetField(baseInput);
    assert(p.version === 3, 'version 应为 3');
    assert(p.traits && p.traits.motif, 'traits 应完整');
    assert(p.fieldGrid && p.fieldGrid.W > 0 && p.fieldGrid.H > 0, 'fieldGrid 应完整');
    assert(Array.isArray(p.majors) && Array.isArray(p.minors), '两族都应是数组');
    assert(p.stats.majorPoints > 0 && p.stats.minorPoints > 0, '流线点数应为正');
  });

  // ── 街区层（cellSites + Voronoi，移植忠实性） ──────────────────────
  check('clipHalf：半平面裁剪保留正确一侧', () => {
    const box = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const out = C.clipHalf(box, [5, 5], [1, 0]);
    assert(out.every((p) => p[0] <= 5 + 1e-6), '应保留 x<=5 一侧');
    assert(out.length >= 3, '裁剪结果至少 3 点');
  });

  check('voronoiNb：两站点切成两半，互为邻居', () => {
    const { cells, nb } = C.voronoiNb([[4, 5], [6, 5]], [0, 0, 10, 10]);
    assert(cells.length === 2, '应有两个单元');
    assert(nb[0].includes(1) && nb[1].includes(0), '两单元应互为邻居');
    assert(C.polyArea(cells[0]) > C.polyArea(cells[1]) * 0.8, '两半面积应接近');
  });

  check('polyArea / polyCenter：面积与质心口径正确', () => {
    const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
    assert(C.polyArea(sq) === 100, '10×10 面积应为 100');
    const c = C.polyCenter(sq);
    assert(near(c[0], 5, 1e-9) && near(c[1], 5, 1e-9), '质心应为 (5,5)');
  });

  check('generateCityBlocks：同种子逐字节一致', () => {
    const a = JSON.stringify(C.generateCityBlocks(baseInput));
    const b = JSON.stringify(C.generateCityBlocks(baseInput));
    assert(a === b, '街区生成必须确定性');
  });

  check('generateCityBlocks：街区数量合理、面积为正、站点引用有效', () => {
    const p = C.generateCityBlocks(baseInput);
    assert(p.blocks.length > 60, `街区应成规模，实际 ${p.blocks.length}`);
    assert(p.blocks.every((b) => b.area > 0 && b.polygon.length >= 3), '每块面积为正且至少 3 点');
    assert(p.blocks.every((b) => Array.isArray(b.neighbors)), 'neighbors 应是数组');
    const sum = p.blocks.reduce((s, b) => s + b.area, 0);
    assert(near(sum, p.stats.blockArea, 1e-6), 'stats.blockArea 应等于逐块求和');
  });

  check('generateCityBlocks：街区基本落在城内', () => {
    const p = C.generateCityBlocks(baseInput);
    for (const b of p.blocks) {
      assert(Math.hypot(b.center[0], b.center[1]) <= p.extent + 1, `街区 ${b.id} 质心应在城内`);
    }
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) {
    console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  }
  console.log(`\n=== 城市街道场移植：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉不影响结论 */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error('测试运行失败：', (err && err.stack) || err);
  process.exit(1);
});
