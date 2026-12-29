#!/usr/bin/env node
/**
 * Node 单元测试：外部编辑器数据缝 —— spaceMarkers / fleetCards 的未知字段透传（2026-12-29）
 *
 * 依据：research/galaxy-roadmap_final.md §六 6.1 / 卡 `1229-星系地图--外部编辑器数据缝n-fc171338`
 * 为什么必须有这一层：`normalizeFleetCards` / `normalizeSpaceMarkers` 过去只回写 8 / 6 个已知字段，
 *   多出来的字段会**静默丢掉**（不报错）——存→读→存一圈，外部编辑器写进来的东西就没了。
 *   这里把口径钉死：先 `...m` / `...c` 再覆盖已知字段；已知字段的兜底规整不许退化。
 *
 * 用法：node scripts/tests/unit/test_space_extras.js
 * 退出码：0 = 全通过。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'spaceEditing.js');

const results = [];
function check(name, fn) {
  try {
    results.push({ name, ok: true, detail: fn() || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function deepEq(a, b, label) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${label}: 期望 ${sb}，实际 ${sa}`);
}

async function loadModule() {
  let src = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
  src = src.replace(/import\s*\{\s*ref\s*\}\s*from\s*'vue';/, '');
  const stub = 'function ref(v) { return { value: v }; }\n';
  const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(stub + src);
  return import(url);
}

async function main() {
  const M = await loadModule();

  check('s1 normalizeSpaceMarkers：未知字段透传，已知字段照旧规整', () => {
    const raw = [{
      id: 'm1', systemId: 'sys_1', x: 'oops', y: 12, type: 'nope', label: '异常一',
      source: 'ext_demo_42', hp: 120, meta: { tags: ['a', 'b'], nested: { k: 1 } },
    }];
    const out = M.normalizeSpaceMarkers(raw);
    eq(out.length, 1, '条数');
    eq(out[0].source, 'ext_demo_42', 'source 透传');
    eq(out[0].hp, 120, 'hp 透传');
    deepEq(out[0].meta, { tags: ['a', 'b'], nested: { k: 1 } }, '嵌套对象透传');
    eq(out[0].x, null, '非数值 x 仍规整为 null');
    eq(out[0].y, 12, '数值 y 保留');
    eq(out[0].type, 'anomaly', '非法 type 仍兜底 anomaly');
    eq(out[0].label, '异常一', 'label 保留');
    assert(!('source' in raw[0]) === false && raw[0].x === 'oops', '不得改写入参');
    return '未知 3 项透传 / 已知 6 项规整';
  });

  check('s2 normalizeFleetCards：未知字段透传，已知字段照旧规整', () => {
    const raw = [{
      id: 'f1', systemId: 'sys_1', x: 3, y: 4, name: '第一舰队', kind: 'army',
      faction: '蓝', note: '备注',
      ships: [{ class: 'cruiser', id: 'ext_demo_9' }], strength: 880, flags: { veteran: true },
    }];
    const out = M.normalizeFleetCards(raw);
    eq(out.length, 1, '条数');
    deepEq(out[0].ships, [{ class: 'cruiser', id: 'ext_demo_9' }], 'ships 透传');
    eq(out[0].strength, 880, 'strength 透传');
    deepEq(out[0].flags, { veteran: true }, 'flags 透传');
    eq(out[0].name, '第一舰队', 'name');
    eq(out[0].kind, 'army', 'kind');
    eq(out[0].faction, '蓝', 'faction');
    eq(out[0].note, '备注', 'note');
    return '未知 3 项透传 / 已知 8 项保留';
  });

  check('s3 存→读→存 往返：两轮归一化 + JSON 序列化后未知字段与已知字段都不丢', () => {
    const saved = {
      spaceMarkers: [{ id: 'm1', systemId: 'sys_1', x: 1, y: 2, type: 'ruin', label: '古战场', owner: 'ext_p_7', ext: { v: 2 } }],
      fleetCards: [{ id: 'f1', systemId: 'sys_1', x: 5, y: 6, name: '舰队', kind: 'fleet', faction: '', note: '', admiral: 'ext_p_8', cargo: [1, 2, 3] }],
    };
    // 存：readEditorContainers 走 normalize → JSON 序列化
    const onDisk = JSON.stringify({
      spaceMarkers: M.normalizeSpaceMarkers(saved.spaceMarkers),
      fleetCards: M.normalizeFleetCards(saved.fleetCards),
    });
    // 读：反序列化 → 再 normalize（writeEditorContainers 的路径）
    const loaded = JSON.parse(onDisk);
    const afterRead = {
      spaceMarkers: M.normalizeSpaceMarkers(loaded.spaceMarkers),
      fleetCards: M.normalizeFleetCards(loaded.fleetCards),
    };
    // 再存一次：字节应完全一致（幂等）
    const onDisk2 = JSON.stringify({
      spaceMarkers: M.normalizeSpaceMarkers(afterRead.spaceMarkers),
      fleetCards: M.normalizeFleetCards(afterRead.fleetCards),
    });
    eq(onDisk2, onDisk, '再存一次字节一致');
    eq(afterRead.spaceMarkers[0].owner, 'ext_p_7', 'spaceMarker 未知字段往返');
    deepEq(afterRead.spaceMarkers[0].ext, { v: 2 }, 'spaceMarker 嵌套往返');
    eq(afterRead.fleetCards[0].admiral, 'ext_p_8', 'fleetCard 未知字段往返');
    deepEq(afterRead.fleetCards[0].cargo, [1, 2, 3], 'fleetCard 数组往返');
    return '两轮归一化 + 两次序列化字节一致';
  });

  check('s4 脏数据过滤不变：无 id / 无 systemId 的条目仍被丢弃', () => {
    eq(M.normalizeSpaceMarkers([{ id: '', systemId: 's' }, { id: 'x' }, null]).length, 0, 'spaceMarkers 过滤');
    eq(M.normalizeFleetCards([{ id: '', systemId: 's' }, { id: 'x' }, null]).length, 0, 'fleetCards 过滤');
    eq(M.normalizeSpaceMarkers(null).length, 0, 'null → []');
    eq(M.normalizeFleetCards(undefined).length, 0, 'undefined → []');
  });

  check('s5 源码契约：两个 normalize 先铺 ...m / ...c（先透传、后覆盖），注释写明数据缝', () => {
    const src = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
    const sm = src.slice(src.indexOf('export function normalizeSpaceMarkers'));
    const fc = src.slice(src.indexOf('export function normalizeFleetCards'));
    assert(sm.includes('...m,'), 'normalizeSpaceMarkers 缺 ...m 透传');
    assert(fc.includes('...c,'), 'normalizeFleetCards 缺 ...c 透传');
    assert(sm.indexOf('...m,') < sm.indexOf('id: m.id'), '...m 必须在已知字段之前');
    assert(fc.indexOf('...c,') < fc.indexOf('id: c.id'), '...c 必须在已知字段之前');
    assert(src.includes('maps.editor'), '注释缺 maps.editor 位置说明');
    assert(src.includes('ext_'), '注释缺外部 id 前缀约定');
    return '前铺后盖 + 注释';
  });

  const failed = results.filter(r => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
