#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 190：星图工坊闭环（2026-12-27 · 世界骨架的生成与编辑台）

筹划：sh-20261226-eukdan.md（用户 2026-12-27 签字选方向 ① 深空群星 后接线）
覆盖：
  a 新建世界默认空世界；星图空态两条入口（去星图工坊 / 手动开始）
  b 工坊内存预览零污染（换一批 / 改命名风格 / 返回 → store 节点·航道·undo 栈全不变）
  c “用这张”一次落库（一条 undo）：正式来源标记 generated / generatedBy、genParams 落世界节点、进编辑态
  d undo 一次回空；重开回显 genParams；“重新生成”保留手改（槽位合并）、锁定节点、手建节点
  e 显式追加（mode=append）
  f 只读写口拒绝并给消息；只读态工坊禁用 + 只读原因可见
  g 保存 → 关项目 → 重开：genParams 与生成物往返
  h 点生成出来的恒星 → 单系 3D 主视图（system_detail）
"""
import sys, os, time, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for, eval_json
from lib.helpers import ensure_case_state, select_world_with_domains, view_level

GM = '.galaxy-map-container'
GW = '[data-testid="galaxy-workshop-page"]'
GW_ST = "document.querySelector('[data-testid=\"galaxy-workshop-page\"]').__vueParentComponent.setupState"
STORE = "document.querySelector('#app').__vue_app__._instance.setupState.store"
SLEEP = "const sleep = (ms) => new Promise(r => setTimeout(r, ms));\n"

HEAD = "(async () => {\n" + SLEEP + "  const s = " + STORE + ";\n  const U = await import('/src/store/undo.js');\n  const out = { fails: [] };\n"


def _probe(cdp, body, desc):
    # body 里允许用 `return;` 提前收尾：包一层内层 async（与 test_116 的 js() 同一形状）
    src = HEAD + "  await (async () => {\n" + body + "\n  })();\n  return JSON.stringify(out);\n})()"
    ok, obj = eval_json(cdp, src, desc=desc)
    if not ok or not isinstance(obj, dict):
        return {'fails': [f'探针失败：{obj}']}
    return obj


A_NEW_WORLD = r"""
  const before = new Set(s.nodes.filter(n => n.layer === 'world').map(n => n.id));
  s.backToWorld();
  await sleep(120);
  const btn = Array.from(document.querySelectorAll('button'))
    .find(b => (b.textContent || '').includes('新建世界') && b.offsetParent !== null);
  if (!btn) { out.fails.push('找不到“＋ 新建世界”按钮'); return; }
  btn.click();
  await sleep(150);
  const created = s.nodes.filter(n => n.layer === 'world' && !before.has(n.id));
  if (created.length !== 1) { out.fails.push('新建世界节点数异常：' + created.length); return; }
  const w = created[0];
  out.worldId = w.id;
  out.name = w.name;
  out.domains = s.nodes.filter(n => n.layer === 'star_domain' && n.parentId === w.id).length;
  out.galaxies = s.nodes.filter(n => n.layer === 'galaxy' && n.parentId === w.id).length;
  if (out.domains !== 0 || out.galaxies !== 0) out.fails.push('新建世界不是空世界');
  if (w.genParams) out.fails.push('新世界不该带 genParams');
  s.selectWorld(w);
  await sleep(120);
"""

B_EMPTY_UI = r"""
  const el = document.querySelector('.galaxy-map-container');
  if (!el) { out.fails.push('空世界没进星图页'); return; }
  const st = el.__vueParentComponent.setupState;
  const box = el.querySelector('[data-testid="galaxy-empty-state"]');
  if (!box) { out.fails.push('空世界没有空态卡片'); return; }
  out.title = (box.querySelector('.galaxy-empty-title') || {}).textContent || '';
  out.text = (box.querySelector('.galaxy-empty-text') || {}).textContent || '';
  out.buttons = Array.from(box.querySelectorAll('button')).map(b => (b.textContent || '').trim());
  out.wsBtn = !!el.querySelector('[data-testid="galaxy-empty-workshop"]');
  out.manualBtn = !!el.querySelector('[data-testid="galaxy-empty-manual"]');
  if (!out.wsBtn || !out.manualBtn) out.fails.push('空态缺入口（去星图工坊 / 手动开始）');
  if (!out.title.includes('还没有星图')) out.fails.push('空态标题不对：' + out.title);
"""

PREVIEW = r"""
  const grab = () => ({ nodes: s.nodes.length, lanes: s.hyperlanes.length, hist: JSON.stringify(U.getStackCounts()) });
  const base = grab();
  const openBtn = document.querySelector('[data-testid="galaxy-empty-workshop"]');
  if (!openBtn) { out.fails.push('空态没有“去星图工坊”入口'); return; }
  openBtn.click();
  await sleep(320);
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!page) { out.fails.push('工坊页没打开'); return; }
  const wst = page.__vueParentComponent.setupState;
  out.form0 = { seed: wst.form.seed, nodeCount: wst.form.nodeCount, clusterCount: wst.form.clusterCount,
    shape: wst.form.shape, namingStyle: wst.form.namingStyle, namePrefix: wst.form.namePrefix };
  out.preview0 = wst.preview ? { domains: wst.preview.ent.domains.map(d => d.name), gal0: wst.preview.ent.galaxies[0].name } : null;
  if (out.form0.seed !== 20261024 || out.form0.nodeCount !== 120 || out.form0.clusterCount !== 4 || out.form0.namingStyle !== 'cn') {
    out.fails.push('默认参数不是预设 A + 中文古风：' + JSON.stringify(out.form0));
  }
  if (!out.preview0 || out.preview0.domains.length !== 4) out.fails.push('预览星域数不是 4');

  // ⓪ 势力数（2026-12-31 重做验收）：默认 8、可调 —— 改 5 → 预览 5 家；再改回 8
  const fcInp = page.querySelector('[data-testid="gw-faction-count"]');
  if (!fcInp) out.fails.push('工坊缺“势力数”输入');
  else {
    const numSet = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    out.factionDefault = Number(fcInp.value);
    if (Number(fcInp.value) !== 8) out.fails.push('势力数默认不是 8：' + fcInp.value);
    numSet.call(fcInp, '5');
    fcInp.dispatchEvent(new Event('input', { bubbles: true }));
    fcInp.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(380);
    out.faction5 = { form: wst.form.factionCount, pal: wst.preview ? Object.keys(wst.preview.ent.factionPalette || {}).length : -1 };
    if (wst.form.factionCount !== 5 || out.faction5.pal !== 5) out.fails.push('势力数改成 5 没生效：' + JSON.stringify(out.faction5));
    numSet.call(fcInp, '8');
    fcInp.dispatchEvent(new Event('input', { bubbles: true }));
    fcInp.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(380);
    if (wst.form.factionCount !== 8) out.fails.push('势力数没改回 8：' + wst.form.factionCount);
  }

  // ① 换一批：只改种子
  const seedBefore = wst.form.seed;
  const restBefore = JSON.stringify({ ...wst.form, seed: 0 });
  page.querySelector('[data-testid="gworkshop-reroll"]').click();
  await sleep(260);
  if (wst.form.seed === seedBefore) out.fails.push('换一批没换种子');
  if (JSON.stringify({ ...wst.form, seed: 0 }) !== restBefore) out.fails.push('换一批动了种子以外的参数');
  out.seedAfterReroll = wst.form.seed;

  // ② 命名风格：translit → 星域名变（仍是中文音译串 + 星域）
  const cnNames = wst.preview ? wst.preview.ent.domains.map(d => d.name) : [];
  const styleSel = page.querySelector('[data-testid="gw-naming-style"]');
  styleSel.value = 'translit';
  styleSel.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(300);
  const trDom = wst.preview ? wst.preview.ent.domains.map(d => d.name) : [];
  out.trDomains = trDom;
  if (JSON.stringify(trDom) === JSON.stringify(cnNames)) out.fails.push('换成西式音译后星域名没变');
  if (!trDom.every(n => /^[\u4e00-\u9fa5]+星域$/.test(n))) out.fails.push('西式音译星域名格式不对：' + trDom.join('/'));

  // ③ 自填前缀 + 前缀输入框
  styleSel.value = 'prefix';
  styleSel.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(60);
  const prefixInp = page.querySelector('[data-testid="gw-name-prefix"]');
  if (!prefixInp) out.fails.push('选“自填前缀”后没有前缀输入框');
  else {
    prefixInp.value = '星海';
    prefixInp.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await sleep(300);
  const prDom = wst.preview ? wst.preview.ent.domains.map(d => d.name) : [];
  const prGal = wst.preview ? wst.preview.ent.galaxies.map(g => g.name) : [];
  out.prDomains = prDom;
  if (!prDom.length || !prDom.every(n => n.startsWith('星海') && n.endsWith('星域'))) out.fails.push('自填前缀没进星域名：' + prDom.join('/'));
  if (!prGal.length || !prGal.every(n => n.startsWith('星海'))) out.fails.push('自填前缀没进恒星名');

  // ④ 预览全程零污染
  const after = grab();
  out.zeroPollution = JSON.stringify(after) === JSON.stringify(base);
  if (!out.zeroPollution) out.fails.push('预览/换一批/改命名改了 store 或 undo 栈：' + JSON.stringify(base) + ' → ' + JSON.stringify(after));

  // ⑤ 返回星图：仍零污染
  page.querySelector('[data-testid="gworkshop-back"]').click();
  await sleep(150);
  out.closedOnBack = !document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!out.closedOnBack) out.fails.push('点返回没关掉工坊页');
  if (JSON.stringify(grab()) !== JSON.stringify(base)) out.fails.push('退出工坊后 store/undo 变了');
"""

APPLY = r"""
  const wid = __WID__;
  const baseHist = U.getStackCounts().pointer;
  const nodesBefore = s.nodes.length;
  const lanesBefore = s.hyperlanes.length;
  const openBtn = document.querySelector('[data-testid="galaxy-empty-workshop"]');
  if (!openBtn) { out.fails.push('空态没有“去星图工坊”入口'); return; }
  openBtn.click();
  await sleep(320);
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!page) { out.fails.push('工坊页没打开'); return; }
  const applyBtn = page.querySelector('[data-testid="gworkshop-apply"]');
  out.label = (applyBtn.textContent || '').trim();
  if (!out.label.includes('用这张')) out.fails.push('空世界按钮文案不是“用这张”：' + out.label);
  if (applyBtn.disabled) out.fails.push('可写态“用这张”被禁用');
  applyBtn.click();
  await sleep(500);
  out.closed = !document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!out.closed) { out.fails.push('点“用这张”后工坊页没关'); return; }
  const el = document.querySelector('.galaxy-map-container');
  const st = el.__vueParentComponent.setupState;
  out.editMode = !!st.editMode;
  out.toolbar = !!document.querySelector('[data-testid="galaxy-edit-toolbar"]');
  if (!out.editMode) out.fails.push('落库后没进星图编辑态');
  if (!out.toolbar) out.fails.push('编辑态工具条没出现');
  const w = s.nodes.find(n => n.id === wid);
  out.genParams = w ? JSON.parse(JSON.stringify(w.genParams || null)) : null;
  const genNodes = s.nodes.filter(n => (n.tags || []).includes('generated'));
  out.generated = genNodes.length;
  out.domains = genNodes.filter(n => n.layer === 'star_domain').length;
  out.galaxies = genNodes.filter(n => n.layer === 'galaxy').length;
  out.starsBodies = genNodes.filter(n => n.layer === 'star').length;
  out.planets = genNodes.filter(n => n.layer === 'planet').length;
  out.lanes = s.hyperlanes.filter(h => String(h.id).startsWith('auto_gen_')).length;
  out.allBy = genNodes.every(n => n.generatedBy === 'galaxy-workshop');
  out.histDelta = U.getStackCounts().pointer - baseHist;
  out.nodeDelta = s.nodes.length - nodesBefore;
  if (!out.genParams || out.genParams.seed !== 20261024 || out.genParams.namingStyle !== 'cn' || out.genParams.namePrefix !== '') {
    out.fails.push('genParams 没落世界节点或不对：' + JSON.stringify(out.genParams));
  }
  if (out.domains !== 4 || out.galaxies !== 120) out.fails.push('生成规模不对：' + out.domains + '/' + out.galaxies);
  if (!out.allBy) out.fails.push('生成物缺 generatedBy 来源标记');
  if (out.histDelta !== 1) out.fails.push('“用这张”不是一条 undo（history +' + out.histDelta + '）');
  if (!out.lanes) out.fails.push('没有生成航道');
  s.undo();
  await sleep(100);
  const wAfter = s.nodes.find(n => n.id === wid);
  out.undo = { nodes: s.nodes.length, gen: s.nodes.filter(n => (n.tags || []).includes('generated')).length,
    lanes: s.hyperlanes.length, genParams: wAfter ? (wAfter.genParams || null) : 'no-world' };
  if (out.undo.gen !== 0 || out.undo.lanes !== lanesBefore) out.fails.push('undo 一次没回空（生成物 ' + out.undo.gen + ' / 航道 ' + out.undo.lanes + ' vs ' + lanesBefore + '）');
  if (out.undo.genParams) out.fails.push('undo 没把世界节点 genParams 回滚：' + JSON.stringify(out.undo.genParams));
  if (out.undo.nodes !== nodesBefore) out.fails.push('undo 后节点数没回到基线：' + out.undo.nodes + ' vs ' + nodesBefore);
"""

REGEN_SETUP = r"""
  const btn = document.querySelector('[data-testid="galaxy-workshop-toggle"]');
  if (!btn) { out.fails.push('顶栏没有星图工坊入口'); return; }
  btn.click();
  await sleep(320);
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!page) { out.fails.push('工坊没打开'); return; }
  page.querySelector('[data-testid="gworkshop-apply"]').click();
  await sleep(520);
  if (document.querySelector('[data-testid="galaxy-workshop-page"]')) { out.fails.push('再次用这张后工坊没关'); return; }
  const genGals = s.nodes.filter(n => n.layer === 'galaxy' && (n.tags || []).includes('generated'));
  const genDoms = s.nodes.filter(n => n.layer === 'star_domain' && (n.tags || []).includes('generated'));
  if (genGals.length < 4 || genDoms.length < 2) { out.fails.push('生成物不足'); return; }
  const dLock = genDoms[1];
  const gA = genGals.find(g => g.parentId !== dLock.id);
  if (!gA) { out.fails.push('找不到不在锁定星域下的恒星'); return; }
  const g0 = { x: gA.coordinate.x, y: gA.coordinate.y };
  const tx = g0.x + 40, ty = g0.y + 25;
  s.updateNode(gA.id, { name: '手改名星' });
  s.updateNodePosition(gA.id, tx, ty);
  s.toggleNodeLock(dLock.id);
  s.addNode({ id: 'hand_star_190', name: '手建恒星', layer: 'galaxy', parentId: dLock.id,
    tags: ['新创建'], sourcePath: '', coordinate: { x: 11, y: 12 } });
  await sleep(80);
  out.edit = { gAId: gA.id, tx, ty, dLockId: dLock.id };
  const rn = s.nodes.find(n => n.id === gA.id);
  if (!rn || rn.name !== '手改名星') out.fails.push('手改名没生效');
  if (!rn || Math.abs(rn.coordinate.x - tx) > 0.01 || Math.abs(rn.coordinate.y - ty) > 0.01) out.fails.push('手拖坐标没生效：' + (rn && JSON.stringify(rn.coordinate)));
  if (!s.nodes.some(n => n.id === dLock.id && n.locked === true)) out.fails.push('锁定没生效');
  if (!s.nodes.some(n => n.id === 'hand_star_190')) out.fails.push('手建恒星没加进去');
"""

REGEN_CHECK = r"""
  const wid = __WID__;
  const btn = document.querySelector('[data-testid="galaxy-workshop-toggle"]');
  if (!btn) { out.fails.push('顶栏没有星图工坊入口'); return; }
  btn.click();
  await sleep(350);
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!page) { out.fails.push('工坊没打开'); return; }
  const wst = page.__vueParentComponent.setupState;
  out.echo = { seed: wst.form.seed, nodeCount: wst.form.nodeCount, clusterCount: wst.form.clusterCount,
    namingStyle: wst.form.namingStyle, namePrefix: wst.form.namePrefix };
  const applyBtn = page.querySelector('[data-testid="gworkshop-apply"]');
  out.label = (applyBtn.textContent || '').trim();
  if (out.echo.seed !== 20261024 || out.echo.nodeCount !== 120 || out.echo.clusterCount !== 4 || out.echo.namingStyle !== 'cn') {
    out.fails.push('重开工坊没回显上次参数：' + JSON.stringify(out.echo));
  }
  if (!out.label.includes('重新生成')) out.fails.push('已有生成物时按钮文案不是“重新生成”：' + out.label);
  // 2026-12-29 · G1：重生成前的差异摘要（替换 / 带回手改 / 保留锁定 / 新生成）
  const diffEl = page.querySelector('[data-testid="gw-diff-summary"]');
  out.diffText = diffEl ? (diffEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
  if (!diffEl) out.fails.push('重生成前没有差异摘要（gw-diff-summary）');
  else {
    if (!/替换 \d+ 个生成物/.test(out.diffText)) out.fails.push('差异摘要缺“替换”数：' + out.diffText);
    if (!out.diffText.includes('带回 1 个手改')) out.fails.push('差异摘要手改数不对：' + out.diffText);
    if (!/保留 [1-9]\d* 个锁定/.test(out.diffText)) out.fails.push('差异摘要锁定数不对：' + out.diffText);
    if (!/新生成 \d+ 个节点/.test(out.diffText)) out.fails.push('差异摘要缺“新生成”数：' + out.diffText);
  }
  // 2026-12-29 · G1：预览缩放（放大 → 125%，适配 → 100%）
  const zbtn = page.querySelector('[data-testid="gw-zoom-in"]');
  const zpct = page.querySelector('[data-testid="gw-zoom-pct"]');
  if (!zbtn || !zpct) out.fails.push('工坊预览缺缩放控件');
  else {
    zbtn.click(); await sleep(80);
    out.zoomPct = (zpct.textContent || '').trim();
    if (out.zoomPct !== '125%') out.fails.push('点放大后缩放比例不对：' + out.zoomPct);
    page.querySelector('[data-testid="gw-zoom-reset"]').click(); await sleep(80);
    if ((zpct.textContent || '').trim() !== '100%') out.fails.push('适配没回到 100%：' + (zpct.textContent || '').trim());
  }
  const histBefore = U.getStackCounts().pointer;
  applyBtn.click();
  await sleep(520);
  if (document.querySelector('[data-testid="galaxy-workshop-page"]')) out.fails.push('重新生成后工坊没关');
  const renamed = s.nodes.find(n => n.name === '手改名星');
  out.renamed = renamed ? { id: renamed.id, x: renamed.coordinate.x, y: renamed.coordinate.y,
    marks: renamed.userEdited || null, by: renamed.generatedBy || null } : null;
  out.sameId = renamed ? renamed.id === __GID__ : null;
  out.lockedKept = s.nodes.some(n => n.id === __DLOCK__ && n.locked === true);
  const hand = s.nodes.find(n => n.id === 'hand_star_190');
  out.handKept = !!hand;
  out.handParent = hand ? hand.parentId : null;
  out.histDelta = U.getStackCounts().pointer - histBefore;
  if (!renamed) out.fails.push('重新生成后“手改名星”丢了');
  else {
    if (renamed.id === __GID__) out.fails.push('重新生成后 id 没换（拓扑应重新生成）');
    if (Math.abs(renamed.coordinate.x - __TX__) > 0.01 || Math.abs(renamed.coordinate.y - __TY__) > 0.01) {
      out.fails.push('手拖的坐标没保留：' + JSON.stringify(renamed.coordinate));
    }
    if (!(renamed.userEdited && renamed.userEdited.name && renamed.userEdited.coordinate)) out.fails.push('userEdited 账本没搬到新节点');
  }
  if (!out.lockedKept) out.fails.push('锁定星域没保留');
  if (!out.handKept) out.fails.push('手建恒星丢了');
  if (out.histDelta !== 1) out.fails.push('重新生成不是一条 undo（history +' + out.histDelta + '）');
  const w = s.nodes.find(n => n.id === wid);
  if (!w || !w.genParams || w.genParams.seed !== 20261024) out.fails.push('重新生成后 genParams 丢了');
  const sb = (await import('/src/composables/useStatusBar.js')).useStatusBarState();
  out.statusSnap = sb.snap || '';
  if (!out.statusSnap.includes('带回 1 个节点的手改')) out.fails.push('状态栏没回显合并数量：' + out.statusSnap);
  s.undo();
  await sleep(100);
  out.afterUndo = { oldBack: s.nodes.some(n => n.id === __GID__ && n.name === '手改名星'),
    locked: s.nodes.some(n => n.id === __DLOCK__ && n.locked === true) };
  if (!out.afterUndo.oldBack || !out.afterUndo.locked) out.fails.push('重新生成一次 undo 没回到手改态');
"""

REGEN_RET = r"""
  const wid = __WID__;
  const w = s.nodes.find(n => n.id === wid);
  if (!w || !w.genParams) { out.fails.push('拿不到 genParams'); return; }
  const params = JSON.parse(JSON.stringify(w.genParams));
  delete params.preset;
  const r = s.generateWorldGalaxy({ worldId: wid, preset: 'A', params, mode: 'replace' });
  out.ret = r ? { ok: r.ok, mode: r.mode, mergedEdits: r.mergedEdits, keptLocked: r.keptLocked, replaced: r.replaced, added: r.added } : null;
  if (!r || !r.ok) { out.fails.push('重生成写口失败：' + JSON.stringify(r)); return; }
  if (!(r.mergedEdits >= 1)) out.fails.push('mergedEdits 回执不对：' + r.mergedEdits);
  if (!(r.keptLocked >= 1)) out.fails.push('keptLocked 回执不对：' + r.keptLocked);
  if (r.mode !== 'replace') out.fails.push('mode 回执不对：' + r.mode);
  const named = s.nodes.filter(n => n.name === '手改名星');
  out.keptName = named.length === 1 && named[0].id !== __GID__;
  if (!out.keptName) out.fails.push('直接调用重生成没保住手改名：' + JSON.stringify(named.map(n => n.id)));
  s.undo();
  await sleep(100);
  out.back = s.nodes.some(n => n.id === __GID__ && n.name === '手改名星');
  if (!out.back) out.fails.push('直接调用重生成后 undo 没回到原态');
"""

APPEND = r"""
  const btn = document.querySelector('[data-testid="galaxy-workshop-toggle"]');
  if (!btn) { out.fails.push('顶栏没有星图工坊入口'); return; }
  btn.click(); await sleep(350);
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!page) { out.fails.push('工坊没打开'); return; }
  const wst = page.__vueParentComponent.setupState;
  const radio = page.querySelector('input[type="radio"][value="append"]');
  if (!radio) { out.fails.push('工坊没有“追加到现有星图”选项'); return; }
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(60);
  if (wst.applyMode !== 'append') out.fails.push('选追加后 applyMode 不是 append：' + wst.applyMode);
  const before = s.nodes.length;
  const hist0 = U.getStackCounts().pointer;
  const hadGid = s.nodes.some(n => n.name === '手改名星');
  const hadHand = s.nodes.some(n => n.id === 'hand_star_190');
  page.querySelector('[data-testid="gworkshop-apply"]').click();
  await sleep(520);
  out.closed = !document.querySelector('[data-testid="galaxy-workshop-page"]');
  out.added = s.nodes.length - before;
  out.oldKept = s.nodes.some(n => n.name === '手改名星') && s.nodes.some(n => n.id === 'hand_star_190');
  out.histDelta = U.getStackCounts().pointer - hist0;
  if (!out.closed) out.fails.push('追加后工坊没关');
  if (out.added < 100) out.fails.push('追加没新增节点：+' + out.added);
  if (!out.oldKept || !hadGid || !hadHand) out.fails.push('追加动了旧节点');
  if (out.histDelta !== 1) out.fails.push('追加不是一条 undo（+' + out.histDelta + '）');
  s.undo();
  await sleep(100);
  out.afterUndoNodes = s.nodes.length === before;
  if (!out.afterUndoNodes) out.fails.push('追加 undo 没回到追加前');
"""

READONLY = r"""
  const wid = __WID__;
  const G = await import('/src/store/writeGate.js');
  const mode0 = G.writeMode.value;
  const before = { nodes: s.nodes.length, lanes: s.hyperlanes.length, hist: JSON.stringify(U.getStackCounts()) };
  G.setWriteMode('readonly', '用例 190：只读');
  let r;
  try { r = s.generateWorldGalaxy({ worldId: wid, preset: 'A', params: { seed: 20261024 } }); } catch (e) { out.err = String((e && e.message) || e); }
  out.res = r ? { ok: r.ok, rejected: r.rejected, message: r.message } : null;
  if (!r || r.ok !== false || r.rejected !== 'readonly' || !r.message) out.fails.push('只读写口没有拒绝并给消息：' + JSON.stringify(r));
  if (s.nodes.length !== before.nodes || s.hyperlanes.length !== before.lanes || JSON.stringify(U.getStackCounts()) !== before.hist) out.fails.push('只读被拒后仍有副作用');
  const btn = document.querySelector('[data-testid="galaxy-workshop-toggle"]');
  if (!btn) out.fails.push('顶栏没有星图工坊入口（只读检查跳过）');
  else {
    btn.click(); await sleep(350);
    const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
    if (!page) out.fails.push('只读态工坊打不开');
    else {
      out.roText = ((page.querySelector('[data-testid="gworkshop-readonly"]') || {}).textContent || '').trim();
      const ab = page.querySelector('[data-testid="gworkshop-apply"]');
      out.applyDisabled = !!(ab && ab.disabled);
      if (!out.roText) out.fails.push('只读态工坊没有只读原因说明');
      if (!out.applyDisabled) out.fails.push('只读态“用这张”没禁用');
      const back = page.querySelector('[data-testid="gworkshop-back"]');
      if (back) back.click();
      await sleep(150);
    }
  }
  G.setWriteMode(mode0 === 'readonly' ? 'project' : mode0, '用例 190：恢复');
"""

SAVE_REOPEN = r"""
  const wid = __WID__;
  const app = document.querySelector('#app').__vue_app__;
  const { useProjectStore } = await import('/src/store/projectStore.js');
  const ps = useProjectStore(app.config.globalProperties.$pinia);
  await window.__probe.flushProject();
  const pf = window.__probe.projectFile() || {};
  const fileWorld = (pf.entities || {})[wid] || null;
  out.fileGenParams = fileWorld ? fileWorld.genParams : null;
  const fileVals = Object.values(pf.entities || {});
  out.fileRenamed = fileVals.some(e => e && e.name === '手改名星');
  out.fileGenerated = fileVals.filter(e => e && (e.tags || []).includes('generated')).length;
  if (!out.fileGenParams || out.fileGenParams.seed !== 20261024) out.fails.push('项目文件里世界节点没有 genParams');
  if (!out.fileRenamed) out.fails.push('项目文件里没有手改名星');
  if (!out.fileGenerated) out.fails.push('项目文件里没有 generated 标记的生成物');
  const closed = await ps.closeProject(); out.closed = !!(closed && closed.success);
  const reopened = await ps.openProject(window.__probe.harnessProjectPath); out.reopened = !!(reopened && reopened.success);
  await sleep(300);
  const w2 = s.nodes.find(n => n.id === wid);
  out.genAfter = w2 ? JSON.parse(JSON.stringify(w2.genParams || null)) : null;
  out.renamedAfter = s.nodes.some(n => n.name === '手改名星');
  out.generatedAfter = s.nodes.filter(n => (n.tags || []).includes('generated')).length;
  out.handAfter = s.nodes.some(n => n.id === 'hand_star_190');
  if (!out.reopened) out.fails.push('项目重开失败');
  else {
    if (!out.genAfter || out.genAfter.seed !== 20261024 || out.genAfter.namingStyle !== 'cn') out.fails.push('重开项目后 genParams 没回显：' + JSON.stringify(out.genAfter));
    if (!out.renamedAfter) out.fails.push('重开后手改名星不在');
    if (!out.handAfter) out.fails.push('重开后手建恒星不在');
  }
  if (w2) s.selectWorld(w2);
  await sleep(200);
"""

ECHO = r"""
  const btn = document.querySelector('[data-testid="galaxy-workshop-toggle"]');
  if (!btn) { out.fails.push('重开后顶栏没有星图工坊入口'); return; }
  btn.click(); await sleep(350);
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  if (!page) { out.fails.push('重开后工坊没打开'); return; }
  const wst = page.__vueParentComponent.setupState;
  out.echo = { seed: wst.form.seed, nodeCount: wst.form.nodeCount, clusterCount: wst.form.clusterCount,
    namingStyle: wst.form.namingStyle, namePrefix: wst.form.namePrefix };
  out.label = ((page.querySelector('[data-testid="gworkshop-apply"]') || {}).textContent || '').trim();
  if (out.echo.seed !== 20261024 || out.echo.nodeCount !== 120 || out.echo.namingStyle !== 'cn') out.fails.push('重开项目后工坊没回显 genParams：' + JSON.stringify(out.echo));
  if (!out.label.includes('重新生成')) out.fails.push('重开后按钮文案不是“重新生成”：' + out.label);
  const back = page.querySelector('[data-testid="gworkshop-back"]');
  if (back) back.click();
  await sleep(150);
"""

FIND_STAR = r"""
  const el = document.querySelector('.galaxy-map-container');
  if (!el) { out.fails.push('重开后没回到星图页'); return; }
  const st = el.__vueParentComponent.setupState;
  if (st.editMode) {
    const done = Array.from(el.querySelectorAll('button')).find(b => (b.textContent || '').includes('完成编辑'));
    if (done) { done.click(); await sleep(100); }
  }
  const g = st.galaxyNodes.find(x => {
    const n = s.nodes.find(nn => nn.id === x.id);
    return n && n.layer === 'galaxy' && (n.tags || []).includes('generated');
  });
  if (!g) { out.fails.push('重开后星图里没有生成出来的恒星'); return; }
  st.renderer.focusOn(g.x, g.y, 1.2);
  await sleep(150);
  out.star = { id: g.id, x: g.x, y: g.y };
"""

CLICK_CENTER = r"""
  const el = document.querySelector('.galaxy-map-container');
  const st = el.__vueParentComponent.setupState;
  const c = st.canvas;
  const r = c.getBoundingClientRect();
  const sx = c.clientWidth / 2, sy = c.clientHeight / 2;
  const mk = (t) => new MouseEvent(t, { clientX: r.left + sx, clientY: r.top + sy, bubbles: true, cancelable: true, button: 0 });
  c.dispatchEvent(mk('mousedown'));
  c.dispatchEvent(mk('mouseup'));
  await sleep(150);
  // 2026-12-31：单击恒星先出卡片，再点“进入恒星系”（不再单击直接跳层）
  const enter = document.querySelector('[data-testid="galaxy-card-enter"]');
  if (enter) { enter.click(); await sleep(80); }
"""

AFTER_CLICK_3D = r"""
  out.viewLevel = s.viewLevel;
  out.has3d = !!document.querySelector('.system-detail-3d-container');
  out.testid3d = !!document.querySelector('[data-testid="system-3d"]');
  out.system = s.currentSystem ? s.currentSystem.id : null;
  if (String(s.viewLevel) !== 'system_detail') out.fails.push('点生成出来的恒星没进 system_detail：' + s.viewLevel);
  if (!out.has3d) out.fails.push('单系 3D 容器没挂载');
  // 2026-12-29 · G2：生成物的行星命名（罗马数字）/ 轨道顺序在单系 3D 里对得上
  const el3 = document.querySelector('[data-testid="system-3d"]');
  const ex3 = el3 && el3.__vueParentComponent && (el3.__vueParentComponent.exposed || el3.__vueParentComponent.setupState);
  const bodies3 = ex3 && typeof ex3.listBodies === 'function' ? ex3.listBodies() : [];
  const ROMAN = { 'Ⅰ': 1, 'Ⅱ': 2, 'Ⅲ': 3, 'Ⅳ': 4, 'Ⅴ': 5, 'Ⅵ': 6, 'Ⅶ': 7, 'Ⅷ': 8, 'Ⅸ': 9, 'Ⅹ': 10 };
  const rank = (nm) => { for (const ch of String(nm || '')) if (ROMAN[ch]) return ROMAN[ch]; return 99; };
  const ranks = bodies3.filter(b => b.kind === 'planet').map(b => rank(b.name));
  out.s3dRanks = ranks;
  if (!ranks.length) out.fails.push('生成出来的恒星系 3D 里没有行星');
  if (ranks.some(r => r === 99)) out.fails.push('3D 行星名不带罗马数字（生成物命名没接上）：' + JSON.stringify(bodies3.map(b => b.name)));
  for (let i = 1; i < ranks.length; i++) {
    if (ranks[i] < ranks[i - 1]) { out.fails.push('3D 行星轨道顺序与罗马数字不一致：' + ranks.join(',')); break; }
  }
"""

ISO_JS = r"""
  const w1 = s.nodes.find(n => n.id === __WID__);
  if (!w1) { out.fails.push('找不到世界 1'); return; }
  const inSub = (rootId, n) => { let p = n.parentId; let g = 0; while (p && g++ < 50) { if (p === rootId) return true; const pn = s.nodes.find(x => x.id === p); p = pn ? pn.parentId : null; } return false; };
  const gen1Before = s.nodes.filter(n => (n.tags || []).includes('generated') && inSub(__WID__, n)).length;
  const wIso = s.addNode({ id: 'world_iso_190', name: '隔离世界', layer: 'world', parentId: null,
    tags: ['世界'], sourcePath: '', coordinate: { x: null, y: null } });
  s.selectWorld(wIso);
  await sleep(150);
  const r = s.generateWorldGalaxy({
    worldId: wIso.id, preset: 'B',
    params: { seed: 20261024, nodeCount: 30, clusterCount: 1, shape: 'spiral', arms: 3,
      edgeRule: 'knn', edgeDegreeCap: 3, clusterSpread: 150, minDistance: 30, margin: 80,
      namingStyle: 'cn', namePrefix: '' },
    mode: 'replace',
  });
  out.iso = { ok: r && r.ok, replaced: r && r.replaced, mergedEdits: r && r.mergedEdits,
    keptLocked: r && r.keptLocked, domains: r && r.domains, stars: r && r.stars };
  out.iso.w1Gen = s.nodes.filter(n => (n.tags || []).includes('generated') && inSub(__WID__, n)).length;
  out.iso.w2Gen = s.nodes.filter(n => (n.tags || []).includes('generated') && inSub('world_iso_190', n)).length;
  out.iso.renamedStill = s.nodes.some(n => n.name === '手改名星');
  if (!r || !r.ok) out.fails.push('隔离世界生成失败：' + JSON.stringify(r));
  else {
    if (r.replaced !== 0) out.fails.push('生成隔离世界时替换了别的世界的生成物：replaced=' + r.replaced);
    if (r.mergedEdits !== 0) out.fails.push('生成隔离世界时把别的世界的手改合并进来了：mergedEdits=' + r.mergedEdits);
    if (r.keptLocked !== 0) out.fails.push('生成隔离世界时带上了别的世界的锁定：keptLocked=' + r.keptLocked);
    if (r.domains !== 1 || r.stars !== 30) out.fails.push('隔离世界规模不对：' + r.domains + '/' + r.stars);
  }
  if (out.iso.w1Gen !== gen1Before) out.fails.push('世界 1 的生成物被改了：' + gen1Before + ' → ' + out.iso.w1Gen);
  if (!out.iso.renamedStill) out.fails.push('世界 1 的手改名星丢了');
  if (out.iso.w2Gen <= 0) out.fails.push('隔离世界没有生成物');
  s.undo();
  await sleep(100);
  out.iso.undoW2 = s.nodes.filter(n => (n.tags || []).includes('generated') && inSub('world_iso_190', n)).length;
  out.iso.undoW1 = s.nodes.filter(n => (n.tags || []).includes('generated') && inSub(__WID__, n)).length;
  if (out.iso.undoW2 !== 0) out.fails.push('隔离世界 undo 没清掉生成物');
  if (out.iso.undoW1 !== gen1Before) out.fails.push('隔离世界 undo 影响了世界 1：' + out.iso.undoW1 + ' vs ' + gen1Before);
  s.selectWorld(w1);
  await sleep(200);
"""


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

    a = _probe(cdp, A_NEW_WORLD, 'a 新建世界')
    if a.get('fails'):
        return False, f"a 新建世界失败：{' ；'.join(a['fails'])}"
    wid = a['worldId']
    if not wait_for(cdp, "!!document.querySelector('[data-testid=\"galaxy-empty-state\"]')", desc='空态卡片挂载'):
        return False, '新世界空态卡片没出现'
    b = _probe(cdp, B_EMPTY_UI, 'a2 空态')
    if b.get('fails'):
        return False, f"a2 空态失败：{' ；'.join(b['fails'])}"

    pv = _probe(cdp, PREVIEW, 'b 预览零污染')
    if pv.get('fails'):
        return False, f"b 预览失败：{' ；'.join(pv['fails'])}"

    ap = _probe(cdp, APPLY.replace('__WID__', json.dumps(wid)), 'c 用这张')
    if ap.get('fails'):
        return False, f"c 用这张失败：{' ；'.join(ap['fails'])}"

    rs = _probe(cdp, REGEN_SETUP, 'd 手改与锁定')
    if rs.get('fails'):
        return False, f"d 手改失败：{' ；'.join(rs['fails'])}"
    ed = rs.get('edit') or {}
    rc_js = (REGEN_CHECK.replace('__WID__', json.dumps(wid))
             .replace('__GID__', json.dumps(ed.get('gAId')))
             .replace('__DLOCK__', json.dumps(ed.get('dLockId')))
             .replace('__TX__', json.dumps(ed.get('tx')))
             .replace('__TY__', json.dumps(ed.get('ty'))))
    rc = _probe(cdp, rc_js, 'd 重新生成保留手改')
    if rc.get('fails'):
        return False, f"d 重新生成失败：{' ；'.join(rc['fails'])}"
    rr_js = REGEN_RET.replace('__WID__', json.dumps(wid)).replace('__GID__', json.dumps(ed.get('gAId')))
    rr = _probe(cdp, rr_js, 'd2 写口回执')
    if rr.get('fails'):
        return False, f"d2 写口回执失败：{' ；'.join(rr['fails'])}"

    apd = _probe(cdp, APPEND, 'e 追加')
    if apd.get('fails'):
        return False, f"e 追加失败：{' ；'.join(apd['fails'])}"

    ro = _probe(cdp, READONLY.replace('__WID__', json.dumps(wid)), 'f 只读拒绝')
    if ro.get('fails'):
        return False, f"f 只读失败：{' ；'.join(ro['fails'])}"

    sv = _probe(cdp, SAVE_REOPEN.replace('__WID__', json.dumps(wid)), 'g 保存重开')
    if sv.get('fails'):
        return False, f"g 保存重开失败：{' ；'.join(sv['fails'])}"
    if not wait_for(cdp, f"!!document.querySelector('{GM}')", desc='重开后再进星图页'):
        return False, '重开后星图页没挂载'
    time.sleep(0.5)

    ec = _probe(cdp, ECHO, 'g2 重开回显')
    if ec.get('fails'):
        return False, f"g2 重开回显失败：{' ；'.join(ec['fails'])}"

    iso = _probe(cdp, ISO_JS.replace('__WID__', json.dumps(wid)), 'i 多世界隔离')
    if iso.get('fails'):
        return False, f"i 多世界隔离失败：{' ；'.join(iso['fails'])}"
    if not wait_for(cdp, f"!!document.querySelector('{GM}')", desc='隔离世界撤销后回主世界星图'):
        return False, '隔离世界撤销后没回到星图页'
    time.sleep(0.4)

    fs = _probe(cdp, FIND_STAR, 'h 找生成恒星')
    if fs.get('fails'):
        return False, f"h 找恒星失败：{' ；'.join(fs['fails'])}"
    time.sleep(0.5)
    _probe(cdp, CLICK_CENTER, 'h 点恒星')
    time.sleep(1.0)
    v3 = _probe(cdp, AFTER_CLICK_3D, 'h 单系 3D')
    if v3.get('fails'):
        return False, f"h 单系 3D 失败：{' ；'.join(v3['fails'])}"

    rgp = ap.get('genParams') or {}
    ret = rr.get('ret') or {}
    res = ro.get('res') or {}
    detail = (
        f"星图工坊闭环通过 | 新世界“{a.get('name')}”空态双入口 | 预览零污染（换一批只换种子 / 译名 / 前缀）"
        f" | 用这张：{ap.get('domains')} 星域 / {ap.get('galaxies')} 恒星 / {ap.get('planets')} 行星 / {ap.get('lanes')} 航道，一条 undo，genParams.seed={rgp.get('seed')}"
        f" | 重生成：合并 {ret.get('mergedEdits')} 个手改 / 保留锁定 {ret.get('keptLocked')} 个 / 手建保留，按钮“{rc.get('label')}”"
        f" | 追加 +{apd.get('added')} | 只读拒绝：{res.get('message')}"
        f" | 保存重开 genParams 往返 | 多世界隔离 replaced={iso.get('iso', {}).get('replaced')} / merged={iso.get('iso', {}).get('mergedEdits')}"
        f" | 单系 3D {v3.get('viewLevel')}"
    )
    return True, detail
