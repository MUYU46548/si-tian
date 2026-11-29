#!/usr/bin/env node
/**
 * Node 单元测试：浮雕陆地掩膜的环来源（src/renderer/src/utils/reliefLandMask.js）
 *
 * 为什么要有这一层判据：
 *   浮雕掩膜只在 **cells 生成的地图**上启用（`cellprov_` id 门槛）。一旦门槛写错：
 *   · 太松 → 导入 .map / 造陆老图（高度格与矢量海岸线可能差整一格）会被裁出"海色陆地"；
 *   · 太紧 → 用户重新打开 cells 地图时沙滩带又回来（本次修复失效）。
 *   两种都不会报错，只会"看起来不太对"，所以用纯函数把口径钉死。
 *
 * 用法：node scripts/tests/unit/test_relief_land_mask.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'reliefLandMask.js');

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
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}

const cellsProv = (id) => ({ id, name: id, kind: 'land', points: [[0, 0], [10, 0], [10, 10]] });

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-relief-mask-'));
  const dst = path.join(tmp, 'reliefLandMask.mjs');
  fs.writeFileSync(dst, fs.readFileSync(SRC, 'utf8'));
  const mod = await import(pathToFileURL(dst).href);
  const { reliefLandRings, reliefMaskEnabled } = mod;

  // ── 门槛：只有 cells 地图给环 ────────────────────────────────────────────────
  check('非 cells 地图（示例项目 id）→ null', () => {
    const bm = {
      terrain: [{ id: 'prov_batch_mw7p2rkj_0', kind: 'land', points: [[0, 0], [1, 0], [1, 1]] }],
      landFeatures: [{ points: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }] }],
    };
    eq(reliefLandRings(bm), null, '非 cells 返回 null');
  });
  check('空底图 / 缺 terrain → null', () => {
    eq(reliefLandRings(null), null, 'null 底图');
    eq(reliefLandRings({}), null, '空对象');
    eq(reliefLandRings({ terrain: [] }), null, '空 terrain');
  });

  // ── cells 地图：优先 landFeatures ────────────────────────────────────────────
  check('cells 地图 + landFeatures → 用 landFeatures 的环（原样返回）', () => {
    const pts = [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }];
    const bm = {
      terrain: [cellsProv('cellprov_0'), cellsProv('cellprov_1')],
      landFeatures: [{ points: pts }, { points: [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 1 }] }],
    };
    const rings = reliefLandRings(bm);
    eq(rings.length, 2, '环数');
    assert(rings[0] === pts, '第一个环应原样返回（同一引用）');
  });
  check('cells 地图 + 无效 landFeatures（点数 < 3）→ 退回省份环', () => {
    const bm = {
      terrain: [cellsProv('cellprov_0'), { id: 'cellprov_1', kind: 'sea', points: [[0, 0], [1, 1], [2, 0]] }],
      landFeatures: [{ points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
    };
    const rings = reliefLandRings(bm);
    eq(rings.length, 1, '只剩陆地省一个环（海域省不算陆地）');
    eq(rings[0], bm.terrain[0].points, '用的是一号省的点');
  });
  check('cells 地图 + 无 landFeatures → 省份环里排除 sea', () => {
    const bm = {
      terrain: [
        cellsProv('cellprov_0'),
        { id: 'cellprov_1', kind: 'sea', points: [[0, 0], [1, 1], [2, 0]] },
        { id: 'cellprov_2', name: 'p2', kind: 'land', points: [[3, 3], [4, 3], [4, 4]] },
      ],
    };
    const rings = reliefLandRings(bm);
    eq(rings.length, 2, '两个陆地环');
  });
  check('cells 地图 + 全都坏 → null（调用方退回旧口径）', () => {
    const bm = {
      terrain: [cellsProv('cellprov_0')],
      landFeatures: [{ points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
    };
    bm.terrain[0].points = [[0, 0], [1, 1]];
    eq(reliefLandRings(bm), null, '没有可用环');
  });

  // ── 排障口默认值 ───────────────────────────────────────────────────────────
  check('掩膜默认开；`__SITIAN_RELIEF_MASK__ = false` 时关', () => {
    eq(reliefMaskEnabled(), true, '默认开');
    globalThis.window = { __SITIAN_RELIEF_MASK__: false };
    try {
      eq(reliefMaskEnabled(), false, '显式 false 关');
      globalThis.window.__SITIAN_RELIEF_MASK__ = true;
      eq(reliefMaskEnabled(), true, '显式 true 开');
    } finally {
      delete globalThis.window;
    }
    eq(reliefMaskEnabled(), true, '没有 window 时按产品口径（开）');
  });

  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed}/${results.length} 通过`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
