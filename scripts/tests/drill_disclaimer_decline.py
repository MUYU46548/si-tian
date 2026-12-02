#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真机演练：免责声明点“不同意并退出”必须**真的退出进程**（2026-12-02）。

## 为什么要有这条

用户实测报障（且此前提过、一直没修）：协议弹窗点“不同意并退出”，窗口消失但**进程还在**
（躲进托盘），下次点托盘图标协议门照旧弹出来 —— 体感就是“永远无法真正退出”。

根因：`App.vue#handleDisclaimerDecline` 旧实现是 `window.close()`；在 Electron 里它走主进程的
窗口 close 拦截（`main/index.js`：`closeQuitsApp` 默认 false → `event.preventDefault()` + 隐藏到托盘）。
修法：走与 Ctrl+Q 确认同一条退出通道（`app-confirm-quit` → `setIsQuitting(true)` + `app.quit()`），
`before-quit` 的“退出前落盘 + 失败提示”一个不少。

## 口径（每一条都踩过坑）

· 真 Electron（`electron .`，加载 dist）+ **隔离 APPDATA**：不碰用户正在跑的实例的
  single-instance 锁 / localStorage / 配置；隔离档没有 ack → 首启阻断层必然出现。
· **CDP 真鼠标事件**点 `[data-testid=disclaimer-decline]`（不是页面内 `el.click()`）。
· 判据只有一条：**进程真的结束**且 CDP 端口关掉。超时仍活着 = 红（正是用户报的那个 bug）。
· Windows 重定向 stdout 默认 GBK：日志里带 ✅/❌ 会抛 UnicodeEncodeError（本轮实测踩到）→
  开头先 `reconfigure(encoding='utf-8')`。

用法：`python scripts/tests/drill_disclaimer_decline.py`
产物：`build/disclaimer-decline/{electron.log, drill.out}`
⚠️ 会短暂开一个真实窗口（约 3 秒），不要与别的真机演练同时跑。
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, 'build', 'disclaimer-decline')
sys.path.insert(0, HERE)
from lib.cdp import CDP, wait_for                             # noqa: E402

CDP_PORT = 9225


def log(m):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), m), flush=True)


def electron_exe():
    out = subprocess.run(['node', '-e', 'process.stdout.write(require("electron"))'],
                         cwd=ROOT, capture_output=True, text=True)
    p = (out.stdout or '').strip()
    if not p or not os.path.exists(p):
        raise RuntimeError('找不到 electron：%r' % p)
    return p


def wait_cdp(timeout=45):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen('http://127.0.0.1:%d/json/version' % CDP_PORT, timeout=1) as r:
                if json.loads(r.read().decode('utf-8')):
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def port_owner_pid():
    """只按端口精确定位（绝不做 taskkill /IM 批量杀）。"""
    try:
        raw = subprocess.run(['netstat', '-ano'], capture_output=True, timeout=20).stdout
    except Exception:
        return None
    for line in raw.decode('utf-8', 'replace').splitlines():
        if (':%d' % CDP_PORT) in line and 'LISTENING' in line:
            try:
                return int(line.split()[-1])
            except Exception:
                continue
    return None


def kill_tree(pid):
    if not pid:
        return
    try:
        subprocess.run(['taskkill', '/PID', str(pid), '/T', '/F'], capture_output=True, timeout=20)
    except Exception:
        pass


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    if port_owner_pid():
        log('端口 %d 被占用 —— 先停掉别的真机演练' % CDP_PORT)
        return 2
    os.makedirs(OUT, exist_ok=True)
    profile = os.path.join(OUT, 'profile')
    appdata = os.path.join(OUT, 'appdata')
    for d in (profile, appdata):
        os.makedirs(d, exist_ok=True)

    env = dict(os.environ)
    env.pop('NODE_ENV', None)
    env.pop('OPEN_DEVTOOLS', None)
    env.pop('ELECTRON_RUN_AS_NODE', None)
    env['APPDATA'] = appdata            # 隔离 app.getPath('userData') → 锁 / 配置 / localStorage
    logf = open(os.path.join(OUT, 'electron.log'), 'w', encoding='utf-8')
    exe = electron_exe()
    proc = subprocess.Popen(
        [exe, '.', '--user-data-dir=%s' % profile,
         '--remote-debugging-port=%d' % CDP_PORT,
         '--disable-gpu', '--disable-software-rasterizer', '--in-process-gpu',
         '--remote-allow-origins=*'],
        cwd=ROOT, env=env, stdout=logf, stderr=logf,
    )
    try:
        if not wait_cdp():
            log('❌ CDP 未就绪（见 build/disclaimer-decline/electron.log）')
            return 2
        cdp = CDP(port=CDP_PORT)
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=60, desc='应用挂载')
        try:
            wait_for(cdp, "!!document.querySelector('[data-testid=disclaimer-decline]')",
                     timeout=30, desc='免责声明阻断层')
        except Exception:
            log('❌ 没看到阻断层；页面文字：%r' % cdp.eval("document.body.innerText.slice(0, 300)"))
            return 3
        log('阻断层已出现（pid=%s 活着=%s）' % (proc.pid, proc.poll() is None))

        rect = json.loads(cdp.eval("""(() => {
          const el = document.querySelector('[data-testid=disclaimer-decline]');
          const r = el.getBoundingClientRect();
          return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2,
            w: Math.round(r.width), h: Math.round(r.height),
            top: (document.elementFromPoint(r.left + r.width/2, r.top + r.height/2) || {}).tagName || '' });
        })()"""))
        log('按钮：%s' % rect)
        if rect.get('top') != 'BUTTON':
            log('❌ 命中点最上层不是按钮（被别的层盖住？）：%s' % rect)
            return 6
        cdp.send('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': rect['x'], 'y': rect['y'],
                                              'button': 'left', 'clickCount': 1})
        cdp.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': rect['x'], 'y': rect['y'],
                                              'button': 'left', 'clickCount': 1})

        t0 = time.time()
        while time.time() - t0 < 15:
            if proc.poll() is not None:
                log('✅ 进程已退出（%.1fs，exit=%s）' % (time.time() - t0, proc.poll()))
                left = port_owner_pid()
                log('   端口：%s' % ('已关' if left is None else '仍在监听 %d' % CDP_PORT))
                return 0 if left is None else 5
            time.sleep(0.25)
        log('❌ 15s 内进程仍活着（exit=%s）——“不同意并退出”没真退出' % proc.poll())
        return 4
    finally:
        try:
            logf.close()
        except Exception:
            pass
        kill_tree(port_owner_pid() or proc.pid)
        try:
            proc.wait(timeout=5)
        except Exception:
            pass


if __name__ == '__main__':
    sys.exit(main())
