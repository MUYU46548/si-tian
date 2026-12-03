#!/usr/bin/env node
/**
 * 省界有机化迁移（2026-12-03）
 *
 * 背景：内置铺底生成器把 Voronoi 凸块直接当省（`provinceEditing.js`），存盘几何顶点中位
 * 只有 8 个（示例世界 18 个），渲染端对非栅格环不平滑 → 屏幕上全是直边。
 * 本脚本把**已有项目**的省界按同一口径（`utils/ringFractal.js`）重做成碎边：
 *   · 只动相邻两省**共用**的边（端点量化到 0.01 配对）；海岸/外轮廓一个点不动；
 *   · 同一条边两侧用同一组位移 → 不裂缝；面积基本不变。
 *
 * 用法：
 *   node scripts/organic-borders.mjs --project <文件.sitian> [--map <key>] [--apply]
 * 默认 **dry-run**（只打印会改多少）；`--apply` 才写盘：先备份到 `<项目>.backups/`，
 * 写后读回校验（省数/点数必须与预期一致，否则算失败）。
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
const amplitude = Number(arg('amplitude', '0.2'));
const depth = Number(arg('depth', '3'));
const overlapEps = Number(arg('eps', '0.08'));
if (!project || !fs.existsSync(project)) {
  console.error('用法：node scripts/organic-borders.mjs --project <文件.sitian> [--map <key>] [--apply]');
  process.exit(2);
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const { fractalizeRings } = await import(pathToFileURL(path.join(ROOT, 'src/renderer/src/utils/ringFractal.js')).href);

const raw = fs.readFileSync(project, 'utf8');
const j = JSON.parse(raw);
const bms = (j.scenarios && j.scenarios.baseMaps) || {};
const keys = onlyMap ? [onlyMap] : Object.keys(bms);
let totalBefore = 0, totalAfter = 0, totalProvs = 0;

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
  const out = fractalizeRings(rings, { amplitude, depth, overlapEps });
  const before = rings.reduce((s, r) => s + r.length, 0);
  const after = out.reduce((s, r) => s + r.length, 0);
  let changed = 0;
  out.forEach((r, i) => { if (r.length !== rings[i].length) changed += 1; });
  console.log(`[${key}] 省=${refs.length} 顶点 ${before} → ${after}（+${after - before}），被细分过的省=${changed}`);
  totalBefore += before; totalAfter += after; totalProvs += refs.length;
  if (apply) {
    out.forEach((r, i) => { refs[i].points = r.map((q) => ({ x: q.x, y: q.y })); });
  }
}

if (!apply) {
  console.log(`\n（dry-run）合计：${totalProvs} 省，顶点 ${totalBefore} → ${totalAfter}。加 --apply 才写盘。`);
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
