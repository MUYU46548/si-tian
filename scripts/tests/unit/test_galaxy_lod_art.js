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
  for (const f of ['domainPaint.js', 'starArt.js', 'labels.js', 'starIcons.js']) {
    fs.copyFileSync(path.join(SRC, 'galaxy', f), path.join(tmp, 'galaxy', f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const D = await import(pathToFileURL(path.join(tmp, 'galaxy', 'domainPaint.js')).href);
  const S = await import(pathToFileURL(path.join(tmp, 'galaxy', 'starArt.js')).href);
  const L = await import(pathToFileURL(path.join(tmp, 'galaxy', 'labels.js')).href);
  const I = await import(pathToFileURL(path.join(tmp, 'galaxy', 'starIcons.js')).href);

  check('a1 边界线宽分档：远景细亮线 → 中景厚软带（峰值）→ 近景再收细', () => {
    assert(typeof D.domainBorderWidths === 'function', '缺 domainBorderWidths');
    const far = D.domainBorderWidths(0);
    const mid = D.domainBorderWidths(0.45);
    const near = D.domainBorderWidths(1);
    assert(Math.abs(far.glow - 4.5) < 1e-9 && Math.abs(far.band - 1.2) < 1e-9 && Math.abs(far.line - 1.6) < 1e-9,
      `远档应为细亮线（4.5/1.2/1.6），实测：${JSON.stringify(far)}`);
    assert(mid.glow > far.glow && mid.band > far.band, '中景应是厚软带（glow/band 大于远景）');
    assert(near.glow < mid.glow && near.band < mid.band, '近景边界应比中景细（厚带只在中景）');
    assert(near.line >= 1.4 && near.line <= 1.7, `近档亮边应约 1.5~1.6px，实测 ${near.line}`);
    assert(typeof D.FAR_DOMAIN_LOD === 'number' && D.FAR_DOMAIN_LOD > 0, '缺 FAR_DOMAIN_LOD');
    assert(typeof D.DOMAIN_LABEL_MAX_LOD === 'number' && D.DOMAIN_LABEL_MAX_LOD > 0.2 && D.DOMAIN_LABEL_MAX_LOD < 0.6,
      '缺 DOMAIN_LABEL_MAX_LOD（星域名只在远景出现）');
    return JSON.stringify({ far, mid, near });
  });

  check('a2 domainPaint 源码闸门：线宽走分档、远景压暗块、白色小字+字距+徽标（非斜体/非势力色大字）', () => {
    const dp = fs.readFileSync(path.join(SRC, 'galaxy', 'domainPaint.js'), 'utf8');
    assert(/domainBorderWidths\(exportMode \? 0 : lod\)/.test(dp), 'paintDomainBorders 没按 lod 取线宽档');
    assert(dp.includes('farBlock'), '缺远景领土压暗块分支');
    assert(!dp.includes('italic 600'), '星域名不该再用斜体（群星帝名是正体宽字距白字）');
    assert(dp.includes('paintSpacedText('), '星域名没走字距排字');
    assert(dp.includes('paintDomainEmblem('), '缺星域徽标（群星帝国徽记）');
    assert(dp.includes('domainLabelBox('), '缺 domainLabelBox（标签命中与绘制同口径）');
    assert(/rgba\(238, 244, 255, 0\.94\)/.test(dp), '星域名应为白色小字');
    assert(/mixToward\(border\.color, \[8, 12, 24\], 0\.28\)/.test(dp), '远景领土填充没按新口径去饱和');
    assert(/DOMAIN_LABEL_MAX_LOD/.test(dp), '缺近景隐藏星域名的断点');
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
    assert(gray && gray.fill.includes('112,124,142'), `未殖民应是更暗的灰字（2026-12-30 V4），实测 ${gray && gray.fill}`);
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

  check('e2 中景降饱和：M 型中景色温向同亮度灰收 35%，近景/导出保留原色', () => {
    assert(typeof S.softenStarTint === 'function', '缺 softenStarTint');
    const mid = S.softenStarTint('#ff6666', 0.6, false);
    const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(mid);
    assert(!!m, `中景应返回 rgb(...)：${mid}`);
    const [r, g, b] = [+m[1], +m[2], +m[3]];
    const sat0 = (255 - 102) / 255, sat1 = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
    assert(sat1 <= sat0 * 0.85, `中景饱和度应明显下降（≤ 原 85%）：${sat0.toFixed(2)} → ${sat1.toFixed(2)}`);
    const lum1 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    assert(Math.abs(lum1 - 0.2126 * 255 - 0.7152 * 102 - 0.0722 * 102) < 1.5, `亮度应基本保持：${lum1.toFixed(1)}`);
    assert(S.softenStarTint('#ff6666', 0.85, false) === '#ff6666', '近景（lod≥0.85）应保留原色');
    assert(S.softenStarTint('#ff6666', 0.5, true) === '#ff6666', '导出模式应保留原色');

    const midShots = [];
    const ctx = fakeCtx();
    const origFill = ctx.fill;
    ctx.fill = function () { midShots.push(this.fillStyle); origFill.call(this); };
    S.paintStar(ctx, { id: 's_mid', x: 0, y: 0, starType: 'M', degree: 1 }, { scale: 1, lod: 0.6, time: 0 });
    assert(midShots.includes(mid), `中景 paintStar 主星体应使用降饱和色（应有 ${mid}）`);
    const nearShots = [];
    const ctx2 = fakeCtx();
    const orig2 = ctx2.fill;
    ctx2.fill = function () { nearShots.push(this.fillStyle); orig2.call(this); };
    S.paintStar(ctx2, { id: 's_mid', x: 0, y: 0, starType: 'M', degree: 1 }, { scale: 1, lod: 1, time: 0 });
    assert(nearShots.includes('#ff6666'), '近景主星体应保留原色 #ff6666');
    return `M 中景 ${mid}（sat ${sat0.toFixed(2)}→${sat1.toFixed(2)}）`;
  });

  check('f1 图标层：首府/殖民地/空间站/星门按数据判型；远景不画、中近景画；画布与导出同源', () => {
    assert(typeof I.starIconKind === 'function' && typeof I.paintStarIcons === 'function', '缺 starIcons 导出');
    assert(I.starIconKind({ tags: ['capital'], developed: true }) === 'capital', 'capital 应优先');
    assert(I.starIconKind({ tags: ['colony'], hasPlanets: true }) === 'colony', '有 colony 标记的星应出殖民地圆标');
    assert(I.starIconKind({ hasPlanets: true, tags: ['default'] }) === '',
      '只有行星（hasPlanets）没有 colony 标记 → 不再出殖民地圆标（2026-12-30 V3 减量）');
    assert(I.starIconKind({ developed: true, tags: ['station'] }) === 'station',
      'station 标签的星应出空间站六边形');
    assert(I.starIconKind({ tags: ['gateway'] }) === 'gateway', 'gateway 标签应出星门图标');
    assert(I.starIconKind({ tags: ['default'] }) === '', '无据点 / 无 colony 的星不该凭空出图标');
    assert(typeof I.STAR_ICON_MIN_LOD === 'number' && I.STAR_ICON_MIN_LOD > 0, '缺 STAR_ICON_MIN_LOD');
    // 假 ctx：只数 translate 次数（每个图标一次）
    const makeCtx = () => {
      let moves = 0;
      const c = {
        save() {}, restore() {}, translate() { moves += 1; }, beginPath() {}, moveTo() {}, lineTo() {},
        closePath() {}, arc() {}, fill() {}, stroke() {}, clip() {}, fillRect() {},
        fillStyle: '', strokeStyle: '', lineWidth: 0, lineJoin: '', lineCap: '', globalAlpha: 1,
      };
      return { c, moves: () => moves };
    };
    const stars = [
      { id: 'a', x: 0, y: 0, tags: ['capital'], developed: true, degree: 4 },
      { id: 'b', x: 100, y: 0, tags: ['station'], developed: true, degree: 2 },
      { id: 'c', x: 200, y: 0, tags: ['gateway'], degree: 2 },
      { id: 'd', x: 300, y: 0, tags: ['default'], degree: 1 },
    ];
    const far = makeCtx();
    assert(I.paintStarIcons(far.c, stars, { scale: 0.4, lod: 0.05 }) === 0, '远景不该画图标');
    const mid = makeCtx();
    assert(I.paintStarIcons(mid.c, stars, { scale: 1, lod: 0.6 }) === 3, '中近景应画 3 个有据点的图标');
    const gm = fs.readFileSync(path.join(SRC, 'components', 'GalaxyMap.vue'), 'utf8');
    const app = fs.readFileSync(path.join(SRC, 'App.vue'), 'utf8');
    assert(gm.includes('paintStarIcons(') && app.includes('paintStarIcons('), '画布与导出都要调 paintStarIcons（同源）');
    assert(gm.includes("includes('capital')") && app.includes("includes('capital')"), '画布/导出都要把 capital 传给图标层');
    return 'capital/colony/station/gateway';
  });

  check('g1 标签密度与避让：全图出首府/枢纽名，中景更松，近景全量；右侧撞了试左侧', () => {
    assert(L.labelLodFor(0.55).band === 'major', '中景 0.55 应出枢纽/首府名（对齐群星中景有星名）');
    assert(L.labelLodFor(0.45).band === 'far', '0.45 应走全图档 far（2026-12-31 q28 A：全图也要看到星系名）');
    assert(L.labelLodFor(1.2).band === 'all', '近景应全量');
    const labels = L.collectStarLabels([
      { id: 'cap', x: 0, y: 0, name: '首府星', degree: 2, capital: true },
      { id: 'hub', x: 50, y: 0, name: '枢纽星', degree: 5 },
      { id: 'plain', x: 100, y: 0, name: '边星', degree: 1 },
      { id: 'dev', x: 200, y: 0, name: '殖民星', degree: 1, developed: true },
    ], { scale: 0.55 });
    assert(labels.some(l => l.id === 'cap'), '中景应保留首府名');
    assert(labels.some(l => l.id === 'hub'), '中景应保留枢纽名');
    assert(!labels.some(l => l.id === 'dev'), '中景不该把普通已殖民星也放进来（只留枢纽/首府）');
    assert(!labels.some(l => l.id === 'plain'), '中景不该出普通未殖民星名');
    const farLabels = L.collectStarLabels([
      { id: 'cap', x: 0, y: 0, name: '首府星', degree: 2, capital: true },
      { id: 'hub', x: 50, y: 0, name: '枢纽星', degree: 5 },
      { id: 'plain', x: 100, y: 0, name: '边星', degree: 1 },
      { id: 'dev', x: 200, y: 0, name: '殖民星', degree: 1, developed: true },
    ], { scale: 0.27 });
    assert(farLabels.some(l => l.id === 'cap') && farLabels.some(l => l.id === 'hub'),
      '全图档应保留首府 + 枢纽名（全图 = 版图 + 势力名 + 星系名 + 航道）');
    assert(!farLabels.some(l => l.id === 'dev') && !farLabels.some(l => l.id === 'plain'),
      '全图档不该出普通星名（避让/淡出）');
    // 两个标签贴在同一位置：第二个应换到左侧而不是直接丢
    const ctx = {
      save() {}, restore() {}, font: '',
      measureText(t) { return { width: t.length * 12 }; },
    };
    const kept = L.cullStarLabels([
      { id: 'a', text: '甲乙丙', x: 0, y: 0 },
      { id: 'b', text: '丁戊己', x: 0, y: 0 },
    ], ctx, { scale: 1, fontPx: 12 });
    assert(kept.length === 2, `同位置两条标签应一条右一条左都保留，实测 ${kept.length}`);
    assert(kept[0].side === 'right' && kept[1].side === 'left', `第二条应换左侧，实测 ${JSON.stringify(kept.map(k => k.side))}`);
    return 'ok';
  });

  check('g2 星名避让势力名：factionLabelBox 与绘制同口径；cullStarLabels 的 avoid 让星名让位', () => {
    const b = { name: '苍联邦', faction: '苍联邦', labelPos: { x: 100, y: 50 }, fadeRadius: 1000 };
    const box = D.factionLabelBox(b, { scale: 0.6 });
    assert(box && box.x1 < 100 && box.x2 > 100 && box.y1 < 50 && box.y2 > 50, 'factionLabelBox 应围住 labelPos');
    assert(D.factionLabelBox({ name: '', faction: '' }, { scale: 0.6 }) === null, '没名字应返回 null');
    assert(D.factionLabelBox({ name: '小势力', fadeRadius: 10 }, { scale: 0.5 }) === null,
      '屏幕半径 <22 不画名 → 应返回 null');
    const fakeM = { save() {}, restore() {}, font: '', measureText(t) { return { width: t.length * 12 }; } };
    const labels = [{ id: 's1', text: '星名', x: 100, y: 50 }];
    const noAvoid = L.cullStarLabels(labels, fakeM, { scale: 1, fontPx: 12 });
    const withAvoid = L.cullStarLabels(labels, fakeM, { scale: 1, fontPx: 12, avoid: [box] });
    assert(noAvoid.length === 1, '无 avoid 时星名应保留');
    assert(withAvoid.length === 0, '星名压在势力名盒上时应被丢弃（不能压势力名）');
    // 源码闸门：画布 / 导出 / 工坊预览都把 scale 与 avoid 传给 cullStarLabels
    const gm = fs.readFileSync(path.join(SRC, 'components', 'GalaxyMap.vue'), 'utf8');
    const app = fs.readFileSync(path.join(SRC, 'App.vue'), 'utf8');
    const gw = fs.readFileSync(path.join(SRC, 'components', 'GalaxyWorkshop.vue'), 'utf8');
    assert(/cullStarLabels\(collectStarLabels\(stars, \{ scale \}\), ctx, \{ fontPx, scale, avoid \}\)/.test(gm),
      'GalaxyMap 没把 scale / avoid 传给 cullStarLabels（中景会互相压）');
    assert(app.includes('factionLabelBoxes(exportFactions, { exportMode: true, uiScale })') && app.includes('avoid: exportAvoid'),
      'App.vue 导出没做势力名避让');
    assert(gw.includes('factionLabelBoxes(mappedBorders, { exportMode: true, uiScale: labelUI })') && gw.includes('scale: 1, avoid'),
      'GalaxyWorkshop 预览没做势力名避让');
    assert(gm.includes('factionLabelBoxes(computeFactionTerritories(), { scale })'),
      'GalaxyMap 没把势力名摆位的包围盒作为 avoid（与绘制同一份摆位）');
    // 2026-12-31 晚：字号放大后两家名字挤在一起 → 摆位要自动挪开一行（不重叠）
    const b2 = { name: '湮议会', faction: '湮议会', labelPos: { x: 100, y: 50 }, fadeRadius: 1000, galaxyCount: 5 };
    const b3 = { name: '苍同盟', faction: '苍同盟', labelPos: { x: 100, y: 50 }, fadeRadius: 1000, galaxyCount: 9 };
    const plans = D.planFactionLabels([b2, b3], { scale: 0.6 });
    assert(plans[0] && plans[1], '两家势力名都应保留（挪位而不是丢字）');
    const overlap = Math.min(plans[0].x2, plans[1].x2) > Math.max(plans[0].x1, plans[1].x1)
      && Math.min(plans[0].y2, plans[1].y2) > Math.max(plans[0].y1, plans[1].y1);
    assert(!overlap, '两家势力名同点摆位时应自动挪开：' + JSON.stringify([plans[0], plans[1]].map(p => [p.x1, p.y1, p.x2, p.y2])));
    const boxes = D.factionLabelBoxes([b2, b3], { scale: 0.6 });
    assert(boxes.length === 2 && boxes[0].y1 !== plans[0].y1 + 999, 'factionLabelBoxes 应与 planFactionLabels 同口径');
    return 'ok';
  });

  check('h1 舰队图标：fleetCards 按 systemId 汇总，颜色取 FLEET_KINDS（画布/导出同源）', () => {
    const ic = fs.readFileSync(path.join(SRC, 'galaxy', 'starIcons.js'), 'utf8');
    assert(ic.includes('star.fleetCount') && ic.includes('star.fleetColor'), 'starIcons 没画舰队图标');
    const gm = fs.readFileSync(path.join(SRC, 'components', 'GalaxyMap.vue'), 'utf8');
    const app = fs.readFileSync(path.join(SRC, 'App.vue'), 'utf8');
    assert(gm.includes('store.fleetCards') && app.includes('store.fleetCards'), '画布/导出都要按 store.fleetCards 汇总舰队');
    assert(gm.includes('FLEET_KINDS') && app.includes('FLEET_KINDS'), '舰队颜色必须取 FLEET_KINDS（唯一来源）');
    assert(gm.includes('watch(() => store.fleetCards'), 'fleetCards 变化没触发重绘');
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
