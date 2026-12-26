#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""城市底稿观感检查工具（全图 + 4 处局部放大 + 结构指标）

新验收口径（2026-12-26）：
  - 不再拿“像旧原型像素”当观感目标；改成结构指标 + 整图/局部放大图人工挑刺。
  - 结构指标由 city_look_metrics.mjs 算（路网密度/交叉口间距、街区尺度/长宽比、建筑覆盖率、
    绿地水体占比、断头路比例、道路弯曲度、片区肌理朝向离散度）。
  - 出图：paintCity 全图 1280×1280 + 4 处 3 倍放大（默认：城心、江西岸、北门/城墙、东南片区）。

用法：
  python scripts/tests/tools/city_look.py --seed aurelia --extent 520 --tag aurelia
产物：build/city-look/<tag>/{full.png,zoom1..4.png,metrics.json,city-doc.json}
"""
import argparse
import base64
import http.server
import json
import os
import socket
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
ROOT = os.path.dirname(os.path.dirname(TESTS))
sys.path.insert(0, TESTS)
from lib.cdp import CDP, find_page_ws, wait_for  # noqa: E402

EDGE = os.environ.get('SITIAN_EDGE_EXE', r'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
OUT_BASE = os.path.join(ROOT, 'build', 'city-look')


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    h = lambda *a, **kw: QuietHandler(*a, directory=ROOT, **kw)  # noqa: E731
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def wait_port(port, timeout=40):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            s = socket.create_connection(('127.0.0.1', port), timeout=1)
            s.close()
            return True
        except Exception:
            time.sleep(0.25)
    return False


def fetch_data_url(cdp, expr='window.__full'):
    n = cdp.eval(expr + '.length')
    if not isinstance(n, int) or n <= 0:
        raise RuntimeError('dataURL 为空：%r' % (n,))
    parts = []
    step = 250000
    for i in range(0, n, step):
        parts.append(cdp.eval('%s.slice(%d, %d)' % (expr, i, min(n, i + step))))
    s = ''.join(parts)
    if ',' in s[:80]:
        s = s.split(',', 1)[1]
    return base64.b64decode(s)


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', default='aurelia')
    ap.add_argument('--extent', type=float, default=520)
    ap.add_argument('--roadsep', type=float, default=60)
    ap.add_argument('--pop', type=float, default=1.0)
    ap.add_argument('--era', default='stone')
    ap.add_argument('--tag', default='aurelia')
    ap.add_argument('--skip-render', action='store_true')
    args = ap.parse_args()

    out_dir = os.path.join(OUT_BASE, args.tag)
    os.makedirs(out_dir, exist_ok=True)
    doc_rel = os.path.relpath(os.path.join(out_dir, 'city-doc.json'), ROOT).replace('\\', '/')

    # 1) 生成文档 + 结构指标（node）
    r = subprocess.run(['node', 'scripts/tests/tools/city_look_metrics.mjs',
                        '--seed', args.seed, '--extent', str(int(args.extent)), '--roadsep', str(args.roadsep),
                        '--pop', str(args.pop), '--era', str(args.era), '--out', doc_rel],
                       cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=240)
    out = r.stdout.decode('utf-8', 'replace')
    if r.returncode != 0:
        print(out)
        raise SystemExit('city_look_metrics 失败')
    print(out.strip())
    metrics = json.loads(open(os.path.join(out_dir, 'metrics.json'), encoding='utf-8').read())
    if args.skip_render:
        return

    # 2) 局部放大中心（原型 px）：城心 / 江西岸 / 北墙城门带 / 东南片区
    ox, oy = (metrics.get('origin') or [820, 560])[:2]
    zooms = [
        ('zoom1', ox, oy),
        ('zoom2', ox - 250, oy - 120),
        ('zoom3', ox + 40, oy - 330),
        ('zoom4', ox + 210, oy + 180),
    ]
    Z = 3.0

    srv, port = start_server()
    cdp_port = free_port()
    prof = os.path.join(out_dir, 'edge-profile')
    os.makedirs(prof, exist_ok=True)
    edge = subprocess.Popen([
        EDGE, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
        '--no-default-browser-check', '--no-sandbox',
        '--remote-debugging-port=%d' % cdp_port, '--remote-allow-origins=*',
        '--user-data-dir=' + prof, 'about:blank',
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    cdp = None
    try:
        if not wait_port(cdp_port, 40):
            raise RuntimeError('Edge CDP 启动超时')
        ws = find_page_ws(cdp_port, timeout=20, prefer_prefix='http://127.0.0.1')
        cdp = CDP(ws_url=ws)
        cdp.send('Page.enable')
        cdp.send('Runtime.enable')
        url = 'http://127.0.0.1:%d/scripts/tests/tools/city_look_render.html?doc=/%s' % (port, doc_rel)
        cdp.navigate(url)
        ok = wait_for(cdp, 'window.__done === true', timeout=90, desc='产品渲染')
        if not ok:
            raise RuntimeError('city_look_render 超时')
        open(os.path.join(out_dir, 'full.png'), 'wb').write(fetch_data_url(cdp, 'window.__full'))
        for name, cx, cy in zooms:
            n = cdp.eval('(window.__lastZoom = window.__zoom(%f,%f,%f), window.__lastZoom.length)' % (cx, cy, Z))
            if isinstance(n, int) and n > 0:
                parts = []
                step = 250000
                for i in range(0, n, step):
                    parts.append(cdp.eval('window.__lastZoom.slice(%d,%d)' % (i, min(n, i + step))))
                s = ''.join(parts)
                if ',' in s[:80]:
                    s = s.split(',', 1)[1]
                open(os.path.join(out_dir, name + '.png'), 'wb').write(base64.b64decode(s))
        cdp.eval('window.__lastZoom = null')
    finally:
        if cdp is not None:
            try:
                cdp.close()
            except Exception:
                pass
        try:
            edge.terminate()
            edge.wait(timeout=5)
        except Exception:
            try:
                edge.kill()
            except Exception:
                pass
        srv.shutdown()
    print('look ->', out_dir, '(full.png + zoom1..4.png @%.1fx)' % Z)


if __name__ == '__main__':
    main()
