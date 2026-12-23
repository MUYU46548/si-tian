#!/usr/bin/env node
/**
 * Node 单元测试：区域地形底图不许画出格栅（2026-12-23）
 *
 * 事故：drawTerrainBase 逐格半透明 fillRect(c.x, c.y, c.size + 1, c.size + 1) + globalAlpha 0.85
 *   —— 接缝重叠 1 个世界单位叠两遍 alpha，整片地形亮出一张 14.4 单位的格栅
 *   （暮雨：“为什么如此多的网格？格栅可是万恶之源”）。同 CITY 原型 HANDOFF §6.30 的坑：
 *   半透明 fillRect 不许 step+1 重叠，低分辨率格要走「小图 → drawImage（双线性平滑）」。
 *
 * 静态守卫（读 AreaMap.vue 源码）：
 *   1) drawTerrainBase 里没有 c.size + 1 的逐格 fillRect
 *   2) 地形底图走 1 格 1px 离屏小图 + drawImage，并开 imageSmoothingEnabled
 *   3) 全局没有任何 fillRect(x, y, size + 1, size + 1) 的写法
 *   负向探针：把 c.size + 1 塞回去必须报红。
 *
 * 用法：node scripts/tests/unit/test_area_terrain_draw.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FILE = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'AreaMap.vue');
const SRC = fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 取 function drawTerrainBase 的函数体（到下一个顶层 `function ` 或 `let ` 为止） */
function terrainFn(src) {
  const m = src.match(/function drawTerrainBase\s*\([^)]*\)\s*\{([\s\S]*?)\n\}\n/);
  assert(m, '找不到 drawTerrainBase 函数体');
  return m[1];
}

const NO_OVERLAP = /fillRect\(\s*c\.x\s*,\s*c\.y\s*,\s*c\.size\s*\+\s*1\s*,\s*c\.size\s*\+\s*1\s*\)/;

function checkNoScale1Overlap(body = terrainFn(SRC)) {
  assert(!NO_OVERLAP.test(body), 'drawTerrainBase 里又有 c.size + 1 的逐格 fillRect（半透明重叠 = 格栅）');
  return '无 c.size + 1 重叠';
}
function checkTileDrawImage(body = terrainFn(SRC)) {
  assert(/drawImage\s*\(/.test(body), 'drawTerrainBase 应走离屏小图 drawImage');
  assert(/imageSmoothingEnabled\s*=\s*true/.test(body), 'drawTerrainBase 应开 imageSmoothingEnabled（双线性平滑）');
  assert(/off\.width\s*=\s*cols/.test(body) && /off\.height\s*=\s*rows/.test(body), '离屏小图应 1 格 1 像素（cols × rows）');
  return '离屏小图 → drawImage（平滑）';
}

check('① drawTerrainBase 不再逐格 c.size + 1 重叠', checkNoScale1Overlap);
check('② 地形底图走 1 格 1px 离屏小图 + drawImage + 平滑', checkTileDrawImage);
check('③ 全文件没有 fillRect(..., c.size + 1, c.size + 1) 的写法', () => {
  assert(!NO_OVERLAP.test(SRC), '文件里还有 c.size + 1 的 fillRect');
  return '无残留';
});
check('负向探针：塞回旧写法必须报红', () => {
  const fake = 'for (const c of r.cells) { ctx.fillStyle = c.color; ctx.fillRect(c.x, c.y, c.size + 1, c.size + 1); }';
  let a = false;
  try { checkNoScale1Overlap(fake); } catch (_) { a = true; }
  assert(a, '负向探针没抓住 c.size + 1 重叠');
  return '旧写法被抓住';
});

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? '✅ ' : '❌ ') + r.name + (r.detail ? ' — ' + r.detail : ''));
console.log(`\n${results.length - bad.length}/${results.length} 通过`);
process.exit(bad.length === 0 ? 0 : 1);
