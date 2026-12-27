#!/usr/bin/env node
/**
 * Node 单元测试：星域图批量变换纯函数（src/renderer/src/utils/galaxyBatchOps.js）
 *
 * 2026-12-26 P1 编辑器：批量操作（旋转 / 镜像 / 间距松弛）的几何口径。
 * 判据：绕质心、不漂走、可复现、不炸空输入。
 *
 * 用法：node scripts/tests/unit/test_galaxy_batch_ops.js
 */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const MOD = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'galaxyBatchOps.js');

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
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;

async function main() {
  const B = await import(pathToFileURL(MOD).href);
  const P = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 10, y: 0 }];

  check('a1 质心 + 旋转 90°（顺时针）：绕质心转、质心不变、距离不变', () => {
    const c = B.batchCentroid(P);
    assert(near(c.x, 5) && near(c.y, 0), `质心应 (5,0)，实测 (${c.x},${c.y})`);
    const r = B.rotatePoints(P, 90);
    assert(near(r[0].x, 5) && near(r[0].y, -5), `a 应到 (5,-5)，实测 (${r[0].x},${r[0].y})`);
    assert(near(r[1].x, 5) && near(r[1].y, 5), `b 应到 (5,5)，实测 (${r[1].x},${r[1].y})`);
    const c2 = B.batchCentroid(r);
    assert(near(c2.x, c.x) && near(c2.y, c.y), '旋转后质心漂了');
    const d0 = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y);
    const d1 = Math.hypot(r[1].x - r[0].x, r[1].y - r[0].y);
    assert(near(d0, d1, 0.05), `旋转不应改两点距离：${d0} → ${d1}`);
    return `a→(${r[0].x},${r[0].y}) b→(${r[1].x},${r[1].y})`;
  });

  check('a2 旋转 0°/180°/360°：0° 不变、180° = 镜像 x+y、360° 回到原点；<2 个点原样', () => {
    const r0 = B.rotatePoints(P, 0);
    assert(near(r0[0].x, 0) && near(r0[1].x, 10), '0° 应不变');
    const r180 = B.rotatePoints(P, 180);
    assert(near(r180[0].x, 10) && near(r180[1].x, 0) && near(r180[0].y, 0), `180° 应互换：${JSON.stringify(r180)}`);
    const r360 = B.rotatePoints(P, 360);
    assert(near(r360[0].x, P[0].x) && near(r360[1].y, P[1].y), '360° 应回到原点');
    const one = B.rotatePoints([{ id: 'x', x: 3, y: 4 }], 90);
    assert(one.length === 1 && one[0].x === 3 && one[0].y === 4, '单点应原样返回');
    return 'ok';
  });

  check('a3 镜像：x=左右翻转（x→2cx−x）、y=上下翻转（y→2cy−y），另一轴不动', () => {
    const pts = [{ id: 'a', x: 0, y: 2 }, { id: 'b', x: 10, y: 8 }];
    const mx = B.mirrorPoints(pts, 'x');
    assert(near(mx[0].x, 10) && near(mx[1].x, 0), `左右镜像后 x 应互换：${JSON.stringify(mx)}`);
    assert(near(mx[0].y, 2) && near(mx[1].y, 8), '左右镜像不应动 y');
    const my = B.mirrorPoints(pts, 'y');
    assert(near(my[0].y, 8) && near(my[1].y, 2), `上下镜像后 y 应互换：${JSON.stringify(my)}`);
    assert(near(my[0].x, 0) && near(my[1].x, 10), '上下镜像不应动 x');
    return 'ok';
  });

  check('a4 间距松弛：过近的点被推开到 ≥ minDist、质心保持、同输入同输出', () => {
    const pts = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 10, y: 0 }, { id: 'c', x: 5, y: 1 }];
    const before = B.batchCentroid(pts);
    const out = B.relaxPoints(pts, { minDist: 100, iterations: 80 });
    const md = B.minPairDist(out);
    assert(md >= 99.5, `松弛后最小间距应 ≥100，实测 ${md.toFixed(2)}`);
    const after = B.batchCentroid(out);
    assert(near(after.x, before.x, 0.5) && near(after.y, before.y, 0.5),
      `质心应基本保持：(${before.x},${before.y}) → (${after.x},${after.y})`);
    const again = B.relaxPoints(pts, { minDist: 100, iterations: 80 });
    assert(JSON.stringify(out) === JSON.stringify(again), '同输入应同输出（确定性）');
    return `minDist ${md.toFixed(1)}`;
  });

  check('a5 空输入 / 非法坐标：不炸、原样返回', () => {
    assert(B.rotatePoints([], 90).length === 0, '空数组应返回空');
    assert(B.mirrorPoints(null, 'x').length === 0, 'null 应返回空');
    assert(B.relaxPoints([], { minDist: 50 }).length === 0, '空数组松弛应返回空');
    const bad = B.rotatePoints([{ id: 'bad', x: null, y: NaN }], 90);
    assert(bad.length === 0, '非法坐标应被过滤');
    assert(B.minPairDist([{ id: 'only', x: 1, y: 1 }]) === 0, '单点 minPairDist 应 0');
    return 'ok';
  });

  check('b1 写口接线：store 导出两个批量写口、writeGate 登记、GalaxyMap 调它们', () => {
    const fs = require('fs');
    const gd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    const wg = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'writeGate.js'), 'utf8');
    const gm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyMap.vue'), 'utf8');
    assert(/function applyNodePositionsBatch\(/.test(gd), 'geodata.js 缺 applyNodePositionsBatch');
    assert(/function reparentNodesBatch\(/.test(gd), 'geodata.js 缺 reparentNodesBatch');
    assert(/updateNodePosition, updateAllCoordinates, applyNodePositionsBatch, reparentNodesBatch/.test(gd), 'store 返回表没导出两个批量写口');
    assert(/'applyNodePositionsBatch', 'reparentNodesBatch'/.test(wg), 'writeGate 没登记两个批量写口');
    assert(gm.includes('store.applyNodePositionsBatch(') && gm.includes('store.reparentNodesBatch('), 'GalaxyMap 没调批量写口');
    assert(gm.includes('rotateSelection(90)') && gm.includes('mirrorSelection(') && gm.includes('relaxSelection('), '批量操作区缺旋转/镜像/松弛按钮');
    assert(gm.includes('data-testid="galaxy-batch-ops"'), '缺批量操作区 data-testid');
    return 'ok';
  });

  check('b2 编辑器 UI 契约：撤销/重做按钮、星域内联改名、右键锁定、编辑态可 Shift 框选', () => {
    const fs = require('fs');
    const gm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyMap.vue'), 'utf8');
    assert(gm.includes('data-testid="galaxy-undo"') && gm.includes('data-testid="galaxy-redo"'), '缺编辑态撤销/重做按钮');
    assert(/function doUndo\(\)[\s\S]{0,120}store\.undo\(\)/.test(gm), 'doUndo 没调 store.undo');
    assert(gm.includes('function renameDomain(') && gm.includes('@change="renameDomain(d, $event)"'), '缺星域内联改名');
    assert(gm.includes("key: 'toggle-node-lock'") && gm.includes('ctxToggleNodeLock'), '右键缺锁定/解锁入口');
    assert(/if \(shiftKey\) \{\s*\n\s*isBoxSelecting = true;/.test(gm), '编辑态 Shift 框选闸门没打开');
    return 'ok';
  });

  check('b3 重生成保留锁定：replace 保留 locked 及其子树（keptIds）', () => {
    const fs = require('fs');
    const gd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    const i = gd.indexOf('function generateWorldGalaxy(');
    // 2026-12-26：函数体加了「重生成属性级合并」变长 → 按函数边界取整段（不再用固定字符窗）
    const iEnd = gd.indexOf('\n  function ', i + 10);
    const body = gd.slice(i, iEnd > i ? iEnd : i + 12000);
    assert(/n\.locked === true/.test(body), 'replace 没认 locked');
    assert(/keptIds\.has\(n\.parentId\)/.test(body), 'locked 的后代没跟着留（只留了 locked 自己）');
    assert(/keptIds\.has\(n\.id\)/.test(body), 'nextNodes 过滤没把 keptIds 放行');
    assert(/keptIds\.has\(h\.fromId\) && keptIds\.has\(h\.toId\)/.test(body), '锁定节点之间的 auto_ 航道没保留');
    assert(/keptLocked: keptIds\.size/.test(body), '返回值缺 keptLocked 回执');
    assert(/mergedEdits/.test(body), '返回值缺 mergedEdits 回执（重生成属性级合并）');
    return 'ok';
  });

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 星域批量变换 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err); process.exit(1); });
