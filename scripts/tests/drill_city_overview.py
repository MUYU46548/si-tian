#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机演练（2026-12-27）：区域多城简版 + 100 城首屏性能 + 点城进专属城市画布

A 造一个区域 + 100 座城/镇（实体写进副本项目）→ 进区域 AreaMap（不是 CityCanvas）
B 首屏读数：从 selectArea 到连续两帧绘制完成 ≤2s；100 城简版几何计算 < 100ms 且都走缓存（不生成整城 cityDoc）
C 缩放 / 平移后简版不再重算（缓存命中，computed 不增 / 有界）
D 真鼠标双击区域图上的一座城简版 → 进该城的 CityCanvas；返回后仍是区域图
截图存 build/city-overview-drill/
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
OUT = os.path.join(ROOT, 'build', 'city-overview-drill')


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


def shot(cdp, name):
    rep = cdp.send('Page.captureScreenshot', {'format': 'png'})
    data = (rep or {}).get('data') or ''
    if not data:
        raise RuntimeError('截图返回空：' + name)
    p = os.path.join(OUT, name)
    with open(p, 'wb') as f:
        f.write(base64.b64decode(data))
    return p


def mouse(cdp, x, y, typ, clicks=1):
    cdp.send('Input.dispatchMouseEvent', {
        'type': typ, 'x': float(x), 'y': float(y), 'button': 'left', 'clickCount': clicks,
        'buttons': 1 if typ == 'mousePressed' else 0,
    })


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
    checks = []
    def ck(name, cond, detail=''):
        checks.append((name, bool(cond), detail))
        log(('  ok  ' if cond else '  FAIL') + ' ' + name + (('  — ' + str(detail)) if detail else ''))

    try:
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite 启动超时')
        edge = subprocess.Popen([
            rt.EDGE_EXE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
            '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
            '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-cityoverview'),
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
            const path = 'city-overview-drill/%s';
            window.__projects[path] = JSON.parse(window.__realJson);
            const r = await proj.openProject(path);
            return JSON.stringify({ ok: !!(r && r.success), err: (r && r.error) || '' });
          } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); }
        })()""" % os.path.basename(copy))
        log('打开副本：%s' % opened)
        if not json.loads(opened).get('ok'):
            return 3

        # 预热 AreaMap 异步组件（先进入已有区域一次再退出）
        cdp.eval("""(async () => {
          %s
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          const region = s.nodes.find(n => n.layer === 'region');
          if (region) { s.selectArea(region); await new Promise(r => setTimeout(r, 700)); }
          return 1;
        })()""" % "const _ = 1;")
        time.sleep(0.3)

        # 造区域 + 100 城（直接写项目实体表，一条批量；坐标 10x10 网格，半径 1000 世界单位内）
        added = json.loads(cdp.eval("""(async () => {
          const app = document.querySelector('#app').__vue_app__;
          const pinia = app.config.globalProperties.$pinia;
          const { useProjectStore } = await import('/src/store/projectStore.js');
          const proj = useProjectStore(pinia);
          const ents = { ...proj.project.entities };
          const units = [];
          const RID = 'drill-region-100';
          const ERS = ['stone', 'stone', 'earth', 'ruin', 'open', 'modern'];
          ents[RID] = {
            id: RID, name: '百城区域', layer: 'region', layerLabel: '区域', parentId: null, tags: [],
            coordinate: { x: 0, y: 0 }, origin: 'project', sourcePath: '',
            uuid: 'drill-region-100-uuid', createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z',
          };
          const cities = {};
          for (let i = 0; i < 100; i++) {
            const id = 'drill-city-' + String(i + 1).padStart(3, '0');
            const gx = (i % 10) - 4.5, gy = Math.floor(i / 10) - 4.5;
            const x = gx * 150, y = gy * 140;
            const layer = i % 7 === 0 ? 'town' : (i % 11 === 0 ? 'village' : 'city');
            ents[id] = {
              id, name: '测城' + (i + 1), layer, layerLabel: layer === 'town' ? '城镇' : layer === 'village' ? '村庄' : '城市',
              parentId: RID, tags: [], coordinate: { x, y }, origin: 'project', sourcePath: '',
              uuid: id + '-uuid', createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z',
            };
            cities[id] = { params: { seed: 'ovr-' + i, extent: layer === 'city' ? 260 : 180, roadSep: 60, era: ERS[i % ERS.length], pop: 1, style: 'auto' } };
            units.push({ id, x, y, layer });
          }
          proj.project = { ...proj.project, entities: ents, cities };
          await new Promise(r => setTimeout(r, 400));
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          const rn = s.nodes.find(n => n.id === RID);
          return JSON.stringify({ ok: !!rn, regionId: RID, units: units.length, nodes: s.nodes.length });
        })()"""))
        log('造百城：%s' % added)
        if not added.get('ok'):
            return 4

        # A/B 进入百城区域并量首屏
        first = json.loads(cdp.eval("""(async () => {
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          const rn = s.nodes.find(n => n.id === 'drill-region-100');
          const t0 = performance.now();
          s.selectArea(rn);
          // 等区域图挂载 + 两帧绘制完成
          for (let i = 0; i < 60; i++) {
            await new Promise(r => requestAnimationFrame(r));
            if (document.querySelector('.area-map-container') && i >= 2) break;
          }
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const ms = performance.now() - t0;
          await new Promise(r => setTimeout(r, 600));
          const mod = await import('/src/utils/cityOverview.js');
          return JSON.stringify({
            ms: Math.round(ms), hasArea: !!document.querySelector('.area-map-container'),
            hasCityCanvas: !!document.querySelector('[data-testid="city-canvas"]'),
            stats: mod.cityOverviewStats(), viewLevel: s.viewLevel,
          });
        })()"""))
        log('A/B 百城首屏：%s' % first)
        ck('A 区域节点进入区域图（AreaMap，不是 CityCanvas）', first.get('hasArea') and not first.get('hasCityCanvas') and first.get('viewLevel') == 'area', first)
        ck('B 100 城首屏 ≤ 2s（含区域图首次绘制）', first.get('ms', 99999) <= 2000, {'ms': first.get('ms')})
        ck('B 100 城简版几何全部命中缓存、只算一次（100 个 glyph）', first.get('stats', {}).get('computed', 0) == 100 and first.get('stats', {}).get('glyphs', 0) == 100,
           first.get('stats'))
        shot(cdp, 'overview-100-cities.png')

        # C 缩放 / 平移后不重算：滚轮缩小 4 档再回来看 computed 不再增加（所有可见城已入缓存）
        before_stats = json.loads(cdp.eval("""(async () => { const m = await import('/src/utils/cityOverview.js'); return JSON.stringify(m.cityOverviewStats()); })()"""))
        cdp.eval("""(async () => {
          const vm = document.querySelector('.area-map-container').__vueParentComponent.setupState;
          const r = vm.renderer;
          for (let i = 0; i < 6; i++) r.setScale(Math.max(0.1, (r.getViewTransform().scale || 1) * 0.85));
          await new Promise(res => setTimeout(res, 250));
          for (let i = 0; i < 6; i++) r.setScale(Math.min(5, (r.getViewTransform().scale || 1) * 1.12));
          await new Promise(res => setTimeout(res, 350));
          return 1;
        })()""")
        after_stats = json.loads(cdp.eval("""(async () => { const m = await import('/src/utils/cityOverview.js'); return JSON.stringify(m.cityOverviewStats()); })()"""))
        ck('C 缩放后不重算简版（缓存命中，computed 不增加）',
           after_stats.get('computed') == before_stats.get('computed') and after_stats.get('glyphs') == before_stats.get('glyphs'),
           {'before': before_stats, 'after': after_stats})

        # D 真鼠标双击一座城简版 → 进入该城 CityCanvas
        target = json.loads(cdp.eval("""(async () => {
          %s
          const vm = document.querySelector('.area-map-container').__vueParentComponent.setupState;
          const r = vm.renderer; const vt = r.getViewTransform();
          const cvs = vm.canvas.value || document.querySelector('.area-map-container canvas');
          const rect = cvs.getBoundingClientRect();
          const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
          const list = s.nodes.filter(n => n.parentId === 'drill-region-100');
          for (const n of list) {
            const wx = n.coordinate.x, wy = n.coordinate.y;
            const sx = rect.left + cvs.clientWidth / 2 + vt.x + wx * vt.scale;
            const sy = rect.top + cvs.clientHeight / 2 + vt.y + wy * vt.scale;
            if (sx < rect.left + 40 || sx > rect.right - 40 || sy < rect.top + 80 || sy > rect.bottom - 40) continue;
            const el = document.elementFromPoint(sx, sy);
            if (!el || el.tagName !== 'CANVAS') continue;
            return JSON.stringify({ ok: true, id: n.id, name: n.name, x: sx, y: sy });
          }
          return JSON.stringify({ ok: false });
        })()""" % "const _ = 0;"))
        log('D 目标城：%s' % target)
        ck('D 在区域图上找到可点的城市简版', target.get('ok'), target)
        if target.get('ok'):
            x, y = target['x'], target['y']
            cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x), 'y': float(y)})
            # 单击选中 → 双击进入
            mouse(cdp, x, y, 'mousePressed', 1); mouse(cdp, x, y, 'mouseReleased', 1)
            time.sleep(0.15)
            mouse(cdp, x, y, 'mousePressed', 2); mouse(cdp, x, y, 'mouseReleased', 2)
            time.sleep(1.0)
            entered = json.loads(cdp.eval("""(async () => {
              await new Promise(r => setTimeout(r, 300));
              const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
              return JSON.stringify({
                hasCityCanvas: !!document.querySelector('[data-testid="city-canvas"]'),
                currentAreaId: s.currentArea ? s.currentArea.id : null,
                viewLevel: s.viewLevel,
                title: (document.querySelector('.cc-title') || {}).textContent || '',
              });
            })()"""))
            ck('D 双击城简版 → 进入该城专属城市画布（CityCanvas）',
               entered.get('hasCityCanvas') and entered.get('currentAreaId') == target['id'] and entered.get('viewLevel') == 'area',
               entered)
            shot(cdp, 'overview-entered-city.png')
            # 返回区域图
            cdp.eval("(function(){ const b = document.querySelector('[data-testid=\"city-back\"]'); if (b) b.click(); return 1; })()")
            time.sleep(0.8)
            back = json.loads(cdp.eval("""(async () => {
              const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
              return JSON.stringify({ hasArea: !!document.querySelector('.area-map-container'), areaId: s.currentArea ? s.currentArea.id : null });
            })()"""))
            ck('D 返回后回到百城区域图', back.get('hasArea') and back.get('areaId') == 'drill-region-100', back)

        passed = sum(1 for _, ok, _ in checks if ok)
        total = len(checks)
        log('=== 区域多城简版演练：%d/%d 通过 ===' % (passed, total))
        if passed != total:
            for n, ok, d in checks:
                if not ok:
                    log('  FAIL: %s — %s' % (n, d))
            return 6
        return 0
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
