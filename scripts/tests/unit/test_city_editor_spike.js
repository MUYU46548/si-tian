#!/usr/bin/env node
/**
 * Node 单元测试：城市编辑器 spike 8 项（2027-01-02）
 *   ① 多选 / 框选（pickInBox 相交即选、可见层过滤）
 *   ② 吸附 / 角度线（顶点 / 线段 / 交点 / 45° 角度参考线 / 网格 / Alt 暂关）
 *   ③ 变换（包围框 / 平移 / 旋转 / 缩放 / 镜像）
 *   ④ 面布尔（polygon-clipping 并 / 差 / 交，只做湖 / 绿地 / 手画面）
 *   ⑤ 贝塞尔柄（顶点一对控制柄；无柄行为不变；采样同源）
 *   ⑥ 街区围合面局部重算 + 街区内部重抽
 *   ⑦ 对象级时代混搭（一份 doc 古 / 现对象同图：数据 + 样式层）
 *   ⑧ 统一纸面画风（现代城也走纸面样式；3 套主题；MapLibre style-spec 校验 0 错）
 *
 * 用法：node scripts/tests/unit/test_city_editor_spike.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const ASSETS = path.join(ROOT, 'src', 'renderer', 'src', 'assets');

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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-city-spike-'));
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.copyFileSync(path.join(ASSETS, 'modernBrightStyle.json'), path.join(tmp, 'modernBrightStyle.json'));
  let mm = fs.readFileSync(path.join(tmp, 'cityModernMap.js'), 'utf8');
  mm = mm.replace("from '../assets/modernBrightStyle.json'", "from './modernBrightStyle.json' with { type: 'json' }");
  fs.writeFileSync(path.join(tmp, 'cityModernMap.js'), mm);
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href + '?t=' + Date.now());
  const D = await imp('cityDoc.js');
  const ED = await imp('cityEdit.js');
  const SN = await imp('citySnap.js');
  const TR = await imp('cityTransform.js');
  const OPS = await imp('cityEditOps.js');
  const BOOL = await imp('cityBool.js');
  const BLK = await imp('cityBlocks.js');
  const BZ = await imp('cityBezier.js');
  const AM = await imp('cityAncientMap.js');
  const R = await imp('cityDocRender.js');
  const clip = (await import(pathToFileURL(path.join(ROOT, 'node_modules', 'polygon-clipping', 'dist', 'polygon-clipping.esm.js')).href)).default;
  const spec = await import(pathToFileURL(path.join(ROOT, 'node_modules', '@maplibre', 'maplibre-gl-style-spec', 'dist', 'index.mjs')).href);

  const stone = D.generateCityDoc({ seed: 'aurelia', extent: 260, roadSep: 60, era: 'stone', pop: 1, name: '石城' });
  const modern = D.generateCityDoc({ seed: 'aurelia-mod', extent: 300, roadSep: 60, era: 'modern', style: 'office', pop: 1, name: '星港' });

  // ① 多选 / 框选
  check('① 多选/框选：pickInBox 相交即选（点/线/面都中）、可见层过滤、空框=空', () => {
    const road = stone.layers.roads.find((r) => r.grade === 'arterial') || stone.layers.roads[0];
    const box = { x0: road.pts[0][0] - 6, y0: road.pts[0][1] - 6, x1: road.pts[0][0] + 6, y1: road.pts[0][1] + 6 };
    const hit = ED.pickInBox(stone, box, { hidden: [] });
    assert(hit.some((h) => h.layer === 'road' && h.id === road.id), '框选应命中穿过框的道路');
    assert(hit.length > 1, '框选应能一次命中多个对象：' + hit.length);
    const hiddenHit = ED.pickInBox(stone, box, { hidden: ['roads', 'blocks', 'parcels', 'walls', 'landmarks', 'water', 'pois', 'labels'] });
    assert(hiddenHit.length === 0, '全部层隐藏时应选不到任何对象：' + hiddenHit.length);
    // 点在多边形内也算相交（框完全落在街区里）
    const blk = stone.layers.blocks.find((b) => Array.isArray(b.poly) && b.poly.length >= 4);
    const c = blk.center || [0, 0];
    const inside = ED.pickInBox(stone, { x0: c[0] - 0.5, y0: c[1] - 0.5, x1: c[0] + 0.5, y1: c[1] + 0.5 }, { hidden: [] });
    assert(inside.some((h) => h.layer === 'block' && h.id === blk.id), '框落在街区内应命中该街区');
    return `框选命中 ${hit.length} 个（含道路 ${road.id}）`;
  });

  // ② 吸附 / 角度线
  check('② 吸附：顶点 / 线段 / 交点 / 45° 角度参考线 / 网格 / Alt 暂关', () => {
    const d = D.emptyCityDoc({ frame: { w: 200, h: 200, origin: 'center' } });
    const r1 = ED.addRoad(d, [[-50, 0], [50, 0]], 'main');
    const r2 = ED.addRoad(r1.doc, [[0, -50], [0, 50]], 'main');
    const idx = SN.buildSnapIndex(SN.collectSnapTargets(r2.doc, { hidden: [] }));
    // 顶点吸附
    const v = SN.snapPoint(idx, [49.5, 0.4], 3, {});
    assert(v.hit && v.hit.type === 'vertex' && v.x === 50 && v.y === 0, '应吸附到道路端点顶点');
    // 线段吸附
    const s = SN.snapPoint(idx, [20, 1.2], 3, { vertex: false, intersection: false });
    assert(s.hit && s.hit.type === 'segment' && Math.abs(s.y) < 1e-6 && Math.abs(s.x - 20) < 1e-6, '应吸附到线段投影：' + JSON.stringify(s.hit));
    // 交点吸附（十字路口）
    const ix = SN.snapPoint(idx, [1.2, 0.8], 3, { vertex: false });
    assert(ix.hit && ix.hit.type === 'intersection' && Math.abs(ix.x) < 1e-6 && Math.abs(ix.y) < 1e-6, '应吸附到两线交点：' + JSON.stringify(ix.hit));
    // 角度参考线（45°）：锚点 (0,0)，点 (30, 26) 接近 45° → 投到射线上
    const ang = SN.snapPoint(idx, [30, 26], 3, { vertex: false, segment: false, intersection: false, angle: true, angleAnchor: [0, 0] });
    assert(ang.guide && ang.guide.type === 'angle' && Math.abs(ang.x - ang.y) < 1e-6, '应吸附到 45° 角度参考线：' + JSON.stringify(ang));
    // 网格
    const g = SN.snapPoint(idx, [13.2, 27.4], 3, { vertex: false, segment: false, intersection: false, grid: true, gridStep: 5 });
    assert(g.x === 15 && g.y === 25 && g.guide && g.guide.type === 'grid', '应吸附到 5m 网格');
    // Alt 暂关（enabled:false）= 原样返回
    const off = SN.snapPoint(idx, [49.5, 0.4], 3, { enabled: false });
    assert(off.x === 49.5 && off.y === 0.4 && !off.hit, 'Alt 暂关时不应吸附');
    // 拖动吸附：整体移动时某个顶点贴到目标
    const md = SN.snapMoveDelta(idx, [[0, -50]], 0, 99.4, 3, {});
    assert(md.hit && Math.abs(md.dy - 100) < 1e-6, '拖动吸附应把位移补到目标顶点：' + JSON.stringify(md));
    return '顶点/线段/交点/45°线/网格/Alt 全过';
  });

  // ③ 变换
  check('③ 变换：多选包围框 + 平移 / 旋转（保长保面积）/ 缩放 / 镜像', () => {
    const d = D.emptyCityDoc({ frame: { w: 200, h: 200, origin: 'center' } });
    const h = ED.addHouse(d, [[0, 0], [10, 0], [10, 4], [0, 4]], {});
    const r = ED.addRoad(h.doc, [[-20, 10], [20, 10]], 'main');
    const doc = r.doc;
    const sel = [{ layer: 'house', id: h.id }, { layer: 'road', id: r.id }];
    const b = TR.selectionBounds(doc, sel);
    assert(b && Math.abs(b.x0 + 20) < 1e-6 && Math.abs(b.x1 - 20) < 1e-6 && Math.abs(b.y0 - 0) < 1e-6 && Math.abs(b.y1 - 10) < 1e-6, '包围框不对：' + JSON.stringify(b));
    // 平移
    const d1 = JSON.parse(JSON.stringify(doc));
    TR.translateSelectionInPlace(d1, sel, 5, -3);
    const h1 = ED.findObject(d1, 'house', h.id);
    assert(Math.abs(h1.poly[0][0] - 5) < 1e-6 && Math.abs(h1.poly[0][1] + 3) < 1e-6, '平移后顶点应 +（5,-3）');
    // 旋转 90°：面积不变、长宽互换
    const d2 = JSON.parse(JSON.stringify(doc));
    TR.rotateSelectionInPlace(d2, sel, Math.PI / 2);
    const h2 = ED.findObject(d2, 'house', h.id);
    const area = (poly) => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], q = poly[(i + 1) % poly.length]; s += a[0] * q[1] - q[0] * a[1]; } return Math.abs(s) / 2; };
    assert(Math.abs(area(h2.poly) - 40) < 1e-6, '旋转后房屋面积应不变');
    const w = Math.max(...h2.poly.map((p) => p[0])) - Math.min(...h2.poly.map((p) => p[0]));
    const hh = Math.max(...h2.poly.map((p) => p[1])) - Math.min(...h2.poly.map((p) => p[1]));
    assert(Math.abs(w - 4) < 1e-6 && Math.abs(hh - 10) < 1e-6, `旋转 90° 后应宽 4 高 10，实际 ${w}×${hh}`);
    // 缩放 2×
    const d3 = JSON.parse(JSON.stringify(doc));
    TR.scaleSelectionInPlace(d3, sel, 2, 2);
    const h3 = ED.findObject(d3, 'house', h.id);
    assert(Math.abs(area(h3.poly) - 160) < 1e-6, '缩放 2× 后面积应 ×4');
    // 镜像（沿 x 翻）：bbox 不变、顶点顺序翻转
    const d4 = JSON.parse(JSON.stringify(doc));
    TR.reflectSelectionInPlace(d4, sel, 'x');
    const h4 = ED.findObject(d4, 'house', h.id);
    const xs = h4.poly.map((p) => p[0]);
    assert(Math.abs(Math.min(...xs) + 10) < 1e-6 && Math.abs(Math.max(...xs)) < 1e-6, '镜像后 x 应关于中心翻转：' + xs.join(','));
    return `包围框 ${b.w}×${b.h} · 平移/旋转/缩放/镜像 OK`;
  });

  // ④ 面布尔
  check('④ 面布尔：湖/绿地/手画面 并 / 差 / 交（polygon-clipping 注入；结果面积可核）', () => {
    let d = D.emptyCityDoc({ frame: { w: 200, h: 200, origin: 'center' } });
    const a = ED.addGreen(d, [[0, 0], [20, 0], [20, 20], [0, 20]], 'park');
    const b = ED.addGreen(a.doc, [[10, 0], [30, 0], [30, 20], [10, 20]], 'park');
    d = b.doc;
    const items = [{ layer: 'block', id: a.id }, { layer: 'block', id: b.id }];
    assert(BOOL.boolAvailable(d, 'union', items) === true, '并集应可用');
    const u = BOOL.applyBool(d, 'union', items, clip);
    assert(u && u.doc.layers.blocks.filter((x) => x.custom).length === 1, '并集应合成 1 块');
    const ub = u.doc.layers.blocks.find((x) => x.id === a.id);
    assert(Math.abs(ub.area - 600) < 1, '并集面积应为 30×20=600：' + ub.area);
    const diff = BOOL.applyBool(d, 'difference', items, clip);
    const db = diff.doc.layers.blocks.find((x) => x.id === a.id);
    assert(Math.abs(db.area - 200) < 1, '差集（左减右）面积应为 10×20=200：' + db.area);
    const inter = BOOL.applyBool(d, 'intersection', items, clip);
    const ib = inter.doc.layers.blocks.find((x) => x.id === a.id);
    assert(Math.abs(ib.area - 200) < 1, '交集面积应为 10×20=200：' + ib.area);
    // 不成立的：建成街区 / 单个对象
    const built = stone.layers.blocks.find((x) => x.cover === 'built' && !x.custom);
    assert(typeof BOOL.boolAvailable(stone, 'union', [{ layer: 'block', id: built.id }, { layer: 'block', id: a.id }]) === 'string', '建成街区不应参与布尔');
    assert(typeof BOOL.boolAvailable(d, 'union', [items[0]]) === 'string', '只选一个面应给条件');
    // 湖
    const lk = ED.addLake(d, 0, 0, 10);
    const lk2 = ED.addLake(lk.doc, 5, 0, 10);
    const lu = BOOL.applyBool(lk2.doc, 'union', [{ layer: 'lake', id: lk.id }, { layer: 'lake', id: lk2.id }], clip);
    assert(lu && lu.doc.layers.water.lakes.length === 1, '两个湖并集应合成 1 个湖');
    return `并 600 / 差 200 / 交 200 · 湖并集 OK`;
  });

  // ⑤ 贝塞尔柄
  check('⑤ 贝塞尔柄：顶点一对控制柄（平滑/对称/尖角）；无柄行为不变；采样同源', () => {
    const pts = [[0, 0], [50, 0], [100, 30]];
    const plain = BZ.sampleCityPath(pts, null, false, 10);
    assert(plain.length === 3, '无柄无 smooth 应原样 3 点');
    const smoothOld = R.sampleSmooth(pts, 10);
    const cr = BZ.catmullRom(pts, 10);
    assert(JSON.stringify(smoothOld) === JSON.stringify(cr), 'sampleSmooth 应与 catmullRom 逐点一致（无柄行为不变）');
    const obj = { pts: pts.map((p) => p.slice()) };
    BZ.setVertexHandle(obj, 1, 'out', 20, 30, 'symmetric');
    assert(Array.isArray(obj.handles) && obj.handles[1] && obj.handles[1].ix === -20 && obj.handles[1].iy === -30, '对称柄：入柄应镜像出柄');
    const curved = BZ.sampleCityPath(obj.pts, obj.handles, false, 10);
    assert(curved.length > 3, '有柄后应加密采样');
    // 曲线过端点；有柄的段与直线明显不同（中段被控制柄抬起）
    assert(Math.abs(curved[0][0]) < 1e-9 && Math.abs(curved[curved.length - 1][0] - 100) < 1e-9, '贝塞尔必须过首尾端点');
    const seg2mid = curved[Math.floor(curved.length * 0.75)];
    assert(Math.abs(seg2mid[1] - 15) > 2, '控制柄应让曲线偏离直线（第 2 段中点 y 应明显 ≠ 15）：' + seg2mid[1]);
    // 平滑柄：共线反向
    const o2 = { pts: [[0, 0], [50, 0], [100, 0]] };
    BZ.setVertexHandle(o2, 1, 'out', 10, 10, 'smooth');
    BZ.setVertexHandle(o2, 1, 'out', 30, 0, 'smooth');
    assert(o2.handles[1].ix < -1e-6 && Math.abs(o2.handles[1].iy) < 1e-6 && o2.handles[1].ox === 30, '平滑柄应保持共线反向：' + JSON.stringify(o2.handles[1]));
    // 尖角：清柄
    const kind = BZ.cycleVertexKind(o2, 1);
    assert(['smooth', 'symmetric', 'corner'].includes(kind), '顶点类型循环应合法：' + kind);
    // 渲染路径（pathPoly）走 bezierCurveTo
    const log = { bezier: 0 };
    const ctx = { canvas: { width: 800, height: 800 }, beginPath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() { log.bezier++; }, closePath() {}, save() {}, restore() {}, setTransform() {}, setLineDash() {}, arc() {}, ellipse() {}, fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, translate() {}, rotate() {}, scale() {}, clip() {}, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1, lineCap: 'butt', lineJoin: 'miter' };
    R.drawCityDoc(ctx, (() => { const d = ED.addRoad(D.emptyCityDoc({ frame: { w: 200, h: 200, origin: 'center' } }), obj.pts, 'main').doc; d.layers.roads[0].handles = obj.handles; return d; })(), { k: 1, ox: 0, oy: 0 }, { layers: {}, skipBg: true });
    assert(log.bezier > 0, 'Canvas2D 渲染应走 bezierCurveTo');
    return `采样 ${curved.length} 点 · 对称/平滑/尖角 OK`;
  });

  // ⑥ 街区重算 + 内部重抽
  check('⑥ 街区围合面局部重算 + 街区内部重抽（锁保护 / 冲突标橙 / 可撤销一条）', () => {
    // 合成：3×3 网格道路 → 4 个街区；中间加一条竖路 → 原街区被切开 → 重算成 2 块
    let d = D.emptyCityDoc({ frame: { w: 200, h: 200, origin: 'center' } });
    const mk = (pts) => { const r = ED.addRoad(d, pts, 'main'); d = r.doc; return r.id; };
    mk([[-60, -60], [60, -60]]); mk([[-60, 60], [60, 60]]);
    mk([[-60, -60], [-60, 60]]); mk([[60, -60], [60, 60]]); mk([[0, -60], [0, 60]]);
    // 先给 2 个街区（手工造：左半 / 右半），dens 等齐全
    d.layers.blocks = [
      { id: 'blk-L', poly: [[-60, -60], [0, -60], [0, 60], [-60, 60]], center: [-30, 0], area: 7200, tone: 0, dens: 0.6, cover: 'built' },
      { id: 'blk-R', poly: [[0, -60], [60, -60], [60, 60], [0, 60]], center: [30, 0], area: 7200, tone: 0, dens: 0.6, cover: 'built' },
    ];
    d.layers.parcels = [
      { id: 'p-in-L', blockId: 'blk-L', poly: [[-40, -10], [-30, -10], [-30, 0], [-40, 0]], tone: 0 },
      { id: 'p-in-R', blockId: 'blk-R', poly: [[10, -10], [20, -10], [20, 0], [10, 0]], tone: 0 },
    ];
    // 新画一条横路 y=-20 把两个街区各切两半
    const nr = ED.addRoad(d, [[-60, -20], [60, -20]], 'main');
    d = nr.doc;
    const rec = BLK.recomputeBlocksNearRoads(d, [nr.id], { margin: 90 });
    assert(rec.report.updated + rec.report.created >= 2, '受影响街区应被重算：' + JSON.stringify(rec.report));
    const blocks = rec.doc.layers.blocks;
    assert(blocks.length >= 3, '切开后街区数应增加：' + blocks.length);
    assert(blocks.some((b) => b.id === 'blk-L') && blocks.some((b) => b.id === 'blk-R'), '原有街区 id 应尽量保留');
    const bL = blocks.find((b) => b.id === 'blk-L');
    assert(bL.area < 5000, '被切开的街区面积应变小：' + bL.area);
    // 宗地归属：p-in-L 在 y=-10 一带（新路 y=-20 上方），应还归某个街区
    assert(rec.doc.layers.parcels.every((p) => blocks.some((b) => b.id === p.blockId)), '宗地 blockId 应指向存在的街区');
    // 锁定街区不动 + 冲突标橙
    const locked = JSON.parse(JSON.stringify(d));
    locked.locks = { layers: [], objects: [], blocks: ['blk-R'] };
    const recL = BLK.recomputeBlocksNearRoads(locked, [nr.id], { margin: 90 });
    const bR = recL.doc.layers.blocks.find((b) => b.id === 'blk-R');
    assert(JSON.stringify(bR.poly) === JSON.stringify(d.layers.blocks[1].poly), '锁定街区不应被改');
    assert(recL.report.conflicts >= 1 && (recL.doc.meta.regen.conflicts || []).length >= 1, '锁定街区冲突应标橙（meta.regen.conflicts）');
    // 内部重抽
    const rr = BLK.rerollBlock(rec.doc, 'blk-L', {});
    assert(rr && rr.count > 0, '内部重抽应生成房屋：' + JSON.stringify(rr && rr.count));
    const r2 = BLK.rerollBlock(rr.doc, 'blk-L', {});
    assert(r2.seed !== rr.seed, '再次重抽应换 seed');
    assert(r2.doc.layers.blocks.find((b) => b.id === 'blk-L').poly.length === bL.poly.length, '重抽不应改街区边');
    // 锁定街区不能重抽
    assert(BLK.rerollBlock(locked, 'blk-R', {}) === null, '锁定街区不应被重抽');
    return `重算 updated=${rec.report.updated} created=${rec.report.created} · 重抽 ${rr.count} 栋 · 冲突 ${recL.report.conflicts}`;
  });

  // ⑦ 对象级时代混搭
  check('⑦ 混搭：同一份 doc 里古/现对象可混排（全部对象可带 era；一份 doc 两套造型积木）', () => {
    let d = D.emptyCityDoc({ frame: { w: 200, h: 200, origin: 'center' }, era: 'stone' });
    const oldRoad = ED.addRoad(d, [[-40, 0], [40, 0]], 'main', {});
    d = oldRoad.doc;
    const road = ED.addRoad(d, [[-40, 30], [40, 30]], 'arterial', { era: 'modern' });
    const house = ED.addHouse(road.doc, [[0, 10], [12, 10], [12, 22], [0, 22]], { era: 'modern', floors: 12 });
    const oldHouse = ED.addHouse(house.doc, [[-30, 10], [-20, 10], [-20, 18], [-30, 18]], {});
    const poi = ED.addPoi(oldHouse.doc, 5, 5, { name: '现代店', era: 'modern' });
    d = poi.doc;
    assert(ED.eraOfObject(d, ED.findObject(d, 'road', road.id)) === 'modern', '道路 era 应为 modern');
    assert(ED.eraOfObject(d, ED.findObject(d, 'house', oldHouse.id)) === 'ancient', '未标 era 的房屋应跟随整城（古）');
    assert(ED.eraOfObject(d, ED.findObject(d, 'house', house.id)) === 'modern', '现代房屋 era 应为 modern');
    // 属性面板可改 era（updateObject）
    const d2 = ED.updateObject(d, 'road', road.id, { era: '' });
    assert(ED.eraOfObject(d2, ED.findObject(d2, 'road', road.id)) === 'ancient', 'era 清空应回到跟随整城');
    const d3 = ED.updateObject(d, 'house', oldHouse.id, { era: 'modern' });
    assert(ED.findObject(d3, 'house', oldHouse.id).era === 'modern', 'updateObject 应能改 era');
    // 数据源：同图古/现特征都有（e='a' / e='m'）
    const src = AM.ancientSourcesFromDoc(d);
    const roads = src['anc-roads'].features;
    assert(roads.some((f) => f.properties.e === 'm') && roads.some((f) => f.properties.e === 'a'), '道路源应古/现同图：' + roads.map((f) => f.properties.e).join(''));
    const parcels = src['anc-parcels'].features;
    assert(parcels.some((f) => f.properties.e === 'm') && parcels.some((f) => f.properties.e === 'a'), '屋顶源应古/现同图');
    assert(src['anc-pois'].features.some((f) => f.properties.e === 'm'), 'POI 源应带对象级 era');
    // 样式：现代层（anc-road-m-*）与古城层同在一张样式里
    const style = AM.buildAncientStyle(d, { href: 'http://localhost:5180/', protocol: 'http:' });
    const ids = style.layers.map((l) => l.id);
    assert(ids.includes('anc-road-m-arterial') && ids.includes('anc-road-arterial'), '样式应同时有古城路与现代路层');
    // 整城 modern 时也能加古对象
    let m = D.emptyCityDoc({ frame: { w: 200, h: 200, origin: 'center' }, era: 'modern' });
    const mh = ED.addHouse(m, [[0, 0], [8, 0], [8, 8], [0, 8]], { era: 'ancient' });
    assert(ED.eraOfObject(mh.doc, ED.findObject(mh.doc, 'house', mh.id)) === 'ancient', '现代城里可画古房屋');
    return '一份 doc 古/现道路、房屋、POI 同图 · 样式层双全';
  });

  // ⑧ 统一纸面画风
  check('⑧ 纸面统一风：现代城也走纸面样式（3 套主题可切）；MapLibre style-spec 校验 0 错', () => {
    const stModern = AM.buildAncientStyle(modern, { href: 'http://localhost:5180/', protocol: 'http:' });
    const bg = stModern.layers.find((l) => l.id === 'anc-bg').paint['background-color'];
    assert(bg === '#f8f4f0', '现代城纸面底应为纸面主题 bg：' + bg);
    const ids = stModern.layers.map((l) => l.id);
    assert(ids.includes('anc-road-m-arterial') && ids.includes('anc-road-m-arterial-center') && ids.includes('anc-parcels'), '现代城应有纸面现代路（含中线）与楼块');
    assert(!stModern.sources['src-building'], '纸面样式不再使用 Bright 的 src-* 源');
    // 3 套主题：bg / 屋顶色各不相同
    const themes = AM.CITY_THEME_IDS;
    assert(themes.length === 3 && themes.includes('paper') && themes.includes('ink') && themes.includes('celadon'), '应有 3 套统一主题');
    const bgs = new Set(), roofs = new Set();
    for (const t of themes) {
      const d = JSON.parse(JSON.stringify(stone)); d.style = { theme: t };
      const s = AM.buildAncientStyle(d, { href: 'http://localhost:5180/', protocol: 'http:' });
      bgs.add(s.layers.find((l) => l.id === 'anc-bg').paint['background-color']);
      const pf = AM.ancientSourcesFromDoc(d)['anc-parcels'].features[0];
      roofs.add(pf && pf.properties.c);
    }
    assert(bgs.size === 3 && roofs.size === 3, '3 套主题的底色/屋顶色应各不相同');
    // 对象级 look：线色 / 线宽倍率 / 不透明度 → 特征属性
    const d4 = JSON.parse(JSON.stringify(stone));
    d4.layers.roads[0].look = { color: '#ff0000', width: 2, opacity: 0.5 };
    const s4 = AM.ancientSourcesFromDoc(d4)['anc-roads'].features.find((f) => f.properties.ov === 1);
    assert(s4 && s4.properties.c === '#ff0000' && s4.properties.wm === 2 && s4.properties.op === 0.5, '对象级 look 应进特征属性');
    // 图层级透明度 + 重排
    const d5 = JSON.parse(JSON.stringify(stone));
    d5.style = { theme: 'paper', layers: { roads: { opacity: 0.4, order: -1 }, country: { order: 5 } } };
    const s5 = AM.buildAncientStyle(d5, { href: 'http://localhost:5180/', protocol: 'http:' });
    const rl = s5.layers.find((l) => l.id === 'anc-road-main');
    assert(rl.paint['line-opacity'] === 0.4, '图层透明度应乘到 paint：' + JSON.stringify(rl.paint['line-opacity']));
    const iCountry = s5.layers.findIndex((l) => l.id === 'anc-country');
    const iRoad = s5.layers.findIndex((l) => l.id === 'anc-road-main');
    const iBg = s5.layers.findIndex((l) => l.id === 'anc-bg');
    assert(iBg === 0 && iRoad < iCountry, '重排：roads order=-1 应排到 country(order 5) 下面（bg 恒最底）');
    // style-spec 校验（三套主题 × 石城/现代城 全部 0 错）
    let nLayers = 0;
    for (const t of themes) for (const base of [stone, modern]) {
      const d = JSON.parse(JSON.stringify(base)); d.style = { theme: t };
      const s = AM.buildAncientStyle(d, { href: 'http://localhost:5180/', protocol: 'http:' });
      const errs = spec.validateStyleMin(s);
      assert(errs.length === 0, `style-spec 校验失败（${t}）：` + errs.slice(0, 3).map((e) => e.message).join(' | '));
      nLayers = Math.max(nLayers, s.layers.length);
    }
    return `现代纸面底 ${bg} · 3 主题 · 样式校验 0 错 · 最多 ${nLayers} 层`;
  });

  console.log('');
  for (const r of results) console.log((r.ok ? '  ok   ' : '  FAIL ') + r.name + (r.detail ? '  — ' + r.detail : ''));
  const passed = results.filter((r) => r.ok).length;
  console.log('\n=== 城市编辑器 spike 8 项：' + passed + '/' + results.length + ' 通过 ===');
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
