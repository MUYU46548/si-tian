#!/usr/bin/env node
/**
 * Node 单测：AGENTS.md 体积闸（2026-12-03）
 *
 * 背景（用户 2026-12-03 派单："AGENTS.md 估计很久没更新了，很多一次性的内容或无关紧要的
 * 东西该剔除就剔除，留着只会膨胀截断"）：
 *   本仓 AGENTS.md 曾涨到 100,064 字节 / 876 行，而 DSH 的工作区指令注入预算是 65,536 字节
 *   —— 超了不报错，**直接静默截断尾部**（那天"核心原则 / 七层视图 / 数据模型 / 陷阱 / 术语表"
 *   整段读不到，注入进去的 AGENTS.md 只到第 651 行左右）。
 *   口径（记忆 mem-20261203-02）：主文件只放**规则与指针**，历史与一次性内容搬
 *   docs/agents-archive/ 按需读，并挂 48 KB 体积闸。
 *
 * 判据：
 *   a1 AGENTS.md ≤ 48 KB（49,152 字节）—— 留 16 KB 余量给后续规则，别贴着注入预算走
 *   a2 骨架小节都在（含"当前红线"）—— 瘦身不许把规则整段删掉
 *   a3 索引里链接的 docs/agents-archive/*.md 都真实存在（指针不悬空）
 *   a4 "常用命令"一节 ≤ 16 KB，且归档 commands-and-gates.md 确实收了那一大段（≥ 40 KB）
 *   a5 关键命令字符串仍在主文件（搬走叙述，不许把命令本身一起搬丢）
 *   a6 反向探针：拿瘦身前的 100,064 字节喂 a1 的判据必须判红（证明不是空转）
 *
 * 用法：node scripts/tests/unit/test_agents_md_budget.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const AGENTS = path.join(ROOT, 'AGENTS.md');
const ARCHIVE_DIR = path.join(ROOT, 'docs', 'agents-archive');
const LIMIT = 48 * 1024;

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (e) {
    results.push({ name, ok: false, detail: (e && e.message) || String(e) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const underBudget = (bytes) => bytes <= LIMIT;

function sectionOf(text, heading) {
  const i = text.indexOf(heading);
  assert(i >= 0, `找不到小节：${heading}`);
  const after = text.slice(i + heading.length);
  const j = after.search(/\n#{2,3} /);
  return j < 0 ? after : after.slice(0, j);
}

const text = fs.readFileSync(AGENTS, 'utf8').replace(/\r\n/g, '\n');
const bytes = fs.statSync(AGENTS).size;

check('a1 AGENTS.md ≤ 48 KB', () => {
  assert(underBudget(bytes), `AGENTS.md 现在 ${bytes} 字节，超过 ${LIMIT}（注入预算 65536，超了会静默截断）`);
  return `${bytes} / ${LIMIT} 字节（余量 ${LIMIT - bytes}）`;
});

check('a2 骨架小节齐全（含当前红线）', () => {
  const need = [
    '## 技术栈 (Tech Stack)',
    '## 常用命令 (Common Commands)',
    '## 架构速查 (Quick Facts)',
    '### 当前红线（跨模块、动手之前必须知道）',
    '### 索引：历史条目去哪了',
    '### 锚点（读文档后先核对 2-3 个，不符以代码为准）',
    '## 核心原则 (Critical Principles)',
    '## 七层视图架构',
    '## 数据模型',
    '## 重要约束 (Important Constraints)',
    '## 开发陷阱 (Pitfalls)',
    '## 术语表 (Glossary)',
  ];
  const miss = need.filter((h) => !text.includes(h));
  assert(miss.length === 0, `缺小节：${miss.join(' / ')}`);
  return `${need.length} 个都在`;
});

check('a3 索引里链接的归档文件都在', () => {
  const links = [...text.matchAll(/\((docs\/agents-archive\/[^)\s]+\.md)\)/g)].map((m) => m[1]);
  const uniq = [...new Set(links)];
  assert(uniq.length >= 10, `索引只链到 ${uniq.length} 份归档，像是被删过`);
  const miss = uniq.filter((rel) => !fs.existsSync(path.join(ROOT, rel.split('/').join(path.sep))));
  assert(miss.length === 0, `指针悬空：${miss.join(' / ')}`);
  return `${uniq.length} 份都真实存在`;
});

check('a4 常用命令一节被搬进归档，主文件只剩清单', () => {
  const sec = sectionOf(text, '## 常用命令 (Common Commands)');
  const secBytes = Buffer.byteLength(sec, 'utf8');
  assert(secBytes <= 16 * 1024, `"常用命令"还有 ${secBytes} 字节（上限 16 KB），又在往里堆叙述了`);
  const arch = path.join(ARCHIVE_DIR, 'commands-and-gates.md');
  assert(fs.existsSync(arch), '归档 docs/agents-archive/commands-and-gates.md 不存在');
  const archBytes = fs.statSync(arch).size;
  assert(archBytes >= 40 * 1024, `归档只有 ${archBytes} 字节，原文没搬进去`);
  return `主文件 ${secBytes} 字节 / 归档 ${archBytes} 字节`;
});

check('a5 关键命令仍在主文件（只搬叙述，不搬命令）', () => {
  const need = [
    'npm run dist',
    'scripts/lib/distPaths.mjs',
    'scripts/tests/run_tests.py',
    'drill_scenario_pixels.py',
    'scripts/tests/unit/',
    'migrate-ledger-v2.mjs',
    'privacy-scan.mjs',
    '直角引号',
  ];
  const miss = need.filter((s) => !text.includes(s));
  assert(miss.length === 0, `主文件里找不到：${miss.join(' / ')}`);
  return `${need.length} 个关键字都在`;
});

check('a6 反向探针：瘦身前那 100,064 字节必须判红', () => {
  assert(!underBudget(100064), '探针失败：100,064 字节居然判过');
  assert(underBudget(49152), '探针失败：正好 48 KB 应该判过');
  return '红得正确';
});

const ok = results.filter((r) => r.ok).length;
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
console.log(`\n${ok}/${results.length} 通过`);
if (ok !== results.length) process.exit(1);
