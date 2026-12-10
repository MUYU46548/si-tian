#!/usr/bin/env node
/**
 * Node 单元测试：**验收场景的内容指纹**（2026-12-09）
 *
 * 为什么单独立这一条：P0 卡（`506b96a4`）的验收写着“同一 seed 连跑两次，scene.sitian 指纹一致”。
 * 实测同 seed 两次生成**内容一字不差**，裸文件哈希却不同 —— 文件里有 6 处时间戳
 * （`meta.updated` / `baseMap.createdAt` / `baseMap.updatedAt` / `baseMap.provenance[].at` /
 * `scenario.createdAt` / `scenario.updatedAt`）。于是那条判据永远红，闸门等于没有。
 *
 * 守五件事：
 *   e1. 只在时间戳上不同的两份场景 → **内容指纹相同**；
 *   e2. 坐标/归属动一个数字 → **内容指纹必须变**（否则闸门对真改动视而不见）；
 *   e3. 键序不同 → 指纹相同（JSON 键序是序列化细节）；
 *   e4. 反例：同样的两份场景，**裸 JSON 哈希必然不同** —— 证明旧口径没判别力；
 *   e5. 接线：生成器把两个指纹都写进 baseline，且已落的 baseline 里真的有值。
 *
 * 用法：node scripts/tests/unit/test_accept_scene_hash.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TOOLS = path.join(ROOT, 'scripts', 'tests', 'tools');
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
function readText(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }
const clone = (o) => JSON.parse(JSON.stringify(o));

/** 最小场景：带齐那 6 处时间戳的位置，且有一份“真内容”（省份坐标 + 归属） */
function miniScene(ts) {
  return {
    meta: { id: 'accept-scene-7', name: '验收', updated: ts },
    scenarios: {
      version: 2,
      baseMaps: {
        accept_land: {
          createdAt: ts,
          updatedAt: ts,
          provenance: [{ at: ts, what: 'proto_landform.mjs' }],
          terrain: [
            { id: 'p0', points: [[0, 0], [10, 0], [10, 10]], owner: 'pol1' },
            { id: 'p1', points: [[10, 0], [20, 0], [20, 10]], owner: 'pol1' },
          ],
        },
      },
      scenarios: { accept_land: { createdAt: ts, updatedAt: ts, polities: [{ id: 'pol1' }] } },
    },
  };
}

async function main() {
  const H = await import(pathToFileURL(path.join(TOOLS, 'lib', 'sceneHash.mjs')).href);

  check('e1 只在时间戳上不同的两份场景 → 内容指纹相同', () => {
    const a = miniScene('2026-12-09T08:23:56.617Z');
    const b = miniScene('2026-12-09T08:24:10.529Z');
    const ha = H.sceneContentHash(a), hb = H.sceneContentHash(b);
    assert(ha === hb, `两个只差时间戳的场景指纹不同：${ha} vs ${hb} —— 闸门还是会永远红`);
    return ha.slice(0, 16) + '…';
  });

  check('e2 坐标/归属动一个数字 → 内容指纹必须变（否则真改动也放行）', () => {
    const a = miniScene('2026-12-09T08:23:56.617Z');
    const base = H.sceneContentHash(a);
    const moved = clone(a); moved.scenarios.baseMaps.accept_land.terrain[0].points[1][0] = 11;
    const owner = clone(a); owner.scenarios.baseMaps.accept_land.terrain[1].owner = 'pol2';
    const added = clone(a); added.scenarios.baseMaps.accept_land.terrain.push({ id: 'p2', points: [] });
    for (const [what, v] of [['顶点挪 1', moved], ['归属改名', owner], ['多一个省', added]]) {
      assert(H.sceneContentHash(v) !== base, `${what} 之后指纹没变 —— 闸门对真改动视而不见`);
    }
    return '3 类改动都变了';
  });

  check('e3 键序不同 → 指纹相同（键序是序列化细节，不是内容）', () => {
    const a = miniScene('2026-12-09T08:23:56.617Z');
    const b = { scenarios: a.scenarios, meta: a.meta };     // 顶层键序反过来
    assert(H.sceneContentHash(a) === H.sceneContentHash(b), '键序反过来指纹就变了 —— 会动不动假红');
    return 'ok';
  });

  check('e4 反例：裸 JSON 哈希对“只差时间戳”的两份必然不同（旧口径没判别力）', () => {
    const a = miniScene('2026-12-09T08:23:56.617Z');
    const b = miniScene('2026-12-09T08:24:10.529Z');
    const ra = H.sceneFileHash(JSON.stringify(a));
    const rb = H.sceneFileHash(JSON.stringify(b));
    assert(ra !== rb, '裸哈希居然相同 —— 那么这条“为什么要归一”的前提不成立，用例该重写');
    assert(H.sceneContentHash(a) === H.sceneContentHash(b), '归一之后又不相同 —— e1 与 e4 自相矛盾');
    return `裸哈希 ${ra.slice(0, 8)}… ≠ ${rb.slice(0, 8)}…，内容指纹相同`;
  });

  check('e5 接线：生成器把 contentSha256 + fileSha256 写进 baseline，且已落的 baseline 里有值', () => {
    const src = readText(path.join(TOOLS, 'make_accept_scene.mjs'));
    assert(/sceneContentHash\(project\)/.test(src), '生成器没有算内容指纹');
    assert(/sceneFileHash\(fs\.readFileSync\(outProject\)\)/.test(src), '生成器没有算文件指纹');
    assert(/contentSha256:/.test(src) && /fileSha256:/.test(src), '两个指纹没有写进 baseline 对象');
    const bpath = path.join(ROOT, 'build', 'province-gen', 'scene-baseline.json');
    if (!fs.existsSync(bpath)) return '生成器已接，baseline 尚未生成（本机没有产物）';
    const b = JSON.parse(fs.readFileSync(bpath, 'utf8'));
    assert(/^[0-9a-f]{64}$/.test(b.contentSha256 || ''), 'baseline 里的 contentSha256 不是 64 位十六进制');
    assert(/^[0-9a-f]{64}$/.test(b.fileSha256 || ''), 'baseline 里的 fileSha256 不是 64 位十六进制');
    return `content ${b.contentSha256.slice(0, 12)}… / file ${b.fileSha256.slice(0, 12)}…`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('用例自身崩溃：', err && err.stack ? err.stack : err);
  process.exit(1);
});
