#!/usr/bin/env node
/**
 * Node 单元测试：司天 UI 基座（2026-12-27）
 *
 * 依据：用户 2026-12-27“UI 基建不搞好后面做编辑器必乱”“现在就开始进行”；
 *       S-02（Tailwind utilities-only + shadcn-vue 源码组件）、S-12（界面纪律）。
 * 判据：
 *   u1 tailwind.css 的 --ui-* 换成司天色板（dark/light），含 field/success/warning/info/字体；
 *      不再残留 GitHub 蓝（#58a6ff）；正文对比度 ≥ 4.5
 *   u2 tailwind.config.js 映射 field/success/warning/info + fontFamily → var(--ui-*)
 *   u3 components/ui 基座：Input / Tabs / Button 新尺寸；只用语义 token，无硬编码 hex；
 *      Tabs 基于 reka-ui（S-02）
 *   u4 样板间 ScenarioLineagePanel：只用 token（无 hex / 无 10–11px 正文）、使用基座控件、
 *      保留全部接线 testid 与 note 编辑契约
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const R = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const results = [];
function check(name, fn) {
  try {
    results.push({ name, ok: true, detail: fn() || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function themeBlock(css, theme) {
  const m = css.match(new RegExp('\\.' + theme + '\\s*\\{([\\s\\S]*?)\\n\\}'));
  assert(m, `tailwind.css 找不到 .${theme} 块`);
  return m[1];
}
function themeTokens(css, theme) {
  const block = themeBlock(css, theme);
  const out = {};
  for (const m of block.matchAll(/--ui-([\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
function luminance(hex) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const la = luminance(a); const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

check('u1 tailwind.css：司天墨青+黄铜色板（dark/light）与对比度', () => {
  const css = R('src/renderer/src/assets/tailwind.css');
  const dark = themeTokens(css, 'theme-dark');
  const light = themeTokens(css, 'theme-light');
  for (const [name, t] of [['dark', dark], ['light', light]]) {
    for (const k of ['background', 'card', 'foreground', 'muted', 'muted-foreground', 'border', 'input',
      'primary', 'primary-foreground', 'ring', 'field', 'success', 'warning', 'info',
      'font-sans', 'font-serif', 'border-soft', 'row-hover', 'row-explicit']) {
      assert(t[k], `${name} 缺 --ui-${k}`);
    }
    assert(/^#[0-9a-fA-F]{6}$/.test(t.primary), `${name} --ui-primary 应为 hex`);
    assert(t.primary.toLowerCase() !== '#58a6ff', `${name} 还是 GitHub 蓝 #58a6ff`);
    assert(!/github/i.test(t.font || ''), '不应依赖远程字体');
  }
  const pairs = [
    ['foreground', 'background'], ['card-foreground', 'card'], ['muted-foreground', 'card'],
    ['muted-foreground', 'muted'], ['primary', 'card'], ['primary-foreground', 'primary'],
    ['destructive-foreground', 'destructive'], ['success', 'card'], ['warning', 'card'], ['info', 'card'],
  ];
  const lows = [];
  for (const [name, t] of [['dark', dark], ['light', light]]) {
    for (const [a, b] of pairs) {
      if (!t[a] || !t[b]) continue;
      if (!/^#[0-9a-fA-F]{6}$/.test(t[a]) || !/^#[0-9a-fA-F]{6}$/.test(t[b])) continue;
      const c = contrast(t[a], t[b]);
      if (c < 4.5) lows.push(`${name} ${a} on ${b} = ${c.toFixed(2)}`);
    }
  }
  assert(!lows.length, `对比度低于 4.5: ${lows.join(' / ')}`);
  return `dark primary=${dark.primary} / light primary=${light.primary}；10 组对比度 ≥4.5`;
});

check('u2 tailwind.config.js 映射新语义色与字体 token', () => {
  const cfg = R('tailwind.config.js');
  for (const k of ['field', 'success', 'warning', 'info']) {
    assert(new RegExp(k + ":\\s*'var\\(--ui-" + k + "\\)'").test(cfg), `缺 ${k} → var(--ui-${k})`);
  }
  assert(/fontFamily:\s*\{[\s\S]*?sans:\s*\['var\(--ui-font-sans\)'\][\s\S]*?serif:\s*\['var\(--ui-font-serif\)'\]/.test(cfg),
    'fontFamily 没接到 --ui-font-* 变量');
  assert(/preflight:\s*false/.test(cfg), 'preflight=false 被动了（S-02 铁律）');
  return 'field/success/warning/info + fontFamily 已接 token；preflight 仍关';
});

check('u3 基座控件：Input / Tabs（reka-ui）/ Button xs+icon-sm，无硬编码 hex', () => {
  const files = [
    'src/renderer/src/components/ui/input/Input.vue',
    'src/renderer/src/components/ui/input/index.js',
    'src/renderer/src/components/ui/tabs/Tabs.vue',
    'src/renderer/src/components/ui/tabs/TabsList.vue',
    'src/renderer/src/components/ui/tabs/TabsTrigger.vue',
    'src/renderer/src/components/ui/tabs/TabsContent.vue',
    'src/renderer/src/components/ui/tabs/index.js',
  ];
  for (const f of files) assert(fs.existsSync(path.join(ROOT, f)), `缺基座文件 ${f}`);
  const input = R(files[0]);
  assert(/from 'reka-ui'/.test(input) && /Primitive/.test(input), 'Input 没用 reka-ui Primitive（S-02）');
  assert(/bg-field/.test(input) && /text-foreground/.test(input) && /focus-visible:ring-2/.test(input),
    'Input 没用 token / 焦点环');
  const tabs = R(files[2]) + R(files[3]) + R(files[4]);
  assert(/TabsRoot/.test(R(files[2])) && /TabsTrigger/.test(R(files[4])) && /from 'reka-ui'/.test(tabs),
    'Tabs 没基于 reka-ui（S-02）');
  const btn = R('src/renderer/src/components/ui/button/Button.vue');
  assert(/xs:\s*'h-7/.test(btn) && /'icon-sm':\s*'h-8 w-8/.test(btn), 'Button 缺 xs / icon-sm（≥28px 点击区）');
  assert(/border-0 bg-transparent/.test(btn), 'Button 基类没清 UA 边框/底色（preflight 关闭时 ghost 会变灰按钮）');
  assert(/bg-transparent/.test(R(files[4])) && /border-t-0/.test(R(files[4])),
    'TabsTrigger 没清 UA 底色 / 上边框（会出现灰底与整圈边框）');
  for (const f of [...files, 'src/renderer/src/components/ui/button/Button.vue']) {
    const src = R(f);
    assert(!/#[0-9a-fA-F]{3,8}\b/.test(src), `${f} 含硬编码 hex 颜色`);
  }
  return 'Input / Tabs / Button 基座在位且无 hex';
});

check('u4 样板间 ScenarioLineagePanel：只用 token + 基座控件 + 保留全部接线', () => {
  const src = R('src/renderer/src/components/ScenarioLineagePanel.vue');
  assert(/from '\.\/ui\/button'/.test(src) && /from '\.\/ui\/input'/.test(src) && /from '\.\/ui\/tabs'/.test(src),
    '样板间没 import 基座控件 Button/Input/Tabs');
  assert(!/#[0-9a-fA-F]{3,8}\b/.test(src), '样板间仍有硬编码 hex 色值');
  assert(!/font-size:\s*(9|10|11)px/.test(src), '样板间仍有 9–11px 小字');
  assert(/font-family:\s*var\(--ui-font-serif\)/.test(src), '标题没有用 --ui-font-serif（司天身份）');
  assert(/var\(--ui-primary\)/.test(src) && /var\(--ui-border\)/.test(src), '样板间未使用语义 token');
  assert(/<Button[\s\S]{0,200}class="slp-x/.test(src), '关闭键不再是 Button.slp-x（test_43 契约）');
  assert(/<Tabs[\s\S]{0,400}slp-tab-years/.test(src) && /data-testid="slp-tab-chronicle"/.test(src),
    'Tabs 接线 / testid 丢失');
  assert(/<Input[\s\S]{0,900}slp-cynote-/.test(src) && /@change="onNoteChange\(r, \$event\)"/.test(src),
    '原因输入框 / onNoteChange 接线丢失');
  for (const hook of [
    'lineage-panel', 'slp-x', 'slp-tab-lineage', 'slp-tab-years', 'slp-tab-chronicle', 'slp-succ-',
    'slp-cy-stat', 'slp-cy-bulk-input', 'slp-cy-bulk-month', 'slp-cy-bulk-day', 'slp-cy-bulk-set',
    'slp-cy-bulk-snap', 'slp-cy-bulk-clear', 'slp-cy-', 'slp-cym-', 'slp-cyd-', 'slp-cywarn-',
    'slp-cyonly-', 'slp-cymulti-', 'slp-cyeff-', 'slp-cynote-', 'slp-cyclear-', 'slp-chronicle-body',
    'slp-chron-era', 'slp-chron-count', 'slp-chron-export', 'slp-chron-export-msg', 'slp-chron-empty',
    'slp-chron-table', 'slp-chron-row-', 'slp-chron-jump-',
  ]) assert(src.includes(hook), `样板间丢了契约 ${hook}`);
  for (const cls of ['.slp-era', '.slp-table', '.slp-note']) {
    assert(src.includes(cls), `样板间丢了样式类 ${cls}`);
  }
  assert(!/<button[\s>]/.test(src.replace(/<Button/g, '')), '样板间仍残留原生裸 button（除基座 Button）');
  return '基座控件已用上；30+ testid / 3 类契约保留；无 hex / 无小字 / 无裸 button';
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exitCode = 1;
