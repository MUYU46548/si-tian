#!/usr/bin/env node
/**
 * Node 单元测试：生成器参数面板“尽量全部暴露”（2026-12-23，用户口径）。
 *
 * 用户：“生成器参数尽量全部暴露，用户可以自己随便玩……有默认值保证点一下能出图就行。”
 * 守三件事：
 *   m1 CELLS_GEN_DEFAULTS 的每个键在 GEN_PARAM_META 里都有且只有一条；
 *   m2 不在主行的参数（!basic）都有可调范围或选项（面板能渲染出输入控件）；
 *   m3 FmgPanel 的“高级参数（cells 生成省）”真的按 meta 渲染，generateCells 真的把值全传下去；
 *      且默认值取自 CELLS_GEN_DEFAULTS（不改默认行为；provinces/polities 留空=自动）。
 * 用法：node scripts/tests/unit/test_gen_params_ui.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const GEN_DEFAULTS = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen', 'genDefaults.js');
const FMG = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'FmgPanel.vue');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    if (detail && detail.then) throw new Error('check() 不支持异步回调，请用同步断言');
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const D = await import(pathToFileURL(GEN_DEFAULTS).href);
  const { CELLS_GEN_DEFAULTS: DEF, GEN_PARAM_META: META } = D;
  const keys = Object.keys(DEF);
  const basic = META.filter((m) => m.basic).map((m) => m.key);
  const adv = META.filter((m) => !m.basic);
  const fmg = read(FMG);

  check('m1 DEFAULTS 每个键都有且只有一条 meta', () => {
    const seen = new Map();
    for (const m of META) {
      assert(m && m.key, 'meta 缺 key');
      assert(!seen.has(m.key), `meta 重复：${m.key}`);
      seen.set(m.key, m);
    }
    const missing = keys.filter((k) => !seen.has(k));
    const extra = [...seen.keys()].filter((k) => !keys.includes(k));
    assert(!missing.length, `这些参数还没有 UI 元数据：${missing.join(', ')}`);
    assert(!extra.length, `meta 里有 DEFAULTS 里不存在的键：${extra.join(', ')}`);
    return `${keys.length} 个参数 = ${basic.length} 个主行 + ${adv.length} 个高级`;
  });

  check('m2 高级参数都有 label/group 与可调范围（或选项）', () => {
    const bad = [];
    for (const m of adv) {
      if (!m.group || !m.label) bad.push(`${m.key} 缺 group/label`);
      const hasRange = ['min', 'max', 'step'].every((k) => Number.isFinite(Number(m[k])));
      const hasOpts = Array.isArray(m.options) && m.options.length >= 2
        && m.options.every((o) => o && o.t != null && Number.isFinite(Number(o.v)));
      if (!hasRange && !hasOpts) bad.push(`${m.key} 没有 min/max/step 也没有 options`);
    }
    assert(!bad.length, bad.join('；'));
    return `${adv.length} 项都可渲染`;
  });

  check('m3 主行只在 meta 标 basic 的 6 项（主行控件没被漏记）', () => {
    const expectBasic = ['cellsPerProvince', 'seed', 'relief', 'ridgeAmp', 'unowned', 'mapScope'];
    for (const k of expectBasic) assert(basic.includes(k), `主行已有控件但 meta 没标 basic：${k}`);
    return basic.sort().join(', ');
  });

  check('m4 FmgPanel 真的按 meta 渲染高级参数（不是只写了一个空 details）', () => {
    assert(/GEN_PARAM_META/.test(fmg), 'FmgPanel 没有引用 GEN_PARAM_META');
    assert(/data-testid="fmg-advanced"/.test(fmg), '缺 fmg-advanced');
    assert(/v-for="g in advGroups"/.test(fmg), '没按组渲染');
    assert(/v-for="m in g\.items"/.test(fmg), '没逐参数渲染');
    assert(/:data-testid="'fmg-adv-' \+ m\.key"/.test(fmg), '输入控件缺逐参数 testid');
    assert(/cellsExtra\[m\.key\] = m\.auto \? '' : CELLS_GEN_DEFAULTS\[m\.key\]/.test(fmg),
      'cellsExtra 默认值没取自 CELLS_GEN_DEFAULTS / 没给 auto 留空');
    return 'meta → 分组 → 控件 → testid 齐';
  });

  check('m5 generateCells 把高级参数全传下去，且 auto 项留空回落面积默认', () => {
    const seg = fmg.slice(fmg.indexOf('function generateCells()'), fmg.indexOf('function apply()'));
    assert(seg.length > 100, '找不到 generateCells');
    assert(/for \(const m of ADV_META\)/.test(seg), 'generateCells 没遍历 ADV_META');
    assert(/extra\[m\.key\] = n/.test(seg), '没把高级参数装进 extra');
    assert(/\.\.\.extra/.test(seg), '调用 generateCellsProvinces 时没展开 ...extra');
    assert(/cellsExtra\.provinces === ''/.test(seg) && /cellsExtra\.polities === ''/.test(seg),
      'provinces/polities 留空时没回落面积默认（会把默认变成 5000/300）');
    assert(/Number\.isFinite\(provinces\) \? provinces : defaults\.provinces/.test(seg), '省数回落不对');
    return 'ADV_META → extra → ...extra；省/势力留空=自动';
  });

  check('m6 默认值没被改：面板默认取 CELLS_GEN_DEFAULTS（点一下出图行为不变）', () => {
    assert(fmg.includes('ridgeAmp: CELLS_GEN_DEFAULTS.ridgeAmp'), '主行 ridgeAmp 默认没取 DEFAULTS');
    assert(fmg.includes('relief: CELLS_GEN_DEFAULTS.relief'), '主行 relief 默认没取 DEFAULTS');
    // 主行里仍是字面量的那几项，必须与 DEFAULTS 一致（防止一处改默认另一处漏改）
    assert(DEF.ridgeAmp === 32 && DEF.relief === 1 && DEF.cellsPerProvince === 12 && DEF.mapScope === 1,
      '主参数默认值被改过（不是 32/1/12/1）');
    assert(DEF.erodeIterations === 0 && DEF.erodeStrength === 2.8, 'erode 默认应为 0 / 2.8（上一轮实测无净收益，默认关）');
    assert(/cellsPerProvince: 12/.test(fmg) && /mapScope: 1/.test(fmg), '主行字面量默认与 DEFAULTS 不一致');
    return `erodeIterations=${DEF.erodeIterations}, ridgeAmp=${DEF.ridgeAmp}`;
  });

  check('m7 历史层参数暴露：FmgPanel 有历史组 + 11 个字段，generateCells 传 hist', () => {
    assert(fmg.includes('data-testid="fmg-history"'), '缺 fmg-history');
    assert(fmg.includes('HISTORY_DEFAULTS'), 'FmgPanel 没用 HISTORY_DEFAULTS 作默认（容易与历史层双源）');
    for (const k of ['eras', 'eraSpan', 'newPolitiesPerEra', 'maxWarsPerEra', 'warsRatio',
      'targetSmallChance', 'maxCessionsPerWar', 'annexSize', 'annexChance',
      'rebelFactionsPerEra', 'rebelCaptureMax']) {
      assert(fmg.includes(`key: '${k}'`), `历史字段缺 ${k}`);
    }
    const seg = fmg.slice(fmg.indexOf('function generateCells()'), fmg.indexOf('function apply()'));
    assert(/for \(const f of HIST_FIELDS\)/.test(seg) && /hist\[f\.key\] = n/.test(seg) && /\.\.\.hist/.test(seg),
      'generateCells 没把历史参数装进 hist 并传给 generateCellsProvinces');
    return '历史组 11 项 → hist → ...hist';
  });

  let fail = 0;
  for (const r of results) {
    if (r.ok) console.log(`✓ ${r.name}  —— ${r.detail}`);
    else { fail += 1; console.log(`✗ ${r.name}  —— ${r.detail}`); }
  }
  console.log(`\n=== 生成器参数全暴露 ${results.length - fail}/${results.length} 通过 ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
