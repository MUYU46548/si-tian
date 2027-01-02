#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 163：单系 3D 主视图（2026-10-27 计划 §1；2026-12-26 改：3D 升为 system_detail 的唯一主视图）

背景：问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A → 点恒星系直接进 System3DView（main-view），
      原“2D 单系头部 3D 观景 按钮 / 关闭回 2D / Esc 返回 2D”那一套已不存在。

判据：
  A 入口：store.enterSystemDetail → system_detail 挂 SystemDetail3DView → 3D 根节点直接出现；
     没有“3D 观景”按钮 / 没有关闭按钮 / HUD 写“恒星系 3D”（不是“3D 观景 · Esc 返回 2D”）
  B 渲染在跑：3D canvas 出现、无错误面板、frames 增长、geometries/textures > 0、行星名标 ≥1
  C/D 离开即卸载 + 资源归零：backToDomain → 3D 根节点消失、memoryAtDispose 的 geometries/textures 都是 0
  E 反复进出 6 轮：每轮渲染跑起来、离开后资源归零、页面 canvas 数不增长
  F 点中行星 → 卡片 → 改类型落数据 / 下钻到行星地图（3D 卸载）
  G 自定义类别：存类别→下拉→贴图换色→存盘重开→在用拒删/撤销恢复

为什么用 store 直接进 system_detail：背包路径（点恒星亮点）已由 test_10 守；
本用例只关心 3D，少一次画布命中就少一处会误红的依赖。
"""
import sys, os, time, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import wait_for, eval_json
from lib.helpers import ensure_case_state  # noqa: E402

ROOT_SEL = '[data-testid="system-3d"]'
CANVAS_SEL = '[data-testid="system-3d-canvas"]'

# 每次都从 store 重取实例：组件被卸载后 `__vueParentComponent.exposed` 仍指向旧的 defineExpose 对象
READ_ROOT_JS = r"""(() => {
  const el = document.querySelector('%s');
  if (!el) return JSON.stringify({ root: false });
  const inst = el.__vueParentComponent;
  window.__s3d = inst;              // 卸载后还要读 getStats()
  const ex = (inst && inst.exposed) || {};
  const fn = (inst && inst.setupState && inst.setupState.getStats) || ex.getStats;
  const stats = typeof fn === 'function' ? fn() : null;
  return JSON.stringify({
    root: true,
    hasCanvas: !!document.querySelector('%s'),
    canvases: document.querySelectorAll('canvas').length,
    stats,
    error: (document.querySelector('[data-testid="system-3d-error"]') || {}).textContent || '',
    labels: document.querySelectorAll('.sys3d-label').length,
    hud: (document.querySelector('.sys3d-title') || {}).textContent || '',
  });
})()""" % (ROOT_SEL, CANVAS_SEL)

READ_CLOSED_JS = r"""(() => {
  const inst = window.__s3d;
  const ex = (inst && inst.exposed) || {};
  const fn = (inst && inst.setupState && inst.setupState.getStats) || ex.getStats;
  const stats = typeof fn === 'function' ? fn() : null;
  return JSON.stringify({
    root: !!document.querySelector('%s'),
    canvases: document.querySelectorAll('canvas').length,
    threeCanvas: !!document.querySelector('[data-testid="system-3d-canvas"]'),
    galaxy: !!document.querySelector('.galaxy-map-container'),
    stats,
  });
})()""" % ROOT_SEL

ENTER_SYSTEM_JS = r"""(() => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const sys = s.nodes.find(n => n.layer === 'galaxy'
    && s.nodes.some(p => p.layer === 'planet' && p.parentId === n.id));
  if (!sys) return JSON.stringify({ ok: false, why: 'no-system-with-planets' });
  s.enterSystemDetail(sys);
  return JSON.stringify({ ok: true, system: sys.id, name: sys.displayName || sys.name });
})()"""

ENTER_BY_ID_JS = r"""(() => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const sys = s.nodes.find(n => n.id === %s);
  if (!sys) return JSON.stringify({ ok: false });
  s.enterSystemDetail(sys);
  return JSON.stringify({ ok: true });
})()"""

LEAVE_JS = r"""(() => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  s.backToDomain();
  return 'ok';
})()"""


def enter_3d(cdp, sysid, timeout=40):
    """store.enterSystemDetail → 等 3D 根节点 + canvas 出现（dev 首次要现编译 three，给足时间）"""
    ok, o = eval_json(cdp, ENTER_BY_ID_JS % json.dumps(sysid), required=('ok',), desc='进入恒星系')
    if not ok or not o.get('ok'):
        return False, f'enterSystemDetail 失败：{o}'
    if not wait_for(cdp, f"!!document.querySelector('{ROOT_SEL}')", timeout=timeout, desc='3D 根节点出现'):
        return False, '3D 根节点超时未出现'
    if not wait_for(cdp, f"!!document.querySelector('{CANVAS_SEL}')", timeout=timeout, desc='3D canvas 出现'):
        ok2, o2 = eval_json(cdp, READ_ROOT_JS, required=('root',), desc='3D 根节点')
        return False, f'3D canvas 超时未出现：{o2 if ok2 else o2}'
    return True, ''


def leave_3d(cdp):
    """离开单系视图（backToDomain）→ 3D 根节点卸载"""
    cdp.eval(LEAVE_JS)
    if not wait_for(cdp, f"!document.querySelector('{ROOT_SEL}')", timeout=12, desc='3D 卸载'):
        return False, 'backToDomain 没能卸载 3D'
    return True, ''


def read_root(cdp):
    ok, obj = eval_json(cdp, READ_ROOT_JS, required=('root',), desc='读 3D 统计')
    return (obj if ok else {'root': False, 'err': str(obj)}), ('' if ok else str(obj))


def run(cdp):
    ensure_case_state(cdp)

    # ---------- A. 入口：进 system_detail 就是 3D 主视图（没有“3D 观景”按钮） ----------
    ok, info = eval_json(cdp, ENTER_SYSTEM_JS, required=('ok',), desc='进入单恒星系')
    if not ok:
        return False, f'进入 system_detail 失败：{info}'
    if not info.get('ok'):
        return False, f'找不到带行星的恒星系：{info}'
    sysid = info['system']
    if not wait_for(cdp, f"!!document.querySelector('{ROOT_SEL}')", timeout=40, desc='3D 根节点出现'):
        return False, '进 system_detail 后 3D 根节点没出现（3D 应是唯一主视图）'
    if not wait_for(cdp, f"!!document.querySelector('{CANVAS_SEL}')", timeout=40, desc='3D canvas 出现'):
        return False, '3D canvas 超时未出现'
    time.sleep(0.5)

    ok, gate = eval_json(cdp, r"""(() => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const el = document.querySelector('.system-detail-3d-container');
      const btns = el ? Array.from(el.querySelectorAll('button')).map(b => (b.textContent || '').trim()) : [];
      const editBtn = document.querySelector('[data-testid="sys3d-edit-toggle"]');
      return JSON.stringify({
        level: s.viewLevel,
        mounted: !!el,
        hasOpenBtn: !!document.querySelector('[data-testid="system-3d-open"]'),
        hasCloseBtn: !!document.querySelector('[data-testid="system-3d-close"]'),
        editToggle: !!editBtn,
        editToggleText: editBtn ? (editBtn.textContent || '').trim() : '',
        toolbar: !!document.querySelector('[data-testid="sys-shell-toolbar"]'),
        viewCard: !!document.querySelector('[data-testid="sys3d-viewcard"]'),
        buttons: btns,
        planets: s.currentSystemPlanets.filter(p => p.layer === 'planet').length,
      });
    })()""", required=('level', 'mounted'), desc='读入口状态')
    if not ok:
        return False, f'入口读取失败：{gate}'
    if gate['level'] != 'system_detail' or not gate['mounted']:
        return False, f'没进 system_detail（{gate["level"]}, mounted={gate["mounted"]}）'
    if gate.get('hasOpenBtn'):
        return False, '还留着“3D 观景”按钮（3D 已是主视图，不该再要按钮才进）'
    if gate.get('hasCloseBtn'):
        return False, '3D 主视图里还有关闭按钮（main-view 应隐藏它）'
    if not gate.get('editToggle') or gate.get('editToggleText') != '编辑':
        return False, f'双态壳顶栏缺“编辑”开关：{gate}'
    if gate.get('toolbar'):
        return False, '观景态就露出了编辑工具条（应只在编辑态出现）'
    if gate.get('planets', 0) < 1:
        return False, f'该系行星数异常（{gate.get("planets")}），用例前提不成立'

    # ---------- B. 渲染在跑 ----------
    time.sleep(1.2)  # 让 rAF 跑几十帧
    root, err = read_root(cdp)
    if err:
        return False, f'读 3D 统计异常：{err}'
    st = root.get('stats') or {}
    if root.get('error'):
        return False, f'3D 报错面板：{root["error"]}'
    if st.get('error'):
        return False, f'3D 内部错误：{st["error"]}'
    if not root.get('hasCanvas'):
        return False, '3D canvas 未挂载'
    if not (st.get('frames') or 0) >= 5:
        return False, f'3D 渲染没在跑（frames={st.get("frames")}）'
    if not (st.get('geometries') or 0) > 0 or not (st.get('textures') or 0) > 0:
        return False, f'资源计数异常（{st.get("geometries")} geo / {st.get("textures")} tex）'
    if not (root.get('labels') or 0) >= 1:
        return False, '没有生成行星名称标签（labels=0）'
    first = {'labels': root.get('labels'), 'frames': st.get('frames'),
             'geometries': st.get('geometries'), 'textures': st.get('textures')}

    # ---------- C/D. 离开（backToDomain）→ 3D 卸载 + 资源归零 ----------
    ok, why = leave_3d(cdp)
    if not ok:
        return False, why
    time.sleep(0.25)
    ok, closed = eval_json(cdp, READ_CLOSED_JS, required=('root',), desc='离开后状态')
    if not ok:
        return False, f'离开后读取失败：{closed}'
    cst = closed.get('stats') or {}
    mem = cst.get('memoryAtDispose') or {}
    if closed.get('root'):
        return False, 'backToDomain 之后 3D 根节点还在'
    if closed.get('threeCanvas'):
        return False, '离开后 3D canvas 还留在 DOM 里（dispose 没 remove）'
    if not closed.get('galaxy'):
        return False, '离开 3D 后没回到星域地图（GalaxyMap 不在）'
    # 星域地图自带 2 张 canvas（主画布 + 鹰眼小图）—— 以离开后的数为基准，后面 6 轮不许增长
    base_canvases = closed.get('canvases')
    if not base_canvases or base_canvases > 3:
        return False, f'离开 3D 后页面 canvas 数异常（{base_canvases}）'
    if mem.get('geometries') != 0 or mem.get('textures') != 0:
        return False, f'资源没归零：{mem}（遍历 dispose 漏了东西）'

    # ---------- E. 反复进出 6 轮（enterSystemDetail / backToDomain 交替） ----------
    cycles = []
    for i in range(6):
        ok, why = enter_3d(cdp, sysid, timeout=25)
        if not ok:
            return False, f'第 {i + 1} 轮进入失败：{why}'
        time.sleep(0.35)
        r, e = read_root(cdp)
        if e:
            return False, f'第 {i + 1} 轮读统计异常：{e}'
        s = r.get('stats') or {}
        if (s.get('frames') or 0) < 2:
            return False, f'第 {i + 1} 轮渲染没跑起来（frames={s.get("frames")}）'
        ok, why = leave_3d(cdp)
        if not ok:
            return False, f'第 {i + 1} 轮离开失败：{why}'
        time.sleep(0.18)
        ok, c2 = eval_json(cdp, READ_CLOSED_JS, required=('root',), desc=f'第 {i + 1} 轮离开后')
        if not ok:
            return False, f'第 {i + 1} 轮离开后读取失败：{c2}'
        cs = c2.get('stats') or {}
        m = cs.get('memoryAtDispose') or {}
        cycles.append({
            'geometries': m.get('geometries'),
            'textures': m.get('textures'),
            'disposed': cs.get('disposed'),
            'canvases': c2.get('canvases'),
        })
        if c2.get('root'):
            return False, f'第 {i + 1} 轮离开后根节点还在'
        if c2.get('canvases') != base_canvases:
            return False, f'第 {i + 1} 轮离开后 canvas 数变了（基准 {base_canvases}，实得 {c2.get("canvases")}）'
        if m.get('geometries') != 0 or m.get('textures') != 0:
            return False, f'第 {i + 1} 轮资源没归零：{m}'

    detail = json.dumps({'first': first, 'cycles': cycles}, ensure_ascii=False)

    # ---------- F. 点中行星 → 改类型落数据 / 下钻到行星地图 ----------
    # 射线点选用真实鼠标坐标不好稳定复现（相机在动、行星在公转），所以这里直接给组件喂
    # 一个"选中态"，只验证**点中之后那两条链**：改类型 → store.planetClass；下钻 → 进行星视图。
    ok, why = enter_3d(cdp, sysid, timeout=25)
    if not ok:
        return False, f'F 段进入 3D 失败：{why}'
    time.sleep(0.4)
    ok, pick = eval_json(cdp, r""" (async () => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const planet = s.currentSystemPlanets.find((p) => p.layer === 'planet');
      const root = document.querySelector('[data-testid="system-3d"]');
      const pm = root && root.__vueParentComponent && root.__vueParentComponent.setupState;
      if (!planet || !pm) return JSON.stringify({ stage: 'setup', planet: !!planet, pm: !!pm });
      // 2026-12-31 双态壳：编辑卡只在编辑态出现 → 先点“编辑”
      const eb = document.querySelector('[data-testid="sys3d-edit-toggle"]');
      if (eb) eb.click();
      await new Promise(r => setTimeout(r, 180));
      const before = (s.nodes.find((n) => n.id === planet.id) || {}).planetClass || null;
      pm.picked = { id: planet.id, name: planet.displayName || planet.name, classId: 'ocean', kind: 'planet' };
      await new Promise(r => setTimeout(r, 350));
      const out = {
        card: !!document.querySelector('[data-testid="sys3d-card"]'),
        select: !!document.querySelector('[data-testid="sys3d-class"]'),
        drill: !!document.querySelector('[data-testid="sys3d-drill"]'),
        before,
      };
      const sel = document.querySelector('[data-testid="sys3d-class"]');
      if (sel) {
        sel.value = 'arctic';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 450));
      }
      out.saved = (s.nodes.find((n) => n.id === planet.id) || {}).planetClass || null;
      out.label = (document.querySelector('[data-testid="sys3d-card"] .sys3d-card-sub') || {}).textContent || '';
      const drill = document.querySelector('[data-testid="sys3d-drill"]');
      if (drill) drill.click();
      await new Promise(r => setTimeout(r, 700));
      out.level = s.viewLevel;
      out.currentPlanet = s.currentPlanet ? s.currentPlanet.id : null;
      out.rootGone = !document.querySelector('[data-testid="system-3d"]');
      out.want = planet.id;
      return JSON.stringify(out);
    })() """, required=None, desc='3D 选中 → 改类型 / 下钻')
    if not ok or not isinstance(pick, dict):
        return False, f'F 段探针失败：{pick}'
    if pick.get('stage') == 'setup':
        return False, f'F 段装置不齐：{pick}'
    if not (pick.get('card') and pick.get('select') and pick.get('drill')):
        return False, f"F 段点中行星后没有操作卡片：{pick}"
    if pick.get('saved') != 'arctic':
        return False, f"F 段类型没落数据（before={pick.get('before')} saved={pick.get('saved')}）"
    if not pick.get('label'):
        return False, f"F 段卡片没显示类型名：{pick}"
    if pick.get('level') != 'planet' or pick.get('currentPlanet') != pick.get('want'):
        return False, f"F 段下钻没进行星地图：{pick}"
    if not pick.get('rootGone'):
        return False, f"F 段下钻后 3D 没卸载：{pick}"
    detail += ' | F: 改类型落数据 + 下钻进行星地图'

    # ---------- G. 自定义类别（2026-11-25 第六轮）----------
    # F 段结束停在行星视图（3D 已卸载）。回恒星系 → 直接进 3D，用同一颗行星继续。
    want = pick.get('want')
    ok, back = eval_json(cdp, r"""(() => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const planet = s.nodes.find((n) => n.id === %s);
      const system = planet && s.nodes.find((n) => n.id === planet.parentId);
      if (!planet || !system) return JSON.stringify({ ok: false });
      s.enterSystemDetail(system);
      return JSON.stringify({ ok: true, planet: planet.id });
    })()""" % json.dumps(want), required=('ok',), desc='G 段回到恒星系')
    if not ok or not back.get('ok'):
        return False, f'G 段回不到恒星系：{back}'
    if not wait_for(cdp, f"!!document.querySelector('{CANVAS_SEL}')", timeout=40, desc='G 段 3D canvas'):
        return False, 'G 段 3D 没起来'
    time.sleep(0.5)

    # G1 存类别 → 下拉出现 → 选中 → 贴图换色 → 删除闸门（全走界面入口）
    ok, g1 = eval_json(cdp, r""" (async () => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const planet = s.nodes.find((n) => n.id === %s);
      const root = document.querySelector('[data-testid="system-3d"]');
      const pm = root && root.__vueParentComponent && root.__vueParentComponent.setupState;
      if (!planet || !pm) return JSON.stringify({ stage: 'setup', planet: !!planet, pm: !!pm });
      const out = { stage: 'g1' };
      // 双态壳：编辑卡只在编辑态出现 → 先点“编辑”
      const eb = document.querySelector('[data-testid="sys3d-edit-toggle"]');
      if (eb && eb.textContent.trim() === '编辑') eb.click();
      await new Promise((r) => setTimeout(r, 180));
      pm.picked = {
        id: planet.id,
        name: planet.displayName || planet.name,
        classId: planet.planetClass || 'arctic',
        kind: 'planet',
      };
      await new Promise((r) => setTimeout(r, 380));

      // ① 用拾色器把这颗调成**好认的颜色**（存类别时会被抄进类别定义）
      const color = document.querySelector('[data-testid="sys3d-color-base"]');
      out.colorInput = !!color;
      if (color) {
        color.value = '#ff00ff';
        color.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 380));

      // ② 名字 + “存为类别”
      const name = document.querySelector('[data-testid="sys3d-preset-name"]');
      out.nameInput = !!name;
      if (name) {
        name.value = '机检熔金';
        name.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 120));
      const saveBtn = document.querySelector('[data-testid="sys3d-class-save"]');
      out.saveBtn = !!saveBtn;
      out.saveDisabled = saveBtn ? !!saveBtn.disabled : null;
      if (saveBtn) saveBtn.click();
      await new Promise((r) => setTimeout(r, 520));

      out.classes = (s.planetClasses || []).map((c) => ({
        id: c.id, label: c.label, base: c.base, kind: c.kind, seed: c.seed,
      }));
      // 落盘链路的**第一段**：画布 → 项目载荷（存盘时 projectStore 拿到的就是它）
      out.payload = (s.exportCanvasToProject().planetClasses || []).map((c) => c.id);
      const sel = document.querySelector('[data-testid="sys3d-class"]');
      out.optionIds = sel ? Array.from(sel.querySelectorAll('option')).map((o) => o.value) : [];
      out.groupLabels = sel ? Array.from(sel.querySelectorAll('optgroup')).map((g) => g.label) : [];

      if (out.classes.length) {
        const cid = out.classes[0].id;
        out.customId = cid;
        sel.value = cid;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 520));
        out.savedClass = (s.nodes.find((n) => n.id === planet.id) || {}).planetClass || null;
        out.subLabel = (document.querySelector('[data-testid="sys3d-card"] .sys3d-card-sub') || {}).textContent || '';

        // ③ 贴图真的换了：读球面贴图 canvas 的像素（不是截图猜颜色）
        const hit = (pm.pickables || []).find((x) => x.body && x.body.id === planet.id);
        const img = hit && hit.mat && hit.mat.map && hit.mat.map.image;
        if (img && typeof img.getContext === 'function') {
          const g = img.getContext('2d');
          const px = g.getImageData(0, 0, img.width, img.height).data;
          let near = 0;
          for (let i = 0; i < px.length; i += 4) {
            if (Math.abs(px[i] - 255) <= 2 && px[i + 1] <= 2 && Math.abs(px[i + 2] - 255) <= 2) near += 1;
          }
          out.magenta = near;
          out.texW = img.width;
          out.texH = img.height;
        }

        // ④ 删除闸门：这个类别正被这颗行星用着 → 必须拒绝，而且回执要写明原因
        const mg = document.querySelector('[data-testid="sys3d-class-manage"]');
        out.manageExists = !!mg;
        if (mg) {
          mg.value = cid;
          mg.dispatchEvent(new Event('change', { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 150));
        const del = document.querySelector('[data-testid="sys3d-class-delete"]');
        out.deleteExists = !!del;
        if (del) del.click();
        await new Promise((r) => setTimeout(r, 260));
        out.afterDeleteTry = (s.planetClasses || []).length;
        out.status = (document.querySelector('[data-testid="system-3d-status"]') || {}).textContent || '';
      }
      return JSON.stringify(out);
    })() """ % json.dumps(want), required=None, desc='G1 存为类别 / 选中 / 贴图像素 / 删除闸门')
    if not ok or not isinstance(g1, dict):
        return False, f'G1 探针失败：{g1}'
    if g1.get('stage') == 'setup':
        return False, f'G1 装置不齐：{g1}'
    for key, msg in (
        ('colorInput', 'G1 卡片里没有拾色器'),
        ('nameInput', 'G1 卡片里没有名字输入'),
        ('saveBtn', 'G1 卡片里没有“存为类别”按钮'),
    ):
        if not g1.get(key):
            return False, f'{msg}：{g1}'
    if g1.get('saveDisabled'):
        return False, f"G1 “存为类别”在项目态是灰的：{g1}"
    classes = g1.get('classes') or []
    if len(classes) != 1:
        return False, f"G1 存类别失败（store.planetClasses={classes}）"
    cls = classes[0]
    if cls.get('label') != '机检熔金':
        return False, f"G1 类别名不对：{cls}"
    if cls.get('base') != '#ff00ff':
        return False, f"G1 类别没抄到拾色器的主色：{cls}"
    if cls.get('kind') != 'terra':
        return False, f"G1 类别 kind 不对：{cls}"
    if cls.get('seed') != 'arctic':
        return False, f"G1 类别 seed 没记住祖类别（F 段把它改成了 arctic）：{cls}"
    cid = g1.get('customId')
    if cid not in g1.get('payload', []):
        return False, f"G1 类别没进项目载荷（存盘必丢）：payload={g1.get('payload')}"
    if cid not in g1.get('optionIds', []):
        return False, f"G1 类别没出现在类型下拉里：options={g1.get('optionIds')}"
    if '本项目自定义' not in (g1.get('groupLabels') or []):
        return False, f"G1 类型下拉没有“本项目自定义”分组：{g1.get('groupLabels')}"
    if g1.get('savedClass') != cid:
        return False, f"G1 选中类别后 node.planetClass 没落库：{g1}"
    if '机检熔金' not in (g1.get('subLabel') or ''):
        return False, f"G1 卡片没显示类别名：{g1.get('subLabel')!r}"
    if (g1.get('texW'), g1.get('texH')) != (512, 256):
        return False, f"G1 贴图尺寸异常：{g1.get('texW')}x{g1.get('texH')}"
    if (g1.get('magenta') or 0) < 20000:
        return False, (f"G1 球面贴图没换成类别主色（#ff00ff 像素 {g1.get('magenta')} / 131072）"
                       ' —— 下拉选了但贴图没重建？')
    if not (g1.get('manageExists') and g1.get('deleteExists')):
        return False, f"G1 缺类别库删除入口：{g1}"
    if g1.get('afterDeleteTry') != 1:
        return False, f"G1 还有行星在用的类别被删掉了（数据会丢）：{g1}"
    if '在用' not in (g1.get('status') or ''):
        return False, f"G1 删除被拒但没说明原因：{g1.get('status')!r}"

    # G2 存盘 → 关项目 → 重开：类别与选择必须都回来（真实载荷往返，不靠内存）
    ok, g2 = eval_json(cdp, r""" (async () => {
      const app = document.querySelector('#app').__vue_app__;
      const s = app._instance.setupState.store;
      const { useProjectStore } = await import('/src/store/projectStore.js');
      const { planetClassDef } = await import('/src/utils/planetArt.js');
      const ps = useProjectStore(app.config.globalProperties.$pinia);
      const out = { stage: 'g2', want: %s, cid: %s };
      await window.__probe.flushProject();
      out.fileClasses = ((window.__probe.projectFile() || {}).planetClasses || []).map((c) => c.id);
      const closed = await ps.closeProject();
      out.closed = !!(closed && closed.success);
      out.clearedOnClose = (s.planetClasses || []).length;
      const reopened = await ps.openProject(window.__probe.harnessProjectPath);
      out.reopened = !!(reopened && reopened.success);
      out.classesAfter = (s.planetClasses || []).map((c) => ({ id: c.id, label: c.label, base: c.base }));
      out.planetClassAfter = (s.nodes.find((n) => n.id === out.want) || {}).planetClass || null;
      try { out.defAfter = planetClassDef(out.cid).label; } catch (e) { out.defAfter = 'ERR:' + e; }
      return JSON.stringify(out);
    })() """ % (json.dumps(want), json.dumps(cid)), required=None, desc='G2 存盘 / 关项目 / 重开')
    if not ok or not isinstance(g2, dict):
        return False, f'G2 探针失败：{g2}'
    if cid not in (g2.get('fileClasses') or []):
        return False, f"G2 类别没写进项目文件（flush 后磁盘载荷）：{g2}"
    if not g2.get('closed'):
        return False, f"G2 关项目失败：{g2}"
    if g2.get('clearedOnClose') != 0:
        return False, f"G2 关项目后注册表/状态没清（会串到知识库态）：{g2}"
    if not g2.get('reopened'):
        return False, f"G2 重开项目失败：{g2}"
    if [c.get('id') for c in (g2.get('classesAfter') or [])] != [cid]:
        return False, f"G2 重开后类别没回来：{g2}"
    if g2.get('planetClassAfter') != cid:
        return False, f"G2 重开后行星的类型没回来：{g2}"
    if g2.get('defAfter') != '机检熔金':
        return False, f"G2 重开后渲染层注册表认不出这个类别：{g2}"

    # G3 删除语义：在用 → 拒绝；改成内置类型 → 可删；撤销 → 类别与注册表一起回来
    ok, g3 = eval_json(cdp, r""" (async () => {
      const app = document.querySelector('#app').__vue_app__;
      const s = app._instance.setupState.store;
      const { planetClassDef, getPlanetDisc } = await import('/src/utils/planetArt.js');
      const out = { stage: 'g3', want: %s, cid: %s };
      // 2D 圆盘走同一个类别解析口：注册表里有这个类别，圆盘就必须出得来（不是只给 3D 用）
      const disc = getPlanetDisc(out.cid, 48);
      out.disc = { ok: !!(disc && disc.width === 48), w: disc ? disc.width : null };
      const refused = s.removePlanetClass(out.cid);
      out.refused = !!(refused && refused.ok === false);
      out.refusedReason = (refused && refused.reason) || '';
      out.stillThere = (s.planetClasses || []).some((c) => c.id === out.cid);
      s.updateNode(out.want, { planetClass: 'continental' });
      await new Promise((r) => setTimeout(r, 120));
      const removed = s.removePlanetClass(out.cid);
      out.removed = !!(removed && removed.ok === true);
      out.afterRemove = (s.planetClasses || []).length;
      out.defAfterRemoveId = planetClassDef(out.cid).id;
      s.undo();
      await new Promise((r) => setTimeout(r, 120));
      out.afterUndo = (s.planetClasses || []).length;
      out.defAfterUndo = planetClassDef(out.cid).label;
      return JSON.stringify(out);
    })() """ % (json.dumps(want), json.dumps(cid)), required=None, desc='G3 删除语义 / 撤销')
    if not ok or not isinstance(g3, dict):
        return False, f'G3 探针失败：{g3}'
    if not g3.get('refused') or not g3.get('stillThere'):
        return False, f"G3 在用中的类别没被拒绝删除：{g3}"
    if '在用' not in (g3.get('refusedReason') or ''):
        return False, f"G3 拒绝删除但没说原因：{g3}"
    if not g3.get('removed') or g3.get('afterRemove') != 0:
        return False, f"G3 改成内置类型后仍删不掉：{g3}"
    if g3.get('defAfterRemoveId') != 'continental':
        return False, f"G3 删掉后注册表还认那个类别（会画鬼影）：{g3}"
    if g3.get('afterUndo') != 1 or g3.get('defAfterUndo') != '机检熔金':
        return False, f"G3 撤销后类别/注册表没回来：{g3}"

    detail += (' | G: 存类别→下拉→贴图 #ff00ff→存盘重开→在用拒删/撤销恢复'
               f'（magenta={g1.get("magenta")}px）')

    return True, f'单系 3D 主视图：进 system_detail 直接 3D → 渲染 → 离开 6 轮资源每次归零 | {detail}'
