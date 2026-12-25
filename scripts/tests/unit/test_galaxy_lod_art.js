#!/usr/bin/env node
/**
 * Node 单元测试：星域视图的 LOD 美术口径（2026-12-25 吸收群星参考图）
 *
 *   ① domainPaint.domainBorderWidths —— 远档厚软带 / **近档收细**到 ~1.5px 亮边
 *   ② domainPaint.FAR_DOMAIN_LOD —— 远景领土**压暗块**断点
 *   ③ starArt.STAR_HALO_MIN_LOD —— 远景**不画星点光晕**（只留星点）
 *   ④ labels —— **星名灰度分级**（已殖民白字 / 未殖民灰色小字）
 *   ⑤ 源码闸门：星区名斜体 + 字距排字 + 低饱和；画布与导出都传 developed
 *
 * 用法：node scripts/tests/unit/test_galaxy_lod_art.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 只够 paintStar 用的假 ctx：数 createRadialGradient 次数（= 画了几层光晕） */
function fakeCtx() {
  const stats = { gradients: 0, arcs: 0, fills: 0 };
  const grad = { addColorStop() {} };
  return {
    stats,
    save() {}, restore() {},
    createRadialGradient() { stats.gradients += 1; return grad; },
    beginPath() {}, arc() { stats.arcs += 1; },
    fill() { stats.fills += 1; }, stroke() {},
    fillStyle: '', strokeStyle: '', lineWidth: 0, globalAlpha: 1,
    shadowBlur: 0, shadowColor: '',
  };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-galaxy-lod-'));
  fs.mkdirSync(path.join(tmp, 'galaxy'), { recursive: true });
  // 2026-12-25：starArt 现在引 `../composables/systemOrbit`（恒星光谱型色表唯一来源）→ 一并拷进临时目录
  fs.mkdirSync(path.join(tmp, 'composables'), { recursive: true });
  fs.copyFileSync(path.join(SRC, 'composables', 'systemOrbit.js'), path.join(tmp, 'composables', 'systemOrbit.js'));
  for (const f of ['domainPaint.js', 'starArt.js', 'labels.js']) {
    fs.copyFileSync(path.join(SRC, 'galaxy', f), path.join(tmp, 'galaxy', f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const D = await import(pathToFileURL(path.join(tmp, 'galaxy', 'domainPaint.js')).href);
  const S = await import(pathToFileURL(path.join(tmp, 'galaxy', 'starArt.js')).href);
  const L = await import(pathToFileURL(path.join(tmp, 'galaxy', 'labels.js')).href);

  check('a1 边界线宽分档：远档厚软带（11/4.2/1.2）→ 近档收细（~1.5px 亮边）', () => {
    assert(typeof D.domainBorderWidths === 'function', '缺 domainBorderWidths');
    const far = D.domainBorderWidths(0);
    const mid = D.domainBorderWidths(0.45);
    const near = D.domainBorderWidths(1);
    assert(Math.abs(far.glow - 11) < 1e-9 && Math.abs(far.band - 4.2) < 1e-9 && Math.abs(far.line - 1.2) < 1e-9,
      `远档宽度变了：${JSON.stringify(far)}`);
    assert(near.glow < mid.glow && mid.glow < far.glow, '近档柔光必须比中/远档细（近档边界更细）');
    assert(near.band < far.band, '近档软带必须比远档细');
    assert(near.line >= 1.4 && near.line <= 1.6, `近档亮边应约 1.5px，实测 ${near.line}`);
    assert(typeof D.FAR_DOMAIN_LOD === 'number' && D.FAR_DOMAIN_LOD > 0, '缺 FAR_DOMAIN_LOD');
    return JSON.stringify({ far, near });
  });

  check('a2 domainPaint 源码闸门：线宽走分档、远景压暗块、星区名斜体+字距+低饱和', () => {
    const dp = fs.readFileSync(path.join(SRC, 'galaxy', 'domainPaint.js'), 'utf8');
    assert(/domainBorderWidths\(exportMode \? 0\.45 : lod\)/.test(dp), 'paintDomainBorders 没按 lod 取线宽档');
    assert(dp.includes('farBlock'), '缺远景领土压暗块分支');
    assert(dp.includes('italic 600'), '星域名不是斜体');
    assert(dp.includes('paintSpacedText('), '星域名没走字距排字');
    assert(/mixToward\(border\.color, \[150, 162, 178\], 0\.55\)/.test(dp), '星域名没有向灰蓝去饱和（低饱和）');
    return 'ok';
  });

  check('b1 星点光晕断点：远景（lod<0.28）一层光晕都不画；中近景照画', () => {
    assert(typeof S.STAR_HALO_MIN_LOD === 'number' && S.STAR_HALO_MIN_LOD > 0, '缺 STAR_HALO_MIN_LOD');
    const star = { id: 's1', x: 0, y: 0, factionColor: '#ff0000', degree: 1 };
    const farCtx = fakeCtx();
    S.paintStar(farCtx, star, { scale: 0.5, lod: 0.1, time: 0 });
    assert(farCtx.stats.gradients === 0, `远景不应画光晕，实测画了 ${farCtx.stats.gradients} 层`);
    assert(farCtx.stats.arcs >= 1, '远景仍应画主星体');
    const midCtx = fakeCtx();
    S.paintStar(midCtx, star, { scale: 1, lod: 0.6, time: 0 });
    assert(midCtx.stats.gradients >= 2, `中近景应画归属底衬 + 色温光晕，实测 ${midCtx.stats.gradients} 层`);
    const sa = fs.readFileSync(path.join(SRC, 'galaxy', 'starArt.js'), 'utf8');
    assert(sa.includes('const showHalo = exportMode || lod >= STAR_HALO_MIN_LOD'), 'paintStar 没接 showHalo 断点');
    assert(sa.includes('if (owner && showHalo)'), '归属光晕底衬没受断点控制');
    return 'ok';
  });

  check('c1 星名灰度分级：已殖民白字、未殖民灰色小一号（且排序优先级更高）', () => {
    const labels = L.collectStarLabels([
      { id: 'a', x: 0, y: 0, name: '已殖民星', degree: 1, developed: true },
      { id: 'b', x: 100, y: 0, name: '未殖民星', degree: 1, developed: false },
    ], { scale: 1.2 });
    const a = labels.find(l => l.id === 'a');
    const b = labels.find(l => l.id === 'b');
    assert(a && b, '两条标签都应出现');
    assert(a.developed === true && b.developed === false, 'developed 没传进标签');
    assert(a.priority > b.priority, '已殖民的标签应优先保留');

    const painted = [];
    const ctx = {
      save() {}, restore() {}, measureText(t) { return { width: t.length * 10 }; },
      strokeText() {},
      fillText(t) { painted.push({ t, fill: this.fillStyle, font: this.font }); },
      font: '', fillStyle: '', strokeStyle: '', lineWidth: 0, textAlign: '', textBaseline: '', lineJoin: '',
    };
    L.paintStarLabels(ctx, labels, { scale: 1, fontPx: 12, isDark: true });
    const white = painted.find(p => p.t === '已殖民星');
    const gray = painted.find(p => p.t === '未殖民星');
    assert(white && white.fill.includes('255,255,255'), `已殖民应是白字，实测 ${white && white.fill}`);
    assert(gray && gray.fill.includes('146,158,176'), `未殖民应是灰字，实测 ${gray && gray.fill}`);
    assert(/^11px/.test(gray.font) && /^12px/.test(white.font), `未殖民应小一号：${gray.font} / ${white.font}`);
    return 'ok';
  });

  check('d1 画布与导出都算“已殖民”（有行星 / capital·station 标签），不许一边白一边灰', () => {
    const gm = fs.readFileSync(path.join(SRC, 'components', 'GalaxyMap.vue'), 'utf8');
    const app = fs.readFileSync(path.join(SRC, 'App.vue'), 'utf8');
    assert(gm.includes('developed: isDeveloped(galaxy)'), 'GalaxyMap 没把 developed 交给 paintStar/labels');
    assert(gm.includes("includes('capital')") && gm.includes("includes('station')"), 'GalaxyMap 缺据点标签判据');
    assert(gm.includes('store.planets'), 'GalaxyMap 没按行星（子节点）判已殖民');
    assert(app.includes('developed: planetParents.has(g.id)'), 'App.vue 导出没传 developed（导出会一边白一边灰）');
    return 'ok';
  });

  check('e1 Starsector 吸收：星系颜色 ← 主恒星光谱型（显式 starType 走 STAR_COLORS，没设过保留 id 哈希）', () => {
    assert(typeof S.starTintForStar === 'function', '缺 starTintForStar');
    assert(typeof S.starTypeBySystemMap === 'function', '缺 starTypeBySystemMap');
    const m = S.starTypeBySystemMap([
      { id: 'star1', layer: 'star', parentId: 'g1', starType: 'M' },
      { id: 'star2', layer: 'star', parentId: 'g2' },
      { id: 'p1', layer: 'planet', parentId: 'g3', starType: 'K' },
    ]);
    assert(m.get('g1') === 'M', 'star 子节点的 starType 没映到星系');
    assert(!m.has('g2') && !m.has('g3'), '没设 starType 的 / 非 star 节点不该进表');
    assert(S.starTintForStar({ id: 'g1', starType: 'M' }) === '#ff6666', 'M 型星色不是 STAR_COLORS.M.center');
    assert(S.starTintForStar({ id: 'g1' }) === S.starTintOf('g1'), '没设 starType 应回落 id 哈希色温');
    const gm = fs.readFileSync(path.join(SRC, 'components', 'GalaxyMap.vue'), 'utf8');
    const app = fs.readFileSync(path.join(SRC, 'App.vue'), 'utf8');
    assert(gm.includes('starTypeBySystemMap(store.nodes)') && gm.includes("starType: starTypeBySystem.get(galaxy.id) || ''"),
      'GalaxyMap 没把星系的 starType 传给 paintStar');
    assert(app.includes('starTypeBySystemMap(store.nodes)') && app.includes("starType: starTypeBySystem.get(g.id) || ''"),
      'App.vue 导出没传 starType（画布/导出会不同色）');
    return 'ok';
  });

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 星域 LOD 美术 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
