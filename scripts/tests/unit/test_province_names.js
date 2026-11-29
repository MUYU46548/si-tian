#!/usr/bin/env node
/**
 * Node 单元测试：cells 地名生成（src/renderer/src/utils/provinceGen/names.js）
 *
 * 节点二（2026-11-29）：省/势力名不再用「新省 N / 势力 N」占位名。
 * 判据（任何一条坏了都不会报错，只会"地图上看起来是测试数据"）：
 *   n1 数量精确、n2 同图不重名、n3 同 seed 可复现、n4 不同 seed 会变、
 *   n5 全是中文、n6 不出现占位名前缀、n7 5000 省也够用（池子容量）。
 *
 * 用法：node scripts/tests/unit/test_province_names.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen', 'names.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-names-'));
  const dst = path.join(tmp, 'names.mjs');
  fs.writeFileSync(dst, fs.readFileSync(SRC, 'utf8'));
  const { generateNames } = await import(pathToFileURL(dst).href);

  check('n1 数量精确；0 个返回空数组', () => {
    eq(generateNames({ count: 0 }).length, 0, '0 个');
    eq(generateNames({ count: 1 }).length, 1, '1 个');
    eq(generateNames({ count: 123, seed: 7 }).length, 123, '123 个');
  });

  check('n2 同图不重名（省 5000 / 势力 300）', () => {
    const prov = generateNames({ count: 5000, seed: 7, kind: 'province' });
    eq(new Set(prov).size, prov.length, '省名重复');
    const pol = generateNames({ count: 300, seed: 7, kind: 'polity' });
    eq(new Set(pol).size, pol.length, '势力名重复');
    return `${prov.length} 省 / ${pol.length} 势力`;
  });

  check('n3 同 seed 可复现（重生成/撤销重做不换名）', () => {
    const a = generateNames({ count: 40, seed: 11, kind: 'province' });
    const b = generateNames({ count: 40, seed: 11, kind: 'province' });
    eq(JSON.stringify(a), JSON.stringify(b), '同名同序');
  });

  check('n4 不同 seed 会变（不是写死一张表）', () => {
    const a = generateNames({ count: 6, seed: 1 });
    const b = generateNames({ count: 6, seed: 2 });
    assert(JSON.stringify(a) !== JSON.stringify(b), '两个 seed 首批完全相同');
  });

  check('n5 全是中文（标签/导出都按 CJK 量宽）', () => {
    const all = generateNames({ count: 500, seed: 3, kind: 'province' })
      .concat(generateNames({ count: 200, seed: 3, kind: 'polity' }));
    for (const s of all) assert(/^[\u4e00-\u9fff]+$/.test(s), `出现非中文：${s}`);
  });

  check('n6 不出现占位名前缀（导出链不会把它们当无意义名过滤）', () => {
    const all = generateNames({ count: 5000, seed: 7, kind: 'province' })
      .concat(generateNames({ count: 300, seed: 7, kind: 'polity' }));
    for (const s of all) {
      assert(!/^新省/.test(s) && !/^势力/.test(s) && !/^Province/i.test(s), `占位名：${s}`);
    }
  });

  check('n7 省的 3 字名也用上了（池子不够两字时）', () => {
    const all = generateNames({ count: 5000, seed: 7, kind: 'province' });
    const three = all.filter((s) => Array.from(s).length === 3).length;
    assert(three > 0, '5000 个省应有一部分 3 字名（两字池只有 2623 个）');
    return `3 字名 ${three} 个`;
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
