#!/usr/bin/env node
/**
 * Node 单元测试：G1 星图工坊 2.0 的新行为（2026-12-29）
 *
 * 卡：`1229-星系地图-g1--星图工坊-2-31417d41`
 * 覆盖：
 *   g1 形态 3 → 6：六种形态都能生成且硬指标不掉；未知形态被 validateParams 拒绝；
 *      新形态的分布真的不同（椭圆压扁 / 棒旋带棒 / 星爆放射）
 *   g2 西式音译接 OFMP 词源：TRANSLIT_NAMES 是纯中文 2~5 字、去重、够多；
 *      生成器的西式音译名真的从词库来（不是旧的自建音节池）
 *   g3 genVersion：导出 + 写进 gen.params + 进 store 的 GEN_PARAM_KEYS
 *   g4 千星死循环回归：cn 命名在 >1100 星时曾因 ordinal(10) 恒为“十”而无限循环；
 *      cnOrdinal 覆盖 1–99，1200 星生成能收尾且名字唯一
 *   g5 差异摘要（store）：previewWorldGalaxy = generateWorldGalaxy(dryRun)，只算不写（源码契约）
 *
 * 用法：node scripts/tests/unit/test_galaxy_g1.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function main() {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'galaxy', 'generator.js')).href);
  const lex = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'galaxy', 'translitLexicon.js')).href);
  const {
    generateGalaxy, presetParams, GEN_SHAPES, GEN_VERSION, cnOrdinal,
  } = mod;
  const { TRANSLIT_NAMES } = lex;

  check('g1 六种形态都能生成（120 星 · 硬指标不掉）+ 分布真的不同', () => {
    assert(Array.isArray(GEN_SHAPES) && GEN_SHAPES.length === 8, 'GEN_SHAPES 应 8 种（G4 起），实测 ' + (GEN_SHAPES && GEN_SHAPES.length));
    for (const need of ['disc', 'spiral', 'ring', 'elliptical', 'barred', 'starburst', 'wheel', 'spokes']) {
      assert(GEN_SHAPES.includes(need), '缺形态 ' + need);
    }
    const spread = (g) => {
      const ys = g.nodes.map((n) => n.y);
      const xs = g.nodes.map((n) => n.x);
      const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
      const sd = (a) => { const m = avg(a); return Math.sqrt(avg(a.map((v) => (v - m) ** 2))); };
      let sx = 0; let sy = 0;
      for (const n of g.nodes) { sx += n.x; sy += n.y; }
      const cx = sx / g.nodes.length; const cy = sy / g.nodes.length;
      const radial = g.nodes.map((n) => Math.hypot(n.x - cx, (n.y - cy) / 0.72));
      return { ys: sd(ys), xs: sd(xs), r: sd(radial) };
    };
    const geos = {};
    for (const shape of GEN_SHAPES) {
      const g = generateGalaxy({ ...presetParams('A'), shape });
      assert(g.metrics.overlapPairs === 0, shape + ' 重叠对 ≠ 0');
      assert(g.metrics.maxDegree <= g.params.edgeDegreeCap, shape + ' 最大度超 cap');
      assert(g.metrics.components === 1, shape + ' 不连通');
      assert(JSON.stringify(g.params.shape || shape) === JSON.stringify(shape), shape + ' 没回显到 params');
      geos[shape] = JSON.stringify(g.nodes.map((n) => [Math.round(n.x * 10), Math.round(n.y * 10)]));
    }
    assert(new Set(Object.values(geos)).size === 8, '八种形态有两两相同的坐标分布（没真换形态）');
    const el = generateGalaxy({ ...presetParams('A'), shape: 'elliptical' });
    const di = generateGalaxy({ ...presetParams('A'), shape: 'disc' });
    assert(spread(el).ys < spread(di).ys * 0.78, '椭圆形态 y 方向应明显比盘状扁');
    return GEN_SHAPES.join('/');
  });

  check('g1b validateParams 拒绝未知形态（提示列出 6 种）', () => {
    let msg = '';
    try { generateGalaxy({ ...presetParams('A'), shape: 'heart' }); } catch (e) { msg = String(e.message || e); }
    assert(msg.includes('shape 必须是'), '没报 shape 非法：' + msg);
    assert(msg.includes('starburst') && msg.includes('barred'), '报错没列出新形态：' + msg);
  });

  check('g2 西式音译词库：纯中文 2~5 字 / 去重 / 够多 / 生成名真的来自词库', () => {
    assert(Array.isArray(TRANSLIT_NAMES), 'TRANSLIT_NAMES 不是数组');
    assert(TRANSLIT_NAMES.length >= 800, '词库太小：' + TRANSLIT_NAMES.length);
    const set = new Set(TRANSLIT_NAMES);
    assert(set.size === TRANSLIT_NAMES.length, '词库有重复');
    assert(TRANSLIT_NAMES.every((n) => /^[\u4e00-\u9fff]{2,5}$/.test(n)), '词库有非 2~5 汉字项');
    const g = generateGalaxy({ ...presetParams('A'), namingStyle: 'translit' });
    const stems = (name) => String(name).replace(/(?:[一二三四五六七八九十]+|\d+)$/, '');
    const hits = g.nodes.filter((n) => set.has(n.name) || set.has(stems(n.name))).length;
    assert(hits >= g.nodes.length * 0.95, '西式音译恒星名应来自词库，只有 ' + hits + '/' + g.nodes.length);
    const domHit = g.regions.filter((r) => set.has(String(r.name).replace(/星域$/, ''))).length;
    assert(domHit === g.regions.length, '西式音译星域名应来自词库：' + domHit + '/' + g.regions.length);
    return TRANSLIT_NAMES.length + ' 条 · 命中 ' + hits + '/' + g.nodes.length;
  });

  check('g3 genVersion：导出整数 + 写进 gen.params + 进 store 的 GEN_PARAM_KEYS', () => {
    assert(Number.isInteger(GEN_VERSION) && GEN_VERSION >= 2, 'GEN_VERSION 应为 ≥2 的整数：' + GEN_VERSION);
    const g = generateGalaxy(presetParams('A'));
    assert(g.params.genVersion === GEN_VERSION, 'gen.params 里没有当前 genVersion');
    const gd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    const m = /const GEN_PARAM_KEYS = \[([\s\S]*?)\];/.exec(gd);
    assert(m && /'genVersion'/.test(m[1]), 'store 的 GEN_PARAM_KEYS 缺 genVersion（重开不回显）');
    return 'v' + GEN_VERSION;
  });

  check('g4 千星命名死循环回归：cnOrdinal 1–99 唯一 + 1200 星能生成完（名字不重）', () => {
    assert(cnOrdinal(1) === '一' && cnOrdinal(10) === '十', '1/10 序数不对');
    assert(cnOrdinal(11) === '十一' && cnOrdinal(20) === '二十' && cnOrdinal(21) === '二十一', '11/20/21 序数不对：'
      + [cnOrdinal(11), cnOrdinal(20), cnOrdinal(21)].join('/'));
    assert(cnOrdinal(99) === '九十九', '99 序数不对：' + cnOrdinal(99));
    assert(cnOrdinal(100) === '100', '100 起应为数字串：' + cnOrdinal(100));
    const uniq = new Set();
    for (let i = 1; i <= 99; i++) uniq.add(cnOrdinal(i));
    assert(uniq.size === 99, 'cnOrdinal 1–99 不唯一：' + uniq.size);
    const g = generateGalaxy({
      ...presetParams('A'), nodeCount: 1200, clusterCount: 12, edgeRule: 'knn', edgeDegreeCap: 6,
      minDistance: 11, clusterSpread: 80,
    });
    assert(g.nodes.length === 1200, '节点数不对：' + g.nodes.length);
    assert(new Set(g.nodes.map((n) => n.name)).size === 1200, '1200 星名字有重复（ordinal 还会撞？）');
    return 'cnOrdinal 1–99 唯一 · 1200 星 ok';
  });

  check('g5 差异摘要（store）：previewWorldGalaxy 走 dryRun，只算不写；工坊有摘要区与缩放口', () => {
    const gd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    assert(/function previewWorldGalaxy\(opts = \{\}\)[\s\S]{0,160}generateWorldGalaxy\(\{ \.\.\.opts, dryRun: true \}\)/.test(gd),
      'previewWorldGalaxy 应复用 generateWorldGalaxy(dryRun)');
    assert(/const dryRun = opts\.dryRun === true;/.test(gd), 'generateWorldGalaxy 缺 dryRun 开关');
    const iDry = gd.indexOf('if (dryRun) {');
    const iExec = gd.indexOf('execute({', iDry);
    assert(iDry > 0 && iExec > iDry, 'dryRun 分支必须在 execute 之前 return');
    assert(/if \(!dryRun && !guardWrite\('生成星图'\)\.ok\)/.test(gd), 'dryRun 不应被写闸门拦（工坊只读也能看摘要）');
    assert(/previewWorldGalaxy,/.test(gd), 'store 没导出 previewWorldGalaxy');
    const w = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyWorkshop.vue'), 'utf8');
    for (const sel of ['gw-diff-summary', 'gw-zoom-in', 'gw-zoom-out', 'gw-zoom-reset', 'gw-zoom-pct']) {
      assert(w.includes(sel), '工坊缺 ' + sel);
    }
    for (const key of ['elliptical', 'barred', 'starburst', 'wheel', 'spokes', 'spiral2', 'spiral6']) {
      assert(w.includes(key) || w.includes('GEN_SHAPE_CHOICES'), '工坊形态下拉缺 ' + key);
    }
    assert(w.includes('GEN_SHAPE_CHOICES'), '工坊形态下拉应来自 GEN_SHAPE_CHOICES（G4 群星口径 10 种）');
    return 'ok';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.detail ? '  —— ' + r.detail : ''));
  console.log('\n=== G1 星图工坊 2.0 ' + (results.length - failed.length) + '/' + results.length + ' 通过 ===');
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err); process.exit(1); });
