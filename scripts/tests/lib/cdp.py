#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
回归测试 CDP 客户端框架（阶段 2：回归测试基线，2026-08-16）
基于 Edge headless + Chrome DevTools Protocol，供测试用例共享。
用法：from lib.cdp import CDP, wait_for
"""
import json
import os
import time
import urllib.request

import websocket

# 🔴 2026-12-03：端口可被环境变量覆盖（默认值不变）。起因：另一项目的 dev server 占着 5180 时，
#    司天的截图/回归脚本会把别人的服务器当成自己的旧实例 taskkill 掉。覆盖口：
#      SITIAN_DEV_PORT=5190 SITIAN_CDP_PORT=9232 python scripts/tests/tools/shot_real_project.py …
#    与 scripts/tests/run_tests.py、vite.config.js 读同一组变量。
def _env_port(name, default):
    try:
        v = int(str(os.environ.get(name) or '').strip())
        return v if 1 <= v <= 65535 else default
    except Exception:
        return default


CDP_PORT = _env_port('SITIAN_CDP_PORT', 9222)
DEV_PORT = _env_port('SITIAN_DEV_PORT', 5180)
APP_URL = 'http://localhost:%d/' % DEV_PORT


def find_page_ws(port=CDP_PORT, timeout=30, prefer_prefix=None):
    if prefer_prefix is None:
        prefer_prefix = APP_URL
    """通过 /json 获取第一个 page target 的 webSocketDebuggerUrl。

    🔴 必须优先挑**应用页**（2026-10-19 实测）：Edge 在一次 PNG 导出后会打开
    `edge://downloads-hub/`，且它会排在 `/json` 的第一个 —— 直接取第一个 page 会让
    后续新建的 CDP 客户端连到下载页，表现为“用例超时/莫名其妙的空结果”。
    先按 URL 前缀挑应用页，挑不到才退回第一个 page（保持旧行为）。
    """
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/json') as resp:
                targets = json.loads(resp.read().decode())
            pages = [t for t in targets if t.get('type') == 'page']
            for t in pages:
                if str(t.get('url') or '').startswith(prefer_prefix):
                    return t['webSocketDebuggerUrl']
            if pages:
                return pages[0]['webSocketDebuggerUrl']
        except Exception:
            pass
        time.sleep(0.5)
    raise RuntimeError('CDP target not found')


class CDP:
    def __init__(self, ws_url=None, port=CDP_PORT):
        # suppress_origin=True：Chromium 111+ 默认**拒绝带 Origin 的 DevTools WebSocket 握手**
        # （websocket-client 会自动带一个 http://127.0.0.1:<port>）。Edge 不在意，但
        # Electron 直接回 403 Forbidden —— 表现为“连不上 CDP”，排查起来很像环境坏了。
        # Origin 头对本地 CDP 毫无用途，直接不发即可（比给 Electron 加 --remote-allow-origins 稳）。
        self.ws = websocket.create_connection(
            ws_url or find_page_ws(port), timeout=15, suppress_origin=True)
        self.mid = 0

    def send(self, method, params=None):
        self.mid += 1
        self.ws.send(json.dumps({'id': self.mid, 'method': method, 'params': params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == self.mid:
                if 'error' in msg:
                    raise RuntimeError(f'{method}: {msg["error"]}')
                return msg.get('result', {})

    def eval(self, expr):
        """执行 JS，返回 value（异常时返回 {'__err__': ...}）"""
        result = self.send('Runtime.evaluate', {
            'expression': expr,
            'returnByValue': True,
            'awaitPromise': True,
        })
        if 'exceptionDetails' in result:
            return {'__err__': str(result['exceptionDetails'])[:300]}
        return result.get('result', {}).get('value')

    def navigate(self, url=APP_URL):
        self.send('Page.navigate', {'url': url})

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def wait_for(cdp, expr, timeout=10, desc=''):
    """轮询等待 JS 表达式为真，超时抛异常"""
    start = time.time()
    while time.time() - start < timeout:
        v = cdp.eval(expr)
        if v:
            return v
        time.sleep(0.3)
    raise RuntimeError(f'等待超时: {desc} | {expr}')


def eval_json(cdp, expr, required=('fails',), desc=''):
    """求值并要求返回**含 required 字段的 JSON 结果**。

    🔴 为什么必须有这个函数（本项目真实踩过）：`cdp.eval` 在 JS 抛异常时返回
    `{'__err__': '...'}`。若调用方写成“没有 fails 字段 → 当成通过”，用例会**静默假绿**——
    test_46 的 projectStore 子测试就因一个下游 TypeError 被当成通过，掩盖了
    “主进程 project-create 不回显 project → 新建项目在生产环境必然失败”的真实缺陷。
    判定一律走本函数：异常 / 非 JSON / 缺字段 = 失败，绝不等于通过。

    :param required: 必须存在的字段名；传 None 表示接受任意 JSON 值（调用方自查类型）
    :returns: (ok: bool, obj_or_error_text)
    """
    v = cdp.eval(expr)
    if isinstance(v, dict) and '__err__' in v:
        return False, f'JS 求值异常（{desc}）：{str(v["__err__"])[:400]}'
    if not isinstance(v, str):
        return False, f'求值结果既不是 JSON 字符串也不是异常（{type(v).__name__}）：{str(v)[:200]}'
    try:
        obj = json.loads(v)
    except ValueError as e:
        return False, f'JSON 解析失败（{desc}）：{e} | 原始：{v[:200]}'
    if required is None:
        return True, obj
    if not isinstance(obj, dict):
        return False, f'求值结果不是对象（{type(obj).__name__}）：{str(obj)[:200]}'
    missing = [k for k in required if k not in obj]
    if missing:
        return False, (f'求值结果缺少字段 {missing}（疑似"异常被当成通过"的假绿）：{str(obj)[:200]}')
    return True, obj


def fetch_string(cdp, len_expr, slice_expr, chunk=524288, desc='', max_bytes=96 * 1024 * 1024):
    """把一个**长字符串**从页面分块取回（典型用途：PNG 导出的 base64 dataUrl）。

    🔴 为什么要分块（2026-10-13 新增）：`CDP` 客户端的读超时是 **15s**，而 `Runtime.evaluate`
    一次把几 MB 的字符串经 WebSocket 传回来会直接撞超时（表现为 `WebSocketTimeoutException`，
    不是任何一条有意义的断言）。真实 415 省底图的 PNG dataUrl 量级在 10MB 上下，必炸。
    所以：先读 `.length`，再按 ~512KB 切片逐段取回，Python 侧拼好并**校验总长度**。

    :param len_expr: 求值为字符串长度的 JS 表达式
    :param slice_expr: `(i, j) -> JS 表达式`（返回 `s.slice(i, j)`）
    :param chunk: 每次取回的字符数（base64 字符，不是字节）
    :returns: 拼好的字符串
    :raises RuntimeError: 任何一段取不回、返回非字符串、或拼回长度不符
    """
    total = cdp.eval(len_expr)
    if isinstance(total, dict) and '__err__' in total:
        raise RuntimeError(f'{desc}: 读长度求值异常 {str(total["__err__"])[:200]}')
    if not isinstance(total, int) or isinstance(total, bool) or total < 0:
        raise RuntimeError(f'{desc}: 长度不是非负整数：{total!r}')
    if total > max_bytes:
        raise RuntimeError(f'{desc}: 字符串过大（{total} > {max_bytes} 上限），疑似取错了对象')
    parts, i = [], 0
    while i < total:
        j = min(i + chunk, total)
        piece = cdp.eval(slice_expr(i, j))
        if isinstance(piece, dict) and '__err__' in piece:
            raise RuntimeError(f'{desc}: 分块 [{i},{j}) 求值异常 {str(piece["__err__"])[:200]}')
        if not isinstance(piece, str):
            raise RuntimeError(f'{desc}: 分块 [{i},{j}) 返回非字符串（{type(piece).__name__}）')
        parts.append(piece)
        i = j
    out = ''.join(parts)
    if len(out) != total:
        raise RuntimeError(f'{desc}: 拼回长度不符（{len(out)} != {total}）')
    return out


def skip_onboarding(cdp):
    """跳过首次引导（Onboarding overlay 全屏拦截点击）"""
    cdp.eval("(() => { const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === '跳过'); if (b) b.click(); return !!b; })()")
    time.sleep(0.5)


class StallProbe:
    """**卡死取证**：提前把调试器挂上，卡死之后只发一个 `Debugger.pause` 就要栈。

    为什么要提前挂（2026-11-07 实测）：`Debugger.enable` 本身也要走渲染进程的主线程 ——
    页面已经进了死循环，再 `enable + pause` 会连 `Debugger.paused` 都等不到（10s 超时），
    取证结果只剩一句"没停下来"，而真机读数明明显示那个进程**在 100% 单核里转**
    （CPU 每 4s +4.1s、内存涨到 2GB）。所以顺序反过来：**先挂好，再让作业跑**。

    用法：
        probe = StallProbe()
        probe.arm()                  # 页面还活着时挂上（失败返回 False，取证降级但不影响用例）
        ... 跑重活 ...
        frames = probe.pause_and_stack()   # ['fn @ file.js:123', ...]
        probe.close()
    """

    SCRIPT_PARSED = 'Debugger.scriptParsed'

    def __init__(self, port=CDP_PORT):
        self.ws = None
        self.armed = False
        self.port = port

    def arm(self, timeout=15):
        try:
            self.ws = websocket.create_connection(
                find_page_ws(self.port), timeout=timeout, suppress_origin=True)
            self.ws.send(json.dumps({'id': 1, 'method': 'Debugger.enable'}))
            end = time.time() + timeout
            while time.time() < end:
                msg = json.loads(self.ws.recv())
                if msg.get('id') == 1:
                    self.armed = 'error' not in msg
                    return self.armed
        except Exception:
            self.armed = False
        return False

    def pause_and_stack(self, timeout=10.0, depth=14):
        if not (self.armed and self.ws):
            return []
        try:
            self.ws.send(json.dumps({'id': 2, 'method': 'Debugger.pause'}))
            end = time.time() + timeout
            while time.time() < end:
                msg = json.loads(self.ws.recv())
                if msg.get('method') != 'Debugger.paused':
                    continue          # scriptParsed 之类的正常事件，跳过
                frames = []
                for fr in (msg.get('params', {}).get('callFrames') or [])[:depth]:
                    loc = fr.get('location') or {}
                    fn = fr.get('functionName') or '(anonymous)'
                    url = str(fr.get('url') or '')
                    short = url.rsplit('/', 1)[-1] if url else '<eval>'
                    line = loc.get('lineNumber')
                    frames.append(f'{fn} @ {short}:{"" if line is None else line + 1}')
                return frames
        except Exception:
            return []
        return []

    def close(self):
        try:
            if self.ws:
                self.ws.close()
        except Exception:
            pass
        self.ws = None
        self.armed = False


def stuck_call_stack(port=CDP_PORT, timeout=10.0, depth=12):
    """**页面卡死取证（事后版）**：让 V8 在当前位置停住，回传 JS 调用栈（"卡在哪一行"）。

    为什么需要它：CDP 的读超时只会给一句 `Connection timed out`。分不清是
    "这段算得慢"、"死循环"还是"原生死锁"，也指不到具体函数 —— 而报告里最需要的就是这一行。
    做法：另开一条 CDP 连接（不影响调用方那根管子），`Debugger.enable` + `Debugger.pause`，
    再从事件流里捞 `Debugger.paused`。`pause` 走 inspector 的**中断**通道，
    页面在死循环里也能停下来（这正是"超时"读不出来的东西）。

    :returns: `['fn @ file.js:123', ...]`；拿不到返回 `[]`（调用方自己决定怎么说）
    """
    frames = []
    try:
        ws = websocket.create_connection(
            find_page_ws(port), timeout=5, suppress_origin=True)
    except Exception:
        return frames
    try:
        ws.send(json.dumps({'id': 9001, 'method': 'Debugger.enable'}))
        ws.send(json.dumps({'id': 9002, 'method': 'Debugger.pause'}))
        end = time.time() + timeout
        while time.time() < end:
            try:
                msg = json.loads(ws.recv())
            except Exception:
                continue
            if msg.get('method') != 'Debugger.paused':
                continue
            for fr in (msg.get('params', {}).get('callFrames') or [])[:depth]:
                loc = fr.get('location') or {}
                fn = fr.get('functionName') or '(anonymous)'
                url = str(fr.get('url') or '')
                short = url.rsplit('/', 1)[-1] or ('<eval>' if not url else url[-24:])
                line = loc.get('lineNumber')
                frames.append(f'{fn} @ {short}:{"" if line is None else line + 1}')
            break
    finally:
        try:
            ws.close()
        except Exception:
            pass
    return frames
