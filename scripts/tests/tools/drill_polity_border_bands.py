#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""国界“三线夹心”结构演练（2026-12-10）

为什么要有这条：这是**唯一**能证明「两侧各自的深色带 + 中间一条深线」真的画出来的判据。
用户 2026-12-10 的原话：「贴边的时候应该能同时看到绿色和红色的国界线，永远贴在一起并排走，
不是这样两种选一个还断断续续」→「连结构都不会，继续修。参考图都喂到家门口的，根本不理解图片吗？」

旧实现的两个根因（都已改，见 `scenario/polityBorders.js#buildPolityBandSegments` 与
`scenario/layers/provinces.js#drawPolityBordersLayer`）：
  ① **定侧**按边的 a→b 法向 + provs 下标 → 边序是任意的，约一半共边把两条带画到同一侧；
  ② 带色 = 国土色 ×0.95 → 省身是 35% 水洗填色，×0.95 肉眼不可见，画面上只剩一条黑线。

本演练在真实渲染链上铺一张**已知几何**的 2×2 四国图（黄/蓝/绿/红），沿两条共边取**逐像素剖面**，
断言（全部机器可判）：
  s1 中线是近黑（最暗像素亮度 < 70）；
  s2 中线左侧有一条「比左填暗、但不是黑」的带（亮度比 0.40~0.90），且色相家族与左国一致；
  s3 中线右侧同样有一条，色相家族与右国一致；
  s4 两条带分居中线的两侧（不是同侧叠在一起）；
  s5 竖边（x=400）、横边（y=300）两处都成立，且在 0.25（区域档）与 0.08（用户截图那一档）两个缩放都成立；
  s6 负向探针：关掉 `showBorders` → 同一位置最暗像素必须**不再是黑线**（亮度 > 70），
     否则这条判据测的不是国界层，是在空转。

用法：python scripts/tests/tools/drill_polity_border_bands.py [--tag t]
产物：build/border-bands/<tag>/{summary.json, full.png}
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

OUT_ROOT = os.path.join(rt.ROOT, 'build', 'border-bands')

# 四国四色：刻意选“色相方向相反”的两对（黄 r>b / 蓝 b>r），这样“带子跑到对方一侧”能被机器抓住。
SCENE_JS = r"""(() => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const KEY = '国界夹心底图';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: '国界夹心底图' });
  const sm = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  // ⚠️ 必须先切到这张底图再铺省：`baseMaps` 是**换对象**的（不可变更新），
  //    抓着 addBaseMap 之前的引用读 `bm.terrain` 永远是空的（第一版就栽在这儿：provinces=0）
  sm.baseMapKey = KEY;
  if (typeof sm.onBaseMapChange === 'function') sm.onBaseMapChange();
  const rect = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const want = [
    ['band_yellow', rect(0, 0, 400, 300)],
    ['band_blue',   rect(400, 0, 800, 300)],
    ['band_green',  rect(0, 300, 400, 600)],
    ['band_red',    rect(400, 300, 800, 600)],
  ];
  const errs = [];
  for (const [id, pts] of want) {
    const cur = s.baseMaps[KEY] || {};
    if ((cur.terrain || []).some(p => p && p.id === id)) continue;
    try {
      s.addBaseProvince(KEY, { id, name: id, points: pts, biome: 'temperate', coast: false }, { checkOverlap: false });
    } catch (e) { errs.push(id + ':' + (e && e.message)); }
  }
  if (s.scenarios && typeof s.removeScenario === 'function') {
    for (const k of Object.keys(s.scenarios)) s.removeScenario(k);
  }
  s.createScenario(KEY + '/夹心时代', {
    ownerKey: KEY, name: '夹心时代', order: 1,
    era: { roman: 'I', label: '夹', startYear: '2000', endYear: '2010' },
    polities: [
      { id: 'PB_Y', name: '黄国', color: '#c9a24f' },
      { id: 'PB_B', name: '蓝国', color: '#4f7fc9' },
      { id: 'PB_G', name: '绿国', color: '#4fa96b' },
      { id: 'PB_R', name: '红国', color: '#c94f4f' },
    ],
    ownership: { band_yellow: 'PB_Y', band_blue: 'PB_B', band_green: 'PB_G', band_red: 'PB_R' },
    labels: [],
  });
  sm.baseMapKey = KEY;
  if (typeof sm.onBaseMapChange === 'function') sm.onBaseMapChange();
  sm.tlDate = { y: 2005, m: null, d: null };
  const ids = sm.timeline.scenarios.map(x => x.id);
  sm.tlEra = Math.max(0, ids.indexOf(KEY + '/夹心时代'));
  // 关掉文字 / 河 / 道路 / 城镇：剖面里不许有别的东西干扰
  sm.showLabels = false; sm.showPolityLabels = false; sm.showProvinceNames = false;
  sm.showPlaceNames = false; sm.showTerrainNames = false;
  sm.showRivers = false; sm.showRiverBase = false; sm.showRiverAuto = false;
  sm.showRoutes = false; sm.showBurgs = false; sm.showBiomes = false;
  if (typeof sm.render === 'function') sm.render();
  const bmNow = s.baseMaps[KEY] || {};
  const ownNow = (s.scenarios[KEY + '/夹心时代'] || {}).ownership || {};
  return JSON.stringify({
    ok: true,
    provinces: (bmNow.terrain || []).length,
    ids: (bmNow.terrain || []).map(p => p && p.id),
    owned: Object.keys(ownNow).length,
    era: sm.tlEra, scenarios: ids.length, errs,
  });
})()"""


def cam_js(scale, wx, wy):
    """把世界点 (wx,wy) 钉到画布中心，相机缩放 = scale"""
    return r"""(() => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const cvs = document.querySelector('.scenario-map-container canvas');
  const rect = cvs.getBoundingClientRect();
  const want = %s;
  SM.cameraScale = want;
  SM.cameraX = rect.width / 2 - (%s) * want;
  SM.cameraY = rect.height / 2 - (%s) * want;
  if (typeof SM.render === 'function') SM.render();
  return JSON.stringify({ ok: true, scale: SM.cameraScale, cx: SM.cameraX, cy: SM.cameraY,
    cssW: rect.width, cssH: rect.height, devW: cvs.width, devH: cvs.height });
})()""" % (scale, wx, wy)


# 逐像素剖面：沿一条线取 device px 的 RGB，同时换算出「离边线的世界距离」
#   mode='h' 横线：fixed=世界 y，from/to=世界 x（world 字段 = 世界 x）
#   mode='v' 竖线：fixed=世界 x，from/to=世界 y（world 字段 = 世界 y）
#   mode='n' 法向：ax/ay=边中点，nx/ny=单位法向，halfPx=每侧多少**屏幕** px
#              （world 字段 = 相对边中点的有符号世界距离，负 = 法向反侧）
PROFILE_JS = r"""((spec) => {
  const cvs = document.querySelector('.scenario-map-container canvas');
  const g = cvs.getContext('2d');
  const rect = cvs.getBoundingClientRect();
  const dpr = cvs.width / rect.width;
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const scale = SM.cameraScale, cx = SM.cameraX, cy = SM.cameraY;
  const toDevX = (wx) => (wx * scale + cx) * dpr;
  const toDevY = (wy) => (wy * scale + cy) * dpr;
  const read = (x, y) => {
    const d = g.getImageData(x, y, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] };
  };
  const px = [];
  if (spec.mode === 'h' || spec.mode === 'v') {
    const horiz = spec.mode === 'h';
    const fixed = horiz ? Math.round(toDevY(spec.fixed)) : Math.round(toDevX(spec.fixed));
    const o0 = horiz ? toDevX(spec.from) : toDevY(spec.from);
    const o1 = horiz ? toDevX(spec.to) : toDevY(spec.to);
    const a = Math.round(o0), b = Math.round(o1);
    for (let i = a; i <= b; i++) {
      const d = horiz ? read(i, fixed) : read(fixed, i);
      px.push(Object.assign({ world: (i / dpr - (horiz ? cx : cy)) / scale }, d));
    }
  } else {
    const n = Math.max(2, Math.round(spec.halfPx));
    for (let i = -n; i <= n; i++) {
      const w = i / scale;
      const wx = spec.ax + spec.nx * w;
      const wy = spec.ay + spec.ny * w;
      const d = read(Math.round(toDevX(wx)), Math.round(toDevY(wy)));
      px.push(Object.assign({ world: w }, d));
    }
  }
  return JSON.stringify({ ok: true, dpr, scale, px });
})"""


def lum(p):
    return 0.299 * p['r'] + 0.587 * p['g'] + 0.114 * p['b']


def hue_family(p):
    """色相家族：只分「偏暖（r>b）」与「偏冷（b>r）」两族 —— 够抓“带子跑到对方一侧”。"""
    return 1 if p['r'] > p['b'] else (-1 if p['b'] > p['r'] else 0)


def avg(ps):
    if not ps:
        return None
    return {k: sum(p[k] for p in ps) / len(ps) for k in ('r', 'g', 'b')}


def judge(ck, name, prof, boundary, scale=None):
    """对一个剖面做“三线夹心”结构判定（boundary 是边线在 world 字段里的位置）。"""
    px = prof.get('px') or []
    if len(px) < 12:
        ck('%s · 剖面长度够' % name, False, len(px))
        return
    sc_ = scale or prof['scale']
    zoomed = sc_ > 0.9
    band_off = (2.0 if zoomed else 1.2) / sc_   # 亮带带心：放大档 2.0px / 整幅档 1.2px
    inner_off = 3.4 / sc_         # 内边深线：带子内侧再 1.0px + 半线宽（只在放大档画）
    fill_near = 5.5 / sc_         # 填色取样：离边线 5.5~9.5 屏幕 px
    fill_far = 9.5 / sc_

    def nearest(world):
        return min(px, key=lambda p: abs(p['world'] - world))

    seam = nearest(boundary)
    lb = nearest(boundary - band_off)
    rb = nearest(boundary + band_off)
    li = nearest(boundary - inner_off)
    ri = nearest(boundary + inner_off)
    lf = avg([p for p in px if boundary - fill_far <= p['world'] <= boundary - fill_near])
    rf = avg([p for p in px if boundary + fill_near <= p['world'] <= boundary + fill_far])

    ck('%s · 中线近黑（亮度 < 70）' % name, lum(seam) < 70,
       'L=%.0f rgb=(%d,%d,%d)' % (lum(seam), seam['r'], seam['g'], seam['b']))
    if lf:
        ratio = lum(lb) / max(1.0, lum(lf))
        ck('%s · 左亮带比左填亮/饱和（0.85~1.60）' % name, 0.85 <= ratio <= 1.60,
           'ratio=%.2f band=(%d,%d,%d)' % (ratio, lb['r'], lb['g'], lb['b']))
        if zoomed:
            ck('%s · 左带内侧有深线（<140）' % name, lum(li) < 140,
               'L=%0.f rgb=(%d,%d,%d)' % (lum(li), li['r'], li['g'], li['b']))
        ck('%s · 左带色相家族 = 左国（不是右国的颜色跑过来）' % name, hue_family(lb) == hue_family(lf),
           'band r-b=%d / fill r-b=%d' % (lb['r'] - lb['b'], lf['r'] - lf['b']))
    else:
        ck('%s · 左填取样' % name, False, 'no-left-fill')
    if rf:
        ratio = lum(rb) / max(1.0, lum(rf))
        ck('%s · 右亮带比右填亮/饱和（0.85~1.60）' % name, 0.85 <= ratio <= 1.60,
           'ratio=%.2f band=(%d,%d,%d)' % (ratio, rb['r'], rb['g'], rb['b']))
        if zoomed:
            ck('%s · 右带内侧有深线（<140）' % name, lum(ri) < 140,
               'L=%0.f rgb=(%d,%d,%d)' % (lum(ri), ri['r'], ri['g'], ri['b']))
        ck('%s · 右带色相家族 = 右国（不是左国的颜色跑过来）' % name, hue_family(rb) == hue_family(rf),
           'band r-b=%d / fill r-b=%d' % (rb['r'] - rb['b'], rf['r'] - rf['b']))
    else:
        ck('%s · 右填取样' % name, False, 'no-right-fill')
    ck('%s · 两条带分居边线两侧（不是同侧叠在一起）' % name,
       (lb['world'] - boundary) * (rb['world'] - boundary) < 0,
       'L@%.1f R@%.1f' % (lb['world'], rb['world']))


def boot(cdp, rt, wait_for, eval_json):
    """起 App → 开项目 → 进历史剧本；返回 (ok, cdp)"""
    cdp.send('Page.enable')
    cdp.navigate()
    wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='首次导航')
    rt.apply_viewport(cdp)
    cdp.eval("localStorage.setItem('sitian-first-run-complete', 'true')")
    cdp.navigate()
    wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='跳过首启后重载')
    wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层关闭')
    ensure_data_ready(cdp, timeout=90)
    return True


def enter_scenario(cdp, wait_for, eval_json):
    got, res = eval_json(cdp, """(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本'));
      if (!b) return JSON.stringify({ ok: false, why: 'no-btn' });
      b.click();
      return JSON.stringify({ ok: true });
    })()""", required=('ok',), desc='进历史剧本')
    if not got or not res.get('ok'):
        return False, res
    wait_for(cdp, "!!document.querySelector('.scenario-map-container canvas')", timeout=60, desc='剧本画布挂载')
    time.sleep(1.2)
    return True, res


def dump_png(cdp, out_path):
    data_url = fetch_string(
        cdp,
        "document.querySelector('.scenario-map-container canvas').toDataURL('image/png').length",
        lambda i, j: ("document.querySelector('.scenario-map-container canvas')"
                      f".toDataURL('image/png').slice({i}, {j})"),
        desc='画布 PNG dataUrl',
    )
    with open(out_path, 'wb') as f:
        f.write(base64.b64decode(data_url.split(',', 1)[1]))
    return out_path


# 真实项目模式：挑一条“两侧国土分属冷暖两族”的国界边，把相机钉到它上面，沿法向取剖面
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
    let m = /^#([0-9a-f]{6})$/i.exec(String(col || ''));
    if (m) { const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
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
  let best = null, seen = 0, mixed = 0, colored = 0, longEnough = 0;
  const samples = [];
  for (const e of edges) {
    seen++;
    if (!e || !e.a || !e.b) continue;
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    if (len < 120) continue;
    longEnough++;
    const pa = terrain[(e.provs || [])[0]], pb = terrain[(e.provs || [])[1]];
    if (!pa || !pb) continue;
    const ca = toRgb(colorFor(pa)), cb = toRgb(colorFor(pb));
    if (!ca || !cb) continue;
    colored++;
    if (samples.length < 6) samples.push([ca, cb, owner[pa.id], owner[pb.id]]);
    const warmA = (ca[0] - ca[2]) > 35, warmB = (cb[0] - cb[2]) > 35;
    const coolA = (ca[2] - ca[0]) > 15, coolB = (cb[2] - cb[0]) > 15;
    const isMixed = (warmA && coolB) || (coolA && warmB);
    const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
    const nx = -dy / len, ny = dx / len;
    const cA = cent(pa);
    if (!cA) continue;
    const sA = ((cA.x - mx) * nx + (cA.y - my) * ny) >= 0 ? 1 : -1;
    const rec = { ok: true, ax: mx, ay: my, nx: nx * sA, ny: ny * sA, len, colorA: ca, colorB: cb,
                  mixed: isMixed, provs: e.provs, edges: edges.length, terrain: terrain.length, owners: [owner[pa.id], owner[pb.id]] };
    if (isMixed) { mixed++; if (!best || !best.mixed || len > best.len) best = rec; }
  }
  if (best) return JSON.stringify(best);
  return JSON.stringify({ ok: false, why: 'no-mixed-edge', seen, mixed, colored, longEnough, samples,
                          edges: edges.length, terrain: terrain.length,
                          polities: ((sc && sc.polities) || []).length, owners: Object.keys(owner).length });
})()"""

CAM_CENTER_JS = r"""((wx, wy, scale) => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const cvs = document.querySelector('.scenario-map-container canvas');
  const rect = cvs.getBoundingClientRect();
  const want = scale;
  SM.cameraScale = want;
  SM.cameraX = rect.width / 2 - wx * want;
  SM.cameraY = rect.height / 2 - wy * want;
  if (typeof SM.render === 'function') SM.render();
  return JSON.stringify({ ok: true, scale: SM.cameraScale, cx: SM.cameraX, cy: SM.cameraY });
})"""


CELLS_SCENE_JS = r"""((provCount, polityCount, seed, unowned) => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const sm = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const KEY = 'cells夹心底图';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: KEY });
  sm.baseMapKey = KEY;
  if (typeof sm.onBaseMapChange === 'function') sm.onBaseMapChange();
  const scId = KEY + '/cells时代';
  if (!s.scenarios[scId]) {
    s.createScenario(scId, {
      ownerKey: KEY, name: 'cells时代', order: 1,
      era: { roman: 'I', label: '夹', startYear: '2000', endYear: '2010' },
      polities: [], ownership: {}, labels: [],
    });
  }
  const r = s.generateCellsProvinces(KEY, {
    provinces: provCount, polities: polityCount, seed: seed,
    width: 35000, height: 24000, scenarioId: scId,
    // 2026-12-11（用户 S03）：无主是**生成参数**，不写死。不传 = 0（全归属，向后兼容）。
    unowned: (typeof unowned === 'number' ? unowned : 0),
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
  if (typeof sm.render === 'function') sm.render();
  const bmNow = s.baseMaps[KEY] || {};
  return JSON.stringify({
    ok: !!(r && r.ok !== false), gen: r || null,
    provinces: (bmNow.terrain || []).length,
    polities: ((s.scenarios[scId] || {}).polities || []).length,
    // 无主陆地省 = 没有任何 ownership 条目的陆地省（与渲染层同一判定）
    unownedLandProvinces: (bmNow.terrain || []).filter((p) => p && p.kind !== 'sea'
      && !(((s.scenarios[scId] || {}).ownership) || {})[p.id]).length,
    era: sm.tlEra,
  });
})"""


def main():
    tag = time.strftime('%Y%m%d-%H%M%S')
    project = None
    cells = None
    look = None
    for i, a in enumerate(sys.argv):
        if a == '--tag' and i + 1 < len(sys.argv):
            tag = sys.argv[i + 1]
        if a == '--project' and i + 1 < len(sys.argv):
            project = sys.argv[i + 1]
        if a == '--cells' and i + 1 < len(sys.argv):
            parts = sys.argv[i + 1].split(',')
            cells = (int(parts[0]), int(parts[1]) if len(parts) > 1 else 300)
        if a == '--look' and i + 1 < len(sys.argv):
            look = [float(x) for x in sys.argv[i + 1].split(',')]
    labels_on = '--labels-on' in sys.argv
    rivers_on = '--rivers-on' in sys.argv
    unowned_ratio = 0.0
    if '--unowned' in sys.argv:
        unowned_ratio = float(sys.argv[sys.argv.index('--unowned') + 1])
    out_dir = os.path.join(OUT_ROOT, tag)
    os.makedirs(out_dir, exist_ok=True)
    print('=== 国界夹心结构演练 · tag=%s · 模式=%s ===' % (tag, '真实项目' if project else '合成四国图'), flush=True)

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
        # 5000 省 + 旧实现时单帧可能 >15s（CDP 默认读超时）—— 演练里放宽到 120s
        try:
            cdp.ws.settimeout(120)
        except Exception:
            pass
        boot(cdp, rt, wait_for, eval_json)
        if project:
            path_js = json.dumps(project)
            o_ok, o = eval_json(cdp, """(async () => {
              const app = document.querySelector('#app').__vue_app__;
              const pinia = app.config.globalProperties.$pinia;
              const { useProjectStore } = await import('/src/store/projectStore.js');
              const proj = useProjectStore(pinia);
              const r = await proj.openProject(%s);
              return JSON.stringify({ ok: !!(r && r.success === true), error: (r && r.error) || '', path: proj.filePath });
            })()""" % path_js, required=('ok',), desc='开真实项目')
            ck('真实项目已打开', bool(o_ok) and bool(o.get('ok')), json.dumps(o, ensure_ascii=False)[:200])
            if not (o_ok and o.get('ok')):
                return 1
            enter_ok, enter_res = enter_scenario(cdp, wait_for, eval_json)
            ck('进入剧本视图', enter_ok, enter_res)
            if not enter_ok:
                return 1
            # 政治档 / 显示边界 / 关文字
            eval_json(cdp, """(() => {
              const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
              SM.rasterLayer = 'landsea';
              SM.showBorders = true;
              SM.showLabels = false; SM.showPolityLabels = false; SM.showProvinceNames = false;
              SM.showPlaceNames = false; SM.showTerrainNames = false;
              SM.showRivers = false; SM.showRiverBase = false; SM.showRiverAuto = false;
              SM.showRoutes = false; SM.showBurgs = false;
              if (typeof SM.render === 'function') SM.render();
              return JSON.stringify({ ok: true });
            })()""", required=('ok',), desc='切政治档')
            time.sleep(1.2)
            e_ok, e = eval_json(cdp, PICK_EDGE_JS, required=('ok',), desc='挑一条混合边')
            ck('找到一条两侧冷暖分明的国界边', bool(e_ok) and bool(e.get('ok')),
               json.dumps(e, ensure_ascii=False)[:220] if isinstance(e, dict) else e)
            if not (e_ok and e.get('ok')):
                return 1
            for scale in (0.08, 0.25):
                c_ok, cam = eval_json(cdp, CAM_CENTER_JS + "(%s, %s, %s)" % (e['ax'], e['ay'], scale),
                                      required=('ok',), desc='钉相机')
                ck('相机已钉到边中点 @%s' % scale, bool(c_ok) and bool(cam.get('ok')), json.dumps(cam, ensure_ascii=False))
                time.sleep(1.0)
                spec = {'mode': 'n', 'ax': e['ax'], 'ay': e['ay'], 'nx': e['nx'], 'ny': e['ny'], 'halfPx': 12}
                p_ok, prof = eval_json(cdp, PROFILE_JS + "(%s)" % json.dumps(spec), required=('ok',), desc='法向剖面')
                ck('法向剖面已取到 @%s' % scale, bool(p_ok) and bool(prof.get('ok')),
                   'n=%d px' % len((prof or {}).get('px') or []) if isinstance(prof, dict) else prof)
                if p_ok and prof.get('ok'):
                    judge(ck, '真实项目 %s' % scale, prof, 0.0, scale=scale)
            dump_path = dump_png(cdp, os.path.join(out_dir, 'real.png'))
            print('  → %s' % dump_path, flush=True)
            print('\n=== %s：%d 项失败 ===' % (tag, len(fails)), flush=True)
            return 0 if not fails else 1

        # ── 合成四国图模式 ────────────────────────────────────────────────
        ok, info = open_harness_project(cdp)
        ck('harness 项目已打开', ok, json.dumps(info, ensure_ascii=False)[:120])
        enter_ok, enter_res = enter_scenario(cdp, wait_for, eval_json)
        ck('进入剧本视图', enter_ok, enter_res)
        if not enter_ok:
            return 1

        # ── cells 真实密度模式（5000 省 / 300 势力，种子固定 → 改前改后同机位）──
        if cells:
            c_ok, c = eval_json(cdp, CELLS_SCENE_JS + "(%d, %d, 7, %r)" % (cells[0], cells[1], unowned_ratio),
                                required=('ok',), desc='生成 cells 省')
            ck('cells 省已生成', bool(c_ok) and bool(c.get('ok')) and int(c.get('provinces') or 0) > 1000,
               json.dumps({k: c.get(k) for k in ('ok', 'unownedLandProvinces', 'provinces', 'polities')}, ensure_ascii=False))
            if not (c_ok and c.get('ok')):
                return 1
            if rivers_on:
                eval_json(cdp, """(() => {
                  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
                  SM.showRivers = true; SM.showRiverBase = true; SM.showRiverAuto = true;
                  if (typeof SM.render === 'function') SM.render();
                  return JSON.stringify({ ok: true });
                })()""", required=('ok',), desc='开河流')
                time.sleep(1.0)
            if labels_on:
                eval_json(cdp, """(() => {
                  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
                  // 只开“政治档默认会开的那几类”：地名/地形注记开着会是演练自己造出来的假象
                  SM.showLabels = true; SM.showPolityLabels = true; SM.showProvinceNames = true;
                  SM.showPlaceNames = false; SM.showTerrainNames = false;
                  if (typeof SM.render === 'function') SM.render();
                  return JSON.stringify({ ok: true });
                })()""", required=('ok',), desc='开文字')
                time.sleep(1.0)
            time.sleep(2.5)
            if look:
                def _diag(tag_scale):
                    d_ok, d = eval_json(cdp, """(() => {
                      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
                      const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
                      const bm = s.baseMaps[SM.baseMapKey] || {};
                      return JSON.stringify({
                        rivers: (bm.rivers || []).length,
                        riverWidthMax: (bm.rivers || []).reduce((m, r) => Math.max(m, Number(r && r.width) || 0), 0),
                        riverDraw: (typeof window !== 'undefined' ? window.__RIVER_DRAW__ : null) || null,
                        riverLod: (typeof window !== 'undefined' ? window.__RIVER_LOD__ : null) || null,
                        cameraScale: SM.cameraScale,
                      });
                    })()""", required=('rivers',), desc='观感诊断')
                    print('  诊断 @%s: %s' % (tag_scale, json.dumps(d, ensure_ascii=False) if isinstance(d, dict) else d), flush=True)
                for sc in look:
                    vm_ok, vm = eval_json(cdp, CAM_CENTER_JS + "(17500, 12000, %s)" % sc,
                                          required=('ok',), desc='观感相机')
                    ck('观感截图机位 @%s' % sc, bool(vm_ok) and bool(vm.get('ok')), json.dumps(vm, ensure_ascii=False))
                    time.sleep(1.8)
                    dump_png(cdp, os.path.join(out_dir, 'look-%s.png' % str(sc).replace('.', '_')))
                    _diag(sc)
                print('  → %s' % out_dir, flush=True)
                print('\n=== %s：观感截图完成 ===' % tag, flush=True)
                return 0
            e_ok, e = eval_json(cdp, PICK_EDGE_JS, required=('ok',), desc='挑一条混合边')
            ck('找到一条两侧冷暖分明的国界边', bool(e_ok) and bool(e.get('ok')),
               json.dumps(e, ensure_ascii=False)[:200] if isinstance(e, dict) else e)
            for scale in (0.08, 0.25):
                vm_ok, vm = eval_json(cdp, CAM_CENTER_JS + "(17500, 12000, %s)" % scale,
                                      required=('ok',), desc='同机位相机')
                ck('相机钉到地图中心 @%s' % scale, bool(vm_ok) and bool(vm.get('ok')), json.dumps(vm, ensure_ascii=False))
                time.sleep(1.5)
                dump_png(cdp, os.path.join(out_dir, 'cells-%s.png' % str(scale).replace('.', '_')))
                if isinstance(e, dict) and e.get('ok'):
                    c2_ok, c2 = eval_json(cdp, CAM_CENTER_JS + "(%s, %s, %s)" % (e['ax'], e['ay'], scale),
                                          required=('ok',), desc='边中点相机')
                    time.sleep(1.2)
                    spec = {'mode': 'n', 'ax': e['ax'], 'ay': e['ay'], 'nx': e['nx'], 'ny': e['ny'], 'halfPx': 14}
                    p_ok, prof = eval_json(cdp, PROFILE_JS + "(%s)" % json.dumps(spec),
                                           required=('ok',), desc='法向剖面')
                    if p_ok and isinstance(prof, dict) and prof.get('ok'):
                        judge(ck, 'cells 真实边 @%s' % scale, prof, 0.0, scale=scale)
                    else:
                        ck('cells 真实边 @%s · 剖面' % scale, False, prof)
            print('  → %s' % out_dir, flush=True)
            print('\n=== %s：%d 项失败 ===' % (tag, len(fails)), flush=True)
            return 0 if not fails else 1

        sc_ok, sc = eval_json(cdp, SCENE_JS, required=('ok',), desc='铺四国图')
        ck('四国图已铺设', bool(sc_ok) and bool(sc.get('ok')) and sc.get('provinces') == 4,
           json.dumps(sc, ensure_ascii=False))
        time.sleep(1.0)

        profiles = {}
        for scale in (0.25, 0.08):
            cam_ok, cam = eval_json(cdp, cam_js(scale, 400, 300), required=('ok',), desc='钉相机')
            ck('相机已钉到 x400/y300 @%s' % scale, bool(cam_ok) and bool(cam.get('ok')),
               json.dumps(cam, ensure_ascii=False))
            time.sleep(0.8)

            half = 16.0 / scale      # 世界单位：剖面每侧 16 屏幕 px（0.08 档正好是一个省宽）
            h_ok, hp = eval_json(cdp, PROFILE_JS + "(%s)" % json.dumps(
                {'mode': 'h', 'fixed': 150, 'from': 400 - half, 'to': 400 + half}), required=('ok',), desc='横向剖面')
            v_ok, vp = eval_json(cdp, PROFILE_JS + "(%s)" % json.dumps(
                {'mode': 'v', 'fixed': 200, 'from': 300 - half, 'to': 300 + half}), required=('ok',), desc='纵向剖面')
            ck('两条剖面已取到 @%s' % scale, bool(h_ok and v_ok and hp.get('ok') and vp.get('ok')),
               'h=%d v=%d px' % (len(hp.get('px') or []), len(vp.get('px') or [])))
            profiles[str(scale)] = {'h': hp, 'v': vp}
            judge(ck, '竖边 x=400 @%s' % scale, hp, 400.0, scale=scale)
            judge(ck, '横边 y=300 @%s' % scale, vp, 300.0, scale=scale)

        # 负向探针：关掉国界层 → 同一位置的“最暗像素”必须不再是一条黑线
        cam_ok, cam = eval_json(cdp, cam_js(0.25, 400, 300), required=('ok',), desc='探针相机')
        time.sleep(0.6)
        eval_json(cdp, """(() => {
          const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
          SM.showBorders = false;
          if (typeof SM.render === 'function') SM.render();
          return JSON.stringify({ ok: true });
        })()""", required=('ok',), desc='关国界层')
        time.sleep(0.8)
        nh_ok, nhp = eval_json(cdp, PROFILE_JS + "(%s)" % json.dumps(
            {'mode': 'h', 'fixed': 150, 'from': 370, 'to': 430}), required=('ok',), desc='负向剖面')
        if nh_ok and isinstance(nhp, dict) and nhp.get('ok') and nhp.get('px'):
            darkest = min(nhp['px'], key=lum)
            ck('负向探针：关掉国界层后不再有近黑中线（亮度 > 70）', lum(darkest) > 70,
               'L=%.0f rgb=(%d,%d,%d)' % (lum(darkest), darkest['r'], darkest['g'], darkest['b']))
        else:
            ck('负向探针剖面', False, nhp)
        eval_json(cdp, """(() => {
          const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
          SM.showBorders = true;
          if (typeof SM.render === 'function') SM.render();
          return JSON.stringify({ ok: true });
        })()""", required=('ok',), desc='恢复国界层')

        cam_ok, cam = eval_json(cdp, cam_js(0.25, 400, 300), required=('ok',), desc='复核相机')
        time.sleep(0.8)
        png_path = dump_png(cdp, os.path.join(out_dir, 'full.png'))
        print('  → %s' % png_path, flush=True)

        slim = {k: {'h': v['h'], 'v': v['v']} for k, v in profiles.items()}
        for v in slim.values():
            for prof in v.values():
                prof.pop('dpr', None)      # dpr 留一份就够，剖面像素太多不落盘
        with open(os.path.join(out_dir, 'summary.json'), 'w', encoding='utf-8') as f:
            json.dump({'tag': tag, 'ts': time.strftime('%Y-%m-%dT%H:%M:%S'),
                       'fails': fails, 'camera': cam, 'profiles': slim}, f, ensure_ascii=False)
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