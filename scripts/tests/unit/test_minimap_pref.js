#!/usr/bin/env node
/**
 * Node 单元测试：剧本地图“小地图”显隐偏好（src/renderer/src/scenario/minimapPref.js）
 *
 * 用户裁决（2026-12-05，#7 = A）：小地图默认关。
 * 这边钉住的不是“界面上有没有按钮”（那是 test_90 / 真机），而是**默认值与读回**：
 *   · 没记录 → 关（旧版默认开，且写了偏好却从不读回）；
 *   · '1' → 开；'0' → 关；脏值 → 关；
 *   · storage 抛异常（隐私模式）→ 关，不许炸。
 *
 * 用法：node scripts/tests/unit/test_minimap_pref.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'minimapPref.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }
function eq(a, b, l) { if (a !== b) throw new Error(`${l}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }

/** 最小 Storage 替身（只实现本模块用到的两件事） */
function fakeStorage(init) {
  const m = new Map(Object.entries(init || {}));
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}
/** 一碰就炸的 Storage（隐私模式 / 禁用站点数据） */
function throwingStorage() {
  return {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('SecurityError'); },
  };
}

async function main() {
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(fs.readFileSync(SRC, 'utf8'), 'utf8').toString('base64'));
  const { readMinimapPref, writeMinimapPref, MINIMAP_PREF_KEY } = mod;

  check('a1 没记录 → 默认关（用户裁决 #7 A）', () => {
    eq(readMinimapPref(fakeStorage()), false, '无记录');
    eq(readMinimapPref(null), false, 'Node 里没有 localStorage 时也按关');
    return 'false';
  });

  check('a2 记录 1 / 0 → 开 / 关', () => {
    eq(readMinimapPref(fakeStorage({ [MINIMAP_PREF_KEY]: '1' })), true, "'1' → 开");
    eq(readMinimapPref(fakeStorage({ [MINIMAP_PREF_KEY]: '0' })), false, "'0' → 关");
    return "'1'→true / '0'→false";
  });

  check('a3 脏值（true / 空串 / 2）→ 关，不抛', () => {
    for (const v of ['true', '', '2', 'yes']) {
      eq(readMinimapPref(fakeStorage({ [MINIMAP_PREF_KEY]: v })), false, `脏值 ${JSON.stringify(v)}`);
    }
    return '4 个脏值全按关';
  });

  check('a4 storage 抛异常（隐私模式）→ 读按关、写不炸', () => {
    eq(readMinimapPref(throwingStorage()), false, '读');
    writeMinimapPref(true, throwingStorage());   // 不抛就算过
    return 'read=false, write 静默';
  });

  check('a5 写入后读回：写什么读什么', () => {
    const s = fakeStorage();
    writeMinimapPref(true, s);
    eq(s.map.get(MINIMAP_PREF_KEY), '1', '写开 → "1"');
    eq(readMinimapPref(s), true, '读回开');
    writeMinimapPref(false, s);
    eq(s.map.get(MINIMAP_PREF_KEY), '0', '写关 → "0"');
    eq(readMinimapPref(s), false, '读回关');
    return 'true→"1" / false→"0"';
  });

  check('a6 键名固定（旧版写的就是这个键，换名等于丢用户偏好）', () => {
    eq(MINIMAP_PREF_KEY, 'sitian-scenario-minimap', '键名');
    return MINIMAP_PREF_KEY;
  });

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
