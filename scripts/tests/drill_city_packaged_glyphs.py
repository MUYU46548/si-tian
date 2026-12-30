#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""打包版真机演练（2026-12-31）：现代城 file:// 下 MapLibre 本地字形加载

补的坑（12-30 接入 MapLibre 后遗留的唯一未验项）：
  打包后页面以 file:// 加载，渲染层 fetch(file://) 不被允许 → 主进程注册只读协议
  `sitian-asset://dist/…` 供 MapLibre 取字形 PBF。单测只验了 URL 生成，真机打包窗口没跑过。

判据（启动打包版 exe，不是 dev server）：
  A1 页面从 file:// 加载（打包版）
  A2 打开 roundtrip 副本 → 进入城市画布（风神城）
  A3 生成态设现代城（modern / office / 300）→ MapLibre 画布（.maplibregl-canvas）挂载且有尺寸
  A4 页面里 fetch sitian-asset://dist/maplibre-fonts/… 返回 200 且 PBF 字节非空
  A5 MapLibre 自己通过 fetch 请求了 sitian-asset 字形（window.fetch 记录 >0）
  A6 期间无 console.error / 未捕获异常
  A7 MapLibre 画布出图（toDataURL 存 PNG，>50KB；截图另存）
     注：生产包不给组件 el.__vueParentComponent（dev 专属），所以这里走 DOM + canvas 读数；
     导出 PNG（离屏 MapLibre）由 dev 侧 drill_city_canvas G 项覆盖。

⚠️ 2026-12-31 实测：直接启动仓库 `release/win-unpacked/司天.exe` 会被系统拒绝写用户目录
   （单实例锁 lockfile Error code 5，启动 1s 即退出）；把 win-unpacked 复制到
   `%LOCALAPPDATA%\\sitian-build\\drill-new\\win-unpacked` 下可正常启动 →
   用环境变量 `SITIAN_CITY_PACKAGED_DIR` 指向可启动的产物目录。

用法：python scripts/tests/drill_city_packaged_glyphs.py [--keep]
前置：先 `npm run dist:dir`
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)

from lib.cdp import CDP, find_page_ws, skip_onboarding, wait_for, fetch_string   # noqa: E402

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8')
    except Exception:
        pass

OUT = os.path.join(ROOT, 'build', 'city-packaged-drill')
SOURCE = os.path.join(ROOT, 'build', 'final-acceptance', 'roundtrip.sitian')
CITY2 = '风神城'
CDP_PORT = 9229
fails = []


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


def ck(name, ok, detail=''):
    print(('  ok  ' if ok else '  FAIL') + ' ' + name + ((' — ' + str(detail)) if detail else ''), flush=True)
    if not ok:
        fails.append(name)
    return bool(ok)


def port_open(port):
    import socket
    s = socket.socket()
    s.settimeout(0.3)
    try:
        return s.connect_ex(('127.0.0.1', port)) == 0
    finally:
        s.close()


def wait_port(port, timeout=120):
    end = time.time() + timeout
    while time.time() < end:
        if port_open(port):
            return True
        time.sleep(0.3)
    return False


def main():
    keep = '--keep' in sys.argv
    unpacked = os.environ.get('SITIAN_CITY_PACKAGED_DIR') or os.path.join(ROOT, 'release', 'win-unpacked')
    exe = os.path.join(unpacked, '司天.exe')
    if not os.path.exists(exe):
        print('缺少 win-unpacked（%s）—— 先跑 npm run dist:dir' % unpacked)
        return 2
    if not os.path.exists(SOURCE):
        print('源项目不存在：%s' % SOURCE)
        return 2
    if port_open(CDP_PORT):
        print('CDP 端口 %d 已被占用' % CDP_PORT)
        return 2
    os.makedirs(OUT, exist_ok=True)
    copy = os.path.join(OUT, 'roundtrip-copy.sitian')
    shutil.copy2(SOURCE, copy)
    profile = os.path.join(OUT, 'userdata')
    shutil.rmtree(profile, ignore_errors=True)

    logf = open(os.path.join(OUT, 'electron.log'), 'w', encoding='utf-8')
    env = dict(os.environ)
    env.pop('ELECTRON_RUN_AS_NODE', None)
    env.pop('NODE_ENV', None)
    extra = ['--no-sandbox'] if os.environ.get('SITIAN_DRILL_NO_SANDBOX') == '1' else []
    el = None
    cdp = None
    try:
        el = subprocess.Popen(
            [exe, '--user-data-dir=%s' % profile, '--remote-debugging-port=%d' % CDP_PORT] + extra,
            cwd=unpacked, env=env, stdout=logf, stderr=subprocess.STDOUT)
        if not wait_port(CDP_PORT, timeout=180):
            print('打包版 CDP 未就绪（见 %s）' % os.path.join(OUT, 'electron.log'))
            return 1
        cdp = CDP(ws_url=find_page_ws(CDP_PORT, timeout=120, prefer_prefix='file://'))
        # 演练环境补丁：后台/无帧环境 rAF 可能停发；顺带挂 fetch / 错误记录器
        cdp.eval(
            "(() => { if (window.__RAF_FALLBACK__) return 'already';"
            " const raf = window.requestAnimationFrame;"
            " window.requestAnimationFrame = function (cb) {"
            "  const id = setTimeout(() => { try { cb(performance.now()); } catch (e) {} }, 16);"
            "  try { raf.call(window, () => { try { clearTimeout(id); } catch (e) {} }); } catch (e) {}"
            "  return id; }; window.__RAF_FALLBACK__ = true;"
            " window.__ERRS = []; window.addEventListener('error', e => window.__ERRS.push(String(e.message || e)));"
            " window.addEventListener('unhandledrejection', e => window.__ERRS.push('rej:' + String(e.reason && e.reason.message || e.reason)));"
            " const ce = console.error; console.error = function () { window.__ERRS.push(Array.from(arguments).map(String).join(' ').slice(0, 300)); return ce.apply(console, arguments); };"
            " window.__FETCHED = []; const of = window.fetch.bind(window);"
            " window.fetch = function (u, o) { try { window.__FETCHED.push(typeof u === 'string' ? u : String((u && u.url) || u)); } catch (e) {} return of(u, o); };"
            " return 'installed'; })()")
        wait_for(cdp, "document.readyState === 'complete' && !!document.querySelector('.app-layout')",
                 timeout=180, desc='打包版挂载')
        url = cdp.eval('location.href')
        ck('A1 页面从 file:// 加载（打包版，不是 dev server）', isinstance(url, str) and url.startswith('file://'), url)
        skip_onboarding(cdp)

        opened = json.loads(cdp.eval(
            "(async () => { try {"
            " const app = document.querySelector('#app').__vue_app__;"
            " const pinia = app.config.globalProperties.$pinia;"
            " const ps = pinia._s.get('project');"
            " const r = await ps.openProject(%s);"
            " return JSON.stringify({ ok: !!(r && r.success), err: (r && r.error) || '' });"
            " } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); } })()"
            % json.dumps(copy)))
        ck('A2 打包版打开 roundtrip 副本成功', bool(opened.get('ok')), opened)
        if not opened.get('ok'):
            return 1
        time.sleep(1.0)

        ent = json.loads(cdp.eval(
            "(async () => { try {"
            " const app = document.querySelector('#app').__vue_app__;"
            " const s = app.config.globalProperties.$pinia._s.get('geodata');"
            " const node = s.nodes.find(n => n.name === %s && ['city','town','village'].includes(n.layer));"
            " if (!node) return JSON.stringify({ ok:false, why:'no city node' });"
            " const planet = s.nodes.find(n => n.id === node.parentId);"
            " if (planet && planet.layer === 'planet') s.selectPlanet(planet);"
            " s.selectArea(node); await new Promise(r => setTimeout(r, 900));"
            " return JSON.stringify({ ok:true, hasCanvas: !!document.querySelector('[data-testid=\"city-canvas\"]') });"
            " } catch (e) { return JSON.stringify({ ok:false, err:String(e && e.message) }); } })()"
            % json.dumps(CITY2)))
        ck('A2 进入城市画布（风神城）', bool(ent.get('ok')) and ent.get('hasCanvas'), ent)
        if not ent.get('hasCanvas'):
            return 1

        cdp.eval("(function(){ document.querySelector('[data-testid=\"city-mode-generate\"]').click(); return 1; })()")
        time.sleep(0.4)
        cdp.eval(
            "(function(){"
            " const sv=(el,v)=>{const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;"
            " Object.getOwnPropertyDescriptor(proto,'value').set.call(el,String(v));"
            " el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));"
            " el.dispatchEvent(new Event('change',{bubbles:true}));};"
            " const q=(id)=>document.querySelector('[data-testid=\"'+id+'\"]');"
            " sv(q('city-gen-era'),'modern'); sv(q('city-gen-style'),'office'); sv(q('city-gen-extent'),'300');"
            " sv(q('city-gen-seed'),'modern-packaged'); return 1; })()")
        time.sleep(0.2)
        cdp.eval("(function(){ document.querySelector('[data-testid=\"city-gen-apply\"]').click(); return 1; })()")

        dom = {}
        ok_map = False
        for _ in range(40):
            dom = json.loads(cdp.eval(
                "(function(){ const c=document.querySelector('[data-testid=\"city-canvas\"] .maplibregl-canvas');"
                " return JSON.stringify({ has: !!c, w: c ? c.width : 0, h: c ? c.height : 0 }); })()")) or {}
            if dom.get('has') and dom.get('w', 0) > 100 and dom.get('h', 0) > 100:
                ok_map = True
                break
            time.sleep(0.3)
        ck('A3 打包态生成现代城 → MapLibre 画布挂载且有尺寸', ok_map, dom)
        time.sleep(3.0)

        glyph = json.loads(cdp.eval(
            "(async () => { try {"
            " const u = 'sitian-asset://dist/maplibre-fonts/Noto%20Sans%20Regular/0-255.pbf';"
            " const r = await fetch(u); const b = await r.arrayBuffer();"
            " return JSON.stringify({ status: r.status, bytes: b.byteLength, ct: r.headers.get('content-type') || '' });"
            " } catch (e) { return JSON.stringify({ err: String(e && e.message) }); } })()"))
        ck('A4 sitian-asset:// 字形 PBF 可取（200 且字节非空）',
           glyph.get('status') == 200 and (glyph.get('bytes') or 0) > 1000, glyph)

        fetched = json.loads(cdp.eval(
            "(function(){ const a=(window.__FETCHED||[]).filter(u=>String(u).includes('maplibre-fonts'));"
            " return JSON.stringify({ n: a.length, names: a.slice(0, 6) }); })()")) or {}
        ck('A5 MapLibre 通过 sitian-asset 真取了字形（fetch 记录 >0）',
           (fetched.get('n') or 0) > 0 and all('sitian-asset://' in str(u) for u in (fetched.get('names') or [])),
           fetched)

        errs = json.loads(cdp.eval("JSON.stringify(window.__ERRS || [])")) or []
        # 打包态没打开过知识库：geodata 缓存读不到是已知无害日志（与字形/底图无关），单列不算失败
        benign = [e for e in errs if 'Failed to load geodata' in str(e)]
        real = [e for e in errs if e not in benign]
        glyph_errs = [e for e in errs if ('glyph' in str(e).lower() or 'sitian-asset' in str(e).lower())]
        ck('A6 现代城渲染期间无字形/底图相关报错（其它 console.error 为 0）',
           len(real) == 0 and len(glyph_errs) == 0,
           {'real': len(real), 'sample': real[:3], 'glyphErrs': glyph_errs[:3], 'benignGeodata': len(benign)})

        # A7 MapLibre 画布出图（toDataURL，preserveDrawingBuffer: true）
        total = cdp.eval("(function(){ const c=document.querySelector('.maplibregl-canvas');"
                         " if (!c) return -1; try { return c.toDataURL('image/png').length; } catch(e) { return -2; } })()")
        png_ok = False
        png_path = ''
        if isinstance(total, int) and total > 40000:
            url = fetch_string(
                cdp,
                "(function(){ const c=document.querySelector('.maplibregl-canvas'); return c.toDataURL('image/png').length; })()",
                lambda i, j: "(function(){ const c=document.querySelector('.maplibregl-canvas'); return c.toDataURL('image/png').slice(%d,%d); })()" % (i, j),
                chunk=300000, desc='packaged map canvas')
            png = base64.b64decode(url.split(',', 1)[1])
            png_path = os.path.join(OUT, 'packaged-modern-city-map.png')
            with open(png_path, 'wb') as f:
                f.write(png)
            png_ok = len(png) > 50000
        ck('A7 MapLibre 画布出图（PNG >50KB）', png_ok,
           {'bytes': os.path.getsize(png_path) if png_path and os.path.exists(png_path) else 0, 'path': png_path})
    finally:
        try:
            if cdp:
                cdp.close()
        except Exception:
            pass
        try:
            if el and el.poll() is None:
                el.terminate()
                try:
                    el.wait(timeout=20)
                except Exception:
                    el.kill()
        except Exception:
            pass
        try:
            if el and el.pid:
                subprocess.run(['taskkill', '/PID', str(el.pid), '/T', '/F'], capture_output=True, timeout=30)
        except Exception:
            pass
        try:
            logf.close()
        except Exception:
            pass
        if not keep:
            try:
                if os.path.exists(copy):
                    os.remove(copy)
            except Exception:
                pass

    print('\n=== 打包态字形演练：%s ===' % ('全部通过' if not fails else '失败 %d 项' % len(fails)))
    for f in fails:
        print('  - ' + f)
    return 0 if not fails else 1


if __name__ == '__main__':
    sys.exit(main())
