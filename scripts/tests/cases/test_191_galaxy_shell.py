#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 190：星图外壳收口（2026-12-31）

覆盖用户拍板的四条：
  a 统一面包屑（世界 › 世界 › 星域 › 恒星系，带返回与下拉）+ 转场（下钻放大淡入 / 返回缩小淡入）
  b 视图框只留 势力/星域；“更多”拆开：航道/星系名进筛选显示区、图例就地开关、回到全图沿用缩放条
  c 星域视图默认中性冰蓝 #8fb8e8；编辑态星域列表可见并可自定义星域颜色（domainColor 持久化 + 一次 undo 还原）
  e 势力笔刷（编辑态）：拖过一颗星系 → 改 faction → 松手一条 undo 还原
  f 星域自定义色：保存落盘 → 关项目 → 重开 → 同一色回显
"""
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for, eval_json  # noqa: E402
from lib.helpers import select_world_with_domains, view_level  # noqa: E402

GM = "document.querySelector('.galaxy-map-container')"
GMST = GM + ".__vueParentComponent.setupState"


def js(body):
    return ("(async () => {\n"
            "const store = document.querySelector('#app').__vue_app__._instance.setupState.store;\n"
            "const sleep = (ms) => new Promise(r => setTimeout(r, ms));\n"
            "const tick = async () => { await sleep(40); };\n"
            "const __out = await (async () => {\n" + body + "\n})();\n"
            "return JSON.stringify(__out);\n"
            "})()")


def probe(cdp, body, desc):
    ok, obj = eval_json(cdp, js(body), desc=desc)
    if not ok:
        return {'fails': ['探针失败：' + str(obj)[:300]]}
    return obj


def run(cdp):
    fails, notes = [], []
    wid = select_world_with_domains(cdp)
    wait_for(cdp, "!!" + GM + " canvas", timeout=30, desc='星图画布')
    time.sleep(0.7)
    if view_level(cdp) != 'domain':
        return False, '未进入 domain 视图：' + str(view_level(cdp))

    # ══════════════════════════════════════════════════════════════════
    # 0. 默认进入 = fit-all（签收验收：一进就是整片全图）
    # ══════════════════════════════════════════════════════════════════
    r0 = probe(cdp, """
  const fails = [];
  const el = document.querySelector('.galaxy-map-container');
  const st = el.__vueParentComponent.setupState;
  const v = st.renderer.viewTransform;
  const vt0 = { scale: +v.scale.toFixed(5), x: +v.x.toFixed(2), y: +v.y.toFixed(2) };
  st.fitAllGalaxy();
  await sleep(80);
  const v1 = st.renderer.viewTransform;
  const vt1 = { scale: +v1.scale.toFixed(5), x: +v1.x.toFixed(2), y: +v1.y.toFixed(2) };
  const near = (a, b) => Math.abs(a - b) <= 0.002;
  if (!near(vt0.scale, vt1.scale) || !near(vt0.x, vt1.x) || !near(vt0.y, vt1.y)) {
    fails.push('默认进入机位不是 fit-all：' + JSON.stringify({ vt0, vt1 }));
  }
  return { fails, vt0, vt1 };
""", '0 默认 fit-all')
    if r0.get('fails'):
        fails += [f'[0 默认 fit-all] {x}' for x in r0['fails']]
    notes.append(f"0 默认 fit-all：scale={r0.get('vt0', {}).get('scale')} = 适配全部 {r0.get('vt1', {}).get('scale')}")

    # ══════════════════════════════════════════════════════════════════
    # a. 统一面包屑 + 下拉可见（不被画布裁掉）
    # ══════════════════════════════════════════════════════════════════
    ra = probe(cdp, """
  const fails = [];
  const bc = document.querySelector('[data-testid="app-breadcrumb"]');
  if (!bc) return { fails: ['缺少统一面包屑 [data-testid=app-breadcrumb]'] };
  if (!bc.querySelector('.back-btn')) fails.push('面包屑缺共用的返回按钮 .back-btn');
  const text = bc.innerText.replace(/\\s+/g, ' ').trim();
  const wn = store.currentWorld ? (store.currentWorld.displayName || store.currentWorld.name) : '';
  if (!text.includes('世界')) fails.push('面包屑没有根节点“世界”：' + text);
  if (wn && !text.includes(wn)) fails.push('面包屑没有当前世界名：' + text);
  const arrows = bc.querySelectorAll('.dropdown-arrow');
  if (arrows.length < 2) return { fails, text, arrows: arrows.length };
  arrows[1].click();
  await tick();
  const menu = document.querySelector('[data-testid="breadcrumb-menu-domain"]');
  if (!menu) return { fails: fails.concat(['点下拉箭头没有出现星域菜单']), text };
  const mr = menu.getBoundingClientRect();
  if (mr.height < 8) fails.push('下拉菜单高度为 0（被裁掉/没渲染）');
  const hit = document.elementFromPoint(mr.left + 24, Math.min(window.innerHeight - 2, mr.top + 18));
  if (!hit || !menu.contains(hit)) fails.push('下拉菜单被别的层盖住（elementFromPoint 不在菜单里）');
  const items = Array.from(menu.querySelectorAll('div')).map(x => x.textContent.trim()).filter(Boolean);
  if (items.length < 1) fails.push('下拉菜单里没有星域选项');
  document.body.click();
  await tick();
  if (document.querySelector('[data-testid="breadcrumb-menu-domain"]')) fails.push('点空白后下拉没收起');
  // 旧顶栏面包屑不许还在（双份）
  if (document.querySelector('.level-indicator')) fails.push('App 顶栏旧面包屑还在（与页面里那条重复）');
  return { fails, text, itemCount: items.length };
""", 'a 面包屑')
    if ra.get('fails'):
        fails += [f'[a 面包屑] {x}' for x in ra['fails']]
    notes.append(f"a 面包屑：{ra.get('text')} / 下拉 {ra.get('itemCount')} 项")

    # ══════════════════════════════════════════════════════════════════
    # b. 视图框分区 + 图例就地开关 + 筛选显示区
    # ══════════════════════════════════════════════════════════════════
    rb = probe(cdp, """
  const fails = [];
  const el = document.querySelector('.galaxy-map-container');
  const st = el.__vueParentComponent.setupState;
  const vf = document.querySelector('[data-testid="galaxy-view-frame"]');
  if (!vf) return { fails: ['缺视图框'] };
  const btns = Array.from(vf.querySelectorAll('button')).map(b => b.textContent.trim());
  if (btns.join('/') !== '势力/星域') fails.push('视图框应只有 势力/星域，实测：' + btns.join('/'));
  if (vf.querySelector('input[type=checkbox]')) fails.push('视图框里又塞了复选框（应分区）');
  if (document.querySelector('[data-testid="view-frame-more"]')) fails.push('旧的“更多”按钮还在');
  if (document.querySelector('[data-testid="view-frame-fit"]')) fails.push('旧的“回到全图”还在视图框里');
  // 筛选面板：显示区（航道 / 星系名）
  const ft = document.querySelector('[data-testid="galaxy-filter-toggle"]');
  if (!ft) return { fails: fails.concat(['缺筛选入口']) };
  ft.click(); await tick();
  const fl = document.querySelector('[data-testid="galaxy-toggle-lanes"]');
  const fn = document.querySelector('[data-testid="galaxy-toggle-star-names"]');
  if (!fl || !fn) fails.push('筛选面板缺 航道/星系名 开关');
  const beforeNames = st.showStarNames;
  if (fn) { fn.click(); await tick(); }
  if (st.showStarNames === beforeNames) fails.push('星系名开关没生效');
  if (fn) { fn.click(); await tick(); }
  if (st.showStarNames !== beforeNames) fails.push('星系名开关没切回来');
  ft.click(); await tick();
  // 图例就地开关
  const lt = document.querySelector('[data-testid="galaxy-legend-toggle"]');
  if (!lt) fails.push('缺图例就地开关');
  const beforeLegend = st.showLegend;
  if (lt) { lt.click(); await tick(); }
  if (st.showLegend === beforeLegend) fails.push('图例开关没生效');
  if (lt) { lt.click(); await tick(); }
  if (st.showLegend !== beforeLegend) fails.push('图例开关没切回来');
  return { fails, frame: btns.join('/'), legend: beforeLegend, names: beforeNames };
""", 'b 视图框分区')
    if rb.get('fails'):
        fails += [f'[b 视图框分区] {x}' for x in rb['fails']]
    notes.append(f"b 分区：视图框={rb.get('frame')} / 图例就地 / 航道星系名在筛选")

    # ══════════════════════════════════════════════════════════════════
    # c. 转场 + 面包屑层级（恒星系 / 行星）+ 返回按钮
    # ══════════════════════════════════════════════════════════════════
    rc = probe(cdp, """
  const fails = [];
  const g = store.currentDomainAllGalaxies && store.currentDomainAllGalaxies[0]
    || store.galaxies.find(x => x.parentId && store.currentWorldDomains.some(d => d.id === x.parentId));
  if (!g) return { fails: ['没有可进入的恒星系'] };
  const domName = (g.parentId && (store.nodes.find(n => n.id === g.parentId) || {}).name) || '';
  store.enterSystemDetail(g);
  // 等新组件挂载后立刻读动画（与截图脚本同一口径）
  await new Promise((resolve) => {
    const tick = () => {
      if (document.querySelector('.system-detail-3d-container')) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const shell = document.querySelector('.app-layout');
  const el = document.querySelector('.system-detail-3d-container');
  const cs = el ? getComputedStyle(el) : null;
  if (!shell || !shell.className.includes('level-forward')) fails.push('下钻没挂 level-forward：' + (shell && shell.className));
  if (!cs || !String(cs.animationName).includes('view-zoom-forward')) fails.push('下钻动画不是 view-zoom-forward：' + (cs && cs.animationName));
  await sleep(700);
  const bc1 = (document.querySelector('[data-testid="app-breadcrumb"]') || {}).innerText.replace(/\\s+/g, ' ').trim() || '';
  const sysName = g.displayName || g.name;
  if (!bc1.includes(sysName)) fails.push('恒星系面包屑缺当前星系名：' + bc1);
  if (domName && !bc1.includes(domName)) fails.push('恒星系面包屑缺所在星域名：' + bc1);
  if (!bc1.includes('恒星系')) fails.push('恒星系面包屑缺层级标签：' + bc1);
  // 返回按钮（统一组件）→ 星图；必须是 back 转场
  const back = document.querySelector('.system-detail-3d-container .back-btn');
  if (!back) fails.push('恒星系页缺统一返回按钮');
  else back.click();
  await new Promise((resolve) => {
    const tick = () => {
      if (document.querySelector('.galaxy-map-container')) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const ge = document.querySelector('.galaxy-map-container');
  const cs2 = ge ? getComputedStyle(ge) : null;
  if (!shell || !shell.className.includes('level-back')) fails.push('返回没挂 level-back：' + (shell && shell.className));
  if (!cs2 || !String(cs2.animationName).includes('view-zoom-back')) fails.push('返回动画不是 view-zoom-back：' + (cs2 && cs2.animationName));
  await sleep(250);
  return { fails, sys: sysName, dom: domName, bc1 };
""", 'c 转场与层级')
    if rc.get('fails'):
        fails += [f'[c 转场/层级] {x}' for x in rc['fails']]
    notes.append(f"c 转场：forward/back 动画名正确 / 面包屑={rc.get('bc1')}")

    # ══════════════════════════════════════════════════════════════════
    # d. 星域线色：默认 #8fb8e8；编辑态星域列表可见；自定义 → 落库 → undo 还原
    # ══════════════════════════════════════════════════════════════════
    rd = probe(cdp, """
  const fails = [];
  const el = document.querySelector('.galaxy-map-container');
  if (!el) return { fails: ['不在星图视图'] };
  const st = el.__vueParentComponent.setupState;
  const dom = st.domainNodes[0];
  if (!dom) return { fails: ['没有星域'] };
  if (st.resolveDomainColor(dom) !== '#8fb8e8') fails.push('默认星域线色不是 #8fb8e8：' + st.resolveDomainColor(dom));
  // 进编辑态 → 展开星域列表
  const et = document.querySelector('[data-testid="galaxy-edit-toggle"]');
  if (et) et.click(); await sleep(350);
  const lt = document.querySelector('[data-testid="galaxy-domain-list-toggle"]');
  if (!lt) return { fails: fails.concat(['编辑工具条缺 星域(N) 入口']) };
  lt.click(); await sleep(300);
  const panel = document.querySelector('[data-testid="galaxy-domain-list"]');
  if (!panel) return { fails: fails.concat(['星域列表没展开']) };
  const pr = panel.getBoundingClientRect();
  if (pr.height < 20) fails.push('星域列表高度为 0（被工具条 overflow 裁掉）');
  const hit = document.elementFromPoint(pr.left + 20, Math.min(window.innerHeight - 2, pr.top + 14));
  if (!hit || !panel.contains(hit)) fails.push('星域列表被画布盖住（elementFromPoint 不在面板里）');
  const inp = panel.querySelector('.domain-color');
  if (!inp) return { fails: fails.concat(['星域列表缺颜色输入']) };
  const row = inp.closest('.domain-row');
  const nm = row ? (row.querySelector('.domain-name-input') || {}).value : '';
  const target = (st.props.domains || []).find(x => x.name === nm) || null;
  if (!target) return { fails: fails.concat(['找不到对应星域节点：' + nm]) };
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(inp, '#ffb454');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(80);
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(300);
  const node1 = store.nodes.find(n => n.id === target.id);
  if (!node1 || node1.domainColor !== '#ffb454') fails.push('自定义色没存到星域节点 domainColor：' + (node1 && node1.domainColor));
  const storedColor = node1 && node1.domainColor;
  if (st.resolveDomainColor(st.domainNodes.find(x => x.id === target.id)) !== '#ffb454') fails.push('画布取色没跟着变成 #ffb454');
  // 切星域视图：图例隐藏（星域视图没有图例）
  const db = document.querySelector('[data-testid="view-frame-domain"]');
  if (db) db.click(); await sleep(300);
  if (st.viewMode !== 'domain') fails.push('切不到星域视图');
  if (document.querySelector('[data-testid="galaxy-legend"]')) fails.push('星域视图不该显示图例');
  store.undo(); await sleep(300);
  const node2 = store.nodes.find(n => n.id === target.id);
  if (node2 && node2.domainColor) fails.push('一次 undo 没把 domainColor 清掉：' + node2.domainColor);
  if (st.resolveDomainColor(st.domainNodes.find(x => x.id === target.id)) !== '#8fb8e8') fails.push('undo 后没回默认冰蓝');
  // 收尾：退出编辑态 + 回势力视图
  const et2 = document.querySelector('[data-testid="galaxy-edit-toggle"]');
  if (et2) et2.click(); await sleep(200);
  const fb = document.querySelector('[data-testid="view-frame-faction"]');
  if (fb) fb.click(); await sleep(200);
  return { fails, domain: nm, stored: storedColor };
""", 'd 星域线色')
    if rd.get('fails'):
        fails += [f'[d 星域线色] {x}' for x in rd['fails']]
    notes.append(f"d 星域线色：{rd.get('domain')} → {rd.get('stored')} / undo 回冰蓝")

    # ══════════════════════════════════════════════════════════════════
    # e. 势力笔刷（编辑态）：拖过一颗星系 → 改 faction；松手一条 undo 还原
    # ══════════════════════════════════════════════════════════════════
    re = probe(cdp, """
  const fails = [];
  const el = document.querySelector('.galaxy-map-container');
  if (!el) return { fails: ['不在星图视图'] };
  const st = el.__vueParentComponent.setupState;
  const c = st.canvas;
  const world = store.currentWorld;
  if (!world) return { fails: ['没有当前世界'] };
  const fname = '机检势力';
  const pal = world.factionPalette || {};
  if (!pal[fname]) {
    const added = store.addFaction(world.id, fname);
    if (!added || !added.ok) fails.push('新增势力失败：' + JSON.stringify(added));
  }
  const et = document.querySelector('[data-testid="galaxy-edit-toggle"]');
  if (!et) return { fails: fails.concat(['缺编辑入口']) };
  if (!st.editMode) { et.click(); await sleep(350); }
  if (!st.editMode) return { fails: fails.concat(['进不了编辑态']) };
  const bt = document.querySelector('[data-testid="galaxy-faction-brush-toggle"]');
  if (!bt) return { fails: fails.concat(['缺势力笔刷按钮']) };
  bt.click(); await sleep(150);
  const sel = document.querySelector('[data-testid="galaxy-faction-brush-target"]');
  if (!sel) return { fails: fails.concat(['势力笔刷没有目标下拉']) };
  const opts = Array.from(sel.options).map(o => o.value);
  if (!opts.includes(fname)) fails.push('笔刷目标下拉没有新增势力：' + opts.join(','));
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, fname);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(150);
  if (st.factionBrushTarget !== fname) fails.push('笔刷目标没选到 ' + fname + '：' + st.factionBrushTarget);
  const g = st.galaxyNodes.find(x => { const n = store.nodes.find(nn => nn.id === x.id); return n && n.faction !== fname; });
  if (!g) return { fails: fails.concat(['没有可涂的星系']) };
  const beforeFaction = (store.nodes.find(n => n.id === g.id) || {}).faction;
  // 编辑态工具条会让画布下移 → 现取 rect；屏幕坐标 = 世界坐标 × scale + vt + 画布中心
  const rNow = c.getBoundingClientRect();
  const vt = st.renderer.viewTransform;
  const sx = g.x * vt.scale + vt.x + c.clientWidth / 2;
  const sy = g.y * vt.scale + vt.y + c.clientHeight / 2;
  const evAt = (x2, y2, type) => new MouseEvent(type, {
    clientX: rNow.left + x2, clientY: rNow.top + y2, bubbles: true, cancelable: true, button: 0,
  });
  c.dispatchEvent(evAt(sx, sy, 'mousedown'));
  c.dispatchEvent(evAt(sx + 1, sy + 1, 'mousemove'));
  c.dispatchEvent(evAt(sx + 1, sy + 1, 'mouseup'));
  await sleep(200);
  const afterNode = store.nodes.find(n => n.id === g.id);
  if (!afterNode || afterNode.faction !== fname) fails.push('势力笔刷没把划过的星系归到 ' + fname + '：' + (afterNode && afterNode.faction));
  store.undo(); await sleep(250);
  const backNode = store.nodes.find(n => n.id === g.id);
  if ((backNode && backNode.faction) !== beforeFaction) fails.push('一条 undo 没还原势力归属：' + (backNode && backNode.faction) + ' 期望 ' + beforeFaction);
  if (st.editMode && et) { et.click(); await sleep(200); }
  return { fails, faction: fname, galaxy: g.id, before: beforeFaction || null, after: afterNode ? afterNode.faction : null };
""", 'e 势力笔刷 + undo')
    if re.get('fails'):
        fails += [f'[e 势力笔刷] {x}' for x in re['fails']]
    notes.append(f"e 势力笔刷：{re.get('galaxy')} → {re.get('faction')} / 一条 undo 还原")

    # ══════════════════════════════════════════════════════════════════
    # f. 星域自定义色：保存落盘 → 关项目 → 重开 → 回显同一色
    # ══════════════════════════════════════════════════════════════════
    rf = probe(cdp, """
  const fails = [];
  let el = document.querySelector('.galaxy-map-container');
  if (!el) return { fails: ['不在星图视图'] };
  let st = el.__vueParentComponent.setupState;
  const world = store.currentWorld;
  const dom = st.domainNodes[0];
  if (!dom || !world) return { fails: ['没有星域/世界'] };
  const et = document.querySelector('[data-testid="galaxy-edit-toggle"]');
  if (!st.editMode) { et.click(); await sleep(350); }
  const lt = document.querySelector('[data-testid="galaxy-domain-list-toggle"]');
  if (!lt) return { fails: fails.concat(['缺星域列表入口']) };
  lt.click(); await sleep(300);
  const panel = document.querySelector('[data-testid="galaxy-domain-list"]');
  if (!panel) return { fails: fails.concat(['星域列表没展开']) };
  const inp = panel.querySelector('.domain-color');
  if (!inp) return { fails: fails.concat(['星域列表缺颜色输入']) };
  const row = inp.closest('.domain-row');
  const nm = row ? (row.querySelector('.domain-name-input') || {}).value : '';
  const target = (st.props.domains || []).find(x => x.name === nm);
  if (!target) return { fails: fails.concat(['找不到对应星域节点：' + nm]) };
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(inp, '#ffb454');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(80);
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(300);
  const node1 = store.nodes.find(n => n.id === target.id);
  if (!node1 || node1.domainColor !== '#ffb454') fails.push('自定义色没存到星域节点：' + (node1 && node1.domainColor));
  const wid = world.id;
  const app = document.querySelector('#app').__vue_app__;
  const { useProjectStore } = await import('/src/store/projectStore.js');
  const ps = useProjectStore(app.config.globalProperties.$pinia);
  await window.__probe.flushProject();
  const pf = window.__probe.projectFile() || {};
  const fileDom = (pf.entities || {})[target.id] || null;
  if (!fileDom || fileDom.domainColor !== '#ffb454') fails.push('项目文件里星域节点没存 domainColor：' + JSON.stringify(fileDom && fileDom.domainColor));
  if (pf.version !== '1.2.0') fails.push('保存的项目版本不是 1.2.0：' + pf.version);
  const closed = await ps.closeProject();
  const reopened = await ps.openProject(window.__probe.harnessProjectPath);
  await sleep(300);
  if (!(reopened && reopened.success)) fails.push('项目重开失败');
  const w2 = store.nodes.find(n => n.id === wid);
  if (w2) store.selectWorld(w2);
  el = null;
  for (let i = 0; i < 40 && !el; i++) { await sleep(80); el = document.querySelector('.galaxy-map-container'); }
  if (!el) fails.push('重开后没回到星图页');
  const node2 = store.nodes.find(n => n.id === target.id);
  if (!node2 || node2.domainColor !== '#ffb454') fails.push('重开后 domainColor 没回显：' + (node2 && node2.domainColor));
  if (el) {
    st = el.__vueParentComponent.setupState;
    const shown = st.resolveDomainColor(st.domainNodes.find(x => x.id === target.id));
    if (shown !== '#ffb454') fails.push('重开后星域线色没回显 #ffb454：' + shown);
  }
  return { fails, domain: nm, stored: '#ffb454', closed: !!(closed && closed.success), reopened: !!(reopened && reopened.success) };
""", 'f 星域自定义色保存重开')
    if rf.get('fails'):
        fails += [f'[f 星域色保存重开] {x}' for x in rf['fails']]
    notes.append(f"f 星域色保存重开：{rf.get('domain')} → {rf.get('stored')} 回显")

    if fails:
        return False, ' | '.join(notes) + ' ⇒ ' + ' ；'.join(fails)
    return True, ' | '.join(notes)
