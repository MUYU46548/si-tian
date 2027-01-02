#!/usr/bin/env node
/**
 * Node 单元测试：cityParcels（街区矩形化 + 宗地切分，P4 迁产品第一段）
 *
 * 测什么：
 *   - rectifyBlockPoly：Voronoi 单元 → 沿最长边定向的 4 点直角矩形；面积守恒 ×shrink；
 *     确定性；超出 bounds 等比收进框（仍为矩形）；退化小多边形原样返回
 *   - 基础几何（insetConvex / bands / splitByLine）：条带切分数量与面积守恒
 *   - generateCityDoc 落层：街区=路网围合面（不规则多边形为主）、cover 合法、全在 frame 内；
 *     宗地落在所属街区内、面积 > 1.5m²、id 唯一、blockId 有效、有内院
 *   - 确定性：同 seed 逐字节一致 / 换 seed 不同
 *   - 疏密梯度：城心 dens 高、外缘 dens 低；城心均宗地面积 < 外缘
 *   - 形态参数：lotW 收窄 / dens 提高都让宗地更密（均面积更小）
 *   - lotRoofRect：屋顶 4 点矩形、含于宗地、gap 生效、过窄返回 null
 *
 * 用法：node scripts/tests/unit/test_city_parcels.js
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

function pickTmpRoot() {
  const cands = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : '',
    os.tmpdir(), process.env.TEMP, process.env.TMP, os.homedir(),
  ];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

const json = (v) => JSON.stringify(v);
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** 多边形面积（鞋带） */
function area(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

/** 直角检查：4 点且每对相邻边点积 ≈ 0 */
function isRectangle(poly) {
  if (!Array.isArray(poly) || poly.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = poly[i], b = poly[(i + 1) % 4], c = poly[(i + 2) % 4];
    const u = [b[0] - a[0], b[1] - a[1]];
    const v = [c[0] - b[0], c[1] - b[1]];
    const lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
    if (lu < 1e-9 || lv < 1e-9) return false;
    if (Math.abs((u[0] * v[0] + u[1] * v[1]) / (lu * lv)) > 1e-6) return false;
  }
  return true;
}

/** 凸多边形检查：所有相邻边叉积同号（允许共线） */
function isConvex(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], c = poly[(i + 2) % poly.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) continue;
    const s = z > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return sign !== 0;
}

/** 点在多边形内（射线法，边界算内） */
function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    if (Math.abs(cross) < 1e-7 && x >= Math.min(xi, xj) - 1e-7 && x <= Math.max(xi, xj) + 1e-7
      && y >= Math.min(yi, yj) - 1e-7 && y <= Math.max(yi, yj) + 1e-7) return true;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写的临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-cityparcels-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js']) fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const P = await import(pathToFileURL(path.join(tmp, 'cityParcels.js')).href + '?t=' + Date.now());
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());
  const CP = await import(pathToFileURL(path.join(tmp, 'cityPlan.js')).href + '?t=' + Date.now());

  const baseInput = { seed: 'aurelia', extent: 300 };
  // 慢调用只生成一次复用（生成约 40ms）
  const doc = D.generateCityDoc(baseInput);

  check('rectifyBlockPoly：Voronoi 单元 → 4 点直角矩形，面积守恒 ×0.94，确定性', () => {
    // 一个不规则凸五边形（近似 Voronoi 单元）
    const cell = [[0, 0], [46, 3], [52, 30], [30, 44], [-2, 28]];
    const r1 = P.rectifyBlockPoly(cell);
    assert(isRectangle(r1), '应输出 4 点直角矩形：' + json(r1));
    const ratio = area(r1) / area(cell);
    assert(Math.abs(ratio - 0.94) < 0.02, `面积比应 ≈0.94，实际 ${ratio.toFixed(3)}`);
    assert(json(P.rectifyBlockPoly(cell)) === json(r1), '同输入必须同输出');
  });

  check('rectifyBlockPoly：超出 bounds 等比收进（仍为矩形、不越界）；退化小多边形原样返回', () => {
    const near = [[200, 240], [320, 240], [320, 290], [200, 290]]; // 质心 (260,265) 在框内，矩形四角会越 300
    const r = P.rectifyBlockPoly(near, { bounds: [-300, -300, 300, 300] });
    assert(isRectangle(r), '收边后仍是矩形');
    for (const p of r) {
      assert(Math.abs(p[0]) <= 300 + 1e-6 && Math.abs(p[1]) <= 300 + 1e-6, `越界：${json(p)}`);
    }
    const tiny = [[0, 0], [0.4, 0], [0.4, 0.4]];
    const t = P.rectifyBlockPoly(tiny);
    assert(t.length === 3 && area(t) === area(tiny), '面积 <1 的退化单元应原样返回');
  });

  check('bands / splitByLine / insetConvex：条带切分不重叠、总面积守恒、内缩后变小', () => {
    const sq = [[0, 0], [12, 0], [12, 40], [0, 40]]; // ang=0 → 沿 y 切条带（条带长边顺 x）
    const strips = P.bands(sq, 0, 8, () => 0);
    assert(strips.length === 5, '40 宽 / 8 条宽应为 5 条，实际 ' + strips.length);
    const sum = strips.reduce((s, p) => s + area(p), 0);
    assert(Math.abs(sum - area(sq)) < 1e-6, '条带总面积应守恒');
    for (const s of strips) assert(area(s) > 1, '不应出现空条带');
    const inner = P.insetConvex(sq, 6, 20, 2.4);
    assert(inner.length === 4 && area(inner) < area(sq), '内缩多边形应更小');
    const [a, b] = P.splitByLine(sq, [6, 20], [0, 1]);
    assert(Math.abs(area(a) + area(b) - area(sq)) < 1e-6, '对半切面积应守恒');
  });

  check('generateCityDoc：街区=路网围合面（允许不规则多边形）、cover 合法、全在 frame 内', () => {
    const blocks = doc.layers.blocks;
    assert(blocks.length > 120, '街区应成规模，实际 ' + blocks.length);
    const hw = doc.frame.w / 2, hh = doc.frame.h / 2;
    const covers = new Set();
    let rects = 0, irregular = 0;
    for (const b of blocks) {
      assert(['built', 'park', 'orchard', 'green', 'garden'].includes(b.cover), `街区 ${b.id} cover 非法：${b.cover}`);
      covers.add(b.cover);
      if (isRectangle(b.poly)) rects++; else irregular++;
      for (const p of b.poly) assert(Math.abs(p[0]) <= hw + 1e-6 && Math.abs(p[1]) <= hh + 1e-6, `街区 ${b.id} 越界`);
      assert(Math.abs(area(b.poly) - b.area) < 1e-6, `街区 ${b.id} area 字段应与多边形一致`);
      assert(pointInPoly(b.poly, b.center[0], b.center[1]), `街区 ${b.id} 质心应在多边形内`);
    }
    assert(covers.has('built') && (covers.has('park') || covers.has('orchard')), '应同时有建成街区与公园/园圃');
    assert(irregular > rects, `街区应以路网围合的不规则多边形为主（不规则 ${irregular} / 矩形 ${rects}）`);
    assert(D.validateCityDoc(doc).ok, '文档应合法');
    const st = D.cityDocStats(doc);
    return `blocks=${blocks.length} (不规则=${irregular}, 矩形=${rects}, 宗地=${st.parcels})`;
  });

  check('generateCityDoc：宗地全部落在所属街区内、面积 > 1.5m²、id 唯一、含内院；只有建成街区有宗地', () => {
    const blocks = new Map(doc.layers.blocks.map((b) => [b.id, b]));
    const parcels = doc.layers.parcels;
    assert(parcels.length > 1500, '宗地应成规模，实际 ' + parcels.length);
    const seen = new Set();
    let courts = 0;
    for (const p of parcels) {
      assert(!seen.has(p.id), '宗地 id 重复：' + p.id);
      seen.add(p.id);
      const b = blocks.get(p.blockId);
      assert(b, 'blockId 应指向真实街区：' + p.blockId);
      assert(b.cover === 'built', `宗地 ${p.id} 应只挂在建成街区（${b.id} cover=${b.cover}）`);
      assert(Array.isArray(p.poly) && p.poly.length >= 3, '宗地 poly 应 ≥3 点');
      assert(area(p.poly) > 1.5, `宗地 ${p.id} 面积应 >1.5m²，实际 ${area(p.poly).toFixed(1)}`);
      const cx = p.poly.reduce((s, q) => s + q[0], 0) / p.poly.length;
      const cy = p.poly.reduce((s, q) => s + q[1], 0) / p.poly.length;
      assert(pointInPoly(b.poly, cx, cy), `宗地 ${p.id} 质心不在街区 ${p.blockId} 内`);
      for (const q of p.poly) assert(pointInPoly(b.poly, q[0], q[1]), `宗地 ${p.id} 顶点越出街区 ${p.blockId}`);
      if (p.court) courts++;
    }
    assert(courts > 0, '应有内院宗地（court）');
    assert(D.validateCityDoc(doc).ok, '带宗地的文档应合法');
    return `parcels=${parcels.length} court=${courts}`;
  });

  check('确定性：同 seed 文档逐字节一致；换 seed 宗地几何不同', () => {
    const a = json(D.generateCityDoc(baseInput));
    const b = json(D.generateCityDoc(baseInput));
    assert(a === b, '同输入必须逐字节一致');
    const c = D.generateCityDoc({ seed: 'thornwick', extent: 300 });
    assert(json(c.layers.parcels) !== json(doc.layers.parcels), '换 seed 宗地应不同');
  });

  check('疏密梯度：城心 dens 高、外缘低；城心均宗地面积 < 外缘', () => {
    assert(Math.abs(P.blockDens(0, 0, 300) - 1) < 1e-9, '城心 dens 应为 1');
    assert(P.blockDens(295, 0, 300) === 0, '外缘 dens 应落到 0');
    assert(P.blockDens(150, 0, 300) > 0.3 && P.blockDens(150, 0, 300) < 0.6, '中圈 dens 应在 0.3~0.6');
    const byBlock = new Map();
    const pArea = new Map(doc.layers.parcels.map((p) => [p.id, area(p.poly)]));
    for (const p of doc.layers.parcels) {
      if (!byBlock.has(p.blockId)) byBlock.set(p.blockId, []);
      byBlock.get(p.blockId).push(pArea.get(p.id));
    }
    const rows = doc.layers.blocks.filter((b) => (byBlock.get(b.id) || []).length > 0).map((b) => ({
      d: Math.hypot(b.center[0], b.center[1]) / 300,
      avg: byBlock.get(b.id).reduce((s, v) => s + v, 0) / byBlock.get(b.id).length,
    })).sort((x, y) => x.d - y.d);
    const third = Math.floor(rows.length / 3);
    const avg = (list) => list.reduce((s, r) => s + r.avg, 0) / list.length;
    const inner = avg(rows.slice(0, third));
    const outer = avg(rows.slice(-third));
    assert(inner < outer * 0.85, `城心均宗地 ${inner.toFixed(1)} 应明显小于外缘 ${outer.toFixed(1)}`);
    return `inner=${inner.toFixed(1)}m² outer=${outer.toFixed(1)}m²`;
  });

  check('形态参数：lotW 收窄 / dens 提高 → 宗地更密（均面积更小）', () => {
    // parcelsOf 的切分阈值按原型 px 尺度标定（10/15 等）→ 用一块 40×28 的合成街区测形态参数
    const sq = [[0, 0], [40, 0], [40, 28], [0, 28]];
    const mean = (lots) => lots.reduce((s, l) => s + area(l.poly), 0) / Math.max(1, lots.length);
    const wide = P.parcelsOf(sq, 20, 14, 77, 0.5, 1);
    const narrow = P.parcelsOf(sq, 20, 14, 77, 0.5, 0.72);
    assert(narrow.length > wide.length, `lotW 0.72 应切更多宗地（${narrow.length} vs ${wide.length}）`);
    assert(mean(narrow) < mean(wide), 'lotW 收窄后均宗地面积应更小');
    const dense = P.parcelsOf(sq, 20, 14, 77, 0.95, 1);
    assert(mean(dense) < mean(wide), 'dens 提高后均宗地面积应更小');
    return `wide=${wide.length}/${mean(wide).toFixed(1)} narrow=${narrow.length}/${mean(narrow).toFixed(1)}`;
  });

  check('lotRoofRect：屋顶 4 点矩形、含于宗地、gap 生效、过窄返回 null', () => {
    const lot = [[10, 10], [22, 10], [22, 18], [10, 18]];
    const roof = P.lotRoofRect(lot, 0.8);
    assert(isRectangle(roof), '屋顶应为 4 点矩形');
    assert(area(roof) < area(lot), '屋顶面积应小于宗地');
    for (const q of roof) assert(pointInPoly(lot, q[0], q[1]), '屋顶顶点应含于宗地');
    const w = Math.abs(roof[1][0] - roof[0][0]);
    assert(Math.abs(w - (12 - 1.6)) < 1e-6, `gap 0.8 两边各收 → 宽应 10.4，实际 ${w}`);
    assert(P.lotRoofRect([[0, 0], [1.2, 0], [1.2, 1.2], [0, 1.2]], 0.8) === null, '过窄宗地应返回 null');
  });

  check('路廊裁屋顶：主街穿过屋顶 → 裁掉越界半边；细巷只裁不剔；整栋裁没返回 null；宽房屋被细巷从正中穿过也要裁', () => {
    const widths = { main: 2.6, lane: 1.1 };
    const corMain = P.buildRoofCorridor([{ id: 'r0', grade: 'main', pts: [[0, 0], [100, 0]] }], widths);
    // 屋顶 y -1..6：路中线 y=0 穿过（两侧各 2 顶点）→ 保留质心侧（上方），下缘退到路半宽外
    const cut = P.clipRoofOfRoads([[40, -1], [50, -1], [50, 6], [40, 6]], corMain);
    assert(cut && cut.length >= 3, '应保留主体');
    for (const q of cut) assert(q[1] >= 1.8 - 1e-6, `裁剪后顶点应退到路半宽外，实际 y=${q[1]}`);
    assert(P.corridorOverlap(cut, corMain) <= 0.03, '裁后不应再压进路廊');
    // 屋顶完全压在路面上 → 两半都被裁（或过小）→ 整栋不画
    const corWide = P.buildRoofCorridor([{ id: 'r1', grade: 'main', pts: [[0, 0], [100, 0]] }], { main: 16 });
    const gone = P.clipRoofOfRoads([[40, -2], [50, -2], [50, 2], [40, 2]], corWide);
    assert(gone === null, '整栋被路吃干应返回 null');
    // 细巷穿过：只裁不剔（不整栋删）
    const corLane = P.buildRoofCorridor([{ id: 'r2', grade: 'lane', pts: [[0, 0], [100, 0]] }], widths);
    const laneCut = P.clipRoofOfRoads([[40, -1], [50, -1], [50, 6], [40, 6]], corLane);
    assert(laneCut && laneCut.length >= 3, '细巷不应把整栋剔掉');
    assert(P.corridorOverlap(laneCut, corLane) <= 0.03, '细巷裁后也不应压路');
    // 2026-12-25 修的旧病根：宽 12m 的屋顶被细巷从正中穿过，四角都离路中线 > half+2（旧 nearHit 判不到）
    const wideRoof = [[40, -6], [56, -6], [56, 6], [40, 6]];
    assert(P.corridorOverlap(wideRoof, corLane) > 1, '构造的宽屋顶应正好被巷穿过（测得到）');
    const fixed = P.clipRoofOfRoads(wideRoof, corLane);
    assert(fixed && fixed.length >= 3, '宽屋顶应保留主体');
    assert(P.corridorOverlap(fixed, corLane) <= 0.03, '宽屋顶裁后不应再被巷穿过');
    // 路廊外 1m 的房子不动；路廊边上只压一角的也要退出去
    const far = [[40, 10], [50, 10], [50, 18], [40, 18]];
    const same = P.clipRoofOfRoads(far, corMain);
    assert(json(same) === json(far), '远离路廊的屋顶应原样保留');
    const poke = [[40, 1], [50, 1], [50, 8], [40, 8]];
    const pokeCut = P.clipRoofOfRoads(poke, corMain);
    assert(pokeCut === null || P.corridorOverlap(pokeCut, corMain) <= 0.03, '压进路廊一角也要裁净');
  });

  check('真实文档 + 路廊：生成期已让开全部路廊（跨路 0 / 被裁 0 / 压路廊 0）', () => {
    const S = doc.meta.proto.scale;
    const widths = { arterial: { w: 4.0 * S, case: 5.8 * S }, main: { w: 2.8 * S, case: 4.0 * S }, lane: { w: 1.15 * S, case: 0 }, river: { w: 2.2 * S, case: 3.2 * S }, outer: { w: 1.7 * S, case: 2.7 * S }, highway: { w: 3.6 * S, case: 5.3 * S } };
    const cor = P.buildRoofCorridor(doc.layers.roads, widths, 24, 2.5 * S);
    let total = 0, before = 0, after = 0, kept = 0;
    const blockById = new Map((doc.layers.blocks || []).map((b) => [b.id, b]));
    for (const p of doc.layers.parcels) {
      // 与渲染器/cityDocRender 同口径：屋顶内缩量 gap 由所属街区 dens 推（0.7/0.8/0.9 px）
      const b = blockById.get(p.blockId);
      const dens = b && Number.isFinite(b.dens) ? b.dens : 0.6;
      const gap = (dens > 0.62 ? 0.7 : dens > 0.32 ? 0.8 : 0.9) * S;
      const raw = P.lotRoofRect(p.poly, gap);
      if (!raw) continue;
      total++;
      if (P.corridorOverlap(raw, cor) > 0.03) before++;
      const c = P.clipRoofOfRoads(raw, cor, 8 * S * S);
      if (!c) continue;
      kept++;
      if (P.corridorOverlap(c, cor) > 0.03) after++;
    }
    // 2026-12-26 架构重做后：屋顶在生成期就按路廊让开（旧口径是「生成会跨路、靠渲染裁」）；
    // 这里守更强的口径：生成结果直接 0 跨路，渲染层不再需要裁任何一栋。
    assert(before === 0, `生成期就应让开路廊（跨路屋顶应为 0），实际 ${before}`);
    assert(after === 0, `不应有压路廊的屋顶（含巷），实际 ${after}`);
    assert(kept === total, `不应有屋顶被路廊裁掉，实际 ${kept}/${total}`);
    return `before=${before} after=${after} kept=${kept}/${total}`;
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== cityParcels 街区矩形化 + 宗地：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
