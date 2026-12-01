#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P5-b 真 Electron 判据：cells 生成省 → 落盘 → 一次 undo → 再落盘。

为什么不用 mock：本机 mock adopt 路径有既有缺陷（`shot_real_project.py` 也会
`ok:false` @ takeVaultSnapshot），所以这里直接起**真实 Electron + dist + 真实 IPC**。

判据：
  e1 openProject ok（真实 IPC）
  e2 generateCellsProvinces 返回 ok，stats 有省/势力数
  e3 页面内存：terrain / polities / ownership / heightmap 与 stats 对上
  e4 **磁盘**：等自动保存后，项目文件里 baseMaps[key].terrain 与 scenarios 的 polities 已是新值
  e5 一次 undo 后：内存与**磁盘**都回到生成前

用法：python scripts/tests/tools/drill_cells_electron.py [--provinces 300]
产物：build/cells-electron/<ts>/{result.json,summary.md,页面.png}
"""
import json
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
sys.path.insert(0, TESTS)
import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, wait_for                             # noqa: E402


def arg(name, default):
    pref = '--' + name + '='
    for a in sys.argv[1:]:
        if a.startswith(pref):
            return a[len(pref):]
    return default


def flag(name):
    return ('--' + name) in sys.argv[1:]


def ask(cdp, expr):
    r = cdp.eval(expr)
    if isinstance(r, dict) and '__err__' in r:
        return None, r['__err__']
    return r, None


def electron_exe():
    out = subprocess.run(['node', '-e', 'process.stdout.write(require("electron"))'],
                         cwd=rt.ROOT, capture_output=True, text=True)
    p = (out.stdout or '').strip()
    if not p or not os.path.isfile(p):
        raise RuntimeError('找不到 electron：%r' % p)
    return p


def read_disk_project(path):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception as e:                                    # noqa: BLE001
        return {'__err__': str(e)}


def disk_counts(doc, key, scId):
    if not isinstance(doc, dict) or '__err__' in doc:
        return {'err': (doc or {}).get('__err__', 'bad-json')}
    # 项目文件结构：顶层 `scenarios` = 剧本模块状态 {version, baseMaps, scenarios, ...}
    mod = doc.get('scenarioEditing')
    if not isinstance(mod, dict):
        cand = doc.get('scenarios')
        mod = cand if isinstance(cand, dict) and 'baseMaps' in cand else {}
    baseMaps = doc.get('baseMaps') or mod.get('baseMaps') or {}
    scenMap = mod.get('scenarios') if isinstance(mod.get('scenarios'), dict) else (doc.get('scenarios') if 'baseMaps' not in (doc.get('scenarios') or {}) else {})
    scenario = (scenMap or {}).get(scId) or {}
    bm = baseMaps.get(key) or {}
    return {
        'terrain': len(bm.get('terrain') or []),
        'polities': len(scenario.get('polities') or []),
        'owners': len(scenario.get('ownership') or {}),
        'h': len((bm.get('heightmap') or {}).get('h') or []),
    }


def wait_disk(path, key, scId, cond, timeout=60.0):
    """轮询项目文件直到条件成立（大载荷落盘可能远超 3s，固定 sleep 会误判）。"""
    end = time.time() + timeout
    last = None
    while time.time() < end:
        last = disk_counts(read_disk_project(path), key, scId)
        if cond(last):
            return last, True
        time.sleep(0.5)
    return last, False


def main():
    provinces = int(arg('provinces', '300'))
    sample = os.path.join(rt.ROOT, 'sample', '示例世界.sitian')
    if not os.path.isfile(sample):
        print('示例项目不存在：%s' % sample)
        return 1
    stamp = time.strftime('%Y%m%d-%H%M%S')
    outdir = os.path.join(rt.ROOT, 'build', 'cells-electron', stamp)
    os.makedirs(outdir, exist_ok=True)
    project = os.path.join(outdir, '示例世界-副本.sitian')
    shutil.copyfile(sample, project)
    profile = os.path.join(outdir, 'profile')
    os.makedirs(profile, exist_ok=True)
    cdp_port = 9224
    for port in (cdp_port,):
        if rt._tcp_open(port, '127.0.0.1'):
            print('端口 %d 被占用 —— 先停掉别的演练' % port)
            return 2

    exe = electron_exe()
    env = dict(os.environ)
    # 与 drill_quit_flush.py#App 同一套：非 development → loadFile(dist)；GPU 三件套防崩
    env.pop('NODE_ENV', None)
    env.pop('OPEN_DEVTOOLS', None)
    env.pop('ELECTRON_RUN_AS_NODE', None)
    proc = subprocess.Popen([
        exe, '.',
        '--remote-debugging-port=%d' % cdp_port,
        '--disable-gpu', '--disable-software-rasterizer', '--in-process-gpu',
        '--remote-allow-origins=*',
        '--user-data-dir=%s' % profile,
    ], cwd=rt.ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    cdp = None
    try:
        if not rt.wait_port(cdp_port, timeout=90):
            raise RuntimeError('Electron CDP 启动超时')
        cdp = CDP(port=cdp_port)
        cdp.send('Page.enable')
        wait_for(cdp, "!!document.querySelector('#app')", timeout=90, desc='页面挂载')
        cdp.eval("localStorage.setItem('sitian-first-run-complete', 'true');"
                 "localStorage.setItem('sitian_disclaimer_ack_v1.3.0', new Date().toISOString());"
                 "localStorage.removeItem('sitian-session-backup');"
                 "localStorage.setItem('sitian-clean-shutdown', 'true'); 1")
        cdp.send('Page.reload')
        # 🔴 reload 是异步的：直接等 `.app-layout` 会命中**重载前的旧 DOM**（之前 NO-VUE 就是这么来的）
        time.sleep(2.0)
        wait_for(cdp, "!!(document.querySelector('#app') && document.querySelector('#app').__vue_app__"
                      " && document.querySelector('.app-layout'))", timeout=60, desc='重载后挂载')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层')

        started, err = ask(cdp, """(async () => {
          try {
            // 🔴 隐藏/未聚焦窗口里 rAF 会被节流，而 openProject 里 `nextPaint()` 等两帧 rAF
            //    → 永远不 resolve（实测 openProject 挂死 30s）。演练里把 rAF 降级成 setTimeout，
            //    只影响调度粒度，不改任何产品逻辑。
            if (!window.__rafPatched) {
              window.__rafPatched = true;
              window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
            }
            const el = document.querySelector('#app');
            const app = (el && el.__vue_app__) || window.__vue_app__;
            if (!app) {
              return 'NO-VUE:' + JSON.stringify({
                href: location.href,
                hasApp: !!el,
                keys: el ? Object.keys(el).slice(0, 6) : [],
                layout: !!document.querySelector('.app-layout'),
              });
            }
            const pinia = app.config.globalProperties.$pinia;
            const proj = pinia._s.get('project');
            window.__openDone = null;
            proj.openProject(%s).then(r => { window.__openDone = { ok: !!(r && r.success), err: (r && r.error) || '' }; })
              .catch(e => { window.__openDone = { ok: false, err: String((e && (e.stack || e.message)) || e) }; });
            return 'started';
          } catch (e) { return 'ERR:' + String((e && (e.stack || e.message)) || e); }
        })()""" % json.dumps(project))
        if started != 'started':
            print('openProject 发起失败：%s' % (err or started))
            return 3
        done = 'null'
        for i in range(160):
            time.sleep(0.25)
            done, _ = ask(cdp, "JSON.stringify(window.__openDone)")
            if done and done != 'null':
                break
            if i and i % 20 == 0:
                st, _ = ask(cdp, """(() => {
                  const app = document.querySelector('#app').__vue_app__;
                  const p = app.config.globalProperties.$pinia._s.get('project');
                  return JSON.stringify({ cur: (p.currentProject && (p.currentProject.id || p.currentProject.name)) || '',
                    busy: !!p.busy, dirty: !!p.dirty, err: (p.lastError || '') + '' });
                })()""")
                print('等待中：%s' % st)
        print('openProject：%s' % done)
        if done in (None, 'null') or json.loads(done).get('ok') is not True:
            return 3

        # 进剧本视图（截图要有地图，不能停在世界观页）
        nav1, _ = ask(cdp, """(() => {
          const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本'));
          if (b) { b.click(); return 'clicked'; } return 'no-btn';
        })()""")
        print('点历史剧本：%s' % nav1)
        time.sleep(1.2)
        nav2, _ = ask(cdp, """(() => {
          const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('进入编辑器'));
          if (b) { b.click(); return 'clicked'; } return 'no-btn';
        })()""")
        print('点进入编辑器：%s' % nav2)
        time.sleep(1.5)
        # 关掉“剧本管理”浮层（它默认盖住地图），再适屏
        closed, _ = ask(cdp, """(() => {
          const btns = Array.from(document.querySelectorAll('button'));
          const x = btns.find(b => (b.textContent || '').trim() === '×' || (b.getAttribute('title') || '').includes('关闭'));
          if (x) { x.click(); return 'closed'; }
          return 'no-close';
        })()""")
        print('关浮层：%s' % closed)
        time.sleep(0.8)
        fit, _ = ask(cdp, """(() => {
          const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('适屏'));
          if (b) { b.click(); return 'fit'; } return 'no-fit';
        })()""")
        print('适屏：%s' % fit)
        # 等画布出现（进剧本后是 canvas）
        for _ in range(40):
            time.sleep(0.5)
            has, _ = ask(cdp, "!!document.querySelector('canvas')")
            if has:
                break
        time.sleep(1.0)

        disk_before = disk_counts(read_disk_project(project), 'sample_land', None)
        state0, err = ask(cdp, """(() => {
          const app = document.querySelector('#app').__vue_app__;
          const geo = app.config.globalProperties.$pinia._s.get('geodata');
          const key = Object.keys(geo.baseMaps)[0];
          const scId = Object.keys(geo.scenarios)[0];
          return JSON.stringify({ key, scId,
            terrain: (geo.baseMaps[key].terrain || []).length,
            polities: ((geo.scenarios[scId] || {}).polities || []).length,
            h: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.h || []).length });
        })()""")
        print('生成前：%s' % (err or state0))
        before = json.loads(state0)

        gen, err = ask(cdp, """(() => {
          const app = document.querySelector('#app').__vue_app__;
          const geo = app.config.globalProperties.$pinia._s.get('geodata');
          const key = Object.keys(geo.baseMaps)[0];
          const scId = Object.keys(geo.scenarios)[0];
          const t0 = performance.now();
          const r = geo.generateCellsProvinces(key, {
            provinces: %d, polities: 20, seed: 7, force: true, scenarioId: scId });
          const after = {
            terrain: (geo.baseMaps[key].terrain || []).length,
            polities: ((geo.scenarios[scId] || {}).polities || []).length,
            owners: Object.keys((geo.scenarios[scId] || {}).ownership || {}).length,
            h: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.h || []).length,
            cells: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.grid
              && geo.baseMaps[key].heightmap.grid.points || []).length,
          };
          return JSON.stringify({ ms: Math.round(performance.now() - t0), after,
            r: { ok: r.ok, reason: r.reason || '', message: r.message || '', stats: r.stats || null } });
        })()""" % provinces)
        print('生成：%s' % (err or gen))
        if err:
            return 4
        g = json.loads(gen)
        stats = g['r'].get('stats') or {}

        disk_after, disk_after_ok = wait_disk(
            project, before['key'], before['scId'],
            lambda d: d.get('terrain') == stats.get('provinces')
            and d.get('polities') == stats.get('polities'))
        print('磁盘（生成后）：%s ok=%s' % (disk_after, disk_after_ok))

        # 页面截图：优先抓**画布本身**（toDataURL，不经过整页合成，烘焙期也不会超时）
        try:
            if flag('no-relief'):
                cdp.eval("window.__SITIAN_SCENARIO_RELIEF__ = false; 1")
                time.sleep(1.0)
            cdp.eval("window.__SITIAN_RASTER_SYNC__ = false; 1")
            time.sleep(4.0)
            data, derr = ask(cdp, """(() => {
              const cs = Array.from(document.querySelectorAll('canvas'))
                .filter(c => c.width > 200 && c.height > 200);
              const c = cs.sort((a, b) => b.width * b.height - a.width * a.height)[0];
              if (!c) return 'NO-CANVAS';
              return c.toDataURL('image/png');
            })()""")
            if not derr and isinstance(data, str) and data.startswith('data:image/png;base64,'):
                import base64
                shot_name = '页面-无浮雕.png' if flag('no-relief') else '页面.png'
                with open(os.path.join(outdir, shot_name), 'wb') as f:
                    f.write(base64.b64decode(data.split(',', 1)[1]))
                print('画布截图 → %s（%d 字节）' % (os.path.join(outdir, shot_name), len(data)))
            else:
                print('画布截图失败：%s / %s' % (derr, str(data)[:80]))
        except Exception as e:                            # noqa: BLE001
            print('画布截图异常（不算判据）：%s' % e)

        undo, err = ask(cdp, """(() => {
          const app = document.querySelector('#app').__vue_app__;
          const geo = app.config.globalProperties.$pinia._s.get('geodata');
          const key = Object.keys(geo.baseMaps)[0];
          const scId = Object.keys(geo.scenarios)[0];
          geo.undo();
          return JSON.stringify({
            terrain: (geo.baseMaps[key].terrain || []).length,
            polities: ((geo.scenarios[scId] || {}).polities || []).length,
            h: (geo.baseMaps[key].heightmap && geo.baseMaps[key].heightmap.h || []).length });
        })()""")
        print('undo：%s' % (err or undo))
        u = json.loads(undo) if undo and not err else {}
        if os.environ.get('CELLS_DIAG'):
            # 2026-12-01 诊断：undo 后 12s 内「画布内存 / 项目态 / dirty / saveStatus / 保存日志」时间线
            diag, derr = ask(cdp, """(async () => {
              const app = document.querySelector('#app').__vue_app__;
              const pinia = app.config.globalProperties.$pinia;
              const geo = pinia._s.get('geodata');
              const proj = pinia._s.get('project');
              const key = Object.keys(geo.baseMaps)[0];
              const scId = Object.keys(geo.scenarios)[0];
              const terr = (bm) => (bm && bm[key]) ? (bm[key].terrain || []).length : -1;
              const pols = (sm) => (sm && sm[scId]) ? ((sm[scId].polities) || []).length : -1;
              const out = [];
              for (let i = 0; i < 24; i++) {
                const p = proj.project && proj.project.value;
                out.push({
                  t: Math.round(performance.now()),
                  mem: terr(geo.baseMaps), memP: pols(geo.scenarios),
                  proj: p ? terr(p.baseMaps) : -1, projP: p ? pols(p.scenarios) : -1,
                  dirty: proj.dirty, st: proj.saveStatus, err: proj.lastError || '',
                  log: (window.__SITIAN_SAVE_LOG__ || []).slice(0, 5)
                    .map(x => (x.ev || x.label || '?') + ':' + (x.ok === false ? 'ERR' : 'ok')).join('|'),
                });
                await new Promise(r => setTimeout(r, 500));
              }
              return JSON.stringify(out);
            })()""")
            print('diag：%s' % (derr or diag))
        disk_undo, disk_undo_ok = wait_disk(
            project, before['key'], before['scId'],
            lambda d: d.get('terrain') == before['terrain'] and d.get('polities') == before['polities'])
        print('磁盘（undo 后）：%s ok=%s' % (disk_undo, disk_undo_ok))
        # 2026-12-01 诊断：把 undo 之后的保存日志带进 e6 细节（不额外判红）
        slog, _serr = ask(cdp, """JSON.stringify((window.__SITIAN_SAVE_LOG__ || []).slice(0, 6).map(x => ({
          ev: x.ev || x.label || '?', ok: x.ok, bytes: x.bytes, total: x.total, error: x.error || '',
          stages: x.stages || null, merged: x.merged || null, project: x.project || null })))""")
        print('保存日志（undo 后）：%s' % (slog or _serr))

        checks = [
            ('e2 生成返回 ok', bool(g['r']['ok']) and stats.get('provinces', 0) > 0,
             g['r'].get('reason') or g['r'].get('message')),
            ('e3 内存与 stats 对上',
             g['after']['terrain'] == stats.get('provinces')
             and g['after']['polities'] == stats.get('polities')
             and g['after']['owners'] > 0 and g['after']['h'] == stats.get('cells'),
             'terrain=%s polities=%s owners=%s h=%s' % (
                 g['after']['terrain'], g['after']['polities'], g['after']['owners'], g['after']['h'])),
            ('e4 磁盘已是新值',
             disk_after_ok and disk_after.get('terrain') == stats.get('provinces')
             and disk_after.get('polities') == stats.get('polities'),
             '%s ok=%s' % (disk_after, disk_after_ok)),
            ('e5 undo 后内存回原状',
             u.get('terrain') == before['terrain'] and u.get('polities') == before['polities']
             and u.get('h') == before['h'],
             'terrain %s→%s / polities %s→%s' % (
                 g['after']['terrain'], u.get('terrain'), g['after']['polities'], u.get('polities'))),
            ('e6 undo 后磁盘回原状',
             disk_undo_ok and disk_undo.get('terrain') == before['terrain']
             and disk_undo.get('polities') == before['polities'],
             '%s（生成前 %s）ok=%s' % (disk_undo, before, disk_undo_ok)),
        ]
        failed = [c for c in checks if not c[1]]
        lines = []
        for name, ok, detail in checks:
            lines.append('%s  %s  — %s' % ('PASS' if ok else 'FAIL', name, detail))
            print(lines[-1])
        summary = {
            'project': project,
            'before': before,
            'after': g['after'],
            'ms': g['ms'],
            'stats': stats,
            'undo': u,
            'diskBefore': disk_before,
            'diskAfter': disk_after,
            'diskUndo': disk_undo,
            'checks': [{'name': n, 'ok': o, 'detail': d} for n, o, d in checks],
            'failed': len(failed),
        }
        with open(os.path.join(outdir, 'result.json'), 'w', encoding='utf-8') as f:
            json.dump(summary, f, ensure_ascii=False, indent=2)
        with open(os.path.join(outdir, 'summary.md'), 'w', encoding='utf-8') as f:
            f.write('# cells 生成省 · 真 Electron 判据（%s）\n\n' % stamp)
            f.write('- 项目副本：`%s`\n- 省数参数：%d\n- 生成耗时：%s ms\n\n' % (project, provinces, g['ms']))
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
        try:
            proc.terminate()
            for _ in range(20):
                if proc.poll() is not None:
                    break
                time.sleep(0.2)
            if proc.poll() is None:
                proc.kill()
        except Exception:
            pass


if __name__ == '__main__':
    sys.exit(main())
