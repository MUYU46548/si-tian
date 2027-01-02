#!/usr/bin/env node
/**
 * Node 单元测试：城市自带水系 + 原型生成链关键层（2026-12-25 续）
 *
 * 用户口径：“行星底图如果根本没水怎么办？”→ 城市底稿自带江/支流/湖（不靠行星底图）；
 * 同时把原型里的城郭（墙/门/敌台/护城河）、地标大院、郊野、跨江桥一并迁进来。
 * 守：
 *   ① 水系齐全：主江（变宽 ws）+ 5 支流 + 8 湖（湖岸绿带/步道环/水面），确定性，文档合法
 *   ② 街不跨河：lane/main/arterial/river（滨河路）不进江面；highway 允许跨江（配桥）
 *   ③ 城不压水：街区质心不落江面；地标大院不落水；跨江桥两端在岸上、中点在江心
 *   ④ 城郭：1 圈墙（实/断段都有）、4~8 门在墙上、敌台 ≥8、护城河 ≥2 段、水域处断开留水门
 *   ⑤ 地标大院：衙署/文庙/鼓楼/市集 4 座带院墙/屋顶/树的 plan；POI/地名照旧成规模
 *   ⑥ 郊野：田块（含条田）+ 村舍成规模；郊野路进 outer 道路
 *
 * 用法：node scripts/tests/unit/test_city_water.js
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
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

function pickTmpRoot() {
  const cands = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : ''];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-citywater-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());

  const base = { seed: 'aurelia', extent: 300 };
  const doc = D.generateCityDoc(base);
  const L = doc.layers;
  const S = doc.meta.proto.scale;
  const rv = L.water.rivers[0];

  /** 点到主江：返回 {d, half}（按最近采样点的河宽/2） */
  const rd = (pt) => {
    let d = Infinity, bi = 0;
    for (let i = 0; i < rv.pts.length; i++) {
      const dd = Math.hypot(rv.pts[i][0] - pt[0], rv.pts[i][1] - pt[1]);
      if (dd < d) { d = dd; bi = i; }
    }
    return { d, half: rv.ws[bi] / 2, bi };
  };

  check('水系齐全：主江（变宽 ws）+ 支流 + 湖（腰带/步道环/水面）；确定性、文档合法', () => {
    assert(L.water.rivers.length === 1, '应有 1 条主江');
    assert(rv.id === 'river-0' && rv.pts.length >= 100 && rv.ws.length === rv.pts.length, '主江应为 ≥100 点 + 同步河宽数组 ws');
    assert(Math.min(...rv.ws) > 0 && Math.max(...rv.ws) > Math.min(...rv.ws) * 1.2, '主江河宽应沿程变化（原型中段最宽）');
    assert(L.water.tributaries.length === 5, `应有 5 条支流，实际 ${L.water.tributaries.length}`);
    for (const t of L.water.tributaries) {
      assert(Array.isArray(t.pts) && t.pts.length > 30 && t.w1 > t.w0, '支流应为渐宽折线');
    }
    assert(L.water.lakes.length === 8, `应有 8 个湖，实际 ${L.water.lakes.length}`);
    let withBelt = 0;
    for (const lk of L.water.lakes) {
      assert(lk.poly.length >= 24 && lk.ring.length === lk.poly.length, '湖应有水面多边形 + 步道环');
      if (lk.belt) { assert(lk.belt.length === lk.poly.length, '湖岸绿带应与湖面同点数'); withBelt++; }
    }
    assert(withBelt >= 1, '城区湖（urbanAt>0.18）应带湖岸绿带');
    assert(D.validateCityDoc(doc).ok, '带水系的文档应通过 schema 校验');
    const same = JSON.stringify(D.generateCityDoc(base).layers.water) === JSON.stringify(L.water);
    assert(same, '同参数水系应逐字节一致');
    return `主江 ${rv.pts.length} 点（宽 ${Math.min(...rv.ws).toFixed(0)}~${Math.max(...rv.ws).toFixed(0)}m）· 支流 ${L.water.tributaries.length} · 湖 ${L.water.lakes.length}`;
  });

  check('街不跨河：lane/main/arterial/river 道路不进主江水面（highway 跨江由桥负责）', () => {
    let worst = { gap: Infinity };
    for (const r of L.roads) {
      if (r.grade === 'highway' || r.grade === 'outer') continue;
      for (let i = 0; i + 1 < r.pts.length; i++) {
        const a = r.pts[i], b = r.pts[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (2 * S)));
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          const nr = rd([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
          const gap = nr.d - nr.half;
          if (gap < worst.gap) worst = { gap, grade: r.grade, id: r.id };
        }
      }
    }
    assert(worst.gap > 0.5, `道路离江面最近 ${worst.gap.toFixed(2)}m（${worst.id}）应 > 0.5m`);
    return `最近街距江面 +${worst.gap.toFixed(2)}m（${worst.grade}）`;
  });

  check('城不压水 + 跨江桥：街区质心/地标不落江面；桥两端在岸、中点在江心', () => {
    let wetB = 0;
    for (const b of L.blocks) { const nr = rd(b.center); if (nr.d < nr.half) wetB++; }
    assert(wetB === 0, `应有 0 个街区质心落进江面，实际 ${wetB}`);
    for (const m of L.landmarks.filter((x) => x.compound)) {
      const nr = rd([m.x, m.y]);
      assert(nr.d > nr.half, `地标大院 ${m.name} 落进江面`);
    }
    const pair = L.bridges.filter((b) => b.kind === 'pair');
    const cross = L.bridges.filter((b) => b.kind === 'cross');
    assert(pair.length >= 3, `应有 ≥3 座跨江配对桥，实际 ${pair.length}`);
    for (const b of pair) {
      const a = rd(b.a), bb = rd(b.b), mid = rd([(b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2]);
      assert(a.d > a.half && bb.d > bb.half, '桥两端应在岸上');
      assert(mid.d < mid.half + 4 * S, '桥中点应压在江面上');
    }
    assert(cross.length >= 10, `应有 ≥10 座过水桥（支流/湖/护城河/主江），实际 ${cross.length}`);
    for (const b of cross) {
      assert(Array.isArray(b.pts) && b.pts.length >= 2, '过水桥应有 ≥2 点中线');
      assert(['lane', 'main', 'arterial', 'river', 'outer', 'highway'].includes(b.grade), '过水桥应有合法道路等级，实际 ' + b.grade);
    }
    return `街区质心落水 0 · 跨江桥 ${pair.length} 座 · 过水桥 ${cross.length} 座`;
  });

  check('城郭：闭合城墙（实/断段）+ 城门 + 敌台 + 护城河 + 水门；全在 frame 内', () => {
    assert(L.walls.length === 1, '应有 1 圈城郭');
    const W = L.walls[0];
    const hw = doc.frame.w / 2, hh = doc.frame.h / 2;
    assert(W.loop.length >= 24, `城墙环应 ≥24 点，实际 ${W.loop.length}`);
    assert(Math.abs(W.loop.length - W.solid.length) < 2, 'solid 应与环点数对齐');
    const nSolid = W.solid.filter(Boolean).length;
    assert(nSolid > 4 && nSolid < W.solid.length, `墙应有实段也有断口（实 ${nSolid}/${W.solid.length}）`);
    for (const p of W.loop) assert(Math.abs(p[0]) <= hw + 1e-6 && Math.abs(p[1]) <= hh + 1e-6, '城墙点越界');
    assert(W.gates.length >= 4 && W.gates.length <= 8, `城门应 4~8 座，实际 ${W.gates.length}`);
    for (const g of W.gates) {
      assert(Number.isFinite(g.x) && Number.isFinite(g.y) && g.pav && g.pav.w > 0, '城门应有坐标与门楼');
      let dmin = Infinity;
      for (let i = 0; i < W.loop.length; i++) {
        const a = W.loop[i], b = W.loop[(i + 1) % W.loop.length];
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((g.x - a[0]) * dx + (g.y - a[1]) * dy) / L2));
        dmin = Math.min(dmin, Math.hypot(g.x - a[0] - t * dx, g.y - a[1] - t * dy));
      }
      assert(dmin < 1.2, `城门应开在墙上（离墙 ${dmin.toFixed(2)}m）`);
    }
    assert(W.towers.length >= 8, `敌台应 ≥8 座，实际 ${W.towers.length}`);
    assert(W.moat.length >= 2, `护城河应分 ≥2 段（随墙断口），实际 ${W.moat.length}`);
    assert(W.thick > 0.5 && W.moatW > 1, '墙厚/壕宽应为正米数');
    assert(Array.isArray(W.barbicans) && W.barbicans.length >= 1, `砖石城应有 ≥1 座瓮城（月城），实际 ${(W.barbicans || []).length}`);
    for (const bc of W.barbicans) {
      assert(Array.isArray(bc.loop) && bc.loop.length >= 4, '瓮城应有外圈多边形');
      assert(bc.gate && Number.isFinite(bc.gate.x) && Number.isFinite(bc.gate.y) && Array.isArray(bc.gate.dir), '瓮城应有错位外门与朝向');
    }
    return `环 ${W.loop.length} 点（实 ${nSolid}）· 门 ${W.gates.length} · 敌台 ${W.towers.length} · 瓮城 ${W.barbicans.length} · 壕 ${W.moat.length} 段 · 墙厚 ${W.thick.toFixed(1)}m`;
  });

  check('街道细节层：行道树 / 斑马线 / 路口渠化（进口展宽 + 导流岛）', () => {
    const ST = L.street;
    assert(ST && Array.isArray(ST.trees) && ST.trees.length >= 30, `行道树应 ≥30 棵，实际 ${ST && ST.trees ? ST.trees.length : '缺层'}`);
    assert(ST.trees.every((t) => Number.isFinite(t.x) && Number.isFinite(t.y) && t.r > 0), '行道树坐标/半径应为有限正数');
    assert(Array.isArray(ST.crosswalks) && ST.crosswalks.length >= 20, `斑马线应 ≥20 条，实际 ${ST.crosswalks ? ST.crosswalks.length : 0}`);
    assert(ST.channel && Array.isArray(ST.channel.flares) && ST.channel.flares.length >= 20, '路口进口展宽应成规模');
    assert(Array.isArray(ST.channel.islands) && ST.channel.islands.length >= 1, '尖角路口应有导流岛');
    assert(Number.isFinite(doc.meta.stats.junctions) && doc.meta.stats.junctions > 0, '统计应记录路口数');
    return `行道树 ${ST.trees.length} · 斑马线 ${ST.crosswalks.length} · 展宽臂 ${ST.channel.flares.length} · 导流岛 ${ST.channel.islands.length} · 路口 ${doc.meta.stats.junctions}`;
  });

  check('地标大院 + 地点层：4 座主地标带院落 plan（院墙/屋顶/树）；POI/地名成规模且在框内', () => {
    const major = L.landmarks.filter((m) => m.compound);
    assert(major.length === 4, `主地标大院应 4 座，实际 ${major.length}`);
    const names = major.map((m) => m.name).sort().join(',');
    assert(names === ['衙署', '市集', '文庙', '鼓楼'].sort().join(','), '主地标应为 衙署/文庙/市集/鼓楼，实际 ' + names);
    for (const m of major) {
      assert(Array.isArray(m.poly) && m.poly.length === 4, `${m.name} 应有 4 点占地`);
      assert(Array.isArray(m.plan) && m.plan.length >= 8, `${m.name} 应有院墙/屋顶/树 plan`);
      assert(m.plan.some((op) => op.t === 'roof'), `${m.name} plan 应含屋顶`);
      assert(m.plan.some((op) => op.t === 'rect' || op.t === 'plaza'), `${m.name} plan 应含院墙/广场`);
      assert(m.w > 5 && m.d > 5, `${m.name} 占地应为正尺寸（米）`);
    }
    assert(L.landmarks.length === 40, `地标标记应仍 40 个（4 主 + 36 次），实际 ${L.landmarks.length}`);
    assert(L.pois.length >= 300, `POI 应 ≥300，实际 ${L.pois.length}`);
    assert(L.labels.length >= 100, `地名文字应 ≥100，实际 ${L.labels.length}`);
    const half = doc.frame.w / 2;
    for (const m of L.landmarks.concat(L.pois, L.labels)) {
      assert(Math.abs(m.x) <= half + 1 && Math.abs(m.y) <= half + 1, `${m.name || m.text} 越出画幅`);
    }
    return `主地标=${major.map((m) => `${m.name}(${m.plan.length}op)`).join('/')} · 地标 ${L.landmarks.length} · POI ${L.pois.length} · 地名 ${L.labels.length}`;
  });

  check('郊野：田块（含条田）+ 村舍 + 郊野路成规模', () => {
    assert(L.country && Array.isArray(L.country.blocks), '应有郊野层');
    assert(L.country.blocks.length >= 60, `郊野田块应 ≥60，实际 ${L.country.blocks.length}`);
    const strips = L.country.blocks.filter((b) => Array.isArray(b.strips) && b.strips.length > 0).length;
    assert(strips >= 20, `应有条田（crop/paddy/garden），实际 ${strips} 块`);
    assert(L.country.hamlets.length >= 5, `应有村舍聚落 ≥5，实际 ${L.country.hamlets.length}`);
    for (const b of L.country.blocks) assert(Array.isArray(b.poly) && b.poly.length >= 3, '田块应有 ≥3 点');
    const outer = L.roads.filter((r) => r.grade === 'outer').length;
    assert(outer >= 5, `郊野路（outer）应 ≥5 条，实际 ${outer}`);
    return `田块=${L.country.blocks.length}（条田 ${strips}）· 村舍=${L.country.hamlets.length} · 郊野路=${outer}`;
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市水系 + 城郭/地标/郊野：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
