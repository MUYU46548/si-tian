#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 12：太空实体（批次 B6 太空标记 + B7 部队卡片 + B1 层级校验）

2026-12-26（问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）：
  2D 单系的右键「添加太空标记 / 添加部队卡片」+ 画布点选 + 图层开关随 SystemDetailView 退场
  → 3D 主视图壳 SystemDetail3DView 给了「部队/标记」列表面板（system-fleet-toggle）：
     · store 写口 addSpaceMarker / addFleetCard（一条 undo）
     · 断言 systemSpaceMarkers / systemFleetCards computed 与面板行数、文案
     · undo×2 / redo×2
     · B1：validateNodes 对真实数据返回 0 违规（含自引用父级清理）
"""
import sys, os, time, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.helpers import A  # noqa: E402
from lib.cdp import wait_for


def _js_obj(cdp, expr):
    """执行 eval 并解析 JSON 字符串；异常/非串时原样返回（供失败信息）"""
    v = cdp.eval(expr)
    if isinstance(v, str) and (v.startswith('{') or v.startswith('[')):
        try:
            return json.loads(v)
        except ValueError:
            return v
    return v


APP_STORE = "document.querySelector('#app').__vue_app__._instance.setupState.store"
DETAIL_EL = "document.querySelector('.system-detail-3d-container')"
DETAIL_ST = DETAIL_EL + ".__vueParentComponent.setupState"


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

    # b) 经 store 写口加 1 个太空标记 + 1 张部队卡片（各一条 undo）
    added = _js_obj(cdp, f"""(() => {{
      const s = {APP_STORE};
      const sysId = __alias('曜川星系');
      s.addSpaceMarker({{ id: 'mk_t12_' + Date.now(), systemId: sysId, x: 55, y: 0, type: 'resource', label: '银矿带' }});
      s.addFleetCard({{ id: 'fc_t12_' + Date.now(), systemId: sysId, x: -150, y: 0, kind: 'army', name: '第七行星军', faction: '蓝镜帝国', note: '' }});
      return JSON.stringify({{
        m: s.spaceMarkers.length, f: s.fleetCards.length,
        compM: {DETAIL_ST}.systemSpaceMarkers.length,
        compF: {DETAIL_ST}.systemFleetCards.length,
      }});
    }})()""")
    if not isinstance(added, dict):
        return False, f'添加太空实体异常 {added}'
    if added.get('m') != 1 or added.get('f') != 1 or added.get('compM') != 1 or added.get('compF') != 1:
        return False, f'太空实体计数异常 {added}'

    # c) 数据形状
    shape = _js_obj(cdp, f"""(() => {{
      const s = {APP_STORE};
      const m = s.spaceMarkers[0], c = s.fleetCards[0];
      return JSON.stringify({{
        m: {{ systemId: m.systemId, type: m.type, label: m.label }},
        c: {{ systemId: c.systemId, kind: c.kind, name: c.name, faction: c.faction }},
      }});
    }})()""")
    if not isinstance(shape, dict):
        return False, f'太空实体数据读取异常 {shape}'
    m = shape.get('m') or {}
    c = shape.get('c') or {}
    if not (m.get('systemId') == A('曜川星系') and m.get('type') == 'resource' and m.get('label') == '银矿带'):
        return False, f'太空标记数据形状异常 {m}'
    if not (c.get('systemId') == A('曜川星系') and c.get('kind') == 'army'
            and c.get('name') == '第七行星军' and c.get('faction') == '蓝镜帝国'):
        return False, f'部队卡片数据形状异常 {c}'

    # d) 3D 主视图壳的「部队/标记」面板：点开关 → 列表行数 = 标记+卡片 = 2 → 文案含两者
    panel = _js_obj(cdp, f"""(() => {{
      const el = {DETAIL_EL};
      const btn = el.querySelector('[data-testid="system-fleet-toggle"]');
      if (!btn) return 'no-btn';
      btn.click();
      return JSON.stringify({{ label: (btn.textContent || '').trim() }});
    }})()""")
    if not isinstance(panel, dict):
        return False, f'未找到“部队/标记”面板开关 {panel}'
    if '(2)' not in panel.get('label', ''):
        return False, f'“部队/标记”按钮计数不对 {panel.get("label")!r}'
    time.sleep(0.3)
    rows = _js_obj(cdp, f"""(() => {{
      const el = {DETAIL_EL};
      const list = el.querySelector('.system-fleet-panel .fleet-list');
      if (!list) return 'no-list';
      return JSON.stringify({{
        n: list.querySelectorAll('.fleet-row').length,
        text: list.textContent || '',
      }});
    }})()""")
    if not isinstance(rows, dict):
        return False, f'部队/标记面板未渲染 {rows}'
    if rows.get('n') != 2:
        return False, f'面板行数应为 2（1 标记 + 1 卡片），实得 {rows}'
    if '银矿带' not in rows.get('text', '') or '第七行星军' not in rows.get('text', ''):
        return False, f'面板没显示标记/卡片名字 {rows.get("text")!r}'
    # 关面板
    cdp.eval(f"""(() => {{ const b = {DETAIL_EL}.querySelector('[data-testid="system-fleet-toggle"]'); if (b) b.click(); return 'ok'; }})()""")

    # e) undo×2 → 清空；redo×2 → 恢复（undo 栈接入验证）
    ur = _js_obj(cdp, f"""(() => {{
      const s = {APP_STORE};
      s.undo();  // 撤销部队卡片添加（后进先出）
      const afterUndo1 = {{ m: s.spaceMarkers.length, f: s.fleetCards.length }};
      s.undo();  // 撤销太空标记添加
      const afterUndo2 = {{ m: s.spaceMarkers.length, f: s.fleetCards.length }};
      s.redo(); s.redo();
      const afterRedo = {{ m: s.spaceMarkers.length, f: s.fleetCards.length,
        label: s.spaceMarkers[0]?.label, kind: s.fleetCards[0]?.kind }};
      return JSON.stringify({{ afterUndo1, afterUndo2, afterRedo }});
    }})()""")
    if not isinstance(ur, dict):
        return False, f'undo/redo 链路异常 {ur}'
    if not (ur['afterUndo1']['m'] == 1 and ur['afterUndo1']['f'] == 0):
        return False, f'undo 顺序异常 {ur}'
    if not (ur['afterUndo2']['m'] == 0 and ur['afterUndo2']['f'] == 0):
        return False, f'undo×2 未清空 {ur}'
    if not (ur['afterRedo']['m'] == 1 and ur['afterRedo']['f'] == 1
            and ur['afterRedo']['label'] == '银矿带' and ur['afterRedo']['kind'] == 'army'):
        return False, f'redo×2 未恢复 {ur}'

    # f) B1 层级越级校验：真实数据应 0 违规；含自引用父级清理个案
    b1 = _js_obj(cdp, f"""(() => {{
      const s = {APP_STORE};
      const nodes = s.nodes.map(n => n.name === __alias('流岚之境') ? {{ ...n, parentId: n.id }} : n);
      const v = s.validateNodes(nodes);
      const selfLoop = v.nodes.find(n => n.name === __alias('流岚之境'));
      return JSON.stringify({{
        total: nodes.length,
        violations: v.violations,
        selfLoopParentNull: selfLoop ? selfLoop.parentId === null : 'no-node',
      }});
    }})()""")
    if not isinstance(b1, dict):
        return False, f'B1 校验链路异常 {b1}'
    if b1['violations'] != 0:
        return False, f'真实数据存在越级违规 {b1}'
    if b1['selfLoopParentNull'] is not True:
        return False, f'自引用父级未清理 {b1}'

    # 清场：撤销 redo 回来的两个添加，回到世界层
    cdp.eval(f"{APP_STORE}.undo(); {APP_STORE}.undo(); {APP_STORE}.backToWorld();")

    return True, f'太空实体链路完整（写口添加×2·3D 主视图面板 2 行·undo/redo·B1 校验 {b1["total"]} 节点 0 违规）'
