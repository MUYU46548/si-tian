#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 61：历史剧本（底图编辑）进入/编辑性能与“空白陷阱”回归（P-0 修复的守卫）

P-0 实测结论（2026-09-22，真实库 desite 21 省 25930 点）：
  1. “打开底图编辑卡住”= 点击即 113~148ms 同步 JS + 挂载期一次 367~446ms 长任务（rAF 停摆 381~449ms）
  2. “画布像空的”   = **首帧用的是未适屏相机 (0,0,1)**：非背景像素仅 7%（只剩底网格），
                       适屏帧要等 `setTimeout(fitToView, 100)` 才来（+684ms）
  3. “滚轮才刷新”   = 画布纯事件驱动；漏掉的那次 render 会一直留在屏幕上
  4. “未知原因卡死” = `baseMapKey` 只在 onMounted 解析一次 → 底图数据晚到（或只读被闸门拒绝）时
                       `baseMap` 恒 undefined → 任何 watch 都不触发 → **画布永久空白**（实测 0 帧重绘）
  5. “绘制很卡”     = 单帧 render 94ms（Vue 响应式 get 27% + traceShapePath 18% + 每帧重画小地图 16%）；
                       拖动平移 20 步 1906ms
  6. “打开省份工具一顿”= `setTool('provinceBrush')` 现场栅格化 170~368ms

本用例守这六条的修复（每条一个子测试）：
  a 源码闸门：绘制走 toRaw（rawTerrain/rawPointsOf）、小地图缓存、网格异步、底图晚到自动选中
  b 首帧即适屏（帧时相机 ≠ (0,0,1)，且画布非空）
  c 底图数据晚到 → 自动选中 + 适屏 + 出现内容（不再永久空白）
  d 空态文案区分“只读（未打开项目）”与“项目里还没有底图”
  e 帧成本：21 省 25200 点，单帧中位 ≤ 40ms；平移 20 步 ≤ 900ms
  f setTool('provinceBrush') 不再同步冻结（调用 ≤ 60ms），网格随后异步就绪
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for  # noqa: E402
from lib import helpers as H  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
SC = "document.querySelector('.scenario-map-container').__vueParentComponent.setupState"
STORE = "document.querySelector('#app').__vue_app__._instance.setupState.store"

FRAME_MED_LIMIT = 25       # 单帧 render 中位上限（P-0 旧实现同规模实测 ≈94ms；修复后 ≈0.8ms）
PAN_LIMIT = 400            # 平移 20 步上限（旧实现实测 1906ms；修复后 ≈16ms）
SETTOOL_LIMIT = 60         # setTool 同步耗时上限（旧实现现场栅格化实测 170~368ms）
N_PROV = 21                # 与真实库 desite 同规模
N_PTS = 1200               # 21 × 1200 = 25200 点


def _js(cdp, expr):
    raw = cdp.eval(expr)
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except ValueError:
            return {'raw': raw[:300]}
    if isinstance(raw, dict) and '__err__' in raw:
        return {'ERR': str(raw['__err__'])[:300]}
    return {'raw': raw}


# 画布“有内容”的判据：只有底网格的空画布实测 colors≈46 / nonBg≈328（P-0），
# 有省份时 colors≥100 / nonBg≥600。判据太松会让性能断言量到一个空画布（本用例踩过）。
EMPTY_COLORS, EMPTY_NONBG = 1, 0   # 平涂海面后：空画布=1 色/0 非背景（旧值 46/328 是深蓝底时代）


def _canvas_has_content(cdp, colors_min=60, nonbg_min=300):
    px = _js(cdp, PIX)
    if 'ERR' in px:
        return False, px
    okc = px.get('colors', 0) >= colors_min and px.get('nonBg', 0) >= nonbg_min
    return okc, px


def _code_only(src):
    out, in_block = [], False
    for line in src.splitlines():
        s = line.strip()
        if in_block:
            if '*/' in s:
                in_block = False
            continue
        if s.startswith('/*'):
            if '*/' not in s:
                in_block = True
            continue
        if s.startswith('//') or s.startswith('*'):
            continue
        out.append(line)
    return '\n'.join(out)


def _read(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return f.read()


# ── 帧记录钩子：每次可见帧记下“当时的相机”——首帧是否适屏只能这样测 ──
FRAME_HOOK = r"""
(() => {
  if (window.__frameLog) { window.__frameLog.length = 0; return 'ok'; }
  window.__frameLog = [];
  const orig = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function () {
    try {
      const cv = this.canvas;
      if (cv && cv.parentElement && String(cv.parentElement.className).indexOf('scenario-canvas-wrap') >= 0) {
        let cam = null;
        const el = document.querySelector('.scenario-map-container');
        if (el) {
          let n = el;
          while (n && !n.__vueParentComponent) n = n.parentElement;
          if (n) { const sc = n.__vueParentComponent.setupState; cam = [sc.cameraX, sc.cameraY, sc.cameraScale]; }
        }
        window.__frameLog.push({ t: Math.round(performance.now()), w: cv.width, h: cv.height, cam });
      }
    } catch (e) {}
    return orig.apply(this, arguments);
  };
  return 'ok';
})()
"""

PIX = r"""JSON.stringify((() => {
  const cvs = document.querySelector('.scenario-canvas-wrap canvas');
  if (!cvs || !cvs.width) return { err: 'no-canvas' };
  const s = document.createElement('canvas'); s.width = 96; s.height = 48;
  const c = s.getContext('2d');
  c.drawImage(cvs, 0, 0, cvs.width, cvs.height, 0, 0, 96, 48);
  const d = c.getImageData(0, 0, 96, 48).data;
  const colors = new Set(); let nonBg = 0;
  const bg = [36, 69, 95];   // SEA_FLAT_CSS #24455f（2026-12-02 海面平涂后画布底色）
  for (let i = 0; i < d.length; i += 4) {
    colors.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 24) nonBg++;
  }
  return { colors: colors.size, nonBg: nonBg };
})())"""

# 挂载**之前**就把底图准备好（store 级 fixture，不依赖组件）
PRE_FIXTURE = r"""
(() => {
  const s = __STORE__;
  const KEY = 'case61';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: '用例61底图' });
  const terrain = [];
  for (let k = 0; k < __NPROV__; k++) {
    const cx = -900 + (k % 6) * 320, cy = -500 + Math.floor(k / 6) * 320;
    const pts = [];
    for (let i = 0; i < __NPTS__; i++) {
      const a = i / __NPTS__ * Math.PI * 2;
      const rad = 130 * (1 + 0.22 * Math.sin(a * 3 + k) + 0.1 * Math.sin(a * 7 + k * 2));
      pts.push({ x: Math.round((cx + Math.cos(a) * rad) * 10) / 10, y: Math.round((cy + Math.sin(a) * rad * 0.7) * 10) / 10 });
    }
    terrain.push({ id: 'c61_p' + k, name: '用例61省' + k, points: pts, biome: 'temperate', coast: false });
  }
  s.baseMaps = { ...s.baseMaps, [KEY]: { ...s.baseMaps[KEY], terrain } };
  const t0 = performance.now();
  s.ensureProvinceGrid(KEY);
  return JSON.stringify({ key: KEY, terrain: terrain.length,
                          points: terrain.reduce((a, p) => a + p.points.length, 0),
                          gridMs: Math.round(performance.now() - t0) });
})()
"""

SC_STATE = r"""JSON.stringify((() => {
  const sc = __SC__, s = __STORE__;
  const hint = document.querySelector('[data-testid="scenario-empty-hint"]');
  const cvs = document.querySelector('.scenario-canvas-wrap canvas');
  return {
    key: sc.baseMapKey,
    terrain: sc.baseMap ? sc.baseMap.terrain.length : null,
    cam: [Math.round(sc.cameraX), Math.round(sc.cameraY), Math.round(sc.cameraScale * 1000) / 1000],
    readOnly: s.isReadOnly,
    hintText: hint ? hint.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) : null,
    cvs: cvs ? [cvs.width, cvs.height] : null,
    renderPaused: sc.renderPaused,
  };
})())"""

# 2026-12-20：首进分帧路径的可见状态（data-testid=scenario-firstframe-loading）
# 用 MutationObserver 记“出现过/又消失”，避免轮询撞不上 100~300ms 的窗口。
FF_OBSERVER = r"""(() => {
  window.__ffSeen = { loading: false, removed: false };
  if (window.__ffObs) window.__ffObs.disconnect();
  window.__ffObs = new MutationObserver(() => {
    const el = document.querySelector('[data-testid="scenario-firstframe-loading"]');
    if (el) window.__ffSeen.loading = true;
    else if (window.__ffSeen.loading) window.__ffSeen.removed = true;
  });
  window.__ffObs.observe(document.body, { childList: true, subtree: true });
  return 'ok';
})()"""

ADD_BASEMAP_LATER = r"""
(() => {
  const s = __STORE__;
  const KEY = 'case61_late';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: '用例61迟到底图' });
  const terrain = [];
  for (let k = 0; k < 4; k++) {
    const cx = -400 + (k % 2) * 400, cy = -200 + Math.floor(k / 2) * 400;
    const pts = [];
    for (let i = 0; i < 300; i++) {
      const a = i / 300 * Math.PI * 2;
      const rad = 150 * (1 + 0.18 * Math.sin(a * 3 + k));
      pts.push({ x: Math.round((cx + Math.cos(a) * rad) * 10) / 10, y: Math.round((cy + Math.sin(a) * rad) * 10) / 10 });
    }
    terrain.push({ id: 'c61l_p' + k, name: '迟到省' + k, points: pts });
  }
  s.baseMaps = { ...s.baseMaps, [KEY]: { ...s.baseMaps[KEY], terrain } };
  return JSON.stringify({ key: KEY, keys: Object.keys(s.baseMaps) });
})()
"""

WIDE_FIXTURE = r"""
(() => {
  const s = __STORE__;
  const KEY = 'case61_wide';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: '用例61宽域底图' });
  const terrain = [];
  for (let k = 0; k < 21; k++) {
    const cx = -2700 + (k % 6) * 1080, cy = -1600 + Math.floor(k / 6) * 1080;
    const pts = [];
    for (let i = 0; i < 200; i++) {
      const a = i / 200 * Math.PI * 2;
      const rad = 320 * (1 + 0.2 * Math.sin(a * 3 + k));
      pts.push({ x: Math.round((cx + Math.cos(a) * rad) * 10) / 10, y: Math.round((cy + Math.sin(a) * rad) * 10) / 10 });
    }
    terrain.push({ id: 'c61w_p' + k, name: '宽域省' + k, points: pts });
  }
  s.baseMaps = { ...s.baseMaps, [KEY]: { ...s.baseMaps[KEY], terrain } };
  // 故意**不**预建网格：本 fixture 用来测“切省份工具时现场栅格化”的同步代价
  return JSON.stringify({ key: KEY, terrain: terrain.length, gridReady: !!s.getProvinceGrid(KEY) });
})()
"""

SWITCH_BASEMAP = r"""JSON.stringify((() => {
  const sc = __SC__, s = __STORE__;
  sc.setTool('select');
  sc.baseMapKey = __KEY__;
  return { key: sc.baseMapKey, terrain: sc.baseMap ? sc.baseMap.terrain.length : null,
           meshOn: typeof sc.provinceMeshOn, gridReady: !!s.getProvinceGrid(sc.baseMapKey) };
})())"""

FRAME_COST = r"""JSON.stringify((() => {
  const sc = __SC__;
  const ts = [];
  for (let i = 0; i < 10; i++) {
    const a = performance.now();
    sc.render();
    ts.push(performance.now() - a);
  }
  const sorted = ts.slice().sort((x, y) => x - y);
  return { median: Math.round(sorted[5] * 10) / 10, min: Math.round(sorted[0] * 10) / 10,
           max: Math.round(sorted[9] * 10) / 10, all: ts.map(v => Math.round(v * 10) / 10) };
})())"""

PAN_DRAG = r"""JSON.stringify((() => {
  const sc = __SC__;
  const cvs = document.querySelector('.scenario-canvas-wrap canvas');
  const r = cvs.getBoundingClientRect();
  const mk = (t, x, y) => new MouseEvent(t, { clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true, button: 0 });
  sc.setTool('select');
  const t0 = performance.now();
  cvs.dispatchEvent(mk('mousedown', 300, 150));
  for (let i = 0; i < 20; i++) cvs.dispatchEvent(mk('mousemove', 300 + i * 12, 150 + i * 4));
  cvs.dispatchEvent(mk('mouseup', 540, 230));
  const ms = performance.now() - t0;
  return { pan_ms: Math.round(ms * 10) / 10, cam: [Math.round(sc.cameraX), Math.round(sc.cameraY)] };
})())"""

SET_TOOL = r"""JSON.stringify((() => {
  const sc = __SC__, s = __STORE__;
  const t0 = performance.now();
  sc.setTool('provinceBrush');
  const ms = performance.now() - t0;
  // P2：网格中间层已删 —— 这两个字段保留成 typeof 探针（用来**证伪**"还有这个暴露面"）
  return { ms: Math.round(ms * 10) / 10, ready: typeof sc.provinceGridReady,
           meshUsable: typeof sc.provinceMeshOn,
           gridReadyNow: !!s.getProvinceGrid(sc.baseMapKey) };
})())"""


def run(cdp):
    fails = []
    notes = []

    # ── a. 源码闸门（剥注释后判定）───────────────────────────────────────────
    try:
        code = _code_only(_read('src/renderer/src/components/ScenarioMap.vue'))
        for tok in ('rawTerrain', 'rawPointsOf', 'toRaw'):
            if tok not in code:
                fails.append(f'绘制路径未去响应式（缺 {tok}）→ 单帧又会回到 ~94ms')
        # ⚠️ 2026-10-30（N1 刀 2）：小地图整块搬进 `scenario/layers/overlays.js` —— 判据跟着搬家。
        #    原意不变：“缩略图缓存 + 入口”必须存在，“每帧全量遍历的旧包围盒”必须不存在。
        overlay_code = _code_only(_read('src/renderer/src/scenario/layers/overlays.js'))
        for tok in ('invalidateMinimap', 'buildThumb', 'getEntry'):
            if tok not in overlay_code:
                fails.append(f'小地图缓存缺失（overlays.js 缺 {tok}）→ 每帧两次全量遍历 25930 点')
        if 'overlayLayers.invalidateMinimap(' not in code:
            fails.append('ScenarioMap 没有在换图/改几何时作废小地图缓存（overlayLayers.invalidateMinimap）')
        if 'getMinimapWorldBounds' in code or 'getMinimapWorldBounds' in overlay_code:
            fails.append('旧的小地图包围盒函数还在（每帧全量遍历）→ 应已由 getEntry 的缓存取代')
        # 🔴 P2（2026-10-09）反转：`scheduleProvinceGrid` 必须**不存在** ——
        #    "异步补建网格"这一步随网格退役整体消失；打开省份工具现在是**零构造成本**。
        if 'scheduleProvinceGrid' in code:
            fails.append('省份工具仍在补建归属网格（scheduleProvinceGrid）→ P2 后应该完全不建')
        if 'watch(availableBaseMaps' not in code:
            fails.append('底图数据晚到时不会自动选中（缺 watch(availableBaseMaps)）→ 画布永久空白')
        if 'fitToView();' not in code:
            fails.append('onMounted 未“先算镜位再画首帧”→ 首帧又是 (0,0,1) 空画布')
    except OSError as e:
        fails.append(f'读不到 ScenarioMap.vue（{e}）')
        return False, ' | '.join(fails)

    # ── b. 首帧即适屏（挂载前就备好底图）─────────────────────────────────────
    cdp.eval(FRAME_HOOK)
    fx = _js(cdp, PRE_FIXTURE.replace('__STORE__', STORE)
             .replace('__NPROV__', str(N_PROV)).replace('__NPTS__', str(N_PTS)))
    if 'ERR' in fx:
        fails.append(f'预置底图 fixture 失败：{fx["ERR"]}')
        return False, ' | '.join(fails)
    notes.append(f'fixture: {fx["terrain"]} 省 / {fx["points"]} 点（栅格化 {fx["gridMs"]}ms）')

    cdp.eval(FRAME_HOOK)      # 清空帧记录
    # 2026-12-20：强制走首进分帧（阈值覆盖为 0）；同时记录绘制中状态的出现/消失
    cdp.eval("window.__SITIAN_FIRSTFRAME_LOG__ = []; window.__SITIAN_FIRSTFRAME_MIN__ = 0; 1")
    cdp.eval(FF_OBSERVER)
    cdp.eval("""(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本'));
      if (b) b.click(); return 'ok';
    })()""")
    wait_for(cdp, "!!document.querySelector('.scenario-map-container')", timeout=25, desc='剧本模式挂载')
    time.sleep(1.2)

    frames = _js(cdp, "JSON.stringify(window.__frameLog || [])")
    if 'ERR' in frames or not frames:
        fails.append(f'帧记录为空（帧钩子没生效或首帧没画）：{frames}')
    else:
        first = frames[0]
        cam = first.get('cam')
        if not cam:
            fails.append('首帧记不到相机（帧钩子与组件挂载顺序异常）')
        elif abs(cam[2] - 1) < 1e-9 and abs(cam[0]) < 1e-9 and abs(cam[1]) < 1e-9:
            fails.append(f'首帧仍是未适屏相机 (0,0,1) → 打开底图编辑的第一眼是空画布（帧 {first}）')
        else:
            notes.append(f'首帧相机 {cam}（已适屏，非 (0,0,1)）/ 位图 {first["w"]}x{first["h"]}')
        # 首帧之后画布必须有内容（不是只有底网格）
        has, px = _canvas_has_content(cdp)
        if 'ERR' in px:
            fails.append(f'像素探针失败：{px["ERR"]}')
        elif not has:
            fails.append(f'进入后画布几乎空白（非背景像素 {px.get("nonBg")}/4608，{px.get("colors")} 色；'
                         f'空画布基线 {EMPTY_NONBG}/{EMPTY_COLORS}）')
        else:
            notes.append(f'进入后画布非背景像素 {px["nonBg"]}/4608，{px["colors"]} 色')

    # ── b2. 首进分帧：确认真走了调度器（不是被同步路径兜底），且绘制中状态出现过并消失 ──
    ff_raw = cdp.eval("JSON.stringify(window.__SITIAN_FIRSTFRAME_LOG__ || [])")
    try:
        ff_arr = json.loads(ff_raw) if isinstance(ff_raw, str) else []
    except ValueError:
        ff_arr = []
    phases = [x.get('phase') for x in ff_arr if isinstance(x, dict)]
    if 'start' not in phases or 'done' not in phases:
        fails.append(f'强制分帧未真正走到（__SITIAN_FIRSTFRAME_LOG__ phases={phases}）')
    else:
        notes.append(f'首进分帧真走了调度器（start→done，日志 {len(phases)} 条）')
    seen = _js(cdp, "JSON.stringify(window.__ffSeen || {})")
    if not isinstance(seen, dict) or not seen.get('loading') or not seen.get('removed'):
        fails.append(f'首进绘制中状态未按预期出现并消失：{seen}')
    else:
        notes.append('首进绘制中状态（scenario-firstframe-loading）出现过并消失')
    cdp.eval("delete window.__SITIAN_FIRSTFRAME_MIN__; 1")

    st = _js(cdp, SC_STATE.replace('__SC__', SC).replace('__STORE__', STORE))
    if 'ERR' in st:
        fails.append(f'状态探针失败：{st["ERR"]}')
    else:
        if st['key'] != 'case61':
            fails.append(f'挂载时没有自动选中已有底图（key={st["key"]}）')
        if st['hintText']:
            fails.append(f'有底图却还显示空态提示：{st["hintText"]}')
        if st['renderPaused']:
            fails.append('渲染护栏处于暂停态（渲染路径抛异常了）')

    # ── c. 底图数据“迟到”→ 必须自动选中 + 适屏 + 出内容 ────────────────────
    #    先在空底图状态进入剧本模式，再补数据（复刻只读被拒后补救 / 项目里后来才有底图）
    cdp.eval(STORE + ".baseMaps = {}; 'ok'")
    # 2026-10-21：离开剧本走**模块页签**（编辑器左上角的“返回”现在先退底图编辑，
    # 在底图编辑态点它不会再退出整个剧本 —— 用页签才是无条件退出模块）。
    cdp.eval("""(() => {
      const b = document.querySelector('[data-testid=module-world]');
      if (b) b.click(); return b ? 'ok' : 'no-module-world';
    })()""")
    time.sleep(0.6)
    cdp.eval(FRAME_HOOK)
    cdp.eval("""(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本'));
      if (b) b.click(); return 'ok';
    })()""")
    wait_for(cdp, "!!document.querySelector('.scenario-map-container')", timeout=25, desc='空底图剧本模式挂载')
    time.sleep(0.8)
    empty = _js(cdp, SC_STATE.replace('__SC__', SC).replace('__STORE__', STORE))
    if 'ERR' in empty:
        fails.append(f'空底图状态探针失败：{empty["ERR"]}')
    elif not empty['readOnly'] and '还没有底图' not in (empty['hintText'] or ''):
        fails.append(f'可写态空底图的提示文案不对：{empty["hintText"]}')

    late = _js(cdp, ADD_BASEMAP_LATER.replace('__STORE__', STORE))
    if 'ERR' in late:
        fails.append(f'迟到底图 fixture 失败：{late["ERR"]}')
    else:
        ok_late = False
        for _ in range(12):
            time.sleep(0.15)
            s2 = _js(cdp, SC_STATE.replace('__SC__', SC).replace('__STORE__', STORE))
            if 'ERR' in s2:
                continue
            # 2026-12-15：平涂海面后色数变少（旧基线深蓝底时代的 60 太严）—— 4 省迟到底图实测
            # colors≈47 / nonBg≈1051；空画布（平涂）= 1 色 / 0 非背景。留余量取 25 / 300。
            has2, px2 = _canvas_has_content(cdp, colors_min=25, nonbg_min=300)
            if s2['key'] == 'case61_late' and has2:
                ok_late = True
                notes.append(f'迟到底图 1.8s 内自动选中并出内容（key={s2["key"]}，非背景像素 {px2["nonBg"]}）')
                break
        if not ok_late:
            s2 = _js(cdp, SC_STATE.replace('__SC__', SC).replace('__STORE__', STORE))
            _, px2b = _canvas_has_content(cdp, colors_min=60, nonbg_min=400)
            fails.append(f'底图数据晚到后没有自动渲染（key={s2.get("key")} hint={s2.get("hintText")} px={px2b}）→ 画布永久空白')

    # ── d. 省份网格：切工具不许同步栅格化（旧实现 170~368ms 冻结），且等待期不空白 ──
    wide = _js(cdp, WIDE_FIXTURE.replace('__STORE__', STORE))
    if 'ERR' in wide:
        fails.append(f'宽域 fixture 失败：{wide["ERR"]}')
    else:
        sw = _js(cdp, SWITCH_BASEMAP.replace('__SC__', SC).replace('__STORE__', STORE)
                  .replace('__KEY__', "'case61_wide'"))
        if 'ERR' in sw:
            fails.append(f'切底图探针失败：{sw["ERR"]}')
        elif sw['gridReady']:
            fails.append('宽域 fixture 意外预建了网格 → setTool 的异步断言会失去意义')
        else:
            # 🔴 切底图后的第一帧是**异步**的（渲染由 rAF 调度，不是 setter 同步画完）。
            #    这里必须先等“新底图真的出内容”，否则接下来那条“打开省份工具后画布变空”
            #    读到的是**上一张底图**的旧帧（实测非背景 1121/58 色，正是 4 省旧图的量级）。
            #    判据仍是"最终不空白"，只是不给"0ms 内必须画完"这种不存在的承诺。
            for _ in range(10):
                ok_wide, _pxw = _canvas_has_content(cdp, colors_min=60, nonbg_min=400)
                if ok_wide:
                    break
                time.sleep(0.1)
            tool = _js(cdp, SET_TOOL.replace('__SC__', SC).replace('__STORE__', STORE))
            if 'ERR' in tool:
                fails.append(f'setTool 探针失败：{tool["ERR"]}')
            else:
                if tool['ms'] >= SETTOOL_LIMIT:
                    fails.append(f"setTool('provinceBrush') 同步耗时 {tool['ms']}ms ≥ {SETTOOL_LIMIT}ms"
                                 f"（旧实现现场栅格化 170~368ms）")
                # 🔴 P2（2026-10-09）反转：切到省份工具**不许**再构建归属网格 ——
                #    同步/异步都不许（旧实现现场栅格化 170~368ms 冻结；改异步后仍要花一次）。
                #    矢量模型下涂抹只记轨迹、抬手才做布尔 → **入口零构造成本**。
                if tool['gridReadyNow']:
                    fails.append('切到省份笔刷时立刻就有网格 → 又回到现场栅格化')
                # 工具切换的那一帧同样是 rAF 调度的：给 ≤0.6s 等它落地，再判"有没有变空"。
                px_wait = None
                for _ in range(8):
                    px_wait = _js(cdp, PIX)
                    if ('ERR' not in px_wait and px_wait.get('nonBg', 0) >= 400
                            and px_wait.get('colors', 0) >= 60):
                        break
                    time.sleep(0.08)
                if 'ERR' not in px_wait and (px_wait.get('nonBg', 0) < 400 or px_wait.get('colors', 0) < 60):
                    fails.append(f'打开省份工具后画布变空了（非背景像素 {px_wait.get("nonBg")}，'
                                 f'{px_wait.get("colors")} 色）→ 应始终渲染多边形')
                time.sleep(0.8)
                g = _js(cdp, "JSON.stringify(!!%s.getProvinceGrid('case61_wide'))" % STORE)
                if g is True:
                    fails.append('P2 后省份工具仍在异步补建归属网格（getProvinceGrid 非空）')
                mesh_on = _js(cdp, 'JSON.stringify(typeof ' + SC + '.provinceMeshOn)')
                if mesh_on != 'undefined':
                    fails.append(f'P2 后组件仍暴露 provinceMeshOn（{mesh_on}）→ 网格层没删干净')
                px_after = _js(cdp, PIX)
                if 'ERR' not in px_after and (px_after.get('nonBg', 0) < 400 or px_after.get('colors', 0) < 60):
                    fails.append(f'打开省份工具后画布变空了（非背景像素 {px_after.get("nonBg")}，'
                                 f'{px_after.get("colors")} 色）')
                notes.append(f"setTool('provinceBrush') 同步 {tool['ms']}ms（旧实现 170~368ms）；"
                             f"P2 — 不建网格，meshOn={mesh_on}")

    # ── e. 帧成本 / 平移（21 省 25200 点，与真实库同规模）─────────────────────
    #    注意：case c 已经把 baseMaps 清空过，这里必须重新播种并**核对真的切过去了**
    #    （本用例第一版就踩了：切到一张不存在的底图 → baseMap undefined → 量的是空画布）
    _js(cdp, PRE_FIXTURE.replace('__STORE__', STORE)
        .replace('__NPROV__', str(N_PROV)).replace('__NPTS__', str(N_PTS)))
    sw2 = _js(cdp, SWITCH_BASEMAP.replace('__SC__', SC).replace('__STORE__', STORE)
              .replace('__KEY__', "'case61'"))
    if 'ERR' in sw2:
        fails.append(f'切回大规模底图失败：{sw2["ERR"]}')
    elif sw2.get('key') != 'case61' or sw2.get('terrain') != N_PROV:
        fails.append(f'没切到大规模底图（key={sw2.get("key")} terrain={sw2.get("terrain")}）→ 性能断言会量到空画布')
    time.sleep(0.6)
    has_big, px_big = _canvas_has_content(cdp)
    if not has_big:
        fails.append(f'大规模底图画布为空或过稀（{px_big}）→ 性能断言失去意义')

    cost = _js(cdp, FRAME_COST.replace('__SC__', SC))
    if 'ERR' in cost:
        fails.append(f'帧成本探针失败：{cost["ERR"]}')
    else:
        if cost['median'] >= FRAME_MED_LIMIT:
            fails.append(f'单帧 render 中位 {cost["median"]}ms ≥ {FRAME_MED_LIMIT}ms（P-0 旧实现同规模 94ms）')
        notes.append(f'单帧 render 中位 {cost["median"]}ms（min {cost["min"]} / max {cost["max"]}，'
                     f'{fx["points"]} 点，旧实现 94ms）')

    pan = _js(cdp, PAN_DRAG.replace('__SC__', SC))
    if 'ERR' in pan:
        fails.append(f'平移探针失败：{pan["ERR"]}')
    else:
        if pan['pan_ms'] >= PAN_LIMIT:
            fails.append(f'平移 20 步 {pan["pan_ms"]}ms ≥ {PAN_LIMIT}ms（P-0 旧实现实测 1906ms）')
        notes.append(f'平移 20 步 {pan["pan_ms"]}ms（旧实现 1906ms）')

    # ── f. 只读态（未打开项目）：底图进不来必须说清原因与去处，不能只是空白 ──────────
    #    P-0 实测：只读态下 importFromScenariosJson 被 guardWrite 拒绝 → baseMaps 空 →
    #    画布空白。用户看到“打开底图编辑什么都没有”，必须知道是“没开项目”而不是“程序卡了”。
    cdp.navigate()
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='只读态导航')
    cdp.send('Emulation.setDeviceMetricsOverride',
             {'width': 1280, 'height': 800, 'deviceScaleFactor': 1, 'mobile': False})
    cdp.eval("localStorage.setItem('sitian-first-run-complete','true')")
    cdp.navigate()
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='只读态重载')
    cdp.send('Emulation.setDeviceMetricsOverride',
             {'width': 1280, 'height': 800, 'deviceScaleFactor': 1, 'mobile': False})
    wait_for(cdp, "document.querySelector('#app').__vue_app__._instance.setupState.store.nodes.length > 0",
             timeout=45, desc='只读态数据就绪')
    time.sleep(0.5)
    cdp.eval("""(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本'));
      if (b) b.click(); return 'ok';
    })()""")
    wait_for(cdp, "!!document.querySelector('.scenario-map-container')", timeout=25, desc='只读态剧本模式挂载')
    time.sleep(0.8)
    ro = _js(cdp, SC_STATE.replace('__SC__', SC).replace('__STORE__', STORE))
    if 'ERR' in ro:
        fails.append(f'只读态探针失败：{ro["ERR"]}')
    elif not ro['readOnly']:
        fails.append('只读态用例没有跑在“未打开项目”状态（readOnly=false）')
    else:
        txt = ro['hintText'] or ''
        if '只读' not in txt:
            fails.append(f'只读态空画布没有说明“只读”：{txt}')
        if '项目' not in txt:
            fails.append(f'只读态空画布没有给出去处（去哪打开项目）：{txt}')
        if '还没有底图' in txt:
            fails.append(f'只读态误用了可写态文案：{txt}')
        notes.append(f'只读态提示：{txt}')

    if fails:
        return False, ' | '.join(fails)
    return True, '；'.join(notes)
