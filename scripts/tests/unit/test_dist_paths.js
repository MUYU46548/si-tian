#!/usr/bin/env node
/**
 * Node 单测：打包产物的落点（2026-12-11 用户拍板，纠正 2026-11-08 的误读）
 *
 * 口径：仓库里就该有 `release/`，安装包放里面；**产物不提交、不推送**（`.gitignore` 里挡住 release 目录）。
 *   a1 默认产物目录 = <仓库根>/release，且被 .gitignore 挡住；
 *   a2 目录形状 = <root>/release；
 *   a3 `SITIAN_DIST_ROOT` 能覆盖（显式选择，优先级最高）；
 *   a4 npm 的 dist / dist:dir / dist:publish 都必须经过 `scripts/dist.mjs`（不许裸调 electron-builder）；
 *   a5 `scripts/dist.mjs` 确实把 `--config.directories.output=` 透传给 electron-builder；
 *   a6 反向探针：覆盖到别处时，a1 的等值判据确实会红（证明判据不是空转）。
 *
 * 用法：node scripts/tests/unit/test_dist_paths.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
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
function eq(a, b, label) {
  if (a !== b) throw new Error(`${label}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}

(async () => {
  const { resolveDistRoot, resolveDistDir, REPO_ROOT } = await import(
    pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'distPaths.mjs')).href
  );
  const saved = process.env.SITIAN_DIST_ROOT;
  const clean = () => { delete process.env.SITIAN_DIST_ROOT; };
  const restore = () => {
    if (saved === undefined) delete process.env.SITIAN_DIST_ROOT;
    else process.env.SITIAN_DIST_ROOT = saved;
  };

  check('a1 默认产物目录 = <仓库根>/release，且被 .gitignore 挡住', () => {
    clean();
    eq(REPO_ROOT, ROOT, 'REPO_ROOT');
    const dir = resolveDistDir();
    eq(dir, path.join(ROOT, 'release'), '默认目录');
    const lines = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8')
      .split(/\r?\n/).map((s) => s.trim());
    assert(lines.some((l) => l === 'release/' || l === 'release*/' || l === 'release*'),
      '.gitignore 没有挡住 release/（产物会被提交）');
    return dir;
  });

  check('a2 默认目录 = <root>/release', () => {
    clean();
    eq(resolveDistDir(), path.join(resolveDistRoot(), 'release'), '目录形状');
    return path.basename(resolveDistDir());
  });

  check('a3 SITIAN_DIST_ROOT 能覆盖（显式指到 build/dist-probe）', () => {
    process.env.SITIAN_DIST_ROOT = path.join(ROOT, 'build', 'dist-probe');
    const dir = resolveDistDir();
    eq(dir, path.join(ROOT, 'build', 'dist-probe', 'release'), '覆盖目录');
    restore();
    return dir;
  });

  check('a4 npm 的 dist* 脚本必须经过 scripts/dist.mjs', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    for (const k of ['dist', 'dist:dir', 'dist:publish']) {
      const cmd = String((pkg.scripts || {})[k] || '');
      assert(cmd.includes('node scripts/dist.mjs'),
        `${k} 没有走 scripts/dist.mjs（会再出现“裸调 electron-builder”）：${cmd}`);
      assert(!/(^|\s)electron-builder(\s|$)/.test(cmd.replace('node scripts/dist.mjs', '')),
        `${k} 里还留着裸 electron-builder 调用：${cmd}`);
    }
    return ['dist', 'dist:dir', 'dist:publish'].join(' / ');
  });

  check('a5 dist.mjs 真的把输出目录透传给 electron-builder', () => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'dist.mjs'), 'utf8');
    assert(src.includes('--config.directories.output='), '没有传 --config.directories.output');
    assert(src.includes('resolveDistDir'), '没有走 resolveDistDir（自己另算一遍 = 两份实现）');
    return 'ok';
  });

  check('a6 反向探针：覆盖到别处时，a1 的等值判据确实会红', () => {
    process.env.SITIAN_DIST_ROOT = path.join(ROOT, 'build', 'dist-probe');
    const dir = resolveDistDir();
    restore();
    assert(dir !== path.join(ROOT, 'release'), '探针失败：覆盖后仍等于默认目录');
    return '红得正确';
  });

  restore();
  const ok = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  —  ${r.detail}`);
  console.log(`\n${ok}/${results.length} 通过`);
  if (ok !== results.length) process.exit(1);
})();
