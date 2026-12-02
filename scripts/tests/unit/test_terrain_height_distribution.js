#!/usr/bin/env node
/**
 * Node 单元测试：**地形高度分布曲线**（2026-12-02）
 *
 * 守四件事：
 *   ① `applyHeightCurve` 本身：单调、端点 0→0 / 1→1、低地真的被压、峰顶真的被保留；
 *   ② `shapeLandHeights` 只动陆格：海格/陆地格数一格不变（不许曲线顺手改海岸线）；
 *   ③ 产品默认配方（`toSynthesisOptions(DEFAULT_TERRAIN_PARAMS)`）：
 *      陆格高度 **p50 ≤ 30 / p90 ≤ 50**，且同参数两次逐字节一致；
 *   ④ 端到端：同一份生成图上 hot_desert / savanna / wetland / beach / alpine 各 ≥1 格。
 *
 * 反例探针：把 `heightCurve` 覆盖成 1（关掉曲线）→ p50 必须回到 >40，
 * 证明“分布变了”确实是这条曲线干的，不是别的改动顺带改的。
 *
 * 用法：node scripts/tests/unit/test_terrain_height_distribution.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const DEPS = ['terrainSynthesis.js', 'terrainPipeline.js', 'terrainParams.js', 'terrainHills.js', 'terrainErosion.js', 'lakes.js', 'drainageBasins.js', 'heightMath.js', 'fmg/rng.js', 'voronoiBatch.js'];

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function mkRing(cx, cy, r, n, wobble, seed) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const w = 1 + Math.sin(a * 3 + seed) * wobble + Math.sin(a * 7 + seed * 2) * wobble * 0.5;
    pts.push({ x: cx + Math.cos(a) * r * w, y: cy + Math.sin(a) * r * w * 0.72 });
  }
  return pts;
}
function pointInRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, yi = ring[i].y, xj = ring[j].x, yj = ring[j].y;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))];

async function main() {
  const root = (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Temp')) || os.tmpdir();
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-height-'));
  const seen = new Map();
  const queue = [...DEPS];
  while (queue.length) {
    const f = queue.pop().replace(/\\/g, '/');
    if (seen.has(f)) continue;
    const src = fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
    seen.set(f, src);
    for (const m of src.matchAll(/from '(\.\.?\/[^']+)'/g)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
      queue.push(rel.endsWith('.js') ? rel : rel + '.js');
    }
  }
  for (const [f, src] of seen) {
    const fixed = src.replace(/from '(\.\.?\/[^']+)'/g, (all, spec) => (spec.endsWith('.js') ? all : `from '${spec}.js'`));
    const dest = path.join(tmp, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fixed);
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const TS = await import(pathToFileURL(path.join(tmp, 'terrainSynthesis.js')).href);
  const PIPE = await import(pathToFileURL(path.join(tmp, 'terrainPipeline.js')).href);
  const P = await import(pathToFileURL(path.join(tmp, 'terrainParams.js')).href);
  const HM = await import(pathToFileURL(path.join(tmp, 'heightMath.js')).href);

  const ring = mkRing(0, 0, 900, 90, 0.16, 1.2);
  const land = [{ id: 'p1', kind: 'land', points: ring }];
  const isLand = (x, y) => pointInRing(ring, x, y);
  const defaultParams = P.DEFAULT_TERRAIN_PARAMS;
  const opts = { ...P.toSynthesisOptions(defaultParams, { isLand }), cellsAcross: 192 };

  // ── 1. 曲线本身 ─────────────────────────────────────────────
  check('c1 曲线：单调、端点 0→0 / 1→1、低地压、峰顶留', () => {
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = i / 100;
      const y = TS.applyHeightCurve(v, TS.TERRAIN_STRUCTURE);
      assert(y >= prev - 1e-9, `v=${v} 处不单调（${prev} → ${y}）`);
      assert(y >= -1e-9 && y <= 1 + 1e-9, `v=${v} 越界 ${y}`);
      prev = y;
    }
    assert(Math.abs(TS.applyHeightCurve(0)) < 1e-9, 'v=0 必须还是 0');
    assert(Math.abs(TS.applyHeightCurve(1) - 1) < 1e-9, 'v=1 必须还是 1');
    const low = TS.applyHeightCurve(0.35);
    assert(low < 0.18, `v=0.35 只压到 ${low.toFixed(3)}（应 < 0.18，否则低地没下来）`);
    const peak = TS.applyHeightCurve(0.8);
    assert(peak > 0.72, `v=0.8 被压到 ${peak.toFixed(3)}（应 > 0.72，否则山峰被抹平）`);
    // 负向：关掉曲线必须恒等
    const id = { ...TS.TERRAIN_STRUCTURE, heightCurve: 1 };
    assert(Math.abs(TS.applyHeightCurve(0.35, id) - 0.35) < 1e-9, 'heightCurve=1 时应恒等');
    return `v=0.35→${low.toFixed(3)} / v=0.8→${peak.toFixed(3)}`;
  });

  // ── 2. 只动陆格 ─────────────────────────────────────────────
  check('c2 shapeLandHeights：海格与陆地格数一格不变，返回值 > 0', () => {
    const h = [12, 20, 22, 30, 48, 68, 80];
    const landMask = new Uint8Array([0, 1, 1, 1, 1, 1, 1]);
    const seaBefore = h.filter((v, i) => !landMask[i]).slice();
    const landCountBefore = landMask.reduce((n, v) => n + v, 0);
    const changed = TS.shapeLandHeights(h, landMask, 20, TS.TERRAIN_STRUCTURE);
    assert(changed >= 4, `应至少改 4 个陆格（20/80 端点不算），实际 ${changed}`);
    assert(h[0] === 12, `海格被改了：${h[0]}`);
    assert(h.filter((v, i) => !landMask[i]).every((v, k) => v === seaBefore[k]), '海格值变了');
    assert(landMask.reduce((n, v) => n + v, 0) === landCountBefore, '陆地格数变了');
    assert(h[1] <= 20.1, `最低陆格被抬了：${h[1]}`);
    assert(h[4] < 48 && h[5] < 68, `中/高段没被压：${h[4]} / ${h[5]}`);
    assert(h[6] === 80, `峰顶被压了：${h[6]}`);
    return `6/6 陆格 / 海格 ${h[0]} / p35→${h[4]}`;
  });

  // ── 3. 产品默认配方：p50/p90 + 确定性 ──────────────────────
  const hm = PIPE.synthesizeTerrain(land, opts);
  const offOpts = { ...opts, structureOverrides: { ...opts.structureOverrides, heightCurve: 1 } };
  const offHm = PIPE.synthesizeTerrain(land, offOpts);
  check('d1 默认地形：陆格 p50 ≤ 30、p90 ≤ 50（旧口径是 48/64）', () => {
    assert(hm && hm.h && hm.h.length, '合成地形为空');
    const hs = Array.from(hm.h).filter((v) => v >= 20).sort((a, b) => a - b);
    assert(hs.length > 1000, `陆格太少（${hs.length}）`);
    const p50 = pct(hs, 0.5), p90 = pct(hs, 0.9);
    assert(p50 <= 30, `p50=${p50} > 30（低地没下来）`);
    assert(p90 <= 50, `p90=${p90} > 50（高段没下来）`);
    assert(hm.structure && hm.structure.heightCurve === 2, `structure.heightCurve=${hm.structure && hm.structure.heightCurve}`);
    return `h[p10,p50,p90]=${pct(hs, 0.1)}/${p50}/${p90}`;
  });

  check('d2 确定性：同 seed + 同参数两次逐字节一致', () => {
    const again = PIPE.synthesizeTerrain(land, opts);
    const a = JSON.stringify(hm.h), b = JSON.stringify(again.h);
    assert(a === b, '两次合成的高度场不同');
    return `${hm.h.length} 格一致`;
  });

  check('d3 海岸/陆地格数不变：曲线只改高度、不改“谁是陆”', () => {
    let aLand = 0, bLand = 0, flipped = 0;
    for (let i = 0; i < hm.h.length; i++) {
      const a = offHm.h[i] >= 20 ? 1 : 0;
      const b = hm.h[i] >= 20 ? 1 : 0;
      aLand += a; bLand += b;
      if (a !== b) flipped += 1;
    }
    assert(aLand === bLand && flipped === 0, `陆地格数变了：${aLand} → ${bLand}（翻面 ${flipped}）`);
    return `${bLand} 格陆地不变`;
  });

  // ── 4. 端到端群系可达性 ────────────────────────────────────
  check('e1 同一份生成图：hot_desert / savanna / wetland / beach / alpine 各 ≥1 格', () => {
    const climate = HM.buildClimateInputs(hm.h, hm.grid, { latitudeSpanDeg: 120 });
    const out = HM.deriveLayers(hm.h, hm.grid.points, (_p, i) => climate.lat[i], (_p, i) => climate.ocean[i]);
    const counts = new Map();
    for (let i = 0; i < out.biome.length; i++) {
      const key = HM.BIOME_KEYS[out.biome[i]];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    for (const key of ['hot_desert', 'savanna', 'wetland', 'beach', 'alpine']) {
      assert((counts.get(key) || 0) >= 1, `缺少 ${key}（${[...counts.keys()].join(',')}）`);
    }
    return `hot=${counts.get('hot_desert')} sav=${counts.get('savanna')} wet=${counts.get('wetland')} beach=${counts.get('beach')} alpine=${counts.get('alpine')}`;
  });

  // ── 5. 反例探针：关掉曲线，p50 必须回到旧量级 ──────────────
  check('f1 反例：heightCurve=1（关曲线）→ p50 > 40，证明分布变化来自这条曲线', () => {
    const hs = Array.from(offHm.h).filter((v) => v >= 20).sort((a, b) => a - b);
    const p50 = pct(hs, 0.5);
    assert(p50 > 40, `关掉曲线后 p50=${p50}，应 >40（否则这条判据没有判别力）`);
    assert(offHm.structure && offHm.structure.heightCurve === 1, 'structure.heightCurve 没跟着覆盖值');
    return `关曲线 p50=${p50}`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('用例自身崩溃：', err && err.stack ? err.stack : err);
  process.exit(1);
});
