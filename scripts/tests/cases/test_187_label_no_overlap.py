#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 187：剧本标签运行期判据（2026-12-22 按用户答卷 A 重写为 1219 现行口径）

## 为什么重写
旧判据来自 2026-12-11 的同步旧路径（window.__SITIAN_LABEL_PROTO__=false 的 fit-before-drop），
要求「零重叠 + 全在领土内」。2026-12-19 起省名档默认走原型路径（固定落点 + 视口窗口 + 位图，
异步分片建 plan），且用户 12-19 口径是「省份档永远有字」（允许 11/10/9px 兜底）。
2026-12-22 用户问卷 `test-187-label-gate-20261222` S1 选 A：按 1219 口径重写本用例——
默认路径下等待异步 plan，断言：dump 非空；可见且非退化（>30px²）的省必须有字；
同屏同名 0；字号 9–30；重叠/领土外只统计写备注，不作红灯（另立观感卡追）。

## 夹具
cells 5000 省 / 300 势力，相机对第一个陆地省外框中心 @1.2（province 档且 scale≥1 才适用「永远有字」），开省名 + 国名。

判定读 `window.__SITIAN_LABEL_PLAN_DUMP__`（行含 key=province:<id> / box / fs / anchorIn）
与 `SM.baseMap.terrain` 的每省外环（算屏幕形心与面积，>30px² 才算非退化省）。
"""
import json
import os
import sys
import time

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:      # noqa: BLE001
    pass

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import eval_json, wait_for            # noqa: E402

SETUP_JS = r"""(() => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  if (!s || !SM) return JSON.stringify({ ok: false, why: 'not-mounted' });
  const KEY = 'cells夹心底图';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: KEY });
  SM.baseMapKey = KEY;
  if (typeof SM.onBaseMapChange === 'function') SM.onBaseMapChange();
  const scId = KEY + '/cells时代';
  if (!s.scenarios[scId]) {
    s.createScenario(scId, {
      ownerKey: KEY, name: 'cells时代', order: 1,
      era: { roman: 'I', label: '古', startYear: '2000', endYear: '2010' },
      polities: [], ownership: {}, labels: [],
    });
  }
  const gen = s.generateCellsProvinces(KEY, {
    provinces: 5000, polities: 300, seed: 7,
    width: 35000, height: 24000, scenarioId: scId, unowned: 0,
  });
  if (!gen || gen.ok === false) {
    return JSON.stringify({ ok: false, why: 'cells-gen', gen: gen || null });
  }
  SM.baseMapKey = KEY;
  if (typeof SM.onBaseMapChange === 'function') SM.onBaseMapChange();
  SM.tlDate = { y: 2005, m: null, d: null };
  const ids = SM.timeline.scenarios.map((x) => x.id);
  SM.tlEra = Math.max(0, ids.indexOf(scId));
  SM.rasterLayer = 'landsea';
  SM.showBorders = true;
  SM.showLabels = false; SM.showPolityLabels = false; SM.showProvinceNames = false;
  SM.showPlaceNames = false; SM.showTerrainNames = false;
  SM.showRivers = false; SM.showRiverBase = false; SM.showRiverAuto = false;
  SM.showRoutes = false; SM.showBurgs = false;
  window.__SITIAN_LABEL_PLAN_DUMP__ = true;
  if (typeof SM.render === 'function') SM.render();
  const bm = s.baseMaps[KEY] || {};
  const sc = s.scenarios[scId] || {};
  return JSON.stringify({
    ok: true,
    provinces: (bm.terrain || []).length,
    polities: (sc.polities || []).length,
    ownership: Object.keys(sc.ownership || {}).length,
    era: SM.tlEra,
  });
})()"""

TRIGGER_JS = r"""(() => {
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const cvs = document.querySelector('.scenario-map-container canvas');
  if (!SM || !cvs) return JSON.stringify({ ok: false, why: 'not-mounted' });
  const rect = cvs.getBoundingClientRect();
  const scale = 1.2;
  let cx0 = 17500, cy0 = 12000;
  try {
    const terr = (SM.baseMap && SM.baseMap.terrain) || [];
    const p = terr.find((x) => x && x.kind !== 'sea');
    const r = p && typeof SM.provinceRings === 'function' ? SM.provinceRings(p)[0] : null;
    const pts = r && (r.points || r);
    if (pts && pts.length) {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const q of pts) { a = Math.min(a, q.x); b = Math.min(b, q.y); c = Math.max(c, q.x); d = Math.max(d, q.y); }
      if (Number.isFinite(a)) { cx0 = (a + c) / 2; cy0 = (b + d) / 2; }
    }
  } catch (e) { /* 回退中心 */ }
  SM.cameraScale = scale;
  SM.cameraX = rect.width / 2 - cx0 * scale;
  SM.cameraY = rect.height / 2 - cy0 * scale;
  SM.showLabels = true; SM.showPolityLabels = true; SM.showProvinceNames = true;
  window.__SITIAN_LABEL_PLAN_DUMP__ = true;
  window.__SITIAN_LABEL_PROTO_INFO__ = null;
  if (typeof window.__SITIAN_CAMERA_SETTLE__ === 'function') window.__SITIAN_CAMERA_SETTLE__();
  if (typeof SM.render === 'function') SM.render();
  else if (typeof window.__SITIAN_RENDER__ === 'function') window.__SITIAN_RENDER__();
  return JSON.stringify({ ok: true, rect: [rect.width, rect.height] });
})()"""

MEASURE_JS = r"""(() => {
  const fails = [];
  const notes = [];
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const cvs = document.querySelector('.scenario-map-container canvas');
  if (!SM || !cvs) return JSON.stringify({ fails: ['ScenarioMap 未挂载'], notes: [] });
  const rect = cvs.getBoundingClientRect();
  const dump = Array.isArray(window.__SITIAN_LABEL_PLAN_DUMP__) ? window.__SITIAN_LABEL_PLAN_DUMP__ : [];
  const items = dump.filter((d) => d && d.kind === 'province');
  const vis = items.filter((d) => d.box && d.anchorIn);
  if (!items.length) fails.push('proto dump 为空（省名 plan 未产出）');
  if (!vis.length) fails.push('可见省名为空（anchorIn && box 为 0）');

  // 1) 字号 9–30（1219 口径：允许 11/10/9px 兜底）
  const badFs = vis.filter((d) => !(Number(d.fs) >= 8.99 && Number(d.fs) <= 30.01));
  if (badFs.length) fails.push('省名字号越界（应 9–30）：' + badFs.slice(0, 6).map((d) => d.text + '@' + Math.round(d.fs * 10) / 10).join('、'));
  // 2) 同屏同名 0
  const cnt = Object.create(null);
  for (const d of vis) cnt[d.text] = (cnt[d.text] || 0) + 1;
  const dups = Object.keys(cnt).filter((k) => cnt[k] > 1);
  if (dups.length) fails.push('同屏同名重复 ' + dups.length + ' 个：' + dups.slice(0, 6).join('、'));
  // 3) 可见且非退化（>30px²）的省必须有字
  const drawn = new Set(vis.filter((d) => d.box).map((d) => d.key));
  const terrain = (SM.baseMap && SM.baseMap.terrain) || [];
  const ringsFn = SM.provinceRings;
  const W = rect.width, H = rect.height;
  const sc = SM.cameraScale, camX = SM.cameraX, camY = SM.cameraY;
  let need = 0, have = 0, tips = 0;
  let namedVis = 0, terrainN = terrain.length, emptyName = 0;
  const missing = [];
  if (typeof ringsFn === 'function') {
    for (const p of terrain) {
      if (!p || p.kind === 'sea') continue;
      let rings = null;
      try { rings = ringsFn(p); } catch (e) { rings = null; }
      if (!rings || !rings.length) continue;
      let best = null;
      for (const r of rings) {
        const pts = (r && r.points) || r;
        if (!pts || pts.length < 3) continue;
        let a = 0, cx = 0, cy = 0;
        for (let i = 0; i < pts.length; i++) {
          const q = pts[i], q2 = pts[(i + 1) % pts.length];
          const cr = q.x * q2.y - q2.x * q.y;
          a += cr; cx += (q.x + q2.x) * cr; cy += (q.y + q2.y) * cr;
        }
        a /= 2;
        if (!best || Math.abs(a) > Math.abs(best.a)) best = { a, cx: cx / (6 * a), cy: cy / (6 * a) };
      }
      if (!best) continue;
      const sx = camX + best.cx * sc, sy = camY + best.cy * sc;
      if (sx < 0 || sx > W || sy < 0 || sy > H) continue;
      const screenArea = Math.abs(best.a) * sc * sc;
      if (screenArea <= 30) { tips++; continue; }
      need++;
      if (String(p.name || '').trim()) namedVis++; else emptyName++;
      if (drawn.has('province:' + p.id)) have++; else missing.push(String(p.id));
    }
  }
  if (!need) fails.push('按地形算不出可见非退化省（环节缺失：SM.provinceRings / terrain）');
  if (missing.length) fails.push('可见非退化省缺字 ' + missing.length + ' 个：' + missing.slice(0, 6).join('、'));
  if (have !== need) fails.push('有字省数 ' + have + ' != 可见非退化省数 ' + need);

  // 4) 重叠 / 领土外：只统计写备注，不作红灯（用户答卷 A）
  const inter = (a, b) => {
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return (w > 0 && h > 0) ? w * h : 0;
  };
  let pairsAll = 0, pairsBig = 0;
  for (let i = 0; i < vis.length; i++) {
    for (let j = i + 1; j < vis.length; j++) {
      const area = inter(vis[i].box, vis[j].box);
      if (area > 4) {
        pairsAll++;
        if (Number(vis[i].fs) >= 16 && Number(vis[j].fs) >= 16) pairsBig++;
      }
    }
  }
  const outside = vis.filter((d) => d.polyOk === false).length;

  const fsMin = vis.length ? Math.min.apply(null, vis.map((d) => Number(d.fs) || 999)) : 0;
  const fsMax = vis.length ? Math.max.apply(null, vis.map((d) => Number(d.fs) || 0)) : 0;
  notes.push('proto 省名 plan：行 ' + items.length + ' / 可见 ' + vis.length
    + ' / 字号 ' + Math.round(fsMin * 10) / 10 + '–' + Math.round(fsMax * 10) / 10
    + ' / 可见非退化省 ' + need + ' 有字 ' + have + '（退化尖片 ' + tips + ' 个）'
    + ' / 同屏同名 ' + dups.length
    + ' / AABB 重叠 ' + pairsAll + ' 对（≥16px 之间 ' + pairsBig + ' 对，只记备注）'
    + ' / polyOk=false ' + outside + ' 条（只记备注）');
  const metaD = window.__SITIAN_LABEL_PLAN_DUMP_META__ || {};
  const dumpKeys = new Set(items.map((d) => d.key));
  const missInDump = missing.filter((id) => dumpKeys.has('province:' + id)).length;
  const sample38 = items.find((d) => d.key === 'province:cellprov_38') || null;
  const xs = items.map((d) => d.sx), ys = items.map((d) => d.sy);
  notes.push('diag meta=' + JSON.stringify({ scale: metaD.scale, camX: metaD.cameraX, camY: metaD.cameraY, w: metaD.w, h: metaD.h })
    + ' SM=' + JSON.stringify({ camX: SM.cameraX, camY: SM.cameraY, scale: SM.cameraScale, w: rect.width, h: rect.height })
    + ' terrain=' + terrainN + ' namedVis=' + namedVis + ' emptyName=' + emptyName
    + ' protoInfo=' + JSON.stringify(window.__SITIAN_LABEL_PROTO_INFO__ || null)
    + ' missingInDump=' + missInDump + '/' + missing.length
    + ' sample38=' + JSON.stringify(sample38 ? { sx: sample38.sx, sy: sample38.sy, anchorIn: sample38.anchorIn, fs: sample38.fs } : null)
    + ' sxRange=' + (xs.length ? Math.round(Math.min.apply(null, xs)) + '..' + Math.round(Math.max.apply(null, xs)) : '-')
    + ' syRange=' + (ys.length ? Math.round(Math.min.apply(null, ys)) + '..' + Math.round(Math.max.apply(null, ys)) : '-'));

  try {
    const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
    const KEY = 'cells夹心底图';
    const scId = KEY + '/cells时代';
    if (s && s.scenarios[scId]) s.removeScenario(scId);
    // 2026-12-25：生成器现在默认产出多时代（autoHistory 的 续/续 2）；本用例只造一档省名，
    // 顺手把多出来的时代也清掉，别把别的用例的画布时序带歪。
    if (s) {
      for (const k of Object.keys(s.scenarios || {})) {
        if (k.startsWith(KEY + '/') && s.scenarios[k] && s.scenarios[k].autoHistory) s.removeScenario(k);
      }
    }
  } catch (e) { /* 清理失败不影响判定 */ }
  return JSON.stringify({ fails, notes });
})()"""


def run(cdp):
    try:
        cdp.ws.settimeout(180)      # cells 5000 生成 + proto 异步 plan，远超默认 15s
    except Exception:               # noqa: BLE001
        pass
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='应用挂载')

    entered = cdp.eval("""(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本'));
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()""")
    if entered != 'ok':
        return False, '未找到“历史剧本”入口（%s）' % entered
    wait_for(cdp, "!!document.querySelector('.scenario-map-container canvas')", timeout=30, desc='剧本画布挂载')
    time.sleep(1.0)

    ok, setup = eval_json(cdp, SETUP_JS, required=('ok',), desc='准备 cells 场景')
    if not ok or not setup.get('ok'):
        return False, '场景准备失败：%s' % str(setup)[:300]
    time.sleep(1.2)                 # 让 Vue 把新底图/新剧本刷进层视图

    ok, trig = eval_json(cdp, TRIGGER_JS, required=('ok',), desc='设置相机并触发省名档')
    if not ok or not trig.get('ok'):
        return False, '触发省名档失败：%s' % str(trig)[:300]
    wait_for(cdp, "Array.isArray(window.__SITIAN_LABEL_PLAN_DUMP__) && window.__SITIAN_LABEL_PLAN_DUMP__.length > 0",
             timeout=120, desc='等 proto 省名 plan 就绪')
    wait_for(cdp, "(() => { const i = window.__SITIAN_LABEL_PROTO_INFO__; const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState; return !!(i && i.planReady && SM && Math.abs((i.cameraScale || 0) - SM.cameraScale) < 1e-6); })()",
             timeout=120, desc='等当前相机档位的 proto plan 就绪')
    time.sleep(0.3)

    ok, res = eval_json(cdp, MEASURE_JS, required=('fails',), desc='标签运行期判据')
    if not ok:
        return False, str(res)[:400]
    if not isinstance(res, dict):
        return False, '用例返回值异常：%s' % str(res)[:200]
    fails = res.get('fails') or []
    notes = res.get('notes') or []
    if fails:
        return False, '；'.join(str(x) for x in fails[:6]) + (' || ' + '；'.join(str(x) for x in notes) if notes else '')
    return True, '省名档有字/同名 0/字号 9–30；' + '；'.join(str(x) for x in notes)
