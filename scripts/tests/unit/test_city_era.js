#!/usr/bin/env node
/**
 * Node 单元测试：城市时代档（stone 砖石 / earth 土城 / ruin 残城 / open 开城；2026-12-26 续）
 *
 * 测什么：
 *   - 默认时代 = 砖石城：不传 era 与 era:'stone' layers 完全一致（老行为零变化）
 *   - 土城：厚夯土墙（thick=8.6px×S）+ 干壕（moatKind dry）+ ≤3 门 + 木栅桩 detail + 无宫城 + 时代地名
 *   - 残城：墙断成段（solid 有真有假）+ ≤3 门 + 水壕 + 无宫城 + 时代地名
 *   - 开城：无墙（thick 0 / solid 全灭）+ 无壕 + 无塔 + 有旧门位置 + 无宫城 + 时代地名
 *   - 渲染：四时代都能画（不抛错）；土城画夯土色/干壕色/木栅色；开城画环城林荫道树色
 *   - 确定性：同 seed 同 era 逐字节一致
 *
 * 用法：node scripts/tests/unit/test_city_era.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function fakeCtx() {
  const log = { fill: 0, stroke: 0, styles: [] };
  const ctx = {
    canvas: { width: 0, height: 0 },
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {}, ellipse() {},
    rect() {}, fill() { log.fill++; }, stroke() { log.stroke++; }, fillRect() {}, strokeRect() {},
    setTransform() {}, translate() {}, rotate() {}, setLineDash() {},
    set fillStyle(v) { log.styles.push(['fill', v]); }, get fillStyle() { return '#000'; },
    set strokeStyle(v) { log.styles.push(['stroke', v]); }, get strokeStyle() { return '#000'; },
    set globalAlpha(v) {}, get globalAlpha() { return 1; },
    set lineWidth(v) {}, get lineWidth() { return 1; },
    lineCap: 'butt', lineJoin: 'miter', lineDashOffset: 0,
    __log: log,
  };
  return ctx;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-era-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityDocRender.js', 'cityBezier.js', 'canvasIcon.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());
  const R = await import(pathToFileURL(path.join(tmp, 'cityDocRender.js')).href + '?t=' + Date.now());

  const base = { seed: 'aurelia', extent: 520, roadSep: 60 };
  const docs = {};
  for (const era of ['stone', 'earth', 'ruin', 'open']) docs[era] = D.generateCityDoc({ ...base, era });
  const def = D.generateCityDoc(base);
  const S = docs.stone.meta.proto.scale;
  const lmMajorNames = (d) => (d.layers.landmarks || []).filter((m) => m.compound).map((m) => m.name).sort().join('/');

  check('默认时代=砖石城：不传 era 与 era:"stone" layers 一致；params.era/meta.era 写入', () => {
    assert(JSON.stringify(def.layers) === JSON.stringify(docs.stone.layers), '默认与 stone layers 应逐字节一致');
    assert(def.params.era === 'stone' && def.meta.era === 'stone', 'params.era / meta.era 应为 stone');
    assert(docs.earth.params.era === 'earth' && docs.earth.meta.era === 'earth', 'era 应写入 params/meta');
    for (const era of ['earth', 'ruin', 'open']) assert(D.validateCityDoc(docs[era]).ok, era + ' 文档应通过校验');
    return 'stone gates=' + docs.stone.layers.walls[0].gates.length + ' towers=' + docs.stone.layers.walls[0].towers.length;
  });

  check('土城：厚墙 8.6px + 干壕 + ≤3 门 + 木栅桩 detail + 无宫城 + 时代地名', () => {
    const d = docs.earth, w = d.layers.walls[0], s = d.meta.stats;
    assert(Math.abs(w.thick - 8.6 * S) < 1e-6, `土城墙厚应为 8.6px×S=${8.6 * S}，实际 ${w.thick}`);
    assert(w.moatKind === 'dry' && w.moat.length > 0, '土城应是干壕（有壕线但 moatKind=dry）');
    assert(s.gates <= 3 && s.gates >= 1, '土城门数应 ≤3，实际 ' + s.gates);
    assert(w.detail && Array.isArray(w.detail.posts) && w.detail.posts.length > 50, '土城应带木栅桩 detail');
    assert(!(d.layers.palace && d.layers.palace.plan && d.layers.palace.plan.length), '土城不应有宫城');
    assert(lmMajorNames(d) === ['县衙', '城隍庙', '望楼', '草市'].sort().join('/'), '土城主地标名应是时代词：' + lmMajorNames(d));
    return `gates=${s.gates} towers=${s.towers} posts=${w.detail.posts.length} moat=${w.moat.length}`;
  });

  check('残城：墙断成段 + ≤3 门 + 水壕 + 无宫城 + 时代地名', () => {
    const d = docs.ruin, w = d.layers.walls[0], s = d.meta.stats;
    const on = w.solid.filter(Boolean).length, tot = w.solid.length;
    assert(on > 0 && on < tot, `残城墙应断成段（有真有假），实际实段 ${on}/${tot}`);
    assert(w.moatKind === 'water' && w.moat.length > 0, '残城仍走水壕');
    assert(s.gates <= 3, '残城门数应 ≤3，实际 ' + s.gates);
    assert(!(d.layers.palace && d.layers.palace.plan && d.layers.palace.plan.length), '残城不应有宫城');
    assert(lmMajorNames(d) === ['旧衙', '残庙', '残楼', '废市'].sort().join('/'), '残城主地标名应是时代词：' + lmMajorNames(d));
    return `solid=${on}/${tot} gates=${s.gates}`;
  });

  check('开城：无墙（thick 0 / solid 全灭）+ 无壕 + 无塔 + 有旧门 + 无宫城 + 时代地名', () => {
    const d = docs.open, w = d.layers.walls[0], s = d.meta.stats;
    assert(w.thick === 0, '开城墙厚应为 0，实际 ' + w.thick);
    assert(w.solid.every((v) => !v), '开城 solid 应全灭');
    assert(w.moat.length === 0 && w.moatKind === 'none', '开城无壕');
    assert(s.towers === 0, '开城无塔，实际 ' + s.towers);
    assert(s.gates >= 4 && w.gates.every((g) => !g.pav), '开城应保留旧门位置但不设门楼');
    assert(!(d.layers.palace && d.layers.palace.plan && d.layers.palace.plan.length), '开城不应有宫城');
    assert(lmMajorNames(d) === ['市政厅', '学堂', '钟楼', '市场'].sort().join('/'), '开城主地标名应是时代词：' + lmMajorNames(d));
    return `gates=${s.gates} moat=0 towers=0`;
  });

  check('渲染：四时代都能画；土城画夯土/干壕/木栅色；开城画环城林荫道树色；残城画遗址路', () => {
    for (const era of ['stone', 'earth', 'ruin', 'open']) {
      const ctx = fakeCtx();
      R.drawCityBaseLayer(ctx, docs[era]);
      assert(ctx.__log.fill > 300 && ctx.__log.stroke > 300, era + ' 渲染次数应成规模');
      const styles = ctx.__log.styles.map((s) => s[1]);
      if (era === 'earth') {
        assert(styles.includes('#dccfae'), '土城应画夯土墙面 #dccfae');
        assert(styles.includes('#c3b48e'), '土城应画干壕底 #c3b48e');
        assert(styles.includes('#9c855e'), '土城应画木栅/屋顶褐 #9c855e');
      }
      if (era === 'ruin') {
        assert(styles.includes('#e9e3d3'), '残城应画风化墙面 #e9e3d3');
        assert(styles.includes('#e8e3d5'), '残城应画拆墙遗址路 #e8e3d5');
      }
      if (era === 'open') {
        assert(styles.includes('rgba(150,182,124,0.8)'), '开城应画环城林荫道树');
        assert(!styles.includes('#f2e9d4'), '开城不应再画砖石城墙面');
      }
    }
    return 'stone/earth/ruin/open 渲染均成规模';
  });

  check('确定性：同 seed 同 era 逐字节一致；换 era 几何不同', () => {
    const a = D.generateCityDoc({ ...base, era: 'earth' });
    const b = D.generateCityDoc({ ...base, era: 'earth' });
    assert(JSON.stringify(a.layers) === JSON.stringify(b.layers), '同 seed 同 era 应逐字节一致');
    assert(JSON.stringify(docs.earth.layers.roads) !== JSON.stringify(docs.stone.layers.roads), '土城与砖石城路网应不同（少门/不同主干）');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市时代档：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
