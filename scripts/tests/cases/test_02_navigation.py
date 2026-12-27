#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 02：导航链路（世界→星域→星系→行星→返回）"""
import sys, os, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for
from lib.helpers import A, goto_planet, select_world_with_domains, view_level


def run(cdp):
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='应用挂载')
    # mock 数据异步注入（冷启动时 app-layout 先于数据出现）
    wait_for(cdp, "document.querySelector('#app').__vue_app__._instance.setupState.store.nodes.length > 0",
             timeout=45, desc='地理数据加载')

    # 世界 → 星域总览（选中第一个有星域子节点的世界，避免空壳世界如"寂原"）
    world_id = select_world_with_domains(cdp)
    import time; time.sleep(0.8)
    level = view_level(cdp)
    if level != 'domain':
        return False, f'点击世界卡片未进入 domain ({level}, world={world_id})'

    # 星域 → 星域地图（2026-12-26 问卷 v2 · S1 选 A：域内 2D 的 system 层已删 → selectDomain 不再换屏，停在 domain）
    nav = cdp.eval("(() => { const s = document.querySelector('#app').__vue_app__._instance.setupState.store; const w = s.currentWorld; const d = s.currentWorldDomains[0]; if (!d) return 'no-domain'; s.selectDomain(d); return s.viewLevel; })()")
    if nav != 'domain':
        return False, f'selectDomain 未停在星域地图 domain（域内 2D 已删）({nav})'

    # 恒星系 → 行星地图（直接导航）
    r = goto_planet(cdp, A('曜川星'))
    if r != 'planet':
        return False, f'导航到行星失败 ({r})'

    # 返回（行星 → 单系 3D 主视图 → 星域 → 世界）
    cdp.eval("(() => { const s = document.querySelector('#app').__vue_app__._instance.setupState.store; s.selectSystem(s.currentSystem); return 'ok'; })()")
    time.sleep(0.5)
    l1 = view_level(cdp)
    cdp.eval("(() => { const s = document.querySelector('#app').__vue_app__._instance.setupState.store; s.backToDomain(); return 'ok'; })()")
    time.sleep(0.5)
    l2 = view_level(cdp)
    cdp.eval("(() => { const s = document.querySelector('#app').__vue_app__._instance.setupState.store; s.backToWorld(); return 'ok'; })()")
    time.sleep(0.5)
    l3 = view_level(cdp)
    if not (l1 == 'system_detail' and l2 == 'domain' and l3 == 'world'):
        return False, f'返回链路异常 {l1}->{l2}->{l3}'
    return True, f'导航链路完整 (planet→system_detail→domain→world)'
