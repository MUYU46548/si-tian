#!/usr/bin/env node
/**
 * 只读量“同点汇入”：同一主干上两条尾巴落点相距 < 1.6 世界单位的对数。
 * 用法：node scripts/tests/tools/audit_river_junctions.js <项目.sitian> <baseMapKey>
 * 输出：改前 / 调一次 weldRiverJunctions 后的 close / same 对数，以及残留对明细。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const projectPath = process.argv[2];
const key = process.argv[3] || 'sample_land';
if (!projectPath) {
  console.error('用法：node scripts/tests/tools/audit_river_junctions.js <项目.sitian> <baseMapKey>');
  process.exit(2);
}

const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
const baseMap = ((project.scenarios && project.scenarios.baseMaps) || {})[key];
if (!baseMap) {
  console.error(`找不到底图 ${key}（项目：${projectPath}）`);
  process.exit(2);
}
const stored = baseMap.rivers || [];

function mk() {
  return stored.map((r) => ({
    id: r.id,
    discharge: Number(r.discharge || r.width || 0),
    points: (r.points || []).map((p) => ({ x: p.x, y: p.y })),
    parent: r.parent,
    endsAtJunction: r.endsAtJunction,
    endInSea: r.endInSea,
    endInLake: r.endInLake,
    cells: r.cells,
  }));
}

function distToPoly(p, pts) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    let u = L2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2 : 0;
    u = Math.max(0, Math.min(1, u));
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * u), p.y - (a.y + dy * u)));
  }
  return best;
}

function stats(list) {
  const tails = list
    .filter((r) => Array.isArray(r.points) && r.points.length >= 2)
    .map((r) => ({ id: r.id, tail: r.points[r.points.length - 1], points: r.points }));
  const host = new Map();
  for (const r of tails) {
    let best = null;
    for (const o of tails) {
      if (o.id === r.id) continue;
      const d = distToPoly(r.tail, o.points);
      if (d <= 0.5 && (!best || d < best.d)) best = { id: o.id, d };
    }
    if (best) host.set(r.id, best.id);
  }
  const pairs = [];
  for (let i = 0; i < tails.length; i++) {
    for (let j = i + 1; j < tails.length; j++) {
      const a = tails[i];
      const b = tails[j];
      const dd = Math.hypot(a.tail.x - b.tail.x, a.tail.y - b.tail.y);
      if (dd >= 1.6) continue;
      const ha = host.get(a.id);
      const hb = host.get(b.id);
      pairs.push({
        a: a.id, b: b.id, dist: +dd.toFixed(2),
        hostA: ha || '', hostB: hb || '',
        same: !!(ha && hb && ha === hb),
      });
    }
  }
  return { close: pairs.length, same: pairs.filter((p) => p.same).length, pairs };
}

async function main() {
  const R = await import(pathToFileURL(path.join(ROOT, 'src/renderer/src/utils/fmg/rivers.js')).href);
  const before = mk();
  const after = mk();
  const s0 = stats(before);
  const weld = R.weldRiverJunctions(after, { spacing: 8 });
  const s1 = stats(after);
  console.log(`项目 ${projectPath} / 底图 ${key} / 河 ${stored.length} 条`);
  console.log(`weld：${JSON.stringify(weld)}`);
  console.log(`改前：close=${s0.close} same=${s0.same}`);
  console.log(`改后：close=${s1.close} same=${s1.same}`);
  for (const p of s1.pairs.filter((x) => x.same)) {
    console.log(`  残留 ${p.a} + ${p.b}  dist=${p.dist}  host=${p.hostA || p.hostB}`);
  }
  process.exitCode = s1.same === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
