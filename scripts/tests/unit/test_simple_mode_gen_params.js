#!/usr/bin/env node
/**
 * Node 单元测试：简易模式“一键生成”的数量参数不再写死（2026-12-23）
 *
 * 用户口径：“生成器参数尽量全部暴露……有默认值保证点一下能出图就行”。
 * 简易模式原来写死 provinces:360 / polities:14；现在改成两个可调输入（默认仍 360/14），
 * 走同一个 store.generateWorld（唯一世界生成口）。
 * 判据（源码契约，与 test_simple_mode_contract 同口径）：
 *   s1 两个输入存在（data-testid / 默认值 360 与 14）；busy 时禁用；
 *   s2 generateWorld 的 provinces/polities 取自 clampGenCount(genProvinces/genPolities 值, …)，
 *      不再出现字面量 provinces: 360 / polities: 14；
 *   s3 clampGenCount 夹取 + 非法输入回落默认（源码形态）。
 * 用法：node scripts/tests/unit/test_simple_mode_gen_params.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SFC = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'SimpleMode.vue');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const src = fs.readFileSync(SFC, 'utf8').replace(/\r\n/g, '\n');
const code = src
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

check('s1 输入与默认值：省数 360 / 势力数 14，busy 时禁用', () => {
  assert(/const genProvinces = ref\(360\)/.test(src), 'genProvinces 默认不是 360');
  assert(/const genPolities = ref\(14\)/.test(src), 'genPolities 默认不是 14');
  assert(/data-testid="simple-gen-provinces"/.test(src), '缺 simple-gen-provinces 输入');
  assert(/data-testid="simple-gen-polities"/.test(src), '缺 simple-gen-polities 输入');
  assert(/v-model\.number="genProvinces"/.test(src) && /v-model\.number="genPolities"/.test(src), '输入没绑到两个参数');
  assert(/:disabled="!!busy"/.test(src), '输入没在生成中禁用');
  assert(/省数/.test(src) && /势力数/.test(src), '缺可见标签');
  return '省数 360 / 势力数 14（默认不变）';
});

check('s2 generateWorld 读的是这两个参数，不再写死字面量', () => {
  const call = code.slice(code.indexOf('store.generateWorld('), code.indexOf('onProgress', code.indexOf('store.generateWorld(')));
  assert(call.length > 20, '找不到 store.generateWorld 调用');
  assert(/provinces:\s*clampGenCount\(genProvinces\.value,\s*60,\s*3000,\s*360\)/.test(call),
    'generateWorld.provinces 没走 clampGenCount(genProvinces, 60, 3000, 360)');
  assert(/polities:\s*clampGenCount\(genPolities\.value,\s*2,\s*300,\s*14\)/.test(call),
    'generateWorld.polities 没走 clampGenCount(genPolities, 2, 300, 14)');
  assert(!/provinces:\s*360\s*,/.test(code), '还有字面量 provinces: 360');
  assert(!/polities:\s*14\s*,/.test(code), '还有字面量 polities: 14');
  return 'clampGenCount(genProvinces,60,3000,360) / (genPolities,2,300,14)';
});

check('s3 clampGenCount：取整 / 夹取 / 非法回落', () => {
  const m = /function clampGenCount\(([^)]*)\)\s*\{([\s\S]*?)\n\}/.exec(src);
  assert(m, '找不到 clampGenCount');
  const body = m[2];
  assert(/Math\.round\(Number\(v\)\)/.test(body), '没有取整（会产生小数省数）');
  assert(/Number\.isFinite\(n\)\s*\?\s*fallback/.test(body) || /if \(!Number\.isFinite\(n\)\) return fallback/.test(body),
    '非法输入没回落默认值');
  assert(/Math\.max\(min,\s*Math\.min\(max,\s*n\)\)/.test(body), '没有夹到 [min,max]');
  return 'round + isFinite 回落 + 夹取齐';
});

check('s4 世界生成仍只走 generateWorld（唯一世界级入口）', () => {
  assert(/store\.generateWorld\(/.test(code), '没有 store.generateWorld');
  assert(!/store\.generateLandmass\(/.test(code), '又调回 store.generateLandmass 了');
  assert(!/store\.generateCellsProvinces\(/.test(code), '绕过 generateWorld 直接调 generateCellsProvinces');
  return 'generateWorld ×1（唯一入口）';
});

let fail = 0;
for (const r of results) {
  if (r.ok) console.log(`✓ ${r.name}  —— ${r.detail}`);
  else { fail += 1; console.log(`✗ ${r.name}  —— ${r.detail}`); }
}
console.log(`\n=== 简易模式生成数量参数 ${results.length - fail}/${results.length} 通过 ===`);
process.exit(fail ? 1 : 0);
