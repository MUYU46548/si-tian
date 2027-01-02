#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 186：单系 3D 主视图的**行星卡片**（原 2D 天体属性面板的继任）

2026-12-26（问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）：2D 单系的 `planet-props-panel`
随 SystemDetailView 退场 → 属性编辑只剩 3D 主视图的行星卡片（System3DView 的 sys3d-card）。

判据（走产品入口）：
  A 2D 属性面板已不在（.system-detail-container / planet-props-panel 都没了）
  B 3D 卡片 = 属性面板继任：点中行星（喂 picked）→ 卡片在、标题带行星名、类型下拉有内置分组、拾色器有当前值
  C 类型下拉 = 内置 + 项目自定义：注入一个项目类别 → 出现在“本项目自定义”分组，选中后 node.planetClass 落库
  D 拾色器真的改了这一颗：改主色 → node.planetColors.base 落库 + **3D 贴图像素**变（读贴图 canvas 洋红像素）
  E 下钻：点“进入行星地图” → viewLevel === 'planet' 且 currentPlanet 是那一颗，3D 主视图卸载
"""
import json
import os
import sys
import time

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:      # noqa: BLE001
    pass

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import eval_json            # noqa: E402
from lib.helpers import ensure_case_state  # noqa: E402

MIN_MAGENTA = 20000   # D：贴图洋红像素下限（131072 像素里，实测远大于此）

ENTER_SYSTEM_JS = r"""(() => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const sys = s.nodes.find((n) => n.layer === 'galaxy'
    && s.nodes.some((p) => p.layer === 'planet' && p.parentId === n.id));
  if (!sys) return JSON.stringify({ ok: false, why: 'no-system-with-planets' });
  s.enterSystemDetail(sys);
  return JSON.stringify({ ok: true, id: sys.id, name: sys.displayName || sys.name, level: s.viewLevel });
})()"""

# 3D 主视图里的行星卡片探针：喂 picked → 读卡片 DOM / 节点数据
PICK_JS = r"""(async () => {
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const planet = s.currentSystemPlanets.find((p) => p.layer === 'planet');
  const root = document.querySelector('[data-testid="system-3d"]');
  const pm = root && root.__vueParentComponent && root.__vueParentComponent.setupState;
  if (!planet || !pm) return JSON.stringify({ ok: false, why: 'setup', planet: !!planet, pm: !!pm });
  window.__pm3d = pm;
  // 2026-12-31 双态壳：编辑卡只在编辑态出现 → 先点“编辑”开关（等 watch 跑完再喂 picked，
  // 否则进入编辑态时清空选中态的 watch 会把刚喂进去的 picked 清掉）
  const eb = document.querySelector('[data-testid="sys3d-edit-toggle"]');
  if (eb && (eb.textContent || '').trim() === '编辑') eb.click();
  await new Promise((r) => setTimeout(r, 180));
  pm.picked = { id: planet.id, name: planet.displayName || planet.name, classId: 'ocean', kind: 'planet' };
  return JSON.stringify({ ok: true, id: planet.id, name: planet.displayName || planet.name });
})()"""


def run(cdp):
    ok, seeded = ensure_case_state(cdp)
    if not ok:
        return False, f'harness 基线项目没打开：{seeded}'

    ok, sysinfo = eval_json(cdp, ENTER_SYSTEM_JS, required=('ok',), desc='进入恒星系')
    if not ok or not sysinfo.get('ok'):
        return False, f'进不了带行星的恒星系：{sysinfo}'
    time.sleep(1.0)

    # ---------- A. 2D 属性面板已随 2D 单系退场 ----------
    ok, a = eval_json(cdp, r"""(() => JSON.stringify({
      threeD: !!document.querySelector('.system-detail-3d-container'),
      twoD: !!document.querySelector('.system-detail-container'),
      props2d: !!document.querySelector('[data-testid="planet-props-panel"]'),
    }))()""", required=None, desc='A 2D 面板不在')
    if not ok or not isinstance(a, dict) or not a.get('threeD'):
        return False, f'3D 主视图壳没挂载：{a}'
    if a.get('twoD') or a.get('props2d'):
        return False, f'2D 单系/2D 属性面板还在（应已随 SystemDetailView 退场）：{a}'

    # ---------- B. 3D 行星卡片 = 属性面板的继任 ----------
    ok, pk = eval_json(cdp, PICK_JS, required=('ok',), desc='喂 picked')
    if not ok or not pk.get('ok'):
        return False, f'喂 picked 失败：{pk}'
    pid, pname = pk['id'], pk['name']
    time.sleep(0.45)
    ok, card = eval_json(cdp, r"""(() => {
      const card = document.querySelector('[data-testid="sys3d-card"]');
      const sel = document.querySelector('[data-testid="sys3d-class"]');
      const base = document.querySelector('[data-testid="sys3d-color-base"]');
      return JSON.stringify({
        card: !!card,
        head: card ? ((card.querySelector('.sys3d-card-head strong') || {}).textContent || '') : '',
        select: !!sel,
        groups: sel ? Array.from(sel.querySelectorAll('optgroup')).map((g) => g.label) : [],
        options: sel ? sel.options.length : 0,
        baseValue: base ? base.value : '',
        drill: !!document.querySelector('[data-testid="sys3d-drill"]'),
      });
    })()""", required=None, desc='读 3D 卡片')
    if not ok or not isinstance(card, dict) or not card.get('card'):
        return False, f'点中行星后没有 3D 卡片：{card}'
    if pname not in (card.get('head') or ''):
        return False, f'卡片标题没有行星名（head={card.get("head")!r} / {pname!r}）'
    if not card.get('select') or '内置类型' not in (card.get('groups') or []):
        return False, f'类型下拉/内置分组不齐：{card}'
    if (card.get('options') or 0) < 18:
        return False, f'内置类型不足 18 项：{card.get("options")}'
    if not (card.get('baseValue') or '').startswith('#'):
        return False, f'拾色器没有当前值：{card}'
    if not card.get('drill'):
        return False, f'卡片缺“进入行星地图”按钮：{card}'

    # ---------- C. 项目自定义类别出现在下拉里，且选中后落库 ----------
    ok, custom = eval_json(cdp, r""" (async () => {
      const pm = window.__pm3d;
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const P = await import('/src/utils/planetArt.js');
      const def = P.customClassFromPalette({ name: '机检3D类', classId: 'ocean' });
      const added = s.addPlanetClass(def);
      await new Promise((r) => setTimeout(r, 220));
      const sel = document.querySelector('[data-testid="sys3d-class"]');
      const opt = sel ? Array.from(sel.options).find((o) => o.value === def.id) : null;
      const groups = sel ? Array.from(sel.querySelectorAll('optgroup')).map((g) => g.label) : [];
      if (sel) {
        sel.value = def.id;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 260));
      const node = s.nodes.find((n) => n.id === %s) || null;
      return JSON.stringify({
        ok: true,
        added: !!(added && added.ok),
        id: def.id,
        label: def.label,
        option: opt ? opt.textContent : null,
        groups,
        nodeClass: node ? (node.planetClass || null) : null,
        classValue: sel ? sel.value : '',
      });
    })() """ % json.dumps(pid), required=None, desc='注入自定义类别并选中')
    if not ok or not custom.get('ok'):
        return False, f'注入/选择自定义类别失败：{custom}'
    if not custom.get('added'):
        return False, f'addPlanetClass 被拒（真项目不该被拒）：{custom}'
    if custom.get('option') != custom.get('label'):
        return False, f'自定义类别没出现在 3D 类型下拉里：{custom}'
    if '本项目自定义' not in (custom.get('groups') or []):
        return False, f'3D 类型下拉没有“本项目自定义”分组：{custom}'
    if custom.get('nodeClass') != custom.get('id'):
        return False, f'3D 选类别后 node.planetClass 没落库：{custom}'
    if custom.get('classValue') != custom.get('id'):
        return False, f'3D 类型下拉显示值与所选项不一致：{custom}'

    # ---------- D. 拾色器：落库 + 3D 贴图像素真的变 ----------
    ok, color = eval_json(cdp, r""" (async () => {
      const pm = window.__pm3d;
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const inp = document.querySelector('[data-testid="sys3d-color-base"]');
      if (!inp) return JSON.stringify({ ok: false, why: 'no-color-input' });
      const read = () => {
        const hit = (pm.pickables || []).find((x) => x.body && x.body.id === %s);
        const img = hit && hit.mat && hit.mat.map && hit.mat.map.image;
        if (!img || typeof img.getContext !== 'function') return -1;
        const g = img.getContext('2d');
        const px = g.getImageData(0, 0, img.width, img.height).data;
        let near = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (Math.abs(px[i] - 255) <= 2 && px[i + 1] <= 2 && Math.abs(px[i + 2] - 255) <= 2) near += 1;
        }
        return near;
      };
      const before = read();
      inp.value = '#ff00ff';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 420));
      const after = read();
      const node = s.nodes.find((n) => n.id === %s) || null;
      return JSON.stringify({
        ok: true,
        before,
        after,
        shown: inp.value,
        colors: node ? (node.planetColors || null) : null,
      });
    })() """ % (json.dumps(pid), json.dumps(pid)), required=None, desc='改色 + 贴图像素')
    if not ok or not color.get('ok'):
        return False, f'改色探针失败：{color}'
    if (color.get('colors') or {}).get('base') != '#ff00ff':
        return False, f'改色没写进 node.planetColors：{color}'
    if color.get('shown') != '#ff00ff':
        return False, f'拾色器显示值没跟着变：{color}'
    if (color.get('after') or 0) < MIN_MAGENTA:
        return False, (f'3D 贴图没跟着变：洋红像素 {color.get("before")} → {color.get("after")}'
                       f'（要求 ≥{MIN_MAGENTA}）')

    # ---------- E. 下钻：进入行星地图 ----------
    ok, nav = eval_json(cdp, r""" (async () => {
      const go = document.querySelector('[data-testid="sys3d-drill"]');
      if (!go) return JSON.stringify({ ok: false, why: 'no-go-button' });
      go.click();
      await new Promise((r) => setTimeout(r, 650));
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      return JSON.stringify({
        ok: true,
        level: s.viewLevel,
        planet: s.currentPlanet ? s.currentPlanet.id : null,
        detailGone: !document.querySelector('.system-detail-3d-container'),
      });
    })() """, required=None, desc='点进入行星地图')
    if not ok or not nav.get('ok'):
        return False, f'卡片里点不到“进入行星地图”：{nav}'
    if nav.get('level') != 'planet' or nav.get('planet') != pid:
        return False, f'“进入行星地图”没导航到那一颗：{nav}'
    if not nav.get('detailGone'):
        return False, f'进入行星地图后 3D 主视图没卸载：{nav}'

    detail = json.dumps({
        'planet': pid,
        'custom': custom.get('label'),
        'magenta': [color.get('before'), color.get('after')],
        'groups': card.get('groups'),
    }, ensure_ascii=False)
    return True, ('3D 主视图行星卡片：picked → 类型（内置+自定义）/ 拾色器 → 落库且贴图像素变化 → '
                  f'进入行星地图 | {detail}')
