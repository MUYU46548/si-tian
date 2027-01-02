#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单系 3D 观感三版小样：固定机位批量截图 + 机检读数 + 对照拼图（2026-12-31）

用法：
  python scripts/proto/shot_system3d_look.py            # 全量 42 张 + 拼图
  python scripts/proto/shot_system3d_look.py --only A   # 只拍某版

口径（都是踩过的）：
· WebGL 截图必须 fromSurface: True，截图前调 __proto.tick() 踢帧；
· 每张都 setPaused(true) —— 停公转同相位，改前/改后才可比；
· 视口用 Emulation.setDeviceMetricsOverride 钉死（1280×800 主基准 / 960×640 窄窗）；
· 静态服务直接用 python http.server（原型 import 产品 utils 的 ESM 真身，禁 file:// 模块 CORS）。
产物：build/system3d-look-20261231/shots/*.png + metrics.json + sheet-*.png
退出码：0 = 全部机检绿；1 = 有红；2 = 环境没起来。
"""
import base64
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'tests'))
from lib.cdp import CDP, find_page_ws  # noqa: E402

EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
OUT = os.path.join(ROOT, 'build', 'system3d-look-20261231')
SHOTS = os.path.join(OUT, 'shots')
HTTP_PORT = int(os.environ.get('SITIAN_PROTO_HTTP', '5199'))
CDP_PORT = int(os.environ.get('SITIAN_PROTO_CDP', '9335'))
BASE = f'http://127.0.0.1:{HTTP_PORT}/scripts/proto/system3d-look.html'


def arg(name, default):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if ('--' + name) in a and a.index('--' + name) + 1 < len(a) else default


def wait_http(timeout=20):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(BASE + '?v=A', timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def shoot(cdp, cdp_send, name, expect_labels=True):
    cam = name.rsplit('-', 1)[-1] if name.count('-') >= 3 else 'fit'
    cam = next((c for c in ('fit', 'near', 'far', 'side') if name.endswith('-' + c) or ('-' + c + '-') in name), 'fit')
    cdp.eval(f"(() => {{ try {{ window.__proto.snap('{cam}'); }} catch(e) {{ window.__errors.push(String(e)); }} return 1; }})()")
    time.sleep(0.35)
    cdp.eval("(() => { try { window.__proto.tick(); } catch(e){} return 1; })()")
    time.sleep(0.25)
    res = cdp_send('Page.captureScreenshot', {
        'format': 'png', 'fromSurface': True, 'captureBeyondViewport': False, 'optimizeForSpeed': False,
    })
    data = res.get('data')
    if not data:
        print(f'  ❌ {name}: 无截图数据')
        return None, None
    raw = base64.b64decode(data)
    path = os.path.join(SHOTS, f'{name}.png')
    with open(path, 'wb') as fh:
        fh.write(raw)
    m = cdp.eval("(() => JSON.stringify(window.__proto.metrics()))()")
    try:
        m = json.loads(m) if isinstance(m, str) else m
    except ValueError:
        m = {}
    warn = []
    if m.get('errors'):
        warn.append(f"errors={m['errors']}")
    if m.get('errorOverlay'):
        warn.append('errorOverlay=true')
    lm = (m.get('labels') or {})
    if expect_labels and not lm.get('shown'):
        warn.append('无可见标签')
    print(f"  ✅ {name}.png {len(raw)}B labels={lm.get('shown')}/{lm.get('total')} "
          f"ov={lm.get('overlaps')} clip={lm.get('clipped')}" + (' ⚠️' + ','.join(warn) if warn else ''))
    return path, m


def main():
    only = arg('only', '')
    variants = [v for v in ['A', 'B', 'C'] if not only or v == only.upper()]
    os.makedirs(SHOTS, exist_ok=True)
    if not os.path.exists(EDGE):
        print('❌ 没找到 Edge：' + EDGE)
        return 2
    http_proc = subprocess.Popen([sys.executable, '-m', 'http.server', str(HTTP_PORT), '--bind', '127.0.0.1'],
                                 cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    profile = os.path.join(tempfile.gettempdir(), f'sitian-sys3d-look-{CDP_PORT}')
    shutil.rmtree(profile, ignore_errors=True)
    os.makedirs(profile, exist_ok=True)
    edge = subprocess.Popen([
        EDGE, '--headless=new', f'--remote-debugging-port={CDP_PORT}', f'--user-data-dir={profile}',
        '--no-first-run', '--no-default-browser-check', '--enable-unsafe-swiftshader',
        '--window-size=1280,800', 'about:blank',
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    metrics = {}
    try:
        if not wait_http():
            print('❌ 静态服务没起来')
            return 2
        t0 = time.time()
        while time.time() - t0 < 30:
            try:
                urllib.request.urlopen(f'http://127.0.0.1:{CDP_PORT}/json/version', timeout=1)
                break
            except Exception:
                time.sleep(0.3)
        else:
            print('❌ DevTools 没起来')
            return 2
        ws = find_page_ws(CDP_PORT, prefer_prefix='about:blank', timeout=30)
        cdp = CDP(ws)
        cdp_send = cdp.send
        cdp_send('Emulation.setDeviceMetricsOverride', {'width': 1280, 'height': 800, 'deviceScaleFactor': 1, 'mobile': False})

        def goto(qs):
            cdp_send('Page.navigate', {'url': BASE + qs})
            t = time.time()
            while time.time() - t < 40:
                try:
                    here = cdp.eval("location.search") or ''
                    if here and here.lstrip('?&') and qs.split('?')[-1].split('&')[0] in here \
                       and cdp.eval("!!window.__BOOT_OK") is True:
                        break
                    err = cdp.eval("window.__BOOT_ERR || ''") if here else ''
                    if err:
                        print('  ❌ 启动失败:', err)
                        return False
                except Exception:
                    pass
                time.sleep(0.4)
            else:
                print('  ❌ 页面超时未就绪', qs)
                return False
            time.sleep(1.6)   # 贴图/首帧稳定
            return True

        plan = []
        for v in variants:
            for th in ['dark', 'light']:
                for st in ['view', 'card', 'edit', 'editcard']:
                    plan.append((f'{v}-{th}-{st}-fit', f'?v={v}&theme={th}&state={st}&cam=fit', 1280, 800))
            for cam in ['near', 'far', 'side']:
                plan.append((f'{v}-dark-view-{cam}', f'?v={v}&theme=dark&state=view&cam={cam}', 1280, 800))
            plan.append((f'{v}-dark-empty-view-fit', f'?v={v}&theme=dark&state=view&cam=fit&empty=1', 1280, 800))
            plan.append((f'{v}-dark-view-fit-narrow', f'?v={v}&theme=dark&state=view&cam=fit', 960, 640))
            plan.append((f'{v}-dark-panel-view-fit', f'?v={v}&theme=dark&state=view&cam=fit&panel=fleet', 1280, 800))
        print(f'共 {len(plan)} 张')
        bad = []
        for name, qs, w, h in plan:
            if 'narrow' in name:
                cdp_send('Emulation.setDeviceMetricsOverride', {'width': w, 'height': h, 'deviceScaleFactor': 1, 'mobile': False})
            ok = goto(qs)
            if 'narrow' in name:
                cdp_send('Emulation.setDeviceMetricsOverride', {'width': 1280, 'height': 800, 'deviceScaleFactor': 1, 'mobile': False})
            if not ok:
                bad.append(name)
                continue
            path, m = shoot(cdp, cdp_send, name, expect_labels=('empty' not in name))
            metrics[name] = m or {}
            if m and (m.get('errors') or m.get('errorOverlay')
                      or (m.get('labels') or {}).get('overlaps', 0)
                      or (m.get('labels') or {}).get('clipped', 0)):
                bad.append(name)
        with open(os.path.join(OUT, 'metrics.json'), 'w', encoding='utf-8') as fh:
            json.dump(metrics, fh, ensure_ascii=False, indent=1)
        print('\n机检红项：', bad or '无')
        compose(variants)
        return 1 if bad else 0
    finally:
        for p in (edge, http_proc):
            try:
                p.terminate(); p.wait(timeout=8)
            except Exception:
                try:
                    p.kill()
                except Exception:
                    pass
        shutil.rmtree(profile, ignore_errors=True)


def compose(variants):
    """同机位并排拼图：A/B/C 横排（暗+亮）+ 每版状态条。"""
    try:
        from PIL import Image
    except ImportError:
        print('（无 Pillow，跳过拼图）')
        return
    def grid(names, cols, out, label_h=22, gap=6, scale=1.0):
        ims = []
        for n in names:
            p = os.path.join(SHOTS, n + '.png')
            if os.path.exists(p):
                im = Image.open(p).convert('RGB')
                if scale != 1.0:
                    im = im.resize((int(im.width * scale), int(im.height * scale)))
                ims.append((n, im))
        if not ims:
            return
        w, h = ims[0][1].size
        rows = (len(ims) + cols - 1) // cols
        canvas = Image.new('RGB', (cols * w + (cols + 1) * gap, rows * (h + label_h) + (rows + 1) * gap), (24, 28, 38))
        from PIL import ImageDraw
        d = ImageDraw.Draw(canvas)
        for i, (n, im) in enumerate(ims):
            r, c = divmod(i, cols)
            x = gap + c * (w + gap)
            y = gap + r * (h + label_h + gap)
            canvas.paste(im, (x, y))
            d.text((x + 4, y + 3), n, fill=(220, 214, 196))
        canvas.save(os.path.join(OUT, out))
        print('拼图：', out)
    # 1) 三版对比总表（暗 / 亮 × 四态）
    names = []
    for st in ['view', 'card', 'edit', 'editcard']:
        for v in variants:
            names.append(f'{v}-dark-{st}-fit')
    for st in ['view', 'card', 'edit', 'editcard']:
        for v in variants:
            names.append(f'{v}-light-{st}-fit')
    grid(names, 3, 'sheet-1-variants.png', scale=0.5)
    # 2) 机位行（暗色 view：fit/near/far/side）
    grid([f'{v}-dark-view-{c}' for v in variants for c in ['fit', 'near', 'far', 'side']], 4, 'sheet-2-cams.png', scale=0.5)
    # 3) 空态 + 窄窗 + 面板
    grid([f'{v}-dark-empty-view-fit' for v in variants]
         + [f'{v}-dark-view-fit-narrow' for v in variants]
         + [f'{v}-dark-panel-view-fit' for v in variants], 3, 'sheet-3-extra.png', scale=0.5)


if __name__ == '__main__':
    sys.exit(main())
