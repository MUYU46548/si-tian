#!/usr/bin/env node
/**
 * Node 单元测试：星系/星域视图的共享布局与配色（src/renderer/src/utils/galaxyLayout.js）
 *
 * 为什么必须有这一层：这份模块是“画布与导出 PNG(全图)**同源**”的载体（§bug 导出与画布不同源）。
 * 它的口径错一条，就会出现"导出的图和屏幕上的不是一回事"——而**一条都不会报错**。
 * 这里把每条口径钉死（含两条**反向口径**：遗留坐标不许采信、星系数 < 3 的星域不许消失）。
 *
 * 用法：node scripts/tests/unit/test_galaxy_layout.js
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
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 射线法：点是否在闭合环内（边界按内处理）—— 判“色块包住自己的中心 / 两家不重叠”用 */
function pointInLoop(loop, x, y) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = loop[i].x, yi = loop[i].y;
    const xj = loop[j].x, yj = loop[j].y;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/** 点到闭合折线的最近距离（世界单位）—— 判“相邻两家共用边界是否逐点重合” */
function distToLoop(loop, x, y) {
  let best = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    let t = l2 < 1e-9 ? 0 : ((x - a.x) * dx + (y - a.y) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
    if (d < best) best = d;
  }
  return best;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-glayout-'));
  // ⚠️ 2026-11-02：`galaxyLayout.js` 现在 import `../galaxy/territory`（所有权场 φ）。
  // 临时目录必须保住这个相对路径，否则 import 直接失败（而这是**用例自己的**失败，不是产品的）。
  fs.mkdirSync(path.join(tmp, 'utils'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'galaxy'), { recursive: true });
  fs.copyFileSync(path.join(SRC_DIR, 'galaxyLayout.js'), path.join(tmp, 'utils', 'galaxyLayout.js'));
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'galaxy', 'territory.js'), path.join(tmp, 'galaxy', 'territory.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const G = await import(pathToFileURL(path.join(tmp, 'utils', 'galaxyLayout.js')).href);

  const dom = (id, extra) => Object.assign({ id, name: id, layer: 'star_domain', faction: undefined }, extra || {});
  const gal = (id, parentId, extra) => Object.assign({ id, name: id, layer: 'galaxy', parentId }, extra || {});

  check('a1 势力色：表内直取 / 表外哈希确定性 / 空值给默认色', () => {
    assert(G.getFactionColor('赤焰王国') === '#E74C3C', G.getFactionColor('赤焰王国'));
    const a = G.getFactionColor('用例势力甲');
    const b = G.getFactionColor('用例势力甲');
    assert(a === b && a.startsWith('hsl('), `${a} vs ${b}`);
    assert(G.getFactionColor('用例势力乙') !== a, '不同名字应给出不同色（哈希没生效？）');
    assert(G.getFactionColor('') === G.DEFAULT_FACTION_COLOR, G.getFactionColor(''));
    return `赤焰王国=#E74C3C / 用例势力甲=${a}`;
  });

  check('a2 resolveDomainColor 三级优先：预览覆盖（按 id）> 节点 factionColor > 名字哈希', () => {
    const d = dom('d1', { faction: '赤焰王国' });
    assert(G.resolveDomainColor(d, {}) === '#E74C3C', '应回落名字色');
    const withNode = dom('d1', { faction: '赤焰王国', factionColor: '#123456' });
    assert(G.resolveDomainColor(withNode, {}) === '#123456', '节点 factionColor 应优先于名字色');
    assert(G.resolveDomainColor(withNode, { d1: '#ff00ff' }) === '#ff00ff', '预览覆盖应最优先');
    // 键必须是 domain.id：拿 faction 当键会让"未归属"的星域共用一个键
    assert(G.resolveDomainColor(dom('d2', { faction: 'x' }), { x: '#ff0000' }) !== '#ff0000',
      '覆盖表的键是 faction 而不是 id —— 会串色');
    return 'ok';
  });

  check('a2b 星域线色：默认中性冰蓝 #8fb8e8；domainColor 仅接受 #rrggbb，其余回落冰蓝', () => {
    assert(G.DOMAIN_LINE_COLOR === '#8fb8e8', '默认星域线色应为 #8fb8e8');
    assert(G.resolveDomainLineColor(dom('d1')) === '#8fb8e8', '没自定义时应回落冰蓝');
    assert(G.resolveDomainLineColor(dom('d1', { domainColor: '#ff8800' })) === '#ff8800', '自定义 domainColor 应生效');
    assert(G.resolveDomainLineColor(dom('d1', { domainColor: 'red' })) === '#8fb8e8', '非法颜色应回落冰蓝');
    assert(G.resolveDomainLineColor(dom('d1', { domainColor: '#123' })) === '#8fb8e8', '短 hex 不认，应回落冰蓝');
    // 星域线色与势力色彻底分家：旧 factionColor / faction 不再影响星域视图
    assert(G.resolveDomainLineColor(dom('d1', { faction: '赤焰王国', factionColor: '#123456' })) === '#8fb8e8',
      '旧 factionColor 不应再当星域视图颜色');
    return '冰蓝默认 / 合法 hex 才采纳';
  });

  check('b1 星域布局：环形半径 = 700×0.9；单个星域落在原点；遗留 coordinate 不采信', () => {
    const ds = [dom('a', { coordinate: { x: 737, y: 131 } }), dom('b', { coordinate: { x: 864, y: 184 } })];
    const out = G.layoutDomains(ds, {});
    assert(out.length === 2, '数量不对');
    const r0 = Math.hypot(out[0].x, out[0].y);
    assert(Math.abs(r0 - 630) < 1e-6, `半径应为 630，实测 ${r0}`);
    assert(!(out[0].x === 737 && out[0].y === 131), '遗留 coordinate 被采信了（老项目会全部错位）');
    assert(out[0].factionColor !== undefined && out[0].radius === 350, '应带上 factionColor / radius');
    const one = G.layoutDomains([dom('solo', { coordinate: { x: 9, y: 9 } })], {});
    assert(one[0].x === 0 && one[0].y === 0, '单个星域应在原点');
    return 'ok';
  });

  check('b2 星域布局：userMoved 或"正在拖动"才用 coordinate', () => {
    const moved = dom('m', { userMoved: true, coordinate: { x: 40, y: -60 } });
    const out = G.layoutDomains([moved], {});
    assert(out[0].x === 40 && out[0].y === -60, JSON.stringify(out[0]));
    const dragging = dom('dr', { coordinate: { x: -12, y: 34 } });
    const out2 = G.layoutDomains([dragging], { draggingId: 'dr' });
    assert(out2[0].x === -12 && out2[0].y === 34, '拖动期应认实时坐标（否则每帧弹回环形）');
    return 'ok';
  });

  check('c1 星系布局：进所属星域簇内；无 coordinate 的星系**也要有位置**（导出曾经直接跳过）', () => {
    const domains = G.layoutDomains([dom('a'), dom('b')], {});
    const galaxies = [
      gal('g1', 'a'),                              // 完全没 coordinate
      gal('g2', 'a', { coordinate: { x: 0, y: 0 } }),   // 有 coordinate 但没 userMoved
      gal('g3', 'b'),
      gal('orphan', 'nope'),                       // 父星域不在当前世界
    ];
    const out = G.layoutGalaxies(galaxies, domains, {});
    const ids = out.map(g => g.id);
    assert(ids.includes('g1'), 'g1 没有位置（导出会缺节点）');
    assert(!ids.includes('orphan'), '孤儿星系不该出现');
    const a = domains.find(d => d.id === 'a');
    for (const g of out.filter(x => x.domainId === 'a')) {
      assert(Number.isFinite(g.x) && Number.isFinite(g.y), `${g.id} 位置不是有限数`);
      const d = Math.hypot(g.x - a.x, g.y - a.y);
      assert(d <= 100 + 60 + 1e-6, `${g.id} 离星域中心 ${d.toFixed(1)}，超出簇半径`);
    }
    // 2026-12-31：势力归属只认星系自己的 faction（无主 = 空串不染色）；颜色从世界色板解析
    assert(out.every(g => g.factionColor === ''), '无主星系不应染色（factionColor 应为空串）');
    const colored = G.layoutGalaxies(
      [gal('g4', 'a', { faction: '赤焰王国' }), gal('g5', 'a', { faction: '自定义势力' })],
      domains, { factionPalette: { '自定义势力': '#123456' } },
    );
    assert(colored.find(g => g.id === 'g4').factionColor === '#E74C3C', '势力色应走 resolveFactionColor 固定表');
    assert(colored.find(g => g.id === 'g5').factionColor === '#123456', '势力色应走世界 factionPalette');
    return `${out.length} 个星系有位置`;
  });

  check('c2 星系布局：userMoved 坐标保留（旋臂/整片银河坐标不再按 350 截断）；遗留坐标仍不采信', () => {
    const domains = G.layoutDomains([dom('a')], {});
    const a = domains[0];
    const inside = gal('in', 'a', { userMoved: true, coordinate: { x: a.x + 30, y: a.y + 20 } });
    const outside = gal('out', 'a', { userMoved: true, coordinate: { x: a.x + 900, y: a.y } });
    const legacy = gal('legacy', 'a', { coordinate: { x: a.x + 500, y: a.y } });
    const out = G.layoutGalaxies([inside, outside, legacy], domains, {});
    const gIn = out.find(g => g.id === 'in');
    const gOut = out.find(g => g.id === 'out');
    const gLegacy = out.find(g => g.id === 'legacy');
    assert(Math.abs(gIn.x - (a.x + 30)) < 1e-6, '半径内的 userMoved 坐标应保留');
    assert(Math.abs(gOut.x - (a.x + 900)) < 1e-6, `userMoved 的盘面坐标应保留（示例星系沿旋臂铺开），实测 ${gOut.x}`);
    assert(Math.hypot(gLegacy.x - a.x, gLegacy.y - a.y) < 300, '没 userMoved 的遗留坐标仍应回落簇内');
    return 'ok';
  });

  check('c3 银河画幅 + 连续版图：包住全部节点 / 盘心留亮核空洞 / 相邻星域共享边界', () => {
    assert(typeof G.galaxyFrame === 'function', '缺 galaxyFrame（画幅唯一口径）');
    const domains = G.layoutDomains([dom('a'), dom('b'), dom('c'), dom('d')], {});
    const galaxies = G.layoutGalaxies(
      ['a', 'b', 'c', 'd'].flatMap(id => [gal('g1_' + id, id), gal('g2_' + id, id), gal('g3_' + id, id)]),
      domains, {},
    );
    const f = G.galaxyFrame(domains, galaxies);
    assert(f.radius > 0 && f.discRadius > 0 && f.discRadius < f.radius, `画幅/盘半径不合法：${JSON.stringify(f)}`);
    for (const n of [...domains, ...galaxies]) {
      assert(Math.hypot(n.x - f.cx, n.y - f.cy) <= f.radius + 1e-6, `${n.id} 落到画幅外`);
    }
    assert(f.coreRadius > 0, '多星域应留亮核空洞（coreRadius > 0）');
    const borders = G.domainBorders({ domainNodes: domains, galaxyNodes: galaxies, overrides: {} });
    assert(borders.length === 4, '4 个星域应有 4 条边界');
    assert(borders.every(b => b.labelPos && Number.isFinite(b.labelPos.x) && Number.isFinite(b.labelPos.y)), '缺 labelPos（徽标/名字应放领土形心）');
    for (const b of borders) {
      assert(!pointInLoop(b.loops[0], f.cx, f.cy), `${b.domainId} 压住了亮核（盘心不该在领土内）`);
      const d = domains.find(x => x.id === b.domainId);
      assert(pointInLoop(b.loops[0], d.x, d.y), `${b.domainId} 没包住自己的中心`);
    }
    // 相邻星域共享边界（连续版图）：沿两家连线采样，几乎每一点都落在某一家领土内
    const A = domains[0], B = domains[1];
    let covered = 0, sampled = 0;
    for (let t = 0.05; t <= 0.95; t += 0.05) {
      const x = A.x + (B.x - A.x) * t, y = A.y + (B.y - A.y) * t;
      sampled++;
      if (borders.some(b => pointInLoop(b.loops[0], x, y))) covered++;
    }
    assert(covered >= sampled - 1, `相邻星域之间仍有大片真空（${covered}/${sampled} 被覆盖）—— 领土还是独立气泡`);
    return `画幅 r=${Math.round(f.radius)} / 盘 r=${Math.round(f.discRadius)} / 亮核空洞 r=${Math.round(f.coreRadius)} / 连线覆盖 ${covered}/${sampled}`;
  });

  check('b3 形态自动切换：≤6 仍是环 / 7 盘 / ≥8 螺旋；传 shape 可强制覆盖', () => {
    const want = { 1: 'ring', 2: 'ring', 3: 'ring', 4: 'ring', 6: 'ring', 7: 'disc', 8: 'spiral', 12: 'spiral', 40: 'spiral' };
    for (const [n, shape] of Object.entries(want)) {
      const got = G.autoDomainShape(Number(n));
      assert(got === shape, `n=${n} 应为 ${shape}，实测 ${got}`);
    }
    const three = (opts) => G.layoutDomains([dom('a'), dom('b'), dom('c')], opts).map(p => [Math.round(p.x), Math.round(p.y)]);
    const ring = JSON.stringify(three({ shape: 'ring' }));
    const spiral = JSON.stringify(three({ shape: 'spiral' }));
    assert(ring !== spiral, 'shape 参数没生效（强制 spiral 与 ring 结果一样）');
    // 缺省：≤6 个星域仍走环（半径 630）—— 小数量时"盘"会退化成一条线（实测出图）
    const d3 = G.layoutDomains([dom('a'), dom('b'), dom('c')], {});
    for (const p of d3) {
      const r = Math.hypot(p.x, p.y);
      assert(Math.abs(r - 630) < 1e-6, `3 个星域应落在半径 630 的环上，实测 ${r}`);
    }
    // 环在 n=7 时会挤（相邻中心只剩 546 < 700）→ 必须切走
    const ring7 = G.layoutDomains(Array.from({ length: 7 }, (_, i) => dom('r' + i)), { shape: 'ring' });
    const adj7 = 2 * 630 * Math.sin(Math.PI / 7);
    assert(adj7 < 700, `n=7 环上相邻间距 ${adj7.toFixed(0)} 应小于 700（这是"必须切盘"的理由）`);
    assert(ring7.length === 7, 'ring 强制应仍可用');
    return 'ok';
  });

  check('b4 盘布局（n=7）：任意两星域中心 ≥ minDomainGap（领土不互相压）+ 同 seed 确定性', () => {
    const ds = Array.from({ length: 7 }, (_, i) => dom('d' + i));
    const out = G.layoutDomains(ds, {});
    const gap = G.GALAXY_LAYOUT.minDomainGap;
    assert(gap >= 700, `minDomainGap 应 >= 700（星域半径 350 的两倍），实测 ${gap}`);
    let min = Infinity;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        min = Math.min(min, Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y));
      }
    }
    assert(min >= gap - 1, `两星域中心最近 ${min.toFixed(1)}，小于 ${gap}（领土会压在一起）`);
    // 再跑一次必须逐点一致（布局不许抖）
    const again = G.layoutDomains(ds.map(d => ({ ...d })), {});
    assert(JSON.stringify(again.map(p => [p.x, p.y])) === JSON.stringify(out.map(p => [p.x, p.y])), '布局不确定');
    // 7 个星域不再是一条等半径环（半径全等 = 环）
    const radii = out.map(p => Math.hypot(p.x, p.y));
    assert(new Set(radii.map(r => Math.round(r))).size > 1, '7 个星域仍是等半径环 —— 形态没切');
    return `n=7 最近 ${min.toFixed(1)}（阈值 ${gap}）`;
  });

  check('b5 螺旋布局：≥8 个星域时径向铺开（不是挤成一圈）+ 中心间距仍达标', () => {
    const n = 12;
    const ds = Array.from({ length: n }, (_, i) => dom('d' + i));
    const out = G.layoutDomains(ds, {});
    const gap = G.GALAXY_LAYOUT.minDomainGap;
    let min = Infinity;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        min = Math.min(min, Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y));
      }
    }
    assert(min >= gap - 1, `n=12 两中心最近 ${min.toFixed(1)}，小于 ${gap}`);
    const radii = out.map(p => Math.hypot(p.x, p.y));
    const rMin = Math.min(...radii), rMax = Math.max(...radii);
    // 环的判据是"半径全等"；螺旋必须内外都有（实测 12 个星域 rMax/rMin ≈ 5）
    assert(rMax / Math.max(rMin, 1) >= 2, `n=12 半径比只有 ${(rMax / Math.max(rMin, 1)).toFixed(2)} —— 还是挤成一圈`);
    for (const p of out) assert(Number.isFinite(p.x) && Number.isFinite(p.y), '坐标出现非有限数');
    return `n=12 最近 ${min.toFixed(1)} / 半径 ${rMin.toFixed(0)}~${rMax.toFixed(0)}`;
  });

  check('d1 边界：星系数 < 3 也必须有边界（导出原先直接 continue → 星域凭空消失）', () => {
    const domains = G.layoutDomains([dom('a'), dom('b')], {});
    const galaxies = G.layoutGalaxies([gal('g1', 'a'), gal('g2', 'a'), gal('g3', 'b')], domains, {});
    const borders = G.domainBorders({ domainNodes: domains, galaxyNodes: galaxies, overrides: {} });
    // 2026-11-02 改口径：边界不再是“凸包 / 12 边形”，而是**所有权场 φ 派生的软轮廓**。
    // 守的东西不变：**每个星域都必须有边界**（导出原先在这里直接 continue），且轮廓是闭合环。
    assert(borders.length === 2, `应有 2 条边界（软轮廓），实测 ${borders.length}`);
    for (const b of borders) {
      assert(b.points.length >= 8, `${b.domainId} 的手柄点太少（${b.points.length}），没法拖`);
      assert(Array.isArray(b.loops) && b.loops.length >= 1, `${b.domainId} 缺 loops（画布按 loops 填充）`);
      assert(b.loops[0].length >= 24, `${b.domainId} 的软轮廓应有 >= 24 个点，实测 ${b.loops[0].length}`);
      assert(b.soft === true, `${b.domainId} 应标记 soft（= 场派生、尚未被用户接管）`);
      assert(Number.isFinite(b.fadeRadius) && b.fadeRadius > 0, `${b.domainId} 缺 fadeRadius`);
      // 形状必须**包住自己的中心**（φ 的代数性质：成员位置 φ>0）
      const c = b.center;
      const inside = pointInLoop(b.loops[0], c.x, c.y);
      assert(inside, `${b.domainId} 的软轮廓没包住自己的中心 —— 场算错了`);
      // 中心恒为星域坐标（标签 / 命中 / 拖拽手柄都靠它）
      const d = domains.find(x => x.id === b.domainId);
      assert(Math.abs(c.x - d.x) < 1e-6 && Math.abs(c.y - d.y) < 1e-6, `${b.domainId} 的 center 不是星域坐标`);
    }
    const a = borders.find(x => x.domainId === 'a');
    return `a=${a.points.length} 手柄 / ${a.loops[0].length} 轮廓点`;
  });

  check('d1b 两个星域的软轮廓**互不重叠**（argmin 互斥：色块零重叠的代数性质）', () => {
    const domains = G.layoutDomains([dom('a'), dom('b')], {});
    const galaxies = G.layoutGalaxies([gal('g1', 'a'), gal('g2', 'a'), gal('g3', 'b'), gal('g4', 'b')], domains, {});
    const borders = G.domainBorders({ domainNodes: domains, galaxyNodes: galaxies, overrides: {} });
    // 在两家连线的中点附近采样：任一点不应同时落在两条轮廓内
    const A = domains.find(d => d.id === 'a'), B = domains.find(d => d.id === 'b');
    let overlap = 0, sampled = 0;
    for (let t = 0.3; t <= 0.7; t += 0.05) {
      const p = { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t };
      const inA = pointInLoop(borders.find(b => b.domainId === 'a').loops[0], p.x, p.y);
      const inB = pointInLoop(borders.find(b => b.domainId === 'b').loops[0], p.x, p.y);
      sampled++;
      if (inA && inB) overlap++;
    }
    assert(sampled > 0, '采样点为空');
    assert(overlap === 0, `${overlap}/${sampled} 个采样点同时落在两个星域里 —— 场不互斥`);
    return `采样 ${sampled} 点，重叠 0`;
  });

  check('d1c 同输入两次 → 边界逐点一致（确定性；画布与导出不会各画一套）', () => {
    const domains = G.layoutDomains([dom('a'), dom('b')], {});
    const galaxies = G.layoutGalaxies([gal('g1', 'a'), gal('g2', 'a'), gal('g3', 'b')], domains, {});
    const one = G.domainBorders({ domainNodes: domains, galaxyNodes: galaxies, overrides: {} });
    const two = G.domainBorders({ domainNodes: domains, galaxyNodes: galaxies.map(g => ({ ...g })), overrides: {} });
    const sig = (bs) => JSON.stringify(bs.map(b => b.loops.map(l => l.map(p => [Math.round(p.x * 1000), Math.round(p.y * 1000)]))));
    assert(sig(one) === sig(two), '同一布局两次算出的边界不一致');
    return 'ok';
  });

  check('d1d 相邻星域的共用边界逐点重合（近景窄线不露双线）', () => {
    // 2026-12-26 P2：旧写法“非本方格 = -1 哨兵”→ 边 (φA,-1) 的零点 φA/(φA+1) 与对侧
    // φB/(φB+1) 不相等 → 共用边界错开半格（8 星域 fixture 实测中位 7.47 世界单位），
    // 近景线宽 ~1.6px 就看得出两条平行线。改成“非本方取负的对方 φ”后两侧零点都是 φA/(φA+φB)。
    const counts = [3, 2, 2, 3, 2, 2, 2, 2];
    const domains = G.layoutDomains(counts.map((_, i) => dom('d' + i)), {});
    const gs = [];
    let si = 0;
    counts.forEach((k, i) => { for (let t = 0; t < k; t++) gs.push(gal('g' + (si++), 'd' + i)); });
    const galaxies = G.layoutGalaxies(gs, domains, {});
    const borders = G.domainBorders({ domainNodes: domains, galaxyNodes: galaxies, overrides: {} });
    const near = [];
    for (const b of borders) {
      for (const p of b.loops[0]) {
        let m = Infinity;
        for (const o of borders) {
          if (o.domainId === b.domainId) continue;
          m = Math.min(m, distToLoop(o.loops[0], p.x, p.y));
        }
        if (m < 25) near.push(m); // 只有“贴到别家 25 世界单位内”的点才算共用边界候选
      }
    }
    near.sort((a, b) => a - b);
    assert(near.length > 2000, `共用边界候选点太少（${near.length}）`);
    const med = near[Math.floor(near.length / 2)];
    const close = near.filter(d => d < 0.5).length / near.length;
    assert(med <= 1, `共用边界中位错位 ${med.toFixed(2)} 世界单位（应 ≤1；旧写法实测 7.47 → 近景双线）`);
    assert(close >= 0.9, `共用边界贴合率 ${(close * 100).toFixed(1)}% < 90%（应逐点重合）`);
    return `共用边界候选 ${near.length} 点：中位错位 ${med.toFixed(3)} / <0.5 占 ${(close * 100).toFixed(1)}%`;
  });

  check('d2 凸包外扩是**同一个 pad**（原先画布 50 / 导出 25）', () => {
    const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    const hull = G.convexHull(sq);
    assert(hull.length === 4, `凸包应 4 点，实测 ${hull.length}`);
    const ex = G.expandHull(hull);
    const c = G.hullCenter(hull);
    const d0 = Math.hypot(hull[0].x - c.x, hull[0].y - c.y);
    const d1 = Math.hypot(ex[0].x - c.x, ex[0].y - c.y);
    assert(Math.abs((d1 - d0) - G.GALAXY_LAYOUT.hullPad) < 1e-6, `外扩量应为 ${G.GALAXY_LAYOUT.hullPad}`);
    const ex25 = G.expandHull(hull, 25);
    assert(Math.abs(Math.hypot(ex25[0].x - c.x, ex25[0].y - c.y) - (d0 + 25)) < 1e-6, 'pad 参数应生效');
    return `pad=${G.GALAXY_LAYOUT.hullPad}`;
  });

  check('d3 边界：用户覆盖点优先，且颜色取星域当前色（不是按名字哈希的第二套）', () => {
    const domains = G.layoutDomains([dom('a', { factionColor: '#abcdef' })], {});
    const pts = [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }];
    const borders = G.domainBorders({ domainNodes: domains, galaxyNodes: [], overrides: { a: pts } });
    assert(borders.length === 1 && borders[0].points === pts, '覆盖点应原样使用');
    assert(borders[0].color === '#abcdef', `颜色应为星域当前色，实测 ${borders[0].color}`);
    return 'ok';
  });

  check('e1 航道配色：自动/跨域**同族青**、跳跃紫、用户绿（2026-11-02 按群星参考图改口径）', () => {
    const auto = G.hyperlaneColor({ id: 'auto_1', type: 'local' }, {});
    const user = G.hyperlaneColor({ id: 'h1', type: 'local' }, {});
    const cross = G.hyperlaneColor({ id: 'h2', type: 'cross_domain' }, {});
    const jump = G.hyperlaneColor({ id: 'h3', type: 'hyperjump' }, {});
    assert(new Set([auto, user, cross, jump]).size === 4, `四类应两两可区分：${JSON.stringify([auto, user, cross, jump])}`);
    // 同族青：自动与跨域的**色相相同**，只靠明暗/虚线区分（群星就是这么干的）
    const hueOf = (s) => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(s); return m ? [m[1], m[2], m[3]].map(Number) : null; };
    const a = hueOf(auto), c = hueOf(cross);
    assert(a && c, '颜色应是 rgba 形式');
    // 青色的判据：G 与 B 明显高于 R
    assert(a[1] > a[0] + 40 && a[2] > a[0] + 40, `自动航道应是青色系，实测 ${auto}`);
    assert(c[1] > c[0] + 30 && c[2] > c[0] + 30, `跨域航道应与自动同族（青），实测 ${cross}`);
    assert(jump !== auto && jump !== cross, '跳跃（虫洞语义）必须与航道不同色');
    assert(user !== auto && user !== cross && user !== jump, '用户手建的必须能被单独认出来');
    assert(G.hyperlaneColor({ id: 'auto_9', type: 'local' }, {}) === auto, '自动航道的色应稳定');
    assert(G.hyperlaneColor({ id: 'h1', type: 'local' }, { hovered: true }) !== user, '悬停态应不同');
    assert(G.hyperlaneColor({ id: 'auto_1', type: 'local' }, { isDark: false }) !== auto, '亮色主题应不同');
    // 贸易路线（2026-12-25）：同族青、可区分
    const trade = G.hyperlaneColor({ id: 'auto_8', type: 'trade' }, {});
    const tr = hueOf(trade);
    assert(tr && tr[1] > tr[0] + 40 && tr[2] > tr[0] + 40, `贸易路线应与航道同族（青），实测 ${trade}`);
    assert(trade !== auto && trade !== cross, '贸易路线颜色应能与普通/跨域航道区分');
    return [auto, user, cross, jump].join(' / ');
  });

  check('e1b 航道线型：普通航道**实线**、贸易路线**细虚线**、跨域/跳跃虚线（2026-12-25 吸收群星）', () => {
    assert(typeof G.hyperlaneStroke === 'function', '缺 hyperlaneStroke（唯一实现）');
    const auto = G.hyperlaneStroke({ id: 'auto_1', type: 'local' }, {});
    assert(auto.dash == null, '普通航道必须是实线（群星：航道青色实线）');
    const trade = G.hyperlaneStroke({ id: 'auto_2', type: 'trade' }, {});
    assert(Array.isArray(trade.dash) && trade.dash.length === 2, '贸易路线必须是虚线');
    assert(trade.width < auto.width, '贸易路线应是细虚线（比航道细）');
    assert(Array.isArray(G.hyperlaneStroke({ id: 'auto_3', type: 'cross_domain' }, {}).dash), '跨域航道仍是虚线（非直连/特殊）');
    assert(Array.isArray(G.hyperlaneStroke({ id: 'h4', type: 'hyperjump' }, {}).dash), '跳跃（虫洞）是虚线');
    assert(G.hyperlaneStroke({ id: 'h5', type: 'local' }, {}).dash == null, '用户手建是实线');
    assert(G.hyperlaneStroke({ id: 'auto_1', type: 'local' }, { hovered: true }).width > auto.width, '悬停应加粗');
    // 唯一实现闸门：画布与导出都得调它（旧实现两边各写一套，画布给自动航道画虚线、导出画实线）
    const gm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyMap.vue'), 'utf8');
    const app = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'App.vue'), 'utf8');
    assert(/hyperlaneStroke\(h,/.test(gm), 'GalaxyMap 没接 hyperlaneStroke');
    assert(/hyperlaneStroke\(h,/.test(app), 'App.vue 导出没接 hyperlaneStroke');
    return JSON.stringify({ auto, trade });
  });

  check('e1c 阻断航道更暗（星链接线2/3）：blocked 使 alpha 压到 0.38×；悬停不压暗；编辑入口在右键', () => {
    const alpha = (s) => { const m = /rgba\([^)]*,\s*([0-9.]+)\)/.exec(String(s)); return m ? Number(m[1]) : NaN; };
    const base = G.hyperlaneColor({ id: 'auto_1', type: 'local' }, {});
    const blk = G.hyperlaneColor({ id: 'auto_1', type: 'local', blocked: true }, {});
    assert(alpha(blk) < alpha(base) * 0.5, `阻断后应明显更暗：${base} → ${blk}`);
    const hovered = G.hyperlaneColor({ id: 'auto_1', type: 'local', blocked: true }, { hovered: true });
    assert(alpha(hovered) > alpha(blk), '悬停时不能压暗（编辑时要点得清）');
    for (const h of [{ id: 'h2', type: 'cross_domain' }, { id: 'auto_3', type: 'trade' }, { id: 'h4', type: 'hyperjump' }, { id: 'h5', type: 'local' }]) {
      const a0 = G.hyperlaneColor(h, {});
      const a1 = G.hyperlaneColor({ ...h, blocked: true }, {});
      assert(alpha(a1) < alpha(a0), `阻断应对 ${h.type} 生效：${a0} → ${a1}`);
    }
    const gm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyMap.vue'), 'utf8');
    assert(/ctxToggleHyperlaneBlocked/.test(gm) && /store\.updateHyperlane\(hl\.id, \{ blocked:/.test(gm), 'GalaxyMap 缺阻断的右键入口/写口');
    assert(/标记为阻断/.test(gm), '右键菜单缺“标记为阻断”文案');
    return `${alpha(base)} → ${alpha(blk)}`;
  });

  check('i1 全图也画航道（2026-12-31 签字 q28 A：全图 = 版图 + 势力名 + 星系名 + 航道）；画与命中同一份', () => {
    assert(typeof G.lanesVisibleAt === 'function', '缺 lanesVisibleAt（唯一实现）');
    assert(G.LANE_FAR_LOD === 0, '全图也画：LANE_FAR_LOD 应为 0，实测 ' + G.LANE_FAR_LOD);
    assert(G.lanesVisibleAt(0.1, {}) === true, '远景（全图）应画航道');
    assert(G.lanesVisibleAt(0, {}) === true, 'lod=0 的全图应画航道');
    assert(G.lanesVisibleAt(0.3, {}) === true, '中景应画');
    assert(G.lanesVisibleAt(G.LANE_FAR_LOD, {}) === true, '边界值应画（>= 门槛）');
    assert(G.lanesVisibleAt(0.1, { editMode: true }) === true, '编辑态必须画（要能点、能改）');
    assert(G.lanesVisibleAt(0.1, { hovered: true }) === true, '悬停那条必须画（不能看不见却点得到）');
    // 源码闸门：GalaxyMap 的 hyperlanesToDraw 必须走这个判据，且航道端点要有圆点
    const gm = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'GalaxyMap.vue'), 'utf8');
    assert(/if \(!lanesVisibleAt\(lod/.test(gm), 'GalaxyMap 没接 lanesVisibleAt（画与命中会分家）');
    assert(/2\.2 \* px/.test(gm), 'GalaxyMap 没有航道端点圆点（2.2px）');
    // 导出侧（App.vue）必须也有同一笔 —— 否则"导出比画布少一层"
    const app = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'App.vue'), 'utf8');
    assert(/2\.2 \* uiScale/.test(app), 'App.vue 导出没有航道端点圆点（2.2 * uiScale）');
    return `门槛 lod=${G.LANE_FAR_LOD}（全图也画）`;
  });

  check('e2 节点观感：星系用势力色（导出原先固定 #ffd700）；半径按层', () => {
    assert(G.nodeColor({ layer: 'galaxy', factionColor: '#ff00ff' }) === '#ff00ff', '星系应用势力色');
    assert(G.nodeColor({ layer: 'galaxy' }) === '#4a90d9', '没势力时用默认星系色');
    assert(G.nodeRadius('world') === 10 && G.nodeRadius('galaxy') === 7 && G.nodeRadius('city') === 5, '半径表变了');
    return 'ok';
  });

  check('f1 星云谱在世界坐标里固定（导出不许按图幅重掷）', () => {
    assert(Array.isArray(G.STARFIELD.nebulae) && G.STARFIELD.nebulae.length >= 2, '星云谱应至少 2 条');
    for (const n of G.STARFIELD.nebulae) {
      assert(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.r), JSON.stringify(n));
      assert(typeof n.color === 'string' && n.color.startsWith('rgba('), n.color);
    }
    return `${G.STARFIELD.nebulae.length} 条`;
  });

  check('g1 反向探针：判据本身有判别力（遗留坐标采信 / 少星系跳过 两种错法必须能被抓到）', () => {
    // ① 如果哪天有人把"遗留坐标"也认了 —— b1 的断言会红（这里直接验断言表达式）
    const legacy = G.layoutDomains([dom('a', { coordinate: { x: 737, y: 131 } })], {})[0];
    const naiveX = 737;
    assert(legacy.x !== naiveX, '反向探针失效：遗留坐标竟然被采信');
    // ② 如果哪天有人把"星系数<3 跳过"写回来 —— d1 的断言会红
    const borders = G.domainBorders({
      domainNodes: G.layoutDomains([dom('b')], {}), galaxyNodes: [], overrides: {},
    });
    assert(borders.length === 1, '反向探针失效：无星系的星域没有边界');
    return '两条错法都能被上面判据抓到';
  });

  check('h1 源码守卫：画布与导出都 import 这一份，且不许再自带第二套（App.vue 内）', () => {
    const gm = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/GalaxyMap.vue'), 'utf8');
    const app = fs.readFileSync(path.join(ROOT, 'src/renderer/src/App.vue'), 'utf8');
    assert(gm.includes("from '../utils/galaxyLayout'"), 'GalaxyMap 没有 import 共享模块');
    assert(app.includes("from './utils/galaxyLayout'"), 'App.vue（导出侧）没有 import 共享模块');
    for (const bad of ['convexHullForExport', 'getDomainColorForExport', 'function getNodeColor(']) {
      assert(!app.includes(bad), `App.vue 里还留着第二套实现：${bad}`);
    }
    assert(!gm.includes('function convexHull('), 'GalaxyMap 里还留着本地凸包实现');
    return 'ok';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  // `run_tests.py` 的摘要按 `===` 开头的行取（没有这行时它只能记“无输出”，即使全绿也难看懂）
  console.log(`\n=== 星系布局 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('用例自身崩溃：', err);
  process.exit(1);
});
