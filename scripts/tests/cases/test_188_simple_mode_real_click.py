#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 188：简易模式 = 直接进地图画布 + “切回完整模式”真实鼠标点击能关（2027-01-02 纠偏版）

## 为什么要有它

- 2026-12-17 用户安装版实测：“简易模式切换完整模式的按钮也是死按钮，点几次都没用，
  没有任何提示，没有任何反馈”。源码接线与 `unit/test_simple_mode_contract.js` 一直是绿的，
  但那只检查字符串在不在，不检查真实点击、命中遮挡与主线程是否排得上事件。
- 2027-01-02 用户纠偏：“这个简易模式根本他妈不是我要的东西。不画行星不用考虑各种星球，
  进去直接从行星地图开始画。” → 简易模式不再弹四步向导：有项目且有剧本时，点「简易模式」
  当场挂地图画布（ScenarioMap），顶栏只留「切回完整模式」；模块页签隐藏。

本用例用 **CDP Input.dispatchMouseEvent 的真实鼠标按下/抬起**（不是 DOM `.click()`）：
  a 在世界模块真实点击「简易模式」→ 直接出现地图画布（`.scenario-map-container`），
    不出现四步向导面板（`[data-testid="simple-mode"]`）；
  b 简易模式期间模块页签（世界观 / 历史剧本）隐藏，「切回完整模式」（simple-exit）在顶栏
    可见、尺寸 ≥ 28×28、`elementFromPoint(中心)` 命中按钮自己；
  c 真实点击后地图画布卸下、模块页签回来、顶栏与项目内容仍可用；
  d 重复开→关一次（防“只能关一次”的状态残留）；
  e 源码闸门：入口 / 出口接线、简易模式期间模块页签隐藏、无四步向导残留。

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
EXIT_BTN = '[data-testid="simple-exit"]'
PANEL = '[data-testid="simple-mode"]'
MAP = '.scenario-map-container'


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


def _in_simple(cdp):
    """现在在简易模式吗？= 顶栏出口在 且 模块页签不在。"""
    return bool(_ev(cdp, "(() => { return !!document.querySelector(%s)"
                         " && !document.querySelector('[data-testid=\"module-switch\"]'); })()"
                         % json.dumps(EXIT_BTN), '查简易模式状态'))


def _source_gates():
    fails = []
    with open(SMV, encoding='utf-8') as f:
        sm = f.read()
    with open(APPVUE, encoding='utf-8') as f:
        app = f.read()
    if 'data-testid="simple-close"' not in sm:
        fails.append('🔴 SimpleMode 起步门的“切回完整模式”按钮没有 simple-close 测试 id')
    if "emit('close')" not in sm:
        fails.append("🔴 SimpleMode 没有 emit('close')（按钮会是死接线）")
    if "emit('ready')" not in sm:
        fails.append("🔴 SimpleMode 没有 emit('ready')（起步门完成后交不回地图画布）")
    if 'data-testid="simple-step-3"' in sm or 'data-testid="simple-step-4"' in sm:
        fails.append('🔴 四步向导（step-3 / step-4）又回来了')
    if '@close="closeSimpleMode"' not in app:
        fails.append('🔴 App.vue 没接 @close="closeSimpleMode"（关不掉简易模式）')
    if 'data-testid="simple-mode-open"' not in app:
        fails.append('🔴 顶栏没有简易模式入口按钮')
    if 'data-testid="simple-exit"' not in app:
        fails.append('🔴 顶栏没有简易模式“切回完整模式”出口（simple-exit）')
    if 'v-if="!simpleActive"' not in app:
        fails.append('🔴 简易模式期间模块页签没有隐藏（v-if="!simpleActive"）')
    if 'enterSimpleMap' not in app:
        fails.append('🔴 简易模式入口没有直接进地图（enterSimpleMap）')
    if 'z-[6500]' not in sm:
        fails.append('🔴 起步门根节点不再是 z-[6500]（层叠口径变了，需重新核对遮挡清单）')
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

    # ── a 真实点击「简易模式」→ 直接进地图画布，不弹四步向导 ──
    r = _real_click(cdp, OPEN_BTN, '点简易模式')
    if not r:
        return False, '找不到/点不到简易模式入口按钮'
    try:
        wait_for(cdp, "!!document.querySelector(%s)" % json.dumps(MAP), timeout=10, desc='地图画布挂载')
    except RuntimeError:
        return False, '真实点击顶栏“简易模式”后没有直接挂地图画布'
    panel = _ev(cdp, "!!document.querySelector(%s)" % json.dumps(PANEL), '查四步向导')
    if panel:
        fails.append('点简易模式后仍弹出了四步向导面板（应直接进地图画布）')
    notes.append('a 真实点击简易模式后直接挂地图画布（无向导面板）')

    # ── b 出口按钮几何 + 命中（未遮挡）；模块页签隐藏 ──
    if not _in_simple(cdp):
        fails.append('简易模式状态不对：顶栏缺 simple-exit 或模块页签未隐藏')
    br = _rect(cdp, EXIT_BTN)
    if not br:
        return False, '简易模式里找不到“切回完整模式”按钮'
    if br['w'] < 28 or br['h'] < 28:
        fails.append(f"按钮太小点不到（{round(br['w'])}×{round(br['h'])} < 28×28）")
    hit = _hit_stack(cdp, EXIT_BTN)
    if not hit.get('inButton'):
        fails.append(f"“切回完整模式”被盖住了：elementFromPoint 命中栈 {hit.get('stack')}")
    if hit.get('exportOverlay'):
        fails.append('简易模式打开时导出遮罩仍在（会无提示地吃掉点击）')
    notes.append(f"b 按钮 {round(br['w'])}×{round(br['h'])} / 命中在按钮内={hit.get('inButton')}")

    # ── c 真实鼠标点击 → 退出简易模式，回完整模式 ──
    _real_click(cdp, EXIT_BTN, '点切回完整模式')
    closed = False
    for _ in range(30):
        if not _in_simple(cdp):
            closed = True
            break
        time.sleep(0.1)
    if not closed:
        st = _hit_stack(cdp, EXIT_BTN)
        fails.append(f"真实点击“切回完整模式”后仍在简易模式（命中栈 {st.get('stack')}，"
                     f"loading={st.get('loading')}）")
    else:
        if not _ev(cdp, "!!document.querySelector('.toolbar')", '查工具栏'):
            fails.append('切回完整模式后顶栏不见了')
        if _ev(cdp, "!!document.querySelector(%s)" % json.dumps(MAP), '查地图画布'):
            fails.append('切回完整模式后地图画布仍盖在上面（应卸下）')
        notes.append('c 真实点击后简易模式关闭，回到完整模式')

    # ── d 再开再关一次（状态残留）──
    if closed:
        _real_click(cdp, OPEN_BTN, '再次点简易模式')
        try:
            wait_for(cdp, "!!document.querySelector(%s)" % json.dumps(MAP), timeout=10, desc='再次进地图')
        except RuntimeError:
            fails.append('第二次点简易模式没进地图（入口状态残留）')
        else:
            _real_click(cdp, EXIT_BTN, '再次点切回完整模式')
            again = True
            for _ in range(30):
                if not _in_simple(cdp):
                    again = False
                    break
                time.sleep(0.1)
            if again:
                fails.append('第二次“切回完整模式”又点不动了（重复开关后状态残留）')
            else:
                notes.append('d 再开再关一次：正常')

    if fails:
        return False, ' | '.join(notes) + ' ⇒ ' + ' ；'.join(fails)
    return True, ' | '.join(notes)
