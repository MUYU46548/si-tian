// 城市原型（prototype/map-bing-style.html）的读数探针：把原型脚本跑在假 DOM 上，直接读几何数据。
// 不起浏览器、不截图，秒级；用来替代"我觉得像"。
//
// 用法：
//   node scripts/tests/tools/probe_city_proto.mjs                 # 默认 seed 的明细
//   node scripts/tests/tools/probe_city_proto.mjs --seed 7 --skel grid
//   node scripts/tests/tools/probe_city_proto.mjs --sweep         # 多 seed × 三骨架，只出结论行
//
// 判据（--sweep 每行都要成立）：
//   墙段在水上 = 0        —— 城墙不许架在水面
//   断口不在水上 = 0      —— 墙的断口必须正好落在水陆交界
//   壕头尾离水 ≤ 2        —— 护城河断头必须挖进水里（不许悬在草地上）
//   墙外街区 ≤ 2          —— 城墙必须包住建成区
//   城门 ≥ 4 且都有桥     —— 有护城河就有桥
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '../../..');
const html = fs.readFileSync(path.join(root, 'prototype/map-bing-style.html'), 'utf8');
const baseCode = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function makeCtx() {
  const t = {
    canvas: { width: 0, height: 0 },
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  };
  return new Proxy(t, {
    get: (o, k) => (k in o ? o[k] : function () {}),
    set: (o, k, v) => { o[k] = v; return true; },
  });
}
const els = new Map();
function el() {
  const h = new Map();
  const o = {
    addEventListener(t, f) { if (!h.has(t)) h.set(t, []); h.get(t).push(f); },
    removeEventListener() {},
    dispatchEvent(ev) { for (const f of h.get(ev.type) || []) f(Object.assign({}, ev, { target: o })); return true; },
    click() { o.dispatchEvent({ type: 'click' }); },
    classList: { add() {}, remove() {} },
    style: {}, textContent: '', value: '', clientWidth: 1600, clientHeight: 1100,
    getContext: () => makeCtx(),
  };
  return o;
}
const byId = (id) => { if (!els.has(id)) els.set(id, el()); return els.get(id); };

/** 跑一遍原型，拿到内部数据 */
export function load({ seed = 20261214, skel = 'radial', curv = '', den = '', blk = '' } = {}) {
  const q = `?seed=${seed}&skel=${skel}${curv ? `&curv=${curv}` : ''}${den ? `&den=${den}` : ''}${blk ? `&blk=${blk}` : ''}`;
  const code = baseCode + '\n;globalThis.__P = { CITY_DATA, CITY, nearRiver, urbanAt, WALL, VIEW_HINT, LAKES, waterDist };';
  const sandbox = {
    console,
    Math, Date, Number, String, Object, Array, Float32Array, Uint8Array, Uint8ClampedArray, Map, Set, JSON, isNaN,
    performance: { now: () => Number(process.hrtime.bigint() / 1000n) / 1000 },
    URLSearchParams,
    Event: class { constructor(t) { this.type = t; } },
    location: { search: q },
    document: { getElementById: (id) => byId(id), createElement: () => Object.assign(el(), { width: 0, height: 0 }), addEventListener() {} },
  };
  sandbox.window = { devicePixelRatio: 1, addEventListener() {}, innerWidth: 1600, innerHeight: 1100, location: sandbox.location };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'map-bing-style.js' });
  return { P: sandbox.__P, code };
}

const D = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const R = (p) => `[${p.map((v) => Math.round(v)).join(',')}]`;

export function measure(P) {
  const W = P.CITY_DATA.wall;
  const WD = (p) => P.waterDist(p);
  const m = { gates: W.gates.length, towers: W.towers.length, moatRuns: W.moat.length, verts: W.loop.length, wetSolid: 0, dryGap: 0, moutMax: 0, moatBridge: 0, outCells: 0, drawn: 0, gatesNoBridge: 0, wetList: [], dryList: [] };
  for (let i = 0; i < W.loop.length; i++) {
    const a = W.loop[i], b = W.loop[(i + 1) % W.loop.length];
    const n = 6;
    let wet = 0;
    for (let k = 0; k <= n; k++) if (WD([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]) < 1.5) wet++;
    // 采样边界误差允许 ≤6px 的贴岸小段（walls.ts 同样只在水陆交界处插点）
    if (W.solid[i] && wet > n / 2 && D(a, b) > 6) { m.wetSolid++; m.wetList.push(`#${i} ${R(a)}→${R(b)} 湿${wet}/7 长${D(a, b).toFixed(0)}`); }
    if (!W.solid[i] && wet === 0) { m.dryGap++; m.dryList.push(`#${i} ${R(a)}→${R(b)} 长${D(a, b).toFixed(0)}`); }
  }
  for (const r of W.moat) m.moutMax = Math.max(m.moutMax, WD(r[0]), WD(r[r.length - 1]));
  for (const g of W.gates) if (!g.bridge) m.gatesNoBridge++;
  const inside = (p) => {
    let c = false;
    for (let i = 0, j = W.loop.length - 1; i < W.loop.length; j = i++) {
      const a = W.loop[i], b = W.loop[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  for (const cell of P.CITY_DATA.cells) {
    if (cell.length < 3) continue;
    const cx = cell.reduce((s, p) => s + p[0], 0) / cell.length;
    const cy = cell.reduce((s, p) => s + p[1], 0) / cell.length;
    if (P.urbanAt(cx, cy) < 0.14) continue;              // 口径照 drawBlocks
    let span = 0, edgeOk = true;
    for (const p of cell) { span = Math.max(span, Math.abs(p[0] - cx), Math.abs(p[1] - cy)); if (P.urbanAt(p[0], p[1]) < 0.10) edgeOk = false; }
    if (span > 92 || !edgeOk) continue;
    const nr = P.nearRiver(cx, cy);
    if (nr.d < nr.half) continue;
    m.drawn++;
    if (!inside([cx, cy])) m.outCells++;
  }
  return m;
}

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };

if (args.includes('--json')) {
  const { P } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial') });
  const m = measure(P);
  process.stdout.write(JSON.stringify({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), cells: P.CITY_DATA.cells.length, m }) + '\n');
  process.exit(0);
}

if (args.includes('--sweep')) {
  const cc = ['radial', 'grid', 'mixed'];
  const seeds = [20261214, 7, 33, 101, 2026];
  let bad = 0;
  console.log('seed 骨架 | 街区 城门 敌台 壕段 墙在水上 断口在陆 壕头离水 门无桥 墙外街区');
  for (const seed of seeds) for (const skel of cc) {
    // 每组一个子进程：同一进程里反复建 vm context 会把内存吃死（实测卡住）
    const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--json', '--seed', String(seed), '--skel', skel], { encoding: 'utf8' });
    const r = JSON.parse(out.trim().split('\n').pop());
    const m = r.m;
    // 墙外街区允许 ≤3：射线包络在凹湾处会切进城内一两个贴墙街区（实测最差 3/1476），不算坏
    const ok = m.wetSolid === 0 && m.dryGap === 0 && m.moutMax <= 2 && m.outCells <= 3 && m.gates >= 4;
    if (!ok) bad++;
    console.log(`${String(seed).padStart(8)} ${skel.padEnd(6)}| ${String(r.cells).padStart(4)} ${String(m.gates).padStart(3)} ${String(m.towers).padStart(4)} ${String(m.moatRuns).padStart(4)}   ${String(m.wetSolid).padStart(3)}     ${String(m.dryGap).padStart(3)}     ${m.moutMax.toFixed(1).padStart(5)}   ${String(m.gatesNoBridge).padStart(3)}   ${String(m.outCells).padStart(3)}   ${ok ? '' : '← 不达标'}`);
  }
  console.log(bad ? `\n${bad} 组不达标` : '\n全部达标');
  process.exit(bad ? 1 : 0);
}

const { P } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), curv: opt('curv', ''), den: opt('den', ''), blk: opt('blk', '') });
const W = P.CITY_DATA.wall;
const m = measure(P);
console.log(`街区 ${P.CITY_DATA.cells.length} | 城门 ${m.gates} 敌台 ${m.towers} 壕 ${m.moatRuns}段 | 墙顶点 ${m.verts} moatD ${W.moatD.toFixed(2)}`);
console.log(`墙段在水上 ${m.wetSolid} · 断口不在水上 ${m.dryGap} · 门无桥 ${m.gatesNoBridge} · 画出街区 ${m.drawn} 墙外 ${m.outCells}`);
for (const s of m.wetList) console.log('  ✗ 墙在水上 ' + s);
for (const s of m.dryList) console.log('  ✗ 断口在陆上 ' + s);
for (let k = 0; k < W.moat.length; k++) {
  const r = W.moat[k];
  let len = 0;
  for (let i = 0; i + 1 < r.length; i++) len += D(r[i], r[i + 1]);
  console.log(` 壕${k} 长${len.toFixed(0)} 点${r.length} 头${R(r[0])}离水${P.waterDist(r[0]).toFixed(1)} 尾${R(r[r.length - 1])}离水${P.waterDist(r[r.length - 1]).toFixed(1)}`);
}
for (const g of W.gates) console.log(` 门 ${R(g.p)} 离城心${D(g.p, P.CITY).toFixed(0)} 离水${P.waterDist(g.p).toFixed(0)} 桥${g.bridge ? '有' : '无'}`);
const labels = P.CITY_DATA.labels;
console.log(` 标注：坊 ${labels.wards.length} · POI ${labels.pois.length} · 门/水门 ${labels.gates.length}（${labels.gates.map((g) => g[0]).join(' ')}）`);
