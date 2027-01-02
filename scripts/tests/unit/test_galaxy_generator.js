#!/usr/bin/env node
/**
 * Node 单元测试：示例星系生成器（src/renderer/src/galaxy/generator.js）
 *
 * 这份模块是**原型 SP-1025 的 generator/topology/metrics 整包移植**（2026-11-02）。
 * 判据照原型的三条硬指标写死：① 同 seed 同参数逐项一致；② overlapPairs=0 / maxDegree≤cap / components=1；
 * ③ 形态真的换（spiral/ring/disc 分布不同）。
 * 另外守两条司天自己的红线：④ 实体形状合法；⑤ store 写口唯一且过闸门。
 *
 * 用法：node scripts/tests/unit/test_galaxy_generator.js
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
  const GL = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'galaxyLayout.js')).href);
  const { generateGalaxy, presetParams, toSiTianEntities, computeMetrics, buildLanes, Rng, generatedSlotOfId,
    GENERATED_TAG, GENERATED_BY, resolveNaming } = mod;
  const genA = generateGalaxy(presetParams('A'));

  check('a1 默认档：4 星域 / 120 恒星 / 有航道 / 名字不重', () => {
    assert(genA.nodes.length === 120, '节点数应为 120，实测 ' + genA.nodes.length);
    assert(genA.regions.length === 4, '星域数应为 4，实测 ' + genA.regions.length);
    assert(genA.edges.length > 100, '航道太少（' + genA.edges.length + '），kNN 没生效');
    const names = new Set(genA.nodes.map((n) => n.name));
    assert(names.size === 120, '名字必须唯一（防重），实测 ' + names.size + '/120');
    return genA.nodes.length + ' 恒星 / ' + genA.edges.length + ' 航道 / ' + genA.regions.length + ' 星域';
  });

  check('a2 同 seed 同参数 → 逐项一致（可复现）', () => {
    const again = generateGalaxy(presetParams('A'));
    const sig = (g) => JSON.stringify({ n: g.nodes.map((n) => [n.id, n.x, n.y, n.name, n.cluster]), e: g.edges });
    assert(sig(again) === sig(genA), '两次生成不一致 —— 种子里混进了 Math.random / Date');
    return '逐项一致';
  });

  check('a3 硬指标：重叠对 0 / 最大度 ≤ cap / 连通分量 1', () => {
    const m = genA.metrics;
    assert(m.overlapPairs === 0, '重叠对应为 0，实测 ' + m.overlapPairs);
    assert(m.maxDegree <= genA.params.edgeDegreeCap, '最大度 ' + m.maxDegree + ' 超过 cap ' + genA.params.edgeDegreeCap);
    assert(m.components === 1, '连通分量应为 1，实测 ' + m.components);
    assert(m.avgDegree >= 1 && m.avgDegree <= genA.params.edgeDegreeCap, '平均度 ' + m.avgDegree + ' 越界');
    return 'overlap=' + m.overlapPairs + ' maxDeg=' + m.maxDegree + ' avgDeg=' + m.avgDegree.toFixed(2) + ' comp=' + m.components;
  });

  check('a4 星域都有成员；簇占比表长度 = 势力数', () => {
    const empty = genA.regions.filter((r) => r.nodeIds.length === 0);
    assert(empty.length === 0, '有 ' + empty.length + ' 个空星域');
    assert(genA.metrics.clusterShare.length === 4, '簇占比表应有 4 份，实测 ' + genA.metrics.clusterShare.length);
    assert(genA.metrics.clusterShare.every((s) => s > 0), '每个势力都该有成员');
    return genA.regions.map((r) => r.nodeIds.length).join(' / ');
  });

  check('b1 形态真的不同：spiral / ring / disc 的坐标分布不一样', () => {
    const spreadOf = (g) => {
      const xs = g.nodes.map((n) => n.x), ys = g.nodes.map((n) => n.y);
      const sd = (arr) => { const m = arr.reduce((a, b) => a + b, 0) / arr.length;
        return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length); };
      return sd(xs).toFixed(1) + ':' + sd(ys).toFixed(1);
    };
    const s = spreadOf(generateGalaxy({ ...presetParams('A'), shape: 'spiral' }));
    const r = spreadOf(generateGalaxy({ ...presetParams('A'), shape: 'ring' }));
    const d = spreadOf(generateGalaxy({ ...presetParams('A'), shape: 'disc' }));
    assert(s !== r || s !== d, '三种形态的分布居然一样（' + s + '）');
    return 'spiral ' + s + ' / ring ' + r + ' / disc ' + d;
  });

  check('b2 Rng 确定性；生成器不碰 Math.random；采样点有限', () => {
    const a = new Rng(42), b = new Rng(42);
    for (let i = 0; i < 20; i++) assert(a.next() === b.next(), '第 ' + i + ' 个随机数不一致');
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'galaxy', 'generator.js'), 'utf8');
    assert(!/Math\.random/.test(src), '生成器源码里出现了 Math.random（可复现性硬指标）');
    const rng = new Rng(7);
    const p = GL.sampleDomainShape('disc', 100, 80, () => rng.next(), 3);
    assert(Number.isFinite(p.x) && Number.isFinite(p.y), '采样点必须是有限数');
    return 'ok';
  });

  check('c1 航道：无自环、无重复对、度不超上限', () => {
    const nodes = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 60, y: 0 }, { id: 'c', x: 120, y: 0 },
      { id: 'd', x: 0, y: 60 }, { id: 'e', x: 60, y: 60 }, { id: 'f', x: 120, y: 60 }];
    const r = buildLanes(nodes, { edgeRule: 'knn', edgeDegreeCap: 3 }, new Rng(1));
    const seen = new Set();
    for (const [x, y] of r.pairs) {
      assert(x !== y, '出现自环');
      const k = x < y ? x + '|' + y : y + '|' + x;
      assert(!seen.has(k), '重复航道 ' + k);
      seen.add(k);
    }
    const deg = new Map(nodes.map((n) => [n.id, 0]));
    for (const [x, y] of r.pairs) { deg.set(x, deg.get(x) + 1); deg.set(y, deg.get(y) + 1); }
    for (const [id, d] of deg) assert(d <= 3, '节点 ' + id + ' 的度 ' + d + ' 超过上限 3');
    return r.pairs.length + ' 条 / 成分 ' + r.report.components;
  });

  check('d1 转司天实体：父子关系、坐标、航道两端、id 唯一', () => {
    const ent = toSiTianEntities(genA, { worldId: 'w1', idPrefix: 'demo' });
    assert(ent.domains.length === 4, '星域应为 4，实测 ' + ent.domains.length);
    assert(ent.galaxies.length === 120, '恒星应为 120，实测 ' + ent.galaxies.length);
    assert(ent.lanes.length === genA.edges.length, '航道数应与边数一致');
    const entDefault = toSiTianEntities(genA, { worldId: 'w1' });
    assert(entDefault.domains[0].id.startsWith('gen_'), '默认 id 前缀应是 gen_（旧的 sample_ 已退役）');
    const domIds = new Set(ent.domains.map((d) => d.id));
    for (const d of ent.domains) {
      assert(d.layer === 'star_domain', '星域 layer 不对');
      assert(d.parentId === 'w1', '星域的父级必须是世界');
      assert(Number.isFinite(d.coordinate.x) && Number.isFinite(d.coordinate.y), '星域坐标必须是有限数');
      assert(d.tags.includes(GENERATED_TAG), '生成物必须带正式来源标签 generated');
      assert(d.generatedBy === GENERATED_BY, '星域缺 generatedBy 来源标记');
    }
    const ids = new Set();
    for (const g of ent.galaxies) {
      assert(!ids.has(g.id), '恒星 id 重复：' + g.id);
      ids.add(g.id);
      assert(g.layer === 'galaxy', '恒星 layer 不对');
      assert(g.tags.includes(GENERATED_TAG) && g.generatedBy === GENERATED_BY, '恒星系缺 generated 来源标记');
      assert(domIds.has(g.parentId), '恒星的父级 ' + g.parentId + ' 不是星域（边域的星也应落到最近星域）');
      assert(Number.isFinite(g.coordinate.x) && Number.isFinite(g.coordinate.y), '恒星坐标必须是有限数');
    }
    const gIds = new Set(ent.galaxies.map((g) => g.id));
    for (const l of ent.lanes) {
      assert(gIds.has(l.fromId) && gIds.has(l.toId), '航道端点必须是本次生成的恒星');
      assert(l.type === 'local' || l.type === 'cross_domain', '航道类型非法：' + l.type);
      assert(l.id.startsWith('auto_'), '自动航道 id 必须以 auto_ 开头');
    }
    // 2026-12-26 改口径：示例星系改成**归一化到银河盘内**（半径 ~880），星域中心取各自成员形心；
    // 防叠不再靠“把中心拉开到 700”（那会把星撒到 ±3300、远超背景盘），而靠所有权场铺满盘面。
    // 判据：① 全部恒星落在归一化盘内；② 4 个星域都存在且有成员；③ 势力份额均衡（不滚雪球）；④ 边界 4 条都在。
    const cs = ent.domains.map((d) => d.coordinate);
    const cx = ent.galaxies.reduce((a, g) => a + g.coordinate.x, 0) / ent.galaxies.length;
    const cy = ent.galaxies.reduce((a, g) => a + g.coordinate.y, 0) / ent.galaxies.length;
    const maxR = Math.max(...ent.galaxies.map((g) => Math.hypot(g.coordinate.x - cx, g.coordinate.y - cy)));
    assert(maxR <= 920, `恒星应归一化在银河盘内（半径 ≤ 900），实测 ${Math.round(maxR)}`);
    let minPair = Infinity;
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) {
        minPair = Math.min(minPair, Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y));
      }
    }
    assert(minPair >= 300, '星域中心应彼此分开（实测 ' + Math.round(minPair) + '）');
    const share = genA.regions.map((r) => r.nodeIds.length);
    assert(Math.max(...share) / Math.min(...share) <= 2.0,
      '四家份额应均衡（旧 Prim 会滚雪球成 49/19/5/3），实测 ' + share.join('/'));
    const dn = GL.layoutDomains(ent.domains, {});
    const gn = GL.layoutGalaxies(ent.galaxies, dn, {});
    const borders = GL.domainBorders({ domainNodes: dn, galaxyNodes: gn, overrides: {} });
    assert(borders.length === 4, '示例星系 4 个星域都应有连续边界，实测 ' + borders.length);
    return ent.domains.length + '/' + ent.galaxies.length + '/' + ent.lanes.length + ' · 份额 ' + share.join('/')
      + ' · 盘半径 ' + Math.round(maxR) + ' · 星域最小间距 ' + Math.round(minPair);
  });

  check('d2 星系内部：每颗恒星有主恒星（光谱型合法）+ 行星（类别合法、首府至少一颗宜居行星）', () => {
    const ent = toSiTianEntities(genA, { worldId: 'w1', idPrefix: 'demo' });
    const gIds = new Set(ent.galaxies.map((g) => g.id));
    // G4：特殊天体 BH（黑洞）/ NS（中子星）也写进主恒星的 starType（~2.4%）
    const SPECTRAL = new Set(['O', 'B', 'A', 'F', 'G', 'K', 'M', 'BH', 'NS']);
    const CLASSES = new Set(['continental', 'ocean', 'tropical', 'savanna', 'arid', 'desert', 'tundra', 'arctic',
      'alpine', 'gaia', 'city', 'machine', 'molten', 'barren', 'frozen', 'toxic', 'gasGiant', 'iceGiant']);
    const TERRA = new Set(['continental', 'ocean', 'tropical', 'savanna', 'arid', 'desert', 'tundra', 'arctic', 'alpine', 'gaia']);
    assert(ent.stars.length === ent.galaxies.length, '每颗恒星应有一颗主恒星节点，实测 ' + ent.stars.length);
    assert(ent.planets.length >= ent.galaxies.length, '行星总数应 ≥ 恒星数，实测 ' + ent.planets.length);
    const starBySystem = new Map();
    for (const s of ent.stars) {
      assert(s.layer === 'star', '主恒星 layer 不对：' + s.layer);
      assert(gIds.has(s.parentId), '主恒星的父级必须是本次生成的恒星');
      assert(SPECTRAL.has(s.starType), '恒星类型非法（光谱型 / 特殊天体）：' + s.starType);
      assert(s.tags.includes(GENERATED_TAG) && s.generatedBy === GENERATED_BY, '主恒星要带 generated 来源标记（一次 undo 才收得掉）');
      starBySystem.set(s.parentId, s.starType);
    }
    const ids = new Set();
    const bySystem = new Map();
    for (const p of ent.planets) {
      assert(!ids.has(p.id), '行星 id 重复：' + p.id);
      ids.add(p.id);
      assert(p.layer === 'planet' && gIds.has(p.parentId), '行星的父级必须是本次生成的恒星');
      assert(CLASSES.has(p.planetClass), '行星类别非法：' + p.planetClass);
      assert(p.tags.includes(GENERATED_TAG) && p.tags.includes('planet') && p.generatedBy === GENERATED_BY, '行星要带 generated 来源标记');
      if (!bySystem.has(p.parentId)) bySystem.set(p.parentId, []);
      bySystem.get(p.parentId).push(p);
    }
    // 首府星系：至少 2 颗行星，且至少一颗宜居行星（对齐远行星号“宜居行星只在宜居带生成”）
    const capitals = ent.galaxies.filter((g) => g.tags.includes('capital'));
    assert(capitals.length === 4, '首府应为 4，实测 ' + capitals.length);
    for (const c of capitals) {
      const list = bySystem.get(c.id) || [];
      assert(list.length >= 2, c.name + ' 应至少 2 颗行星，实测 ' + list.length);
      assert(list.some((p) => TERRA.has(p.planetClass)), c.name + ' 没有宜居行星');
    }
    // 可复现：再算一次天体层逐项一致
    const again = toSiTianEntities(genA, { worldId: 'w1', idPrefix: 'demo' });
    assert(JSON.stringify(again.stars) === JSON.stringify(ent.stars), '主恒星层两次不一致');
    assert(JSON.stringify(again.planets) === JSON.stringify(ent.planets), '行星层两次不一致');
    // 星色来源：至少用到了 3 种光谱型（不是全 G）
    assert(new Set(starBySystem.values()).size >= 3, '光谱型没有分化');
    return ent.stars.length + ' 主恒星 / ' + ent.planets.length + ' 行星 / 光谱型 '
      + [...new Set(starBySystem.values())].sort().join('');
  });

  check('e1 指标函数口径：空输入不炸、重叠对能数出来', () => {
    const empty = computeMetrics({ nodes: [], edges: [], minDistance: 30 });
    assert(empty.nodeCount === 0 && empty.components === 0 && empty.overlapPairs === 0, '空输入应返回全 0');
    const two = computeMetrics({ nodes: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 5, y: 0 }], edges: [], minDistance: 30 });
    assert(two.overlapPairs === 1, '两个相距 5、minDistance 30 的节点应记 1 对重叠，实测 ' + two.overlapPairs);
    return 'ok';
  });

  check('f1 store 写口：过闸门 + 登记 writeGate + 一条 execute + genParams 落世界节点', () => {
    const gd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    const i = gd.indexOf('function generateWorldGalaxy(');
    assert(i > 0, 'geodata.js 里没有 generateWorldGalaxy');
    // 2026-12-26：函数体加了重生成属性级合并变长 → 按函数边界取整段（不再用固定字符窗）
    const iEnd = gd.indexOf('\n  function ', i + 10);
    const body = gd.slice(i, iEnd > i ? iEnd : i + 12000);
    const firstGuard = body.indexOf('guardWrite(');
    const firstExec = body.indexOf('execute({');
    assert(firstGuard > 0, '函数体里没有 guardWrite');
    assert(firstExec > 0, '函数体里没有 execute');
    assert(firstGuard < firstExec, 'guardWrite 必须在 execute 之前');
    assert(/type: 'generate-world-galaxy'/.test(body), 'execute 的 type 不是 generate-world-galaxy');
    assert(/w\.genParams = JSON\.parse\(JSON\.stringify\(genParams\)\)/.test(body), 'redo 里没把 genParams 写在世界节点上');
    assert(/mode === 'append'/.test(body), '缺显式追加（mode=append）分支');
    assert(!/generateSampleGalaxy/.test(gd), '旧的 generateSampleGalaxy 应已改名，不保留第二份实现');
    const wg = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'writeGate.js'), 'utf8');
    assert(/fns:\s*\['generateWorldGalaxy'\]/.test(wg), 'writeGate 没登记 generateWorldGalaxy');
    return 'ok';
  });

  check('g1 generatedSlotOfId：槽位键（d/g/st/p 四类；非生成物形状 → null）', () => {
    assert(generatedSlotOfId('gen_123_ab_d3') === 'd3', 'd 槽位');
    assert(generatedSlotOfId('gen_123_ab_g12') === 'g12', 'g 槽位');
    assert(generatedSlotOfId('gen_123_ab_st12') === 'st12', 'st 槽位');
    assert(generatedSlotOfId('gen_123_ab_p12_1') === 'p12_1', 'p 槽位');
    assert(generatedSlotOfId('planet_1735_abc') === null, '普通节点不该有槽位');
    assert(generatedSlotOfId('') === null, '空串 → null');
    return 'ok';
  });

  check('g2 重生成属性级合并接线：手改账本 + 写口打标 + replace 按槽位搬字段', () => {
    const gd = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js'), 'utf8');
    assert(/const GENERATED_EDIT_FIELDS = \['name', 'coordinate', 'parentId', 'starType', 'planetClass', 'planetColors', 'bodyForm', 'faction', 'domainColor'\]/.test(gd),
      'geodata.js 缺 GENERATED_EDIT_FIELDS 手改字段表（含 faction / domainColor；2027-01-02 起含 bodyForm）');
    assert(/function isGeneratedNode\(/.test(gd), '缺 isGeneratedNode');
    assert(/n\.tags\.includes\('generated'\) \|\| n\.tags\.includes\('sample'\)/.test(gd), 'isGeneratedNode 应同时认正式标签与旧 sample 标签');
    // 四个写口都要打标（updateNode / updateNodePosition / applyNodePositionsBatch / reparentNodesBatch）
    assert(/if \(isGeneratedNode\(node\)\) \{[\s\S]{0,160}generatedEditMarks\(Object\.keys\(updates\)\)/.test(gd), 'updateNode 没打手改标记');
    assert(/if \(isGeneratedNode\(node\)\) node\.userEdited = \{ \.\.\.\(node\.userEdited \|\| \{\}\), coordinate: true \}/.test(gd),
      'updateNodePosition 没打 coordinate 标记');
    assert(/if \(isGeneratedNode\(n\)\) n\.userEdited = \{ \.\.\.\(n\.userEdited \|\| \{\}\), coordinate: true \}/.test(gd),
      'applyNodePositionsBatch 没打 coordinate 标记');
    assert(/if \(isGeneratedNode\(n\)\) n\.userEdited = \{ \.\.\.\(n\.userEdited \|\| \{\}\), parentId: true \}/.test(gd),
      'reparentNodesBatch 没打 parentId 标记');
    const i = gd.indexOf('function generateWorldGalaxy(');
    const iEnd = gd.indexOf('\n  function ', i + 10);
    const body = gd.slice(i, iEnd > i ? iEnd : i + 12000);
    assert(/generatedSlotOfId\(n\.id\)/.test(body), 'replace 没用 generatedSlotOfId 配对');
    assert(/oldToNewId\.get\(old\.parentId\)/.test(body), 'parentId 手改没按槽位换成新父节点');
    assert(/nn\.userEdited = \{ \.\.\.marks \}/.test(body), '合并后没把账本搬到新节点');
    assert(/\{\s*\.\.\.n,\s*parentId: np\s*\}/.test(body), '用户＋天体（非生成物子节点）没改挂到新恒星系');
    return 'ok';
  });

  check('h1 命名风格：只换风格/前缀 → 名字变，几何、航道、光谱型、行星类别不变', () => {
    const base = presetParams('A');
    const gCn = generateGalaxy({ ...base, namingStyle: 'cn' });
    const gTr = generateGalaxy({ ...base, namingStyle: 'translit' });
    const gPr = generateGalaxy({ ...base, namingStyle: 'prefix', namePrefix: '星海' });
    const geo = (g) => JSON.stringify({
      n: g.nodes.map((x) => [x.x, x.y, x.type, x.cluster, x.rho]),
      e: g.edges,
      sb: g.starBodies.map((s) => [s.starType, s.systemId]),
      pb: g.planetBodies.map((p) => [p.planetClass, p.systemId]),
    });
    assert(geo(gCn) === geo(gTr) && geo(gCn) === geo(gPr), '只改命名风格却改了几何/航道/天体');
    assert(gCn.nodes[0].name !== gTr.nodes[0].name && gCn.nodes[0].name !== gPr.nodes[0].name, '换风格后恒星名没变');
    assert(gCn.regions[0].name !== gTr.regions[0].name && gCn.regions[0].name !== gPr.regions[0].name, '换风格后星域名没变');
    return gCn.nodes[0].name + ' / ' + gTr.nodes[0].name + ' / ' + gPr.nodes[0].name;
  });

  check('h2 命名风格：默认中文古风、西式音译是中文音译串、自填前缀加在名前、行星名保持“主星 / 罗马数字”', () => {
    const base = presetParams('A');
    const gDef = generateGalaxy(base);
    assert(gDef.params.namingStyle === 'cn' && gDef.params.namePrefix === '', '默认命名风格应为 cn 且无前缀');
    assert(gDef.nodes.every((n) => /^[\u4e00-\u9fa5]+$/.test(n.name)), '中文古风恒星名应为纯中文');
    assert(gDef.regions.every((r) => /^[\u4e00-\u9fa5]+星域$/.test(r.name)), '中文古风星域名应以“星域”结尾');
    const gTr = generateGalaxy({ ...base, namingStyle: 'translit' });
    assert(gTr.params.namingStyle === 'translit', 'translit 没回显到 params');
    assert(gTr.regions.every((r) => /^[\u4e00-\u9fa5]+星域$/.test(r.name)), '西式音译星域名应为中文音译串 + 星域');
    const gPr = generateGalaxy({ ...base, namingStyle: 'prefix', namePrefix: '星海' });
    assert(gPr.nodes.every((n) => n.name.startsWith('星海')), '自填前缀没加到恒星名上');
    assert(gPr.regions.every((r) => r.name.startsWith('星海') && r.name.endsWith('星域')), '自填前缀没加到星域名的星域后缀前');
    for (const g of [gDef, gTr, gPr]) {
      assert(g.starBodies.every((s) => s.name.endsWith('主星')), '主星名应以“主星”结尾');
      assert(g.planetBodies.every((p) => /[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]$/.test(p.name)), '行星名应以罗马数字结尾');
      assert(new Set(g.nodes.map((n) => n.name)).size === g.nodes.length, '恒星名重名');
      assert(new Set(g.regions.map((r) => r.name)).size === g.regions.length, '星域名重名');
    }
    return 'ok';
  });

  check('h3 命名边界：未知风格回落 cn；prefix 风格前缀为空 → 回落 cn；同 seed 同参数逐字节同图', () => {
    const r0 = resolveNaming({ namingStyle: 'nope', namePrefix: 'x' });
    assert(r0.style === 'cn' && r0.prefix === '', '未知风格应回落 cn 且不带前缀');
    const r1 = resolveNaming({ namingStyle: 'prefix', namePrefix: '   ' });
    assert(r1.style === 'cn', 'prefix 风格但前缀为空应回落 cn');
    const base = presetParams('A');
    const a = generateGalaxy({ ...base, namingStyle: 'translit' });
    const b = generateGalaxy({ ...base, namingStyle: 'translit' });
    assert(JSON.stringify(a) === JSON.stringify(b), '同 seed 同参数不一致');
    return 'ok';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.detail ? '  —— ' + r.detail : ''));
  console.log('\n=== 示例星系生成器 ' + (results.length - failed.length) + '/' + results.length + ' 通过 ===');
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err); process.exit(1); });