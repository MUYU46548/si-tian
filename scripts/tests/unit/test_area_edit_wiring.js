#!/usr/bin/env node
/**
 * Node 单元测试：AreaMap 编辑基本功的源码守卫（2026-12-23，P0 照抄清单）
 *
 * 背景：暮雨 12-23 “编辑体验还不如 windows 画图真是要炸了” → 查同类（Azgaar FMG / OFMP）后照抄：
 *   点谁选谁（text/marker/route/zone）→ 选中出属性条改名+删除 → 道路控制点 拖/加/删 → zone 整块拖。
 *   （取证与出处：docs/plan/AREA_EDITOR_RESEARCH_20261223.md）
 *
 * 守：
 *   ① 四类选中 ref + 统一命中 pickAreaObjectAt（text/marker/route/zone 全有）+ 点空白取消
 *   ② AreaMap 里 8 个 store 编辑接口不再零调用（updateArea… / removeArea…）
 *   ③ 属性条模板（bar/name/delete/route-hint）；Delete 键删选中对象；Esc 先取消选择
 *   ④ 道路控制点拖/加/删 + zone 整块拖 的拖拽接线（routeVertexDrag / zoneMoveDrag）
 *  负向探针：去掉 removeAreaRoute 调用、去掉路由提示 → 必须报红。
 *
 * 用法：node scripts/tests/unit/test_area_edit_wiring.js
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

function checkSelectionRefs(src = SRC) {
  for (const ref of ['selectedRoute', 'selectedMarker', 'selectedText', 'selectedZone']) {
    assert(new RegExp('const ' + ref + ' = ref\\(null\\)').test(src), '缺选中 ref：' + ref);
  }
  assert(/const areaObjectSelection = computed\(/.test(src), '缺 areaObjectSelection 计算属性');
  for (const k of ['zone', 'route', 'marker', 'text']) {
    assert(new RegExp(`kind: '${k}'`).test(src), 'selected 种类缺：' + k);
  }
  return '4 类选中 ref + areaObjectSelection';
}

function checkFromHit() {
  const m = SRC.match(/function pickAreaObjectAt\([\s\S]*?\n\}\n/);
  assert(m, '缺 pickAreaObjectAt');
  const body = m[0];
  for (const [kw, label] of [['hitTextLabel', 'text'], ['nearestPolylineSegment', 'route'], ['hitZonePolygon', 'zone'], ['areaMarkers', 'marker']]) {
    assert(body.includes(kw), `pickAreaObjectAt 缺 ${label} 命中（${kw}）`);
  }
  return '文本→标记→道路→区域 四类命中齐全';
}

function checkStoreCalls(src = SRC) {
  const calls = ['updateAreaZone', 'updateAreaRoute', 'updateAreaMarker', 'updateAreaTextLabel',
    'removeAreaZone', 'removeAreaRoute', 'removeAreaMarker', 'removeAreaTextLabel'];
  const missing = calls.filter((fn) => !new RegExp(`store\\.${fn}\\(`).test(src));
  assert(missing.length === 0, 'AreaMap 里这些 store 接口仍零调用：' + missing.join(', '));
  return '8 个 store 编辑接口都有 UI 调用';
}

function checkBarTemplate(src = SRC) {
  for (const id of ['area-object-bar', 'area-object-name', 'area-object-delete', 'area-object-close', 'area-route-hint']) {
    assert(new RegExp(`data-testid="${id}"`).test(src), '模板缺 data-testid="' + id + '"');
  }
  const m = src.match(/data-testid="area-route-hint"[\s\S]*?<\/span>/);
  assert(m, '缺道路操作提示（area-route-hint）');
  const hint = m[0];
  for (const kw of ['拖控制点', '点线', '点已有点', '新建道路']) {
    assert(hint.includes(kw), '道路提示缺关键词：' + kw);
  }
  return '属性条 + 道路四句提示齐全';
}

function checkKeys(src = SRC) {
  const del = src.match(/if \(e\.key === 'Delete' && !isEditingInput\) \{([\s\S]*?)\n  \}/);
  assert(del && /areaObjectSelection\.value/.test(del[1]) && /deleteSelectedAreaObject/.test(del[1]), 'Delete 键未接选中对象删除');
  const esc = src.match(/if \(e\.key === 'Escape' && !isEditingInput\) \{([\s\S]*?)\n  \}/);
  assert(esc && /areaObjectSelection\.value/.test(esc[1]) && /clearAreaSelection/.test(esc[1]), 'Esc 未先取消对象选择');
  return 'Delete 删选中对象 / Esc 先取消选择';
}

function checkRoutePoints(src = SRC) {
  assert(/function handleSelectedRouteClick\(/.test(src), '缺 handleSelectedRouteClick（点已有点删点 / 点线加点）');
  assert(/route\.points\.length < 3\) return true;/.test(src), '缺“少于 3 点不许删点”的约束');
  assert(/hitRouteVertex/.test(src) && /nearestPolylineSegment\(route\.points/.test(src), '点选逻辑缺控制点/线段命中');
  return '选中道路：点已有点=删点（<3 点禁删）、点线=加点';
}

function checkDragWiring(src = SRC) {
  assert(/const routeVertexDrag = ref\(null\)/.test(src) && /const zoneMoveDrag = ref\(null\)/.test(src), '缺拖拽进行态 ref');
  assert(/routeVertexDrag\.value = \{ routeId: selectedRoute\.value\.id/.test(src), '缺道路控制点拖拽起点');
  assert(/zoneMoveDrag\.value = \{/.test(src), '缺区域整块拖拽起点');
  const routeCommit = src.match(/store\.updateAreaRoute\(props\.areaNode\.id, route\.id, \{[\s\S]*?\}, snapshot\);/);
  assert(routeCommit, '道路控制点松手未以拖前快照提交（undo 会坏）');
  const zoneMoveCommit = src.match(/store\.updateAreaZone\(props\.areaNode\.id, zone\.id, \{[\s\S]*?\}, snapshot\);/);
  assert(zoneMoveCommit, '区域整块拖松手未以拖前快照提交');
  return '控制点拖 / 区域整块拖 + 拖前快照提交';
}

check('① 四类选中 ref + 统一属性条数据源', checkSelectionRefs);
check('② pickAreaObjectAt 四类命中齐全', checkFromHit);
check('③ 8 个 store 编辑接口在 AreaMap 有调用（原为零调用）', checkStoreCalls);
check('④ 属性条模板 + 道路四句提示', checkBarTemplate);
check('⑤ Delete 删选中对象 / Esc 先取消选择', checkKeys);
check('⑥ 选中道路：点已有点删点 / 点线加点', checkRoutePoints);
check('⑦ 拖拽接线：控制点拖 + 区域整块拖（快照提交）', checkDragWiring);
check('⑧ 复用 OFMP（MIT）纯几何模块（line-math + simplify）', () => {
  assert(SRC.includes("from '../utils/ofmp/simplify.js'"), 'AreaMap 未复用 OFMP simplify.js');
  assert(/data-testid="area-route-simplify"/.test(SRC), '缺“简化道路”按钮');
  const hit = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'areaHit.js'), 'utf8');
  assert(hit.includes("from './ofmp/line-math.js'"), 'areaHit 未复用 OFMP line-math.js');
  return 'OFMP MIT 纯几何已接线（最近线段 + 简化）';
});

check('负向探针：删掉 removeAreaRoute 调用 / 删掉道路提示 → 必须报红', () => {
  const withoutRemove = SRC.replace(/store\.removeAreaRoute\(/g, 'removeAreaRouteDisabled(');
  let a = false;
  try { checkStoreCalls(withoutRemove); } catch (_) { a = true; }
  assert(a, '负向探针没抓住 removeAreaRoute 零调用');

  const withoutHint = SRC.replace(/data-testid="area-route-hint"[\s\S]*?<\/span>/, '');
  let b = false;
  try { checkBarTemplate(withoutHint); } catch (_) { b = true; }
  assert(b, '负向探针没抓住缺提示');
  return '两条都抓住了';
});

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? '✅ ' : '❌ ') + r.name + (r.detail ? ' — ' + r.detail : ''));
console.log(`\n=== AreaMap 编辑基本功接线：${results.length - bad.length}/${results.length} 通过 ===`);
process.exit(bad.length === 0 ? 0 : 1);
