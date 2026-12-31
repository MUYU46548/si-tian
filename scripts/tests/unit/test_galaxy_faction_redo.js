#!/usr/bin/env node
/**
 * Node 单元测试：2026-12-31 星系地图整段重做 —— 势力归属数据模型 / 生成分势力 / 势力版图 / 旧项目迁移
 *
 * 口径（立项契约）：
 *   · 星域是行政级别，与势力不绑定；势力归属只记在星系上、可空；无主星系不染色、不产生势力色块；
 *   · 势力颜色一处定义（世界节点 factionPalette），空势力不回落默认色；
 *   · 生成器默认 factionCount = 8 且可调；
 *   · 旧项目迁移只迁「填过势力名」的星域（下沉到其下星系，同名合并），没填的保持无主，原对象不被改动。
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
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-galaxy-faction-'));
  fs.mkdirSync(path.join(tmp, 'utils'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'galaxy'), { recursive: true });
  const put = (rel, name) => fs.copyFileSync(path.join(SRC, rel), path.join(tmp, name || rel));
  // projectSchema / galaxyLayout 的相对依赖较多：utils 整目录拷过去（纯函数模块，无 DOM 依赖）
  for (const f of fs.readdirSync(path.join(SRC, 'utils'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'utils', f), path.join(tmp, 'utils', f));
  }
  put('utils/normalizeId.js', 'utils/normalizeId');   // projectSchema 内是无扩展名 import
  put('galaxy/territory.js');
  put('galaxy/generator.js');
  put('galaxy/translitLexicon.js');
  put('galaxy/domainPaint.js');
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const imp = (rel) => import(pathToFileURL(path.join(tmp, rel)).href);
  const G = await imp('utils/galaxyLayout.js');
  const GEN = await imp('galaxy/generator.js');
  const PS = await imp('utils/projectSchema.js');
  const DP = await imp('galaxy/domainPaint.js');

  check('f1 生成器默认 8 势力且可调：factionCount=8 出 8 家；改 5 出 5 家；星系归属全在色板里（无主允许）', () => {
    const p = GEN.presetParams('A');
    assert(p.factionCount === 8, '预设 A 的 factionCount 应为 8，实测 ' + p.factionCount);
    const g8 = GEN.generateGalaxy(p);
    assert((g8.factions || []).length === 8, '默认应生成 8 家势力，实测 ' + (g8.factions || []).length);
    const ent8 = GEN.toSiTianEntities(g8, { worldId: 'w', idPrefix: 'x' });
    assert(Object.keys(ent8.factionPalette || {}).length === 8, '色板应有 8 家势力，实测 ' + Object.keys(ent8.factionPalette || {}).length);
    assert((ent8.factions || []).length === 8, '实体摘要应有 8 家势力');
    const g5 = GEN.generateGalaxy({ ...p, factionCount: 5 });
    assert((g5.factions || []).length === 5, 'factionCount=5 应生成 5 家，实测 ' + (g5.factions || []).length);
    const ent = GEN.toSiTianEntities(g5, { worldId: 'w', idPrefix: 't' });
    assert(Object.keys(ent.factionPalette).length === 5, '实体色板应为 5 家');
    for (const ga of ent.galaxies) {
      if (ga.faction != null) assert(ent.factionPalette[ga.faction], '星系势力不在色板里：' + ga.faction);
    }
    for (const d of ent.domains) {
      assert(d.faction === undefined && d.factionColor === undefined, '星域实体不应再带 faction/factionColor');
    }
    return `默认 ${g8.factions.length} 家 / 可调 ${g5.factions.length} 家 / 星系 ${ent.galaxies.length}`;
  });

  check('f2 无主不染色：resolveFactionColor("") === ""；layoutGalaxies 无主 factionColor 为空；色板优先于哈希', () => {
    assert(G.resolveFactionColor('', {}) === '', '空势力应返回空串（不回落默认色）');
    assert(G.resolveFactionColor('  ', {}) === '', '空白势力应返回空串');
    assert(G.resolveFactionColor('蓝镜帝国', {}) === G.FACTION_COLORS['蓝镜帝国'], '表内势力应走固定表');
    assert(G.resolveFactionColor('A', { A: '#123456' }) === '#123456', '色板应最优先');
    const domains = G.layoutDomains([{ id: 'd', name: 'd', layer: 'star_domain' }], {});
    const gs = G.layoutGalaxies([
      { id: 'u', layer: 'galaxy', parentId: 'd' },
      { id: 'o', layer: 'galaxy', parentId: 'd', faction: 'A' },
    ], domains, { factionPalette: { A: '#abcdef' } });
    assert(gs.find(x => x.id === 'u').factionColor === '', '无主星系 factionColor 应为空串');
    assert(gs.find(x => x.id === 'o').factionColor === '#abcdef', '有主星系应用世界色板');
    return 'ok';
  });

  check('f3 势力版图：只按星系 faction 聚（星域不参与）；全无主 → 0 块；去掉唯一有主星后该势力块消失', () => {
    const domains = G.layoutDomains([
      { id: 'd1', name: 'D1', layer: 'star_domain' }, { id: 'd2', name: 'D2', layer: 'star_domain' },
    ], {});
    const mk = (factions) => factions.map((f, i) => ({ id: 'g' + i, layer: 'galaxy', parentId: 'd' + ((i % 2) + 1), faction: f, x: (i - 1) * 120, y: (i % 3) * 70 }));
    const un = G.layoutGalaxies(mk([null, null, '', '  ']), domains, {});
    const b0 = G.factionBorders({ galaxyNodes: un, domainNodes: domains, factionPalette: {} });
    assert(b0.length === 0, '全无主不应产生势力色块，实测 ' + b0.length);
    const gal = G.layoutGalaxies(mk(['甲', '甲', '乙', null]), domains, {});
    const b1 = G.factionBorders({ galaxyNodes: gal, domainNodes: domains, factionPalette: { '甲': '#ff0000', '乙': '#00ff00' } });
    assert(b1.length === 2, '两家有主应两块版图，实测 ' + b1.length);
    assert(b1.every(b => b.color && b.faction), '每块版图应有势力名与颜色');
    assert(b1.find(b => b.faction === '甲').galaxyCount === 2, '甲应有 2 颗星');
    const gal2 = G.layoutGalaxies(mk([null, null, '乙', null]), domains, {});
    const b2 = G.factionBorders({ galaxyNodes: gal2, domainNodes: domains, factionPalette: { '乙': '#00ff00' } });
    assert(b2.length === 1 && b2[0].faction === '乙', '只剩乙时应只有 1 块版图');
    return '0 / 2 / 1 块';
  });

  check('f4 画法分家：星域视图 paintDomainBorders(fill:false, emblem:false) 不填色不画徽标；势力版图有新画法', () => {
    assert(typeof DP.paintFactionTerritories === 'function', '缺 paintFactionTerritories');
    assert(typeof DP.factionBorderWidths === 'function', '缺 factionBorderWidths');
    const calls = [];
    const ctx = new Proxy({}, {
      get(_, k) {
        if (k === 'measureText') return (s) => ({ width: String(s).length * 10 });
        if (k === 'createRadialGradient') return () => ({ addColorStop() {} });
        return (...args) => { calls.push(String(k)); };
      },
      set() { return true; },
    });
    const loops = [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]];
    const border = { domainId: 'd', name: 'D', color: '#ff0000', loops, points: loops[0], center: { x: 5, y: 5 }, labelPos: { x: 5, y: 5 }, fadeRadius: 20 };
    calls.length = 0;
    DP.paintDomainBorders(ctx, [border], { scale: 0.1, lod: 0, fill: false, emblem: false, drawLabels: false });
    assert(!calls.includes('fill'), '星域视图不应 fill 填色，实际调用：' + calls.join(','));
    assert(!calls.includes('createRadialGradient'), '星域视图不应调用渐变填充');
    calls.length = 0;
    DP.paintFactionTerritories(ctx, [{ ...border, faction: 'D' }], { scale: 0.1, lod: 0, drawLabels: true });
    assert(calls.includes('fill'), '势力版图应有亮块填充（fill）');
    assert(calls.filter(c => c === 'stroke').length >= 3, '势力版图应画粗边界带（至少 3 层描边）');
    assert(!calls.includes('createRadialGradient'), '势力版图亮块用平涂（省性能）');
    const wFar = DP.factionBorderWidths(0), wNear = DP.factionBorderWidths(1);
    assert(wFar.band >= 6 && wNear.band >= 5, '势力边界带应明显粗于星域细线（band≥5px）');
    return `far band ${wFar.band.toFixed(1)}px / near ${wNear.band.toFixed(1)}px`;
  });

  check('f5 旧项目迁移 1.1.0 → 1.2.0：只迁填过势力名的星域；同名合并；没填保持无主；清星域 faction/factionColor；不改原对象', () => {
    assert(PS.PROJECT_VERSION === '1.2.0', 'PROJECT_VERSION 应为 1.2.0');
    const old = {
      version: '1.1.0',
      meta: { id: 'p', name: '旧项目' },
      entities: {
        w: { id: 'w', name: 'W', layer: 'world', parentId: null, tags: [] },
        d1: { id: 'd1', name: 'D1', layer: 'star_domain', parentId: 'w', faction: '甲国', factionColor: '#111111', tags: [] },
        d2: { id: 'd2', name: 'D2', layer: 'star_domain', parentId: 'w', tags: [] },
        d3: { id: 'd3', name: 'D3', layer: 'star_domain', parentId: 'w', faction: '   ', factionColor: '#222222', tags: [] },
        d4: { id: 'd4', name: 'D4', layer: 'star_domain', parentId: 'w', faction: '甲国', tags: [] },
        g1: { id: 'g1', name: 'G1', layer: 'galaxy', parentId: 'd1', tags: [] },
        g2: { id: 'g2', name: 'G2', layer: 'galaxy', parentId: 'd2', tags: [] },
        g3: { id: 'g3', name: 'G3', layer: 'galaxy', parentId: 'd3', tags: [] },
        g4: { id: 'g4', name: 'G4', layer: 'galaxy', parentId: 'd4', faction: '乙国', tags: [] },
        g5: { id: 'g5', name: 'G5', layer: 'galaxy', parentId: 'd4', tags: [] },
      },
      hyperlanes: [], scenarios: { version: 2, baseMaps: {}, scenarios: {} }, maps: {}, cities: {}, snapshots: [],
    };
    const oldJson = JSON.stringify(old);
    const r = PS.migrateProject(old);
    assert(r.ok, '迁移失败：' + (r.problems || []).join('; '));
    const E = r.project.entities;
    assert(r.project.version === '1.2.0', '版本应为 1.2.0');
    assert(E.g1.faction === '甲国', '填过势力名的星域 d1 下星系应下沉 甲国，实测 ' + E.g1.faction);
    assert(E.g2.faction === undefined, '没填势力名的 d2 下星系应保持无主');
    assert(E.g3.faction === undefined, '空白势力名视为没填，d3 下星系应保持无主');
    assert(E.g4.faction === '乙国', '星系自己已有势力应保留');
    assert(E.g5.faction === '甲国', '同名星域 d4 应下沉 甲国');
    for (const d of ['d1', 'd2', 'd3', 'd4']) {
      assert(E[d].faction === undefined && E[d].factionColor === undefined, d + ' 不应再有 faction/factionColor');
    }
    assert(JSON.stringify(old) === oldJson, '迁移不应改动传入的原对象（内存迁移，磁盘旧文件保存前不动）');
    const r2 = PS.migrateProject(r.project);
    assert(r2.ok && r2.from === '1.2.0', '已是 1.2.0 应幂等不再迁移');
    return '甲国下沉 3 颗 / 无主保持 2 颗 / 幂等';
  });

  let pass = 0;
  for (const r of results) {
    if (r.ok) pass++;
    console.log((r.ok ? '✓ ' : '✗ ') + r.name + '  —— ' + r.detail);
  }
  console.log(`\n=== 势力归属数据模型 / 生成 / 画法 / 迁移 ${pass}/${results.length} 通过 ===`);
  process.exit(pass === results.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
