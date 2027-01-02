#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 11：单系 3D 主视图的编辑入口（2026-12-26 · 问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）

3D 主视图里能做的编辑：
  · ＋ 天体（system-add-body → PromptDialog 选 卫星/空间站 → 落下一轨道槽公式位）→ undo 恢复
  · G2（2026-12-29）补齐的 4 个缺口：右键加天体·标记·部队卡 / 删除天体 / 设为卫星 / 拖轨道
    → 右键菜单（.sitian-context-menu）与 3D 射线命中；写口仍是 store 那几条（一条 undo）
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
    # 2026-12-31 双态壳：编辑入口（工具条 / 右键 / 拖轨道 / 编辑卡）只在编辑态可用 → 先点“编辑”
    cdp.eval("""(() => {
      const b = document.querySelector('[data-testid="sys3d-edit-toggle"]');
      if (b && (b.textContent || '').trim() === '编辑') b.click();
      return 1;
    })()""")
    time.sleep(0.35)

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

    # ===== G2（2026-12-29）：单系 3D 收尾的 4 个缺口 =====
    # 先暂停公转：后面的屏幕坐标（bodyScreenRect / starScreenRect）才稳定
    # （2026-12-31：进编辑态已自动暂停，这里显式 setPaused(true) 防被 P 键切成“继续”）
    cdp.eval("""(() => {
      const el = document.querySelector('[data-testid="system-3d"]');
      const ex = (el && el.__vueParentComponent && el.__vueParentComponent.exposed) || {};
      if (typeof ex.setPaused === 'function') ex.setPaused(true);
      return 1;
    })()""")
    time.sleep(0.15)

    # e) 右键空白 → 3 项菜单
    e = _js_obj(cdp, """(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const host = document.querySelector('.sys3d-host');
      if (!host) return 'no-host';
      const r = host.getBoundingClientRect();
      host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 12, clientY: r.top + 12 }));
      await sleep(90);
      const menu = document.querySelector('.sitian-context-menu');
      const items = menu ? Array.from(menu.querySelectorAll('.menu-item')).map(el => (el.textContent || '').trim()) : null;
      return JSON.stringify({ items });
    })()""")
    if not isinstance(e, dict) or not e.get('items'):
        return False, f'3D 右键空白没弹菜单 {e}'
    for kw in ('添加天体', '太空标记', '部队卡片'):
        if not any(kw in s for s in e['items']):
            return False, f'3D 右键空白菜单缺“{kw}”：{e["items"]}'

    # e2) 添加太空标记（此位置）→ 选类型 → 填名称 → store.spaceMarkers +1 → undo
    mk0 = _js_obj(cdp, """(() => {
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      return JSON.stringify({ total: (store.spaceMarkers || []).length, sysId: store.currentSystem && store.currentSystem.id });
    })()""")
    marker = _js_obj(cdp, """(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const menu = document.querySelector('.sitian-context-menu');
      if (!menu) return JSON.stringify({ fails: ['没有右键菜单'] });
      const item = Array.from(menu.querySelectorAll('.menu-item')).find(el => (el.textContent || '').includes('太空标记'));
      if (!item) return JSON.stringify({ fails: ['菜单缺“添加太空标记”'] });
      item.click();
      await sleep(130);
      const dlg1 = document.querySelector('.prompt-dialog');
      const opt = dlg1 && Array.from(dlg1.querySelectorAll('.prompt-choice')).find(b => (b.textContent || '').includes('异常'));
      if (!opt) return JSON.stringify({ fails: ['没有标记类型选项'], dlg: dlg1 && dlg1.textContent });
      opt.click();
      await sleep(130);
      const inp = document.querySelector('.prompt-dialog .prompt-input');
      if (!inp) return JSON.stringify({ fails: ['没有标记名称输入框'] });
      inp.value = '右键标记';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.prompt-dialog .prompt-btn.primary').click();
      await sleep(160);
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const sysId = store.currentSystem && store.currentSystem.id;
      const ms = (store.spaceMarkers || []).filter(m => m.systemId === sysId);
      return JSON.stringify({ total: (store.spaceMarkers || []).length, sysId, last: ms[ms.length - 1] || null });
    })()""")
    if not isinstance(marker, dict) or 'total' not in marker or marker.get('fails'):
        return False, f'右键添加太空标记链路异常 {marker}'
    if marker['total'] != mk0['total'] + 1 or not marker.get('last') or marker['last'].get('type') != 'anomaly' \
            or marker['last'].get('label') != '右键标记' or marker['last'].get('systemId') != mk0['sysId']:
        return False, f'右键添加的太空标记字段不对 {marker}'
    cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.undo()")
    time.sleep(0.08)

    # e3) 添加部队卡片（此位置）→ 类型/名称/阵营 三个对话框 → store.fleetCards +1 → undo
    fc0 = _js_obj(cdp, """(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const before = (store.fleetCards || []).length;
      const host = document.querySelector('.sys3d-host');
      if (!host) return 'no-host';
      const r = host.getBoundingClientRect();
      host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 12, clientY: r.top + 12 }));
      await sleep(90);
      const menu = document.querySelector('.sitian-context-menu');
      const item = menu && Array.from(menu.querySelectorAll('.menu-item')).find(el => (el.textContent || '').includes('部队卡片'));
      if (!item) return JSON.stringify({ fails: ['菜单缺“添加部队卡片”'] });
      item.click();
      await sleep(130);
      const d1 = document.querySelector('.prompt-dialog');
      const opt = d1 && Array.from(d1.querySelectorAll('.prompt-choice')).find(b => (b.textContent || '').includes('太空舰队'));
      if (!opt) return JSON.stringify({ fails: ['没有部队类型选项'] });
      opt.click();
      await sleep(130);
      let inp = document.querySelector('.prompt-dialog .prompt-input');
      if (!inp) return JSON.stringify({ fails: ['没有部队名称输入框'] });
      inp.value = '右键舰队';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.prompt-dialog .prompt-btn.primary').click();
      await sleep(130);
      inp = document.querySelector('.prompt-dialog .prompt-input');
      if (!inp) return JSON.stringify({ fails: ['没有所属阵营输入框'] });
      inp.value = '蓝';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.prompt-dialog .prompt-btn.primary').click();
      await sleep(160);
      const after = (store.fleetCards || []).length;
      return JSON.stringify({ before, after, last: store.fleetCards[store.fleetCards.length - 1] || null,
        sysId: store.currentSystem && store.currentSystem.id });
    })()""")
    if not isinstance(fc0, dict) or 'after' not in fc0 or fc0.get('fails'):
        return False, f'右键添加部队卡片链路异常 {fc0}'
    lastf = fc0.get('last') or {}
    if fc0['after'] != fc0['before'] + 1 or lastf.get('name') != '右键舰队' or lastf.get('kind') != 'fleet' \
            or lastf.get('faction') != '蓝' or lastf.get('systemId') != fc0.get('sysId'):
        return False, f'右键添加的部队卡片字段不对 {fc0}'
    cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.undo()")
    time.sleep(0.08)

    # f) 右键天体 → 2 项菜单（设为卫星… / 删除天体）
    body_menu = _js_obj(cdp, """(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const el = document.querySelector('[data-testid="system-3d"]');
      const ex = (el && el.__vueParentComponent && (el.__vueParentComponent.exposed || el.__vueParentComponent.setupState)) || {};
      const bodies = typeof ex.listBodies === 'function' ? ex.listBodies() : [];
      const target = bodies.find(b => b.kind === 'planet');
      if (!target) return JSON.stringify({ fails: ['3D 里没有行星'], bodies });
      const rect = ex.bodyScreenRect(target.id);
      const cvs = document.querySelector('[data-testid="system-3d-canvas"]').getBoundingClientRect();
      const host = document.querySelector('.sys3d-host');
      host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
        clientX: cvs.left + rect.cx, clientY: cvs.top + rect.cy }));
      await sleep(90);
      const menu = document.querySelector('.sitian-context-menu');
      const items = menu ? Array.from(menu.querySelectorAll('.menu-item')).map(el => (el.textContent || '').trim()) : null;
      return JSON.stringify({ id: target.id, items });
    })()""")
    if not isinstance(body_menu, dict) or not body_menu.get('items'):
        return False, f'3D 右键天体没弹菜单 {body_menu}'
    if not any('设为卫星' in s for s in body_menu['items']) or not any('删除天体' in s for s in body_menu['items']):
        return False, f'3D 右键天体菜单缺项：{body_menu["items"]}'

    # g) 设为卫星：点“设为卫星…” → 选母行星 → layer=moon / parentId=母行星 → undo
    moon = _js_obj(cdp, """(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const menu = document.querySelector('.sitian-context-menu');
      const item = menu && Array.from(menu.querySelectorAll('.menu-item')).find(el => (el.textContent || '').includes('设为卫星'));
      if (!item) return JSON.stringify({ fails: ['菜单缺“设为卫星…”'] });
      item.click();
      await sleep(130);
      const dlg = document.querySelector('.prompt-dialog');
      const opt = dlg && dlg.querySelector('.prompt-choice');
      if (!opt) return JSON.stringify({ fails: ['没有母行星选项'] });
      const hostName = (opt.textContent || '').trim();
      opt.click();
      await sleep(180);
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const n = store.nodes.find(x => x.id === __MID__);
      const host = store.nodes.find(x => (x.displayName || x.name) === hostName);
      return JSON.stringify({ layer: n && n.layer, parentId: n && n.parentId, hostId: host && host.id,
        hostName, moons: store.currentSystemPlanets === undefined ? null : null });
    })()""".replace('__MID__', json.dumps(body_menu['id'])))
    if not isinstance(moon, dict) or moon.get('fails'):
        return False, f'设为卫星链路异常 {moon}'
    if moon.get('layer') != 'moon' or moon.get('parentId') != moon.get('hostId') or not moon.get('hostId'):
        return False, f'设为卫星没落数据（layer=moon / parentId=母行星）：{moon}'
    cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.undo()")
    time.sleep(0.6)   # 等结构签名 watch → rebuild3d（3D 场景按新 spec 重建完）
    back = _js_obj(cdp, """(() => {
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const n = store.nodes.find(x => x.id === __MID__);
      return JSON.stringify({ layer: n && n.layer });
    })()""".replace('__MID__', json.dumps(body_menu['id'])))
    if not isinstance(back, dict) or back.get('layer') != 'planet':
        return False, f'设为卫星 undo 没还原成行星：{back}'

    # h) 删除天体：右键 → 删除天体 → 节点消失 → undo 回来
    dele = _js_obj(cdp, """(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const el = document.querySelector('[data-testid="system-3d"]');
      const ex = (el && el.__vueParentComponent && (el.__vueParentComponent.exposed || el.__vueParentComponent.setupState)) || {};
      const rect = ex.bodyScreenRect(__MID__);
      const cvs = document.querySelector('[data-testid="system-3d-canvas"]').getBoundingClientRect();
      const host = document.querySelector('.sys3d-host');
      host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
        clientX: cvs.left + rect.cx, clientY: cvs.top + rect.cy }));
      await sleep(90);
      const menu = document.querySelector('.sitian-context-menu');
      const item = menu && Array.from(menu.querySelectorAll('.menu-item')).find(el => (el.textContent || '').includes('删除天体'));
      if (!item) return JSON.stringify({ fails: ['菜单缺“删除天体”'] });
      item.click();
      await sleep(180);
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      return JSON.stringify({ gone: !store.nodes.some(x => x.id === __MID__) });
    })()""".replace('__MID__', json.dumps(body_menu['id'])))
    if not isinstance(dele, dict) or dele.get('gone') is not True:
        return False, f'删除天体没删掉：{dele}'
    cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.undo()")
    time.sleep(0.6)   # 等 rebuild3d（撤销删除 → 天体回到 pickables）
    back2 = _js_obj(cdp, """(() => {
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      return JSON.stringify({ back: store.nodes.some(x => x.id === __MID__) });
    })()""".replace('__MID__', json.dumps(body_menu['id'])))
    if not isinstance(back2, dict) or back2.get('back') is not True:
        return False, f'删除天体 undo 没回来：{back2}'

    # i) 拖轨道：按住行星往外拖 → 半径吸附到标准轨道圈 → 写坐标 + userMoved（一条 undo）
    drag = _js_obj(cdp, """(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const store = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const before = JSON.parse(JSON.stringify((store.nodes.find(x => x.id === __MID__) || {}).coordinate || null));
      const el = document.querySelector('[data-testid="system-3d"]');
      const ex = (el && el.__vueParentComponent && (el.__vueParentComponent.exposed || el.__vueParentComponent.setupState)) || {};
      const pr = ex.bodyScreenRect(__MID__);
      const sr = ex.starScreenRect();
      if (!pr || !sr) return JSON.stringify({ fails: ['拿不到屏幕坐标'] });
      const cvs = document.querySelector('[data-testid="system-3d-canvas"]').getBoundingClientRect();
      const host = document.querySelector('.sys3d-host');
      const px = cvs.left + pr.cx, py = cvs.top + pr.cy;
      const ox = cvs.left + sr.cx, oy = cvs.top + sr.cy;
      const tx = ox + (px - ox) * 1.9, ty = oy + (py - oy) * 1.9;
      host.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: px, clientY: py, button: 0 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: (px + tx) / 2, clientY: (py + ty) / 2 }));
      await sleep(40);
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: tx, clientY: ty }));
      await sleep(40);
      host.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: tx, clientY: ty, button: 0 }));
      await sleep(220);
      const n = store.nodes.find(x => x.id === __MID__) || {};
      return JSON.stringify({ before, after: n.coordinate || null, userMoved: !!n.userMoved });
    })()""".replace('__MID__', json.dumps(body_menu['id'])))
    if not isinstance(drag, dict) or drag.get('fails'):
        return False, f'拖轨道链路异常 {drag}'
    b0, a0 = drag.get('before') or {}, drag.get('after') or {}
    if not b0 or not a0 or (abs(a0.get('x', 0) - b0.get('x', 0)) < 0.01 and abs(a0.get('y', 0) - b0.get('y', 0)) < 0.01):
        return False, f'拖轨道没改坐标（{b0} → {a0}）'
    if drag.get('userMoved') is not True:
        return False, f'拖轨道没写 userMoved：{drag}'
    cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.undo()")
    time.sleep(0.6)
    # 恢复公转
    cdp.eval("""(() => {
      const el = document.querySelector('[data-testid="system-3d"]');
      const ex = (el && el.__vueParentComponent && el.__vueParentComponent.exposed) || {};
      if (typeof ex.setPaused === 'function') ex.setPaused(false);
      return 1;
    })()""")

    return True, ('单系 3D 主视图编辑入口（＋天体×2 / 右键菜单 3 项 + 太空标记 / 部队卡片 / 右键天体 2 项 + '
                  '设为卫星 / 删除天体 / 拖轨道 → 写坐标+userMoved）全部通过')
