#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机验证：区域地图多形态（2D 城市图 / 3D 地表，2026-12-23）。

副本项目 roundtrip.sitian → 乐园星 → 丰竹镇：
  A 2D 生成城市底稿（118 街区 / 20 道路），记数量与布局签名
  B 点“3D 地表” → 覆盖层出现、WebGL canvas 与林地统计可读、无报错 → 截图
  C 林地滑块 0 / 200 → 林地数量随之变化；水系开关可切换
  D 点“返回 2D” → 城市街区/道路数量与布局签名逐字节不变、2D 入口都在
  E 再切 3D → 回 2D，验证反复切换不崩
纪律：副本制不碰真实项目；只杀自己拉起的 dev/Edge（按 PID）；判定读具体字段不靠假绿。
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
OUT = os.path.join(ROOT, 'build', 'verify-area-landscape-1223')
PLANET = '乐园星'
AREA = '丰竹镇'
STORE = "const s = document.querySelector('#app').__vue_app__._instance.setupState.store; const aid = s.currentArea.id;"

SIG_JS = STORE + """
const sig = JSON.stringify([s.areaZones[aid].map(z => z.points), s.areaRoutes[aid].map(r => r.points)]);
let h = 0;
for (let i = 0; i < sig.length; i++) h = (h * 31 + sig.charCodeAt(i)) | 0;
"""

fails = []


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


def expect(name, ok, detail=''):
    log(('PASS  ' if ok else 'FAIL  ') + name + (('  —— ' + str(detail)) if detail else ''))
    if not ok:
        fails.append(name)


def ev(cdp, js):
    r = cdp.eval(js)
    if isinstance(r, dict) and '__err__' in r:
        raise RuntimeError('JS 异常：' + str(r['__err__']))
    return r


def evjson(cdp, js):
    return json.loads(ev(cdp, js))


def shot(cdp, path):
    rep = cdp.send('Page.captureScreenshot', {'format': 'png'})
    data = (rep or {}).get('data') or ''
    if not data:
        raise RuntimeError('截图返回空')
    with open(path, 'wb') as f:
        f.write(base64.b64decode(data))
    return len(data)


def state_js():
    return """(async () => {
      %s
      await new Promise(r => setTimeout(r, 250));
      const panel = document.querySelector('[data-testid="area-landscape-3d"]');
      const stat = (document.querySelector('[data-testid="landscape-stat"]') || {}).textContent || '';
      const err = (document.querySelector('[data-testid="landscape-error"]') || {}).textContent || '';
      const canvas = document.querySelector('[data-testid="landscape-canvas"]');
      const sig = JSON.stringify([(s.areaZones[aid] || []).map(z => z.points), (s.areaRoutes[aid] || []).map(r => r.points)]);
      let h = 0; for (let i = 0; i < sig.length; i++) h = (h * 31 + sig.charCodeAt(i)) | 0;
      return JSON.stringify({
        form3d: !!panel, canvas: !!canvas, canvasW: canvas ? canvas.width : 0,
        stat, err, zones: (s.areaZones[aid] || []).length,
        routes: (s.areaRoutes[aid] || []).length,
        canUndo: s.canUndo, undoLabel: s.undoLabel,
        hasCityBtn: !!document.querySelector('[data-testid="area-city-base"]'),
        hasEditBtn: !!document.querySelector('[data-testid="area-city-base"]') && !!document.querySelector('.edit-entry-btn'),
        sig: String(h),
      });
    })()""" % STORE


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
    handles = []
    try:
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite 启动超时')
        edge = subprocess.Popen([
            rt.EDGE_EXE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
            '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
            '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
            '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-landscape'),
            '--window-size=1440,900', '--no-first-run', '--no-default-browser-check',
            '--no-sandbox', 'about:blank',
        ])
        handles.append(rt.ProcessHandle(edge, 'edge'))
        if not rt.wait_port(rt.CDP_PORT, timeout=60):
            raise RuntimeError('Edge CDP 启动超时')

        cdp = CDP()
        cdp.send('Page.enable')
        cdp.send('Runtime.enable')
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
            const path = 'verify-landscape-1223/%s';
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
            return JSON.stringify({ ok:true, viewLevel:s.viewLevel });
          } catch (e) { return JSON.stringify({ ok:false, err:String(e && e.message) }); }
        })()""" % (json.dumps(PLANET), json.dumps(AREA)))
        log('进入区域：%s' % entered)
        if not json.loads(entered).get('ok'):
            return 4
        cdp.eval("window.__origConfirm = window.confirm; window.confirm = () => true; 1")

        # ── A：2D 城市底稿 ──
        cdp.eval("document.querySelector('[data-testid=\"area-city-base\"]').click(); 1")
        time.sleep(0.2)
        cdp.eval("document.querySelector('[data-testid=\"area-citybase-generate\"]').click(); 1")
        time.sleep(1.0)
        s2d = evjson(cdp, state_js())
        log('A 2D 城市底稿：%s' % s2d)
        expect('A 2D 城市底稿生成成功且默认形态为 2D',
               s2d['zones'] > 100 and s2d['routes'] > 10 and not s2d['form3d'], s2d)

        # ── B：切 3D 地表 ──
        hit3d = evjson(cdp, """(() => {
          const b = document.querySelector('[data-testid="area-form-3d"]');
          if (!b) return JSON.stringify({ hit:false, why:'no-btn' });
          const r = b.getBoundingClientRect();
          const el = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
          return JSON.stringify({ hit: !!(el && (el === b || b.contains(el))),
            top: el ? (el.getAttribute && el.getAttribute('data-testid')) || el.tagName : null });
        })()""")
        expect('B 切形态按钮命中测试', hit3d.get('hit'), hit3d)
        cdp.eval("document.querySelector('[data-testid=\"area-form-3d\"]').click(); 1")
        wait_for(cdp, "!!document.querySelector('[data-testid=\"landscape-stat\"]')", timeout=30, desc='3D 统计')
        time.sleep(1.2)
        s3d = evjson(cdp, state_js())
        log('B 3D 地表：%s' % s3d)
        expect('B 3D 覆盖层 + WebGL + 林地统计可读、无报错',
               s3d['form3d'] and s3d['canvas'] and s3d['canvasW'] > 0
               and ('株林地' in s3d['stat']) and not s3d['err'], s3d)
        sp3 = os.path.join(OUT, 'landscape-3d.png')
        log('截图（3D 地表）：%s (%d B)' % (sp3, shot(cdp, sp3)))

        # ── C：林地密度 / 水系 ──
        def forest_count():
            return evjson(cdp, state_js())['stat']

        ev(cdp, """(() => {
          const el = document.querySelector('[data-testid="landscape-forest"]');
          el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
        })()""")
        time.sleep(0.4)
        stat0 = forest_count()
        ev(cdp, """(() => {
          const el = document.querySelector('[data-testid="landscape-forest"]');
          el.value = '200'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
        })()""")
        time.sleep(0.5)
        stat200 = forest_count()
        n0 = int(stat0.split(' 株林地')[0].strip()) if ' 株林地' in stat0 else -1
        n200 = int(stat200.split(' 株林地')[0].strip()) if ' 株林地' in stat200 else -1
        log('C 林地密度：0→%d 株 / 200→%d 株' % (n0, n200))
        expect('C1 林地密度滑块生效', n0 == 0 and n200 > n0, (stat0, stat200))
        ev(cdp, "document.querySelector('[data-testid=\"landscape-water\"]').click(); 1")
        time.sleep(0.3)
        expect('C2 水系开关无报错', not evjson(cdp, state_js())['err'])
        sp3b = os.path.join(OUT, 'landscape-3d-dense.png')
        log('截图（密林）：%s (%d B)' % (sp3b, shot(cdp, sp3b)))

        # ── D：返回 2D，城市与数据原样 ──
        cdp.eval("document.querySelector('[data-testid=\"landscape-back\"]').click(); 1")
        time.sleep(0.6)
        s2d_back = evjson(cdp, state_js())
        log('D 返回 2D：%s' % s2d_back)
        expect('D 回 2D 后城市街区/道路数量与布局签名逐字节不变、编辑入口仍在',
               (not s2d_back['form3d'] and s2d_back['zones'] == s2d['zones']
                and s2d_back['routes'] == s2d['routes'] and s2d_back['sig'] == s2d['sig']
                and s2d_back['hasCityBtn'] and s2d_back['hasEditBtn']), (s2d, s2d_back))

        # ── E：反复切换 ──
        cdp.eval("document.querySelector('[data-testid=\"area-form-3d\"]').click(); 1")
        time.sleep(0.8)
        cdp.eval("document.querySelector('[data-testid=\"landscape-back\"]').click(); 1")
        time.sleep(0.5)
        s2d_final = evjson(cdp, state_js())
        expect('E 反复切换不崩且数据不变',
               not s2d_final['form3d'] and s2d_final['sig'] == s2d['sig']
               and s2d_final['zones'] == s2d['zones'], s2d_final)

        # ── F：换到真实陆地节点，验证 3D 林地规模与工具栏位置 ──
        switched = cdp.eval("""(async () => {
          try {
            const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
            const wind = s.nodes.find(n => n.name === '风云线' && n.parentId === '乐园星');
            if (!wind) return JSON.stringify({ ok:false, why:'no node' });
            s.selectArea(wind);
            await new Promise(r => setTimeout(r, 500));
            return JSON.stringify({ ok:true, area:wind.id });
          } catch (e) { return JSON.stringify({ ok:false, err:String(e && e.message) }); }
        })()""")
        log('切到风云线：%s' % switched)
        if not json.loads(switched).get('ok'):
            expect('F 切到陆地节点', False, switched)
        else:
            cdp.eval("document.querySelector('[data-testid=\"area-form-3d\"]').click(); 1")
            wait_for(cdp, "!!document.querySelector('[data-testid=\"landscape-stat\"]')", timeout=30, desc='3D 林地统计')
            time.sleep(1.2)
            sf = evjson(cdp, state_js())
            log('F 3D 地表（风云线）：%s' % sf)
            bar = evjson(cdp, """(() => {
              const b = document.querySelector('.landscape-bar');
              const a = document.querySelector('.app-topbar') || document.querySelector('.top-bar');
              if (!b) return JSON.stringify({ ok:false, why:'no bar' });
              const r = b.getBoundingClientRect();
              return JSON.stringify({ ok:true, top: Math.round(r.top), height: Math.round(r.height),
                appTop: a ? Math.round(a.getBoundingClientRect().bottom) : null });
            })()""")
            log('F 工具栏位置：%s' % bar)
            nforest = int(sf['stat'].split(' 株林地')[0].strip()) if ' 株林地' in sf['stat'] else -1
            expect('F1 真实陆地节点长出成规模林地且无报错',
                   sf['form3d'] and sf['canvas'] and nforest >= 50 and not sf['err'], (sf['stat'], sf['err']))
            expect('F2 3D 工具栏未被全局顶栏遮挡',
                   bar.get('ok') and bar.get('top', 0) >= (bar.get('appTop') or 0) - 1, bar)
            sp3f = os.path.join(OUT, 'landscape-3d-forest.png')
            log('截图（3D 真实林地）：%s (%d B)' % (sp3f, shot(cdp, sp3f)))
            expect('F3 细节来源可见（行星裁切 + 局部细化）',
                   '细节 ×3' in sf['stat'] and '100×100' in sf['stat'] and '来自行星裁切' in sf['stat'], sf['stat'])

            # 细节 1× / 4× 同机位 A/B
            def set_detail(v):
                ev(cdp, """(() => {
                  const el = document.querySelector('[data-testid="landscape-detail"]');
                  el.value = '%d'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
                })()""" % v)
                time.sleep(0.7)
                return evjson(cdp, state_js())

            s1 = set_detail(1)
            sp1 = os.path.join(OUT, 'landscape-3d-detail1.png')
            log('截图（细节 1×）：%s (%d B) stat=%s' % (sp1, shot(cdp, sp1), s1['stat']))
            s4 = set_detail(4)
            sp4 = os.path.join(OUT, 'landscape-3d-detail4.png')
            log('截图（细节 4×）：%s (%d B) stat=%s' % (sp4, shot(cdp, sp4), s4['stat']))
            expect('F4 细节倍率生效（1×=34×34，4×=133×133）且无报错',
                   '34×34' in s1['stat'] and '133×133' in s4['stat']
                   and not s1['err'] and not s4['err'], (s1['stat'], s4['stat']))

            # ── G：地形笔刷（拖一笔抬升 → 撤销 → 重做）──
            cdp.eval("document.querySelector('[data-testid=\"landscape-brush\"]').click(); 1")
            time.sleep(0.4)
            gb = evjson(cdp, """(() => {
              const q = (id) => document.querySelector('[data-testid="' + id + '"]');
              const bar = q('landscape-brush-bar');
              const c = q('landscape-canvas');
              const r = c ? c.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
              return JSON.stringify({
                bar: !!bar,
                tools: ['raise', 'lower', 'smooth', 'flatten'].every((t) => !!q('brush-tool-' + t)),
                undoDisabled: q('brush-undo') ? q('brush-undo').disabled : null,
                redoDisabled: q('brush-redo') ? q('brush-redo').disabled : null,
                cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2),
              });
            })()""")
            log('G1 笔刷条：%s' % gb)
            expect('G1 打开地形笔刷：工具条 + 4 工具齐 + 撤销/重做初始灰禁',
                   gb.get('bar') and gb.get('tools') and gb.get('undoDisabled') is True
                   and gb.get('redoDisabled') is True, gb)

            x, y = gb['cx'], gb['cy']
            cdp.send('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': x, 'y': y,
                                                  'button': 'left', 'buttons': 1, 'clickCount': 1})
            time.sleep(0.08)
            for d in range(1, 10):
                cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': x + d * 2, 'y': y + d,
                                                      'button': 'left', 'buttons': 1})
                time.sleep(0.06)
            cdp.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': x + 18, 'y': y + 9,
                                                  'button': 'left', 'buttons': 0, 'clickCount': 1})
            time.sleep(1.0)
            gb2 = evjson(cdp, """(() => {
              const q = (id) => document.querySelector('[data-testid="' + id + '"]');
              return JSON.stringify({
                undoDisabled: q('brush-undo').disabled,
                redoDisabled: q('brush-redo').disabled,
                err: (document.querySelector('[data-testid="landscape-error"]') || {}).textContent || '',
              });
            })()""")
            log('G2 拖一笔后：%s' % gb2)
            expect('G2 左键拖一笔抬升后撤销可点、无报错',
                   gb2.get('undoDisabled') is False and not gb2.get('err'), gb2)
            spg = os.path.join(OUT, 'landscape-brush-after.png')
            log('截图（笔刷抬升后）：%s (%d B)' % (spg, shot(cdp, spg)))

            cdp.eval("document.querySelector('[data-testid=\"brush-undo\"]').click(); 1")
            time.sleep(0.8)
            gb3 = evjson(cdp, """(() => {
              const q = (id) => document.querySelector('[data-testid="' + id + '"]');
              return JSON.stringify({ undoDisabled: q('brush-undo').disabled, redoDisabled: q('brush-redo').disabled });
            })()""")
            expect('G3 撤销后回到无可撤销、重做可点', gb3.get('undoDisabled') is True and gb3.get('redoDisabled') is False, gb3)
            cdp.eval("document.querySelector('[data-testid=\"brush-redo\"]').click(); 1")
            time.sleep(0.8)
            gb4 = evjson(cdp, """(() => {
              const q = (id) => document.querySelector('[data-testid="' + id + '"]');
              return JSON.stringify({ undoDisabled: q('brush-undo').disabled, redoDisabled: q('brush-redo').disabled });
            })()""")
            expect('G4 重做后撤销又可点、重做灰禁', gb4.get('undoDisabled') is False and gb4.get('redoDisabled') is True, gb4)

            cdp.eval("document.querySelector('[data-testid=\"landscape-brush\"]').click(); 1")
            time.sleep(0.2)
            # 异常退出恢复弹窗（周期备份竞态）会挡住后续交互，丢弃即可
            cdp.eval("(() => { const b = document.querySelector('.recovery-overlay .btn-discard'); if (b) b.click(); return 1; })()")
            # ── H：木桥与营地近景留证（滚轮缩放到河道）
            x, y = gb['cx'], gb['cy']
            for _ in range(5):
                cdp.send('Input.dispatchMouseEvent', {'type': 'mouseWheel', 'x': x, 'y': y,
                                                      'deltaX': 0, 'deltaY': -120, 'button': 'none', 'buttons': 0})
                time.sleep(0.08)
            time.sleep(1.0)
            sh = evjson(cdp, """(() => JSON.stringify({
              stat: (document.querySelector('[data-testid="landscape-stat"]')||{}).textContent||'',
              err: (document.querySelector('[data-testid="landscape-error"]')||{}).textContent||'',
            }))()""")
            sph = os.path.join(OUT, 'landscape-crossing-close.png')
            log('截图（木桥营地近景）：%s (%d B) stat=%s' % (sph, shot(cdp, sph), sh['stat']))
            expect('H 木桥与营地生成且近景无报错', '木桥+营地' in sh['stat'] and not sh['err'], sh)
            cdp.eval("document.querySelector('[data-testid=\"landscape-back\"]').click(); 1")
            time.sleep(0.4)
    finally:
        for h in reversed(handles):
            try:
                subprocess.run(['taskkill', '/PID', str(h.proc.pid), '/T', '/F'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:
                pass
        try:
            rt.teardown_mock()
        except Exception as exc:
            log('teardown_mock 失败：%s' % exc)

    log('=== %s（%d 项失败）===' % ('PASS' if not fails else 'FAIL', len(fails)))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
