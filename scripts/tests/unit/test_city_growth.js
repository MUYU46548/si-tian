#!/usr/bin/env node
/**
 * Node 单元测试：城市人口生长（P13 移植，2026-12-26 续）
 *
 * 测什么：
 *   - 默认 pop=1 与不传 pop 的 layers 完全一致（老行为零变化）；meta.pop=1，params.pop=1
 *   - 低人口（0.35 / 0.6）：宗地/大院更少、出现 vacant 空园地街区；每户 birth ≤ pop；文档合法
 *   - 单调：pop 0.35 ⊂ 0.6 ⊂ 1（按 id 取子集，已建位置永不动）；同 pop 同 seed 逐字节一致
 *   - 渲染：vacant 街区画空园地色 #e3e8d4（不是空白纸），不画屋顶
 *
 * 用法：node scripts/tests/unit/test_city_growth.js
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
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    arc() {}, ellipse() {}, rect() {}, fill() { log.fill++; }, stroke() { log.stroke++; },
    fillRect() {}, strokeRect() {}, setTransform() {}, translate() {}, rotate() {}, setLineDash() {},
    set fillStyle(v) { log.styles.push(['fill', v]); }, get fillStyle() { return '#000'; },
    set strokeStyle(v) { log.styles.push(['stroke', v]); }, get strokeStyle() { return '#000'; },
    set globalAlpha(v) {}, get globalAlpha() { return 1; },
    set lineWidth(v) {}, get lineWidth() { return 1; },
    lineCap: 'butt', lineJoin: 'miter',
    __log: log,
  };
  return ctx;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-growth-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityDocRender.js', 'cityBezier.js', 'canvasIcon.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());
  const R = await import(pathToFileURL(path.join(tmp, 'cityDocRender.js')).href + '?t=' + Date.now());

  const base = { seed: 'aurelia', extent: 300, roadSep: 60 };
  const full = D.generateCityDoc(base);
  const p100 = D.generateCityDoc({ ...base, pop: 1 });
  const p60 = D.generateCityDoc({ ...base, pop: 0.6 });
  const p35 = D.generateCityDoc({ ...base, pop: 0.35 });
  const p35b = D.generateCityDoc({ ...base, pop: 0.35 });

  check('默认 pop=1：layers 与显式 pop=1 / 不传 pop 完全一致；params/meta 记 pop', () => {
    assert(JSON.stringify(full.layers) === JSON.stringify(p100.layers), '默认与 pop=1 layers 应逐字节一致');
    assert(full.params.pop === 1 && full.meta.pop === 1, 'params.pop / meta.pop 应为 1');
    assert(p35.params.pop === 0.35 && p35.meta.pop === 0.35, 'pop 应写入 params/meta');
    assert(D.validateCityDoc(p35).ok, '低人口文档应通过校验：' + JSON.stringify(D.validateCityDoc(p35).errors));
    return `full parcels=${full.layers.parcels.length}`;
  });

  check('低人口：宗地/大院减少，出现 vacant 空园地；每户 birth ≤ pop', () => {
    const g = (d) => (d.layers.blocks || []).filter((b) => b.vacant).length;
    assert(p35.layers.parcels.length < p60.layers.parcels.length && p60.layers.parcels.length < full.layers.parcels.length,
      `宗地应随 pop 递增：${p35.layers.parcels.length} < ${p60.layers.parcels.length} < ${full.layers.parcels.length}`);
    assert(g(p35) > 0 && g(p35) > g(p60), `空园地应随人口减少而增多：p35=${g(p35)} p60=${g(p60)}`);
    assert(p35.meta.stats.vacant === g(p35), 'stats.vacant 应等于 vacant 街区数');
    for (const d of [p35, p60]) {
      const pop = d.params.pop;
      for (const p of d.layers.parcels) assert(p.birth <= pop + 1e-9, `宗地 ${p.id} birth=${p.birth} 应 ≤ pop=${pop}`);
      const est = d.layers.blocks.filter((b) => b.estate).length;
      assert(est < full.meta.stats.estates, `大院应少于建满时：${est} < ${full.meta.stats.estates}`);
    }
    assert(full.layers.blocks.every((b) => !b.vacant), 'pop=1 不应有 vacant 街区');
    return `parcels ${p35.layers.parcels.length}/${p60.layers.parcels.length}/${full.layers.parcels.length} · vacant ${g(p35)}/${g(p60)}/0`;
  });

  check('单调：pop 0.35 ⊂ 0.6 ⊂ 1（id 子集且几何一致）；同 pop 同 seed 逐字节一致', () => {
    const byId = new Map(full.layers.parcels.map((p) => [p.id, p]));
    const id60 = new Set(p60.layers.parcels.map((p) => p.id));
    for (const p of p35.layers.parcels) {
      assert(id60.has(p.id), '0.35 的宗地应都在 0.6 里：' + p.id);
      assert(byId.has(p.id), '0.35 的宗地应都在 1.0 里：' + p.id);
      assert(JSON.stringify(p.poly) === JSON.stringify(byId.get(p.id).poly), '已建宗地几何不应随 pop 变：' + p.id);
    }
    for (const p of p60.layers.parcels) assert(byId.has(p.id), '0.6 的宗地应都在 1.0 里：' + p.id);
    assert(JSON.stringify(p35.layers) === JSON.stringify(p35b.layers), '同 pop 同 seed 应逐字节一致');
  });

  check('渲染：vacant 街区画空园地色 #e3e8d4（不画屋顶、不空白）', () => {
    const ctx = fakeCtx();
    R.drawCityBaseLayer(ctx, p35);
    const fills = ctx.__log.styles.filter((s) => s[0] === 'fill').map((s) => s[1]);
    assert(fills.includes('#e3e8d4'), '应画 vacant 空园地色 #e3e8d4');
    let n35 = 0, n100 = 0;
    const c1 = fakeCtx(); R.drawCityBaseLayer(c1, p35); n35 = c1.__log.fill;
    const c2 = fakeCtx(); R.drawCityBaseLayer(c2, full); n100 = c2.__log.fill;
    assert(n35 < n100, `低人口屋顶更少 → fill 应更少：${n35} < ${n100}`);
    return `vacant fill=${p35.meta.stats.vacant} · fill p35=${n35} full=${n100}`;
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市人口生长：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
