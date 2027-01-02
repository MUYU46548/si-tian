#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单系 3D 观感轮：改前/改后同机位对照图（2026-12-31）

走产品自己的入口（同 drill_system3d_look / test_163）：mock → Vite → Edge →
store.enterSystemDetail → 3D 挂载。机位用组件暴露的 zoomTo/focusBody（改后轮新增 setCam）。
暗/亮主题 = localStorage('sitian-theme') + 刷新。
产物：build/system3d-look-20261231/before/*.png（tag 由 --tag 给，默认 before）
用法：
  SITIAN_DEV_PORT=5201 SITIAN_CDP_PORT=9341 python scripts/tests/drill_system3d_ab.py --tag before
"""
import base64
import json
import os
import sys
import time

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'tests'))

import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, wait_for, find_page_ws               # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402

TAG = 'before'
for i, a in enumerate(sys.argv):
    if a == '--tag' and i + 1 < len(sys.argv):
        TAG = sys.argv[i + 1]
OUT_DIR = os.path.join(ROOT, 'build', 'system3d-look-20261231', TAG)
ROOT_SEL = '[data-testid="system-3d"]'
CANVAS_SEL = '[data-testid="system-3d-canvas"]'


def s3d(js_body):
    return """(() => {
      const el = document.querySelector('%s');
      const inst = el && el.__vueParentComponent;
      const ex = (inst && inst.exposed) || {};
      %s
    })()""" % (ROOT_SEL, js_body)


def shoot(cdp, name, wait_ms=520):
    cdp.eval(s3d("try { if (ex.tick) ex.tick(); } catch (e) {} return 1;"))
    time.sleep(wait_ms / 1000.0)
    res = cdp.send('Page.captureScreenshot', {'format': 'png', 'fromSurface': True, 'captureBeyondViewport': False})
    data = res.get('data')
    if not data:
        print('  ❌', name, 'no data')
        return None
    path = os.path.join(OUT_DIR, f'{name}.png')
    with open(path, 'wb') as fh:
        fh.write(base64.b64decode(data))
    print('  ✅', name, os.path.getsize(path), 'B')
    return path


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    handles = []
    ok = True
    try:
        rt.setup_mock()
        rt.free_port(rt.DEV_PORT)
        rt.free_port(rt.CDP_PORT)
        _dev_cmd = ['cmd', '/c', 'npm', 'run', 'dev'] if os.name == 'nt' else ['npm', 'run', 'dev']
        dev = rt.subprocess.Popen(_dev_cmd, cwd=rt.ROOT,
                                  stdout=rt.subprocess.DEVNULL, stderr=rt.subprocess.DEVNULL,
                                  creationflags=rt._NO_WINDOW)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT):
            print('❌ dev server 没起来')
            return 2
        # 独立 profile：并行会话的 .test-edge-profile 单实例锁会把我们的 CDP 端口让给“别人家的浏览器”
        import tempfile
        profile = os.path.join(tempfile.gettempdir(), f'sitian-ab-edge-{rt.CDP_PORT}')
        edge = rt.subprocess.Popen([
            rt.EDGE_EXE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
            '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
            f'--user-data-dir={profile}', '--no-first-run', '--no-default-browser-check',
            '--disable-sync', '--no-sandbox', 'about:blank',
        ], creationflags=rt._NO_WINDOW)
        handles.append(rt.ProcessHandle(edge, 'edge'))
        if not rt.wait_port(rt.CDP_PORT):
            print('❌ Edge CDP 没起来')
            return 2
        import shutil as _sh
        cdp = CDP(find_page_ws(rt.CDP_PORT))
        rt._boot_page(cdp)
        for theme in ['dark', 'light']:
            cdp.eval(f"localStorage.setItem('sitian-theme','{theme}'); 1")
            cdp.navigate()
            rt._boot_page(cdp)
            nav = cdp.eval("""(() => {
              const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
              const sys = s.nodes.find(n => n.layer === 'galaxy'
                && s.nodes.some(p => p.layer === 'planet' && p.parentId === n.id));
              if (!sys) return 'no-system';
              s.enterSystemDetail(sys);
              return sys.id;
            })()""")
            print('进入系统', nav, theme)
            wait_for(cdp, f"!!document.querySelector('{CANVAS_SEL}')", timeout=30, desc='3D canvas')
            time.sleep(3.2)
            cdp.eval(s3d("try { if (ex.paused !== undefined) ex.paused.value = true; } catch (e) {} return 1;"))
            time.sleep(0.4)
            shoot(cdp, f'{theme}-view-fit')
            bodies = cdp.eval(s3d("return JSON.stringify(ex.listBodies ? ex.listBodies() : []);"))
            try:
                bl = json.loads(bodies)
                pick = next((b['id'] for b in bl if b['kind'] == 'planet'), (bl[0]['id'] if bl else None))
            except Exception:
                pick = None
            if pick:
                cdp.eval(s3d(f"try {{ ex.focusBody('{pick}'); }} catch(e) {{}} return 1;"))
                time.sleep(0.5)
                shoot(cdp, f'{theme}-view-near')
            cdp.eval(s3d("try { ex.zoomTo(1 / 1.6); } catch (e) {} return 1;"))
            time.sleep(0.4)
            shoot(cdp, f'{theme}-view-far')
        # console errors 汇总（尽力读，不作硬闸）
        print('OUT:', OUT_DIR)
        return 0 if ok else 1
    finally:
        try:
            rt.free_port(rt.DEV_PORT)
            rt.free_port(rt.CDP_PORT)
        except Exception:
            pass
        for h in handles:
            try:
                h.stop()
            except Exception:
                pass
        try:
            import shutil as _sh
            _sh.rmtree(profile, ignore_errors=True)
        except Exception:
            pass
        try:
            rt.teardown_mock()
        except Exception:
            pass


if __name__ == '__main__':
    sys.exit(main())
