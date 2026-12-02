#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P5-b 真机判据：cells 生成省 → 内存核对 → 一次 undo 回原状。

走与产品相同的通道：Vite(5180) + Edge headless(9222) + mock IPC，
`projectStore.openProject()` 和 Electron 是同一个 adopt 路径（见 shot_real_project.py 的说明）。

判据（全部读页面里的真实 store，不读源码）：
  g1 生成返回 ok，且 stats.provinces / polities > 0；
  g2 底图 terrain 变成生成数量；
  g3 剧本 polities 变成生成数量、ownership 键数 > 0；
  g4 高度图 h 长度 = cells 数、grid 与 meta 对得上；
  g5 一次 undo 后 terrain / polities / heightmap 全部回到生成前。

用法：python scripts/tests/tools/drill_cells_generate.py [--project <path>] [--provinces 200]
产物：build/cells-generate/<ts>/{result.json,summary.md}（不写项目文件：mock IPC）
"""
import base64
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
sys.path.insert(0, TESTS)
import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, wait_for                             # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402


def arg(name, default):
    pref = '--' + name + '='
    for a in sys.argv[1:]:
        if a.startswith(pref):
            return a[len(pref):]
    return default


def ask(cdp, expr):
    r = cdp.eval(expr)
    if isinstance(r, dict) and '__err__' in r:
        return None, r['__err__']
    return r, None


def main():
    project = arg('project', os.path.join(rt.ROOT, 'sample', '示例世界.sitian'))
    provinces = int(arg('provinces', '200'))
    if not os.path.isfile(project):
        print('项目不存在：%s' % project)
        return 1
    stamp = time.strftime('%Y%m%d-%H%M%S')
    outdir = os.path.join(rt.ROOT, 'build', 'cells-generate', stamp)
    os.makedirs(outdir, exist_ok=True)

    for port in (rt.DEV_PORT, rt.CDP_PORT):
        if rt._tcp_open(port, '127.0.0.1'):
            print('端口 %d 被占用 —— 先停掉别的演练' % port)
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
            '--user-data-dir=%s' % os.path.join(rt.ROOT, '.test-edge-profile'),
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
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='重载')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层')
        ensure_data_ready(cdp, timeout=90)

        with open(project, 'r', encoding='utf-8') as f:
            raw = f.read()
        path = 'real/%s' % os.path.basename(project)
        cdp.eval("window.__realJson = ''; window.__errs = []; 1")
        cdp.eval("""(() => { window.addEventListener('error', e => window.__errs.push('error: ' + (e.message || ''))); 
          window.addEventListener('unhandledrejection', e => window.__errs.push('reject: ' + String((e.reason && (e.reason.stack || e.reason.message)) || e.reason))); return 'ok'; })()""")
        step = 200_000
        for i in range(0, len(raw), step):
            chunk = raw[i:i + step]
            cdp.eval("window.__realJson += %s; window.__realJson.length" % json.dumps(chunk))

        started, err = ask(cdp, """(async () => {
          try {
            const app = document.querySelector('#app').__vue_app__;
            const pinia = app.config.globalProperties.$pinia;
            const { useProjectStore } = await import('/src/store/projectStore.js');
            const proj = useProjectStore(pinia);
            window.__projects = window.__projects || {};
            window.__projects[%s] = JSON.parse(window.__realJson);
            window.__openDone = null;
            proj.openProject(%s).then(r => { window.__openDone = { ok: !!(r && r.success), err: (r && r.error) || '' }; })
              .catch(e => { window.__openDone = { ok: false, err: String((e && (e.stack || e.message)) || e) }; });
            return 'started';
          } catch (e) { return 'ERR:' + String((e && (e.stack || e.message)) || e); }
        })()""" % (json.dumps(path), json.dumps(path)))
        if started != 'started':
            print('openProject 发起失败：%s' % (err or started))
            return 3
        done = 'null'
        for _ in range(80):
            time.sleep(0.2)
            done, _ = ask(cdp, "JSON.stringify(window.__openDone)")
            if done and done != 'null':
                break
        print('openProject：%s' % done)
        if done in (None, 'null') or json.loads(done).get('ok') is not True:
            errs, _ = ask(cdp, "JSON.stringify((window.__errs || []).slice(-4))")
            print('页面错误：%s' % (errs or '（无）'))
            return 3

        gen, err = ask(cdp, """(() => {
          const app = document.querySelector('#app').__vue_app__;
          const geo = app.config.globalProperties.$pinia._s.get('geodata');
          const key = Object.keys(geo.baseMaps)[0];
          const scId = Object.keys(geo.scenarios)[0];
          const before = {
            terrain: (geo.baseMaps[key].terrain || []).length,
            polities: ((geo.scenarios[scId] || {}).polities || []).length,
            h: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.h || []).length,
          };
          const r = geo.generateCellsProvinces(key, {
            provinces: %d, polities: 20, seed: 7, force: true, scenarioId: scId,
          });
          const after = {
            terrain: (geo.baseMaps[key].terrain || []).length,
            polities: ((geo.scenarios[scId] || {}).polities || []).length,
            owners: Object.keys((geo.scenarios[scId] || {}).ownership || {}).length,
            h: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.h || []).length,
            cells: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.grid
              && geo.baseMaps[key].heightmap.grid.points || []).length,
            firstName: ((geo.baseMaps[key].terrain || [])[0] || {}).name || '',
          };
          return JSON.stringify({ key, scId, before, after,
            r: { ok: r.ok, reason: r.reason || '', message: r.message || '', stats: r.stats || null } });
        })()""" % provinces)
        print('生成：%s' % (err or gen))
        if err:
            return 4
        g = json.loads(gen)
        # 2026-12-02：留一张产品生成后的真机图（给“292 省默认观感”复查用）
        time.sleep(1.5)
        try:
            shot = cdp.send('Page.captureScreenshot', {'format': 'png'})
            shot_path = os.path.join(outdir, 'product-292.png')
            with open(shot_path, 'wb') as f:
                f.write(base64.b64decode(shot['data']))
            print('截图：%s' % shot_path)
        except Exception as e:
            print('截图失败：%s' % e)
        stats = g['r'].get('stats') or {}
        checks = []
        checks.append(('g1 生成返回 ok', bool(g['r']['ok']) and stats.get('provinces', 0) > 0
                       and stats.get('polities', 0) > 0, g['r'].get('reason') or g['r'].get('message')))
        checks.append(('g2 底图 terrain 数量', g['after']['terrain'] == stats.get('provinces'),
                       '%s → %s（stats %s）' % (g['before']['terrain'], g['after']['terrain'], stats.get('provinces'))))
        checks.append(('g3 剧本 polities + ownership',
                       g['after']['polities'] == stats.get('polities') and g['after']['owners'] > 0,
                       'polities=%s owners=%s' % (g['after']['polities'], g['after']['owners'])))
        checks.append(('g4 高度图与 cells 同构',
                       g['after']['h'] == stats.get('cells') and g['after']['cells'] == stats.get('cells'),
                       'h=%s grid=%s cells=%s' % (g['after']['h'], g['after']['cells'], stats.get('cells'))))

        undo, err = ask(cdp, """(() => {
          const app = document.querySelector('#app').__vue_app__;
          const geo = app.config.globalProperties.$pinia._s.get('geodata');
          const key = Object.keys(geo.baseMaps)[0];
          const scId = Object.keys(geo.scenarios)[0];
          geo.undo();
          return JSON.stringify({
            terrain: (geo.baseMaps[key].terrain || []).length,
            polities: ((geo.scenarios[scId] || {}).polities || []).length,
            h: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.h || []).length,
          });
        })()""")
        print('undo：%s' % (err or undo))
        u = json.loads(undo) if undo and not err else {}
        checks.append(('g5 一次 undo 回原状',
                       u.get('terrain') == g['before']['terrain']
                       and u.get('polities') == g['before']['polities']
                       and u.get('h') == g['before']['h'],
                       'terrain %s→%s / polities %s→%s / h %s→%s' % (
                           g['after']['terrain'], u.get('terrain'),
                           g['after']['polities'], u.get('polities'),
                           g['after']['h'], u.get('h'))))

        failed = [c for c in checks if not c[1]]
        lines = []
        for name, ok, detail in checks:
            lines.append('%s  %s  — %s' % ('PASS' if ok else 'FAIL', name, detail))
            print(lines[-1])
        summary = {
            'project': project,
            'provinceCount': provinces,
            'before': g['before'],
            'after': g['after'],
            'stats': stats,
            'undo': u,
            'checks': [{'name': n, 'ok': o, 'detail': d} for n, o, d in checks],
            'failed': len(failed),
        }
        with open(os.path.join(outdir, 'result.json'), 'w', encoding='utf-8') as f:
            json.dump(summary, f, ensure_ascii=False, indent=2)
        with open(os.path.join(outdir, 'summary.md'), 'w', encoding='utf-8') as f:
            f.write('# cells 生成省 · 真机判据（%s）\n\n' % stamp)
            f.write('- 项目：`%s`\n- 省数参数：%d\n\n' % (project, provinces))
            f.write('\n'.join('- ' + l for l in lines) + '\n\n')
            f.write('结果：%d/%d 通过\n' % (len(checks) - len(failed), len(checks)))
        print('\n产物：%s' % outdir)
        return 0 if not failed else 5
    finally:
        if cdp:
            try:
                cdp.close()
            except Exception:
                pass
        for h in reversed(handles):
            try:
                h.stop()
            except Exception:
                pass


if __name__ == '__main__':
    sys.exit(main())
