#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 11：单系 3D 主视图的编辑入口（2026-12-26 · 问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）

3D 主视图里能做的编辑（这一轮）：
  · ＋ 天体（system-add-body → PromptDialog 选 卫星/空间站 → 落下一轨道槽公式位）→ undo 恢复
2D 单系独有、3D 暂未复刻（缺口，问卷已写明）：拖轨道 / 右键加天体·标记·部队卡 / 删除 / 设为卫星
  → 本用例守“这些入口确实不在 3D 主视图里”（不假装做了：没有 2D 编辑按钮、没有右键菜单）
"""
import sys, os, time, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for
from lib.helpers import A


def _js_obj(cdp, expr):
    """执行 eval 并解析 JSON 字符串；异常/非串时原样返回（供失败信息）"""
    v = cdp.eval(expr)
    if isinstance(v, str) and v.startswith('{'):
        return json.loads(v)
    return v


def run(cdp):
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='应用挂载')

    # a) 进入 曜川星系 单系 3D 主视图（沿 parentId 上溯所属世界 → selectWorld → enterSystemDetail）
    nav = cdp.eval("""(() => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const sys = s.nodes.find(n => n.id === __alias('曜川星系'));
      if (!sys) return 'no-sys';
      let cur = s.nodes.find(n => n.id === sys.parentId);
      while (cur && cur.layer !== 'world') cur = s.nodes.find(n => n.id === cur.parentId);
      if (!cur) return 'no-world';
      s.selectWorld(cur);
      s.enterSystemDetail(sys);
      return s.viewLevel;
    })()""")
    if nav != 'system_detail':
        return False, f'未进入单系视图 ({nav})'
    wait_for(cdp, "!!document.querySelector('.system-detail-3d-container')", desc='单系 3D 主视图挂载')
    time.sleep(0.8)  # 等 3D 首次挂载稳定

    # b) 2D 单系的编辑入口已随 SystemDetailView 退场（不假装做了）
    gone = _js_obj(cdp, """(() => {
      const el = document.querySelector('.system-detail-3d-container');
      return JSON.stringify({
        editBtn: Array.from(el.querySelectorAll('button')).some(b => (b.textContent || '').includes('编辑地图')),
        ctxMenu: !!el.querySelector('.context-menu'),
        addBtn: !!el.querySelector('[data-testid="system-add-body"]'),
      });
    })()""")
    if not isinstance(gone, dict):
        return False, f'读 3D 主视图壳失败 {gone}'
    if gone.get('editBtn') or gone.get('ctxMenu'):
        return False, f'2D 单系的编辑入口还在 3D 主视图里（应已随 SystemDetailView 退场）{gone}'
    if not gone.get('addBtn'):
        return False, f'3D 主视图壳缺“＋ 天体”入口 {gone}'

    # c) ＋ 天体：点 system-add-body → 模态选“卫星”→ 落下一轨道槽公式位 → undo
    add = _js_obj(cdp, """(async () => {
      const el = document.querySelector('.system-detail-3d-container');
      const btn = el.querySelector('[data-testid="system-add-body"]');
      if (!btn) return 'no-btn';
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const before = store.nodes.length;
      const sysBefore = store.currentSystemPlanets.length;
      const orbitBefore = store.currentSystemPlanets.filter(n => n.layer !== 'star').length;
      btn.click();
      await new Promise(r => setTimeout(r, 120));
      const dlg = document.querySelector('.prompt-dialog');
      if (!dlg) return 'no-dialog';
      const opt = Array.from(dlg.querySelectorAll('.prompt-choice')).find(b => b.textContent.includes('卫星'));
      if (!opt) return 'no-choice';
      opt.click();
      await new Promise(r => setTimeout(r, 120));
      const added = store.nodes[store.nodes.length - 1];
      const base = store.nodes.find(n => n.id === __alias('曜川星系')).coordinate;
      // 与组件 createBody 相同的轨道槽公式：pIdx = 现有行星数（2 颗 → 第 3 槽）
      const pIdx = orbitBefore;
      const orbit = Math.floor(pIdx / 3) + 1, pos = pIdx % 3;
      const angle = (pos / 3) * Math.PI * 2 + orbit * 0.4;
      const rr = 40 + orbit * 35;
      // 2026-12-25 轨道改椭圆透视（ORBIT_PERSPECTIVE=0.42，3D/2D 共用常量）
      const ORBIT_PERSPECTIVE = 0.42;
      return JSON.stringify({
        before, after: store.nodes.length,
        sysBefore, sysAfter: store.currentSystemPlanets.length,
        added: { id: added.id, layer: added.layer, parentId: added.parentId, tags: added.tags, userMoved: added.userMoved, coord: added.coordinate },
        expect: { x: base.x + Math.cos(angle) * rr, y: base.y + Math.sin(angle) * rr * ORBIT_PERSPECTIVE },
      });
    })()""")
    if not isinstance(add, dict) or 'added' not in add:
        return False, f'添加天体链路异常 {add}'
    a = add['added']
    if add['after'] != add['before'] + 1 or add['sysAfter'] != add['sysBefore'] + 1:
        return False, f'添加后计数异常 {add}'
    if not (a['layer'] == 'planet' and a['parentId'] == A('曜川星系') and a['tags'][:2] == ['新创建', '卫星'] and a['userMoved']):
        return False, f'新天体属性异常 {a}'
    if abs(a['coord']['x'] - add['expect']['x']) > 0.51 or abs(a['coord']['y'] - add['expect']['y']) > 0.51:
        return False, f'新天体未落轨道槽公式位 {a["coord"]} (期望 {add["expect"]})'

    # c2) undo → 节点数恢复
    ub = _js_obj(cdp, """(() => {
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      store.undo();
      return JSON.stringify({ nodes: store.nodes.length, sys: store.currentSystemPlanets.length });
    })()""")
    if not isinstance(ub, dict) or ub['nodes'] != add['before'] or ub['sys'] != add['sysBefore']:
        return False, f'undo 添加未恢复 {ub} (期望 {add["before"]}/{add["sysBefore"]})'

    # d) 再添一个“空间站”（同一入口，不同类型）→ undo
    add2 = _js_obj(cdp, """(async () => {
      const el = document.querySelector('.system-detail-3d-container');
      const btn = el.querySelector('[data-testid="system-add-body"]');
      if (!btn) return 'no-btn';
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const before = store.nodes.length;
      btn.click();
      await new Promise(r => setTimeout(r, 120));
      const dlg = document.querySelector('.prompt-dialog');
      if (!dlg) return 'no-dialog';
      const opt = Array.from(dlg.querySelectorAll('.prompt-choice')).find(b => b.textContent.includes('空间站'));
      if (!opt) return 'no-choice';
      opt.click();
      await new Promise(r => setTimeout(r, 120));
      const added = store.nodes[store.nodes.length - 1];
      return JSON.stringify({ before, after: store.nodes.length, tags: added.tags, parentId: added.parentId });
    })()""")
    if not isinstance(add2, dict) or 'after' not in add2:
        return False, f'添加空间站链路异常 {add2}'
    if add2['after'] != add2['before'] + 1 or add2['tags'][:2] != ['新创建', '空间站'] or add2['parentId'] != A('曜川星系'):
        return False, f'添加空间站属性异常 {add2}'
    cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.undo()")  # 清场恢复

    return True, '单系 3D 主视图编辑入口（＋天体×2 落轨道槽 / undo；2D 拖轨道·右键·删除 已随 2D 退场）'
