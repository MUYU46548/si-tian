#!/usr/bin/env node
/**
 * weld-same-owner-bridges.mjs — 把“split 4-way”的同势力短桥焊成一个四叉点（2026-12-14）
 *
 * 背景：国界六线带在 314% 还有断点。实测两处断点是**同一座桥的两端**：
 * 一个四叉被拆成两个三叉点，中间连着一条同势力省界（0.5~4 world units）。
 * 面遍历不能跨同势力边（非流形），只能把桥焊成一个点：
 *   · 桥的两端（两个三叉点）→ 同一点 M；桥上的省界顶点 → M；
 *   · 两端第三省（不同 owner）的端点顶点 → M；
 *   · 填色面积基本不变（桥是零宽边界线），只少掉那段同势力省界黑线。
 *
 * 默认 dry-run（只读，不写任何文件）；--out <副本.sitian> 才把焊好的项目写到副本。
 * 原项目只在显式 --in-place 时才写，且先备份。
 *
 * 用法：
 *   node scripts/weld-same-owner-bridges.mjs --project <x.sitian> [--map sample_land]
 *        [--scenario 示例时代一] [--out build/weld-copy.sitian] [--in-place]
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, def = '') => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? (args[i + 1] || '') : def;
};
const has = (name) => args.includes('--' + name);

const project = arg('project');
const mapKey = arg('map', 'sample_land');
const scenarioName = arg('scenario', '');
const outFile = arg('out', '');
const inPlace = has('in-place');
const minLen = Number(arg('min-len', '0.5'));
const maxLen = Number(arg('max-len', '4'));
const tolEdge = Number(arg('tol-edge', '0.25'));
const tolContact = Number(arg('tol-contact', '0.1'));
const includeSameThird = has('include-same-third');

// ── 定向模式：直接给两个 pinch 端点（渲染空间坐标），把两端的原始顶点焊成一个四叉点 ──
const pinch1 = arg('pinch1', '').split(',').map(Number);
const pinch2 = arg('pinch2', '').split(',').map(Number);
const pinchRadius = Number(arg('radius', '1.5'));

if (!project || !fs.existsSync(project)) {
  console.error('用法：node scripts/weld-same-owner-bridges.mjs --project <x.sitian> [--map sample_land] [--scenario 示例时代一] [--out 副本.sitian] [--in-place]');
  process.exit(2);
}

const j = JSON.parse(fs.readFileSync(project, 'utf8'));
const terrain = j?.scenarios?.baseMaps?.[mapKey]?.terrain;
if (!Array.isArray(terrain) || !terrain.length) {
  console.error(`项目里找不到 scenarios.baseMaps.${mapKey}.terrain`);
  process.exit(2);
}
const scens = j?.scenarios?.scenarios || {};
const scenKeys = Object.keys(scens).filter((k) => k.startsWith(mapKey + '/'));
const scenKey = scenarioName ? `${mapKey}/${scenarioName}` : scenKeys[0];
const scenario = scens[scenKey];
if (!scenario) {
  console.error(`找不到剧本 ${scenKey}；可用：${scenKeys.join(' / ')}`);
  process.exit(2);
}
const ownership = scenario.ownership || {};
const ownerOf = (p) => String(ownership[p.id] || '');

if (pinch1.length === 2 && pinch2.length === 2 && Number.isFinite(pinch1[0]) && Number.isFinite(pinch2[0])) {
  const p1 = { x: pinch1[0], y: pinch1[1] }, p2 = { x: pinch2[0], y: pinch2[1] };
  const M = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const touched = [];
  for (const p of terrain) {
    if (!p || !Array.isArray(p.points)) continue;
    const ring = p.points;
    let n = 0;
    const before = (() => { let s = 0; for (let k = 0; k < ring.length; k++) { const a = ring[k], b = ring[(k + 1) % ring.length]; s += a.x * b.y - b.x * a.y; } return s / 2; })();
    for (const q of ring) {
      if (dist2(q, p1) <= pinchRadius || dist2(q, p2) <= pinchRadius) { q.x = M.x; q.y = M.y; n++; }
    }
    if (!n) continue;
    // 去掉连续重复的 M
    const out = [];
    for (const q of ring) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - q.x) < 1e-9 && Math.abs(last.y - q.y) < 1e-9) continue;
      out.push(q);
    }
    while (out.length > 1 && Math.abs(out[0].x - out[out.length - 1].x) < 1e-9 && Math.abs(out[0].y - out[out.length - 1].y) < 1e-9) out.pop();
    ring.length = 0;
    for (const q of out) ring.push(q);
    const after = (() => { let s = 0; for (let k = 0; k < ring.length; k++) { const a = ring[k], b = ring[(k + 1) % ring.length]; s += a.x * b.y - b.x * a.y; } return s / 2; })();
    touched.push({ id: p.id, owner: ownerOf(p), moved: n, areaDelta: +(after - before).toFixed(4), pts: ring.length });
  }
  console.log(`定向 weld：pinch1=${p1.x.toFixed(2)},${p1.y.toFixed(2)} pinch2=${p2.x.toFixed(2)},${p2.y.toFixed(2)} → M=${M.x.toFixed(2)},${M.y.toFixed(2)}（radius=${pinchRadius}）`);
  for (const t of touched) console.log(`  ${t.id} (${t.owner}) 移动 ${t.moved} 点，面积Δ ${t.areaDelta}，剩 ${t.pts} 点`);
  if (!touched.length) { console.log('  没有顶点落在半径内。'); process.exit(0); }
  if (outFile) {
    const o = path.resolve(outFile);
    fs.mkdirSync(path.dirname(o), { recursive: true });
    fs.writeFileSync(o, JSON.stringify(j), 'utf8');
    const back = JSON.parse(fs.readFileSync(o, 'utf8'));
    console.log(`\n✅ 已写副本：${o}（${(back?.scenarios?.baseMaps?.[mapKey]?.terrain || []).length} 省）`);
  }
  if (inPlace) {
    const o = path.resolve(project);
    const backup = `${o}.bak-${Date.now()}`;
    fs.copyFileSync(o, backup);
    fs.writeFileSync(o, JSON.stringify(j), 'utf8');
    console.log(`\n✅ 已写原项目（备份 ${backup}）`);
  }
  if (!outFile && !inPlace) console.log('\n（dry-run：没有写任何文件；加 --out <副本.sitian> 才写副本）');
  process.exit(0);
}

const ptKey = (x, y, c) => `${Math.round(x / c)}|${Math.round(y / c)}`;
const edgeKey = (a, b, c) => {
  const ka = ptKey(a.x, a.y, c), kb = ptKey(b.x, b.y, c);
  return ka < kb ? `${ka}~${kb}` : `${kb}~${ka}`;
};
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ── 顶点空间索引：同一坐标附近有哪些省（找两端第三省） ──────────────────
const vgrid = new Map();
for (let i = 0; i < terrain.length; i++) {
  const p = terrain[i];
  if (!p || !Array.isArray(p.points)) continue;
  for (const q of p.points) {
    const k = ptKey(q.x, q.y, Math.max(tolContact, 0.05));
    let a = vgrid.get(k);
    if (!a) { a = []; vgrid.set(k, a); }
    a.push(i);
  }
}
function provincesAt(pt, own, skipA, skipB) {
  const c = Math.max(tolContact, 0.05);
  const cx = Math.floor(pt.x / c), cy = Math.floor(pt.y / c);
  const out = new Map();
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const arr = vgrid.get(`${cx + dx}|${cy + dy}`);
    if (!arr) continue;
    for (const i of arr) {
      if (i === skipA || i === skipB) continue;
      const p = terrain[i];
      if (!p || ownerOf(p) === own) continue;
      for (const q of p.points) {
        if (dist(q, pt) <= tolContact) { out.set(i, q); break; }
      }
    }
  }
  return out;
}

const groups = new Map();
for (let i = 0; i < terrain.length; i++) {
  const o = ownerOf(terrain[i]);
  if (!o) continue;
  if (!groups.has(o)) groups.set(o, []);
  groups.get(o).push(i);
}

const bridges = [];
for (const [own, list] of groups) {
  for (let x = 0; x < list.length; x++) {
    for (let y = x + 1; y < list.length; y++) {
      const i = list[x], jj = list[y];
      const A = terrain[i]?.points, B = terrain[jj]?.points;
      if (!Array.isArray(A) || !Array.isArray(B) || A.length < 3 || B.length < 3) continue;
      const bset = new Set();
      for (let k = 0; k < B.length; k++) bset.add(edgeKey(B[k], B[(k + 1) % B.length], tolEdge));
      const shared = [];
      for (let k = 0; k < A.length; k++) {
        const a = A[k], b = A[(k + 1) % A.length];
        if (bset.has(edgeKey(a, b, tolEdge))) shared.push({ a, b, len: dist(a, b) });
      }
      if (!shared.length) continue;
      // 共享边连成链
      const adj = new Map();
      for (const e of shared) {
        for (const q of [e.a, e.b]) {
          const k = ptKey(q.x, q.y, tolEdge);
          if (!adj.has(k)) adj.set(k, []);
          adj.get(k).push(e);
        }
      }
      const used = new Set();
      for (const e0 of shared) {
        if (used.has(e0)) continue;
        const edges = [];
        let cur = e0;
        while (cur && !used.has(cur)) {
          used.add(cur);
          edges.push(cur);
          const nxt = [];
          for (const q of [cur.a, cur.b]) {
            for (const e of (adj.get(ptKey(q.x, q.y, tolEdge)) || [])) {
              if (e !== cur && !used.has(e)) nxt.push(e);
            }
          }
          cur = nxt.length === 1 ? nxt[0] : null;
        }
        if (edges.length < 1) continue;
        // 链的有序顶点（从一端走）
        const seq = [edges[0].a, edges[0].b];
        for (let k = 1; k < edges.length; k++) {
          const e = edges[k];
          const last = seq[seq.length - 1];
          seq.push(dist(e.a, last) <= dist(e.b, last) ? e.b : e.a);
        }
        const chainLen = edges.reduce((s, e) => s + e.len, 0);
        if (!(chainLen >= minLen)) continue;
        // 链上每个顶点：有没有“第三省”（不同 owner）的顶点
        const contacts = [];
        for (let k = 0; k < seq.length; k++) {
          const thirds = provincesAt(seq[k], own, i, jj);
          if (thirds.size === 1) {
            const [ti, tq] = [...thirds.entries()][0];
            contacts.push({ k, pt: seq[k], third: ti, tq });
          } else if (thirds.size > 1) {
            // 多个第三省：取离得最近的那个（同一坐标优先）
            let best = null;
            for (const [ti, tq] of thirds.entries()) {
              if (!best || dist(tq, seq[k]) < dist(best.tq, seq[k])) best = { ti, tq };
            }
            contacts.push({ k, pt: seq[k], third: best.ti, tq: best.tq });
          }
        }
        if (contacts.length < 2) continue;
        for (let c = 0; c < contacts.length - 1; c++) {
          const a = contacts[c], b = contacts[c + 1];
          const sub = seq.slice(a.k, b.k + 1);
          if (sub.length < 2) continue;
          let len = 0;
          for (let k = 0; k + 1 < sub.length; k++) len += dist(sub[k], sub[k + 1]);
          if (len < minLen || len > maxLen) continue;
          const sameThird = a.third === b.third;
          const mx = sub.reduce((s, q) => s + q.x, 0) / sub.length;
          const my = sub.reduce((s, q) => s + q.y, 0) / sub.length;
          bridges.push({
            owner: own, i, j: jj, ids: [terrain[i].id, terrain[jj].id],
            len: +len.toFixed(2), n: sub.length,
            a: { x: a.pt.x, y: a.pt.y }, b: { x: b.pt.x, y: b.pt.y },
            thirds: [terrain[a.third].id, terrain[b.third].id],
            thirdOwners: [ownerOf(terrain[a.third]), ownerOf(terrain[b.third])],
            sameThird, m: { x: mx, y: my },
            sub, contacts: [a, b],
          });
        }
      }
    }
  }
}

// 升序（2026-12-14 实测：这一序能焊上 121/141，把 115/141 留作单独处理；
// 反过来是 115/141 焊上、121/141 失败。两条共享 141，批量只能焊其中一条）
bridges.sort((a, b) => a.len - b.len);
const safe = bridges.filter((b) => !b.sameThird);
console.log(`项目：${project}`);
console.log(`地图/剧本：${mapKey} / ${scenKey}`);
console.log(`同势力桥候选：${bridges.length}（长度 ${minLen}~${maxLen}；两端第三省不同的 ${safe.length}，同一第三省的 ${bridges.length - safe.length}）`);
for (const b of bridges) {
  console.log(`  ${b.owner} ${b.ids.join('+')} bridge=${b.len} (${b.n} 点) 第三省=${b.thirds.join('/')}${b.sameThird ? '  [同一第三省]' : ''} @ ${b.m.x.toFixed(1)},${b.m.y.toFixed(1)}`);
}
if (!bridges.length) {
  console.log('没有可焊的桥。');
  process.exit(0);
}

// 默认只焊“两端第三省不同”的；--include-same-third 才把同一第三省的也焊（副本试焊用）
const toWeld = includeSameThird ? bridges : safe;
if (!toWeld.length) {
  console.log(includeSameThird ? '没有可焊的桥。' : '没有可安全自动焊的桥（全部是同一第三省，需人工看；副本试焊加 --include-same-third）。');
  process.exit(0);
}

// ── 焊：把桥的子链 + 两个第三省端点 → 同一点 M ───────────────────────────
function ringIndex(ring, pt) {
  let best = -1, bd = Infinity;
  for (let k = 0; k < ring.length; k++) {
    const d = dist(ring[k], pt);
    if (d < bd) { bd = d; best = k; }
  }
  return bd <= Math.max(tolContact, 0.15) ? best : -1;
}
function replaceSegment(ring, ia, ib, m) {
  // 把 ring 上从 ia 到 ib（沿环的方向，可跨 0）这一段换成 m
  const next = ia <= ib
    ? [...ring.slice(0, ia), { x: m.x, y: m.y }, ...ring.slice(ib + 1)]
    : [{ x: m.x, y: m.y }, ...ring.slice(ib + 1, ia)];
  ring.length = 0;
  for (const q of next) ring.push(q);
  return true;
}

let welded = 0;
const report = [];
for (const b of toWeld) {
  const A = terrain[b.i]?.points, B = terrain[b.j]?.points;
  if (!Array.isArray(A) || !Array.isArray(B)) continue;
  const iaA = ringIndex(A, b.a), iaB = ringIndex(A, b.b);
  const ibA = ringIndex(B, b.a), ibB = ringIndex(B, b.b);
  if (iaA < 0 || iaB < 0 || ibA < 0 || ibB < 0) {
    report.push(`  ✗ ${b.ids.join('+')} @${b.m.x.toFixed(1)},${b.m.y.toFixed(1)} 找不到环上端点`);
    continue;
  }
  // 第三省的两个端点
  const tA = b.contacts[0].third, tB = b.contacts[1].third;
  const tAr = terrain[tA]?.points, tBr = terrain[tB]?.points;
  const itA = ringIndex(tAr, b.a), itB = ringIndex(tBr, b.b);
  if (itA < 0 || itB < 0) {
    report.push(`  ✗ ${b.ids.join('+')} 找不到第三省端点`);
    continue;
  }
  const areaBefore = (ring) => {
    let s = 0;
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k], q = ring[(k + 1) % ring.length];
      s += p.x * q.y - q.x * p.y;
    }
    return s / 2;
  };
  const before = [areaBefore(A), areaBefore(B), areaBefore(tAr), areaBefore(tBr)];
  // 第一省：a → b 那段；第二省：b → a 那段；第三省：各自端点
  replaceSegment(A, iaA, iaB, b.m);
  replaceSegment(B, ibB, ibA, b.m);
  tAr[itA] = { x: b.m.x, y: b.m.y };
  tBr[itB] = { x: b.m.x, y: b.m.y };
  const after = [areaBefore(A), areaBefore(B), areaBefore(tAr), areaBefore(tBr)];
  const d = after.map((v, k) => +(v - before[k]).toFixed(4));
  welded++;
  report.push(`  ✓ ${b.ids.join('+')} bridge=${b.len} → 四叉点 @${b.m.x.toFixed(1)},${b.m.y.toFixed(1)}；面积Δ(4 省)=${d.join(', ')}`);
}
console.log(`\n焊接：${welded} 处`);
for (const line of report) console.log(line);

if (outFile) {
  const o = path.resolve(outFile);
  fs.mkdirSync(path.dirname(o), { recursive: true });
  fs.writeFileSync(o, JSON.stringify(j), 'utf8');
  const back = JSON.parse(fs.readFileSync(o, 'utf8'));
  const backTerrain = back?.scenarios?.baseMaps?.[mapKey]?.terrain || [];
  console.log(`\n✅ 已写副本：${o}（${backTerrain.length} 省）`);
}
if (inPlace) {
  const o = path.resolve(project);
  const backup = `${o}.bak-${Date.now()}`;
  fs.copyFileSync(o, backup);
  fs.writeFileSync(o, JSON.stringify(j), 'utf8');
  console.log(`\n✅ 已写原项目（备份 ${backup}）`);
}
if (!outFile && !inPlace) console.log('\n（dry-run：没有写任何文件；加 --out <副本.sitian> 才写副本）');
