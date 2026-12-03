#!/usr/bin/env node
/**
 * Node 单测：**世界生成器唯一**（2026-12-03 用户拍板："把 cells 作为唯一生成器"）
 *
 * 背景（事故）：产品里原先有两条"一键生成整个世界"的路 ——
 *   · `generateLandmass` + `batchSubdivide`（Voronoi 凸块铺底）
 *   · `generateCellsProvinces`（cells 格点 → 沿格生长 → 共享边链）
 * 两者都写 `baseMaps[key].terrain` 与剧本归属，但**形状/名字/势力/河**的口径完全不同；
 * 示例世界走了前者，于是"改了一整轮省界碎化，屏幕上还是凸细胞"（用户判为事故）。
 *
 * 判据：
 *   a1 世界级入口只有 `store.generateWorld`，它内部调 `generateCellsProvinces`
 *   a2 简易模式“一键生成”调 `generateWorld`，**不再**调 `generateLandmass`
 *   a3 `generateLandmass` 的调用点只允许在 `LandmassPanel.vue`（显式旧工具）里
 *   a4 反向探针：把简易模式那行换回 `generateLandmass`，a2 必须红（证明判据不是常量）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); } catch (e) {
    results.push({ name, ok: false, detail: (e && e.message) || String(e) });
  }
}
function assert(c, m) { if (!c) throw new Error(m); }

const STORE = 'src/renderer/src/store/geodataModules/scenarioEditing.js';
const PE = 'src/renderer/src/store/geodataModules/provinceEditing.js';
const SIMPLE = 'src/renderer/src/components/SimpleMode.vue';

/** 组件里调 store 的哪些生成函数（去注释后匹配，避免注释里提到也算） */
function callsOf(src, name) {
  const noComment = src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const re = new RegExp('\\.' + name + '\\s*\\(', 'g');
  return (noComment.match(re) || []).length;
}

check('a1 世界级入口只有一个：generateWorld → generateCellsProvinces', () => {
  const s = read(STORE);
  assert(/function generateWorld\(/.test(s), 'store 里没有 generateWorld');
  const m = s.slice(s.indexOf('function generateWorld('));
  const body = m.slice(0, m.indexOf('\n  }\n'));
  assert(/generateCellsProvinces\(/.test(body), 'generateWorld 没有调 generateCellsProvinces（可能又接回旧生成器）');
  assert(!/generateLandmass\(/.test(body), 'generateWorld 里调了 generateLandmass');
  assert(/\n\s{4}generateWorld,/.test(s), 'generateWorld 没有导出（组件调不到）');
  return 'generateWorld → generateCellsProvinces';
});

check('a2 简易模式“一键生成”走 generateWorld，不再走 generateLandmass', () => {
  const src = read(SIMPLE);
  assert(callsOf(src, 'generateWorld') >= 1, 'SimpleMode 没调 store.generateWorld');
  assert(callsOf(src, 'generateLandmass') === 0, 'SimpleMode 还在调 store.generateLandmass（世界生成没有被收敛）');
  return `generateWorld×${callsOf(src, 'generateWorld')} / generateLandmass×0`;
});

check('a3 全仓没有任何组件再调 generateLandmass（旧铺底口子已退）', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + '/' + ent.name;
      if (ent.isDirectory()) { if (!/node_modules|dist|build/.test(ent.name)) walk(rel); continue; }
      if (!/\.(vue|js)$/.test(ent.name)) continue;
      if (/store\/geodataModules\//.test(rel)) continue;      // store 内部（定义保留给局部重切）
      if (callsOf(read(rel), 'generateLandmass') > 0) offenders.push(rel);
    }
  };
  walk('src/renderer/src');
  assert(offenders.length === 0, `这些地方还在用旧世界生成器：${offenders.join(', ')}`);
  // 函数本体仍留在 store（"局部重切"将来要用），但**不许**再挂 UI 入口
  // 函数本体在 `provinceEditing.js`（铺底 + 地形推演的旧链路），不是在 scenarioEditing 里
  assert(/function generateLandmass\(/.test(read(PE)), 'store 里 generateLandmass 被整个删了 —— 若确认不要了，改本用例再删');
  return '0 个调用点（LandmassPanel 只出形状候选、不落库）';
});

check('a4 反向探针：把简易模式换回 generateLandmass → a2 必须红', () => {
  const src = read(SIMPLE).replace('.generateWorld(', '.generateLandmass(');
  const red = callsOf(src, 'generateLandmass') > 0 && callsOf(src, 'generateWorld') === 0;
  assert(red, '探针没变红 —— a2 的判据读不到调用');
  return '红得正确';
});

const ok = results.filter((r) => r.ok).length;
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
console.log(`\n${ok}/${results.length} 通过`);
if (ok !== results.length) process.exit(1);
