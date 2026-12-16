#!/usr/bin/env node
/**
 * test_installer_license_encoding.js — 安装包许可证页中文编码闸门（2026-12-16）
 *
 * 为什么要有它（真实事故）：
 *   0.5.25 安装包在 NSIS“许可证协议”页把 `Copyright (c) 2026 暮雨` 显示成乱码。
 *   根因：根 `LICENSE` 是 UTF-8 无 BOM，NSIS Unicode 许可页按系统码页读无 BOM 文件。
 *   本机 fangcun 在 3331d90 用“LICENSE 加 UTF-8 BOM”修过同一故障。
 *
 * 判据：
 *   a1 根 LICENSE 前 3 字节 = UTF-8 BOM（EF BB BF）；
 *   a2 去掉 BOM 后按 UTF-8 解码含 `Copyright (c) 2026 暮雨`，且无 U+FFFD 替换符；
 *   a3 package.json 的 build.nsis.license 指向 LICENSE（没被换成别的文件）；
 *   a4 应用内副本 src/renderer/public/LICENSE.txt 无 BOM，且正文与根 LICENSE 去掉 BOM 后逐字节相同；
 *   a5 负向探针：同一个判据喂无 BOM 字节必须报错；且无 BOM 字节按系统码页（GBK）解码确实不含「暮雨」。
 *
 * 用法：node scripts/tests/unit/test_installer_license_encoding.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const LICENSE = path.join(ROOT, 'LICENSE');
const PUBLIC_COPY = path.join(ROOT, 'src', 'renderer', 'public', 'LICENSE.txt');
const BYTE_BOM = [0xef, 0xbb, 0xbf];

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
function hasUtf8Bom(buf) {
  return buf.length >= 3 && BYTE_BOM.every((v, i) => buf[i] === v);
}
function stripUtf8Bom(buf) {
  return hasUtf8Bom(buf) ? buf.subarray(3) : buf;
}

let licenseBuf = null;
let bodyBuf = null;
try {
  licenseBuf = fs.readFileSync(LICENSE);
  bodyBuf = stripUtf8Bom(licenseBuf);
} catch (e) {
  licenseBuf = null;
}

check('a1 根 LICENSE 带 UTF-8 BOM（NSIS 许可证页才按 UTF-8 读）', () => {
  assert(licenseBuf, '读不到 LICENSE');
  assert(hasUtf8Bom(licenseBuf),
    `LICENSE 前 3 字节 = ${[...licenseBuf.subarray(0, 3)].map((b) => b.toString(16)).join(' ')}，` +
    '不是 EF BB BF —— NSIS 会按系统码页读成乱码，安装包许可证页会复发');
  return 'EF BB BF';
});

check('a2 去掉 BOM 后 UTF-8 正文完整（含署名、无替换符）', () => {
  assert(bodyBuf, '读不到 LICENSE');
  const text = bodyBuf.toString('utf8');
  assert(text.includes('Copyright (c) 2026 暮雨'), '看不到版权行“Copyright (c) 2026 暮雨”');
  assert(!text.includes('\uFFFD'), '出现 U+FFFD 替换符 —— 文件不是合法 UTF-8');
  return 'MIT License / 暮雨';
});

check('a3 package.json build.nsis.license 指向 LICENSE', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lic = pkg.build && pkg.build.nsis && pkg.build.nsis.license;
  assert(lic === 'LICENSE', `build.nsis.license = ${JSON.stringify(lic)}，期望 "LICENSE"（闸门守的就是这份）`);
  return lic;
});

check('a4 应用内副本 LICENSE.txt 无 BOM 且正文与根 LICENSE 一致', () => {
  assert(bodyBuf, '读不到 LICENSE');
  const copy = fs.readFileSync(PUBLIC_COPY);
  assert(!hasUtf8Bom(copy), 'src/renderer/public/LICENSE.txt 带 BOM —— sync-license-files 应该已剥掉');
  assert(Buffer.compare(copy, bodyBuf) === 0, '应用内副本与根 LICENSE 正文不一致（先跑 prebuild / sync-license-files）');
  return `${copy.length} bytes`;
});

check('a5 负向探针：无 BOM 字节必须被判不合格，GBK 解码确实不含“暮雨”', () => {
  assert(licenseBuf, '读不到 LICENSE');
  const noBom = Buffer.from(bodyBuf);
  assert(!hasUtf8Bom(noBom), '负向探针失效：去掉 BOM 后仍然有 BOM');
  const gbk = new TextDecoder('gbk').decode(noBom);
  assert(!gbk.includes('暮雨'),
    '负向探针失效：无 BOM 按 GBK 解码居然还是“暮雨”（Node 的 GBK 解码器可能不对）');
  return '无 BOM → GBK 乱码（已证明闸门判据有区分力）';
});

let pass = 0;
for (const r of results) {
  console.log(`  ${r.ok ? '[OK]' : '[FAIL]'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  if (r.ok) pass++;
}
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
