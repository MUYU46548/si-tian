#!/usr/bin/env node
/**
 * Node 单元测试：以所选剧本新建下一时代（utils/scenarioNextEra.js + 左侧列表快捷入口）
 *
 * 用户 2026-12-19：“能快速基于上个剧本的节点拷贝过来做下一个时间节点吗？”
 * 复制本体走 store.inheritScenario（与新建对话框“继承上一时代”同一条路）；这里只守
 * “从选中的那条分叉 / 名字不撞 / 年代起点照填 / 入口真的接上”这几条。
 * 用法：node scripts/tests/unit/test_scenario_next_era.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'scenarioNextEra.js');
const ACTIONS = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'interaction', 'actions.js');
const PANEL = path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'panels', 'ScenarioListPanel.vue');
const MAP = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ScenarioMap.vue');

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
function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const mod = await import('data:text/javascript;base64,' + Buffer.from(read(SRC), 'utf8').toString('base64'));
  const { nextEraName, nextEraDraft } = mod;

  check('n1 名字默认接“续”；无冲突时不加序号', () => {
    const r = nextEraName('示例时代一', []);
    eq(r.name, '示例时代一 续', '名字');
    eq(r.era.startYear, '', '名字函数不猜年代');
    return r.name;
  });

  check('n2 重名依次 续 2 / 续 3（Set / 数组 / 判重函数三种入参同口径）', () => {
    const names = ['示例时代一', '示例时代一 续', '示例时代一 续 2'];
    const bySet = nextEraName('示例时代一', new Set(names)).name;
    const byArr = nextEraName('示例时代一', names).name;
    const byFn = nextEraName('示例时代一', (n) => names.includes(n)).name;
    eq(bySet, '示例时代一 续 3', 'Set');
    eq(byArr, '示例时代一 续 3', '数组');
    eq(byFn, '示例时代一 续 3', '判重函数');
    return bySet;
  });

  check('n3 空名/缺 base 不崩，回落“新剧本 续”', () => {
    eq(nextEraName('', []).name, '新剧本 续', '空串');
    eq(nextEraName(null, []).name, '新剧本 续', 'null');
    eq(nextEraName('  ', []).name, '新剧本 续', '空白');
  });

  check('n4 年代草稿：终点是数字就接成起点、终点留空；不猜罗马数字/标名', () => {
    const d = nextEraDraft({ name: '示例时代一', era: { roman: 'I', label: '初', startYear: '100', endYear: '300' } }, []);
    eq(d.name, '示例时代一 续', '名字');
    eq(d.era.startYear, '300', '起点=原终点');
    eq(d.era.endYear, '', '终点留空');
    eq(d.era.roman, '', '不猜罗马数字');
    eq(d.era.label, '', '不猜标名');
    const yin = nextEraDraft({ name: '列国纷争', era: { startYear: '-142', endYear: '1' } }, []);
    eq(yin.era.startYear, '1', '负年终点照填');
    const nonNum = nextEraDraft({ name: '甲', era: { endYear: '约前300年' } }, []);
    eq(nonNum.era.startYear, '', '非数字年份不硬填');
    const none = nextEraDraft({ name: '乙' }, []);
    eq(none.era.startYear, '', '无 era 不崩');
  });

  check('s1 接线：actions 里从选中剧本分叉、走唯一复制实现 inheritScenario，并导出', () => {
    const a = read(ACTIONS);
    const seg = a.slice(a.indexOf('function createNextEraFromSelected()'), a.indexOf('function saveEditScenario()'));
    assert(seg.length > 200, '找不到 createNextEraFromSelected');
    assert(/selectedScenario\.value/.test(seg), '没从 selectedScenario 取底本');
    const baseIdx = seg.indexOf('selectedScenario.value');
    const groupIdx = seg.indexOf('store.inheritScenario(');
    assert(baseIdx >= 0 && groupIdx > baseIdx, '复制在取底本之前 / 没有走 inheritScenario');
    assert(/store\.inheritScenario\(scenarioId, base\.id,/.test(seg), '没传选中剧本 id 作为复制底本');
    assert(/store\.isReadOnly/.test(seg), '没挡只读（无项目时不能写）');
    assert(/createNextEraFromSelected/.test(a.slice(a.lastIndexOf('return { exportPNG'))), '没导出 createNextEraFromSelected');
    return 'selected → inherit → 一条撤销';
  });

  check('s2 接线：左栏按钮存在、只读/无选中时禁用、样式类有定义', () => {
    const p = read(PANEL);
    assert(/data-testid="slp-next-era"/.test(p), '缺 slp-next-era 按钮');
    assert(/:disabled="readOnly \|\| !selectedId"/.test(p), '没在只读/无选中时灰禁');
    assert(/@click="\$emit\('nextEra', selectedId\)"/.test(p), '没把选中的剧本发出去');
    assert(/'nextEra'/.test(p), 'defineEmits 没登记 nextEra');
    assert(/^\.slp-next-era \{/m.test(p), '样式类 .slp-next-era 没定义');
    assert(!/outline:\s*none/.test(p), '禁用了焦点描边');
    return '按钮 + 禁用 + 事件 + 样式齐';
  });

  check('s3 接线：ScenarioMap 真正接住 next-era（不是只画了按钮）', () => {
    const m = read(MAP);
    assert(/@next-era="createNextEraFromSelected"/.test(m), '模板没接 @next-era');
    assert(/const \{[^}]*createNextEraFromSelected[^}]*\} = createActionHandlers\(/.test(m), '没从 createActionHandlers 取 createNextEraFromSelected');
    return '模板 + 解构齐';
  });

  let fail = 0;
  for (const r of results) {
    if (r.ok) console.log(`✓ ${r.name}  —— ${r.detail}`);
    else { fail += 1; console.log(`✗ ${r.name}  —— ${r.detail}`); }
  }
  console.log(`\n=== 以所选剧本新建下一时代 ${results.length - fail}/${results.length} 通过 ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
