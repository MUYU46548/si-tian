#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机验证：AreaMap 编辑基本功（2026-12-23，P0 照抄清单）。

副本项目 roundtrip.sitian → 乐园星 → 丰竹镇 → 生成城市底稿 → 进编辑模式，逐项验证：
  T1 zone 点选 → 属性条（区域）
  T2 zone 改名（一条 undo，undo/redo 回读）
  T3 zone 整块拖（点内部拖 +40/+30；undo 还原；redo 再移位）
  T4 zone 顶点拖（仍可单独拖；undo 还原）
  T5 zone Delete 删除（一条 undo；undo 恢复）
  T6 route 点选（属性条“道路”+ 四句提示）→ 点线加点 → 点已有点删点 → 拖控制点 → 删道路+undo
  T7 marker 放置 → 点选 → 改名 → Delete 删 + undo
  T8 text 放置（输入对话框）→ 点选 → Delete 删 + undo
  T9 Esc 取消选择（仍在编辑模式）；点空白取消选择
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
OUT = os.path.join(ROOT, 'build', 'verify-area-edit-1223')
PLANET = '乐园星'
AREA = '丰竹镇'

HELPERS = r"""
window.__st = () => document.querySelector('#app').__vue_app__._instance.setupState;
window.__store = () => window.__st().store;
window.__am = () => {
  const raw = window.__st().areaMapRef;
  return (raw && raw.value && raw.value.renderer) ? raw.value : raw;
};
window.__w2c = (wx, wy) => {
  const am = window.__am();
  const vt = am.renderer.getViewTransform();
  const c = am.canvas; const rect = c.getBoundingClientRect();
  return { x: rect.left + c.clientWidth / 2 + vt.x + wx * vt.scale,
           y: rect.top + c.clientHeight / 2 + vt.y + wy * vt.scale };
};
window.__fire = (type, cx, cy, buttons) => {
  const c = window.__am().canvas;
  c.dispatchEvent(new MouseEvent(type, {
    clientX: cx, clientY: cy, button: 0,
    buttons: buttons == null ? (type === 'mouseup' ? 0 : 1) : buttons,
    bubbles: true, cancelable: true,
  }));
};
window.__click = (wx, wy) => {
  const p = window.__w2c(wx, wy);
  window.__fire('mousedown', p.x, p.y, 1);
  window.__fire('mouseup', p.x, p.y, 0);
  return p;
};
window.__drag = (wx0, wy0, wx1, wy1) => {
  const a = window.__w2c(wx0, wy0), b = window.__w2c(wx1, wy1);
  const n = 8;
  window.__fire('mousedown', a.x, a.y, 1);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    window.__fire('mousemove', a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 1);
  }
  window.__fire('mouseup', b.x, b.y, 0);
};
window.__key = (key) => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); };
window.__bar = () => {
  const bar = document.querySelector('[data-testid="area-object-bar"]');
  if (!bar) return JSON.stringify({ open: false });
  const kind = bar.querySelector('.obj-kind');
  const nameEl = document.querySelector('[data-testid="area-object-name"]');
  const hintEl = document.querySelector('[data-testid="area-route-hint"]');
  return JSON.stringify({
    open: true,
    kind: kind ? kind.textContent.trim() : '',
    name: nameEl ? nameEl.value : '',
    hint: hintEl ? hintEl.textContent.trim().replace(/\s+/g, ' ') : null,
    deleteBtn: !!document.querySelector('[data-testid="area-object-delete"]'),
  });
};
window.__rename = (text) => {
  const el = document.querySelector('[data-testid="area-object-name"]');
  if (!el) return 'no-input';
  el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value;
};
window.__tool = (label) => {
  const btns = Array.from(document.querySelectorAll('.edit-toolbar button'));
  const b = btns.find((x) => x.textContent.trim() === label);
  if (!b) return 'no-tool:' + label;
  b.click();
  return 'ok';
};
window.__counts = () => {
  const s = window.__store(); const aid = s.currentArea.id;
  return JSON.stringify({
    zones: (s.areaZones[aid] || []).length,
    routes: (s.areaRoutes[aid] || []).length,
    markers: (s.areaMarkers[aid] || []).length,
    texts: (s.areaTextLabels[aid] || []).length,
  });
};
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
            '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-areaedit'),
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
            const path = 'verify-area-edit-1223/%s';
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

        cdp.eval(HELPERS)
        cdp.eval("window.__origConfirm = window.confirm; window.confirm = () => true; 1")
        log('helpers 就绪：%s' % cdp.eval("JSON.stringify({ am: !!window.__am(), wt: window.__am().renderer.getViewTransform() })"))
        cdp.eval("window.__errs = []; window.addEventListener('error', (e) => { window.__errs.push(String((e && e.message) || (e && e.error) || e)); }); 1")

        # 生成城市底稿（拿到 118 街区 / 20 道路做测试对象）
        cdp.eval("""(async () => {
          document.querySelector('[data-testid="area-city-base"]').click();
          await new Promise(r => setTimeout(r, 120));
          document.querySelector('[data-testid="area-citybase-generate"]').click();
          await new Promise(r => setTimeout(r, 1000));
          return 'gen';
        })()""")
        c0 = json.loads(cdp.eval("window.__counts()"))
        log('城市底稿生成后：%s' % c0)

        # 进编辑模式 + 聚焦到区域中心（scale 1.2 → 城市大体铺满）
        edit = cdp.eval("""(async () => {
          const b = document.querySelector('.edit-entry-btn');
          if (!b) return 'no-edit-btn';
          b.click();
          await new Promise(r => setTimeout(r, 150));
          const s = window.__store(); const a = s.currentArea;
          window.__am().renderer.focusOn(a.coordinate.x, a.coordinate.y, 1.2);
          await new Promise(r => setTimeout(r, 250));
          return JSON.stringify({ editToolbar: !!document.querySelector('.edit-toolbar'),
            vt: window.__am().renderer.getViewTransform() });
        })()""")
        log('进编辑模式：%s' % edit)
        if 'no-edit-btn' in edit:
            return 5

        fails = []
        def expect(tag, cond, detail=''):
            log(('PASS ' if cond else 'FAIL ') + tag + ((' — ' + str(detail)) if detail else ''))
            if not cond:
                fails.append(tag)

        # ── T1 zone 点选 ──
        zt = json.loads(cdp.eval("""(() => {
          const s = window.__store(); const aid = s.currentArea.id;
          const zones = s.areaZones[aid] || [];
          const c = s.currentArea.coordinate;
          let best = null; let bd = 1e18;
          zones.forEach((z, i) => {
            if (!z.points || z.points.length < 3) return;
            const cx = z.points.reduce((t, p) => t + p.x, 0) / z.points.length;
            const cy = z.points.reduce((t, p) => t + p.y, 0) / z.points.length;
            const d = Math.hypot(cx - c.x, cy - c.y);
            if (d < bd) { bd = d; best = { idx: i, id: z.id, name: z.name || '', cx, cy, n: z.points.length }; }
          });
          return JSON.stringify(best);
        })()"""))
        log('zone 目标：%s' % zt)
        cdp.eval("window.__click(%f, %f); 1" % (zt['cx'], zt['cy']))
        time.sleep(0.25)
        b1 = json.loads(cdp.eval("window.__bar()"))
        log('T1 bar：%s' % b1)
        expect('T1 zone 点选 → 属性条（区域）', b1.get('open') and b1.get('kind') == '区域', b1)
        shot(cdp, os.path.join(OUT, 't1-zone-selected.png'))

        # ── T2 zone 改名（一条 undo） ──
        cdp.eval("window.__rename('东市'); 1")
        time.sleep(0.2)
        nm = cdp.eval("(() => { const s = window.__store(); return s.areaZones[s.currentArea.id][%d].name || ''; })()" % zt['idx'])
        ul = cdp.eval("window.__store().undoLabel")
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.2)
        nm_undo = cdp.eval("(() => { const s = window.__store(); return s.areaZones[s.currentArea.id][%d].name || ''; })()" % zt['idx'])
        cdp.eval("window.__store().redo(); 1"); time.sleep(0.2)
        nm_redo = cdp.eval("(() => { const s = window.__store(); return s.areaZones[s.currentArea.id][%d].name || ''; })()" % zt['idx'])
        log('T2 改名：%s / undo→%s / redo→%s / label=%s' % (nm, nm_undo, nm_redo, ul))
        expect('T2 zone 改名 + 一条 undo', nm == '东市' and nm_undo == '' and nm_redo == '东市' and ul == '编辑区域', (nm, nm_undo, nm_redo, ul))

        # ── T3 zone 整块拖 ──
        p_before = json.loads(cdp.eval("(() => { const s = window.__store(); const z = s.areaZones[s.currentArea.id][%d]; return JSON.stringify(z.points[0]); })()" % zt['idx']))
        cdp.eval("window.__drag(%f, %f, %f, %f); 1" % (zt['cx'], zt['cy'], zt['cx'] + 40, zt['cy'] + 30))
        time.sleep(0.3)
        p_after = json.loads(cdp.eval("(() => { const s = window.__store(); const z = s.areaZones[s.currentArea.id][%d]; return JSON.stringify(z.points[0]); })()" % zt['idx']))
        dx = p_after['x'] - p_before['x']; dy = p_after['y'] - p_before['y']
        ul3 = cdp.eval("window.__store().undoLabel")
        log('T3 整块拖：%s → %s (dx=%.2f dy=%.2f) label=%s' % (p_before, p_after, dx, dy, ul3))
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.2)
        p_undo = json.loads(cdp.eval("(() => { const s = window.__store(); const z = s.areaZones[s.currentArea.id][%d]; return JSON.stringify(z.points[0]); })()" % zt['idx']))
        cdp.eval("window.__store().redo(); 1"); time.sleep(0.2)
        p_redo = json.loads(cdp.eval("(() => { const s = window.__store(); const z = s.areaZones[s.currentArea.id][%d]; return JSON.stringify(z.points[0]); })()" % zt['idx']))
        expect('T3 zone 整块拖（+40/+30）+ undo 还原 + redo',
               abs(dx - 40) < 1.0 and abs(dy - 30) < 1.0 and abs(p_undo['x'] - p_before['x']) < 0.01
               and abs(p_redo['x'] - p_after['x']) < 0.01 and ul3 == '编辑区域',
               (round(dx, 2), round(dy, 2), p_undo, p_redo, ul3))

        # ── T4 zone 顶点拖（现有能力仍可用） ──
        v0 = json.loads(cdp.eval("(() => { const s = window.__store(); const z = s.areaZones[s.currentArea.id][%d]; return JSON.stringify(z.points[0]); })()" % zt['idx']))
        cdp.eval("window.__drag(%f, %f, %f, %f); 1" % (v0['x'], v0['y'], v0['x'] + 15, v0['y'] + 10))
        time.sleep(0.25)
        v1p = json.loads(cdp.eval("(() => { const s = window.__store(); const z = s.areaZones[s.currentArea.id][%d]; return JSON.stringify(z.points[0]); })()" % zt['idx']))
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.2)
        v2p = json.loads(cdp.eval("(() => { const s = window.__store(); const z = s.areaZones[s.currentArea.id][%d]; return JSON.stringify(z.points[0]); })()" % zt['idx']))
        log('T4 顶点拖：%s → %s → undo %s' % (v0, v1p, v2p))
        expect('T4 zone 顶点拖仍生效（网格吸附 100）+ undo 还原',
               (v1p['x'] != v0['x'] or v1p['y'] != v0['y'])
               and abs(v1p['x'] - round(v1p['x'] / 100) * 100) < 1e-6
               and abs(v1p['y'] - round(v1p['y'] / 100) * 100) < 1e-6
               and abs(v2p['x'] - v0['x']) < 0.01 and abs(v2p['y'] - v0['y']) < 0.01,
               (v0, v1p, v2p))

        # ── T5 zone Delete 删除 + undo ──
        zc_before = json.loads(cdp.eval("window.__counts()"))['zones']
        cdp.eval("window.__key('Delete'); 1"); time.sleep(0.25)
        zc_after = json.loads(cdp.eval("window.__counts()"))['zones']
        b_after_del = json.loads(cdp.eval("window.__bar()"))
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.25)
        zc_undo = json.loads(cdp.eval("window.__counts()"))['zones']
        log('T5 删 zone：%d → %d → undo %d bar=%s' % (zc_before, zc_after, zc_undo, b_after_del))
        expect('T5 Delete 删 zone（一条 undo）+ 属性条收起',
               zc_after == zc_before - 1 and zc_undo == zc_before and not b_after_del.get('open'), (zc_before, zc_after, zc_undo))

        # ── T6 route 三操作 ──
        # 目标选“最上层可见道路”：pickAreaObjectAt 从数组末尾往前找距离 ≤ 8/scale 的第一条；
        # 这里按同一规则挑出会被选中的 idx，且中点落在该路任意顶点命中圈（min(10/scale, 0.45×相邻间距)）之外，
        # 保证第一次点线是“加控制点”而不是“删点”。
        rt_target = json.loads(cdp.eval("""(() => {
          const s = window.__store(); const aid = s.currentArea.id;
          const routes = s.areaRoutes[aid] || [];
          const am = window.__am(); const vt = am.renderer.getViewTransform();
          const c = am.canvas; const rc = c.getBoundingClientRect();
          const vis = (p) => {
            const x = rc.left + c.clientWidth / 2 + vt.x + p.x * vt.scale;
            const y = rc.top + c.clientHeight / 2 + vt.y + p.y * vt.scale;
            return x > rc.left + 40 && x < rc.right - 40 && y > rc.top + 70 && y < rc.bottom - 40;
          };
          const nearestDist = (pts, x, y) => {
            let best = Infinity;
            for (let k = 0; k < pts.length - 1; k++) {
              const a = pts[k], b = pts[k + 1];
              const dx = b.x - a.x, dy = b.y - a.y;
              const L2 = dx * dx + dy * dy;
              let t = L2 ? ((x - a.x) * dx + (y - a.y) * dy) / L2 : 0;
              t = Math.max(0, Math.min(1, t));
              const d = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
              if (d < best) best = d;
            }
            return best;
          };
          const rr = 8 / vt.scale;
          const pickIdxAt = (x, y) => {
            for (let i = routes.length - 1; i >= 0; i--) {
              if ((routes[i].points || []).length < 2) continue;
              if (nearestDist(routes[i].points, x, y) <= rr) return i;
            }
            return -1;
          };
          for (let i = routes.length - 1; i >= 0; i--) {
            const r = routes[i]; const pts = r.points || [];
            if (pts.length < 3) continue;
            let best = null;
            for (let k = 0; k < pts.length - 1; k++) {
              const a = pts[k], b = pts[k + 1];
              const len = Math.hypot(b.x - a.x, b.y - a.y);
              if (len <= 0) continue;
              const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
              if (!vis({ x: mx, y: my })) continue;
              if (pickIdxAt(mx, my) !== i) continue;
              const need = Math.min(10 / vt.scale, len * 0.45);
              let ok = true;
              for (let j = 0; j < pts.length; j++) {
                if (Math.hypot(pts[j].x - mx, pts[j].y - my) <= need + 0.01) { ok = false; break; }
              }
              if (ok && (!best || len > best.len)) best = { mx, my, len };
            }
            if (best) return JSON.stringify({ idx: i, id: r.id, n: pts.length, mx: best.mx, my: best.my, len: best.len });
          }
          return JSON.stringify(null);
        })()"""))
        log('route 目标：%s' % rt_target)
        cdp.eval("window.__click(%f, %f); 1" % (rt_target['mx'], rt_target['my']))
        time.sleep(0.25)
        b6 = json.loads(cdp.eval("window.__bar()"))
        log('T6 bar：%s' % b6)
        expect('T6a route 点选 → 属性条（道路）+ 四句提示',
               b6.get('open') and b6.get('kind') == '道路' and b6.get('hint')
               and all(k in b6['hint'] for k in ['拖控制点', '点线', '点已有点', '新建道路']), b6)
        shot(cdp, os.path.join(OUT, 't6-route-selected.png'))

        # 点线加点（点在中点，不在任何顶点命中圈内）
        n0 = rt_target['n']
        cdp.eval("window.__click(%f, %f); 1" % (rt_target['mx'], rt_target['my'])); time.sleep(0.25)
        n_add = cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return r.points.length; })()" % rt_target['idx'])
        # 再点同一处 = 点刚加上的控制点 → 删点
        cdp.eval("window.__click(%f, %f); 1" % (rt_target['mx'], rt_target['my'])); time.sleep(0.25)
        n_del = cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return r.points.length; })()" % rt_target['idx'])
        log('T6b 加点：%d → %d → 删点 %d' % (n0, n_add, n_del))
        if n_add != n0 + 1 or n_del != n0:
            log('T6b 失败时的页面报错：%s' % cdp.eval("JSON.stringify(window.__errs || [])"))
        expect('T6b 点线加控制点 + 点已有点删点', n_add == n0 + 1 and n_del == n0, (n0, n_add, n_del))

        # 拖控制点（拖选中道路的 points[0]；网格吸附会取整到 100 → 只判“变了 + undo 还原”）
        rp0 = json.loads(cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return JSON.stringify(r.points[0]); })()" % rt_target['idx']))
        cdp.eval("window.__drag(%f, %f, %f, %f); 1" % (rp0['x'], rp0['y'], rp0['x'] + 25, rp0['y'] + 15)); time.sleep(0.25)
        rp1 = json.loads(cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return JSON.stringify(r.points[0]); })()" % rt_target['idx']))
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.2)
        rp2 = json.loads(cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return JSON.stringify(r.points[0]); })()" % rt_target['idx']))
        log('T6c 拖控制点：%s → %s → undo %s' % (rp0, rp1, rp2))
        expect('T6c 拖 route 控制点 + undo 还原',
               (rp1['x'] != rp0['x'] or rp1['y'] != rp0['y'])
               and abs(rp2['x'] - rp0['x']) < 0.01 and abs(rp2['y'] - rp0['y']) < 0.01, (rp0, rp1, rp2))

        # T6e 简化道路（复用 OFMP simplifyPolylinePoints）+ undo
        n_before_simp = cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return r.points.length; })()" % rt_target['idx'])
        simp = cdp.eval("""(() => {
          const b = document.querySelector('[data-testid="area-route-simplify"]');
          if (!b || b.disabled) return 'no-btn';
          b.click(); return 'clicked';
        })()""")
        time.sleep(0.25)
        n_after_simp = cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return r.points.length; })()" % rt_target['idx'])
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.2)
        n_undo_simp = cdp.eval("(() => { const s = window.__store(); const r = s.areaRoutes[s.currentArea.id][%d]; return r.points.length; })()" % rt_target['idx'])
        log('T6e 简化道路：%s → %d → undo %d（原 %d）' % (simp, n_after_simp, n_undo_simp, n_before_simp))
        expect('T6e 简化选中道路（OFMP 几何）+ undo 还原',
               simp == 'clicked' and n_after_simp < n_before_simp and n_undo_simp == n_before_simp,
               (simp, n_before_simp, n_after_simp, n_undo_simp))

        # 删 route（选中还在；直接按 Delete）+ undo
        rc_before = json.loads(cdp.eval("window.__counts()"))['routes']
        cdp.eval("window.__key('Delete'); 1"); time.sleep(0.25)
        rc_after = json.loads(cdp.eval("window.__counts()"))['routes']
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.25)
        rc_undo = json.loads(cdp.eval("window.__counts()"))['routes']
        log('T6d 删 route：%d → %d → undo %d' % (rc_before, rc_after, rc_undo))
        expect('T6d Delete 删 route + undo 恢复', rc_after == rc_before - 1 and rc_undo == rc_before, (rc_before, rc_after, rc_undo))

        # ── T7 marker 放置/选中/改名/删 ──
        cdp.eval("window.__tool('标记'); 1"); time.sleep(0.15)
        m_w = json.loads(cdp.eval("(() => { const c = window.__store().currentArea.coordinate; return JSON.stringify({ x: c.x + 190, y: c.y - 110 }); })()"))
        cdp.eval("window.__click(%f, %f); 1" % (m_w['x'], m_w['y'])); time.sleep(0.25)
        mk = json.loads(cdp.eval("window.__counts()"))['markers']
        mpos = json.loads(cdp.eval("""(() => {
          const s = window.__store(); const a = s.areaMarkers[s.currentArea.id] || [];
          const m = a[a.length - 1]; return JSON.stringify(m ? { x: m.x, y: m.y } : {});
        })()"""))
        log('T7 marker 落点：%s' % mpos)
        cdp.eval("window.__tool('拖手'); 1"); time.sleep(0.15)
        cdp.eval("window.__click(%f, %f); 1" % (mpos.get('x', 0), mpos.get('y', 0))); time.sleep(0.25)
        b7 = json.loads(cdp.eval("window.__bar()"))
        cdp.eval("window.__rename('市集'); 1"); time.sleep(0.2)
        mname = cdp.eval("(() => { const s = window.__store(); const a = s.areaMarkers[s.currentArea.id] || []; return a.length ? (a[a.length - 1].name || '') : 'NONE'; })()")
        cdp.eval("window.__key('Delete'); 1"); time.sleep(0.25)
        mk2 = json.loads(cdp.eval("window.__counts()"))['markers']
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.25)
        mk3 = json.loads(cdp.eval("window.__counts()"))['markers']
        log('T7 marker：count=%d bar=%s name=%s → 删 %d → undo %d' % (mk, b7, mname, mk2, mk3))
        expect('T7 marker 放置→点选→改名→删→undo',
               mk == 1 and b7.get('open') and b7.get('kind') == '标记' and mname == '市集' and mk2 == 0 and mk3 == 1,
               (mk, b7, mname, mk2, mk3))

        # ── T8 text 放置/选中/删 ──
        cdp.eval("window.__tool('文本'); 1"); time.sleep(0.15)
        t_w = json.loads(cdp.eval("(() => { const c = window.__store().currentArea.coordinate; return JSON.stringify({ x: c.x - 170, y: c.y + 90 }); })()"))
        cdp.eval("window.__click(%f, %f); 1" % (t_w['x'], t_w['y'])); time.sleep(0.3)
        okdlg = cdp.eval("""(() => {
          const inp = document.querySelector('.modal-dialog input');
          if (!inp) return 'no-dialog';
          inp.value = '古井';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          const ok = Array.from(document.querySelectorAll('.modal-dialog button')).find((b) => b.textContent.trim() === '确定');
          if (!ok) return 'no-ok';
          ok.click();
          return 'ok';
        })()""")
        time.sleep(0.3)
        tx = json.loads(cdp.eval("window.__counts()"))['texts']
        tpos = json.loads(cdp.eval("""(() => {
          const s = window.__store(); const a = s.areaTextLabels[s.currentArea.id] || [];
          const t = a[a.length - 1]; return JSON.stringify(t ? { x: t.x, y: t.y, text: t.text, fs: t.fontSize } : {});
        })()"""))
        log('T8 text 落点：%s' % tpos)
        cdp.eval("window.__tool('拖手'); 1"); time.sleep(0.15)
        cdp.eval("window.__click(%f, %f); 1" % (tpos.get('x', 0), tpos.get('y', 0))); time.sleep(0.25)
        b8 = json.loads(cdp.eval("window.__bar()"))
        cdp.eval("window.__key('Delete'); 1"); time.sleep(0.25)
        tx2 = json.loads(cdp.eval("window.__counts()"))['texts']
        cdp.eval("window.__store().undo(); 1"); time.sleep(0.25)
        tx3 = json.loads(cdp.eval("window.__counts()"))['texts']
        log('T8 text：dlg=%s count=%d bar=%s → 删 %d → undo %d' % (okdlg, tx, b8, tx2, tx3))
        expect('T8 text 放置→点选→删→undo',
               okdlg == 'ok' and tx == 1 and b8.get('open') and b8.get('kind') == '文本' and tx2 == 0 and tx3 == 1,
               (okdlg, tx, b8, tx2, tx3))

        # ── T9 Esc 取消选择 / 点空白取消 ──
        cdp.eval("window.__click(%f, %f); 1" % (zt['cx'] + 40, zt['cy'] + 30)); time.sleep(0.25)
        b9a = json.loads(cdp.eval("window.__bar()"))
        cdp.eval("window.__key('Escape'); 1"); time.sleep(0.2)
        b9b = json.loads(cdp.eval("window.__bar()"))
        still_edit = cdp.eval("!!document.querySelector('.edit-toolbar')")
        cdp.eval("window.__click(%f, %f); 1" % (zt['cx'] + 40, zt['cy'] + 30)); time.sleep(0.2)
        b9c = json.loads(cdp.eval("window.__bar()"))
        # 点空白（城市半径 300 之外）
        cdp.eval("window.__click(%f, %f); 1" % (m_w['x'] + 240, m_w['y'] + 20)); time.sleep(0.2)
        b9d = json.loads(cdp.eval("window.__bar()"))
        log('T9 Esc：选中=%s → Esc 后=%s（仍在编辑模式=%s）→ 再选=%s → 点空白=%s' % (b9a, b9b, still_edit, b9c, b9d))
        expect('T9 Esc 先取消选择（不退出编辑模式）；点空白取消选择',
               b9a.get('open') and not b9b.get('open') and still_edit and b9c.get('open') and not b9d.get('open'),
               (b9a, b9b, still_edit, b9c, b9d))

        shot(cdp, os.path.join(OUT, 't9-after.png'))

        log('失败项：%s' % (fails or '无'))
        log('PASS' if not fails else 'FAIL')
        return 0 if not fails else 6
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
