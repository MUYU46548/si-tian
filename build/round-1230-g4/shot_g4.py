#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""G4 群星表现层 证据截图（2026-12-30）：形态 10 种 / 密度滑杆 / 千星预设 D / 专题模式 / 星云 / 特殊天体。

同机位 1280×800，harness 合成 fixture，深色。
产物（本目录）：
  g4-galaxy-theme-default.png    星图页 · 默认专题（势力色）
  g4-galaxy-theme-spectral.png   星图页 · 专题「恒星类型」（光谱 / 特殊天体取色）
  g4-workshop-default.png        星图工坊 · 预设 A（10 形态下拉 + 航道密度滑杆）
  g4-workshop-presetD.png        星图工坊 · 预设 D（千星预览）
  g4-galaxy-1000-fit.png         千星星图 · 适屏（星云 + 1000 星）
  g4-galaxy-1000-near.png        千星星图 · scale 1.0
  g4-special-bh.png              千星图里聚焦一颗黑洞（特殊天体图标）
  g4-audit.json                  状态回执

跑法：python build/round-1230-g4/shot_g4.py
（起 Vite dev + Edge headless；与回归用例互斥，别同时跑。端口尊重 SITIAN_DEV_PORT / SITIAN_CDP_PORT。）
"""
import base64
import json
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
TESTS = os.path.join(ROOT, 'scripts', 'tests')
sys.path.insert(0, TESTS)

import run_tests as rt                                   # noqa: E402
from lib.cdp import CDP, wait_for                         # noqa: E402
from lib.helpers import ensure_case_state                 # noqa: E402

OUT = HERE
SLEEP = "const sleep = (ms) => new Promise(r => setTimeout(r, ms));\n"


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


def shot(cdp, name):
    raw = cdp.send('Page.captureScreenshot', {'format': 'png'})
    data = raw.get('data') if isinstance(raw, dict) else None
    if not data:
        raise RuntimeError('截图失败：' + name)
    p = os.path.join(OUT, name)
    with open(p, 'wb') as f:
        f.write(base64.b64decode(data))
    log('截图 → %s (%d bytes)' % (name, os.path.getsize(p)))
    return p


def js(cdp, body, desc):
    src = ("(async () => {\n" + SLEEP +
           "  const store = document.querySelector('#app').__vue_app__._instance.setupState.store;\n"
           "  const out = {};\n" + body + "\n  return JSON.stringify(out);\n})()")
    v = cdp.eval(src)
    if isinstance(v, str) and v.startswith('{'):
        return json.loads(v)
    raise RuntimeError(f'{desc} 失败：{v}')


def set_theme(cdp, t):
    v = js(cdp, """
  const mod = await import('/src/composables/useTheme.js');
  mod.useTheme().setTheme(%s);
  await sleep(350);
  out.cls = document.documentElement.className;
""" % json.dumps(t), '切主题 ' + t)
    return v.get('cls') or ''


def main():
    for port in (rt.DEV_PORT, rt.CDP_PORT):
        if rt._tcp_open(port, '127.0.0.1'):
            log('端口 %d 被占用 —— 换端口或先停别的演练' % port)
            return 2

    rt.setup_mock()
    handles, cdp = [], None
    try:
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=rt.ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite 启动超时')
        edge = subprocess.Popen([
            rt.EDGE_EXE, '--headless=new', '--disable-gpu', '--disable-dev-shm-usage',
            '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
            '--user-data-dir=%s' % os.path.join(tempfile.gettempdir(), 'sitian-g4-edge-profile'),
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
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='跳过首启后重载')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层关闭')
        rt.apply_viewport(cdp)
        ok, info = ensure_case_state(cdp)
        log('harness 基线项目：%s' % (str(info)[:120],))
        time.sleep(0.8)

        r = js(cdp, """
  const dom = store.nodes.find(n => n.layer === 'star_domain');
  if (!dom) { out.fail = 'fixture 没有 star_domain'; return out; }
  let w = store.nodes.find(n => n.id === dom.parentId);
  while (w && w.layer !== 'world') w = store.nodes.find(n => n.id === w.parentId);
  if (!w) { out.fail = '找不到 world 祖先'; return out; }
  store.selectWorld(w);
  await sleep(700);
  out.worldId = w.id; out.world = w.name; out.level = store.viewLevel;
  out.galaxy = !!document.querySelector('.galaxy-map-container');
""", '选世界 → 星图页')
        log('星图页：%s' % r)
        if r.get('fail'):
            return 3
        world_id = r.get('worldId')
        wait_for(cdp, "!!document.querySelector('.galaxy-map-container')", timeout=30, desc='GalaxyMap 挂载')
        time.sleep(0.6)

        audit = {'world': r.get('world'), 'worldId': world_id}

        # 1) 默认专题（势力色）
        set_theme(cdp, 'dark')
        time.sleep(0.3)
        shot(cdp, 'g4-galaxy-theme-default.png')

        # 2) 专题「恒星类型」：select 换值 → change
        v = js(cdp, """
  const sel = document.querySelector('[data-testid="galaxy-theme-select"]');
  if (!sel) { out.fail = '没有 galaxy-theme-select'; return out; }
  out.opts = Array.from(sel.options).map(o => o.value + ':' + o.textContent.trim());
  sel.value = 'spectral';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(500);
  out.value = sel.value;
""", '专题 → 恒星类型')
        log('专题 select：%s' % json.dumps(v, ensure_ascii=False)[:200])
        audit['themeSelect'] = v
        time.sleep(0.3)
        shot(cdp, 'g4-galaxy-theme-spectral.png')
        js(cdp, """
  const sel = document.querySelector('[data-testid="galaxy-theme-select"]');
  if (sel) { sel.value = ''; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  await sleep(300);
""", '专题复位')

        # 3) 工坊 · 预设 A（在 fixture 世界 潮汐界 上）
        js(cdp, """
  const t = document.querySelector('[data-testid="galaxy-workshop-toggle"]');
  if (t) t.click();
  await sleep(900);
  out.page = !!document.querySelector('[data-testid="galaxy-workshop-page"]');
""", '打开工坊')
        wait_for(cdp, "!!document.querySelector('[data-testid=\"galaxy-workshop-page\"]')", timeout=30, desc='工坊挂载')
        time.sleep(0.6)
        shot(cdp, 'g4-workshop-default.png')

        # 4) 工坊 · 预设 D（千星预览）
        v = js(cdp, """
  const btn = document.querySelector('[data-testid="gw-preset-D"]');
  if (!btn) { out.fail = '没有 gw-preset-D'; return out; }
  btn.click();
  await sleep(1400);
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  const wst = page.__vueParentComponent.setupState;
  out.nodeCount = wst.form.nodeCount;
  out.clusterCount = wst.form.clusterCount;
  out.shape = wst.form.shape;
  out.preview = wst.preview ? { domains: wst.preview.ent.domains.length, galaxies: wst.preview.ent.galaxies.length } : null;
  const sel = page.querySelector('[data-testid="gw-shape"]');
  out.shapeOpts = sel ? Array.from(sel.options).map(o => o.textContent.trim()) : [];
  out.densityVal = (page.querySelector('[data-testid="gw-edge-density-val"]') || {}).textContent || '';
""", '工坊 → 预设 D')
        log('预设 D：%s' % json.dumps(v, ensure_ascii=False)[:400])
        audit['presetD'] = v
        time.sleep(0.4)
        shot(cdp, 'g4-workshop-presetD.png')

        # 5) 关工坊 → 新建世界（空世界，避免 fixture 的手建节点混进来）→ 空态入口 → 工坊 → 预设 D → 用这张
        v = js(cdp, """
  const back = document.querySelector('[data-testid="gworkshop-back"]');
  if (back) back.click();
  await sleep(400);
  const before = new Set(store.nodes.filter(n => n.layer === 'world').map(n => n.id));
  store.backToWorld();
  await sleep(300);
  const btn = Array.from(document.querySelectorAll('button'))
    .find(b => (b.textContent || '').includes('新建世界') && b.offsetParent !== null);
  if (!btn) { out.fail = '找不到 新建世界 按钮'; return out; }
  btn.click();
  await sleep(400);
  const created = store.nodes.filter(n => n.layer === 'world' && !before.has(n.id));
  if (created.length !== 1) { out.fail = '新建世界失败：' + created.length; return out; }
  out.newWorld = created[0].name; out.newId = created[0].id;
  store.selectWorld(created[0]);
  await sleep(600);
  const eb = document.querySelector('[data-testid="galaxy-empty-workshop"]');
  if (!eb) { out.fail = '空态没有去星图工坊入口'; return out; }
  eb.click();
  await sleep(1000);
  out.page = !!document.querySelector('[data-testid="galaxy-workshop-page"]');
""", '新建空世界 → 去星图工坊')
        log('新建世界：%s' % json.dumps(v, ensure_ascii=False)[:300])
        audit['newWorld'] = v
        if v.get('fail'):
            return 4

        v = js(cdp, """
  const page = document.querySelector('[data-testid="galaxy-workshop-page"]');
  const pd = page.querySelector('[data-testid="gw-preset-D"]');
  if (!pd) { out.fail = '没有 gw-preset-D（新世界工坊）'; return out; }
  pd.click();
  await sleep(1500);
  const applyBtn = page.querySelector('[data-testid="gworkshop-apply"]');
  if (!applyBtn || applyBtn.disabled) { out.fail = '用这张 不可用'; return out; }
  applyBtn.click();
  await sleep(1600);
  out.workshopOpen = !!document.querySelector('[data-testid="galaxy-workshop-page"]');
  out.viewLevel = store.viewLevel;
  const el = document.querySelector('.galaxy-map-container');
  const sm = el.__vueParentComponent.setupState;
  out.scale = sm.renderer.getViewTransform().scale;
  out.editMode = !!sm.editMode;
  out.galaxies = store.nodes.filter(n => n.layer === 'galaxy').length;
  out.lanes = store.hyperlanes.length;
  out.bh = store.nodes.filter(n => n.layer === 'star' && n.starType === 'BH').length;
  out.ns = store.nodes.filter(n => n.layer === 'star' && n.starType === 'NS').length;
  out.status = (document.querySelector('.galaxy-status') || {}).textContent || '';
""", '千星：预设 D → 用这张')
        log('千星落库：%s' % json.dumps(v, ensure_ascii=False)[:400])
        audit['thousand'] = v
        if v.get('fail'):
            return 5
        time.sleep(0.5)
        shot(cdp, 'g4-galaxy-1000-fit.png')

        # 6) 千星 · scale 1.0
        js(cdp, """
  const el = document.querySelector('.galaxy-map-container');
  const sm = el.__vueParentComponent.setupState;
  sm.renderer.setScale(1.0);
  await sleep(500);
""", '千星 → scale 1.0')
        time.sleep(0.3)
        shot(cdp, 'g4-galaxy-1000-near.png')

        # 6b) 千星 · 专题「恒星类型」（光谱 / 特殊天体取色，1.0 近景能看清星色）
        v = js(cdp, """
  const sel = document.querySelector('[data-testid="galaxy-theme-select"]');
  if (!sel) { out.fail = '没有 galaxy-theme-select'; return out; }
  sel.value = 'spectral';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(500);
  out.value = sel.value;
""", '千星 → 专题 恒星类型')
        log('千星专题：%s' % json.dumps(v, ensure_ascii=False)[:120])
        time.sleep(0.3)
        shot(cdp, 'g4-galaxy-1000-theme-spectral.png')
        js(cdp, """
  const sel = document.querySelector('[data-testid="galaxy-theme-select"]');
  if (sel) { sel.value = ''; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  await sleep(300);
""", '专题复位')

        # 7) 聚焦一颗黑洞（特殊天体图标：紫环）
        v = js(cdp, """
  const st = store.nodes.find(n => n.layer === 'star' && n.starType === 'BH');
  if (!st) { out.fail = '千星图里没有 BH'; return out; }
  const el = document.querySelector('.galaxy-map-container');
  const sm = el.__vueParentComponent.setupState;
  // ⚠️ 要用布局后的 galaxyNodes（有 x/y）；store.nodes 里的星系只有 coordinate
  const g = (sm.galaxyNodes || []).find(n => n.id === st.parentId);
  if (!g) { out.fail = '布局后的星系里找不到 BH 的父星系'; return out; }
  sm.renderer.focusOn(g.x, g.y, 1.6);
  await sleep(500);
  out.gid = g.id; out.gname = g.name; out.vt = sm.renderer.getViewTransform();
""", '聚焦黑洞')
        log('黑洞：%s' % json.dumps(v, ensure_ascii=False)[:200])
        audit['bhFocus'] = v
        time.sleep(0.3)
        shot(cdp, 'g4-special-bh.png')

        with open(os.path.join(OUT, 'g4-audit.json'), 'w', encoding='utf-8') as f:
            json.dump(audit, f, ensure_ascii=False, indent=1)
        log('审计 → g4-audit.json')
        return 0
    finally:
        try:
            if cdp is not None:
                cdp.close()
        except Exception:
            pass
        for h in reversed(handles):
            try:
                h.kill()
            except Exception:
                pass
        try:
            rt.teardown_mock()
        except Exception as e:                              # noqa: BLE001
            log('teardown_mock 失败：%s' % e)


if __name__ == '__main__':
    sys.exit(main())
