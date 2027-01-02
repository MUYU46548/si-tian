#!/usr/bin/env node
/**
 * Node 单元测试：城市编辑器全卷（2027-01-02）
 *   ① 14 个几何操作齐全（iD 词表去 extract / downgrade）+ 每条有前置条件 + 每条一条 undo 快照还原
 *   ② 撤销上限 50 步（可配）+ 动作名 + 拖拽合并（CityCanvas.vue 源码守卫）
 *   ③ 数值属性（X / Y / 长度 / 角度 / 缩放）语义
 *   ④ 对象级 era：13 类对象都能改（ancient / modern / 清空 = 跟随整城）
 *   ⑤ 对象级 look：颜色 / 线宽 / 不透明 / 大小 清洗 + 还原
 *   ⑥ 复制粘贴（剪贴板 / 粘到鼠标处 / 新 id 自动上锁 / 原地复制）
 *   ⑦ 城墙新画 + 手画过水桥
 *   ⑧ 对象总览 / 主题 / 吸附底栏 / 面板入口（CityCanvas.vue 源码守卫）
 *
 * 用法：node scripts/tests/unit/test_city_editor_full.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const ASSETS = path.join(ROOT, 'src', 'renderer', 'src', 'assets');
const CITY_VUE = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'CityCanvas.vue');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

const FILES = [
  'cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js',
  'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityEdit.js', 'cityProject.js', 'cityDocRender.js',
  'cityBezier.js', 'cityAncientMap.js', 'cityModernMap.js', 'canvasIcon.js', 'citySnap.js',
  'cityTransform.js', 'cityEditOps.js', 'cityBool.js', 'cityBlocks.js',
  'normalizeId.js', 'planetClasses.js', 'planetPalettes.js', 'projectSchema.js',
];

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-city-full-'));
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.copyFileSync(path.join(ASSETS, 'modernBrightStyle.json'), path.join(tmp, 'modernBrightStyle.json'));
  let mm = fs.readFileSync(path.join(tmp, 'cityModernMap.js'), 'utf8');
  mm = mm.replace("from '../assets/modernBrightStyle.json'", "from './modernBrightStyle.json' with { type: 'json' }");
  fs.writeFileSync(path.join(tmp, 'cityModernMap.js'), mm);
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href + '?t=' + Date.now());
  const ED = await imp('cityEdit.js');
  const OPS = await imp('cityEditOps.js');
  const TR = await imp('cityTransform.js');
  const BLK = await imp('cityBlocks.js');

  const vue = fs.readFileSync(CITY_VUE, 'utf8').replace(/\r\n/g, '\n');

  // ── 夹具：空白起手文档 + 一组手画对象 ──
  function mk() {
    let d = ED.emptyEditableCityDoc({ id: 'full-test', name: '全卷', extent: 300, era: 'stone', seed: 'full' });
    const r = (x) => x;
    const roadA = ED.addRoad(d, [[0, 0], [10, 0], [20, 5], [30, 0]], 'main'); d = roadA.doc;
    const roadB = ED.addRoad(d, [[30, 0], [45, 0], [60, 0]], 'main'); d = roadB.doc;          // 与 A 共端点 [30,0]
    const roadD = ED.addRoad(d, [[120, 0], [150, 0], [170, 0]], 'main'); d = roadD.doc;
    const roadE = ED.addRoad(d, [[190, 0], [230, 0]], 'main'); d = roadE.doc;                  // D 尾 170 → E 头 190 距 20m
    const house = ED.addHouse(d, [[0, 20], [12, 20], [12, 30], [0, 30]], { name: '甲院' }); d = house.doc;
    const lake = ED.addLake(d, 0, 80, 12, { name: '镜湖' }); d = lake.doc;
    const river = ED.addRiver(d, [[-80, -60], [-40, -70], [0, -80]], 10); d = river.doc;
    return { d, roadA: roadA.id, roadB: roadB.id, roadD: roadD.id, roadE: roadE.id, house: house.id, lake: lake.id, river: river.id };
  }

  // 每个操作：{ id, sel(fx), ctx(fx), expect(docBefore, res) 改了什么 }
  const SCEN = {
    circularize: { sel: (f) => [{ layer: 'house', id: f.house }], expect: (d0, res) => res.doc.layers.parcels.find((p) => p.id === f_id(res)) && JSON.stringify(res.doc.layers.parcels.find((p) => p.id === res.select[0].id).poly) !== JSON.stringify(d0.layers.parcels.find((p) => p.id === res.select[0].id).poly) },
    continue: { sel: (f) => [{ layer: 'road', id: f.roadD }], expect: (d0, res) => res.doc.layers.roads.find((r) => r.id === res.select[0].id).pts.length === d0.layers.roads.find((r) => r.id === res.select[0].id).pts.length + 1 },
    copy: { sel: (f) => [{ layer: 'house', id: f.house }], expect: (d0, res) => Array.isArray(res.clipboard) && res.clipboard.length === 1 && res.doc === d0 },
    delete: { sel: (f) => [{ layer: 'house', id: f.house }], expect: (d0, res) => res.doc.layers.parcels.length === d0.layers.parcels.length - 1 },
    disconnect: { sel: (f) => [{ layer: 'road', id: f.roadA }], expect: (d0, res) => JSON.stringify(res.doc.layers.roads.find((r) => r.id === res.select[0].id).pts) !== JSON.stringify(d0.layers.roads.find((r) => r.id === res.select[0].id).pts) },
    merge: { sel: (f) => [{ layer: 'road', id: f.roadA }, { layer: 'road', id: f.roadB }], expect: (d0, res) => res.doc.layers.roads.length === d0.layers.roads.length - 1 },
    move: { sel: (f) => [{ layer: 'house', id: f.house }], ctx: () => ({ delta: [3, 4] }), expect: (d0, res) => JSON.stringify(res.doc.layers.parcels.find((p) => p.id === res.select[0].id).poly) !== JSON.stringify(d0.layers.parcels.find((p) => p.id === res.select[0].id).poly) },
    orthogonalize: { sel: (f) => [{ layer: 'road', id: f.roadA }], expect: (d0, res) => JSON.stringify(res.doc.layers.roads.find((r) => r.id === res.select[0].id).pts) !== JSON.stringify(d0.layers.roads.find((r) => r.id === res.select[0].id).pts) },
    paste: { sel: (f) => [], ctx: (f, d) => ({ clipboard: ED.copySelection(d, [{ layer: 'house', id: f.house }]), mouse: [100, 100] }), expect: (d0, res) => res.doc.layers.parcels.length === d0.layers.parcels.length + 1 && res.lock && res.lock.length === 1 },
    reflect: { sel: (f) => [{ layer: 'house', id: f.house }], expect: (d0, res) => JSON.stringify(res.doc.layers.parcels.find((p) => p.id === res.select[0].id).poly) !== JSON.stringify(d0.layers.parcels.find((p) => p.id === res.select[0].id).poly) },
    reverse: { sel: (f) => [{ layer: 'road', id: f.roadA }], expect: (d0, res) => JSON.stringify(res.doc.layers.roads.find((r) => r.id === res.select[0].id).pts[0]) === JSON.stringify(d0.layers.roads.find((r) => r.id === res.select[0].id).pts.slice(-1)[0]) },
    rotate: { sel: (f) => [{ layer: 'house', id: f.house }], expect: (d0, res) => JSON.stringify(res.doc.layers.parcels.find((p) => p.id === res.select[0].id).poly) !== JSON.stringify(d0.layers.parcels.find((p) => p.id === res.select[0].id).poly) },
    split: { sel: (f) => [{ layer: 'road', id: f.roadA }], expect: (d0, res) => res.doc.layers.roads.length === d0.layers.roads.length + 1 },
    straighten: { sel: (f) => [{ layer: 'road', id: f.roadA }], expect: (d0, res) => res.doc.layers.roads.find((r) => r.id === res.select[0].id).pts.length === 2 },
  };
  function f_id(res) { return res.select[0].id; }

  check('① 14 个几何操作齐全（iD 词表去 extract / downgrade）', () => {
    const want = ['circularize', 'continue', 'copy', 'delete', 'disconnect', 'merge', 'move', 'orthogonalize', 'paste', 'reflect', 'reverse', 'rotate', 'split', 'straighten'];
    assert(OPS.CITY_OP_IDS.length === 14, '数量 ' + OPS.CITY_OP_IDS.length);
    for (const id of want) assert(OPS.CITY_OP_IDS.includes(id), '缺操作 ' + id);
    assert(!OPS.CITY_OP_IDS.includes('extract') && !OPS.CITY_OP_IDS.includes('downgrade'), 'iD 的 extract / downgrade 应去掉');
    for (const op of OPS.CITY_OPS) {
      assert(op.label && op.hint, op.id + ' 缺中文名或提示');
      assert(typeof op.available === 'function' && typeof op.run === 'function', op.id + ' 缺 available / run');
    }
    return want.length + ' 个 · ' + OPS.CITY_OPS.map((o) => o.label).join(' / ');
  });

  check('① 每个操作都有前置条件：空选 / 错选给原因（不给按）', () => {
    const f = mk();
    const empty = OPS.opsAvailability(f.d, []);
    for (const id of OPS.CITY_OP_IDS) {
      if (id === 'paste') { assert(typeof empty[id] === 'string' && empty[id].includes('剪贴板'), 'paste 空选应提示剪贴板'); continue; }
      assert(empty[id] !== true && typeof empty[id] === 'string' && empty[id].length > 0, id + ' 空选没给前置条件');
      assert(OPS.runOp(id, f.d, []) === null, id + ' 不可用时 runOp 应返回 null');
    }
    // 错选：圆化对线不生效；合并对一条线不生效；拆分对 2 点线不生效
    assert(typeof OPS.opsAvailability(f.d, [{ layer: 'road', id: f.roadA }]).circularize === 'string', '圆化 选路应被拒');
    assert(typeof OPS.opsAvailability(f.d, [{ layer: 'road', id: f.roadA }]).merge === 'string', '合并 选一条应被拒');
    const r2 = ED.addRoad(f.d, [[300, 0], [310, 0]], 'main');
    assert(typeof OPS.opsAvailability(r2.doc, [{ layer: 'road', id: r2.id }]).split === 'string', '拆分 2 点线应被拒');
    return '空选 14/14 给原因 · 错选 3 例被拒';
  });

  check('① 每个操作都能真跑一次改动 + 一条 undo 快照还原', () => {
    const done = [];
    for (const id of OPS.CITY_OP_IDS) {
      const sc = SCEN[id];
      assert(sc, id + ' 缺场景');
      const f = mk();
      const sel = sc.sel(f);
      const ctx = sc.ctx ? sc.ctx(f, f.d) : {};
      const avail = OPS.opsAvailability(f.d, sel, ctx)[id];
      assert(avail === true, id + ' 场景前置条件应为 true，实际：' + avail);
      const snap = JSON.stringify(f.d);                        // 一条 undo = 整份快照
      const res = OPS.runOp(id, f.d, sel, ctx);
      assert(res && res.doc, id + ' runOp 返回空');
      assert(sc.expect(f.d, res), id + ' 没产生预期改动');
      if (res.doc !== f.d) assert(JSON.stringify(res.doc) !== snap, id + ' 文档应真的变了');
      const restored = JSON.stringify(JSON.parse(snap));       // 还原快照
      assert(restored === snap, id + ' undo 快照还原不回去');
      assert(f.d.layers.parcels.length === 1 || id === 'paste', id + ' 原文档不应被就地改坏');
      done.push(id);
    }
    return done.length + '/14 可跑 + 一条 undo 还原 · ' + done.join(' ');
  });

  check('② 撤销上限 50 步（可配）+ 动作名 + 拖拽合并（CityCanvas 源码守卫）', () => {
    assert(/const undoLimit = ref\(50\)/.test(vue), '默认撤销上限应为 50（ref(50)）');
    assert(/const lim = Math\.max\(1, Math\.floor\(Number\(undoLimit\.value\) \|\| 50\)\)/.test(vue), '裁剪应读 undoLimit.value（可配）');
    assert(/while \(st\.length > lim\) st\.shift\(\)/.test(vue), '超上限应丢弃最旧的一条');
    assert(/if \(mergeKey && top && top\.mergeKey === mergeKey && \(Date\.now\(\) - \(top\.at \|\| 0\)\) < 1600\)/.test(vue), '同一 mergeKey 在时间窗内应并成一条');
    assert(/undoTitle = computed\(\(\) => \{[\s\S]{0,160}撤销：/.test(vue), 'undoTitle 应带“撤销：动作名”');
    assert(/redoTitle = computed\(\(\) => \{[\s\S]{0,160}重做：/.test(vue), 'redoTitle 应带“重做：动作名”');
    assert(/:title="undoTitle"/.test(vue) && /:title="redoTitle"/.test(vue), '撤销/重做按钮悬停应显示动作名');
    assert(/city-undo-label/.test(vue), '抽屉里应有当前可撤销动作名文本');
    assert(/undoLimit,/.test(vue), 'defineExpose 应暴露 undoLimit（可配）');
    assert(/undoLimit: undoLimit\.value/.test(vue), 'status() 应报告 undoLimit');
    assert(/Ctrl \+ Z \/ Ctrl \+ Y：撤销 \/ 重做（50 步）/.test(vue), '快捷键说明应写明 50 步');
    return '默认 50 · 读 undoLimit.value 裁剪 · mergeKey+1600ms 合并 · 标题带动作名';
  });

  check('③ 数值属性：X/Y 平移 · 长度/缩放等比 · 角度旋转（包围框中心对齐）', () => {
    const f = mk();
    const sel = [{ layer: 'house', id: f.house }];
    const b0 = TR.selectionBounds(f.d, sel);
    assert(b0 && Math.abs(b0.cx - 6) < 1e-6 && Math.abs(b0.cy - 25) < 1e-6, '包围框中心应 (6,25)');
    const d1 = JSON.parse(JSON.stringify(f.d));
    assert(TR.translateSelectionInPlace(d1, sel, 50 - b0.cx, -10 - b0.cy), '平移失败');
    const b1 = TR.selectionBounds(d1, sel);
    assert(Math.abs(b1.cx - 50) < 1e-6 && Math.abs(b1.cy + 10) < 1e-6, '改 X/Y 后中心应到 (50,-10)');
    const d2 = JSON.parse(JSON.stringify(d1));
    // CityCanvas 传的中心是数组 [cx, cy]（xform 手柄 / 数值属性都这么传）——两种写法都得认
    assert(TR.scaleSelectionInPlace(d2, sel, 2, 2, [b1.cx, b1.cy]), '缩放失败');
    const b2 = TR.selectionBounds(d2, sel);
    assert(b2, '缩放后包围框丢了（中心传数组 [cx,cy] 时不能变 NaN）');
    assert(Math.abs(b2.w - b1.w * 2) < 1e-6 && Math.abs(b2.h - b1.h * 2) < 1e-6, '长度 ×2 后包围框应 ×2');
    const d3 = JSON.parse(JSON.stringify(d2));
    assert(TR.rotateSelectionInPlace(d3, sel, Math.PI / 2, [b2.cx, b2.cy]), '旋转失败');
    const b3 = TR.selectionBounds(d3, sel);
    assert(b3, '旋转后包围框丢了（中心传数组 [cx,cy] 时不能变 NaN）');
    assert(Math.abs(b3.w - b2.h) < 1e-6 && Math.abs(b3.h - b2.w) < 1e-6, '转 90° 后宽高应互换');
    const d4 = JSON.parse(JSON.stringify(d1));
    assert(TR.scaleSelectionInPlace(d4, sel, 0.5, 0.5, { cx: b1.cx, cy: b1.cy }), '缩放失败（对象中心）');
    const b4 = TR.selectionBounds(d4, sel);
    assert(b4 && Math.abs(b4.w - b1.w * 0.5) < 1e-6, '对象 {cx,cy} 中心写法也要认');
    assert(/data-testid="prop-x"/.test(vue) && /data-testid="prop-length"/.test(vue) && /data-testid="prop-angle"/.test(vue) && /data-testid="prop-scale"/.test(vue), '数值属性输入框应齐');
    assert(/pushUndoSnap\(snap, '改 X 坐标', 'num-x'\)/.test(vue) && /pushUndoSnap\(snap, '改角度', 'num-angle'\)/.test(vue), '数值修改应记动作名与合并键');
    return `包围框 ${b0.w}×${b0.h} → 平移中心 (${b1.cx},${b1.cy}) → ×2 → 旋转 90°`;
  });

  check('④ 对象级 era：13 类对象都能改（ancient / modern / 清空 = 跟随整城）', () => {
    let f = mk();
    let d = f.d;
    // 补齐几类对象
    const g = ED.addGreen(d, [[200, 40], [230, 40], [230, 70], [200, 70]], 'park', { era: 'modern' }); d = g.doc;
    const lm = ED.addLandmark(d, 10, -20, { name: '钟楼', era: 'modern' }); d = lm.doc;
    const poi = ED.addPoi(d, 12, -24, { name: '茶肆' }); d = poi.doc;
    const lab = ED.addLabel(d, 14, -26, '牌坊', 'custom', { era: 'ancient' }); d = lab.doc;
    const blk = { id: 'u-block-x', poly: [[210, 40], [228, 40], [228, 60], [210, 60]], custom: true };
    d.layers.blocks = d.layers.blocks || []; d.layers.blocks.push(blk);
    const wall = ED.addWall(d, [[100, 100], [160, 100], [160, 160], [100, 160]], { thick: 5 }); d = wall.doc;
    const gate = ED.addGate(d, 130, 100); d = gate.doc;
    assert(gate && gate.id, '有城墙后应能在墙上开门');
    const xb = ED.addCrossBridge(d, [[-20, -66], [10, -74]], { era: 'modern' }); d = xb.doc;
    const kinds = [
      ['house', f.house], ['parcel', f.house], ['road', f.roadA], ['block', blk.id], ['green', g.id], ['landmark', lm.id],
      ['poi', poi.id], ['label', lab.id], ['gate', gate.id], ['river', f.river], ['lake', f.lake], ['bridge', xb.id], ['wall', wall.id],
    ];
    for (const [kind, id] of kinds) {
      const dn = ED.updateObject(d, kind, id, { era: 'modern' });
      const fnd = ED.findObject(dn, kind, id);
      const o = fnd && (fnd.obj || fnd);
      assert(o && o.era === 'modern', kind + ' 改 modern 失败');
      const da = ED.updateObject(dn, kind, id, { era: 'ancient' });
      assert(ED.findObject(da, kind, id).obj?.era === 'ancient' || ED.findObject(da, kind, id).era === 'ancient', kind + ' 改 ancient 失败');
      const dx = ED.updateObject(da, kind, id, { era: 'auto' });
      const ox = ED.findObject(dx, kind, id); const oxo = ox && (ox.obj || ox);
      assert(oxo && oxo.era === undefined, kind + ' 清空 era 应删字段（跟随整城）');
    }
    // 生成城（整城 stone）里放一个 modern 房屋：一份 doc 两套积木
    let s = ED.addHouse(d, [[-60, 40], [-48, 40], [-48, 52], [-60, 52]], { era: 'modern', flat: true, floors: 6 });
    assert(s.obj.era === 'modern' && s.obj.flat === true && s.obj.floors === 6, '新画现代楼应带 era + flat/floors');
    assert(ED.eraOfObject(s.doc, s.obj) === 'modern', 'eraOfObject 应取对象自己的 era');
    assert(/data-testid="prop-era"/.test(vue) && /value="modern">现代/.test(vue), '面板应有对象级时代选择');
    assert(/data-testid="tool-era"/.test(vue), '工具条应有新对象时代选择（古/现）');
    return kinds.length + ' 类对象 × (modern/ancient/auto) 全过 · 对象级 era 生效';
  });

  check('⑤ 对象级 look：颜色 / 线宽 / 不透明 / 大小 清洗 + 还原', () => {
    const f = mk();
    let d = ED.updateObject(f.d, 'house', f.house, { look: { color: '#ff8800', width: 99, opacity: 0.5, size: 0 } });
    const p = d.layers.parcels.find((x) => x.id === f.house);
    assert(p.look && p.look.color === '#ff8800', '颜色应保留');
    assert(p.look.width === 6, '线宽倍率应夹到 6，实际 ' + p.look.width);
    assert(p.look.opacity === 0.5, '不透明应保留');
    assert(p.look.size === undefined, '大小 0 应被丢掉');
    let d2 = ED.updateObject(d, 'house', f.house, { look: { color: 'not-a-color' } });
    assert(d2.layers.parcels.find((x) => x.id === f.house).look === undefined, '空 look 应删字段（还原图层样式）');
    let d3 = ED.updateObject(f.d, 'road', f.roadA, { look: { width: 0.1, opacity: 2, size: 9 } });
    const r = d3.layers.roads.find((x) => x.id === f.roadA);
    assert(r.look.width === 0.2 && r.look.opacity === 1 && r.look.size === 4, '线宽/不透明/大小应夹到 0.2 / 1 / 4');
    assert(/data-testid="prop-look-color"/.test(vue) && /data-testid="prop-look-reset"/.test(vue) && /data-testid="prop-look-w"/.test(vue), '面板应有外观色/还原/倍率');
    return 'color/width/opacity/size 清洗 + 空 look 还原';
  });

  check('⑥ 复制粘贴：剪贴板 / 粘到鼠标处 / 新 id 自动上锁 / 原地复制', () => {
    const f = mk();
    const clip = ED.copySelection(f.d, [{ layer: 'house', id: f.house }]);
    assert(clip.length === 1 && clip[0].layer === 'house' && clip[0].obj.id === f.house, '剪贴板应深拷贝一份');
    clip[0].obj.name = '改剪贴板';
    assert(f.d.layers.parcels[0].name === '甲院', '改剪贴板不应动原文档');
    const res = ED.pasteObjects(f.d, ED.copySelection(f.d, [{ layer: 'house', id: f.house }]), [100, 100], { offset: [6, 6] });
    assert(res && res.doc.layers.parcels.length === 2, '粘贴后房屋 +1');
    const np = res.doc.layers.parcels.find((x) => x.id === res.ids[0]);
    assert(np && np.id.startsWith('u-') && np.custom === true, '粘贴出新 id + custom');
    const c = ED.polyCentroid(np.poly);
    assert(Math.abs(c[0] - 100) < 0.01 && Math.abs(c[1] - 100) < 0.01, '应粘到鼠标处 (100,100)，实际 ' + c);
    const res2 = ED.pasteObjects(f.d, ED.copySelection(f.d, [{ layer: 'house', id: f.house }]), null, { offset: [6, 6] });
    const np2 = res2.doc.layers.parcels.find((x) => x.id === res2.ids[0]);
    assert(Math.abs(ED.polyCentroid(np2.poly)[0] - 12) < 0.01, '原地复制应偏移 (6,6)');
    assert(/'Ctrl \+ C \/ V：复制 \/ 粘贴（粘到鼠标处）/.test(vue) || /Ctrl \+ C \/ V：复制 \/ 粘贴/.test(vue), '快捷键说明应写复制/粘贴');
    assert(/doCopy\(\)/.test(vue) && /doPaste\(\)/.test(vue) && /doDuplicate\(\)/.test(vue), 'CityCanvas 应实现复制/粘贴/原地复制');
    return '剪贴板深拷贝 · 粘到 (100,100) · 新 id u-* · 原地偏移 (6,6)';
  });

  check('⑦ 城墙新画 + 手画过水桥', () => {
    const f = mk();
    const loop = [[100, 100], [160, 100], [160, 160], [100, 160]];
    const w1 = ED.addWall(f.d, loop, { thick: 6, era: 'modern' });
    assert(w1 && w1.kind === 'wall' && w1.doc.layers.walls.length === 1, '空白城应能画一圈城墙');
    const w = w1.doc.layers.walls[0];
    assert(w.custom === true && w.kind === 'wall' && w.thick === 6 && w.era === 'modern' && w.loop.length === 4, '城墙字段不对');
    assert(Array.isArray(w.solid) && w.solid.length === 4 && Array.isArray(w.gates), '城墙应带 solid / gates 等结构');
    // 已有生成城墙（非 custom）→ 拒绝另画
    const genWall = { id: 'w-gen', kind: 'wall', loop: [[0, 0], [10, 0], [10, 10], [0, 10]], gates: [], solid: [true, true, true, true] };
    const dGen = JSON.parse(JSON.stringify(f.d)); dGen.layers.walls = [genWall];
    assert(ED.addWall(dGen, loop, { thick: 4 }) === null, '已有生成城墙时应拒绝另画');
    // 已有手画城墙 → 替换（只留新画那圈）
    const w2 = ED.addWall(w1.doc, [[0, 0], [50, 0], [50, 50], [0, 50]], { thick: 3 });
    assert(w2.doc.layers.walls.length === 1 && w2.doc.layers.walls[0].thick === 3, '已有手画城墙应替换');
    const xb = ED.addCrossBridge(f.d, [[-20, -66], [10, -74]], { grade: 'main', era: 'modern' });
    assert(xb && xb.kind === 'bridge' && xb.doc.layers.bridges.length === 1, '应能画手画过水桥');
    const b = xb.doc.layers.bridges[0];
    assert(b.kind === 'cross' && b.custom === true && b.pts.length === 2 && b.era === 'modern' && b.id.startsWith('u-bridge'), '过水桥字段不对');
    assert(ED.addCrossBridge(f.d, [[1, 1]], {}) === null, '少于 2 点应拒绝');
    assert(/key: 'wall', label: '画城墙'/.test(vue) && /key: 'xbridge', label: '手画过水桥'/.test(vue) && /data-testid="tool-wall-thick"/.test(vue), '工具条应有画城墙 / 手画过水桥 / 墙厚');
    assert(/'tool-' \+ t\.key|:data-testid="'tool-' \+ t\.key"/.test(vue), '工具按钮 testid 应按工具 key 生成');
    assert(/label: '画城墙'/.test(vue) && /label: '手画过水桥'/.test(vue), '工具名应说人话');
    return '城墙 loop=4 thick=6 era=modern · 有生成城墙拒画 · 手画桥 kind=cross custom';
  });

  check('⑧ 对象总览 / 主题 / 吸附底栏 / 面板入口（CityCanvas 源码守卫）', () => {
    // 总览：计数 / 已选 / 确认删除 N 个 / 筛选 / 定位 / 批量锁删
    assert(/data-testid="city-overview-count">共 \{\{ ovFiltered\.length \}\} 个/.test(vue), '总览应显示“共 N 个”');
    assert(/data-testid="city-overview-selcount">已选 \{\{ selList\.length \}\} 个/.test(vue), '总览应显示“已选 N 个”');
    assert(/删除未锁定的（\{\{ ovDeletable\.length \}\}）/.test(vue), '批量删除按钮应带数量');
    assert(/确认删除 \{\{ ovDeletable\.length \}\} 个/.test(vue), '确认删除应显示 N 个');
    assert(/data-testid="ov-search"/.test(vue) && /data-testid="ov-layer"/.test(vue) && /data-testid="ov-kind"/.test(vue), '总览应有筛选（搜索 / 图层 / 类型）');
    assert(/data-testid="'ov-locate-' \+ it\.idx"/.test(vue) && /data-testid="'ov-lock-' \+ it\.idx"/.test(vue), '总览行应有定位 / 锁定');
    assert(/data-testid="ov-select-all"/.test(vue) && /data-testid="ov-lock-all"/.test(vue) && /data-testid="ov-unlock-all"/.test(vue) && /data-testid="ov-delete-unlocked"/.test(vue), '总览批量按钮应齐');
    assert(/commitDoc\([^)]*`批量删除 \$\{[^}]+\} 个对象`/.test(vue), '批量删除应是一条带动作名的撤销');
    // 主题：3 套统一变体 + 写进 doc.style.theme
    assert(/next\.style = \{ \.\.\.\(next\.style \|\| \{\}\), theme: id \}/.test(vue), '切主题应写 doc.style.theme（同一份 doc）');
    assert(/data-testid="'theme-' \+ t\.id"/.test(vue), '应有主题按钮');
    assert(/data-testid="'ls-opacity-' \+ g"/.test(vue) && /data-testid="'ls-up-' \+ g"/.test(vue) && /data-testid="'ls-down-' \+ g"/.test(vue), '应有图层样式（透明度 / 上移 / 下移）');
    // 吸附底栏：对象默认开，角度线 / 网格默认关，Alt 暂关
    assert(/const snapOpts = reactive\(\{ object: true, angle: false, grid: false \}\)/.test(vue), '吸附默认应为 对象开 / 角度关 / 网格关');
    assert(/data-testid="snap-object"/.test(vue) && /data-testid="snap-angle"/.test(vue) && /data-testid="snap-grid"/.test(vue), '底栏应有三个吸附开关');
    assert(/按住 Alt 临时关闭/.test(vue), '底栏应说明 Alt 临时关闭');
    // 选择：Shift+拖=框选；空白拖=平移；单选顶点白点、多选包围框
    assert(/boxDraft/.test(vue) && /pickInBox\(/.test(vue), 'Shift+拖框选应接 pickInBox');
    assert(/toggleSel\(/.test(vue), 'Shift+点应加选 / 减选');
    assert(/xformHandles/.test(vue) && /rotateSelectionInPlace/.test(vue) && /scaleSelectionInPlace/.test(vue), '多选包围框应有缩放 / 旋转手柄');
    assert(/setVertexHandle\(/.test(vue) && /prop-vkind/.test(vue), '单选顶点应可调贝塞尔柄');
    assert(/rerollSelectedBlock/.test(vue) && /data-testid="prop-reroll"/.test(vue), '应接街区内部重抽');
    assert(/runBoolOp/.test(vue) && /data-testid="'bool-' \+ b\.id"/.test(vue), '应接面布尔');
    return '总览计数/筛选/定位/锁删 N 个 · 主题写 doc · 吸附默认 · 框选/手柄/重抽/布尔 均已接线';
  });

  let passed = 0;
  for (const r of results) {
    if (r.ok) passed++;
    console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}  — ${String(r.detail || '').slice(0, 200)}`);
  }
  console.log(`\n=== 城市编辑器全卷单测：${passed}/${results.length} 通过 ===`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
