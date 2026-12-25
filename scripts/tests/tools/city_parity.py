#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""城市底稿「同 seed 对拍」工具（方案 A 的自动门禁）

做什么：
  1) 在无头 Edge 里打开原型 prototype/map-bing-style.html，把 SEED 设成与产品同一个整数
     （产品 seed 字符串 → seedHashOf(seed)>>>0，与 cityProto 的 SEED 同式），重建并烘焙，
     截取原型 BAKE 的「CITY±640」窗口（x 180..1460, y 0..1100 @1x）存 ref.png；
  2) 用 node scripts/gen-city-doc.mjs 生成产品文档，在无头页里渲染同窗口 prod.png + 掩膜门禁；
  3) 像素对比（平均差 / 差异像素占比 / 差异热图）+ 门禁读数（路压房、水压房、水压路无桥）。

用法：
  python scripts/tests/tools/city_parity.py --seed aurelia --extent 520 --roadsep 60 --tag aurelia
产物：build/city-parity/<tag>-ref.png / -prod.png / -diff.png / -summary.json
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
from lib.cdp import CDP, find_page_ws, wait_for   # noqa: E402

EDGE = os.environ.get('SITIAN_EDGE_EXE', r'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
OUT_DIR = os.path.join(ROOT, 'build', 'city-parity')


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


def fetch_data_url(cdp, expr='window.__png'):
    n = cdp.eval(expr + '.length')
    if not isinstance(n, int) or n <= 0:
        raise RuntimeError('dataURL 为空：%r' % (n,))
    parts = []
    step = 250000
    for i in range(0, n, step):
        part = cdp.eval('%s.slice(%d, %d)' % (expr, i, min(n, i + step)))
        parts.append(part)
    s = ''.join(parts)
    if ',' in s[:80]:
        s = s.split(',', 1)[1]
    return base64.b64decode(s)


def seed_to_int(seed):
    code = ("import {seedHashOf} from './src/renderer/src/utils/cityPlan.js';"
            "process.stdout.write(String(seedHashOf(process.argv[1]) >>> 0));")
    r = subprocess.run(['node', '--input-type=module', '-e', code, seed], cwd=ROOT,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
    any_out = r.stdout.decode('utf-8', 'replace').strip().splitlines()
    return int(any_out[-1].strip())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', default='aurelia')
    ap.add_argument('--extent', type=float, default=520)
    ap.add_argument('--roadsep', type=float, default=60)
    ap.add_argument('--tag', default='aurelia')
    ap.add_argument('--no-open', action='store_true', help='只跑静态对比（不开浏览器）')
    args = ap.parse_args()
    os.makedirs(OUT_DIR, exist_ok=True)
    tag = args.tag
    density = max(0.55, min(1.9, 60.0 / max(20.0, args.roadsep)))

    # 1) 产品文档（node）
    prod_dir = os.path.join(OUT_DIR, 'product')
    r = subprocess.run(['node', 'scripts/gen-city-doc.mjs', '--seed', args.seed, '--extent', str(int(args.extent)),
                        '--roadsep', str(args.roadsep), '--out', os.path.relpath(prod_dir, ROOT).replace('\\', '/')],
                       cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180)
    out = r.stdout.decode('utf-8', 'replace')
    if r.returncode != 0:
        print(out)
        raise SystemExit('gen-city-doc 失败')

    seed_int = seed_to_int(args.seed)
    srv, port = start_server()
    cdp_port = free_port()
    prof = os.path.join(OUT_DIR, 'edge-profile')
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

        # 2) 原型参考图
        proto_url = 'http://127.0.0.1:%d/prototype/map-bing-style.html' % port
        cdp.navigate(proto_url)
        wait_for(cdp, "typeof SEED !== 'undefined' && typeof bakeStatic === 'function' && typeof buildCity === 'function'",
                 timeout=40, desc='原型页加载')
        js = r"""(() => {
          try {
            SEED = %d; CFG.seed = SEED; CFG.curvature = 0.35; CFG.density = %s; CFG.blockSize = 48;
            CFG.era = 'stone'; CFG.form = 'ortho'; CFG.skeleton = 'radial'; CFG.pop = 1;
            if (typeof FORM !== 'undefined' && typeof FORM_PRESETS !== 'undefined') FORM = JSON.parse(JSON.stringify(FORM_PRESETS.ortho));
            PARCEL_DEBUG = 0; CITY_DATA = buildCity(); BAKE = null; bakeStatic();
            const c = document.createElement('canvas'); c.width = 1280; c.height = 1100;
            const g = c.getContext('2d');
            g.drawImage(BAKE, 180 * BAKE_S, 0, 1280 * BAKE_S, 1100 * BAKE_S, 0, 0, 1280, 1100);
            window.__png = c.toDataURL('image/png');
            const cov = {}; let estN = 0;
            for (const c of CITY_DATA.cells) cov[c.cover] = (cov[c.cover] || 0) + 1;
            for (const c of CITY_DATA.cells) if (c.grow === 'estate' || c.grow === 'estate-pending') estN++;
            window.__refMetric = JSON.stringify({
              cells: CITY_DATA.cells.length, parcels: PARCEL_DEBUG, covers: cov, estates: estN,
              greenStats: CITY_DATA.greenStats,
              landmarks: CITY_DATA.landmarks.items.length,
              gates: CITY_DATA.wall.gates.length, towers: CITY_DATA.wall.towers.length,
              moat: CITY_DATA.wall.moat.length,
              fields: CITY_DATA.country.blocks.length, hamlets: CITY_DATA.country.hamlets.length,
              crossings: CITY_DATA.crossings ? CITY_DATA.crossings.total : -1,
              bridges: BRIDGES.length, lakes: CITY_DATA.waterMorph.lakes.length,
              buildMs: LAST_BUILD_MS, bakeMs: BAKE_MS
            });
            return 'ok';
          } catch (e) { return 'ERR ' + e.message + ' | ' + String(e.stack || '').slice(0, 300); }
        })()""" % (seed_int, density)
        res = cdp.eval(js)
        if res != 'ok':
            raise RuntimeError('原型生成失败：%s' % res)
        ref_png = fetch_data_url(cdp)
        ref_path = os.path.join(OUT_DIR, '%s-ref.png' % tag)
        open(ref_path, 'wb').write(ref_png)
        ref_metric = json.loads(cdp.eval('window.__refMetric') or '{}')

        # 3) 产品渲染页（产品 city-doc.json 从静态服务取）
        prod_url = ('http://127.0.0.1:%d/scripts/tests/tools/city_parity_render.html?doc=/build/city-parity/product/city-doc.json'
                    % port)
        cdp.navigate(prod_url)
        ok = wait_for(cdp, 'window.__done === true', timeout=60, desc='产品渲染')
        if not ok:
            raise RuntimeError('产品渲染页超时')
        prod_metric = json.loads(cdp.eval('window.__metrics') or '{}')
        prod_png = fetch_data_url(cdp)
        prod_path = os.path.join(OUT_DIR, '%s-prod.png' % tag)
        open(prod_path, 'wb').write(prod_png)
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

    # 4) 像素对比（PIL）
    from PIL import Image, ImageChops
    a = Image.open(ref_path).convert('RGB')
    b = Image.open(prod_path).convert('RGB')
    if a.size != b.size:
        b = b.resize(a.size)
    diff = ImageChops.difference(a, b)
    import numpy as np
    da = np.asarray(diff).astype(np.int16)
    absd = np.abs(da).sum(axis=2)
    mean_abs = float(np.asarray(diff).mean())
    pct30 = float((absd > 30).mean() * 100.0)
    pct60 = float((absd > 60).mean() * 100.0)
    heat = Image.fromarray(np.clip(absd * 3, 0, 255).astype('uint8'))
    diff_path = os.path.join(OUT_DIR, '%s-diff.png' % tag)
    heat.save(diff_path)
    summary = {
        'seed': args.seed, 'seedInt': seed_int, 'extent': args.extent, 'roadsep': args.roadsep, 'density': density,
        'ref': ref_metric, 'product': prod_metric,
        'diff': {'meanAbs': round(mean_abs, 3), 'pctDiffGt30': round(pct30, 2), 'pctDiffGt60': round(pct60, 2)},
        'refPng': os.path.relpath(ref_path, ROOT), 'prodPng': os.path.relpath(prod_path, ROOT), 'diffPng': os.path.relpath(diff_path, ROOT),
    }
    sp = os.path.join(OUT_DIR, '%s-summary.json' % tag)
    json.dump(summary, open(sp, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
