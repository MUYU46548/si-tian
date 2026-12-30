#!/usr/bin/env node
/**
 * Node 单元测试：星图体检（2026-12-29 · 其他建议卡 ③）
 *
 * 卡：`1229-星系地图--其他建议星图搜索--c6e5e00c`
 * 覆盖：
 *   c0 空输入不炸（全 0）
 *   c1 基本图：度 / 平均度 / 最大度 / 连通分量
 *   c2 孤立星：断开后 components 变多 + isolatedCount 1 + issues 里点名
 *   c3 重叠对：距离 < minDistance 才计入；传 minDistance 可改判据
 *   c4 空星域 / 无主星域 两条点名
 *   c5 悬空航道（另一端不是恒星）不计入度 / 航道数
 *   c6 源码契约：GalaxyMap 的「体检」入口 + 8 格指标 label + 复用纯函数
 *
 * 用法：node scripts/tests/unit/test_galaxy_checkup.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function main() {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'galaxyCheckup.js')).href);
  const { computeGalaxyCheckup, CHECKUP_MIN_DISTANCE } = mod;

  const domains = [{ id: 'd1', name: '星域甲', faction: '甲国' }];
  const galaxies = [
    { id: 'a', name: 'A星', parentId: 'd1', coordinate: { x: 0, y: 0 } },
    { id: 'b', name: 'B星', parentId: 'd1', coordinate: { x: 100, y: 0 } },
    { id: 'c', name: 'C星', parentId: 'd1', coordinate: { x: 200, y: 0 } },
  ];
  const lanes2 = [{ fromId: 'a', toId: 'b' }, { fromId: 'b', toId: 'c' }];

  check('c0 空输入不炸（全 0）', () => {
    const r = computeGalaxyCheckup();
    assert(r.domainCount === 0 && r.starCount === 0 && r.laneCount === 0, '计数应全 0');
    assert(r.components === 0 && r.maxDegree === 0 && r.avgDegree === 0, '指标应全 0');
    assert(r.overlapPairs === 0 && r.issues.length === 0, '无问题时 issues 应为空');
    assert(CHECKUP_MIN_DISTANCE === 30, '缺省重叠判据应为工厂预设同值 30');
    return 'ok';
  });

  check('c1 基本图：度 / 平均度 / 最大度 / 连通分量', () => {
    const r = computeGalaxyCheckup({ domains, galaxies, hyperlanes: lanes2 });
    assert(r.domainCount === 1 && r.starCount === 3 && r.laneCount === 2, '计数不对：' + JSON.stringify([r.domainCount, r.starCount, r.laneCount]));
    assert(r.maxDegree === 2, '最大度应 2，实为 ' + r.maxDegree);
    assert(Math.abs(r.avgDegree - 4 / 3) < 1e-9, '平均度应 4/3，实为 ' + r.avgDegree);
    assert(r.components === 1, '应连通（1 个分量），实为 ' + r.components);
    assert(r.overlapPairs === 0 && r.isolatedCount === 0, '不该有重叠/孤立');
    assert(r.issues.length === 0, '不该有问题：' + JSON.stringify(r.issues));
    return 'maxDegree ' + r.maxDegree + ' avg ' + r.avgDegree.toFixed(2);
  });

  check('c2 孤立星：断开 → 分量变多 + isolatedCount 1 + issues 点名', () => {
    const r = computeGalaxyCheckup({ domains, galaxies, hyperlanes: [lanes2[0]] });
    assert(r.components === 2, '断成两半后应有 2 个分量，实为 ' + r.components);
    assert(r.isolatedCount === 1, '孤立星应 1 个，实为 ' + r.isolatedCount);
    assert(r.issues.some((i) => i.kind === 'isolated' && i.id === 'c' && i.text.includes('孤立星') && i.text.includes('C星')),
      'issues 缺孤立星点名');
    return r.issues[0].text;
  });

  check('c3 重叠对：距离 < minDistance 才计入 + 可传阈值', () => {
    const close = [galaxies[0], { id: 'b', name: 'B星', parentId: 'd1', coordinate: { x: 25, y: 0 } }];
    const r1 = computeGalaxyCheckup({ domains, galaxies: close, hyperlanes: [] });
    assert(r1.overlapPairs === 1, '25 < 30 应记 1 对重叠，实为 ' + r1.overlapPairs);
    assert(r1.issues.some((i) => i.kind === 'overlap' && i.text.includes('重叠')), 'issues 缺重叠点名');
    const r2 = computeGalaxyCheckup({ domains, galaxies: close, hyperlanes: [], minDistance: 20 });
    assert(r2.overlapPairs === 0, '阈值 20 时 25 不算重叠，实为 ' + r2.overlapPairs);
    const r3 = computeGalaxyCheckup({ domains, galaxies: [{ id: 'x', name: 'X', parentId: 'd1', coordinate: { x: 0, y: 0 } }, { id: 'y', name: 'Y', parentId: 'd1', coordinate: { x: 0, y: 0 } }], hyperlanes: [] });
    assert(r3.overlapPairs === 1, '同点也应算 1 对');
    return '25<30 → 1；阈值 20 → 0';
  });

  check('c4 空星域 / 无主星域 两条点名', () => {
    const d2 = [{ id: 'd1', name: '星域甲', faction: '' }, { id: 'd2', name: '星域乙', faction: '乙国' }];
    const g2 = [{ id: 'a', name: 'A星', parentId: 'd1', coordinate: { x: 0, y: 0 } }];
    const r = computeGalaxyCheckup({ domains: d2, galaxies: g2, hyperlanes: [] });
    assert(r.emptyDomainCount === 1, '空星域应 1，实为 ' + r.emptyDomainCount);
    assert(r.ownerlessDomainCount === 1, '无主星域应 1，实为 ' + r.ownerlessDomainCount);
    assert(r.issues.some((i) => i.kind === 'empty-domain' && i.id === 'd2' && i.text.includes('空星域')), '缺空星域点名');
    assert(r.issues.some((i) => i.kind === 'ownerless-domain' && i.id === 'd1' && i.text.includes('无主星域')), '缺无主星域点名');
    return '空 1 / 无主 1';
  });

  check('c5 悬空航道（另一端不是恒星）不计入度 / 航道数', () => {
    const lanes = [...lanes2, { fromId: 'a', toId: 'planet_x' }];
    const r = computeGalaxyCheckup({ domains, galaxies, hyperlanes: lanes });
    assert(r.laneCount === 2, '悬空航道不该计数，实为 ' + r.laneCount);
    assert(r.maxDegree === 2, '悬空航道不该进度，实为 ' + r.maxDegree);
    return 'ok';
  });

  check('c6 源码契约：GalaxyMap 体检入口 + 8 格指标 + 复用纯函数', () => {
    const gm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyMap.vue'), 'utf8');
    for (const sel of ['galaxy-checkup-toggle', 'galaxy-checkup-panel', 'galaxy-checkup-ok', 'galaxy-checkup-issue']) {
      assert(gm.includes(sel), 'GalaxyMap 缺 data-testid=' + sel);
    }
    assert(gm.includes("from '../utils/galaxyCheckup'"), 'GalaxyMap 没有 import computeGalaxyCheckup');
    for (const label of ['星域', '恒星', '行星', '航道', '重叠对', '平均度', '最大度', '连通分量']) {
      assert(gm.includes(`label: '${label}'`), '体检 8 格缺 label：' + label);
    }
    return 'ok';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.detail ? '  —— ' + r.detail : ''));
  console.log('\n=== 星图体检 ' + (results.length - failed.length) + '/' + results.length + ' 通过 ===');
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err); process.exit(1); });
