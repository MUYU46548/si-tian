#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单系 3D 观感轮 · 改前/改后同机位对照图（2026-12-31，独立轻量 runner）

与 drill_system3d_ab 同口径，但：
· 假设 **dev server 已在跑**（--dev-port，默认 5180），不自己起/杀（避让并行会话）；
· 独立临时 Edge profile；CDP ws 超时放宽到 60s，并给 navigate 加一次重试；
· 主题 = localStorage('sitian-theme') + 重载；机位 = 组件 exposed.focusBody/zoomTo；
· 改后轮若暴露 setCam，会优先用 setCam('fit|near|far|side')。
用法：python scripts/tests/drill_system3d_ab2.py --tag before
产物：build/system3d-look-20261231/<tag>/*.png
"""
import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.stdout.reconfigure(encoding='utf-8')
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'tests'))
from lib.cdp import CDP, find_page_ws  # noqa: E402

EDGE = os.environ.get('SITIAN_EDGE', r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')


def port_open(port):
    for host in ('127.0.0.1', '::1'):
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})) if False else None:
                pass
        except Exception:
            pass
    import socket
    for fam, addr in ((socket.AF_INET, '127.0.0.1'), (socket.AF_INET6, '::1')):
        try:
            s = socket.socket(fam, socket.SOCK_STREAM)
            s.settimeout(0.5)
            s.connect((addr, port))
            s.close()
            return True
        except Exception:
            pass
    return False


class CDP2(CDP):
    """lib.cdp.CDP 的超时放宽版（首航 vite 冷编译慢，15s 不够）。"""

    def __init__(self, ws_url):
        import websocket
        self.ws = websocket.create_connection(ws_url, timeout=90, suppress_origin=True)
        self.mid = 0
        self.events = []

    def send(self, method, params=None):
        self.mid += 1
        self.ws.send(json.dumps({'id': self.mid, 'method': method, 'params': params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == self.mid:
                if 'error' in msg:
                    raise RuntimeError(f'{method}: {msg["error"]}')
                return msg.get('result', {})
            m = msg.get('method') or ''
            if m in ('Runtime.exceptionThrown', 'Runtime.consoleAPICalled'):
                p = msg.get('params') or {}
                if m == 'Runtime.exceptionThrown':
                    self.events.append('EXC ' + str((p.get('exceptionDetails') or {}).get('text') or '') + ' ' +
                                       str(((p.get('exceptionDetails') or {}).get('exception') or {}).get('description') or '')[:300])
                else:
                    self.events.append(str(p.get('type')) + ' ' + ' '.join(str(a.get('value') or a.get('description') or '')[:200] for a in (p.get('args') or []))[:240])


def s3d(js):
    return """(() => {
      const el = document.querySelector('[data-testid="system-3d"]');
      const inst = el && el.__vueParentComponent;
      const ex = (inst && inst.exposed) || {};
      %s
    })()""" % js


def dismiss_overlay(cdp):
    """关掉首启欢迎弹窗（它是 onMounted 后 1s 延迟弹出的，所以先等再点“跳过”）。"""
    cdp.eval("localStorage.setItem('sitian-first-run-complete','true'); 1")
    time.sleep(1.3)
    cdp.eval("""(() => {
      const skip = Array.from(document.querySelectorAll('.onboarding-overlay button')).find(b => (b.textContent || '').includes('跳过'));
      if (skip) skip.click();
      return 1;
    })()""")
    time.sleep(0.3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tag', default='before')
    ap.add_argument('--dev-port', type=int, default=int(os.environ.get('SITIAN_DEV_PORT', '5180')))
    ap.add_argument('--cdp-port', type=int, default=9347)
    args = ap.parse_args()
    url = f'http://localhost:{args.dev_port}/'
    if not port_open(args.dev_port):
        print('❌ dev server 不在', url)
        return 2
    out = os.path.join(ROOT, 'build', 'system3d-look-20261231', args.tag)
    os.makedirs(out, exist_ok=True)
    profile = os.path.join(tempfile.gettempdir(), f'sitian-ab2-{args.cdp_port}')
    shutil.rmtree(profile, ignore_errors=True)
    os.makedirs(profile, exist_ok=True)
    edge = subprocess.Popen([
        EDGE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
        f'--remote-debugging-port={args.cdp_port}', '--remote-allow-origins=*',
        f'--user-data-dir={profile}', '--no-first-run', '--no-default-browser-check',
        '--disable-sync', '--no-sandbox', 'about:blank',
    ])
    proc = None
    try:
        t0 = time.time()
        while time.time() - t0 < 30 and not port_open(args.cdp_port):
            time.sleep(0.4)
        cdp = CDP2(find_page_ws(args.cdp_port, timeout=30))
        cdp.send('Page.enable')
        cdp.send('Runtime.enable')
        cdp.send('Emulation.setDeviceMetricsOverride',
                 {'width': 1280, 'height': 800, 'deviceScaleFactor': 1, 'mobile': False})
        # 等无头 Edge 的初始 about:blank 目标稳定再导航（太早导航实测会停在 splash）
        time.sleep(2.0)

        def nav():
            try:
                cdp.navigate(url)
            except Exception:
                cdp.navigate(url)
            t = time.time()
            while time.time() - t < 150:
                try:
                    if cdp.eval("!!document.querySelector('.app-layout')"):
                        return True
                except Exception:
                    pass
                time.sleep(1)
            return False

        if not nav():
            print('❌ 应用页没挂载；现场：', str(cdp.eval("document.title + ' | ' + (document.body ? document.body.innerText.slice(0,160) : 'no-body')")))
            print('    href=', cdp.eval("location.href"), 'appHtml=', cdp.eval("(document.querySelector('#app')||{}).innerHTML ? document.querySelector('#app').innerHTML.length : -1"),
                  'mock=', cdp.eval("!!window.__SITIAN_MOCK__"), 'api=', cdp.eval("typeof window.sitianAPI"))
            print('   events=', (getattr(cdp, 'events', []) or [])[-8:])
            return 2
        # 🔴 2027-01-01：localStorage 必须**在真实 origin 上写**（about:blank 是 opaque origin，写了不生效）
        #    否则首启欢迎弹窗（延迟 1s 弹出）会盖在 3D 上，拍出来全是弹窗。
        dismiss_overlay(cdp)
        shots = {}
        for theme in ['dark', 'light']:
            cdp.eval(f"localStorage.setItem('sitian-theme','{theme}'); 1")
            if not nav():
                print('❌ 重载失败', theme)
                return 2
            dismiss_overlay(cdp)
            t = time.time()
            while time.time() - t < 150:
                n = cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.nodes.length")
                if n:
                    break
                time.sleep(0.5)
            else:
                print('❌ 数据没就绪（mock 没进页面？）', theme)
                return 1
            # 启动时的异步装载会把 viewLevel 冲回 world → 反复进单系，
            # 直到连拍两次都在 system_detail 且画布已出现
            enter_js = """(() => {
              const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
              const sys = s.nodes.find(n => n.layer === 'galaxy'
                && s.nodes.some(p => p.layer === 'planet' && p.parentId === n.id));
              if (!sys) return '';
              s.enterSystemDetail(sys);
              return s.viewLevel + ':' + sys.id;
            })()"""
            nav_id = ''
            stable = 0
            t = time.time()
            while time.time() - t < 90:
                if cdp.eval("!!document.querySelector('[data-testid=\"system-3d-canvas\"]')") and \
                   cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.viewLevel === 'system_detail'"):
                    stable += 1
                    if stable >= 2:
                        break
                else:
                    stable = 0
                    nav_id = cdp.eval(enter_js) or nav_id
                time.sleep(0.6)
            if not nav_id or stable < 2:
                print('❌ 进不了单系 3D / canvas 没出现', theme, 'nav_id=', nav_id,
                      'viewLevel=', cdp.eval("document.querySelector('#app').__vue_app__._instance.setupState.store.viewLevel"),
                      'root=', cdp.eval("!!document.querySelector('[data-testid=\"system-3d\"]')"),
                      'errPanel=', cdp.eval("(document.querySelector('[data-testid=\"system-3d-error\"]')||{}).textContent||''"),
                      'events=', (getattr(cdp, 'events', []) or [])[-6:])
                return 1
            time.sleep(3.5)
            cdp.eval(s3d("try { if (ex.paused !== undefined) ex.paused.value = true; } catch (e) {} return 1;"))

            def cam(name, idx):
                if idx:
                    cdp.eval(s3d(f"try {{ ex.setCam && ex.setCam('{name}'); return 1; }} catch(e) {{ return 0; }}"))
                    return True
                if name == 'fit':
                    return True
                if name == 'near':
                    bodies = cdp.eval(s3d("return JSON.stringify(ex.listBodies ? ex.listBodies() : []);"))
                    try:
                        bl = json.loads(bodies)
                        pick = next((b['id'] for b in bl if b['kind'] == 'planet'), bl[0]['id'] if bl else None)
                        if pick:
                            cdp.eval(s3d(f"try {{ ex.focusBody('{pick}'); }} catch(e) {{}} return 1;"))
                            return True
                    except Exception:
                        return False
                    return False
                if name == 'far':
                    cdp.eval(s3d("try { ex.zoomTo(1 / 1.7); } catch (e) {} return 1;"))
                    return True
                if name == 'side':
                    cdp.eval(s3d("try { if (ex.setPitch) ex.setPitch(0.22); } catch (e) {} return 1;"))
                    return True
                return False

            has_setcam = cdp.eval(s3d("return typeof ex.setCam === 'function';"))
            names = ['fit', 'near', 'far'] + (['side'] if has_setcam else [])
            for name in names:
                cam(name, has_setcam)
                time.sleep(0.6)
                cdp.eval(s3d("try { ex.tick && ex.tick(); } catch (e) {} return 1;"))
                time.sleep(0.5)
                res = cdp.send('Page.captureScreenshot', {'format': 'png', 'fromSurface': True, 'captureBeyondViewport': False})
                raw = base64.b64decode(res['data'])
                fn = f'{theme}-{name}.png'
                with open(os.path.join(out, fn), 'wb') as fh:
                    fh.write(raw)
                shots[fn] = len(raw)
                print('  ✅', fn, len(raw), 'B')
            # 观景单击小卡（before=现状大卡片）
            cdp.eval(s3d("cam: { try { ex.setCam && ex.setCam('fit'); } catch(e){} } return 1;".replace('cam:', '')))
            hits = cdp.eval("""(() => {
              const el=document.querySelector('[data-testid="system-3d"]');
              return el ? JSON.stringify(el.getBoundingClientRect()) : '';
            })()""")
        with open(os.path.join(out, 'summary.json'), 'w', encoding='utf-8') as fh:
            json.dump(shots, fh, ensure_ascii=False, indent=1)
        print('OUT:', out)
        return 0
    finally:
        try:
            edge.terminate(); edge.wait(timeout=8)
        except Exception:
            try:
                edge.kill()
            except Exception:
                pass
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
