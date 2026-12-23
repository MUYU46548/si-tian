#!/usr/bin/env node
// scripts/migrate-water-geometry.mjs — 旧项目数据对齐“水域几何只许一份”（2026-12-15）
//
// 背景：2026-12-14/15 起的修复（渲染/落库两道筛、浮雕掩膜=省填色环、生成器孤岛补省）只对
// **新生成**生效；老项目里还留着三类与现口径不一致的数据：
//   ① 河：整条落在水里（`river_gen_818`）、或中段横穿水面 → 渲染层已挡，但数据里还在；
//   ② 高度图 land（h ≥ shoreline）却没有任何省覆盖的格（`验收-20261205.sitian`: 114 格 / 3 个孤岛）
//      → 政治档看是海、地形档看是陆，各档打架；
//   ③ 项目里存的 `reliefCache` 是旧口径（key 形如 `…|m1`，新口径 `…|m1f`/`…|m1u`）→ 已失效；
//      留着只是占体积（开图时 key 不匹配本来就会重烘）。这里直接删掉，让它重烘。
//
// 口径（与产品代码同一份实现，不另写）：
//   河   = `utils/coastline.js` 的 `buildLandMask` / `clipPolylineToCoast` / `splitPolylineAtWater`，
//          阈值与 `utils/fmg/rivers.js#toStoredRivers` 一致（minRun 3、回缩 `MOUTH_PULLBACK`、坐标 2 位小数）；
//   陆   = 省并集（`buildLandMask`）—— 高度图里“有陆无主”的格改成海格高度（`shoreline - 8`，与生成器海格同高）；
//   海   = 其余。不改省几何、不改名字/归属、不动河宽。
//
// 用法：
//   node scripts/migrate-water-geometry.mjs --project <x.sitian>            # dry-run（只读）
//   node scripts/migrate-water-geometry.mjs --project <x.sitian> --apply    # 写回（先备份，再校验）
// ⚠️ --apply 前请先在司天里关掉该项目（文件正被打开时会被覆盖回去）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildLandMask, clipPolylineToCoast, splitPolylineAtWater,
  MOUTH_OVERSHOOT, MOUTH_PULLBACK,
} from '../src/renderer/src/utils/coastline.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const MID_WATER_MIN_RUN = 1;     // 与 utils/fmg/rivers.js / features.js 的默认一致（2026-12-23：3→1）
const Q = 2;                     // 小数位（与 toStoredRivers 的 round=2 一致）

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return (v && !v.startsWith('--')) ? v : true;
}

const q = (v) => Math.round(Number(v) * 100) / 100;

function migrateMap(bm, log) {
  const st = { riversBefore: 0, riversAfter: 0, dropped: 0, splitPieces: 0, trimmed: 0, seaCells: 0, lakes: 0 };
  const terrain = Array.isArray(bm.terrain) ? bm.terrain : [];
  const hm = bm.heightmap;
  if (!terrain.length || !hm || !Array.isArray(hm.h)) { log('  跳过（没有 terrain 或 heightmap）'); return st; }

  const mask = buildLandMask(terrain);
  const isLand = mask ? mask.lookup : null;
  if (!isLand) { log('  跳过（掩膜建不出来）'); return st; }

  // ── ① 河 ──────────────────────────────────────────────────────────────
  const src = Array.isArray(bm.rivers) ? bm.rivers : [];
  st.riversBefore = src.length;
  const out = [];
  for (const r of src) {
    const pts = Array.isArray(r.points) ? r.points : [];
    if (pts.length < 2) { st.dropped++; continue; }
    const clip = clipPolylineToCoast(pts, isLand, { keepOvershoot: MOUTH_OVERSHOOT, pullBack: MOUTH_PULLBACK });
    if (clip.dropped) { st.dropped++; continue; }
    if (clip.trimmed) st.trimmed++;
    const base = clip.points;
    const parts = splitPolylineAtWater(base, isLand, { minRun: MID_WATER_MIN_RUN, pullBack: MOUTH_PULLBACK });
    if (!parts.length) { st.dropped++; continue; }
    if (parts.length === 1) {
      out.push({ ...r, points: parts[0].map((p) => ({ x: q(p.x), y: q(p.y) })) });
      continue;
    }
    st.splitPieces += parts.length;
    for (let k = 0; k < parts.length; k++) {
      out.push({ ...r, id: `${r.id}_p${k + 1}`, points: parts[k].map((p) => ({ x: q(p.x), y: q(p.y) })) });
    }
  }
  st.riversAfter = out.length;

  // ── ② 高度图：有陆无主的格改成海格 ────────────────────────────────────
  const g = hm.grid || {};
  const cols = Number(g.cellsX) || 0;
  const pts = Array.isArray(g.points) ? g.points : [];
  const shore = Number.isFinite(Number(hm.shoreline)) ? Number(hm.shoreline) : 20;
  const seaH = shore - 8;          // 与 generator 海格同高（shoreline - 8）
  // 湖格（heightmap.lakes[].cells）本来就不归省（2026-12-15 生成器口径），不是“有陆无主”：
  // 跳过它们，避免把湖改成海（测试地图-20261222.sitian 实测 10 湖 740 格）。
  const lakeCells = new Set();
  for (const lk of (hm.lakes || [])) for (const ci of (lk.cells || [])) lakeCells.add(ci);
  for (let i = 0; i < hm.h.length && i < pts.length; i++) {
    if (Number(hm.h[i]) < shore) continue;
    if (lakeCells.has(i)) continue;
    const p = pts[i];
    const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
    const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (isLand(x, y)) continue;
    hm.h[i] = seaH;
    st.seaCells++;
  }
  void cols;

  // ── ③ 湖：报告（不迁移；护栏：湖格必须也已不归省 —— 见生成器 2026-12-15）────────
  const lakes = Array.isArray(hm.lakes) ? hm.lakes : [];
  st.lakes = lakes.length;
  for (const lk of lakes) {
    for (const ci of (lk.cells || [])) {
      const p = pts[ci];
      if (!p) continue;
      const x = Array.isArray(p) ? Number(p[0]) : Number(p.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p.y);
      if (isLand(x, y)) log(`  ⚠️ 湖格 ${ci} 仍落在省里（本脚本不动省；请重跑生成器或用湖格排除）`);
    }
  }

  return { ...st, rivers: out };
}

function main() {
  const project = arg('project', '');
  const apply = !!arg('apply', false);
  if (!project) {
    console.error('用法: node scripts/migrate-water-geometry.mjs --project <x.sitian> [--apply]');
    process.exit(2);
  }
  const raw = fs.readFileSync(project, 'utf8');
  const hasBom = raw.charCodeAt(0) === 0xFEFF;
  const json = JSON.parse(hasBom ? raw.slice(1) : raw);
  const baseMaps = (json.scenarios && json.scenarios.baseMaps) || {};
  const keys = Object.keys(baseMaps);
  console.log(`项目: ${project}`);
  console.log(`底图: ${keys.join(', ')}  (BOM=${hasBom})`);

  const results = {};
  for (const k of keys) {
    const bm = baseMaps[k];
    console.log(`\n[${k}]`);
    const st = migrateMap(bm, (m) => console.log(m));
    results[k] = st;
    console.log(`  河 ${st.riversBefore} → ${st.riversAfter}（丢全水 ${st.dropped}，中段切出 ${st.splitPieces} 段，端部修 ${st.trimmed}）`);
    console.log(`  高度图：有陆无主 → 改海格 ${st.seaCells} 格；湖 ${st.lakes} 条`);
    console.log(`  reliefCache: ${bm.reliefCache ? '有（旧口径，迁移时删除）' : '无'}`);
    if (st.rivers && apply) bm.rivers = st.rivers;
  }
  if (!apply) {
    console.log('\n（dry-run：没有写盘。加 --apply 才写）');
    return;
  }

  // 备份
  const bakDir = path.join(ROOT, 'build', 'migrate-backup');
  fs.mkdirSync(bakDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const bak = path.join(bakDir, path.basename(project) + '.' + ts + '.bak');
  fs.copyFileSync(project, bak);
  console.log('\n备份 → ' + bak);

  for (const k of keys) {
    if (baseMaps[k]) baseMaps[k].reliefCache = null;
  }
  const text = JSON.stringify(json);
  const out = hasBom ? '\uFEFF' + text : text;
  fs.writeFileSync(project, out, 'utf8');

  // 写后校验：读回 + 复核
  const back = JSON.parse(fs.readFileSync(project, 'utf8').replace(/^\uFEFF/, ''));
  let bad = 0;
  for (const k of keys) {
    const bm2 = back.scenarios.baseMaps[k];
    if (!bm2 || !Array.isArray(bm2.terrain)) continue;
    const mask = buildLandMask(bm2.terrain);
    const isLand = mask ? mask.lookup : null;
    if (!isLand) continue;
    let badRiver = 0;
    for (const r of (bm2.rivers || [])) {
      if (!r.points || r.points.length < 2) continue;
      const n = r.points.length;
      // 全水或中段过水 > 6 单位 = 没迁干净
      if (r.points.every((p) => !isLand(p.x, p.y))) badRiver++;
      let run = 0, maxRun = 0;
      for (let i = 1; i < n; i++) {
        const wet = !isLand(r.points[i].x, r.points[i].y);
        if (wet) { run += Math.hypot(r.points[i].x - r.points[i - 1].x, r.points[i].y - r.points[i - 1].y); maxRun = Math.max(maxRun, run); }
        else run = 0;
      }
      if (maxRun > 6) badRiver++;
    }
    let orphanLand = 0;
    const g2 = bm2.heightmap && bm2.heightmap.grid;
    const pts2 = (g2 && g2.points) || [];
    const shore2 = Number(bm2.heightmap && bm2.heightmap.shoreline) || 20;
    const lakeCells2 = new Set();
    for (const lk of ((bm2.heightmap && bm2.heightmap.lakes) || [])) for (const ci of (lk.cells || [])) lakeCells2.add(ci);
    for (let i = 0; i < (bm2.heightmap ? bm2.heightmap.h.length : 0) && i < pts2.length; i++) {
      if (Number(bm2.heightmap.h[i]) < shore2) continue;
      if (lakeCells2.has(i)) continue;
      const p = pts2[i];
      const x = Array.isArray(p) ? Number(p[0]) : Number(p.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p.y);
      if (Number.isFinite(x) && Number.isFinite(y) && !isLand(x, y)) orphanLand++;
    }
    bad += badRiver + orphanLand;
    console.log(`校验[${k}]：坏河 ${badRiver}、有陆无主 ${orphanLand}`);
  }
  console.log(bad === 0 ? '\n✅ 写回并校验通过（备份在 build/migrate-backup/）' : `\n❌ 校验还有 ${bad} 处没干净`);
  process.exit(bad === 0 ? 0 : 1);
}

main();
