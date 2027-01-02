#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机全链路演练（2026-12-27）：城市画布（CityCanvas）

覆盖验收红线 1 + 3 的城市侧读数：
  A 选城进入城市画布（梓坂城 → CityCanvas，不再落 AreaMap）
  B 生成态：砖石古城（参数面板真点）→ 底稿呈现；未手改只存参数（cityDoc 0 字节）；耗时 ≤1s
  C 浏览态：搜索“衙署”→ 定位/信息卡；名字当桥三源检索（司天文字 + 外部文稿桩 + 知识库提示）
  D 编辑态全图层抽样：路 / 房屋 / 标注 / POI / 城门 / 河 / 湖 / 绿地 / 地标（CDP 真鼠标点击/拖拽）
     + 改属性（改名）/ 拖动 POI / 撤销重做 / 删除
  E 锁定（对象 + 街区）→ 改参数重生成：锁定内容不动、未锁内容重算、备份可恢复
  F 退出重开（closeProject → openProject）：手改 + 锁定不丢（读回 .sitian）
  G 导出 PNG（saveExportFile 桩记录字节）
  H 现代/未来城：另一座城生成 modern + office 风格（无墙无壕/宽路/平顶楼/高层/彩色 POI）+ 截图
  I 性能读数：生成 ≤1s、编辑帧 ≤33ms、重生成 ≤1.5s、手改整份 ≤2.5MB、未改城 cityDoc 0 字节
截图存 build/city-canvas-drill/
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
OUT = os.path.join(ROOT, 'build', 'city-canvas-drill')
CITY1 = '梓坂城'
CITY2 = '风神城'
PLANET = '乐园星'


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
  const ex = vm && (vm.exposed || vm.setupState);
  return ex || null;
}
function __doc() { const ex = __cc(); return ex && ex.doc ? ex.doc.value : null; }
function __screenOf(x, y) {
  const ex = __cc();
  const cvs = ex.canvas.value;
  const r = cvs.getBoundingClientRect();
  const v = ex.view;
  return { x: r.left + v.ox + x * v.k, y: r.top + v.oy - y * v.k };
}
function __setVal(el, val) {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype
    : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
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


def mouse(cdp, x, y, typ='mousePressed', button='left', click_count=1, modifiers=0):
    cdp.send('Input.dispatchMouseEvent', {
        'type': typ, 'x': float(x), 'y': float(y), 'button': button,
        'clickCount': click_count, 'modifiers': modifiers,
        'buttons': 1 if typ != 'mouseReleased' and typ != 'mouseMoved' else (1 if typ == 'mouseMoved' else 0),
    })


def tap(cdp, x, y):
    cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x), 'y': float(y)})
    mouse(cdp, x, y, 'mousePressed')
    mouse(cdp, x, y, 'mouseReleased')


def alt_tap(cdp, x, y):
    """Alt + 点按（顶点编辑里 = 删点）"""
    cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x), 'y': float(y), 'modifiers': 1})
    mouse(cdp, x, y, 'mousePressed', modifiers=1)
    mouse(cdp, x, y, 'mouseReleased', modifiers=1)


def dblclick(cdp, x, y):
    """真双击（两次 clickCount 1→2 的 press/release，浏览器才会发 dblclick）"""
    cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x), 'y': float(y)})
    mouse(cdp, x, y, 'mousePressed', click_count=1)
    mouse(cdp, x, y, 'mouseReleased', click_count=1)
    time.sleep(0.06)
    mouse(cdp, x, y, 'mousePressed', click_count=2)
    mouse(cdp, x, y, 'mouseReleased', click_count=2)


def drag(cdp, x0, y0, x1, y1, steps=6):
    cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x0), 'y': float(y0)})
    mouse(cdp, x0, y0, 'mousePressed')
    for i in range(1, steps + 1):
        x = x0 + (x1 - x0) * i / steps
        y = y0 + (y1 - y0) * i / steps
        cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x), 'y': float(y), 'button': 'left', 'buttons': 1})
        time.sleep(0.02)
    mouse(cdp, x1, y1, 'mouseReleased')


def shift_drag(cdp, x0, y0, x1, y1, steps=6):
    """Shift + 拖（框选）：按下 / 移动 / 松开全程带 Shift（modifiers=8）"""
    cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x0), 'y': float(y0), 'modifiers': 8})
    mouse(cdp, x0, y0, 'mousePressed', modifiers=8)
    for i in range(1, steps + 1):
        x = x0 + (x1 - x0) * i / steps
        y = y0 + (y1 - y0) * i / steps
        cdp.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': float(x), 'y': float(y), 'button': 'left', 'buttons': 1, 'modifiers': 8})
        time.sleep(0.02)
    mouse(cdp, x1, y1, 'mouseReleased', modifiers=8)


def doc_status(cdp):
    expr = """(function(){
      %s
      const ex = __cc(); if (!ex) return JSON.stringify({ ok:false, why:'no city-canvas' });
      const d = ex.doc.value; const L = d.layers || {};
      const st = ex.status();
      return JSON.stringify({
        ok: true, id: d.id, name: d.name, era: (d.params||{}).era || (d.meta||{}).era,
        style: (d.params||{}).style || (d.meta||{}).style,
        roads: (L.roads||[]).length, blocks: (L.blocks||[]).length, parcels: (L.parcels||[]).length,
        pois: (L.pois||[]).length, labels: (L.labels||[]).length, landmarks: (L.landmarks||[]).length,
        walls: (L.walls||[]).length, gates: (L.walls && L.walls[0] && L.walls[0].gates || []).length,
        rivers: ((L.water && L.water.rivers) || []).length, lakes: ((L.water && L.water.lakes) || []).length,
        flat: (L.parcels||[]).filter(p => p.flat).length,
        maxFloors: Math.max(0, ...(L.parcels||[]).map(p => p.floors || 0)),
        customRoads: (L.roads||[]).filter(r => r.custom).length,
        customParcels: (L.parcels||[]).filter(p => p.custom).length,
        customLabels: (L.labels||[]).filter(p => p.custom).length,
        customPois: (L.pois||[]).filter(p => p.custom).length,
        customBlocks: (L.blocks||[]).filter(p => p.custom).length,
        customLm: (L.landmarks||[]).filter(p => p.custom).length,
        customRivers: (((L.water && L.water.rivers) || []).filter(p => p.custom)).length,
        customLakes: (((L.water && L.water.lakes) || []).filter(p => p.custom)).length,
        status: st, frame: d.frame, view: { k: ex.view.k, ox: ex.view.ox, oy: ex.view.oy },
      });
    })()""" % EX_JS
    ok, v = eval_json(cdp, expr, required=('ok',), desc='城市画布状态')
    if not ok:
        raise RuntimeError('读状态失败：%s' % (v,))
    return v


def project_city(cdp, city_id):
    expr = """(function(){
      const app = document.querySelector('#app').__vue_app__;
      const pinia = app.config.globalProperties.$pinia;
      return import('/src/store/projectStore.js').then(m => {
        const p = m.useProjectStore(pinia);
        const c = (p.project && p.project.cities) || {};
        const rec = c[%s] || null;
        return JSON.stringify({
          has: !!rec,
          keys: rec ? Object.keys(rec) : [],
          params: rec ? rec.params : null,
          docBytes: rec && rec.doc ? JSON.stringify(rec.doc).length : 0,
          locks: rec && rec.locks ? rec.locks : null,
          docLocks: rec && rec.doc && rec.doc.locks ? rec.doc.locks : null,
          version: p.project ? p.project.version : null,
          citiesKeys: Object.keys(c),
        });
      });
    })()""" % json.dumps(city_id)
    ok, v = eval_json(cdp, expr, required=('has',), desc='项目城市存档')
    if not ok:
        raise RuntimeError('读项目存档失败：%s' % (v,))
    return v


def enter_city(cdp, name):
    expr = """(async () => {
      try {
        %s
        const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
        const node = s.nodes.find(n => n.name === %s && ['city','town','village'].includes(n.layer));
        if (!node) return JSON.stringify({ ok:false, why:'no city node' });
        const planet = s.nodes.find(n => n.id === node.parentId);
        if (planet && planet.layer === 'planet') s.selectPlanet(planet);
        s.selectArea(node);
        await new Promise(r => setTimeout(r, 900));
        return JSON.stringify({ ok: true, id: node.id, layer: node.layer, viewLevel: s.viewLevel, hasCanvas: !!document.querySelector('[data-testid="city-canvas"]') });
      } catch (e) { return JSON.stringify({ ok:false, err:String(e && e.message) }); }
    })()""" % (EX_JS, json.dumps(name))
    ok, v = eval_json(cdp, expr, required=('ok',), desc='进入城市')
    if not ok or not v.get('ok'):
        raise RuntimeError('进城市失败：%s' % (v,))
    return v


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
            '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-citycanvas'),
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

        # 打开副本项目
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
            const path = 'city-canvas-drill/%s';
            window.__projects[path] = JSON.parse(window.__realJson);
            const r = await proj.openProject(path);
            return JSON.stringify({ ok: !!(r && r.success), err: (r && r.error) || '' });
          } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); }
        })()""" % os.path.basename(copy))
        log('打开副本：%s' % opened)
        if not json.loads(opened).get('ok'):
            return 3

        # saveExportFile 桩：记录导出字节
        cdp.eval("""(() => {
          window.__LAST_EXPORT__ = null;
          if (window.sitianAPI) {
            window.sitianAPI.saveExportFile = async (opts) => {
              window.__LAST_EXPORT__ = { bytes: (opts && opts.dataUrl || '').length, name: (opts && opts.defaultName) || '' };
              return { success: true, path: '/mock/' + ((opts && opts.defaultName) || 'city.png') };
            };
          }
          return 1;
        })()""")

        # ── A 进入城市画布 ──
        ent = enter_city(cdp, CITY1)
        log('A 进入城市：%s' % ent)
        ck('A 城市节点进入专属城市画布（CityCanvas，viewLevel 仍为 area）',
           ent.get('hasCanvas') and ent.get('viewLevel') == 'area', ent)
        st0 = doc_status(cdp)
        ck('A 未手改城市按默认参数现场生成（有街区/路/POI/标注）',
           st0['ok'] and st0['blocks'] > 0 and st0['roads'] > 0 and st0['pois'] >= 100, {'blocks': st0['blocks'], 'pois': st0['pois']})
        saved0 = project_city(cdp, CITY1)
        ck('A 没动过的城 0 字节入 .sitian（cities 里连条目都没有）', not saved0['has'], saved0)
        shot(cdp, '01-city-enter.png')

        # ── B 生成态：石城 ──
        click(cdp, 'city-mode-generate')
        time.sleep(0.3)
        shot(cdp, '02-gen-panel.png')
        cdp.eval("""(function(){
          %s
          __setVal(document.querySelector('[data-testid="city-gen-era"]'), 'stone');
          __setVal(document.querySelector('[data-testid="city-gen-extent"]'), '260');
          __setVal(document.querySelector('[data-testid="city-gen-roadsep"]'), '60');
          __setVal(document.querySelector('[data-testid="city-gen-pop"]'), '1');
          __setVal(document.querySelector('[data-testid="city-gen-seed"]'), 'aurelia');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.15)
        t_gen = time.time()
        click(cdp, 'city-gen-apply')
        time.sleep(1.6)
        st1 = doc_status(cdp)
        log('B 石城生成：%s' % json.dumps({k: st1[k] for k in ['era', 'roads', 'blocks', 'parcels', 'pois', 'labels', 'gates']}, ensure_ascii=False))
        py_gen_ms = (time.time() - t_gen) * 1000
        ck('B 石城生成成功（砖石城：有城墙/城门/街区/宗地/POI/标注）',
           st1['era'] == 'stone' and st1['walls'] > 0 and st1['gates'] > 0 and st1['blocks'] > 20 and st1['parcels'] > 200,
           {'blocks': st1['blocks'], 'parcels': st1['parcels'], 'gates': st1['gates']})
        saved1 = project_city(cdp, CITY1)
        ck('B 未手改只存参数：cities 记录无 doc（cityDoc 0 字节），params 落盘',
           saved1['has'] and saved1['docBytes'] == 0 and 'doc' not in saved1['keys'] and (saved1['params'] or {}).get('seed') == 'aurelia',
           saved1)
        gen_ms = st1['status']['saved'] and 0 or 0
        # 读取组件记录的 lastGenerateMs
        lg = cdp.eval("(function(){ %s const ex=__cc(); return JSON.stringify({ genMs: ex.lastGenerateMs.value, bakeMs: ex.baseBakeMs(), frameMs: ex.lastFrameMs() }); })()" % EX_JS)
        lgj = json.loads(lg)
        ck('B 生成耗时 ≤ 1s（含底图烘焙）', lgj.get('genMs', 99999) <= 1000, lgj)
        shot(cdp, '03-stone-generated.png')

        # ── C 浏览 + 搜索 + 名字当桥 ──
        click(cdp, 'city-mode-browse')
        time.sleep(0.2)
        # 搜索“衙署”
        cdp.eval("""(function(){
          %s
          const el = document.querySelector('[data-testid="city-search"]');
          el.focus(); __setVal(el, '衙署');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.3)
        srch = cdp.eval("""(function(){
          const items = Array.from(document.querySelectorAll('[data-testid^="city-search-item-"]'));
          return JSON.stringify({ n: items.length, names: items.slice(0,3).map(b => b.textContent.trim().slice(0,30)) });
        })()""")
        srj = json.loads(srch)
        ck('C 搜索“衙署”有匹配项', srj['n'] >= 1, srj)
        cdp.eval("""(function(){ const b = document.querySelector('[data-testid="city-search-item-0"]'); if (b) b.click(); return 1; })()""")
        time.sleep(0.4)
        info = json.loads(cdp.eval("""(function(){
          const card = document.querySelector('[data-testid="city-info-card"]');
          const nm = document.querySelector('[data-testid="city-info-name"]');
          return JSON.stringify({ card: !!card, name: nm ? nm.textContent : '' });
        })()"""))
        ck('C 点搜索结果 → 信息卡显示地名', info['card'] and info['name'], info)
        shot(cdp, '04-browse-info.png')

        # 名字当桥：先给项目实体加一段含“衙署”的描述 + 桩外部文稿
        cdp.eval("""(async () => {
          const app = document.querySelector('#app').__vue_app__;
          const pinia = app.config.globalProperties.$pinia;
          const { useProjectStore } = await import('/src/store/projectStore.js');
          const proj = useProjectStore(pinia);
          const eid = Object.values(proj.project.entities).find(e => e.layer === 'planet' || e.layer === 'region' || e.layer === 'city');
          if (eid) proj.updateEntity(eid.id, { description: '城中最气派的衙署，红墙青瓦，门前有石狮。' });
          if (window.sitianAPI) {
            window.sitianAPI.ronghuaSearch = async (q) => ({ success: true, results: [
              { title: '文稿样章·卷三.md', snippet: '……穿过牌坊便是' + q + '，檐下挂着旧匾……', full: '正文节选：绕过照壁，迎面便是' + q + '。红漆大门半掩，门槛磨得发亮。' },
            ] });
          }
          return 1;
        })()""")
        click(cdp, 'city-bridge-open')
        time.sleep(1.0)
        bridge = json.loads(cdp.eval("""(function(){
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          const cnt = (k) => document.querySelectorAll('[data-testid^="city-bridge-result-' + k + '-"]').length;
          const panel = q('city-bridge-panel');
          const groups = { obsidian: cnt('obsidian'), sitian: cnt('sitian'), ronghua: cnt('ronghua') };
          const rh = q('city-bridge-result-ronghua-0');
          if (rh) rh.click();
          return JSON.stringify({ panel: !!panel, groups, query: q('city-bridge-query') ? q('city-bridge-query').value : '' });
        })()"""))
        time.sleep(0.4)
        detail = json.loads(cdp.eval("""(function(){
          const d = document.querySelector('[data-testid="city-bridge-detail"]');
          return JSON.stringify({ detail: !!d, html: d ? d.innerHTML.slice(0, 200) : '', mark: !!(d && d.querySelector('mark')) });
        })()"""))
        ck('C 名字当桥：三源分组（司天文字与外部文稿有命中；知识库给提示/结果不崩）',
           bridge['panel'] and bridge['query'] == '衙署' and bridge['groups']['sitian'] >= 1 and bridge['groups']['ronghua'] >= 1,
           bridge)
        ck('C 点命中结果 → 展示原文并高亮关键字', detail['detail'] and detail['mark'], {'mark': detail['mark']})
        shot(cdp, '05-name-bridge.png')
        cdp.eval("""(function(){ const b = document.querySelector('[data-testid="city-bridge-panel"] .cc-x'); if (b) b.click(); return 1; })()""")
        time.sleep(0.2)

        # ── D 编辑态全图层抽样 ──
        click(cdp, 'city-mode-edit')
        time.sleep(0.3)
        canvas_rect = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const r = ex.canvas.value.getBoundingClientRect();
          return JSON.stringify({ l: r.left, t: r.top, w: r.width, h: r.height });
        })()""" % EX_JS))
        CX = canvas_rect['l'] + canvas_rect['w'] / 2
        CY = canvas_rect['t'] + canvas_rect['h'] / 2

        # 1) 画道路：连续两点 + 完成
        click(cdp, 'tool-road')
        p1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(-40, 20)); })()" % EX_JS))
        p2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(40, 30)); })()" % EX_JS))
        tap(cdp, p1['x'], p1['y']); time.sleep(0.1)
        tap(cdp, p2['x'], p2['y']); time.sleep(0.15)
        click(cdp, 'tool-finish'); time.sleep(0.35)
        st_road = doc_status(cdp)
        ck('D 画道路：新路 +1 且自动 custom/锁定', st_road['customRoads'] == 1, {'customRoads': st_road['customRoads']})

        # 2) 画房屋：拖矩形
        click(cdp, 'tool-house')
        q1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(-70, 55)); })()" % EX_JS))
        q2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(-56, 43)); })()" % EX_JS))
        drag(cdp, q1['x'], q1['y'], q2['x'], q2['y'])
        time.sleep(0.35)
        st_house = doc_status(cdp)
        ck('D 画房屋：新宗地 +1 且 custom', st_house['customParcels'] == 1, {'customParcels': st_house['customParcels']})

        # 3) 加标注
        click(cdp, 'tool-label')
        cdp.eval("""(function(){ %s const el = document.querySelector('[data-testid="tool-label-text"]'); __setVal(el, '演练标注·望江亭'); return 1; })()""" % EX_JS)
        time.sleep(0.1)
        l1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(65, -35)); })()" % EX_JS))
        tap(cdp, l1['x'], l1['y']); time.sleep(0.35)
        st_label = doc_status(cdp)
        ck('D 加标注：新标注 +1 且 custom', st_label['customLabels'] == 1, {'customLabels': st_label['customLabels']})

        # 4) 加 POI
        click(cdp, 'tool-poi')
        cdp.eval("""(function(){ %s __setVal(document.querySelector('[data-testid="tool-poi-preset"]'), '0'); return 1; })()""" % EX_JS)
        pp = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(20, -50)); })()" % EX_JS))
        tap(cdp, pp['x'], pp['y']); time.sleep(0.35)
        st_poi = doc_status(cdp)
        ck('D 加 POI：新 POI +1 且 custom', st_poi['customPois'] == 1, {'customPois': st_poi['customPois']})

        # 5) 城门：点城墙上的一个点
        gate_pt = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc();
          const w = (d.layers.walls || [])[0];
          if (!w || !w.loop || !w.loop.length) return JSON.stringify({ ok:false });
          const p = w.loop[Math.floor(w.loop.length * 0.3)];
          const s = __screenOf(p[0], p[1]);
          return JSON.stringify({ ok:true, x:s.x, y:s.y, gates: w.gates.length });
        })()""" % EX_JS))
        ck('D 城墙点可取（石城有墙）', gate_pt.get('ok'), gate_pt)
        click(cdp, 'tool-gate')
        tap(cdp, gate_pt['x'], gate_pt['y']); time.sleep(0.35)
        st_gate = doc_status(cdp)
        ck('D 开门：城门 +1', st_gate['gates'] == gate_pt['gates'] + 1, {'before': gate_pt['gates'], 'after': st_gate['gates']})

        # 6) 画河（两点 + 完成）
        click(cdp, 'tool-river')
        r1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(-90, -70)); })()" % EX_JS))
        r2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(-75, -95)); })()" % EX_JS))
        tap(cdp, r1['x'], r1['y']); time.sleep(0.08)
        tap(cdp, r2['x'], r2['y']); time.sleep(0.12)
        click(cdp, 'tool-finish'); time.sleep(0.35)
        st_river = doc_status(cdp)
        ck('D 画河：新河 +1 且 custom', st_river['customRivers'] == 1, {'customRivers': st_river['customRivers']})

        # 7) 画湖
        click(cdp, 'tool-lake')
        lk = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(80, 60)); })()" % EX_JS))
        tap(cdp, lk['x'], lk['y']); time.sleep(0.35)
        st_lake = doc_status(cdp)
        ck('D 画湖：新湖 +1 且 custom', st_lake['customLakes'] == 1, {'customLakes': st_lake['customLakes']})

        # 8) 画绿地（拖矩形）
        click(cdp, 'tool-green')
        g1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(85, 20)); })()" % EX_JS))
        g2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(105, 5)); })()" % EX_JS))
        drag(cdp, g1['x'], g1['y'], g2['x'], g2['y']); time.sleep(0.35)
        st_green = doc_status(cdp)
        ck('D 画绿地：新街区 +1 且 custom', st_green['customBlocks'] == 1, {'customBlocks': st_green['customBlocks']})

        # 9) 加地标
        click(cdp, 'tool-landmark')
        lm = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(-30, -20)); })()" % EX_JS))
        tap(cdp, lm['x'], lm['y']); time.sleep(0.35)
        st_lm = doc_status(cdp)
        ck('D 加地标：新地标 +1 且 custom', st_lm['customLm'] == 1, {'customLm': st_lm['customLm']})
        shot(cdp, '06-edit-all-layers.png')

        # 10) 选择 POI → 改属性 / 拖动 / 撤销重做 / 删除（删除临时地标）
        click(cdp, 'tool-select')
        pp2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(20, -50)); })()" % EX_JS))
        tap(cdp, pp2['x'], pp2['y']); time.sleep(0.3)
        sel = json.loads(cdp.eval("(function(){ %s const st = __cc().status(); return JSON.stringify(st.selected); })()" % EX_JS))
        ck('D 点选 POI：选中态与底部选中条出现',
           sel and sel.get('layer') == 'poi' and bool(cdp.eval("document.querySelector('[data-testid=\"city-selection-bar\"]') ? 1 : 0")), sel)
        # 改名称
        poi_id = sel['id']
        cdp.eval("""(function(){
          %s
          const el = document.querySelector('[data-testid="prop-name"]');
          __setVal(el, '手建茶馆·改');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.35)
        nm = json.loads(cdp.eval("(function(){ %s const d=__doc(); const p=d.layers.pois.find(q=>q.id===%s); return JSON.stringify({ name:p && p.name, locked:(d.locks.objects||[]).includes(%s) }); })()" % (EX_JS, json.dumps(poi_id), json.dumps(poi_id))))
        ck('D 改 POI 属性：名称已改（且新建对象自动上锁）', nm['name'] == '手建茶馆·改' and nm['locked'], nm)
        # 拖动 POI
        before_pos = json.loads(cdp.eval("(function(){ %s const p=__doc().layers.pois.find(q=>q.id===%s); return JSON.stringify({x:p.x,y:p.y}); })()" % (EX_JS, json.dumps(poi_id))))
        drag(cdp, pp2['x'], pp2['y'], pp2['x'] + 36, pp2['y'] - 18, steps=5)
        time.sleep(0.35)
        after_pos = json.loads(cdp.eval("(function(){ %s const p=__doc().layers.pois.find(q=>q.id===%s); return JSON.stringify({x:p.x,y:p.y}); })()" % (EX_JS, json.dumps(poi_id))))
        ck('D 拖动 POI：坐标改变', abs(after_pos['x'] - before_pos['x']) + abs(after_pos['y'] - before_pos['y']) > 1, {'before': before_pos, 'after': after_pos})
        # 撤销 / 重做（移动）
        click(cdp, 'city-undo'); time.sleep(0.3)
        undo_pos = json.loads(cdp.eval("(function(){ %s const p=__doc().layers.pois.find(q=>q.id===%s); return JSON.stringify({x:p.x,y:p.y}); })()" % (EX_JS, json.dumps(poi_id))))
        click(cdp, 'city-redo'); time.sleep(0.3)
        redo_pos = json.loads(cdp.eval("(function(){ %s const p=__doc().layers.pois.find(q=>q.id===%s); return JSON.stringify({x:p.x,y:p.y}); })()" % (EX_JS, json.dumps(poi_id))))
        ck('D 撤销/重做：移动可回退再重做', abs(undo_pos['x'] - before_pos['x']) < 0.5 and abs(redo_pos['x'] - after_pos['x']) < 0.5,
           {'before': before_pos, 'undo': undo_pos, 'redo': redo_pos})

        # 删除 POI（选中的就是它）
        click(cdp, 'sel-delete'); time.sleep(0.35)
        st_after_del = doc_status(cdp)
        ck('D 删除：POI 数量回到生成底稿数（自建 POI 已删）', st_after_del['customPois'] == 0, {'customPois': st_after_del['customPois']})

        # 先隐藏 POI / 标注 / 房屋 / 道路 / 水系 / 城墙 / 地标 图层（避免先命中它们），再找一块「画布可见区域内、只命中街区」的街区并点选锁定
        HIDE_KEYS = ('pois', 'labels', 'parcels', 'roads', 'water', 'walls', 'landmarks')
        for lk in HIDE_KEYS:
            cdp.eval("(function(){ const el = document.querySelector('[data-testid=\"layer-toggle-%s\"]'); if (el) el.click(); return 1; })()" % lk)
        time.sleep(0.3)
        click(cdp, 'tool-select')
        blk_pt = json.loads(cdp.eval("""(async () => {
          %s
          const ex = __cc(); const d = ex.doc.value;
          const ED = await import('/src/utils/cityEdit.js');
          const hidden = ['pois', 'labels', 'parcels', 'roads', 'walls', 'water', 'landmarks'];
          const cvs = ex.canvas.value; const cr = cvs.getBoundingClientRect();
          const okArea = (sx, sy) => sx > cr.left + 175 && sx < cr.right - 295 && sy > cr.top + 70 && sy < cr.bottom - 70
            && document.elementFromPoint(sx, sy) === cvs;
          const blocks = (d.layers.blocks || []).filter(q => !q.custom).sort((a, b) => (a.cover === 'built' ? 1 : 0) - (b.cover === 'built' ? 1 : 0));
          for (const b of blocks) {
            const cands = [[b.center[0], b.center[1]]];
            for (const q of b.poly) cands.push([(b.center[0] + q[0]) / 2, (b.center[1] + q[1]) / 2]);
            for (const p of b.poly) cands.push([(b.center[0] * 0.4 + p[0] * 0.6), (b.center[1] * 0.4 + p[1] * 0.6)]);
            for (const c of cands) {
              const h = ED.hitTestCity(d, c[0], c[1], 2, { hidden });
              if (!h || h.kind !== 'block' || h.id !== b.id) continue;
              const s = __screenOf(c[0], c[1]);
              if (!okArea(s.x, s.y)) continue;
              return JSON.stringify({ ok: true, id: b.id, x: s.x, y: s.y, cover: b.cover });
            }
          }
          return JSON.stringify({ ok: false, n: blocks.length });
        })()""" % EX_JS))
        ck('E 找到一块画布可见的生成街区', blk_pt.get('ok'), {'id': blk_pt.get('id'), 'cover': blk_pt.get('cover')})
        if blk_pt.get('ok'):
            tap(cdp, blk_pt['x'], blk_pt['y']); time.sleep(0.35)
        sel_blk = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__cc().status().selected); })()" % EX_JS))
        ck('E 点街区内部选中街区（而不是先命中 POI/标注/路）', bool(sel_blk and sel_blk.get('id') == blk_pt.get('id')), sel_blk)
        if sel_blk and sel_blk.get('id') == blk_pt.get('id'):
            click(cdp, 'prop-lock'); time.sleep(0.3)
        for lk in HIDE_KEYS:
            cdp.eval("(function(){ const el = document.querySelector('[data-testid=\"layer-toggle-%s\"]'); if (el) el.click(); return 1; })()" % lk)
        time.sleep(0.25)
        locked_blk = json.loads(cdp.eval("(function(){ %s const ex=__cc(); const st=ex.status(); return JSON.stringify(st.locks); })()" % EX_JS))
        log('E 锁定摘要：%s（选中的是 %s）' % (locked_blk, sel_blk))
        ck('E 已锁住一个生成街区 + 自建对象自动锁', locked_blk.get('blocks', 0) >= 1 and locked_blk.get('objects', 0) >= 3, locked_blk)
        shot(cdp, '07-edit-selection.png')

        # 记录锁定前的自建对象 id 列表
        before_doc = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc();
          return JSON.stringify({
            blockId: %s,
            blockPoly: (d.layers.blocks.find(b => b.id === %s) || {}).poly || null,
            customRoadIds: (d.layers.roads || []).filter(r => r.custom).map(r => r.id),
            customParcelIds: (d.layers.parcels || []).filter(p => p.custom).map(p => p.id),
            customParcelPolys: (d.layers.parcels || []).filter(p => p.custom).map(p => p.poly),
            customLabelIds: (d.layers.labels || []).filter(p => p.custom).map(p => p.id),
            customBlockIds: (d.layers.blocks || []).filter(p => p.custom).map(p => p.id),
            customRiverIds: (((d.layers.water && d.layers.water.rivers) || []).filter(p => p.custom)).map(p => p.id),
            customLakeIds: (((d.layers.water && d.layers.water.lakes) || []).filter(p => p.custom)).map(p => p.id),
            customLmIds: (d.layers.landmarks || []).filter(p => p.custom).map(p => p.id),
            customGateIds: ((((d.layers.walls || [])[0] || {}).gates || []).filter(g => g.custom)).map(g => g.gid),
            blockCount: (d.layers.blocks || []).length,
            roadCount: (d.layers.roads || []).length,
            blockCenters: (d.layers.blocks || []).slice(0, 5).map(b => b.id),
          });
        })()""" % (EX_JS, json.dumps(blk_pt.get('id')), json.dumps(blk_pt.get('id')))))
        # 手改保存体量
        saved_edit = project_city(cdp, CITY1)
        ck('D 手改后整份 cityDoc 入 .sitian 且 ≤ 2.5MB',
           saved_edit['has'] and saved_edit['docBytes'] > 0 and saved_edit['docBytes'] <= 2.5 * 1024 * 1024,
           {'docKB': round(saved_edit['docBytes'] / 1024), 'keys': saved_edit['keys']})

        # ── E 锁定后重生成（换种子，只动未锁） ──
        click(cdp, 'city-mode-generate')
        time.sleep(0.3)
        gen_locks = cdp.eval("document.querySelector('[data-testid=\"city-gen-locks\"]') ? document.querySelector('[data-testid=\"city-gen-locks\"]').textContent.trim() : ''")
        ck('E 生成面板显示锁定提示', '已锁定' in gen_locks, gen_locks[:60])
        cdp.eval("""(function(){
          %s
          __setVal(document.querySelector('[data-testid="city-gen-seed"]'), 'regen-seed-2');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.1)
        t_rg = time.time()
        click(cdp, 'city-gen-apply')
        time.sleep(1.8)
        st2 = doc_status(cdp)
        after_regen = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc();
          const ids = (arr, f) => (arr || []).filter(f || (() => true)).map(x => x.id);
          return JSON.stringify({
            ids: {
              customRoadIds: (d.layers.roads || []).filter(r => r.custom).map(r => r.id),
              customParcelIds: (d.layers.parcels || []).filter(p => p.custom).map(p => p.id),
              customLabelIds: (d.layers.labels || []).filter(p => p.custom).map(p => p.id),
              customBlockIds: (d.layers.blocks || []).filter(p => p.custom).map(p => p.id),
              customRiverIds: (((d.layers.water && d.layers.water.rivers) || []).filter(p => p.custom)).map(p => p.id),
              customLakeIds: (((d.layers.water && d.layers.water.lakes) || []).filter(p => p.custom)).map(p => p.id),
              customLmIds: (d.layers.landmarks || []).filter(p => p.custom).map(p => p.id),
              customGateIds: ((((d.layers.walls || [])[0] || {}).gates || []).filter(g => g.custom)).map(g => g.gid),
            },
            blockPoly: (d.layers.blocks.find(b => b.id === %s) || {}).poly || null,
            regen: d.meta && d.meta.regen ? d.meta.regen : null,
            seed: (d.params || {}).seed,
            report: (document.querySelector('[data-testid="city-gen-report"]') || {}).textContent || '',
            backupBtn: !!document.querySelector('[data-testid="city-gen-restore-backup"]'),
          });
        })()""" % (EX_JS, json.dumps(blk_pt['id']))))
        py_rg_ms = (time.time() - t_rg) * 1000
        ck('E 重生成后锁定内容原样保留（锁定的街区 + 自建路/房/标注/绿地/河/湖/地标）',
           all(after_regen['ids'].get(k) == before_doc[k] for k in after_regen['ids'] if k.startswith('custom')) and
           (not before_doc['blockPoly'] or after_regen['blockPoly'] == before_doc['blockPoly']),
           {'blocksKept': after_regen['blockPoly'] == before_doc['blockPoly'], **{k: len(v) for k, v in after_regen['ids'].items()}})
        ck('E 重生成按新种子重算未锁内容（seed 已换）', after_regen['seed'] == 'regen-seed-2', {'seed': after_regen['seed']})
        ck('E 重生成前自动备份（可恢复按钮可见）', after_regen['backupBtn'], {})
        lg2 = json.loads(cdp.eval("(function(){ %s const ex=__cc(); return JSON.stringify({ genMs: ex.lastGenerateMs.value }); })()" % EX_JS))
        ck('E 重生成耗时 ≤ 1.5s（含锁定合并 + 底图烘焙）', lg2.get('genMs', 99999) <= 1500, lg2)
        shot(cdp, '08-after-regen-locked.png')

        # 恢复备份
        click(cdp, 'city-gen-restore-backup')
        time.sleep(0.9)
        restored = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc();
          return JSON.stringify({ seed: (d.params||{}).seed, blocks: (d.layers.blocks||[]).length,
            hasCustom: (d.layers.parcels||[]).some(p => p.custom) && (d.layers.roads||[]).some(r => r.custom) });
        })()""" % EX_JS))
        ck('E 恢复备份：回到重生成前的城市（种子/自建内容都在）', restored['hasCustom'] and restored['seed'] == 'aurelia', restored)
        # 备份恢复后可撤销（再回来）——这里直接继续停留在恢复后的手改稿

        # ── I 编辑帧时间读数 ──
        click(cdp, 'city-mode-edit')
        time.sleep(0.5)
        frame_rd = json.loads(cdp.eval("""(async () => {
          %s
          const ex = __cc();
          ex.renderer.renderNow();
          const t0 = performance.now();
          for (let i = 0; i < 20; i++) ex.renderer.renderNow();
          const avg = (performance.now() - t0) / 20;
          return JSON.stringify({ avgMs: Math.round(avg * 100) / 100, frameMs: ex.lastFrameMs(), baseBakeMs: ex.baseBakeMs() });
        })()""" % EX_JS))
        ck('I 编辑态单帧 ≤ 33ms（≥30fps）', frame_rd['avgMs'] <= 33, frame_rd)

        # ── F 退出重开不丢 ──
        saved_before_close = project_city(cdp, CITY1)
        re = cdp.eval("""(async () => {
          try {
            const app = document.querySelector('#app').__vue_app__;
            const pinia = app.config.globalProperties.$pinia;
            const { useProjectStore } = await import('/src/store/projectStore.js');
            const proj = useProjectStore(pinia);
            const sr = await proj.saveProject({ label: 'city-drill' });
            const path = 'city-canvas-drill/%s';
            const stored = window.__projects[path];
            const storedCity = stored && stored.cities && stored.cities[%s];
            await proj.closeProject();
            await new Promise(r => setTimeout(r, 500));
            const r2 = await proj.openProject(path);
            return JSON.stringify({ saved: !!(sr && sr.success), reopened: !!(r2 && r2.success),
              storedVersion: stored ? stored.version : null,
              storedDocKB: storedCity && storedCity.doc ? Math.round(JSON.stringify(storedCity.doc).length / 1024) : 0,
              storedLocks: storedCity && storedCity.locks ? storedCity.locks : null });
          } catch (e) { return JSON.stringify({ saved:false, err:String(e && e.message) }); }
        })()""" % (os.path.basename(copy), json.dumps(CITY1)))
        rej = json.loads(re)
        log('F 退出重开：%s' % json.dumps(rej, ensure_ascii=False)[:200])
        stored_locks = rej.get('storedLocks') or {}
        ck('F 保存 → 关闭 → 重开项目：磁盘副本里版本 ≥ 1.1.0 且手改整份 doc + 锁定都在',
           rej.get('saved') and rej.get('reopened') and rej.get('storedVersion') in ('1.1.0', '1.2.0') and rej.get('storedDocKB', 0) > 0 and
           len(stored_locks.get('objects') or []) >= 2 and len(stored_locks.get('blocks') or []) >= 1, rej)
        ent2 = enter_city(cdp, CITY1)
        st_after_reopen = doc_status(cdp)
        reopen_flags = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc();
          return JSON.stringify({
            authored: __cc().authored.value,
            hasCustomRoad: (d.layers.roads||[]).some(r => r.custom),
            hasCustomParcel: (d.layers.parcels||[]).some(p => p.custom),
            hasCustomLabel: (d.layers.labels||[]).some(p => p.custom),
            hasCustomRiver: (((d.layers.water && d.layers.water.rivers)||[]).some(p => p.custom)),
            hasCustomLake: (((d.layers.water && d.layers.water.lakes)||[]).some(p => p.custom)),
          });
        })()""" % EX_JS))
        ck('F 重开城市画布读回手改稿（不丢自建路/房/标注/河/湖）',
           ent2.get('hasCanvas') and reopen_flags.get('authored') and reopen_flags.get('hasCustomRoad') and reopen_flags.get('hasCustomParcel')
           and reopen_flags.get('hasCustomLabel') and reopen_flags.get('hasCustomRiver') and reopen_flags.get('hasCustomLake'),
           reopen_flags)
        shot(cdp, '09-after-reopen.png')

        # ── G 导出 PNG ──
        click(cdp, 'city-export-png')
        exp = None
        for _ in range(48):                       # 导出是异步（等底图 load + idle + 合成），轮询到结果为止（最多 12s）
            time.sleep(0.25)
            exp = json.loads(cdp.eval("JSON.stringify(window.__LAST_EXPORT__ || null)"))
            if exp and exp.get('bytes', 0) > 0:
                break
        ck('G 导出 PNG：saveExportFile 收到有效 PNG dataUrl（>20KB）', exp and exp.get('bytes', 0) > 20000 and exp.get('name', '').endswith('.png'), exp)

        # ── H 现代/未来城（另一座城） ──
        ent_m = enter_city(cdp, CITY2)
        time.sleep(0.4)
        click(cdp, 'city-mode-generate')
        time.sleep(0.3)
        cdp.eval("""(function(){
          %s
          __setVal(document.querySelector('[data-testid="city-gen-era"]'), 'modern');
          __setVal(document.querySelector('[data-testid="city-gen-style"]'), 'office');
          __setVal(document.querySelector('[data-testid="city-gen-extent"]'), '300');
          __setVal(document.querySelector('[data-testid="city-gen-seed"]'), 'modern-drill');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.15)
        click(cdp, 'city-gen-apply')
        time.sleep(1.6)
        st_m = doc_status(cdp)
        lg_m = json.loads(cdp.eval("(function(){ %s const ex=__cc(); return JSON.stringify({ genMs: ex.lastGenerateMs.value }); })()" % EX_JS))
        ck('H 现代城生成：无墙无壕 / 宽路 / 平顶楼高层 / 彩色 POI / 耗时 ≤1s',
           st_m['era'] == 'modern' and st_m['style'] == 'office' and st_m['walls'] == 0 and st_m['flat'] == st_m['parcels'] and st_m['maxFloors'] >= 20
           and st_m['pois'] >= 120 and lg_m.get('genMs', 99999) <= 1000,
           {'era': st_m['era'], 'walls': st_m['walls'], 'parcels': st_m['parcels'], 'maxFloors': st_m['maxFloors'], 'ms': lg_m.get('genMs')})
        # 2026-12-30 接入 MapLibre Bright 底图：现代城必须真的由 MapLibre 出图（底图实例就绪 + 建筑源有数据）
        mm_ok = False
        mm_info = {}
        for _ in range(30):
            mm_info = json.loads(cdp.eval("(function(){ %s const ex=__cc(); return JSON.stringify(ex.modernMapInfo ? ex.modernMapInfo() : null); })()" % EX_JS)) or {}
            if mm_info.get('ready') and (mm_info.get('buildingCount') or 0) > 0:
                mm_ok = True
                break
            time.sleep(0.3)
        ck('H 现代城底图：MapLibre GL 实例就绪且建筑源有数据（Bright 样式出图）',
           mm_ok and mm_info.get('poiVisible') is True and mm_info.get('roadVisible') is True, mm_info)
        saved_m = project_city(cdp, CITY2)
        ck('H 现代城未手改：只存参数（cityDoc 0 字节）', saved_m['has'] and saved_m['docBytes'] == 0 and (saved_m['params'] or {}).get('era') == 'modern', saved_m)
        click(cdp, 'city-mode-browse')
        time.sleep(0.35)
        shot(cdp, '10-modern-city.png')
        # 另一套风格（中式住宅）也出一张截图
        click(cdp, 'city-mode-generate'); time.sleep(0.25)
        cdp.eval("""(function(){ %s __setVal(document.querySelector('[data-testid="city-gen-style"]'), 'china'); return 1; })()""" % EX_JS)
        time.sleep(0.1)
        click(cdp, 'city-gen-apply'); time.sleep(1.4)
        click(cdp, 'city-mode-browse'); time.sleep(0.3)
        shot(cdp, '11-modern-china-style.png')

        # ── H2 从空白起手：清空成白纸城 → 手画一条路 ──
        click(cdp, 'city-mode-generate'); time.sleep(0.3)
        click(cdp, 'city-gen-blank'); time.sleep(0.8)
        blank_st = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const d = ex.doc.value; const L = d.layers || {};
          return JSON.stringify({ mode: ex.mode.value, generator: (d.meta || {}).generator,
            blocks: (L.blocks||[]).length, parcels: (L.parcels||[]).length, roads: (L.roads||[]).length,
            hasEditTools: !!document.querySelector('[data-testid="city-edit-tools"]') });
        })()""" % EX_JS))
        ck('H2 从空白起手：清成白纸城并自动切到编辑态（无街区/无路/无楼）',
           blank_st.get('mode') == 'edit' and blank_st.get('generator') == 'blank' and blank_st.get('blocks') == 0 and blank_st.get('roads') == 0 and blank_st.get('hasEditTools'),
           blank_st)
        click(cdp, 'tool-road')
        bp1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(-60, -20)); })()" % EX_JS))
        bp2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(65, 15)); })()" % EX_JS))
        tap(cdp, bp1['x'], bp1['y']); time.sleep(0.1)
        tap(cdp, bp2['x'], bp2['y']); time.sleep(0.15)
        click(cdp, 'tool-finish'); time.sleep(0.4)
        blank2 = doc_status(cdp)
        ck('H2 白纸城上手画一条路成功（custom 路 +1）', blank2['customRoads'] == 1, {'customRoads': blank2['customRoads']})
        shot(cdp, '12-blank-city.png')

        # ── J 第二轮：顶点级编辑（拖点 / 双击加点 / Alt 删点）· 平滑曲线 · 画桥 · 8 套 OFMP 风格 ──
        # H2 画完的路处于选中态；切到选择工具 → 拖端点手柄改形状
        click(cdp, 'tool-select'); time.sleep(0.25)
        vinfo = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const d = __doc();
          const sel = ex.status().selected;
          const rd = (d.layers.roads || []).find(r => r.id === (sel && sel.id));
          if (!rd) return JSON.stringify({ ok: false, sel });
          const p = rd.pts[rd.pts.length - 1];
          const s = __screenOf(p[0], p[1]);
          return JSON.stringify({ ok: true, id: rd.id, n: rd.pts.length, px: p[0], py: p[1], x: s.x, y: s.y });
        })()""" % EX_JS))
        ck('J 手画的路处于选中态（显示可拖顶点手柄）', vinfo.get('ok') and vinfo.get('n') == 2, vinfo)
        if vinfo.get('ok'):
            drag(cdp, vinfo['x'], vinfo['y'], vinfo['x'] + 44, vinfo['y'] - 28, steps=5)
            time.sleep(0.4)
        v_after = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const rd = (d.layers.roads || []).find(r => r.id === %s);
          if (!rd) return JSON.stringify({ n: 0 });
          return JSON.stringify({ px: rd.pts[rd.pts.length - 1][0], py: rd.pts[rd.pts.length - 1][1], n: rd.pts.length });
        })()""" % (EX_JS, json.dumps(vinfo.get('id')))))
        ck('J 拖顶点手柄：路端点被拖动（形状真的改了）',
           abs(v_after.get('px', 0) - vinfo.get('px', 0)) > 1 or abs(v_after.get('py', 0) - vinfo.get('py', 0)) > 1,
           {'before': [vinfo.get('px'), vinfo.get('py')], 'after': [v_after.get('px'), v_after.get('py')]})

        # 双击路中线 → 边上加一个顶点
        mid = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const rd = (d.layers.roads || []).find(r => r.id === %s);
          const a = rd.pts[0], b = rd.pts[1];
          const s = __screenOf((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
          return JSON.stringify({ x: s.x, y: s.y, n: rd.pts.length });
        })()""" % (EX_JS, json.dumps(vinfo.get('id')))))
        dblclick(cdp, mid['x'], mid['y']); time.sleep(0.5)
        n_after_add = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const rd = (d.layers.roads || []).find(r => r.id === %s);
          return JSON.stringify({ n: rd.pts.length, pts: rd.pts });
        })()""" % (EX_JS, json.dumps(vinfo.get('id')))))
        ck('J 双击路中线加点：折线顶点 +1', n_after_add.get('n') == mid['n'] + 1, {'before': mid['n'], 'after': n_after_add.get('n')})

        # 勾“平滑曲线”：路变成弯道（smooth:true 落进 cityDoc；渲染走 bezier）
        smooth_el = cdp.eval("!!document.querySelector('[data-testid=\"prop-smooth\"]')")
        click(cdp, 'prop-smooth'); time.sleep(0.35)
        sm = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const rd = (d.layers.roads || []).find(r => r.id === %s);
          return JSON.stringify({ smooth: !!(rd && rd.smooth), undo: __cc().undoStack.value.length });
        })()""" % (EX_JS, json.dumps(vinfo.get('id')))))
        ck('J 平滑曲线：勾选后路 smooth=true（弯道；可撤销）', smooth_el and sm.get('smooth'), sm)
        shot(cdp, '13-edit2-vertex-smooth.png')

        # Alt + 点新加的顶点 → 删掉这个顶点（顶点数 -1）
        av = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const rd = (d.layers.roads || []).find(r => r.id === %s);
          const p = rd.pts[1];
          const s = __screenOf(p[0], p[1]);
          return JSON.stringify({ x: s.x, y: s.y, n: rd.pts.length });
        })()""" % (EX_JS, json.dumps(vinfo.get('id')))))
        alt_tap(cdp, av['x'], av['y']); time.sleep(0.45)
        n_after_del = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const rd = (d.layers.roads || []).find(r => r.id === %s);
          return JSON.stringify({ n: rd.pts.length });
        })()""" % (EX_JS, json.dumps(vinfo.get('id')))))
        ck('J Alt+点顶点：删掉一个顶点', n_after_del.get('n') == av['n'] - 1, {'before': av['n'], 'after': n_after_del.get('n')})

        # 画桥工具：在河/湖上按下一岸拖到另一岸
        base_bridges = json.loads(cdp.eval("(function(){ %s return JSON.stringify({ n: ((__doc().layers.bridges) || []).length }); })()" % EX_JS))['n']
        click(cdp, 'tool-bridge'); time.sleep(0.2)
        b1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(20, -35)); })()" % EX_JS))
        b2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(62, -50)); })()" % EX_JS))
        drag(cdp, b1['x'], b1['y'], b2['x'], b2['y'], steps=4); time.sleep(0.45)
        bridge_st = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc();
          const arr = (d.layers.bridges || []).filter(b => b.custom);
          const b = arr[arr.length - 1];
          return JSON.stringify({ n: (d.layers.bridges || []).length, custom: arr.length, kind: b && b.kind, grade: b && b.grade,
            sel: __cc().status().selected, locked: b ? ((d.locks.objects || []).includes(b.id)) : false });
        })()""" % EX_JS))
        ck('J 画桥：按住拖一条线 → 新桥 +1（custom / kind=pair / 自动上锁 / 选中）',
           bridge_st.get('n') == base_bridges + 1 and bridge_st.get('kind') == 'pair' and bridge_st.get('custom') == 1 and bridge_st.get('locked'),
           bridge_st)
        shot(cdp, '14-edit2-bridge.png')

        # 现代城：生成面板风格库 9 项（自动 + 8 套 OFMP 模板）；换欧式住宅生成成功
        ent_m2 = enter_city(cdp, CITY2); time.sleep(0.45)
        click(cdp, 'city-mode-generate'); time.sleep(0.3)
        n_style_opts = cdp.eval("document.querySelectorAll('[data-testid=\"city-gen-style\"] option').length")
        ck('J 现代城生成面板：风格库 9 项（自动 + 8 套 OFMP 模板）', n_style_opts == 9, {'options': n_style_opts})
        cdp.eval("""(function(){
          %s
          __setVal(document.querySelector('[data-testid="city-gen-era"]'), 'modern');
          __setVal(document.querySelector('[data-testid="city-gen-style"]'), 'europe');
          __setVal(document.querySelector('[data-testid="city-gen-extent"]'), '300');
          __setVal(document.querySelector('[data-testid="city-gen-seed"]'), 'modern-europe');
          return 1;
        })()""" % EX_JS)
        time.sleep(0.15)
        click(cdp, 'city-gen-apply'); time.sleep(1.5)
        st_e = doc_status(cdp)
        e_styles = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc();
          const set = Array.from(new Set((d.layers.parcels || []).map(p => p.style)));
          return JSON.stringify({ styles: set, parcels: (d.layers.parcels || []).length, maxFloors: Math.max(0, ...(d.layers.parcels || []).map(p => p.floors || 0)) });
        })()""" % EX_JS))
        ck('J 欧式住宅（OFMP）现代城生成：楼全用 europe 模板且能出城',
           st_e['era'] == 'modern' and st_e['style'] == 'europe' and e_styles.get('styles') == ['europe'] and e_styles.get('parcels', 0) >= 100,
           {'style': st_e['style'], **e_styles})
        click(cdp, 'city-mode-browse'); time.sleep(0.35)
        shot(cdp, '15-modern-europe-style.png')

        # ── K 编辑器全卷（2027-01-02）：操作条 14 项 · 吸附底栏 · 主题 3 套 · 对象总览 · Shift 框选 ·
        #    多选变换手柄 · 撤销 50 步 + 动作名 · 数值属性 · 复制粘贴 · 街区重抽 · 手画过水桥 · 画城墙 ──
        ent_k = enter_city(cdp, CITY1)
        time.sleep(0.45)
        click(cdp, 'city-mode-edit'); time.sleep(0.45)
        k0 = json.loads(cdp.eval("""(function(){
          %s
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          const all = Array.from(document.querySelectorAll('[data-testid="city-ops-bar"] button'));
          const opBtns = all.filter(b => (b.getAttribute('data-testid') || '').indexOf('op-') === 0);
          const boolBtns = all.filter(b => (b.getAttribute('data-testid') || '').indexOf('bool-') === 0);
          const chk = (id) => { const el = q(id); return el ? !!el.checked : null; };
          const eraOpts = q('tool-era') ? Array.from(q('tool-era').options).map(o => o.value) : [];
          return JSON.stringify({ mode: __cc().mode.value, ops: opBtns.length,
            opsWithTitle: opBtns.filter(b => (b.title || '').trim().length > 0).length,
            opLabels: opBtns.map(b => (b.textContent || '').trim()), bools: boolBtns.length,
            snapbar: !!q('city-snap-bar'), snapObject: chk('snap-object'), snapAngle: chk('snap-angle'), snapGrid: chk('snap-grid'),
            toolWall: !!q('tool-wall'), toolXbridge: !!q('tool-xbridge'), toolWallThick: !!q('tool-wall-thick'),
            eraOpts: eraOpts, themeBtns: ['theme-paper', 'theme-ink', 'theme-celadon'].filter(t => !!q(t)).length,
            undoLimit: __cc().status().undoLimit });
        })()""" % EX_JS))
        log('K 编辑器入口：%s' % json.dumps(k0, ensure_ascii=False)[:300])
        ck('K 操作条：14 个几何操作 + 3 个面布尔按钮（每个按钮都有中文名和前置条件提示）',
           k0.get('mode') == 'edit' and k0.get('ops') == 14 and k0.get('opsWithTitle') == 14 and k0.get('bools') == 3
           and len(k0.get('opLabels') or []) == 14,
           {'ops': k0.get('ops'), 'bools': k0.get('bools'), 'labels': k0.get('opLabels')})
        ck('K 吸附底栏：对象吸附默认开，角度线 / 网格默认关',
           k0.get('snapbar') and k0.get('snapObject') is True and k0.get('snapAngle') is False and k0.get('snapGrid') is False,
           {'object': k0.get('snapObject'), 'angle': k0.get('snapAngle'), 'grid': k0.get('snapGrid')})
        ck('K 工具条：画城墙 / 手画过水桥 + 对象级时代（ancient / modern）',
           k0.get('toolWall') and k0.get('toolXbridge') and k0.get('eraOpts') == ['ancient', 'modern'],
           {'wall': k0.get('toolWall'), 'xbridge': k0.get('toolXbridge'), 'era': k0.get('eraOpts')})
        ck('K 撤销上限 50 步（可配）：状态里能读到 undoLimit = 50', k0.get('undoLimit') == 50, {'undoLimit': k0.get('undoLimit')})

        # 主题 3 套统一变体（写进同一份 doc.style.theme；纸面画风不变）
        def theme_state():
            return json.loads(cdp.eval("""(function(){ %s const ex=__cc(); const st=ex.status(); const info=ex.modernMapInfo(); return JSON.stringify({ theme: st.theme, docTheme: (__doc().style||{}).theme || '', paper: !!info.paper }); })()""" % EX_JS))
        click(cdp, 'theme-ink'); time.sleep(0.9)
        t_ink = theme_state(); shot(cdp, '18-theme-ink.png')
        click(cdp, 'theme-celadon'); time.sleep(0.9)
        t_cel = theme_state(); shot(cdp, '19-theme-celadon.png')
        click(cdp, 'theme-paper'); time.sleep(0.9)
        t_paper = theme_state()
        ck('K 主题 3 套统一变体可切：写进同一份 doc.style.theme，底图仍纸面（paper）',
           k0.get('themeBtns') == 3 and t_ink.get('theme') == 'ink' and t_ink.get('docTheme') == 'ink'
           and t_cel.get('theme') == 'celadon' and t_cel.get('docTheme') == 'celadon'
           and t_paper.get('theme') == 'paper' and t_paper.get('paper') is True,
           {'ink': t_ink, 'celadon': t_cel, 'paper': t_paper})

        # 对象总览：共 N 个 / 筛选 / 全选 / 批量锁 / 批量删（确认显示 N 个）
        click(cdp, 'city-overview-toggle'); time.sleep(0.4)
        ov1 = json.loads(cdp.eval("""(function(){
          %s
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          const rows = document.querySelectorAll('[data-testid="city-overview"] [data-testid^="ov-row-"]').length;
          return JSON.stringify({ open: !!q('city-overview'), count: (q('city-overview-count') || {}).textContent || '',
            selcount: (q('city-overview-selcount') || {}).textContent || '', del: (q('ov-delete-unlocked') || {}).textContent || '',
            rows: rows, layerOpts: q('ov-layer') ? q('ov-layer').options.length : 0 });
        })()""" % EX_JS))
        cdp.eval("""(function(){ %s __setVal(document.querySelector('[data-testid="ov-layer"]'), 'road'); return 1; })()""" % EX_JS)
        time.sleep(0.35)
        ov2 = json.loads(cdp.eval("""(function(){
          %s
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          const d = __doc();
          return JSON.stringify({ count: (q('city-overview-count') || {}).textContent || '', roads: (d.layers.roads || []).length,
            del: (q('ov-delete-unlocked') || {}).textContent || '' });
        })()""" % EX_JS))
        click(cdp, 'ov-select-all'); time.sleep(0.4)
        ov3 = json.loads(cdp.eval("""(function(){
          %s
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          return JSON.stringify({ selcount: (q('city-overview-selcount') || {}).textContent || '', selectedCount: __cc().status().selectedCount });
        })()""" % EX_JS))
        shot(cdp, '17-overview.png')
        click(cdp, 'ov-lock-all'); time.sleep(0.4)
        ov4 = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const lk = ex.locks.value || {};
          const d = ex.doc.value; const set = new Set(lk.objects || []);
          const roads = (d.layers.roads || []).map(r => r.id);
          return JSON.stringify({ lockedRoads: roads.filter(id => set.has(id)).length, roads: roads.length });
        })()""" % EX_JS))
        click(cdp, 'ov-unlock-all'); time.sleep(0.4)
        click(cdp, 'ov-delete-unlocked'); time.sleep(0.3)
        ov5 = json.loads(cdp.eval("""(function(){
          %s
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          return JSON.stringify({ confirm: !!q('ov-confirm'), text: (q('ov-confirm') || {}).textContent || '',
            yes: (q('ov-confirm-yes') || {}).textContent || '' });
        })()""" % EX_JS))
        shot(cdp, '17-overview-confirm.png')
        click(cdp, 'ov-confirm-no'); time.sleep(0.2)
        cdp.eval("""(function(){ %s __setVal(document.querySelector('[data-testid="ov-layer"]'), ''); return 1; })()""" % EX_JS)
        time.sleep(0.25)
        ov6 = json.loads(cdp.eval("""(function(){ %s const q = (id) => document.querySelector('[data-testid="' + id + '"]'); return JSON.stringify({ count: (q('city-overview-count') || {}).textContent || '', items: __cc().ovItems.value.length }); })()""" % EX_JS))
        nroads = ov2.get('roads', 0)
        ck('K 对象总览：显示“共 N 个 / 已选 N 个”，筛选（图层）生效，全选 / 全部锁定 / 删除未锁定（确认显示 N 个）',
           ov1.get('open') and ov1.get('count', '').startswith('共 ') and ov1.get('rows', 0) > 0 and ov1.get('layerOpts', 0) >= 5
           and ov2.get('count') == ('共 %d 个' % nroads) and nroads > 10
           and ov3.get('selcount') == ('已选 %d 个' % ov3.get('selectedCount', -1)) and ov3.get('selectedCount') == nroads
           and ov4.get('lockedRoads') == nroads
           and ov5.get('confirm') and ('将删除 %d 个' % nroads) in (ov5.get('text') or '') and ('确认删除 %d 个' % nroads) in (ov5.get('yes') or '')
           and ov6.get('count') == ('共 %d 个' % ov6.get('items', -1)),
           {'all': ov1.get('count'), 'roads': nroads, 'filtered': ov2.get('count'), 'sel': ov3.get('selcount'),
            'locked': ov4, 'confirm': (ov5.get('yes') or '').strip(), 'reset': ov6.get('count')})
        click(cdp, 'city-overview-toggle'); time.sleep(0.25)

        # Shift + 拖空白 = 框选（可见层相交即选）
        cdp.eval("""(function(){ %s __cc().clearSelection(); return 1; })()""" % EX_JS)
        click(cdp, 'tool-select'); time.sleep(0.2)
        bs = json.loads(cdp.eval("""(async () => {
          try {
            %s
            const ex = __cc(); const m = await import('/src/utils/cityEdit.js');
            const d = ex.doc.value; const k = ex.view.k; const cvs = ex.canvas.value; const r = cvs.getBoundingClientRect();
            const cands = [[200, 220], [220, 200], [-200, 220], [220, -200], [180, 180], [-180, 180], [0, 250], [250, 0]];
            let pick = null;
            for (const c of cands) {
              const s = __screenOf(c[0], c[1]);
              if (s.x < r.left + 8 || s.x > r.right - 8 || s.y < r.top + 8 || s.y > r.bottom - 8) continue;
              const el = document.elementFromPoint(s.x, s.y);
              if (!el || !(el === cvs || cvs.contains(el))) continue;
              if (m.hitTestCity(d, c[0], c[1], 10 / k, { hidden: [] })) continue;
              pick = { doc: c, s: s };
              break;
            }
            if (!pick) return JSON.stringify({ ok: false });
            const ctr = __screenOf(0, 0);
            return JSON.stringify({ ok: true, x0: pick.s.x, y0: pick.s.y, x1: ctr.x, y1: ctr.y, from: pick.doc });
          } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); }
        })()""" % EX_JS))
        if bs.get('ok'):
            shift_drag(cdp, bs['x0'], bs['y0'], bs['x1'], bs['y1'], steps=8)
        time.sleep(0.45)
        bsel = json.loads(cdp.eval("""(function(){
          %s
          const st = __cc().status();
          const layers = {};
          for (const it of (st.selectedList || [])) layers[it.layer] = (layers[it.layer] || 0) + 1;
          return JSON.stringify({ n: st.selectedCount, layers: layers });
        })()""" % EX_JS))
        shot(cdp, '16-editor-full.png')
        ck('K Shift + 拖空白 = 框选：可见层相交即选（一次框到多个图层对象，多选显示包围框）',
           bsel.get('n', 0) >= 2 and len(bsel.get('layers') or {}) >= 2, bsel)

        # 多选两个宗地 → 操作条可用性（带前置条件提示）→ 删除 → 撤销（动作名）→ 重做 → 再撤销
        mm = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); ex.clearSelection();
          const d = ex.doc.value; const ps = (d.layers.parcels || []).filter(p => p && p.poly).slice(0, 2).map(p => p.id);
          ex.setSel(ps.map(id => ({ layer: 'house', id })));
          return JSON.stringify({ ids: ps, parcels: (d.layers.parcels || []).length });
        })()""" % EX_JS))
        time.sleep(0.3)
        mm2 = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const st = ex.status();
          const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          const dis = (id) => { const el = q(id); return el ? !!el.disabled : null; };
          return JSON.stringify({ selectedCount: st.selectedCount, del: dis('op-delete'), move: dis('op-move'), merge: dis('op-merge'),
            mergeTitle: q('op-merge') ? q('op-merge').title : '', undoTitle: st.undoTitle, undoLimit: st.undoLimit,
            selBar: !!q('city-selection-bar'), selBarText: (q('city-selection-bar') || {}).textContent || '' });
        })()""" % EX_JS))
        click(cdp, 'op-delete'); time.sleep(0.45)
        md = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const st = ex.status(); const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          return JSON.stringify({ parcels: (ex.doc.value.layers.parcels || []).length, undoTitle: st.undoTitle, redoTitle: st.redoTitle,
            label: (q('city-undo-label') || {}).textContent || '', undoDisabled: q('city-undo') ? !!q('city-undo').disabled : null,
            titleAttr: q('city-undo') ? q('city-undo').title : '' });
        })()""" % EX_JS))
        click(cdp, 'city-undo'); time.sleep(0.45)
        mu = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const st = ex.status(); const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          return JSON.stringify({ parcels: (ex.doc.value.layers.parcels || []).length, redoTitle: st.redoTitle, undoTitle: st.undoTitle,
            redoDisabled: q('city-redo') ? !!q('city-redo').disabled : null });
        })()""" % EX_JS))
        click(cdp, 'city-redo'); time.sleep(0.4)
        mr = json.loads(cdp.eval("""(function(){ %s return JSON.stringify({ parcels: (__cc().doc.value.layers.parcels || []).length }); })()""" % EX_JS))
        click(cdp, 'city-undo'); time.sleep(0.4)
        ck('K 多选 + 操作条：多选两个宗地（选中条显示 2 个对象），删除一条撤销可回退，按钮/文字带动作名，重做可再删',
           mm2.get('selectedCount') == 2 and mm2.get('del') is False and mm2.get('move') is False and mm2.get('merge') is True
           and (mm2.get('mergeTitle') or '').startswith('合并：') and mm2.get('selBar')
           and md.get('parcels') == mm['parcels'] - 2 and '删除' in (md.get('undoTitle') or '') and md.get('label') == md.get('undoTitle')
           and md.get('titleAttr') == md.get('undoTitle') and md.get('undoDisabled') is False
           and mu.get('parcels') == mm['parcels'] and '删除' in (mu.get('redoTitle') or '')
           and mr.get('parcels') == mm['parcels'] - 2,
           {'sel': mm2.get('selectedCount'), 'mergeTitle': mm2.get('mergeTitle'), 'undo': md.get('undoTitle'), 'afterUndo': mu.get('parcels'), 'afterRedo': mr.get('parcels')})

        # 数值属性：改 X → 包围框中心真的移动 10m → 撤销回来（动作名“改 X 坐标”）
        cdp.eval("""(function(){
          %s
          const ex = __cc(); ex.clearSelection();
          const d = ex.doc.value; const p = (d.layers.parcels || []).filter(q => q && q.poly)[0];
          ex.setSel([{ layer: 'house', id: p.id }]);
          return JSON.stringify({ id: p.id });
        })()""" % EX_JS)
        time.sleep(0.35)
        num1 = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const b = ex.selBounds.value; const q = (id) => document.querySelector('[data-testid="' + id + '"]');
          return JSON.stringify({ cx: b ? b.cx : null, cy: b ? b.cy : null, px: q('prop-x') ? q('prop-x').value : null, hasProp: !!q('prop-x') });
        })()""" % EX_JS))
        new_x = round((num1.get('cx') or 0) + 10, 2)
        cdp.eval("""(function(){ %s __setVal(document.querySelector('[data-testid="prop-x"]'), %s); return 1; })()""" % (EX_JS, json.dumps(new_x)))
        time.sleep(0.45)
        num2 = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const b = ex.selBounds.value; const st = ex.status();
          return JSON.stringify({ cx: b ? b.cx : null, undoTitle: st.undoTitle });
        })()""" % EX_JS))
        click(cdp, 'city-undo'); time.sleep(0.4)
        num3 = json.loads(cdp.eval("""(function(){ %s const b = __cc().selBounds.value; return JSON.stringify({ cx: b ? b.cx : null }); })()""" % EX_JS))
        ck('K 数值属性：在面板里把 X 改成中心 +10m → 真的平移了；撤销一步回到原位（动作名“改 X 坐标”）',
           num1.get('hasProp') and num1.get('cx') is not None and abs((num2.get('cx') or 0) - new_x) < 0.05
           and '改 X 坐标' in (num2.get('undoTitle') or '') and abs((num3.get('cx') or 0) - num1.get('cx')) < 0.05,
           {'from': num1.get('cx'), 'to': num2.get('cx'), 'undo': num2.get('undoTitle'), 'back': num3.get('cx')})

        # 复制 / 粘贴（Ctrl+C / Ctrl+V 同一对函数）：房屋 +1（新 id 手画 + 自动上锁），撤销一步回来
        cdp.eval("""(function(){ %s const ex = __cc(); ex.doCopy(); ex.doPaste(); return 1; })()""" % EX_JS)
        time.sleep(0.5)
        cp = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const d = ex.doc.value; const st = ex.status();
          const ps = d.layers.parcels || []; const last = ps[ps.length - 1] || {};
          return JSON.stringify({ parcels: ps.length, custom: ps.filter(p => p.custom).length, lastId: last.id || '', undoTitle: st.undoTitle,
            locked: ((ex.locks.value || {}).objects || []).indexOf(last.id) >= 0 });
        })()""" % EX_JS))
        click(cdp, 'city-undo'); time.sleep(0.4)
        cp2 = json.loads(cdp.eval("""(function(){ %s return JSON.stringify({ parcels: (__cc().doc.value.layers.parcels || []).length }); })()""" % EX_JS))
        ck('K 复制粘贴：复制选中的房屋 → 粘贴出新对象（u- 开头 / 手画 / 自动上锁），一条撤销回到粘贴前',
           cp.get('parcels') == mm['parcels'] + 1 and (cp.get('lastId') or '').startswith('u-') and cp.get('locked') and '粘贴' in (cp.get('undoTitle') or '')
           and cp2.get('parcels') == mm['parcels'],
           {'parcels': cp.get('parcels'), 'lastId': cp.get('lastId'), 'locked': cp.get('locked'), 'undo': cp.get('undoTitle')})

        # 街区内部重抽：选一个未锁街区 → 重抽 → 宗地换了一批 → 撤销回来
        rr0 = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const d = ex.doc.value; const lk = ex.locks.value || {};
          const lb = new Set(lk.blocks || []);
          const sig = (bid) => JSON.stringify((d.layers.parcels || []).filter(p => p && p.blockId === bid).map(p => [p.id, p.poly, p.tone]));
          const b = (d.layers.blocks || []).find(b => b && b.poly && !lb.has(b.id) && (d.layers.parcels || []).some(p => p.blockId === b.id));
          if (!b) return JSON.stringify({ ok: false });
          ex.setSel([{ layer: 'block', id: b.id }]);
          return JSON.stringify({ ok: true, id: b.id, sig: sig(b.id), n: (d.layers.parcels || []).filter(p => p.blockId === b.id).length });
        })()""" % EX_JS))
        time.sleep(0.35)
        click(cdp, 'prop-reroll'); time.sleep(0.5)
        rr1 = json.loads(cdp.eval("""(function(){
          %s
          const ex = __cc(); const d = ex.doc.value; const id = %s; const st = ex.status();
          const ps = (d.layers.parcels || []).filter(p => p && p.blockId === id);
          return JSON.stringify({ sig: JSON.stringify(ps.map(p => [p.id, p.poly, p.tone])), n: ps.length, undoTitle: st.undoTitle });
        })()""" % (EX_JS, json.dumps(rr0.get('id') or ''))))
        click(cdp, 'city-undo'); time.sleep(0.45)
        rr2 = json.loads(cdp.eval("""(function(){
          %s
          const d = __cc().doc.value; const id = %s;
          const ps = (d.layers.parcels || []).filter(p => p && p.blockId === id);
          return JSON.stringify({ sig: JSON.stringify(ps.map(p => [p.id, p.poly, p.tone])), n: ps.length });
        })()""" % (EX_JS, json.dumps(rr0.get('id') or ''))))
        ck('K 街区内部重抽：重抽后该街区宗地换了一批，一条撤销回到原样',
           rr0.get('ok') and rr1.get('sig') != rr0.get('sig') and rr1.get('n', 0) > 0
           and '重抽' in (rr1.get('undoTitle') or '') and rr2.get('sig') == rr0.get('sig'),
           {'block': rr0.get('id'), 'n': rr0.get('n'), 'after': rr1.get('n'), 'undo': rr1.get('undoTitle')})

        # 手画过水桥：拖一条线 → 新桥 +1（kind=cross / custom）
        xb0 = json.loads(cdp.eval("(function(){ %s return JSON.stringify({ n: ((__doc().layers.bridges) || []).length }); })()" % EX_JS))['n']
        click(cdp, 'tool-xbridge'); time.sleep(0.25)
        x1 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(20, -20)); })()" % EX_JS))
        x2 = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(70, -34)); })()" % EX_JS))
        drag(cdp, x1['x'], x1['y'], x2['x'], x2['y'], steps=4); time.sleep(0.5)
        xb1 = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const bs = (d.layers.bridges || []).filter(b => b.custom);
          const b = bs[bs.length - 1];
          return JSON.stringify({ n: (d.layers.bridges || []).length, custom: bs.length, kind: b && b.kind, id: b && b.id });
        })()""" % EX_JS))
        ck('K 手画过水桥：按住拖一条线 → 新桥 +1（kind=cross / custom / u-bridge）',
           xb1.get('n') == xb0 + 1 and xb1.get('kind') == 'cross' and xb1.get('custom') == 1 and (xb1.get('id') or '').startswith('u-bridge'), xb1)

        # 画城墙：空白起手（无生成城墙）的现代城 → 点 4 个点围一圈 → 完成 → 新墙 +1（custom / era 跟随）
        ent_w = enter_city(cdp, CITY2); time.sleep(0.45)
        click(cdp, 'city-mode-edit'); time.sleep(0.45)
        w0 = json.loads(cdp.eval("(function(){ %s return JSON.stringify({ walls: (__doc().layers.walls || []).length, mode: __cc().mode.value }); })()" % EX_JS))
        click(cdp, 'tool-wall'); time.sleep(0.25)
        w_thick = cdp.eval("!!document.querySelector('[data-testid=\"tool-wall-thick\"]')")
        for (wx, wy) in [(-70, -45), (70, -45), (70, 45), (-70, 45)]:
            sp = json.loads(cdp.eval("(function(){ %s return JSON.stringify(__screenOf(%s, %s)); })()" % (EX_JS, wx, wy)))
            tap(cdp, sp['x'], sp['y']); time.sleep(0.12)
        click(cdp, 'tool-finish'); time.sleep(0.5)
        w1 = json.loads(cdp.eval("""(function(){
          %s
          const d = __doc(); const ws = d.layers.walls || []; const w = ws[ws.length - 1] || {};
          return JSON.stringify({ walls: ws.length, custom: !!w.custom, loop: (w.loop || []).length, thick: w.thick, era: w.era, mode: __cc().mode.value });
        })()""" % EX_JS))
        ck('K 画城墙：空白城点 4 个点围一圈 → 新墙 +1（custom / 4 顶点 / 有墙厚输入框）',
           w0.get('walls') == 0 and w_thick and w1.get('walls') == 1 and w1.get('custom') and w1.get('loop') == 4 and (w1.get('thick') or 0) > 0,
           {'thickInput': w_thick, **w1})
        shot(cdp, '20-wall-xbridge.png')

        passed = sum(1 for _, ok, _ in checks if ok)
        total = len(checks)
        log('=== 城市画布真机演练：%d/%d 通过 ===' % (passed, total))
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
