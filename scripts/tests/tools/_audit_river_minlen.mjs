#!/usr/bin/env node
/**
 * 只读探针：定「概览档最短屏幕长度」该取多少像素（卡 `066a58db` 的阈值标定）。
 *
 * 要同时满足两件事，只能靠同一次测量把两张图放在一起看：
 *   ① 自建 193×144 图上，cells≤4 的短棍在概览档**可见数 = 0**；
 *   ② 真实 415 省项目的主干**一条不少**（卡的原话）。
 *
 * 判据口径：河流在屏幕上的长度 = 世界长度 × cameraScale（世界长度由点列算，格距无关）。
 *
 * 用法：node scripts/tests/tools/_audit_river_minlen.mjs [--cells 192] [--seed 7]
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '..', '..', '..');
const UTILS = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };

async function loadViaTmp(entry) {
  const seen = new Map();
  const queue = [entry];
  while (queue.length) {
    const f = queue.pop().replace(/\\/g, '/');
    if (seen.has(f)) continue;
    const src = fs.readFileSync(path.join(UTILS, f), 'utf8');
    seen.set(f, src);
    for (const m of src.matchAll(/from '(\.\.?\/[^']+)'/g)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
      queue.push(rel.endsWith('.js') ? rel : rel + '.js');
    }
  }
  const tmpRoot = path.join(ROOT, 'build', '.tmp-modules');
  fs.mkdirSync(tmpRoot, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(tmpRoot, 'run-'));
  for (const [f, src] of seen) {
    const fixed = src.replace(/from '(\.\.?\/[^']+)'/g, (all, spec) => (spec.endsWith('.js') ? all : `from '${spec}.js'`));
    const dest = path.join(tmp, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fixed);
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const mod = await import(pathToFileURL(path.join(tmp, entry)).href);
  fs.rmSync(tmp, { recursive: true, force: true });
  return mod;
}

const polyLen = (pts) => {
  let L = 0;
  for (let i = 0; i + 1 < pts.length; i++) L += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  return L;
};

// ── 数据集 1：自建 193×144（与卡同一条工序）────────────────────────────────
const mkRing = (cx, cy, r, n, wobble, seed) => {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const w = 1 + Math.sin(a * 3 + seed) * wobble + Math.sin(a * 7 + seed * 2) * wobble * 0.5;
    pts.push({ x: cx + Math.cos(a) * r * w, y: cy + Math.sin(a) * r * w * 0.72 });
  }
  return pts;
};
const RING = [
  { id: 'p1', name: 'A', kind: 'land', color: '#c9a06a', points: mkRing(0, 0, 900, 90, 0.16, 1.2) },
  { id: 'p2', name: 'B', kind: 'land', color: '#a8b98a', points: mkRing(600, 380, 330, 50, 0.2, 2.7) },
];
const PIPE = await loadViaTmp('terrainPipeline.js');
const R = await loadViaTmp('fmg/rivers.js');
const POL = await loadViaTmp('riverPolish.js');
const P = await loadViaTmp('terrainParams.js');
const C = await loadViaTmp('coastline.js');

const CELLS = Number(arg('cells', '192'));
const SEED = Number(arg('seed', '7'));
const mask = C.buildLandMask(RING);
const hm = PIPE.synthesizeTerrain(RING, P.toSynthesisOptions(
  P.normalizeTerrainParams({ cellsAcross: CELLS, seed: SEED }).params, { isLand: mask.lookup }));
const net = R.buildRiverNetwork({ grid: hm.grid, h: hm.h, lakes: hm.lakes }, { minFlux: 120 });
const synth = net.rivers.map((r) => ({
  cells: (r.cells || []).length,
  width: Number(r.width) || 0,
  worldLen: polyLen(r.points || []),
}));
const synthMaxW = Math.max(0, ...synth.map((r) => r.width));

// ── 数据集 2：真实项目（415 省 / 300 省，取最多河的那张底图）────────────────
// ⚠️ 不写死用户名：项目目录用 os.homedir() 拼（隐私扫描要求 0 命中，见 test_privacy_scan）。
const DIR = path.join(os.homedir(), 'Documents', 'SiTianProjects');
let real = null;
if (fs.existsSync(DIR)) {
  let best = null;
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.sitian'))) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }
    const bms = (j.scenarios || {}).baseMaps || {};
    for (const [k, bm] of Object.entries(bms)) {
      const rs = (bm && bm.rivers) || [];
      if (!rs.length) continue;
      if (!best || rs.length > best.rows.length) best = { file: f, key: k, rows: rs };
    }
  }
  if (best) {
    const rs = best.rows.map((r) => ({
      cells: (r.cells || []).length,
      width: Number(r.width) || 0,
      worldLen: polyLen(r.points || []),
    })).filter((r) => r.worldLen > 0);
    real = { name: `${best.file} / ${best.key}`, rows: rs, maxW: Math.max(0, ...rs.map((r) => r.width)) };
  }
}

const SCALE_FIT = 0.45;       // 概览档（fit）实测约 0.45~0.49
const SCALE_FULL = 3.0;       // 卡要求 ≥300% 全回来

function report(label, rows, maxW, scale) {
  const keptW = rows.filter((r) => POL.riverPassesLod(r.width, maxW, scale));
  const lens = keptW.map((r) => r.worldLen * scale).sort((a, b) => a - b);
  const p = (q) => lens.length ? lens[Math.min(lens.length - 1, Math.floor(lens.length * q))] : 0;
  console.log(`\n【${label}】scale ${scale} 宽度 LOD 后留 ${keptW.length}/${rows.length} 条`);
  console.log(`  屏幕长度分位：p05 ${p(0.05).toFixed(1)} / p10 ${p(0.1).toFixed(1)} / p25 ${p(0.25).toFixed(1)} / p50 ${p(0.5).toFixed(1)} / max ${(lens[lens.length - 1] || 0).toFixed(1)} px`);
  // ⚠️ 只有**自建图**的河带 `cells` 字段；真实项目的落盘河（river_gen_*）只有 points/width/discharge。
  //    所以"cells≤4 还剩几条"只能用屏幕长度口径比，不能拿 cells 判真实项目（会得出 100% 全是短棍的假结论）。
  const withCells = rows.filter((r) => r.cells > 0).length;
  if (withCells) {
    const shortKept = keptW.filter((r) => r.cells <= 4).length;
    console.log(`  其中 cells≤4 ${shortKept} 条`);
  } else {
    console.log(`  （这张数据没有 cells 字段，按屏幕长度看：<12px 的 ${keptW.filter((r) => r.worldLen * scale < 12).length} 条）`);
  }
  return { keptW, lens };
}

console.log(`自建图：格 ${hm.grid.cellsX}×${hm.grid.cellsY} / 河 ${synth.length} 条 / 最宽 ${synthMaxW.toFixed(2)}`);
const s1 = report('自建 193×144', synth, synthMaxW, SCALE_FIT);
let s2 = null;
if (real) {
  console.log(`\n真实项目：${real.name} / 河 ${real.rows.length} 条 / 最宽 ${real.maxW.toFixed(2)}`);
  s2 = report('真实项目', real.rows, real.maxW, SCALE_FIT);
}

// ── 阈值扫描：找一个 minPx，让自建图 cells≤4 全灭、真实项目主干一条不少 ──────
console.log('\n【阈值扫描】minPx = 本档最短屏幕长度');
console.log('  minPx | 自建留(短棍) | 真实留 | 真实最长是否保留 | 真实被砍的最小长度');
for (const minPx of [0, 8, 10, 12, 14, 16, 18, 20, 24, 28]) {
  const pick = (rows, maxW) => {
    const kept = rows.filter((r) => POL.riverPassesLod(r.width, maxW, SCALE_FIT));
    const after = minPx <= 0 ? kept : kept.filter((r) => r.worldLen * SCALE_FIT >= minPx);
    return { kept, after };
  };
  const a = pick(synth, synthMaxW);
  const aShort = a.after.filter((r) => r.cells <= 4).length;
  let line = `  ${String(minPx).padStart(5)} | ${String(a.after.length).padStart(4)}(${aShort}) |`;
  if (s2) {
    const b = pick(real.rows, real.maxW);
    const kept = b.kept.slice().sort((x, y) => y.worldLen - x.worldLen);
    const top = kept[0];
    const longestOk = !top || minPx <= 0 || top.worldLen * SCALE_FIT >= minPx;
    // 被砍掉的那些里，屏幕长度最大的那条有多长（= 这一刀最狠砍到了什么程度）
    const cut = b.kept.filter((r) => r.worldLen * SCALE_FIT < minPx).sort((x, y) => y.worldLen - x.worldLen)[0];
    const cutPx = cut ? (cut.worldLen * SCALE_FIT).toFixed(0) : '—';
    line += ` ${String(b.after.length).padStart(5)} | ${longestOk ? '✓' : '✗ 被砍'} | ${cutPx}px`;
  }
  console.log(line);
}

// ── 反向：3× 时短棍必须全回来 ─────────────────────────────────────────────
console.log('\n【反向探针】scale 3.0（放大档）—— 短棍必须回来');
const atFull = synth.filter((r) => POL.riverPassesLod(r.width, synthMaxW, SCALE_FULL));
for (const minPx of [16, 20, 24]) {
  const after = atFull.filter((r) => r.worldLen * SCALE_FULL >= minPx);
  console.log(`  minPx ${minPx} → 留 ${after.length}/${atFull.length}，其中 cells≤4 ${after.filter((r) => r.cells <= 4).length} 条（应 >0）`);
}
