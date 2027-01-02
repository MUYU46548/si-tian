#!/usr/bin/env node
/**
 * Node 单元测试：古城桥不压桥（2026-12-31，用户口径：桥的交叉不是立交桥，是生成副作用）
 *   判据：四档时代 × 多种子，任意两座桥（pair 跨江桥 / cross 过水桥）线段不得相交 → crossings = 0
 *   同时确保桥没被删光（每城仍至少有 30 座、跨江/过水两种都还在）
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const FILES = ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityEdit.js', 'cityProject.js', 'canvasIcon.js', 'cityDocRender.js', 'cityBezier.js', 'normalizeId.js', 'planetClasses.js', 'planetPalettes.js', 'projectSchema.js'];

function segInt(p1, p2, p3, p4) {
  const rx = p2[0] - p1[0], ry = p2[1] - p1[1], sx = p4[0] - p3[0], sy = p4[1] - p3[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((p3[0] - p1[0]) * sy - (p3[1] - p1[1]) * sx) / den;
  const u = ((p3[0] - p1[0]) * ry - (p3[1] - p1[1]) * rx) / den;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}
const bp = (b) => (b.kind === 'pair' ? [b.a, b.b] : b.pts);
function crossings(B) {
  let n = 0;
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    const A = bp(B[i]), C = bp(B[j]);
    if (!Array.isArray(A) || !Array.isArray(C)) continue;
    let hit = false;
    for (let a = 0; a + 1 < A.length && !hit; a++) for (let c = 0; c + 1 < C.length && !hit; c++) if (segInt(A[a], A[a + 1], C[c], C[c + 1])) hit = true;
    if (hit) n++;
  }
  return n;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-bridges-'));
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());
  const results = [];
  try {
    let total = 0, kept = 0, pairs = 0;
    for (const era of ['stone', 'earth', 'ruin', 'open']) {
      for (const seed of ['梓坂城', 'a', 'b']) {
        const d = D.generateCityDoc({ seed, extent: 300, roadSep: 60, era, pop: 1, name: seed });
        const B = d.layers.bridges || [];
        const x = crossings(B);
        if (x !== 0) throw new Error(`${era}/${seed} 仍有桥-桥相交 ${x} 处`);
        const pair = B.filter((b) => b.kind === 'pair').length;
        const cross = B.filter((b) => b.kind === 'cross').length;
        if (B.length < 30) throw new Error(`${era}/${seed} 桥被删太多：${B.length}`);
        if (era === 'stone' && seed === '梓坂城' && (pair < 1 || cross < 30)) throw new Error('跨江/过水桥应都保留');
        total += B.length; pairs += pair; kept += cross;
      }
    }
    results.push({ ok: true, name: '四档时代 × 3 种子：桥-桥相交 = 0（且桥未被删光）', detail: `桥 ${total} 座（跨江配对 ${pairs} / 过水 ${kept}）· 相交 0` });
  } catch (e) {
    results.push({ ok: false, name: '四档时代 × 3 种子：桥-桥相交 = 0', detail: e.message });
  }
  for (const r of results) console.log((r.ok ? '  ok   ' : '  FAIL ') + r.name + '  — ' + r.detail);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n=== 古城桥不压桥：${passed}/${results.length} 通过 ===`);
  process.exit(passed === results.length ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
