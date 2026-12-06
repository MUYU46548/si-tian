#!/usr/bin/env node
/**
 * install-git-hooks.mjs — 装/卸本仓的 git 钩子（2026-12-07）
 *
 * 为什么要装：`.githooks/pre-push` 是「推之前必须过分支真身闸」的那一下；
 * 它只在你把 `core.hooksPath` 指过来之后才生效。默认不自动改你的 git 配置 —— 这里要你显式跑一次。
 *
 * 用法：
 *   node scripts/install-git-hooks.mjs            # 装（core.hooksPath = .githooks）
 *   node scripts/install-git-hooks.mjs --uninstall # 卸（--unset core.hooksPath）
 */
import { execFileSync } from 'node:child_process';

const uninstall = process.argv.includes('--uninstall');
try {
  if (uninstall) {
    execFileSync('git', ['config', '--unset', 'core.hooksPath'], { stdio: 'ignore' });
    console.log('已卸载：core.hooksPath 已移除（本仓推送不再过闸）');
  } else {
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
    const now = execFileSync('git', ['config', 'core.hooksPath'], { encoding: 'utf8' }).trim();
    console.log(`已安装：core.hooksPath = ${now}`);
    console.log('生效点：git push 时自动跑 scripts/check-branch-state.mjs --publish');
  }
} catch (e) {
  console.error('失败：', e && e.message);
  process.exit(1);
}
