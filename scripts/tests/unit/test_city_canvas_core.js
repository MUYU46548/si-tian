#!/usr/bin/env node
/**
 * Node 单元测试：城市画布核心纯逻辑（2026-12-27）
 *   - 现代/未来城生成（城市画布 · OFMP 4 套模板）：无墙无壕、宽路大街区、平顶楼/高层、确定性、性能
 *   - 锁定 + 硬锁重生成合并（cityLock）：锁住不动、绕不开留空标记、锁定层保留
 *   - 编辑操作（cityEdit）：路/房/标注/POI/街区/城门/河/湖/地标 增删改 + 命中 + 移动
 *   - 存档口径（cityProject + projectSchema 1.1.0）：未手改只存参数（cityDoc 0 字节）、手改整份 ≤2.5MB、旧项目迁移
 *
 * 用法：node scripts/tests/unit/test_city_canvas_core.js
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

const FILES = [
  'cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js',
  'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityDocToArea.js',
  'cityEdit.js', 'cityProject.js', 'canvasIcon.js', 'normalizeId.js', 'planetClasses.js', 'planetPalettes.js', 'projectSchema.js',
];

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-citycanvas-core-'));
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.copyFileSync(path.join(SRC, 'normalizeId.js'), path.join(tmp, 'normalizeId'));   // projectSchema 里是无扩展名 import
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (f) => import(pathToFileURL(path.join(tmp, f)).href + '?t=' + Date.now());
  const D = await imp('cityDoc.js');
  const LK = await imp('cityLock.js');
  const ED = await imp('cityEdit.js');
  const CP = await imp('cityProject.js');
  const PS = await imp('projectSchema.js');
  const IC = await imp('canvasIcon.js');

  // ── 现代/未来城 ──
  const modernDocs = {};
  check('现代城：无墙无壕、宽路大街区、平顶楼/高层、同参数逐字节一致、耗时 < 1s', () => {
    const t0 = Date.now();
    const doc = D.generateCityDoc({ seed: 'aurelia', extent: 300, roadSep: 60, era: 'modern', style: 'office', name: '星港' });
    const ms = Date.now() - t0;
    modernDocs.office = doc;
    const v = D.validateCityDoc(doc);
    assert(v.ok, '校验失败：' + v.errors.slice(0, 3).join('; '));
    assert(doc.layers.walls.length === 0, '现代城不应有城墙');
    assert((doc.meta.era || '') === 'modern' && doc.params.era === 'modern', 'era 应为 modern');
    for (const r of ['arterial', 'main', 'lane']) {
      const rs = doc.layers.roads.filter((x) => x.grade === r);
      assert(rs.length > 0, '缺 ' + r + ' 路');
      assert(rs.every((x) => x.w >= 5), r + ' 路应为宽路（w≥5m）');
    }
    const art = doc.layers.roads.find((x) => x.grade === 'arterial');
    const lane = doc.layers.roads.find((x) => x.grade === 'lane') || { w: 5.5 };
    assert(art.w > lane.w, '主干道应比巷宽');
    assert(doc.layers.blocks.length >= 8, '街区太少：' + doc.layers.blocks.length);
    assert(doc.layers.parcels.length >= 80, '楼太少：' + doc.layers.parcels.length);
    assert(doc.layers.parcels.every((p) => p.flat && Number.isFinite(p.floors) && p.floors >= 1 && p.style), '宗地应为平顶楼（flat/floors/style）');
    assert(Math.max(...doc.layers.parcels.map((p) => p.floors)) >= 20, 'office 应有高层（≥20 层）');
    assert(doc.layers.pois.length >= 120, 'POI 太少：' + doc.layers.pois.length);
    assert(doc.layers.pois.every((p) => p.color && IC.CANVAS_ICON_PATHS[p.icon]), 'POI 应有颜色与可画图标');
    assert(doc.layers.labels.length >= 100, '地名/路名太少：' + doc.layers.labels.length);
    assert(doc.layers.labels.some((l) => l.roadId), '应有带 roadId 的沿路路名');
    // 2026-12-30 现代城画风重做（问卷 1230-现代城画风重做-4问）：地标由 30 个随机图标点改为 8–14 个整块场地地标（plot）
    assert(doc.layers.landmarks.length >= 8 && doc.layers.landmarks.length <= 14 && doc.layers.landmarks.every((m) => m.icon && IC.CANVAS_ICON_PATHS[m.icon] && m.modern && Array.isArray(m.plot) && m.plot.length >= 3), '现代地标不齐（应只留整块场地地标）');
    const again = D.generateCityDoc({ seed: 'aurelia', extent: 300, roadSep: 60, era: 'modern', style: 'office', name: '星港' });
    assert(JSON.stringify(again) === JSON.stringify(doc), '同参数应逐字节一致');
    assert(ms < 1000, `现代城生成 ${ms}ms 超过 1s`);
    return `生成 ${ms}ms · 街区 ${doc.layers.blocks.length} · 楼 ${doc.layers.parcels.length} · POI ${doc.layers.pois.length} · 标注 ${doc.layers.labels.length}`;
  });

  check('现代城 8 套 OFMP 模板风格都能出城且几何不同（中式/北美/欧式/日式/高层办公/工业/商业/混合住宅）', () => {
    const sets = ['china', 'north-america', 'europe', 'japan', 'office', 'industrial', 'commercial', 'mixed-residential'];
    const sigs = new Set();
    const counts = [];
    for (const st of sets) {
      const doc = D.generateCityDoc({ seed: 'aurelia', extent: 300, roadSep: 60, era: 'modern', style: st });
      assert(D.validateCityDoc(doc).ok, st + ' 校验失败');
      const styles = new Set(doc.layers.parcels.map((p) => p.style));
      assert(styles.has(st), `${st} 没用自己的模板（实际：${[...styles].join(',')}）`);
      const maxF = Math.max(...doc.layers.parcels.map((p) => p.floors));
      if (st === 'office') assert(maxF >= 20, '办公风格应出高层');
      if (st === 'commercial') assert(maxF >= 5 && maxF <= 30, '商业街区应为多层（5~30 层），实际 ' + maxF);
      if (st === 'north-america' || st === 'japan' || st === 'europe') assert(maxF <= 8, st + ' 住宅不应出摩天楼，实际 ' + maxF);
      counts.push(`${st}:${doc.layers.parcels.length}栋/${maxF}层`);
      sigs.add(JSON.stringify(doc.layers.parcels.map((p) => [p.style, p.floors, p.poly.length])));
    }
    assert(sigs.size === sets.length, '八套风格产出应各不相同');
    // 2026-12-30 现代城画风重做（问卷 1230-现代城画风重做-4问）：auto 不再同城混 8 套，
    // 按用地固定（商务 office/商业 commercial、工业 industrial、住宅只选一种母题，全城 ≤4 套）
    const autoDoc = D.generateCityDoc({ seed: 'aurelia', extent: 300, roadSep: 60, era: 'modern', style: 'auto' });
    const autoStyles = new Set(autoDoc.layers.parcels.map((p) => p.style));
    const RES_SET = new Set(['china', 'north-america', 'europe', 'japan', 'mixed-residential']);
    const resUsed = [...autoStyles].filter((st) => RES_SET.has(st));
    assert(autoStyles.has('office') && autoStyles.has('industrial'), 'auto 应含商务办公与工业，实际 ' + [...autoStyles].join(','));
    assert(resUsed.length === 1, 'auto 住宅只应有一种母题，实际 ' + resUsed.join(','));
    assert(autoStyles.size <= 4, 'auto 风格应 ≤4 套，实际 ' + autoStyles.size);
    return counts.join(' · ');
  });

  check('现代城人口生长：pop 低 → 空街区/楼更少；路面不压楼（楼中心不在街区内？至少框内）', () => {
    const full = D.generateCityDoc({ seed: 'aurelia', extent: 300, era: 'modern', pop: 1 });
    const low = D.generateCityDoc({ seed: 'aurelia', extent: 300, era: 'modern', pop: 0.3 });
    assert(low.layers.parcels.length < full.layers.parcels.length, '低人口楼应更少');
    const half = full.frame.w / 2;
    assert(full.layers.parcels.every((p) => p.poly.every((q) => Math.abs(q[0]) <= half + 1 && Math.abs(q[1]) <= half + 1)), '楼越出画幅');
    return `full=${full.layers.parcels.length} low=${low.layers.parcels.length}`;
  });

  // ── 锁定 / 重生成合并 ──
  check('锁定与硬锁合并：锁住街区 + 对象 + 图层，重生成不动它们；绕不开留空并记冲突', () => {
    const old = D.generateCityDoc({ seed: 'aurelia', extent: 300 });
    const targetBlock = old.layers.blocks.find((b) => (b.cover || 'built') === 'built' && !b.estate && !b.palace);
    assert(targetBlock, '找不到可锁街区');
    const bid = targetBlock.id;
    targetBlock.customMark = 'LOCKED_BLOCK';
    const oldParcels = old.layers.parcels.filter((p) => p.blockId === bid).map((p) => p.id);
    assert(oldParcels.length > 0, '目标街区应有宗地');
    const lockRoad = old.layers.roads.find((r) => r.grade === 'main');
    lockRoad.customMark = 'LOCKED_ROAD';
    const oldLm0 = JSON.stringify(old.layers.landmarks);
    const locks = LK.setLock(LK.setLock(LK.setLock(LK.emptyLocks(), 'blocks', bid, true), 'objects', lockRoad.id, true), 'layers', 'landmarks', true);
    const fresh = D.generateCityDoc({ seed: 'other-seed', extent: 300 });
    assert(!fresh.layers.blocks.some((b) => b.id === bid), '换种子后不应存在同一街区（测试前提）');
    const { doc: merged, report } = LK.mergeRegenerated(old, fresh, locks);
    assert(D.validateCityDoc(merged).ok, '合并结果校验失败：' + D.validateCityDoc(merged).errors.slice(0, 2));
    const kept = merged.layers.blocks.find((b) => b.id === bid);
    assert(kept && kept.customMark === 'LOCKED_BLOCK', '锁定街区应原样保留');
    assert(JSON.stringify(kept.poly) === JSON.stringify(targetBlock.poly), '锁定街区多边形不应变化');
    for (const p of merged.layers.parcels) {
      if (p.blockId === bid) {
        assert(oldParcels.includes(p.id), '锁定街区里混入了新宗地：' + p.id);
      } else if (LK.polysOverlap(p.poly, kept.poly)) {
        throw new Error('新宗地与锁定街区重叠，应留空并记冲突');
      }
    }
    assert(oldParcels.every((id) => merged.layers.parcels.some((p) => p.id === id)), '锁定街区的旧宗地丢了');
    const rd = merged.layers.roads.find((r) => r.id === lockRoad.id);
    assert(rd && rd.customMark === 'LOCKED_ROAD', '锁定对象（道路）应保留');
    assert(JSON.stringify(merged.layers.landmarks) === oldLm0, '锁定图层（地标）应整层保留');
    for (const nb of merged.layers.blocks) {
      if (nb.id !== bid && LK.polysOverlap(nb.poly, kept.poly)) throw new Error('新街区与锁定街区重叠，应留空');
    }
    assert(report && report.conflictCount >= 1 && merged.meta.regen.conflicts.length >= 1, '应记录“绕不开留空”的冲突标记');
    assert(merged.locks && merged.locks.blocks.includes(bid), '合并后应保留 locks 字段');
    return `保留街区 1 / 宗地 ${oldParcels.length} / 路 1 / 图层 1；冲突留空 ${report.conflictCount} 处`;
  });

  check('无锁合并：结果 = 新生成（锁字段保留，其余按新参数）', () => {
    const old = D.generateCityDoc({ seed: 'aurelia', extent: 300 });
    const fresh = D.generateCityDoc({ seed: 'aurelia', extent: 300, era: 'earth' });
    const { doc: merged } = LK.mergeRegenerated(old, fresh, LK.emptyLocks());
    assert(merged.layers.walls[0].era === 'earth', '无锁应换成新生成结果');
    assert(merged.locks && Array.isArray(merged.locks.layers), '应有 locks 字段');
    assert(merged.meta.regen.conflictCount === 0, '无锁不应有冲突');
  });

  // ── 编辑操作 ──
  check('编辑：空白起手 + 路/房/标注/POI/绿地/城门/河/湖/地标 增改移删 全图层走通', () => {
    let doc = ED.emptyEditableCityDoc({ id: 'blank-city', name: '白纸城', extent: 300, era: 'stone' });
    assert(D.validateCityDoc(doc).ok, '空白文档应合法');
    // 路
    let r = ED.addRoad(doc, [[-50, 0], [0, 10], [60, 5]], 'main');
    doc = r.doc; const roadId = r.id;
    assert(doc.layers.roads.length === 1 && doc.layers.roads[0].custom, '路未写入');
    // 房屋
    let h = ED.addHouse(doc, [[-10, -10], [10, -10], [10, 10], [-10, 10]], { floors: 1 });
    doc = h.doc; const houseId = h.id;
    // 标注
    let l = ED.addLabel(doc, 5, 6, '老槐树', 'custom');
    doc = l.doc; const labelId = l.id;
    // POI
    let p = ED.addPoi(doc, 8, -8, { name: '张记茶馆', kind: 'tea', icon: 'shop', color: '#4f9a6a' });
    doc = p.doc; const poiId = p.id;
    // 绿地
    let g = ED.addGreen(doc, [[70, 70], [110, 70], [110, 100], [70, 100]], 'park');
    doc = g.doc; const greenId = g.id;
    // 地标
    let lm = ED.addLandmark(doc, 30, 40, { name: '城隍庙', icon: 'church' });
    doc = lm.doc; const lmId = lm.id;
    // 河 + 湖
    let rv = ED.addRiver(doc, [[-120, -60], [-40, -70], [60, -55]], 12);
    doc = rv.doc; const riverId = rv.id;
    let lk = ED.addLake(doc, 120, -40, 16);
    doc = lk.doc; const lakeId = lk.id;
    assert(D.validateCityDoc(doc).ok, '增完校验失败：' + D.validateCityDoc(doc).errors.slice(0, 2).join('; '));
    // 命中
    assert(ED.hitTestCity(doc, 0, 0, 3).kind === 'house', '应命中房屋');
    assert(ED.hitTestCity(doc, 8, -8, 4).id === poiId, '应命中 POI');
    assert(ED.hitTestCity(doc, 5, 6, 4).id === labelId, '应命中标注');
    assert(ED.hitTestCity(doc, 30, 40, 5).id === lmId, '应命中原点地标');
    assert(ED.hitTestCity(doc, 100, 85, 5)?.id === greenId, '应命中街区绿地');
    // 移动
    const moved = ED.moveObject(doc, 'road', roadId, 5, 3);
    assert(moved.layers.roads[0].pts[0][0] === -45 && moved.layers.roads[0].pts[0][1] === 3, '路平移不对');
    const movedPoi = ED.moveObject(doc, 'poi', poiId, 2, 2);
    assert(movedPoi.layers.pois[0].x === 10 && movedPoi.layers.pois[0].y === -6, 'POI 平移不对');
    // 改属性
    const upd = ED.updateObject(doc, 'poi', poiId, { name: '李氏茶馆', description: '城南老字号' });
    assert(upd.layers.pois[0].name === '李氏茶馆' && upd.layers.pois[0].description === '城南老字号', 'POI 属性没改到');
    const updRoad = ED.updateObject(doc, 'road', roadId, { grade: 'arterial' });
    assert(updRoad.layers.roads[0].grade === 'arterial', '路等级没改到');
    // 删除（屋子）
    const del = ED.deleteObject(doc, 'house', houseId);
    assert(del.layers.parcels.length === 0, '房屋没删掉');
    // 删除街区（级联宗地）
    const h2 = ED.addHouse(doc, [[75, 75], [95, 75], [95, 95], [75, 95]], { blockId: greenId });
    const delB = ED.deleteObject(h2.doc, 'block', greenId);
    assert(delB.layers.blocks.length === 0 && !delB.layers.parcels.some((q) => q.blockId === greenId), '删街区应连带删宗地');
    return `路/房/标注/POI/绿地/地标/河/湖 增改移删全通过（河 ${riverId} 湖 ${lakeId}）`;
  });

  check('编辑：在石城城墙上开门（addGate）→ 城墙上多一座可拖动门', () => {
    const doc = D.generateCityDoc({ seed: 'aurelia', extent: 300, era: 'stone' });
    const wall = doc.layers.walls[0];
    const p = wall.loop[Math.floor(wall.loop.length / 3)];
    const res = ED.addGate(doc, p[0] + 1, p[1] + 1);
    assert(res && res.doc.layers.walls[0].gates.length === wall.gates.length + 1, '城门没加上');
    assert(D.validateCityDoc(res.doc).ok, '加门后校验失败');
    const moved = ED.moveObject(res.doc, 'gate', res.id, 3, -2);
    const g = moved.layers.walls[0].gates.find((q) => q.gid === res.id);
    assert(g && Number.isFinite(g.x), '门移动失败');
    const erased = ED.deleteObject(res.doc, 'gate', res.id);
    assert(erased.layers.walls[0].gates.length === wall.gates.length, '门没删掉');
    return `城门 ${wall.gates.length} → ${res.doc.layers.walls[0].gates.length} → 撤销删除回 ${erased.layers.walls[0].gates.length}`;
  });

  // ── 存档口径 + schema 迁移 ──
  check('存档：未手改只存 params（cityDoc 0 字节）；手改后整份 doc ≤2.5MB；重开读回一致', () => {
    const id = '梓坂城';
    const proj0 = PS.createEmptyProject({ name: 't' });
    assert(proj0.cities && typeof proj0.cities === 'object', '空项目应有 cities');
    const params = CP.normalizeCityParams({ seed: 'aurelia', extent: 300, era: 'stone' });
    const proj1 = CP.withCityRecord(proj0, id, { params, doc: null });
    assert(proj1.cities[id].params && !proj1.cities[id].doc, '未手改应只有 params 没有 doc');
    const rec1 = CP.cityRecordOf(proj1, id);
    assert(CP.cityRecordDocBytes(rec1) === 0, '未手改 cityDoc 应为 0 字节');
    const resolved = CP.resolveCityDoc(proj1, id, '梓坂城');
    assert(!resolved.authored && resolved.doc.layers.blocks.length > 0, '未手改应按参数现算');
    const doc2 = CP.resolveCityDoc(proj1, id, '梓坂城').doc;
    assert(JSON.stringify(doc2) === JSON.stringify(resolved.doc), '同参数同城应逐字节一致');
    // 手改 + 存整份
    const edited = ED.addPoi(doc2, 10, 10, { name: '手建茶馆', kind: 'tea', icon: 'shop' }).doc;
    const proj2 = CP.withCityRecord(proj1, id, { params, doc: edited });
    const rec2 = CP.cityRecordOf(proj2, id);
    assert(rec2.authored && CP.cityRecordDocBytes(rec2) > 0, '手改后应有 doc');
    const reading = CP.citySaveReading(proj2, id);
    assert(reading.docBytes <= CP.CITY_DOC_MAX_BYTES && !reading.overLimit, `单城整份 ${reading.docBytes} 超过 2.5MB`);
    const reopened = CP.resolveCityDoc(JSON.parse(JSON.stringify({ cities: proj2.cities })), id, '梓坂城');
    assert(reopened.authored && reopened.doc.layers.pois.some((p) => p.name === '手建茶馆'), '重开应读回手改');
    // 手改稿也能存 lock 字段
    const lockedDoc = { ...edited, locks: LK.setLock(LK.emptyLocks(), 'objects', 'poi-x', true) };
    const proj3 = CP.withCityRecord(proj2, id, { params, doc: lockedDoc, locks: { objects: ['poi-x'] } });
    assert(proj3.cities[id].locks.objects.includes('poi-x'), 'locks 应随档保存');
    return `未改 doc 0 字节 · 手改整份 ${Math.round(reading.docBytes / 1024)} KB（≤2.5MB）`;
  });

  check('存档量化（2026-12-29）：落盘前坐标压到 1cm，整份体积 ≥40% 下降；id/scale 不变、往返校验通过', () => {
    const raw = D.generateCityDoc({ seed: 'aurelia', extent: 520, roadSep: 60, pop: 1, era: 'stone' });
    const rawBytes = JSON.stringify(raw).length;
    const compact = D.compactCityDoc(raw);
    const compactBytes = JSON.stringify(compact).length;
    assert(compactBytes <= rawBytes * 0.6, `量化后体积应 ≤60%：${rawBytes} → ${compactBytes}`);
    assert(compact.meta.proto.scale === raw.meta.proto.scale, 'meta.proto.scale 必须原样保留（坐标换算基准）');
    assert(D.validateCityDoc(compact).ok, '量化后仍应通过校验：' + D.validateCityDoc(compact).errors.slice(0, 2).join('; '));
    const ids = (d) => d.layers.parcels.slice(0, 50).map((p) => p.id).join(',');
    assert(ids(compact) === ids(raw), '城市对象 id 不应受量化影响');
    // 坐标最大偏差 ≤ 1cm（浮点表示误差外）；同输入两次量化逐字节一致
    let maxD = 0;
    const raw0 = raw.layers.parcels[0].poly[0], cmp0 = compact.layers.parcels[0].poly[0];
    maxD = Math.max(Math.abs(raw0[0] - cmp0[0]), Math.abs(raw0[1] - cmp0[1]));
    assert(maxD <= 0.0051, '坐标量化偏差应 ≤1cm，实际 ' + maxD);
    assert(JSON.stringify(D.compactCityDoc(raw)) === JSON.stringify(compact), '量化应确定（同输入逐字节一致）');
    assert(JSON.stringify(D.normalizeCityDoc(JSON.parse(JSON.stringify(compact)))) === JSON.stringify(compact), '量化稿往返规范化后应等价');
    // 存档入口（cityProject.cityRecordForSave）确实走量化：体积读数与 compact 一致
    const rec = CP.cityRecordForSave({ params: { seed: 'aurelia', extent: 520 }, doc: raw });
    assert(JSON.stringify(rec.doc).length === compactBytes, 'cityRecordForSave 应输出量化后的 doc');
    return `${Math.round(rawBytes / 1024)} KB → ${Math.round(compactBytes / 1024)} KB（-${Math.round((1 - compactBytes / rawBytes) * 100)}%）`;
  });

  check('projectSchema：1.0.0 旧项目迁移到当前版本自动补 cities；cities 透传且坏条目被清', () => {
    assert(PS.PROJECT_VERSION === '1.2.0', 'PROJECT_VERSION 应为 1.2.0（2026-12-31 星系势力归属下沉）');
    const old = { version: '1.0.0', meta: { id: 'm', name: '旧项目' }, entities: {}, hyperlanes: [], scenarios: { version: 2, baseMaps: {}, scenarios: {} }, maps: {}, snapshots: [] };
    const mig = PS.migrateProject(old);
    assert(mig.ok && mig.project.version === PS.PROJECT_VERSION, '迁移失败：' + (mig.problems || []).join('; '));
    assert(mig.project.cities && typeof mig.project.cities === 'object', '迁移后应有 cities 空表');
    const raw = PS.createEmptyProject({ name: '带城' });
    raw.cities = { c1: { params: { seed: 'a', extent: 300, era: 'stone', roadSep: 60, pop: 1, style: 'auto' }, doc: null }, bad: 'nope', c2: { params: 5, doc: [] } };
    const v = PS.validateProject(raw);
    assert(v.ok, 'validateProject 失败：' + v.problems.join('; '));
    assert(v.project.cities.c1 && v.project.cities.c1.params.seed === 'a', '合法城市记录应透传');
    assert(!v.project.cities.bad, '坏记录应丢弃');
    assert(v.project.cities.c2 && v.project.cities.c2.params === undefined && v.project.cities.c2.doc === undefined, '坏字段应清掉但保留记录');
    return '1.0.0 → ' + PS.PROJECT_VERSION + ' 迁移 + cities 校验透传通过';
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市画布核心（现代生成/锁定/编辑/存档）：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
