#!/usr/bin/env node
/**
 * Node 单元测试：`growPolities` 的**加权生长**（2026-12-02）。
 *
 * 背景：旧实现是等速多源 BFS，300 个势力一样大；验收场景里“6 个大国”只能靠脚本
 * 事后合并，修掉一个“17 省大国”也只是本次生成。根在 `growPolities`。
 *
 * 判据：
 *   a. 加权（strengthBias=1）：所有省有主、面积和守恒、max/median ≥ 4（目标 ~10–30×）；
 *   b. 同 seed 两次逐位一致；
 *   c. 不传 bias → 旧 BFS（weighted=false，尺寸仍比较均匀）；
 *   d. 显式 strengths：[10, 1, 1, …] → 第一个种子明显更大；
 *   e. 负向：没有 rng 必须抛错。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `polities-weight-${process.pid}-${Date.now()}`);

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (e) { results.push({ name, ok: false, detail: (e && e.message) || String(e) }); }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert'); }

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rngOf = (seed) => ({ next: mulberry32(seed) });

function gridAdj(n) {
  const P = n * n;
  const adj = Array.from({ length: P }, () => new Set());
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (x + 1 < n) { adj[i].add(i + 1); adj[i + 1].add(i); }
      if (y + 1 < n) { adj[i].add(i + n); adj[i + n].add(i); }
    }
  }
  return adj;
}

async function main() {
  fs.mkdirSync(path.join(TMP), { recursive: true });
  fs.copyFileSync(path.join(SRC, 'polities.js'), path.join(TMP, 'polities.js'));
  fs.copyFileSync(path.join(SRC, 'heap.js'), path.join(TMP, 'heap.js'));
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
  const P = await import(pathToFileURL(path.join(TMP, 'polities.js')).href);

  const adj = gridAdj(40); // 1600 省
  const run = (o) => P.growPolities(adj, o);

  check('a 加权：全有主、面积守恒、max/median ≥ 4', () => {
    const r = run({ count: 40, rng: rngOf(7), strengthBias: 1 });
    assert(r.stats.weighted === true, 'weighted 应为 true');
    let sum = 0, bad = 0;
    for (let i = 0; i < adj.length; i++) { if (r.polityOf[i] < 0) bad++; sum += r.sizes[r.polityOf[i]] > 0 ? 1 : 0; }
    assert(bad === 0, `${bad} 个省无主`);
    assert(sum === adj.length, `面积和 ${sum} != ${adj.length}`);
    assert(r.stats.sizeMaxOverMedian >= 4, `max/median=${r.stats.sizeMaxOverMedian.toFixed(2)} < 4`);
    return `max/median=${r.stats.sizeMaxOverMedian.toFixed(2)} · max=${r.stats.sizeMax} · median=${r.stats.sizeP50}`;
  });

  check('b 同 seed 逐位一致', () => {
    const a = run({ count: 40, rng: rngOf(7), strengthBias: 1 });
    const b = run({ count: 40, rng: rngOf(7), strengthBias: 1 });
    assert(a.count === b.count, 'count 不同');
    assert(a.polityOf.length === b.polityOf.length, '长度不同');
    for (let i = 0; i < a.polityOf.length; i++) assert(a.polityOf[i] === b.polityOf[i], `第 ${i} 省归属不同`);
    return `${a.count} 势力 / ${a.polityOf.length} 省`;
  });

  check('c 不传 bias：旧 BFS（weighted=false，尺寸仍匀）', () => {
    const r = run({ count: 40, rng: rngOf(7) });
    assert(r.stats.weighted === false, 'weighted 应为 false');
    assert(r.stats.sizeMaxOverMedian < 4, `旧 BFS 应比较匀，max/median=${r.stats.sizeMaxOverMedian.toFixed(2)}`);
    return `max/median=${r.stats.sizeMaxOverMedian.toFixed(2)}`;
  });

  check('d 显式 strengths：第一个种子明显更大', () => {
    const strengths = new Float64Array(40).fill(1);
    strengths[0] = 10;
    const r = run({ count: 40, rng: rngOf(7), strengths });
    assert(r.stats.weighted === true, 'weighted 应为 true');
    assert(r.sizes[0] > r.stats.sizeP50 * 1.5, `强种子 ${r.sizes[0]} 未明显大于中位 ${r.stats.sizeP50}`);
    return `强种子 ${r.sizes[0]} / 中位 ${r.stats.sizeP50}`;
  });

  check('e 负向：没有 rng 必须抛错', () => {
    let threw = false;
    try { P.growPolities(adj, { count: 10 }); } catch (_) { threw = true; }
    assert(threw, '没有 rng 却没抛错');
    return 'threw';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
