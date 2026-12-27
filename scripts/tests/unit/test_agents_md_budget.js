#!/usr/bin/env node
/**
 * Node 单测：AGENTS.md 体积闸（2026-12-03 立，2026-12-07 收紧）
 *
 * 背景（用户 2026-12-03 派单："AGENTS.md 估计很久没更新了，很多一次性的内容或无关紧要的
 * 东西该剔除就剔除，留着只会膨胀截断"）：
 *   本仓 AGENTS.md 曾涨到 100,064 字节 / 876 行，而 DSH 的工作区指令注入预算是 65,536 字节
 *   —— 超了不报错，**直接静默截断尾部**（那天"核心原则 / 七层视图 / 数据模型 / 陷阱 / 术语表"
 *   整段读不到，注入进去的 AGENTS.md 只到第 651 行左右）。
 *
 * 2026-12-07 用户原话："被这些垃圾无用的东西浪费的 token 加起来超过 30 亿"。
 *   → 上限从 48 KB 收紧到 **24 KB**，目标 20 KB；红线明细整节搬进
 *     `docs/agents-archive/redlines-detail.md`，真机演练表只留 5 个常用命令。
 *   旧的那条"AGENTS.md 已瘦身到 ≤8KB（闸 check-agents-size.cjs）"记忆**是错的**：
 *   那个脚本与 `docs/agent-notes/` 都不存在。本文件才是唯一的体积闸。
 *
 * 判据：
 *   a1 AGENTS.md ≤ 24 KB（24,576 字节）—— 硬闸；目标 20 KB（超了只提示，不判红）
 *   a2 骨架小节都在 —— 瘦身不许把规则整段删掉（红线标题改过，跟着改判据，不放宽）
 *   a3 索引里链接的 docs/agents-archive/*.md 都真实存在（指针不悬空）
 *   a4 "常用命令"一节 ≤ 16 KB，且归档 commands-and-gates.md 确实收了那一大段（≥ 40 KB）
 *   a5 关键命令字符串仍在主文件（搬走叙述，不许把命令本身一起搬丢）
 *   a6 反向探针：瘦身前的 100,064 字节喂 a1 的判据必须判红（证明不是空转）
 *   a7 红线明细必须真搬进归档（≥ 8 KB），否则"搬走"只是把内容删了
 *   a8 基线政策必须写在 AGENTS.md 正文（不许只写在记忆里 —— 记忆不是规矩，没人执行）
 *
 * 用法：node scripts/tests/unit/test_agents_md_budget.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const AGENTS = path.join(ROOT, 'AGENTS.md');
const ARCHIVE_DIR = path.join(ROOT, 'docs', 'agents-archive');
const LIMIT = 24 * 1024;        // 硬闸
const TARGET = 20 * 1024;       // 目标（超了只提示）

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

check('a1 AGENTS.md ≤ 24 KB', () => {
  assert(underBudget(bytes), `AGENTS.md 现在 ${bytes} 字节，超过 ${LIMIT}（每轮整份注入，是固定成本）`);
  const hint = bytes > TARGET ? `（⚠️ 超过 20 KB 目标 ${bytes - TARGET} 字节）` : '';
  return `${bytes} / ${LIMIT} 字节（余量 ${LIMIT - bytes}）${hint}`;
});

check('a2 骨架小节齐全（红线小节标题允许改名，但必须还在）', () => {
  const need = [
    '## 技术栈 (Tech Stack)',
    '## 常用命令 (Common Commands)',
    '## 架构速查 (Quick Facts)',
    '### 当前红线',
    '### 索引：历史条目去哪了',
    '### 锚点（读文档后先核对 2-3 个，不符以代码为准）',
    '## 核心原则 (Critical Principles)',
    '## 六层视图架构',   // 2026-12-26 删 system 层（域内 2D）→ 七层变六层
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
  assert(underBudget(24576), '探针失败：正好 24 KB 应该判过');
  assert(!underBudget(24577), '探针失败：24 KB + 1 字节应该判红');
  return '红得正确';
});

check('a7 红线明细真的搬进归档（不是删掉了）', () => {
  const arch = path.join(ARCHIVE_DIR, 'redlines-detail.md');
  assert(fs.existsSync(arch), '归档 docs/agents-archive/redlines-detail.md 不存在 —— 红线是被删了还是搬了？');
  const b = fs.statSync(arch).size;
  assert(b >= 8 * 1024, `redlines-detail.md 只有 ${b} 字节，原文没搬进去`);
  // 主文件里必须留指针，否则等于把规则藏起来了
  assert(text.includes('redlines-detail.md'), '主文件没有指向 redlines-detail 的指针');
  return `${b} 字节 + 主文件有指针`;
});

check('a8 基线政策写在正文（记忆不是规矩）', () => {
  // 2026-12-07 踩过：基线政策只写在记忆 mem-20261206-16 里，AGENTS.md 还写着"必须重立"，
  // 结果同一天立了两个基线 tag。规矩必须落在会被读的那份文件里。
  const hasPolicy = /只在验收\s*\/?\s*发版点重立/.test(text) || /只在验收点重立/.test(text);
  assert(hasPolicy, 'AGENTS.md 里没有"基线只在验收/发版点重立"这条政策');
  assert(!/改观感必须重立/.test(text), 'AGENTS.md 还留着"改观感必须重立"的旧口径（与 2026-12-07 拍板冲突）');
  return '政策在正文，旧口径已清';
});

const ok = results.filter((r) => r.ok).length;
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
console.log(`\n${ok}/${results.length} 通过`);
if (ok !== results.length) process.exit(1);
