// test_label_feedback_gate.js — 手动标签反馈（2026-12-13）源码闸门
//
// 用户：「不知道有没有选中、点下去没反应」。这里守四件：
//   · 命中框必须是文字盒（不是领土包围盒）；
//   · T 工具点中有“已选中”回执；点空白先“这里没有可移动的地名”；
//   · 画布层在 labels.polity 之后画悬停/选中虚线框，且基帧构建期间不画；
//   · 相机/工具/图层变化时清选中态。
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const R = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

const LABELS = R('src/renderer/src/scenario/layers/labels.js');
const CLICK = R('src/renderer/src/scenario/interaction/canvasClick.js');
const MAP = R('src/renderer/src/components/ScenarioMap.vue');
const FB = R('src/renderer/src/scenario/interaction/labelFeedback.js');

const results = [];
function check(name, fn) {
  try { const note = fn(); results.push({ name, ok: true, note: note || '' }); }
  catch (e) { results.push({ name, ok: false, note: e.message }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

check('a 命中框是文字盒（box: tb），不是领土 bbox', () => {
  const i = LABELS.indexOf('function hitTestAreaLabel');
  assert(i >= 0, '缺 hitTestAreaLabel');
  const src = LABELS.slice(i, i + 2200);
  assert(src.includes('const tb ='), '没有计算文字盒 tb');
  assert(src.includes('box: tb'), 'hit 没带 box: tb');
  assert(!src.includes('box: b'), '还在用领土 bbox 当命中框');
  return 'tb';
});

check('b T 工具点中有“已选中”、点空白有“这里没有可移动”', () => {
  assert(CLICK.includes('已选中“'), '缺“已选中”回执');
  assert(CLICK.includes('这里没有可移动的地名'), '缺空白回执');
  assert(CLICK.includes('pendingLabelMove.value'), 'pending 仍是旧本地变量?');
  assert(!CLICK.includes('let pendingLabelMove = null'), '还留着本地 pendingLabelMove');
  assert(CLICK.includes('armBlankNew') && CLICK.includes('consumeBlankNew'), '缺空白二次确认');
  return '两份回执';
});

check('c 画布层在 labels.polity 之后画虚线框，且基帧期间不画', () => {
  const iLabel = MAP.indexOf("profRun(prof, 'labels.polity'");
  const iDraw = MAP.indexOf('drawLabelFeedback(ctx.value');
  assert(iLabel >= 0 && iDraw > iLabel, '虚线框不在 labels.polity 之后');
  assert(MAP.includes('if (!strokeBaseBuilding) drawLabelFeedback'), '基帧构建期间也会画进去');
  return '顺序 ok';
});

check('d 悬停/选中/清理都在 labelFeedback.js', () => {
  assert(FB.includes('setLineDash'), '没有虚线');
  assert(FB.includes("'grab'"), '没有 grab 光标');
  assert(FB.includes('watch([cameraX, cameraY, cameraScale]'), '相机变化没清');
  assert(FB.includes('watch(tool,'), '工具变化没清');
  assert(FB.includes('clearLabelFeedback'), '缺清理');
  return 'hover/clear';
});

check('e ScenarioMap 装上 installLabelHover', () => {
  assert(MAP.includes('installLabelHover({ canvas, labelLayers'), '没装悬停');
  assert(MAP.includes('labelHover') && MAP.includes('pendingLabelMove'), '没读反馈状态');
  return 'installed';
});

check('f 清选中态的同时清掉状态栏回执（2026-12-18）', () => {
  assert(FB.includes("if (typeof onClear === 'function') onClear()"), '清状态时没调 onClear');
  assert(/watch\(\[cameraX, cameraY, cameraScale\], clearByUi\)/.test(FB), '相机变化还只清框不清回执');
  assert(MAP.includes('onClear: clearLabelHint'), 'ScenarioMap 没接 clearLabelHint');
  assert(MAP.includes("function clearLabelHint()") && MAP.includes("已选中“"), '没定义回执清理函数');
  return 'onClear';
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}  —— ${r.note}`);
console.log(`\n=== 手动标签反馈 ${results.length - failed.length}/${results.length} 通过 ===`);
if (failed.length) process.exit(1);
