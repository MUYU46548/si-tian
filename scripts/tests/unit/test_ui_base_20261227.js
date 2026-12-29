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
  assert(/border-solid/.test(btn), 'Button 基类缺 border-solid（preflight 关闭时 computed border-style 仍是 UA 的 outset → test_57 判成默认按钮）');
  assert(/bg-transparent/.test(R(files[4])) && /border-t-0/.test(R(files[4])),
    'TabsTrigger 没清 UA 底色 / 上边框（会出现灰底与整圈边框）');
  for (const f of [...files, 'src/renderer/src/components/ui/button/Button.vue']) {
    const src = R(f);
    assert(!/#[0-9a-fA-F]{3,8}\b/.test(src), `${f} 含硬编码 hex 颜色`);
  }
  // preflight 关闭 ⇒ Tailwind 的 --tw-ring-* / --tw-shadow 默认值不在 base 层里；
  // 缺了它们 `focus-visible:ring-2` 编译出的 box-shadow 引用未定义变量 → 焦点环不可见。
  const baseCss = R('src/renderer/src/assets/tailwind.css');
  for (const k of ['--tw-ring-inset', '--tw-ring-offset-width', '--tw-ring-offset-color',
    '--tw-ring-color', '--tw-shadow', '--tw-shadow-colored']) {
    assert(baseCss.includes(k + ':'), `tailwind.css 缺 ${k} 默认值（焦点环会失效）`);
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

check('u5 真实页面迁移：ScenarioListPanel + ScenarioGroupOverview 只用 token / 基座 / 四档字号', () => {
  const panel = R('src/renderer/src/scenario/panels/ScenarioListPanel.vue');
  const overview = R('src/renderer/src/components/ScenarioGroupOverview.vue');
  for (const [name, src] of [['ScenarioListPanel', panel], ['ScenarioGroupOverview', overview]]) {
    assert(!/#[0-9a-fA-F]{3,8}\b/.test(src), `${name} 仍有硬编码 hex 色值`);
    assert(/var\(--ui-primary\)/.test(src) && /var\(--ui-border/.test(src), `${name} 未使用语义 token`);
    assert(!/<button[\s>]/.test(src), `${name} 仍残留原生裸 button（动作按钮应走基座 Button）`);
    const sizes = [...src.matchAll(/font-size:\s*(\d+)px/g)].map((m) => Number(m[1]));
    const bad = sizes.filter((n) => ![12, 13, 15, 20].includes(n));
    assert(!bad.length, `${name} 出现第四档以外的字号：${bad.join('/')}px`);
    assert(!/outline:\s*none/.test(src), `${name} 禁用了焦点描边`);
  }
  assert(/from '\.\.\/\.\.\/components\/ui\/button'/.test(panel), 'ScenarioListPanel 没 import 基座 Button');
  assert(/font-family:\s*var\(--ui-font-serif\)/.test(panel), 'ScenarioListPanel 面板标题没有用 --ui-font-serif');
  assert(/from '\.\/ui\/button'/.test(overview), 'ScenarioGroupOverview 没 import 基座 Button');
  for (const hook of [
    'scenario-list-panel', 'slp-picker', 'slp-toggle', 'scenario-group-bar', 'scenario-group-switch',
    'scenario-group-manage', 'scenario-group-overview', 'slp-empty', 'slp-next-era', 'slp-manage',
  ]) assert(panel.includes(hook), `ScenarioListPanel 丢了契约 ${hook}`);
  for (const cls of ['.scenario-list-panel', '.slp-list', '.slp-item', '.slp-name', '.slp-next-era {']) {
    assert(panel.includes(cls), `ScenarioListPanel 丢了样式类 ${cls}`);
  }
  assert(/:disabled="readOnly \|\| !selectedId"/.test(panel) && /@click="\$emit\('nextEra', selectedId\)"/.test(panel),
    'ScenarioListPanel 丢了 nextEra 禁用 / 事件接线');
  assert(panel.includes('defineEmits([\'picker\', \'select\', \'switchGroup\', \'manage\', \'nextEra\', \'msg\'])'),
    'ScenarioListPanel 丢了 emit 名单');
  for (const hook of ['scenario-overview', 'scenario-overview-switch-', 'scenario-overview-item-', '.sgo-cur', '.sgo-group']) {
    assert(overview.includes(hook), `ScenarioGroupOverview 丢了契约 ${hook}`);
  }
  assert(/if \(!s\.readonly\)/.test(overview) && /emit\('msg'/.test(overview), 'ScenarioGroupOverview 丢了只读边界');
  return '两文件：无 hex / 仅 12·13·15·20px / 全走 Button 基座；面板与总览契约保留';
});

// 迁移批次的统一文件扫描（u6 与 --scan 共用同一份规则，避免两套判据）：
// 0 hex / 0 rgb / 0 9–11px / 仅 12·13·15·20 / 0 旧主题变量 / 0 裸 <button>。
function scanMigratedUi(vueFiles, cssFiles) {
  const LEGACY_VAR_FORBIDDEN = /var\(--(?:text-|panel-|accent|btn-|input-|separator|app-bg|map-|space-|z-|panel-glass)/;
  const bad = [];
  for (const f of vueFiles) {
    if (!fs.existsSync(path.join(ROOT, f))) { bad.push(`${f} 缺文件`); continue; }
    const src = R(f);
    const styles = [...src.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
    const tpl = (src.match(/<template>([\s\S]*)<\/template>/) || [null, src])[1];
    if (/#[0-9a-fA-F]{3,8}\b/.test(styles)) bad.push(`${f} 样式里有硬编码 hex`);
    if (/rgba?\(/.test(styles)) bad.push(`${f} 样式里有 rgb()/rgba() 颜色字面量`);
    if (/font-size:\s*(9|10|11)(\.\d+)?px/.test(styles)) bad.push(`${f} 仍有 9–11px 小字`);
    for (const m of styles.matchAll(/font-size:\s*([0-9.]+)px/g)) {
      if (!['12', '13', '15', '20'].includes(m[1])) bad.push(`${f} 出现第四档外字号 ${m[1]}px`);
    }
    if (LEGACY_VAR_FORBIDDEN.test(styles)) bad.push(`${f} 样式里还有旧主题变量（--text-* / --panel-* 等）`);
    if (/<button[\s>]/.test(tpl)) bad.push(`${f} 仍有裸 <button>（应走基座 Button）`);
  }
  for (const f of cssFiles) {
    if (!fs.existsSync(path.join(ROOT, f))) { bad.push(`${f} 缺文件`); continue; }
    const src = R(f);
    if (/#[0-9a-fA-F]{3,8}\b/.test(src)) {
      // 只允许注释里的“历史说明”不含 hex；这里一律要求 0
      bad.push(`${f} 有硬编码 hex`);
    }
    if (/rgba?\(/.test(src)) bad.push(`${f} 有 rgb()/rgba() 颜色字面量`);
    if (/font-size:\s*(9|10|11)(\.\d+)?px/.test(src)) bad.push(`${f} 仍有 9–11px 小字`);
    for (const m of src.matchAll(/font-size:\s*([0-9.]+)px/g)) {
      if (!['12', '13', '15', '20'].includes(m[1])) bad.push(`${f} 出现第四档外字号 ${m[1]}px`);
    }
  }
  return bad;
}

check('u6 历史剧本全模块迁移：剩余页面 / 面板 / 浮层 / 工具条 / 主样式都只用 token + 四档字号 + 基座按钮', () => {
  const comp = 'src/renderer/src/components/';
  const panels = 'src/renderer/src/scenario/panels/';
  const vueFiles = [
    'ScenarioPicker.vue', 'ScenarioTimeline.vue', 'ScenarioSliceExport.vue', 'ScenarioMap.vue',
    'HistoryPanel.vue', 'PanelShell.vue', 'ReimportDialog.vue', 'TerrainLabelsPanel.vue',
    'DerivePanel.vue', 'VaultLoreSection.vue', 'EagleEye.vue', 'ZoomControls.vue', 'ContextMenu.vue',
    'DiplomacyPanel.vue', 'FmgPanel.vue', 'LandmassPanel.vue', 'TerrainGenPanel.vue',
  ].map((f) => comp + f).concat([
    panels + 'ScenarioManagerDialog.vue', panels + 'BasemapSourcePanel.vue', panels + 'BurgEditorPanel.vue',
    panels + 'LayerLockPanel.vue', panels + 'MarkerPropsPanel.vue', panels + 'ProvincePropsPanel.vue',
    panels + 'ScenarioListPanel.vue',
  ]);
  const toolbarDir = panels + 'toolbar';
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + '/' + e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.vue')) vueFiles.push(rel);
    }
  };
  walk(toolbarDir);
  const cssFiles = [comp + 'scenario-map.css', panels + 'props-panel.css'];
  const bad = scanMigratedUi(vueFiles, cssFiles);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  // 主视图外壳专项：Button 已接入、无裸 button、行数棘轮仍守住、外链样式仍在
  const mapSrc = R(comp + 'ScenarioMap.vue');
  assert(/import \{ Button \} from '\.\/ui\/button';/.test(mapSrc), 'ScenarioMap 没用基座 Button');
  assert(mapSrc.includes('<style scoped src="./scenario-map.css"></style>'), 'ScenarioMap 外链样式丢了');
  assert(mapSrc.split('\n').length <= 5762, 'ScenarioMap 超过 5762 行棘轮');
  assert(/\.scenario-toolbar :deep\(button\)/.test(R(comp + 'scenario-map.css')),
    'scenario-map.css 的工具条 :deep(button) 皮肤被删（m8 会红）');
  // 逐文件抽查契约（其余行为断言在既有用例）
  for (const f of ['ScenarioPicker.vue', 'DiplomacyPanel.vue', 'FmgPanel.vue', 'LandmassPanel.vue', 'TerrainGenPanel.vue']) {
    assert(/from '\.\/ui\/button'/.test(R(comp + f)), `${f} 没 import 基座 Button`);
  }
  for (const f of ['ScenarioManagerDialog.vue', 'BasemapSourcePanel.vue', 'BurgEditorPanel.vue', 'LayerLockPanel.vue']) {
    assert(/from '\.\.\/\.\.\/components\/ui\/button'/.test(R(panels + f)), `${f} 没 import 基座 Button`);
  }
  assert(/from '\.\.\/\.\.\/components\/ui\/button'/.test(R(panels + 'ProvincePropsPanel.vue')), 'ProvincePropsPanel 没 import Button');
  assert(/from '\.\.\/\.\.\/components\/ui\/button'/.test(R(panels + 'MarkerPropsPanel.vue')), 'MarkerPropsPanel 没 import Button');
  return `扫 ${vueFiles.length} 个 .vue + ${cssFiles.length} 个 css：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量`;
});

check('u7 旧 token 退场：App.vue 不再保留 .theme-* 旧映射（色源只剩 tailwind.css 的 --ui-*），模块页签用 --ui-primary', () => {
  const app = R('src/renderer/src/App.vue');
  const code = app.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert(!/\.theme-light\s*\{/.test(code), 'App.vue 仍有 .theme-light 块（旧 token 未退场）');
  assert(!/\.theme-dark\s*\{/.test(code), 'App.vue 仍有 .theme-dark 块（旧 token 未退场）');
  // 旧 token 定义必须全部退场（同一能力一份实现，色源只剩 tailwind.css 的 --ui-*）
  const expect = [
    'app-bg', 'toolbar-bg', 'toolbar-border', 'nav-bg', 'nav-border', 'btn-bg', 'btn-bg-hover',
    'text-primary', 'text-secondary', 'text-tertiary', 'accent', 'accent-bg', 'separator',
    'panel-bg', 'panel-border', 'panel-header-bg', 'input-bg', 'input-border',
    'map-bg', 'map-header-bg', 'map-header-border', 'map-btn-bg', 'map-btn-border', 'map-btn-hover',
    'map-btn-text', 'map-text-heading', 'map-text-hint', 'map-accent-green', 'map-accent-green-bg',
    'map-accent-green-border', 'map-accent-blue', 'map-filter-border',
    'planet-bg', 'planet-header-bg', 'planet-header-border', 'planet-text', 'planet-text-secondary',
    'planet-text-link', 'planet-btn-bg', 'planet-btn-border', 'planet-btn-hover',
    'planet-btn-active-bg', 'planet-btn-active-border', 'planet-editor-bg', 'planet-editor-border',
    'planet-input-bg', 'planet-input-border', 'planet-input-focus', 'planet-tag-bg', 'planet-tag-border',
    'panel-glass', 'panel-glass-strong', 'panel-glass-soft',
  ];
  const left = [];
  for (const k of expect) {
    if (new RegExp('--' + k + '\\s*:').test(code)) left.push(k);
  }
  assert(!left.length, `App.vue 里旧 token 定义还在：${left.join(' / ')}`);
  // 当前模块页签：黄铜底 + 深字，不许再用蓝底深字（深色主题则用黄铜底深字）
  const active = app.match(/\.module-switch button\.active\s*\{([^}]*)\}/);
  assert(active, 'App.vue 找不到 .module-switch button.active 样式');
  assert(/background:\s*var\(--ui-primary\)/.test(active[1]), '当前页签底色不是 var(--ui-primary)');
  assert(/color:\s*var\(--ui-primary-foreground\)/.test(active[1]), '当前页签前景不是 var(--ui-primary-foreground)');
  return `旧 token 退场：App.vue 无 .theme-* 块；${expect.length} 个旧 token 定义清零；页签用黄铜底深字`;
});

check('u8 app 级 UI 迁移批 1：外壳 4 件 + 项目/同步面板都只用 token + 四档字号 + 基座按钮', () => {
  const comp = 'src/renderer/src/components/';
  const files = ['TreeNavigation.vue', 'TreeItem.vue', 'SearchBar.vue', 'StatusBar.vue', 'ProjectPanel.vue', 'GitSyncPanel.vue'];
  const vueFiles = files.map((f) => comp + f);
  const bad = scanMigratedUi(vueFiles, []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  // 有按钮的 5 件必须接基座 Button；StatusBar 无按钮
  for (const f of ['TreeNavigation.vue', 'TreeItem.vue', 'SearchBar.vue', 'ProjectPanel.vue', 'GitSyncPanel.vue']) {
    assert(/import \{ Button \} from '\.\/ui\/button';/.test(R(comp + f)), `${f} 没 import 基座 Button`);
  }
  // 关键接线 / 选择器契约保留
  const hooks = {
    'TreeNavigation.vue': ['tree-navigation', 'toggle-btn', 'tree-header'],
    'TreeItem.vue': ['expand-toggle', 'node-icon', 'expand-placeholder'],
    'SearchBar.vue': ['search-input-wrapper', 'filter-btn', 'search-results-panel', 'no-results-panel', 'filter-panel', 'clear-btn'],
    'StatusBar.vue': ['status-bar', 'sb-view', 'sb-readonly', 'sb-save-'],
    'ProjectPanel.vue': ['project-panel', 'pp-body', 'pp-input', 'pp-btn', 'pp-open-sample', 'relink-', 'pp-delete-confirm'],
    'GitSyncPanel.vue': ['git-sync-panel', 'gs-body', 'gs-input', 'gs-btn', 'token-state', 'test-connection', 'pull-btn'],
  };
  for (const [f, list] of Object.entries(hooks)) {
    const src = R(comp + f);
    for (const h of list) assert(src.includes(h), `${f} 丢了契约 ${h}`);
  }
  return `扫 ${vueFiles.length} 个 .vue：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；5 件接基座 Button；testid / class 契约在`;
});

check('u9 世界选择页：WorldSelector 卡片浅色可读 + 深色保留 + 全 token / 基座按钮', () => {
  const f = 'src/renderer/src/components/WorldSelector.vue';
  const src = R(f);
  const bad = scanMigratedUi([f], []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  assert(/import \{ Button \} from '\.\/ui\/button';/.test(src), 'WorldSelector 没 import 基座 Button');
  assert(/useTheme/.test(src) && /world-theme-dark/.test(src), '深色分支没接 useTheme / world-theme-dark');
  // :global(.theme-dark) 在 Vue scoped 下会漏到 html 上（整页 0.7 opacity 发灰），必须用组件内 class 切主题
  assert(!/:global\(/.test(src), 'WorldSelector 不要再写 :global(.theme-*)');
  for (const h of ['world-selector', 'world-card', 'world-grid', 'scenario-btn', 'rename-world',
    'open-vault', 'open-vault-empty', 'world-open-sample', 'create-project-header', 'reextract']) {
    assert(src.includes(h), `WorldSelector 丢了契约 ${h}`);
  }
  return 'WorldSelector：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；深色走 world-theme-dark';
});

check('u10 主控车道 UI 迁移批 2：6 个应用级面板全 token + 四档字号 + 基座按钮', () => {
  const comp = 'src/renderer/src/components/';
  const files = ['AboutPanel.vue', 'EntityCreator.vue', 'ObjectListPanel.vue', 'GuidePanel.vue',
    'ClusterPanel.vue', 'UpdateNotification.vue'];
  const vueFiles = files.map((f) => comp + f);
  const bad = scanMigratedUi(vueFiles, []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  for (const f of files) {
    assert(/import \{ Button \} from '\.\/ui\/button';/.test(R(comp + f)), `${f} 没 import 基座 Button`);
  }
  const hooks = {
    'AboutPanel.vue': ['about-overlay', 'about-open-guide', 'about-open-disclaimer', 'about-export-diag',
      'btn-cancel', 'btn-danger', 'close-btn'],
    'EntityCreator.vue': ['ec-overlay', 'ec-mode-single', 'ec-mode-batch', 'ec-layer', 'ec-parent',
      'ec-batch-names', 'ec-batch-create', 'ec-btn'],
    'ObjectListPanel.vue': ['object-panel', 'tab-btn', 'mini-btn', 'row-actions', 'rename-bar'],
    'GuidePanel.vue': ['guide-overlay', 'guide-search', 'guide-toc', 'guide-content', 'guide-footer'],
    'ClusterPanel.vue': ['cluster-panel', 'cluster-row', 'cluster-actions', 'fold-btn', 'mini-btn'],
    'UpdateNotification.vue': ['update-notification', 'update-actions', 'progress-fill', 'error-text'],
  };
  for (const [f, list] of Object.entries(hooks)) {
    const src = R(comp + f);
    for (const h of list) assert(src.includes(h), `${f} 丢了契约 ${h}`);
  }
  // 被旧用例点名的按钮类名必须留着（test_48 用 .ec-btn 找按钮；test_83 用 .about-overlay .close-btn 关面板）
  assert(/<Button[^>]*class="ec-btn"/.test(R(comp + 'EntityCreator.vue')),
    'EntityCreator 的 ec-btn 类名丢了（test_48 用 .ec-btn 找按钮）');
  assert(/<Button[^>]*class="close-btn"/.test(R(comp + 'AboutPanel.vue')),
    'AboutPanel 的 close-btn 类名丢了（test_83 用它关面板）');
  return `扫 ${vueFiles.length} 个 .vue：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；6 件接基座 Button；testid / class 契约在`;
});

check('u11 主控车道 UI 迁移批 3：6 个应用级小面板全 token + 四档字号 + 基座按钮', () => {
  const comp = 'src/renderer/src/components/';
  const files = ['OnboardingGuide.vue', 'ChangeLog.vue', 'NoteSearchPanel.vue', 'NotePicker.vue',
    'KeyboardShortcuts.vue', 'BookmarkPanel.vue'];
  const vueFiles = files.map((f) => comp + f);
  const bad = scanMigratedUi(vueFiles, []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  for (const f of files) {
    assert(/import \{ Button \} from '\.\/ui\/button';/.test(R(comp + f)), `${f} 没 import 基座 Button`);
  }
  const hooks = {
    'OnboardingGuide.vue': ['onboarding-overlay', 'onboarding-panel', 'step-item', 'step-number',
      'onboarding-vault', 'vault-msg', 'onboarding-actions', '__sitianDisclaimerGate'],
    'ChangeLog.vue': ['change-log-overlay', 'change-log-panel', 'change-log-filters', 'filter-btn',
      'log-item', 'log-type', 'empty-hint'],
    'NoteSearchPanel.vue': ['note-search-panel', 'ns-close', 'ns-input', 'ns-btn', 'ns-row',
      'ns-empty', 'ns-error'],
    'NotePicker.vue': ['note-picker', 'np-close', 'np-input', 'np-btn', 'np-row', 'np-badge',
      'np-empty', ':disabled="isExcluded(r.path)"'],
    'KeyboardShortcuts.vue': ['keyboard-shortcuts-overlay', 'shortcuts-header', 'shortcut-group',
      'shortcut-item', 'kbd', 'shortcuts-footer'],
    'BookmarkPanel.vue': ['bookmarks-panel', 'bookmarks-content', 'bookmark-item', 'level-badge',
      'remove-btn', 'bm-foot-btn'],
  };
  for (const [f, list] of Object.entries(hooks)) {
    const src = R(comp + f);
    for (const h of list) assert(src.includes(h), `${f} 丢了契约 ${h}`);
  }
  // 被用例点名的 testid / 类名保留
  assert(/data-testid="note-search-panel"/.test(R(comp + 'NoteSearchPanel.vue')),
    'NoteSearchPanel 的 note-search-panel testid 丢了（test_125 / test_141）');
  assert(/data-testid="note-search-panel"/.test(R(comp + 'NoteSearchPanel.vue'))
    && /:data-testid="'ns-row'"/.test(R(comp + 'NoteSearchPanel.vue'))
    && /class="ns-close"/.test(R(comp + 'NoteSearchPanel.vue')),
    'NoteSearchPanel 的 ns-row / ns-close 丢了（test_125 / test_141）');
  assert(/data-testid="note-picker"/.test(R(comp + 'NotePicker.vue')) && /class="np-row"/.test(R(comp + 'NotePicker.vue')),
    'NotePicker 的 note-picker / np-row 丢了（test_125）');
  assert(/@click\.stop="\$emit\('remove', bm\.id\)"/.test(R(comp + 'BookmarkPanel.vue')),
    'BookmarkPanel 的 remove 事件接线丢了（test_04）');
  // 首启引导是模态层：必须盖住并拦住 App.vue 顶栏（.toolbar z-index: 6000），否则顶部标题被压住
  const obZ = (/\.onboarding-overlay\s*\{[^}]*z-index:\s*(\d+)/.exec(R(comp + 'OnboardingGuide.vue')) || [])[1];
  const tbZ = (/\.toolbar\s*\{[^}]*z-index:\s*(\d+)/.exec(R('src/renderer/src/App.vue')) || [])[1];
  assert(obZ && tbZ && Number(obZ) > Number(tbZ),
    `引导层 z-index（${obZ || '空'}）必须高于顶栏 .toolbar（${tbZ || '空'}）`);
  return `扫 ${vueFiles.length} 个 .vue：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；6 件接基座 Button；testid / class 契约在`;
});

check('u12 主控车道 UI 迁移批 4：6 个面板小件全 token + 四档字号 + 基座按钮', () => {
  const comp = 'src/renderer/src/components/';
  const files = ['NoteReader.vue', 'RecoveryPanel.vue', 'SnapshotPanel.vue', 'LayerPanel.vue',
    'BatchImportPanel.vue', 'PromptDialog.vue'];
  const vueFiles = files.map((f) => comp + f);
  const bad = scanMigratedUi(vueFiles, []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  for (const f of files) {
    assert(/import \{ Button \} from '\.\/ui\/button';/.test(R(comp + f)), `${f} 没 import 基座 Button`);
  }
  const hooks = {
    'NoteReader.vue': ['note-reader', 'nr-head', 'nr-path', 'nr-back', 'nr-open-obsidian', 'nr-close',
      'nr-alt', 'nr-body', 'note-wikilink', 'OPEN_NOTE_EVENT'],
    'RecoveryPanel.vue': ['recovery-overlay', 'recovery-panel', 'recovery-info', 'recovery-actions',
      'btn-discard', 'btn-revert', 'btn-recover'],
    'SnapshotPanel.vue': ['snapshot-panel', 'snapshot-create', 'snapshot-item', 'snapshot-restore',
      'snapshot-del', 'adopt-btn', "emit('take', name.value)", "$emit('restore', snap)",
      "$emit('remove', snap)"],
    'LayerPanel.vue': ['layer-panel', 'layer-row', 'layer-toggle', 'lock-btn', 'layer-label', '已锁定'],
    'BatchImportPanel.vue': ['batch-import-overlay', 'batch-import-panel', 'panel-header', 'close-btn',
      'result-box', 'result-path', 'btn-secondary', 'btn-primary', '开始导入', 'guardWrite(',
      'window.sitianAPI.batchImportNotes'],
    'PromptDialog.vue': ['prompt-overlay', 'prompt-dialog', 'prompt-choice', 'prompt-input',
      'prompt-btn primary', 'prompt-btn', 'dlg.submitText()', 'dlg.cancel()'],
  };
  for (const [f, list] of Object.entries(hooks)) {
    const src = R(comp + f);
    for (const h of list) assert(src.includes(h), `${f} 丢了契约 ${h}`);
  }
  // 用例点名的 testid / 类名 / 静态守卫
  assert(/data-testid="note-reader"/.test(R(comp + 'NoteReader.vue'))
    && /data-testid="nr-back"/.test(R(comp + 'NoteReader.vue'))
    && /data-testid="nr-close"/.test(R(comp + 'NoteReader.vue')),
    'NoteReader 的 note-reader / nr-back / nr-close 丢了（test_125）');
  assert(!/level === 'system'/.test(R(comp + 'LayerPanel.vue')),
    'LayerPanel 又认 system 层了（test_system_view_look g4）');
  const layerTop = (/\.layer-panel\s*\{[^}]*top:\s*(\d+)px/.exec(R(comp + 'LayerPanel.vue')) || [])[1];
  assert(layerTop && Number(layerTop) >= 80,
    `LayerPanel 的 .layer-panel top（${layerTop || '空'}）必须让开顶栏（实测 73px）`);
  assert(/class="prompt-btn primary"/.test(R(comp + 'PromptDialog.vue')),
    'PromptDialog 的 prompt-btn primary 丢了（test_128）');
  assert(/guardWrite\('批量导入笔记'\)/.test(R(comp + 'BatchImportPanel.vue')),
    'BatchImportPanel 的 guardWrite 守卫丢了（writeGate 条目 10）');
  assert(/<Button[^>]*class="btn-primary"/.test(R(comp + 'BatchImportPanel.vue'))
    && /<Button[^>]*class="btn-secondary"/.test(R(comp + 'BatchImportPanel.vue')),
    'BatchImportPanel 的按钮类名丢了（test_09 / test_47）');
  return `扫 ${vueFiles.length} 个 .vue：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；6 件接基座 Button；testid / class 契约在`;
});

check('u13 主控车道 UI 迁移批 5：4 个收尾小件（骨架屏 / 加载遮罩 / 免责声明 / 简易模式）', () => {
  const comp = 'src/renderer/src/components/';
  const files = ['CanvasSkeleton.vue', 'ProjectLoadingOverlay.vue', 'DisclaimerDialog.vue', 'SimpleMode.vue'];
  const vueFiles = files.map((f) => comp + f);
  const bad = scanMigratedUi(vueFiles, []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  assert(/import \{ Button \} from '\.\/ui\/button';/.test(R(comp + 'SimpleMode.vue')),
    'SimpleMode 没 import 基座 Button');
  const hooks = {
    'CanvasSkeleton.vue': ['canvas-skeleton', 'skeleton-grid', 'skeleton-spinner', 'skeleton-text',
      '地图加载中', 'skeleton-fade-leave-active', '--ui-background', 'var(--ui-border-soft)'],
    'ProjectLoadingOverlay.vue': ['project-loading-overlay', 'plo-mask', 'plo-card', 'plo-spinner',
      'plo-title', 'plo-sub', 'role="status"', 'aria-live="polite"', 'z-index: 9000',
      'var(--ui-overlay)', 'var(--ui-card)'],
    'DisclaimerDialog.vue': ['disclaimer-dialog', 'disclaimer-scroll', 'disclaimer-body::-webkit-scrollbar-thumb',
      'var(--ui-input)', ':dismiss-on-escape="!isGate"', ':dismiss-on-outside-click="!isGate"',
      'data-testid="disclaimer-close"', 'data-testid="disclaimer-accept"'],
    'SimpleMode.vue': ['simple-mode', 'simple-status', 'simple-close', 'simple-step-1', 'simple-step-2',
      'simple-step-3', 'simple-step-4', 'simple-action-1', 'simple-action-2', 'simple-action-3',
      'simple-action-4', "emit('close')", "emit('enter-scenario')", 'z-[6500]', 'simple-gen-provinces',
      'simple-gen-polities'],
  };
  for (const [f, list] of Object.entries(hooks)) {
    const src = R(comp + f);
    for (const h of list) assert(src.includes(h), `${f} 丢了契约 ${h}`);
  }
  // 免责声明：旧 --separator 退场，强制模式的 dismiss 开关原样保留（test_83）
  const dd = R(comp + 'DisclaimerDialog.vue');
  assert(!/var\(--separator\)/.test(dd), 'DisclaimerDialog 又用回旧主题变量 --separator 了');
  // 简易模式：sky/slate/amber 非 token 配色与内联 hex 退场；data-testid 与 z-[6500] 在（test_188 / test_simple_mode_contract）
  const sm = R(comp + 'SimpleMode.vue');
  assert(!/\b(?:sky|slate|amber)-\d/.test(sm), 'SimpleMode 又出现 sky/slate/amber 非 token 配色');
  assert(!/style="[^"]*#[0-9a-fA-F]{3,8}/.test(sm), 'SimpleMode 又出现内联 hex 颜色');
  for (const t of ['simple-close', 'simple-action-1', 'simple-action-2', 'simple-action-3', 'simple-action-4']) {
    assert(sm.includes(`data-testid="${t}"`), `SimpleMode 丢了 data-testid="${t}"（test_188 / g1）`);
  }
  assert(!/<button[\s>]/.test(sm), 'SimpleMode 还有裸 <button>');
  // 加载遮罩：必须在简易模式（z-[6500]）与更新通知（10000）之下、但在常用浮层之上
  assert(/z-index:\s*9000/.test(R(comp + 'ProjectLoadingOverlay.vue')),
    'ProjectLoadingOverlay 的 z-index 9000 丢了');
  return `扫 ${vueFiles.length} 个 .vue：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；SimpleMode 7 按钮走基座 Button；testid / 遮挡清单契约在`;
});

check('u14 模块车道新迁 4 件（NodeDetailPanel / SettingsPanel / GalaxyMap / GalaxyWorkshop）纳入默认守门', () => {
  const comp = 'src/renderer/src/components/';
  const files = ['NodeDetailPanel.vue', 'SettingsPanel.vue', 'GalaxyMap.vue', 'GalaxyWorkshop.vue'];
  const vueFiles = files.map((f) => comp + f);
  const bad = scanMigratedUi(vueFiles, []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  // <Button> 必须真 import 基座组件：模板里写 <Button> 却漏 import 时 --scan 查不出来（它只查裸 <button>），
  // 运行时 Vue 解析不到组件 → 退化成没有基类样式的原生按钮（2026-12-28 GalaxyMap 真踩过）。
  for (const f of files) {
    assert(/import \{ Button \} from '\.\/ui\/button';/.test(R(comp + f)),
      `${f} 没 import 基座 Button（模板里的 <Button> 会退化成原生按钮）`);
  }
  const hooks = {
    'NodeDetailPanel.vue': ['detail-panel', 'linked-notes', 'lore-missing', 'lore-retry', 'lore-search',
      'entity-name-input', 'entity-name-error', 'settlement-pop-input', 'settlement-pop-slider', 'settlement-tier',
      'settlement-culture', 'settlement-add-culture', 'open-burg-editor', 'burg-editor', 'burg-pop-slider',
      'burg-culture', 'burg-size-slider', 'burg-summary', 'promote-notice'],
    'SettingsPanel.vue': ['settings-panel', 'note-target-section', 'note-target-dir', 'save-note-target',
      'note-target-status', 'vault-index-section', 'geo-parent-dirs', 'geo-dirs-input', 'vault-classify-counts',
      'open-note-search', 'vault-missing-list', 'label-preview', 'marker-type-add', 'settings-open-disclaimer'],
    'GalaxyMap.vue': ['galaxy-map-container', 'galaxy-edit-toggle', 'galaxy-workshop-toggle', 'galaxy-edit-toolbar',
      'galaxy-move-tool', 'galaxy-brush-toggle', 'galaxy-brush-target', 'galaxy-empty-state', 'galaxy-empty-workshop',
      'galaxy-empty-manual', 'galaxy-undo', 'galaxy-redo', 'galaxy-domain-list-toggle'],
    'GalaxyWorkshop.vue': ['gworkshop', 'galaxy-workshop-page', 'gworkshop-back', 'gworkshop-readonly',
      'gworkshop-reroll', 'gworkshop-apply', 'gw-naming-style', 'gw-name-prefix', 'gw-preview-canvas',
      'gw-seed', 'gw-node-count', 'gw-cluster-count', 'gw-shape'],
  };
  for (const [f, list] of Object.entries(hooks)) {
    const src = R(comp + f);
    for (const h of list) assert(src.includes(h), `${f} 丢了契约 ${h}`);
  }
  assert(/defineEmits\(\['select', 'enter-system', 'back', 'dirty', 'select-node'\]\)/.test(R(comp + 'GalaxyMap.vue')),
    'GalaxyMap 丢了 defineEmits 名单');
  assert(/defineEmits\(\['close', 'applied'\]\)/.test(R(comp + 'GalaxyWorkshop.vue')),
    'GalaxyWorkshop 丢了 defineEmits 名单');
  return `扫 ${vueFiles.length} 个 .vue：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；4 件都 import 基座 Button；testid / emit 契约在`;
});

check('u15 模块车道收尾 8 件：AreaMap / AreaLandscape3D / CityCanvas / ExteriorView / InteriorView / PlanetMap / SystemDetail3DView / System3DView', () => {
  const comp = 'src/renderer/src/components/';
  const files = ['AreaMap.vue', 'AreaLandscape3D.vue', 'CityCanvas.vue', 'ExteriorView.vue',
    'InteriorView.vue', 'PlanetMap.vue', 'SystemDetail3DView.vue', 'System3DView.vue'];
  const vueFiles = files.map((f) => comp + f);
  const bad = scanMigratedUi(vueFiles, []);
  assert(!bad.length, bad.slice(0, 12).join('；') + (bad.length > 12 ? ` …共 ${bad.length} 处` : ''));
  for (const f of files) {
    assert(/import \{ Button \} from '\.\/ui\/button';/.test(R(comp + f)),
      `${f} 没 import 基座 Button（模板里的 <Button> 会退化成原生按钮）`);
  }
  const hooks = {
    'AreaMap.vue': ['area-map-container', 'edit-entry-btn', 'area-form-2d', 'area-form-3d',
      'area-citybase-generate', 'area-points-export-json', 'area-promote-notice'],
    'AreaLandscape3D.vue': ['area-landscape-3d', 'landscape-stat', 'landscape-water', 'landscape-brush',
      'landscape-back', 'brush-undo', 'brush-redo', 'landscape-error', 'landscape-canvas-host'],
    'CityCanvas.vue': ['city-canvas', 'city-mode-browse', 'city-mode-generate', 'city-mode-edit',
      'city-gen-apply', 'city-edit-tools', 'city-edit-drawer', 'city-bridge-panel', 'city-selection-bar',
      'city-export-png'],
    'ExteriorView.vue': ['exterior-view', 'exterior-stats', 'exterior-floor-pick', 'exterior-roof-kind',
      'exterior-ceilings', 'exterior-axo-export', 'exterior-host', 'exterior-fallback'],
    'InteriorView.vue': ['interior-container', 'building-footprint', 'shape-edit-bar', 'shape-draw',
      'shortcuts-help', 'shortcuts-open', 'floor-elevation', 'room-selected'],
    'PlanetMap.vue': ['planet-map-container', 'planet-empty-hint', 'planet-gen-terrain', 'planet-import-map',
      'export-full-svg', 'relief-panel', 'river-panel', 'channel-picker'],
    'SystemDetail3DView.vue': ['system-detail-3d-container', 'system-neighbor-toggle', 'system-fleet-toggle',
      'system-add-body'],
    'System3DView.vue': ['system-3d', 'system-3d-canvas', 'sys3d-card', 'sys3d-class', 'sys3d-color-base',
      'sys3d-drill', 'sys3d-preset-save', 'system-3d-error', 'sys3d-label'],
  };
  for (const [f, list] of Object.entries(hooks)) {
    const src = R(comp + f);
    for (const h of list) assert(src.includes(h), `${f} 丢了契约 ${h}`);
  }
  assert(/defineEmits\(\['back', 'dirty'\]\)/.test(R(comp + 'CityCanvas.vue')),
    'CityCanvas 丢了 defineEmits 名单');
  assert(/defineEmits\(\['back', 'select-node', 'dirty'\]\)/.test(R(comp + 'SystemDetail3DView.vue')),
    'SystemDetail3DView 丢了 defineEmits 名单');
  return `扫 ${vueFiles.length} 个 .vue：0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量；8 件都 import 基座 Button；testid / emit 契约在`;
});

// 并行 UI 迁移用：--scan 只跑同一套迁移规则，不改守门测试就能查自己的文件/目录。
// 用法：node scripts/tests/unit/test_ui_base_20261227.js --scan <文件或目录>...
// 例外：assets/tailwind.css 是 --ui-* token 的唯一来源，u1 明确要求其中的色值是 hex；
// 它不是“组件里写死颜色”，不按组件迁移规则扫描（其余 CSS 照扫）。
if (process.argv[2] === '--scan') {
  const inputs = process.argv.slice(3);
  if (!inputs.length) {
    console.error('用法：node scripts/tests/unit/test_ui_base_20261227.js --scan <文件或目录>...');
    process.exit(2);
  }
  const TOKEN_SOURCE_CSS = 'src/renderer/src/assets/tailwind.css';
  const vueFiles = [];
  const cssFiles = [];
  const seen = new Set();
  const addFile = (abs) => {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (rel === TOKEN_SOURCE_CSS) return;
    if (seen.has(rel)) return;
    if (rel.endsWith('.vue')) { seen.add(rel); vueFiles.push(rel); }
    else if (rel.endsWith('.css')) { seen.add(rel); cssFiles.push(rel); }
  };
  const walk = (p) => {
    const abs = path.isAbsolute(p) ? p : path.join(ROOT, p);
    if (!fs.existsSync(abs)) {
      // 交给 scanMigratedUi 报“缺文件”
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      if (rel.endsWith('.vue')) vueFiles.push(rel);
      else if (rel.endsWith('.css')) cssFiles.push(rel);
      return;
    }
    if (fs.statSync(abs).isDirectory()) {
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        const child = path.join(abs, e.name);
        if (e.isDirectory()) walk(child);
        else if (e.name.endsWith('.vue') || e.name.endsWith('.css')) addFile(child);
      }
    } else addFile(abs);
  };
  for (const p of inputs) walk(p);
  const bad = scanMigratedUi(vueFiles, cssFiles);
  if (bad.length) {
    console.log(`FAIL  --scan：${vueFiles.length} 个 .vue + ${cssFiles.length} 个 css，有 ${bad.length} 处不合格`);
    for (const b of bad) console.log('  - ' + b);
    process.exitCode = 1;
  } else {
    console.log(`PASS  --scan：${vueFiles.length} 个 .vue + ${cssFiles.length} 个 css 全过（0 hex / 0 rgb / 仅 12·13·15·20 / 0 裸 button / 0 旧变量）`);
  }
} else {
  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) process.exitCode = 1;
}
