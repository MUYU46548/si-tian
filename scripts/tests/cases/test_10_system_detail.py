#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 10：单恒星系 3D 主视图（2026-12-26 · 问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）

链路：GalaxyMap 点击恒星亮点 → 小卡片 →“进入恒星系”→ system_detail（挂 SystemDetail3DView = 单系 3D 主视图）
      → 邻系面板（点行跳邻系）→ 行星下钻 → 行星地图返回 → 回星域地图
原 2D 单系的“邻系箭头画在画布上”随 SystemDetailView 一起退场 → 这里守 3D 主视图壳里的邻系面板。
"""
import sys, os, time, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for
from lib.helpers import A, view_level


def click_canvas_at(cdp, selector, wx, wy):
    """在指定视图 canvas 的世界坐标处模拟一次点击（mousedown+mouseup）"""
    return cdp.eval(f"""(() => {{
      const el = document.querySelector('{selector}');
      if (!el) return 'no-el';
      const st = el.__vueParentComponent.setupState;
      const c = st.canvas;
      if (!c) return 'no-canvas';
      const r = c.getBoundingClientRect();
      const vt = st.renderer.viewTransform;
      const sx = {wx} * vt.scale + vt.x + c.clientWidth / 2;
      const sy = {wy} * vt.scale + vt.y + c.clientHeight / 2;
      if (sx < 0 || sy < 0 || sx > r.width || sy > r.height) return 'out-of-view';
      const mk = (x, y, t) => new MouseEvent(t, {{ clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true, button: 0 }});
      c.dispatchEvent(mk(sx, sy, 'mousedown'));
      c.dispatchEvent(mk(sx, sy, 'mouseup'));
      return 'ok';
    }})()""")


def run(cdp):
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='应用挂载')

    # 1. 世界 → 星域地图（选中第一个有星域子节点的世界，避免空壳世界）
    from lib.helpers import select_world_with_domains
    world_id = select_world_with_domains(cdp)
    time.sleep(0.8)
    if view_level(cdp) != 'domain':
        return False, f'未进入 domain ({view_level(cdp)}, world={world_id})'

    # 2. GalaxyMap 点击"曜川星系"恒星亮点 → 小卡片 → 点“进入恒星系”→ 下钻单系 3D 主视图
    #    （2026-12-31 起单击出卡片、双击或卡片按钮才进——产品交互口径，用例跟着产品走）
    star = cdp.eval("""(() => {
      const st = document.querySelector('.galaxy-map-container').__vueParentComponent.setupState;
      const g = st.galaxyNodes.find(n => n.id === __alias('曜川星系'));
      return g ? JSON.stringify({ x: g.x, y: g.y }) : 'no-star';
    })()""")
    if star == 'no-star':
        return False, 'GalaxyMap 布局中未找到 曜川星系'
    sx, sy = json.loads(star)['x'], json.loads(star)['y']
    # 恒星可能在默认视口外 → 先定位到该恒星再点击
    cdp.eval(f"""(() => {{
      const st = document.querySelector('.galaxy-map-container').__vueParentComponent.setupState;
      st.renderer.focusOn({sx}, {sy}, 1);
      return 'ok';
    }})()""")
    time.sleep(0.5)
    r = click_canvas_at(cdp, '.galaxy-map-container', sx, sy)
    if r != 'ok':
        return False, f'点击恒星亮点失败 ({r})'
    time.sleep(0.5)
    lv_single = view_level(cdp)
    if lv_single != 'domain':
        return False, f'单击恒星不该直接跳层（旧交互），实际停在 {lv_single}'
    enter = cdp.eval("""(() => {
      const b = document.querySelector('[data-testid="galaxy-card-enter"]');
      if (!b) return 'no-card-enter';
      b.click();
      return 'ok';
    })()""")
    if enter != 'ok':
        return False, f'单击恒星后卡片缺“进入恒星系”按钮 ({enter})'
    time.sleep(0.8)
    lv = view_level(cdp)
    if lv != 'system_detail':
        return False, f'点“进入恒星系”未进入 system_detail ({lv})'

    state = cdp.eval("""(() => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      return JSON.stringify({
        system: s.currentSystem ? s.currentSystem.id : null,
        domain: s.currentDomain ? s.currentDomain.id : null,
        planets: s.currentSystemPlanets.length,
        mounted: !!document.querySelector('.system-detail-3d-container'),
        root3d: !!document.querySelector('[data-testid="system-3d"]'),
      });
    })()""")
    st = json.loads(state)
    if not (st['system'] == A('曜川星系') and st['domain'] and st['planets'] >= 1
            and st['mounted'] and st['root3d']):
        return False, f'单系 3D 主视图状态异常 {state}'

    # 3. 邻系（基于真实 hyperlanes 邻接；2D 画布箭头已随 SystemDetailView 退场 → 守 allNeighbors）
    arrows = cdp.eval("""(() => {
      const el = document.querySelector('.system-detail-3d-container');
      if (!el) return -1;
      const a = el.__vueParentComponent.setupState.allNeighbors;
      return a ? a.length : -1;
    })()""")
    if not (isinstance(arrows, int) and arrows >= 1):
        return False, f'邻系数据异常 ({arrows})'

    # 3b. 行星轨道顺序：按标准化命名罗马数字稳定排序（曜川星=衡佑Ⅲ、沧屿=衡佑Ⅲa，同号保持原序）
    order = cdp.eval("""(() => {
      const el = document.querySelector('.system-detail-3d-container');
      const ps = el.__vueParentComponent.setupState.planetLayouts.map(p => p.name);
      return JSON.stringify(ps);
    })()""")
    if json.loads(order)[:2] != [A('曜川星'), A('沧屿')]:
        return False, f'行星轨道顺序异常 ({order})'

    # 3c. 邻系面板：完整列表 + 点行跳转（3D 主视图里“邻系跳转”的入口）
    panel = cdp.eval("""(() => {
      const el = document.querySelector('.system-detail-3d-container');
      const st = el.__vueParentComponent.setupState;
      const btn = el.querySelector('[data-testid="system-neighbor-toggle"]');
      if (!btn) return 'no-btn';
      btn.click();
      return JSON.stringify({ total: st.allNeighbors.length });
    })()""")
    if panel == 'no-btn':
        return False, '未找到邻系面板按钮'
    time.sleep(0.3)
    pn = json.loads(panel)
    rows = cdp.eval("""(() => {
      const el = document.querySelector('.system-detail-3d-container .neighbor-list');
      return el ? el.querySelectorAll('.neighbor-row').length : -1;
    })()""")
    if rows != pn['total']:
        return False, f'面板行数 ({rows}) 与邻接总数 ({pn["total"]}) 不符'
    first = cdp.eval("""(() => {
      const st = document.querySelector('.system-detail-3d-container').__vueParentComponent.setupState;
      return st.allNeighbors[0].neighborId;
    })()""")
    # 真点第一行 → 跳该邻系（仍停在单系 3D 主视图）
    cdp.eval("""(() => {
      const row = document.querySelector('.system-detail-3d-container .neighbor-list .neighbor-row');
      if (row) row.click();
      return 'ok';
    })()""")
    time.sleep(0.5)
    jumped2 = cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.currentSystem.id")
    if jumped2 != first:
        return False, f'面板跳转异常 (期望 {first}, 实际 {jumped2})'
    if view_level(cdp) != 'system_detail':
        return False, f'邻系跳转后应仍在 system_detail（{view_level(cdp)}）'
    # 关闭面板
    cdp.eval("""(() => {
      const el = document.querySelector('.system-detail-3d-container');
      const btn = el.querySelector('[data-testid="system-neighbor-toggle"]');
      if (btn) btn.click();
      return 'ok';
    })()""")

    # 4. 行星下钻 + 智能返回（行星地图返回按钮 → 回到来源单系 3D 主视图）
    nav = cdp.eval("""(() => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const w = s.nodes.find(n => n.id === __alias('曜川星系'));
      const p = s.nodes.find(n => n.name === __alias('曜川星'));
      if (!w || !p) return 'no-data';
      s.enterSystemDetail(w); s.selectPlanet(p);
      return s.viewLevel;
    })()""")
    if nav != 'planet':
        return False, f'行星下钻失败 ({nav})'
    # 行星地图是异步组件（defineAsyncComponent）：等它的统一面包屑返回按钮真的挂上再点
    wait_for(cdp, "!!document.querySelector('.planet-map-container .back-btn')", timeout=10, desc='行星地图返回按钮')
    time.sleep(0.2)
    cdp.eval("document.querySelector('.planet-map-container .back-btn').click()")
    wait_for(cdp, "document.querySelector('#app').__vue_app__._instance.setupState.store.viewLevel === 'system_detail'",
             timeout=5, desc='返回恒星系视图')
    back_lv = view_level(cdp)
    back_sys = cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.currentSystem.id")
    if not (back_lv == 'system_detail' and back_sys == A('曜川星系')):
        return False, f'行星返回未回到单系 3D 主视图 ({back_lv}, {back_sys})'

    # 5. 回星域地图（域内 2D 已删：backToDomain 直接回 GalaxyMap，不再有 system 层）
    cdp.eval("""(() => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      s.backToDomain(); return 'ok';
    })()""")
    time.sleep(0.4)
    if view_level(cdp) != 'domain':
        return False, f'backToDomain 未回星域地图 ({view_level(cdp)})'

    return True, f'单系 3D 主视图链路完整（下钻/邻系×{arrows}/跳转/行星返回/回星域）'
