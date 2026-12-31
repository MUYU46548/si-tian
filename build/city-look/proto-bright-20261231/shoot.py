#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""proto shoot —— 隔离原型出图 + 纯黑/近黑机检（古城 Bright 原型 · 2026-12-31）。

用法:
  python shoot.py --seed aurelia --extent 520 --srcset base --tag repro-aurelia
  python shoot.py --seed aurelia --extent 520 --srcset work --tag proto-aurelia --tabs modern,old,new
产出 out/<tag>/：
  <tab>-full.png            CDP 视口截图（含双层合成，贴近产品真机口径）
  <tab>-full-bake.png       canvas.toDataURL 烘焙截图（导出链口径）
  <tab>-z<1..4>.png         4 个锚点 3 倍放大视口截图
  anchors.json counts.json metrics.json
"""
import argparse, base64, http.server, io, json, os, shutil, socket, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'tests'))
from lib.cdp import CDP, find_page_ws, wait_for, fetch_string  # noqa: E402
from PIL import Image  # noqa: E402
import numpy as np  # noqa: E402

EDGE = os.environ.get('SITIAN_EDGE_EXE', r'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
W, H = 1400, 950


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def wait_port(port, timeout=40):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            s = socket.create_connection(('127.0.0.1', port), timeout=1); s.close(); return True
        except Exception:
            time.sleep(0.25)
    return False


RECT = None
DSF = 1


def save_shot(cdp, path, clip=None):
    params = {'format': 'png'}
    shot = cdp.send('Page.captureScreenshot', params)
    data = base64.b64decode(shot['data'])
    if RECT:
        img = Image.open(io.BytesIO(data)).convert('RGB')
        rx, ry = int(RECT['x'] * DSF), int(RECT['y'] * DSF)
        img = img.crop((rx, ry, rx + int(W * DSF), ry + int(H * DSF)))
        buf = io.BytesIO(); img.save(buf, format='PNG'); data = buf.getvalue()
    open(path, 'wb').write(data)
    return data


def save_bake(cdp, tab, path):
    expr = "window.__capture(%s)" % json.dumps(tab)
    n = cdp.eval(expr + ".length")
    url = fetch_string(cdp, "%s.length" % expr, lambda i, j: "%s.slice(%d,%d)" % (expr, i, j), chunk=300000, desc='bake-' + tab)
    data = base64.b64decode(url.split(',', 1)[1])
    open(path, 'wb').write(data)
    return len(data)


def black_stats(path):
    a = np.asarray(Image.open(path).convert('RGB')).astype(int)
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    pure = int(((r == 0) & (g == 0) & (b == 0)).sum())
    all25 = int(((r < 25) & (g < 25) & (b < 25)).sum())
    lum = r * 0.299 + g * 0.587 + b * 0.114
    near16 = int((lum < 16).sum())
    return {'pureBlack': pure, 'allLt25': all25, 'nearBlackLum16': near16, 'w': a.shape[1], 'h': a.shape[0]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', default='aurelia')
    ap.add_argument('--extent', type=float, default=520)
    ap.add_argument('--roadsep', type=float, default=60)
    ap.add_argument('--pop', type=float, default=1)
    ap.add_argument('--era', default='stone')
    ap.add_argument('--srcset', default='work', choices=['base', 'work'])
    ap.add_argument('--anc', default='', choices=['', 'base', 'work'])
    ap.add_argument('--tabs', default='modern,old,new')
    ap.add_argument('--tag', required=True)
    ap.add_argument('--gl', default='swiftshader', choices=['swiftshader', 'd3d11', 'default'])
    ap.add_argument('--dpr', type=float, default=1)
    args = ap.parse_args()
    global RECT, DSF
    DSF = args.dpr
    tabs = args.tabs.split(',')
    out = os.path.join(HERE, 'out', args.tag)
    os.makedirs(out, exist_ok=True)

    h = lambda *a, **kw: Quiet(*a, directory=HERE, **kw)  # noqa: E731
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    cdp_port = free_port()
    prof = os.path.join(out, 'edge-profile')
    shutil.rmtree(prof, ignore_errors=True)
    os.makedirs(prof, exist_ok=True)
    glflags = {'swiftshader': ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
               'd3d11': ['--use-angle=d3d11', '--enable-gpu-rasterization'],
               'default': []}[args.gl]
    edge = subprocess.Popen([
        EDGE, '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--no-sandbox',
        '--ignore-gpu-blocklist',
    ] + glflags + [
        '--remote-debugging-port=%d' % cdp_port, '--remote-allow-origins=*',
        '--user-data-dir=' + prof, 'about:blank',
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    cdp = None
    metrics = {}
    try:
        if not wait_port(cdp_port, 40):
            raise RuntimeError('Edge CDP 启动超时')
        ws = find_page_ws(cdp_port, timeout=20, prefer_prefix='http://127.0.0.1')
        cdp = CDP(ws)
        cdp.send('Page.enable'); cdp.send('Runtime.enable')
        cdp.send('Emulation.setDeviceMetricsOverride', {'width': int(W + 60), 'height': int(H + 60), 'deviceScaleFactor': args.dpr, 'mobile': False})
        qs = 'seed=%s&extent=%g&roadSep=%g&pop=%g&era=%s&srcset=%s&dpr=%g' % (args.seed, args.extent, args.roadsep, args.pop, args.era, args.srcset, args.dpr)
        if args.anc:
            qs += '&anc=' + args.anc
        cdp.send('Page.navigate', {'url': 'http://127.0.0.1:%d/index.html?%s' % (port, qs)})
        wait_for(cdp, 'window.__ready === true', timeout=160, desc='proto ready')
        err = cdp.eval('window.__err || ""')
        if err:
            print('PAGE-ERR:', str(err)[:600])
        RECT = json.loads(cdp.eval("JSON.stringify(document.getElementById('stage').getBoundingClientRect())"))
        json.dump(cdp.eval('JSON.parse(JSON.stringify(window.__counts()))'), open(os.path.join(out, 'counts.json'), 'w'), ensure_ascii=False, indent=1)
        anchors = json.loads(cdp.eval('JSON.stringify(window.__anchors())'))
        json.dump(anchors, open(os.path.join(out, 'anchors.json'), 'w'), ensure_ascii=False, indent=1)
        base_zoom = cdp.eval('window.__getCam().zoom')
        for t in tabs:
            cdp.eval('window.__tab(%s); window.__fullView()' % json.dumps(t))
            time.sleep(1.2)
            p = os.path.join(out, '%s-full.png' % t)
            save_shot(cdp, p)
            metrics['%s.full.viewport' % t] = black_stats(p)
            try:
                save_bake(cdp, t, os.path.join(out, '%s-full-bake.png' % t))
                metrics['%s.full.bake' % t] = black_stats(os.path.join(out, '%s-full-bake.png' % t))
            except Exception as e:
                metrics['%s.full.bake' % t] = {'error': str(e)[:200]}
            for i, anc in enumerate(anchors[:4]):
                cdp.eval('window.__tab(%s)' % json.dumps(t))
                cdp.eval('window.__setCam(%s)' % json.dumps({'lng': anc['lng'], 'lat': anc['lat'], 'zoom': base_zoom, 'scale': 3}))
                time.sleep(0.9)
                p = os.path.join(out, '%s-z%d.png' % (t, i + 1))
                save_shot(cdp, p)
                metrics['%s.z%d' % (t, i + 1)] = black_stats(p)
        metrics['_baseZoom'] = base_zoom
        metrics['_params'] = vars(args)
        json.dump(metrics, open(os.path.join(out, 'metrics.json'), 'w'), ensure_ascii=False, indent=1)
        print('== metrics ==')
        for k, v in metrics.items():
            if isinstance(v, dict) and 'pureBlack' in v:
                print('%-22s pureBlack=%-6d allLt25=%-6d near16=%d' % (k, v['pureBlack'], v['allLt25'], v['nearBlackLum16']))
    finally:
        if cdp:
            try: cdp.close()
            except Exception: pass
        try:
            subprocess.run(['taskkill', '/PID', str(edge.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        except Exception:
            pass
        srv.shutdown()
        time.sleep(0.4)
        shutil.rmtree(prof, ignore_errors=True)


if __name__ == '__main__':
    main()
