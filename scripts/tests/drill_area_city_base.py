#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机验证：AreaMap「城市底稿」预设（12-22）。

副本项目 roundtrip.sitian → 乐园星 → 丰竹镇 → 点「城市底稿」→ 街区/道路出现
→ 截图（人眼）→ undo/redo 一条命令验证 → 重生成（替换不叠加）。
纪律：副本制不碰真实项目；只杀自己拉起的 dev/Edge（按 PID）。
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
from lib.cdp import CDP, wait_for                             # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402

SOURCE = os.path.join(ROOT, 'build', 'final-acceptance', 'roundtrip.sitian')
OUT = os.path.join(ROOT, 'build', 'verify-area-citybase-1222')
PLANET = '乐园星'
AREA = '丰竹镇'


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
          try {
            const app = document.querySelector('#app').__vue_app__;
            const pinia = app.config.globalProperties.$pinia;
            const { useProjectStore } = await import('/src/store/projectStore.js');
            const proj = useProjectStore(pinia);
            window.__projects = window.__projects || {};
            const path = 'verify-citybase/%s';
            window.__projects[path] = JSON.parse(window.__realJson);
            const r = await proj.openProject(path);
            return JSON.stringify({ ok: !!(r && r.success), err: (r && r.error) || '' });
          } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); }
        })()""" % os.path.basename(copy))
        log('打开副本：%s' % opened)
        if not json.loads(opened).get('ok'):
            return 3

        entered = cdp.eval("""(async () => {
          try {
            const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
            const planet = s.nodes.find(n => n.name === %s);
            if (!planet) return JSON.stringify({ ok:false, why:'no planet' });
            s.selectPlanet(planet);
            await new Promise(r => setTimeout(r, 300));
            const area = s.nodes.find(n => n.name === %s && n.parentId === planet.id);
            if (!area) return JSON.stringify({ ok:false, why:'no area' });
            s.selectArea(area);
            await new Promise(r => setTimeout(r, 500));
            return JSON.stringify({ ok:true, area:area.id, viewLevel:s.viewLevel });
          } catch (e) { return JSON.stringify({ ok:false, err:String(e && e.message) }); }
        })()""" % (json.dumps(PLANET), json.dumps(AREA)))
        log('进入区域：%s' % entered)
        if not json.loads(entered).get('ok'):
            return 4

        # 读初始状态 + 点按钮
        before = cdp.eval("""(() => {
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          return JSON.stringify({
            zones: (s.areaZones[%s] || []).length,
            routes: (s.areaRoutes[%s] || []).length,
            markers: (s.areaMarkers[%s] || []).length,
            texts: (s.areaTextLabels[%s] || []).length,
            btn: !!document.querySelector('[data-testid="area-city-base"]'),
          });
        })()""" % ((json.dumps(AREA),) * 4))
        log('生成前：%s' % before)

        clicked = cdp.eval("""(() => {
          const b = document.querySelector('[data-testid="area-city-base"]');
          if (!b) return 'no-btn';
          b.click();
          return 'clicked';
        })()""")
        log('点城市底稿：%s' % clicked)
        if clicked != 'clicked':
            return 5

        time.sleep(1.2)
        after = cdp.eval("""(() => {
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          return JSON.stringify({
            zones: (s.areaZones[%s] || []).length,
            routes: (s.areaRoutes[%s] || []).length,
            markers: (s.areaMarkers[%s] || []).length,
            texts: (s.areaTextLabels[%s] || []).length,
            canUndo: s.canUndo, undoLabel: s.undoLabel,
          });
        })()""" % ((json.dumps(AREA),) * 4))
        log('生成后：%s' % after)

        p1 = os.path.join(OUT, 'citybase-after.png')
        log('截图：%s (%d B)' % (p1, shot(cdp, p1)))

        # undo 一条 → 数量回 0；redo → 恢复
        undo1 = cdp.eval("""(async () => {
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          s.undo();
          await new Promise(r => setTimeout(r, 300));
          const afterUndo = (s.areaZones[%s] || []).length;
          s.redo();
          await new Promise(r => setTimeout(r, 300));
          const afterRedo = (s.areaZones[%s] || []).length;
          return JSON.stringify({ afterUndo, afterRedo });
        })()""" % (json.dumps(AREA), json.dumps(AREA)))
        log('undo/redo：%s' % undo1)

        # 重生成：数量应不叠加（等于一次生成后的数）
        # 先给 confirm 打桩：headless 弹窗会阻塞（只是验证脚本，不改产品）
        cdp.eval("window.__origConfirm = window.confirm; window.confirm = () => true; 1")
        regen = cdp.eval("""(async () => {
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          const b = document.querySelector('[data-testid="area-city-base"]');
          if (!b) return JSON.stringify({ ok:false, why:'no-btn' });
          b.click();
          await new Promise(r => setTimeout(r, 800));
          return JSON.stringify({ ok:true, zones: (s.areaZones[%s] || []).length,
            routes: (s.areaRoutes[%s] || []).length });
        })()""" % (json.dumps(AREA), json.dumps(AREA)))
        log('重生成：%s' % regen)

        a = json.loads(after)
        u = json.loads(undo1)
        rg = json.loads(regen)
        ok = (a['zones'] > 0 and a['routes'] > 0 and a['canUndo']
              and u['afterUndo'] == 0 and u['afterRedo'] == a['zones']
              and rg['ok'] and rg['zones'] == a['zones'])
        log('PASS' if ok else 'FAIL')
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
