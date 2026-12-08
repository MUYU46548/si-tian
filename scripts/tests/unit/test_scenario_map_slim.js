#!/usr/bin/env node
/**
 * Node 单元测试：ScenarioMap 瘦身后的**两条棘轮**（2026-12-08）
 *
 * 为什么单独一个文件：`test_scenario_map_split.js` 管的是“体量阈值 + 浮层落点”，
 * 这里管的是**这次瘦身留下的两个具体形状**，各管各的，失败时一句话就能说清是谁坏了。
 *
 * 起因（用户 2026-12-08）：“我记得有的文件已经过大，是不是该瘦身了？似乎已经六千多行代码。”
 * 实测（`git ls-files` 全仓扫描）：只有 `ScenarioMap.vue` 6,119 行过 6000；
 * 打开一看 6,119 行里 **1,779 行是注释**，其中 34 块函数文档（185 行）本该跟着函数走、
 * 却留在组件里挨着一行 `// xxx 已搬到 yyy.js` 的桩 —— 这是 2026-10-31 那批搬家留下的断层。
 *
 * 本文件钉两件事：
 *   s1 河流调参常量**只在** `scenario/riverTuning.js` 定义，SFC 只 import（不许再抄回去）；
 *   s2 桩上方**不许再挂孤立文档块**（要搬就连文档一起搬，别把“为什么这么写”留在原地）；
 *   s3 上面两条各有一个负向探针（否则判据空转，下次照样绿）。
 *
 * 用法：node scripts/tests/unit/test_scenario_map_slim.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const R = path.join(ROOT, 'src', 'renderer', 'src');
const SFC = path.join(R, 'components', 'ScenarioMap.vue');
const TUNING = path.join(R, 'scenario', 'riverTuning.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** index 是 LF、工作树是 CRLF —— 读源码先归一化（2026-11-03 假红的来源） */
function readText(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }

const SRC = readText(SFC);
const TUNING_SRC = readText(TUNING);

/** 本批搬走的常量（唯一来源 = riverTuning.js） */
const TUNING_NAMES = [
  'RIVER_TRACE_MIN_STEP_PX', 'RIVER_TARGET_NODES', 'RIVER_NODE_SPACING_PX',
  'RIVER_MIN_NODES', 'RIVER_MAX_NODES', 'RIVER_MAX_DRAFT_POINTS',
  'RIVER_HANDLE_MAX', 'RIVER_HANDLE_MIN_ZOOM', 'RIVER_BRUSH_MIN_POINTS',
  'RIVER_ERASE_RADIUS_PX', 'RIVER_ERASE_MIN_STEP_PX',
  'RIVER_WIDTH_DATA_SCALE', 'RIVER_WIDTH_DEFAULT', 'RIVER_MIN_SCREEN_PX',
  'RIVER_MIN_SCREEN_CAP_PX', 'RIVER_WORLD_FLOOR',
  'RIVER_MEANDER_RATIO', 'RIVER_MEANDER_MAX_PX',
  'RIVER_PATH_MAX', 'RIVER_PATH_MIN_POINTS', 'RIVER_PATH_CONTROL_POINTS',
  'RIVER_NET_CURVE_SUBDIV', 'RIVER_FLOW_KEEP_RATIO', 'RIVER_NET_CELL_PX_OK',
  'RIVER_NET_MIN_PX_BASE', 'RIVER_NET_MIN_PX_MAX', 'RIVER_CURVE_SUBDIV',
  'RIVER_BRANCH_SNAP_PX', 'RIVER_SMOOTH_SOURCE_HEIGHT',
];

/**
 * 桩上方是否挂着“本该跟函数走”的注释块。
 * @returns {Array<{line:number, stub:string, doc:number}>}
 */
function strandedDocs(src) {
  const lines = src.split('\n');
  const S = lines.findIndex((l) => /^<script setup>/.test(l));
  const E = lines.findIndex((l) => /^<\/script>/.test(l));
  const out = [];
  for (let i = Math.max(S, 0); i < (E < 0 ? lines.length : E); i++) {
    // ⚠️ 只认**桩**的形状：`// <标识符> 已搬到 <文件>.js`。
    //    别用“行里含‘已搬到’”—— 渲染循环里那条“省界…实现已搬到 provinces.js”
    //    是贴在真语句上的说明，按子串判会把正常代码判成滞留（第一版就这么误报过）。
    if (!/^\s*\/\/ [A-Za-z_$][\w$]* 已搬到 [\w/]+\.js/.test(lines[i])) continue;
    let j = i - 1;
    while (j > S && lines[j].trim() === '') j--;
    const t = lines[j].trim();
    // 紧邻上一行是“文档块结尾”或“// 说明”就算滞留；别的桩不算（空桩连着桩很正常）
    const isDocEnd = /\*\/$/.test(t);
    const isLineDoc = /^\/\//.test(t) && !/已搬到/.test(t) && !/^\/\/\s*[═─]/.test(t);    if (!isDocEnd && !isLineDoc) continue;
    let begin = j;
    if (isDocEnd) {
      while (begin > S && !/^\s*\/\*\*?/.test(lines[begin])) begin--;
    } else {
      while (begin > S && /^\/\//.test(lines[begin - 1]) && !/已搬到/.test(lines[begin - 1])
        && !/^\/\/\s*[═─]/.test(lines[begin - 1])) begin--;
    }
    out.push({ line: i + 1, stub: lines[i].trim(), doc: j - begin + 1, at: begin + 1 });
  }
  return out;
}

function main() {
  check('s1 河流调参常量只在 scenario/riverTuning.js 定义（SFC 里不许再出现 `const RIVER_x =`）', () => {
    assert(fs.existsSync(TUNING), `找不到 ${TUNING} —— 常量该在这个文件里`);
    const missing = TUNING_NAMES.filter((n) => !new RegExp(`^export const ${n} = `, 'm').test(TUNING_SRC));
    assert(!missing.length, `riverTuning.js 缺这些导出：${missing.join(', ')}`);
    const dup = TUNING_NAMES.filter((n) => new RegExp(`^\\s*const ${n} = `, 'm').test(SRC));
    assert(!dup.length, `ScenarioMap.vue 里又自己定义了一份：${dup.join(', ')}`
      + '（两份实现不会报错，只会改一处另一处不变）');
    return `${TUNING_NAMES.length} 个常量单源`;
  });

  check('s1b 搬走的常量必须 import 进 SFC（真机探针从 setupState 读；少一个就静默读到 undefined）', () => {
    // ⚠️ 不能用 `import \{([\s\S]*?)\}` —— 贪婪跨文件会把前面几百个 import 全吞进来，
    //    于是“缺一个”永远查不出来（这条判据第一版就是这么空转的）。定位到 riverTuning 那一条。
    const anchor = SRC.indexOf("from '../scenario/riverTuning'");
    assert(anchor > 0, "ScenarioMap.vue 没有 `import { … } from '../scenario/riverTuning'`");
    const open = SRC.lastIndexOf('import {', anchor);
    assert(open > 0 && anchor - open < 2000, 'riverTuning 的 import 语句形状不对（找不到配对的 `import {`）');
    const body = SRC.slice(open + 'import {'.length, SRC.lastIndexOf('}', anchor));
    const imported = new Set(body.split(',').map((s) => s.trim()).filter(Boolean));
    assert(imported.size >= 20 && imported.size <= 60,
      `解析出来的 import 名字个数是 ${imported.size}（应在 20~60 之间）—— 解析口径坏了，这条会空转`);
    const missing = TUNING_NAMES.filter((n) => !imported.has(n));
    assert(!missing.length, `没 import：${missing.join(', ')} —— `
      + '`tests/tools/_shot01/_shot04/_shot07/_probe_river_visual` 读 `sc.RIVER_*`，'
      + '读到 undefined 会各自回落成写死的默认值 = 判据假绿');
    return `${imported.size} 个名字`;
  });

  check('s2 桩（`// xxx 已搬到 yyy.js`）上方不许再挂孤立文档块 —— 要搬就连“为什么”一起搬', () => {
    const bad = strandedDocs(SRC);
    assert(!bad.length, bad.slice(0, 3).map((b) => `L${b.at}-${b.line} 的 ${b.doc} 行文档挂在一个桩上方`)
      .join('；') + `（共 ${bad.length} 处）—— 函数走了、文档留在原地，等于知识只存在于没人读的文件里`);
    return '0 处滞留文档';
  });

  // 负向探针：合成“文档 + 桩”，检测器必须点名（否则 s2 是空转）
  check('s2b 负向探针：合成一段“文档块 + 桩”→ 必须被 s2 的检测器报出来', () => {
    const probe = [
      '<script setup>',
      '/**',
      ' * 这条规则很重要：为什么是这个数。',
      ' */',
      '// doTheThing 已搬到 misc.js（2026-10-31）',
      '</script>',
    ].join('\n');
    const hit = strandedDocs(probe);
    assert(hit.length === 1, `没报出来：${JSON.stringify(hit)}`);
    // 反面对照：文档紧贴**真函数**（不是桩）时不许报 —— 那是最正常的写法
    const okProbe = [
      '<script setup>',
      '/** 正常文档 */',
      'function doTheThing() {}',
      '</script>',
    ].join('\n');
    assert(strandedDocs(okProbe).length === 0, '文档贴在真函数上被误报了');
    return '滞留 → 红；贴在真函数上 → 绿';
  });

  check('s2c 反面对照：连续多个桩（中间没有文档）不许被误报', () => {
    const probe = [
      '<script setup>',
      '// aaa 已搬到 misc.js（2026-10-31）',
      '',
      '// bbb 已搬到 misc.js（2026-10-31）',
      '</script>',
    ].join('\n');
    assert(strandedDocs(probe).length === 0, '空桩连着空桩被误报了（这类残留是正常的搬家记录）');
    return '0 误报';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== ScenarioMap 瘦身棘轮 ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

try { main(); } catch (err) { console.error(err); process.exit(1); }
