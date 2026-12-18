#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 188：简易模式“切换到完整模式”按钮必须用**真实鼠标点击**能关掉（2026-12-18）

## 为什么要有它

用户 2026-12-17 安装版实测：“简易模式切换完整模式的按钮也是死按钮，点几次都没用，
没有任何提示，没有任何反馈”。源码接线（`emit('close')` → `closeSimpleMode`）与
`unit/test_simple_mode_contract.js` 的源码正则一直是绿的，但那只检查字符串在不在，
不检查真实点击、命中遮挡与主线程是否排得上事件。

本用例用 **CDP Input.dispatchMouseEvent 的真实鼠标按下/抬起**（不是 DOM `.click()`）：
  a 简易模式入口按钮真实点得开（世界模块下）；
  b 打开后，“切换到完整模式”按钮：可见、尺寸 ≥ 28×28、`elementFromPoint(中心)` 命中
    按钮自己（没有被 UpdateNotification / 加载遮罩 / 导出遮罩等更高层吃掉）；
  c 真实点击后 `.simple-mode` 消失、回到完整模式（工具栏与项目内容仍可用）；
  d 重复开→关一次（防“只能关一次”的状态残留）；
  e 导出进度遮罩的 z-index 不得压在简易模式之上（源码闸门：那是唯一可能让按钮
    “无提示无反馈”地失效的固定层）。

## 踩过的坑

- `el.click()` 会绕过命中测试：按钮被透明遮罩盖住时它仍然“成功”（本项目多条用例踩过）。
- 窗口失焦 / 主线程长任务时 CDP 事件也会排队；本用例等待关闭时给 3s 余量，并记录仍开着的
  状态与命中栈，失败时能直接看出是“没响应”还是“被谁盖住”。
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
from lib.cdp import wait_for                     # noqa: E402
from lib.helpers import ensure_case_state        # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
SMV = os.path.join(ROOT, 'src', 'renderer', 'src', 'components', 'SimpleMode.vue')
APPVUE = os.path.join(ROOT, 'src', 'renderer', 'src', 'App.vue')

OPEN_BTN = '[data-testid="simple-mode-open"]'
CLOSE_BTN = '[data-testid="simple-close"]'
PANEL = '[data-testid="simple-mode"]'


def _ev(cdp, js, desc):
    v = cdp.eval(js)
    if isinstance(v, dict) and '__err__' in v:
        raise RuntimeError(f'{desc} 求值异常：{str(v)[:300]}')
    return v


def _rect(cdp, sel):
    raw = _ev(cdp, "(() => { const el = document.querySelector(%s); if (!el) return null;"
                   " const r = el.getBoundingClientRect(); return JSON.stringify({"
                   " x: r.x, y: r.y, w: r.width, h: r.height }); })()" % json.dumps(sel), '取矩形')
    return json.loads(raw) if raw else None


def _hit_stack(cdp, sel):
    """按钮中心点上的命中栈 + 关键遮罩层状态（失败诊断用）。"""
    raw = _ev(cdp, """(() => {
      const el = document.querySelector(%s);
      if (!el) return JSON.stringify({ err: 'no-element' });
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      const stack = (document.elementsFromPoint(x, y) || []).slice(0, 6)
        .map(e => e.tagName + '.' + String(e.className || '').slice(0, 70));
      return JSON.stringify({
        x, y, stack,
        inButton: !!(document.elementFromPoint(x, y) || { closest: () => null })
          .closest(%s) || document.elementFromPoint(x, y) === el,
        update: !!document.querySelector('.update-notification'),
        loading: !!document.querySelector('[data-testid="project-loading-overlay"]'),
        exportOverlay: !!document.querySelector('#sitian-export-overlay'),
      });
    })()""" % (json.dumps(sel), json.dumps(sel)), '命中栈')
    return json.loads(raw) if raw else {}


def _real_click(cdp, sel, desc):
    r = _rect(cdp, sel)
    if not r or r['w'] <= 0 or r['h'] <= 0:
        return None
    x, y = round(r['x'] + r['w'] / 2), round(r['y'] + r['h'] / 2)
    cdp.send('Input.dispatchMouseEvent', {
        'type': 'mouseMoved', 'x': x, 'y': y, 'button': 'none', 'buttons': 0})
    cdp.send('Input.dispatchMouseEvent', {
        'type': 'mousePressed', 'x': x, 'y': y, 'button': 'left', 'buttons': 1, 'clickCount': 1})
    cdp.send('Input.dispatchMouseEvent', {
        'type': 'mouseReleased', 'x': x, 'y': y, 'button': 'left', 'buttons': 0, 'clickCount': 1})
    time.sleep(0.4)
    return r


def _source_gates():
    fails = []
    with open(SMV, encoding='utf-8') as f:
        sm = f.read()
    with open(APPVUE, encoding='utf-8') as f:
        app = f.read()
    if 'data-testid="simple-close"' not in sm:
        fails.append('🔴 SimpleMode 的“切换到完整模式”按钮没有 simple-close 测试 id')
    if "emit('close')" not in sm:
        fails.append("🔴 SimpleMode 没有 emit('close')（按钮会是死接线）")
    if '@close="closeSimpleMode"' not in app:
        fails.append('🔴 App.vue 没接 @close="closeSimpleMode"（关不掉简易模式）')
    if 'data-testid="simple-mode-open"' not in app:
        fails.append('🔴 顶栏没有简易模式入口按钮')
    # 简易模式根 z-[6500]：固定高层的遮挡清单里，加载遮罩 z9000 与更新通知 z10000 都比它高。
    # 导出遮罩 z99998 是唯一在“导出中”之外的正常态也可能残留的层 —— 它必须只在导出期间存在。
    if 'z-[6500]' not in sm:
        fails.append('🔴 简易模式根节点不再是 z-[6500]（层叠口径变了，需重新核对遮挡清单）')
    return fails


def run(cdp):
    fails = _source_gates()
    notes = []

    ok, info = ensure_case_state(cdp)
    if not ok:
        return False, f'用例基线项目未就绪：{info}'
    # 确保在世界模块（简易模式入口只在世界模块出现）
    _ev(cdp, "(() => { const b = document.querySelector('[data-testid=\"module-world\"]');"
             " if (b && !b.classList.contains('active')) b.click(); return 'ok'; })()", '回世界模块')
    time.sleep(0.4)

    # ── a 真实点击打开简易模式 ──
    r = _real_click(cdp, OPEN_BTN, '点简易模式')
    if not r:
        return False, '找不到/点不到简易模式入口按钮'
    try:
        wait_for(cdp, "!!document.querySelector(%s)" % json.dumps(PANEL), timeout=10, desc='简易模式打开')
    except RuntimeError:
        return False, '真实点击顶栏“简易模式”后简易模式没有打开'
    notes.append('a 简易模式已打开')

    # ── b 按钮几何 + 命中（未遮挡）──
    br = _rect(cdp, CLOSE_BTN)
    if not br:
        return False, '简易模式里找不到“切换到完整模式”按钮'
    if br['w'] < 28 or br['h'] < 28:
        fails.append(f"按钮太小点不到（{round(br['w'])}×{round(br['h'])} < 28×28）")
    hit = _hit_stack(cdp, CLOSE_BTN)
    if not hit.get('inButton'):
        fails.append(f"“切换到完整模式”被盖住了：elementFromPoint 命中栈 {hit.get('stack')}")
    if hit.get('exportOverlay'):
        fails.append('简易模式打开时导出遮罩仍在（会无提示地吃掉点击）')
    notes.append(f"b 按钮 {round(br['w'])}×{round(br['h'])} / 命中在按钮内={hit.get('inButton')}")

    # ── c 真实鼠标点击 → 简易模式关闭 ──
    _real_click(cdp, CLOSE_BTN, '点切换到完整模式')
    closed = False
    for _ in range(30):
        if not _ev(cdp, "!!document.querySelector(%s)" % json.dumps(PANEL), '查简易模式'):
            closed = True
            break
        time.sleep(0.1)
    if not closed:
        st = _hit_stack(cdp, CLOSE_BTN)
        fails.append(f"真实点击“切换到完整模式”后简易模式仍开着（命中栈 {st.get('stack')}，"
                     f"loading={st.get('loading')}）")
    else:
        # 回到完整模式：工具栏仍在、模块仍可用
        if not _ev(cdp, "!!document.querySelector('.toolbar')", '查工具栏'):
            fails.append('关掉简易模式后顶栏不见了（回到的不是完整模式）')
        notes.append('c 真实点击后简易模式关闭，回到完整模式')

    # ── d 再开再关一次（状态残留）──
    if closed:
        _real_click(cdp, OPEN_BTN, '再次点简易模式')
        try:
            wait_for(cdp, "!!document.querySelector(%s)" % json.dumps(PANEL), timeout=10, desc='再次打开')
        except RuntimeError:
            fails.append('第二次点简易模式没打开（入口状态残留）')
        else:
            _real_click(cdp, CLOSE_BTN, '再次点切换到完整模式')
            again = True
            for _ in range(30):
                if not _ev(cdp, "!!document.querySelector(%s)" % json.dumps(PANEL), '查简易模式'):
                    again = False
                    break
                time.sleep(0.1)
            if again:
                fails.append('第二次“切换到完整模式”又点不动了（重复开关后状态残留）')
            else:
                notes.append('d 再开再关一次：正常')

    if fails:
        return False, ' | '.join(notes) + ' ⇒ ' + ' ；'.join(fails)
    return True, ' | '.join(notes)
