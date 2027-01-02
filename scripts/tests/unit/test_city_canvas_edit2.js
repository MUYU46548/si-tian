#!/usr/bin/env node
/**
 * Node 单元测试：城市画布第二轮（2026-12-27 下午接力）
 *   1) 顶点级编辑（cityEdit）：拖顶点 / 边上加点 / 删顶点 / 最近边；画桥 addBridge
 *   2) 平滑曲线（cityDocRender.sampleSmooth + pathPoly smooth + riverPolygon smooth）
 *   3) 装饰层屏幕空间避让（layoutCityDecor）：POI 圆标 / 地名 / 路名 不互相压盖、放大后逐步露出、确定性
 *
 * 用法：node scripts/tests/unit/test_city_canvas_edit2.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try { const d = fn(); results.push({ name, ok: true, detail: d || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

const FILES = ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js',
  'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityEdit.js', 'cityDocRender.js', 'cityBezier.js', 'canvasIcon.js'];

function fakeCtx(withText) {
  const log = { fill: 0, stroke: 0, arc: 0, bezier: 0, fillText: [], strokeText: 0 };
  const ctx = {
    canvas: { width: 1280, height: 1280 },
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    arc() { log.arc++; }, ellipse() {},
    bezierCurveTo() { log.bezier++; },
    fillRect() {}, strokeRect() {},
    fill() { log.fill++; }, stroke() { log.stroke++; },
    translate() {}, rotate() {}, scale() {}, setTransform() {},
    setLineDash() {}, clip() {},
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', globalAlpha: 1,
    font: '', textAlign: '', textBaseline: '',
    __log: log,
  };
  if (withText) {
    ctx.fillText = (t, x, y) => { log.fillText.push([t, x, y]); };
    ctx.strokeText = () => { log.strokeText++; };
    ctx.measureText = (t) => ({ width: Array.from(String(t)).length * 10 });
  }
  return ctx;
}

function boxOverlap(a, b, shrink = 0.5) {
  return !(a.x1 - shrink <= b.x0 || a.x0 + shrink >= b.x1 || a.y1 - shrink <= b.y0 || a.y0 + shrink >= b.y1);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-cityedit2-'));
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href + '?t=' + Date.now());
  const D = await imp('cityDoc.js');
  const ED = await imp('cityEdit.js');
  const R = await imp('cityDocRender.js');

  // ── 1. 顶点级编辑 ──
  check('顶点编辑：拖顶点 / 边上加点 / 删顶点（路至少 2 点），失败返回 false 不破坏数据', () => {
    let doc = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    const r = ED.addRoad(doc, [[0, 0], [100, 0], [100, 100]], 'main');
    doc = r.doc;
    const id = r.id;
    assert(ED.setVertexInPlace(doc, 'road', id, 1, 80, 10), 'setVertex 应成功');
    const rd = ED.findObject(doc, 'road', id);
    assert(rd.pts[1][0] === 80 && rd.pts[1][1] === 10, '顶点应改到 (80,10)');
    const e = ED.nearestEdge(rd.pts, 40, 5, false);
    assert(e && e.seg === 0 && Math.abs(e.px - 40) < 1e-6 && Math.abs(e.py - 5) < 1e-6, `最近边投影应是 (40,5)，实际 (${e && e.px},${e && e.py})`);
    const idx = ED.insertVertexInPlace(doc, 'road', id, e.seg, e.px, e.py);
    assert(idx === 1 && rd.pts.length === 4, '应在第 0 段后插入新顶点（下标 1）');
    assert(Math.abs(rd.pts[1][0] - 40) < 0.01 && Math.abs(rd.pts[1][1] - 5) < 0.01, '插入点坐标应是投影点');
    assert(ED.removeVertexInPlace(doc, 'road', id, 1) && rd.pts.length === 3, '删顶点应成功');
    assert(ED.removeVertexInPlace(doc, 'road', id, 0) && rd.pts.length === 2, '再删剩 2 点');
    assert(!ED.removeVertexInPlace(doc, 'road', id, 0), '只剩 2 点时不能再删');
    assert(!ED.setVertexInPlace(doc, 'road', id, 99, 0, 0), '下标越界应失败');
    return '加点→拖点→删点 全过';
  });

  check('顶点编辑：房屋多边形（闭合）加点 / 删点（至少 3 点）+ 改完仍是合法多边形', () => {
    let doc = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    const h = ED.addHouse(doc, [[0, 0], [20, 0], [20, 12], [0, 12]], { floors: 1 });
    doc = h.doc;
    const id = h.id;
    const v = ED.editableVertices(doc, 'house', id);
    assert(v && v.closed && v.pts.length === 4, '房屋应有 4 个闭合顶点');
    const e = ED.nearestEdge(v.pts, 20, 6, true);
    assert(e && e.seg === 1, '最近边应是右边（seg=1）');
    const ni = ED.insertVertexInPlace(doc, 'house', id, 1, 24, 6);
    assert(ni === 2, '插入下标应为 2');
    assert(ED.findObject(doc, 'house', id).poly.length === 5, '房屋应变成 5 顶点');
    assert(ED.setVertexInPlace(doc, 'house', id, 2, 26, 6), '拖房屋顶点应成功');
    assert(ED.findObject(doc, 'house', id).poly[2][0] === 26, '顶点应移动');
    assert(ED.removeVertexInPlace(doc, 'house', id, 2), '删房屋顶点应成功');
    assert(!ED.removeVertexInPlace(doc, 'house', id, 0) || ED.findObject(doc, 'house', id).poly.length === 3, '闭合多边形删到 3 点为止');
    ED.removeVertexInPlace(doc, 'house', id, 0);
    assert(!ED.removeVertexInPlace(doc, 'house', id, 0), '3 点后不能再删');
    return '房屋 4→5→4→3 顶点';
  });

  check('画桥 addBridge：跨河桥 kind=pair 入 bridges、可改等级/名字、可整体拖动、可删除；太短拒绝', () => {
    let doc = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    assert(ED.addBridge(doc, [0, 0], [0.5, 0]) === null, '太短（<2m）的桥应拒绝');
    const b = ED.addBridge(doc, [-10, 0], [14, 2], { grade: 'arterial' });
    assert(b && b.kind === 'bridge' && b.id.startsWith('u-bridge'), '桥 id 应以 u-bridge 开头');
    doc = b.doc;
    const obj = ED.findObject(doc, 'bridge', b.id);
    assert(obj && obj.kind === 'pair' && obj.a[0] === -10 && obj.b[0] === 14 && obj.grade === 'arterial', '桥字段不对');
    ED.translateObjectInPlace(doc, 'bridge', b.id, 5, -3);
    assert(obj.a[0] === -5 && obj.b[1] === -1, '桥应整体平移');
    doc = ED.updateObject(doc, 'bridge', b.id, { grade: 'lanE', name: '通济桥' });
    assert(ED.findObject(doc, 'bridge', b.id).name === '通济桥' && ED.findObject(doc, 'bridge', b.id).grade === 'lanE', '桥改属性');
    doc = ED.deleteObject(doc, 'bridge', b.id);
    assert(!ED.findObject(doc, 'bridge', b.id), '桥应被删除');
    return '加桥 / 拖动 / 改属性 / 删除 全过';
  });

  check('平滑曲线：smooth 标记可改属性；sampleSmooth 过控制点且更密；渲染走 bezierCurveTo', () => {
    let doc = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    const r = ED.addRoad(doc, [[-60, 0], [-20, 14], [20, -10], [60, 0]], 'main');
    doc = r.doc;
    assert(!ED.findObject(doc, 'road', r.id).smooth, '默认不是曲线');
    doc = ED.updateObject(doc, 'road', r.id, { smooth: true });
    assert(ED.findObject(doc, 'road', r.id).smooth === true, 'updateObject 应能切 smooth');
    const pts = ED.findObject(doc, 'road', r.id).pts;
    const sp = R.sampleSmooth(pts, 10);
    assert(sp.length === (pts.length - 1) * 10 + 1, '细分点数应为 (n-1)*segs+1，实际 ' + sp.length);
    assert(Math.abs(sp[0][0] - pts[0][0]) < 1e-9 && Math.abs(sp[0][1] - pts[0][1]) < 1e-9, '曲线应过起点');
    const last = sp[sp.length - 1];
    assert(Math.abs(last[0] - pts[pts.length - 1][0]) < 1e-9 && Math.abs(last[1] - pts[pts.length - 1][1]) < 1e-9, '曲线应过终点');
    // 控制点在曲线上（t=0）
    assert(Math.abs(sp[10][0] - pts[1][0]) < 1e-6 && Math.abs(sp[10][1] - pts[1][1]) < 1e-6, '曲线应过第 2 个控制点');
    const ctx = fakeCtx(false);
    R.drawCityDoc(ctx, doc, { k: 2, ox: 400, oy: 400 });
    assert(ctx.__log.bezier > 0, 'smooth 路应走 bezierCurveTo 绘制');
    // 同一条路关掉 smooth 后不画 bezier
    const doc2 = ED.updateObject(doc, 'road', r.id, { smooth: false });
    const ctx2 = fakeCtx(false);
    R.drawCityDoc(ctx2, doc2, { k: 2, ox: 400, oy: 400 });
    assert(ctx2.__log.bezier === 0, '直线路不应调用 bezierCurveTo');
    return `细分 ${sp.length} 点 · bezier ${ctx.__log.bezier} 次`;
  });

  check('平滑河：smooth 河 riverPolygon 沿曲线（渲染 bezier/采样），不崩', () => {
    let doc = D.emptyCityDoc({ frame: { w: 400, h: 400, origin: 'center' } });
    const rv = ED.addRiver(doc, [[-80, -10], [0, 30], [80, -10]], 12);
    doc = rv.doc;
    doc = ED.updateObject(doc, 'river', rv.id, { smooth: true });
    const ctx = fakeCtx(false);
    R.drawCityDoc(ctx, doc, { k: 2, ox: 400, oy: 400 });
    assert(ctx.__log.fill > 0, '曲线河应画出水面');
    return '曲线河渲染通过';
  });

  // ── 2. 装饰层避让 ──
  const stone = D.generateCityDoc({ seed: 'aurelia', extent: 520, roadSep: 60, pop: 1, era: 'stone' });
  const modern = D.generateCityDoc({ seed: 'aurelia', extent: 520, roadSep: 60, pop: 1, era: 'modern' });

  check('避让：全景（k≈1.23）圆标/文字/路名两两不重叠，POI 逐步露出（放大越多越密）', () => {
    const counts = [];
    for (const k of [1.2308, 2.0, 3.692, 6.0]) {
      const lay = R.layoutCityDecor(stone, k, {});
      const shapes = [];
      for (const b of lay.badges) {
        const rr = lay.rPx || 8.2; // 不做 AABB 近似：圆用圆心距判（全景圆标更小，用布局给出的半径）
        shapes.push({ t: 'c', cx: b.sx, cy: b.sy, r: rr, x0: b.sx - rr, x1: b.sx + rr, y0: b.sy - rr, y1: b.sy + rr, tag: 'poi' });
      }
      for (const l of lay.labels) {
        const w = Math.max(l.sizePx, Array.from(String(l.l.text)).length * l.sizePx * 1.02);
        const h = l.sizePx * 1.12;
        shapes.push({ t: 'r', x0: l.x * k - w / 2, x1: l.x * k + w / 2, y0: l.y * k - h / 2, y1: l.y * k + h / 2, tag: 'label:' + l.l.kind });
      }
      // 路名逐字框（同一条路名字之间允许轻微贴靠，只查与别的东西）
      const streetShapes = [];
      for (const st of lay.streets) {
        for (const c of st.cells) {
          const hf = st.sizePx * 0.6;
          streetShapes.push({ t: 'r', x0: c.x - hf, x1: c.x + hf, y0: c.y - hf, y1: c.y + hf, tag: 'street', name: st.l.text });
        }
      }
      const all = shapes.concat(streetShapes);
      let bad = 0;
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j];
        if (a.tag === 'street' && b.tag === 'street') continue;
        if (!boxOverlap(a, b)) continue;
        if (a.t === 'c' && b.t === 'c') { if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < a.r + b.r - 0.5) bad++; }
        else if (a.t === 'c') { const qx = Math.max(b.x0, Math.min(a.cx, b.x1)), qy = Math.max(b.y0, Math.min(a.cy, b.y1)); if (Math.hypot(a.cx - qx, a.cy - qy) < a.r - 0.5) bad++; }
        else if (b.t === 'c') { const qx = Math.max(a.x0, Math.min(b.cx, a.x1)), qy = Math.max(a.y0, Math.min(b.cy, a.y1)); if (Math.hypot(b.cx - qx, b.cy - qy) < b.r - 0.5) bad++; }
        else bad++;
      }
      assert(bad === 0, `k=${k} 出现 ${bad} 处压盖`);
      counts.push({ k, badges: lay.badges.length, labels: lay.labels.length, streets: lay.streets.length });
    }
    assert(counts[0].badges < stone.layers.pois.length, '全景应只露出一部分 POI（避让生效），实际 ' + counts[0].badges);
    assert(counts[0].badges >= 80, '全景露出的 POI 太少：' + counts[0].badges);
    assert(counts[3].badges > counts[1].badges && counts[1].badges > counts[0].badges, '放大后应露出更多 POI：' + JSON.stringify(counts));
    assert(counts[0].labels < counts[0].badges + 120 && counts[0].labels > 10, '全景文字数量应在合理范围');
    return counts.map((c) => `k=${c.k} 标${c.badges}/字${c.labels}/路${c.streets}`).join(' · ');
  });

  check('避让：城名与地标名优先（全景 26 个地标全在）；POI 小字只在 ≥2px/m 且贴在圆标旁而非压在上面', () => {
    const fit = R.layoutCityDecor(stone, 1.2308, {});
    assert(fit.labels.some((l) => l.l.kind === 'city'), '应总有城名');
    const lmAll = stone.layers.labels.filter((l) => l.kind === 'landmark').length;
    const lmShown = fit.labels.filter((l) => l.l.kind === 'landmark').length;
    assert(lmShown === lmAll, `全景地标名应全显示：${lmShown}/${lmAll}`);
    assert(fit.labels.every((l) => l.l.kind !== 'poi'), '全景（<2px/m）不应出 POI 小字');
    const zoom = R.layoutCityDecor(stone, 2.6, {});
    const poiLabels = zoom.labels.filter((l) => l.l.kind === 'poi');
    assert(poiLabels.length > 20, '放大后应出现 POI 小字，实际 ' + poiLabels.length);
    // POI 小字与其对应圆标的圆心至少隔开一个圆标半径（不再压在圆标上）
    for (const l of poiLabels) {
      const sx = l.x * 2.6, sy = l.y * 2.6;   // 布局后的标签位置（不是 doc 里原坐标）
      let near = 1e9;
      for (const b of zoom.badges) near = Math.min(near, Math.hypot(b.sx - sx, b.sy - sy));
      assert(near >= (zoom.rPx || 8.2) + 2, `POI 小字“${l.l.text}”离圆心只有 ${near.toFixed(1)}px，压在圆标上了`);
    }
    return `全景地标 ${lmShown}/${lmAll} · 2.6px/m 时 POI 小字 ${poiLabels.length}`;
  });

  check('避让：隐藏 POI 图层不出圆标/小字；确定性（同 doc + 同缩放两次结果一致）；现代城也生效', () => {
    const a = R.layoutCityDecor(stone, 2.4, {});
    const b = R.layoutCityDecor(stone, 2.4, {});
    assert(JSON.stringify(a) === JSON.stringify(b), '两次布局应逐字节一致');
    const hidden = R.layoutCityDecor(stone, 2.4, { layers: { pois: false } });
    assert(hidden.badges.length === 0, '隐藏 POI 不应有圆标');
    assert(hidden.labels.every((l) => l.l.kind !== 'poi'), '隐藏 POI 不应有 POI 小字');
    const mfit = R.layoutCityDecor(modern, 1.2308, {});
    assert(mfit.badges.length >= 40 && mfit.badges.length < modern.layers.pois.length, '现代城全景应部分露出：' + mfit.badges.length);
    assert(mfit.labels.some((l) => l.l.kind === 'city'), '现代城应有城名');
    return `石城 ${a.badges.length} 标 · 现代城 ${mfit.badges.length} 标`;
  });

  check('路名沿线：逐字坐标落在道路附近（≤ 2 个路宽），并以左→右正向排字', () => {
    const k = 3.0;
    const lay = R.layoutCityDecor(stone, k, {});
    assert(lay.streets.length >= 12, '沿路路名太少：' + lay.streets.length);
    const roadById = new Map(stone.layers.roads.map((r) => [r.id, r]));
    for (const st of lay.streets) {
      const road = roadById.get(st.l.roadId);
      assert(road && road.pts.length >= 2, '路名应挂在道路上');
      for (const c of st.cells) {
        const x = c.x / k, y = c.y / k;
        let best = 1e9;
        for (let i = 0; i + 1 < road.pts.length; i++) {
          const a = road.pts[i], b = road.pts[i + 1];
          const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
          best = Math.min(best, Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t)));
        }
        assert(best <= 2.5, `路名“${st.l.text}”的字离路 ${best.toFixed(1)}m，应贴着路`);
        assert(Math.cos(c.ang) > -1e-6, '路名字方向应正向可读（不画倒字）');
      }
    }
    return `沿路 ${lay.streets.length} 条 · 全部贴路且正读`;
  });

  check('paintCityDecor：装饰层真实落笔（圆标 + 文字），选中对象强制可见（即使被避让也会画）', () => {
    const lowK = 1.2308;
    const lay0 = R.layoutCityDecor(stone, lowK, {});
    // 找一个全景里本来被避让掉的 POI，把它设为 selected
    const shown = new Set(lay0.badges.map((b) => b.p.id));
    const hiddenOne = stone.layers.pois.find((p) => !shown.has(p.id));
    assert(hiddenOne, '应存在全景被避让掉的 POI');
    const laySel = R.layoutCityDecor(stone, lowK, { selection: { layer: 'poi', id: hiddenOne.id } });
    assert(laySel.badges.some((b) => b.p.id === hiddenOne.id), '选中的 POI 应强制显示');
    const ctx = fakeCtx(true);
    R.paintCityDecor(ctx, stone, { pxPerM: lowK, layers: {}, selection: null });
    const log = ctx.__log;
    assert(log.arc >= lay0.badges.length * 3, '圆标应逐个画（阴影+白边+彩色底）');
    assert(log.fillText.length >= lay0.labels.length, '文字应逐个 fillText：' + log.fillText.length);
    return `圆标 arc ${log.arc} 次 · fillText ${log.fillText.length} 次`;
  });

  const pass = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市画布第二轮（顶点/曲线/避让）：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(pass === results.length ? 0 : 1);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
