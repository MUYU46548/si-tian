#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
回归测试编排器（阶段 2：回归测试基线，2026-08-16）

用法（在 SiTian 项目根目录）：
    python scripts/tests/run_tests.py [用例名...]
    python scripts/tests/run_tests.py --real-data      # 对着真实知识库跑（默认用仓库内合成 fixture）
    python scripts/tests/run_tests.py --retry-env 1    # 环境没起来时自动重建浏览器重来（默认 0 = 直接中止）
    python scripts/tests/run_tests.py --no-unit        # 跳过前置 Node 单测（只跑指定 CDP 用例时用；少 261 次 node 启动）

流程：
    1. 备份 index.html + 注入 mock sitianAPI + 准备 mock 数据（默认 = 合成 fixture）
    2. 启动 Vite dev server（5180）+ Edge headless（9222）
    3. 顺序执行 scripts/tests/cases/test_*.py（每个导出 run(cdp) -> (bool, detail)）
    4. 汇总报告（✅/❌ + 失败详情）
    5. 清理：还原 index.html、删除 mock-data、杀进程、释放端口

退出码（2026-11-08 起）：
    0 = 全过 ｜ 1 = 有用例真失败 ｜ 2 = 用例名没匹配上 ｜ **3 = 环境没起来（不是产品结论）**
    “环境没起来”= `store.nodes` 恒 0 / 页面被关掉 / harness 基线项目打不开（no-app、browser-dev-mode）。
    这些情形下用例**一条都没跑到产品逻辑**，所以整轮中止并印一段横幅 —— 以前是每条用例各自演一遍失败，
    一屏红全指向产品（2026-11-08 实测：一次冷启动抖动让 9 条用例集体假红）。

数据源（2026-09-21 解耦）：
    默认用 `scripts/tests/fixtures/vault-fixture/*.json` —— **合成 fixture**，由
    `scripts/tests/fixtures/make_vault_fixture.py` 从真实库“派生 + 脱敏”（结构同构、内容全替换）。
    这样“用户改自己的世界观数据”不再让用例变红，公开仓库里也不出现任何真实专名/真实地图几何。
    要验证“真实数据能不能加载”时显式加 --real-data（或 SITIAN_TEST_REAL_VAULT=1）。

注意：mock 的 saveMapData 不写盘 → 测试对真实 .sitian/ 数据零污染。
"""
import importlib.util
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'tests'))

# 🔴 Windows 子进程统一不弹窗口（2026-12-29 事故）：从无可继承控制台的宿主（例如小浣熊 /
#    Office Raccoon 的 ipykernel）跑本脚本时，每个 node 子进程都会新开一个 console；
#    Win11 默认 console host 是 Windows Terminal → 261 个 Node 单测连弹 261 个黑窗。
#    这里统一给子进程加 CREATE_NO_WINDOW；posix 上为 0（该常量不存在）。
_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0) if os.name == 'nt' else 0

# 🔴 控制台编码（2026-10-11 修）：本编排器的每一条结论都带 ✅/❌，而 Windows 控制台默认是
#    GBK（cp936）—— 于是**单测失败时**那一句 `print(f'... ❌ {detail}')` 自己抛
#    UnicodeEncodeError，整个编排器在"报告失败"这一步崩掉，用户看到的是 traceback 而不是结论
#    （实测：本机没设 PYTHONIOENCODING 时必现）。这与“失败必须看得见”直接冲突，所以在这里
#    显式把标准输出降级成 utf-8 + errors='replace'：坏字符只损坏那一行，不能吃掉整轮结果。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

from lib.cdp import find_page_ws, wait_for  # noqa: E402
from lib.helpers import open_harness_project, set_real_data  # noqa: E402

# 🔴 2026-12-03：端口可被环境变量覆盖。起因：本机另一个项目的 dev server
#    正占着 5180，而 ree_port() 会 	askkill /F 掉**任何**占着该端口的进程 ——
#    等于司天的截图/回归会把别人的开发服务器杀掉。覆盖口让两边能同时跑：
#      SITIAN_DEV_PORT=5190 SITIAN_CDP_PORT=9232 python scripts/tests/tools/shot_real_project.py …
#    默认值不变（5180 / 9222），老脚本与文档一字不用改。
def _env_port(name, default):
    try:
        v = int(str(os.environ.get(name) or '').strip())
        return v if 1 <= v <= 65535 else default
    except Exception:
        return default

DEV_PORT = _env_port('SITIAN_DEV_PORT', 5180)
CDP_PORT = _env_port('SITIAN_CDP_PORT', 9222)
INDEX_HTML = os.path.join(ROOT, 'src', 'renderer', 'index.html')
MOCK_DATA_DIR = os.path.join(ROOT, 'src', 'renderer', 'mock-data')
# 环境相关常量：可用环境变量覆盖（SITIAN_VAULT / SITIAN_EDGE_EXE），也可用 --vault / --edge 覆盖
# 例：python scripts/tests/run_tests.py --vault D:/MyVault --edge "C:/path/to/msedge.exe"
VAULT = os.environ.get('SITIAN_VAULT', '')
EDGE_EXE = os.environ.get('SITIAN_EDGE_EXE', r'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')

# 跨平台（2026-09-30，A-3 模式 B 回归时补）：非 Windows 且未显式指定浏览器时，
# 自动探测本机可用内核 —— Edge > Chromium > Playwright 自带 chromium / headless shell。
# Windows 路径与行为**零改动**（默认值仍走上面的 msedge.exe）。
if os.name != 'nt' and not os.environ.get('SITIAN_EDGE_EXE'):
    import glob as _glob
    _pw = os.path.expanduser('~/.cache/ms-playwright')
    _cands = [
        '/opt/microsoft/msedge/msedge',
        '/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge',
        '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome-stable',
    ] + sorted(_glob.glob(os.path.join(_pw, 'chromium-*', 'chrome-linux*', 'chrome')), reverse=True) \
      + sorted(_glob.glob(os.path.join(_pw, 'chromium_headless_shell-*', '*', 'chrome-headless-shell*')), reverse=True)
    for _c in _cands:
        if os.path.exists(_c):
            EDGE_EXE = _c
            break
    del _glob, _pw, _cands
USE_REAL_VAULT = os.environ.get('SITIAN_TEST_REAL_VAULT') == '1'
_args = sys.argv[1:]
_case_names = []
_retry_env = 0
_fast_only = False      # --fast：只跑静态闸门（Node 单测 + 源码守卫），不开浏览器
_since = ''             # --since <git-ref>：只跑与这些改动**相关**的用例
_no_unit = False        # --no-unit：跳过前置 Node 单测（261 次 node 启动）
_i = 0
while _i < len(_args):
    if _args[_i] == '--vault' and _i + 1 < len(_args):
        VAULT = _args[_i + 1]; _i += 2
    elif _args[_i] == '--edge' and _i + 1 < len(_args):
        EDGE_EXE = _args[_i + 1]; _i += 2
    elif _args[_i] == '--real-data':
        USE_REAL_VAULT = True; _i += 1
    elif _args[_i] == '--fast':
        _fast_only = True; _i += 1
    elif _args[_i] == '--no-unit':
        _no_unit = True; _i += 1
    elif _args[_i] == '--since' and _i + 1 < len(_args):
        _since = _args[_i + 1]; _i += 2
    elif _args[_i] == '--retry-env' and _i + 1 < len(_args):
        try:
            _retry_env = max(0, int(_args[_i + 1]))
        except ValueError:
            _retry_env = 0
        _i += 2
    else:
        _case_names.append(_args[_i]); _i += 1
# 告知 harness 数据源：A()/__alias 在真实数据下把 fixture 专名解析成真实名
set_real_data(USE_REAL_VAULT)

REAL_GEODATA = os.path.join(VAULT, '.sitian', 'geodata.json').replace('\\', '/')
REAL_MAPDATA = os.path.join(VAULT, '.sitian', 'mapdata.json').replace('\\', '/')
# 合成 fixture（与真实库解耦的默认数据源）
FIXTURE_DIR = os.path.join(ROOT, 'scripts', 'tests', 'fixtures', 'vault-fixture')


def alias_map_json():
    """注入页面的别名表（JSON 字面量）。

    合成 fixture 模式 → `{}`（恒等，用例行为零变化）；`--real-data` → fixture 名 → 真实名。
    """
    if not USE_REAL_VAULT:
        return '{}'
    sys.path.insert(0, os.path.join(ROOT, 'scripts', 'tests', 'fixtures'))
    from name_map import FIXTURE_TO_REAL  # noqa: E402
    return json.dumps(FIXTURE_TO_REAL, ensure_ascii=False)


def data_source():
    """返回 (geodata_src, mapdata_src, 人类可读的来源标签)。"""
    if not USE_REAL_VAULT:
        g = os.path.join(FIXTURE_DIR, 'geodata.json')
        m = os.path.join(FIXTURE_DIR, 'mapdata.json')
        if os.path.exists(g) and os.path.exists(m):
            return g, m, f'合成 fixture（{FIXTURE_DIR}）'
        print('  ⚠️ 未找到合成 fixture（scripts/tests/fixtures/vault-fixture/）→ 回退真实库')
    return REAL_GEODATA, REAL_MAPDATA, f'真实库（{VAULT}）'

# 免责声明 ack 键的来源（唯一事实源 = 产品源码，不在这里写死）
DISCLAIMER_SRC = os.path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'disclaimer.js')


def disclaimer_ack_key_expr():
    """从 `utils/disclaimer.js` 解析出 ack 键的构造表达式（前缀 + 版本），交给页面执行。

    🔴 为什么不在这里写死 `'sitian_disclaimer_ack_v1.0.0'`：
       产品升 `DISCLAIMER_VERSION` 时，写死的键会**静默失配** —— 于是每个用例都被
       首启阻断层盖住，几十个用例**一起红**，看起来像“大回归”而不是“一行键名过期”。
       解析失败返回 None（用例会照常跑，只是首启层会挡住 —— 由 test_83 之外的现象暴露）。
    """
    try:
        src = open(DISCLAIMER_SRC, encoding='utf-8').read()   # 本文件没 import io，别用 io.open
        pre = re.search(r'DISCLAIMER_ACK_KEY\s*=\s*`([^`$]*)\$\{DISCLAIMER_VERSION\}`', src)
        ver = re.search(r"DISCLAIMER_VERSION\s*=\s*'([^']+)'", src)
        if pre and ver:
            return "'%s' + '%s'" % (pre.group(1), ver.group(1))
    except Exception:
        pass
    return None


MOCK_SCRIPT = """<script>
    window.__SITIAN_MOCK__ = true;
    // ===== 剧本卡片墙跳过开关（2026-10-17 P0）=====
    // 产品默认：点“历史剧本”先见卡片墙（ScenarioPicker），点卡片才进编辑器。
    // 30+ 个既有用例的路径是“点历史剧本 → ScenarioMap 直接挂载”——
    // 注入本开关让 enterScenarioMode 跳过卡片墙（同免责声明种子的手法）。
    // test_111（卡片墙自身）用 sessionStorage 开关关掉它并重载（跨导航存活，用例收尾必须清）。
    (function () {
      try { if (sessionStorage.getItem('__sitian_skip_picker_seed') === '1') return; } catch (e) {}
      window.__SKIP_SCENARIO_PICKER = true;
    })();
    // ===== fixture 专名 → 当前数据源名 的别名（2026-10-06）=====
    // 用例里写的是合成 fixture 的名字（曜川星…）。--real-data 下数据源是真实库，那些名字不存在
    // → 集体假红（19 个失败里 17 个是它）。用例改用 __alias('曜川星') 取名字：
    //   合成 fixture 模式 → 表为空，恒等（行为零变化）；--real-data → 解析成真实名。
    // 表本体在 scripts/tests/fixtures/make_vault_fixture.py（唯一实现），由 harness 注入。
    window.__ALIAS__ = __ALIAS_MAP__;
    window.__alias = function (n) { return (window.__ALIAS__ && window.__ALIAS__[n]) || n; };
    // ===== 免责声明（UI 基座试点，test_83 守）=====
    // 回归基线默认视为“已确认当前版本条款”—— 否则首启阻断层（模态 + 拦截点击）
    // 会盖住整个界面，所有点击类用例一起变红（"一起红"的假失败最难定位）。
    // 🔴 键名与版本号由 harness 从 src/renderer/src/utils/disclaimer.js 解析后注入（见上），
    //    不在这里写死。test_83 用 sessionStorage 的跳过开关清掉该键并重载，专门验证阻断行为。
    (function () {
      try { if (sessionStorage.getItem('__sitian_skip_disclaimer_seed') === '1') return; } catch (e) {}
      try { localStorage.setItem(__DISCLAIMER_ACK_EXPR__, '2026-01-01T00:00:00.000Z'); } catch (e) {}
    })();
    // ⚠️ 必须**同步**安装 sitianAPI（同步 XHR 阻塞解析）：
    // 本 <script> 之后的 <script type="module"> 是 defer 执行，只要这里的安装是同步的，
    // 应用 mount 时 sitianAPI 必然已存在。历史 bug：原来用 async fetch → 若 fetch 解析
    // 慢于应用 mount，`await store.loadGeodata()` 抛 TypeError → store.nodes 恒为 0 →
    // 用例报“no-world / 树节点未渲染 / 地理数据加载超时”这类**假失败**（跨多个会话反复出现）。
    (function () {
      const loadJson = (url) => {
        const x = new XMLHttpRequest();
        x.open('GET', url, false); // false = 同步，锁死安装顺序
        x.send(null);
        return JSON.parse(x.responseText);
      };
      let geodata = null, mapdata = {};
      try {
        geodata = loadJson('/mock-data/geodata.json');
        mapdata = loadJson('/mock-data/mapdata.json');
      } catch (e) {
        console.error('[mock] 数据加载失败', e);
      }
      const noop = () => () => {};
      window.sitianAPI = {
        // Ctrl+Q 退出确认（2026-10-09 新增能力）：mock 不真退，只记调用次数。
        // 真实的两段式退出链（before-input-event → 'app-request-quit' → 渲染层确认 →
        // 'app-confirm-quit'）在真机演练 drill_quit_flush.py 里验，这里只保证 App.vue 挂载不炸。
        onRequestQuit: noop,
        confirmQuit: () => { window.__confirmQuitCalls = (window.__confirmQuitCalls || 0) + 1; },
        getGeodata: async () => ({ success: true, data: geodata }),
        reextractGeodata: async () => ({ success: true }),
        saveGeodata: async () => ({ success: true }),
        getVaultPath: async () => 'E:/合成测试库',
        selectVaultPath: async () => ({ success: false, canceled: true }),
        setVaultPath: async () => ({ success: false, canceled: true }),
        getMapData: async (planetId) => ({ success: true, data: mapdata[planetId] ?? mapdata[String(planetId).split('/').pop()] ?? null }),
        saveMapData: async () => ({ success: true }),
        saveScenarios: async () => ({ success: true }),
        // “当前底图键”持久化（产品在导入 .map / 切换底图后调它）。mock 里必须存在：
        // ScenarioMap 用的是 `window.sitianAPI?.setCurrentBaseMapKey` 可选调用，缺了不会报错，
        // 但**导入路径的后半段会被静默截断**（`?.` 不炸，只是什么都不发生）——
        // 用例若想断言“导入后确实把当前底图记下来了”，就得先有这个口子。
        setCurrentBaseMapKey: async () => ({ success: true }),
        getCurrentBaseMapKey: async () => ({ success: true, key: '' }),
        // 默认空 → 保持既有用例行为不变；并记调用次数供 test_84 断言“确实读了库”。
        // test_84 会在点击“历史剧本”之前塞 window.__scenarioVaultStub，用来验证
        // “知识库 → 画布的隐式载入必须只补缺、不许覆盖项目里已有的剧本与底图”。
        loadScenarios: async () => {
          window.__scenarioLoadCalls = (window.__scenarioLoadCalls || 0) + 1;
          return { success: true, data: window.__scenarioVaultStub || { version: 2, baseMaps: {}, scenarios: {} } };
        },
        // ===== 一键同步（git）：内存态 mock，不调用真实 git（真实验证在 unit/test_git_sync.js）=====
        gitSyncStatus: async (dir) => {
          const st = (window.__gitState || {})[dir] || {};
          return { success: true, isRepo: !!st.isRepo, remote: st.remote || '', branch: 'main',
                   dirty: st.dirty || 0, lastCommit: st.lastCommit || '', lastCommitAt: '',
                   hasToken: !!st.hasToken, tokenUsername: st.hasToken ? 'mockuser' : '' };
        },
        gitSyncConfigure: async (p) => {
          window.__gitCalls = window.__gitCalls || [];
          window.__gitCalls.push({ op: 'configure', dir: p && p.dir, remoteUrl: p && p.remoteUrl });
          window.__gitState = window.__gitState || {};
          window.__gitState[p.dir] = { ...(window.__gitState[p.dir] || {}), isRepo: true, remote: p.remoteUrl };
          return { success: true, dir: p.dir, remoteUrl: p.remoteUrl, created: true };
        },
        gitSyncCredential: async (p) => {
          window.__gitCalls = window.__gitCalls || [];
          // 只记录“被调过 + 是否带了令牌”，**不记录令牌内容**（mock 也不碰明文）
          window.__gitCalls.push({ op: 'credential', hasToken: !!(p && p.token) });
          window.__gitState = window.__gitState || {};
          const st = window.__gitState[p && p.dir] || {};
          window.__gitState[p && p.dir] = { ...st, hasToken: !!(p && p.token) };
          return { success: true, host: 'mock', username: 'git', persistent: true,
                   note: '令牌已加密保存在本机（推送时直接使用，不再依赖系统凭据管理器）' };
        },
        gitSyncForget: async (p) => {
          window.__gitCalls = window.__gitCalls || [];
          window.__gitCalls.push({ op: 'forget', hasToken: false });
          window.__gitState = window.__gitState || {};
          const st = window.__gitState[p && p.dir] || {};
          window.__gitState[p && p.dir] = { ...st, hasToken: false };
          return { success: true, host: 'mock' };
        },
        gitSyncTest: async (p) => {
          window.__gitCalls = window.__gitCalls || [];
          window.__gitCalls.push({ op: 'test', dir: p && p.dir, remoteUrl: p && p.remoteUrl });
          // 内存态 mock：真实验证在 unit/test_git_sync.js（本地 bare 仓库当远程）
          const st = (window.__gitState || {})[p && p.dir] || {};
          if (!st.remote) return { success: false, error: '还没有填远程仓库地址' };
          return { success: true, host: 'example.com', heads: 0, note: '连接成功（远端仓库目前是空的，正好用来首次推送）' };
        },
        gitSyncPull: async (p) => {
          window.__gitCalls = window.__gitCalls || [];
          window.__gitCalls.push({ op: 'pull', dir: p && p.dir, confirm: !!(p && p.confirm) });
          const st = (window.__gitState || {})[p && p.dir] || {};
          if (!p || !p.confirm) {
            if (st.pullBehind === 0) return { success: true, pulled: false, behind: 0, message: '远程没有新内容，本地不必恢复' };
            return { success: false, needsConfirm: true, behind: st.pullBehind === undefined ? 2 : st.pullBehind,
                     ahead: 0, dirty: st.dirty || 0, error: '远程有新内容：恢复会把本地改成与远端一致' };
          }
          return { success: true, pulled: true, behind: 2, ahead: 0, changedFiles: ['示例项目.sitian'],
                   branch: 'main', localSnapshot: true, rescueBranch: 'sitian-rescue-mock' };
        },
        gitSyncNow: async (p) => {
          window.__gitCalls = window.__gitCalls || [];
          window.__gitCalls.push({ op: 'sync', dir: p && p.dir });
          return { success: true, changed: 0, branch: 'main' };
        },
        // ===== .sitian 项目文件（Phase 1）：内存态，不落盘 → 对真实数据零污染 =====
        projectCreate: async (payload) => {
          const p = payload || {};
          const name = String(p.name || '未命名项目');
          const dir = p.dir || 'mock/projects';
          const filePath = dir + '/' + name + '.sitian';
          window.__projects = window.__projects || {};
          window.__projectCalls = window.__projectCalls || [];
          window.__projects[filePath] = JSON.parse(JSON.stringify(p.project || {}));
          window.__projectCalls.push({ op: 'create', filePath: filePath });
          // 与真实主进程一致：必须回显项目正文（否则渲染层 adopt() 拿到 undefined）
          return { success: true, filePath: filePath, dir: dir, name: name + '.sitian', bytes: 0, project: JSON.parse(JSON.stringify(p.project || {})) };
        },
        projectOpen: async (filePath) => {
          window.__projects = window.__projects || {};
          window.__projectCalls = window.__projectCalls || [];
          const target = filePath || Object.keys(window.__projects)[0] || '';
          if (!target || !window.__projects[target]) return { success: false, error: '项目不存在: ' + target };
          window.__projectCalls.push({ op: 'open', filePath: target });
          const cut = target.lastIndexOf('/');
          return {
            success: true, filePath: target, dir: cut > 0 ? target.substring(0, cut) : '',
            project: JSON.parse(JSON.stringify(window.__projects[target])),
          };
        },
        projectSave: async (payload) => {
          const p = payload || {};
          window.__projects = window.__projects || {};
          window.__projectCalls = window.__projectCalls || [];
          if (!p.filePath) return { success: false, error: 'no-path' };
          // 🔴 必须模拟真实 IPC 边界（2026-10-06）：renderer→main 的载荷要过 V8 ValueSerializer，
          //    遇到 Vue 的 reactive 代理会抛 "An object could not be cloned."。
          //    mock 若只做 JSON 往返（它恰好能读穿代理），就永远测不到“载荷不可序列化”——
          //    这正是当年 84 用例全绿、而真机上项目保存**一次都没成功**的原因。
          //    ⚠️ 别把这一步删成 JSON.parse(JSON.stringify(...))。
          // 🔴 2026-10-24：正式路径改成**字符串**（`projectJson`）—— 主进程直接写盘，不做第二次
          //    stringify、也不克隆 3.6MB 对象图。字符串天然没有代理问题，这里只需解析回对象存进 mock 库
          //    （projectOpen 要按对象返回）。对象形态仍接受（旧调用方/用例直连探针），照样过 structuredClone。
          let cloned;
          if (typeof p.projectJson === 'string') {
            try {
              cloned = JSON.parse(p.projectJson);
            } catch (e) {
              return { success: false, error: '载荷不是合法 JSON：' + String((e && e.message) || e) };
            }
            // 让 __savedProject 的读取方（helpers 的 lastProject / 各用例）继续拿到对象
            p.project = cloned;
          } else {
            try {
              cloned = structuredClone(p.project || {});
            } catch (e) {
              return { success: false, error: String((e && e.message) || e) };
            }
          }
          window.__projects[p.filePath] = cloned;
          window.__projectCalls.push({ op: 'save', filePath: p.filePath });
          return {
            success: true, filePath: p.filePath,
            bytes: typeof p.projectJson === 'string' ? p.projectJson.length : JSON.stringify(cloned).length,
            backupPath: p.filePath + '.backups/mock.sitian',
          };
        },
        projectList: async (dir) => {
          window.__projects = window.__projects || {};
          const d = dir || 'mock/projects';
          const items = Object.keys(window.__projects).map((fp) => ({
            name: fp.split('/').pop(), filePath: fp,
            meta: window.__projects[fp].meta || null,
            version: window.__projects[fp].version || '',
            entityCount: Object.keys(window.__projects[fp].entities || {}).length,
            bytes: 0, mtime: '',
          }));
          return { success: true, dir: d, items: items };
        },
        projectPickDir: async () => ({ success: true, dir: 'mock/picked' }),
        projectReveal: async (filePath) => ({ success: true, filePath: filePath }),
        // 🔴 删除项目（2026-11-24 用户拍板：必须有，默认进回收站）。
        // mock 必须**有状态**：真的把那条从 `window.__projects` 里摘掉 —— 否则
        // `refreshProjectList()` 一刷新又把它列回来，用例读起来像“删了还在”
        // （那会是**假红**：产品其实没问题，是 mock 没删）。
        // 真实进回收站的行为由 `test_project_delete.js` 守（注入 trashItem + 真临时目录）。
        // ⚠️ 这里刻意用**行注释**而不是块注释：`test_85` 的源码守卫会先把块注释整段剥掉，
        //    而本文件的 Python 说明串里有 `*.json` / `*.js` 这种写法（它们的开头两个字
        //    恰好是块注释的起始符），一旦这里再开一个块注释，它就会跟那几处配错对、
        //    把中间几千行一起吃掉 —— 表现为 mock 里的 projectSave 凭空消失，
        //    看起来像产品回归（2026-11-24 本轮的教训）。

        projectRestoreDeleted: async (payload = {}) => {
          window.__MOCK_TRASHED = window.__MOCK_TRASHED || [];
          window.__projects = window.__projects || {};
          const fp = String((payload && payload.filePath) || '');
          const idx = window.__MOCK_TRASHED.indexOf(fp);
          if (idx < 0) return { success: false, error: '回收站里没有这一项' };
          window.__MOCK_TRASHED.splice(idx, 1);
          // 撤回：把条目放回列表（内容用当前基线项目的副本，够用例判"回来了"）
          const base = Object.values(window.__projects)[0] || null;
          window.__projects[fp] = base ? JSON.parse(JSON.stringify(base)) : { version: '1.0.0', meta: {}, entities: {} };
          return { success: true, restored: [fp], entryId: 'mock-entry', filePath: fp };
        },
        projectListDeleted: async (payload = {}) => {
          window.__MOCK_TRASHED = window.__MOCK_TRASHED || [];
          return { success: true, items: window.__MOCK_TRASHED.map((fp, i) => ({
            entryId: 'mock-' + i, filePath: fp, base: String(fp).split('/').pop(),
            deletedAt: new Date().toISOString(),
          })), roots: ['mock/.sitian-trash'] };
        },
        projectDelete: async (payload = {}) => {
          window.__projects = window.__projects || {};
          window.__MOCK_TRASHED = window.__MOCK_TRASHED || [];
          const fp = String(payload.filePath || '');
          if (!fp) return { success: false, error: '没有要删除的项目文件' };
          if (!window.__projects[fp]) return { success: false, error: '项目文件不存在：' + fp };
          delete window.__projects[fp];
          window.__MOCK_TRASHED.push(fp);
          return {
            success: true, filePath: fp, trashed: [fp], keptBackups: [],
            mode: 'trash',
          };
        },
        projectBackupNow: async () => ({ success: true, backedUp: true, backupPath: 'mock/x.sitian' }),
        projectGitSnapshot: async () => ({ success: false, skipped: true, reason: 'mock 环境非 git 仓库' }),
        // 🔴 原始底图来源备份（2026-10-11）：mock 里要**如实回报成功**，
        //    否则“导入后状态栏有没有说"已留底"”这类断言会在 mock 层被静默跳过。
        //    真实落盘在 scripts/tests/unit/test_basemap_source_backup.js 里测（那里有真文件系统）。
        // 2026-10-13：save/list/read 三者改成**有状态**（`window.__MOCK_BMSRC`）——
        //    “留底 → 列清单 → 读回 → 当底图导入”整条恢复链才能在 mock 层真跑（test_101）。
        projectCurrentPath: async () => ({ success: true, filePath: 'mock/项目.sitian', exists: true }),
        saveBaseMapSource: async (payload) => {
          window.__MOCK_BMSRC = window.__MOCK_BMSRC || {};
          const nm = String((payload && payload.name) || 'basemap.map');
          const text = String((payload && payload.text) || '');
          window.__MOCK_BMSRC[nm] = { text, at: Date.now() };
          return {
            success: true,
            path: 'mock/项目.sitian.backups/basemap-sources/' + nm,
            bytes: text.length,
            dir: 'mock/项目.sitian.backups/basemap-sources',
            pruned: 0,
          };
        },
        listBaseMapSources: async () => {
          const m = window.__MOCK_BMSRC || {};
          const files = Object.keys(m).map((n) => ({
            name: n,
            path: 'mock/项目.sitian.backups/basemap-sources/' + n,
            bytes: m[n].text.length,
            mtime: new Date(m[n].at).toISOString(),
          })).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
          return { success: true, dir: 'mock/项目.sitian.backups/basemap-sources', files };
        },
        // 只读：读回一份留底原文（找不到 → **明确失败**，不回空串让上层以为读到一份空底图）
        readBaseMapSource: async (payload) => {
          const nm = String((payload && payload.name) || '');
          const rec = (window.__MOCK_BMSRC || {})[nm];
          if (!rec) return { success: false, error: '留底文件不存在：' + nm };
          return {
            success: true, name: nm,
            path: 'mock/项目.sitian.backups/basemap-sources/' + nm,
            bytes: rec.text.length, mtime: new Date(rec.at).toISOString(), text: rec.text,
          };
        },
        backupSitianCache: async () => ({ success: true, backupDir: 'mock/backups', count: 0, files: [] }),
        batchImportNotes: async (payload) => ({ success: true, targetDir: 'mock', created: (payload?.names || []).map(n => ({ name: n, path: `mock/${n}.md` })), skipped: [], errors: [] }),
        createObsidianNote: async (payload) => {
          const nm = String(payload?.name || '未命名').replace(/[\\/:*?"<>|]/g, '_');
          return { success: true, path: `mock/${nm}.md`, filename: nm };
        },
        selectReferenceImage: async () => ({ success: false, canceled: true }),
        saveExportFile: async () => ({ success: false, canceled: true }),
        saveTextFile: async (opts) => {
          // 记录最近一次导出内容供断言（不写盘 → 零污染）
          window.__LAST_TEXT_EXPORT__ = opts || null;
          return { success: true, path: '/mock/' + ((opts && opts.defaultName) || 'export.txt') };
        },
        exportScenarioFrames: async (payload) => {
          // 逐年切片批量导出：**累积**记录（与 saveTextFile 的“只记最后一次”不同 ——
          // 批量是一次调用带 N 个文件，用例要断言的是整批内容与清单）
          window.__FRAMES_EXPORTS__ = window.__FRAMES_EXPORTS__ || [];
          window.__FRAMES_EXPORTS__.push(payload || null);
          window.__LAST_FRAMES_EXPORT__ = payload || null;
          const files = (payload && payload.files) || [];
          return {
            success: true, dir: 'mock/slices/' + ((payload && payload.dirName) || 'sitian-slices'),
            count: files.length, bytes: files.reduce((a, f) => a + String((f && f.text) || '').length, 0),
            files: files.map((f) => f && f.name),
            manifestPath: 'mock/slices/frames.json',
          };
        },
        readObsidianNote: async () => ({ success: true, data: { frontmatter: { publish: true, tags: ['测试'], 层级: '星系' }, content: '测试笔记正文。', wikilinks: [] } }),
        // 断线检测（R15/A-0）：库里的笔记清单。**用例通过 window.__vaultNotes 注入**，
        // 默认空数组（真实主进程会扫库；mock 不碰文件系统）。
        listVaultNotes: async () => {
          const notes = Array.isArray(window.__vaultNotes) ? window.__vaultNotes : [];
          return { success: true, vault: 'E:/合成测试库', notes: notes.map(n => ({ ...n })), count: notes.length };
        },
        // ===== 全库只读索引（D1）=====
        // 主进程的真实扫描/解析在 unit/test_vault_index.js 里验（临时目录 + 真文件）；
        // 这里只给 UI 一个稳定的内存态，用来守“设置面板的入口/按钮/候选列表”接线。
        // 按目录补上层（2026-11-08）：两张表存在用户配置里，mock 用内存变量模拟“存了能读回来”
        getGeoImportDirs: async () => ({ success: true, containerDirs: (window.__geoCtrDirs || []), skipDirs: [] }),
        setGeoImportDirs: async (payload) => {
          const list = payload && Array.isArray(payload.containerDirs) ? payload.containerDirs : [];
          window.__geoCtrDirs = list;
          window.__geoDirsSaveCalls = (window.__geoDirsSaveCalls || 0) + 1;
          return { success: true, containerDirs: list, skipDirs: [] };
        },
        vaultIndexStatus: async () => ({
          success: true, exists: true, root: 'E:/合成测试库',
          builtAt: '2026-10-19T00:00:00.000Z', sizeBytes: 2048,
          stats: { total: 120, byTop: { '03 设定': 80, '07 资料收藏': 40 }, hits: 0, misses: 120, parseErrors: 0 },
        }),
        vaultIndexBuild: async () => {
          window.__viBuildCalls = (window.__viBuildCalls || 0) + 1;
          return { success: true, total: 120, byTop: { '03 设定': 80 }, hits: 0, misses: 120, parseErrors: 0, elapsedMs: 3 };
        },
        vaultEntityCandidates: async () => ({
          success: true, count: 2, byLayer: { city: 1, region: 1 },
          candidates: [
            { path: '03 设定/11 地理系统/行星/曜川星/霜寒城.md', title: '霜寒城', layer: 'city', layerLabel: '城市', confidence: 'high', reasons: ['有“层级”'], tags: [] },
            { path: '03 设定/11 地理系统/行星/曜川星/北境.md', title: '北境', layer: 'region', layerLabel: '区域', confidence: 'medium', reasons: ['目录含层级词'], tags: [] },
          ],
        }),
        // 读料报告（第二刀）：mock 给一份固定分布，供设置面板展示“地图/资料/待人工”
        vaultClassifyReport: async () => ({
          success: true,
          report: {
            total: 120,
            byCategory: { geo: 60, character: 20, organization: 10, item: 8, document: 14, meta: 4, index: 4 },
            byLayer: { city: 20, region: 10, planet: 30 },
            geo: [],
            needsHuman: [
              { path: '散装/人物/无名者.md', title: '无名者', category: 'unknown', reasons: ['没有任何可用的分类信号'] },
              { path: '03 设定/11 地理系统/_说明.md', title: '说明', category: 'geo', reasons: ['认得出是地点，但认不出粒度（世界/星域/行星/城市…）'] },
            ],
            inferred: [{ path: '03 设定/02 场景地点/风岬港.md', title: '风岬港', parentTitle: '北境', signal: 'text' }],
            // 按目录补上层（2026-11-08）：设置面板“用建议填上”读的就是这一项
            containerSuggestions: [
              { dir: '03 设定/02 场景地点', count: 5, children: ['绒兽世界', '柯依尔世界'] },
            ],
          },
        }),
        vaultIndexSearch: async (q) => ({ success: true, results: [{ path: '03 设定/人物/艾琳.md', title: '艾琳', kind: 'lore', score: 80 }] }),
        vaultNoteRead: async (p) => ({ success: true, data: { path: p, content: '# mock\\n\\n测试正文，指向[[北境]]，图：![[图.png]]', frontmatter: {}, wikilinks: ['北境'] } }),
        vaultNoteResolve: async (name) => ({
          success: true,
          path: name === '北境' ? '03 设定/11 地理系统/行星/曜川星/北境.md' : '03 设定/11 地理系统/行星/曜川星/霜寒城.md',
          candidates: [{ path: name === '北境' ? '03 设定/11 地理系统/行星/曜川星/北境.md' : '03 设定/11 地理系统/行星/曜川星/霜寒城.md', title: name }],
        }),
        vaultNoteSearch: async (q) => ({
          success: true,
          results: [{ path: '03 设定/01 人物/艾琳.md', title: '艾琳', kind: 'lore', score: 15, matchedIn: 'content', snippet: '风岬港的灯塔守。' }],
        }),
        vaultAssetRead: async (p) => ({
          success: true,
          data: { path: p, mime: 'image/png', size: 68, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' },
        }),
        revealInExplorer: async () => ({ success: true }),
        openExternal: async () => ({ success: true }),
        onNodeUpdated: () => () => {},
        onNodeRemoved: () => () => {},
        clearCoordinateCache: async () => ({ success: true }),
        // 以下 API 应用侧**无 ?. 守卫**，缺失会让 onMounted 抛错（进而中断挂载链路）→ 必须提供
        onOpenSettings: noop,
        onOpenAbout: noop,
        reportError: async () => ({ success: true }),
        getCurrentBaseMapKey: async () => '',
        setCurrentBaseMapKey: async () => ({ success: true }),
        // .sitian/config/*.json（P0-2 标签预设 / P1-4 标记类型）：内存态，不落盘
        getSitianConfig: async (name) => ({ success: true, data: (window.__uiConfig || {})[name] ?? null }),
        setSitianConfig: async (name, data) => {
          window.__uiConfig = window.__uiConfig || {};
          window.__uiConfig[name] = data;
          return { success: true };
        },
        getWindowMode: async () => 'default',
        setWindowMode: async () => ({ success: true }),
        getCloseQuitsApp: async () => false,
        setCloseQuitsApp: async () => ({ success: true }),
        uninstallApp: async () => ({ success: false, dev: true }),
        version: '0.0.0-mock',
        // 自动更新通道（UpdateNotification 用 ?. 调用，这里给全以免测试环境报错）
        onUpdateAvailable: noop, onUpdateCheckManual: noop, onUpdateNotAvailable: noop,
        onUpdateProgress: noop, onUpdateDownloaded: noop, onUpdateError: noop,
        checkForUpdates: async () => ({ success: false, error: 'mock' }),
        downloadUpdate: async () => ({ success: false, error: 'mock' }),
        installUpdate: async () => ({ success: false, error: 'mock' }),
        platform: 'browser',
      };
      window.dispatchEvent(new CustomEvent('sitian-mock-ready'));
    })();
  </script>"""



class ProcessHandle:
    def __init__(self, proc, name):
        self.proc = proc
        self.name = name

    def stop(self):
        try:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        except Exception:
            pass


# 🔴 2026-10-27：**代理环境把“等端口”等死的坑**
# 本机装了 HTTP 代理（`HTTP_PROXY=http://127.0.0.1:7897`，NO_PROXY 里只有 localhost/127.0.0.1）。
# `urllib.request.urlopen()` 默认读环境代理：`http://localhost:5180/` 能不能通，
# 取决于 NO_PROXY 里有没有它 —— 换个终端（NO_PROXY 不同/没设）就变成
# “Vite 明明 400ms 就起来了，脚本等 40 秒然后报‘Vite dev server 启动超时’”。
# 所以：**Vite 用 socket 级探测（直连、不过代理、IPv6 ::1 也认）**；
# CDP 仍要 HTTP（要确认 `/json` 真能回），但走一个显式空代理的 opener。
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _tcp_open(port, host, timeout=0.4):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def wait_port(port, timeout=40):
    """等待端口就绪（Vite 只监听 IPv6 ::1 → 双栈；**不走 HTTP 代理**）"""
    deadline = time.time() + timeout
    while time.time() < deadline:
        if port == CDP_PORT:
            for url in (f'http://127.0.0.1:{port}/json', f'http://localhost:{port}/json'):
                try:
                    with _OPENER.open(url, timeout=1):
                        return True
                except Exception:
                    pass
        else:
            # Vite：socket 能连上就算就绪（HTTP 层由后面的 Edge 真去加载验证）
            for host in ('::1', '127.0.0.1'):
                if _tcp_open(port, host):
                    return True
        time.sleep(0.25)
    return False


def free_port(port):
    """释放指定端口（Windows taskkill；netstat 输出是 GBK 编码）"""
    try:
        out = subprocess.run(
            ['netstat', '-ano'], capture_output=True, text=True,
            encoding='gbk', errors='replace', timeout=10,
            creationflags=_NO_WINDOW).stdout
        pids = set()
        for line in out.splitlines():
            if f':{port}' in line and 'LISTENING' in line:
                parts = line.split()
                if parts:
                    pids.add(parts[-1])
        for pid in pids:
            subprocess.run(['taskkill', '/PID', pid, '/F'], capture_output=True, timeout=10,
                           creationflags=_NO_WINDOW)
    except Exception:
        pass


def setup_mock():
    """备份 index.html、注入 mock、准备 mock 数据（默认合成 fixture）"""
    # 🔴 二次注入闸门（2026-10-17 加）：`index.html` 是**共享可变状态**，
    #    而回归跑一次要十几分钟。如果同时还有另一个进程（诊断脚本 / 另一次回归）
    #    也在用这套 mock，两边的 `.bak` 会互相覆盖 —— 收尾还原时把**注入了 mock 的
    #    index.html 当成原始文件**存下来，于是 mock 永久留在工作区
    #    （实测踩到：`git status` 里 index.html 多出 891 行注入脚本，
    #    而 `.bak` 已经不存在了，谁也不知道原始文件在哪）。
    #    宁可当场说清、也不要在十几分钟后留下一个被污染的工作区。
    if os.path.exists(INDEX_HTML + '.bak'):
        raise RuntimeError(
            f'检测到上一次 mock 未收尾：{INDEX_HTML}.bak 还存在。\n'
            f'  → 说明另有一次回归/诊断脚本正在跑（或上次异常退出）。\n'
            f'  → 请等它结束；若确认没有在跑，先手工还原 index.html（`git checkout -- src/renderer/index.html`）'
            f'并删掉 .bak 与 mock-data/，再重跑。')
    with open(INDEX_HTML, 'r', encoding='utf-8') as f:
        if 'window.__SITIAN_MOCK__' in f.read():
            raise RuntimeError(
                f'检测到 {INDEX_HTML} 里**已经**有 mock 注入（window.__SITIAN_MOCK__），但没有 .bak。\n'
                f'  → 直接再注入会让原始文件永久丢失。请先 `git checkout -- src/renderer/index.html`。')
    shutil.copy(INDEX_HTML, INDEX_HTML + '.bak')
    os.makedirs(MOCK_DATA_DIR, exist_ok=True)
    geodata_src, mapdata_src, src_label = data_source()
    shutil.copy(geodata_src, os.path.join(MOCK_DATA_DIR, 'geodata.json'))
    shutil.copy(mapdata_src, os.path.join(MOCK_DATA_DIR, 'mapdata.json'))
    print(f'  · 回归数据源：{src_label}')
    with open(INDEX_HTML, 'r', encoding='utf-8') as f:
        html = f.read()
    mock = MOCK_SCRIPT.replace('__DISCLAIMER_ACK_EXPR__', disclaimer_ack_key_expr() or "'__no_disclaimer_seed__'")
    mock = mock.replace('__ALIAS_MAP__', alias_map_json())
    html = html.replace('<div id="app"></div>', mock + '\n  <div id="app"></div>')
    with open(INDEX_HTML, 'w', encoding='utf-8') as f:
        f.write(html)


def teardown_mock():
    """还原 index.html、删除 mock-data"""
    if os.path.exists(INDEX_HTML + '.bak'):
        shutil.move(INDEX_HTML + '.bak', INDEX_HTML)
    if os.path.isdir(MOCK_DATA_DIR):
        shutil.rmtree(MOCK_DATA_DIR, ignore_errors=True)


# 回归视口：**显式设置**，不要用 headless 的默认 756×441。
# 为什么（2026-09-22 实测）：默认视口下 App 工具栏会折成 3 行（占 180px），画布只剩 ~100px 高，
# 于是“视口内找一块陆地”这类用例直接找不到候选点（test_24 报 ch:101 / points:[]）、
# 依赖画布几何的点击用例也贴边失败（test_08）。默认视口比真实窗口小得多，跑出来的失败不代表产品问题，
# 反而会掩盖真问题（也会让"给用户看的截图"失真，见 skill §121）。
TEST_VIEWPORT = (1280, 800)


def apply_viewport(cdp):
    """把页面视口固定成 TEST_VIEWPORT（每次重载后都要重设：override 绑在 page target 上）。"""
    try:
        cdp.send('Emulation.setDeviceMetricsOverride', {
            'width': TEST_VIEWPORT[0], 'height': TEST_VIEWPORT[1],
            'deviceScaleFactor': 1, 'mobile': False,
        })
    except Exception as e:
        print(f'  ⚠️ 设置回归视口失败（将用默认视口跑，几何类用例可能误红）：{e}')


def _error_overlay(cdp):
    """用例结束时页面上有没有“应用遇到错误”面板（`errorReport.js` 的 `#sitian-error-overlay`）。

    为什么放在**所有用例共用**的这一层（2026-11-24）：
      0.5.1 用户实测里连着弹 `planetCount is not defined` / `getState is not defined`，
      而当时 178 条用例是**全绿**的。原因不是用例写得差，而是**没有一条用例看过这个面板**
      （全仓 `sitian-error-overlay` 命中数 = 0）：每个用例只验自己那几步，
      而这两处崩溃发生在“行星 ≤ 2 颗时画名字”“底图带 Azgaar 数据时画边界层”这类
      **只有特定数据形状才会走到**的分支上 —— 用例自己的断言根本不会碰到。
      于是“页面炸了”这件事在测试侧完全不可见，只排队等用户手点。

    返回 `''` = 干净；否则返回一段可读摘要（面板里的消息行）。
    读不到（页面已崩/无 cdp）时返回 `''`（不把读失败算成产品红）。
    """
    try:
        raw = cdp.eval("""(() => {
          const el = document.getElementById('sitian-error-overlay');
          if (!el) return '';
          const pre = el.querySelector('[data-role=detail]');
          return (pre && pre.textContent ? pre.textContent : '(无详情)').slice(0, 600);
        })()""")
    except Exception:
        return ''
    if not isinstance(raw, str):
        return ''
    # 把堆栈也带上（只取前 3 行调用帧）—— 只有一句话定位不了是哪个文件。
    # 🔴 2026-12-01：这段此前**算了却没用**（`extra` 从未拼进返回值）；改成直接从面板原文里取，
    #    不再依赖第二次 eval（实测第二次 eval 偶尔拿到空串，报告里就只剩消息行）。
    lines = [line.strip() for line in raw.splitlines()
             if line.strip().startswith(('消息:', '组件:', '钩子:'))]
    if '堆栈:' in raw:
        stack = ' | '.join(ln.strip() for ln in raw[raw.index('堆栈:'):].splitlines() if ln.strip())
        if stack:
            lines.append(stack[:400])
    return ' / '.join(lines)[:800]


def _reload_page(cdp):
    """用例之间刷新页面（隔离状态）+ 等数据就绪 + 重开 harness 项目。

    🔴 为什么单独抽出来（2026-11-07）：一次 `WebSocketTimeoutException`（15s 读超时）之后，
    **同一个 ws 上的后续请求全排在同一个卡住的渲染进程后面** —— 表现为“一条用例超时，
    后面 10 条连锁 Connection timed out”，整轮结论没法当发布判据（见 test_109 那张卡）。
    所以这里把"重载"做成可重试的一步：首次失败就**重建 CDP 客户端**再试一次
    （换根管子；真正把卡死解开的是紧接着的 Page.navigate —— 导航由**浏览器进程**处理，
    不排在卡住的渲染进程后面）。
    """
    cdp.navigate()
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='重载')
    apply_viewport(cdp)
    # 用例前统一等数据就绪：mock 是异步注入的（geodata + 2MB mapdata），
    # 只等 .app-layout 会让下一个用例的首个断言撞上空 store，报“no-world /
    # 树节点未渲染 / 地理数据加载超时”这类**假失败**（历史上曾据此误判 test_07/test_12 为回归失败）。
    # 🔴 2026-11-08：超时**不再只告警** —— 空 store 上跑用例只会产出一批指向产品的假红
    #    （test_109「推演没起伏」/ test_85「没有打开的项目」/ test_48「面板没渲染」都是这么来的）。
    #    这里抛出带签名的异常，由 main() 决定：重试重建环境（`--retry-env`）或整轮中止。
    try:
        wait_for(cdp,
                 "document.querySelector('#app').__vue_app__._instance.setupState.store.nodes.length > 0",
                 timeout=30, desc='用例前数据就绪')
    except Exception as e:
        raise RuntimeError(f'{ENV_NOT_READY}（30s 内 store.nodes 仍为 0）：用例前数据就绪｜{e}') from e
    _harness_open(cdp)
    time.sleep(0.5)


def _harness_open(cdp, first=False):
    """打开 harness 基线项目（见 lib/helpers.py 说明）。

    决策 1 终态（READONLY_WITHOUT_PROJECT=true）下“无项目 = 只读”，而绝大多数用例都要落盘写，
    所以每个用例重载后都必须在**打开的项目**状态下跑。项目用当前知识库内容播种（mock 内存，零污染）。
    """
    try:
        ok, info = open_harness_project(cdp)
    except Exception as e:
        raise RuntimeError(f'{ENV_NOT_READY}（harness 基线项目打开异常）：{e}') from e
    if not ok:
        # 🔴 2026-11-08：这两个错误不是“这个用例红了”，是**环境没起来** ——
        #    `no-app`（页面没挂载）/ `browser-dev-mode（未落盘）`（mock 项目没落盘，
        #    后面每条用例都会在自己身上重演一遍“没有打开的项目”）。抛带签名的异常让 main() 处理。
        reason = str((info or {}).get('error') or '') if isinstance(info, dict) else ''
        if reason in ('no-app', 'browser-dev-mode（未落盘）'):
            raise RuntimeError(f'{ENV_NOT_READY}（harness 基线项目打不开：{reason}）')
        print(f'  ⚠️ harness 基线项目打开失败（用例可能因只读态失败）：{info}')
    elif first:
        print(f'  · harness 基线项目：实体 {info.get("seededEntities")} / 画布节点 {info.get("nodes")} / '
              f'航道 {info.get("hyperlanes")} / 地图 {info.get("maps")}（事实源 {info.get("source")}）')


def _launch_edge(handles, label='edge'):
    """起一个 headless Edge（CDP 端口 CDP_PORT），登记到 handles 并返回句柄。"""
    free_port(CDP_PORT)
    edge = subprocess.Popen([
        EDGE_EXE, '--headless=new', '--disable-gpu',
        # 跨平台（2026-09-30）：容器 /dev/shm 常只有 64MB，不开此旗标会 SIGBUS 假死
        #（Windows 上无害，保持常开以免两套旗标漂移）
        '--disable-dev-shm-usage',
        '--remote-debugging-port=%d' % CDP_PORT,
        '--remote-allow-origins=*',
        '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile'),
        '--no-first-run', '--no-default-browser-check',
        '--disable-sync', '--disable-features=SyncConsentUI,SigninCheckoutFlow',
        '--no-sandbox', 'about:blank',
    ], creationflags=_NO_WINDOW)
    h = ProcessHandle(edge, label)
    handles.append(h)
    if not wait_port(CDP_PORT):
        raise RuntimeError('Edge CDP 启动超时')
    return h


def _boot_page(cdp):
    """首启引导写掉 + 数据就绪（首次导航与"重建浏览器"之后都要走一遍）。"""
    # 首个用例前必须导航（Edge 新 profile 停在 about:blank / 首启页）
    cdp.navigate()
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='首次导航')
    apply_viewport(cdp)
    # 首启引导层（.onboarding-overlay）会挡住数据加载：此时 store.nodes 恒为 0，
    # 第一个用例必然看到空数据（test_01 历史上因此红）。先把首启标记写掉再重载。
    try:
        cdp.eval("localStorage.setItem('sitian-first-run-complete', 'true')")
        cdp.navigate()
        wait_for(cdp, "!!document.querySelector('.app-layout')", desc='跳过首启引导后重载')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层已关闭')
    except Exception as e:
        print(f'  ⚠️ 跳过首启引导失败（首个用例可能看到空数据）：{e}')


# ── 环境就绪判定（2026-11-08，卡「回归编排器：冷启动没把数据 load 起来时，用例集体假红」）──
# 为什么要有这一层：`store.nodes` 恒 0（前端没 load 起来 / 首启层没退 / mock 没注入）时，
# **每个用例都会各自演一遍失败** —— test_109 说“推演没起伏”、test_85 说“没有打开的项目”、
# test_48 说“项目面板没渲染”。一屏红全指向产品，其实**一次都没跑到产品逻辑**。
# 口径：环境没起来 = **整轮中止**（退出码 3 + 一句可读的原因），不是 165 条用例各红一次。
ENV_NOT_READY = '前置数据未就绪'
ENV_READY_EXPR = "document.querySelector('#app').__vue_app__._instance.setupState.store.nodes.length > 0"
ENV_DEATH_PATTERNS = (
    'Inspected target navigated or closed',
    'no-app',
    '数据未就绪',
    "reading '__vue_app__'",
    'Node with given id does not belong to the document',
    'Session with given id not found',
    'Connection refused',
)


def env_failure(err):
    """这个异常是“环境掉了”还是“用例给了个结论”？（只有前者才重试/中止）"""
    msg = str(err or '')
    return any(p in msg for p in ENV_DEATH_PATTERNS)


def ensure_env_ready(cdp, what='数据就绪'):
    """等 `store.nodes > 0`；起不来就抛**带签名**的异常（`env_failure()` 认得出）。"""
    try:
        wait_for(cdp, ENV_READY_EXPR, timeout=30, desc=what)
    except Exception as e:
        raise RuntimeError(f'{ENV_NOT_READY}（30s 内 store.nodes 仍为 0）：{what}｜{e}') from e


def env_abort_banner(where):
    print('')
    print('=' * 72)
    print(f'🛑 本轮环境没起来（{where}）：前端没有把数据 load 起来（store.nodes 恒 0 / 页面被关掉）。')
    print('   ⚠️ 这不是产品结论：这些用例**一条都没跑到产品逻辑**，请重跑一遍再判红。')
    print('   · 常见原因：首启引导层没退 / mock 没注入 / 上轮被强杀留下 .bak 与 mock-data / Edge 被复用')
    print('   · 想让它自己重来一次：加 `--retry-env 1`')
    print('=' * 72)


def _restart_browser(handles, handle):
    """把卡死的浏览器**整个换掉**（用例连锁红的最后一道保险）。

    为什么重建 websocket 不够（2026-11-07 实测）：渲染进程被一段长计算/死循环占住时，
    连 `Page.navigate` 都过不去 —— 换管子没用，必须换浏览器。
    """
    try:
        if handle:
            handle.stop()
    except Exception:
        pass
    try:
        handles.remove(handle)
    except ValueError:
        pass
    return _launch_edge(handles, 'edge-restart')


def load_case(path):
    spec = importlib.util.spec_from_file_location(
        os.path.splitext(os.path.basename(path))[0], path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ===== Node 层单元测试（主进程文件 I/O）=====
# CDP 用例里的 window.sitianAPI 是 mock（不落盘），主进程的真实文件读写**覆盖不到**。
# 项目文件（.sitian）写坏 = 用户数据丢失，所以单独用纯 Node 测试守（projectHandler 顶层不含 electron）。
UNIT_TEST_DIR = os.path.join(ROOT, 'scripts', 'tests', 'unit')


def run_node_unit_tests():
    """跑 scripts/tests/unit/*.js。返回 {'ok', 'detail', 'output'}；无 node / 无用例时跳过（ok=True）。"""
    if not os.path.isdir(UNIT_TEST_DIR):
        return {'ok': True, 'detail': '（无 unit 目录，跳过）', 'output': '', 'skipped': True}
    files = sorted(f for f in os.listdir(UNIT_TEST_DIR) if f.endswith('.js'))
    if not files:
        return {'ok': True, 'detail': '（无 unit 用例，跳过）', 'output': '', 'skipped': True}
    outputs, failed = [], []
    # 环境兜底：TMP/TEMP 未设时 Node 的 os.tmpdir() 可能落到 C:\WINDOWS（不可写）→ 单测直接失败
    env = dict(os.environ)
    tmp_base = next((p for p in (env.get('TEMP'), env.get('TMP'), env.get('LOCALAPPDATA', ''),
                                 os.path.expanduser('~')) if p and os.path.isdir(p) and os.access(p, os.W_OK)), None)
    if tmp_base:
        env.setdefault('TEMP', tmp_base)
        env.setdefault('TMP', tmp_base)
    for f in files:
        try:
            proc = subprocess.run(
                ['node', os.path.join(UNIT_TEST_DIR, f)],
                capture_output=True, text=True, encoding='utf-8', errors='replace',
                timeout=300, cwd=ROOT, env=env,
                creationflags=_NO_WINDOW)
        except FileNotFoundError:
            return {'ok': True, 'detail': '（未找到 node，跳过）', 'output': '', 'skipped': True}
        except subprocess.TimeoutExpired:
            failed.append(f'{f}: 超时（300s）')
            continue
        out = (proc.stdout or '') + (proc.stderr or '')
        outputs.append(out)
        summary = [l for l in out.splitlines() if l.startswith('===')]
        detail = summary[-1].strip('= ').strip() if summary else '无输出'
        if proc.returncode != 0:
            failed.append(f'{f}: {detail}')
    if failed:
        return {'ok': False, 'detail': '；'.join(failed), 'output': '\n'.join(outputs)}
    return {'ok': True, 'detail': f'{len(files)} 个 Node 单元测试全通过', 'output': '\n'.join(outputs)}



# ============================================================
# 按改动面选跑（2026-11-24，用户：「全量真有必要每天跑吗？太浪费时间了」）
# ============================================================
# 背景：全量 183 条 CDP 用例 ≈ 17 分钟；只跑 143 个 Node 静态闸门 ≈ 50 秒。
# 差的 16 分钟全花在「起浏览器 + 每条用例后刷新页面」上。
#
# 所以给两条更省的路（都**不降低判据**，只是别每步都跑全部）：
#   --fast          只跑静态闸门。改注释/改文案/改纯函数时够用，50 秒。
#   --since <ref>   按 git 改动**自动挑**要跑哪几条 CDP 用例。改了 3 个文件就不必跑 183 条。
# 什么时候仍然要跑全量（写进用法里，别让人以为 --fast 是万能）：
#   · 发版前（打安装包之前）
#   · 动了 run_tests.py 本身 / mock 注入脚本 / 共享 store
#   · 一次改了很多个不相关的模块
# ============================================================

# 文件路径片段 → 相关用例的**关键词**（对应 cases/test_*.py 的文件名）
# 宁可多跑（关键词命中就带上），不可漏跑：一个模块对应多条用例就都列上。
CHANGE_TO_CASES = [
    # 剧本 / 地图主视图
    ('components/ScenarioMap.vue', ['scenario', 'province', 'toolbar', 'timeline', 'ledger', 'slice', 'import', 'reimport']),
    ('scenario/', ['scenario', 'province', 'timeline', 'ledger', 'pixel']),
    ('store/geodata.js', ['scenario', 'province', 'geodata', 'canvas', 'wiring']),
    ('store/undo.js', ['undo', 'history']),
    ('store/projectStore.js', ['project', 'save', 'import', 'undo']),
    # 行星 / 区域 / 建筑
    ('components/PlanetMap.vue', ['planet', 'terrain', 'azgaar', 'relief', 'channel', 'marker', 'route']),
    ('composables/planet', ['planet', 'terrain']),
    ('components/AreaMap.vue', ['area', 'building', 'symbol']),
    ('components/InteriorView.vue', ['interior', 'wall', 'furniture', 'stair', 'room', 'door', 'plan_sheet']),
    ('components/ExteriorView.vue', ['exterior', 'axonometric', '3d']),
    ('interior/', ['interior', 'wall', 'furniture', 'symbol', 'axonometric', 'settlement']),
    # 星系 / 恒星系
    ('components/SystemDetailView.vue', ['system', 'moon', 'space']),
    ('components/GalaxyMap.vue', ['galaxy', 'system', 'navigation']),
    ('galaxy/', ['galaxy', 'system']),
    # 项目面板 / 世界选择 / 项目文件 IO
    ('components/ProjectPanel.vue', ['project', 'panel']),
    ('handlers/projectHandler.js', ['project', 'save', 'import', 'io', 'delete']),
    ('main/index.js', ['project', 'save', 'vault', 'diag', 'sample']),
    ('preload/', ['project', 'panel', 'diag']),
    ('components/WorldSelector.vue', ['world', 'sample', 'vault']),
    ('components/EntityCreator.vue', ['project', 'entity', 'place']),
    # 免责声明 / 关于 / 手册
    ('utils/disclaimer.js', ['disclaimer']),
    ('components/DisclaimerDialog.vue', ['disclaimer']),
    ('components/AboutPanel.vue', ['disclaimer', 'guide']),
    ('components/userGuide.js', ['disclaimer', 'guide']),
    # UI 基建
    ('components/ui/', ['overlay', 'panel', 'toolbar_ux']),
    ('utils/eventTarget.js', ['panel', 'overlay']),
    ('utils/errorReport.js', ['panel', 'overlay']),
    # 渲染 / 性能 / 像素基线
    ('scenario/provinceFillBake.js', ['pixel', 'province']),
    ('scenario/reliefRasterSlot.js', ['pixel', 'relief']),
    ('scenario/viewBake.js', ['pixel']),
    ('utils/heightmapRaster.js', ['terrain', 'raster', 'pixel']),
    # 导出
    ('export/', ['export', 'plan_sheet', 'axonometric', 'slice']),
]


def _changed_files_since(ref):
    """`git diff --name-only <ref>...HEAD` + 工作区未提交的改动（都算"这次改的"）。"""
    import subprocess as _sp
    out = set()
    for args in (['git', 'diff', '--name-only', ref, 'HEAD'],
                 ['git', 'diff', '--name-only'],
                 ['git', 'diff', '--name-only', '--cached'],
                 ['git', 'ls-files', '--others', '--exclude-standard']):
        try:
            r = _sp.run(args, cwd=ROOT, capture_output=True, text=True, timeout=30,
                        creationflags=_NO_WINDOW)
            if r.returncode == 0:
                out.update(x.strip().replace('\\', '/') for x in (r.stdout or '').splitlines() if x.strip())
        except Exception:
            pass
    return sorted(out)


def cases_for_changes(files, all_cases):
    """按改动文件挑用例。返回 (选中的用例文件, 命中的关键词, 是否因为"无关改动"而选不出来)。

    ⚠️ 保守原则：**任何一条改动匹配不到关键词时，返回全部用例** ——
    宁可多跑 17 分钟，也不能因为"这张表没覆盖到"而漏掉该跑的。
    """
    picked = set()
    hits = set()
    unmapped = []
    for f in files:
        matched = False
        for frag, keys in CHANGE_TO_CASES:
            if frag in f:
                matched = True
                hits.update(keys)
        if not matched and f.startswith(('src/renderer/', 'src/main/', 'src/preload/')):
            unmapped.append(f)
    if unmapped:
        # 有源码改动没被这张表覆盖 → 跑全量（不改判据，只保证不漏）
        return list(all_cases), sorted(hits), unmapped
    if not hits:
        return [], [], []
    sel = [c for c in all_cases if any(k in c for k in hits)]
    return sel, sorted(hits), []

def main():
    if _fast_only and _no_unit:
        print('--fast（只跑 Node 单测）与 --no-unit 冲突：二选一。')
        return 2
    # 用例过滤参数（--vault/--edge 已在常量解析阶段从 argv 剥离）
    case_names = _case_names
    cases_dir = os.path.join(ROOT, 'scripts', 'tests', 'cases')
    case_files = sorted(f for f in os.listdir(cases_dir) if f.startswith('test_') and f.endswith('.py'))
    if case_names:
        case_files = [f for f in case_files if any(n in f for n in case_names)]
        if not case_files:
            print('未找到匹配用例:', case_names)
            return 2

    # ── --since：按改动面挑用例（不降低判据，只是别每次都跑全部）──────────
    if _since:
        changed = _changed_files_since(_since)
        picked, hits, unmapped = cases_for_changes(changed, case_files)
        if unmapped:
            print(f'⚠️ 有 {len(unmapped)} 个源码改动没被"改动→用例"表覆盖 → 保守起见跑**全部**用例：')
            for u in unmapped[:8]:
                print(f'   · {u}')
            print('   （要收窄范围：把该模块补进 run_tests.py 的 CHANGE_TO_CASES）')
        elif not picked:
            print(f'--since {_since}：改动里没有任何源码文件（{len(changed)} 个文件都不相关）→ 没有要跑的用例')
            if _no_unit:
                print('  （--no-unit：跳过 Node 单测）')
                return 0
            unit = run_node_unit_tests()
            return 0 if unit.get('ok') else 1
        else:
            case_files = sorted(picked)
            print(f'--since {_since}：{len(changed)} 个改动文件 → 关键词 {hits}')
        if not case_files:
            print('没有匹配到用例（这可能是"改动→用例"表需要补）')

    print('=== SiTian 回归测试 ===')
    print(f'用例: {len(case_files)} 个')

    # 前置：Node 单元测试（主进程文件 I/O；CDP 用例覆盖不到）。失败计为 1 个失败用例。
    if _no_unit:
        unit = {'ok': True, 'detail': '（--no-unit 跳过）', 'output': '', 'skipped': True}
        print(f'前置 Node 单元测试 {unit["detail"]}')
    else:
        unit = run_node_unit_tests()
    if unit.get('skipped'):
        print(f'前置 Node 单元测试 {unit["detail"]}')
    elif unit['ok']:
        print(f'前置 Node 单元测试 ✅ {unit["detail"]}')
    else:
        print(f'前置 Node 单元测试 ❌ {unit["detail"]}')
        print(unit['output'])

    if _fast_only:
        # --fast：只跑静态闸门（Node 单测 + 源码守卫）。约 50 秒，不开浏览器。
        print('--fast：只跑静态闸门（不开浏览器）。需要跑 CDP 用例时去掉这个开关。')
        print('⚠️ 发版前、动了 run_tests.py / mock 注入 / 共享 store 时，必须跑全量。')
        return 0 if unit.get('ok') else 1

    handles = []
    try:
        print('1/5 注入 mock 数据...')
        setup_mock()

        print('2/5 启动 Vite dev server...')
        free_port(DEV_PORT)
        # 跨平台（2026-09-30）：Windows 沿用 cmd /c npm；posix 直跑 npm（无 cmd 壳）
        _dev_cmd = ['cmd', '/c', 'npm', 'run', 'dev'] if os.name == 'nt' else ['npm', 'run', 'dev']
        dev = subprocess.Popen(
            _dev_cmd, cwd=ROOT,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=_NO_WINDOW)
        handles.append(ProcessHandle(dev, 'dev'))
        if not wait_port(DEV_PORT):
            raise RuntimeError(
                'Vite dev server 启动超时（%ds）。\n'
                '  → 先看端口：`netstat -ano | findstr :5180`（有没有别的东西占着）\n'
                '  → ⚠️ 若 Vite 自己起在了 5181（端口被占时它会自动 +1），脚本永远等不到 5180：\n'
                '     先关掉 `npm run dev:watch` / Electron 窗口再重跑\n'
                '  → 上次异常退出的残留：`git checkout -- src/renderer/index.html`，'
                '再删 `.bak` 与 `src/renderer/mock-data/`' % 40)

        print('3/5 启动 Edge headless...')
        edge_handle = _launch_edge(handles)

        print('4/5 运行用例...')
        from lib.cdp import CDP
        cdp = CDP()
        _boot_page(cdp)
        env_retries = _retry_env

        def recover_env(where, cur_cdp, cur_handle):
            """换浏览器 + 重新导航 + 等数据 + 打开 harness 项目；返回新的 (cdp, edge_handle)。

            ⚠️ 参数显式传（不靠闭包里的 `edge_handle`）：闭包内赋值会被 Python 当成**局部变量**，
            实测报 `cannot access local variable 'edge_handle'` —— 而它只在“环境掉了”那一刻才出现，
            平时全绿。这一条是被 `--retry-env 1` + 空库的负向演练抓到的。
            """
            print(f'  ↺ 环境掉了（{where}）→ 重启无头浏览器并重新就绪')
            try:
                cur_cdp.close()
            except Exception:
                pass
            new_handle = _restart_browser(handles, cur_handle)
            new_cdp = CDP()
            _boot_page(new_cdp)
            ensure_env_ready(new_cdp, '重建后数据就绪')
            _harness_open(new_cdp)
            print('  ↺ 已恢复（重启浏览器 + 重新导航 + 数据就绪）')
            return new_cdp, new_handle

        # 首个用例前：数据必须真的 load 起来 —— 起不来就**中止**（不是把 165 条用例各红一次）
        while True:
            try:
                ensure_env_ready(cdp, '首个用例前数据就绪')
                break
            except Exception as e:
                if env_retries > 0:
                    env_retries -= 1
                    try:
                        cdp, edge_handle = recover_env('首个用例前', cdp, edge_handle)
                        continue
                    except Exception as e2:
                        env_abort_banner(f'首个用例前，重建也失败：{e2}')
                        return 3
                env_abort_banner(f'首个用例前：{e}')
                return 3
        # 首个用例前打开 harness 基线项目（决策 1 终态：无项目 = 只读，用例必须跑在有项目的状态）
        _harness_open(cdp, first=True)
        passed, failed = 0, []
        if not unit['ok']:
            failed.append(('unit:test_project_io', unit['detail']))
        idx = 0
        while idx < len(case_files):
            cf = case_files[idx]
            name = os.path.splitext(cf)[0]
            env_died = None
            try:
                mod = load_case(os.path.join(cases_dir, cf))
                ok, detail = mod.run(cdp)
                # 🔴 全局错误面板判据（2026-11-24）：
                # 0.5.1 用户实测里连着弹 `planetCount is not defined` / `getState is not defined`，
                # 而**当时 178 条用例全绿** —— 因为窗口顶部那块“应用遇到错误”面板（errorReport.js）
                # **没有一条用例查过**（全仓 `sitian-error-overlay` 命中数 = 0）。
                # 一条用例只验自己那几步，验不到“画布某个分支抛了 ReferenceError 然后被吞掉”。
                # 所以这里加**所有用例共用的**一层：用例自称通过时，再看页面上有没有错误面板；
                # 有就翻红，并把面板里的消息一起报出来（便于直接定位）。
                if ok:
                    been = _error_overlay(cdp)
                    if been:
                        ok = False
                        detail = f'页面弹了错误面板（用例自身步骤都过了，但渲染层抛了未捕获异常）：{been}'
                if ok:
                    passed += 1
                    print(f'  ✅ {name} — {detail}')
                else:
                    failed.append((name, detail))
                    print(f'  ❌ {name} — {detail}')
            except Exception as e:
                if env_failure(e):
                    env_died = e
                else:
                    failed.append((name, f'异常: {e}'))
                    print(f'  ❌ {name} — 异常: {e}')
            if env_died is not None:
                # 🔴 环境掉了 ≠ 用例给了结论：重试（有预算时**从这一条重跑**），没预算就整轮中止。
                if env_retries > 0:
                    env_retries -= 1
                    try:
                        cdp, edge_handle = recover_env(f'{name} 跑到一半', cdp, edge_handle)
                        continue          # 不推进 idx：这一条要在新环境上重跑
                    except Exception as e2:
                        env_abort_banner(f'{name} 处掉线，重建也失败：{e2}')
                        return 3
                env_abort_banner(f'{name} 处掉线：{env_died}')
                print(f'  · 已跑完 {passed} 条通过 / {len(failed)} 条真失败（这些结论仍然有效）')
                return 3
            # 每个用例后刷新页面（隔离状态）
            try:
                _reload_page(cdp)
            except Exception as e:
                # 🔴 一次 CDP 读超时不能连坐后面所有用例（见 _reload_page 的说明）：
                #    先换一根 websocket；还不行就**整个换掉浏览器**（渲染进程被占死时，
                #    连 Page.navigate 都过不去 —— 换管子没用）。
                print(f'  ↺ 用例后刷新失败（{e}）→ 重建 CDP 客户端再试一次')
                try:
                    cdp.close()
                except Exception:
                    pass
                try:
                    cdp = CDP()
                    _reload_page(cdp)
                    print('  ↺ 已恢复（新客户端 + 重新导航）')
                except Exception as e2:
                    print(f'  ↺ 仍然失败（{e2}）→ 重启无头浏览器')
                    try:
                        cdp, edge_handle = recover_env('用例后刷新失败', cdp, edge_handle)
                    except Exception as e3:
                        env_abort_banner(f'用例后刷新失败，重建也失败：{e3}')
                        return 3
            idx += 1
        cdp.close()

        total = passed + len(failed)
        print(f'\n5/5 清理环境...')
        print(f'=== 结果: {passed}/{total} 通过 ===')
        if failed:
            print('失败用例:')
            for name, detail in failed:
                print(f'  - {name}: {detail}')
            return 1
        return 0
    finally:
        for h in handles:
            h.stop()
        free_port(DEV_PORT)
        free_port(CDP_PORT)
        teardown_mock()
        shutil.rmtree(os.path.join(ROOT, '.test-edge-profile'), ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
