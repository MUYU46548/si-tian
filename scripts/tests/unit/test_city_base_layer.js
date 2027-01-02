#!/usr/bin/env node
/**
 * Node 单元测试：城市底稿静态层（S1=A 底稿底图层；2026-12-25 续：原型观感移植版）
 *
 * 测什么：
 *   - drawCityBaseLayer：文档米制里画 郊野 → 城底 → 街区/屋顶（路廊裁过）→ 道路 → 地标院落 → 水系/护城河 → 城墙 → 桥；
 *     不画整幅背景（无背景 fillRect）；各层颜色/笔数同源（原型调色板）
 *   - bakeCityBaseLayer：无 canvas 环境返回 null；注入 createCanvas 后按 pxPerM 出画布 + y 翻转 transform
 *   - AreaMap 接线守卫：生成后烘一次（bakeCityBase）；浏览模式一次 drawImage 且跳过 citydoc- 矢量；
 *     编辑模式不画位图、画可编辑对象；路由顶点圆点只在编辑模式画
 *   - 路廊半宽与渲染同源（case||w + 净空）；屋顶跨路廊裁剪后 0（含巷），保留 ≥88%
 *
 * 用法：node scripts/tests/unit/test_city_base_layer.js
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
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function pickTmpRoot() {
  const cands = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : ''];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

/** 假 2D ctx：记录调用次数与样式（支持文档米制变换所需 API） */
function fakeCtx() {
  const log = { fill: 0, stroke: 0, fillRect: 0, strokeRect: 0, arc: 0, ellipse: 0, setTransform: [], translate: 0, rotate: 0, styles: [], lineWidths: [], alphas: [], dashes: [] };
  const ctx = {
    canvas: { width: 0, height: 0 },
    save() {}, restore() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() { log.arc++; }, ellipse() { log.ellipse++; }, rect() {},
    fill() { log.fill++; },
    stroke() { log.stroke++; },
    fillRect() { log.fillRect++; },
    strokeRect() { log.strokeRect++; },
    setTransform(...a) { log.setTransform.push(a); },
    translate() { log.translate++; },
    rotate() { log.rotate++; },
    setLineDash(d) { log.dashes.push(d); },
    set fillStyle(v) { log.styles.push(['fill', v]); }, get fillStyle() { return '#000'; },
    set strokeStyle(v) { log.styles.push(['stroke', v]); }, get strokeStyle() { return '#000'; },
    set globalAlpha(v) { log.alphas.push(v); }, get globalAlpha() { return 1; },
    set lineWidth(v) { log.lineWidths.push(v); }, get lineWidth() { return 1; },
    lineCap: 'butt', lineJoin: 'miter',
    __log: log,
  };
  return ctx;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-citybase-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityDocRender.js', 'cityBezier.js', 'canvasIcon.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const R = await import(pathToFileURL(path.join(tmp, 'cityDocRender.js')).href + '?t=' + Date.now());
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());
  const P = await import(pathToFileURL(path.join(tmp, 'cityParcels.js')).href + '?t=' + Date.now());

  const doc = D.generateCityDoc({ seed: 'aurelia', extent: 300 });
  const S = doc.meta.proto.scale;
  const st = D.cityDocStats(doc);

  {
    const ctx = fakeCtx();
    R.drawCityBaseLayer(ctx, doc);
    const log = ctx.__log;
    assert(log.setTransform.length === 0, 'drawCityBaseLayer 不自己设变换（调用方已在文档米制）');
    assert(log.fill > 500, '底稿层填充次数应成规模（街区/屋顶/郊野/院落），实际 ' + log.fill);
    assert(log.stroke > 500, '底稿层描边次数应成规模（屋顶边/道路/水/墙/郊野边），实际 ' + log.stroke);
    const styles = log.styles.map((s) => s[1]);
    // 原型调色板：街区纸面色 / 屋顶 / 路 / 水 / 岸线 / 墙 / 郊野 / 地标院
    for (const [nm, col] of [
      ['街区纸面色', '#e9e9e4'], ['屋顶描边', '#bab8b0'], ['主干路面', '#fbf3dc'], ['主干描边', '#b39a6a'],
      ['主街路面', '#fdfbf5'], ['河面水色', '#9dc8de'], ['水岸线', '#83b4c9'], ['城墙石色', '#f2e9d4'], ['城墙描边', '#7e7462'],
      ['地标院落地面', '#f0e8d4'], ['郊野田块', '#ecefd3'],
    ]) {
      assert(styles.includes(col), `底稿层应画“${nm}”(${col})`);
    }
    // 无整幅背景：fillRect 只来自院落/门楼/村舍等小矩形，不应出现与画布同尺寸的背景块（ctx.canvas 宽高为 0 → 不能从尺寸判，改查 bg 色未被 fill）
    const fills = log.styles.filter((s) => s[0] === 'fill').map((s) => s[1]);
    assert(!fills.includes('#e3e7e2'), '底稿层不应铺整幅背景色 PAL.land（由 AreaMap 地形/背景负责）');
    assert(log.dashes.length === 0, '底稿层不应画虚线');
    const st2 = fakeCtx();
    R.drawCityBaseLayer(st2, doc);
    assert(st2.__log.fill === log.fill && st2.__log.stroke === log.stroke, '同文档两次绘制应确定');
  }

  check('drawCityBaseLayer：郊野→街区/屋顶→道路→院落→水系→城墙→桥，不铺背景，颜色同源', () => {
    return `fill=${st.blocks}街区/${st.parcels}宗地，田块=${st.fields}，城门=${doc.layers.walls[0].gates.length}，桥=${doc.layers.bridges.length}`;
  });

  check('bakeCityBaseLayer：无 canvas 环境返回 null；注入 createCanvas → pxPerM 画布 + y 翻转 transform', () => {
    const none = R.bakeCityBaseLayer(doc, {});
    assert(none === null, 'Node 无 document 应返回 null');
    let created = null;
    const factory = () => {
      const c = { width: 0, height: 0, _ctx: fakeCtx(), getContext() { return this._ctx; } };
      created = c;
      return c;
    };
    const baked = R.bakeCityBaseLayer(doc, { pxPerM: 2, createCanvas: factory });
    assert(baked && baked.canvas === created, '应返回注入的画布');
    assert(baked.frame.w === 600 && baked.frame.h === 600, 'frame 应为 600×600');
    assert(created.width === 1200 && created.height === 1200, '画布应为 600×2=1200 像素');
    const t = created._ctx.__log.setTransform;
    assert(t.length === 1, '应设一次 setTransform');
    assert(t[0][0] === 2 && t[0][1] === 0 && t[0][2] === 0 && t[0][3] === -2 && t[0][4] === 600 && t[0][5] === 600,
      'setTransform 应：x×2 / y×-2 / 平移中心 → ' + JSON.stringify(t[0]));
    assert(created._ctx.__log.fill > 500, '烘焙里应真画了城市（不是空画布）');
    assert(R.bakeCityBaseLayer({ frame: { w: 0, h: 0 } }, { createCanvas: factory }) === null, '空 frame 应返回 null');
  });

  check('AreaMap 守卫：生成后烘一次；浏览模式 drawImage 一次并跳过 citydoc- 矢量；编辑模式不画位图', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'AreaMap.vue'), 'utf8');
    assert(/bakeCityBase\(area\.id, doc, anchor\)/.test(src), 'applyCityBase 成功后应烘底稿位图');
    assert(/function drawCityBaked[\s\S]*?if \(editMode\.value\) return false;[\s\S]*?ctx\.drawImage\(entry\.canvas, x, y, entry\.frame\.w, entry\.frame\.h\)/.test(src),
      'drawCityBaked 应：编辑模式不画 + 浏览模式一次 drawImage');
    assert(/if \(cityBakedThisFrame && isCityDocLayer\(zone\)\) return;/.test(src), 'drawZones 应在位图有效时跳过 citydoc- zone');
    assert(/if \(cityBakedThisFrame && isCityDocLayer\(route\)\) return;/.test(src), 'drawRoutes 应在位图有效时跳过 citydoc- route');
    assert(/if \(!fast && editMode\.value\) \{/.test(src), '路线顶点圆点应只在编辑模式画');
    assert(/if \(cityBaseCheck\) \{ cityBaseCheck = false; validateCityBase\(\); \}/.test(src), 'onRender 应按需核对指纹（不逐帧算）');
  });

  check('路廊半宽与渲染同源（case||w + 净空）；生成期已让开路面 → 渲染层不切/不丢任何屋顶', () => {
    const one = (grade) => P.buildRoofCorridor([{ id: 'x', grade, pts: [[0, 0], [100, 0]] }], R.CITY_DOC_PALETTE.road).segs[0].half;
    assert(Math.abs(one('main') - 2.5) < 1e-9, `主街半宽应 (4.0+1)/2=2.5，实际 ${one('main')}`);
    assert(Math.abs(one('arterial') - 3.4) < 1e-9, `主干半宽应 (5.8+1)/2=3.4，实际 ${one('arterial')}`);
    assert(Math.abs(one('lane') - 1.075) < 1e-9, `巷半宽应 (1.15+1)/2=1.075，实际 ${one('lane')}`);
    const widths = {};
    for (const [g, r] of Object.entries(R.CITY_DOC_PALETTE.road)) widths[g] = { w: r.w * S, case: r.case * S };
    const cor = P.buildRoofCorridor(doc.layers.roads, widths, 24, 2.5 * S);
    const byBlock = new Map();
    for (const p of doc.layers.parcels) {
      if (!byBlock.has(p.blockId)) byBlock.set(p.blockId, []);
      byBlock.get(p.blockId).push(p);
    }
    let total = 0, sliced = 0, dropped = 0, overlap = 0, maxSkew = 0;
    const roofPolys = [];
    const angleOf = (poly, le) => Math.atan2(poly[(le.i + 1) % poly.length][1] - poly[le.i][1], poly[(le.i + 1) % poly.length][0] - poly[le.i][0]);
    const countRoof = (raw) => {
      total++;
      roofPolys.push(raw);
      if (P.corridorOverlap(raw, cor) > 0.03) overlap++;
      const c = P.clipRoofOfRoads(raw, cor, 8 * S * S);
      if (!c) dropped++;
      else if (c !== raw) sliced++;
    };
    let estates = 0;
    const noteSkew = (raw, aB) => {
      const leR = P.longestEdge(raw);
      let dv = Math.abs(((angleOf(raw, leR) - aB) * 180 / Math.PI) % 90);
      if (dv > 45) dv = 90 - dv;
      if (dv > maxSkew) maxSkew = dv;
    };
    for (const b of doc.layers.blocks || []) {
      if ((b.cover || 'built') !== 'built') continue;
      const leB = P.longestEdge(b.poly);
      const aB = angleOf(b.poly, leB);
      if (b.estate && b.estatePlan) {
        estates++;
        for (const r0 of b.estatePlan.roofs || []) { countRoof(r0); noteSkew(r0, aB); }
        continue;
      }
      if (b.palace) continue;
      const dens = Number.isFinite(b.dens) ? b.dens : 0.6;
      const gap = (dens > 0.62 ? 0.7 : dens > 0.32 ? 0.8 : 0.9) * S;
      for (const p of byBlock.get(b.id) || []) {
        const raw = P.lotRoofRect(p.poly, gap);
        if (!raw) continue;
        countRoof(raw);
        noteSkew(raw, aB);
      }
    }
    assert(total > 100, `样例文档应有成规模屋顶，实际 ${total}`);
    assert(overlap === 0, `生成期屋顶就不应压路廊，实际 ${overlap} 栋`);
    assert(sliced === 0, `渲染层不应再把任何屋顶切成残缺多边形，实际 ${sliced} 栋`);
    assert(dropped === 0, `渲染层不应再丢弃任何屋顶，实际 ${dropped} 栋`);
    assert(maxSkew < 5, `屋顶朝向应与街区对齐（不盖歪），最大偏离 ${maxSkew.toFixed(1)}°`);
    assert(estates >= 40, `真实城市大院应达到 40+ 座（非原型 5%/12% 的十几座），实际 ${estates}`);
    // 屋顶不许压到主街/主干的人行道带（drawCurbs 在屋顶之后画，会盖掉贴路房子一条边）
    const curbs = [];
    for (const g of ['main', 'arterial']) {
      const RG = R.CITY_DOC_PALETTE.road[g];
      const band = Math.max(0.9, RG.w * 0.55) * S;
      const wSpec = { [g]: { w: RG.w * S, case: RG.case * S } };
      const roadsG = doc.layers.roads.filter((r) => r.grade === g);
      curbs.push(P.buildRoofCorridor(roadsG, wSpec, 24, 2 * band));
    }
    let curbHit = 0;
    for (const raw of roofPolys) if (curbs.some((c) => P.corridorOverlap(raw, c) > 0.03)) curbHit++;
    assert(curbHit === 0, `屋顶不应压到人行道带（会被铺装盖边），实际 ${curbHit} 栋`);
    // 屋顶之间不许互相压叠
    const cell = 24, grid = new Map();
    const bbs = roofPolys.map((poly) => {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const p of poly) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      return [x0, y0, x1, y1];
    });
    bbs.forEach((bb, i) => {
      for (let gx = Math.floor(bb[0] / cell); gx <= Math.floor(bb[2] / cell); gx++) for (let gy = Math.floor(bb[1] / cell); gy <= Math.floor(bb[3] / cell); gy++) {
        const k = gx * 100003 + gy; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
      }
    });
    const pairSeen = new Set();
    let roofOverlap = 0;
    const satOverlap = (A, B) => {
      for (const poly of [A, B]) for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const nx = -(b[1] - a[1]), ny = b[0] - a[0];
        let amin = 1e9, amax = -1e9, bmin = 1e9, bmax = -1e9;
        for (const q of A) { const v = q[0] * nx + q[1] * ny; if (v < amin) amin = v; if (v > amax) amax = v; }
        for (const q of B) { const v = q[0] * nx + q[1] * ny; if (v < bmin) bmin = v; if (v > bmax) bmax = v; }
        if (Math.min(amax, bmax) - Math.max(amin, bmin) < 0.25) return false;
      }
      return true;
    };
    for (const arr of grid.values()) for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i], b = arr[j];
      const key = a < b ? a + ',' + b : b + ',' + a;
      if (pairSeen.has(key)) continue; pairSeen.add(key);
      if (satOverlap(roofPolys[a], roofPolys[b])) roofOverlap++;
    }
    assert(roofOverlap === 0, `屋顶不应互相压叠，实际 ${roofOverlap} 对`);
    return `屋顶 ${total} 栋全部完整（不切 0 / 不丢 0 / 压路廊 0 / 压人行道 0 / 互压 0 / 最大歪斜 ${maxSkew.toFixed(1)}°）· 大院 ${estates} 座`;
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 城市底稿静态层：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
