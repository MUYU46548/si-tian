#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""bisect_layers.py —— 逐图层组显隐二分黑伪影来源（用 shoot 同一浏览器口径）。"""
import base64, io, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from shoot import Quiet, free_port, wait_port, EDGE, W, H  # noqa: E402
import http.server, threading, subprocess, shutil, socket  # noqa: E402
from lib.cdp import CDP, find_page_ws, wait_for, fetch_string  # noqa: E402
from PIL import Image  # noqa: E402
import numpy as np  # noqa: E402

GROUPS = ['none', 'country', 'blocks', 'parcels', 'water', 'roads', 'bridges', 'walls', 'landmarks', 'poi', 'all']
if len(sys.argv) > 3:
    GROUPS = sys.argv[3].split(',')


def count_black(data):
    a = np.asarray(Image.open(io.BytesIO(data)).convert('RGB')).astype(int)
    return int(((a[:, :, 0] == 0) & (a[:, :, 1] == 0) & (a[:, :, 2] == 0)).sum())


def main():
    tag = sys.argv[1] if len(sys.argv) > 1 else 'bisect'
    qs = sys.argv[2] if len(sys.argv) > 2 else 'seed=aurelia&extent=520&srcset=work&tabs=new'
    out = os.path.join(HERE, 'out', tag)
    os.makedirs(out, exist_ok=True)
    h = lambda *a, **kw: Quiet(*a, directory=HERE, **kw)  # noqa: E731
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    cdp_port = free_port()
    prof = os.path.join(out, 'edge-profile-%d' % os.getpid())
    shutil.rmtree(prof, ignore_errors=True); os.makedirs(prof, exist_ok=True)
    edge = subprocess.Popen([
        EDGE, '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--no-sandbox',
        '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
        '--remote-debugging-port=%d' % cdp_port, '--remote-allow-origins=*',
        '--user-data-dir=' + prof, 'about:blank',
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    cdp = None
    try:
        if not wait_port(cdp_port, 40):
            raise RuntimeError('Edge CDP 超时')
        cdp = CDP(find_page_ws(cdp_port, timeout=20, prefer_prefix='http://127.0.0.1'))
        cdp.send('Page.enable'); cdp.send('Runtime.enable')
        cdp.send('Emulation.setDeviceMetricsOverride', {'width': W + 60, 'height': H + 60, 'deviceScaleFactor': 1, 'mobile': False})
        cdp.send('Page.navigate', {'url': 'http://127.0.0.1:%d/index.html?%s' % (port, qs)})
        wait_for(cdp, 'window.__ready === true', timeout=160, desc='ready')
        cdp.eval('window.__tab("new"); window.__fullView()')
        time.sleep(1.5)
        for g in GROUPS:
            if g == 'none':
                cdp.eval('(function(){for (const l of window.__map().getStyle().layers){ if (l.id!=="anc-bg"){ try{window.__map().setLayoutProperty(l.id,"visibility","none")}catch(e){} } } return true;})()')
            elif g == 'all':
                cdp.eval('(function(){for (const l of window.__map().getStyle().layers){ try{window.__map().setLayoutProperty(l.id,"visibility","visible")}catch(e){} } return true;})()')
            elif g.startswith('L:'):
                cdp.eval('(function(){window.__soloLayer(%s); return true;})()' % json.dumps(g[2:].split('|')))
            elif g == 'W:litfill':
                cdp.eval('(function(){window.__soloLayer(["anc-water"]); window.__setWaterFill("#ff00ff"); return true;})()')
            elif g == 'W:polyonly':
                cdp.eval('(function(){window.__waterPolyOnly(); window.__soloLayer(["anc-water"]); window.__setWaterFill(["get","c"]); return true;})()')
            else:
                cdp.eval('(function(){window.__soloGroup(%s); return true;})()' % json.dumps(g))
            cdp.eval('window.__map().triggerRepaint(); true')
            time.sleep(0.9)
            cdp.eval('(function(){window.__capBuf = window.__capture("new"); return window.__capBuf.length;})()')
            url = fetch_string(cdp, 'window.__capBuf.length', lambda i, j: 'window.__capBuf.slice(%d,%d)' % (i, j), chunk=300000, desc=g)
            data = base64.b64decode(url.split(',', 1)[1])
            p = os.path.join(out, 'solo-%s.png' % g)
            open(p, 'wb').write(data)
            print(g, 'pureBlack', count_black(data), flush=True)
    finally:
        if cdp:
            try: cdp.close()
            except Exception: pass
        try:
            subprocess.run(['taskkill', '/PID', str(edge.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        except Exception: pass
        srv.shutdown(); time.sleep(0.4)
        shutil.rmtree(prof, ignore_errors=True)


if __name__ == '__main__':
    main()
