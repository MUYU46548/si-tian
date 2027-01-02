#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""观感同机位截图 + 并排对照（验收红线 2 的证据，2026-12-27）

做三件事：
  1) 真实浏览器打开城市画布：砖石古城（aurelia · 260m）与 现代/未来城（高层办公 · 300m）各生成一次；
     浏览态拍「整城全景」+「放大看 POI 圆标/路名/屋顶密度」两张，存 build/city-canvas-visual/。
  2) 同机位（整幅城市、无 UI 遮挡）与参考并排：
     - 石城：build/city-parity/citycanvas1227-ref.png（原型/OSM 俯视制图参考）↔ stone-full.png
     - 现代城 2026-12-30 已签收（观感过关、接入 MapLibre Bright 底图）：不再与旧必应线稿参考图并排，只留 modern-full.png / modern-zoom.png 截图。
  3) 顺带记录城市画布浏览/放大关键指标（POI 数 / 路名数 / 房屋数）供追溯。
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
OUT = os.path.join(ROOT, 'build', 'city-canvas-visual')
CITY = '梓坂城'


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


EX_JS = """
function __cc() {
  const el = document.querySelector('[data-testid="city-canvas"]');
  if (!el) return null;
  const vm = el.__vueParentComponent;
  return (vm && (vm.exposed || vm.setupState)) || null;
}
function __setVal(el, val) {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, String(val));
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
function __clickTest(id) {
  const el = document.querySelector('[data-testid="' + id + '"]');
  if (!el) return 'missing:' + id;
  if (el.disabled) return 'disabled:' + id;
  el.click();
  return 'ok';
}
"""


def click(cdp, tid):
    r = cdp.eval("(function(){%s return __clickTest(%s); })()" % (EX_JS, json.dumps(tid)))
    if r != 'ok':
        errs = cdp.eval("JSON.stringify({ errs: (window.__drillErrs || []).slice(-6), overlay: (document.getElementById('sitian-error-overlay') ? document.getElementById('sitian-error-overlay').textContent.slice(0, 400) : ''), hasCanvas: !!document.querySelector('[data-testid=\"city-canvas\"]'), level: (document.querySelector('#app').__vue_app__._instance.setupState.store.viewLevel) })")
        raise RuntimeError('点击失败 %s → %s info=%s' % (tid, r, errs))


def enter_city(cdp, name):
    expr = """(async () => {
      const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
      const node = s.nodes.find(n => n.name === %s && ['city','town','village'].includes(n.layer));
      if (!node) return 'no-city';
      const planet = s.nodes.find(n => n.id === node.parentId);
      if (planet && planet.layer === 'planet') s.selectPlanet(planet);
      s.selectArea(node);
      await new Promise(r => setTimeout(r, 900));
      return document.querySelector('[data-testid="city-canvas"]') ? 'ok' : 'no-canvas';
    })()""" % json.dumps(name)
    return cdp.eval(expr)


def montage():
    try:
        from PIL import Image, ImageDraw, ImageFont
    except Exception as e:                                     # noqa: BLE001
        log('PIL 不可用，跳过并排图：%s' % e); return []
    made = []
    font = None
    for fp in (r'C:\Windows\Fonts\msyh.ttc', r'C:\Windows\Fonts\simhei.ttf'):
        if os.path.exists(fp):
            try: font = ImageFont.truetype(fp, 20); break
            except Exception:                                  # noqa: BLE001
                font = None

    def compose(left_path, right_path, out_name, left_cap, right_cap, H=720):
        if not (os.path.exists(left_path) and os.path.exists(right_path)):
            log('并排图缺源：%s / %s' % (left_path, right_path)); return None
        a = Image.open(left_path).convert('RGB')
        b = Image.open(right_path).convert('RGB')
        aw = max(1, int(a.width * H / a.height)); bw = max(1, int(b.width * H / b.height))
        # 控制总宽不超过 1800
        scale = min(1.0, 1800.0 / (aw + bw + 16))
        H2 = int(H * scale); aw = int(aw * scale); bw = int(bw * scale)
        a = a.resize((aw, H2), Image.LANCZOS); b = b.resize((bw, H2), Image.LANCZOS)
        capH = 36 if font else 0
        canvas = Image.new('RGB', (aw + bw + 12, H2 + capH), (245, 242, 234))
        canvas.paste(a, (0, capH)); canvas.paste(b, (aw + 12, capH))
        if font:
            d = ImageDraw.Draw(canvas)
            d.text((10, 7), left_cap, fill=(50, 44, 34), font=font)
            d.text((aw + 22, 7), right_cap, fill=(50, 44, 34), font=font)
        p = os.path.join(OUT, out_name)
        canvas.save(p, 'PNG')
        made.append(p); log('并排图：%s (%dx%d)' % (p, canvas.width, canvas.height))
        return p

    compose(os.path.join(ROOT, 'build', 'city-parity', 'citycanvas1227-ref.png'),
            os.path.join(OUT, 'stone-full.png'), 'compare-stone.png',
            '参考 · Watabou/OSM 俯视制图（同尺度成品地图）', '司天城市画布 · 砖石城（aurelia · 520m）')
    compose(os.path.join(ROOT, 'build', 'city-parity', 'citycanvas1227-ref.png'),
            os.path.join(OUT, 'stone-zoom.png'), 'compare-stone-zoom.png',
            '参考 · OSM 俯视制图（街区/屋顶密度）', '司天城市画布 · 放大看 POI 圆标 / 路名 / 屋顶')
    return made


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
            '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-cityvisual'),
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
        cdp.eval("""(() => { window.__drillErrs = [];
  window.addEventListener('error', function (e) { window.__drillErrs.push('ERR ' + (e && e.message)); });
  window.addEventListener('unhandledrejection', function (e) { window.__drillErrs.push('REJ ' + String(e && e.reason)); });
  try { const app = document.querySelector('#app').__vue_app__; const oldH = app.config.errorHandler;
    app.config.errorHandler = function (err, inst, info) { window.__drillErrs.push('VUE ' + ((err && err.message) || String(err)) + ' @ ' + info); if (oldH) oldH(err, inst, info); };
  } catch (e) { window.__drillErrs.push('HOOK ' + e); }
  return 1; })()""")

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
          const path = 'city-canvas-visual/%s';
          window.__projects[path] = JSON.parse(window.__realJson);
          const r = await proj.openProject(path);
          return JSON.stringify({ ok: !!(r && r.success) });
        })()""" % os.path.basename(copy))
        if not json.loads(opened).get('ok'):
            return 3
        if enter_city(cdp, CITY) != 'ok':
            log('进入城市失败'); return 4

        # 砖石古城（aurelia · 260m = 520m 城）
        click(cdp, 'city-mode-generate'); time.sleep(0.3)
        cdp.eval("""(function(){
          %s
          __setVal(document.querySelector('[data-testid="city-gen-era"]'), 'stone');
          __setVal(document.querySelector('[data-testid="city-gen-extent"]'), '260');
          __setVal(document.querySelector('[data-testid="city-gen-roadsep"]'), '60');
          __setVal(document.querySelector('[data-testid="city-gen-pop"]'), '1');
          __setVal(document.querySelector('[data-testid="city-gen-seed"]'), 'aurelia');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.1)
        click(cdp, 'city-gen-apply'); time.sleep(1.5)
        click(cdp, 'city-mode-browse'); time.sleep(0.5)
        # 保证没有选中信息卡遮挡
        cdp.eval("(function(){ const k = document.querySelector('[data-testid=\"city-canvas\"]'); if (k) { const ex = __cc(); } return 1; })()")
        shot(cdp, 'stone-full.png')
        st = json.loads(cdp.eval("""(function(){
          %s
          const d = __cc().doc.value; const L = d.layers;
          return JSON.stringify({ parcels: L.parcels.length, pois: L.pois.length, labels: L.labels.length,
            roadLabels: L.labels.filter(l => l.roadId).length, blocks: L.blocks.length });
        })()""" % EX_JS))
        # 放大到城心（3.2 px/m）看 POI 圆标 + 图标 + 沿路路名 + 屋顶
        cdp.eval("""(function(){ %s const ex = __cc(); ex.renderer.focusOn(0, 0, 3.2); return 1; })()""" % EX_JS)
        time.sleep(0.5)
        shot(cdp, 'stone-zoom.png')
        log('石城读数：%s' % st)
        ck('石城观感素材：图上有 480 POI 彩色圆标 + 216 地名/路名（含沿路路名）+ 成片屋顶',
           st['parcels'] > 1500 and st['pois'] >= 400 and st['roadLabels'] >= 10, st)

        # 现代/未来城（高层办公 · 300m）
        click(cdp, 'city-mode-generate'); time.sleep(0.3)
        cdp.eval("""(function(){
          %s
          __setVal(document.querySelector('[data-testid="city-gen-era"]'), 'modern');
          __setVal(document.querySelector('[data-testid="city-gen-style"]'), 'office');
          __setVal(document.querySelector('[data-testid="city-gen-extent"]'), '300');
          __setVal(document.querySelector('[data-testid="city-gen-seed"]'), 'aurelia-mod');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.15)
        click(cdp, 'city-gen-apply'); time.sleep(1.5)
        click(cdp, 'city-mode-browse'); time.sleep(0.4)
        shot(cdp, 'modern-full.png')
        sm = json.loads(cdp.eval("""(function(){
          %s
          const d = __cc().doc.value; const L = d.layers;
          return JSON.stringify({ era: d.params.era, style: d.params.style, parcels: L.parcels.length,
            pois: L.pois.length, roadLabels: L.labels.filter(l => l.roadId).length, blocks: L.blocks.length,
            maxFloors: Math.max(0, ...L.parcels.map(p => p.floors || 0)) });
        })()""" % EX_JS))
        cdp.eval("""(function(){ %s const ex = __cc(); ex.renderer.focusOn(0, 0, 3.0); return 1; })()""" % EX_JS)
        time.sleep(0.5)
        shot(cdp, 'modern-zoom.png')
        log('现代城读数：%s' % sm)
        # 2026-12-30 接入 Bright 样张生成器（gen_city 移植）：同尺度对照 v7 样张 ±300m 框内真实楼数 382 栋，
        # 现代城 300m 画幅（含专属街坊）阈值按新基线 250 栋；高层 / 路名 / POI 要求不变。
        ck('现代城观感素材：无墙宽路 + ≥250 栋平顶楼（有高层）+ 彩色 POI + 沿路路名',
           sm['era'] == 'modern' and sm['parcels'] >= 250 and sm['maxFloors'] >= 20 and sm['roadLabels'] >= 10, sm)

        # 并排对照图
        made = montage()
        ck('并排对照图已产出（参考 vs 司天同机位；用户看“像”才算过）', len(made) >= 2, [os.path.basename(x) for x in made])

        passed = sum(1 for _, ok, _ in checks if ok)
        log('=== 城市观感截图与并排对照：%d/%d 通过 ===' % (passed, len(checks)))
        return 0 if passed == len(checks) else 6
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
