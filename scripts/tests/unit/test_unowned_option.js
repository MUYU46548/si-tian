#!/usr/bin/env node
/**
 * Node 单元测试：生成器把「无主」当**参数**而不是写死（2026-12-11，用户 S03）。
 *
 * 用户 S03 补答原话：「无主本来就是生成时的可选参数，不应该写死，用户自己设置。
 * 你该不会写死了吧？」—— 查证结果：**是写死的**。
 *   · 命令行 `scripts/tests/tools/proto_landform.mjs` 有 `--unowned`；
 *   · 产品内 `generateCellsProvinces` → `growPolities` 却把每个省都占掉
 *     （孤立省 `polityOf[p] = extra++` 自成一个势力），没有任何入口能留出无主区。
 * 后果不只是“少一层”：P0 验收项「世界档读得出无主」在 app 里**永远验不了**。
 *
 * 钉死的五件事：
 *   c1 不传 / 传 0 → 一个无主省都没有（向后兼容，老项目重新生成不变）
 *   c2 传 0.1 → 无主省 ≈ 10%（±3 个百分点）
 *   c3 被挖掉的省**不再算进任何势力**（sizes 里没有它们的份额）
 *   c4 无主是**连片**的，不是撒胡椒面（大多数无主省有相邻无主省）
 *   c5 越界值被夹住（1.5 → 0.9、负数 → 0），不抛
 *
 * 用法：node scripts/tests/unit/test_unowned_option.js
 */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const MOD = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen', 'polities.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 确定性 rng（mulberry32，与产品同一族；只求可复现） */
function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return { next() { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}

/** W×H 网格省 + 四邻接（共边，与真实 provinceAdjacency 同型） */
function gridAdj(w, h) {
  const adj = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nb = [];
      if (x > 0) nb.push(y * w + (x - 1));
      if (x < w - 1) nb.push(y * w + (x + 1));
      if (y > 0) nb.push((y - 1) * w + x);
      if (y < h - 1) nb.push((y + 1) * w + x);
      adj.push(nb);
    }
  }
  return adj;
}

(async () => {
  const M = await import(pathToFileURL(MOD).href);
  const grow = M.growPolities;
  assert(typeof grow === 'function', 'polities.js 必须导出 growPolities');

  const W = 24, H = 24, P = W * H;
  const adj = gridAdj(W, H);
  const run = (unowned, seed) => grow(adj, {
    count: 40, rng: makeRng(seed || 7), strengthBias: 1, unowned,
  });
  const unownedCount = (r) => {
    let n = 0;
    for (let p = 0; p < r.polityOf.length; p++) if (r.polityOf[p] < 0) n++;
    return n;
  };

  check('c1 不传 unowned → 0 个无主省（向后兼容）', () => {
    const a = unownedCount(run(undefined));
    const b = unownedCount(run(0));
    assert(a === 0, `不传时出现了 ${a} 个无主省`);
    assert(b === 0, `传 0 时出现了 ${b} 个无主省`);
    return `${P} 省全部有主`;
  });

  check('c2 unowned=0.1 → 无主省 ≈ 10%（±3pp）', () => {
    const r = run(0.1);
    const got = unownedCount(r) / P;
    assert(Math.abs(got - 0.1) <= 0.03, `实际 ${(got * 100).toFixed(1)}%，期望 10%±3`);
    return `${(got * 100).toFixed(1)}%`;
  });

  check('c3 被挖掉的省不再算进任何势力', () => {
    const r = run(0.1);
    let owned = 0;
    for (let p = 0; p < P; p++) if (r.polityOf[p] >= 0) owned++;
    let sizeSum = 0;
    for (let k = 0; k < r.sizes.length; k++) sizeSum += r.sizes[k];
    assert(sizeSum === owned, `sizes 合计 ${sizeSum} ≠ 有主省 ${owned}`);
    assert(owned < P, '一个省都没挖掉');
    return `有主 ${owned} / sizes 合计 ${sizeSum}`;
  });

  check('c4 无主区是连片的，不是撒胡椒面', () => {
    const r = run(0.1);
    let total = 0, withUnownedNb = 0;
    for (let p = 0; p < P; p++) {
      if (r.polityOf[p] >= 0) continue;
      total++;
      if (adj[p].some((nb) => r.polityOf[nb] < 0)) withUnownedNb++;
    }
    const share = total ? withUnownedNb / total : 0;
    assert(share >= 0.8, `只有 ${(share * 100).toFixed(0)}% 的无主省挨着另一个无主省（要 ≥80%）`);
    return `${(share * 100).toFixed(0)}% 连片`;
  });

  check('c5 越界值被夹住，不抛', () => {
    const hi = unownedCount(run(1.5)) / P;
    const lo = unownedCount(run(-3)) / P;
    assert(hi > 0 && hi <= 0.95, `1.5 应夹到 0.9，实际 ${(hi * 100).toFixed(0)}%`);
    assert(lo === 0, `负数应夹到 0，实际 ${(lo * 100).toFixed(0)}%`);
    return `1.5→${(hi * 100).toFixed(0)}% / -3→0%`;
  });

  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + '  —— ' + r.detail);
  console.log('');
  console.log(`=== 无主生成参数 ${results.length - fails.length}/${results.length} 通过 ===`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error('[fatal] ' + ((e && e.stack) || e));
  process.exit(1);
});
