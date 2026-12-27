#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 189：星系编辑器 P1 两项（2026-12-26 · 问卷 sitian-星系编辑器P1-20261226 · S1 选 B / S2 选 A）

S1-B 重生成 = 属性级合并（手改字段按槽位搬到新生成节点上，拓扑是新的）
  b1 生成示例星系（replace）→ 手改：改名 / 拖坐标 / 改光谱型 / ＋一颗行星
  b2 再 replace（同参数 → 同槽位）→ 手改字段还在、挂在新的同槽位节点上；旧生成节点已被取代
  b3 一条 undo 回到重生成前；再撤销手改与第一次生成，节点数回基线

S2-A 星域笔刷涂成员
  c1 编辑态 → 归属笔刷 → 目标星域下拉有默认值 → 在画布上按住拖过一颗别的星域的恒星 → 松手
  c2 那颗恒星 parentId = 目标星域；一条 undo 还原
"""
import sys, os, time, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for, eval_json
from lib.helpers import ensure_case_state, select_world_with_domains, view_level

GM = '.galaxy-map-container'

# ── S1-B 重生成属性级合并 ──────────────────────────────────────────────────
MERGE_JS = r""" (async () => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const fails = [];
  const worldId = s.currentWorld ? s.currentWorld.id : (s.worlds[0] && s.worlds[0].id);
  if (!worldId) return JSON.stringify({ fails: ['没有世界'] });
  const baseCount = s.nodes.length;
  const r1 = s.generateWorldGalaxy({ worldId, mode: 'replace' });
  if (!r1 || !r1.ok) return JSON.stringify({ fails: ['第一次生成失败：' + JSON.stringify(r1)] });
  const wNode1 = s.nodes.find(n => n.id === worldId);
  if (!wNode1 || !wNode1.genParams || wNode1.genParams.seed !== r1.genParams.seed) fails.push('第一次生成后世界节点缺 genParams');
  else if (wNode1.genParams.namingStyle !== 'cn') fails.push('genParams 没记下命名风格：' + wNode1.genParams.namingStyle);
  const samples = s.nodes.filter(n => n.layer === 'galaxy' && (n.tags || []).includes('generated'));
  if (!samples.length) return JSON.stringify({ fails: ['没生成出带 generated 来源标记的恒星'] });
  const g0 = samples[0];
  const gid0 = g0.id;
  const star0 = s.nodes.find(n => n.layer === 'star' && n.parentId === gid0);
  if (!star0) return JSON.stringify({ fails: ['生成的恒星系没有主恒星'] });
  const stid0 = star0.id;
  // 手改：改名 / 拖坐标 / 改光谱型 / ＋一颗行星
  s.updateNode(gid0, { name: '机检改名星' });
  s.updateNodePosition(gid0, g0.coordinate.x + 120, g0.coordinate.y + 60);
  s.updateNode(stid0, { starType: 'M' });
  const planetId = 'planet_t189_' + Date.now();
  s.addNode({ id: planetId, name: '机检行星', layer: 'planet', parentId: gid0, tags: ['新创建', '行星'], sourcePath: '' });
  const gCoord = { x: s.nodes.find(n => n.id === gid0).coordinate.x, y: s.nodes.find(n => n.id === gid0).coordinate.y };

  // 第二次 replace（同参数 → 同槽位）
  const r2 = s.generateWorldGalaxy({ worldId, mode: 'replace' });
  if (!r2 || !r2.ok) return JSON.stringify({ fails: ['第二次生成失败：' + JSON.stringify(r2)] });

  const slotOf = (id) => { const m = /_(d|g|st|p)(\d+)(?:_(\d+))?$/.exec(String(id)); return m ? (m[1] + m[2] + (m[3] ? '_' + m[3] : '')) : null; };
  const gSlot = slotOf(gid0), stSlot = slotOf(stid0);
  const newG = s.nodes.find(n => n.layer === 'galaxy' && slotOf(n.id) === gSlot && (n.tags || []).includes('generated'));
  const newSt = s.nodes.find(n => n.layer === 'star' && slotOf(n.id) === stSlot);
  const planet = s.nodes.find(n => n.id === planetId);

  if (!newG) fails.push('重生成后同槽位的恒星系不存在（槽位 ' + gSlot + '）');
  if (newG && newG.id === gid0) fails.push('重生成后 id 没变（拓扑应重新生成）');
  if (newG && newG.name !== '机检改名星') fails.push('改名没保留：' + (newG && newG.name));
  if (newG && (Math.abs(newG.coordinate.x - gCoord.x) > 0.01 || Math.abs(newG.coordinate.y - gCoord.y) > 0.01)) {
    fails.push('坐标没保留：' + JSON.stringify(newG.coordinate) + ' 期望 ' + JSON.stringify(gCoord));
  }
  if (newSt && newSt.starType !== 'M') fails.push('光谱型没保留：' + newSt.starType);
  if (!planet) fails.push('手加的行星丢了');
  else if (!newG || planet.parentId !== newG.id) fails.push('手加的行星没改挂到新恒星系：' + planet.parentId);
  if (!(r2.mergedEdits >= 2)) fails.push('mergedEdits 回执不对：' + r2.mergedEdits);
  if (s.nodes.some(n => n.id === gid0)) fails.push('旧生成节点还在（应被新生成取代）');

  // 一条 undo 回到重生成前
  s.undo();
  const undone = s.nodes.find(n => n.id === gid0);
  if (!undone || undone.name !== '机检改名星') fails.push('undo 没回到重生成前');
  // 清理：撤销 3 个手改 + 第一次生成 → 节点数回基线
  s.undo(); s.undo(); s.undo(); s.undo();
  if (s.nodes.length !== baseCount) fails.push('清理后节点数没回到基线：' + s.nodes.length + ' vs ' + baseCount);
  if (s.nodes.find(n => n.id === worldId).genParams) fails.push('清理后世界节点 genParams 没被 undo 回滚');

  return JSON.stringify({
    fails,
    mergedEdits: r2.mergedEdits,
    slot: gSlot,
    starSlot: stSlot,
    nameKept: newG ? newG.name : null,
    planetParentOk: !!(planet && newG && planet.parentId === newG.id),
  });
})() """

# ── S2-A 星域笔刷涂成员 ────────────────────────────────────────────────────
BRUSH_JS = r""" (async () => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const el = document.querySelector('.galaxy-map-container');
  if (!el) return JSON.stringify({ fails: ['GalaxyMap 没挂载'] });
  const st = el.__vueParentComponent.setupState;
  const c = st.canvas;
  const tick = () => new Promise(res => setTimeout(res, 0));
  const fails = [];

  // 进编辑模式
  const editBtn = Array.from(el.querySelectorAll('.map-header button')).find(b => (b.textContent || '').includes('编辑地图'));
  if (!editBtn) return JSON.stringify({ fails: ['找不到“编辑地图”按钮'] });
  editBtn.click();
  await tick(); await tick();
  if (!st.editMode) return JSON.stringify({ fails: ['进不了编辑模式'] });

  // 开归属笔刷 + 目标星域（默认选中第一个）
  const bBtn = el.querySelector('[data-testid="galaxy-brush-toggle"]');
  if (!bBtn) return JSON.stringify({ fails: ['找不到“归属笔刷”按钮'] });
  bBtn.click();
  await tick();
  const sel = el.querySelector('[data-testid="galaxy-brush-target"]');
  if (!sel) return JSON.stringify({ fails: ['笔刷没有目标星域下拉'] });
  if (!sel.value) fails.push('笔刷目标星域没有默认值');
  const targetId = sel.value;
  if (!targetId) return JSON.stringify({ fails });

  // 找一颗不在目标星域的恒星（布局坐标 = 画布命中用的那一份）
  const g = st.galaxyNodes.find(x => { const n = s.nodes.find(nn => nn.id === x.id); return n && n.parentId !== targetId; });
  if (!g) return JSON.stringify({ fails: ['没有别的星域的恒星可涂'] });
  const beforeParent = s.nodes.find(n => n.id === g.id).parentId;

  // ⚠️ 编辑态头部 hint 变长 → 画布会下移：rect 必须**现在**重新读（上面缓存的 r 是进编辑前的）
  const rNow = c.getBoundingClientRect();
  const vtNow = st.renderer.viewTransform;
  const sx = g.x * vtNow.scale + vtNow.x + c.clientWidth / 2;
  const sy = g.y * vtNow.scale + vtNow.y + c.clientHeight / 2;
  const evAtNow = (x2, y2, type) => new MouseEvent(type, {
    clientX: rNow.left + x2, clientY: rNow.top + y2, bubbles: true, cancelable: true, button: 0,
  });
  c.dispatchEvent(evAtNow(sx, sy, 'mousedown'));
  c.dispatchEvent(evAtNow(sx + 1, sy + 1, 'mousemove'));
  c.dispatchEvent(evAtNow(sx + 1, sy + 1, 'mouseup'));
  await tick(); await tick();

  const after = s.nodes.find(n => n.id === g.id);
  if (!after || after.parentId !== targetId) fails.push('笔刷没把划过的恒星归到目标星域：' + (after && after.parentId) + ' 期望 ' + targetId);
  s.undo();
  const back = s.nodes.find(n => n.id === g.id);
  if (!back || back.parentId !== beforeParent) fails.push('一条 undo 没还原归属：' + (back && back.parentId) + ' 期望 ' + beforeParent);

  // 收尾：退出编辑模式
  const doneBtn = Array.from(el.querySelectorAll('.map-header button')).find(b => (b.textContent || '').includes('完成编辑'));
  if (doneBtn) doneBtn.click();

  return JSON.stringify({ fails, targetId, brushed: g.id, from: beforeParent });
})() """


def run(cdp):
    ok, seeded = ensure_case_state(cdp)
    if not ok:
        return False, f'harness 基线项目没打开：{seeded}'
    select_world_with_domains(cdp)
    time.sleep(0.8)
    if view_level(cdp) != 'domain':
        return False, f'未进入星域地图（{view_level(cdp)}）'
    if not wait_for(cdp, f"!!document.querySelector('{GM}')", desc='GalaxyMap 挂载'):
        return False, 'GalaxyMap 没挂载'
    time.sleep(0.4)

    # ── S1-B 重生成属性级合并 ──
    ok, b = eval_json(cdp, MERGE_JS, required=('fails',), desc='S1-B 重生成属性级合并')
    if not ok:
        return False, f'S1-B 探针失败：{b}'
    if b.get('fails'):
        return False, f"S1-B 重生成属性级合并失败：{' ；'.join(str(x) for x in b['fails'])}"
    time.sleep(0.5)

    # ── S2-A 星域笔刷涂成员 ──
    ok, c = eval_json(cdp, BRUSH_JS, required=('fails',), desc='S2-A 星域笔刷')
    if not ok:
        return False, f'S2-A 探针失败：{c}'
    if c.get('fails'):
        return False, f"S2-A 星域笔刷失败：{' ；'.join(str(x) for x in c['fails'])}"

    return True, (f"P1 两项通过 | S1-B 合并 {b.get('mergedEdits')} 个节点（槽位 {b.get('slot')} / 恒星 {b.get('starSlot')}，"
                  f"改名={b.get('nameKept')}，行星改挂={b.get('planetParentOk')}） | "
                  f"S2-A 笔刷：{c.get('brushed')} 从 {c.get('from')} → {c.get('targetId')} 一条 undo 还原")
