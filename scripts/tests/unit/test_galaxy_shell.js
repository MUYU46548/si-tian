#!/usr/bin/env node
/**
 * Node 单元测试：2026-12-31 星图外壳收口 —— 统一面包屑 / 转场 / 视图框分区 / 星域线色
 *
 * 口径：
 *   · 六层页面共用 AppBreadcrumb（返回 + 世界 › 世界名 › 星域 › 恒星系 › 行星 › 区域 › 建筑），
 *     App.vue 顶栏不再重复一条面包屑；
 *   · 转场：下钻放大淡入（forward）/ 返回缩小淡入（back），prefers-reduced-motion 关闭；
 *   · 视图框只留 势力 / 星域；航道、星系名进“筛选”的显示区；图例就地开关；回到全图沿用缩放条；
 *   · 星域视图默认中性冰蓝 #8fb8e8，允许按星域自定义 domainColor（写口有 guardWrite + 登记）。
 *
 * 用法：node scripts/tests/unit/test_galaxy_shell.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

/** 只取某段函数体（从签名到下一个同缩进 function / 文件尾） */
function fnBody(src, signature) {
  const i = src.indexOf(signature);
  assert(i >= 0, `找不到 ${signature}`);
  return src.slice(i, i + 2600);
}

check('s1 统一面包屑：组件存在且六层页面都接入，App 顶栏不再重复', () => {
  const bc = read('components/AppBreadcrumb.vue');
  for (const needle of [
    'data-testid="app-breadcrumb"', 'class="back-btn bc-back"', 'store.backToWorld()',
    'store.backToDomain()', 'store.selectSystem(', 'store.backToPlanet()', 'store.backToArea()',
    '<slot />', '世界', '星域', '恒星系',
  ]) assert(bc.includes(needle), `AppBreadcrumb 缺 ${needle}`);
  assert(!/<button[\s>]/.test(bc), 'AppBreadcrumb 不许有裸 <button>（要走基座 Button）');
  const users = ['GalaxyMap.vue', 'SystemDetail3DView.vue', 'PlanetMap.vue', 'AreaMap.vue', 'InteriorView.vue', 'CityCanvas.vue'];
  for (const f of users) {
    const s = read('components/' + f);
    assert(/import AppBreadcrumb from '\.\/AppBreadcrumb\.vue'/.test(s), `${f} 没 import AppBreadcrumb`);
    assert(s.includes('<AppBreadcrumb'), `${f} 模板没用 AppBreadcrumb`);
  }
  const app = read('App.vue');
  assert(!app.includes('class="level-indicator"'), 'App 顶栏还留着旧面包屑（与页面里那条重复）');
  assert(app.includes('`level-${levelMove}`'), 'App 主区没挂方向类名');
  assert(app.includes('<main class="main-content">'), 'App.vue 的 <main class="main-content"> 字面被改（既有单测按它切片）');
  return `${users.length} 层接入 / 顶栏已让位`;
});

check('s2 转场：forward 放大淡入 / back 缩小淡入 / 可访问性关闭', () => {
  const app = read('App.vue');
  for (const needle of [
    'const LEVEL_DEPTH =', "dn > dp ? 'forward'", "dn < dp ? 'back'", 'view-zoom-forward', 'view-zoom-back',
    'prefers-reduced-motion: reduce',
  ]) assert(app.includes(needle), `App.vue 转场缺 ${needle}`);
  assert(!app.includes('view-fade-in 0.28s ease-out'), '旧的位移淡入还在');
  return 'forward 1.028→1 / back 0.976→1 / 减少动态关闭';
});

check('s3 视图框只留 势力/星域：更多面板已拆，不残留旧 testid', () => {
  const gm = read('components/GalaxyMap.vue');
  const frame = gm.slice(gm.indexOf('data-testid="galaxy-view-frame"'), gm.indexOf('data-testid="galaxy-card"'));
  assert(frame.includes('view-frame-faction') && frame.includes('view-frame-domain'), '视图框缺 势力/星域');
  for (const gone of ['view-frame-more', 'view-frame-toggle', 'view-frame-fit', 'viewFrameMoreOpen']) {
    assert(!gm.includes(gone), `GalaxyMap 还残留 ${gone}`);
  }
  assert(!frame.includes('type="checkbox"'), '视图框里又塞开关了（应分区放到各自归属）');
  return '视图框 = 势力 / 星域';
});

check('s4 分区落位：航道/星系名进筛选显示区、图例就地开关、回到全图沿用缩放条', () => {
  const gm = read('components/GalaxyMap.vue');
  const filter = gm.slice(gm.indexOf('class="filter-panel-galaxy"'), gm.indexOf('data-testid="galaxy-checkup-toggle"'));
  assert(filter.includes('data-testid="galaxy-toggle-lanes"'), '筛选面板缺航道开关');
  assert(filter.includes('data-testid="galaxy-toggle-star-names"'), '筛选面板缺星系名开关');
  assert(gm.includes('data-testid="galaxy-legend-toggle"'), '缺图例就地开关');
  assert(gm.includes('<zoom-controls :renderer="renderer" :on-fit-all="fitAllGalaxy" />'), '缩放条“适配全部”丢了');
  return '航道/星系名 → 筛选显示区；图例 → 左下就地；回全图 → 缩放条';
});

check('s5 星域线色：默认 #8fb8e8 + 可自定义 domainColor，域列表不再误改势力色', () => {
  const gl = read('utils/galaxyLayout.js');
  assert(gl.includes("export const DOMAIN_LINE_COLOR = '#8fb8e8'"), '缺 DOMAIN_LINE_COLOR = #8fb8e8');
  assert(gl.includes('export function resolveDomainLineColor('), '缺 resolveDomainLineColor');
  const gm = read('components/GalaxyMap.vue');
  assert(gm.includes('commitDomainColor(d, $event.target.value)'), '域列表色块没接 commitDomainColor');
  assert(!/previewFactionColor\(d,/.test(gm) && !/commitFactionColor\(d,/.test(gm), '域列表还在改势力色（串口）');
  const draw = fnBody(gm, 'function drawDomainView(');
  assert(draw.includes('resolveDomainColor('), '星域视图没按星域解析颜色');
  assert(!draw.includes("'#8fb8e8'"), '星域视图还把冰蓝写死在函数里（自定义色不生效）');
  const st = read('store/geodata.js');
  const setbody = fnBody(st, 'function setDomainColor(');
  assert(/^\s*if \(!guardWrite\('改星域颜色'\)\.ok\)/.test(setbody.split('\n')[1] || setbody), 'setDomainColor 首行缺 guardWrite');
  assert(setbody.includes("type: 'set-domain-color'"), 'setDomainColor 没走 undo execute');
  assert(st.includes("'domainColor']"), 'GENERATED_EDIT_FIELDS 没带 domainColor（重生成会丢自定义色）');
  const wg = read('store/writeGate.js');
  assert(wg.includes("'setDomainColor'"), 'writeGate 没登记 setDomainColor');
  return '冰蓝默认 / domainColor 持久化 / guardWrite + undo + 登记';
});

let pass = 0;
for (const r of results) {
  if (r.ok) pass++;
  console.log((r.ok ? '✓ ' : '✗ ') + r.name + '  —— ' + r.detail);
}
console.log(`\n=== 星图外壳 / 分区 / 星域线色 ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
