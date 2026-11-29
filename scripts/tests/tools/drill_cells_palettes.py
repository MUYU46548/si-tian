#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""cells 地图 · 政治色板 + 浮雕配比 对照图（2026-11-29）

为什么用真 Electron：上一轮的"浅黄海滩"只有在**产品自己的渲染链**上才复现
（省色 × 政治水洗 × 浮雕栅格三层混色），mock / 离线光栅都不是同一张图。

同一份数据、同一个机位，出 5 张画布 PNG：
  0-before                 掩膜关 + 暖砂色带 + 现状省色 + 0.42   ← 复现问题（对照组）
  A-mask-only              掩膜开 + 暖砂色带 + 现状省色 + 0.42   ← 只修"海岸线外溢"
  B-cool                   掩膜开 + 冷灰绿   + 现状省色 + 0.42   ← 再换浮雕色带
  C-cool-wash050           掩膜开 + 冷灰绿   + 现状省色 + 0.50   ← 政治色更实一档
  D-newpalette-wash050     掩膜开 + 冷灰绿   + 新 16 色板 + 0.50  ← 再换政治色板

判据：
  p1 5 张的相机（cam）与画布尺寸完全一致（同机位）
  p2 5 张的省/势力/格数一致（同数据）
  p3 浮雕槽按样式键重烘（styleKey 与预期一致，done=true）
  p4 5 张图的 sha256 互不相同（改的东西真的进了画面）

用法：
  python scripts/tests/tools/drill_cells_palettes.py [--provinces 300] [--polities 20]
产物：build/cells-palettes/<ts>/{0-before.png … D-newpalette-wash050.png,result.json,summary.md}
"""
import base64
import hashlib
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

# 新版政治色板（候选）：16 色、亮度接近现状那 8 色（水洗后才不会糊成灰），
# 只把色相拉开并把条目数翻倍 —— 38 个势力循环 8 色时相邻同色太常见。
NEW_POL_COLORS = [
    '#c4544a', '#cf7a3e', '#cfa843', '#9aab4f', '#6fa556', '#4f9484',
    '#4a80ad', '#5a6fae', '#7669ae', '#9a5f96', '#b5637e', '#a87a5a',
    '#7f8f9e', '#8a9a63', '#c9a05a', '#8f6f9a',
]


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


def electron_exe():
    out = subprocess.run(['node', '-e', 'process.stdout.write(require("electron"))'],
                         cwd=rt.ROOT, capture_output=True, text=True)
    p = (out.stdout or '').strip()
    if not p or not os.path.isfile(p):
        raise RuntimeError('找不到 electron：%r' % p)
    return p


def sha256_bytes(b):
    h = hashlib.sha256()
    h.update(b)
    return h.hexdigest()


def largest_canvas_info(cdp):
    out, _ = ask(cdp, """(() => {
      const cs = Array.from(document.querySelectorAll('canvas')).filter(c => c.width > 200 && c.height > 200);
      const c = cs.sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return c ? JSON.stringify({ w: c.width, h: c.height }) : 'null';
    })()""")
    return json.loads(out) if out and out != 'null' else None


def capture(cdp):
    data, err = ask(cdp, """(() => {
      const cs = Array.from(document.querySelectorAll('canvas')).filter(c => c.width > 200 && c.height > 200);
      const c = cs.sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!c) return 'NO-CANVAS';
      return c.toDataURL('image/png');
    })()""")
    if err or not isinstance(data, str) or not data.startswith('data:image/png;base64,'):
        return None, '截图失败：%s / %s' % (err, str(data)[:80])
    return base64.b64decode(data.split(',', 1)[1]), None


def main():
    provinces = int(arg('provinces', '300'))
    polities = int(arg('polities', '20'))
    sample = os.path.join(rt.ROOT, 'sample', '示例世界.sitian')
    if not os.path.isfile(sample):
        print('示例项目不存在：%s' % sample)
        return 1
    stamp = time.strftime('%Y%m%d-%H%M%S')
    outdir = os.path.join(rt.ROOT, 'build', 'cells-palettes', stamp)
    os.makedirs(outdir, exist_ok=True)
    project = os.path.join(outdir, '示例世界-副本.sitian')
    shutil.copyfile(sample, project)
    profile = os.path.join(outdir, 'profile')
    os.makedirs(profile, exist_ok=True)
    cdp_port = 9224
    if rt._tcp_open(cdp_port, '127.0.0.1'):
        print('端口 %d 被占用 —— 先停掉别的演练' % cdp_port)
        return 2

    exe = electron_exe()
    env = dict(os.environ)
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
    failed = []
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
        time.sleep(2.0)
        wait_for(cdp, "!!(document.querySelector('#app') && document.querySelector('#app').__vue_app__"
                      " && document.querySelector('.app-layout'))", timeout=60, desc='重载后挂载')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层')
        # 🔴 必须同步烘焙：隐藏/未聚焦窗口里 `setTimeout(24)` 会被节流到约 1s 一次，
        #    分块精修 24s 才走到 6%~65%，截图拍到的是 1/10 粗档放大（糊的，判不了色带）。
        cdp.eval("window.__SITIAN_RASTER_SYNC__ = true; 1")

        started, err = ask(cdp, """(async () => {
          try {
            // 未聚焦窗口里 rAF 会被节流，openProject 的 nextPaint 会挂死（与 drill_cells_electron 同处理）
            if (!window.__rafPatched) {
              window.__rafPatched = true;
              window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
            }
            const el = document.querySelector('#app');
            const app = (el && el.__vue_app__) || window.__vue_app__;
            if (!app) return 'NO-VUE';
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
        print('openProject：%s' % done)
        if done in (None, 'null') or json.loads(done).get('ok') is not True:
            return 3

        # 进剧本视图（截图要有地图）
        ask(cdp, """(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('历史剧本')); if (b) { b.click(); return 'clicked'; } return 'no-btn'; })()""")
        time.sleep(1.2)
        ask(cdp, """(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('进入编辑器')); if (b) { b.click(); return 'clicked'; } return 'no-btn'; })()""")
        time.sleep(1.5)
        ask(cdp, """(() => {
          const btns = Array.from(document.querySelectorAll('button'));
          const x = btns.find(b => (b.textContent || '').trim() === '×' || (b.getAttribute('title') || '').includes('关闭'));
          if (x) { x.click(); return 'closed'; }
          return 'no-close';
        })()""")
        time.sleep(0.8)
        ask(cdp, """(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('适屏')); if (b) { b.click(); return 'fit'; } return 'no-fit'; })()""")
        for _ in range(40):
            time.sleep(0.5)
            has, _ = ask(cdp, "!!document.querySelector('canvas')")
            if has:
                break
        time.sleep(1.0)

        # 一次生成，之后不再动数据（同一条 cells 地图；5 张图同数据）
        gen, err = ask(cdp, """(() => {
          const app = document.querySelector('#app').__vue_app__;
          const geo = app.config.globalProperties.$pinia._s.get('geodata');
          const key = Object.keys(geo.baseMaps)[0];
          const scId = Object.keys(geo.scenarios)[0];
          const t0 = performance.now();
          const r = geo.generateCellsProvinces(key, {
            provinces: %d, polities: %d, seed: 7, force: true, scenarioId: scId });
          geo.scenarios[scId] = { ...geo.scenarios[scId] };
          window.__origPolities = JSON.parse(JSON.stringify((geo.scenarios[scId] || {}).polities || []));
          return JSON.stringify({ ms: Math.round(performance.now() - t0),
            ok: !!r.ok, reason: r.reason || '', stats: r.stats || null,
            key, scId,
            terrain: (geo.baseMaps[key].terrain || []).length,
            polities: ((geo.scenarios[scId] || {}).polities || []).length,
            cells: ((geo.baseMaps[key].heightmap || {}).grid || {}).points ? geo.baseMaps[key].heightmap.grid.points.length : 0,
            landFeatures: (geo.baseMaps[key].landFeatures || []).length });
        })()""" % (provinces, polities))
        if err:
            print('生成失败：%s / %s' % (err, gen))
            return 4
        g = json.loads(gen)
        print('生成：%s' % json.dumps(g, ensure_ascii=False))
        if not g['ok']:
            print('生成返回 not ok：%s' % g.get('reason'))
            return 4
        time.sleep(2.0)     # 等生成后的自动适屏 + 首批烘焙

        shots = [
            ('0-before',              'paper', True,  0.42, False),
            ('A-mask-only',           'paper', True,  0.42, False),
            ('B-cool',                'cool',  True,  0.42, False),
            ('C-cool-wash050',        'cool',  True,  0.50, False),
            ('D-newpalette-wash050',  'cool',  True,  0.50, True),
        ]
        # 0-before 要的是"掩膜关"：它排在第一位，只把 mask 关掉
        manifest = []
        cam0 = None
        px0 = None
        for name, ramp, mask, wash, new_palette in shots:
            if name == '0-before':
                mask = False
            js = """(() => {
              const app = document.querySelector('#app').__vue_app__;
              const geo = app.config.globalProperties.$pinia._s.get('geodata');
              const key = Object.keys(geo.baseMaps)[0];
              const scId = Object.keys(geo.scenarios)[0];
              window.__SITIAN_RELIEF_RAMP__ = %s;
              window.__SITIAN_RELIEF_MASK__ = %s;
              window.__SITIAN_POLITICAL_WASH__ = %s;
              const base = (window.__origPolities || []).map(p => ({ ...p }));
              const PALETTE = %s;
              const polities = %s
                ? base.map((p, i) => ({ ...p, color: PALETTE[i %% PALETTE.length] }))
                : base;
              geo.scenarios[scId] = { ...geo.scenarios[scId], polities };
              if (typeof window.__SITIAN_RENDER__ === 'function') window.__SITIAN_RENDER__();
              return JSON.stringify({ ramp: window.__SITIAN_RELIEF_RAMP__, mask: window.__SITIAN_RELIEF_MASK__,
                wash: window.__SITIAN_POLITICAL_WASH__, newPalette: %s });
            })()""" % (json.dumps(ramp), 'true' if mask else 'false', json.dumps(wash),
                       json.dumps(NEW_POL_COLORS), 'true' if new_palette else 'false',
                       'true' if new_palette else 'false')
            applied, aerr = ask(cdp, js)
            print('[%s] 应用：%s' % (name, aerr or applied))
            if aerr:
                failed.append(name + ': 应用覆盖口失败 ' + str(aerr))
                continue
            want_style = '%s|m%d' % (ramp, 1 if mask else 0)
            slot = None
            frame = None
            ok_slot = False
            for _ in range(20):
                time.sleep(0.5)
                st, _ = ask(cdp, """(() => JSON.stringify({
                  slot: window.__SITIAN_RELIEF_SLOT__ ? window.__SITIAN_RELIEF_SLOT__() : null,
                  frame: (window.__SITIAN_FRAME_LOG__ || []).slice(-1)[0] || null,
                }))()""")
                if not st:
                    continue
                obj = json.loads(st)
                slot = obj.get('slot')
                frame = obj.get('frame')
                if slot and slot.get('styleKey') == want_style and slot.get('done'):
                    ok_slot = True
                    break
            if not ok_slot:
                failed.append(name + ': 浮雕槽未就绪（want=%s got=%s）' % (want_style, json.dumps(slot, ensure_ascii=False)))
            time.sleep(0.7)
            png, cerr = capture(cdp)
            if cerr:
                failed.append(name + ': ' + cerr)
                continue
            path = os.path.join(outdir, name + '.png')
            with open(path, 'wb') as f:
                f.write(png)
            if frame:
                if cam0 is None:
                    cam0 = frame.get('cam')
                    px0 = frame.get('px')
                elif frame.get('cam') != cam0 or frame.get('px') != px0:
                    failed.append('%s: 相机/画布变了 %s vs %s' % (name, frame.get('cam'), cam0))
            manifest.append({
                'name': name, 'file': os.path.basename(path), 'bytes': len(png),
                'sha256': sha256_bytes(png), 'ramp': ramp, 'mask': mask, 'wash': wash,
                'palette': 'new16' if new_palette else 'current',
                'slot': slot, 'cam': frame.get('cam') if frame else None,
                'px': frame.get('px') if frame else None,
            })
            print('[%s] %s  %d 字节  cam=%s px=%s' % (
                name, os.path.basename(path), len(png),
                (frame or {}).get('cam'), (frame or {}).get('px')))

        # ── 判据 ────────────────────────────────────────────────────────────
        hashes = [m['sha256'] for m in manifest]
        if len(manifest) == len(shots):
            if len(set(hashes)) != len(hashes):
                failed.append('有重复截图（改的东西没进画面）')
        else:
            failed.append('截图数不足：%d/%d' % (len(manifest), len(shots)))
        cams = {json.dumps(m['cam']) for m in manifest}
        if len(cams) > 1:
            failed.append('相机不一致：%s' % sorted(cams))
        pxs = {json.dumps(m['px']) for m in manifest}
        if len(pxs) > 1:
            failed.append('画布尺寸不一致：%s' % sorted(pxs))

        result = {
            'project': project, 'stamp': stamp, 'provinces': provinces, 'polities': polities,
            'generated': g, 'shots': manifest, 'failed': failed,
        }
        with open(os.path.join(outdir, 'result.json'), 'w', encoding='utf-8') as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        with open(os.path.join(outdir, 'summary.md'), 'w', encoding='utf-8') as f:
            f.write('# cells 色板对照图（%s）\n\n' % stamp)
            f.write('- 项目副本：`%s`\n- 省/势力：%s / %s（seed 7，一次生成，5 张同数据）\n' % (
                project, g.get('terrain'), g.get('polities')))
            f.write('- 格数：%s / landFeatures：%s\n\n' % (g.get('cells'), g.get('landFeatures')))
            f.write('| 图 | 浮雕色带 | 掩膜 | 水洗 | 省色板 | sha256 |\n|---|---|---|---|---|---|\n')
            for m in manifest:
                f.write('| `%s` | %s | %s | %s | %s | `%s` |\n' % (
                    m['file'], m['ramp'], '开' if m['mask'] else '关', m['wash'],
                    '新色板' if m['palette'] == 'new16' else '现状', m['sha256'][:12]))
            f.write('\n判据：%s\n' % ('全部通过' if not failed else '失败 → ' + '；'.join(failed)))
        print('\n产物：%s' % outdir)
        if failed:
            print('失败：' + '；'.join(failed))
            return 5
        print('判据：全部通过')
        return 0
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
