#!/usr/bin/env node
/**
 * Node 单元测试：区域地图“城市底稿”参数面板的源码守卫（2026-12-23）
 *
 * 背景：12-22 版把 extent:300 / seed:area.id 写死在“城市底稿”按钮回调里 —— 用户不能换规模、
 * 不能换种子。12-23 改成：按钮只开面板（城市半径 / 街巷间距 / 种子 + “换一个”），点“生成”才写入。
 *
 * 守四件事（读 AreaMap.vue 源码，纯静态、无 DOM）：
 *   1) 模板里有参数面板（area-citybase-panel，v-if 控开合）+ 三个参数控件齐全（extent / roadsep / seed）
 *   2) “城市底稿”按钮绑的是开面板（openCityBasePanel），不是直接生成
 *   3) generateCityDoc 的调用参数来自面板变量（seed / extent / roadSep），没有写死的 extent: 300
 *   4) 面板里的按钮都有可见文字、面板可见文字零工程术语
 * 另有负向探针：把 extent: 300 塞回 script、把按钮文字清空，都必须报红。
 *
 * 用法：node scripts/tests/unit/test_area_city_base_panel.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { parse } = require('@vue/compiler-sfc');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FILE = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'AreaMap.vue');
const SRC = fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
const parsed = parse(SRC, { filename: 'AreaMap.vue' });
const ast = parsed.descriptor.template && parsed.descriptor.template.ast;
const SCRIPT = (parsed.descriptor.scriptSetup && parsed.descriptor.scriptSetup.content) || '';

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const CJK = /[\u4e00-\u9fff]/;
const JARGON = [
  { label: 'provenance', re: /provenance/ },
  { label: '落库', re: /落库/ },
  { label: '单源', re: /单源/ },
  { label: '格距', re: /(?<!网)格距/ },
  { label: '回执', re: /回执/ },
  { label: '幂等', re: /幂等/ },
  { label: 'N3a', re: /N3a/ },
  { label: 'φ', re: /φ/ },
];

function attrName(prop) {
  const raw = prop && (prop.rawName || prop.name);
  if (!raw) return '';
  return typeof raw === 'string' ? raw : String(raw.content || '');
}
function attrValue(prop) {
  const v = prop && prop.value;
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && typeof v.content === 'string') return v.content;
  const exp = prop && prop.exp;
  if (exp && typeof exp.content === 'string') return exp.content;
  return '';
}
function attrOf(node, name) {
  for (const p of node.props || []) if (attrName(p) === name) return attrValue(p);
  return '';
}
function textOf(node) {
  if (!node) return '';
  if (node.type === 2) return node.content || '';
  if (node.type === 5) return '{{ }}';      // 插值：运行时就是文字
  if (node.type === 3) return '';
  let out = '';
  for (const ch of node.children || []) out += textOf(ch);
  return out;
}

function walk(n, visit) {
  if (!n || typeof n !== 'object') return;
  visit(n);
  for (const ch of n.children || []) walk(ch, visit);
}

const ALL = [];
if (ast) walk(ast, (n) => { if (n.type === 1) ALL.push(n); });

const byTestId = (id) => ALL.find((n) => attrOf(n, 'data-testid') === id) || null;

function checkPanel() {
  const panel = byTestId('area-citybase-panel');
  assert(panel, '模板里没有 data-testid="area-citybase-panel" 的参数面板');
  assert(attrOf(panel, 'v-if'), '面板应带 v-if 控开合（cityBaseOpen）');
  for (const id of ['area-citybase-extent', 'area-citybase-roadsep', 'area-citybase-seed',
    'area-citybase-dice', 'area-citybase-generate', 'area-citybase-cancel']) {
    assert(byTestId(id), `面板里缺控件 data-testid="${id}"`);
  }
  return '面板 + 6 个控件齐全';
}

function checkControls() {
  const ext = byTestId('area-citybase-extent');
  const sep = byTestId('area-citybase-roadsep');
  const seed = byTestId('area-citybase-seed');
  assert(attrOf(ext, 'type') === 'range', '城市半径应是滑杆（type=range）');
  assert(attrOf(sep, 'type') === 'range', '街巷间距应是滑杆（type=range）');
  assert(attrOf(seed, 'type') === 'text', '种子应是文本框（type=text）');
  assert(/cityBaseParams\.extent/.test(attrOf(ext, 'v-model.number') || attrOf(ext, 'v-model')), '半径滑杆应绑 cityBaseParams.extent');
  assert(/cityBaseParams\.roadSep/.test(attrOf(sep, 'v-model.number') || attrOf(sep, 'v-model')), '街距滑杆应绑 cityBaseParams.roadSep');
  assert(/cityBaseParams\.seed/.test(attrOf(seed, 'v-model')), '种子输入框应绑 cityBaseParams.seed');
  const dice = byTestId('area-citybase-dice');
  assert(CJK.test(textOf(dice)), '换种子按钮要有可见文字');
  assert(attrOf(dice, '@click') === 'rollCityBaseSeed', '换种子按钮应绑 rollCityBaseSeed');
  return '半径/街距/种子 三控件绑定正确';
}

function checkButtonWiring() {
  const btn = byTestId('area-city-base');
  assert(btn, '找不到“城市底稿”按钮');
  const click = attrOf(btn, '@click') || attrOf(btn, 'v-on:click');
  assert(click === 'openCityBasePanel', `“城市底稿”按钮应开面板（openCityBasePanel），现在是“${click}”`);
  const gen = byTestId('area-citybase-generate');
  assert(attrOf(gen, '@click') === 'applyCityBase', '“生成”按钮应绑 applyCityBase');
  return '按钮开面板 / 面板按钮生成';
}

/** 取 generateCityDoc({...}) 的实参文本（单层对象字面量，无嵌套花括号） */
function genCallArgs(script) {
  const m = script.match(/generateCityDoc\(\{([\s\S]*?)\}\)/);
  assert(m, 'script 里没找到 generateCityDoc({...}) 调用');
  return m[1];
}

function checkNoHardcodedParams(script = SCRIPT) {
  const args = genCallArgs(script);
  assert(/\bextent\b/.test(args) && !/extent\s*:\s*\d+/.test(args), 'generateCityDoc 的 extent 应来自参数变量，不应写死数字');
  assert(/\broadSep\b/.test(args) && !/roadSep\s*:\s*\d+/.test(args), 'generateCityDoc 的 roadSep 应来自参数变量，不应写死数字');
  assert(/\bseed\b/.test(args) && !/seed\s*:\s*['"`]/.test(args), 'generateCityDoc 的 seed 应来自参数变量，不应写死字符串/表达式');
  assert(/CITY_BASE_DEFAULT_EXTENT\s*=\s*300/.test(script), '默认半径常量（300）应显式声明');
  assert(/CITY_BASE_DEFAULT_ROADSEP\s*=\s*60/.test(script), '默认街距常量（60）应显式声明');
  return '参数来自面板变量（默认值走常量）';
}

function panelButtons() {
  const panel = byTestId('area-citybase-panel');
  if (!panel) return [];
  const out = [];
  // 2026-12-29 UI 迁移：模板按钮统一走基座组件 <Button>（渲染仍是 <button>）
  walk(panel, (n) => { if (n.type === 1 && String(n.tag).toLowerCase() === 'button') out.push({ text: textOf(n).replace(/\s+/g, ' ').trim() }); });
  return out;
}

function panelTexts() {
  const panel = byTestId('area-citybase-panel');
  if (!panel) return [];
  const out = [];
  const w = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 2) { const t = String(n.content || '').trim(); if (t) out.push(t); }
    if (n.type === 1) {
      for (const a of ['title', 'placeholder']) {
        const v = attrOf(n, a);
        if (v && v.trim()) out.push(v.trim());
      }
    }
    for (const ch of n.children || []) w(ch);
  };
  w(panel);
  return out;
}

function checkPanelButtons(buttons = panelButtons()) {
  assert(buttons.length >= 4, '面板按钮数不对：' + buttons.length);
  const bad = buttons.filter((b) => !CJK.test(b.text) && !b.text.includes('{{') && b.text !== '×');
  assert(bad.length === 0, '面板里有没名字的按钮：' + bad.map((b) => '“' + b.text + '”').join(' | '));
  return buttons.length + ' 个按钮都有名字';
}

function checkPanelJargon(texts = panelTexts()) {
  const bad = texts.filter((s) => JARGON.some((w) => w.re.test(s)));
  assert(bad.length === 0, '面板文案里有工程术语：' + bad.slice(0, 4).join(' | '));
  return texts.length + ' 处可见文字，0 命中';
}

check('① 面板存在且控件齐全', checkPanel);
check('② 三个参数控件绑定正确（半径/街距滑杆 + 种子文本框 + 换一个）', checkControls);
check('③ “城市底稿”按钮开面板；面板“生成”按钮调 applyCityBase', checkButtonWiring);
check('④ generateCityDoc 参数来自面板变量，无写死的 extent:300 / seed 字符串', checkNoHardcodedParams);
check('⑤ 面板按钮都有可见文字', checkPanelButtons);
check('⑥ 面板可见文字零工程术语', checkPanelJargon);

check('负向探针：写死 extent: 300 / seed 字符串必须报红；清空按钮文字必须报红', () => {
  const oldArgs = "extent: 300,\n      seed: String(area.id || area.name || 'city'),";
  const fakeOld = 'function applyCityBase() { const doc = generateCityDoc({' + oldArgs + '}); }';
  let a = false;
  try { checkNoHardcodedParams(fakeOld); } catch (_) { a = true; }
  assert(a, '负向探针没抓住写死的 extent: 300');

  let b = false;
  try { checkPanelButtons([{ text: '' }]); } catch (_) { b = true; }
  assert(b, '负向探针没抓住空按钮');

  let c = false;
  try { checkPanelJargon(['生成后落库']); } catch (_) { c = true; }
  assert(c, '负向探针没抓住工程术语');
  return '三条都抓住了';
});

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? '✅ ' : '❌ ') + r.name + (r.detail ? ' — ' + r.detail : ''));
console.log(`\n${results.length - bad.length}/${results.length} 通过`);
process.exit(bad.length === 0 ? 0 : 1);
