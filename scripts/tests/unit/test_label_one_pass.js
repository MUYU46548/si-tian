#!/usr/bin/env node
/**
 * Node 单元测试：省名排布的 EU4 式一次尝试口径（2026-11-30）
 *
 * 背景：`planWork` 原来对没放下的省名做 6 轮 ×0.85 缩小重试。5000 省实测
 * 6 轮几乎不改放下率，只是把 plan CPU 摊到多帧；用户要的是“零空省”，不是“缩到 18px”。
 * 现在默认只重试 1 轮，失败的走 16~18px 强制兜底；`__SITIAN_LABEL_ONE_PASS__ = false`
 * 恢复旧 6 轮做 A/B。
 *
 * 判据（都必须是机器可判的）：
 *   a1 纯函数口径：一次尝试 = 1 轮，旧路径 = 6 轮（缺省 = 一次尝试）
 *   a2 开关默认开：`__SITIAN_LABEL_ONE_PASS__ === false` 才关（不是 `=== true` 才开）
 *   a3 开关进缓存键：切换后必须真的重排（漏了 A/B 会读到旧 plan）
 *   a4 强制兜底字号夹在 16~18px：一次尝试时不能把 30~48px 的大字直接压上去
 *   a5 旧的 `pass < 6` 字面量不再出现；诊断口记 `retryPasses`
 *
 * 用法：node scripts/tests/unit/test_label_one_pass.js
 * 退出码：0 = 全通过；1 = 有失败（run_tests.py 作为前置步骤计入）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const LAYOUT = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'labelLayout.js');
const LABELS = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'labels.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }
function eq(a, b, l) { if (a !== b) throw new Error(`${l}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }

async function main() {
  const mod = await import('data:text/javascript;base64,'
    + Buffer.from(fs.readFileSync(LAYOUT, 'utf8'), 'utf8').toString('base64'));
  const { labelRetryPasses } = mod;
  const src = fs.readFileSync(LABELS, 'utf8');

  check('a1 纯函数：一次尝试 1 轮 / 旧路径 6 轮 / 缺省 = 一次尝试', () => {
    eq(labelRetryPasses(true), 1, 'true');
    eq(labelRetryPasses(false), 6, 'false');
    eq(labelRetryPasses(), 1, '缺省（生产默认）');
    return '1 / 6 / 缺省 1';
  });

  check('a2 开关默认开：只有显式 false 才走旧 6 轮', () => {
    assert(src.includes('window.__SITIAN_LABEL_ONE_PASS__ === false'),
      '没找到默认开口径（应为 `=== false` 才关，不是 `=== true` 才开）');
    assert(src.includes('function labelOnePassMode()'), '缺 labelOnePassMode()');
    return '`__SITIAN_LABEL_ONE_PASS__ === false` 才关';
  });

  check('a3 开关进缓存键：A/B 切换后必须重排', () => {
    // buildPlanState 的 nums 里必须有这一项，否则切开关会命中旧 planCache
    assert(src.includes('labelOnePassMode() ? 1 : 0'), '缓存键里缺一次尝试开关');
    const numsBlock = src.slice(src.indexOf('const nums = ['), src.indexOf('];', src.indexOf('const nums = [')));
    assert(numsBlock.includes('labelOnePassMode() ? 1 : 0'), '开关不在 nums 缓存键块里');
    return 'nums 含开关位';
  });

  check('a4 强制兜底下限：省名正常 16~30，只有兜底可降到 PROVINCE_FALLBACK_FS=11（省份档永远有字）；弯排保留 18；其它层 13~16', () => {
    const flat = src.replace(/\s+/g, ' ');
    // 2026-12-19（用户：省份档永远有字，几十个省没字）：可读下限不再是硬 16 —— 常规省名仍 16~30，
    // 只有 16px 放不下 / 被挤掉的省才允许一路缩到 PROVINCE_FALLBACK_FS（11）保证有名必有字。
    assert(flat.includes('const PROVINCE_FALLBACK_FS = 11'), '缺 PROVINCE_FALLBACK_FS = 11 兜底字号');
    assert(flat.includes("const forcedMin = c.kind === 'province' ? PROVINCE_FALLBACK_FS : 13"),
      '强制兜底缺 省名 PROVINCE_FALLBACK_FS / 其它 13 的口径');
    assert(flat.includes('onePass ? (hasSpine ? Math.max(18, curFs) : Math.max(forcedMin, Math.min(16, curFs))) : Math.max(forcedMin, Math.min(16, curFs))'),
      '强制兜底的字号夹取口径不符（弯排 18 / 其余 forcedMin~16）');
    assert(flat.includes("const retryMin = c.kind === 'province' ? PROVINCE_FALLBACK_FS : 11"),
      '缩小重试的省名下限没钉在 PROVINCE_FALLBACK_FS');
    assert(flat.includes('fontSize: Math.max(retryMin, fs * 0.85)'), '缩小重试没有用 retryMin');
    return '省名兜底 11（弯排 18）/ 其它 13~16 / 重试下限省名 11 其它 11';
  });

  check('a5 旧 `pass < 6` 字面量已移除 + 诊断口记 retryPasses', () => {
    assert(!/pass\s*<\s*6/.test(src), '仍存在 `pass < 6` 的旧循环');
    assert(src.includes('labelRetryPasses(onePass)'), 'planWork 没用纯函数口径');
    assert(src.includes('__SITIAN_LABEL_STATS__.retryPasses'), '诊断口缺 retryPasses');
    assert(src.includes('__SITIAN_LABEL_STATS__.onePass'), '诊断口缺 onePass');
    return '无 `pass < 6` / retryPasses 已记';
  });

  // ---------- 汇总 ----------
  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  }
  console.log(`\n=== ${results.length - failed.length}/${results.length} 通过 ===`);
  if (failed.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
