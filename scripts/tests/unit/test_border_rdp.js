#!/usr/bin/env node
/**
 * Node 单元测试：省界/海区线「链级 RDP」不许把共边拆断（2026-12-19）
 *
 * 背景（用户 12-19 问：「海区的分界线是否有问题？会不会突然莫名其妙断掉？」）：
 *   验收夹具 `make_cells_accept_scene.mjs` 原来对**每个省环各自** simplifyRing(RDP) →
 *   相邻两省对同一条共边按不同锚点简化 → 点列不再逐位相同 → `buildEdgeIndex` 认不出共边
 *   → 政治档海区线/省界出现大量断头（实测 1600×1000 场景：1227 条海区共边里 205 处悬空端）。
 *   修法：简化放到**链级**（borders.js#simplifyChain —— 一条共边链只简化一次，两侧拿同一份点）。
 *
 * 判据：
 *   r1 simplifyChain：开链保留两端、共线中段被削；闭链首尾重合且不塌成 <3 点；eps=0 原样
 *   r2 链级 RDP 后：省界/海区共边仍被 buildEdgeIndex 认出来（海区共边 > 0），
 *      海区边图里**没有开海悬空端**（端点要么在图幅边 1u 内、要么在海岸 3u 内）
 *   r3 反例探针：同一个场景若按“逐环 RDP”简化 → 开海悬空端必须 > 0（证明 r2 判据有判别力）
 *   r4 源码闸门：borders.js 有链级 simplifyChain + rdpEps 接线；验收夹具只用链级 rdpEps，
 *      不再逐环 simplifyRing；seaZones 把 rdpEps 传给 buildProvinceBorders
 *
 * 用法：node scripts/tests/unit/test_border_rdp.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `borderrdp-${process.pid}-${Date.now()}`);

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.stack) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return { next() { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
}

async function main() {
  fs.mkdirSync(path.join(TMP, 'utils', 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'utils', 'fmg'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'scenario'), { recursive: true });
  for (const f of fs.readdirSync(path.join(SRC, 'provinceGen'))) {
    if (f.endsWith('.js')) {
      fs.copyFileSync(path.join(SRC, 'provinceGen', f), path.join(TMP, 'utils', 'provinceGen', f));
    }
  }
  for (const f of fs.readdirSync(path.join(SRC, 'fmg'))) {
    if (f.endsWith('.js')) {
      fs.copyFileSync(path.join(SRC, 'fmg', f), path.join(TMP, 'fmg', f));
      fs.copyFileSync(path.join(SRC, 'fmg', f), path.join(TMP, 'utils', 'fmg', f));
    }
  }
  for (const f of fs.readdirSync(SRC)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, f), path.join(TMP, 'utils', f));
  }
  for (const f of fs.readdirSync(path.join(ROOT, 'src/renderer/src/scenario'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(ROOT, 'src/renderer/src/scenario', f), path.join(TMP, 'scenario', f));
  }
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g, (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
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
  const { buildCells } = await imp('utils/provinceGen/cells.js');
  const { buildTerrain } = await imp('utils/provinceGen/terrain.js');
  const { growProvinces } = await imp('utils/provinceGen/provinces.js');
  const B = await imp('utils/provinceGen/borders.js');
  const { growSeaZones, buildSeaZoneGeometry } = await imp('utils/provinceGen/seaZones.js');
  const { provinceAdjacency, growPolities } = await imp('utils/provinceGen/polities.js');
  const { buildScenarioPayload } = await imp('utils/provinceGen/scenario.js');
  const VS = await imp('utils/vertexSharing.js');
  const PE = await imp('utils/provinceBorderEdges.js');

  const W = 1600, H = 1000, SP = 24, SEED = 7, LAND = 0.45;
  const cells = buildCells({ width: W, height: H, spacing: SP, jitter: 0.9, rng: mulberry32(SEED) });
  const terrain = buildTerrain(cells, { seed: SEED, landRatio: LAND });
  const provinces = growProvinces(cells, terrain, { count: 60, rng: mulberry32(SEED + 1) });
  const sea = growSeaZones(cells, terrain, { zoneArea: 8, provinceCount: provinces.count, rng: mulberry32(SEED + 5) });
  const borders = B.buildProvinceBorders(cells, provinces.labels, { smoothIters: 1, rdpEps: 1.5 });
  const rings = B.buildProvinceRings(cells, provinces.labels, borders);
  const coastRings = B.buildCoastRings(cells, provinces.labels, { smoothIters: 1, rdpEps: 1.5 });
  const seaGeo = buildSeaZoneGeometry(cells, sea, { smoothIters: 1, rdpEps: 1.5 });
  const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
  const polities = growPolities(padj, { count: 6, rng: mulberry32(SEED + 2) });
  const basePayload = buildScenarioPayload({
    cells, terrain, provinces, polities, rings, coastRings, sea, seaRings: seaGeo.rings,
    mapScope: 1,
    provinceNameOf: (i) => `省${i}`, polityNameOf: (k) => `国${k}`, seaNameOf: (k) => `海${k}`,
    colorOfProvince: () => '#887766', colorOfPolity: () => '#aa5544',
  });

  const Q = 1e-3;
  const key = (p) => `${Math.round(p.x / Q)}|${Math.round(p.y / Q)}`;
  const distToLand = (p, segs) => {
    let best = Infinity;
    for (const s of segs) {
      const ax = s[0], ay = s[1], bx = s[2], by = s[3];
      const dx = bx - ax, dy = by - ay;
      const L = dx * dx + dy * dy;
      let t = L > 0 ? ((p.x - ax) * dx + (p.y - ay) * dy) / L : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy));
      if (d < best) best = d;
    }
    return best;
  };
  const landSegs = (terr) => {
    const out = [];
    for (const prov of terr) {
      if (!prov || prov.kind === 'sea') continue;
      const rs = [prov.points, ...(prov.extraRings || []).map((r) => r.points || r)];
      for (const pts of rs) {
        if (!Array.isArray(pts) || pts.length < 3) continue;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          out.push([a.x, a.y, b.x, b.y]);
        }
      }
    }
    return out;
  };
  const seaBorderStats = (terr) => {
    const index = VS.renderEdgeIndexFor(terr);
    const seaEdges = PE.pickProvinceBorderEdges(index, terr, { seaOnly: true });
    const deg = new Map(); const nodes = new Map();
    for (const e of seaEdges) for (const p of [e.a, e.b]) { const k = key(p); deg.set(k, (deg.get(k) || 0) + 1); nodes.set(k, p); }
    const segs = landSegs(terr);
    let frame = 0, coast = 0, open = 0; const openPts = [];
    for (const [k, n] of deg) {
      if (n !== 1) continue;
      const p = nodes.get(k);
      // 2026-12-23：外边界按格多边形补全（borders.js withMapBoundarySegments，2026-12-21），
      // 边界格的凹顶点可以离图幅直线 1~2.5u（实测 1.2u）；“在图幅边上”按外边界顶点判定，不再只认 y=0 线。
      if (Math.abs(p.x) <= 2.5 || Math.abs(p.x - W) <= 2.5 || Math.abs(p.y) <= 2.5 || Math.abs(p.y - H) <= 2.5) { frame++; continue; }
      // 海岸端点允许 ≤4u：陆地省与海区各自按链平滑/RDP，海岸链的分段点不同 → 最大差
      // 实测产品（无 RDP）1.23u、链级 RDP eps=1.5 下 3.7u；超过 4u 才算“开海断头”。
      if (distToLand(p, segs) <= 4) { coast++; continue; }
      open++;
      if (openPts.length < 8) openPts.push([+p.x.toFixed(1), +p.y.toFixed(1), +distToLand(p, segs).toFixed(1)]);
    }
    let landShared = 0;
    for (const e of index.values()) {
      if (!e || !Array.isArray(e.provs) || e.provs.length < 2) continue;
      let allLand = true;
      for (const pi of e.provs) { const p = terr[pi]; if (!p || p.kind === 'sea') { allLand = false; break; } }
      if (allLand) landShared++;
    }
    return { seaEdges: seaEdges.length, frame, coast, open, openPts, landShared };
  };

  // 逐环 RDP（旧口径，用于反例探针）
  const rdpClosed = (ring, eps) => {
    if (!ring || ring.length < 4) return ring;
    const pts = ring.concat([ring[0]]);
    const n = pts.length;
    const keep = new Uint8Array(n); keep[0] = 1; keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      if (b <= a + 1) continue;
      const A = pts[a], C = pts[b]; const dx = C.x - A.x, dy = C.y - A.y; const den = dx * dx + dy * dy;
      let md = -1, idx = -1;
      for (let i = a + 1; i < b; i++) {
        const P = pts[i];
        let d2;
        if (den < 1e-12) d2 = (P.x - A.x) ** 2 + (P.y - A.y) ** 2;
        else { const t = Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / den)); d2 = (P.x - (A.x + t * dx)) ** 2 + (P.y - (A.y + t * dy)) ** 2; }
        if (d2 > md) { md = d2; idx = i; }
      }
      if (idx > 0 && md > eps * eps) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
    }
    const out = []; for (let i = 0; i < n - 1; i++) if (keep[i]) out.push(pts[i]);
    return out.length >= 3 ? out : ring;
  };
  const breakByPerRing = (terr) => {
    const simp = (pts) => rdpClosed(pts, 1.5);
    return terr.map((p) => {
      const q = { ...p };
      if (Array.isArray(q.points)) q.points = simp(q.points);
      if (Array.isArray(q.extraRings)) q.extraRings = q.extraRings.map((r) => ({ ...r, points: simp(r.points || r) }));
      return q;
    });
  };

  check('r1 simplifyChain：开链保两端削共线；闭链保持闭合；eps=0 原样', () => {
    const open = [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }];
    const so = B.simplifyChain(open, false, 1);
    assert(so.length === 2 && so[0] === open[0] && so[1] === open[2], `开链共线应削到 2 点（首尾保留），实际 ${so.length}`);
    const ring = [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }, { x: 5, y: -5 }];
    const sr = B.simplifyChain(ring, true, 1);
    assert(sr.length >= 3, `闭链被塌成 ${sr.length} 点`);
    const a = sr[0], z = sr[sr.length - 1];
    assert(!(Math.abs(a.x - z.x) < 1e-9 && Math.abs(a.y - z.y) < 1e-9), '闭链结果不应带重复尾点');
    const same = B.simplifyChain(ring, true, 0);
    assert(same === ring, 'eps=0 应原样返回（不复制/不改）');
    return `open→${so.length} 点 · ring→${sr.length} 点 · eps0 原样`;
  });

  check('r2 链级 RDP 后共边仍认得、海区线没有开海悬空端', () => {
    const s = seaBorderStats(basePayload.terrain);
    assert(s.seaEdges > 0, '链级 RDP 后一条海区共边都认不出（共边被拆断了）');
    assert(s.landShared > 0, '链级 RDP 后一条陆地共边都认不出');
    assert(s.open === 0, `海区边图里有 ${s.open} 处开海悬空端（海区线会突然断掉）：${JSON.stringify(s.openPts)}`);
    return `seaEdges=${s.seaEdges} · d1 图幅边=${s.frame} 海岸=${s.coast} 开海=${s.open} · landShared=${s.landShared}`;
  });

  check('r3 反例探针：逐环 RDP（旧口径）必须把共边拆断（open > 0）', () => {
    const broken = breakByPerRing(basePayload.terrain);
    const s = seaBorderStats(broken);
    assert(s.open > 0, '逐环 RDP 竟然没有产生悬空端 —— 判据没判别力或 fixture 不具代表性');
    return `逐环 RDP：seaEdges=${s.seaEdges} 开海悬空端=${s.open}（链级=0）`;
  });

  check('r4 源码闸门：链级 simplifyChain + rdpEps 接线；夹具不再逐环简化', () => {
    const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
    const borders = rd('src/renderer/src/utils/provinceGen/borders.js');
    assert(/export function simplifyChain\(/.test(borders), 'borders.js 缺 simplifyChain');
    assert(/rdpEps: o\.rdpEps|const rdpEps = Number\.isFinite\(o\.rdpEps\)/.test(borders), 'borders.js 没读 rdpEps');
    assert(/simplifyChain\(smoothed, ch\.closed, chRdp\)/.test(borders), 'buildProvinceBorders 没对链做 simplifyChain');
    assert(/simplifyChain\(pts, ch\.closed, rdpEps\)/.test(borders), 'buildCoastRings 没对链做 simplifyChain');
    const sea = rd('src/renderer/src/utils/provinceGen/seaZones.js');
    assert(/rdpEps/.test(sea) && /buildProvinceBorders\(cells, sea\.labels, opts\)/.test(sea)
      && /innerRdpEps/.test(sea) && /innerSmoothIters: 0/.test(sea),
      'seaZones.buildSeaZoneGeometry 没把 rdpEps 传给 buildProvinceBorders');
    const tool = rd('scripts/tests/tools/make_cells_accept_scene.mjs');
    assert(!/simplifyRing\(/.test(tool) && !/function rdp\(/.test(tool), '验收夹具还在用逐环 simplifyRing/rdp（共边会被拆断）');
    assert(/buildProvinceBorders\(cells, provinces\.labels, \{ smoothIters: SMOOTH, rdpEps: RDP_EPS \}\)/.test(tool), '夹具没把 rdpEps 传给 buildProvinceBorders');
    assert(/buildCoastRings\(cells, provinces\.labels, \{ smoothIters: SMOOTH, rdpEps: RDP_EPS \}\)/.test(tool), '夹具没把 rdpEps 传给 buildCoastRings');
    assert(/buildSeaZoneGeometry\(cells, sea, \{/.test(tool) && /innerRdpEps: SPACING \* SEA_STRAIGHT/.test(tool),
      '夹具没把 rdpEps/innerRdpEps 传给 buildSeaZoneGeometry');
    return 'borders×4 / seaZones / 夹具×3（无逐环 RDP）';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 链级 RDP 共边 ${results.length - failed.length}/${results.length} 通过 ===`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('用例自身崩溃：', e && e.stack ? e.stack : e); process.exit(1); });
