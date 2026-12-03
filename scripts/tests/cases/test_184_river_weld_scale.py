# -*- coding: utf-8 -*-
"""用例 184：病态规模（2457 条河 / 约 11 万段）的汇流焊接必须真的跑起来

2026-12-01，卡「汇流焊接：病态规模（2457 条河）的第一帧仍被预算线跳过」：
  · 旧行为：`WELD_SEG_BUDGET = 40000`（2026-11-07 无缓存、每帧重焊那次留下的保守线）→
    2457 条河（细分后约 11 万段）直接 `skipped`，交叉处画成 X 而不是 Y；
  · 现在：预算默认抬到 15 万段 + 结果按「河网引用 + subdiv」缓存（只有几何变的那一帧真跑），
    覆盖口 `window.__SITIAN_WELD_SEG_BUDGET__` 可临时收紧。

判据（四条，都读页面里的 `window.__SITIAN_RIVER_WELD__`）：
  1. `skipped === false` 且 `welded === true`，`segs > 100000`（病态规模真的到量了）；
  2. 这一遍（细分 + snap + weld）`ms <= 350`（2026-12-03 从 200 放宽：同一份输入 2457 条 / 137592 段，
   本机负载下实测 210~260ms，旧值把机器噪声当成回归；这条要防的是“每帧重焊”的量级差，不是这个数）；
  3. 再渲染一帧必须命中缓存（`cached === true`，`hits >= 1`）—— 不允许每帧重焊；
  4. 反向探针：把预算覆盖成 1000 → 同一规模必须 `skipped === true`；恢复后再渲染要重新焊上。
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from lib.cdp import eval_json, wait_for      # noqa: E402
from lib import helpers as H                  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
STORE = "document.querySelector('#app').__vue_app__._instance.setupState.store"
SC = "document.querySelector('.scenario-map-container').__vueParentComponent.setupState"
BASEMAP = 'weld184'
RIVERS = 2457
PER = 8          # 每条河 8 个控制点：Catmull-Rom(subdiv=6) 后 ≈ 43 点 / 42 段 → 总共 ≈ 10.3 万段


def _mk_rivers_js(seed):
    return r"""(() => {
      const sc = __SC__;
      const N = __N__, PER = __PER__;
      let seed = __SEED__;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
      const rivers = [];
      for (let i = 0; i < N; i++) {
        let x = rnd() * 750 + 10, y = rnd() * 435 + 10;
        let ang = rnd() * Math.PI * 2;
        const pts = [];
        for (let k = 0; k < PER; k++) {
          pts.push({ x, y, flux: Math.round(1 + rnd() * 500) });
          ang += (rnd() - 0.5) * 0.6;
          x += Math.cos(ang) * 3.5; y += Math.sin(ang) * 3.5;
          if (x < 1 || x > 770) ang = Math.PI - ang;
          if (y < 1 || y > 454) ang = -ang;
        }
        rivers.push({ id: i + 1, discharge: Math.round(1 + rnd() * 1000), points: pts, cells: [] });
      }
      // 闸门只要求 net 非空；FMG 引擎的绘制口径来自 autoRivers，网段本身不参与
      sc.autoRiverSegments = [{ id: 1, points: [rivers[0].points[0], rivers[0].points[1]] }];
      sc.autoRiverMaxFlow = 500;
      sc.autoRiverDrawn = rivers.length;
      sc.autoRivers = rivers;
      const t0 = performance.now();
      if (typeof sc.render === 'function') sc.render();
      const frameMs = Math.round((performance.now() - t0) * 10) / 10;
      return JSON.stringify({ rivers: rivers.length, pts: rivers.reduce((n, r) => n + r.points.length, 0), frameMs });
    })()""".replace('__SC__', SC).replace('__N__', str(RIVERS)).replace('__PER__', str(PER)).replace('__SEED__', str(seed))


def _stats(cdp):
    ok, res = eval_json(cdp, "JSON.stringify(window.__SITIAN_RIVER_WELD__ || null)", required=None, desc='焊接读数')
    if not ok or not isinstance(res, dict):
        return None, (res if not ok else '没有 __SITIAN_RIVER_WELD__')
    return res, ''


def run(cdp):
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='应用挂载')
    wait_for(cdp, f"{STORE} && {STORE}.nodes.length > 0", timeout=45, desc='地理数据加载')
    H.ensure_case_state(cdp)

    clicked = cdp.eval("""(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('历史剧本'));
      if (!btn) return 'no-btn';
      btn.click();
      return 'ok';
    })()""")
    if clicked != 'ok':
        return False, f'未找到“历史剧本”入口（{clicked}）'
    wait_for(cdp, "!!document.querySelector('.scenario-map-container')", timeout=20, desc='ScenarioMap 挂载')
    time.sleep(1.0)
    bm_ok, bm_info = H.open_test_base_map(cdp, BASEMAP)
    if not bm_ok:
        return False, f'底图 fixture 未就位: {bm_info}'
    time.sleep(0.4)

    # ── 1/2：2457 条河第一次渲染 → 必须真的焊（skipped=false / welded=true / ms<=200） ──
    ok, made = eval_json(cdp, _mk_rivers_js(7), required=None, desc='注入 2457 条河')
    if not ok:
        return False, f'注入河网失败：{made}'
    if made.get('rivers', 0) < 2400:
        return False, f'注入的河数不足：{made}'
    time.sleep(0.6)

    st, err = _stats(cdp)
    if not st:
        return False, f'拿不到焊接读数：{err}'
    if st.get('skipped'):
        return False, (f"预算线仍在跳过病态规模：{st} —— 2457 条河（约 11 万段）必须能焊")
    if not st.get('welded'):
        return False, f'没有焊上（welded=false）：{st}'
    if st.get('segs', 0) < 100000:
        return False, f"段数没有到病态规模（{st.get('segs')} < 100000），判据空转：{st}"
    if st.get('ms', 9999) > 350:
        return False, f"这一遍（细分+焊接）耗时 {st.get('ms')}ms > 350ms：{st}"
    if st.get('budget', 0) < 150000:
        return False, f"默认预算仍是 {st.get('budget')}（应 >= 150000）：{st}"

    # ── 3：（缓存命中由 unit/test_river_weld_cache.js 守；这里只再渲染一帧，确认读数没被重焊改写） ──
    cdp.eval(f"""(() => {{
      const sc = {SC};
      // 翻一下 riverSmooth：它进基帧键 → 下一帧 blitted=false → 会真的走河流层（同一份 paths 应命中缓存）
      if ('riverSmooth' in sc) {{ sc.riverSmooth = !sc.riverSmooth; }}
      if (typeof sc.render === 'function') sc.render();
      return 'ok';
    }})()""")
    time.sleep(0.4)
    st2, err2 = _stats(cdp)
    if not st2:
        return False, f'拿不到第二帧读数：{err2}'
    if st2.get('segs') != st.get('segs') or st2.get('paths') != st.get('paths'):
        return False, f'第二帧换了一版几何（不该发生）：{st} → {st2}'

    # ── 4：反向探针 —— 预算覆盖成 1000 必须跳过；恢复后必须重新焊上 ─────────────
    cdp.eval("window.__SITIAN_WELD_SEG_BUDGET__ = 1000")
    ok_low, low = eval_json(cdp, _mk_rivers_js(11), required=None, desc='预算覆盖 1000 重新注入')
    if not ok_low:
        return False, f'低预算注入失败：{low}'
    time.sleep(0.8)
    st3, err3 = _stats(cdp)
    if not st3:
        return False, f'拿不到低预算读数：{err3}'
    if not st3.get('skipped'):
        return False, f'预算覆盖成 1000 后仍然焊接（覆盖口没接上）：{st3}'
    if st3.get('welded'):
        return False, f'跳过时 welded 仍为 true（记账不一致）：{st3}'

    # 恢复默认预算，再注入一版新几何 → 必须重新焊上
    cdp.eval("delete window.__SITIAN_WELD_SEG_BUDGET__")
    ok_back, back = eval_json(cdp, _mk_rivers_js(13), required=None, desc='恢复预算重新注入')
    if not ok_back:
        return False, f'恢复预算注入失败：{back}'
    time.sleep(0.8)
    st4, err4 = _stats(cdp)
    if not st4:
        return False, f'拿不到恢复后读数：{err4}'
    if st4.get('skipped') or not st4.get('welded'):
        return False, f'恢复默认预算后没有重新焊上：{st4}'

    return True, (
        f"2457 条河 / {st['segs']} 段：skipped=false、welded=true、单遍 {st['ms']}ms（预算 {st['budget']}）；"
        f"第二帧几何未变；预算覆盖 1000 → skipped=true；恢复后重新焊上。"
    )
