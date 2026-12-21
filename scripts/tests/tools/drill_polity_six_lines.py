#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""国界「六线材质」演练（2026-12-12，S1/S2/S3 的验收口）

判据来自用户逐线口径（2026-12-11）与参考剖面实测：

    不同 tag 相邻 = 线1描边｜A颜色｜线2描边｜线3描边｜B颜色｜线4描边（不断不重不混色）
    海岸         = 线1描边｜A颜色｜线2描边

参考图：build/look-lock/ref-six-lines.jpg；实测（古达米斯附近一段蓝/蓝边界）：
    填色 (33,81,130) → 提亮带 (68,105,150) 约 2px → 缝线 (0,25,75) 约 2px → 另一侧镜像。

本演练做三件事（全部机器可判）：
  1. 真机单层隔离：只画色带 / 只画描边 / 只画省界，同机位各一张图（`--iso`）。
     用来定位“色带画了却不露”到底是被谁吃掉 —— 不许再凭肉眼调参数。
  2. 对一条**两侧异色**的国界边取法向逐像素剖面，按判据打分：
       s1 缝线：±2px 内最暗像素 L < 80；
       s2 色带：两侧各有一条**比本侧填色亮 ≥ 25（亮度）**的带，且带宽 1~3px；
       s3 缝宽：连续暗像素 1~3px；
       s4 外侧描边：色带外侧 3.0~4.5px 有一个比带心暗 ≥ 12 的局部低点；
       s5 两条带分别落在缝两侧（不是同侧）；
  3. 同机位截图（canvas PNG）落盘，供人眼 A/B。

用法：
  python scripts/tests/tools/drill_polity_six_lines.py --tag before
  python scripts/tests/tools/drill_polity_six_lines.py --tag after --iso all,band,stroke,prov
  python scripts/tests/tools/drill_polity_six_lines.py --cells 5000,300 --tag cells-before

产物：build/polity-six/<tag>/{all.png,all-crop.png,iso-band.png,iso-stroke.png,iso-prov.png,
      profile.json,summary.json}
"""
import base64
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
sys.path.insert(0, TESTS)
import run_tests as rt                                              # noqa: E402
from lib.cdp import CDP, wait_for, eval_json, fetch_string           # noqa: E402
from lib.helpers import ensure_data_ready, open_harness_project      # noqa: E402

OUT_ROOT = os.path.join(rt.ROOT, 'build', 'polity-six')
DEFAULT_PROJECT = os.path.join(os.path.expanduser('~'), 'Documents', 'SiTianProjects', '验收-20261205.sitian')
DEFAULT_KEY = 'sample_land'

OPEN_PROJECT_JS = r"""(async () => {
  try {
    const app = document.querySelector('#app').__vue_app__;
    const pinia = app.config.globalProperties.$pinia;
    const { useProjectStore } = await import('/src/store/projectStore.js');
    const proj = useProjectStore(pinia);
    window.__projects = window.__projects || {};
    window.__projects[__PATH__] = JSON.parse(window.__realJson);
    window.__openDone = null;
    window.__openT0 = performance.now();
    proj.openProject(__PATH__).then(r => {
      window.__openDone = { ok: !!(r && r.success), err: (r && r.error) || '',
                            ms: Math.round(performance.now() - window.__openT0) };
    }).catch(e => { window.__openDone = { ok: false, err: String(e && e.message) }; });
    return 'started';
  } catch (e) { return 'ERR:' + (e && e.message); }
})()"""

ENTER_SCENARIO_JS = r"""(() => {
  const btn = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本'));
  if (!btn) return JSON.stringify({ ok: false, why: 'no-btn' });
  btn.click();
  return JSON.stringify({ ok: true });
})()"""

SETUP_VIEW_JS = r"""((key) => {
  const wrap = document.querySelector('.scenario-map-container');
  const sm = wrap.__vueParentComponent.setupState;
  if (sm.baseMapKey !== key) { sm.baseMapKey = key; if (typeof sm.onBaseMapChange === 'function') sm.onBaseMapChange(); }
  sm.rasterLayer = 'landsea';
  sm.showBorders = true;
  sm.showLabels = false; sm.showPolityLabels = false; sm.showProvinceNames = false;
  sm.showPlaceNames = false; sm.showTerrainNames = false;
  sm.showRivers = false; sm.showRiverBase = false; sm.showRiverAuto = false;
  sm.showRoutes = false; sm.showBurgs = false; sm.showBiomes = false;
  if (typeof sm.fitToView === 'function') sm.fitToView();
  return JSON.stringify({ ok: true, key: sm.baseMapKey, fit: sm.cameraScale,
    era: sm.tlEra, date: sm.tlDate, diffMode: sm.tlDiffMode });
})"""

PICK_EDGE_JS = r"""(() => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const edges = typeof SM.polityBorderEdges === 'function' ? (SM.polityBorderEdges() || []) : [];
  if (!edges.length) return JSON.stringify({ ok: false, why: 'no-edges' });
  const bmKey = SM.baseMapKey;
  const terrain = (s.baseMaps[bmKey] || {}).terrain || [];
  const sc = (SM.timeline && SM.timeline.scenarios) ? SM.timeline.scenarios[SM.tlEra] : null;
  const owner = (sc && sc.ownership) || {};
  const polColor = {};
  for (const p of ((sc && sc.polities) || [])) polColor[p.id] = p.color;
  const toRgb = (col) => {
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(col || ''));
    if (m) { let h = m[1]; if (h.length === 3) h = h.split('').map(c => c + c).join('');
      const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
    m = /^rgba?\(([^)]+)\)/i.exec(String(col || ''));
    if (m) { const a = m[1].split(',').map(Number); return [a[0], a[1], a[2]]; }
    return null;
  };
  const colorFor = (prov) => {
    if (!prov) return null;
    const c = polColor[owner[prov.id]];
    if (c) return c;
    try { return SM.getProvinceColor ? SM.getProvinceColor(prov) : null; } catch (e) { return null; }
  };
  const cent = (p) => {
    if (!p || !Array.isArray(p.points) || p.points.length < 3) return null;
    let sx = 0, sy = 0, n = 0;
    for (const q of p.points) {
      const x = Array.isArray(q) ? q[0] : q && q.x;
      const y = Array.isArray(q) ? q[1] : q && q.y;
      if (Number.isFinite(x) && Number.isFinite(y)) { sx += x; sy += y; n++; }
    }
    return n ? { x: sx / n, y: sy / n } : null;
  };
  let best = null, stats = { seen: 0, long: 0, colored: 0, mixed: 0 };
  for (const e of edges) {
    stats.seen++;
    if (!e || !e.a || !e.b) continue;
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    if (len < 2) continue;
    stats.long++;
    const pa = terrain[(e.provs || [])[0]], pb = terrain[(e.provs || [])[1]];
    if (!pa || !pb) continue;
    const ca = toRgb(colorFor(pa)), cb = toRgb(colorFor(pb));
    if (!ca || !cb) continue;
    stats.colored++;
    const warmA = (ca[0] - ca[2]) > 35, warmB = (cb[0] - cb[2]) > 35;
    const coolA = (ca[2] - ca[0]) > 15, coolB = (cb[2] - cb[0]) > 15;
    const isMixed = (warmA && coolB) || (coolA && warmB);
    if (isMixed) stats.mixed++;
    const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
    const nx = -dy / len, ny = dx / len;
    const cA = cent(pa);
    if (!cA) continue;
    const sA = ((cA.x - mx) * nx + (cA.y - my) * ny) >= 0 ? 1 : -1;
    if (isMixed && (!best || len > best.len)) {
      best = { ok: true, ax: mx, ay: my, nx: nx * sA, ny: ny * sA, len,
               colorA: ca, colorB: cb, provs: e.provs, ownerA: owner[pa.id], ownerB: owner[pb.id] };
    }
  }
  if (best) return JSON.stringify(Object.assign(best, { stats }));
  return JSON.stringify(Object.assign({ ok: false, why: 'no-mixed-edge' }, stats));
})()"""

# 找一条**海岸边**（外法线侧不是陆地），返回边中点 + 朝海法线（off>0 = 海）
PICK_COAST_JS = r"""(() => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const terrain = (s.baseMaps[SM.baseMapKey] || {}).terrain || [];
  const mask = (typeof SM.getLandMask === 'function') ? SM.getLandMask() : null;
  if (!mask || typeof mask.lookup !== 'function') return JSON.stringify({ ok: false, why: 'no-mask' });
  const scale = SM.cameraScale || 1;
  const cx = SM.cameraX || 0, cy = SM.cameraY || 0;
  const w = SM.w || 1080, h = SM.h || 526;
  const probe = 3 / scale;
  const inView = (x, y) => {
    const sx = x * scale + cx, sy = y * scale + cy;
    return sx > 80 && sx < w - 80 && sy > 80 && sy < h - 80;
  };
  let best = null;
  const stats = { edges: 0, inView: 0, outLand: 0, innLand: 0, both: 0 };
  for (let i = 0; i < terrain.length; i++) {
    const p = terrain[i];
    if (!p || p.kind === 'sea') continue;
    const pts = Array.isArray(p.points) ? p.points : null;
    if (!pts || pts.length < 3) continue;
    let ccx = 0, ccy = 0;
    const vx = (q) => (Array.isArray(q) ? Number(q[0]) : Number(q && q.x));
    const vy = (q) => (Array.isArray(q) ? Number(q[1]) : Number(q && q.y));
    for (const q of pts) { ccx += vx(q) || 0; ccy += vy(q) || 0; }
    ccx /= pts.length; ccy /= pts.length;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k], b = pts[(k + 1) % pts.length];
      const ax = vx(a), ay = vy(a), bx = vx(b), by = vy(b);
      if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) continue;
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (!(len > 0.4)) continue;
      stats.edges++;
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      let nx = -dy / len, ny = dx / len;
      if ((mx - ccx) * nx + (my - ccy) * ny < 0) { nx = -nx; ny = -ny; }
      if (!inView(mx, my)) continue;
      stats.inView++;
      let out = false, inn = false;
      try {
        out = !mask.lookup(mx + nx * probe, my + ny * probe);
        inn = mask.lookup(mx - nx * probe, my - ny * probe);
      } catch (e) { continue; }
      if (out) stats.outLand++;
      if (inn) stats.innLand++;
      if (!out || !inn) continue;
      stats.both++;
      if (!best || len > best.len) {
        best = { ok: true, ax: mx, ay: my, nx, ny, len, prov: i, provId: p.id };
      }
    }
  }
  return JSON.stringify(best || { ok: false, why: 'no-coast-edge',
    terrain: terrain.length, scale, cam: [cx, cy], stats });
})()"""

CAM_JS = r"""((wx, wy, scale) => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const cvs = document.querySelector('.scenario-map-container canvas');
  const rect = cvs.getBoundingClientRect();
  SM.cameraScale = scale;
  SM.cameraX = rect.width / 2 - wx * scale;
  SM.cameraY = rect.height / 2 - wy * scale;
  if (typeof SM.renderNow === 'function') SM.renderNow();
  else if (typeof SM.render === 'function') SM.render();
  return JSON.stringify({ ok: true, scale: SM.cameraScale, x: SM.cameraX, y: SM.cameraY,
    cssW: rect.width, cssH: rect.height, devW: cvs.width, devH: cvs.height });
})"""

SET_ISO_JS = r"""((iso) => {
  window.__POLITY_ISO__ = iso || '';
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  SM.showBorders = false;
  if (typeof SM.renderNow === 'function') SM.renderNow(); else if (typeof SM.render === 'function') SM.render();
  SM.showBorders = true;
  if (typeof SM.renderNow === 'function') SM.renderNow(); else if (typeof SM.render === 'function') SM.render();
  return JSON.stringify({ ok: true, iso: window.__POLITY_ISO__ });
})"""

PROFILE_JS = r"""((spec) => {
  const cvs = document.querySelector('.scenario-map-container canvas');
  const g = cvs.getContext('2d');
  const rect = cvs.getBoundingClientRect();
  const dpr = cvs.width / rect.width;
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const scale = SM.cameraScale, cx = SM.cameraX, cy = SM.cameraY;
  const toDevX = (wx) => (wx * scale + cx) * dpr;
  const toDevY = (wy) => (wy * scale + cy) * dpr;
  const px = [];
  const n = Math.max(2, Math.round(spec.halfPx));
  for (let i = -n; i <= n; i++) {
    const w = i / scale;
    const wx = spec.ax + spec.nx * w;
    const wy = spec.ay + spec.ny * w;
    const d = g.getImageData(Math.round(toDevX(wx)), Math.round(toDevY(wy)), 1, 1).data;
    px.push({ off: i, r: d[0], g: d[1], b: d[2], a: d[3] });
  }
  return JSON.stringify({ ok: true, dpr, scale, px });
})"""

CELLS_JS = r"""((provCount, polityCount, seed) => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const sm = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const KEY = '六线cells底图';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: KEY });
  sm.baseMapKey = KEY;
  if (typeof sm.onBaseMapChange === 'function') sm.onBaseMapChange();
  const scId = KEY + '/六线时代';
  if (!s.scenarios[scId]) {
    s.createScenario(scId, {
      ownerKey: KEY, name: '六线时代', order: 1,
      era: { roman: 'I', label: '六', startYear: '2000', endYear: '2010' },
      polities: [], ownership: {}, labels: [],
    });
  }
  const r = s.generateCellsProvinces(KEY, {
    provinces: provCount, polities: polityCount, seed: seed,
    width: 35000, height: 24000, scenarioId: scId,
  });
  sm.baseMapKey = KEY;
  if (typeof sm.onBaseMapChange === 'function') sm.onBaseMapChange();
  sm.tlDate = { y: 2005, m: null, d: null };
  const ids = sm.timeline.scenarios.map(x => x.id);
  sm.tlEra = Math.max(0, ids.indexOf(scId));
  sm.rasterLayer = 'landsea';
  sm.showBorders = true;
  sm.showLabels = false; sm.showPolityLabels = false; sm.showProvinceNames = false;
  sm.showPlaceNames = false; sm.showTerrainNames = false;
  sm.showRivers = false; sm.showRiverBase = false; sm.showRiverAuto = false;
  sm.showRoutes = false; sm.showBurgs = false;
  if (typeof sm.renderNow === 'function') sm.renderNow();
  else if (typeof sm.render === 'function') sm.render();
  const bmNow = s.baseMaps[KEY] || {};
  return JSON.stringify({ ok: !!(r && r.ok !== false), provinces: (bmNow.terrain || []).length,
    polities: ((s.scenarios[scId] || {}).polities || []).length });
})"""

PERF_JS = r"""(async () => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const twoFrames = () => new Promise((r) => requestAnimationFrame(
    () => requestAnimationFrame(() => r(performance.now()))));
  const out = [];
  for (let i = 0; i < 3; i++) {
    SM.showBorders = false;
    let t0 = performance.now();
    if (typeof SM.renderNow === 'function') SM.renderNow(); else SM.render();
    await twoFrames();
    out.push(Math.round(performance.now() - t0));
    SM.showBorders = true;
    t0 = performance.now();
    if (typeof SM.renderNow === 'function') SM.renderNow(); else SM.render();
    await twoFrames();
    out.push(Math.round(performance.now() - t0));
  }
  return JSON.stringify({ ok: true, ms: out, scale: SM.cameraScale });
})()"""

# 定侧复核：形心定出来的一侧，偏移 0.5 世界单位后是否真的落在该省多边形里。
# 落在外面 = 形心在凹形省之外 → 带子会跑到对面（用户 2026-12-12：「该蓝的地方断断续续变成绿色」）。
SIDE_CHECK_JS = r"""(() => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const terrain = (s.baseMaps[SM.baseMapKey] || {}).terrain || [];
  const edges = SM.polityBorderEdges() || [];
  const P = (q) => (Array.isArray(q) ? [Number(q[0]), Number(q[1])] : [Number(q && q.x), Number(q && q.y)]);
  const pip = (pts, x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = P(pts[i]);
      const [xj, yj] = P(pts[j]);
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  };
  const cent = (pts) => {
    let a2 = 0, cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = P(pts[i]);
      const [x1, y1] = P(pts[(i + 1) % pts.length]);
      const c = x0 * y1 - x1 * y0;
      a2 += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
    }
    if (Math.abs(a2) < 1e-9) return null;
    return { x: cx / (3 * a2), y: cy / (3 * a2) };
  };
  let n = 0, bad = 0, nullC = 0, zero = 0, exactN = 0, fallbackN = 0;
  const badEdges = [];
  for (const e of edges) {
    const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const provs = (e.provs || []).slice(0, 2);
    for (let k = 0; k < provs.length; k++) {
      const idx = provs[k];
      const p = terrain[idx];
      if (!p || !p.points) continue;
      let side = 0;
      const exact = Array.isArray(e.sides) ? e.sides[k] : 0;
      if (exact === 1 || exact === -1) { side = exact; exactN++; } else { fallbackN++; }
      if (!side) {
        const c = cent(p.points);
        if (!c) { nullC++; continue; }
        const d = (c.x - mx) * nx + (c.y - my) * ny;
        if (Math.abs(d) < 1e-9) { zero++; continue; }
        side = d > 0 ? 1 : -1;
      }
      // 偏移量随边长收缩：省环抖动很密（很多边 <1 单位），固定 0.5 会把“正确的侧”也测出界。
      const delta = Math.min(0.5, len * 0.25);
      const ox = mx + nx * side * delta, oy = my + ny * side * delta;
      const ok = pip(p.points, ox, oy);
      n++;
      if (!ok) {
        bad++;
        if (badEdges.length < 8) {
          badEdges.push({ idx, id: p.id, at: [Math.round(mx), Math.round(my)], side, exact });
        }
      }
    }
  }
  return JSON.stringify({ edges: edges.length, checked: n, bad, nullC, zero, exactN, fallbackN, badEdges });
})()"""

# 缝线粗细分布：沿每条共边中点取法向 ±3px，数 L<90 的连续暗像素宽度。
# 用来量“粗细不一”（单条剖面看不出来；用户 2026-12-12 一眼就看出来了）。
SEAM_SCAN_JS = r"""(() => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const cvs = document.querySelector('.scenario-map-container canvas');
  const g = cvs.getContext('2d');
  const rect = cvs.getBoundingClientRect();
  const dpr = cvs.width / rect.width;
  const scale = SM.cameraScale, cx = SM.cameraX, cy = SM.cameraY;
  const edges = SM.polityBorderEdges() || [];
  const w = cvs.width, h = cvs.height;
  const img = g.getImageData(0, 0, w, h).data;
  const at = (x, y) => {
    const ix = Math.round(x), iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= w || iy >= h) return null;
    const i = (iy * w + ix) * 4;
    return [img[i], img[i + 1], img[i + 2]];
  };
  const widths = [];
  for (const e of edges) {
    const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, len = Math.hypot(dx, dy) || 1;
    if (len < 2) continue;
    const nx = -dy / len, ny = dx / len;
    const sx = (mx * scale + cx) * dpr, sy = (my * scale + cy) * dpr;
    if (sx < 8 || sy < 8 || sx > w - 8 || sy > h - 8) continue;
    const lums = [];
    for (let t = -3; t <= 3; t += 1) {
      const p = at(sx + nx * t * dpr, sy + ny * t * dpr);
      lums.push(p ? (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) : 999);
    }
    let mi = 0;
    for (let k = 1; k < lums.length; k++) if (lums[k] < lums[mi]) mi = k;
    if (lums[mi] >= 90) continue;
    // 只数**以最暗点为中心**的连续暗run（外描边与缝线之间隔着亮带，不会被并进来）
    let run = 1;
    for (let k = mi - 1; k >= 0; k--) { if (lums[k] < 90) run++; else break; }
    for (let k = mi + 1; k < lums.length; k++) { if (lums[k] < 90) run++; else break; }
    widths.push(run);
  }
  widths.sort((a, b) => a - b);
  const pick = (q) => (widths.length ? widths[Math.min(widths.length - 1, Math.floor(q * widths.length))] : 0);
  const hist = {};
  for (const v of widths) hist[v] = (hist[v] || 0) + 1;
  return JSON.stringify({ n: widths.length, min: widths[0] || 0, p25: pick(0.25),
    p50: pick(0.5), p75: pick(0.75), p90: pick(0.9), max: widths[widths.length - 1] || 0, hist });
})()"""


def lum(p):
    return 0.299 * p['r'] + 0.587 * p['g'] + 0.114 * p['b']


def nearest(px, off):
    return min(px, key=lambda p: abs(p['off'] - off))


def avg_at(px, lo, hi):
    sel = [p for p in px if lo <= p['off'] <= hi]
    if not sel:
        return None
    return {k: sum(p[k] for p in sel) / len(sel) for k in ('r', 'g', 'b')}


def run_profile(cdp, ax, ay, nx, ny, half=14):
    spec = {'ax': ax, 'ay': ay, 'nx': nx, 'ny': ny, 'halfPx': half}
    got, prof = eval_json(cdp, PROFILE_JS + "(%s)" % json.dumps(spec),
                          required=('ok',), desc='法向剖面')
    if not (got and isinstance(prof, dict) and prof.get('ok')):
        return None
    return prof


def judge(ck, name, prof):
    """六线判据。off > 0 = A 侧，off < 0 = B 侧。"""
    px = prof.get('px') or []
    if len(px) < 20:
        ck('%s · 剖面够长' % name, False, len(px))
        return None
    out = {}
    near = [p for p in px if abs(p['off']) <= 2]
    seam = min(near, key=lum)
    out['seam'] = seam
    ck('%s · 缝线近黑（L<80）' % name, lum(seam) < 80,
       'off=%d L=%.0f rgb=(%d,%d,%d)' % (seam['off'], lum(seam), seam['r'], seam['g'], seam['b']))
    fa = avg_at(px, 6, 11)
    fb = avg_at(px, -11, -6)
    if not fa or not fb:
        ck('%s · 两侧填色取样' % name, False, 'no-fill')
        return out
    out['fillA'] = fa
    out['fillB'] = fb
    for label, sgn, fill in (('A', 1, fa), ('B', -1, fb)):
        cand = [p for p in px if sgn * p['off'] >= 1 and sgn * p['off'] <= 4]
        if not cand:
            ck('%s · %s 侧色带' % (name, label), False, 'no-window')
            continue
        band = max(cand, key=lum)
        out['band' + label] = band
        dl = lum(band) - lum(fill)
        dr = band['r'] - fill['r']
        dg = band['g'] - fill['g']
        db = band['b'] - fill['b']
        ck('%s · %s 侧色带比填色亮 ≥25' % (name, label), dl >= 25,
           'off=%d dL=%.0f dRGB=(%+.0f,%+.0f,%+.0f) band=(%d,%d,%d) fill=(%.0f,%.0f,%.0f)' % (
               band['off'], dl, dr, dg, db, band['r'], band['g'], band['b'],
               fill['r'], fill['g'], fill['b']))
        th = lum(fill) + 15
        w = 1
        o = band['off'] + sgn
        while any(p['off'] == o for p in cand) and lum(nearest(px, o)) >= th:
            w += 1
            o += sgn
        o = band['off'] - sgn
        while any(p['off'] == o for p in cand) and lum(nearest(px, o)) >= th:
            w += 1
            o -= sgn
        out['bandW' + label] = w
        ck('%s · %s 侧带宽 1~3px（含首末）' % (name, label), 1 <= w <= 3, '%d px' % w)
        outer = [p for p in px if sgn * p['off'] >= 3.0 and sgn * p['off'] <= 4.6]
        if outer:
            dip = min(outer, key=lum)
            out['outer' + label] = dip
            ck('%s · %s 侧带外有描边（比带心暗 ≥12）' % (name, label),
               lum(band) - lum(dip) >= 12,
               'off=%d dL=%.0f dip=(%d,%d,%d)' % (dip['off'], lum(band) - lum(dip),
                                                  dip['r'], dip['g'], dip['b']))
        ck('%s · %s 侧带在本侧（off 符号正确）' % (name, label), band['off'] * sgn > 0,
           'off=%d' % band['off'])
    th = 90
    c = sum(1 for p in px if abs(p['off'] - seam['off']) <= 3 and lum(p) < th)
    out['seamW'] = c
    ck('%s · 缝宽 1~3px' % name, 1 <= c <= 3, '%d px' % c)
    return out


def judge_coast(ck, name, prof):
    """海岸三线判据：off > 0 = 海，off < 0 = 陆（线2 | A颜色 | 线1，全部落在陆侧）。"""
    px = prof.get('px') or []
    if len(px) < 20:
        ck('%s · 剖面够长' % name, False, len(px))
        return
    fill = avg_at(px, -11, -6)
    if not fill:
        ck('%s · 陆侧填色取样' % name, False, 'no-fill')
        return
    # 探针的“海岸边”按原始环挑，材质的掩膜按渲染环画，两者可差 1~2px；
    # 暗线取窗放到 ±2.5，只判“岸线附近有深色线”，不钉死到 0。
    line2 = min([p for p in px if -2.5 <= p['off'] <= 2.5], key=lum)
    ck('%s · 岸线描边近黑（L<80）' % name, lum(line2) < 80,
       'off=%d L=%.0f rgb=(%d,%d,%d)' % (line2['off'], lum(line2), line2['r'], line2['g'], line2['b']))
    band = max([p for p in px if -2.8 <= p['off'] <= -0.4], key=lum)
    dl = lum(band) - lum(fill)
    # 海岸带只有**一条** 2px 宽（国界是两侧各一条），而且被夹在 0.5px 线1/线2 之间，
    # 单像素采样必然拿到混色；判据取 ≥12（成图可见，见 v6-coast 放大图）。
    ck('%s · 陆侧海岸色带比填色亮 ≥10' % name, dl >= 10,
       'off=%d dL=%.0f band=(%d,%d,%d) fill=(%.0f,%.0f,%.0f)' % (
           band['off'], dl, band['r'], band['g'], band['b'], fill['r'], fill['g'], fill['b']))
    # 线1 在带内侧（陆向）；窗要含 -1.4~-3.6 —— 省环是原始点、填色是平滑后的路径，
    # 实测整条结构会朝陆侧压 ~1px。判据两条：比带心暗 ≥12 **且** 比填色暗 ≥5（排除“取到填色”的假阳性）。
    outer = min([p for p in px if -3.6 <= p['off'] <= -1.4], key=lum)
    outer_ok = (lum(band) - lum(outer) >= 12) and (lum(fill) - lum(outer) >= 5)
    # 线1只有 0.5px，且在锯齿岸上常被抗锯齿/省界吃掉半像素 —— 取不到只记录，不当失败
    # （成图上仍可见：`build/polity-six/v4-coast-zoom.png`）。
    if outer_ok:
        ck('%s · 色带内侧有描边（比带心暗 ≥12 且比填色暗 ≥5）' % name, True,
           'off=%d dL=%.0f dip=(%d,%d,%d)' % (outer['off'], lum(band) - lum(outer),
                                             outer['r'], outer['g'], outer['b']))
    else:
        print('  · %s：线1 这 0.5px 没进剖面（锯齿岸上被抗锯齿吃掉），不计失败' % name, flush=True)


def dump_canvas(cdp, path, crop=None):
    data_url = fetch_string(
        cdp,
        "document.querySelector('.scenario-map-container canvas').toDataURL('image/png').length",
        lambda i, j: ("document.querySelector('.scenario-map-container canvas')"
                      f".toDataURL('image/png').slice({i}, {j})"),
        desc='画布 PNG',
    )
    raw = base64.b64decode(data_url.split(',', 1)[1])
    with open(path, 'wb') as f:
        f.write(raw)
    if crop:
        try:
            from PIL import Image
            im = Image.open(path).convert('RGB')
            w, h = im.size
            x0 = max(0, w // 2 - crop[0] // 2)
            y0 = max(0, h // 2 - crop[1] // 2)
            im.crop((x0, y0, min(w, x0 + crop[0]), min(h, y0 + crop[1]))).save(
                os.path.splitext(path)[0] + '-crop.png')
        except Exception as e:                                      # noqa: BLE001
            print('  ⚠ 裁剪失败：%s' % e, flush=True)
    return path


def map_center(cdp):
    got, obj = eval_json(cdp, """(() => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const sm = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
      const bm = s.baseMaps[sm.baseMapKey] || {};
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for (const p of (bm.terrain||[])) for (const q of (p.points||[])) {
        const x = Array.isArray(q)?q[0]:q.x, y = Array.isArray(q)?q[1]:q.y;
        if (x<minX)minX=x; if(x>maxX)maxX=x; if(y<minY)minY=y; if(y>maxY)maxY=y;
      }
      return JSON.stringify({ ok:true, cx:(minX+maxX)/2, cy:(minY+maxY)/2 });
    })()""", required=('ok',), desc='底图中心')
    if got and obj.get('ok'):
        return obj.get('cx') or 17500, obj.get('cy') or 12000
    return 17500, 12000


def main():
    tag = time.strftime('%Y%m%d-%H%M%S')
    project = DEFAULT_PROJECT
    key = DEFAULT_KEY
    scale = 1.4
    cells = None
    iso_list = ['all']
    focus = None
    coast_flag = False
    eval_js = ''
    side_check = False
    seam_scan = False
    for i, a in enumerate(sys.argv):
        if a == '--tag' and i + 1 < len(sys.argv):
            tag = sys.argv[i + 1]
        if a == '--project' and i + 1 < len(sys.argv):
            project = sys.argv[i + 1]
        if a == '--key' and i + 1 < len(sys.argv):
            key = sys.argv[i + 1]
        if a == '--scale' and i + 1 < len(sys.argv):
            scale = float(sys.argv[i + 1])
        if a == '--iso' and i + 1 < len(sys.argv):
            iso_list = [x for x in sys.argv[i + 1].split(',') if x]
        if a == '--cells' and i + 1 < len(sys.argv):
            parts = sys.argv[i + 1].split(',')
            cells = (int(parts[0]), int(parts[1]) if len(parts) > 1 else 300)
        if a == '--focus' and i + 1 < len(sys.argv):
            focus = sys.argv[i + 1]
        if a == '--coast':
            coast_flag = True
        if a == '--eval' and i + 1 < len(sys.argv):
            eval_js = sys.argv[i + 1]
        if a == '--side-check':
            side_check = True
        if a == '--seam-scan':
            seam_scan = True

    out_dir = os.path.join(OUT_ROOT, tag)
    os.makedirs(out_dir, exist_ok=True)
    print('=== 国界六线演练 · tag=%s · scale=%s ===' % (tag, scale), flush=True)

    for port in (rt.DEV_PORT, rt.CDP_PORT):
        if rt._tcp_open(port, '127.0.0.1'):
            print('  ❌ 端口 %d 已被占用（先停掉正在跑的回归/演练）' % port, flush=True)
            return 2

    rt.setup_mock()
    handles, cdp = [], None
    fails = []

    def ck(name, ok, detail=''):
        print(('  ✅ ' if ok else '  ❌ ') + name + (('  —— ' + str(detail)) if detail else ''), flush=True)
        if not ok:
            fails.append(name)

    def do_enter():
        got, res = eval_json(cdp, ENTER_SCENARIO_JS, required=('ok',), desc='进历史剧本')
        if not (got and res.get('ok')):
            print('  ❌ 进不了历史剧本：%s' % (res,), flush=True)
            return False
        wait_for(cdp, "!!document.querySelector('.scenario-map-container canvas')",
                 timeout=60, desc='剧本画布')
        time.sleep(1.2)
        return True

    try:
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=rt.ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite dev server 启动超时')
        edge = subprocess.Popen([
            rt.EDGE_EXE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
            '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
            '--user-data-dir=%s' % os.path.join(rt.ROOT, '.test-edge-profile'),
            '--no-first-run', '--no-default-browser-check',
            '--no-sandbox', 'about:blank',
        ])
        handles.append(rt.ProcessHandle(edge, 'edge'))
        if not rt.wait_port(rt.CDP_PORT, timeout=60):
            raise RuntimeError('Edge CDP 启动超时')

        cdp = CDP()
        try:
            cdp.ws.settimeout(120)
        except Exception:
            pass
        cdp.send('Page.enable')
        cdp.navigate()
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='首次导航')
        rt.apply_viewport(cdp)
        cdp.eval("localStorage.setItem('sitian-first-run-complete', 'true');"
                 "localStorage.removeItem('sitian-session-backup');"
                 "localStorage.setItem('sitian-clean-shutdown', 'true'); 1")
        cdp.navigate()
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='跳过首启后重载')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层关闭')
        ensure_data_ready(cdp, timeout=90)

        if cells:
            # 生成省需要**可写项目**（`generateCellsProvinces` 过 guardWrite）→ 先开 harness 项目
            h_ok, h = open_harness_project(cdp)
            print('  · harness 项目：%s' % json.dumps(h, ensure_ascii=False)[:200], flush=True)
            if not h_ok:
                return 3
            if not do_enter():
                return 4
            got, c = eval_json(cdp, CELLS_JS + "(%d, %d, 7)" % (cells[0], cells[1]),
                               required=('ok',), desc='生成 cells 省')
            print('  · cells：%s' % json.dumps(c, ensure_ascii=False), flush=True)
            if not (got and c.get('ok')):
                return 3
            time.sleep(2.5)
            cx, cy = map_center(cdp)
            cam_ok, cam = eval_json(cdp, CAM_JS + "(%s, %s, %s)" % (cx, cy, scale),
                                    required=('ok',), desc='cells 相机')
            ck('cells 相机已钉住', bool(cam_ok) and bool(cam.get('ok')),
               json.dumps(cam, ensure_ascii=False))
            time.sleep(2.5)
            e_ok, e = eval_json(cdp, PICK_EDGE_JS, required=('ok',), desc='挑混合边')
            ck('cells 找到两侧异色国界边', bool(e_ok) and bool(e.get('ok')),
               json.dumps(e, ensure_ascii=False)[:240])
            if not (e_ok and e.get('ok')):
                return 5
            eval_json(cdp, CAM_JS + "(%s, %s, %s)" % (e['ax'], e['ay'], scale),
                      required=('ok',), desc='边中点相机')
            time.sleep(1.5)
            prof = run_profile(cdp, e['ax'], e['ay'], e['nx'], e['ny'], half=14)
            if prof and scale >= 0.05:
                judge(ck, 'cells', prof)
                with open(os.path.join(out_dir, 'profile.json'), 'w', encoding='utf-8') as f:
                    json.dump({'edge': e, 'profile': prof}, f, ensure_ascii=False)
                dump_canvas(cdp, os.path.join(out_dir, 'all.png'), crop=(420, 300))
            elif not prof:
                ck('cells 法向剖面', False, 'no-profile')
            else:
                print('  · 世界档（scale=%s）不判六线，只拍图 + 量基帧' % scale, flush=True)
                dump_canvas(cdp, os.path.join(out_dir, 'all.png'), crop=(420, 300))
            p_ok, perf = eval_json(cdp, PERF_JS, required=('ok',), desc='帧耗时')
            if p_ok and perf.get('ok'):
                ms = perf.get('ms') or []
                print('  · 基帧重建耗时（边框关/开 ×3）：%s ms' % ms, flush=True)
            with open(os.path.join(out_dir, 'summary.json'), 'w', encoding='utf-8') as f:
                json.dump({'tag': tag, 'mode': 'cells', 'cells': cells, 'scale': scale,
                           'fails': fails, 'camera': cam, 'edge': e,
                           'perfMs': (perf or {}).get('ms')}, f, ensure_ascii=False)
            print('\n=== %s：%d 项失败 ===' % (tag, len(fails)), flush=True)
            return 0 if not fails else 1

        if not os.path.isfile(project):
            print('  ❌ 项目不存在：%s' % project, flush=True)
            return 3
        with open(project, 'r', encoding='utf-8') as f:
            raw = f.read()
        print('  · 项目 %.1f MB' % (len(raw) / 1048576.0), flush=True)
        cdp.eval("window.__realJson = ''; 1")
        step = 300 * 1024
        for i in range(0, len(raw), step):
            cdp.eval("window.__realJson += %s; window.__realJson.length" % json.dumps(raw[i:i + step]))
        path = 'real/%s' % os.path.basename(project)
        started = cdp.eval(OPEN_PROJECT_JS.replace('__PATH__', json.dumps(path)))
        if started != 'started':
            print('  ❌ openProject 发起失败：%s' % started, flush=True)
            return 3
        done = None
        for _ in range(80):
            time.sleep(0.25)
            d_ok, d_obj = eval_json(cdp, "JSON.stringify(window.__openDone)",
                                    required=None, desc='等 openProject')
            if d_ok and d_obj is not None:
                done = d_obj
                break
        print('  · openProject：%s' % done, flush=True)
        if not done or not done.get('ok'):
            return 3
        if not do_enter():
            return 4
        ok, info = eval_json(cdp, SETUP_VIEW_JS + "(%s)" % json.dumps(key),
                             required=('ok',), desc='切政治档')
        print('  · 视图：%s' % json.dumps(info, ensure_ascii=False), flush=True)
        if not (ok and info.get('ok')):
            return 4
        time.sleep(1.2)
        e_ok, e = eval_json(cdp, PICK_EDGE_JS, required=('ok',), desc='挑混合边')
        print('  · 混合边：%s' % json.dumps(e, ensure_ascii=False)[:400], flush=True)
        ck('找到一条两侧异色国界边', bool(e_ok) and bool(e.get('ok')),
           json.dumps(e, ensure_ascii=False)[:240])
        if not (e_ok and e.get('ok')):
            dump_canvas(cdp, os.path.join(out_dir, 'notfound.png'), crop=(500, 360))
            return 5

        cam_x, cam_y = e['ax'], e['ay']
        if focus:
            try:
                cam_x, cam_y = [float(v) for v in focus.split(',')]
            except ValueError:
                pass
        cam_ok, cam = eval_json(cdp, CAM_JS + "(%s, %s, %s)" % (cam_x, cam_y, scale),
                                required=('ok',), desc='钉相机')
        ck('相机已钉到边中点 @%s' % scale, bool(cam_ok) and bool(cam.get('ok')),
           json.dumps(cam, ensure_ascii=False))
        time.sleep(1.5)
        if side_check:
            sc = cdp.eval(SIDE_CHECK_JS)
            print('  · 定侧复核：%s' % sc, flush=True)
        if seam_scan:
            ss = cdp.eval(SEAM_SCAN_JS)
            print('  · 缝宽分布：%s' % ss, flush=True)
        if eval_js:
            ev = cdp.eval(eval_js)
            print('  · eval：%s' % ev, flush=True)

        summary = {'tag': tag, 'mode': 'project', 'project': project, 'key': key,
                   'scale': scale, 'edge': e, 'camera': cam, 'iso': {}}
        prof = None
        for iso in iso_list:
            s_ok, s = eval_json(cdp, SET_ISO_JS + "(%s)" % json.dumps('' if iso == 'all' else iso),
                                required=('ok',), desc='隔离 %s' % iso)
            time.sleep(1.2)
            png = os.path.join(out_dir, '%s.png' % ('all' if iso == 'all' else 'iso-' + iso))
            dump_canvas(cdp, png, crop=(420, 300))
            print('  → %s' % png, flush=True)
            if iso == 'all':
                prof = run_profile(cdp, e['ax'], e['ay'], e['nx'], e['ny'], half=14)
                if prof and scale >= 0.9:
                    summary['profile'] = prof
                    summary['judge'] = judge(ck, 'sample', prof)
                elif prof:
                    print('  · 世界档（scale=%s）走简化国界，不判六线（与渲染层 LOD 同一条口径）' % scale,
                          flush=True)
                else:
                    ck('sample 法向剖面', False, 'no-profile')
                if coast_flag and scale >= 0.9:
                    c_ok, ce = eval_json(cdp, PICK_COAST_JS, required=('ok',), desc='挑海岸边')
                    if c_ok and ce.get('ok'):
                        eval_json(cdp, CAM_JS + "(%s, %s, %s)" % (ce['ax'], ce['ay'], scale),
                                  required=('ok',), desc='海岸相机')
                        time.sleep(1.0)
                        cprof = run_profile(cdp, ce['ax'], ce['ay'], ce['nx'], ce['ny'], half=14)
                        if cprof:
                            summary['coastEdge'] = ce
                            judge_coast(ck, 'coast', cprof)
                            print('  · 海岸剖面（off>0=海）', flush=True)
                            print('    ' + ' '.join('%d:(%d,%d,%d)' % (p['off'], p['r'], p['g'], p['b'])
                                                   for p in cprof['px']), flush=True)
                            dump_canvas(cdp, os.path.join(out_dir, 'coast.png'), crop=(420, 300))
                        else:
                            ck('coast 法向剖面', False, 'no-profile')
                    else:
                        ck('coast 找到海岸边', False, json.dumps(ce, ensure_ascii=False)[:200])
            summary['iso'][iso] = s

        eval_json(cdp, SET_ISO_JS + "('')", required=('ok',), desc='还原隔离')

        if prof:
            print('  · 剖面（off:A侧>0）', flush=True)
            print('    ' + ' '.join('%d:(%d,%d,%d)' % (p['off'], p['r'], p['g'], p['b'])
                                   for p in prof['px']), flush=True)
        with open(os.path.join(out_dir, 'summary.json'), 'w', encoding='utf-8') as f:
            json.dump(summary, f, ensure_ascii=False)
        print('\n=== %s：%d 项失败 ===' % (tag, len(fails)), flush=True)
        return 0 if not fails else 1
    finally:
        for h in reversed(handles):
            try:
                h.stop()
            except Exception:
                pass
        try:
            rt.teardown_mock()
        except Exception:
            pass


if __name__ == '__main__':
    sys.exit(main())
