#!/usr/bin/env node
/**
 * audit-third-party.js — 生成随包分发的第三方许可证清单（2026-11-29）。
 *
 * 为什么要有它：`build.files` 把 node_modules 整棵依赖树打进安装包，
 * 而 `版权与许可证.md` 只列了直接依赖。版权合规要求**随包**带上每个组件的版权行与许可证。
 *
 * 口径：
 *   · 数据源 = `package-lock.json` 的 `packages`（含 dev，因为 dist 也打包了 reka-ui 等 UI 依赖）；
 *   · 每个包读 `package.json` 的 license + LICENSE/COPYING 里的版权行；
 *   · 标准许可证（MIT/ISC/Apache-2.0/BSD-2/BSD-3）正文只印一次，版权行在表里逐包列；
 *   · 其它许可证把该包的 LICENSE 原文附在末尾；
 *   · Electron/Chromium 的许可文件由 Electron 运行时自带（LICENSES.chromium.html），单独说明。
 *
 * 产物：`src/renderer/public/THIRD_PARTY_LICENSES.txt`（Vite public → dist 根）。
 * 用法：`node scripts/audit-third-party.js`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'src', 'renderer', 'public', 'THIRD_PARTY_LICENSES.txt');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const packages = lock.packages || {};

const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING', 'COPYING.md', 'LICENCE'];
const STD = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD']);

function readLicense(dir) {
  for (const f of LICENSE_FILES) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) {
      try { return fs.readFileSync(p, 'utf8'); } catch { return ''; }
    }
  }
  return '';
}

function copyrightOf(text) {
  const m = String(text || '').match(/copyright[^\n]{0,240}/i);
  return m ? m[0].replace(/\s+/g, ' ').trim() : '';
}

function licenseName(pkg, info) {
  const l = pkg.license ?? info.license;
  if (typeof l === 'string' && l.trim()) return l.trim();
  if (l && typeof l === 'object' && l.type) return l.type;
  return 'UNKNOWN';
}

const rows = [];
const seen = new Set();
for (const [key, info] of Object.entries(packages)) {
  if (!key.startsWith('node_modules/')) continue;
  const name = key.slice('node_modules/'.length);
  const dir = path.join(ROOT, key);
  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) continue;
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch { continue; }
  const id = `${name}@${pkg.version || info.version || '?'}`;
  if (seen.has(id)) continue;
  seen.add(id);
  const licText = readLicense(dir);
  rows.push({
    name,
    version: pkg.version || info.version || '',
    license: licenseName(pkg, info),
    copyright: copyrightOf(licText) || (typeof pkg.author === 'string' ? pkg.author : (pkg.author && pkg.author.name) || ''),
    licText,
  });
}
rows.sort((a, b) => (a.name + a.version).localeCompare(b.name + b.version));

const stdTexts = new Map();
for (const r of rows) {
  if (!STD.has(r.license) || !r.licText) continue;
  // 同一许可证只印一次正文；版权行已经在表里逐包列出
  if (!stdTexts.has(r.license)) stdTexts.set(r.license, r.licText);
}
const otherTexts = new Map();
for (const r of rows) {
  if (STD.has(r.license) || !r.licText || r.license === 'UNKNOWN') continue;
  if (!otherTexts.has(r.license)) otherTexts.set(r.license, r.licText);
}

const pad = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(n));
const lines = [];
lines.push('SiTian — Third-Party Licenses（随包分发的第三方许可证清单）');
lines.push('='.repeat(72));
lines.push('');
lines.push(`生成时间：${new Date().toISOString()}`);
lines.push(`包数量：${rows.length}（含 dev —— dist 打包了 reka-ui / clsx / tailwind-merge / cva 等 UI 依赖）`);
lines.push('');
lines.push('Electron 的 Chromium 许可证随 Electron 运行时自带：');
lines.push('  LICENSES.chromium.html（应用根目录，Electron/Chromium 的 BSD 类许可全文）');
lines.push('  LICENSE（Electron 自身的 MIT 许可）');
lines.push('');
lines.push('组件清单（名称 @ 版本 / 许可证 / 版权行）');
lines.push('-'.repeat(72));
for (const r of rows) {
  lines.push(`${r.name}@${r.version}  [${r.license}]`);
  if (r.copyright) lines.push(`    ${r.copyright}`);
}
lines.push('');
lines.push('标准许可证全文');
lines.push('='.repeat(72));
for (const { license, text } of stdTexts.values()) {
  lines.push('');
  lines.push(`--- ${license} ---`);
  lines.push(String(text).trim());
  lines.push('');
}
if (otherTexts.size) {
  lines.push('');
  lines.push('其它许可证全文');
  lines.push('='.repeat(72));
  for (const [license, text] of otherTexts) {
    lines.push('');
    lines.push(`--- ${license} ---`);
    lines.push(text.trim());
    lines.push('');
  }
}
fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
console.log(`wrote ${OUT}`);
console.log(`packages=${rows.length} stdTexts=${stdTexts.size} otherTexts=${otherTexts.size} bytes=${fs.statSync(OUT).size}`);
