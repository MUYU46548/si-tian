#!/usr/bin/env node
/**
 * test_ring_pins.js — 省份渲染顶点“共享交点钉死”的闸门（2026-12-02，5000 省透明洞）。
 *
 * 背景：闭合 Chaikin 在顶点上只看本环的两个邻居；三省交汇处三个环各切各的角 →
 * 1–2px 透明洞。修法是把“局部邻居对不互补”的顶点钉死（buildRingPins），
 * 共享链中段照常平滑。这一层是纯函数，Node 侧直接验。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const DEPS = ['provinceShape.js', 'polylineSmooth.js', 'geometry.js', 'gridOutline.js'];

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
const key = (x, y) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
const hasPoint = (pts, x, y) => (pts || []).some((p) => Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9);

function pickTmpRoot() {
  const cands = [path.join(ROOT, 'build'), os.tmpdir(), process.env.TEMP, process.env.TMP, os.homedir()];
  for (const c of cands) {
    if (!c) continue;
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
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-ringpins-'));
  const fixExt = (src) => src.replace(/from '\.\/([A-Za-z0-9_-]+)'/g, "from './$1.js'");
  for (const f of DEPS) {
    fs.writeFileSync(path.join(tmp, f), fixExt(fs.readFileSync(path.join(SRC_DIR, f), 'utf8')));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const mod = await import(pathToFileURL(path.join(tmp, 'provinceShape.js')).href);
  const { buildRingPins, ringPointsForRender, provinceRings } = mod;

  const sq = (x0, y0, x1, y1) => [
    { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
  ];
  const prov = (id, pts, fromGrid = true) => ({ id, kind: 'land', points: pts, fromGrid });

  check('三省交点：渲染顶点 = 存储点原样（交点原坐标保留）', () => {
    const A = prov('A', sq(-100, -100, 0, 0));
    const B = prov('B', sq(0, -100, 100, 0));
    const C = prov('C', sq(-100, 0, 0, 100));
    const terrain = [A, B, C];
    const pins = buildRingPins(terrain);
    assert(pins && pins.has(key(0, 0)), '交点 (0,0) 应被钉死');
    for (const p of terrain) {
      const ring = provinceRings(p)[0];
      const pts = ringPointsForRender(ring);
      assert(hasPoint(pts, 0, 0), `${p.id} 的渲染环丢了交点 (0,0)`);
    }
    return `pins=${pins.size}`;
  });

  check('负向探针（2026-12-30）：没有 preSmoothed 也不在渲染端二次平滑（原样同一数组引用）', () => {
    const A = prov('A', sq(-100, -100, 0, 0));
    const ring = provinceRings(A)[0];
    const pts = ringPointsForRender(ring);
    assert(pts === ring.points, '未标记的环应原样返回存储点（渲染端不再平滑）');
    assert(hasPoint(pts, 0, 0), '存储点被改写了 —— 负向探针失效');
    return `pts=${pts.length}（原样）`;
  });

  check('回归（2026-12-17 三角湖）：首尾重复写出的钉死交点不被拔针删掉', () => {
    // A 与 C 只在 (0,0) 相接、邻居对不同 → (0,0) 是钉死点。
    // C 的坐标把交点同时写在首尾（真实数据 cellprov_24/77 的写法）：旧 dropNeedleVertices
    // 先判零长边再判 pinned，把两个 (0,0) 一起删掉 → 三条环各自内收 1.7~1.9，漏出背景三角。
    const A = prov('A', sq(0, 0, 60, 60));
    const C = prov('C', [
      { x: 0, y: 0 }, { x: -30, y: 40 }, { x: -60, y: 10 },
      { x: -60, y: -40 }, { x: 0, y: -60 }, { x: 0, y: 0 },
    ]);
    const terrain = [A, C];
    const pins = buildRingPins(terrain);
    assert(pins && pins.has(key(0, 0)), '交点 (0,0) 应被钉死');
    for (const p of terrain) {
      const pts = ringPointsForRender(provinceRings(p)[0]);
      assert(hasPoint(pts, 0, 0), `${p.id} 的平滑环丢了首尾重复写出的钉死交点 (0,0)`);
    }
    return `pins=${pins.size}`;
  });

  check('共享链中段：渲染端不再切角（原样返回生成器链点）', () => {
    // A / B 共用一条阶梯链：A 从 (0,0)→(50,50)→(100,0)，B 反向
    const A = { id: 'A', kind: 'land', fromGrid: true, points: [
      { x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: 0, y: -100 },
    ] };
    const B = { id: 'B', kind: 'land', fromGrid: true, points: [
      { x: 100, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 },
    ] };
    const pins = buildRingPins([A, B]);
    assert(!pins.has(key(50, 50)), '共享链中段的阶梯角被误钉死');
    const pts = ringPointsForRender(provinceRings(A)[0]);
    assert(hasPoint(pts, 50, 50), '中段角点被渲染端改掉了（应原样）');
    return `pins=${pins.size}`;
  });

  check('共享链中段（两侧环绕向相同）：同样**不钉**（2026-12-14）', () => {
    // 旧版只认“邻居对反向”，两侧环绕向相同时会把整条共享链钉死：
    // sample_land 实测 39,585 个共享顶点被误钉，cellprov_2 75.3% 顶点推不动拉普拉斯。
    const A = { id: 'A', kind: 'land', fromGrid: true, points: [
      { x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: 0, y: -100 },
    ] };
    const B = { id: 'B', kind: 'land', fromGrid: true, points: [
      { x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
    ] };
    const pins = buildRingPins([A, B]);
    assert(!pins.has(key(50, 50)), '两侧环绕向相同的共享链中段被误钉死');
    return `pins=${pins.size}`;
  });

  check('缓存：同一 terrain 引用第二次取到同一份交点表', () => {
    const terrain = [prov('A', sq(0, 0, 10, 10))];
    const a = buildRingPins(terrain);
    const b = buildRingPins(terrain);
    assert(a === b, '交点表没有按 terrain 引用缓存');
    return `size=${a.size}`;
  });

  check('空/坏输入：不抛异常，返回 null', () => {
    assert(buildRingPins(null) === null, 'null 应返回 null');
    assert(buildRingPins([]) === null, '空数组应返回 null');
    return 'ok';
  });

  // ── 2026-12-10：生成期已平滑、两侧共用同一串点的环不许再平滑（否则共用链被拆开）──
  const circle = (n, r = 100) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  });

  check('preSmoothed：≥64 点的已平滑环原样返回（同一数组引用）', () => {
    const pts = circle(80);
    const out = ringPointsForRender({ points: pts, kind: 'land', fromGrid: false, preSmoothed: true });
    assert(out === pts, 'preSmoothed 的环应原样返回同一数组引用');
    return `pts=${pts.length}`;
  });

  check('负向探针（2026-12-30）：同一 ≥64 点环没有 preSmoothed 也不再被渲染端再平滑（原样）', () => {
    const pts = circle(80);
    const out = ringPointsForRender({ points: pts, kind: 'land', fromGrid: false });
    assert(out === pts, '未标记的环应原样返回同一数组（渲染端不再平滑）');
    const minR = Math.min(...out.map((p) => Math.hypot(p.x, p.y)));
    assert(minR >= 99.999, `未标记的环被切角了（最小半径 ${minR}，输入 100）`);
    return `${pts.length} 点原样，minR=${minR.toFixed(1)}`;
  });

  check('接线：省份级 preSmoothed 传到主环与 extraRings', () => {
    const p = {
      id: 'P', kind: 'land', points: circle(70), fromGrid: false, preSmoothed: true,
      extraRings: [{ points: circle(10, 5), fromGrid: false, preSmoothed: true }],
    };
    const rings = provinceRings(p);
    assert(rings.length === 2 && rings.every((r) => r.preSmoothed), '省份级标记应传到两个环');
    return `rings=${rings.length}`;
  });

  let pass = 0;
  for (const r of results) {
    console.log(`  ${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
    if (r.ok) pass++;
  }
  console.log(`\n=== ${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 忽略 */ }
  process.exit(pass === results.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
