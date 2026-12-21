#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 187：剧本标签**运行期**不许互相压住（2026-12-11）

## 为什么要有它

用户报“标签重叠复发（至少第三次）”。上一轮加过一条**源码形状**闸门：
断言 `hits()` 查了 forcedBoxes、每处 push 前登记 —— 4/4 通过，屏幕上重叠一点没少（静默假绿），已删。

真正的原因在**画之前**：`layoutLabels` 排出来的框本来不叠，但 `drawPlanned` 落笔前还会调
`clampLabelToCanvas` 把贴边标签夹回画布 —— 两个本来分开的贴边标签会被推到同一条边上，
夹完之后才叠。所以判据必须看**最终落笔矩形**，而且必须在**运行期**看。

## 判据（同一场景 / 同一相机，两次渲染，互为反面）

| # | 判据 | 口径 |
|---|---|---|
| A | 负向探针 | `__SITIAN_LABEL_NO_DEDUPE__ = true`（退回旧行为：全夹 + 不去重）→ 必须测到 **≥1 对**最终矩形重叠，且 **≥1 条**面状标签被夹走（夹取位移 > 1 字高）。测不到 = 检测器空转或夹具不再复现，用例红 |
| B | 正向 | 默认**收口**：面状标签先 **fit-before-drop**（字缩小到 25%、最低 10px；形心在画外则退到“领土可见部分包围盒中心”），仍放不进自己的领土/画布才不画；再按落笔矩形去重 → 重叠 **0 对**、落在领土外 **0 条**、补救（缩字/改落点）**≥1 条**，且条目数不增加 |

夹具 = 用户给的复现：cells 5000 省 / 300 势力，相机 (17500,12000) @0.19，开省名 + 国名。
判定用 `__SITIAN_LABEL_PLAN_DUMP__` 里的 `box` / `dx` / `dy` —— 它们与去重、与 `drawPlanned`
的落笔位置**同一个函数**（`scenario/layers/labels.js#drawnLabelBox` / `planLabelDrawPos`），
判据和产品同源。

## 踩过的坑（2026-12-11 第一版真踩）

把“生成场景 + 钉相机 + 两次渲染 + 读 dump”塞进**同一个同步 eval** 时，dump 恒为 0 条：
新底图/新剧本在 Vue 里还没走完一轮刷新，`render()` 拿到的还是旧视图。所以拆成两段：
第一段只准备场景并等一拍（Python 侧 sleep），第二段才钉相机 + 同步渲染 + 判定。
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
      era: { roman: 'I', label: '夹', startYear: '2000', endYear: '2010' },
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
  window.__SITIAN_LABEL_PLAN_SYNC__ = true;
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

MEASURE_JS = r"""(() => {
  const fails = [];
  const notes = [];
  const SM = document.querySelector('.scenario-map-container').__vueParentComponent.setupState;
  const cvs = document.querySelector('.scenario-map-container canvas');
  if (!SM || !cvs) return JSON.stringify({ fails: ['ScenarioMap 未挂载'], notes: [] });
  const rect = cvs.getBoundingClientRect();

  const scale = 0.19;
  SM.cameraScale = scale;
  SM.cameraX = rect.width / 2 - 17500 * scale;
  SM.cameraY = rect.height / 2 - 12000 * scale;
  SM.showLabels = true; SM.showPolityLabels = true; SM.showProvinceNames = true;

  const renderNow = () => {
    // 隐藏窗口里 140ms 的 settle 定时器会被节流；显式停稳 + 同步渲染，才拿得到当前相机的 plan
    if (typeof window.__SITIAN_CAMERA_SETTLE__ === 'function') window.__SITIAN_CAMERA_SETTLE__();
    if (typeof SM.render === 'function') SM.render();
    else if (typeof window.__SITIAN_RENDER__ === 'function') window.__SITIAN_RENDER__();
    return Array.isArray(window.__SITIAN_LABEL_PLAN_DUMP__) ? window.__SITIAN_LABEL_PLAN_DUMP__ : [];
  };
  const interArea = (a, b) => {
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return (w > 0 && h > 0) ? w * h : 0;
  };
  const stats = (dump) => {
    const items = dump.filter((d) => Array.isArray(d.box));
    const pairs = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const area = interArea(items[i].box, items[j].box);
        // >4px² 才算“压住”：1px 贴边是描边/间距的正常抖动
        if (area > 4) pairs.push({ i, j, area: Math.round(area), a: items[i].text, b: items[j].text });
      }
    }
    return { n: dump.length, boxes: items.length, pairs };
  };

  // 面状标签“飞没飞”：
  //   A 负向用“夹取位移 > 1 字高”当探针（旧行为把字从领土上拽走）；
  //   B 正向用产品口径：落点必须在画布内、文字盒必须全在自己的领土里（dump 的 anchorIn / polyOk）。
  const areaFlung = (dump) => dump.filter((d) => {
    if (d.kind !== 'polity' && d.kind !== 'province') return false;
    const fs = Number(d.fs) || 12;
    return Math.abs(Number(d.dx) || 0) > fs || Math.abs(Number(d.dy) || 0) > fs;
  });
  const areaBad = (dump) => dump.filter((d) => {
    if (d.kind !== 'polity' && d.kind !== 'province') return false;
    if (Number(d.spine) > 0) return false;        // 沿脊线排字：按路径画，不按落点判
    return d.anchorIn === false || d.polyOk === false;
  });

  // A 负向探针：关掉收口（退回“全部夹回画布”）
  window.__SITIAN_LABEL_NO_DEDUPE__ = true;
  const dumpA = renderNow();
  const a = stats(dumpA);
  const aFly = areaFlung(dumpA);
  // B 正向：默认收口（夹完仍在自己地上才画 + 去重）
  window.__SITIAN_LABEL_NO_DEDUPE__ = false;
  const dumpB = renderNow();
  const b = stats(dumpB);
  const bOff = areaBad(dumpB);

  const diag = 'canvas=' + Math.round(rect.width) + 'x' + Math.round(rect.height)
    + ' tier=' + String(SM.polityLabelTierNow)
    + ' camera=' + Math.round(SM.cameraX) + ',' + Math.round(SM.cameraY) + '@' + SM.cameraScale
    + ' renderPaused=' + !!SM.renderPaused + ' renderError=' + String(SM.renderError || '')
    + ' stats=' + JSON.stringify(window.__SITIAN_LABEL_STATS__ || null)
    + ' dumpA=' + a.n + ' dumpB=' + b.n;

  if (!(a.pairs.length >= 1)) {
    fails.push('负向探针：关掉收口后仍测不到重叠（检测器空转，或夹具不再复现用户场景） [' + diag + ']');
  }
  if (!(aFly.length >= 1)) {
    fails.push('负向探针：关掉收口后没有“被夹走”的面状标签（检测器空转） [' + diag + ']');
  }
  if (b.pairs.length !== 0) {
    fails.push('收口开启后仍有 ' + b.pairs.length + ' 对最终矩形重叠：'
      + b.pairs.slice(0, 6).map((p) => p.a + 'x' + p.b).join('、'));
  }
  if (bOff.length !== 0) {
    fails.push('收口开启后仍有 ' + bOff.length + ' 条面状标签落在自己的领土之外：'
      + bOff.slice(0, 6).map((d) => d.text).join('、'));
  }
  const bMoved = dumpB.filter((d) => d.moved).length;
  if (!(bMoved >= 1)) {
    fails.push('fit-before-drop 一次都没用上（没有任何标签缩字/改落点）—— 这个夹具没测到该机制，判据不成立 [' + diag + ']');
  }
  if (b.n > a.n) {
    fails.push('收口后标签反而变多（' + a.n + ' → ' + b.n + '），说明判据/夹具异常 [' + diag + ']');
  }
  notes.push('cells 5000/300 @0.19：旧行为（全夹+不去重）→ ' + a.n + ' 条 / 重叠 ' + a.pairs.length
    + ' 对 / 被夹走 ' + aFly.length + ' 条'
    + (a.pairs.length ? '（重叠：' + a.pairs.slice(0, 5).map((p) => p.a + 'x' + p.b + ' ' + p.area + 'px²').join('、') + '）' : '')
    + '；收口开（缩字/改落点）→ ' + b.n + ' 条 / 重叠 ' + b.pairs.length + ' 对 / 落在领土外 '
    + bOff.length + ' 条 / 走补救 ' + bMoved + ' 条');

  try {
    const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
    const KEY = 'cells夹心底图';
    const scId = KEY + '/cells时代';
    if (s && s.scenarios[scId]) s.removeScenario(scId);
  } catch (e) { /* 清理失败不影响判定 */ }
  return JSON.stringify({ fails, notes });
})()"""


def run(cdp):
    try:
        cdp.ws.settimeout(180)      # cells 5000 生成 + 两次 plan，远超默认 15s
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
    time.sleep(1.2)                 # 让 Vue 把新底图/新剧本刷进层视图（见文件头“踩过的坑”）

    ok, res = eval_json(cdp, MEASURE_JS, required=('fails',), desc='标签运行期重叠')
    if not ok:
        return False, str(res)[:400]
    if not isinstance(res, dict):
        return False, '用例返回值异常：%s' % str(res)[:200]
    fails = res.get('fails') or []
    notes = res.get('notes') or []
    if fails:
        return False, '；'.join(str(x) for x in fails[:6])
    return True, '运行期最终矩形零重叠；' + '；'.join(str(x) for x in notes)
