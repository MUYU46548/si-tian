#!/usr/bin/env node
/**
 * 省界有机化迁移（2026-12-03，第 4 版：按"链"重建 + 焊接交汇点）
 *
 * 背景：内置铺底生成器把 Voronoi 凸块直接当省（`provinceEditing.js`），Voronoi 的边是直线。
 * 本脚本把**已有项目**的省界按同一口径（`utils/ringFractal.js`）重做成碎线：
 *   · 只动相邻两省**共用**的那条边界；海岸/外轮廓一个点不动（动了会和海岸线/陆地掩膜对不上）；
 *   · 先把交汇点焊接（两侧差 0.10~0.23 世界单位，旧版容差 0.08 认不出 → 长直边全程不动）；
 *   · 同一条边界两侧用**同一份折线** → 不裂缝；面积基本不变。
 *
 * 用法：
 *   node scripts/organic-borders.mjs --project <文件.sitian> [--map <key>] [--apply]
 *                                  [--depth 3] [--amplitude 0.28] [--decay 0.62]
 * 默认 **dry-run**（只打印会改多少 + 近直段占比前/后）；`--apply` 才写盘：
 * 先备份到 `<项目>.backups/`，写后读回校验（省数/点数必须与预期一致，否则算失败）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
const flag = (name) => argv.includes('--' + name);

const project = arg('project', '');
const onlyMap = arg('map', '');
const apply = flag('apply');
if (!project || !fs.existsSync(project)) {
  console.error('用法：node scripts/organic-borders.mjs --project <文件.sitian> [--map <key>] [--apply]');
  process.exit(2);
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const lib = await import(pathToFileURL(path.join(ROOT, 'src/renderer/src/utils/ringFractal.js')).href);
const { fractalizeRings, RING_FRACTAL_DEFAULTS } = lib;
const opts = {};
for (const k of ['depth', 'amplitude', 'decay', 'maxAmp', 'snapTol', 'coarsenTol']) {
  const v = arg(k, '');
  if (v !== '') opts[k] = Number(v);
}

/**
 * 近直段占比：连续若干点偏离弦 < 0.9 世界单位、且这段长度 ≥ 8 的那部分周长占比。
 * 只统计**两省共用**的段（海岸本来就该是平滑的，不是这次要改的东西）。
 */
function straightShare(rings) {
  const q = (v) => (Math.round(v / 0.01) * 0.01).toFixed(2);
  const pk = (p) => q(p.x) + ',' + q(p.y);
  const use = new Map();
  let perimeter = 0;
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      perimeter += Math.hypot(b.x - a.x, b.y - a.y);
      const ka = pk(a), kb = pk(b);
      if (ka === kb) continue;
      const k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
      use.set(k, (use.get(k) || 0) + 1);
    }
  }
  const shared = (a, b) => {
    const ka = pk(a), kb = pk(b);
    return (use.get(ka < kb ? ka + '|' + kb : kb + '|' + ka) || 0) >= 2;
  };
  const d2s = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
  };
  let straightShared = 0;
  for (const r of rings) {
    const n = r.length;
    for (let i = 0; i < n; i++) {
      let best = -1;
      for (let k = i + 2; k < n; k++) {
        let ok = true;
        for (let m = i + 1; m < k; m++) if (d2s(r[m], r[i], r[k]) > 0.9) { ok = false; break; }
        if (!ok) break;
        best = k;
      }
      if (best < 0) continue;
      let len = 0, allShared = true;
      for (let m = i; m < best; m++) {
        len += Math.hypot(r[(m + 1) % n].x - r[m].x, r[(m + 1) % n].y - r[m].y);
        if (!shared(r[m], r[(m + 1) % n])) { allShared = false; break; }
      }
      if (allShared && len >= 8) straightShared += len;
      i = best > i ? best - 1 : i;
    }
  }
  return perimeter > 0 ? (100 * straightShared) / perimeter : 0;
}

const raw = fs.readFileSync(project, 'utf8');
const j = JSON.parse(raw);
const bms = (j.scenarios && j.scenarios.baseMaps) || {};
const keys = onlyMap ? [onlyMap] : Object.keys(bms);
let totalBefore = 0, totalAfter = 0, totalProvs = 0, totalChains = 0, totalRebuilt = 0, totalDropped = 0;
const shareBefore = [], shareAfter = [];

for (const key of keys) {
  const bm = bms[key];
  const provs = (bm && bm.terrain) || [];
  if (!provs.length) continue;
  const rings = [];
  const refs = [];
  for (const p of provs) {
    const ring = Array.isArray(p.points) ? p.points : null;
    if (!ring || ring.length < 3) continue;
    refs.push(p);
    rings.push(ring.map((q) => ({ x: Number(q.x), y: Number(q.y) })));
  }
  if (!rings.length) continue;
  const stats = {};
  const out = fractalizeRings(rings, { ...opts, stats });
  const before = rings.reduce((s, r) => s + r.length, 0);
  const after = out.reduce((s, r) => s + r.length, 0);
  let changed = 0;
  out.forEach((r, i) => { if (r.length !== rings[i].length) changed += 1; });
  const sb = straightShare(rings), sa = straightShare(out);
  shareBefore.push(sb); shareAfter.push(sa);
  console.log(`[${key}] 省=${refs.length} 顶点 ${before} → ${after}（×${(after / before).toFixed(1)}），`
    + `动过的省=${changed}`);
  console.log(`      共享边界近直段占比 ${sb.toFixed(1)}% → ${sa.toFixed(1)}%；`
    + `链 ${stats.chains} 条（重建 ${stats.rebuilt} / 太短 ${stats.tooShort} / 放弃 ${stats.folded}）；`
    + `焊接交汇点 ${stats.weldedMoved} 个（最大挪 ${stats.weldedMaxShift}）`);
  totalBefore += before; totalAfter += after; totalProvs += refs.length;
  totalChains += stats.chains; totalRebuilt += stats.rebuilt; totalDropped += stats.folded;
  if (apply) {
    out.forEach((r, i) => { refs[i].points = r.map((q) => ({ x: q.x, y: q.y })); });
  }
}

if (!apply) {
  console.log(`\n（dry-run）合计：${totalProvs} 省，顶点 ${totalBefore} → ${totalAfter}；`
    + `链 ${totalChains} / 重建 ${totalRebuilt} / 放弃 ${totalDropped}。加 --apply 才写盘。`);
  process.exit(0);
}

const dir = path.dirname(project);
const base = path.basename(project);
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const backupDir = path.join(dir, base + '.backups');
fs.mkdirSync(backupDir, { recursive: true });
const backup = path.join(backupDir, `${base.replace(/\.sitian$/, '')}-${stamp}.sitian`);
fs.copyFileSync(project, backup);
fs.writeFileSync(project, JSON.stringify(j), 'utf8');

// 读回校验：省数与点数必须与预期一致
const back = JSON.parse(fs.readFileSync(project, 'utf8'));
let backCount = 0;
for (const key of keys) {
  const ps = (back.scenarios.baseMaps[key] || {}).terrain || [];
  for (const p of ps) backCount += (p.points || []).length;
}
if (backCount !== totalAfter) {
  console.error(`❌ 读回校验失败：预期 ${totalAfter} 点，读到 ${backCount}`);
  process.exit(1);
}
console.log(`\n✅ 已写盘：${project}`);
console.log(`   备份：${backup}`);
console.log(`   读回校验：${totalProvs} 省 / ${backCount} 点（与预期一致）`);
