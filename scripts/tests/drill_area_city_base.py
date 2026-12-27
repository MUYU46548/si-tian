#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""已退场（2026-12-27）：AreaMap“城市底稿”面板真机演练 → 改为验证修订后的入口。

12-22 的“城市=AreaMap 底稿预设”在 2026-12-27 修订：城市/城镇/村落节点（如 丰竹镇 = town）
下钻直接进它的专属城市画布 CityCanvas（不再出现 AreaMap 底稿面板）。
本脚本验证这一修订（防止旧入口/旧行为回归）；新的全链路演练见：
  - scripts/tests/drill_city_canvas.py   （城市画布三态/编辑/锁定/重生成/重开/导出/现代城）
  - scripts/tests/drill_city_overview.py （区域多城简版 + 100 城首屏 + 双击进城市画布）
  - scripts/tests/drill_city_visual.py   （观感截图 + 与参考并排）
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import time

TESTS = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(TESTS))
sys.path.insert(0, TESTS)
import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, eval_json, wait_for                             # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402

SOURCE = os.path.join(ROOT, 'build', 'final-acceptance', 'roundtrip.sitian')
OUT = os.path.join(ROOT, 'build', 'verify-area-citybase-1223')
TOWN = '丰竹镇'


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


def shot(cdp, path):
    rep = cdp.send('Page.captureScreenshot', {'format': 'png'})
    data = (rep or {}).get('data') or ''
    if not data:
        raise RuntimeError('截图返回空')
    with open(path, 'wb') as f:
        f.write(base64.b64decode(data))
    return len(data)


def main():
    if not os.path.exists(SOURCE):
        log('源项目不存在：%s' % SOURCE); return 2
    for port in (rt.DEV_PORT, rt.CDP_PORT):
        if rt._tcp_open(port, '127.0.0.1'):
            log('端口 %d 被占用 —— 先停掉别的演练' % port); return 2
    os.makedirs(OUT, exist_ok=True)
    copy = os.path.join(OUT, 'roundtrip-copy.sitian')
    shutil.copy2(SOURCE, copy)

    rt.setup_mock()
    handles, cdp = [], None
    try:
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite 启动超时')
        edge = subprocess.Popen([
            rt.EDGE_EXE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
            '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
            '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-citybase'),
            '--no-first-run', '--no-default-browser-check', '--no-sandbox', 'about:blank',
        ])
        handles.append(rt.ProcessHandle(edge, 'edge'))
        if not rt.wait_port(rt.CDP_PORT, timeout=60):
            raise RuntimeError('Edge CDP 启动超时')

        cdp = CDP()
        cdp.send('Page.enable')
        cdp.navigate()
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='首次导航')
        rt.apply_viewport(cdp)
        cdp.eval("localStorage.setItem('sitian-first-run-complete', 'true');"
                 "localStorage.removeItem('sitian-session-backup');"
                 "localStorage.setItem('sitian-clean-shutdown', 'true'); 1")
        cdp.navigate()
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='跳过首启')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导关闭')
        ensure_data_ready(cdp, timeout=90)

        raw = open(copy, 'r', encoding='utf-8').read()
        cdp.eval("window.__realJson = ''; 1")
        step = 300 * 1024
        for i in range(0, len(raw), step):
            cdp.eval("window.__realJson += %s; window.__realJson.length" % json.dumps(raw[i:i + step]))
        opened = cdp.eval("""(async () => {
          const app = document.querySelector('#app').__vue_app__;
          const pinia = app.config.globalProperties.$pinia;
          const { useProjectStore } = await import('/src/store/projectStore.js');
          const proj = useProjectStore(pinia);
          window.__projects = window.__projects || {};
          const path = 'verify-citybase-1223/%s';
          window.__projects[path] = JSON.parse(window.__realJson);
          const r = await proj.openProject(path);
          return JSON.stringify({ ok: !!(r && r.success), err: (r && r.error) || '' });
        })()""" % os.path.basename(copy))
        if not json.loads(opened).get('ok'):
            return 3
        res = cdp.eval("""(async () => {
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          const node = s.nodes.find(n => n.name === %s);
          if (!node) return JSON.stringify({ ok: false, why: 'no town node' });
          const planet = s.nodes.find(n => n.id === node.parentId);
          if (planet && planet.layer === 'planet') s.selectPlanet(planet);
          s.selectArea(node);
          await new Promise(r => setTimeout(r, 900));
          return JSON.stringify({
            ok: true, layer: node.layer, viewLevel: s.viewLevel,
            hasCityCanvas: !!document.querySelector('[data-testid="city-canvas"]'),
            hasAreaMap: !!document.querySelector('.area-map-container'),
            hasLegacyPanel: !!document.querySelector('[data-testid="area-citybase-panel"]'),
          });
        })()""" % json.dumps(TOWN))
        j = json.loads(res)
        log('城镇节点入口：%s' % j)
        ok = j.get('ok') and j.get('hasCityCanvas') and not j.get('hasAreaMap') and not j.get('hasLegacyPanel') and j.get('viewLevel') == 'area'
        if ok:
            sp = os.path.join(OUT, 'town-opens-city-canvas.png')
            log('截图：%s (%d B)' % (sp, shot(cdp, sp)))
        log('PASS（修订后：城镇节点 → CityCanvas；旧 AreaMap 城市底稿面板不再出现）' if ok else 'FAIL')
        return 0 if ok else 6
    finally:
        if cdp is not None:
            try:
                cdp.eval("clearInterval(window.__hbTimer)")
            except Exception:                                  # noqa: BLE001
                pass
        for h in reversed(handles):
            try:
                subprocess.run(['taskkill', '/PID', str(h.proc.pid), '/T', '/F'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:                                  # noqa: BLE001
                pass
        try:
            rt.teardown_mock()
        except Exception:                                      # noqa: BLE001
            log('teardown_mock 失败')


if __name__ == '__main__':
    sys.exit(main())
