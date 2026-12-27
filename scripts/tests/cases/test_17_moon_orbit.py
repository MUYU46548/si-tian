#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 17：卫星轨道（批次D5 · 2026-12-26 改守单系 3D 主视图）

2D 单系的右键「设为卫星… / 取消卫星」随 SystemDetailView 退场（问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A
的缺口清单里写明）→ 本用例改守 **数据层的卫星布局口径**（3D 主视图壳 SystemDetail3DView 的 planetLayouts）：
  · 在 store 里给一颗行星挂一颗 layer='moon' 的卫星（addNode，一条 undo）
  · 断言 systemBodies.moons 含它；planetLayouts 出现 isMoon 锚定项（绕母行星小轨道，距离 == moonOrbitRadius）
  · 卫星不出现在 currentSystemPlanets（只经 systemBodies 取回）；undo → 卫星消失、布局恢复
"""
import sys, os, time, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.helpers import A  # noqa: E402
from lib.cdp import wait_for

APP_STORE = "document.querySelector('#app').__vue_app__._instance.setupState.store"
DETAIL_ST = "document.querySelector('.system-detail-3d-container').__vueParentComponent.setupState"


def _js_obj(cdp, expr):
    v = cdp.eval(expr)
    if isinstance(v, str) and (v.startswith('{') or v.startswith('[')):
        return json.loads(v)
    return v


def run(cdp):
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='应用挂载')

    # a) 进入 曜川星系 单系 3D 主视图
    nav = cdp.eval(f"""(() => {{
      const s = {APP_STORE};
      const sys = s.nodes.find(n => n.id === __alias('曜川星系'));
      if (!sys) return 'no-sys';
      let cur = s.nodes.find(n => n.id === sys.parentId);
      while (cur && cur.layer !== 'world') cur = s.nodes.find(n => n.id === cur.parentId);
      if (!cur) return 'no-world';
      s.selectWorld(cur);
      s.enterSystemDetail(sys);
      return s.viewLevel;
    }})()""")
    if nav != 'system_detail':
        return False, f'未进入单系视图 ({nav})'
    wait_for(cdp, "!!document.querySelector('.system-detail-3d-container')", desc='单系 3D 主视图挂载')
    time.sleep(0.6)

    # b) 取一颗行星当母行星（planetLayouts 的 !isMoon 项）
    host = _js_obj(cdp, f"""(() => {{
      const st = {DETAIL_ST};
      const h = st.planetLayouts.find(p => !p.isMoon);
      return h ? JSON.stringify({{ id: h.id, name: h.displayName || h.name, x: h.x, y: h.y }}) : 'no-planet';
    }})()""")
    if not isinstance(host, dict):
        return False, f'取母行星失败 ({host})'

    # c) 挂一颗卫星（layer='moon'，parentId=母行星）—— 一条 undo
    add = _js_obj(cdp, f"""(() => {{
      const s = {APP_STORE};
      const h = s.nodes.find(n => n.id === {json.dumps(host['id'])});
      if (!h) return 'no-host';
      const before = s.nodes.length;
      const moon = {{
        id: 'moon_t17_' + Date.now(),
        name: '机检卫星',
        layer: 'moon',
        parentId: h.id,
        coordinate: {{ x: (h.coordinate && h.coordinate.x != null ? h.coordinate.x : 0) + 5, y: (h.coordinate && h.coordinate.y != null ? h.coordinate.y : 0) }},
        sourcePath: '',
        tags: [],
      }};
      s.addNode(moon);
      return JSON.stringify({{ id: moon.id, before, after: s.nodes.length }});
    }})()""")
    if not isinstance(add, dict) or add.get('after') != add.get('before', 0) + 1:
        return False, f'挂卫星失败 ({add})'
    moon_id = add['id']
    time.sleep(0.3)

    # d) 断言：systemBodies.moons 含它 + planetLayouts 出现 isMoon 锚定项（绕母行星小轨道）
    state = _js_obj(cdp, f"""(() => {{
      const st = {DETAIL_ST};
      const s = {APP_STORE};
      const node = s.nodes.find(n => n.id === {json.dumps(moon_id)});
      const ml = st.planetLayouts.find(p => p.id === {json.dumps(moon_id)});
      const hl = st.planetLayouts.find(p => p.id === {json.dumps(host['id'])} && !p.isMoon);
      return JSON.stringify({{
        layer: node ? node.layer : null,
        parentId: node ? node.parentId : null,
        hostId: {json.dumps(host['id'])},
        inMoons: st.systemBodies.moons.some(m => m.id === {json.dumps(moon_id)}),
        isMoon: !!(ml && ml.isMoon === true),
        anchored: !!(ml && hl && Math.abs(Math.hypot(ml.x - hl.x, ml.y - hl.y) - ml.moonOrbitRadius) < 0.001),
        orbitR: ml ? ml.moonOrbitRadius : null,
        inSysPlanets: s.currentSystemPlanets.some(p => p.id === {json.dumps(moon_id)}),
      }});
    }})()""")
    if not isinstance(state, dict):
        return False, f'卫星布局读取失败 ({state})'
    if state.get('layer') != 'moon' or state.get('parentId') != state.get('hostId'):
        return False, f'卫星节点属性异常 {state}'
    if not state.get('inMoons'):
        return False, f'systemBodies.moons 没含这颗卫星 {state}'
    if not state.get('isMoon') or not state.get('anchored'):
        return False, f'卫星未锚定母行星（布局无 isMoon 项或距离≠小轨道半径） {state}'
    if state.get('inSysPlanets'):
        return False, f'卫星仍出现在 currentSystemPlanets（应只经 systemBodies 取回） {state}'

    # e) undo → 卫星消失、布局恢复
    after = _js_obj(cdp, f"""(() => {{
      const s = {APP_STORE};
      s.undo();
      const st = {DETAIL_ST};
      return JSON.stringify({{
        hasNode: s.nodes.some(n => n.id === {json.dumps(moon_id)}),
        inLayout: st.planetLayouts.some(p => p.id === {json.dumps(moon_id)}),
        count: st.planetLayouts.length,
      }});
    }})()""")
    if not isinstance(after, dict) or after.get('hasNode') or after.get('inLayout'):
        return False, f'undo 后卫星未清掉 {after}'

    return True, f'卫星布局口径正常（{host["name"]} 挂 机检卫星 → isMoon 锚定 r={state.get("orbitR")} → undo 清掉）'
