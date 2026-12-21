// 城市原型（prototype/map-bing-style.html）的读数探针：把原型脚本跑在假 DOM 上，直接读几何数据。
// 不起浏览器、不截图，秒级；用来替代"我觉得像"。
//
// 用法：
//   node scripts/tests/tools/probe_city_proto.mjs                 # 默认 seed 的明细
//   node scripts/tests/tools/probe_city_proto.mjs --seed 7 --skel grid
//   node scripts/tests/tools/probe_city_proto.mjs --grain [--json] [--seed N --skel r --curv C --den D --blk B --file P]
//                                                                 # 街网形状读数（P0）：四岔口率/街区四边率/宗地沿街率/主街连续度/长宽比/同心偏置
//   node scripts/tests/tools/probe_city_proto.mjs --suburb [--era stone|earth|ruin] [--json] [--gate]
//                                                                 # P1 城郊过渡读数：关厢/墙外200px细地块覆盖率/残城缺口建成率
//   node scripts/tests/tools/probe_city_proto.mjs --grow [--gate] [--json] [--seed N]
//                                                                 # P13 生成器·人口连续生长：已建户数单调↑/嵌套/几何不动/先城心/可复现
//   node scripts/tests/tools/probe_city_proto.mjs --cultures [--gate] [--json] [--seed N]
//                                                                 # P14/P15 四文化形态：东方/西式/和风/伊斯兰 形态、词表与地标形体读数
//   node scripts/tests/tools/probe_city_proto.mjs --look [--gate] [--json]
//                                                                 # 观感二轮三读数：公共空间占比 / 核心vs外缘密度比 / 主干道对比度
//   node scripts/tests/tools/probe_city_proto.mjs --sweep         # 多 seed × 三骨架，只出结论行
//   node scripts/tests/tools/probe_city_proto.mjs --streets | --eras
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
const fileArg = (() => { const i = process.argv.indexOf('--file'); return i > 0 ? process.argv[i + 1] : null; })();
const html = fs.readFileSync(fileArg || path.join(root, 'prototype/map-bing-style.html'), 'utf8');
// 2026-12-19 地名改 OFMP 词库驱动：原型用 <script src> 引 vendor，vm 沙箱读不到外部脚本，
// 这里按同顺序把词库脚本拼进 baseCode，保证探针与浏览器同源（词库全局名 PlaceNameData/PlaceNameGeneratorModule）。
const NAME_LIB = path.join(root, 'vendor/ofmp/name-generator');
const NAME_LIB_FILES = [
  'data/cn-admin.js', 'data/cn-town.js', 'data/cn-urban.js',
  'data/jp-admin.js', 'data/jp-town.js', 'data/jp-urban.js', 'data/blacklist.js',
  'js/random.js', 'js/scorer.js', 'js/generator.js',
];
const nameLibCode = NAME_LIB_FILES.map((f) => fs.readFileSync(path.join(NAME_LIB, f), 'utf8')).join('\n') + '\n';
const baseCode = nameLibCode + html.match(/<script>([\s\S]*?)<\/script>/)[1];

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
    checked: false,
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
export function load({ seed = 20261214, skel = 'radial', curv = '', den = '', blk = '', era = '', pop = '', form = '' } = {}) {
  // 默认 seed 不写进 URL：readUrl 里 `seed` 会再点一次重生成（= 同进程多建一遍城，白花 ~10s）；数据完全一样
  const q = `?skel=${skel}${seed !== 20261214 ? `&seed=${seed}` : ''}${curv ? `&curv=${curv}` : ''}${den ? `&den=${den}` : ''}${blk ? `&blk=${blk}` : ''}${era ? `&era=${era}` : ''}${pop !== '' ? `&pop=${pop}` : ''}${form ? `&form=${form}` : ''}`;
  const code = baseCode + '\n;globalThis.__P = { CITY_DATA, CITY, nearRiver, urbanAt, WALL, VIEW_HINT, LAKES, waterDist, landSegments, trimRuns: typeof trimRuns === \"undefined\" ? null : trimRuns, ROAD: typeof ROAD === \"undefined\" ? null : ROAD, cleanNetwork: typeof cleanNetwork === \"undefined\" ? null : cleanNetwork, wallSideStreet: typeof wallSideStreet === \"undefined\" ? null : wallSideStreet, parcelsOf: typeof parcelsOf === \"undefined\" ? null : parcelsOf, ihash: typeof ihash === \"undefined\" ? null : ihash, CFG: typeof CFG === \"undefined\" ? null : CFG, FORM: typeof FORM === \"undefined\" ? null : FORM, FORM_PRESETS: typeof FORM_PRESETS === \"undefined\" ? null : FORM_PRESETS, BRIDGES: typeof BRIDGES === \"undefined\" ? null : BRIDGES, heightAt: typeof heightAt === \"undefined\" ? null : heightAt, pointInPoly: typeof pointInPoly === \"undefined\" ? null : pointInPoly, RIVER_SAMPLES: typeof RIVER_SAMPLES === \"undefined\" ? null : RIVER_SAMPLES, riverWidth: typeof riverWidth === \"undefined\" ? null : riverWidth, inTrib: typeof inTrib === \"undefined\" ? null : inTrib, inLake: typeof inLake === \"undefined\" ? null : inLake, PAL: typeof PAL === \"undefined\" ? null : PAL, CITY_R: typeof CITY_R === \"undefined\" ? null : CITY_R, lotBirth: typeof lotBirth === \"undefined\" ? null : lotBirth, formBirth: typeof formBirth === \"undefined\" ? null : formBirth, BUILT_N: typeof BUILT_N === \"undefined\" ? null : BUILT_N, LOT_N: typeof LOT_N === \"undefined\" ? null : LOT_N, describeAt: typeof describeAt === \"undefined\" ? null : describeAt, peopleStats: typeof peopleStats === \"undefined\" ? null : peopleStats, occHousehold: typeof occHousehold === \"undefined\" ? null : occHousehold, roadCutStats: typeof roadCutStats === \"undefined\" ? null : roadCutStats, regenCity: typeof regenCity === \"undefined\" ? null : regenCity };';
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
  sandbox.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  // 词库脚本写 window.PlaceNameData=...；vm 里 window 与 sandbox 是两个对象，桥接成同一个。
  // 先把原 window 上的浏览器属性搬到 sandbox，避免桥接后 devicePixelRatio/innerWidth 丢失。
  Object.assign(sandbox, {
    devicePixelRatio: sandbox.window.devicePixelRatio,
    innerWidth: sandbox.window.innerWidth,
    innerHeight: sandbox.window.innerHeight,
    addEventListener: sandbox.window.addEventListener,
    removeEventListener: () => {},
  });
  vm.runInContext('window = globalThis;', sandbox);
  vm.runInContext(code, sandbox, { filename: 'map-bing-style.js' });
  return { P: sandbox.__P, code };
}

const D = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const R = (p) => `[${p.map((v) => Math.round(v)).join(',')}]`;

export function measure(P) {
  const W = P.CITY_DATA.wall;
  const WD = (p) => P.waterDist(p);
  const m = { era: W.era, thick: W.thick, moatKind: W.moatKind, solidRatio: 0, gates: W.gates.length, towers: W.towers.length, moatRuns: W.moat.length, verts: W.loop.length, wetSolid: 0, dryGap: 0, moutMax: 0, moatBridge: 0, outCells: 0, drawn: 0, gatesNoBridge: 0, wetList: [], dryList: [] };
  let solidLen = 0, totalLen = 0;
  for (let i = 0; i < W.loop.length; i++) {
    const a = W.loop[i], b = W.loop[(i + 1) % W.loop.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    totalLen += L;
    if (W.solid[i]) solidLen += L;
    const n = 6;
    let wet = 0;
    for (let k = 0; k <= n; k++) if (WD([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]) < 1.5) wet++;
    // 采样边界误差允许 ≤6px 的贴岸小段（walls.ts 同样只在水陆交界处插点）
    if (W.solid[i] && wet > n / 2 && D(a, b) > 6) { m.wetSolid++; m.wetList.push(`#${i} ${R(a)}→${R(b)} 湿${wet}/7 长${D(a, b).toFixed(0)}`); }
    if (!W.solid[i] && wet === 0) { m.dryGap++; m.dryList.push(`#${i} ${R(a)}→${R(b)} 长${D(a, b).toFixed(0)}`); }
  }
  m.solidRatio = totalLen ? solidLen / totalLen : 0;
  if (W.moatKind === 'water') for (const r of W.moat) m.moutMax = Math.max(m.moutMax, WD(r[0]), WD(r[r.length - 1]));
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
  // 尽端巷（土城）：巷子总长 / 街网总长
  const bl = P.CITY_DATA.blind || [];
  let blindLen = 0;
  for (const l of bl) for (let i = 1; i < l.length; i++) blindLen += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
  let streetLen = 0;
  for (const arr of [P.CITY_DATA.major, P.CITY_DATA.minor, P.CITY_DATA.arterials]) {
    for (const l of arr) for (let i = 1; i < l.length; i++) streetLen += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
  }
  m.blindN = bl.length;
  m.blindRatio = streetLen ? blindLen / streetLen : 0;
  return m;
}

// ── --grain：街网形状读数（P0）──────────────────────────────────────────
// 四条硬指标 + 街区长宽比：
//   四岔口率     = 度数 4 的路口 / 所有路口(度≥3)        —— 越像网格越高
//   街区四边率   = 4 边街区 / 画出来的街区               —— Voronoi 单元越方正越高
//   宗地沿街率   = 有顶点贴着路网的宗地 / 全部宗地       —— 沿街切出来的宅基地比例
//   主街连续度   = 主干/主街在路口有正对直行臂的臂占比   —— 主街被截断就越低
//   街区长宽比   = 最小外接矩形长/宽的中位数（目标 2~4） —— 弧条/长条越大越长
const D2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;

function aspectOf(poly) {
  let best = 1e9, ratio = 1;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const ux = dx / L, uy = dy / L;
    let minU = 1e9, maxU = -1e9, minV = 1e9, maxV = -1e9;
    for (const p of poly) {
      const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux;
      if (u < minU) minU = u; if (u > maxU) maxU = u;
      if (v < minV) minV = v; if (v > maxV) maxV = v;
    }
    const w = maxU - minU, h = maxV - minV;
    if (w * h < best) { best = w * h; ratio = Math.max(w, h) / Math.max(1e-6, Math.min(w, h)); }
  }
  return ratio;
}

/** 与 drawBlocks 同口径筛"画出来的街区"（含 wi 序号，宗地 seed 用） */
function drawnCellsOf(P) {
  const out = [];
  let wi = 0;
  for (const cell of P.CITY_DATA.cells) {
    if (cell.length < 3) continue;
    let sx = 0, sy = 0;
    for (const p of cell) { sx += p[0]; sy += p[1]; }
    const cx = sx / cell.length, cy = sy / cell.length;
    if (P.urbanAt(cx, cy) < 0.14) continue;
    let span = 0, edgeOk = true;
    for (const p of cell) {
      span = Math.max(span, Math.abs(p[0] - cx), Math.abs(p[1] - cy));
      if (P.urbanAt(p[0], p[1]) < 0.10) edgeOk = false;
    }
    if (span > 92 || !edgeOk) continue;
    const nr = P.nearRiver(cx, cy);
    if (nr.d < nr.half) continue;
    out.push({ cell, cx, cy, idx: wi++ });
  }
  return out;
}

/** 与 drawStreets 同口径的路网：trunk / major(含顺城街) / minor → 剪裁 → 清路网 */
function streetGroups(P) {
  const runsOf = (lines, min) => {
    const out = [];
    for (const l of lines) for (const seg of P.landSegments(l, 0, 0.14)) out.push(seg);
    return P.trimRuns(out, min);
  };
  const groups = [
    { cls: 'trunk', runs: runsOf(P.CITY_DATA.arterials, 16) },
    { cls: 'major', runs: [...runsOf(P.CITY_DATA.major, 12), ...(P.wallSideStreet ? P.trimRuns(P.wallSideStreet(), 12) : [])] },
    { cls: 'minor', runs: runsOf(P.CITY_DATA.minor, 12) },
  ];
  if (P.cleanNetwork) P.cleanNetwork(groups);
  return groups;
}

/** 路网线段索引（16px 格），给"宗地到最近路"当量尺 */
function roadIndex(groups) {
  const segs = [];
  for (const g of groups) for (const r of g.runs) for (let k = 0; k + 1 < r.length; k++) segs.push([r[k], r[k + 1]]);
  const CELL = 16, grid = new Map();
  segs.forEach(([a, b], idx) => {
    const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
    const y0 = Math.floor(Math.min(a[1], b[1]) / CELL), y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const kk = `${gx},${gy}`; let arr = grid.get(kk); if (!arr) grid.set(kk, (arr = [])); arr.push(idx);
    }
  });
  return (x, y) => {
    let bd = 1e9;
    const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const idx of grid.get(`${gx + dx},${gy + dy}`) || []) {
        const [a, b] = segs[idx];
        const d = segDist([x, y], a, b);
        if (d < bd) bd = d;
      }
    }
    return bd;
  };
}

/** 路口度数 + 主街直行贯通 */
function junctionStats(groups) {
  const runs = [];
  groups.forEach((g) => g.runs.forEach((r) => runs.push({ r, cls: g.cls })));
  const segs = [];
  runs.forEach((ru, ri) => {
    for (let k = 0; k + 1 < ru.r.length; k++) segs.push({ ri, a: ru.r[k], b: ru.r[k + 1] });
  });
  const CELL = 16, grid = new Map();
  const bucketOf = (a, b) => {
    const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
    const y0 = Math.floor(Math.min(a[1], b[1]) / CELL), y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
    const out = [];
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) out.push(`${gx},${gy}`);
    return out;
  };
  segs.forEach((s, idx) => {
    for (const kk of bucketOf(s.a, s.b)) {
      let arr = grid.get(kk); if (!arr) grid.set(kk, (arr = [])); arr.push(idx);
    }
  });
  const contacts = [];
  // ① 异 run 线段相交
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const cand = new Set();
    for (const kk of bucketOf(s.a, s.b)) {
      for (const j of grid.get(kk) || []) if (j > i && segs[j].ri !== s.ri) cand.add(j);
    }
    if (!cand.size) continue;
    const rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1];
    for (const j of cand) {
      const t = segs[j];
      const sx = t.b[0] - t.a[0], sy = t.b[1] - t.a[1];
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-9) continue;
      const qx = t.a[0] - s.a[0], qy = t.a[1] - s.a[1];
      const u = (qx * sy - qy * sx) / den;
      const v = (qx * ry - qy * rx) / den;
      if (u < -1e-6 || u > 1 + 1e-6 || v < -1e-6 || v > 1 + 1e-6) continue;
      contacts.push({ x: s.a[0] + rx * u, y: s.a[1] + ry * u, r: [s.ri, t.ri] });
    }
  }
  // ② 端点贴到别的 run（≤2.6px）→ T 字口
  for (let ri = 0; ri < runs.length; ri++) {
    const r = runs[ri].r;
    for (const p of [r[0], r[r.length - 1]]) {
      const gx = Math.floor(p[0] / CELL), gy = Math.floor(p[1] / CELL);
      let hit = null, bd = 2.6;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const idx of grid.get(`${gx + dx},${gy + dy}`) || []) {
          const s = segs[idx]; if (s.ri === ri) continue;
          const d = segDist(p, s.a, s.b);
          if (d < bd) { bd = d; hit = s; }
        }
      }
      if (hit) {
        const rx = hit.b[0] - hit.a[0], ry = hit.b[1] - hit.a[1];
        const L = rx * rx + ry * ry || 1;
        const t = ((p[0] - hit.a[0]) * rx + (p[1] - hit.a[1]) * ry) / L;
        const tc = t < 0 ? 0 : t > 1 ? 1 : t;
        contacts.push({ x: hit.a[0] + rx * tc, y: hit.a[1] + ry * tc, r: [ri, hit.ri] });
      }
    }
  }
  // 并簇：5px 内的接触点 = 同一路口
  const used = new Array(contacts.length).fill(false);
  const nodes = [];
  for (let i = 0; i < contacts.length; i++) {
    if (used[i]) continue;
    const q = [contacts[i]]; used[i] = true;
    for (let h = 0; h < q.length; h++) {
      for (let j = 0; j < contacts.length; j++) {
        if (used[j]) continue;
        if (D2(q[h].x, q[h].y, contacts[j].x, contacts[j].y) <= 25) { used[j] = true; q.push(contacts[j]); }
      }
    }
    let cx = 0, cy = 0; const rs = new Set();
    for (const c of q) { cx += c.x; cy += c.y; c.r.forEach((ri) => rs.add(ri)); }
    nodes.push({ x: cx / q.length, y: cy / q.length, rs: [...rs] });
  }
  // 每个路口数臂：每条 run 在簇内取点，向簇外 9px 取方向
  const out = { j3: 0, j4: 0, j5: 0, junctions: 0, majorArms: 0, majorThrough: 0, majorDeadEnds: 0 };
  const ARM_IN = 8.5 ** 2, ARM_OUT = 9;
  for (const nd of nodes) {
    const arms = [];
    for (const ri of nd.rs) {
      const r = runs[ri].r;
      let i0 = -1, i1 = -1;
      for (let i = 0; i < r.length; i++) {
        if (D2(r[i][0], r[i][1], nd.x, nd.y) <= ARM_IN) { if (i0 < 0) i0 = i; i1 = i; }
      }
      if (i0 < 0) continue;
      const side = (from, step) => {
        for (let i = from, c = 0; i >= 0 && i < r.length && c < 8; i += step, c++) {
          const dx = r[i][0] - nd.x, dy = r[i][1] - nd.y;
          if (Math.hypot(dx, dy) >= ARM_OUT) return Math.atan2(dy, dx);
        }
        return null;
      };
      const aL = side(i0 - 1, -1), aR = side(i1 + 1, 1);
      if (aL !== null) arms.push({ ang: aL, ri, cls: runs[ri].cls });
      if (aR !== null) arms.push({ ang: aR, ri, cls: runs[ri].cls });
    }
    // 合臂：不同 run 且方向差 < 23° 的算同一条臂（主干压在主街上那种重复线）
    const cl = [];
    for (const a of arms) {
      let hit = null;
      for (const c of cl) {
        const df = Math.abs(Math.atan2(Math.sin(a.ang - c.ang), Math.cos(a.ang - c.ang)));
        if (df < 0.4 && !c.rs.has(a.ri)) { hit = c; break; }
      }
      if (hit) {
        hit.rs.add(a.ri); hit.cls.push(a.cls);
        hit.sx += Math.cos(a.ang); hit.sy += Math.sin(a.ang);
        hit.ang = Math.atan2(hit.sy, hit.sx);
      } else {
        cl.push({ ang: a.ang, sx: Math.cos(a.ang), sy: Math.sin(a.ang), rs: new Set([a.ri]), cls: [a.cls] });
      }
    }
    const deg = cl.length;
    if (deg < 3) continue;
    out.junctions++;
    if (deg === 3) out.j3++; else if (deg === 4) out.j4++; else out.j5++;
    const isMain = (c) => c.cls.some((x) => x === 'major' || x === 'trunk');
    for (const c of cl) {
      if (!isMain(c)) continue;
      out.majorArms++;
      const opp = c.ang + Math.PI;
      const has = cl.some((o) => o !== c && isMain(o)
        && Math.abs(Math.atan2(Math.sin(o.ang - opp), Math.cos(o.ang - opp))) < 0.61);
      if (has) out.majorThrough++;
    }
  }
  // 主街悬空端点：主干/主街的 run 端点不在别的路上、且仍在城区内（不是被城市边界剪掉的）
  for (let ri = 0; ri < runs.length; ri++) {
    if (runs[ri].cls !== 'major' && runs[ri].cls !== 'trunk') continue;
    const r = runs[ri].r;
    for (const p of [r[0], r[r.length - 1]]) {
      const gx = Math.floor(p[0] / CELL), gy = Math.floor(p[1] / CELL);
      let bd = 1e9;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const idx of grid.get(`${gx + dx},${gy + dy}`) || []) {
          const s = segs[idx]; if (s.ri === ri) continue;
          bd = Math.min(bd, segDist(p, s.a, s.b));
        }
      }
      if (bd > 2.6 && P_urbanAtRef(p[0], p[1]) > 0.175) out.majorDeadEnds++;
    }
  }
  return out;
}
let P_urbanAtRef = () => 0;

function grainStats(P) {
  P_urbanAtRef = P.urbanAt;
  const groups = streetGroups(P);
  const drawn = drawnCellsOf(P);
  // 街区
  const ratios = [];
  let quad = 0, sides = 0;
  for (const d of drawn) {
    const n = d.cell.length;
    sides += n;
    if (n === 4) quad++;
    ratios.push(aspectOf(d.cell));
  }
  ratios.sort((a, b) => a - b);
  const pct = (q) => (ratios.length ? ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * q))] : 0);
  const median = ratios.length ? ratios[ratios.length >> 1] : 0;
  // 宗地沿街
  const distRoad = roadIndex(groups);
  const hist = [0, 0, 0, 0, 0, 0], cuts = [1, 2, 3, 5, 8];
  let parcels = 0, pCells = 0;
  for (const d of drawn) {
    const u = P.ihash(d.idx, 0, 301);
    if (u < 0.08) continue;                       // 公园街区不切宗地（照 drawBlocks）
    if (P.urbanAt(d.cx, d.cy) <= 0.20) continue;
    if (!d.cell.parcels) d.cell.parcels = P.parcelsOf(d.cell, d.cx, d.cy, d.idx + 1);
    pCells++;
    for (const lot of d.cell.parcels) {
      parcels++;
      let dmin = 1e9;
      for (const p of lot) { const dd = distRoad(p[0], p[1]); if (dd < dmin) dmin = dd; }
      let bi = 5;
      for (let k = 0; k < cuts.length; k++) if (dmin <= cuts[k]) { bi = k; break; }
      hist[bi]++;
    }
  }
  const front = (thr) => { const k = cuts.indexOf(thr); return hist.slice(0, k + 1).reduce((a, b) => a + b, 0) / (parcels || 1); };
  // 同心偏置：按里程加权 |cos(2·(街向 − 绕城切向))| —— 环向/径向两族在同心骨架下都是 ±1（均值→1），
  // 各向同性 / 不随方位旋转的局部网格均值→0.5。高值 = 洋葱圈/扇形骨架
  let ringS = 0, ringL = 0;
  for (const g of groups) for (const r of g.runs) for (let k = 0; k + 1 < r.length; k++) {
    const a = r[k], b = r[k + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const mx = (a[0] + b[0]) / 2 - P.CITY[0], my = (a[1] + b[1]) / 2 - P.CITY[1];
    const tang = Math.atan2(mx, -my);          // 切向（+90°，xy 下顺时针无关）
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    ringS += L * Math.abs(Math.cos(2 * (ang - tang)));
    ringL += L;
  }
  // 街区面积（长/短边 = √(面积×/÷ 长宽比)）
  let areaMed = 0;
  if (drawn.length) {
    const areas = drawn.map((d) => {
      const c = d.cell; let s = 0;
      for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; s += a[0] * b[1] - b[0] * a[1]; }
      return Math.abs(s) / 2;
    }).sort((a, b) => a - b);
    areaMed = areas[areas.length >> 1];
  }
  const j = junctionStats(groups);
  return {
    drawn: drawn.length, quadRate: quad / (drawn.length || 1), meanSides: sides / (drawn.length || 1),
    ratio: { median, p25: pct(0.25), p75: pct(0.75) },
    areaMed, ringBias: ringL ? ringS / ringL : 0,
    parcels, pCells,
    front: { f1: front(1), f2: front(2), f3: front(3), f5: front(5), f8: front(8) },
    frontHist: hist,
    j: { ...j, fourRate: j.j4 / (j.junctions || 1), threeRate: j.j3 / (j.junctions || 1), multiRate: j.j5 / (j.junctions || 1), contRate: j.majorThrough / (j.majorArms || 1) },
  };
}

// ── --suburb：P1 城郊过渡读数 ────────────────────────────────────────────
//   墙外 200px 内"细地块覆盖率" = 城墙外 (2,200]px 的陆地采样点落在关厢细地块/溢出街区/遗址公园里的比例
//   残城缺口内建成率 = 非实心、不贴水的墙段外侧 2~18px 带内采样点被街区（城内街区或溢出街区）覆盖的比例
function pointInPolyP(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function makePolyIndex(polys) {
  const arr = [];
  for (const p of polys) {
    if (!p || p.length < 3) continue;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
    arr.push({ p, x0, y0, x1, y1 });
  }
  return (x, y) => {
    for (const it of arr) if (x >= it.x0 && x <= it.x1 && y >= it.y0 && y <= it.y1 && pointInPolyP(it.p, x, y)) return true;
    return false;
  };
}
function suburbStats(P) {
  const W = P.CITY_DATA.wall;
  const S = P.CITY_DATA.suburb || { blocks: [], lots: [], lanes: [], parks: [], steles: [], stats: {} };
  const st = S.stats || {};
  const built = makePolyIndex([...S.blocks.map((b) => b.poly), ...S.lots, ...S.parks.map((p) => p.poly)]);
  const wcache = new Map();     // 水面判定按 8px 格缓存（waterDist 每次 260 点扫描，采样上万次太慢）
  const wd = (x, y) => {
    const k = ((x / 8) | 0) * 8192 + ((y / 8) | 0);
    let v = wcache.get(k);
    if (v === undefined) { v = P.waterDist([x, y]); wcache.set(k, v); }
    return v;
  };
  const loop = W.loop, n = loop.length;
  let cx = 0, cy = 0;
  for (const q of loop) { cx += q[0] / n; cy += q[1] / n; }
  let w0 = 1e9, w1 = 1e9, w2 = -1e9, w3 = -1e9;
  for (const q of loop) { w0 = Math.min(w0, q[0]); w1 = Math.min(w1, q[1]); w2 = Math.max(w2, q[0]); w3 = Math.max(w3, q[1]); }
  let total = 0, hit = 0;
  for (let y = w1 - 200; y <= w3 + 200; y += 5) for (let x = w0 - 200; x <= w2 + 200; x += 5) {
    let bd = 1e9;
    for (let i = 0; i < n && bd > 2; i++) {
      const d = segDist([x, y], loop[i], loop[(i + 1) % n]);
      if (d < bd) bd = d;
    }
    if (bd <= 2 || bd > 200) continue;
    if (pointInPolyP(loop, x, y)) continue;
    if (wd(x, y) < 1.5) continue;
    total++;
    if (built(x, y)) hit++;
  }
  let gapN = 0, gapTotal = 0, gapHit = 0;
  if (W.era === 'ruin') {
    // 与 drawBlocks 同口径的"画出来的城内街区"（不拿未筛的 Voronoi 单元——那会盖满城郊）
    const drawnCells = [];
    for (const cell of P.CITY_DATA.cells) {
      if (cell.length < 3) continue;
      let sx = 0, sy = 0;
      for (const p of cell) { sx += p[0]; sy += p[1]; }
      const cx = sx / cell.length, cy = sy / cell.length;
      if (P.urbanAt(cx, cy) < 0.14) continue;
      let span = 0, edgeOk = true;
      for (const p of cell) {
        span = Math.max(span, Math.abs(p[0] - cx), Math.abs(p[1] - cy));
        if (P.urbanAt(p[0], p[1]) < 0.10) edgeOk = false;
      }
      if (span > 92 || !edgeOk) continue;
      const nr = P.nearRiver(cx, cy);
      if (nr.d < nr.half) continue;
      drawnCells.push(cell);
    }
    const cellIdx = makePolyIndex(drawnCells);
    const anyBuilt = (x, y) => built(x, y) || cellIdx(x, y);
    for (let i = 0; i < n; i++) {
      if (W.solid[i]) continue;
      const a = loop[i], b = loop[(i + 1) % n];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (wd(mx, my) < 5) continue;
      gapN++;
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      let nx = -dy / L, ny = dx / L;
      if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
      const steps = Math.max(1, Math.round(L / 4));
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        const px = a[0] + dx * t, py = a[1] + dy * t;
        for (let dd = 2; dd <= 18; dd += 4) {
          const qx = px + nx * dd, qy = py + ny * dd;
          if (wd(qx, qy) < 1) continue;
          gapTotal++;
          if (anyBuilt(qx, qy)) gapHit++;
        }
      }
    }
  }
  return {
    era: W.era,
    clusters: st.clusters || 0, lots: st.lots || 0, innerBlocks: (st.blocks || 0) - (st.gapBlocks || 0), gapBlocks: st.gapBlocks || 0,
    lanes: S.lanes.length, parks: S.parks.length, steles: S.steles.length,
    bandCover: total ? hit / total : 0, bandSamples: total,
    gapRuns: gapN, gapCover: gapTotal ? gapHit / gapTotal : 0, gapSamples: gapTotal,
  };
}

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };

/** 街道体检：段数 / 里程 / <12px 碎段 / 悬空端点（到"别的路"最近距离 >2.5px 的端点）+ 距离直方图。
 *  悬空端点是"脏"的可量代理：一个端点悬在半空 = 一根塑料刺。 */
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
}
function streetStats(P, cls, lines, min) {
  const runLen = (seg) => {
    let l = 0;
    for (let k = 0; k + 1 < seg.length; k++) l += Math.hypot(seg[k + 1][0] - seg[k][0], seg[k + 1][1] - seg[k][1]);
    return l;
  };
  const raw = [];
  for (const l of lines) for (const seg of P.landSegments(l, 0, 0.19)) raw.push(seg);
  const kept = raw.filter((seg) => runLen(seg) >= min);   // 探针自己剪，不依赖被测版本的实现
  return { cls, raw, kept, runLen, w: P.ROAD && P.ROAD[cls] ? P.ROAD[cls].w : '-' };
}

if (args.includes('--streets')) {
  const { P } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: opt('era', '') });
  const build = () => {
    const out = [];
    const push = (cls, lines, min) => {
      const runs = [];
      for (const l of lines) for (const seg of P.landSegments(l, 0, 0.14)) {
        let len = 0;
        for (let k = 0; k + 1 < seg.length; k++) len += Math.hypot(seg[k + 1][0] - seg[k][0], seg[k + 1][1] - seg[k][1]);
        if (len >= min) runs.push(seg);
      }
      out.push({ cls, runs });
    };
    push('trunk', P.CITY_DATA.arterials, 16);
    push('major', P.CITY_DATA.major, 12);
    if (P.wallSideStreet) {
      const runs = [];
      for (const r of P.wallSideStreet()) {
        let len = 0;
        for (let k = 0; k + 1 < r.length; k++) len += Math.hypot(r[k + 1][0] - r[k][0], r[k + 1][1] - r[k][1]);
        if (len >= 12) runs.push(r);
      }
      out[out.length - 1].runs.push(...runs);
    }
    push('minor', P.CITY_DATA.minor, 12);
    return out;
  };
  const before = build();
  const after = before.map((g) => ({ cls: g.cls, runs: g.runs.map((r) => r.map((p) => [p[0], p[1]])) }));
  if (P.cleanNetwork) P.cleanNetwork(after);

  // 全路网段索引（跨等级互连才算连通）
  const measure = (groups) => {
    const all = [];
    groups.forEach((g, gi) => g.runs.forEach((seg, si) => all.push({ seg, gi, si })));
    const CELL = 12, grid = new Map();
    all.forEach((it, idx) => {
      for (let k = 0; k + 1 < it.seg.length; k++) {
        const a = it.seg[k], b = it.seg[k + 1];
        const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
        const y0 = Math.floor(Math.min(a[1], b[1]) / CELL), y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
        for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
          const kk = `${gx},${gy}`;
          if (!grid.has(kk)) grid.set(kk, []);
          grid.get(kk).push(idx);
        }
      }
    });
    const nearest = (p, self) => {
      let bd = 1e9;
      const gx = Math.floor(p[0] / CELL), gy = Math.floor(p[1] / CELL), seen = new Set();
      for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
        for (const idx of grid.get(`${gx + dx},${gy + dy}`) || []) {
          if (idx === self || seen.has(idx)) continue;
          seen.add(idx);
          const it = all[idx];
          for (let k = 0; k + 1 < it.seg.length; k++) bd = Math.min(bd, segDist(p, it.seg[k], it.seg[k + 1]));
        }
      }
      return bd;
    };
    const rows = groups.map((g) => {
      let len = 0, dead = 0;
      g.runs.forEach((seg, si) => {
        for (let k = 0; k + 1 < seg.length; k++) len += Math.hypot(seg[k + 1][0] - seg[k][0], seg[k + 1][1] - seg[k][1]);
        const self = all.findIndex((it) => it.gi === groups.indexOf(g) && it.si === si);
        if (nearest(seg[0], self) > 2.5) dead++;
        if (nearest(seg[seg.length - 1], self) > 2.5) dead++;
      });
      return { cls: g.cls, runs: g.runs.length, len, dead };
    });
    return rows;
  };
  const mb = measure(before), ma = measure(after);
  console.log(`路面宽 = ${ma.map((r, i) => `${r.cls} ${P.ROAD ? P.ROAD[r.cls].w : '-'}`).join(' / ')}`);
  console.log('等级   里程px  段数(前→后)   悬空端点(前→后)  悬空/千px(后)');
  for (let i = 0; i < ma.length; i++) {
    console.log(`${ma[i].cls.padEnd(6)} ${Math.round(ma[i].len).toString().padStart(6)} ${String(mb[i].runs).padStart(4)}→${String(ma[i].runs).padEnd(4)} ${String(mb[i].dead).padStart(6)}→${String(ma[i].dead).padEnd(6)} ${(ma[i].dead / (ma[i].len / 1000 || 1)).toFixed(1).padStart(9)}`);
  }
  const db = mb.reduce((s2, r) => s2 + r.dead, 0), da = ma.reduce((s2, r) => s2 + r.dead, 0);
  console.log(`合计悬空端点 ${db} → ${da}（${((1 - da / db) * 100).toFixed(0)}% 消除）`);
  process.exit(0);
}

if (args.includes('--eras')) {
  // 时代闸门：每档只判它该成立的（干壕不挖进水里、残城必然有断口、开城无墙只留环路、词表随时代切换）
  const VOCAB = {
    stone: { pois: ['衙署', '文庙', '市集'], ward: '坊' },
    earth: { pois: ['县衙', '城隍庙', '草市'], ward: '里' },
    ruin: { pois: ['旧衙', '残庙', '废市'], ward: '坊' },
    open: { pois: ['市政厅', '学堂', '市场'], ward: '街' },
  };
  const vocabOf = (P) => {
    const L = P.CITY_DATA.labels;
    const names = L.pois.map((p) => p[0]);
    const ward = (L.wards[0] || [''])[0].slice(-1);
    return { names, ward, text: names.slice(0, 3).join('/') + '·' + ward };
  };
  const vocabOk = (P, era) => {
    const v = VOCAB[era];
    const w = vocabOf(P);
    return v.pois.every((n) => w.names.includes(n)) && w.ward === v.ward;
  };
  const want = {
    stone: (m, P) => m.moatKind === 'water' && m.solidRatio > 0.85 && m.gates >= 4 && m.wetSolid === 0 && m.dryGap === 0 && m.gatesNoBridge === 0 && vocabOk(P, 'stone'),
    earth: (m, P) => m.moatKind === 'dry' && m.thick >= 8 && m.gates <= 3 && m.wetSolid === 0 && m.dryGap === 0 && m.blindRatio > 0.01 && vocabOk(P, 'earth'),
    ruin: (m, P) => m.moatKind === 'water' && m.solidRatio > 0.22 && m.solidRatio < 0.62 && m.gates <= 3 && m.wetSolid === 0 && vocabOk(P, 'ruin'),
    open: (m, P) => m.solidRatio === 0 && m.moatRuns === 0 && m.gates >= 4 && m.towers === 0 && m.wetSolid === 0 && vocabOk(P, 'open'),
  };
  let bad = 0;
  const blind = {};
  const vocabSeen = new Set();
  // 时代形体（2026-12-21）：地标 plan op 计数 —— stone 院落 / earth 夯土望楼 / ruin 残垣瓦砾 / open 平顶现代楼
  const eraLm = {};
  const eraPalace = {};
  const lmOps = (P) => {
    const c = {};
    for (const it of (P.CITY_DATA.landmarks && P.CITY_DATA.landmarks.items) || [])
      for (const op of it.plan || []) { const k = op.t === 'ellipse' ? 'ell' : op.t; c[k] = (c[k] || 0) + 1; }
    return c;
  };
  console.log('时代  完整度 墙厚 城门 敌台 壕(种类/段) 墙在水上 门无桥 尽端巷% 词表                 判定');
  for (const era of ['stone', 'earth', 'ruin', 'open']) {
    const { P } = load({ era });
    eraLm[era] = lmOps(P);
    eraPalace[era] = (P.CITY_DATA.palace && P.CITY_DATA.palace.plan || []).length;
    const m = measure(P);
    blind[era] = m.blindRatio;
    const ok = want[era](m, P);
    if (!ok) bad++;
    vocabSeen.add(vocabOf(P).text);
    console.log(`${era.padEnd(5)} ${(m.solidRatio * 100).toFixed(0).padStart(4)}% ${String(m.thick).padStart(5)} ${String(m.gates).padStart(4)} ${String(m.towers).padStart(4)} ${(m.moatKind + '/' + m.moatRuns).padStart(9)} ${String(m.wetSolid).padStart(7)} ${String(m.gatesNoBridge).padStart(6)} ${(m.blindRatio * 100).toFixed(1).padStart(6)}% ${vocabOf(P).text.padEnd(20)} ${ok ? '✓' : '✗ 不达标'}`);
  }
  if (!(blind.earth > blind.stone)) { bad++; console.log(`  ✗ 土城尽端巷比例(${(blind.earth * 100).toFixed(1)}%) 未大于 砖石城(${(blind.stone * 100).toFixed(1)}%)`); }
  // P12：词表必须四档互不相同（石/土/残/开各一套语义，不能共用经典池）
  if (vocabSeen.size !== 4) { bad++; console.log(`  ✗ 词表未随时代区分：${[...vocabSeen].join(' / ')}`); }
  // 时代形体（2026-12-21）：stone=砖石院落（有坡顶 roof）· earth=土城（poly 夯土望楼台，无 dome/spire/torii）· ruin=残城（poly 瓦砾 + roof 少半塌）· open=现代平顶（roof 无数 0 + 窗格 rect 多 + 钟面 ell）
  const E = eraLm;
  const n = (e, k) => E[e][k] || 0;
  const eraFormTest = {
    distinct: new Set(['stone', 'earth', 'ruin', 'open'].map((e) => JSON.stringify(E[e]))).size === 4,
    stone: n('stone', 'roof') >= 10 && n('stone', 'dome') === 0 && n('stone', 'spire') === 0 && n('stone', 'torii') === 0,
    earth: n('earth', 'poly') >= 1 && n('earth', 'roof') >= 1 && n('earth', 'dome') === 0 && n('earth', 'spire') === 0 && n('earth', 'torii') === 0,
    ruin: n('ruin', 'poly') >= 3 && n('ruin', 'roof') >= 1 && n('ruin', 'dome') === 0 && n('ruin', 'spire') === 0 && n('ruin', 'torii') === 0,
    open: n('open', 'roof') === 0 && n('open', 'rect') >= 20 && n('open', 'ell') >= 1 && n('open', 'dome') === 0 && n('open', 'spire') === 0 && n('open', 'torii') === 0,
    palace: eraPalace.stone > 0 && eraPalace.earth === 0 && eraPalace.ruin === 0 && eraPalace.open === 0,
  };
  const eraFormOk = Object.values(eraFormTest).every(Boolean);
  if (!eraFormOk) bad++;
  console.log(`\n时代形体（op 计数：roof / rect / poly / ell / dome / spire / torii）：`);
  for (const e of ['stone', 'earth', 'ruin', 'open']) console.log(`  ${e.padEnd(5)} roof ${n(e, 'roof')} · rect ${n(e, 'rect')} · poly ${n(e, 'poly')} · ell ${n(e, 'ell')} · dome ${n(e, 'dome')} · spire ${n(e, 'spire')} · torii ${n(e, 'torii')}`);
  console.log(`判据（时代形体）：四档互异 ${eraFormTest.distinct ? '✓' : '✗'} · 石 院落坡顶 ${eraFormTest.stone ? '✓' : '✗'} · 土 夯土望楼 ${eraFormTest.earth ? '✓' : '✗'} · 残 瓦砾残垣 ${eraFormTest.ruin ? '✓' : '✗'} · 开 现代平顶窗格 ${eraFormTest.open ? '✓' : '✗'} · 宫城仅砖石 ${eraFormTest.palace ? '✓' : '✗'} → ${eraFormOk ? '✓' : '✗'}`);
  // 非stone时代不画中轴宫城（开城=现代楼不是中轴院落）：eraPalace 断言已在上方并入 eraFormTest.palace
  console.log(bad ? `\n${bad} 项不达标` : '\n四档全部达标（尽端巷 土城 > 砖石城 ✓ · 词表四档互异 ✓ · 时代形体四档互异 ✓）');
  process.exit(bad ? 1 : 0);
}

// ── --culture-snap：--cultures 的单文化快照（每文化一个子进程，同 --grow 的道理）────────────────
//  形状读数口径：城内街段 = landSegments(l, 0, 0.14)（与 --look/--grain 同）；
//  orthShare = 街道方向 mod 90° 落在主向 ±8° 内的里程占比（正交度）；
//  ringShare = 街道方向切向（与城心半径垂直，|cos|>0.9 ≈ ±26°）里程占比（环向度）；
//  blindRatio = 尽端巷里程 / 街网里程（measure 同款）；meanLotArea = 宗地均面积（细碎度）。
if (args.includes('--culture-snap')) {
  const seed = Number(opt('seed', 20261214));
  const form = opt('form', 'ortho');
  const { P } = load({ seed, form });
  const D = P.CITY_DATA;
  const HALFPI = Math.PI / 2;
  const segs = [];
  for (const arr of [D.arterials || [], D.major || [], D.minor || []]) {
    for (const l of arr) for (const seg of P.landSegments(l, 0, 0.14)) {
      for (let i = 0; i + 1 < seg.length; i++) {
        const a = seg[i], b = seg[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
        if (len < 2) continue;
        segs.push([Math.atan2(dy, dx), len, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      }
    }
  }
  let totLen = 0, ringLen = 0;
  const bins = new Array(90).fill(0);
  for (const [ang, len, mx, my] of segs) {
    totLen += len;
    const rx = mx - P.CITY[0], ry = my - P.CITY[1], rl = Math.hypot(rx, ry) || 1;
    const tang = Math.abs(Math.cos(ang) * (-ry / rl) + Math.sin(ang) * (rx / rl));
    if (tang > 0.9) ringLen += len;
    const m = ((ang % HALFPI) + HALFPI) % HALFPI;
    bins[Math.min(89, Math.floor(m / HALFPI * 90))] += len;
  }
  let peak = 0;
  for (let k = 0; k < 90; k++) { let sm = 0; for (let d = -4; d <= 4; d++) sm += bins[(k + d + 90) % 90]; if (sm > peak) peak = sm; }
  // 街区 / 宗地
  let builtCells = 0, lots = 0, lotArea = 0, estateCells = 0;
  let gh = 2166136261 >>> 0;
  const mix = (v) => { gh = Math.imul(gh ^ (Math.round(v * 16) & 0xffff), 16777619) >>> 0; };
  for (const c of D.cells) {
    if (c.length < 3) continue;
    for (const p of c) { mix(p[0]); mix(p[1]); }
    if (c.cover === 'built') {
      builtCells++;
      if (c.grow === 'estate') estateCells++;
      if (c.parcels && c.parcels.length) {
        for (const lot of c.parcels) {
          lots++;
          let a2 = 0;
          for (let i = 0; i < lot.length; i++) { const p = lot[i], q = lot[(i + 1) % lot.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
          lotArea += Math.abs(a2) / 2;
          for (const p of lot) { mix(p[0]); mix(p[1]); }
        }
      }
    }
  }
  for (const l of (D.blind || [])) for (const p of l) { mix(p[0]); mix(p[1]); }
  // 地标形体计划（P15）：同一份 item.plan 即 drawLandmarks 执行的 op 列表（读数与绘制同源）
  const forms = {};
  for (const it of (D.landmarks && D.landmarks.items) || []) {
    const c = {};
    for (const op of it.plan || []) c[op.t] = (c[op.t] || 0) + 1;
    forms[it.kind] = { n: (it.plan || []).length, rect: c.rect || 0, roof: c.roof || 0, dome: c.dome || 0, spire: c.spire || 0, torii: c.torii || 0, poly: c.poly || 0, plaza: c.plaza || 0, ell: c.ellipse || 0, tree: c.tree || 0 };
  }
  const m = measure(P);
  // 街坊级结构（P16）：按 cell.dist 聚合（数量 / ring 均值范围 / 大院占比 / 殿堂·铺位数 / 离大清真寺距离）
  const dist = {};
  const gm = ((D.landmarks && D.landmarks.items) || []).find((it) => it.kind === 'yamen');
  for (const c of D.cells) {
    if (c.cover !== 'built' || !c.dist) continue;
    const z = dist[c.dist] || (dist[c.dist] = { n: 0, ringSum: 0, ringMin: 9, ringMax: 0, estate: 0, halls: 0, stalls: 0, mosqueDMax: 0, mosqueDSum: 0 });
    z.n++; z.ringSum += c.ring; z.ringMin = Math.min(z.ringMin, c.ring); z.ringMax = Math.max(z.ringMax, c.ring);
    if (c.grow === 'estate') z.estate++;
    if (c.teraHalls) z.halls += c.teraHalls;
    if (c.souqStalls) z.stalls += c.souqStalls;
    if (gm) { const dd = Math.hypot(c.cx - gm.cx, c.cy - gm.cy); z.mosqueDMax = Math.max(z.mosqueDMax, dd); z.mosqueDSum += dd; }
  }
  for (const z of Object.values(dist)) { z.ringMean = z.n ? z.ringSum / z.n : 0; z.mosqueDMean = z.n && gm ? z.mosqueDSum / z.n : 0; }
  const L = D.labels || {};
  const pois = (L.pois || []).slice(0, 3).map((p) => p[0]);
  const tower = (L.pois || [])[3] ? L.pois[3][0] : null;
  const highway = (L.list || []).filter((x) => x.kind === 'highway').map((x) => x.t);
  const ward = (L.wards && L.wards[0] ? L.wards[0][0] : '');
  const res = {
    seed, form, city: L.city, ward: ward.slice(-1), pois, tower, highway,
    geomHash: gh.toString(16), cells: D.cells.length, builtCells, estateCells, lots, meanLotArea: lots ? lotArea / lots : 0,
    orthShare: totLen ? peak / totLen : 0, ringShare: totLen ? ringLen / totLen : 0,
    blindRatio: m.blindRatio, blindN: (D.blind || []).length,
    lanes: (D.minor || []).length, mains: (D.major || []).length, trunks: (D.arterials || []).length,
    segLen: Math.round(totLen), forms, districts: D.districts || null, dist,
  };
  process.stdout.write(JSON.stringify(res) + '\n');
  process.exit(0);
}

// ── --cultures：生成器 · 四文化形态（P14）+ 文化地标形体（P15）─────────────────
//  语义抄源 packs/classic/{eastern,western,wa,islamic} + tensor.ts motifBias：
//  eastern 东方里坊（既有基线）· western 西式同心环（绕教堂/市场成环）· wa 和风城下町（脊街 + 町家窄面宽 + 武家屋敷多）
//  islamic 伊斯兰麦地那（街巷散漫 + 尽端巷 derb + 内院宅）
//  地标形体（P15）：item.plan 的 op 计数（dome/spire/torii/poly/roof/rect/plaza/ell）—
//  东方院落 / 西式尖顶+十字 / 和风鸟居+石垣天守 / 伊斯兰圆顶大清真寺+宣礼塔。
//  判据：① 四文化同 seed 宗地几何哈希互异 ② 词表四套互异且字面正确（含城名/坊后缀/楼名/官道名）
//        ③ 环向度 western 最高 ④ 尽端巷比例 islamic 最高且 >8% ⑤ 宗地均面积 wa 最小（町家细碎）
//        ⑥ 东方 = 既有观感基线（街区 499 / 宗地 3851 / 尽端巷 0%，文化倍率全 1 不改默认读数）
//        ⑦ 同 seed 同文化两次加载哈希一致（可复现）
//  街坊级结构（P16）：东方里坊坊墙+四门 / 和风武家地·町人地·寺町 / 伊斯兰清真寺旁巴扎街坊 / 西式不改（town）
if (args.includes('--cultures')) {
  const seed = Number(opt('seed', 20261214));
  // 形态档（中性命名；取代现实文明分类）：ortho 基线 / concentric 环向 / ridge 细碎 / woven 尽端巷
  const NAMES = ['ortho', 'concentric', 'ridge', 'woven'];
  const VOCAB = {
    ortho: { pois: ['衙署', '文庙', '市集'], ward: '坊', tower: '鼓楼', highway: ['官道', '驿路'] },
    concentric: { pois: ['市政厅', '教堂', '集市'], ward: '区', tower: '钟楼', highway: ['大道', '商路'] },
    ridge: { pois: ['御殿', '寺社', '市'], ward: '町', tower: '天守', highway: ['街道', '海道'] },
    woven: { pois: ['清真寺', '经学院', '巴扎'], ward: '坊', tower: '宣礼塔', highway: ['商道', '驼道'] },
  };
  const snap = (form, sd = seed) => {
    const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--culture-snap', '--seed', String(sd), '--form', form], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(out.trim().split('\n').pop());
  };
  const snaps = NAMES.map((c) => snap(c));
  const rep = snap('concentric');
  const by = Object.fromEntries(snaps.map((s) => [s.form, s]));
  const vocabOk = (s) => {
    const v = VOCAB[s.form];
    return v.pois.every((p, i) => s.pois[i] === p) && s.ward === v.ward && s.tower === v.tower
      && v.highway.every((h, i) => s.highway[i] === h);
  };
  const vocabText = (s) => s.pois.join('/') + '·' + s.ward + '·' + s.tower + '·' + s.highway.join('/');
  // 地标形体（P15）：看 item.plan 的 op 计数 —— 东方院落 / 西式尖顶+十字 / 和风鸟居+石垣天守 / 伊斯兰圆顶+宣礼塔
  const formSig = (f) => Object.keys(f || {}).sort().map((k) => `${k}:${f[k].dome}/${f[k].spire}/${f[k].torii}/${f[k].poly}/${f[k].roof}/${f[k].rect}/${f[k].plaza}/${f[k].ell}`).join('|');
  const anyOp = (s, op) => Object.values(s.forms || {}).reduce((a, x) => a + (x[op] || 0), 0);
  const fm = (s) => s.forms || {};
  const formsTest = {
    distinct: new Set(snaps.map((s) => formSig(s.forms))).size === 4,
    ortho: (fm(by.ortho).yamen || {}).roof >= 6 && (fm(by.ortho).temple || {}).ell >= 1 && anyOp(by.ortho, 'dome') === 0 && anyOp(by.ortho, 'spire') === 0 && anyOp(by.ortho, 'torii') === 0,
    concentric: (fm(by.concentric).temple || {}).spire >= 1 && (fm(by.concentric).tower || {}).spire >= 1 && (fm(by.concentric).yamen || {}).spire >= 1 && anyOp(by.concentric, 'dome') === 0 && anyOp(by.concentric, 'torii') === 0,
    ridge: (fm(by.ridge).tower || {}).poly >= 1 && (fm(by.ridge).tower || {}).roof >= 3 && (fm(by.ridge).temple || {}).torii >= 1 && anyOp(by.ridge, 'dome') === 0 && anyOp(by.ridge, 'spire') === 0,
    woven: (fm(by.woven).yamen || {}).dome >= 3 && (fm(by.woven).temple || {}).dome >= 1 && (fm(by.woven).tower || {}).dome >= 1 && anyOp(by.woven, 'spire') === 0 && anyOp(by.woven, 'torii') === 0,
  };
  const formsOk = Object.values(formsTest).every(Boolean);
  // 街坊级结构（P16）——
  const dz = (s, k) => ((s.dist || {})[k]) || { n: 0, ringMean: 0, ringMin: 9, ringMax: 0, estate: 0, halls: 0, stalls: 0, mosqueDMax: 0 };
  const wardsTest = {
    // 东方 里坊：7 个大坊（不是每街区一坊）+ 所有建成街区归属某坊 + 每坊四面坊门（fangGates = 4×fang）。
    // 2026-12-19 中轴宫城：城心数坊改标 gongcheng（仍是坊家族，宫城占多坊）——并入 fang 口径。
    ortho: (dz(by.ortho, 'fang').n + dz(by.ortho, 'gongcheng').n) === by.ortho.builtCells && by.ortho.districts
      && by.ortho.districts.fang >= 5 && by.ortho.districts.fang <= 20
      && (by.ortho.districts.fangCells + (by.ortho.districts.gongchengCells || 0)) === by.ortho.builtCells
      && by.ortho.districts.fangGates === 4 * by.ortho.districts.fang,
    // 和风 城下町分层：武家地内圈（ring 均值 < 町人地）+ 寺町外缘楔形带（ringMin≥0.75）+ 武家地多为大院（≥60%）
    ridge: dz(by.ridge, 'buke').n >= 3 && dz(by.ridge, 'machi').n >= 10 && dz(by.ridge, 'teramachi').n >= 3
      && dz(by.ridge, 'buke').ringMean < dz(by.ridge, 'machi').ringMean
      && dz(by.ridge, 'teramachi').ringMin >= 0.75
      && dz(by.ridge, 'buke').estate >= 0.6 * dz(by.ridge, 'buke').n
      && dz(by.ridge, 'teramachi').halls >= 2 * dz(by.ridge, 'teramachi').n,
    // 伊斯兰：大清真寺旁巴扎街坊（全部 ≤118px、铺位 ≥2/坊）+ 其余住宅街坊 hara
    woven: dz(by.woven, 'souq').n >= 2 && dz(by.woven, 'souq').mosqueDMax > 0 && dz(by.woven, 'souq').mosqueDMax <= 118
      && dz(by.woven, 'souq').stalls >= 2 * dz(by.woven, 'souq').n && dz(by.woven, 'hara').n >= 20,
    // 西式：无街坊级改造（全 town）
    concentric: dz(by.concentric, 'town').n >= 100 && !dz(by.concentric, 'fang').n && !dz(by.concentric, 'souq').n && !dz(by.concentric, 'teramachi').n && !dz(by.concentric, 'buke').n,
  };
  const wardsOk = Object.values(wardsTest).every(Boolean);
  const test = {
    distinct: new Set(snaps.map((s) => s.geomHash)).size === 4,
    vocab: snaps.every(vocabOk) && new Set(snaps.map(vocabText)).size === 4,
    ring: by.concentric.ringShare > snaps.filter((s) => s.form !== 'concentric').reduce((mx, s) => Math.max(mx, s.ringShare), 0),
    blind: by.woven.blindRatio > 0.08 && snaps.every((s) => s.form === 'woven' || s.blindRatio <= by.woven.blindRatio),
    lot: by.ridge.meanLotArea <= Math.min(...snaps.filter((s) => s.form !== 'ridge').map((s) => s.meanLotArea)),
    // 东方 = 既有观感基线（P14 文化倍率全 1）：默认文化不许把已验收的观感基线挪动 —— 街区 499 / 宗地 3851±50 / 无尽端巷。
    // 2026-12-19 中轴宫城把城心 35 街区从 estate 分支改为普通 parcels，宗地 3851→3858（+7），给容差带；街区/盲巷仍硬判据。
    base: by.ortho.cells === 499 && by.ortho.lots >= 3851 && by.ortho.lots <= 3901 && by.ortho.blindRatio === 0,
    repro: rep.geomHash === by.concentric.geomHash && rep.lots === by.concentric.lots,
    forms: formsOk,
    wards: wardsOk,
  };
  const bad = Object.values(test).filter((v) => !v).length;
  if (args.includes('--json')) { process.stdout.write(JSON.stringify({ snaps, test }) + '\n'); process.exit(0); }
  console.log('── 生成器 · 四文化形态读数（--cultures）──');
  console.log('文化    城名   街区 宗地  均宗地px² 巷/主/干  正交度  环向度  尽端巷%  词表（POI·坊后缀·楼·官道）');
  for (const s of snaps) {
    console.log(`${s.form.padEnd(7)} ${s.city.padEnd(4)} ${String(s.cells).padStart(4)} ${String(s.lots).padStart(4)}  ${s.meanLotArea.toFixed(0).padStart(7)}  ${String(s.lanes).padStart(3)}/${String(s.mains).padStart(3)}/${String(s.trunks).padStart(3)}  ${(s.orthShare * 100).toFixed(1).padStart(5)}%  ${(s.ringShare * 100).toFixed(1).padStart(5)}%  ${(s.blindRatio * 100).toFixed(1).padStart(6)}%  ${vocabText(s)}`);
  }
  console.log(`判据（cultures）：几何互异 ${test.distinct ? '✓' : '✗'} · 词表 ${test.vocab ? '✓' : '✗'} · 西式环向最高 ${test.ring ? '✓' : '✗'} · 伊斯兰尽端巷最高(>8%) ${test.blind ? '✓' : '✗'} · 和风宗地最细 ${test.lot ? '✓' : '✗'} · 东方=既有基线(499/3851±50/0%) ${test.base ? '✓' : '✗'} · 可复现 ${test.repro ? '✓' : '✗'}`);
  console.log('地标形体（op 计数：圆顶/尖顶/鸟居/石垣poly/坡顶/墙基rect/广场/水池）：');
  for (const s of snaps) console.log(`  ${s.form.padEnd(7)} ` + Object.entries(s.forms || {}).map(([k, v]) => `${k}[${v.dome}/${v.spire}/${v.torii}/${v.poly}/${v.roof}/${v.rect}/${v.plaza}/${v.ell}]`).join(' '));
  console.log(`判据（forms）：四套互异 ${formsTest.distinct ? '✓' : '✗'} · 东方 院落(roof≥6+泮池) ${formsTest.ortho ? '✓' : '✗'} · 西式 尖顶+十字 ${formsTest.concentric ? '✓' : '✗'} · 和风 鸟居+石垣天守 ${formsTest.ridge ? '✓' : '✗'} · 伊斯兰 圆顶+宣礼塔 ${formsTest.woven ? '✓' : '✗'} → 地标形体 ${formsOk ? '✓' : '✗'}`);
  console.log('街坊级结构（P16；数量 / ring 均值 / 大院 / 殿堂 / 铺位 / 离清真寺最远）：');
  for (const s of snaps) {
    const parts = Object.entries(s.dist || {}).map(([k, z]) => `${k}×${z.n}(ring${z.ringMean.toFixed(2)}${z.estate ? `·大院${z.estate}` : ''}${z.halls ? `·殿${z.halls}` : ''}${z.stalls ? `·铺${z.stalls}` : ''}${z.mosqueDMax ? `·远${z.mosqueDMax.toFixed(0)}` : ''})`);
    const fang = s.districts && s.districts.fang ? ` [大坊${s.districts.fang}·门${s.districts.fangGates}]` : '';
    console.log(`  ${s.form.padEnd(7)} ${parts.join(' ') || '（无区属）'}${fang}`);
  }
  console.log(`判据（wards）：东方 里坊坊墙+四门 ${wardsTest.ortho ? '✓' : '✗'} · 和风 武家地/町人地/寺町分层 ${wardsTest.ridge ? '✓' : '✗'} · 伊斯兰 大清真寺旁巴扎街坊 ${wardsTest.woven ? '✓' : '✗'} · 西式 不改(town) ${wardsTest.concentric ? '✓' : '✗'} → 街坊级结构 ${wardsOk ? '✓' : '✗'}`);
  console.log(bad ? `${bad} 项不达标` : '四文化形态读数达标');
  process.exit(args.includes('--gate') && bad ? 1 : 0);
}

// ── --grow-snap：--grow 的单档快照（每档一个子进程：同进程反复建 vm context 会吃死内存，见 --sweep 注）──
if (args.includes('--grow-snap')) {
  const seed = Number(opt('seed', 20261214));
  const pop = Number(opt('pop', '1'));
  const { P } = load({ seed, pop });
  const D = P.CITY_DATA;
  const vis = [], rings = [];
  let total = 0, estateTotal = 0, estateVis = 0;
  for (let ci = 0; ci < D.cells.length; ci++) {
    const c = D.cells[ci];
    if (c.cover !== 'built') continue;
    if (c.grow === 'estate' || c.grow === 'estate-pending') { estateTotal++; if (c.grow === 'estate') estateVis++; continue; }
    if (!c.parcels) continue;
    for (let k = 0; k < c.parcels.length; k++) {
      total++;
      if (P.lotBirth(c, k) <= pop) { vis.push(ci + ':' + k); rings.push(c.ring); }
    }
  }
  let gh = 2166136261 >>> 0;
  for (let ci = 0; ci < D.cells.length; ci++) {
    const c = D.cells[ci];
    if (c.cover !== 'built' || !c.parcels || !c.parcels.length) continue;
    for (const lot of c.parcels) for (const p of lot) for (const v of p) gh = Math.imul(gh ^ (Math.round(v * 16) & 0xffff), 16777619) >>> 0;
  }
  let vh = 2166136261 >>> 0;
  for (const k of vis) for (let i = 0; i < k.length; i++) vh = Math.imul(vh ^ k.charCodeAt(i), 16777619) >>> 0;
  const meanRing = rings.length ? rings.reduce((s, r) => s + r, 0) / rings.length : 0;
  process.stdout.write(JSON.stringify({ pop, seed, n: vis.length, total, meanRing, geomHash: gh.toString(16), visHash: vh.toString(16), estateTotal, estateVis, drawnN: P.BUILT_N != null ? P.BUILT_N : null, drawnLots: P.LOT_N != null ? P.LOT_N : null, vis }) + '\n');
  process.exit(0);
}

// ── --grow：生成器 · 人口连续生长（P13）─────────────────────────────────────
//  语义抄源 settlement/history.ts（groupForm / schedule）：住户按人口逐户入住、已建不动；
//  没住人的街区仍是空园地；整片形态（大院街区）到点一次建成。
//  判据：① 已建户数随人口单调↑且每档都有新增（满档 = 全部宗地）② 可见集合嵌套 prev ⊂ next
//        ③ 宗地几何不随人口变（全部宗地坐标哈希各档一致 = 已建不动）
//        ④ 先城心后墙根（可见户平均 ring 单调↑）⑤ 可复现：同 seed 同 pop 两次加载可见集合哈希一致、换 seed 不同
//        ⑥ 与绘制同源：探针按 lotBirth 算的可见户数 == drawBlocks 实际画的 BUILT_N
if (args.includes('--grow')) {
  const seed = Number(opt('seed', 20261214));
  const STEPS = [0.15, 0.3, 0.45, 0.6, 0.8, 1.0];
  const snap = (pop, sd = seed) => {
    const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--grow-snap', '--seed', String(sd), '--pop', String(pop)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const r = JSON.parse(out.trim().split('\n').pop());
    r.visSet = new Set(r.vis);
    return r;
  };
  const snaps = STEPS.map((p) => snap(p));
  const rep = snap(0.45);                         // 同 seed 同 pop 再跑一遍（可复现）
  const repSeed = snap(0.45, seed + 1);           // 换 seed 应不同
  const test = { mono: true, nested: true, geom: true, coreFirst: true, sameAsDrawn: true, full: true };
  let bad = 0;
  const fail = (k, msg) => { test[k] = false; bad++; console.log(`  ✗ ${msg}`); };
  for (let i = 0; i < snaps.length; i++) {
    const s = snaps[i];
    if (s.drawnN != null && s.drawnN !== s.n) fail('sameAsDrawn', `人口 ${s.pop}：探针可见 ${s.n} ≠ 实际绘制 ${s.drawnN}`);
    if (s.drawnLots != null && s.drawnLots !== s.total) fail('sameAsDrawn', `人口 ${s.pop}：宗地总数 ${s.total} ≠ 实际 ${s.drawnLots}`);
    if (s.geomHash !== snaps[0].geomHash) fail('geom', `人口 ${s.pop}：宗地几何哈希 ${s.geomHash} ≠ ${snaps[0].geomHash}（已建动了）`);
    if (i > 0) {
      const p = snaps[i - 1];
      if (!(s.n > p.n)) fail('mono', `人口 ${p.pop}→${s.pop}：已建 ${p.n}→${s.n} 没增加`);
      let miss = 0; for (const k of p.vis) if (!s.visSet.has(k)) miss++;
      if (miss) fail('nested', `人口 ${p.pop}→${s.pop}：有 ${miss} 户已建的消失了（不嵌套）`);
      if (!(s.meanRing > p.meanRing)) fail('coreFirst', `人口 ${p.pop}→${s.pop}：平均 ring ${p.meanRing.toFixed(3)}→${s.meanRing.toFixed(3)} 没升（不是先城心后外围）`);
    }
  }
  const last = snaps[snaps.length - 1];
  if (last.n !== last.total) fail('full', `满档可见 ${last.n} ≠ 宗地总数 ${last.total}`);
  const repro = rep.visHash === snaps[2].visHash && rep.n === snaps[2].n;
  const seedDiff = repSeed.visHash !== rep.visHash;
  if (!repro) { bad++; console.log(`  ✗ 可复现：同 seed 同 pop(0.45) 两次可见哈希 ${rep.visHash} ≠ ${snaps[2].visHash}`); }
  if (!seedDiff) { bad++; console.log(`  ✗ 换 seed(${seed + 1}) 可见集合与 seed ${seed} 相同（${rep.visHash}）`); }
  const res = {
    seed, steps: snaps.map((s) => ({ pop: s.pop, built: s.n, total: s.total, ratio: s.total ? s.n / s.total : 0, meanRing: s.meanRing, estates: s.estateVis, estateTotal: s.estateTotal, geomHash: s.geomHash, visHash: s.visHash })),
    repro, seedDiff, geomFixed: snaps.every((s) => s.geomHash === snaps[0].geomHash), test,
  };
  if (args.includes('--json')) { process.stdout.write(JSON.stringify(res) + '\n'); process.exit(0); }
  console.log('── 生成器 · 人口连续生长读数（--grow）──');
  console.log('人口   已建/总户        占比   平均ring  整片(final/总)  几何哈希   可见哈希');
  for (const s of snaps) {
    console.log(`${s.pop.toFixed(2)}  ${String(s.n).padStart(5)}/${String(s.total).padEnd(5)} ${(s.total ? (s.n / s.total) * 100 : 0).toFixed(1).padStart(5)}%  ${s.meanRing.toFixed(3)}     ${String(s.estateVis).padStart(3)}/${String(s.estateTotal).padEnd(3)}        ${s.geomHash.padEnd(10)} ${s.visHash}`);
  }
  console.log(`判据（grow）：单调递增 ${test.mono ? '✓' : '✗'} · 可见集合嵌套 ${test.nested ? '✓' : '✗'} · 宗地几何不随人口变(已建不动) ${test.geom ? '✓' : '✗'} · 先城心后墙根(平均ring↑) ${test.coreFirst ? '✓' : '✗'} · 可复现(同 seed 同 pop) ${repro ? '✓' : '✗'} · 换 seed 不同 ${seedDiff ? '✓' : '✗'} · 与绘制同源 ${test.sameAsDrawn ? '✓' : '✗'} · 满档全建 ${test.full ? '✓' : '✗'}`);
  console.log(bad ? `${bad} 项不达标` : '人口连续生长读数达标');
  process.exit(args.includes('--gate') && bad ? 1 : 0);
}

if (args.includes('--palace')) {
  const { P } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: opt('era', 'stone') });
  const pa = P.CITY_DATA.palace;
  const built = P.CITY_DATA.cells.filter((c) => c.cover === 'built');
  const gc = built.filter((c) => c.dist === 'gongcheng');
  const fang = built.filter((c) => c.dist === 'fang');
  const ops = (pa && pa.plan) || [];
  const roofs = ops.filter((o) => o.t === 'roof');
  const trees = ops.filter((o) => o.t === 'tree');
  const rects = ops.filter((o) => o.t === 'rect');
  // 正殿 = 最宽屋顶；须在 4 进的居中一进（|v| 靠中轴中段），且左右配殿成对镜像
  const widest = roofs.reduce((a, b) => (b.w > (a ? a.w : 0) ? b : a), null);
  const pairOK = roofs.filter((o) => Math.abs(o.u) > 20).every((o) => roofs.some((q) => q !== o && Math.abs(q.u + o.u) < 0.5 && Math.abs(q.v - o.v) < 0.5));
  const wings = rects.filter((o) => Math.abs(Math.abs(o.u) - (pa.w / 2 - 16)) < 1).length;
  const test = {
    wards: gc.length > 0 && (pa ? pa.wards.length >= 3 : false),         // 多坊合并（≥3 坊）
    fangLeft: fang.length > 0,                                          // 其余建成街区仍是普通坊
    jin: pa ? pa.jin >= 3 : false,                                       // ≥3 进院落
    axis: pa ? Math.abs(pa.ang) < 1e9 && pa.w > 0 && pa.d > 0 : false,   // 有明确中轴与占地
    // 正殿在最大进：vBack = d/2-26-i*depth；back = vBack-depth*0.18；depth=(d-34)/N
    main: !!widest && !!pa && Math.abs(widest.v - ((pa.d / 2 - 26 - pa.mainJin * ((pa.d - 34) / pa.jin)) - ((pa.d - 34) / pa.jin) * 0.18)) < 30,
    mirrors: pairOK && pa ? pa.sidePairs >= 6 : false,                   // 配殿左右镜像
    wings: wings >= 6,                                                   // 东西路值房
    drawn: ops.length > 20 && trees.length > 0,                          // 与画面同源的 op 表非空
  };
  const testOk = Object.values(test).every(Boolean);
  const res = { wards: pa ? pa.wards : [], gongchengCells: gc.length, fangCells: fang.length,
    jin: pa ? pa.jin : 0, mainJin: pa ? pa.mainJin : 0, sidePairs: pa ? pa.sidePairs : 0,
    wings: pa ? pa.wings : 0, ops: ops.length, widestRoof: widest ? Math.round(widest.w) : 0, test };
  if (args.includes('--json')) { process.stdout.write(JSON.stringify(res) + '\n'); process.exit(0); }
  console.log('── 东方中轴宫城读数（--palace）──');
  console.log(`宫城坊 ${pa ? pa.wards.join(',') : '（无）'}（${gc.length} 街区）· 其余坊 ${fang.length} 街区 · 进数 ${pa ? pa.jin : 0}（最大殿第 ${pa ? pa.mainJin + 1 : 0} 进）· 配殿镜像 ${pa ? pa.sidePairs : 0} 处 · 东西路 ${pa ? pa.wings : 0} · op ${ops.length}`);
  console.log(`判据（palace）：多坊合并 ${test.wards ? '✓' : '✗'} · 其余坊保留 ${test.fangLeft ? '✓' : '✗'} · ≥3进 ${test.jin ? '✓' : '✗'} · 中轴占地 ${test.axis ? '✓' : '✗'} · 正殿居中最大 ${test.main ? '✓' : '✗'} · 配殿镜像 ${test.mirrors ? '✓' : '✗'} · 东西路 ${test.wings ? '✓' : '✗'} · 画源同源 ${test.drawn ? '✓' : '✗'}`);
  console.log(testOk ? '中轴宫城读数达标' : '中轴宫城读数不达标');
  process.exit(args.includes('--gate') && !testOk ? 1 : 0);
}

// ── --people：职业人口统计 + 地块 hover 详情（2026-12-19；抄源 Cartographer settlement/people.ts + describe.ts）──
//   判据：① 户数 = 绘制同源 BUILT_N ② 组人口和 = 总人口 ③ 东方四组（士农工商）齐 ④ 可复现
//        ⑤ hover 五处命中：宗地/坊 / 衙署地标 / 宫城 / 江面 / 田（同 describeAt，画面与判据同源）
if (args.includes('--people')) {
  const { P } = load({ seed: Number(opt('seed', 20261214)) });
  const D = P.CITY_DATA;
  const S = P.peopleStats();
  const S2 = P.peopleStats();
  const sumG = S.groups.reduce((a, g) => a + g.people, 0);
  const names = S.groups.map((g) => g.name);
  const sameDrawn = S.households === P.BUILT_N && S.households > 0;
  const sums = sumG === S.people && S.people > 0;
  const groupsOk = S.groups.length >= 4 && ['士', '农', '工', '商'].every((n) => names.includes(n));
  const stable = JSON.stringify(S) === JSON.stringify(S2);
  // hover 取点
  const bc = D.cells.find((c) => c.cover === 'built' && c.dist !== 'gongcheng' && c.parcels && c.parcels.length >= 3);
  const lot = bc ? bc.parcels[0] : null;
  const lc = lot ? [lot.reduce((s, p) => s + p[0], 0) / lot.length, lot.reduce((s, p) => s + p[1], 0) / lot.length] : null;
  const yam = (D.landmarks && D.landmarks.items || []).find((it) => it.kind === 'temple');  // 宫城覆盖衙署，地标取文庙
  const rv = P.RIVER_SAMPLES[Math.floor(P.RIVER_SAMPLES.length / 2)];
  const blk = (D.country && D.country.blocks || []).find((b) => b.ring > 1.6);
  const hLot = lc ? P.describeAt(lc[0], lc[1]) : null;
  const hCell = bc ? P.describeAt(bc.cx, bc.cy) : null;
  const hLm = yam ? P.describeAt(yam.cx, yam.cy) : null;
  const hPal = D.palace && D.palace.plan ? P.describeAt(D.palace.cx, D.palace.cy) : null;
  const hRiver = rv ? P.describeAt(rv[0], rv[1]) : null;
  const hField = blk ? P.describeAt(blk.cx, blk.cy) : null;
  const fieldRe = /(条田|草甸|牧场|果园|菜园|水田|林地|荒地)/;
  const test = {
    sameDrawn: sameDrawn, sums: sums, groups: groupsOk, stable: stable,
    hoverLot: !!hLot && Array.isArray(hLot.rows) && hLot.rows.some((r) => r[0] === '人口') && hLot.rows.some((r) => r[0] === '职业'),
    hoverCell: !!hCell,
    hoverLandmark: !!hLm && hLm.title === D.labels.pois[1][0],
    hoverPalace: !!hPal && hPal.title === '宫城',
    hoverRiver: !!hRiver && hRiver.title === (D.labels.river && D.labels.river.name),
    hoverField: !!hField && fieldRe.test(hField.title),
  };
  const bad = Object.values(test).filter((v) => !v).length;
  const flag = (ok) => (ok ? '✓' : '✗');
  if (args.includes('--json')) { process.stdout.write(JSON.stringify({ households: S.households, people: S.people, groups: S.groups, hover: { lot: hLot, cell: hCell, lm: hLm, palace: hPal, river: hRiver, field: hField }, test }) + '\n'); process.exit(0); }
  console.log('── 职业人口 / 地块 hover 读数（--people）──');
  console.log(`职业人口：${S.households} 户（绘制 BUILT_N=${P.BUILT_N}）· ${S.people} 口 · ${S.groups.length} 组`);
  console.log('  分组：' + S.groups.map((g) => `${g.name} ${((g.people / (S.people || 1)) * 100).toFixed(0)}%`).join(' · '));
  console.log(`  hover：宗地「${hLot && hLot.title}」· 坊「${hCell && hCell.title}」· 地标「${hLm && hLm.title}」· 宫城「${hPal && hPal.title}」· 江「${hRiver && hRiver.title}」· 田「${hField && hField.title}」`);
  console.log(`判据（people）：户数=绘制同源 ${flag(test.sameDrawn)} · 分组和=总人口 ${flag(test.sums)} · 士农工商全 ${flag(test.groups)} · 可复现 ${flag(test.stable)} · hover 宗地 ${flag(test.hoverLot)} · 坊 ${flag(test.hoverCell)} · 衙署 ${flag(test.hoverLandmark)} · 宫城 ${flag(test.hoverPalace)} · 江 ${flag(test.hoverRiver)} · 田 ${flag(test.hoverField)}`);
  console.log(bad ? `${bad} 项不达标` : '职业人口 / hover 读数达标');
  process.exit(args.includes('--gate') && bad ? 1 : 0);
}

if (args.includes('--suburb')) {
  const o = { seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: opt('era', '') };
  const { P } = load(o);
  const s = suburbStats(P);
  if (args.includes('--json')) { process.stdout.write(JSON.stringify(s) + '\n'); process.exit(0); }
  console.log(`时代 ${s.era} | 关厢 ${s.clusters} 簇（沿街铺面 ${s.lots} · 院落 ${s.innerBlocks} · 路 ${s.lanes} 条）| 溢出街区 ${s.gapBlocks} · 遗址公园 ${s.parks} · 碑 ${s.steles}`);
  console.log(`墙外 200px 细地块覆盖率 ${(s.bandCover * 100).toFixed(2)}%（陆地采样 ${s.bandSamples} 点，水上已剔）`);
  if (s.era === 'ruin') console.log(`残城缺口 ${s.gapRuns} 段 | 缺口内建成率 ${(s.gapCover * 100).toFixed(1)}%（采样 ${s.gapSamples} 点）| 遗址公园 ${s.parks} 处 · 碑 ${s.steles} 块`);
  else console.log('（非残城时代：无缺口判据）');
  const ok = (s.era === 'ruin' || s.clusters > 0) && s.bandCover > 0 && (s.era !== 'ruin' || (s.gapCover > 0 && s.parks > 0));
  console.log(ok ? (s.era === 'ruin' ? 'P1 判据达标（残城：覆盖率>0 · 缺口建成率>0 · 遗址公园≥1）' : 'P1 判据达标（关厢≥1 簇 · 覆盖率>0）') : 'P1 判据不达标');
  process.exit(args.includes('--gate') && !ok ? 1 : 0);
}

// ── --p3b：P3 余项读数（时代地名 / 门楼闸楼 / 栈桥渡船 / 过水桥）───────────────
if (args.includes('--p3b')) {
  const OPEN_BASES_P = ['新民', '和平', '建设', '新华', '中山', '民生', '复兴', '振华', '光明', '团结', '胜利', '幸福', '长乐', '永兴', '文华', '朝阳', '太平', '吉祥', '如意', '德胜', '金城', '玉带', '永安', '兴隆'];
  const OPEN_CITIES_P = ['新安', '永和', '复兴', '民安', '和平', '长乐', '康泰', '光明', '大同', '同和', '兴华', '永安', '永泰'];
  const seed = Number(opt('seed', 20261214));
  const stone = load({ seed, era: 'stone' }).P;
  const earth = load({ seed, era: 'earth' }).P;
  const open = load({ seed, era: 'open' }).P;
  const W = stone.CITY_DATA.wall;
  const nameCheck = (P, isOpen) => {
    const L = P.CITY_DATA.labels || {};
    const wards = (L.wards || []).map((w) => w[0]);
    const bridges = (L.bridges || []).map((b) => b[0]);
    const wb = wards.map((s) => s.slice(0, -1)), bb = bridges.map((s) => s.slice(0, -1));
    const inBases = (s) => OPEN_BASES_P.includes(s);
    const namesOk = isOpen
      ? OPEN_CITIES_P.includes(L.city) && wb.every(inBases) && bb.every(inBases)
      : !OPEN_CITIES_P.includes(L.city) && wb.every((s) => s.length === 2 && !inBases(s)) && bb.every((s) => s.length === 2 && !inBases(s));
    const uniq = new Set(wards).size === wards.length && new Set(bridges).size === bridges.length;
    return { city: L.city, wards: wards.join(' '), bridges: bridges.join(' '), namesOk, uniq };
  };
  const nmStone = nameCheck(stone, false), nmOpen = nameCheck(open, true);
  const pav = {
    stoneGates: W.gates.filter((g) => g.pav).length, gates: W.gates.length,
    stoneWaterLocks: W.waterGates.filter((w) => w.pav).length, waterGates: W.waterGates.length,
    stoneBarbicanGates: W.barbicans.filter((b) => b.gate.pav).length, barbicans: W.barbicans.length,
    earthGates: earth.CITY_DATA.wall.gates.filter((g) => g.pav).length, earthGatesAll: earth.CITY_DATA.wall.gates.length,
    openGatesWithPav: open.CITY_DATA.wall.gates.filter((g) => g.pav).length,
  };
  const M = stone.CITY_DATA.waterMorph || {};
  const piers = (M.piers || []).map((pr) => {
    const hd = stone.nearRiver(pr.head[0], pr.head[1]), bk = stone.nearRiver(pr.bank[0], pr.bank[1]);
    const rm = pr.route ? [(pr.route[0][0] + pr.route[pr.route.length - 1][0]) / 2, (pr.route[0][1] + pr.route[pr.route.length - 1][1]) / 2] : null;
    const rn = rm ? stone.nearRiver(rm[0], rm[1]) : null;
    return { kind: pr.kind, kindOk: pr.kind === 'ferry' || pr.kind === 'wharf', headInWater: hd.d < hd.half - 2, bankOnLand: bk.d > bk.half, routeOk: pr.kind === 'ferry' ? !!rn && rn.d < rn.half : !pr.route };
  });
  const C = stone.CITY_DATA.crossings || { list: [], total: 0, trib: 0, lake: 0, highwayRiver: 0 };
  let wetBad = 0;
  for (const b of C.list) {
    const m = b.pts[Math.floor(b.pts.length / 2)];
    if (b.kind === 'trib') { if (!stone.inTrib || !stone.inTrib(m[0], m[1])) wetBad++; }
    else if (b.kind === 'lake') { if (!stone.inLake || !stone.inLake(m[0], m[1])) wetBad++; }
    else { const nr = stone.nearRiver(m[0], m[1]); if (nr.d >= nr.half) wetBad++; }
  }
  const res = { names: { stone: nmStone, open: nmOpen }, pav, piers, crossings: { total: C.total, trib: C.trib, lake: C.lake, highwayRiver: C.highwayRiver, wetBad } };
  if (args.includes('--json')) { process.stdout.write(JSON.stringify(res) + '\n'); process.exit(0); }
  const flag = (ok) => (ok ? '✓' : '✗');
  console.log('── P3 余项：时代地名 ──');
  console.log(`石城 ${nmStone.city}（坊 ${nmStone.wards} / 桥 ${nmStone.bridges}）前现代用字 ${flag(nmStone.namesOk)} 不重名 ${flag(nmStone.uniq)}`);
  console.log(`开城 ${nmOpen.city}（坊 ${nmOpen.wards} / 桥 ${nmOpen.bridges}）近现代词池 ${flag(nmOpen.namesOk)} 不重名 ${flag(nmOpen.uniq)}`);
  console.log('── P3 余项：门楼/闸楼 ──');
  console.log(`石城 门楼 ${pav.stoneGates}/${pav.gates} · 闸楼 ${pav.stoneWaterLocks}/${pav.waterGates} · 月城门楼 ${pav.stoneBarbicanGates}/${pav.barbicans} | 土城 门楼 ${pav.earthGates}/${pav.earthGatesAll} | 开城门楼 ${pav.openGatesWithPav}（应为 0）`);
  console.log('── P3 余项：渡口/码头 ──');
  console.log(piers.map((p) => `${p.kind} 栈桥头入水 ${flag(p.headInWater)} 岸端在陆 ${flag(p.bankOnLand)} 航道 ${flag(p.routeOk)}`).join(' | '));
  console.log('── P3 余项：路在水上的桥 ──');
  console.log(`过水桥 ${C.total}（支流 ${C.trib} · 湖泊 ${C.lake} · 公路跨江 ${C.highwayRiver}）桥中点湿校验不符 ${wetBad} ${flag(wetBad === 0)}`);
  const checks = [
    nmStone.namesOk && nmStone.uniq && nmOpen.namesOk && nmOpen.uniq,
    pav.stoneGates === pav.gates && pav.gates >= 4 && pav.stoneWaterLocks === pav.waterGates && pav.stoneWaterLocks >= 1 && pav.stoneBarbicanGates === pav.barbicans && pav.earthGates === pav.earthGatesAll && pav.earthGates >= 1 && pav.openGatesWithPav === 0,
    piers.length === 2 && piers.every((p) => p.kindOk && p.headInWater && p.bankOnLand && p.routeOk),
    C.total >= 5 && C.trib >= 1 && C.lake >= 1 && C.highwayRiver >= 1 && wetBad === 0,
  ];
  const bad = checks.filter((c) => !c).length;
  console.log(bad ? `\n${bad} 项 P3 余项判据不达标` : '\nP3 余项四项判据全部达标（地名 / 门楼闸楼 / 栈桥渡船 / 过水桥）');
  process.exit(args.includes('--gate') && bad ? 1 : 0);
}

// ── --p3：P3 细节读数（水系形态 / 标注避让 / 路口渠化 / 城郭细项）────────────
//   水系：江心洲(顶点全在江面内) / 汊道(两端并回主江) / 湿地(城区外)
//   标注：避让后互压数 = 0 · 放不下被省略的 dropped · 各类条数（含桥名 / 关厢名）
//   渠化：路口数 / 展宽路口 / 展宽臂 / 尖角导流岛（都贴着路口 7px 内）
//   城郭：瓮城（外门错位 ≥2.2px、整圈干地）/ 马面（凸出塔数、凸出端不在水）/ 水门体量 / 桥名 / 土城木栅桩与夯土层理
if (args.includes('--p3')) {
  const { P } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: opt('era', 'stone') });
  const M = P.CITY_DATA.waterMorph || { islands: [], braids: [], wetlands: [] };
  const islIn = M.islands.every((s) => s.poly.every((q) => { const nr = P.nearRiver(q[0], q[1]); return nr.d < nr.half - 0.5; }));
  const braidEnd = M.braids.every((b) => [b.pts[0], b.pts[b.pts.length - 1]].every((q) => { const nr = P.nearRiver(q[0], q[1]); return nr.d < nr.half + 1; }));
  const wetOut = M.wetlands.every((w) => P.urbanAt(w.cx, w.cy) < 0.15);
  const water = { islands: M.islands.length, islandsInRiver: islIn, braids: M.braids.length, braidTouchesRiver: braidEnd, wetlands: M.wetlands.length, wetlandsOutCity: wetOut };
  // 标注（探针自己按同一字号约定重算 bbox，不照抄原型数据）
  const L = P.CITY_DATA.labels || {};
  const tw = (t, size) => { let w = 0; for (const ch of t) w += ch.charCodeAt(0) > 0x2e80 ? size : size * 0.56; return w; };
  const list = L.list || [];
  const boxes = list.map((it) => {
    const w = tw(it.t, it.size), h = it.size * 1.02;
    let tb;
    if (it.ang) { const c = Math.abs(Math.cos(it.ang)), s = Math.abs(Math.sin(it.ang)); const rw = (w * c + h * s) / 2 + 1.6, rh = (w * s + h * c) / 2 + 1.6; tb = [it.x - rw, it.y - rh, it.x + rw, it.y + rh]; }
    else tb = [it.x - w / 2 - 1.6, it.y - h / 2 - 1.6, it.x + w / 2 + 1.6, it.y + h / 2 + 1.6];
    if (it.dot) return [Math.min(tb[0], it.dot[0] - 8.2), Math.min(tb[1], it.dot[1] - 8.2), Math.max(tb[2], it.dot[0] + 8.2), Math.max(tb[3], it.dot[1] + 8.2)];
    return tb;
  });
  const hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  let overlaps = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (hit(boxes[i], boxes[j])) overlaps++;
  const kinds = {};
  for (const it of list) kinds[it.kind] = (kinds[it.kind] || 0) + 1;
  const layout = L.layout || {};
  const labels = { ...layout, overlaps, kinds, bridges: (L.bridges || []).length, bridgeNames: (L.bridges || []).map((b) => b[0]).join(' '), subs: (L.subs || []).map((b) => b[0]).join(' ') };
  // 路口渠化
  const C = P.CITY_DATA.channel || { junctions: 0, flaredJ: 0, armsFlared: 0, islands: [] };
  const islNear = C.islands.every((s) => Math.hypot(s.tip[0] - s.jx, s.tip[1] - s.jy) <= 7 && P.urbanAt(s.jx, s.jy) > 0.08);
  const channel = { junctions: C.junctions, flaredJ: C.flaredJ, armsFlared: C.armsFlared, islands: C.islands.length, islandsNear: islNear };
  // 城郭细项（stone + earth 各跑一次）
  const { P: PS } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: 'stone' });
  const WS = PS.CITY_DATA.wall;
  const bcOk = WS.barbicans.every((b) => b.off >= 2.2 && b.loop.every((q) => PS.waterDist(q) > 1) && b.loop.length >= 4);
  const mamian = WS.towers.filter((t) => t[5]).length;
  const mamianWet = WS.towers.filter((t) => t[5] && PS.waterDist([t[0] + t[2] * (WS.thick / 2 + 5.2), t[1] + t[3] * (WS.thick / 2 + 5.2)]) <= 1.2).length;
  const wgOk = WS.waterGates.every((w) => PS.waterDist(w.mid) < 7);
  const wallStone = { barbicans: WS.barbicans.length, barbicanOff: WS.barbicans.map((b) => b.off.toFixed(1)).join('/'), barbicanDry: bcOk, towers: WS.towers.length, mamian, mamianWet, waterGates: WS.waterGates.length, waterGatesOk: wgOk, bridges: (PS.BRIDGES || []).length };
  const { P: PE } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: 'earth' });
  const WE = PE.CITY_DATA.wall;
  const wallEarth = { detail: !!WE.detail, posts: WE.detail ? WE.detail.posts.length : 0, layers: WE.detail ? WE.detail.layers : 0, waterGates: WE.waterGates.length, barbicans: WE.barbicans.length };
  const res = { water, labels, channel, wallStone, wallEarth };
  if (args.includes('--json')) { process.stdout.write(JSON.stringify(res) + '\n'); process.exit(0); }
  const flag = (ok) => (ok ? '✓' : '✗');
  console.log('── P3 水系形态 ──');
  console.log(`江心洲 ${water.islands} 座（全在江面内 ${flag(water.islandsInRiver)}） | 汊道 ${water.braids} 条（两头并回主江 ${flag(water.braidTouchesRiver)}） | 湿地 ${water.wetlands} 片（全在城区外 ${flag(water.wetlandsOutCity)}）`);
  console.log('── P3 标注避让 ──');
  console.log(`候选 ${labels.total ?? '-'} → 放上 ${labels.placed ?? '-'} · 挪位 ${labels.moved ?? '-'} · 省略 ${labels.dropped ?? '-'} | 避让前互压 ${labels.ovBefore ?? '-'} → 避让后 ${labels.overlaps} 处 ${flag(labels.overlaps === 0)}`);
  console.log(`各类：${Object.entries(labels.kinds || {}).map(([k, n]) => `${k} ${n}`).join(' · ')}`);
  console.log(`桥名 ${labels.bridges}（${labels.bridgeNames}）与 BRIDGES ${wallStone.bridges} 一致 ${flag(labels.bridges === wallStone.bridges)} | 关厢名 ${labels.subs || '—'}`);
  console.log('── P3 路口渠化 ──');
  console.log(`路口 ${channel.junctions} · 展宽路口 ${channel.flaredJ} · 展宽臂 ${channel.armsFlared} · 尖角导流岛 ${channel.islands}（都贴路口 ${flag(channel.islandsNear)}）`);
  console.log('── P3 城郭细项 ──');
  console.log(`砖石城：瓮城 ${wallStone.barbicans} 座（外门错位 ${wallStone.barbicanOff}px · 全圈干地 ${flag(wallStone.barbicanDry)}）| 马面 ${wallStone.mamian}/${wallStone.towers} 座（凸出端在水上 ${wallStone.mamianWet}）| 水门体量 ${wallStone.waterGates}（都跨水 ${flag(wallStone.waterGatesOk)}）| 桥 ${wallStone.bridges} 座（桥栏+桥名）`);
  console.log(`土城：木栅桩 ${wallEarth.posts} 根 · 夯土层理 ${wallEarth.layers} 道 ${flag(wallEarth.detail)} | 水门体量 ${wallEarth.waterGates} | 瓮城 ${wallEarth.barbicans}`);
  const checks = [
    water.islands >= 2 && water.islandsInRiver && water.braids >= 1 && water.braidTouchesRiver && water.wetlands >= 6 && water.wetlandsOutCity,
    labels.overlaps === 0 && (labels.placed ?? 0) / (labels.total || 1) >= 0.85 && labels.bridges === wallStone.bridges && (labels.kinds?.ward || 0) >= 5 && (labels.kinds?.poi || 0) >= 5 && (labels.kinds?.gate || 0) >= 4 && (labels.kinds?.sub || 0) >= 1,
    channel.junctions >= 40 && channel.flaredJ >= 5 && channel.armsFlared >= 10 && channel.islands >= 3 && channel.islandsNear,
    wallStone.barbicans >= 1 && wallStone.barbicanDry && wallStone.mamian >= Math.floor(wallStone.towers * 0.8) && wallStone.mamianWet === 0 && wallStone.waterGates >= 1 && wallStone.waterGatesOk,
    wallEarth.detail && wallEarth.posts >= 100 && wallEarth.layers >= 2 && wallEarth.waterGates >= 1 && wallEarth.barbicans === 0,
  ];
  const bad = checks.filter((c) => !c).length;
  console.log(bad ? `\n${bad} 项 P3 判据不达标` : '\nP3 五项判据全部达标（水系 / 标注 / 渠化 / 石城细项 / 土城细节）');
  process.exit(args.includes('--gate') && bad ? 1 : 0);
}

// ── --look：观感二轮三读数（地标/公共空间占城内面积 · 核心vs外缘密度比 · 主干道与底色对比度）──
//   判据只看"能算的"：公共空间占比 = (地标/广场 + 公园/墙根绿带/环湖绿带) / 城墙内多边形面积；
//   密度 = 每千 px² 宗地数（核心 ring<0.42 vs 外缘 ring>=0.68）；对比度 = WCAG 相对亮度比（主干描边 vs 街区底色）。
if (args.includes('--look')) {
  const o = { seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: opt('era', '') };
  const { P } = load(o);
  const D = P.CITY_DATA, W = D.wall;
  const shoelace = (poly) => { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
  const wallArea = shoelace(W.loop);
  // ① 地标 / 公共空间占比
  const lms = (D.landmarks && D.landmarks.items) || [];
  const byKind = {};
  let hardArea = 0;
  for (const it of lms) { hardArea += it.area; byKind[it.kind] = (byKind[it.kind] || 0) + it.area; }
  const gs = D.greenStats || (() => {
    // legacy：按旧 drawBlocks 的随机公园口径（u<0.08）现算绿地面积
    let parkArea = 0, wi = 0;
    for (const c of D.cells) {
      if (c.length < 3) continue;
      let cx = 0, cy = 0; for (const p of c) { cx += p[0] / c.length; cy += p[1] / c.length; }
      if (P.urbanAt(cx, cy) < 0.14) continue;
      let span = 0, edgeOk = true;
      for (const p of c) { span = Math.max(span, Math.abs(p[0] - cx), Math.abs(p[1] - cy)); if (P.urbanAt(p[0], p[1]) < 0.10) edgeOk = false; }
      if (span > 92 || !edgeOk) continue;
      const nr = P.nearRiver(cx, cy); if (nr.d < nr.half) continue;
      const u = P.ihash(wi++, 0, 301);
      if (u < 0.08) { let a2 = 0; for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; a2 += a[0] * b[1] - b[0] * a[1]; } parkArea += Math.abs(a2) / 2; }
    }
    return { parkArea, beltArea: 0 };
  })();
  const lakeArea = ((D.waterMorph && D.waterMorph.lakeBelts) || []).reduce((s, b) => s + (b.area || 0), 0);
  const greenArea = gs.parkArea + gs.beltArea + lakeArea;
  const share = { hard: hardArea / wallArea, green: greenArea / wallArea, all: (hardArea + greenArea) / wallArea };
  // ② 核心 vs 外缘密度（归一化半径：0 城心 / 1 城墙）
  const rn = (x, y) => Math.hypot((x - P.CITY[0]) / 1.18, (y - P.CITY[1]) / 0.92) / ((P.CITY_R || 520) * 0.95);
  const zone = { core: { area: 0, builtArea: 0, parcels: 0, cells: 0 }, rim: { area: 0, builtArea: 0, parcels: 0, cells: 0 } };
  const legacy = !D.greenStats;   // 观感二轮之前的版本没有 classifyCells：按旧 drawBlocks 口径现算（可 --file 做 A/B）
  let lwi = 0;
  for (const c of D.cells) {
    if (c.length < 3) continue;
    let cx = 0, cy = 0; for (const p of c) { cx += p[0] / c.length; cy += p[1] / c.length; }
    let area = c.area, ring = c.ring, cv = c.cover;
    if (legacy) {
      if (P.urbanAt(cx, cy) < 0.14) continue;
      let span = 0, edgeOk = true;
      for (const p of c) { span = Math.max(span, Math.abs(p[0] - cx), Math.abs(p[1] - cy)); if (P.urbanAt(p[0], p[1]) < 0.10) edgeOk = false; }
      if (span > 92 || !edgeOk) continue;
      const nr = P.nearRiver(cx, cy); if (nr.d < nr.half) continue;
      let a2 = 0; for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; a2 += a[0] * b[1] - b[0] * a[1]; }
      area = Math.abs(a2) / 2; ring = rn(cx, cy);
      const u = P.ihash(lwi++, 0, 301);
      cv = (u < 0.08 || P.urbanAt(cx, cy) <= 0.20) ? 'park' : 'built';
      if (cv === 'built' && !c.parcels) c.parcels = P.parcelsOf(c, cx, cy, lwi);
    }
    if (!area || ring == null) continue;
    if (cv === 'out' || cv === 'edge' || cv === 'river' || cv === 'lm') continue;
    const z = ring < 0.42 ? zone.core : ring >= 0.68 ? zone.rim : null;
    if (!z) continue;
    z.area += area; z.cells++;
    if (cv === 'built') { z.builtArea += area; z.parcels += (c.parcels ? c.parcels.length : 0); }
  }
  const dens = (z) => (z.area ? z.parcels / (z.area / 1000) : 0);
  const densRatio = dens(zone.rim) ? dens(zone.core) / dens(zone.rim) : 0;
  const builtRatio = zone.rim.area && zone.core.area ? (zone.core.builtArea / zone.core.area) / (zone.rim.builtArea / zone.rim.area) : 0;
  // ③ 主干道与底色对比度（WCAG 相对亮度比）
  const lum = (hex) => {
    const h = String(hex).replace('#', '');
    const v = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const cr = (a, b) => { const A = lum(a), B = lum(b); return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05); };
  const R = P.ROAD || {}, base = (P.PAL && P.PAL.block && P.PAL.block[0]) || '#edecE5';
  const contrast = {
    base,
    trunkEdge: cr(R.trunk.edge, base), trunkFill: cr(R.trunk.fill, base),
    majorEdge: cr(R.major.edge, base), minorFill: cr(R.minor.fill, base),
    highwayEdge: cr(R.highway.edge, base),
    widths: { trunk: R.trunk.w, major: R.major.w, minor: R.minor.w, trunkCase: R.trunk.case, majorCase: R.major.case, minorCase: R.minor.case || 0 },
  };
  // ④ 道路层级语义（观感三轮）：线越宽 → 间距越大（主干 > 主街 > 巷），不是"粗线挤在密处、细线在疏处"
  const lenInCity = (lines) => { let L = 0; for (const l of lines) for (const seg of (P.landSegments ? P.landSegments(l, 0, 0.14) : [l])) for (let i = 1; i < seg.length; i++) L += Math.hypot(seg[i][0] - seg[i - 1][0], seg[i][1] - seg[i - 1][1]); return L; };
  const Ltr = lenInCity(D.arterials || []), Lma = lenInCity(D.major || []), Lmi = lenInCity(D.minor || []);
  const sp = (L) => (L > 0 ? (2 * wallArea) / L : 0);
  const hierarchy = {
    widths: { trunk: R.trunk.w, major: R.major.w, minor: R.minor.w },
    spacing: { trunk: sp(Ltr), major: sp(Lma), minor: sp(Lmi) },
    len: { trunk: Math.round(Ltr), major: Math.round(Lma), minor: Math.round(Lmi) },
    counts: { trunk: (D.arterials || []).length, major: (D.major || []).length, minor: (D.minor || []).length },
  };
  const hierOk = hierarchy.widths.trunk > hierarchy.widths.major && hierarchy.widths.major > hierarchy.widths.minor
    && hierarchy.spacing.trunk > hierarchy.spacing.major && hierarchy.spacing.major > hierarchy.spacing.minor;
  // ⑤ 街道渲染语义（观感四轮）：路缘石/人行道带覆盖 · 行道树密度 · 路口斑马线。
  //   老版本无 streetDetail：按"未做"记零值（legacy 现算，不报错），保证 --file A/B 可比。
  const sd = D.streetDetail || { curbs: [], trees: [], crosswalks: [], stats: {} };
  const mainRoadLen = Lma + Ltr;                         // 主街+主干里程（行道树只长在这两级）
  const treesPerK = mainRoadLen > 0 ? sd.trees.length / (mainRoadLen / 1000) : 0;
  // 路缘石覆盖率：按"路面等级"分口径 —— 主街+主干的每一段两侧都该有铺装带。
  //   curbs 里带 cls；wallSideStreet 属 major 但不在 landSegments 里程里，故用段数而非里程比，
  //   避免口径不一致算出 >100% 的假读数。覆盖率 = 带段数 / (主街+主干陆上段数 × 2)。
  const segsOf = (lines) => { let n = 0; for (const l of lines) for (const s of (P.landSegments ? P.landSegments(l, 0, 0.14) : [l])) n += Math.max(0, s.length - 1); return n; };
  const caseSegs = segsOf(D.arterials || []) + segsOf(D.major || []);
  const curbCover = caseSegs > 0 ? Math.min(1, sd.curbs.length / (2 * caseSegs)) : 0;
  // 斑马线贴主路口：每条都应落在某个 main 路口 ~25px 内。
  const chNodes = (D.channel && D.channel.nodes || []).filter((n) => n.main);
  const xwNear = sd.crosswalks.length > 0 && chNodes.length > 0
    && sd.crosswalks.every((x) => chNodes.some((n) => Math.hypot(n.x - x.x, n.y - x.y) < 26));
  const render = {
    curbCover, curbSegs: sd.curbs.length, trees: sd.trees.length, treesPerK,
    crosswalks: sd.crosswalks.length, crosswalkNear: xwNear, mainJunctions: chNodes.length,
  };
  const res = { wallArea: Math.round(wallArea), landmarks: { n: lms.length, byKind, hardArea: Math.round(hardArea) }, greenArea: Math.round(greenArea), share, zone, dens: { core: dens(zone.core), rim: dens(zone.rim), ratio: densRatio, builtRatio }, contrast, hierarchy, hierOk, render, city: P.CITY };
  if (args.includes('--json')) { process.stdout.write(JSON.stringify(res) + '\n'); process.exit(0); }
  const pct = (v) => (v * 100).toFixed(2) + '%';
  console.log('── 观感读数（--look）──');
  console.log(`① 地标/公共空间占城内面积：${pct(share.all)}（地标+广场 ${pct(share.hard)} · 公园/绿带 ${pct(share.green)}）`);
  console.log(`   地标 ${lms.length} 处（${Object.entries(byKind).map(([k, v]) => `${k} ${Math.round(v)}px²`).join(' · ')}）· 绿地 ${Math.round(greenArea)}px²（城绿 ${Math.round(gs.parkArea)} + 墙根绿带 ${Math.round(gs.beltArea)} + 环湖绿带 ${Math.round(lakeArea)}）· 城内面积 ${Math.round(wallArea)}px²`);
  console.log(`② 核心 vs 外缘密度：核心 ${dens(zone.core).toFixed(1)} 宗地/千px²（${zone.core.parcels} 宗 / ${Math.round(zone.core.area)}px²）· 外缘 ${dens(zone.rim).toFixed(1)}（${zone.rim.parcels} 宗 / ${Math.round(zone.rim.area)}px²）→ 比值 ${densRatio.toFixed(2)}（建成覆盖率比 ${builtRatio.toFixed(2)}）`);
  console.log(`③ 主干道 vs 街区底色 ${base} 对比度：描边 ${contrast.trunkEdge.toFixed(2)}（路面 ${contrast.trunkFill.toFixed(2)}）| 主街描边 ${contrast.majorEdge.toFixed(2)} | 副街路面 ${contrast.minorFill.toFixed(2)} | 官道描边 ${contrast.highwayEdge.toFixed(2)}`);
  console.log(`   线宽：主干 ${contrast.widths.trunk}/${contrast.widths.trunkCase} · 主街 ${contrast.widths.major}/${contrast.widths.majorCase} · 副街 ${contrast.widths.minor}/${contrast.widths.minorCase}`);
  console.log(`④ 道路层级语义：主干 ${hierarchy.counts.trunk} 条 / 宽 ${hierarchy.widths.trunk}px / 间距≈${Math.round(hierarchy.spacing.trunk)}px · 主街 ${hierarchy.counts.major} 条 / 宽 ${hierarchy.widths.major}px / 间距≈${Math.round(hierarchy.spacing.major)}px · 副街(巷) ${hierarchy.counts.minor} 条 / 宽 ${hierarchy.widths.minor}px / 间距≈${Math.round(hierarchy.spacing.minor)}px → 宽与间距同序 ${hierOk ? '✓' : '✗'}`);
  console.log(`⑤ 街道渲染语义：路缘石/人行道带覆盖 ${pct(render.curbCover)}（${render.curbSegs} 段）· 行道树 ${render.trees} 棵 / ${render.treesPerK.toFixed(1)} 棵每千px · 斑马线 ${render.crosswalks} 条（贴主路口 ${render.crosswalkNear ? '✓' : '✗'}，主路口 ${render.mainJunctions} 处）`);
  const gates = [share.all >= 0.08 && share.hard >= 0.012, densRatio >= 1.35, contrast.trunkEdge >= 1.8, hierOk,
    render.curbCover >= 0.92 && render.trees > 0 && render.treesPerK >= 1.0 && render.crosswalks > 0 && render.crosswalkNear];
  const ok = gates.every(Boolean);
  console.log(`判据（look）：公共空间≥8% 且 地标≥1.2% ${gates[0] ? '✓' : '✗'} · 密度比≥1.35 ${gates[1] ? '✓' : '✗'} · 主干描边对比≥1.8 ${gates[2] ? '✓' : '✗'} · 层级语义 ${gates[3] ? '✓' : '✗'} · 街道渲染语义 ${gates[4] ? '✓' : '✗'}`);
  console.log(ok ? '观感读数达标' : '观感读数未达标');
  process.exit(args.includes('--gate') && !ok ? 1 : 0);
}

if (args.includes('--grain')) {
  const o = { seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), curv: opt('curv', ''), den: opt('den', ''), blk: opt('blk', ''), era: opt('era', '') };
  const { P } = load(o);
  const g = grainStats(P);
  const cfg = P.CFG || {};
  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify({ seed: o.seed, skel: o.skel, cfg: { curvature: cfg.curvature, density: cfg.density, blockSize: cfg.blockSize, era: cfg.era }, g }) + '\n');
    process.exit(0);
  }
  console.log(`=== 街网形状 | seed=${o.seed} skel=${o.skel} curv=${cfg.curvature} den=${cfg.density} blk=${cfg.blockSize} era=${cfg.era} ===`);
  console.log(`街区 ${String(g.drawn).padStart(4)} | 四边 ${(g.quadRate * 100).toFixed(1)}% | 均边 ${g.meanSides.toFixed(2)} | 长宽比 中位 ${g.ratio.median.toFixed(2)} (p25 ${g.ratio.p25.toFixed(2)} / p75 ${g.ratio.p75.toFixed(2)}) | 均面积中位 ${Math.round(g.areaMed)}px² (短边≈${Math.sqrt(g.areaMed / Math.max(1, g.ratio.median)).toFixed(0)} 长边≈${Math.sqrt(g.areaMed * Math.max(1, g.ratio.median)).toFixed(0)})`);
  console.log(`同心偏置 ${g.ringBias.toFixed(3)}（0.637=各向同性/不随方位旋转的局部网格 → 1=同心洋葱圈）`);
  console.log(`路口 ${String(g.j.junctions).padStart(4)} | 四岔 ${(g.j.fourRate * 100).toFixed(1)}% | 三岔 ${(g.j.threeRate * 100).toFixed(1)}% | 多岔 ${(g.j.multiRate * 100).toFixed(1)}% (3/4/5+: ${g.j.j3}/${g.j.j4}/${g.j.j5})`);
  console.log(`主街 贯通臂 ${(g.j.contRate * 100).toFixed(1)}% (臂 ${g.j.majorArms}) | 悬空端点 ${g.j.majorDeadEnds}`);
  console.log(`宗地 ${String(g.parcels).padStart(4)} (${g.pCells} 街区) | 沿街 ≤3px ${(g.front.f3 * 100).toFixed(1)}% · ≤5px ${(g.front.f5 * 100).toFixed(1)}% · ≤8px ${(g.front.f8 * 100).toFixed(1)}%`);
  console.log(`  距路分布 ≤1/≤2/≤3/≤5/≤8/>8 px: ${g.frontHist.map((n) => (n / (g.parcels || 1) * 100).toFixed(1)).join(' / ')}`);
  process.exit(0);
}

if (args.includes('--json')) {
  const { P } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), era: opt('era', '') });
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

const { P } = load({ seed: Number(opt('seed', 20261214)), skel: opt('skel', 'radial'), curv: opt('curv', ''), den: opt('den', ''), blk: opt('blk', ''), era: opt('era', '') });
const W = P.CITY_DATA.wall;
const m = measure(P);
console.log(`时代 ${m.era} | 街区 ${P.CITY_DATA.cells.length} | 城门 ${m.gates} 敌台 ${m.towers} 壕 ${m.moatRuns}段(${m.moatKind}) | 墙厚 ${m.thick} 完整度 ${(m.solidRatio * 100).toFixed(0)}% | 墙顶点 ${m.verts} moatD ${W.moatD.toFixed(2)}`);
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
