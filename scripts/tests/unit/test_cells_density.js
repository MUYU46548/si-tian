#!/usr/bin/env node
/**
 * Node 单元测试：cells 默认规模（src/renderer/src/utils/cellsDensity.js，2026-11-29）
 *
 * 用户口径：“不做 EU5 那种超碎地块，EU4 的划分密度够看了”。
 * 判据：示例图（771×455）≈290 省；大地图吃到 3000 上限；极地图抬到 120 下限；
 *       势力数约为省数 1/16 且不超过 300。
 *
 * 用法：node scripts/tests/unit/test_cells_density.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'cellsDensity.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-density-'));
  const dst = path.join(tmp, 'cellsDensity.mjs');
  fs.writeFileSync(dst, fs.readFileSync(SRC, 'utf8'));
  const { cellsDefaultsForSize, CELLS_AREA_PER_PROVINCE } = await import(pathToFileURL(dst).href);

  check('示例图 771×455 → 约 290 省（EU4 区域密度，不是 5000）', () => {
    const r = cellsDefaultsForSize(771.07, 454.77);
    assert(r.provinces >= 240 && r.provinces <= 340, `省数偏离：${r.provinces}`);
    assert(r.polities >= 10 && r.polities <= 25, `势力数偏离：${r.polities}`);
    return `${r.provinces} 省 / ${r.polities} 势力`;
  });

  check('大地图（3000×1800）吃到 3000 上限，势力 ≤300', () => {
    const r = cellsDefaultsForSize(3000, 1800);
    assert(r.provinces === 3000, `应封顶 3000：${r.provinces}`);
    assert(r.polities <= 300, `势力超 300：${r.polities}`);
    return `${r.provinces} 省 / ${r.polities} 势力`;
  });

  check('极地图抬到 120 下限（不生成三五个省的碎图）', () => {
    const r = cellsDefaultsForSize(100, 80);
    assert(r.provinces === 120, `应抬到 120：${r.provinces}`);
    assert(r.polities >= 8, `势力应 ≥8：${r.polities}`);
  });

  check('缺省/非法尺寸回落 1600×1000 的默认规模', () => {
    const a = cellsDefaultsForSize(0, 0);
    const b = cellsDefaultsForSize(1600, 1000);
    assert(a.provinces === b.provinces, `缺省尺寸应与 1600×1000 一致：${a.provinces} vs ${b.provinces}`);
    assert(CELLS_AREA_PER_PROVINCE > 0, '每省面积必须为正');
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
