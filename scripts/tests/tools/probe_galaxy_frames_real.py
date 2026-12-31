#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""星图千星帧探针 · **真机**（Electron 窗口 + 真 GPU，2026-12-30 G4 补测）。

为什么还要这一份：`probe_galaxy_frames.py` 是**无头 Edge（--disable-gpu）**，它的空 rAF 基线
本身只有 ~48fps（avg ~20.6ms/帧）→ 只能量“帧预算”（稳态重绘 ≤ 16.7ms），量不出“真 60fps 的 fps”。
这里把同一份 `GEN_JS` / `MEASURE_JS`（import 自 probe_galaxy_frames）搬进**真的 Electron 窗口**
（`NODE_ENV=development` + `SITIAN_DEV_URL` 指到 5190 的 vite dev，不关 GPU），先量空 rAF 基线，
再看 1000 星（预设 D）四机位能不能守住 60fps 的帧间隔。

判据（`--assert` 才生效，退出码 1）：
  · 主判据：每机位 稳态全量重绘 avg ≤ 16.7ms（同无头版）；
  · 真机 fps：空 rAF 基线 avg ≤ 18.5ms（窗口真在出帧）时，再要求 平移帧 avg ≤ 18.5ms；
    基线 > 18.5ms → 说明这台机子/这个窗口本身到不了 60Hz（窗口被遮挡/节流）→ 只报数不判红。

用法：
  SITIAN_DEV_PORT=5190 python scripts/tests/tools/probe_galaxy_frames_real.py [--tag g4-1000-real] [--assert]
端口：dev 用 SITIAN_DEV_PORT（默认 5180）；Electron CDP 用 SITIAN_REAL_CDP_PORT（默认 9224，避开 9222/9226）。
产物：build/galaxy-frames/<tag>.json
"""
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
sys.path.insert(0, TESTS)
sys.path.insert(0, HERE)
import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, wait_for, eval_json, find_page_ws     # noqa: E402
from lib.helpers import ensure_data_ready, ensure_case_state   # noqa: E402
import probe_galaxy_frames as pgf                              # noqa: E402

ROOT = rt.ROOT
REAL_CDP_PORT = int(os.environ.get('SITIAN_REAL_CDP_PORT') or 9224)


def arg(name, default):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if ('--' + name) in a and a.index('--' + name) + 1 < len(a) else default


def flag(name):
    return ('--' + name) in sys.argv[1:]


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


RAF_ALIVE_JS = r"""(async () => {
  const out = { visibility: document.visibilityState, raf: 0, ms: 0 };
  const t0 = performance.now();
  await new Promise((resolve) => {
    let n = 0; let done = false;
    const fin = () => { if (!done) { done = true; out.raf = n; out.ms = Math.round(performance.now() - t0); resolve(); } };
    const step = () => { n++; if (n >= 20) fin(); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
    setTimeout(fin, 4000);
  });
  return JSON.stringify(out);
})()"""


def main():
    tag = arg('tag', 'g4-1000-real')
    out_dir = os.path.join(ROOT, 'build', 'galaxy-frames')
    os.makedirs(out_dir, exist_ok=True)

    for port in (rt.DEV_PORT, REAL_CDP_PORT):
        if rt._tcp_open(port, '127.0.0.1'):
            log('端口 %d 被占用 —— 换端口或先停别的演练' % port)
            return 2

    electron = os.path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
    if not os.path.isfile(electron):
        log('找不到 electron.exe：%s' % electron)
        return 3

    rt.setup_mock()
    handles, cdp = [], None
    try:
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite 启动超时')

        profile = os.path.join(ROOT, 'build', 'galaxy-frames', '_real-electron-profile')
        env = dict(os.environ)
        env['NODE_ENV'] = 'development'
        env['SITIAN_DEV_URL'] = 'http://localhost:%d' % rt.DEV_PORT
        env.pop('ELECTRON_RUN_AS_NODE', None)
        elog = open(os.path.join(out_dir, '_real-electron.log'), 'w', encoding='utf-8')
        el = subprocess.Popen(
            [electron, '.', '--remote-debugging-port=%d' % REAL_CDP_PORT,
             '--user-data-dir=%s' % profile],
            cwd=ROOT, env=env, stdout=elog, stderr=subprocess.STDOUT)
        handles.append(rt.ProcessHandle(el, 'electron'))
        if not rt.wait_port(REAL_CDP_PORT, timeout=180):
            raise RuntimeError('Electron CDP 未就绪（见 build/galaxy-frames/_real-electron.log）')
        ws = find_page_ws(REAL_CDP_PORT, timeout=120, prefer_prefix='http://localhost:%d' % rt.DEV_PORT)
        cdp = CDP(ws_url=ws)
        cdp.send('Page.enable')
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=120, desc='Electron 首屏')
        cdp.eval("localStorage.setItem('sitian-first-run-complete', 'true');"
                 "localStorage.removeItem('sitian-session-backup');"
                 "localStorage.setItem('sitian-clean-shutdown', 'true'); 1")
        cdp.eval("location.reload(); 1")
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=120, desc='Electron 重载后首屏')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层关闭')
        ensure_data_ready(cdp, timeout=90)
        ok, info = ensure_case_state(cdp)
        log('harness 项目：%s' % (str(info)[:100],))

        # 窗口到底出不出帧（被遮挡/后台节流的窗口 rAF 不来 → 真机 fps 量不了）
        alive = json.loads(cdp.eval(RAF_ALIVE_JS))
        log('窗口 rAF 体检：%s' % json.dumps(alive))
        if alive.get('raf', 0) < 5:
            log('🔴 窗口没在出帧（visibility=%s，4 秒只来 %s 帧）—— 真机 fps 量不了'
                % (alive.get('visibility'), alive.get('raf')))
            return 5

        ok, gen = eval_json(cdp, pgf.GEN_JS, required=None, desc='生成千星世界')
        log('生成 1000 星：%s' % json.dumps(gen, ensure_ascii=False)[:200])
        if not ok or not isinstance(gen, dict) or not gen.get('ok'):
            return 6
        wait_for(cdp, "!!document.querySelector('.galaxy-map-container canvas')", timeout=30, desc='星域画布挂载')
        time.sleep(0.5)

        ok, res = eval_json(cdp, pgf.MEASURE_JS, required=None, desc='量帧')
        if not ok or not isinstance(res, dict):
            log('量帧探针失败：%s' % str(res)[:300])
            return 7
        res['generated'] = gen
        res['machine'] = 'electron-gui'
        res['rafAlive'] = alive
        res['ports'] = {'dev': rt.DEV_PORT, 'cdp': REAL_CDP_PORT}

        fails = []
        for ph in res.get('phases') or []:
            if ph['steady']['avg'] > pgf.FRAME_BUDGET_MS:
                fails.append('%s 稳态 %.2fms > %.1fms' % (ph['label'], ph['steady']['avg'], pgf.FRAME_BUDGET_MS))
        base = (res.get('rafBaseline') or {}).get('avg') or 999
        real60 = base <= 18.5
        if real60:
            for ph in res.get('phases') or []:
                if ph['pan']['avg'] > 18.5:
                    fails.append('%s 平移帧 %.2fms > 18.5ms（空 rAF 基线 %.2f 说明窗口能 60Hz）'
                                 % (ph['label'], ph['pan']['avg'], base))
        res['verdict'] = {'ok': not fails, 'fails': fails, 'frameBudgetMs': pgf.FRAME_BUDGET_MS,
                          'rafBaselineMs': base, 'windowCan60': real60}

        out_path = os.path.join(out_dir, tag + '.json')
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(res, f, ensure_ascii=False, indent=2)

        log('星 %s / 航道 %s / 视口 %sx%s' % (res.get('stars'), res.get('lanes'), res.get('vw'), res.get('vh')))
        if res.get('rafBaseline'):
            b = res['rafBaseline']
            log('  空 rAF 基线（真机窗口）：avg %.2f p95 %.2f → 上限 %.1f fps'
                % (b['avg'], b['p95'], 1000 / max(0.01, b['avg'])))
        for ph in res.get('phases') or []:
            log('  %-9s scale %.2f | 稳态 avg %6.2f p95 %6.2f | 平移 avg %6.2f p95 %6.2f | fps %5.1f'
                % (ph['label'], ph['scale'], ph['steady']['avg'], ph['steady']['p95'],
                   ph['pan']['avg'], ph['pan']['p95'], ph['fps']))
        log('读数 → %s' % os.path.relpath(out_path, ROOT))
        if fails:
            log('🔴 真机 60fps 判据未过：')
            for x in fails:
                log('   - ' + x)
            return 1 if flag('assert') else 0
        if not real60:
            log('⚠️ 窗口空 rAF 基线 %.2fms > 18.5ms（窗口被遮挡或显示器非 60Hz）→ 只报数不判 fps' % base)
        log('✅ 真机 60fps 判据通过' if real60 else '✅ 帧预算通过（fps 未判）')
        return 0
    finally:
        for h in reversed(handles):
            try:
                subprocess.run(['taskkill', '/PID', str(h.proc.pid), '/T', '/F'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:                                  # noqa: BLE001
                pass
        try:
            rt.teardown_mock()
        except Exception:                                      # noqa: BLE001
            log('teardown_mock 失败：检查 src/renderer/index.html.bak 与 mock-data/')


if __name__ == '__main__':
    sys.exit(main())
