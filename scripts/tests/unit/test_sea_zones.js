#!/usr/bin/env node
/**
 * Node 单元测试：EU4 式海洋分区（2026-12-19，`utils/provinceGen/seaZones.js`）
 *
 * 用户原话：“海面六边形网格是什么？我最终要的是 EU4 式的海洋省份
 *   （对海洋进行分区，分为近海和远海等）。”
 *
 * 判据（纯函数，Node 直接跑）：
 *   u1 海格全覆盖：每个海格恰好属于一个海区；陆格/湖格不归海区
 *   u2 分类是属性（S1=B）：coastal=邻陆 / inland=所在海连通块不贴图幅边 / open=其余；
 *      不再有“按离岸距离切两档”的带（源码里没有 coastalDepth / band）
 *   u3 同档连续：每个海区在 cells 邻接图上是一个连通块（不是散点/六边形格纸）
 *   u4 同 seed 可复现；换 seed 标签必须变；`zoneArea: 0` = 关掉；zoneArea 调大 → 区数变少
 *   u5 geometry：每个海区有闭合环（面积 > 0），图幅边界段补齐（不再开链）
 *   u6 payload：海区写进 terrain（kind:'sea' + seaKind）、id/名字唯一、不进 ownership
 *
 * 用法：node scripts/tests/unit/test_sea_zones.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `seazones-${process.pid}-${Date.now()}`);

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}

const ringAbsArea = (pts) => {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    s += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return Math.abs(s / 2);
};

async function main() {
  // 把 product modules 拷到 TMP（同 test_cell_scenario / make_cells_accept_scene 的口径）：
  // 相对 import 补 `.js`；provinceGen 的 `../xxx` 指到 TMP 根。
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  for (const f of fs.readdirSync(path.join(SRC, 'provinceGen'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'provinceGen', f), path.join(TMP, 'provinceGen', f));
  }
  for (const f of fs.readdirSync(path.join(SRC, 'fmg'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'fmg', f), path.join(TMP, 'fmg', f));
  }
  for (const f of fs.readdirSync(SRC)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, f), path.join(TMP, f));
  }
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g,
    (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixSpec(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(TMP);
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));

  const imp = (rel) => import(pathToFileURL(path.join(TMP, rel)).href);
  const { buildCells } = await imp('provinceGen/cells.js');
  const { buildTerrain } = await imp('provinceGen/terrain.js');
  const { growProvinces } = await imp('provinceGen/provinces.js');
  const { buildProvinceBorders, buildProvinceRings, buildCoastRings } = await imp('provinceGen/borders.js');
  const { provinceAdjacency, growPolities } = await imp('provinceGen/polities.js');
  const { growSeaZones, buildSeaZoneGeometry, SEA_KIND_COASTAL, SEA_KIND_INLAND, SEA_KIND_OPEN } = await imp('provinceGen/seaZones.js');
  const { buildScenarioPayload } = await imp('provinceGen/scenario.js');

  const cells = buildCells({ width: 320, height: 200, spacing: 8, jitter: 0.9, rng: mulberry32(7) });
  const terrain = buildTerrain(cells, { seed: 7, landRatio: 0.45 });
  const provinces = growProvinces(cells, terrain, { count: 40, rng: mulberry32(8) });
  const opts = { zoneArea: 8, provinceCount: provinces.count };
  const sea = growSeaZones(cells, terrain, { ...opts, rng: mulberry32(70) });
  const sea2 = growSeaZones(cells, terrain, { ...opts, rng: mulberry32(70) });

  // 独立算一份海连通块（判 inland 用）与每格是否邻陆（判 coastal 用）——不依赖 seaZones 内部实现
  const comp = new Int32Array(cells.count).fill(-1);
  const compOnBorder = [];
  const W = cells.width, H = cells.height;
  const touchesBorder = (i) => {
    const poly = cells.polys[i] || [];
    for (let k = 0; k < poly.length; k += 2) {
      const x = poly[k], y = poly[k + 1];
      if (Math.abs(x) < 1e-3 || Math.abs(x - W) < 1e-3 || Math.abs(y) < 1e-3 || Math.abs(y - H) < 1e-3) return true;
    }
    return false;
  };
  for (let i = 0; i < cells.count; i++) {
    if (terrain.land[i] === 1 || comp[i] >= 0) continue;
    const id = compOnBorder.length;
    let onB = false;
    const st = [i];
    comp[i] = id;
    while (st.length) {
      const c = st.pop();
      if (touchesBorder(c)) onB = true;
      for (const j of cells.neighbors[c]) {
        if (terrain.land[j] !== 1 && comp[j] < 0) { comp[j] = id; st.push(j); }
      }
    }
    compOnBorder.push(onB);
  }
  const seaCells = [];
  for (let i = 0; i < cells.count; i++) if (terrain.land[i] !== 1) seaCells.push(i);

  check('u1 海格全覆盖：每个海格恰好归一个区；陆格/湖格不归海区', () => {
    assert(sea.count > 0, '没有长出任何海区');
    for (const i of seaCells) assert(sea.labels[i] >= 0 && sea.labels[i] < sea.count, `海格 ${i} 没被分区（label=${sea.labels[i]}）`);
    for (let i = 0; i < cells.count; i++) {
      if (terrain.land[i] === 1) assert(sea.labels[i] === -1, `陆格 ${i} 被分进了海区 ${sea.labels[i]}`);
    }
    return `${seaCells.length} 海格 → ${sea.count} 区（近海 ${sea.stats.coastalZones} / 内海 ${sea.stats.inlandZones} / 远海 ${sea.stats.openZones}）`;
  });

  check('u2 三分类是属性（S1=B）：coastal=邻陆 / inland=海块不贴图幅边 / open=其余；不再分带', () => {
    assert(sea.stats.coastalZones > 0, '没有近海区（海面全是远海？）');
    assert(!/coastalDepth|SEA_KIND_DEEP/.test(fs.readFileSync(path.join(TMP, 'provinceGen', 'seaZones.js'), 'utf8')),
      'seaZones.js 里还残留 coastalDepth / deep 分带口径');
    // 2026-12-19：随机地形 fixture 的海拓扑会随 terrain 改动变（可能全是近海）→ 三分类规则另用合成小图钉死
    // 7×5 格：上两排是海（第 1 排贴陆 = coastal、第 0 排不贴陆且贴图幅边 = open），
    // 第 3 行中间 3 格被陆地围住（不贴图幅边 = inland）。
    {
      const cols = 7, rows = 5, sp = 10, SW = cols * sp, SH = rows * sp, n = cols * rows;
      const points = new Float64Array(n * 2), centroid = new Float64Array(n * 2), area = new Float64Array(n);
      const polys = new Array(n), neighbors = new Array(n);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c, x = c * sp, y = r * sp;
          points[i * 2] = x + sp / 2; points[i * 2 + 1] = y + sp / 2;
          centroid[i * 2] = x + sp / 2; centroid[i * 2 + 1] = y + sp / 2;
          area[i] = sp * sp;
          polys[i] = Float64Array.from([x, y, x + sp, y, x + sp, y + sp, x, y + sp]);
          const nb = [];
          if (c > 0) nb.push(i - 1);
          if (c < cols - 1) nb.push(i + 1);
          if (r > 0) nb.push(i - cols);
          if (r < rows - 1) nb.push(i + cols);
          neighbors[i] = nb;
        }
      }
      const land = new Uint8Array(n), lake = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const r = Math.floor(i / cols), c = i % cols;
        const isSea = r < 2 || (r === 3 && c >= 2 && c <= 4);
        land[i] = isSea ? 0 : 1;
      }
      const sCells = { count: n, width: SW, height: SH, spacing: sp, points, centroid, area, polys, neighbors };
      const sSea = growSeaZones(sCells, { land, lake }, { zoneArea: 0.001, provinceCount: 1, rng: mulberry32(9) });
      const kindsByCell = new Map();
      for (let i = 0; i < n; i++) if (land[i] !== 1) kindsByCell.set(i, sSea.kinds[sSea.labels[i]]);
      const row0 = [0, 1, 2, 3, 4, 5, 6].map((c) => kindsByCell.get(c));
      const row1 = [7, 8, 9, 10, 11, 12, 13].map((c) => kindsByCell.get(c));
      const lakeCells = [3 * cols + 2, 3 * cols + 3, 3 * cols + 4].map((i) => kindsByCell.get(i));
      assert(row0.every((k) => k === SEA_KIND_OPEN), `合成图：不贴陆且贴图幅边的海应为 open，实际 ${JSON.stringify(row0)}`);
      assert(row1.every((k) => k === SEA_KIND_COASTAL), `合成图：贴陆的海应为 coastal，实际 ${JSON.stringify(row1)}`);
      assert(lakeCells.every((k) => k === SEA_KIND_INLAND), `合成图：被陆围住（不贴图幅边）的海应为 inland，实际 ${JSON.stringify(lakeCells)}`);
    }
    const zoneTouchesLand = new Uint8Array(sea.count);
    const zoneComp = new Int32Array(sea.count).fill(-1);
    for (const i of seaCells) {
      const lab = sea.labels[i];
      if (zoneComp[lab] < 0) zoneComp[lab] = comp[i];
      else assert(zoneComp[lab] === comp[i], `海区 ${lab} 跨了两个海连通块`);
      for (const j of cells.neighbors[i]) {
        if (terrain.land[j] === 1 && terrain.lake[j] !== 1) zoneTouchesLand[lab] = 1;
      }
    }
    let coastal = 0, inland = 0, open = 0;
    for (let k = 0; k < sea.count; k++) {
      const want = !compOnBorder[zoneComp[k]] ? SEA_KIND_INLAND
        : (zoneTouchesLand[k] ? SEA_KIND_COASTAL : SEA_KIND_OPEN);
      assert(sea.kinds[k] === want, `海区 ${k} 分类不对：${sea.kinds[k]}（按邻陆/贴边规则应为 ${want}）`);
      if (sea.kinds[k] === SEA_KIND_COASTAL) coastal++;
      else if (sea.kinds[k] === SEA_KIND_INLAND) inland++;
      else open++;
    }
    return `属性：近海 ${coastal} / 内海 ${inland} / 远海 ${open}；无按离岸距离分带`;
  });

  check('u3 同档连续：每个海区在邻接图上是一个连通块', () => {
    const seen = new Int32Array(sea.count);
    const byZone = Array.from({ length: sea.count }, () => 0);
    for (const i of seaCells) byZone[sea.labels[i]]++;
    for (let k = 0; k < sea.count; k++) {
      if (!byZone[k]) continue;
      let start = -1;
      for (const i of seaCells) if (sea.labels[i] === k) { start = i; break; }
      let reach = 0;
      const stack = [start];
      seen[k]++;
      const vis = new Set([start]);
      while (stack.length) {
        const c = stack.pop();
        reach++;
        for (const j of cells.neighbors[c]) {
          if (sea.labels[j] !== k || vis.has(j)) continue;
          vis.add(j);
          stack.push(j);
        }
      }
      assert(reach === byZone[k], `海区 ${k} 不连通：${reach}/${byZone[k]} 格`);
    }
    return `${sea.count} 区全部连通`;
  });

  check('u4 可复现 / 可调 / 可关：同 seed 一致；换 seed 变；zoneArea=0 不长；zoneArea 调大→区数变少', () => {
    let same = true;
    for (let i = 0; i < cells.count; i++) if (sea.labels[i] !== sea2.labels[i]) { same = false; break; }
    assert(same, '同 seed 两次海区标签不同（不可复现）');
    const diff = growSeaZones(cells, terrain, { ...opts, rng: mulberry32(71) });
    let changed = 0;
    for (let i = 0; i < cells.count; i++) if (diff.labels[i] !== sea.labels[i]) changed++;
    assert(changed > 0, '换了 seed 海区标签完全不变（rng 没接进去）');
    const off = growSeaZones(cells, terrain, { ...opts, zoneArea: 0, rng: mulberry32(70) });
    assert(off.count === 0, `zoneArea=0 仍长出 ${off.count} 个区`);
    for (const i of seaCells) assert(off.labels[i] === -1, 'zoneArea=0 时仍有海格被标区');
    const many = growSeaZones(cells, terrain, { ...opts, zoneArea: 3, rng: mulberry32(70) });
    const few = growSeaZones(cells, terrain, { ...opts, zoneArea: 30, rng: mulberry32(70) });
    assert(many.count > few.count, `zoneArea 调大但区数没变少：${many.count} → ${few.count}`);
    return `same ✓ / diff ${changed} 格 / off ✓ / zoneArea 3→30: ${many.count}→${few.count} 区`;
  });

  check('u7 接线：产品生成器用 genParam 透传两个海区参数（不是写死）', () => {
    const f = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodataModules', 'scenarioEditing.js');
    const src = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    assert(/genParam\(opts, 'seaZoneArea'\)/.test(src), 'seaZoneArea 没有经 genParam 透传');
    assert(/genParam\(opts, 'seaBorderStraight'\)/.test(src), 'seaBorderStraight 没有经 genParam 透传');
    assert(!/seaCoastalDepth/.test(src), 'scenarioEditing.js 里还残留分带参数 seaCoastalDepth');
    assert(/growSeaZones\(cells, terrain, \{/.test(src), '生成链路没调 growSeaZones');
    assert(/buildSeaZoneGeometry\(cells, sea,/.test(src), '生成链路没调 buildSeaZoneGeometry');
    assert(/innerRdpEps/.test(src), 'buildSeaZoneGeometry 没传 innerRdpEps（海-海分界直线化没接线）');
    return 'genParam(seaZoneArea/seaBorderStraight) → growSeaZones → buildSeaZoneGeometry（无 coastalDepth）';
  });

  check('u5 geometry：海区环闭合、面积>0、图幅边界段补齐', () => {
    const geo = buildSeaZoneGeometry(cells, sea, { smoothIters: 1 });
    assert(geo.rings && Array.isArray(geo.rings.rings), '没有 rings 输出');
    let ringsN = 0, zero = 0;
    for (let k = 0; k < sea.count; k++) {
      const rs = geo.rings.rings[k] || [];
      assert(rs.length > 0, `海区 ${k} 没有环（区里有 ${sea.sizes[k]} 格）`);
      ringsN += rs.length;
      for (const r of rs) {
        assert(r.length >= 3, `海区 ${k} 有 ${r.length} 点的退化环`);
        if (!(ringAbsArea(r) > 0)) zero++;
      }
    }
    assert(zero === 0, `有 ${zero} 个面积为 0 的海区环`);
    assert(geo.rings.stats.openRings === 0, `海区环有 ${geo.rings.stats.openRings} 条开链（图幅边界段没补齐？）`);
    return `${sea.count} 区 / ${ringsN} 环 / openRings=0`;
  });

  check('u6 payload：海区写进 terrain（sea + seaKind）、不进 ownership', () => {
    const borders = buildProvinceBorders(cells, provinces.labels, { smoothIters: 1 });
    const rings = buildProvinceRings(cells, provinces.labels, borders);
    const coastRings = buildCoastRings(cells, provinces.labels, { smoothIters: 1 });
    const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
    const polities = growPolities(padj, { count: 6, rng: mulberry32(9) });
    const geo = buildSeaZoneGeometry(cells, sea, { smoothIters: 1 });
    const payload = buildScenarioPayload({
      cells, terrain, provinces, polities, rings, coastRings,
      sea, seaRings: geo.rings,
      provinceNameOf: (i) => `省${i}`,
      polityNameOf: (k) => `国${k}`,
      colorOfProvince: () => '#887766',
      colorOfPolity: () => '#aa5544',
      seaNameOf: (k) => `海${k}`,
    });
    const landProvs = payload.terrain.filter((p) => p.kind === 'land');
    const seaProvs = payload.terrain.filter((p) => p.kind === 'sea');
    assert(landProvs.length > 0, '陆地省丢了');
    assert(seaProvs.length > 0, 'payload 里没有 sea 省对象');
    assert(seaProvs.length <= sea.count, `sea 省数 ${seaProvs.length} > 海区数 ${sea.count}`);
    const ids = new Set(payload.terrain.map((p) => p.id));
    for (const p of seaProvs) {
      assert(/^cellsea_\d+$/.test(p.id), `海区 id 形状不对：${p.id}`);
      assert(p.seaKind === 'coastal' || p.seaKind === 'inland' || p.seaKind === 'open', `海区 ${p.id} seaKind=${p.seaKind}`);
      assert(p.name && p.name.length > 0, `海区 ${p.id} 没名字`);
      assert(p.points.length >= 3, `海区 ${p.id} 环点太少`);
      let mainArea = ringAbsArea(p.points);
      for (const r of p.extraRings || []) {
        assert(ringAbsArea(r.points) <= mainArea + 1e-6, `海区 ${p.id} 外环不是最大环（洞排到主环前面了）`);
      }
    }
    assert(ids.size === payload.terrain.length, 'terrain id 有重复');
    const ownKeys = Object.keys(payload.ownership);
    for (const p of seaProvs) assert(!ownKeys.includes(p.id), `海区 ${p.id} 被写进了 ownership`);
    const metaSea = payload.meta.seaZones;
    assert(metaSea && metaSea.total === seaProvs.length, `meta.seaZones.total=${metaSea && metaSea.total} 与 sea 省数 ${seaProvs.length} 不符`);
    assert(metaSea.coastal + metaSea.inland + metaSea.open === metaSea.total,
      `meta.seaZones 三分类和不等于总数：${JSON.stringify(metaSea)}`);
    return `陆 ${landProvs.length} + 海 ${seaProvs.length}（近海 ${metaSea.coastal} / 内海 ${metaSea.inland} / 远海 ${metaSea.open}）· 归属无海区`;
  });

  check('u8 海-海分界直线化（EU4 平直多边形）：只简化内部界、海岸链原样、退化有兜底', () => {
    const plain = buildSeaZoneGeometry(cells, sea, { smoothIters: 1 });
    const straight = buildSeaZoneGeometry(cells, sea, { smoothIters: 1, innerRdpEps: cells.spacing * 1.25 });
    const SP = cells.spacing;
    const chainKind = (borders, ch) => {
      let inner = true, coast = false, frame = false;
      for (const si of ch.segs) {
        const e = borders.edges[si];
        if (!e) return 'other';
        if (e.frame) { frame = true; inner = false; }
        else if (e.la < 0 || e.lb < 0) { coast = true; inner = false; }
      }
      const hasInner = ch.segs.some((si) => {
        const e = borders.edges[si];
        return e && !e.frame && e.la >= 0 && e.lb >= 0;
      });
      if (hasInner && !inner) return 'innerMixed';
      return inner ? 'inner' : (frame && !coast ? 'frame' : (coast && !frame ? 'coast' : 'mixed'));
    };
    const sum = (geo, kind) => {
      let pts = 0, len = 0, mixed = 0;
      for (const ch of geo.borders.chains) {
        const k = chainKind(geo.borders, ch);
        if (k === 'innerMixed') mixed++;
        if (k !== kind) continue;
        pts += ch.points.length;
        for (let i = 1; i < ch.points.length; i++) {
          len += Math.hypot(ch.points[i].x - ch.points[i - 1].x, ch.points[i].y - ch.points[i - 1].y);
        }
      }
      return { pts, len, mixed };
    };
    const pInner = sum(plain, 'inner');
    const sInner = sum(straight, 'inner');
    const pCoast = sum(plain, 'coast');
    const sCoast = sum(straight, 'coast');
    // 1) 链不混内/岸边：直线化只可能作用在纯内部界链上
    assert(sInner.mixed === 0 && sCoast.mixed === 0,
      `有链混了内部界与海岸边（innerMixed=${sInner.mixed + sCoast.mixed}）——海岸链会被一起改形`);
    // 2) 内部界顶点/点数显著减少（同一条界更直、更少折点）
    assert(sInner.pts < pInner.pts * 0.75,
      `海-海内部界没变直：points ${pInner.pts} → ${sInner.pts}`);
    // 3) 海岸链几何一个点都不动（与陆地省环同源）
    assert(sCoast.pts === pCoast.pts && Math.abs(sCoast.len - pCoast.len) < 1e-6,
      `海岸链被直线化改到了：pts ${pCoast.pts} → ${sCoast.pts} / len ${pCoast.len.toFixed(3)} → ${sCoast.len.toFixed(3)}`);
    // 4) 每个海区仍有闭合环；极大容差下退化时兜底降容差（不丢区、不出 <3 点环）
    const extreme = buildSeaZoneGeometry(cells, sea, { smoothIters: 1, innerRdpEps: SP * 1000 });
    for (const [tag, geo] of [['straight', straight], ['extreme', extreme]]) {
      for (let k = 0; k < sea.count; k++) {
        const rs = (geo.rings.rings[k] || []).filter((r) => Array.isArray(r) && r.length >= 3);
        assert(rs.length > 0, `${tag} 下海区 ${k} 无有效环（退化区被丢了）`);
        let bestA = 0;
        for (const r of rs) if (ringAbsArea(r) > bestA) bestA = ringAbsArea(r);
        assert(bestA > 0, `${tag} 下海区 ${k} 面积为 0`);
      }
    }
    const minVert = Math.min(...straight.rings.rings.filter((rs) => rs && rs.length).map((rs) => rs[0].length));
    return `内部界点 ${pInner.pts} → ${sInner.pts}（平均段长 ${(pInner.len / Math.max(1, pInner.pts)).toFixed(1)} → ${(sInner.len / Math.max(1, sInner.pts)).toFixed(1)}）；海岸链 ${pCoast.pts} 点原样；极端容差 ${sea.count} 区不丢，最短环 ${minVert} 点`;
  });

  check('u9 图幅边有内凹顶点：外边界按格多边形补全，链不混两个区、环闭合（2026-12-21）', () => {
    const synCells = {
      count: 2, width: 10, height: 10, spacing: 10,
      centroid: Float64Array.from([2.5, 5, 7.5, 5]),
      points: Float64Array.from([2.5, 5, 7.5, 5]),
      area: Float64Array.from([50, 50]),
      neighbors: [[1], [0]],
      polys: [
        Float64Array.from([0, 0, 4.5, 0, 5, 0.5, 5, 10, 0, 10]),
        Float64Array.from([5, 0.5, 5.5, 0, 10, 0, 10, 10, 5, 10]),
      ],
      segments: Float64Array.from([5, 0.5, 5, 10, 0, 1]),
    };
    const labels = Int32Array.from([0, 1]);
    const b = buildProvinceBorders(synCells, labels, { smoothIters: 0 });
    // 每条链的每条边两侧标签一致（旧法：图幅缺口桥段用 cur.cell 标号，会拼出 [46,5] 混合链）
    let mixed = 0;
    for (const ch of b.chains) {
      for (const si of ch.segs) {
        const e = b.edges[si];
        if (e.la !== b.edges[ch.segs[0]].la || e.lb !== b.edges[ch.segs[0]].lb) mixed++;
      }
    }
    assert(mixed === 0, `有 ${mixed} 条链内混了两个区的标签（buildProvinceRings 会漏环）`);
    const r = buildProvinceRings(synCells, labels, b);
    assert(r.stats.openRings === 0, `内凹图幅边下有 ${r.stats.openRings} 条开链`);
    for (let k = 0; k < 2; k++) {
      const rs = (r.rings[k] || []).filter((q) => q.length >= 3);
      assert(rs.length > 0, `区 ${k} 没拼出环`);
      const maxA = Math.max(...rs.map((q) => ringAbsArea(q)));
      assert(maxA > 40, `区 ${k} 环面积 ${maxA.toFixed(1)} 远小于格面积 50（外边界缺一段）`);
    }
    return `2 区环闭合（面积 ${r.rings.map((rs) => Math.max(...rs.map((q) => ringAbsArea(q))).toFixed(1)).join(' / ')}）；链无混标签（${b.chains.length} 链）`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 海洋分区 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('用例自身崩溃：', err && err.stack ? err.stack : err); process.exit(1); });
