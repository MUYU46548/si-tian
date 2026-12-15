#!/usr/bin/env node
/**
 * Node 单元测试：浮雕陆地掩膜的环来源（src/renderer/src/utils/reliefLandMask.js）
 *
 * 为什么要有这一层判据：
 *   掩膜只认 `baseMap.landFeatures`（D-300 S1：导入图与 cells 图都开；没有海岸环的图不启用）。
 *   一旦判错：
 *   · 把没有 landFeatures 的图也套上（例如拿省份多边形兜底）→ 没省的海岸陆地会被刷成海色；
 *   · 把有 landFeatures 的图漏掉 → 用户重新打开导入图时沙滩带又回来（本次修复失效）。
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
const lf = (pts) => ({ points: pts });

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-relief-mask-'));
  const dst = path.join(tmp, 'reliefLandMask.mjs');
  // 2026-12-15：模块现在 import 了 `../scenario/coastFromProvinces`（省份并集边界环，给 ≥8 省的图用）。
  // 摊平到临时目录后那条相对路径会跑飞 —— 把 import 去掉、注入一个同签名的空实现。
  // 本用例的 fixture 都是 1~2 个省，走不到并集那条分支，断言一条都没改。
  const raw = fs.readFileSync(SRC, 'utf8')
    .replace(/^import\s+\{[^}]*\}\s+from\s+'\.\.\/scenario\/coastFromProvinces';\s*$/m, '');
  fs.writeFileSync(dst, 'function buildLandUnionCoastLines() { return []; }\n' + raw);
  const mod = await import(pathToFileURL(dst).href);
  const { reliefLandRings, reliefMaskEnabled } = mod;

  // ── 有 landFeatures 就启用（导入图 / cells 图一视同仁）───────────────────────
  check('非 cells 地图（示例项目 id）+ landFeatures → 启用（原样返回环）', () => {
    const pts = [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }];
    const bm = {
      terrain: [{ id: 'prov_batch_mw7p2rkj_0', kind: 'land', points: [[0, 0], [1, 0], [1, 1]] }],
      landFeatures: [lf(pts), lf([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 1 }])],
    };
    const rings = reliefLandRings(bm);
    eq(rings.length, 2, '环数');
    assert(rings[0] === pts, '第一个环应原样返回（同一引用）');
  });
  check('cells 地图 + landFeatures → 用 landFeatures（不是省份环）', () => {
    const pts = [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }];
    const bm = {
      terrain: [cellsProv('cellprov_0'), cellsProv('cellprov_1')],
      landFeatures: [lf(pts)],
    };
    const rings = reliefLandRings(bm);
    eq(rings.length, 1, '只取 landFeatures 的 1 个环');
    assert(rings[0] === pts, '同一引用');
  });
  check('landFeatures 里的坏环（点数 < 3）被跳过', () => {
    const bm = {
      terrain: [cellsProv('cellprov_0')],
      landFeatures: [lf([{ x: 0, y: 0 }, { x: 1, y: 1 }]), lf([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }])],
    };
    eq(reliefLandRings(bm).length, 1, '只留 3 点的那个');
  });

  // ── 没有 landFeatures → 不启用（不许拿省份多边形兜底）──────────────────────
  check('没有 landFeatures（造陆图 / 老存档）→ null（即使有省份）', () => {
    const bm = { terrain: [cellsProv('cellprov_0'), cellsProv('cellprov_1')] };
    eq(reliefLandRings(bm), null, '无海岸环');
  });
  check('非 cells 地图、没有 landFeatures → null', () => {
    const bm = { terrain: [{ id: 'prov_batch_x_0', kind: 'land', points: [[0, 0], [1, 0], [1, 1]] }] };
    eq(reliefLandRings(bm), null, '无海岸环');
  });
  check('空底图 / 缺 terrain / landFeatures 全坏 → null', () => {
    eq(reliefLandRings(null), null, 'null 底图');
    eq(reliefLandRings({}), null, '空对象');
    eq(reliefLandRings({ terrain: [cellsProv('cellprov_0')], landFeatures: [] }), null, '空 landFeatures');
    eq(reliefLandRings({ landFeatures: [lf([{ x: 0, y: 0 }, { x: 1, y: 1 }])] }), null, '全坏');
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
