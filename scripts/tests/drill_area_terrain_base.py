#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机验证：区域层地形底稿（裁切行星 heightmap）是否可见、缩放是否稳定。

用副本项目（roundtrip.sitian 的副本），dev server 已在 5180 跑（本脚本不另起）。
流程：打开副本 → 选行星"乐园星" → 选区域"丰竹镇"进 AreaMap → 截图 → 缩放 → 再截图
      → 回读渲染状态（terrainHeightmap 是否有值、视口内裁切格数）。

纪律：不碰真实项目；CDP 走 run_tests 的 lib.cdp；只杀自己拉起的 Edge（按 PID）。
"""
import base64
import json
import os
import shutil
import sys
import time

TESTS = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(TESTS))
sys.path.insert(0, TESTS)
import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, wait_for                             # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402

SOURCE = os.path.join(ROOT, 'build', 'final-acceptance', 'roundtrip.sitian')
OUT = os.path.join(ROOT, 'build', 'verify-area-terrain-1222')
PLANET = '乐园星'
AREA = '丰竹镇'


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


def ask(cdp, expr):
    try:
        return cdp.eval(expr), time.time()
    except Exception as e:                                     # noqa: BLE001
        log('问话失败：%s' % str(e)[:120])
        return None, time.time()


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
        log('源项目不存在：%s' % SOURCE)
        return 2
    for port in (rt.DEV_PORT, rt.CDP_PORT):
        if rt._tcp_open(port, '127.0.0.1'):
            log('端口 %d 被占用 —— 先停掉别的演练（含 npm run dev）' % port)
            return 2

    os.makedirs(OUT, exist_ok=True)
    copy = os.path.join(OUT, 'roundtrip-copy.sitian')
    shutil.copy2(SOURCE, copy)
    log('副本：%s' % copy)

    rt.setup_mock()
    handles, cdp = [], None
    try:
        import subprocess
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite 启动超时')
        edge = subprocess.Popen([
            rt.EDGE_EXE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
            '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
            '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-area'),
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
        cdp.eval("window.__SITIAN_RASTER_SYNC__ = true; 1")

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
            const path = 'verify/%s';
            window.__projects[path] = JSON.parse(window.__realJson);
            const r = await proj.openProject(path);
            return JSON.stringify({ ok: !!(r && r.success), err: (r && r.error) || '' });
          } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); }
        })()""" % os.path.basename(copy))
        log('打开副本：%s' % opened)
        if not json.loads(opened).get('ok'):
            return 3

        # 进行星（store.selectPlanet）→ 再进区域（store.selectArea）
        entered = cdp.eval("""(async () => {
          try {
            const app = document.querySelector('#app').__vue_app__;
            const s = app._instance.setupState.store;
            const planet = s.nodes.find(n => n.name === %s);
            if (!planet) return JSON.stringify({ ok:false, why:'no planet' });
            s.selectPlanet(planet);
            await new Promise(r => setTimeout(r, 300));
            const area = s.nodes.find(n => n.name === %s && n.parentId === planet.id);
            if (!area) return JSON.stringify({ ok:false, why:'no area', planet:planet.id });
            s.selectArea(area);
            await new Promise(r => setTimeout(r, 500));
            return JSON.stringify({ ok:true, planet:planet.id, area:area.id, viewLevel:s.viewLevel,
                                    parentId:area.parentId });
          } catch (e) { return JSON.stringify({ ok:false, err:String(e && e.message) }); }
        })()""" % (json.dumps(PLANET), json.dumps(AREA)))
        log('进入区域：%s' % entered)
        ent = json.loads(entered)
        if not ent.get('ok'):
            return 4

        # 回读渲染状态：AreaMap setupState 里 terrainHeightmap 是否有值 + 选中 canvas
        state = cdp.eval("""(async () => {
          await new Promise(r => setTimeout(r, 400));
          const am = document.querySelector('.area-map-container');
          const inst = am && am.__vueParentComponent;
          const st = inst && inst.setupState;
          // setupState 里 ref 已 unwrap（Pinia/Vue 同款）——直接读，不读 .value
          const hm = st && st.terrainHeightmap;
          const cv = document.querySelector('canvas');
          return JSON.stringify({
            hasAreaMap: !!am, hasHm: !!(hm && hm.grid),
            hmCount: hm && hm.grid ? hm.grid.count : 0,
            showTerrain: st && st.showTerrainBase ? st.showTerrainBase : null,
            canvas: cv ? [cv.width, cv.height] : null,
          });
        })()""")
        log('渲染状态：%s' % state)

        # 先 focus 到丰竹镇坐标（对齐性验证：地形应出现在该位置周围）
        focused = cdp.eval("""(async () => {
          try {
            const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
            const area = s.nodes.find(n => n.name === %s);
            const am = document.querySelector('.area-map-container');
            let r = am.__vueParentComponent.setupState.renderer;
            if (r && r.__v_isRef) r = r.value;
            r.focusOn(area.coordinate.x, area.coordinate.y, 1.2);
            await new Promise(res => setTimeout(res, 500));
            return JSON.stringify({ ok: true, x: area.coordinate.x, y: area.coordinate.y, scale: r.getViewTransform().scale });
          } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); }
        })()""" % json.dumps(AREA))
        log('focus 到丰竹镇：%s' % focused)

        # 探针：直接读裁切结果 + 视口，定位为何不显示
        crop = cdp.eval("""(async () => {
          await new Promise(r => setTimeout(r, 300));
          const am = document.querySelector('.area-map-container');
          const st = am.__vueParentComponent.setupState;
          const hm = st.terrainHeightmap;
          let r = st.renderer; if (r && r.__v_isRef) r = r.value;
          const vt = r.getViewTransform();
          const cv = document.querySelector('canvas');
          const tl = r.screenToWorld(0,0), br = r.screenToWorld(cv.clientWidth, cv.clientHeight);
          const vp = { minX: Math.min(tl.x,br.x), minY: Math.min(tl.y,br.y), maxX: Math.max(tl.x,br.x), maxY: Math.max(tl.y,br.y) };
          const { cropPlanetTerrain } = await import('/src/utils/planetTerrainCrop.js');
          const res = cropPlanetTerrain(hm, vp, { padding: 1 });
          return JSON.stringify({ vt, vp, visible: res.visible, total: res.total,
                                  firstCell: res.cells[0] || null });
        })()""")
        log('裁切探针：%s' % crop)

        p1 = os.path.join(OUT, 'area-terrain-zoom1.png')
        n1 = shot(cdp, p1)
        log('截图1（focus 丰竹镇）→ %s (%d B)' % (p1, n1))

        # 缩放：直接调 renderer focusOn 改 scale，再截一张
        zoomed = cdp.eval("""(async () => {
          try {
            const am = document.querySelector('.area-map-container');
            const st = am.__vueParentComponent.setupState;
            let r = st.renderer;
            if (r && r.__v_isRef) r = r.value;
            const vt = r.getViewTransform();
            r.focusOn(vt.x, vt.y, Math.max(1.2, (vt.scale || 1) * 1.6));
            await new Promise(r2 => setTimeout(r2, 500));
            return JSON.stringify({ ok:true, scale:r.getViewTransform().scale });
          } catch (e) { return JSON.stringify({ ok:false, err:String(e && e.message) }); }
        })()""")
        log('缩放：%s' % zoomed)
        p2 = os.path.join(OUT, 'area-terrain-zoom2.png')
        n2 = shot(cdp, p2)
        log('截图2（放大）→ %s (%d B)' % (p2, n2))

        st = json.loads(state)
        if st.get('hasHm') and st.get('showTerrain') and n1 > 10000 and n2 > 10000:
            log('PASS：区域层有地形数据、开关开、两缩放截图均非空')
        else:
            log('FAIL：地形底稿未生效——见渲染状态')
        return 0
    finally:
        if cdp is not None:
            try:
                cdp.eval("clearInterval(window.__hbTimer)")
            except Exception:                                  # noqa: BLE001
                pass
        for h in reversed(handles):
            try:
                import subprocess
                subprocess.run(['taskkill', '/PID', str(h.proc.pid), '/T', '/F'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:                                  # noqa: BLE001
                pass
        try:
            rt.teardown_mock()
        except Exception:                                      # noqa: BLE001
            log('teardown_mock 失败：检查 index.html.bak 与 mock-data/')


if __name__ == '__main__':
    sys.exit(main())
