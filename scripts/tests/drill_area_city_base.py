#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机验证：AreaMap“城市底稿”参数面板（12-23）。

副本项目 roundtrip.sitian → 乐园星 → 丰竹镇：
  A 点“城市底稿”→ 面板出现（默认 半径 300 / 街距 60 / 种子=区域 id）→ 点“生成”→ 街区/道路出现，面板收起
  B undo 一条 → 回 0；redo → 恢复
  C 再开面板 → 回显上次参数 → 点“换一个”换种子 → 生成 → 布局与第一次不同（同参数换种子）
  D 改城市半径 500 → 生成 → 同一套街区/道路按比例放大（数量不变、坐标签名变；2026-12-26 起城市按原型窗口归一化，半径=物理尺度）
  E 同参数再生成 → 数量不叠加（= 上次）、布局逐字节同（可复现）
  F 面板“生成”按钮 elementFromPoint 命中（不被遮挡）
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
from lib.cdp import CDP, eval_json, wait_for                             # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402

SOURCE = os.path.join(ROOT, 'build', 'final-acceptance', 'roundtrip.sitian')
OUT = os.path.join(ROOT, 'build', 'verify-area-citybase-1223')
PLANET = '乐园星'
AREA = '丰竹镇'

STORE = "const s = document.querySelector('#app').__vue_app__._instance.setupState.store; const aid = s.currentArea.id;"

SIG_JS = STORE + """
const sig = JSON.stringify([s.areaZones[aid].map(z => z.points), s.areaRoutes[aid].map(r => r.points)]);
let h = 0;
for (let i = 0; i < sig.length; i++) h = (h * 31 + sig.charCodeAt(i)) | 0;
"""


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


def counts_js():
    return """(async () => {
      %s
      await new Promise(r => setTimeout(r, 300));
      return JSON.stringify({
        zones: (s.areaZones[aid] || []).length,
        routes: (s.areaRoutes[aid] || []).length,
        markers: (s.areaMarkers[aid] || []).length,
        canUndo: s.canUndo, undoLabel: s.undoLabel,
      });
    })()""" % STORE


def panel_js():
    return """(() => {
      const p = document.querySelector('[data-testid="area-citybase-panel"]');
      const q = (id) => document.querySelector('[data-testid="' + id + '"]');
      const val = (id) => { const el = q(id); return el ? el.value : null; };
      return JSON.stringify({
        open: !!p,
        extent: val('area-citybase-extent'),
        roadSep: val('area-citybase-roadsep'),
        seed: val('area-citybase-seed'),
        warn: !!q('area-citybase-warn'),
      });
    })()"""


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
            const path = 'verify-citybase-1223/%s';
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

        # confirm 打桩（重生成会弹 confirm；headless 弹窗会阻塞）
        cdp.eval("window.__origConfirm = window.confirm; window.confirm = () => true; 1")

        # ── A：点按钮 → 面板出现 → 默认参数 → 点生成 ──
        open1 = cdp.eval("""(async () => {
          const b = document.querySelector('[data-testid="area-city-base"]');
          if (!b) return 'no-btn';
          b.click();
          await new Promise(r => setTimeout(r, 100));
          return 'opened';
        })()""")
        log('点城市底稿：%s' % open1)
        if open1 != 'opened':
            return 5
        p1 = json.loads(cdp.eval(panel_js()))
        log('面板（默认）：%s' % p1)

        # F：生成按钮命中测试（不被遮挡）
        hit = cdp.eval("""(() => {
          const b = document.querySelector('[data-testid="area-citybase-generate"]');
          if (!b) return JSON.stringify({ hit:false, why:'no-btn' });
          const r = b.getBoundingClientRect();
          const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return JSON.stringify({ hit: !!(el && (el === b || b.contains(el))),
            x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
            top: el ? (el.getAttribute && el.getAttribute('data-testid')) || el.tagName : null });
        })()""")
        log('生成按钮命中：%s' % hit)

        sp = os.path.join(OUT, 'citybase-panel-open.png')
        log('截图（面板打开）：%s (%d B)' % (sp, shot(cdp, sp)))

        cdp.eval("document.querySelector('[data-testid=\"area-citybase-generate\"]').click(); 1")
        time.sleep(1.0)
        a1 = json.loads(cdp.eval(counts_js()))
        log('A 默认生成后：%s' % a1)
        p1b = json.loads(cdp.eval(panel_js()))
        log('生成后面板：%s' % p1b)
        s1 = os.path.join(OUT, 'citybase-a-default.png')
        log('截图：%s (%d B)' % (s1, shot(cdp, s1)))

        sig1 = cdp.eval("(async () => { %s await new Promise(r => setTimeout(r, 100)); return String(h); })()" % SIG_JS)
        log('A 布局签名：%s' % sig1)

        # ── B：undo 一条 → 0；redo → 恢复 ──
        undo1 = cdp.eval("""(async () => {
          %s
          s.undo();
          await new Promise(r => setTimeout(r, 300));
          const afterUndo = (s.areaZones[aid] || []).length;
          s.redo();
          await new Promise(r => setTimeout(r, 300));
          const afterRedo = (s.areaZones[aid] || []).length;
          return JSON.stringify({ afterUndo, afterRedo });
        })()""" % STORE)
        log('B undo/redo：%s' % undo1)

        # ── C：再开面板（回显参数）→ 换一个种子 → 生成 → 布局不同 ──
        cdp.eval("document.querySelector('[data-testid=\"area-city-base\"]').click(); 1")
        time.sleep(0.15)
        p2 = json.loads(cdp.eval(panel_js()))
        log('C 面板（回显）：%s' % p2)
        cdp.eval("document.querySelector('[data-testid=\"area-citybase-dice\"]').click(); 1")
        time.sleep(0.15)
        p2b = json.loads(cdp.eval(panel_js()))
        log('C 换种子后：%s' % p2b)
        cdp.eval("document.querySelector('[data-testid=\"area-citybase-generate\"]').click(); 1")
        time.sleep(1.0)
        a2 = json.loads(cdp.eval(counts_js()))
        log('C 换种子生成后：%s' % a2)
        sig2 = cdp.eval("(async () => { %s await new Promise(r => setTimeout(r, 100)); return String(h); })()" % SIG_JS)
        log('C 布局签名：%s' % sig2)
        s2 = os.path.join(OUT, 'citybase-b-seed.png')
        log('截图：%s (%d B)' % (s2, shot(cdp, s2)))

        # ── D：改城市半径 500 → 生成 → 街区更多 ──
        cdp.eval("document.querySelector('[data-testid=\"area-city-base\"]').click(); 1")
        time.sleep(0.15)
        set_ext = cdp.eval("""(async () => {
          const el = document.querySelector('[data-testid="area-citybase-extent"]');
          if (!el) return 'no-input';
          el.value = '500';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise(r => setTimeout(r, 50));
          const q = document.querySelector('[data-testid="area-citybase-extent"]');
          return q ? q.value : 'gone';
        })()""")
        log('D 设城市半径：%s' % set_ext)
        time.sleep(0.15)
        cdp.eval("document.querySelector('[data-testid=\"area-citybase-generate\"]').click(); 1")
        time.sleep(1.2)
        a3 = json.loads(cdp.eval(counts_js()))
        log('D 半径 500 生成后：%s' % a3)
        sig3 = cdp.eval("(async () => { %s await new Promise(r => setTimeout(r, 100)); return String(h); })()" % SIG_JS)
        log('D 布局签名：%s' % sig3)
        s3 = os.path.join(OUT, 'citybase-c-extent500.png')
        log('截图：%s (%d B)' % (s3, shot(cdp, s3)))

        # ── E：同参数再生成 → 不叠加 + 布局逐字节同（可复现） ──
        cdp.eval("document.querySelector('[data-testid=\"area-city-base\"]').click(); 1")
        time.sleep(0.15)
        p3 = json.loads(cdp.eval(panel_js()))
        log('E 面板（应保留半径 500 / 同种子）：%s' % p3)
        cdp.eval("document.querySelector('[data-testid=\"area-citybase-generate\"]').click(); 1")
        time.sleep(1.2)
        a4 = json.loads(cdp.eval(counts_js()))
        log('E 同参数再生成后：%s' % a4)
        sig4 = cdp.eval("(async () => { %s await new Promise(r => setTimeout(r, 100)); return String(h); })()" % SIG_JS)

        u = json.loads(undo1)
        log('E 签名一致：%s vs %s' % (sig3, sig4))

        # ── F：地点检索与快速跳转（问卷 T1=D：POI 数百个必须找得到）──
        f_expr = r"""(async () => {
          const el = document.querySelector('[data-testid="area-place-search"]');
          if (!el) return JSON.stringify({ ok:false, why:'no search input' });
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, '衙署');
          el.focus();
          el.dispatchEvent(new Event('input', { bubbles: true }));
          await new Promise(r => setTimeout(r, 250));
          const panel = document.querySelector('[data-testid="area-place-search-panel"]');
          const items = Array.from(document.querySelectorAll('[data-testid^="area-place-jump-"]'));
          const vm = document.querySelector('.area-map-container').__vueParentComponent.setupState;
          const vt0 = vm.renderer.getViewTransform();
          if (items.length) items[0].click();
          await new Promise(r => setTimeout(r, 150));
          const vt1 = vm.renderer.getViewTransform();
          const fp = vm.focusHighlightPoint;
          const sel = vm.selectedMarker;
          return JSON.stringify({
            ok: true, panel: !!panel, matches: items.length,
            query: vm.placeQuery, open: vm.placeSearchOpen, nMatches: vm.placeMatches.length,
            diag: { areaMarkers: vm.areaMarkers.length, areaTexts: vm.areaTexts.length },
            moved: Math.abs(vt1.x - vt0.x) + Math.abs(vt1.y - vt0.y) > 1,
            highlighted: !!fp && fp.name === '衙署',
            selected: !!sel && sel.name === '衙署',
          });
        })()"""
        f_ok, f = eval_json(cdp, f_expr, required=('ok',), desc='地点检索跳转')
        log('F 地点检索跳转：%s' % json.dumps(f, ensure_ascii=False) if f_ok else 'F 失败：%s' % f)

        # ── G：地点表导入导出（问卷 T2=C：JSON/CSV + 一条 undo 追加）──
        g_expr = r"""(async () => {
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          const btn = q('area-points-io');
          if (!btn) return JSON.stringify({ ok:false, why:'no io button' });
          btn.click();
          await new Promise(r => setTimeout(r, 120));
          const vm = document.querySelector('.area-map-container').__vueParentComponent.setupState;
          const s = vm.store, aid = s.currentArea.id;
          const m0 = (s.areaMarkers[aid] || []).length, t0 = (s.areaTextLabels[aid] || []).length;
          q('area-points-export-json').click();
          await new Promise(r => setTimeout(r, 100));
          const exportMsg = (q('area-points-msg') && q('area-points-msg').textContent) || '';
          const json = JSON.stringify({ schema: 'sitian.areaPoints', version: '1.0.0',
            markers: [{ name: '导入测试·驿', icon: 'home', x: 12, y: 34 }],
            texts: [{ text: '导入测试·街', x: 15, y: 36 }] });
          const file = new File([json], 'import.json', { type: 'application/json' });
          const dt = new DataTransfer(); dt.items.add(file);
          const input = q('area-points-file');
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise(r => setTimeout(r, 150));
          const preview = (q('area-points-preview') && q('area-points-preview').textContent) || '';
          const confirm = q('area-points-confirm');
          if (confirm) confirm.click();
          await new Promise(r => setTimeout(r, 150));
          const m1 = (s.areaMarkers[aid] || []).length, t1 = (s.areaTextLabels[aid] || []).length;
          const label = s.undoLabel;
          s.undo();
          await new Promise(r => setTimeout(r, 100));
          const m2 = (s.areaMarkers[aid] || []).length, t2 = (s.areaTextLabels[aid] || []).length;
          return JSON.stringify({
            ok: true, exportMsg, preview: preview.slice(0, 60),
            addedM: m1 - m0, addedT: t1 - t0, undoLabel: label,
            undoneM: m2 - m0, undoneT: t2 - t0,
          });
        })()"""
        g_ok, g = eval_json(cdp, g_expr, required=('ok',), desc='地点表导入导出')
        log('G 地点表导入导出：%s' % json.dumps(g, ensure_ascii=False) if g_ok else 'G 失败：%s' % g)

        # ── H：浏览态帧时间读数（520 标记 + 180 地名 + 烘好底稿位图 + 地形瓦片）──
        h_expr = r"""(() => {
          const vm = document.querySelector('.area-map-container').__vueParentComponent.setupState;
          const t0 = performance.now();
          for (let i = 0; i < 12; i++) vm.renderer.renderNow();
          const avg = (performance.now() - t0) / 12;
          return JSON.stringify({ ok: true, avgMs: Math.round(avg * 100) / 100,
            markers: vm.areaMarkers.length, texts: vm.areaTexts.length,
            scale: vm.renderer.getViewTransform().scale });
        })()"""
        h_ok, h = eval_json(cdp, h_expr, required=('ok',), desc='浏览态帧时间')
        log('H 浏览态帧时间：%s' % json.dumps(h, ensure_ascii=False) if h_ok else 'H 失败：%s' % h)

        ok = (p1['open'] and p1['extent'] == '300' and p1['roadSep'] == '60' and bool(p1['seed'])
              and json.loads(hit)['hit']
              and a1['zones'] > 0 and a1['routes'] > 0 and a1['canUndo']
              and a1['undoLabel'] == '生成城市底稿'
              and not p1b['open']
              and u['afterUndo'] == 0 and u['afterRedo'] == a1['zones']
              and p2['open'] and p2['seed'] == p1['seed'] and p2['warn']
              and p2b['seed'] != p1['seed']
              and a2['zones'] > 0 and sig2 != sig1
              and set_ext == '500' and a3['zones'] == a2['zones'] and sig3 != sig2
              and p3['extent'] == '500' and p3['seed'] == p2b['seed']
              and a4['zones'] == a3['zones'] and sig4 == sig3
              and f_ok and f.get('panel') and f.get('matches') >= 1 and f.get('moved')
              and f.get('highlighted') and f.get('selected')
              and g_ok and '已导出' in g.get('exportMsg', '') and '校验通过' in g.get('preview', '')
              and g.get('addedM') == 1 and g.get('addedT') == 1
              and '导入地点表' in g.get('undoLabel', '')
              and g.get('undoneM') == 0 and g.get('undoneT') == 0
              and h_ok and h.get('avgMs', 999) < 60)
        if not ok:
            log('FAIL 明细：F=%s G=%s H=%s' % (f if f_ok else f, g if g_ok else g, h if h_ok else h))
            log('FAIL 明细：p1=%s hit=%s a1=%s p1b=%s u=%s p2=%s p2b=%s a2=%s sig1=%s sig2=%s a3=%s sig3=%s sig4=%s p3=%s a4=%s' % (
                p1, hit, a1, p1b, u, p2, p2b, a2, sig1, sig2, a3, sig3, sig4, p3, a4))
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
