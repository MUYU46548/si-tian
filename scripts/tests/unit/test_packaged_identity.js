#!/usr/bin/env node
/**
 * test_packaged_identity.js — 安装包**产品身份**闸门（2026-12-02）。
 *
 * ## 为什么要有它（真实事故）
 * 2026-11-05 的提交 a709474 顺手把 `build.appId` 从 `com.rosawiki.sitian` 改成了
 * `com.sitian.app`。electron-builder 的 NSIS GUID = `UUID.v5(appId, ELECTRON_BUILDER_NS_UUID)`
 * （`app-builder-lib/out/targets/nsis/NsisTarget.js:157`），于是产品身份从
 * `8677DC54-214E-5F8A-A5A0-938F52F9EB4A` 变成 `C63E5918-3AA9-52F5-B646-1D5DE005118C`：
 *   · 0.5.1（appId 改之前装的，E:\Software\SiTian）与 0.5.22（改之后装的，C:\Program Files\sitian）
 *     在“应用和功能”里是两个产品；
 *   · 安装器（`assistedInstaller.nsh`）按 `HKLM\Software\<GUID>\InstallLocation` 找旧安装，
 *     GUID 一变就找不到 → 当全新安装落默认目录，**原路径覆盖更新失效**（用户实测）。
 *
 * 修法：`build.nsis.guid` 显式钉死为**旧版**的 GUID（= 用户原来那个安装目录 E:\Software\SiTian
 * 的那一份），以后 appId 怎么改都不动产品身份。这个值**一旦发布就不能再变**，
 * 否则每变一次就多一份并存安装。
 *
 * 判据：package.json 里必须显式写着这个常量；不许靠 appId 推导。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const CANONICAL_GUID = '8677DC54-214E-5F8A-A5A0-938F52F9EB4A';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

check('build.nsis.guid 显式存在（不靠 appId 推导）', () => {
  const g = pkg.build && pkg.build.nsis && pkg.build.nsis.guid;
  assert(!!g, 'build.nsis.guid 缺失 —— appId 一改产品身份就变，原路径覆盖更新会失效');
  return g;
});

check('GUID 等于已发布的规范值（一旦发布不许再改）', () => {
  const g = String((pkg.build.nsis || {}).guid || '');
  assert(g.toUpperCase() === CANONICAL_GUID,
    `nsis.guid = ${g}，期望 ${CANONICAL_GUID}（改了 = 又多一份并存安装）`);
  return g;
});

check('GUID 形如 UUID', () => {
  const g = String((pkg.build.nsis || {}).guid || '');
  assert(UUID_RE.test(g), `不像 UUID：${g}`);
  return 'ok';
});

check('负向探针：拿 appId 推导出的值必须与规范值不同（证明“显式钉死”真的生效）', () => {
  const { UUID } = require('builder-util-runtime');
  const ns = UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3');
  const derived = UUID.v5(pkg.build.appId, ns).toUpperCase();
  const pinned = String((pkg.build.nsis || {}).guid || '').toUpperCase();
  assert(derived !== pinned,
    `推出来的 GUID 与钉死值相同（${derived}）—— 这条负向探针失效：appId=${pkg.build.appId}`);
  return `appId→${derived.slice(0, 8)}… / pinned=${pinned.slice(0, 8)}…`;
});

let pass = 0;
for (const r of results) {
  console.log(`  ${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  if (r.ok) pass++;
}
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
